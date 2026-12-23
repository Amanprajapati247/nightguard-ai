import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
  readonly timeoutSeconds?: number;
  readonly allowNetwork?: boolean;
  readonly onEvent?: (event: Record<string, unknown>) => void;
}

export interface TirionRunResult {
  readonly success: boolean;
  readonly exitCode: number;
  readonly sessionId: string | null;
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

export class TirionRunner {
  constructor(private readonly config: AppConfig) {}

  /**
   * Builds a strictly minimal environment for Tirion CLI so NightGuard secrets
   * (JWT_SECRET, DATABASE_URL, GITHUB_TOKEN, SMTP_PASS, etc.) are never exposed to the coding subprocess.
   */
  private buildSandboxedEnv(): NodeJS.ProcessEnv {
    const allowed: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      APPDATA: process.env.APPDATA,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      SystemRoot: process.env.SystemRoot,
      ComSpec: process.env.ComSpec,
      TIRION_NO_UPDATE_CHECK: "1"
    };

    const passthroughKeys = [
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

    for (const key of passthroughKeys) {
      if (process.env[key]) {
        allowed[key] = process.env[key];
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

  async runTask(input: TirionRunInput): Promise<TirionRunResult> {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "nightguard-tirion-"));
    const promptPath = path.join(tmpDir, "prompt.txt");
    const resultPath = path.join(tmpDir, "result.json");
    const timeoutSeconds = input.timeoutSeconds ?? this.config.tirionTimeoutSeconds;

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
        `--writes-in=${input.worktreePath}`,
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
      const { exitCode, stdout, stderr } = await this.execProcess(
        args,
        input.worktreePath,
        (timeoutSeconds + 30) * 1000,
        (line) => {
          try {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            events.push(parsed);
            input.onEvent?.(parsed);
          } catch {
            // ignore non-json informational lines
          }
        }
      );

      let resultJson: Record<string, unknown> = {};
      try {
        const raw = await readFile(resultPath, "utf8");
        resultJson = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        // fallback to last JSONL event if result file was not emitted
        const last = events.at(-1);
        if (last) resultJson = last;
      }

      const usageRaw = (resultJson.usage ?? {}) as Record<string, unknown>;
      const sessionId =
        typeof resultJson.session_id === "string"
          ? resultJson.session_id
          : typeof events[0]?.session_id === "string"
            ? String(events[0].session_id)
            : null;

      return {
        success: exitCode === 0,
        exitCode,
        sessionId,
        outcome: typeof resultJson.outcome === "string" ? resultJson.outcome : exitCode === 0 ? "completed" : "failed",
        finalText:
          typeof resultJson.final_text === "string"
            ? redactSecrets(resultJson.final_text)
            : redactSecrets(stdout).slice(0, 4000),
        usage: {
          inputTokens: Number(usageRaw.input_tokens ?? usageRaw.prompt_tokens ?? 0),
          outputTokens: Number(usageRaw.output_tokens ?? usageRaw.completion_tokens ?? 0),
          costUsd: Number(usageRaw.cost_usd ?? usageRaw.total_cost_usd ?? 0)
        },
        eventsCount: events.length,
        stderr: redactSecrets(stderr).slice(0, 4000)
      };
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private execProcess(
    args: readonly string[],
    cwd: string,
    timeoutMs: number,
    onStdoutLine?: (line: string) => void
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.config.tirionBin, [...args], {
        cwd,
        env: this.buildSandboxedEnv(),
        shell: false
      });

      let stdout = "";
      let stderr = "";
      let lineBuf = "";
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          child.kill("SIGTERM");
        }
      }, timeoutMs);

      child.stdout.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stdout += text;
        if (onStdoutLine) {
          lineBuf += text;
          const lines = lineBuf.split(/\r?\n/);
          lineBuf = lines.pop() ?? "";
          for (const line of lines) {
            if (line.trim()) onStdoutLine(line);
          }
        }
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
        if (lineBuf.trim() && onStdoutLine) {
          onStdoutLine(lineBuf);
        }
        if (!settled) {
          settled = true;
          resolve({ exitCode: code ?? 1, stdout, stderr });
        }
      });
    });
  }
}
