import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import {
  createOmega,
  defineWorkflow,
  jsonObjectSchema,
  outputStep,
  runOmegaDurableTaskEpoch,
  tool,
  toolStep,
  type OmegaDurableTaskStepDefinition
} from "@future-agi/omega-core";
import { redactSecrets, type AgentRole, type LiveEvent } from "@nightguard/shared";
import type { AppConfig } from "../config/env.js";
import type { OmegaDurableInfrastructure } from "../db/omega-stores.js";
import type { NightGuardRepository, RepositoryRecord, TaskRecord } from "../db/repository.js";
import type { GitWorktreeManager } from "../integrations/git-worktree.js";
import type { AgentProgressLogger, RootCauseOutput, TestExecutionOutput } from "../agents/contracts.js";
import type { NightGuardAgentSuite } from "../agents/specialists.js";

export interface StepHookObserver {
  onBeforeStep?: (stepName: string, task: TaskRecord) => Promise<void>;
  onAfterStep?: (stepName: string, task: TaskRecord) => Promise<void>;
}

export class ShiftLogger implements AgentProgressLogger {
  private readonly listeners = new Set<(event: LiveEvent) => void>();

  constructor(
    private readonly repo: NightGuardRepository,
    private readonly config: AppConfig
  ) {}

  subscribe(listener: (event: LiveEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async emit(event: Omit<LiveEvent, "id" | "timestamp">): Promise<void> {
    const full: LiveEvent = {
      id: `evt_${randomUUID()}`,
      timestamp: new Date().toISOString(),
      ...event,
      message: redactSecrets(event.message)
    };
    for (const listener of this.listeners) {
      try {
        listener(full);
      } catch {
        // ignore broken websocket subscribers
      }
    }

    if (full.workflowId) {
      await this.appendRunLogs(full.workflowId, full, `${full.timestamp} [${full.workflowId}] [${full.agentRole ?? "system"}]${full.taskId ? ` [${full.taskId}]` : ""} ${full.type}: ${full.message}`);
    }
  }

  async log(
    level: "INFO" | "WARN" | "ERROR" | "DEBUG",
    eventType: string,
    message: string,
    meta: { workflowId?: string; taskId?: string; agentRole?: AgentRole; data?: Record<string, unknown> } = {}
  ): Promise<void> {
    const safeMsg = redactSecrets(message);
    await this.repo.appendExecutionLog({
      workflowId: meta.workflowId ?? null,
      taskId: meta.taskId ?? null,
      agentRole: meta.agentRole ?? null,
      level,
      eventType,
      message: safeMsg,
      data: meta.data ?? {}
    });

    const event: LiveEvent = {
      id: `evt_${randomUUID()}`,
      timestamp: new Date().toISOString(),
      type: "log.entry",
      workflowId: meta.workflowId,
      taskId: meta.taskId,
      agentRole: meta.agentRole,
      message: `[${level}] ${safeMsg}`,
      payload: { level, eventType, ...(meta.data ?? {}) }
    };

    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // ignore
      }
    }

    if (meta.workflowId) {
      await this.appendRunLogs(meta.workflowId, event, `${event.timestamp} [${meta.workflowId}] [${meta.agentRole ?? "system"}]${meta.taskId ? ` [${meta.taskId}]` : ""} ${eventType} ${event.message}`);
    }
  }

  private async appendRunLogs(workflowId: string, entry: unknown, textLine: string): Promise<void> {
    try {
      const dir = path.join(this.config.runsDir, workflowId);
      await mkdir(dir, { recursive: true });
      await Promise.all([
        appendFile(path.join(dir, "execution.jsonl"), `${JSON.stringify(entry)}\n`, "utf8"),
        appendFile(path.join(dir, "night-shift.log"), `${textLine}\n`, "utf8"),
        appendFile(path.join(this.config.runsDir, "night-shift.log"), `${textLine}\n`, "utf8")
      ]);
    } catch {
      // filesystem append best-effort; primary audit is in DB
    }
  }
}

export class DurableRemediationOrchestrator {
  constructor(
    private readonly config: AppConfig,
    private readonly repo: NightGuardRepository,
    private readonly omegaInfra: OmegaDurableInfrastructure,
    private readonly agents: NightGuardAgentSuite,
    private readonly worktrees: GitWorktreeManager,
    private readonly logger: ShiftLogger
  ) {}

  /**
   * Executes a single remediation task through Omega's durable workflow + checkpointed task journal.
   * When restarted after a crash, completed steps replay deterministically from the journal without
   * repeating side effects (worktree creation, Tirion edits, git commits, or PR creation).
   */
  async executeTaskDurably(
    workflowId: string,
    repository: RepositoryRecord,
    initialTask: TaskRecord,
    options: {
      localMirrorSource?: string;
      observer?: StepHookObserver;
      customCodingStep?: (ctx: {
        task: TaskRecord;
        worktreePath: string;
        rca: RootCauseOutput;
        feedback?: string;
      }) => Promise<{
        sessionId: string | null;
        diffText: string;
        filesChanged: readonly string[];
        linesAdded: number;
        linesDeleted: number;
        commitSha: string | null;
        summary: string;
      }>;
    } = {}
  ): Promise<TaskRecord> {
    let task = initialTask;
    if (task.state === "COMPLETED" || task.state === "CANCELLED") {
      await this.logger.log("INFO", "task.skipped_completed", `Skipping already terminal task ${task.id} (${task.state})`, {
        workflowId,
        taskId: task.id,
        agentRole: "supervisor"
      });
      return task;
    }

    const existingCp = await this.repo.getLatestTaskCheckpoint(task.id);
    if (existingCp) {
      await this.logger.log(
        "INFO",
        "task.recovered_from_checkpoint",
        `Resuming task ${task.id} from checkpoint #${existingCp.sequence} (${existingCp.stepName})`,
        { workflowId, taskId: task.id, agentRole: "supervisor", data: { checkpointId: existingCp.id } }
      );
      await this.logger.emit({
        type: "workflow.recovered",
        workflowId,
        taskId: task.id,
        agentRole: "supervisor",
        message: `Recovered task '${task.title}' from checkpoint #${existingCp.sequence} (${existingCp.stepName})`
      });
    }

    if (task.state === "PENDING") {
      task = await this.repo.transitionTaskState(task.id, "QUEUED", {
        currentStep: "QUEUED",
        assignedAgent: "supervisor"
      });
      await this.emitTaskTransition(workflowId, task);
    }

    if (task.state === "QUEUED" || task.state === "RETRYING") {
      const freshAttemptDelta = existingCp ? 0 : 1;
      const attemptDelta = task.state === "RETRYING" ? 1 : freshAttemptDelta;
      task = await this.repo.transitionTaskState(task.id, "RUNNING", {
        assignedAgent: "supervisor",
        attempt: task.attempt + attemptDelta
      });
      await this.emitTaskTransition(workflowId, task);
    }

    const branchName =
      task.branchName ?? `nightguard/${task.id.replace(/[^A-Za-z0-9-]/g, "-")}`;
    const epochId = `epoch_${task.id}_v1`;

    // Define Omega tool steps + durable workflow graph for observability and Omega checkpoint persistence
    const recordCheckpoint = async (stepName: string, state: Record<string, unknown>, omegaCheckpointId?: string) => {
      const cp = await this.repo.saveTaskCheckpoint({
        taskId: task.id,
        workflowId,
        omegaCheckpointId: omegaCheckpointId ?? null,
        stepName,
        state
      });
      await this.logger.emit({
        type: "task.checkpoint",
        workflowId,
        taskId: task.id,
        agentRole: "supervisor",
        message: `Checkpoint #${cp.sequence} saved at step ${stepName}`,
        payload: { sequence: cp.sequence, stepName }
      });
    };

    const prepareStep = tool({
      name: "prepare_isolated_worktree",
      description: "Clones or updates the mirror and creates an isolated remediation git worktree.",
      inputSchema: jsonObjectSchema({ taskId: "string" }),
      execute: async () => {
        await options.observer?.onBeforeStep?.("PREPARE_WORKTREE", task);
        const mirrorPath = await this.worktrees.ensureRepoMirror(
          repository.owner,
          repository.name,
          repository.defaultBranch,
          options.localMirrorSource
        );
        const worktreePath = await this.worktrees.createIsolatedWorktree(
          mirrorPath,
          branchName,
          repository.defaultBranch
        );
        task = await this.repo.transitionTaskState(task.id, "RUNNING", {
          currentStep: "PREPARE_WORKTREE",
          branchName,
          worktreePath
        });
        await recordCheckpoint("PREPARE_WORKTREE", { branchName, worktreePath });
        await options.observer?.onAfterStep?.("PREPARE_WORKTREE", task);
        return { branchName, worktreePath };
      }
    });

    const finalizeStep = tool({
      name: "finalize_omega_workflow_state",
      description: "Records completion metadata on the Omega workflow thread.",
      inputSchema: jsonObjectSchema({ taskId: "string" }),
      execute: async () => ({ taskId: task.id, workflowId, status: "orchestrated" })
    });

    const omegaWorkflow = defineWorkflow({
      id: `nightguard_task_${task.id}`,
      name: `NightGuard Remediation: ${task.title}`,
      steps: [
        toolStep("prepare", prepareStep, { arguments: { taskId: task.id } }),
        toolStep("finalize", finalizeStep, { arguments: { taskId: task.id } }),
        outputStep("final", { inputFrom: "nodes.finalize" })
      ]
    });

    const omegaApp = createOmega({ tools: [prepareStep, finalizeStep] });

    try {
      // Execute Step 1..N through Omega Durable Task Journal so every side effect has an idempotency key
      const steps: OmegaDurableTaskStepDefinition[] = [
        {
          stepId: "prepare_worktree",
          stepKind: "activity",
          idempotencyKey: `${task.idempotencyKey}:prepare_worktree`,
          handler: async () => {
            const wfRun = await omegaApp.runWorkflow(
              omegaWorkflow,
              { taskId: task.id, branchName },
              {
                threadId: `task_thread_${task.id}`,
                checkpointer: this.omegaInfra.checkpointer
              }
            );
            if (wfRun.status === "failed") {
              const failedStep = wfRun.steps.find((s) => s.status === "failed");
              throw new Error(failedStep?.error ?? "Omega prepare workflow failed");
            }
            const rawStepOut = wfRun.steps.find((s) => s.nodeId === "prepare")?.output as
              | { content?: { branchName?: string; worktreePath?: string } }
              | { branchName?: string; worktreePath?: string }
              | undefined;
            const resolved =
              rawStepOut && "content" in rawStepOut && rawStepOut.content
                ? rawStepOut.content
                : (rawStepOut as { branchName?: string; worktreePath?: string } | undefined);
            if (!resolved?.worktreePath) {
              throw new Error("prepare_worktree did not return a worktreePath");
            }
            return { result: resolved as unknown as import("@future-agi/omega-core").JsonValue };
          }
        },
        {
          stepId: "baseline_tests",
          stepKind: "activity",
          idempotencyKey: `${task.idempotencyKey}:baseline_tests`,
          handler: async ({ priorResults }) => {
            await options.observer?.onBeforeStep?.("BASELINE_TESTS", task);
            const prep = priorResults.prepare_worktree as { worktreePath: string };
            task = await this.repo.transitionTaskState(task.id, "RUNNING", {
              currentStep: "BASELINE_TESTS",
              assignedAgent: "test-runner",
              worktreePath: prep.worktreePath
            });
            const baseline = await this.agents.runAutomatedTests(workflowId, task, prep.worktreePath, "baseline");
            await recordCheckpoint("BASELINE_TESTS", {
              passed: baseline.passed,
              command: baseline.command,
              durationMs: baseline.durationMs
            });
            await options.observer?.onAfterStep?.("BASELINE_TESTS", task);
            return { result: baseline as unknown as import("@future-agi/omega-core").JsonValue };
          }
        },
        {
          stepId: "root_cause_analysis",
          stepKind: "activity",
          idempotencyKey: `${task.idempotencyKey}:rca`,
          handler: async ({ priorResults }) => {
            await options.observer?.onBeforeStep?.("ROOT_CAUSE_ANALYSIS", task);
            const prep = priorResults.prepare_worktree as { worktreePath: string };
            const baseline = priorResults.baseline_tests as unknown as TestExecutionOutput;
            const issue = task.issueId ? await this.repo.getIssue(task.issueId) : null;
            task = await this.repo.transitionTaskState(task.id, "RUNNING", {
              currentStep: "ROOT_CAUSE_ANALYSIS",
              assignedAgent: "root-cause-analyst"
            });
            const rca = await this.agents.runRootCauseAnalysis(
              workflowId,
              task,
              issue,
              prep.worktreePath,
              baseline.outputLog
            );
            task = await this.repo.transitionTaskState(task.id, "RUNNING", { rca: rca as unknown as Record<string, unknown> });
            await recordCheckpoint("ROOT_CAUSE_ANALYSIS", { rca });
            await options.observer?.onAfterStep?.("ROOT_CAUSE_ANALYSIS", task);
            return { result: rca as unknown as import("@future-agi/omega-core").JsonValue };
          }
        },
        {
          stepId: "remediate_and_validate",
          stepKind: "activity",
          idempotencyKey: `${task.idempotencyKey}:remediate_and_validate`,
          handler: async ({ priorResults }) => {
            await options.observer?.onBeforeStep?.("TIRION_AND_VALIDATE", task);
            const prep = priorResults.prepare_worktree as { worktreePath: string; branchName: string };
            const rca = priorResults.root_cause_analysis as unknown as RootCauseOutput;

            let feedback: string | undefined;
            let resumeSessionId: string | undefined;
            const maxLoops = Math.max(1, this.config.maxTaskRetries);

            for (let attempt = 1; attempt <= maxLoops; attempt += 1) {
              task = await this.repo.transitionTaskState(task.id, "RUNNING", {
                currentStep: "TIRION_CODING",
                assignedAgent: "tirion-coder",
                attempt
              });
              await this.emitTaskTransition(workflowId, task);

              const coding = options.customCodingStep
                ? await options.customCodingStep({ task, worktreePath: prep.worktreePath, rca, feedback })
                : await this.agents.runTirionCoding(
                    workflowId,
                    task,
                    prep.worktreePath,
                    rca,
                    feedback,
                    resumeSessionId,
                    repository.defaultBranch
                  );
              resumeSessionId = coding.sessionId ?? resumeSessionId;

              await recordCheckpoint("TIRION_CODING", {
                attempt,
                commitSha: coding.commitSha,
                filesChanged: coding.filesChanged
              });

              task = await this.repo.transitionTaskState(task.id, "VALIDATING", {
                currentStep: "VALIDATION_GATE",
                assignedAgent: "test-runner"
              });
              await this.emitTaskTransition(workflowId, task);

              const [postTests, security, sonar] = await Promise.all([
                this.agents.runAutomatedTests(workflowId, task, prep.worktreePath, "post-fix"),
                this.agents.runSecurityAnalysis(
                  workflowId,
                  task,
                  prep.worktreePath,
                  coding.diffText,
                  coding.filesChanged
                ),
                this.agents.runSonarQubeQuality(workflowId, repository, task, prep.worktreePath, "post-fix")
              ]);

              const reviewer = await this.agents.runIndependentVerification(
                workflowId,
                task,
                coding.diffText,
                postTests,
                security,
                sonar
              );

              if (postTests.passed && security.passed && sonar.passed && reviewer.approved) {
                await recordCheckpoint("VALIDATION_PASSED", {
                  attempt,
                  testPass: true,
                  securityPass: true,
                  sonarPass: true
                });

                const prPrep = await this.agents.runPullRequestPreparation(
                  workflowId,
                  repository,
                  task,
                  rca,
                  {
                    branchName: prep.branchName,
                    commitSha: coding.commitSha,
                    summary: coding.summary,
                    diffText: coding.diffText,
                    filesChanged: coding.filesChanged,
                    linesAdded: coding.linesAdded,
                    linesDeleted: coding.linesDeleted
                  },
                  postTests,
                  security,
                  sonar
                );

                await options.observer?.onAfterStep?.("TIRION_AND_VALIDATE", task);
                return { result: prPrep as unknown as import("@future-agi/omega-core").JsonValue };
              }

              // Validation failed -> build diagnostic feedback and retry with exponential backoff
              feedback = [
                !postTests.passed ? `Test failures:\n${postTests.outputLog.slice(0, 1500)}` : "",
                !security.passed
                  ? `Security findings: ${security.findings.map((f) => `${f.severity} ${f.title}`).join("; ")}`
                  : "",
                !sonar.passed ? `SonarQube blocks: ${sonar.blockingReasons.join("; ")}` : "",
                !reviewer.approved ? `Reviewer critique: ${reviewer.reviewerNotes}` : ""
              ]
                .filter(Boolean)
                .join("\n\n");

              await this.logger.log(
                "WARN",
                "task.validation_retry",
                `Validation failed on attempt ${attempt}/${maxLoops}; returning diagnostics to Tirion.`,
                { workflowId, taskId: task.id, agentRole: "supervisor" }
              );

              if (attempt < maxLoops) {
                const backoffMs = Math.min(8000, 500 * 2 ** (attempt - 1));
                task = await this.repo.transitionTaskState(task.id, "RETRYING", {
                  currentStep: "RETRY_BACKOFF",
                  errorMessage: feedback.slice(0, 500)
                });
                await this.emitTaskTransition(workflowId, task);
                await new Promise((r) => setTimeout(r, backoffMs));
              } else {
                throw new Error(`Exhausted ${maxLoops} remediation retries: ${feedback.slice(0, 600)}`);
              }
            }
            throw new Error("Unreachable validation loop end");
          }
        }
      ];

      const existingRecords = await this.omegaInfra.taskJournal.list({ taskId: task.id, epochId });
      const takeOverStepIds = existingRecords
        .filter((rec) => rec.status === "started")
        .map((rec) => rec.stepId);

      const epochReceipt = await runOmegaDurableTaskEpoch({
        taskId: task.id,
        epochId,
        journal: this.omegaInfra.taskJournal,
        steps,
        ...(takeOverStepIds.length > 0 ? { takeOverStepIds } : {})
      });

      if (epochReceipt.status === "failed") {
        const failedStep = epochReceipt.steps.find((s) => s.status === "failed");
        throw new Error(failedStep?.error ?? epochReceipt.summary ?? "Durable task epoch failed");
      }

      const finalPrep = epochReceipt.steps.find((s) => s.stepId === "remediate_and_validate")?.result as
        | { requiresApproval?: boolean; codeChangeId?: string }
        | undefined;

      const finalState = finalPrep?.requiresApproval ? "AWAITING_APPROVAL" : "COMPLETED";
      task = await this.repo.transitionTaskState(task.id, finalState, {
        currentStep: finalState === "AWAITING_APPROVAL" ? "HUMAN_APPROVAL" : "DONE",
        assignedAgent: "pr-manager"
      });
      await recordCheckpoint(finalState, { completedAt: new Date().toISOString(), codeChangeId: finalPrep?.codeChangeId });
      await this.emitTaskTransition(workflowId, task);

      if (finalState === "COMPLETED" && task.issueId) {
        await this.repo.updateIssueStatus(task.issueId, "RESOLVED");
      }

      return task;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      task = await this.repo.transitionTaskState(task.id, "FAILED", {
        currentStep: "FAILED",
        errorMessage: redactSecrets(msg)
      });
      await this.repo.moveToDeadLetterQueue(task, msg);
      await this.emitTaskTransition(workflowId, task);
      await this.logger.log("ERROR", "task.dead_lettered", `Task ${task.id} moved to DLQ: ${msg}`, {
        workflowId,
        taskId: task.id,
        agentRole: "supervisor"
      });
      return task;
    }
  }

  private async emitTaskTransition(workflowId: string, task: TaskRecord): Promise<void> {
    await this.logger.emit({
      type: "task.transition",
      workflowId,
      taskId: task.id,
      agentRole: task.assignedAgent ?? "supervisor",
      message: `Task '${task.title}' -> ${task.state} (${task.currentStep})`,
      payload: {
        state: task.state,
        currentStep: task.currentStep,
        attempt: task.attempt
      }
    });
  }
}
