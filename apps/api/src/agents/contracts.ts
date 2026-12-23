import { z } from "zod";
import type { AgentRole, LiveEvent, SeverityLevel } from "@nightguard/shared";

export const TriageOutputSchema = z.object({
  classification: z.enum(["BUG", "SECURITY", "CI_FAILURE", "DEPENDENCY", "TECH_DEBT"]),
  severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"]),
  complexity: z.enum(["LOW", "MEDIUM", "HIGH"]),
  affectedComponents: z.array(z.string()),
  resolutionStrategy: z.string(),
  duplicateOfIssueId: z.string().nullable(),
  analysisSource: z.enum(["llm", "deterministic"])
});

export type TriageOutput = z.infer<typeof TriageOutputSchema>;

export const RootCauseOutputSchema = z.object({
  probableRootCause: z.string(),
  affectedFiles: z.array(z.string()),
  affectedSymbols: z.array(z.string()),
  downstreamModules: z.array(z.string()),
  remediationPlan: z.string(),
  confidence: z.number().min(0).max(1),
  evidence: z.array(z.string()),
  analysisSource: z.enum(["llm", "deterministic"])
});

export type RootCauseOutput = z.infer<typeof RootCauseOutputSchema>;

export interface SecurityAuditOutput {
  readonly passed: boolean;
  readonly maxSeverity: SeverityLevel | "NONE";
  readonly findings: readonly {
    readonly category: string;
    readonly severity: SeverityLevel;
    readonly title: string;
    readonly filePath?: string;
    readonly lineNumber?: number;
    readonly description: string;
    readonly remediation: string;
  }[];
  readonly touchesSensitivePath: boolean;
  readonly touchesDependencies: boolean;
}

export interface TestExecutionOutput {
  readonly passed: boolean;
  readonly command: string;
  readonly totalTests: number;
  readonly passedTests: number;
  readonly failedTests: number;
  readonly skippedTests: number;
  readonly flakyDetected: boolean;
  readonly durationMs: number;
  readonly outputLog: string;
}

export interface SonarValidationOutput {
  readonly passed: boolean;
  readonly qualityGateStatus: string;
  readonly bugsCount: number;
  readonly vulnerabilitiesCount: number;
  readonly codeSmellsCount: number;
  readonly blockingReasons: readonly string[];
  readonly source: string;
}

export interface VerificationChallengeOutput {
  readonly approved: boolean;
  readonly reviewerNotes: string;
  readonly missingEvidence: readonly string[];
}

export type EventSink = (event: LiveEvent) => void;

export interface AgentProgressLogger {
  emit(event: Omit<LiveEvent, "id" | "timestamp">): Promise<void>;
  log(
    level: "INFO" | "WARN" | "ERROR" | "DEBUG",
    eventType: string,
    message: string,
    meta?: { workflowId?: string; taskId?: string; agentRole?: AgentRole; data?: Record<string, unknown> }
  ): Promise<void>;
}
