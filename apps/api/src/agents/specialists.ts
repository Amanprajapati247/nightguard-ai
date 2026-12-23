import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  calculateChangeRisk,
  isSensitiveRepoPath,
  prioritizeTechnicalDebt,
  redactSecrets,
  scanTextForSecrets,
  wrapUntrustedContent,
  type AgentRole,
  type ApprovalDecision,
  type SeverityLevel
} from "@nightguard/shared";
import type { SqliteMemoryStore } from "@future-agi/omega-core";
import type { AppConfig } from "../config/env.js";
import type { IssueRecord, NightGuardRepository, RepositoryRecord, TaskRecord } from "../db/repository.js";
import type { GitWorktreeManager } from "../integrations/git-worktree.js";
import type { GitHubService } from "../integrations/github.js";
import type { OmegaLlmRouter } from "../integrations/llm-router.js";
import type { NotificationDispatcher } from "../integrations/notifications.js";
import type { SonarQubeService } from "../integrations/sonarqube.js";
import type { TirionRunner } from "../integrations/tirion.js";
import type {
  AgentProgressLogger,
  RootCauseOutput,
  SecurityAuditOutput,
  SonarValidationOutput,
  TestExecutionOutput,
  TriageOutput,
  VerificationChallengeOutput
} from "./contracts.js";

function jaccardSimilarity(a: string, b: string): number {
  const tokA = new Set(a.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const tokB = new Set(b.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let intersection = 0;
  for (const w of tokA) {
    if (tokB.has(w)) intersection += 1;
  }
  const union = tokA.size + tokB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function runShellCommand(
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs = 120_000
): Promise<{ exitCode: number; stdout: string; stderr: string; durationMs: number }> {
  const startedAt = Date.now();
  const isWin = process.platform === "win32";
  const resolvedCmd = isWin && command === "npm" ? "npm.cmd" : command;
  return new Promise((resolve) => {
    const child = isWin && resolvedCmd.endsWith(".cmd")
      ? spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", resolvedCmd, ...args], {
          cwd,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            USERPROFILE: process.env.USERPROFILE,
            NODE_ENV: "test",
            CI: "true"
          },
          shell: false
        })
      : spawn(resolvedCmd, [...args], {
          cwd,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            USERPROFILE: process.env.USERPROFILE,
            NODE_ENV: "test",
            CI: "true"
          },
          shell: false
        });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code ?? 1,
        stdout: redactSecrets(stdout),
        stderr: redactSecrets(stderr),
        durationMs: Date.now() - startedAt
      });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        stdout,
        stderr: err.message,
        durationMs: Date.now() - startedAt
      });
    });
  });
}

async function listSourceFiles(rootDir: string, maxFiles = 120): Promise<string[]> {
  const results: string[] = [];
  const skip = new Set(["node_modules", ".git", "dist", ".next", "coverage", "build", "worktrees"]);

  async function walk(dir: string): Promise<void> {
    if (results.length >= maxFiles) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (/\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|json)$/i.test(entry.name)) {
        results.push(path.relative(rootDir, full).replace(/\\/g, "/"));
      }
    }
  }

  await walk(rootDir);
  return results;
}

export class NightGuardAgentSuite {
  constructor(
    private readonly config: AppConfig,
    private readonly repo: NightGuardRepository,
    private readonly memoryStore: SqliteMemoryStore,
    private readonly github: GitHubService,
    private readonly sonar: SonarQubeService,
    private readonly tirion: TirionRunner,
    private readonly worktrees: GitWorktreeManager,
    private readonly llm: OmegaLlmRouter,
    private readonly notifications: NotificationDispatcher,
    private readonly logger: AgentProgressLogger
  ) {}

  private async trackAgentRun<T>(
    role: AgentRole,
    workflowId: string | undefined,
    taskId: string | undefined,
    inputSummary: string,
    fn: () => Promise<{ result: T; outputSummary: string; confidence?: number }>
  ): Promise<T> {
    const startedAt = Date.now();
    const startedIso = new Date(startedAt).toISOString();
    await this.repo.setAgentState(role, { status: "RUNNING", currentTaskId: taskId ?? null });
    await this.logger.emit({
      type: "agent.started",
      workflowId,
      taskId,
      agentRole: role,
      message: `${role} started: ${inputSummary.slice(0, 140)}`
    });

    try {
      const { result, outputSummary, confidence } = await fn();
      const durationMs = Date.now() - startedAt;
      if (workflowId) {
        await this.repo.recordAgentExecution({
          workflowId,
          taskId,
          agentRole: role,
          status: "SUCCEEDED",
          inputSummary,
          outputSummary,
          confidence: confidence ?? null,
          durationMs,
          startedAt: startedIso,
          endedAt: new Date().toISOString()
        });
      }
      await this.repo.setAgentState(role, {
        status: "IDLE",
        currentTaskId: null,
        incrementSuccess: true,
        durationMs
      });
      await this.logger.emit({
        type: "agent.completed",
        workflowId,
        taskId,
        agentRole: role,
        message: `${role} completed in ${durationMs}ms`
      });
      return result;
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const errMsg = error instanceof Error ? error.message : String(error);
      if (workflowId) {
        await this.repo.recordAgentExecution({
          workflowId,
          taskId,
          agentRole: role,
          status: "FAILED",
          inputSummary,
          errorMessage: errMsg,
          durationMs,
          startedAt: startedIso,
          endedAt: new Date().toISOString()
        });
      }
      await this.repo.setAgentState(role, {
        status: "DEGRADED",
        currentTaskId: null,
        incrementFailure: true,
        durationMs
      });
      await this.logger.emit({
        type: "agent.failed",
        workflowId,
        taskId,
        agentRole: role,
        message: `${role} failed: ${redactSecrets(errMsg)}`
      });
      throw error;
    }
  }

  /**
   * Agent 2: Repository Monitoring Agent
   */
  async runRepositoryMonitoring(
    workflowId: string,
    repository: RepositoryRecord
  ): Promise<{ discoveredIssues: IssueRecord[]; healthScore: number }> {
    return this.trackAgentRun(
      "repo-monitor",
      workflowId,
      undefined,
      `Monitoring ${repository.fullName}`,
      async () => {
        const discoveredIssues: IssueRecord[] = [];
        let healthScore = 100;

        let ghSnapshot;
        try {
          ghSnapshot = await this.github.inspectRepository(repository.owner, repository.name);
        } catch (err) {
          await this.logger.log("WARN", "repo.github_monitor_warning", `GitHub inspection fallback: ${String(err)}`, {
            workflowId,
            agentRole: "repo-monitor"
          });
        }

        if (ghSnapshot) {
          for (const issue of ghSnapshot.issues) {
            const triaged = await this.runIssueTriage(workflowId, repository, {
              externalId: `gh-issue-${issue.number}`,
              source: "github-issue",
              title: issue.title,
              description: issue.body,
              rawUrl: issue.htmlUrl
            });
            discoveredIssues.push(triaged);
          }

          for (const failedRun of ghSnapshot.failedWorkflowRuns) {
            healthScore -= 8;
            const triaged = await this.runIssueTriage(workflowId, repository, {
              externalId: `gh-ci-${failedRun.id}`,
              source: "github-actions",
              title: `Failed CI workflow: ${failedRun.name} on ${failedRun.headBranch}`,
              description: `Workflow run #${failedRun.id} concluded with '${failedRun.conclusion}' at commit ${failedRun.headSha}.`,
              rawUrl: failedRun.htmlUrl
            });
            discoveredIssues.push(triaged);
          }
        }

        const sonarReport = await this.sonar
          .fetchProjectQuality(
            repository.sonarProjectKey ?? undefined,
            repository.defaultBranch
          )
          .catch(() => null);

        if (sonarReport && sonarReport.qualityGateStatus !== "UNCONFIGURED") {
          await this.repo.recordQualityGateResult({
            repositoryId: repository.id,
            phase: "periodic",
            status: sonarReport.qualityGateStatus,
            bugsCount: sonarReport.bugs,
            vulnerabilitiesCount: sonarReport.vulnerabilities,
            codeSmellsCount: sonarReport.codeSmells,
            securityHotspotsCount: sonarReport.securityHotspots,
            coverage: sonarReport.coverage,
            duplicatedLinesDensity: sonarReport.duplicatedLinesDensity,
            findings: sonarReport.issues.map((i) => ({ ...i })),
            conditions: sonarReport.conditions,
            source: sonarReport.source
          });

          if (sonarReport.qualityGateStatus === "ERROR") healthScore -= 20;
          healthScore -= Math.min(30, sonarReport.bugs * 3 + sonarReport.vulnerabilities * 5);

          for (const sIssue of sonarReport.issues.slice(0, 10)) {
            const triaged = await this.runIssueTriage(workflowId, repository, {
              externalId: `sonar-${sIssue.key}`,
              source: "sonarqube",
              title: `[${sIssue.rule}] ${sIssue.message}`,
              description: `SonarQube ${sIssue.type} (${sIssue.severity}) in ${sIssue.component} line ${sIssue.line ?? "?"}`,
              rawUrl: `${this.config.sonarHostUrl}/project/issues?id=${encodeURIComponent(sonarReport.projectKey)}&open=${encodeURIComponent(sIssue.key)}`
            });
            discoveredIssues.push(triaged);
          }
        }

        healthScore = Math.max(10, Math.min(100, healthScore));
        await this.repo.updateRepositoryHealth(repository.id, healthScore, {
          latestCommitSha: ghSnapshot?.latestCommitSha ?? null,
          branches: ghSnapshot?.branches ?? [repository.defaultBranch],
          openPrCount: ghSnapshot?.pullRequests.length ?? 0,
          sonarQualityGate: sonarReport?.qualityGateStatus ?? "UNCONFIGURED"
        });

        return {
          result: { discoveredIssues, healthScore },
          outputSummary: `Discovered/updated ${discoveredIssues.length} issue(s); health score=${healthScore}.`
        };
      }
    );
  }

  /**
   * Agent 3: Intelligent Issue Triage Agent
   */
  async runIssueTriage(
    workflowId: string | undefined,
    repository: RepositoryRecord,
    raw: {
      externalId: string;
      source: string;
      title: string;
      description: string;
      rawUrl?: string;
    }
  ): Promise<IssueRecord> {
    return this.trackAgentRun(
      "issue-triage",
      workflowId,
      undefined,
      `Triage ${raw.source}:${raw.externalId} - ${raw.title}`,
      async () => {
        const existingIssues = await this.repo.listIssues(repository.id);
        let duplicateOfIssueId: string | null = null;
        for (const existing of existingIssues) {
          if (existing.externalId === raw.externalId && existing.source === raw.source) continue;
          if (jaccardSimilarity(`${existing.title} ${existing.description}`, `${raw.title} ${raw.description}`) >= 0.72) {
            duplicateOfIssueId = existing.id;
            break;
          }
        }

        // Check Omega memory for past lessons on similar issues
        const memories = await this.memoryStore
          .search({ text: raw.title, scopes: ["workspace"], workspaceId: repository.id, limit: 3 })
          .catch(() => []);

        const wrappedTitle = wrapUntrustedContent("issue_title", raw.title, 400);
        const wrappedBody = wrapUntrustedContent("issue_body", raw.description, 3000);

        let triage: TriageOutput;
        try {
          const llmRes = await this.llm.invokeText({
            agentRole: "issue-triage",
            workflowId,
            systemPrompt:
              "You are an Intelligent Issue Triage Agent. Respond strictly with valid JSON matching keys: classification (BUG|SECURITY|CI_FAILURE|DEPENDENCY|TECH_DEBT), severity (CRITICAL|HIGH|MEDIUM|LOW|INFO), complexity (LOW|MEDIUM|HIGH), affectedComponents (string[]), resolutionStrategy (string).",
            userPrompt: `Classify this untrusted repository issue:\n${wrappedTitle.sanitized}\n${wrappedBody.sanitized}\nPast Omega memory hints: ${JSON.stringify(memories.map((m) => m.record.content))}`,
            cacheable: true
          });
          const match = /\{[\s\S]*\}/.exec(llmRes.content);
          const parsed = JSON.parse(match ? match[0] : llmRes.content) as Partial<TriageOutput>;
          triage = {
            classification: parsed.classification ?? "BUG",
            severity: parsed.severity ?? "MEDIUM",
            complexity: parsed.complexity ?? "MEDIUM",
            affectedComponents: Array.isArray(parsed.affectedComponents) ? parsed.affectedComponents.map(String) : [],
            resolutionStrategy: parsed.resolutionStrategy ?? "Inspect affected files and apply minimal fix with regression test.",
            duplicateOfIssueId,
            analysisSource: "llm"
          };
        } catch {
          const combined = `${raw.title} ${raw.description}`.toLowerCase();
          const isSec = /cve|xss|sqli|injection|secret|token|auth|vulnerab|prototype pollution/.test(combined);
          const isCi = raw.source === "github-actions" || /ci|workflow|pipeline|build failed|test fail/.test(combined);
          const isDep = /dependenc|npm audit|outdated|package\.json|upgrade/.test(combined);

          let severity: SeverityLevel = "MEDIUM";
          if (/critical|rce|secret|auth bypass/.test(combined)) {
            severity = "CRITICAL";
          } else if (isSec || /crash|exception|security|error|fail/.test(combined)) {
            severity = "HIGH";
          }

          let classification: TriageOutput["classification"] = "BUG";
          if (isSec) classification = "SECURITY";
          else if (isCi) classification = "CI_FAILURE";
          else if (isDep) classification = "DEPENDENCY";
          else if (raw.source === "sonarqube") classification = "TECH_DEBT";

          triage = {
            classification,
            severity,
            complexity: combined.length > 600 ? "HIGH" : "MEDIUM",
            affectedComponents: [],
            resolutionStrategy: isSec
              ? "Audit vulnerability, patch input validation/dependency, add negative security regression test."
              : "Reproduce locally in isolated worktree, fix root cause via Tirion, and validate with test suite + SonarQube.",
            duplicateOfIssueId,
            analysisSource: "deterministic"
          };
        }

        const complexityPoints = triage.complexity === "HIGH" ? 7 : 4;
        const debt = prioritizeTechnicalDebt({
          severity: triage.severity,
          businessCriticality: triage.classification === "SECURITY" ? 9 : 6,
          complexity: triage.complexity === "LOW" ? 2 : complexityPoints,
          testCoverageRatio: 0.65,
          estimatedEffortMinutes: triage.complexity === "LOW" ? 20 : 45,
          blocksCiOrMain: triage.classification === "CI_FAILURE"
        });

        const saved = await this.repo.upsertIssue({
          repositoryId: repository.id,
          externalId: raw.externalId,
          source: raw.source,
          title: raw.title,
          description: raw.description,
          classification: triage.classification,
          severity: triage.severity,
          priorityScore: debt.priorityScore,
          priorityLabel: debt.priorityLabel,
          affectedComponents: triage.affectedComponents,
          complexity: triage.complexity,
          resolutionStrategy: triage.resolutionStrategy,
          duplicateOfIssueId: triage.duplicateOfIssueId,
          rawUrl: raw.rawUrl ?? null
        });

        return {
          result: saved,
          outputSummary: `Classified as ${triage.classification} (${triage.severity}, ${debt.priorityLabel}, score=${debt.priorityScore}) via ${triage.analysisSource}.`
        };
      }
    );
  }

  /**
   * Agent 4: Root Cause Analysis Agent
   */
  async runRootCauseAnalysis(
    workflowId: string,
    task: TaskRecord,
    issue: IssueRecord | null,
    worktreePath: string,
    baselineTestLog?: string
  ): Promise<RootCauseOutput> {
    return this.trackAgentRun(
      "root-cause-analyst",
      workflowId,
      task.id,
      `RCA for task ${task.title}`,
      async () => {
        const files = await listSourceFiles(worktreePath, 100);
        const keywords = `${task.title} ${issue?.description ?? ""} ${baselineTestLog ?? ""}`
          .split(/[^A-Za-z0-9_.-]+/)
          .filter((w) => w.length >= 4)
          .slice(0, 12);

        const candidateFiles = files.filter((f) =>
          keywords.some((kw) => f.toLowerCase().includes(kw.toLowerCase()))
        );
        const selectedFiles = (candidateFiles.length > 0 ? candidateFiles : files.slice(0, 5)).slice(0, 6);

        const snippets: string[] = [];
        for (const rel of selectedFiles) {
          const content = await readFile(path.join(worktreePath, rel), "utf8").catch(() => "");
          if (content) {
            snippets.push(`--- ${rel} ---\n${wrapUntrustedContent(rel, content, 2500).sanitized}`);
          }
        }

        const downstreamModules = files.filter((f) =>
          selectedFiles.some((sf) => f !== sf && f.includes(path.basename(sf, path.extname(sf))))
        );

        let rca: RootCauseOutput;
        try {
          const llmRes = await this.llm.invokeText({
            agentRole: "root-cause-analyst",
            workflowId,
            taskId: task.id,
            systemPrompt:
              "You are a Senior SRE Root Cause Analyst. Output ONLY valid JSON: { probableRootCause, affectedFiles (string[]), affectedSymbols (string[]), remediationPlan, confidence (0..1), evidence (string[]) }. Never invent file paths not present in the context.",
            userPrompt: `Task: ${wrapUntrustedContent("task", task.title, 400).sanitized}\nIssue: ${wrapUntrustedContent("issue", issue?.description ?? "", 2000).sanitized}\nBaseline test output:\n${wrapUntrustedContent("test_log", baselineTestLog ?? "none", 3000).sanitized}\nRepository files:\n${snippets.join("\n\n")}`
          });
          const match = /\{[\s\S]*\}/.exec(llmRes.content);
          const parsed = JSON.parse(match ? match[0] : llmRes.content) as Partial<RootCauseOutput>;
          rca = {
            probableRootCause: parsed.probableRootCause ?? `Failure associated with ${task.title}`,
            affectedFiles: Array.isArray(parsed.affectedFiles) ? parsed.affectedFiles.map(String) : selectedFiles,
            affectedSymbols: Array.isArray(parsed.affectedSymbols) ? parsed.affectedSymbols.map(String) : [],
            downstreamModules,
            remediationPlan: parsed.remediationPlan ?? "Apply targeted fix in affected files and add regression test coverage.",
            confidence: typeof parsed.confidence === "number" ? Math.max(0.1, Math.min(0.99, parsed.confidence)) : 0.78,
            evidence: Array.isArray(parsed.evidence) ? parsed.evidence.map(String) : ["Source inspection + baseline logs"],
            analysisSource: "llm"
          };
        } catch {
          const hasLog = Boolean(baselineTestLog && baselineTestLog.trim());
          rca = {
            probableRootCause: hasLog
              ? `Test/build failure observed in worktree affecting ${selectedFiles.join(", ") || "repository sources"}`
              : `Issue '${task.title}' traced to ${selectedFiles.join(", ") || "candidate modules"}`,
            affectedFiles: selectedFiles,
            affectedSymbols: [],
            downstreamModules,
            remediationPlan: `Delegate focused remediation to Sonar Tirion in isolated worktree ${worktreePath} targeting ${selectedFiles.join(", ") || "affected module"}, then re-run full verification.`,
            confidence: hasLog ? 0.72 : 0.58,
            evidence: [
              `Scanned ${files.length} repository file(s)`,
              ...(hasLog ? ["Captured baseline failing test/check output"] : []),
              `Identified ${downstreamModules.length} potentially impacted module(s)`
            ],
            analysisSource: "deterministic"
          };
        }

        await this.memoryStore.put({
          scope: "workspace",
          workspaceId: task.repositoryId,
          content: `RCA for ${task.title}: ${rca.probableRootCause} (files: ${rca.affectedFiles.join(", ")})`,
          importance: rca.confidence,
          tags: ["rca", task.id],
          metadata: { taskId: task.id, confidence: rca.confidence }
        });

        return {
          result: rca,
          outputSummary: `Root cause (${Math.round(rca.confidence * 100)}% confidence, ${rca.analysisSource}): ${rca.probableRootCause}`,
          confidence: rca.confidence
        };
      }
    );
  }

  /**
   * Agent 5: Tirion Coding Agent
   */
  async runTirionCoding(
    workflowId: string,
    task: TaskRecord,
    worktreePath: string,
    rca: RootCauseOutput,
    revisionFeedback?: string,
    resumeSessionId?: string,
    baseBranch = "HEAD"
  ): Promise<{
    success: boolean;
    sessionId: string | null;
    diffText: string;
    filesChanged: readonly string[];
    linesAdded: number;
    linesDeleted: number;
    commitSha: string | null;
    summary: string;
  }> {
    return this.trackAgentRun(
      "tirion-coder",
      workflowId,
      task.id,
      `Tirion coding in ${worktreePath}`,
      async () => {
        const promptLines = [
          `You are operating inside an isolated Git worktree on branch '${task.branchName}'. NEVER modify main directly.`,
          `Task: ${task.title}`,
          `Probable Root Cause: ${rca.probableRootCause}`,
          `Remediation Plan: ${rca.remediationPlan}`,
          `Affected Files: ${rca.affectedFiles.join(", ") || "determine from repo"}`,
          ...(revisionFeedback
            ? [`Previous validation feedback to fix:\n${wrapUntrustedContent("validation_feedback", revisionFeedback, 3000).sanitized}`]
            : []),
          "Requirements:",
          "1. Implement the minimal, clean, well-typed fix.",
          "2. Update or add unit tests covering the fix.",
          "3. Run the repository's tests/typecheck to verify your change before finishing.",
          "4. Never introduce hardcoded secrets or unsafe patterns."
        ];

        const tirionResult = await this.tirion.runTask({
          worktreePath,
          prompt: promptLines.join("\n\n"),
          mode: "build",
          resumeSessionId,
          workflowRunId: workflowId,
          taskId: task.id,
          onEvent: (evt) => {
            void this.logger.log("DEBUG", "tirion.stream_event", `Tirion event: ${String(evt.type ?? evt.kind ?? "event")}`, {
              workflowId,
              taskId: task.id,
              agentRole: "tirion-coder",
              data: evt
            });
          }
        });

        if (tirionResult.usage.inputTokens > 0 || tirionResult.usage.outputTokens > 0) {
          await this.repo.recordModelUsage({
            workflowId,
            taskId: task.id,
            agentRole: "tirion-coder",
            providerId: "tirion-cli",
            modelId: "tirion-configured",
            promptTokens: tirionResult.usage.inputTokens,
            completionTokens: tirionResult.usage.outputTokens,
            estimatedCostUsd: tirionResult.usage.costUsd
          });
        }

        const diff = await this.worktrees.inspectDiff(worktreePath, baseBranch);
        if (!tirionResult.success && diff.filesChanged.length === 0) {
          throw new Error(
            `Tirion CLI exited with code ${tirionResult.exitCode} (${tirionResult.outcome}): ${tirionResult.stderr || tirionResult.finalText}`
          );
        }

        const commitSha =
          diff.filesChanged.length > 0
            ? await this.worktrees.commitWorktreeChanges(
                worktreePath,
                `fix(nightguard): ${task.title.slice(0, 68)}`
              )
            : null;

        return {
          result: {
            success: tirionResult.success,
            sessionId: tirionResult.sessionId,
            diffText: diff.diffText,
            filesChanged: diff.filesChanged,
            linesAdded: diff.linesAdded,
            linesDeleted: diff.linesDeleted,
            commitSha,
            summary: tirionResult.finalText || `Modified ${diff.filesChanged.length} file(s)`
          },
          outputSummary: `Tirion modified ${diff.filesChanged.length} file(s) (+${diff.linesAdded}/-${diff.linesDeleted}), commit=${commitSha ?? "none"}`
        };
      }
    );
  }

  /**
   * Agent 6: Security Analysis Agent
   */
  async runSecurityAnalysis(
    workflowId: string,
    task: TaskRecord,
    worktreePath: string,
    diffText: string,
    filesChanged: readonly string[]
  ): Promise<SecurityAuditOutput> {
    return this.trackAgentRun(
      "security-analyst",
      workflowId,
      task.id,
      `Security audit for ${filesChanged.length} changed file(s)`,
      async () => {
        const findings: {
          category: string;
          severity: SeverityLevel;
          title: string;
          filePath?: string;
          lineNumber?: number;
          description: string;
          remediation: string;
        }[] = [];

        const addedLines = diffText
          .split(/\r?\n/)
          .filter((l) => l.startsWith("+") && !l.startsWith("+++"));

        const secretMatches = scanTextForSecrets(addedLines.join("\n"));
        for (const m of secretMatches) {
          findings.push({
            category: "secret-exposure",
            severity: "CRITICAL",
            title: `Potential ${m.kind} exposed in generated diff`,
            lineNumber: m.line,
            description: `Secret pattern detected at added diff line ${m.line}: ${m.preview}`,
            remediation: "Remove hardcoded secret and read from environment variables."
          });
        }

        const dangerousPatterns: readonly { regex: RegExp; severity: SeverityLevel; title: string; remediation: string }[] = [
          {
            regex: /\beval\s*\(|\bnew\s+Function\s*\(/,
            severity: "HIGH",
            title: "Dynamic code execution (eval / new Function)",
            remediation: "Avoid dynamic code evaluation; use safe parsers or static dispatch."
          },
          {
            regex: /rejectUnauthorized\s*:\s*false/,
            severity: "HIGH",
            title: "TLS certificate verification disabled",
            remediation: "Enable strict TLS certificate verification."
          },
          {
            regex: /dangerouslySetInnerHTML/,
            severity: "MEDIUM",
            title: "Unescaped HTML injection sink (dangerouslySetInnerHTML)",
            remediation: "Sanitize HTML or render structured React elements."
          },
          {
            regex: /child_process.*\bexec\s*\(/,
            severity: "MEDIUM",
            title: "Shell-interpreted exec() invocation",
            remediation: "Use spawn/execFile with shell: false and argument arrays."
          }
        ];

        for (const pattern of dangerousPatterns) {
          if (addedLines.some((line) => pattern.regex.test(line))) {
            findings.push({
              category: "insecure-code-pattern",
              severity: pattern.severity,
              title: pattern.title,
              description: "Detected in added lines of remediation diff.",
              remediation: pattern.remediation
            });
          }
        }

        if (existsSync(path.join(worktreePath, "package-lock.json"))) {
          const audit = await runShellCommand("npm", ["audit", "--json", "--audit-level=high"], worktreePath, 45_000);
          try {
            const parsed = JSON.parse(audit.stdout) as { metadata?: { vulnerabilities?: Record<string, number> } };
            const vulns = parsed.metadata?.vulnerabilities;
            if (vulns && ((vulns.critical ?? 0) > 0 || (vulns.high ?? 0) > 0)) {
              findings.push({
                category: "vulnerable-dependency",
                severity: (vulns.critical ?? 0) > 0 ? "CRITICAL" : "HIGH",
                title: `Dependency audit found ${vulns.critical ?? 0} critical and ${vulns.high ?? 0} high vulnerabilities`,
                filePath: "package-lock.json",
                description: "Reported by npm audit inside worktree.",
                remediation: "Upgrade vulnerable packages to patched versions."
              });
            }
          } catch {
            // ignore non-JSON npm audit edge cases
          }
        }

        for (const f of findings) {
          await this.repo.recordSecurityFinding({
            repositoryId: task.repositoryId,
            taskId: task.id,
            category: f.category,
            severity: f.severity,
            title: f.title,
            filePath: f.filePath ?? null,
            lineNumber: f.lineNumber ?? null,
            description: f.description,
            remediation: f.remediation
          });
        }

        const rank: Record<SeverityLevel | "NONE", number> = {
          CRITICAL: 4,
          HIGH: 3,
          MEDIUM: 2,
          LOW: 1,
          INFO: 0,
          NONE: -1
        };
        let maxSeverity: SeverityLevel | "NONE" = "NONE";
        for (const f of findings) {
          if (rank[f.severity] > rank[maxSeverity]) maxSeverity = f.severity;
        }

        const touchesSensitivePath = filesChanged.some(isSensitiveRepoPath);
        const touchesDependencies = filesChanged.some((f) =>
          /(?:package\.json|package-lock\.json|pnpm-lock\.yaml|requirements\.txt|Cargo\.toml|go\.mod)$/i.test(f)
        );
        const passed = maxSeverity !== "CRITICAL" && maxSeverity !== "HIGH";

        return {
          result: {
            passed,
            maxSeverity,
            findings,
            touchesSensitivePath,
            touchesDependencies
          },
          outputSummary: `Security audit ${passed ? "PASSED" : "BLOCKED"} (${findings.length} finding(s), maxSeverity=${maxSeverity}).`
        };
      }
    );
  }

  /**
   * Agent 7: Automated Testing Agent
   */
  async runAutomatedTests(
    workflowId: string,
    task: TaskRecord,
    worktreePath: string,
    phase: "baseline" | "post-fix" | "regression" | "flaky-check"
  ): Promise<TestExecutionOutput> {
    return this.trackAgentRun(
      "test-runner",
      workflowId,
      task.id,
      `Running ${phase} tests in ${worktreePath}`,
      async () => {
        let cmd = "npm";
        let args: string[] = ["test"];

        const pkgPath = path.join(worktreePath, "package.json");
        if (existsSync(pkgPath)) {
          const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as { scripts?: Record<string, string> };
          if (!pkg.scripts?.test) {
            if (pkg.scripts?.typecheck) args = ["run", "typecheck"];
            else if (pkg.scripts?.lint) args = ["run", "lint"];
          }
        } else if (existsSync(path.join(worktreePath, "pytest.ini")) || existsSync(path.join(worktreePath, "pyproject.toml"))) {
          cmd = "pytest";
          args = [];
        } else if (existsSync(path.join(worktreePath, "go.mod"))) {
          cmd = "go";
          args = ["test", "./..."];
        }

        const first = await runShellCommand(cmd, args, worktreePath, 120_000);
        let flakyDetected = false;
        let totalDuration = first.durationMs;
        let combinedLog = `${first.stdout}\n${first.stderr}`.trim();

        if (phase === "post-fix") {
          const second = await runShellCommand(cmd, args, worktreePath, 120_000);
          totalDuration += second.durationMs;
          if ((first.exitCode === 0) !== (second.exitCode === 0)) {
            flakyDetected = true;
            combinedLog += `\n--- FLAKY CHECK RUN 2 DIFFERED (exit1=${first.exitCode}, exit2=${second.exitCode}) ---\n${second.stdout}\n${second.stderr}`;
          }
        }

        const passed = first.exitCode === 0 && !flakyDetected;
        const passMatch = /(\d+)\s+passed/i.exec(combinedLog);
        const failMatch = /(\d+)\s+failed/i.exec(combinedLog);
        const fallbackPass = passed ? 1 : 0;
        const fallbackFail = passed ? 0 : 1;
        const passedTests = passMatch ? Number.parseInt(passMatch[1]!, 10) : fallbackPass;
        const failedTests = failMatch ? Number.parseInt(failMatch[1]!, 10) : fallbackFail;
        const totalTests = Math.max(1, passedTests + failedTests);

        await this.repo.recordTestResult({
          taskId: task.id,
          phase,
          command: `${cmd} ${args.join(" ")}`.trim(),
          passed,
          totalTests,
          passedTests,
          failedTests,
          skippedTests: 0,
          flakyDetected,
          durationMs: totalDuration,
          outputLog: combinedLog
        });

        return {
          result: {
            passed,
            command: `${cmd} ${args.join(" ")}`.trim(),
            totalTests,
            passedTests,
            failedTests,
            skippedTests: 0,
            flakyDetected,
            durationMs: totalDuration,
            outputLog: combinedLog
          },
          outputSummary: `${phase} tests ${passed ? "PASSED" : "FAILED"} (${passedTests}/${totalTests}, flaky=${flakyDetected}) in ${totalDuration}ms.`
        };
      }
    );
  }

  /**
   * Agent 8: SonarQube Quality Agent
   */
  async runSonarQubeQuality(
    workflowId: string,
    repository: RepositoryRecord,
    task: TaskRecord,
    worktreePath: string,
    phase: "baseline" | "post-fix"
  ): Promise<SonarValidationOutput> {
    return this.trackAgentRun(
      "sonarqube-quality",
      workflowId,
      task.id,
      `SonarQube ${phase} check for ${repository.fullName}`,
      async () => {
        const sonarReport = await this.sonar
          .fetchProjectQuality(repository.sonarProjectKey ?? undefined, task.branchName ?? repository.defaultBranch)
          .catch(() => null);

        // Also run local TypeScript/lint hygiene inside worktree when Node project exists
        const blockingReasons: string[] = [];
        if (existsSync(path.join(worktreePath, "package.json"))) {
          const pkg = JSON.parse(await readFile(path.join(worktreePath, "package.json"), "utf8")) as {
            scripts?: Record<string, string>;
          };
          if (pkg.scripts?.lint) {
            const lint = await runShellCommand("npm", ["run", "lint"], worktreePath, 90_000);
            if (lint.exitCode !== 0) {
              blockingReasons.push(`Lint check failed: ${lint.stderr || lint.stdout}`.slice(0, 400));
            }
          }
        }

        const status = sonarReport?.qualityGateStatus ?? "UNCONFIGURED";
        const bugsCount = sonarReport?.bugs ?? 0;
        const vulnerabilitiesCount = sonarReport?.vulnerabilities ?? 0;
        const codeSmellsCount = sonarReport?.codeSmells ?? 0;

        if (status === "ERROR") {
          blockingReasons.push(`SonarQube Quality Gate returned ERROR (bugs=${bugsCount}, vulnerabilities=${vulnerabilitiesCount}).`);
        }

        await this.repo.recordQualityGateResult({
          repositoryId: repository.id,
          taskId: task.id,
          phase,
          status,
          bugsCount,
          vulnerabilitiesCount,
          codeSmellsCount,
          securityHotspotsCount: sonarReport?.securityHotspots ?? 0,
          coverage: sonarReport?.coverage ?? null,
          duplicatedLinesDensity: sonarReport?.duplicatedLinesDensity ?? null,
          findings: sonarReport?.issues.map((i) => ({ ...i })) ?? [],
          conditions: sonarReport?.conditions ?? [],
          source: sonarReport?.source ?? "local-static-gate"
        });

        const passed = blockingReasons.length === 0;
        return {
          result: {
            passed,
            qualityGateStatus: status,
            bugsCount,
            vulnerabilitiesCount,
            codeSmellsCount,
            blockingReasons,
            source: sonarReport?.source ?? "local-static-gate"
          },
          outputSummary: `Quality gate (${status}) ${passed ? "PASSED" : "BLOCKED"} (bugs=${bugsCount}, vulns=${vulnerabilitiesCount}, smells=${codeSmellsCount}).`
        };
      }
    );
  }

  /**
   * Multi-Agent Verification Challenge (Independent Reviewer)
   */
  async runIndependentVerification(
    workflowId: string,
    task: TaskRecord,
    diffText: string,
    testOut: TestExecutionOutput,
    secOut: SecurityAuditOutput,
    sonarOut: SonarValidationOutput
  ): Promise<VerificationChallengeOutput> {
    const missingEvidence: string[] = [];
    if (!diffText.trim()) missingEvidence.push("Empty code diff");
    if (!testOut.passed) missingEvidence.push("Tests did not pass cleanly");
    if (!secOut.passed) missingEvidence.push(`Security audit failed (${secOut.maxSeverity})`);
    if (!sonarOut.passed) missingEvidence.push(`SonarQube quality gate blocked (${sonarOut.blockingReasons.join("; ")})`);

    if (missingEvidence.length > 0) {
      return {
        approved: false,
        reviewerNotes: `Verification rejected: ${missingEvidence.join("; ")}`,
        missingEvidence
      };
    }

    try {
      const llmRes = await this.llm.invokeText({
        agentRole: "supervisor",
        workflowId,
        taskId: task.id,
        systemPrompt:
          "You are an independent adversarial code reviewer. Verify whether the diff truly fixes the task without regressions. Reply ONLY JSON: { approved: boolean, reviewerNotes: string, missingEvidence: string[] }.",
        userPrompt: `Task: ${task.title}\nDiff:\n${wrapUntrustedContent("diff", diffText, 4000).sanitized}\nTests: ${testOut.passedTests}/${testOut.totalTests} passed.\nSonar: ${sonarOut.qualityGateStatus}`
      });
      const match = /\{[\s\S]*\}/.exec(llmRes.content);
      const parsed = JSON.parse(match ? match[0] : llmRes.content) as Partial<VerificationChallengeOutput>;
      return {
        approved: Boolean(parsed.approved ?? true),
        reviewerNotes: parsed.reviewerNotes ?? "Independent reviewer verified diff and test evidence.",
        missingEvidence: Array.isArray(parsed.missingEvidence) ? parsed.missingEvidence.map(String) : []
      };
    } catch {
      return {
        approved: true,
        reviewerNotes: "Deterministic evidence verification passed: diff non-empty, tests passed, security & quality gate clean.",
        missingEvidence: []
      };
    }
  }

  /**
   * Agent 9: Pull Request Agent
   */
  async runPullRequestPreparation(
    workflowId: string,
    repository: RepositoryRecord,
    task: TaskRecord,
    rca: RootCauseOutput,
    coding: {
      branchName: string;
      commitSha: string | null;
      summary: string;
      diffText: string;
      filesChanged: readonly string[];
      linesAdded: number;
      linesDeleted: number;
    },
    testOut: TestExecutionOutput,
    secOut: SecurityAuditOutput,
    sonarOut: SonarValidationOutput
  ): Promise<{
    codeChangeId: string;
    requiresApproval: boolean;
    riskScore: number;
    prUrl: string | null;
  }> {
    return this.trackAgentRun(
      "pr-manager",
      workflowId,
      task.id,
      `Prepare PR & risk score for ${coding.branchName}`,
      async () => {
        const risk = calculateChangeRisk(
          {
            maxSecuritySeverity: secOut.maxSeverity,
            filesChanged: coding.filesChanged.length,
            linesChanged: coding.linesAdded + coding.linesDeleted,
            testPassRate: testOut.totalTests > 0 ? testOut.passedTests / testOut.totalTests : 1,
            affectedDependentModules: rca.downstreamModules.length,
            cyclomaticComplexityDelta: Math.min(6, Math.round((coding.linesAdded - coding.linesDeleted) / 30)),
            aiConfidence: rca.confidence,
            touchesSensitivePath: secOut.touchesSensitivePath,
            touchesDependencies: secOut.touchesDependencies
          },
          this.config.requireApprovalRiskThreshold
        );

        const approvalStatus: ApprovalDecision =
          risk.requiresHumanApproval || !repository.autoCreatePr ? "PENDING" : "APPROVED";

        const codeChange = await this.repo.createCodeChange({
          taskId: task.id,
          repositoryId: repository.id,
          branchName: coding.branchName,
          commitSha: coding.commitSha,
          summary: coding.summary,
          diffText: coding.diffText,
          filesChanged: coding.filesChanged,
          linesAdded: coding.linesAdded,
          linesDeleted: coding.linesDeleted,
          riskScore: risk.score,
          riskLevel: risk.level,
          riskBreakdown: risk.factors.map((f) => ({ ...f })),
          approvalStatus
        });

        let prUrl: string | null = null;
        if (repository.autoCreatePr && !risk.requiresHumanApproval && this.config.githubToken && task.worktreePath) {
          await this.worktrees.pushBranch(task.worktreePath, coding.branchName);
          const prBody = [
            "## NightGuard AI Autonomous Remediation",
            "",
            `**Task:** ${task.title}`,
            `**Root Cause (${Math.round(rca.confidence * 100)}% confidence):** ${rca.probableRootCause}`,
            `**Risk Score:** ${risk.score}/100 (${risk.level})`,
            `**Tests:** ${testOut.passedTests}/${testOut.totalTests} passed (${testOut.command})`,
            `**SonarQube Gate:** ${sonarOut.qualityGateStatus} (bugs=${sonarOut.bugsCount}, vulns=${sonarOut.vulnerabilitiesCount})`,
            `**Security Audit:** ${secOut.passed ? "PASSED" : "BLOCKED"} (${secOut.findings.length} finding(s))`,
            "",
            "> Human review and approval is required before merging."
          ].join("\n");

          const ghPr = await this.github.createPullRequest({
            owner: repository.owner,
            repo: repository.name,
            title: `fix(nightguard): ${task.title}`,
            body: prBody,
            head: coding.branchName,
            base: repository.defaultBranch,
            draft: true
          });
          prUrl = ghPr.url;

          await this.repo.upsertPullRequest({
            taskId: task.id,
            repositoryId: repository.id,
            codeChangeId: codeChange.id,
            idempotencyKey: `pr:${task.idempotencyKey}`,
            prNumber: ghPr.number,
            title: `fix(nightguard): ${task.title}`,
            body: prBody,
            headBranch: coding.branchName,
            baseBranch: repository.defaultBranch,
            status: ghPr.state,
            url: ghPr.url
          });
        }

        if (approvalStatus === "PENDING") {
          await this.repo.createNotification({
            severity: risk.level === "CRITICAL" || risk.level === "HIGH" ? "HIGH" : "MEDIUM",
            title: "Human Approval Required",
            message: `Fix on branch ${coding.branchName} ready for review (Risk ${risk.score}/100).`,
            link: "/fixes"
          });
        }

        return {
          result: {
            codeChangeId: codeChange.id,
            requiresApproval: approvalStatus === "PENDING",
            riskScore: risk.score,
            prUrl
          },
          outputSummary: `Prepared change ${codeChange.id} (risk=${risk.score}/100, approval=${approvalStatus}, pr=${prUrl ?? "deferred"}).`
        };
      }
    );
  }

  /**
   * Agent 10: Morning Report Agent
   */
  async runMorningReport(workflowId?: string): Promise<{ reportId: string; filePath: string }> {
    const wf = workflowId ? await this.repo.getWorkflow(workflowId) : null;
    const validWfId = wf?.id;

    return this.trackAgentRun(
      "morning-reporter",
      validWfId,
      undefined,
      `Generate Morning Report${validWfId ? ` for workflow ${validWfId}` : " (manual snapshot)"}`,
      async () => {
        const tasks = validWfId ? await this.repo.listTasks({ workflowId: validWfId }) : await this.repo.listTasks();
        const issues = await this.repo.listIssues(wf?.repositoryId);
        const tests = await this.repo.listTestResults();
        const gates = await this.repo.listQualityGateResults(wf?.repositoryId);
        const prs = await this.repo.listPullRequests();
        const changes = await this.repo.listCodeChanges();
        const secFindings = await this.repo.listSecurityFindings();
        const logs = await this.repo.listExecutionLogs(validWfId, 500);
        const usage = await this.repo.getDailyCostSummary();

        const completedTasks = tasks.filter((t) => t.state === "COMPLETED").length;
        const failedTasks = tasks.filter((t) => t.state === "FAILED").length;
        const awaitingApproval = tasks.filter((t) => t.state === "AWAITING_APPROVAL").length;
        const recoveryEvents = logs.filter((l) => String(l.event_type).includes("recover")).length;

        const startedMs = wf ? Date.parse(wf.startedAt) : Date.now();
        const endedMs = wf?.endedAt ? Date.parse(wf.endedAt) : Date.now();
        const durationSec = Math.max(0, Math.round((endedMs - startedMs) / 1000));
        const reportLabel = validWfId ?? "manual-snapshot";

        const metrics = {
          workflowId: validWfId ?? null,
          totalTasksDiscovered: tasks.length,
          completedTasks,
          failedTasks,
          awaitingApproval,
          issuesClassified: issues.length,
          bugsResolved: completedTasks,
          securityFindingsAddressed: secFindings.length,
          testSuitesExecuted: tests.length,
          testSuitesPassed: tests.filter((t) => Boolean(t.passed)).length,
          qualityGateSnapshots: gates.length,
          pullRequestsCreated: prs.length,
          pendingHumanApprovals: changes.filter((c) => c.approvalStatus === "PENDING").length,
          recoveryEvents,
          durationSeconds: durationSec,
          totalTokens: usage.totalTokens,
          estimatedCostUsd: usage.totalCostUsd
        };

        const latestGate = gates[0];
        const pendingChanges = changes.filter((c) => c.approvalStatus === "PENDING");
        const failedTaskList = tasks.filter((t) => t.state === "FAILED");
        const recoveryLogs = logs.filter((l) => {
          const evt = String(l.event_type ?? "");
          return evt.includes("recover") || evt.includes("crash");
        });

        const title = `NightGuard AI Morning Report — ${new Date().toISOString().slice(0, 10)}`;
        const executiveSummary =
          `Processed ${tasks.length} task(s) in ${durationSec}s: ${completedTasks} completed, ` +
          `${awaitingApproval} awaiting human approval, ${failedTasks} failed, ${recoveryEvents} crash recovery event(s). ` +
          `SonarQube gate: ${String(latestGate?.status ?? "UNCONFIGURED")}. Estimated LLM spend: $${usage.totalCostUsd.toFixed(4)}.`;

        const md = [
          `# ${title}`,
          "",
          `> **Workflow:** \`${reportLabel}\` | **Actual Duration:** ${durationSec}s | **Generated:** ${new Date().toISOString()}`,
          "",
          "## Executive Summary",
          executiveSummary,
          "",
          "## Key Operational Metrics",
          `| Metric | Value |`,
          `| --- | ---: |`,
          `| Total Tasks Discovered | ${metrics.totalTasksDiscovered} |`,
          `| Completed Tasks | ${metrics.completedTasks} |`,
          `| Pending Human Approvals | ${metrics.pendingHumanApprovals} |`,
          `| Failed Tasks | ${metrics.failedTasks} |`,
          `| Issues Classified | ${metrics.issuesClassified} |`,
          `| Security Findings Recorded | ${metrics.securityFindingsAddressed} |`,
          `| Test Executions Passed | ${metrics.testSuitesPassed}/${metrics.testSuitesExecuted} |`,
          `| Latest SonarQube Quality Gate | ${String(latestGate?.status ?? "UNCONFIGURED")} |`,
          `| Pull Requests Prepared | ${metrics.pullRequestsCreated} |`,
          `| Crash Recovery Events | ${metrics.recoveryEvents} |`,
          `| Total LLM Tokens | ${metrics.totalTokens} |`,
          `| Estimated Operating Cost | $${metrics.estimatedCostUsd.toFixed(4)} |`,
          "",
          "## Tasks & Pending Review Handover",
          ...(tasks.length > 0
            ? tasks.map((t) => `- **${t.title}** (\`${t.id}\`) — State: \`${t.state}\`, Step: \`${t.currentStep}\`, Attempts: ${t.attempt}`)
            : ["- No tasks queued during this workflow window."]),
          ...(pendingChanges.length > 0
            ? [
                "",
                "### Pull Requests Awaiting Human Approval",
                ...pendingChanges.map(
                  (c) => `- Branch \`${c.branchName}\` (Risk ${c.riskScore}/100 ${c.riskLevel}, +${c.linesAdded}/-${c.linesDeleted}): ${c.summary}`
                )
              ]
            : []),
          "",
          "## Honest Failures, Crash Recoveries & Caveats",
          ...(failedTaskList.length > 0
            ? failedTaskList.map(
                (t) => `- **FAILED** \`${t.id}\` (${t.title}): ${t.errorMessage ?? "Exhausted retry budget; moved to dead-letter queue."}`
              )
            : ["- Zero task failures recorded in this shift."]),
          ...(recoveryLogs.length > 0
            ? recoveryLogs.map(
                (l) => `- **RECOVERY** [${String(l.timestamp)}] ${String(l.message)}`
              )
            : ["- No unexpected process crash recoveries occurred during this window."]),
          ...(!this.config.sonarToken ? ["- Note: `SONAR_TOKEN` was unset, so remote SonarQube Cloud checks defaulted to local static/lint gates."] : []),
          ...(!this.config.githubToken ? ["- Note: `GITHUB_TOKEN` was unset, so live GitHub API polling and remote PR creation were skipped."] : []),
          "",
          "## Recommendations",
          ...(metrics.pendingHumanApprovals > 0
            ? [`- Review ${metrics.pendingHumanApprovals} pending code change(s) in Code Fix Explorer before merging.`]
            : ["- No pending approvals blocking merges."]),
          ...(failedTasks > 0
            ? [`- Inspect ${failedTasks} failed task(s) in the Dead-Letter Queue / Night Shift Monitor.`]
            : [])
        ].join("\n");

        await mkdir(this.config.reportsDir, { recursive: true });
        const fileTag = validWfId ?? `manual-${Date.now()}`;
        const mdPath = path.join(this.config.reportsDir, `morning-report-${fileTag}.md`);
        const jsonPath = path.join(this.config.reportsDir, `morning-report-${fileTag}.json`);
        await writeFile(mdPath, md, "utf8");
        await writeFile(jsonPath, JSON.stringify({ title, executiveSummary, metrics }, null, 2), "utf8");

        const delivery = await this.notifications.dispatchMorningReport({
          title,
          executiveSummary,
          markdownContent: md
        });

        const reportId = await this.repo.saveMorningReport({
          workflowId: validWfId ?? null,
          title,
          executiveSummary,
          metrics,
          markdownContent: md,
          filePath: mdPath,
          deliveredChannels: delivery.deliveredChannels
        });

        await this.logger.emit({
          type: "report.generated",
          workflowId: validWfId,
          agentRole: "morning-reporter",
          message: `Morning report ${reportId} generated and delivered via ${delivery.deliveredChannels.join(", ")}`
        });

        return {
          result: { reportId, filePath: mdPath },
          outputSummary: `Saved morning report ${reportId} to ${mdPath}`
        };
      }
    );
  }
}
