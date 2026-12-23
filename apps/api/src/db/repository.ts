import { randomUUID } from "node:crypto";
import {
  AGENT_ROLES,
  canTransitionTaskState,
  redactSecrets,
  type AgentMetadata,
  type AgentRole,
  type AgentStatus,
  type ApprovalDecision,
  type RepositoryCreateInput,
  type SeverityLevel,
  type TaskState,
  type UserRole,
  type WorkflowStatus
} from "@nightguard/shared";
import type { DbClient } from "./database.js";
import type { AppConfig } from "../config/env.js";
import { hashPassword } from "../security/auth.js";

function nowIso(): string {
  return new Date().toISOString();
}

function asBool(val: unknown): boolean {
  return val === true || val === 1 || val === "1" || val === "true";
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return (raw as T) ?? fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface UserRecord {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
  readonly passwordHash: string;
  readonly createdAt: string;
}

export interface RepositoryRecord {
  readonly id: string;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly sonarProjectKey: string | null;
  readonly sonarOrganization: string | null;
  readonly monitoringEnabled: boolean;
  readonly autoCreatePr: boolean;
  readonly pollIntervalSeconds: number;
  readonly healthScore: number;
  readonly lastPolledAt: string | null;
  readonly metadata: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WorkflowRecord {
  readonly id: string;
  readonly repositoryId: string;
  readonly omegaRunId: string | null;
  readonly threadId: string;
  readonly mode: "single-pass" | "night-shift";
  readonly status: WorkflowStatus;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly durationLimitSeconds: number | null;
  readonly logFilePath: string | null;
  readonly summary: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface IssueRecord {
  readonly id: string;
  readonly repositoryId: string;
  readonly externalId: string;
  readonly source: string;
  readonly title: string;
  readonly description: string;
  readonly classification: string;
  readonly severity: SeverityLevel;
  readonly priorityScore: number;
  readonly priorityLabel: string;
  readonly affectedComponents: readonly string[];
  readonly complexity: string;
  readonly resolutionStrategy: string;
  readonly duplicateOfIssueId: string | null;
  readonly status: string;
  readonly rawUrl: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TaskRecord {
  readonly id: string;
  readonly workflowId: string;
  readonly repositoryId: string;
  readonly issueId: string | null;
  readonly idempotencyKey: string;
  readonly title: string;
  readonly state: TaskState;
  readonly priority: number;
  readonly attempt: number;
  readonly maxRetries: number;
  readonly nextRetryAt: string | null;
  readonly currentStep: string;
  readonly assignedAgent: AgentRole | null;
  readonly branchName: string | null;
  readonly worktreePath: string | null;
  readonly rca: Record<string, unknown> | null;
  readonly errorMessage: string | null;
  readonly lockedBy: string | null;
  readonly lockedUntil: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TaskCheckpointRecord {
  readonly id: string;
  readonly taskId: string;
  readonly workflowId: string;
  readonly omegaCheckpointId: string | null;
  readonly stepName: string;
  readonly sequence: number;
  readonly state: Record<string, unknown>;
  readonly createdAt: string;
}

export interface CodeChangeRecord {
  readonly id: string;
  readonly taskId: string;
  readonly repositoryId: string;
  readonly branchName: string;
  readonly commitSha: string | null;
  readonly summary: string;
  readonly diffText: string;
  readonly filesChanged: readonly string[];
  readonly linesAdded: number;
  readonly linesDeleted: number;
  readonly riskScore: number;
  readonly riskLevel: string;
  readonly riskBreakdown: readonly Record<string, unknown>[];
  readonly approvalStatus: ApprovalDecision;
  readonly approvedBy: string | null;
  readonly approvalComment: string | null;
  readonly approvedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PullRequestRecord {
  readonly id: string;
  readonly taskId: string;
  readonly repositoryId: string;
  readonly codeChangeId: string;
  readonly idempotencyKey: string;
  readonly prNumber: number | null;
  readonly title: string;
  readonly body: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly status: string;
  readonly url: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const DEFAULT_AGENT_SPECS: readonly {
  role: AgentRole;
  name: string;
  description: string;
  dependencies: readonly AgentRole[];
  tier: "routine" | "reasoning" | "tool";
}[] = [
  {
    role: "supervisor",
    name: "Supervisor Agent",
    description: "Coordinates Omega society workflow, task scheduling, health heartbeats, retries, and human escalations.",
    dependencies: [],
    tier: "reasoning"
  },
  {
    role: "repo-monitor",
    name: "Repository Monitoring Agent",
    description: "Monitors authorized GitHub repos, commits, branches, CI/CD checks, dependencies, and SonarQube alerts.",
    dependencies: ["supervisor"],
    tier: "routine"
  },
  {
    role: "issue-triage",
    name: "Intelligent Issue Triage Agent",
    description: "Classifies issues, detects duplicates via Omega memory, scores technical debt priority, and assigns strategy.",
    dependencies: ["repo-monitor"],
    tier: "routine"
  },
  {
    role: "root-cause-analyst",
    name: "Root Cause Analysis Agent",
    description: "Analyzes source files, stack traces, logs, and test failures to produce evidence-backed remediation plans.",
    dependencies: ["issue-triage"],
    tier: "reasoning"
  },
  {
    role: "tirion-coder",
    name: "Tirion Coding Agent",
    description: "Invokes Sonar Tirion CLI inside isolated Git worktrees to generate minimal, verified, reviewable fixes.",
    dependencies: ["root-cause-analyst"],
    tier: "tool"
  },
  {
    role: "security-analyst",
    name: "Security Analysis Agent",
    description: "Performs defensive static, secret-leak, dependency vulnerability, and input-validation audits on diffs.",
    dependencies: ["tirion-coder"],
    tier: "reasoning"
  },
  {
    role: "test-runner",
    name: "Automated Testing Agent",
    description: "Executes unit, integration, regression, and repeated flakiness checks before and after proposed changes.",
    dependencies: ["tirion-coder"],
    tier: "tool"
  },
  {
    role: "sonarqube-quality",
    name: "SonarQube Quality Agent",
    description: "Evaluates SonarQube Cloud quality gates, bugs, vulnerabilities, and code smells against baseline.",
    dependencies: ["test-runner", "security-analyst"],
    tier: "tool"
  },
  {
    role: "pr-manager",
    name: "Pull Request Agent",
    description: "Prepares isolated remediation branches, evidence-rich PR descriptions, and enforces human merge gates.",
    dependencies: ["sonarqube-quality"],
    tier: "routine"
  },
  {
    role: "morning-reporter",
    name: "Morning Report Agent",
    description: "Synthesizes shift metrics, quality deltas, recovery audit trails, and LLM cost breakdowns into reports.",
    dependencies: ["supervisor", "pr-manager"],
    tier: "routine"
  }
];

export class NightGuardRepository {
  constructor(
    readonly db: DbClient,
    private readonly config: AppConfig
  ) {}

  async seedDefaults(): Promise<void> {
    const now = nowIso();
    const existingAdmin = await this.findUserByEmail(this.config.bootstrapAdminEmail);
    if (!existingAdmin) {
      await this.createUser({
        email: this.config.bootstrapAdminEmail,
        name: "NightGuard Admin",
        role: "admin",
        password: this.config.bootstrapAdminPassword
      });
    }

    for (const spec of DEFAULT_AGENT_SPECS) {
      const modelPref =
        spec.tier === "reasoning"
          ? this.config.defaultReasoningModel
          : spec.tier === "routine"
            ? this.config.defaultRoutineModel
            : `tirion:${this.config.tirionAccessLevel}`;

      await this.db.query(
        `INSERT INTO agents (
          id, role, name, description, status, dependencies_json, current_task_id,
          last_heartbeat_at, success_count, failure_count, retry_count, avg_duration_ms,
          model_preference, updated_at
        ) VALUES ($1, $2, $3, $4, 'IDLE', $5, NULL, $6, 0, 0, 0, 0, $7, $6)
        ON CONFLICT (role) DO NOTHING`,
        [
          `agent-${spec.role}`,
          spec.role,
          spec.name,
          spec.description,
          JSON.stringify(spec.dependencies),
          now,
          modelPref
        ]
      );
    }

    // Seed authorized repositories from env if any are configured and not yet inserted.
    for (const fullName of this.config.authorizedRepos) {
      const [owner, name] = fullName.split("/");
      if (!owner || !name) continue;
      const existing = await this.findRepositoryByFullName(fullName);
      if (!existing) {
        await this.createRepository({
          owner,
          name,
          defaultBranch: "main",
          sonarProjectKey: this.config.sonarProjectKey || undefined,
          sonarOrganization: this.config.sonarOrganization || undefined,
          monitoringEnabled: true,
          autoCreatePr: this.config.autoCreatePr,
          pollIntervalSeconds: this.config.nightShiftPollIntervalSeconds
        });
      }
    }
  }

  // --- Users ---
  async createUser(input: {
    email: string;
    name: string;
    role: UserRole;
    password: string;
  }): Promise<UserRecord> {
    const id = `usr_${randomUUID()}`;
    const now = nowIso();
    const passwordHash = hashPassword(input.password);
    await this.db.query(
      `INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [id, input.email.toLowerCase(), input.name, input.role, passwordHash, now]
    );
    return {
      id,
      email: input.email.toLowerCase(),
      name: input.name,
      role: input.role,
      passwordHash,
      createdAt: now
    };
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.db.query(
      `SELECT id, email, name, role, password_hash, created_at FROM users WHERE email = $1`,
      [email.toLowerCase()]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      role: row.role as UserRole,
      passwordHash: String(row.password_hash),
      createdAt: String(row.created_at)
    };
  }

  // --- Repositories ---
  async createRepository(input: RepositoryCreateInput): Promise<RepositoryRecord> {
    const fullName = `${input.owner}/${input.name}`;
    const existing = await this.findRepositoryByFullName(fullName);
    if (existing) return existing;

    const id = `repo_${randomUUID()}`;
    const now = nowIso();
    await this.db.query(
      `INSERT INTO repositories (
        id, owner, name, full_name, default_branch, sonar_project_key, sonar_organization,
        monitoring_enabled, auto_create_pr, poll_interval_seconds, health_score,
        metadata_json, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 100, '{}', $11, $11)`,
      [
        id,
        input.owner,
        input.name,
        fullName,
        input.defaultBranch,
        input.sonarProjectKey ?? null,
        input.sonarOrganization ?? null,
        input.monitoringEnabled,
        input.autoCreatePr,
        input.pollIntervalSeconds,
        now
      ]
    );
    return (await this.getRepository(id))!;
  }

  async getRepository(id: string): Promise<RepositoryRecord | null> {
    const res = await this.db.query("SELECT * FROM repositories WHERE id = $1", [id]);
    return res.rows[0] ? this.mapRepo(res.rows[0]) : null;
  }

  async findRepositoryByFullName(fullName: string): Promise<RepositoryRecord | null> {
    const res = await this.db.query("SELECT * FROM repositories WHERE full_name = $1", [fullName]);
    return res.rows[0] ? this.mapRepo(res.rows[0]) : null;
  }

  async listRepositories(): Promise<RepositoryRecord[]> {
    const res = await this.db.query("SELECT * FROM repositories ORDER BY created_at DESC");
    return res.rows.map((r) => this.mapRepo(r));
  }

  async updateRepositoryHealth(id: string, healthScore: number, metadataPatch?: Record<string, unknown>): Promise<void> {
    const current = await this.getRepository(id);
    if (!current) return;
    const now = nowIso();
    const mergedMeta = { ...current.metadata, ...(metadataPatch ?? {}) };
    await this.db.query(
      `UPDATE repositories SET health_score = $2, last_polled_at = $3, metadata_json = $4, updated_at = $3 WHERE id = $1`,
      [id, Math.max(0, Math.min(100, Math.round(healthScore))), now, JSON.stringify(mergedMeta)]
    );
  }

  async updateRepositorySettings(
    id: string,
    patch: Partial<{
      defaultBranch: string;
      sonarProjectKey: string | null;
      sonarOrganization: string | null;
      monitoringEnabled: boolean;
      autoCreatePr: boolean;
      pollIntervalSeconds: number;
    }>
  ): Promise<RepositoryRecord | null> {
    const current = await this.getRepository(id);
    if (!current) return null;
    const now = nowIso();
    await this.db.query(
      `UPDATE repositories SET
        default_branch = $2,
        sonar_project_key = $3,
        sonar_organization = $4,
        monitoring_enabled = $5,
        auto_create_pr = $6,
        poll_interval_seconds = $7,
        updated_at = $8
       WHERE id = $1`,
      [
        id,
        patch.defaultBranch ?? current.defaultBranch,
        patch.sonarProjectKey !== undefined ? patch.sonarProjectKey : current.sonarProjectKey,
        patch.sonarOrganization !== undefined ? patch.sonarOrganization : current.sonarOrganization,
        patch.monitoringEnabled ?? current.monitoringEnabled,
        patch.autoCreatePr ?? current.autoCreatePr,
        patch.pollIntervalSeconds ?? current.pollIntervalSeconds,
        now
      ]
    );
    return this.getRepository(id);
  }

  private mapRepo(row: Record<string, unknown>): RepositoryRecord {
    return {
      id: String(row.id),
      owner: String(row.owner),
      name: String(row.name),
      fullName: String(row.full_name),
      defaultBranch: String(row.default_branch),
      sonarProjectKey: row.sonar_project_key ? String(row.sonar_project_key) : null,
      sonarOrganization: row.sonar_organization ? String(row.sonar_organization) : null,
      monitoringEnabled: asBool(row.monitoring_enabled),
      autoCreatePr: asBool(row.auto_create_pr),
      pollIntervalSeconds: Number(row.poll_interval_seconds ?? 300),
      healthScore: Number(row.health_score ?? 100),
      lastPolledAt: row.last_polled_at ? String(row.last_polled_at) : null,
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  // --- Agents ---
  async listAgents(): Promise<AgentMetadata[]> {
    const res = await this.db.query("SELECT * FROM agents");
    const byRole = new Map(res.rows.map((r) => [String(r.role), r]));
    return AGENT_ROLES.flatMap((role) => {
      const row = byRole.get(role);
      if (!row) return [];
      return [
        {
          id: String(row.id),
          role,
          name: String(row.name),
          description: String(row.description),
          status: row.status as AgentStatus,
          dependencies: parseJson<AgentRole[]>(row.dependencies_json, []),
          currentTaskId: row.current_task_id ? String(row.current_task_id) : null,
          lastHeartbeatAt: row.last_heartbeat_at ? String(row.last_heartbeat_at) : null,
          successCount: Number(row.success_count ?? 0),
          failureCount: Number(row.failure_count ?? 0),
          retryCount: Number(row.retry_count ?? 0),
          avgDurationMs: Number(row.avg_duration_ms ?? 0),
          modelPreference: String(row.model_preference)
        }
      ];
    });
  }

  async setAgentState(
    role: AgentRole,
    patch: {
      status: AgentStatus;
      currentTaskId?: string | null;
      incrementSuccess?: boolean;
      incrementFailure?: boolean;
      incrementRetry?: boolean;
      durationMs?: number;
    }
  ): Promise<void> {
    const res = await this.db.query("SELECT * FROM agents WHERE role = $1", [role]);
    const row = res.rows[0];
    if (!row) return;
    const prevSuccess = Number(row.success_count ?? 0);
    const prevFailure = Number(row.failure_count ?? 0);
    const prevRetry = Number(row.retry_count ?? 0);
    const prevAvg = Number(row.avg_duration_ms ?? 0);

    const nextSuccess = prevSuccess + (patch.incrementSuccess ? 1 : 0);
    const nextFailure = prevFailure + (patch.incrementFailure ? 1 : 0);
    const nextRetry = prevRetry + (patch.incrementRetry ? 1 : 0);

    let nextAvg = prevAvg;
    if (patch.durationMs !== undefined && patch.durationMs >= 0) {
      const completedCount = prevSuccess + prevFailure;
      nextAvg = Math.round((prevAvg * completedCount + patch.durationMs) / (completedCount + 1));
    }

    const now = nowIso();
    await this.db.query(
      `UPDATE agents SET
        status = $2,
        current_task_id = $3,
        last_heartbeat_at = $4,
        success_count = $5,
        failure_count = $6,
        retry_count = $7,
        avg_duration_ms = $8,
        updated_at = $4
       WHERE role = $1`,
      [
        role,
        patch.status,
        patch.currentTaskId !== undefined ? patch.currentTaskId : row.current_task_id,
        now,
        nextSuccess,
        nextFailure,
        nextRetry,
        nextAvg
      ]
    );
  }

  // --- Workflows ---
  async createWorkflow(input: {
    id?: string;
    repositoryId: string;
    mode: "single-pass" | "night-shift";
    durationLimitSeconds?: number;
    logFilePath?: string;
    threadId?: string;
  }): Promise<WorkflowRecord> {
    const id = input.id ?? `wf_${randomUUID()}`;
    const threadId = input.threadId ?? `thread_${id}`;
    const now = nowIso();
    await this.db.query(
      `INSERT INTO workflows (
        id, repository_id, omega_run_id, thread_id, mode, status, started_at,
        ended_at, duration_limit_seconds, log_file_path, summary_json, created_at, updated_at
      ) VALUES ($1, $2, NULL, $3, $4, 'RUNNING', $5, NULL, $6, $7, '{}', $5, $5)`,
      [
        id,
        input.repositoryId,
        threadId,
        input.mode,
        now,
        input.durationLimitSeconds ?? null,
        input.logFilePath ?? null
      ]
    );
    return (await this.getWorkflow(id))!;
  }

  async getWorkflow(id: string): Promise<WorkflowRecord | null> {
    const res = await this.db.query("SELECT * FROM workflows WHERE id = $1", [id]);
    return res.rows[0] ? this.mapWorkflow(res.rows[0]) : null;
  }

  async listWorkflows(limit = 50): Promise<WorkflowRecord[]> {
    const res = await this.db.query(
      "SELECT * FROM workflows ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map((r) => this.mapWorkflow(r));
  }

  async updateWorkflow(
    id: string,
    patch: {
      status?: WorkflowStatus;
      omegaRunId?: string;
      endedAt?: string | null;
      summary?: Record<string, unknown>;
      logFilePath?: string;
    }
  ): Promise<void> {
    const current = await this.getWorkflow(id);
    if (!current) return;
    const now = nowIso();
    await this.db.query(
      `UPDATE workflows SET
        status = $2,
        omega_run_id = $3,
        ended_at = $4,
        summary_json = $5,
        log_file_path = $6,
        updated_at = $7
       WHERE id = $1`,
      [
        id,
        patch.status ?? current.status,
        patch.omegaRunId ?? current.omegaRunId,
        patch.endedAt !== undefined ? patch.endedAt : current.endedAt,
        JSON.stringify(patch.summary ? { ...current.summary, ...patch.summary } : current.summary),
        patch.logFilePath ?? current.logFilePath,
        now
      ]
    );
  }

  private mapWorkflow(row: Record<string, unknown>): WorkflowRecord {
    return {
      id: String(row.id),
      repositoryId: String(row.repository_id),
      omegaRunId: row.omega_run_id ? String(row.omega_run_id) : null,
      threadId: String(row.thread_id),
      mode: row.mode as "single-pass" | "night-shift",
      status: row.status as WorkflowStatus,
      startedAt: String(row.started_at),
      endedAt: row.ended_at ? String(row.ended_at) : null,
      durationLimitSeconds: row.duration_limit_seconds !== null ? Number(row.duration_limit_seconds) : null,
      logFilePath: row.log_file_path ? String(row.log_file_path) : null,
      summary: parseJson<Record<string, unknown>>(row.summary_json, {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  // --- Issues ---
  async upsertIssue(input: {
    repositoryId: string;
    externalId: string;
    source: string;
    title: string;
    description: string;
    classification: string;
    severity: SeverityLevel;
    priorityScore: number;
    priorityLabel: string;
    affectedComponents: readonly string[];
    complexity: string;
    resolutionStrategy: string;
    duplicateOfIssueId?: string | null;
    rawUrl?: string | null;
  }): Promise<IssueRecord> {
    const now = nowIso();
    const existing = await this.db.query(
      "SELECT * FROM issues WHERE repository_id = $1 AND source = $2 AND external_id = $3",
      [input.repositoryId, input.source, input.externalId]
    );
    if (existing.rows[0]) {
      const id = String(existing.rows[0].id);
      await this.db.query(
        `UPDATE issues SET
          title = $2, description = $3, classification = $4, severity = $5,
          priority_score = $6, priority_label = $7, affected_components_json = $8,
          complexity = $9, resolution_strategy = $10, duplicate_of_issue_id = $11,
          raw_url = $12, updated_at = $13
         WHERE id = $1`,
        [
          id,
          input.title,
          redactSecrets(input.description),
          input.classification,
          input.severity,
          input.priorityScore,
          input.priorityLabel,
          JSON.stringify(input.affectedComponents),
          input.complexity,
          input.resolutionStrategy,
          input.duplicateOfIssueId ?? null,
          input.rawUrl ?? null,
          now
        ]
      );
      return (await this.getIssue(id))!;
    }

    const id = `iss_${randomUUID()}`;
    await this.db.query(
      `INSERT INTO issues (
        id, repository_id, external_id, source, title, description, classification,
        severity, priority_score, priority_label, affected_components_json, complexity,
        resolution_strategy, duplicate_of_issue_id, status, raw_url, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'OPEN', $15, $16, $16)`,
      [
        id,
        input.repositoryId,
        input.externalId,
        input.source,
        input.title,
        redactSecrets(input.description),
        input.classification,
        input.severity,
        input.priorityScore,
        input.priorityLabel,
        JSON.stringify(input.affectedComponents),
        input.complexity,
        input.resolutionStrategy,
        input.duplicateOfIssueId ?? null,
        input.rawUrl ?? null,
        now
      ]
    );
    return (await this.getIssue(id))!;
  }

  async getIssue(id: string): Promise<IssueRecord | null> {
    const res = await this.db.query("SELECT * FROM issues WHERE id = $1", [id]);
    return res.rows[0] ? this.mapIssue(res.rows[0]) : null;
  }

  async listIssues(repositoryId?: string): Promise<IssueRecord[]> {
    const res = repositoryId
      ? await this.db.query(
          "SELECT * FROM issues WHERE repository_id = $1 ORDER BY priority_score DESC, created_at DESC",
          [repositoryId]
        )
      : await this.db.query("SELECT * FROM issues ORDER BY priority_score DESC, created_at DESC");
    return res.rows.map((r) => this.mapIssue(r));
  }

  async updateIssueStatus(id: string, status: string): Promise<void> {
    await this.db.query("UPDATE issues SET status = $2, updated_at = $3 WHERE id = $1", [
      id,
      status,
      nowIso()
    ]);
  }

  private mapIssue(row: Record<string, unknown>): IssueRecord {
    return {
      id: String(row.id),
      repositoryId: String(row.repository_id),
      externalId: String(row.external_id),
      source: String(row.source),
      title: String(row.title),
      description: String(row.description),
      classification: String(row.classification),
      severity: row.severity as SeverityLevel,
      priorityScore: Number(row.priority_score ?? 50),
      priorityLabel: String(row.priority_label ?? "P2"),
      affectedComponents: parseJson<string[]>(row.affected_components_json, []),
      complexity: String(row.complexity ?? "MEDIUM"),
      resolutionStrategy: String(row.resolution_strategy ?? ""),
      duplicateOfIssueId: row.duplicate_of_issue_id ? String(row.duplicate_of_issue_id) : null,
      status: String(row.status),
      rawUrl: row.raw_url ? String(row.raw_url) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  // --- Tasks (with atomic transitions, idempotency keys, and checkpoints) ---
  async createTaskIdempotent(input: {
    workflowId: string;
    repositoryId: string;
    issueId?: string | null;
    idempotencyKey: string;
    title: string;
    priority?: number;
    maxRetries?: number;
  }): Promise<{ task: TaskRecord; deduplicated: boolean }> {
    const existing = await this.db.query("SELECT * FROM tasks WHERE idempotency_key = $1", [
      input.idempotencyKey
    ]);
    if (existing.rows[0]) {
      return { task: this.mapTask(existing.rows[0]), deduplicated: true };
    }

    const id = `tsk_${randomUUID()}`;
    const now = nowIso();
    await this.db.query(
      `INSERT INTO tasks (
        id, workflow_id, repository_id, issue_id, idempotency_key, title, state,
        priority, attempt, max_retries, current_step, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7, 0, $8, 'DISCOVERY', $9, $9)`,
      [
        id,
        input.workflowId,
        input.repositoryId,
        input.issueId ?? null,
        input.idempotencyKey,
        input.title,
        input.priority ?? 50,
        input.maxRetries ?? this.config.maxTaskRetries,
        now
      ]
    );
    return { task: (await this.getTask(id))!, deduplicated: false };
  }

  async getTask(id: string): Promise<TaskRecord | null> {
    const res = await this.db.query("SELECT * FROM tasks WHERE id = $1", [id]);
    return res.rows[0] ? this.mapTask(res.rows[0]) : null;
  }

  async listTasks(filters?: { workflowId?: string; state?: TaskState }): Promise<TaskRecord[]> {
    if (filters?.workflowId && filters?.state) {
      const res = await this.db.query(
        "SELECT * FROM tasks WHERE workflow_id = $1 AND state = $2 ORDER BY priority DESC, created_at ASC",
        [filters.workflowId, filters.state]
      );
      return res.rows.map((r) => this.mapTask(r));
    }
    if (filters?.workflowId) {
      const res = await this.db.query(
        "SELECT * FROM tasks WHERE workflow_id = $1 ORDER BY priority DESC, created_at ASC",
        [filters.workflowId]
      );
      return res.rows.map((r) => this.mapTask(r));
    }
    if (filters?.state) {
      const res = await this.db.query(
        "SELECT * FROM tasks WHERE state = $1 ORDER BY priority DESC, created_at ASC",
        [filters.state]
      );
      return res.rows.map((r) => this.mapTask(r));
    }
    const res = await this.db.query("SELECT * FROM tasks ORDER BY created_at DESC LIMIT 200");
    return res.rows.map((r) => this.mapTask(r));
  }

  async transitionTaskState(
    taskId: string,
    nextState: TaskState,
    patch: {
      currentStep?: string;
      assignedAgent?: AgentRole | null;
      attempt?: number;
      nextRetryAt?: string | null;
      branchName?: string;
      worktreePath?: string;
      rca?: Record<string, unknown>;
      errorMessage?: string | null;
      lockedBy?: string | null;
      lockedUntil?: string | null;
    } = {}
  ): Promise<TaskRecord> {
    return this.db.transaction(async (tx) => {
      const res = await tx.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
      const row = res.rows[0];
      if (!row) throw new Error(`Task not found: ${taskId}`);
      const current = this.mapTask(row);
      if (!canTransitionTaskState(current.state, nextState)) {
        throw new Error(`Illegal task state transition from ${current.state} to ${nextState} for ${taskId}`);
      }
      const now = nowIso();
      const startedAt =
        current.startedAt ?? (nextState === "RUNNING" ? now : null);
      const completedAt =
        nextState === "COMPLETED" || nextState === "FAILED" || nextState === "CANCELLED"
          ? now
          : current.completedAt;

      await tx.query(
        `UPDATE tasks SET
          state = $2,
          current_step = $3,
          assigned_agent = $4,
          attempt = $5,
          next_retry_at = $6,
          branch_name = $7,
          worktree_path = $8,
          rca_json = $9,
          error_message = $10,
          locked_by = $11,
          locked_until = $12,
          started_at = $13,
          completed_at = $14,
          updated_at = $15
         WHERE id = $1`,
        [
          taskId,
          nextState,
          patch.currentStep ?? current.currentStep,
          patch.assignedAgent !== undefined ? patch.assignedAgent : current.assignedAgent,
          patch.attempt ?? current.attempt,
          patch.nextRetryAt !== undefined ? patch.nextRetryAt : current.nextRetryAt,
          patch.branchName ?? current.branchName,
          patch.worktreePath ?? current.worktreePath,
          patch.rca ? JSON.stringify(patch.rca) : current.rca ? JSON.stringify(current.rca) : null,
          patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage,
          patch.lockedBy !== undefined ? patch.lockedBy : current.lockedBy,
          patch.lockedUntil !== undefined ? patch.lockedUntil : current.lockedUntil,
          startedAt,
          completedAt,
          now
        ]
      );
      const updated = await tx.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
      return this.mapTask(updated.rows[0]!);
    });
  }

  async saveTaskCheckpoint(input: {
    taskId: string;
    workflowId: string;
    omegaCheckpointId?: string | null;
    stepName: string;
    state: Record<string, unknown>;
  }): Promise<TaskCheckpointRecord> {
    return this.db.transaction(async (tx) => {
      const seqRes = await tx.query<{ max_seq: number | null }>(
        "SELECT MAX(sequence) AS max_seq FROM task_checkpoints WHERE task_id = $1",
        [input.taskId]
      );
      const sequence = Number(seqRes.rows[0]?.max_seq ?? 0) + 1;
      const id = `cp_${randomUUID()}`;
      const now = nowIso();
      await tx.query(
        `INSERT INTO task_checkpoints (
          id, task_id, workflow_id, omega_checkpoint_id, step_name, sequence, state_json, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          input.taskId,
          input.workflowId,
          input.omegaCheckpointId ?? null,
          input.stepName,
          sequence,
          JSON.stringify(input.state),
          now
        ]
      );
      return {
        id,
        taskId: input.taskId,
        workflowId: input.workflowId,
        omegaCheckpointId: input.omegaCheckpointId ?? null,
        stepName: input.stepName,
        sequence,
        state: input.state,
        createdAt: now
      };
    });
  }

  async getLatestTaskCheckpoint(taskId: string): Promise<TaskCheckpointRecord | null> {
    const res = await this.db.query(
      "SELECT * FROM task_checkpoints WHERE task_id = $1 ORDER BY sequence DESC LIMIT 1",
      [taskId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      taskId: String(row.task_id),
      workflowId: String(row.workflow_id),
      omegaCheckpointId: row.omega_checkpoint_id ? String(row.omega_checkpoint_id) : null,
      stepName: String(row.step_name),
      sequence: Number(row.sequence),
      state: parseJson<Record<string, unknown>>(row.state_json, {}),
      createdAt: String(row.created_at)
    };
  }

  async listTaskCheckpoints(taskId: string): Promise<TaskCheckpointRecord[]> {
    const res = await this.db.query(
      "SELECT * FROM task_checkpoints WHERE task_id = $1 ORDER BY sequence ASC",
      [taskId]
    );
    return res.rows.map((row) => ({
      id: String(row.id),
      taskId: String(row.task_id),
      workflowId: String(row.workflow_id),
      omegaCheckpointId: row.omega_checkpoint_id ? String(row.omega_checkpoint_id) : null,
      stepName: String(row.step_name),
      sequence: Number(row.sequence),
      state: parseJson<Record<string, unknown>>(row.state_json, {}),
      createdAt: String(row.created_at)
    }));
  }

  async findRecoverableTasks(): Promise<TaskRecord[]> {
    const res = await this.db.query(
      `SELECT * FROM tasks
       WHERE state IN ('PENDING', 'QUEUED', 'RUNNING', 'VALIDATING', 'RETRYING')
       ORDER BY priority DESC, created_at ASC`
    );
    return res.rows.map((r) => this.mapTask(r));
  }

  async moveToDeadLetterQueue(task: TaskRecord, reason: string): Promise<void> {
    const latestCp = await this.getLatestTaskCheckpoint(task.id);
    await this.db.query(
      `INSERT INTO dead_letter_tasks (
        id, task_id, workflow_id, reason, last_checkpoint_json, attempts, requeued, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        `dlq_${randomUUID()}`,
        task.id,
        task.workflowId,
        redactSecrets(reason),
        latestCp ? JSON.stringify(latestCp.state) : null,
        task.attempt,
        false,
        nowIso()
      ]
    );
  }

  async listDeadLetterTasks(): Promise<Record<string, unknown>[]> {
    const res = await this.db.query("SELECT * FROM dead_letter_tasks ORDER BY created_at DESC LIMIT 100");
    return res.rows;
  }

  private mapTask(row: Record<string, unknown>): TaskRecord {
    return {
      id: String(row.id),
      workflowId: String(row.workflow_id),
      repositoryId: String(row.repository_id),
      issueId: row.issue_id ? String(row.issue_id) : null,
      idempotencyKey: String(row.idempotency_key),
      title: String(row.title),
      state: row.state as TaskState,
      priority: Number(row.priority ?? 50),
      attempt: Number(row.attempt ?? 0),
      maxRetries: Number(row.max_retries ?? 3),
      nextRetryAt: row.next_retry_at ? String(row.next_retry_at) : null,
      currentStep: String(row.current_step ?? "DISCOVERY"),
      assignedAgent: row.assigned_agent ? (String(row.assigned_agent) as AgentRole) : null,
      branchName: row.branch_name ? String(row.branch_name) : null,
      worktreePath: row.worktree_path ? String(row.worktree_path) : null,
      rca: row.rca_json ? parseJson<Record<string, unknown>>(row.rca_json, {}) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      lockedBy: row.locked_by ? String(row.locked_by) : null,
      lockedUntil: row.locked_until ? String(row.locked_until) : null,
      startedAt: row.started_at ? String(row.started_at) : null,
      completedAt: row.completed_at ? String(row.completed_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  // --- Agent Executions ---
  async recordAgentExecution(input: {
    workflowId: string;
    taskId?: string | null;
    agentRole: AgentRole;
    status: "RUNNING" | "SUCCEEDED" | "FAILED" | "RETRYING";
    inputSummary: string;
    outputSummary?: string | null;
    confidence?: number | null;
    durationMs?: number | null;
    attempt?: number;
    errorMessage?: string | null;
    metadata?: Record<string, unknown>;
    startedAt?: string;
    endedAt?: string | null;
  }): Promise<string> {
    const id = `exec_${randomUUID()}`;
    await this.db.query(
      `INSERT INTO agent_executions (
        id, workflow_id, task_id, agent_role, status, input_summary, output_summary,
        confidence, duration_ms, attempt, error_message, metadata_json, started_at, ended_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        input.workflowId,
        input.taskId ?? null,
        input.agentRole,
        input.status,
        redactSecrets(input.inputSummary).slice(0, 1000),
        input.outputSummary ? redactSecrets(input.outputSummary).slice(0, 4000) : null,
        input.confidence ?? null,
        input.durationMs ?? null,
        input.attempt ?? 1,
        input.errorMessage ? redactSecrets(input.errorMessage).slice(0, 1500) : null,
        JSON.stringify(input.metadata ?? {}),
        input.startedAt ?? nowIso(),
        input.endedAt ?? null
      ]
    );
    return id;
  }

  async listAgentExecutions(workflowId?: string, limit = 100): Promise<Record<string, unknown>[]> {
    const res = workflowId
      ? await this.db.query(
          "SELECT * FROM agent_executions WHERE workflow_id = $1 ORDER BY started_at DESC LIMIT $2",
          [workflowId, limit]
        )
      : await this.db.query(
          "SELECT * FROM agent_executions ORDER BY started_at DESC LIMIT $1",
          [limit]
        );
    return res.rows;
  }

  // --- Code Changes & Pull Requests ---
  async createCodeChange(input: {
    taskId: string;
    repositoryId: string;
    branchName: string;
    commitSha?: string | null;
    summary: string;
    diffText: string;
    filesChanged: readonly string[];
    linesAdded: number;
    linesDeleted: number;
    riskScore: number;
    riskLevel: string;
    riskBreakdown: readonly Record<string, unknown>[];
    approvalStatus: ApprovalDecision;
  }): Promise<CodeChangeRecord> {
    const id = `chg_${randomUUID()}`;
    const now = nowIso();
    await this.db.query(
      `INSERT INTO code_changes (
        id, task_id, repository_id, branch_name, commit_sha, summary, diff_text,
        files_changed_json, lines_added, lines_deleted, risk_score, risk_level,
        risk_breakdown_json, approval_status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)`,
      [
        id,
        input.taskId,
        input.repositoryId,
        input.branchName,
        input.commitSha ?? null,
        redactSecrets(input.summary),
        redactSecrets(input.diffText),
        JSON.stringify(input.filesChanged),
        input.linesAdded,
        input.linesDeleted,
        input.riskScore,
        input.riskLevel,
        JSON.stringify(input.riskBreakdown),
        input.approvalStatus,
        now
      ]
    );
    return (await this.getCodeChange(id))!;
  }

  async getCodeChange(id: string): Promise<CodeChangeRecord | null> {
    const res = await this.db.query("SELECT * FROM code_changes WHERE id = $1", [id]);
    return res.rows[0] ? this.mapCodeChange(res.rows[0]) : null;
  }

  async listCodeChanges(approvalStatus?: ApprovalDecision): Promise<CodeChangeRecord[]> {
    const res = approvalStatus
      ? await this.db.query(
          "SELECT * FROM code_changes WHERE approval_status = $1 ORDER BY created_at DESC",
          [approvalStatus]
        )
      : await this.db.query("SELECT * FROM code_changes ORDER BY created_at DESC LIMIT 100");
    return res.rows.map((r) => this.mapCodeChange(r));
  }

  async updateCodeChangeApproval(
    id: string,
    decision: ApprovalDecision,
    userId: string,
    comment?: string
  ): Promise<CodeChangeRecord | null> {
    const now = nowIso();
    await this.db.query(
      `UPDATE code_changes SET
        approval_status = $2, approved_by = $3, approval_comment = $4, approved_at = $5, updated_at = $5
       WHERE id = $1`,
      [id, decision, userId, comment ?? null, now]
    );
    return this.getCodeChange(id);
  }

  private mapCodeChange(row: Record<string, unknown>): CodeChangeRecord {
    return {
      id: String(row.id),
      taskId: String(row.task_id),
      repositoryId: String(row.repository_id),
      branchName: String(row.branch_name),
      commitSha: row.commit_sha ? String(row.commit_sha) : null,
      summary: String(row.summary),
      diffText: String(row.diff_text),
      filesChanged: parseJson<string[]>(row.files_changed_json, []),
      linesAdded: Number(row.lines_added ?? 0),
      linesDeleted: Number(row.lines_deleted ?? 0),
      riskScore: Number(row.risk_score ?? 0),
      riskLevel: String(row.risk_level ?? "LOW"),
      riskBreakdown: parseJson<Record<string, unknown>[]>(row.risk_breakdown_json, []),
      approvalStatus: row.approval_status as ApprovalDecision,
      approvedBy: row.approved_by ? String(row.approved_by) : null,
      approvalComment: row.approval_comment ? String(row.approval_comment) : null,
      approvedAt: row.approved_at ? String(row.approved_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  async upsertPullRequest(input: {
    taskId: string;
    repositoryId: string;
    codeChangeId: string;
    idempotencyKey: string;
    prNumber?: number | null;
    title: string;
    body: string;
    headBranch: string;
    baseBranch: string;
    status: string;
    url?: string | null;
  }): Promise<PullRequestRecord> {
    const existing = await this.db.query("SELECT * FROM pull_requests WHERE idempotency_key = $1", [
      input.idempotencyKey
    ]);
    const now = nowIso();
    if (existing.rows[0]) {
      const row = existing.rows[0];
      return {
        id: String(row.id),
        taskId: String(row.task_id),
        repositoryId: String(row.repository_id),
        codeChangeId: String(row.code_change_id),
        idempotencyKey: String(row.idempotency_key),
        prNumber: row.pr_number !== null ? Number(row.pr_number) : null,
        title: String(row.title),
        body: String(row.body),
        headBranch: String(row.head_branch),
        baseBranch: String(row.base_branch),
        status: String(row.status),
        url: row.url ? String(row.url) : null,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at)
      };
    }

    const id = `pr_${randomUUID()}`;
    await this.db.query(
      `INSERT INTO pull_requests (
        id, task_id, repository_id, code_change_id, idempotency_key, pr_number,
        title, body, head_branch, base_branch, status, url, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13)`,
      [
        id,
        input.taskId,
        input.repositoryId,
        input.codeChangeId,
        input.idempotencyKey,
        input.prNumber ?? null,
        input.title,
        redactSecrets(input.body),
        input.headBranch,
        input.baseBranch,
        input.status,
        input.url ?? null,
        now
      ]
    );
    return {
      id,
      taskId: input.taskId,
      repositoryId: input.repositoryId,
      codeChangeId: input.codeChangeId,
      idempotencyKey: input.idempotencyKey,
      prNumber: input.prNumber ?? null,
      title: input.title,
      body: input.body,
      headBranch: input.headBranch,
      baseBranch: input.baseBranch,
      status: input.status,
      url: input.url ?? null,
      createdAt: now,
      updatedAt: now
    };
  }

  async listPullRequests(): Promise<Record<string, unknown>[]> {
    const res = await this.db.query("SELECT * FROM pull_requests ORDER BY created_at DESC LIMIT 100");
    return res.rows;
  }

  // --- Tests, Quality Gates, Security Findings ---
  async recordTestResult(input: {
    taskId: string;
    phase: "baseline" | "post-fix" | "regression" | "flaky-check";
    command: string;
    passed: boolean;
    totalTests: number;
    passedTests: number;
    failedTests: number;
    skippedTests: number;
    flakyDetected: boolean;
    durationMs: number;
    outputLog: string;
  }): Promise<string> {
    const id = `tst_${randomUUID()}`;
    await this.db.query(
      `INSERT INTO test_results (
        id, task_id, phase, command, passed, total_tests, passed_tests, failed_tests,
        skipped_tests, flaky_detected, duration_ms, output_log, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        input.taskId,
        input.phase,
        input.command,
        input.passed,
        input.totalTests,
        input.passedTests,
        input.failedTests,
        input.skippedTests,
        input.flakyDetected,
        input.durationMs,
        redactSecrets(input.outputLog).slice(0, 20_000),
        nowIso()
      ]
    );
    return id;
  }

  async listTestResults(taskId?: string): Promise<Record<string, unknown>[]> {
    const res = taskId
      ? await this.db.query("SELECT * FROM test_results WHERE task_id = $1 ORDER BY created_at DESC", [taskId])
      : await this.db.query("SELECT * FROM test_results ORDER BY created_at DESC LIMIT 100");
    return res.rows.map((r) => ({ ...r, passed: asBool(r.passed), flaky_detected: asBool(r.flaky_detected) }));
  }

  async recordQualityGateResult(input: {
    repositoryId: string;
    taskId?: string | null;
    phase: "baseline" | "post-fix" | "periodic";
    status: string;
    bugsCount: number;
    vulnerabilitiesCount: number;
    codeSmellsCount: number;
    securityHotspotsCount: number;
    coverage?: number | null;
    duplicatedLinesDensity?: number | null;
    findings: readonly Record<string, unknown>[];
    conditions: readonly Record<string, unknown>[];
    source: string;
  }): Promise<string> {
    const id = `qg_${randomUUID()}`;
    await this.db.query(
      `INSERT INTO quality_gate_results (
        id, repository_id, task_id, phase, status, bugs_count, vulnerabilities_count,
        code_smells_count, security_hotspots_count, coverage, duplicated_lines_density,
        findings_json, conditions_json, source, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        id,
        input.repositoryId,
        input.taskId ?? null,
        input.phase,
        input.status,
        input.bugsCount,
        input.vulnerabilitiesCount,
        input.codeSmellsCount,
        input.securityHotspotsCount,
        input.coverage ?? null,
        input.duplicatedLinesDensity ?? null,
        JSON.stringify(input.findings),
        JSON.stringify(input.conditions),
        input.source,
        nowIso()
      ]
    );
    return id;
  }

  async listQualityGateResults(repositoryId?: string, taskId?: string): Promise<Record<string, unknown>[]> {
    if (taskId) {
      const res = await this.db.query(
        "SELECT * FROM quality_gate_results WHERE task_id = $1 ORDER BY created_at DESC LIMIT 50",
        [taskId]
      );
      return res.rows;
    }
    const res = repositoryId
      ? await this.db.query(
          "SELECT * FROM quality_gate_results WHERE repository_id = $1 ORDER BY created_at DESC LIMIT 50",
          [repositoryId]
        )
      : await this.db.query("SELECT * FROM quality_gate_results ORDER BY created_at DESC LIMIT 50");
    return res.rows;
  }

  async recordSecurityFinding(input: {
    repositoryId: string;
    taskId?: string | null;
    category: string;
    severity: SeverityLevel;
    title: string;
    filePath?: string | null;
    lineNumber?: number | null;
    description: string;
    remediation: string;
    status?: string;
  }): Promise<string> {
    const id = `sec_${randomUUID()}`;
    await this.db.query(
      `INSERT INTO security_findings (
        id, repository_id, task_id, category, severity, title, file_path, line_number,
        description, remediation, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        input.repositoryId,
        input.taskId ?? null,
        input.category,
        input.severity,
        input.title,
        input.filePath ?? null,
        input.lineNumber ?? null,
        redactSecrets(input.description),
        input.remediation,
        input.status ?? "OPEN",
        nowIso()
      ]
    );
    return id;
  }

  async listSecurityFindings(taskId?: string): Promise<Record<string, unknown>[]> {
    const res = taskId
      ? await this.db.query("SELECT * FROM security_findings WHERE task_id = $1 ORDER BY created_at DESC", [taskId])
      : await this.db.query("SELECT * FROM security_findings ORDER BY created_at DESC LIMIT 100");
    return res.rows;
  }

  // --- Logs, Reports, Notifications, Audits, Usage, Heartbeats, Settings ---
  async appendExecutionLog(input: {
    workflowId?: string | null;
    taskId?: string | null;
    agentRole?: AgentRole | null;
    level: "INFO" | "WARN" | "ERROR" | "DEBUG";
    eventType: string;
    message: string;
    data?: Record<string, unknown>;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO execution_logs (
        id, workflow_id, task_id, agent_role, level, event_type, message, data_json, timestamp
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        `log_${randomUUID()}`,
        input.workflowId ?? null,
        input.taskId ?? null,
        input.agentRole ?? null,
        input.level,
        input.eventType,
        redactSecrets(input.message),
        JSON.stringify(input.data ?? {}),
        nowIso()
      ]
    );
  }

  async listExecutionLogs(workflowId?: string, limit = 150): Promise<Record<string, unknown>[]> {
    const res = workflowId
      ? await this.db.query(
          "SELECT * FROM execution_logs WHERE workflow_id = $1 ORDER BY timestamp DESC LIMIT $2",
          [workflowId, limit]
        )
      : await this.db.query("SELECT * FROM execution_logs ORDER BY timestamp DESC LIMIT $1", [limit]);
    return res.rows;
  }

  async saveMorningReport(input: {
    workflowId?: string | null;
    title: string;
    executiveSummary: string;
    metrics: Record<string, unknown>;
    markdownContent: string;
    filePath?: string | null;
    deliveredChannels?: readonly string[];
  }): Promise<string> {
    const id = `rep_${randomUUID()}`;
    await this.db.query(
      `INSERT INTO morning_reports (
        id, workflow_id, title, executive_summary, metrics_json, markdown_content,
        file_path, delivered_channels_json, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        input.workflowId ?? null,
        input.title,
        input.executiveSummary,
        JSON.stringify(input.metrics),
        input.markdownContent,
        input.filePath ?? null,
        JSON.stringify(input.deliveredChannels ?? []),
        nowIso()
      ]
    );
    return id;
  }

  async listMorningReports(): Promise<Record<string, unknown>[]> {
    const res = await this.db.query("SELECT * FROM morning_reports ORDER BY created_at DESC LIMIT 50");
    return res.rows;
  }

  async getMorningReport(id: string): Promise<Record<string, unknown> | null> {
    const res = await this.db.query("SELECT * FROM morning_reports WHERE id = $1", [id]);
    return res.rows[0] ?? null;
  }

  async createNotification(input: {
    severity: SeverityLevel;
    title: string;
    message: string;
    link?: string | null;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO notifications (id, severity, title, message, link, is_read, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [`ntf_${randomUUID()}`, input.severity, input.title, redactSecrets(input.message), input.link ?? null, false, nowIso()]
    );
  }

  async listNotifications(limit = 50): Promise<Record<string, unknown>[]> {
    const res = await this.db.query("SELECT * FROM notifications ORDER BY created_at DESC LIMIT $1", [limit]);
    return res.rows.map((r) => ({ ...r, is_read: asBool(r.is_read) }));
  }

  async markNotificationRead(id: string): Promise<void> {
    await this.db.query("UPDATE notifications SET is_read = $2 WHERE id = $1", [id, true]);
  }

  async recordAuditEvent(input: {
    actorId?: string | null;
    actorRole?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    details?: Record<string, unknown>;
    ipAddress?: string | null;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO audit_events (id, actor_id, actor_role, action, resource_type, resource_id, details_json, ip_address, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        `aud_${randomUUID()}`,
        input.actorId ?? null,
        input.actorRole ?? null,
        input.action,
        input.resourceType,
        input.resourceId,
        JSON.stringify(input.details ?? {}),
        input.ipAddress ?? null,
        nowIso()
      ]
    );
  }

  async listAuditEvents(limit = 100): Promise<Record<string, unknown>[]> {
    const res = await this.db.query("SELECT * FROM audit_events ORDER BY created_at DESC LIMIT $1", [limit]);
    return res.rows;
  }

  async recordModelUsage(input: {
    workflowId?: string | null;
    taskId?: string | null;
    agentRole: AgentRole;
    providerId: string;
    modelId: string;
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd: number;
    cached?: boolean;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO model_usage (
        id, workflow_id, task_id, agent_role, provider_id, model_id,
        prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, cached, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        `use_${randomUUID()}`,
        input.workflowId ?? null,
        input.taskId ?? null,
        input.agentRole,
        input.providerId,
        input.modelId,
        input.promptTokens,
        input.completionTokens,
        input.promptTokens + input.completionTokens,
        input.estimatedCostUsd,
        input.cached ?? false,
        nowIso()
      ]
    );
  }

  async getDailyCostSummary(): Promise<{ totalCostUsd: number; totalTokens: number; calls: number }> {
    const dayPrefix = nowIso().slice(0, 10);
    const res = await this.db.query<{
      cost: number | null;
      tokens: number | null;
      calls: number | null;
    }>(
      `SELECT SUM(estimated_cost_usd) AS cost, SUM(total_tokens) AS tokens, COUNT(*) AS calls
       FROM model_usage WHERE created_at LIKE $1`,
      [`${dayPrefix}%`]
    );
    const row = res.rows[0];
    return {
      totalCostUsd: Number(row?.cost ?? 0),
      totalTokens: Number(row?.tokens ?? 0),
      calls: Number(row?.calls ?? 0)
    };
  }

  async upsertWorkerHeartbeat(input: {
    workerId: string;
    pid: number;
    hostname: string;
    activeWorkflowId?: string | null;
    activeTaskId?: string | null;
    status: string;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO worker_heartbeats (
        worker_id, pid, hostname, active_workflow_id, active_task_id, status, last_heartbeat_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (worker_id) DO UPDATE SET
        pid = EXCLUDED.pid,
        hostname = EXCLUDED.hostname,
        active_workflow_id = EXCLUDED.active_workflow_id,
        active_task_id = EXCLUDED.active_task_id,
        status = EXCLUDED.status,
        last_heartbeat_at = EXCLUDED.last_heartbeat_at`,
      [
        input.workerId,
        input.pid,
        input.hostname,
        input.activeWorkflowId ?? null,
        input.activeTaskId ?? null,
        input.status,
        nowIso()
      ]
    );
  }

  async listWorkerHeartbeats(): Promise<Record<string, unknown>[]> {
    const res = await this.db.query("SELECT * FROM worker_heartbeats ORDER BY last_heartbeat_at DESC");
    return res.rows;
  }

  async saveSetting(key: string, value: unknown): Promise<void> {
    await this.db.query(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = EXCLUDED.updated_at`,
      [key, JSON.stringify(value), nowIso()]
    );
  }

  async getAllSettings(): Promise<Record<string, unknown>> {
    const res = await this.db.query("SELECT key, value_json FROM app_settings");
    const out: Record<string, unknown> = {};
    for (const row of res.rows) {
      out[String(row.key)] = parseJson(row.value_json, null);
    }
    return out;
  }

  async getAnalyticsSummary(): Promise<Record<string, unknown>> {
    const [repos, tasks, issues, tests, gates, usage, changes, prs, logs] = await Promise.all([
      this.listRepositories(),
      this.listTasks(),
      this.listIssues(),
      this.listTestResults(),
      this.listQualityGateResults(),
      this.db.query("SELECT agent_role, model_id, SUM(total_tokens) AS tokens, SUM(estimated_cost_usd) AS cost, COUNT(*) AS calls FROM model_usage GROUP BY agent_role, model_id"),
      this.listCodeChanges(),
      this.listPullRequests(),
      this.listExecutionLogs(undefined, 30)
    ]);

    const taskByState: Record<string, number> = {};
    for (const t of tasks) {
      taskByState[t.state] = (taskByState[t.state] ?? 0) + 1;
    }

    const totalTests = tests.length;
    const passedTests = tests.filter((t) => Boolean(t.passed)).length;

    return {
      repositoriesCount: repos.length,
      avgHealthScore:
        repos.length > 0
          ? Math.round(repos.reduce((acc, r) => acc + r.healthScore, 0) / repos.length)
          : 100,
      tasksCount: tasks.length,
      tasksByState: taskByState,
      issuesCount: issues.length,
      openIssuesCount: issues.filter((i) => i.status === "OPEN").length,
      resolvedIssuesCount: issues.filter((i) => i.status === "RESOLVED").length,
      pendingApprovalsCount: changes.filter((c) => c.approvalStatus === "PENDING").length,
      pullRequestsCount: prs.length,
      testPassRate: totalTests > 0 ? Math.round((passedTests / totalTests) * 100) : 100,
      latestQualityGate: gates[0] ?? null,
      modelUsageByAgent: usage.rows,
      recentLogsCount: logs.length
    };
  }
}
