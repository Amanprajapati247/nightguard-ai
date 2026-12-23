import { z } from "zod";

export const TASK_STATES = [
  "PENDING",
  "QUEUED",
  "RUNNING",
  "VALIDATING",
  "RETRYING",
  "AWAITING_APPROVAL",
  "COMPLETED",
  "FAILED",
  "CANCELLED"
] as const;

export type TaskState = (typeof TASK_STATES)[number];

export const TASK_TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  PENDING: ["QUEUED", "CANCELLED", "FAILED"],
  QUEUED: ["RUNNING", "CANCELLED", "FAILED"],
  RUNNING: ["VALIDATING", "RETRYING", "AWAITING_APPROVAL", "COMPLETED", "FAILED", "CANCELLED"],
  VALIDATING: ["RETRYING", "AWAITING_APPROVAL", "COMPLETED", "FAILED", "CANCELLED"],
  RETRYING: ["QUEUED", "RUNNING", "FAILED", "CANCELLED"],
  AWAITING_APPROVAL: ["RUNNING", "COMPLETED", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: ["QUEUED", "RETRYING"],
  CANCELLED: []
};

export function canTransitionTaskState(from: TaskState, to: TaskState): boolean {
  if (from === to) return true;
  return TASK_TRANSITIONS[from].includes(to);
}

export const AGENT_ROLES = [
  "supervisor",
  "repo-monitor",
  "issue-triage",
  "root-cause-analyst",
  "tirion-coder",
  "security-analyst",
  "test-runner",
  "sonarqube-quality",
  "pr-manager",
  "morning-reporter"
] as const;

export type AgentRole = (typeof AGENT_ROLES)[number];

export const AGENT_STATUSES = ["IDLE", "RUNNING", "DEGRADED", "RECOVERING", "OFFLINE"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const SEVERITY_LEVELS = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const;
export type SeverityLevel = (typeof SEVERITY_LEVELS)[number];

export const USER_ROLES = ["admin", "operator", "viewer"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const WORKFLOW_STATUSES = ["PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL", "COMPLETED", "FAILED", "CANCELLED"] as const;
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const APPROVAL_DECISIONS = ["PENDING", "APPROVED", "REJECTED", "REVISION_REQUESTED"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const AgentMetadataSchema = z.object({
  id: z.string(),
  role: z.enum(AGENT_ROLES),
  name: z.string(),
  description: z.string(),
  status: z.enum(AGENT_STATUSES),
  dependencies: z.array(z.enum(AGENT_ROLES)),
  currentTaskId: z.string().nullable(),
  lastHeartbeatAt: z.string().nullable(),
  successCount: z.number().int().nonnegative(),
  failureCount: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
  avgDurationMs: z.number().nonnegative(),
  modelPreference: z.string()
});

export type AgentMetadata = z.infer<typeof AgentMetadataSchema>;

export const RepositoryCreateSchema = z.object({
  owner: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
  name: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
  defaultBranch: z.string().min(1).max(100).default("main"),
  sonarProjectKey: z.string().max(200).optional(),
  sonarOrganization: z.string().max(200).optional(),
  monitoringEnabled: z.boolean().default(true),
  autoCreatePr: z.boolean().default(false),
  pollIntervalSeconds: z.number().int().min(30).max(86400).default(300)
});

export type RepositoryCreateInput = z.infer<typeof RepositoryCreateSchema>;

export const WorkflowStartSchema = z.object({
  repositoryId: z.string().min(1),
  mode: z.enum(["single-pass", "night-shift"]).default("single-pass"),
  durationSeconds: z.number().int().min(10).max(86400).optional(),
  issueId: z.string().optional(),
  autoCreatePr: z.boolean().optional(),
  routineModel: z.string().optional(),
  reasoningModel: z.string().optional()
});

export type WorkflowStartInput = z.infer<typeof WorkflowStartSchema>;

export const CodeChangeApprovalSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED", "REVISION_REQUESTED"]),
  comment: z.string().max(2000).optional(),
  createPr: z.boolean().optional()
});

export type CodeChangeApprovalInput = z.infer<typeof CodeChangeApprovalSchema>;

export const AppSettingsUpdateSchema = z.object({
  githubApiUrl: z.string().url().optional(),
  authorizedRepos: z.array(z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)).optional(),
  sonarHostUrl: z.string().url().optional(),
  sonarOrganization: z.string().max(200).optional(),
  sonarProjectKey: z.string().max(200).optional(),
  sonarCloudRegion: z.enum(["us", "eu"]).optional(),
  defaultRoutineModel: z.string().min(3).max(200).optional(),
  defaultReasoningModel: z.string().min(3).max(200).optional(),
  ollamaBaseUrl: z.string().url().optional(),
  nightShiftDurationSeconds: z.number().int().min(60).max(86400).optional(),
  nightShiftPollIntervalSeconds: z.number().int().min(30).max(3600).optional(),
  maxDailyCostUsd: z.number().positive().max(1000).optional(),
  maxTaskCostUsd: z.number().positive().max(100).optional(),
  maxTaskRetries: z.number().int().min(0).max(10).optional(),
  autoCreatePr: z.boolean().optional(),
  requireApprovalRiskThreshold: z.number().int().min(0).max(100).optional(),
  slackWebhookUrl: z.string().optional(),
  discordWebhookUrl: z.string().optional(),
  reportEmailTo: z.string().optional()
});

export type AppSettingsUpdate = z.infer<typeof AppSettingsUpdateSchema>;

export interface LiveEvent {
  readonly id: string;
  readonly timestamp: string;
  readonly type:
    | "workflow.started"
    | "workflow.completed"
    | "workflow.failed"
    | "workflow.recovered"
    | "task.transition"
    | "task.checkpoint"
    | "agent.started"
    | "agent.completed"
    | "agent.failed"
    | "agent.heartbeat"
    | "approval.requested"
    | "approval.decided"
    | "log.entry"
    | "night_shift.tick"
    | "report.generated";
  readonly workflowId?: string;
  readonly taskId?: string;
  readonly agentRole?: AgentRole;
  readonly message: string;
  readonly payload?: Record<string, unknown>;
}
