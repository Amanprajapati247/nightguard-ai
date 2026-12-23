import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config/env.js";
import { NightGuardAgentSuite } from "./agents/specialists.js";
import { OmegaLlmRouter } from "./integrations/llm-router.js";
import { buildApp } from "./app.js";
import { bootstrapRuntime } from "./server.js";

function git(args: string[], cwd: string) {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

describe("Autonomous Orchestration, Retry Loop, Security Gate, Approval Policy & Morning Report", () => {
  let tmpDir: string;
  let fixtureRepoDir: string;
  let runtime: Awaited<ReturnType<typeof bootstrapRuntime>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let adminToken: string;

  beforeAll(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "nightguard-e2e-"));
    fixtureRepoDir = path.join(tmpDir, "sample-repo");
    mkdirSync(fixtureRepoDir, { recursive: true });
    git(["init", "-b", "main"], fixtureRepoDir);
    writeFileSync(
      path.join(fixtureRepoDir, "package.json"),
      JSON.stringify({ name: "sample-repo", version: "1.0.0", type: "module", scripts: { test: "node --test" } }),
      "utf8"
    );
    writeFileSync(
      path.join(fixtureRepoDir, "calc.js"),
      "export function multiply(a, b) { return a + b; }\n",
      "utf8"
    );
    writeFileSync(
      path.join(fixtureRepoDir, "calc.test.js"),
      "import test from 'node:test'; import assert from 'node:assert/strict'; import { multiply } from './calc.js'; test('multiply', () => assert.equal(multiply(3, 4), 12));\n",
      "utf8"
    );
    git(["add", "-A"], fixtureRepoDir);
    git(["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "initial commit"], fixtureRepoDir);

    const config = loadConfig({
      ...process.env,
      NODE_ENV: "test",
      STORAGE_DRIVER: "sqlite",
      SQLITE_PATH: path.join(tmpDir, "e2e.db"),
      OMEGA_STATE_DIR: path.join(tmpDir, "omega"),
      WORKTREE_ROOT: path.join(tmpDir, "worktrees"),
      RUNS_DIR: path.join(tmpDir, "runs"),
      REPORTS_DIR: path.join(tmpDir, "reports"),
      JWT_SECRET: "e2e-secret-key-at-least-32-characters-long",
      BOOTSTRAP_ADMIN_EMAIL: "admin@e2e.local",
      BOOTSTRAP_ADMIN_PASSWORD: "E2ePassword!1",
      MAX_TASK_RETRIES: "3"
    });
    runtime = await bootstrapRuntime(config);
    app = await buildApp(runtime);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "admin@e2e.local", password: "E2ePassword!1" }
    });
    adminToken = login.json().token;
  });

  afterAll(async () => {
    await app?.close();
    runtime?.tirion.dispose();
    await runtime?.omegaInfra.close();
    await runtime?.db.close();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  it("retries when security/test validation fails, blocks unsafe secrets, and passes after remediation", async () => {
    const repo = await runtime.repo.createRepository({
      owner: "e2e-org",
      name: "sample-repo",
      defaultBranch: "main",
      monitoringEnabled: true,
      autoCreatePr: false,
      pollIntervalSeconds: 60
    });
    const wf = await runtime.repo.createWorkflow({ repositoryId: repo.id, mode: "single-pass" });
    const { task } = await runtime.repo.createTaskIdempotent({
      workflowId: wf.id,
      repositoryId: repo.id,
      idempotencyKey: "e2e-task-retry-test",
      title: "Fix multiply() logic and keep secrets out"
    });

    let codingAttempts = 0;
    const resultTask = await runtime.orchestrator.executeTaskDurably(wf.id, repo, task, {
      localMirrorSource: fixtureRepoDir,
      customCodingStep: async ({ worktreePath, feedback }) => {
        codingAttempts += 1;
        if (codingAttempts === 1) {
          // Attempt 1 intentionally leaves an exposed API token + eval to verify SecurityAnalysisAgent blocks it
          writeFileSync(
            path.join(worktreePath, "calc.js"),
            "const leak = 'ghp_1234567890abcdef1234567890abcdef1234';\nexport function multiply(a, b) { return eval('a * b'); }\n",
            "utf8"
          );
        } else {
          expect(feedback).toContain("Security findings");
          writeFileSync(
            path.join(worktreePath, "calc.js"),
            "export function multiply(a, b) { return a * b; }\n",
            "utf8"
          );
        }
        const diff = await runtime.worktrees.inspectDiff(worktreePath, repo.defaultBranch);
        const sha = await runtime.worktrees.commitWorktreeChanges(worktreePath, `attempt ${codingAttempts}`);
        return {
          sessionId: `sess_${codingAttempts}`,
          diffText: diff.diffText,
          filesChanged: diff.filesChanged,
          linesAdded: diff.linesAdded,
          linesDeleted: diff.linesDeleted,
          commitSha: sha,
          summary: `Attempt ${codingAttempts}`
        };
      }
    });

    expect(codingAttempts).toBe(2);
    expect(resultTask.state).toBe("AWAITING_APPROVAL");
    expect(resultTask.branchName).not.toBe("main");

    // Verify main branch in source repo was untouched
    const mainFile = readFileSync(path.join(fixtureRepoDir, "calc.js"), "utf8");
    expect(mainFile).toContain("return a + b;");

    // Verify human approval policy completes task
    const changes = await runtime.repo.listCodeChanges("PENDING");
    expect(changes.length).toBe(1);

    const approveRes = await app.inject({
      method: "POST",
      url: `/api/v1/code-changes/${changes[0]!.id}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "APPROVED", comment: "Verified tests & diff" }
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().codeChange.approvalStatus).toBe("APPROVED");

    const updatedTask = await runtime.repo.getTask(task.id);
    expect(updatedTask?.state).toBe("COMPLETED");

    const taskDetailRes = await app.inject({
      method: "GET",
      url: `/api/v1/tasks/${task.id}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(taskDetailRes.statusCode).toBe(200);
    expect(Array.isArray(taskDetailRes.json().qualityGates)).toBe(true);
    expect(taskDetailRes.json().qualityGates.length).toBeGreaterThan(0);

    // Generate Morning Report and verify real markdown output file including honest failure/recovery handoff
    const report = await runtime.agents.runMorningReport(wf.id);
    expect(existsSync(report.filePath)).toBe(true);
    const md = readFileSync(report.filePath, "utf8");
    expect(md).toContain("NightGuard AI Morning Report");
    expect(md).toContain("Honest Failures, Crash Recoveries & Caveats");
    expect(md).toContain(task.title);
  });

  it("moves exhausted tasks to Dead-Letter Queue", async () => {
    const repo = (await runtime.repo.listRepositories())[0]!;
    const wf = await runtime.repo.createWorkflow({ repositoryId: repo.id, mode: "single-pass" });
    const { task } = await runtime.repo.createTaskIdempotent({
      workflowId: wf.id,
      repositoryId: repo.id,
      idempotencyKey: "e2e-task-dlq-test",
      title: "Unfixable failure moves to DLQ"
    });

    const failedTask = await runtime.orchestrator.executeTaskDurably(wf.id, repo, task, {
      localMirrorSource: fixtureRepoDir,
      customCodingStep: async () => {
        throw new Error("Simulated deterministic build failure");
      }
    });

    expect(failedTask.state).toBe("FAILED");
    const dlq = await runtime.repo.listDeadLetterTasks();
    expect(dlq.some((d) => d.task_id === task.id)).toBe(true);
  });

  it("manages Night Shift start, duplicate prevention, graceful stop, execution logs, and report generation", async () => {
    const repo = (await runtime.repo.listRepositories())[0]!;
    const wf = await runtime.nightShift.startShift({
      repository: repo,
      mode: "night-shift",
      durationSeconds: 30,
      localMirrorSource: fixtureRepoDir
    });

    const activeStatus = runtime.nightShift.getStatus();
    expect(activeStatus.active).toBe(true);
    expect(activeStatus.workflowId).toBe(wf.id);

    await expect(
      runtime.nightShift.startShift({ repository: repo, mode: "single-pass" })
    ).rejects.toThrow(/already active/);

    await new Promise((r) => setTimeout(r, 250));
    await runtime.nightShift.stopShift("Test graceful stop");
    await runtime.nightShift.waitUntilFinished();

    const stoppedStatus = runtime.nightShift.getStatus();
    expect(stoppedStatus.active).toBe(false);

    const finishedWf = await runtime.repo.getWorkflow(wf.id);
    expect(finishedWf?.status).toBe("CANCELLED");

    const logFile = path.join(runtime.config.runsDir, wf.id, "execution.jsonl");
    expect(existsSync(logFile)).toBe(true);
    expect(existsSync(path.join(runtime.config.runsDir, "night-shift.log"))).toBe(true);
    expect(existsSync(path.join(runtime.config.runsDir, wf.id, "night-shift.log"))).toBe(true);
    const logLines = readFileSync(logFile, "utf8").trim().split(/\r?\n/);
    expect(logLines.some((l) => l.includes("workflow.started"))).toBe(true);
    expect(logLines.some((l) => l.includes("workflow.completed"))).toBe(true);

    const reports = await runtime.repo.listMorningReports();
    expect(reports.some((r) => r.workflow_id === wf.id)).toBe(true);

    const heartbeats = await runtime.repo.listWorkerHeartbeats();
    expect(heartbeats.some((h) => h.status === "IDLE")).toBe(true);

    // Verify bounded Night Shift completes naturally across poll interval and recoverInterruptedWork returns 0 when clean
    const recoveryIdle = await runtime.nightShift.recoverInterruptedWork();
    expect(recoveryIdle.recoveredTasks).toBe(0);

    const boundedWf = await runtime.nightShift.startShift({
      repository: { ...repo, pollIntervalSeconds: 1 },
      mode: "night-shift",
      durationSeconds: 2,
      localMirrorSource: fixtureRepoDir
    });
    await runtime.nightShift.waitUntilFinished();
    const completedBounded = await runtime.repo.getWorkflow(boundedWf.id);
    expect(completedBounded?.status).toBe("COMPLETED");

    // Verify duplicate issue detection, rejection policy, and demo-target seeder compatibility
    const firstIssue = await runtime.agents.runIssueTriage(boundedWf.id, repo, {
      externalId: "gh-issue-900",
      source: "github-issue",
      title: "Critical SQL injection vulnerability in auth login handler",
      description: "Unsanitized SQL query in auth login controller causes injection"
    });
    const dupIssue = await runtime.agents.runIssueTriage(boundedWf.id, repo, {
      externalId: "gh-issue-901",
      source: "github-issue",
      title: "Critical SQL injection vulnerability in auth login handler",
      description: "Unsanitized SQL query in auth login controller causes injection"
    });
    expect(firstIssue.classification).toBe("SECURITY");
    expect(dupIssue.duplicateOfIssueId).toBe(firstIssue.id);

    // Exercise LLM JSON extraction paths in Triage, RCA, and Independent Verification
    const mockLlm = new OmegaLlmRouter(runtime.config, runtime.repo, (spec) => ({
      id: spec,
      supports: ["text"] as const,
      generate: async (req) => {
        const promptText = JSON.stringify(req);
        if (promptText.includes("Triage")) {
          return {
            content:
              '```json\n{"classification":"BUG","severity":"HIGH","complexity":"LOW","affectedComponents":["calc.js"],"resolutionStrategy":"Fix multiply"}\n```',
            usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 }
          };
        }
        if (promptText.includes("Root Cause")) {
          return {
            content:
              '{"probableRootCause":"adds instead of multiplying","affectedFiles":["calc.js"],"affectedSymbols":["multiply"],"remediationPlan":"change + to *","confidence":0.94,"evidence":["calc.js:1"]}',
            usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 }
          };
        }
        return {
          content: '{"approved":true,"reviewerNotes":"Verified cleanly","missingEvidence":[]}',
          usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 }
        };
      }
    }));

    const llmSuite = new NightGuardAgentSuite(
      runtime.config,
      runtime.repo,
      runtime.omegaInfra.memoryStore,
      runtime.github,
      runtime.sonar,
      runtime.tirion,
      runtime.worktrees,
      mockLlm,
      runtime.notifications,
      runtime.logger
    );
    const triagedLlm = await llmSuite.runIssueTriage(boundedWf.id, repo, {
      externalId: "llm-triage-1",
      source: "cli",
      title: "multiply bug",
      description: "multiply returns sum"
    });
    expect(triagedLlm.classification).toBe("BUG");
    expect(triagedLlm.severity).toBe("HIGH");
    expect(triagedLlm.resolutionStrategy).toBe("Fix multiply");

    const tasks = await runtime.repo.listTasks({ workflowId: boundedWf.id });
    const targetTask = tasks[0] ?? (await runtime.repo.createTaskIdempotent({
      workflowId: boundedWf.id,
      repositoryId: repo.id,
      issueId: triagedLlm.id,
      idempotencyKey: "llm-verify-task-1",
      title: "Fix multiply"
    })).task;
    const rcaLlm = await llmSuite.runRootCauseAnalysis(boundedWf.id, targetTask, triagedLlm, fixtureRepoDir, "Expected 12");
    expect(rcaLlm.analysisSource).toBe("llm");
    const verifyLlm = await llmSuite.runIndependentVerification(
      boundedWf.id,
      targetTask,
      "+ return a * b;",
      { passed: true, totalTests: 1, passedTests: 1, failedTests: 0, skippedTests: 0, flakyDetected: false, durationMs: 10, command: "node --test", outputLog: "1 passed" },
      { passed: true, maxSeverity: "NONE", findings: [] },
      { passed: true, qualityGateStatus: "OK", bugs: 0, vulnerabilities: 0, codeSmells: 0, coverage: 90, issuesCount: 0, blockingReasons: [] }
    );
    expect(verifyLlm.approved).toBe(true);
  });
});
