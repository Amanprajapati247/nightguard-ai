import os from "node:os";
import path from "node:path";
import type { AppConfig } from "../config/env.js";
import type { NightGuardRepository, RepositoryRecord, WorkflowRecord } from "../db/repository.js";
import type { NightGuardAgentSuite } from "../agents/specialists.js";
import type { DurableRemediationOrchestrator, ShiftLogger } from "./omega-workflow.js";

export interface NightShiftStatus {
  readonly active: boolean;
  readonly workflowId: string | null;
  readonly startedAt: string | null;
  readonly elapsedSeconds: number;
  readonly targetDurationSeconds: number;
  readonly pollsCompleted: number;
  readonly workerId: string;
}

export class NightShiftManager {
  private readonly workerId = `worker-${os.hostname()}-${process.pid}`;
  private activeWorkflowId: string | null = null;
  private startedAtMs: number | null = null;
  private targetDurationSeconds = 0;
  private pollsCompleted = 0;
  private abortController: AbortController | null = null;
  private runningPromise: Promise<void> | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly repo: NightGuardRepository,
    private readonly agents: NightGuardAgentSuite,
    private readonly orchestrator: DurableRemediationOrchestrator,
    private readonly logger: ShiftLogger
  ) {}

  getStatus(): NightShiftStatus {
    return {
      active: Boolean(this.runningPromise),
      workflowId: this.activeWorkflowId,
      startedAt: this.startedAtMs ? new Date(this.startedAtMs).toISOString() : null,
      elapsedSeconds: this.startedAtMs ? Math.floor((Date.now() - this.startedAtMs) / 1000) : 0,
      targetDurationSeconds: this.targetDurationSeconds,
      pollsCompleted: this.pollsCompleted,
      workerId: this.workerId
    };
  }

  /**
   * Recovers any incomplete workflows/tasks left in RUNNING/VALIDATING/QUEUED after a process crash.
   */
  async recoverInterruptedWork(): Promise<{ recoveredTasks: number }> {
    const recoverable = await this.repo.findRecoverableTasks();
    if (recoverable.length === 0) return { recoveredTasks: 0 };

    let recoveredTasks = 0;
    for (const task of recoverable) {
      const repoRecord = await this.repo.getRepository(task.repositoryId);
      if (!repoRecord) continue;
      await this.logger.log(
        "WARN",
        "supervisor.crash_recovery",
        `Detected interrupted task ${task.id} in state ${task.state}; resuming without repeating completed work.`,
        { workflowId: task.workflowId, taskId: task.id, agentRole: "supervisor" }
      );
      await this.orchestrator.executeTaskDurably(task.workflowId, repoRecord, task);
      recoveredTasks += 1;
    }
    return { recoveredTasks };
  }

  async startShift(options: {
    repository: RepositoryRecord;
    mode: "single-pass" | "night-shift";
    durationSeconds?: number;
    issueId?: string;
    localMirrorSource?: string;
  }): Promise<WorkflowRecord> {
    if (this.runningPromise) {
      throw new Error(`A workflow (${this.activeWorkflowId}) is already active on this worker.`);
    }

    const durationLimit =
      options.mode === "night-shift"
        ? options.durationSeconds ?? this.config.nightShiftDurationSeconds
        : options.durationSeconds ?? 1800;

    const wfId = `wf_${Date.now()}`;
    const logFilePath = path.join(this.config.runsDir, wfId, "execution.jsonl");
    const workflow = await this.repo.createWorkflow({
      id: wfId,
      repositoryId: options.repository.id,
      mode: options.mode,
      durationLimitSeconds: durationLimit,
      logFilePath
    });

    this.activeWorkflowId = workflow.id;
    this.startedAtMs = Date.now();
    this.targetDurationSeconds = durationLimit;
    this.pollsCompleted = 0;
    this.abortController = new AbortController();

    await this.logger.emit({
      type: "workflow.started",
      workflowId: workflow.id,
      agentRole: "supervisor",
      message: `Started ${options.mode} workflow on ${options.repository.fullName} (duration limit=${durationLimit}s)`
    });

    this.runningPromise = this.runLoop(workflow, options.repository, {
      mode: options.mode,
      durationLimitSeconds: durationLimit,
      issueId: options.issueId,
      localMirrorSource: options.localMirrorSource,
      signal: this.abortController.signal
    }).finally(() => {
      this.runningPromise = null;
      this.abortController = null;
    });

    return workflow;
  }

  async stopShift(reason = "Operator requested graceful stop"): Promise<void> {
    if (this.abortController) {
      this.abortController.abort(reason);
    }
    if (this.runningPromise) {
      await this.runningPromise;
    }
  }

  async waitUntilFinished(): Promise<void> {
    if (this.runningPromise) {
      await this.runningPromise;
    }
  }

  private async runLoop(
    workflow: WorkflowRecord,
    repository: RepositoryRecord,
    opts: {
      mode: "single-pass" | "night-shift";
      durationLimitSeconds: number;
      issueId?: string;
      localMirrorSource?: string;
      signal: AbortSignal;
    }
  ): Promise<void> {
    const deadlineMs = Date.now() + opts.durationLimitSeconds * 1000;
    const heartbeatTimer = setInterval(() => {
      void this.repo.upsertWorkerHeartbeat({
        workerId: this.workerId,
        pid: process.pid,
        hostname: os.hostname(),
        activeWorkflowId: workflow.id,
        activeTaskId: null,
        status: "RUNNING"
      });
      void this.logger.emit({
        type: "night_shift.tick",
        workflowId: workflow.id,
        agentRole: "supervisor",
        message: `Night Shift heartbeat: elapsed ${Math.floor((Date.now() - (this.startedAtMs ?? Date.now())) / 1000)}s`,
        payload: this.getStatus() as unknown as Record<string, unknown>
      });
    }, 15_000);
    heartbeatTimer.unref?.();

    try {
      await this.repo.upsertWorkerHeartbeat({
        workerId: this.workerId,
        pid: process.pid,
        hostname: os.hostname(),
        activeWorkflowId: workflow.id,
        activeTaskId: null,
        status: "RUNNING"
      });

      while (!opts.signal.aborted) {
        this.pollsCompleted += 1;

        if (opts.issueId) {
          const targetIssue = await this.repo.getIssue(opts.issueId);
          if (targetIssue) {
            const { task } = await this.repo.createTaskIdempotent({
              workflowId: workflow.id,
              repositoryId: repository.id,
              issueId: targetIssue.id,
              idempotencyKey: `${repository.id}:${targetIssue.source}:${targetIssue.externalId}`,
              title: targetIssue.title,
              priority: targetIssue.priorityScore
            });
            await this.orchestrator.executeTaskDurably(workflow.id, repository, task, {
              localMirrorSource: opts.localMirrorSource
            });
          }
        } else {
          const monitored = await this.agents.runRepositoryMonitoring(workflow.id, repository);
          const openActionable = monitored.discoveredIssues
            .filter((i) => i.status === "OPEN" && !i.duplicateOfIssueId)
            .sort((a, b) => b.priorityScore - a.priorityScore)
            .slice(0, 3);

          for (const issue of openActionable) {
            if (opts.signal.aborted || Date.now() >= deadlineMs) break;
            const { task, deduplicated } = await this.repo.createTaskIdempotent({
              workflowId: workflow.id,
              repositoryId: repository.id,
              issueId: issue.id,
              idempotencyKey: `${repository.id}:${issue.source}:${issue.externalId}`,
              title: issue.title,
              priority: issue.priorityScore
            });
            if (deduplicated && (task.state === "COMPLETED" || task.state === "AWAITING_APPROVAL")) {
              continue;
            }
            await this.orchestrator.executeTaskDurably(workflow.id, repository, task, {
              localMirrorSource: opts.localMirrorSource
            });
          }
        }

        if (opts.mode === "single-pass" || Date.now() >= deadlineMs || opts.signal.aborted) {
          break;
        }

        const sleepMs = Math.min(
          repository.pollIntervalSeconds * 1000,
          Math.max(1000, deadlineMs - Date.now())
        );
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, sleepMs);
          opts.signal.addEventListener("abort", () => {
            clearTimeout(t);
            resolve();
          }, { once: true });
        });
      }

      const finalStatus = opts.signal.aborted ? "CANCELLED" : "COMPLETED";
      await this.repo.updateWorkflow(workflow.id, {
        status: finalStatus,
        endedAt: new Date().toISOString(),
        summary: {
          pollsCompleted: this.pollsCompleted,
          elapsedSeconds: this.startedAtMs ? Math.floor((Date.now() - this.startedAtMs) / 1000) : 0
        }
      });

      await this.agents.runMorningReport(workflow.id);
      await this.logger.emit({
        type: "workflow.completed",
        workflowId: workflow.id,
        agentRole: "supervisor",
        message: `Workflow ${workflow.id} finished with status ${finalStatus}`
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await this.repo.updateWorkflow(workflow.id, {
        status: "FAILED",
        endedAt: new Date().toISOString(),
        summary: { error: msg }
      });
      await this.logger.emit({
        type: "workflow.failed",
        workflowId: workflow.id,
        agentRole: "supervisor",
        message: `Workflow ${workflow.id} failed: ${msg}`
      });
    } finally {
      clearInterval(heartbeatTimer);
      await this.repo.upsertWorkerHeartbeat({
        workerId: this.workerId,
        pid: process.pid,
        hostname: os.hostname(),
        activeWorkflowId: null,
        activeTaskId: null,
        status: "IDLE"
      });
    }
  }
}
