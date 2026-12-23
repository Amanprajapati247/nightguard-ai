import type { SeverityLevel } from "./contracts.js";

export interface RiskScoringInput {
  readonly maxSecuritySeverity: SeverityLevel | "NONE";
  readonly filesChanged: number;
  readonly linesChanged: number;
  readonly testPassRate: number; // 0..1
  readonly affectedDependentModules: number;
  readonly cyclomaticComplexityDelta: number;
  readonly aiConfidence: number; // 0..1
  readonly touchesSensitivePath: boolean;
  readonly touchesDependencies: boolean;
}

export interface RiskFactorBreakdown {
  readonly factor: string;
  readonly weight: number;
  readonly points: number;
  readonly reason: string;
}

export interface RiskAssessment {
  readonly score: number; // 0..100
  readonly level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  readonly requiresHumanApproval: boolean;
  readonly factors: readonly RiskFactorBreakdown[];
  readonly summary: string;
}

const SEVERITY_POINTS: Record<SeverityLevel | "NONE", number> = {
  CRITICAL: 35,
  HIGH: 24,
  MEDIUM: 12,
  LOW: 4,
  INFO: 1,
  NONE: 0
};

/**
 * Explainable deterministic rule engine for change-risk scoring.
 * Never fabricates AI probabilities; every point traces directly to concrete code, test, and security evidence.
 */
export function calculateChangeRisk(
  input: RiskScoringInput,
  approvalThreshold = 55
): RiskAssessment {
  const factors: RiskFactorBreakdown[] = [];

  const secPoints = SEVERITY_POINTS[input.maxSecuritySeverity];
  factors.push({
    factor: "security_severity",
    weight: 35,
    points: secPoints,
    reason: input.maxSecuritySeverity === "NONE"
      ? "No security findings detected in diff or dependencies."
      : `Highest security severity detected: ${input.maxSecuritySeverity}.`
  });

  const filePoints = Math.min(15, Math.round(input.filesChanged * 2.5 + Math.min(10, input.linesChanged / 80)));
  factors.push({
    factor: "change_surface",
    weight: 15,
    points: filePoints,
    reason: `${input.filesChanged} file(s) and ${input.linesChanged} line(s) modified.`
  });

  const clampedTestRate = Math.max(0, Math.min(1, input.testPassRate));
  const testPenalty = Math.round((1 - clampedTestRate) * 20);
  factors.push({
    factor: "test_verification",
    weight: 20,
    points: testPenalty,
    reason: clampedTestRate === 1
      ? "100% of executed tests passed."
      : `Test pass rate is ${Math.round(clampedTestRate * 100)}%, increasing regression risk.`
  });

  const depPoints = Math.min(
    12,
    (input.touchesDependencies ? 6 : 0) + Math.min(6, input.affectedDependentModules * 2)
  );
  factors.push({
    factor: "dependency_impact",
    weight: 12,
    points: depPoints,
    reason: `Touches dependencies=${input.touchesDependencies}; affected downstream modules=${input.affectedDependentModules}.`
  });

  const complexityPoints = Math.min(8, Math.max(0, Math.round(input.cyclomaticComplexityDelta * 1.5)));
  factors.push({
    factor: "complexity_delta",
    weight: 8,
    points: complexityPoints,
    reason: `Estimated branch/complexity delta: ${input.cyclomaticComplexityDelta >= 0 ? "+" : ""}${input.cyclomaticComplexityDelta}.`
  });

  const clampedConf = Math.max(0, Math.min(1, input.aiConfidence));
  const confPenalty = Math.round((1 - clampedConf) * 10);
  factors.push({
    factor: "evidence_confidence",
    weight: 10,
    points: confPenalty,
    reason: `Evidence-backed RCA confidence: ${Math.round(clampedConf * 100)}%.`
  });

  const sensitivePoints = input.touchesSensitivePath ? 15 : 0;
  if (sensitivePoints > 0) {
    factors.push({
      factor: "sensitive_component",
      weight: 15,
      points: sensitivePoints,
      reason: "Modifies authentication, security, CI/CD, migration, or secret-handling path."
    });
  }

  const rawScore = factors.reduce((sum, item) => sum + item.points, 0);
  const score = Math.max(0, Math.min(100, rawScore));

  let level: RiskAssessment["level"] = "LOW";
  if (score >= 75) level = "CRITICAL";
  else if (score >= 55) level = "HIGH";
  else if (score >= 30) level = "MEDIUM";

  const requiresHumanApproval =
    score >= approvalThreshold ||
    input.touchesSensitivePath ||
    input.maxSecuritySeverity === "CRITICAL" ||
    input.maxSecuritySeverity === "HIGH" ||
    clampedTestRate < 1;

  return {
    score,
    level,
    requiresHumanApproval,
    factors,
    summary: `Risk ${score}/100 (${level}); human approval ${requiresHumanApproval ? "required" : "optional (still enforced before PR merge)"}.`
  };
}

export interface TechDebtPriorityInput {
  readonly severity: SeverityLevel;
  readonly businessCriticality: number; // 1..10
  readonly complexity: number; // 1..10 (higher = harder)
  readonly testCoverageRatio: number; // 0..1
  readonly estimatedEffortMinutes: number;
  readonly blocksCiOrMain: boolean;
}

export interface TechDebtPriorityResult {
  readonly priorityScore: number; // 0..100
  readonly priorityLabel: "P0" | "P1" | "P2" | "P3";
  readonly rationale: string;
}

const DEBT_SEVERITY_SCORE: Record<SeverityLevel, number> = {
  CRITICAL: 40,
  HIGH: 30,
  MEDIUM: 18,
  LOW: 8,
  INFO: 3
};

function scoreEffortEfficiency(estimatedMinutes: number): number {
  if (estimatedMinutes <= 30) return 10;
  if (estimatedMinutes <= 90) return 6;
  return 2;
}

export function prioritizeTechnicalDebt(input: TechDebtPriorityInput): TechDebtPriorityResult {
  const sev = DEBT_SEVERITY_SCORE[input.severity];
  const biz = Math.max(1, Math.min(10, input.businessCriticality)) * 2.5;
  const ciBoost = input.blocksCiOrMain ? 15 : 0;
  const coverageGap = Math.round((1 - Math.max(0, Math.min(1, input.testCoverageRatio))) * 10);
  const effortEfficiency = scoreEffortEfficiency(input.estimatedEffortMinutes);
  const complexityPenalty = Math.max(0, Math.min(10, input.complexity)) * 0.5;

  const score = Math.max(0, Math.min(100, Math.round(sev + biz + ciBoost + coverageGap + effortEfficiency - complexityPenalty)));
  let priorityLabel: TechDebtPriorityResult["priorityLabel"] = "P3";
  if (score >= 78) priorityLabel = "P0";
  else if (score >= 58) priorityLabel = "P1";
  else if (score >= 35) priorityLabel = "P2";

  return {
    priorityScore: score,
    priorityLabel,
    rationale: `Severity(${sev}) + Business(${biz}) + CIBlock(${ciBoost}) + CoverageGap(${coverageGap}) + EffortEfficiency(${effortEfficiency}) - Complexity(${complexityPenalty}) = ${score}`
  };
}
