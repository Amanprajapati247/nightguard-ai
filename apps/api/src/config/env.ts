import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripTrailingSlashes } from "@nightguard/shared";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../../../../");

const FIXED_GIT_CANDIDATES =
  process.platform === "win32"
    ? ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Program Files (x86)\\Git\\cmd\\git.exe"]
    : ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"];

export function resolveFixedGitExecutable(candidates: readonly string[] = FIXED_GIT_CANDIDATES): string {
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("Git executable not found in standard system locations.");
}

// Avoid leaking developer .env credentials into isolated Vitest / test harness runs
if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
  dotenv.config({ path: path.join(REPO_ROOT, ".env") });
}

export interface AppConfig {
  readonly nodeEnv: "development" | "production" | "test";
  readonly apiHost: string;
  readonly apiPort: number;
  readonly corsOrigin: string;
  readonly jwtSecret: string;
  readonly bootstrapAdminEmail: string;
  readonly bootstrapAdminPassword: string;
  readonly storageDriver: "sqlite" | "postgres";
  readonly sqlitePath: string;
  readonly databaseUrl: string;
  readonly worktreeRoot: string;
  readonly runsDir: string;
  readonly reportsDir: string;
  readonly omegaStateDir: string;
  readonly githubToken: string;
  readonly githubApiUrl: string;
  readonly authorizedRepos: readonly string[];
  readonly sonarToken: string;
  readonly sonarHostUrl: string;
  readonly sonarOrganization: string;
  readonly sonarProjectKey: string;
  readonly sonarCloudRegion: "us" | "eu";
  readonly tirionBin: string;
  readonly tirionTimeoutSeconds: number;
  readonly tirionAccessLevel: "manual" | "workspace" | "auto";
  readonly tirionSettingsPath: string;
  readonly defaultRoutineModel: string;
  readonly defaultReasoningModel: string;
  readonly ollamaBaseUrl: string;
  readonly nightShiftDurationSeconds: number;
  readonly nightShiftPollIntervalSeconds: number;
  readonly maxDailyCostUsd: number;
  readonly maxTaskCostUsd: number;
  readonly maxTaskRetries: number;
  readonly autoCreatePr: boolean;
  readonly requireApprovalRiskThreshold: number;
  readonly slackWebhookUrl: string;
  readonly discordWebhookUrl: string;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly smtpUser: string;
  readonly smtpPass: string;
  readonly reportEmailTo: string;
  readonly otelEndpoint: string;
  readonly otelServiceName: string;
}

function resolvePathFromRoot(raw: string | undefined, fallback: string): string {
  const value = raw && raw.trim() ? raw.trim() : fallback;
  if (value === ":memory:" || value.startsWith("file:")) return value;
  return path.isAbsolute(value) ? value : path.resolve(REPO_ROOT, value);
}

function parseIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseFloatEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const storageDriver = env.STORAGE_DRIVER === "postgres" ? "postgres" : "sqlite";
  const rawEnv = env.NODE_ENV;
  const nodeEnv = rawEnv === "production" || rawEnv === "test" ? rawEnv : "development";
  const authorizedRepos = (env.AUTHORIZED_REPOS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.includes("/"));

  const defaultTirionPath =
    process.platform === "win32" && env.LOCALAPPDATA
      ? path.join(env.LOCALAPPDATA, "Programs", "tirion", "tirion.exe")
      : "tirion";

  return {
    nodeEnv,
    apiHost: env.API_HOST?.trim() || "0.0.0.0",
    apiPort: parseIntEnv(env.API_PORT, 4000),
    corsOrigin: env.CORS_ORIGIN?.trim() || "http://localhost:3000",
    jwtSecret: env.JWT_SECRET?.trim() || "nightguard-dev-ephemeral-secret-change-in-production-64chars",
    bootstrapAdminEmail: env.BOOTSTRAP_ADMIN_EMAIL?.trim() || "admin@nightguard.local",
    bootstrapAdminPassword: env.BOOTSTRAP_ADMIN_PASSWORD?.trim() || "NightGuard!Admin2026",
    storageDriver,
    sqlitePath: resolvePathFromRoot(env.SQLITE_PATH, "./data/nightguard.db"),
    databaseUrl: env.DATABASE_URL?.trim() || "postgresql://postgres:postgres@localhost:5432/nightguard",
    worktreeRoot: resolvePathFromRoot(env.WORKTREE_ROOT, "./worktrees"),
    runsDir: resolvePathFromRoot(env.RUNS_DIR, "./runs"),
    reportsDir: resolvePathFromRoot(env.REPORTS_DIR, "./reports"),
    omegaStateDir: resolvePathFromRoot(env.OMEGA_STATE_DIR, "./data/omega"),
    githubToken: env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim() || "",
    githubApiUrl: stripTrailingSlashes(env.GITHUB_API_URL?.trim() || "https://api.github.com"),
    authorizedRepos,
    sonarToken: env.SONAR_TOKEN?.trim() || env.SONARQUBE_TOKEN?.trim() || "",
    sonarHostUrl: stripTrailingSlashes(env.SONAR_HOST_URL?.trim() || "https://sonarcloud.io"),
    sonarOrganization: env.SONAR_ORGANIZATION?.trim() || "",
    sonarProjectKey: env.SONAR_PROJECT_KEY?.trim() || "",
    sonarCloudRegion: env.SONAR_CLOUD_REGION === "eu" ? "eu" : "us",
    tirionBin: env.TIRION_BIN?.trim() || defaultTirionPath,
    tirionTimeoutSeconds: parseIntEnv(env.TIRION_TIMEOUT_SECONDS, 600),
    tirionAccessLevel:
      env.TIRION_ACCESS_LEVEL === "manual" || env.TIRION_ACCESS_LEVEL === "auto"
        ? env.TIRION_ACCESS_LEVEL
        : "workspace",
    tirionSettingsPath: env.TIRION_SETTINGS_PATH?.trim() || "",
    defaultRoutineModel: env.DEFAULT_ROUTINE_MODEL?.trim() || "gemini:gemini-3.5-flash-lite",
    defaultReasoningModel: env.DEFAULT_REASONING_MODEL?.trim() || "gemini:gemini-3-flash-preview",
    ollamaBaseUrl: stripTrailingSlashes(env.OLLAMA_BASE_URL?.trim() || "http://localhost:11434"),
    nightShiftDurationSeconds: parseIntEnv(env.NIGHT_SHIFT_DURATION_SECONDS, 21600),
    nightShiftPollIntervalSeconds: parseIntEnv(env.NIGHT_SHIFT_POLL_INTERVAL_SECONDS, 300),
    maxDailyCostUsd: parseFloatEnv(env.MAX_DAILY_COST_USD, 25),
    maxTaskCostUsd: parseFloatEnv(env.MAX_TASK_COST_USD, 2.5),
    maxTaskRetries: parseIntEnv(env.MAX_TASK_RETRIES, 3),
    autoCreatePr: env.AUTO_CREATE_PR === "true",
    requireApprovalRiskThreshold: parseIntEnv(env.REQUIRE_APPROVAL_RISK_THRESHOLD, 55),
    slackWebhookUrl: env.SLACK_WEBHOOK_URL?.trim() || "",
    discordWebhookUrl: env.DISCORD_WEBHOOK_URL?.trim() || "",
    smtpHost: env.SMTP_HOST?.trim() || "",
    smtpPort: parseIntEnv(env.SMTP_PORT, 587),
    smtpUser: env.SMTP_USER?.trim() || "",
    smtpPass: env.SMTP_PASS?.trim() || "",
    reportEmailTo: env.REPORT_EMAIL_TO?.trim() || "",
    otelEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || "",
    otelServiceName: env.OTEL_SERVICE_NAME?.trim() || "nightguard-ai"
  };
}

/**
 * Applies validated DB/API setting overrides in-place so live agents, router, and Night Shift
 * loop pick up updated limits, models, and repositories without restarting the process.
 */
export function applyRuntimeSettings(config: AppConfig, overrides: Record<string, unknown>): void {
  const mutable = config as unknown as Record<string, unknown>;
  const stringKeys = [
    "sonarOrganization",
    "sonarProjectKey",
    "defaultRoutineModel",
    "defaultReasoningModel",
    "slackWebhookUrl",
    "discordWebhookUrl",
    "reportEmailTo"
  ] as const;

  for (const key of stringKeys) {
    if (typeof overrides[key] === "string") {
      mutable[key] = (overrides[key] as string).trim();
    }
  }

  for (const urlKey of ["githubApiUrl", "sonarHostUrl", "ollamaBaseUrl"] as const) {
    if (typeof overrides[urlKey] === "string" && (overrides[urlKey] as string).trim()) {
      mutable[urlKey] = stripTrailingSlashes(overrides[urlKey] as string);
    }
  }

  if (overrides.sonarCloudRegion === "us" || overrides.sonarCloudRegion === "eu") {
    mutable.sonarCloudRegion = overrides.sonarCloudRegion;
  }

  if (Array.isArray(overrides.authorizedRepos)) {
    mutable.authorizedRepos = overrides.authorizedRepos.map(String).filter((s) => s.includes("/"));
  }

  if (typeof overrides.autoCreatePr === "boolean") {
    mutable.autoCreatePr = overrides.autoCreatePr;
  }

  for (const numKey of [
    "nightShiftDurationSeconds",
    "nightShiftPollIntervalSeconds",
    "maxDailyCostUsd",
    "maxTaskCostUsd",
    "maxTaskRetries",
    "requireApprovalRiskThreshold"
  ] as const) {
    const val = overrides[numKey];
    if (typeof val === "number" && Number.isFinite(val)) {
      mutable[numKey] = val;
    }
  }
}
