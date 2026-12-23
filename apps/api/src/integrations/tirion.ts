import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
  compareSubagentSessionReplays,
  createShellSubagentProfile,
  createSubagentSessionReplay,
  type SubagentSessionRecord
} from "@future-agi/omega-core";
import { redactSecrets } from "@nightguard/shared";
import type { AppConfig } from "../config/env.js";

export interface TirionDoctorResult {
  readonly installed: boolean;
  readonly version: string | null;
  readonly ok: boolean;
  readonly checks: readonly Record<string, unknown>[];
  readonly error?: string;
}

export interface TirionRunInput {
  readonly worktreePath: string;
  readonly prompt: string;
  readonly mode?: "ask" | "plan" | "build" | "orchestrate";
  readonly resumeSessionId?: string;
  readonly workflowRunId?: string;
  readonly taskId?: string;
  readonly timeoutSeconds?: number;
  readonly allowNetwork?: boolean;
  readonly onEvent?: (event: Record<string, unknown>) => void;
}

export interface TirionRunResult {
  readonly success: boolean;
  readonly exitCode: number;
  readonly sessionId: string | null;
  readonly omegaSubagentSessionId: string;
  readonly outcome: string;
  readonly finalText: string;
  readonly usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costUsd: number;
  };
  readonly eventsCount: number;
  readonly stderr: string;
}

export interface TirionSessionOverview {
  readonly id: string;
  readonly status: string;
  readonly runtime: string;
  readonly taskPreview: string;
  readonly durationMs: number | null;
  readonly createdAt: string;
  readonly replayId: string | null;
  readonly criticalFindings: number;
}

export class TirionRunner {
  private readonly sessionStore: FileSubagentSessionStore;
  private readonly supervisor: SubagentSupervisor;

  constructor(private readonly config: AppConfig) {
    mkdirSync(this.config.omegaStateDir, { recursive: true });
    this.sessionStore = new FileSubagentSessionStore(
      path.join(this.config.omegaStateDir, "subagent-sessions.json")
    );
    this.supervisor = new SubagentSupervisor({
      store: this.sessionStore,
      supervisorId: `nightguard-tirion-${randomUUID().slice(0, 8)}`,
      maxConcurrent: 4
    });
  }

  dispose(): void {
    this.supervisor.dispose();
  }

  /**
   * Builds a strictly minimal environment for Tirion CLI so NightGuard secrets
   * (JWT_SECRET, DATABASE_URL, GITHUB_TOKEN, SMTP_PASS, etc.) are never exposed to the coding subprocess.
   */
  private buildSandboxedEnv(): Record<string, string> {
    const allowed: Record<string, string> = {
      TIRION_NO_UPDATE_CHECK: "1"
    };

    const hostEnvKeys = [
      "PATH",
      "HOME",
      "USERPROFILE",
      "LOCALAPPDATA",
      "APPDATA",
      "TEMP",
      "TMP",
      "SystemRoot",
      "ComSpec",
      "TIRION_HOME",
      "TIRION_SETTINGS_PATH",
      "TIRION_BUILD_PROVIDER_PROFILE",
      "TIRION_BUILD_BASE_MODEL",
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY",
      "OPENROUTER_API_KEY",
      "GROQ_API_KEY",
      "DEEPSEEK_API_KEY",
      "OLLAMA_HOST"
    ];

    for (const key of hostEnvKeys) {
      const value = process.env[key];
      if (value) {
        allowed[key] = value;
      }
    }

    if (this.config.tirionSettingsPath) {
      allowed.TIRION_SETTINGS_PATH = this.config.tirionSettingsPath;
    }

    if (this.config.sonarToken && this.config.sonarOrganization && this.config.sonarProjectKey) {
      allowed.TIRION_VORTEX_TOKEN = this.config.sonarToken;
      allowed.TIRION_VORTEX_CLOUD = this.config.sonarCloudRegion;
      allowed.TIRION_VORTEX_ORGANIZATION = this.config.sonarOrganization;
      allowed.TIRION_VORTEX_PROJECT = this.config.sonarProjectKey;
    }

    return allowed;
  }

  async checkDoctor(): Promise<TirionDoctorResult> {
    try {
      const { exitCode, stdout, stderr } = await this.execProcess(["doctor", "--json"], process.cwd(), 15_000);
      const parsed = JSON.parse(stdout) as {
        data?: { version?: string; ok?: boolean; checks?: Record<string, unknown>[] };
      };
      return {
        installed: true,
        version: parsed.data?.version ?? null,
        ok: exitCode === 0 && Boolean(parsed.data?.ok),
        checks: parsed.data?.checks ?? [],
        ...(stderr.trim() ? { error: redactSecrets(stderr.trim()) } : {})
      };
    } catch (error) {
      return {
        installed: false,
        version: null,
        ok: false,
        checks: [],
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  /**
   * Executes Sonar Tirion CLI under Future AGI Omega's Recipe-52 SubagentSupervisor + LocalSandbox,
   * persisting durable session state & replay evidence without inheriting parent host secrets.
   */
  async runTask(input: TirionRunInput): Promise<TirionRunResult> {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "nightguard-tirion-"));
    const promptPath = path.join(tmpDir, "prompt.txt");
    const resultPath = path.join(tmpDir, "result.json");
    const timeoutSeconds = input.timeoutSeconds ?? this.config.tirionTimeoutSeconds;
    const timeoutMs = (timeoutSeconds + 30) * 1000;

    try {
      await writeFile(promptPath, input.prompt, "utf8");
      const args: string[] = [
        "--cd",
        input.worktreePath,
        "--mode",
        input.mode ?? "build",
        "--access",
        this.config.tirionAccessLevel,
        "--prompt-permission-mode",
        "allow-and-record",
        "--format",
        "jsonl",
        "--result-file",
        resultPath,
        "--timeout",
        String(timeoutSeconds),
        "--no-subagents",
        "--prompt",
        `@${promptPath}`
      ];

      if (input.resumeSessionId) {
        args.push("--resume", input.resumeSessionId);
      }
      if (input.allowNetwork) {
        args.push("--allow-network");
      }

      const events: Record<string, unknown>[] = [];
      let lineBuf = "";
      const processLine = (line: string) => {
        if (!line.trim()) return;
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          events.push(parsed);
          input.onEvent?.(parsed);
        } catch {
          // ignore non-json informational lines
        }
      };

      const profile = createShellSubagentProfile({
        id: "tirion-code-agent",
        name: "Sonar Tirion CLI",
        runtime: "code-agent",
        command: this.config.tirionBin,
        args,
        cwd: input.worktreePath,
        env: this.buildSandboxedEnv(),
        timeoutMs,
        description: "Isolated Sonar Tirion code remediation worker supervised by Omega"
      });

      const sandbox = new LocalSandbox({
        mode: "local",
        root: input.worktreePath,
        inheritEnv: false,
        tempDirectory: "shared",
        extraWritablePaths: [tmpDir]
      });

      const session = await this.supervisor.start({
        task: redactSecrets(input.prompt).slice(0, 500),
        profile,
        sandbox,
        timeoutMs,
        parent: {
          agentId: "tirion-coder",
          workflowRunId: input.workflowRunId,
          runId: input.taskId
        },
        metadata: {
          worktreePath: input.worktreePath,
          mode: input.mode ?? "build"
        },
        onStdoutChunk: (chunk) => {
          lineBuf += chunk;
          const lines = lineBuf.split(/\r?\n/);
          lineBuf = lines.pop() ?? "";
          for (const line of lines) {
            processLine(line);
          }
        }
      });

      const completed = await this.supervisor.wait(session.id);
      if (lineBuf.trim()) {
        processLine(lineBuf);
      }

      const runResult = completed.result;
      const exitCode = runResult?.exitCode ?? (completed.status === "succeeded" ? 0 : 1);
      const stdout = runResult?.stdout ?? "";
      let errFallback = "";
      if (typeof completed.error === "string") {
        errFallback = completed.error;
      } else if (completed.error && typeof (completed.error as { message?: unknown }).message === "string") {
        errFallback = (completed.error as { message: string }).message;
      }
      const stderr = runResult?.stderr ?? errFallback;

      let resultJson: Record<string, unknown> = {};
      try {
        const raw = await readFile(resultPath, "utf8");
        resultJson = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        const last = events.at(-1);
        if (last) resultJson = last;
      }

      const usageRaw = (resultJson.usage ?? {}) as Record<string, unknown>;
      const sessionUsageEv = [...events]
        .reverse()
        .find((ev) => ev.type === "session_usage" || ev.type === "completed");
      const costData =
        ((sessionUsageEv?.data as Record<string, unknown> | undefined)?.cost as Record<string, unknown> | undefined) ??
        {};
      const rawMicros = Number(costData.estimated_usd_micros ?? 0);
      const parsedCostUsd = Number(
        usageRaw.cost_usd ?? usageRaw.total_cost_usd ?? (rawMicros > 0 ? Number((rawMicros / 1_000_000).toFixed(6)) : 0)
      );

      let sessionId: string | null = null;
      if (typeof resultJson.session_id === "string") {
        sessionId = resultJson.session_id;
      } else if (typeof events[0]?.session_id === "string") {
        sessionId = String(events[0].session_id);
      }

      let outcome = exitCode === 0 ? "completed" : "failed";
      if (typeof resultJson.outcome === "string") {
        outcome = resultJson.outcome;
      }

      return {
        success: completed.status === "succeeded" && exitCode === 0,
        exitCode,
        sessionId,
        omegaSubagentSessionId: completed.id,
        outcome,
        finalText:
          typeof resultJson.final_text === "string"
            ? redactSecrets(resultJson.final_text)
            : redactSecrets(stdout).slice(0, 4000),
        usage: {
          inputTokens: Number(usageRaw.input_tokens ?? usageRaw.prompt_tokens ?? costData.input_tokens ?? 0),
          outputTokens: Number(usageRaw.output_tokens ?? usageRaw.completion_tokens ?? costData.output_tokens ?? 0),
          costUsd: parsedCostUsd
        },
        eventsCount: events.length,
        stderr: redactSecrets(stderr).slice(0, 4000)
      };
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async listSupervisedSessions(limit = 20): Promise<TirionSessionOverview[]> {
    const sessions = await this.supervisor.list();
    return [...sessions]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((rec: SubagentSessionRecord) => {
        const replay =
          rec.status === "succeeded" || rec.status === "failed" || rec.status === "timed_out" || rec.status === "cancelled"
            ? createSubagentSessionReplay(rec)
            : null;
        return {
          id: rec.id,
          status: rec.status,
          runtime: rec.runtime,
          taskPreview: redactSecrets(rec.task).slice(0, 140),
          durationMs: rec.result?.durationMs ?? null,
          createdAt: rec.createdAt,
          replayId: replay?.id ?? null,
          criticalFindings: replay?.findings.filter((f) => f.severity === "critical").length ?? 0
        };
      });
  }

  compareSessions(baseline: SubagentSessionRecord, candidate: SubagentSessionRecord) {
    return compareSubagentSessionReplays(
      createSubagentSessionReplay(baseline),
      createSubagentSessionReplay(candidate)
    );
  }

  private execProcess(
    args: readonly string[],
    cwd: string,
    timeoutMs: number
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.config.tirionBin, [...args], {
        cwd,
        env: this.buildSandboxedEnv(),
        shell: false
      });

      let stdout = "";
      let stderr = "";
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          child.kill("SIGTERM");
        }
      }, timeoutMs);

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({ exitCode: code ?? 1, stdout, stderr });
        }
      });
    });
  }
}
