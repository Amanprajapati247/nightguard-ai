import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadConfig, resolveFixedGitExecutable } from "./config/env.js";
import { GitHubService, GitHubClientError } from "./integrations/github.js";
import { GitWorktreeManager } from "./integrations/git-worktree.js";
import { SonarQubeService } from "./integrations/sonarqube.js";
import { estimateCostUsd, hasProviderCredential, LlmUnavailableError, OmegaLlmRouter } from "./integrations/llm-router.js";
import { NotificationDispatcher } from "./integrations/notifications.js";
import { TirionRunner } from "./integrations/tirion.js";
import { createDatabase } from "./db/database.js";
import { runMigrations } from "./db/migrations.js";
import { NightGuardRepository } from "./db/repository.js";

describe("Integrations: GitHub, SonarQube, LLM Router, Notifications", () => {
  it("enforces GitHub repo allowlist, inspects issues/CI, and deduplicates PR creation", async () => {
    const config = loadConfig({
      ...process.env,
      GITHUB_TOKEN: "ghp_test_token_12345678901234567890",
      AUTHORIZED_REPOS: "acme/service"
    });

    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/repos/acme/service")) {
        return new Response(
          JSON.stringify({ full_name: "acme/service", default_branch: "main", open_issues_count: 1, stargazers_count: 42 }),
          { status: 200 }
        );
      }
      if (u.includes("/branches")) {
        return new Response(JSON.stringify([{ name: "main" }]), { status: 200 });
      }
      if (u.includes("/issues")) {
        return new Response(
          JSON.stringify([
            {
              number: 7,
              title: "Fix null check",
              body: "Null pointer in handler",
              state: "open",
              labels: [{ name: "bug" }],
              html_url: "https://github.com/acme/service/issues/7",
              updated_at: new Date().toISOString()
            }
          ]),
          { status: 200 }
        );
      }
      if (u.includes("/actions/runs")) {
        return new Response(
          JSON.stringify({
            workflow_runs: [
              {
                id: 99,
                name: "CI",
                head_branch: "main",
                head_sha: "abc123",
                conclusion: "failure",
                html_url: "https://github.com/acme/service/actions/runs/99",
                updated_at: new Date().toISOString()
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (u.includes("/pulls") && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes("/pulls") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ number: 12, html_url: "https://github.com/acme/service/pull/12", state: "open" }),
          { status: 201 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const gh = new GitHubService(config, mockFetch as unknown as typeof fetch);
    expect(() => gh.assertAuthorizedRepo("other", "repo")).toThrow(GitHubClientError);

    const snapshot = await gh.inspectRepository("acme", "service");
    expect(snapshot.issues).toHaveLength(1);
    expect(snapshot.failedWorkflowRuns).toHaveLength(1);

    const pr = await gh.createPullRequest({
      owner: "acme",
      repo: "service",
      title: "fix: null check",
      body: "Body",
      head: "nightguard/fix-7",
      base: "main"
    });
    expect(pr.number).toBe(12);
    expect(pr.deduplicated).toBe(false);

    await expect(
      gh.createPullRequest({
        owner: "acme",
        repo: "service",
        title: "bad",
        body: "bad",
        head: "main",
        base: "main"
      })
    ).rejects.toThrow(/main/);
  });

  it("queries SonarQube Cloud quality gates, measures, and issues", async () => {
    const config = loadConfig({
      ...process.env,
      SONAR_TOKEN: "squ_test_1234567890",
      SONAR_PROJECT_KEY: "acme_service"
    });

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("qualitygates/project_status")) {
        return new Response(JSON.stringify({ projectStatus: { status: "OK", conditions: [] } }), { status: 200 });
      }
      if (u.includes("measures/component")) {
        return new Response(
          JSON.stringify({
            component: {
              measures: [
                { metric: "bugs", value: "0" },
                { metric: "vulnerabilities", value: "0" },
                { metric: "code_smells", value: "2" },
                { metric: "coverage", value: "84.5" }
              ]
            }
          }),
          { status: 200 }
        );
      }
      if (u.includes("issues/search")) {
        return new Response(
          JSON.stringify({
            issues: [
              {
                key: "AX1",
                rule: "typescript:S1128",
                severity: "MINOR",
                type: "CODE_SMELL",
                component: "src/index.ts",
                line: 4,
                message: "Remove unused import"
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ paging: { total: 0 } }), { status: 200 });
    });

    const sonar = new SonarQubeService(config, mockFetch as unknown as typeof fetch);
    const report = await sonar.fetchProjectQuality();
    expect(report.qualityGateStatus).toBe("OK");
    expect(report.coverage).toBe(84.5);
    expect(report.issues).toHaveLength(1);
  });

  it("routes models by tier, caches deterministic calls, enforces credentials, and dispatches webhooks", async () => {
    const config = loadConfig({
      ...process.env,
      STORAGE_DRIVER: "sqlite",
      SQLITE_PATH: ":memory:",
      DEFAULT_ROUTINE_MODEL: "gemini:gemini-2.5-flash",
      DEFAULT_REASONING_MODEL: "gemini:gemini-2.5-pro",
      SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T00/B00/XXX",
      DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/1/abc"
    });
    const db = await createDatabase(config);
    await runMigrations(db);
    const repo = new NightGuardRepository(db, config);

    expect(estimateCostUsd("ollama:qwen3-coder", 1000, 500)).toBe(0);
    expect(estimateCostUsd("gemini:gemini-2.5-flash", 1_000_000, 1_000_000)).toBeCloseTo(0.75, 4);
    expect(hasProviderCredential("ollama:llama3", {})).toBe(true);
    expect(hasProviderCredential("openai:gpt-4o", {})).toBe(false);

    const strictRouter = new OmegaLlmRouter(config, repo);
    expect(strictRouter.selectModelForRole("root-cause-analyst")).toBe("gemini:gemini-2.5-pro");
    expect(strictRouter.selectModelForRole("issue-triage")).toBe("gemini:gemini-2.5-flash");
    expect(() => strictRouter.buildProvider("openai:gpt-4o-mini")).toThrow(LlmUnavailableError);

    const cachedRouter = new OmegaLlmRouter(config, repo, (spec) => ({
      id: spec,
      supports: ["text"] as const,
      generate: async () => ({
        content: '{"ok":true}',
        usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 }
      })
    }));
    const first = await cachedRouter.invokeText({
      agentRole: "issue-triage",
      systemPrompt: "sys",
      userPrompt: "usr",
      cacheable: true
    });
    const second = await cachedRouter.invokeText({
      agentRole: "issue-triage",
      systemPrompt: "sys",
      userPrompt: "usr",
      cacheable: true
    });
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);

    const webhookFetch = vi.fn(async () => new Response("ok", { status: 200 }));
    const dispatcher = new NotificationDispatcher(config, webhookFetch as unknown as typeof fetch);
    const delivery = await dispatcher.dispatchMorningReport({
      title: "Morning",
      executiveSummary: "Summary",
      markdownContent: "# Summary"
    });
    expect(delivery.deliveredChannels).toEqual(["dashboard", "filesystem", "slack", "discord"]);

    // Verify failing webhooks report partial errors cleanly instead of crashing shifts
    const failingFetch = vi.fn(async () => new Response("error", { status: 500 }));
    const failDispatcher = new NotificationDispatcher(config, failingFetch as unknown as typeof fetch);
    const failDelivery = await failDispatcher.dispatchMorningReport({
      title: "Morning",
      executiveSummary: "Summary",
      markdownContent: "# Summary"
    });
    expect(failDelivery.errors).toHaveLength(2);

    await expect(
      new OmegaLlmRouter(loadConfig({ ...process.env, MAX_DAILY_COST_USD: "0" }), repo).invokeText({
        agentRole: "issue-triage",
        systemPrompt: "s",
        userPrompt: "u"
      })
    ).rejects.toThrow();

    await db.close();
  });

  it("verifies Omega-supervised TirionRunner health probe, SubagentSupervisor sessions, and branch guardrails", async () => {
    const tmpOmegaDir = mkdtempSync(path.join(os.tmpdir(), "nightguard-tirion-int-"));
    const config = loadConfig({ ...process.env, OMEGA_STATE_DIR: tmpOmegaDir });
    const tirion = new TirionRunner(config);
    const missingTirion = new TirionRunner(
      loadConfig({
        ...process.env,
        OMEGA_STATE_DIR: tmpOmegaDir,
        TIRION_BIN: "nonexistent-tirion-binary-nightguard-test"
      })
    );
    const nodeRunner = new TirionRunner(
      loadConfig({
        ...process.env,
        OMEGA_STATE_DIR: tmpOmegaDir,
        TIRION_BIN: process.execPath
      })
    );

    try {
      if (existsSync(config.tirionBin)) {
        const doctor = await tirion.checkDoctor();
        expect(doctor.installed).toBe(true);
        expect(doctor.ok).toBe(true);
        expect(doctor.version).toBeTruthy();
        expect(doctor.checks.length).toBeGreaterThan(0);
      }

      const missingDoctor = await missingTirion.checkDoctor();
      expect(missingDoctor.installed).toBe(false);
      expect(missingDoctor.ok).toBe(false);

      // Verify Omega SubagentSupervisor + LocalSandbox persists supervised session & replay evidence
      const res = await nodeRunner.runTask({
        worktreePath: process.cwd(),
        prompt: "test prompt",
        timeoutSeconds: 10
      });
      expect(res.success).toBe(false);
      expect(res.exitCode).not.toBe(0);
      expect(res.omegaSubagentSessionId).toBeTruthy();

      const sessions = await nodeRunner.listSupervisedSessions(5);
      expect(sessions.some((s) => s.id === res.omegaSubagentSessionId && s.replayId !== null)).toBe(true);

      const wt = new GitWorktreeManager(config);
      expect(existsSync(resolveFixedGitExecutable())).toBe(true);
      expect(() => resolveFixedGitExecutable(["/nonexistent-nightguard/git"])).toThrow(/Git executable/);
      await expect(wt.createIsolatedWorktree(tmpOmegaDir, "main", "main")).rejects.toThrow(/protected branch/);
      await expect(wt.pushBranch(tmpOmegaDir, "main")).rejects.toThrow(/main\/master/);
    } finally {
      tirion.dispose();
      missingTirion.dispose();
      nodeRunner.dispose();
      rmSync(tmpOmegaDir, { recursive: true, force: true });
    }
  });
});
