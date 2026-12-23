"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, GitPullRequest, RefreshCw, RotateCcw, X } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, EmptyState, StatusPill } from "../../components/ui";

interface CodeChange {
  id: string;
  taskId: string;
  repositoryId: string;
  branchName: string;
  commitSha: string | null;
  summary: string;
  diffText: string;
  filesChanged: string[];
  linesAdded: number;
  linesDeleted: number;
  riskScore: number;
  riskLevel: string;
  riskBreakdown: Array<{ factor: string; points: number; weight: number; reason: string }>;
  approvalStatus: string;
  approvalComment: string | null;
  createdAt: string;
}

export default function FixesPage() {
  const [changes, setChanges] = useState<CodeChange[]>([]);
  const [selected, setSelected] = useState<CodeChange | null>(null);
  const [taskDetail, setTaskDetail] = useState<{
    rca?: { probableRootCause?: string; remediationPlan?: string; confidence?: number; affectedFiles?: string[] } | null;
    tests: Array<{ id: string; phase: string; passed: boolean; passed_tests: number; total_tests: number; duration_ms: number }>;
    security: Array<{ id: string; severity: string; title: string; remediation: string }>;
    qualityGates: Array<{ id: string; phase: string; status: string; bugs_count: number; vulnerabilities_count: number; code_smells_count: number; source: string }>;
  } | null>(null);
  const [comment, setComment] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ codeChanges: CodeChange[] }>("/api/v1/code-changes");
    setChanges(res.codeChanges);
    if (res.codeChanges[0] && !selected) {
      setSelected(res.codeChanges[0]);
    }
  }, [selected]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    apiFetch<{
      task?: { rca?: { probableRootCause?: string; remediationPlan?: string; confidence?: number; affectedFiles?: string[] } | null };
      tests: Array<{ id: string; phase: string; passed: boolean; passed_tests: number; total_tests: number; duration_ms: number }>;
      security: Array<{ id: string; severity: string; title: string; remediation: string }>;
      qualityGates: Array<{ id: string; phase: string; status: string; bugs_count: number; vulnerabilities_count: number; code_smells_count: number; source: string }>;
    }>(`/api/v1/tasks/${selected.taskId}`)
      .then((res) =>
        setTaskDetail({
          rca: res.task?.rca ?? null,
          tests: res.tests,
          security: res.security,
          qualityGates: res.qualityGates ?? []
        })
      )
      .catch(() => setTaskDetail(null));
  }, [selected]);

  const decide = async (decision: "APPROVED" | "REJECTED" | "REVISION_REQUESTED", createPr = false) => {
    if (!selected) return;
    setMessage(null);
    try {
      const res = await apiFetch<{ codeChange: CodeChange; pullRequest: { url?: string } | null }>(
        `/api/v1/code-changes/${selected.id}/decision`,
        {
          method: "POST",
          body: JSON.stringify({ decision, comment: comment || undefined, createPr })
        }
      );
      setSelected(res.codeChange);
      setMessage(
        res.pullRequest?.url
          ? `Approved and created Pull Request: ${res.pullRequest.url}`
          : `Decision recorded: ${decision}`
      );
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to submit decision");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Code Fix Explorer</h1>
          <p className="text-xs text-[var(--muted)]">
            Inspect Tirion-generated diffs, explainable risk breakdowns, test verification, and approve PRs safely.
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {message ? (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-300">
          {message}
        </div>
      ) : null}

      {changes.length === 0 ? (
        <EmptyState
          title="No generated code changes yet"
          description="Once Tirion completes a remediation task in an isolated branch, its diff, test evidence, and risk breakdown appear here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-4">
          <div className="space-y-2.5">
            {changes.map((c) => (
              <div
                key={c.id}
                onClick={() => setSelected(c)}
                className={`cursor-pointer rounded-xl border p-3.5 text-xs ${
                  selected?.id === c.id
                    ? "border-sky-500 bg-sky-500/10"
                    : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-[var(--muted)]">{c.branchName}</span>
                  <StatusPill status={c.approvalStatus} />
                </div>
                <div className="mt-1 font-semibold line-clamp-2">{c.summary}</div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--muted)]">
                  <span>
                    +{c.linesAdded} / -{c.linesDeleted} ({c.filesChanged.length} files)
                  </span>
                  <span>Risk {c.riskScore}/100</span>
                </div>
              </div>
            ))}
          </div>

          {selected ? (
            <div className="space-y-4 xl:col-span-3">
              <Card>
                <CardHeader
                  title={`Branch: ${selected.branchName}`}
                  subtitle={`Commit: ${selected.commitSha ?? "uncommitted"} • Risk ${selected.riskScore}/100 (${selected.riskLevel})`}
                  action={<StatusPill status={selected.approvalStatus} />}
                />
                <CardBody className="space-y-4">
                  <p className="text-xs text-[var(--muted)]">{selected.summary}</p>

                  {taskDetail?.rca ? (
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">Root Cause & Fix Rationale</span>
                        {typeof taskDetail.rca.confidence === "number" ? (
                          <span className="font-mono text-[11px] text-sky-400">
                            Confidence {Math.round(taskDetail.rca.confidence * 100)}%
                          </span>
                        ) : null}
                      </div>
                      {taskDetail.rca.probableRootCause ? (
                        <p className="text-[var(--muted)]">{taskDetail.rca.probableRootCause}</p>
                      ) : null}
                      {taskDetail.rca.remediationPlan ? (
                        <p className="text-[11px] text-[var(--muted)]">Plan: {taskDetail.rca.remediationPlan}</p>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="rounded-lg border border-[var(--border)] bg-[#0b111d] p-3 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-96">
                    {(selected.diffText || "No diff available.").split(/\r?\n/).map((line, idx) => {
                      const cls = line.startsWith("+") && !line.startsWith("+++")
                        ? "bg-emerald-500/15 text-emerald-300"
                        : line.startsWith("-") && !line.startsWith("---")
                          ? "bg-rose-500/15 text-rose-300"
                          : line.startsWith("@@")
                            ? "text-sky-400"
                            : "text-slate-300";
                      return (
                        <div key={idx} className={`whitespace-pre px-1 ${cls}`}>
                          {line || " "}
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-lg border border-[var(--border)] p-3 text-xs">
                      <h4 className="font-semibold">Explainable Risk Score ({selected.riskScore}/100)</h4>
                      <div className="mt-2 space-y-1.5">
                        {selected.riskBreakdown.map((f, i) => (
                          <div key={i} className="flex justify-between gap-2 text-[11px]">
                            <span className="text-[var(--muted)]">{f.reason}</span>
                            <span className="shrink-0 font-mono font-semibold">
                              +{f.points}/{f.weight}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg border border-[var(--border)] p-3 text-xs">
                      <h4 className="font-semibold">Tests & Security Verification</h4>
                      <div className="mt-2 space-y-1.5">
                        {taskDetail?.tests.map((t) => (
                          <div key={t.id} className="flex items-center justify-between text-[11px]">
                            <span className="font-mono">{t.phase} ({t.passed_tests}/{t.total_tests})</span>
                            <StatusPill status={t.passed ? "PASSED" : "FAILED"} />
                          </div>
                        ))}
                        {taskDetail?.security.map((s) => (
                          <div key={s.id} className="flex items-center justify-between text-[11px] text-rose-400">
                            <span>{s.title}</span>
                            <StatusPill status={s.severity} />
                          </div>
                        ))}
                        {taskDetail?.qualityGates.map((qg) => (
                          <div key={qg.id} className="flex items-center justify-between text-[11px]">
                            <span className="font-mono">
                              SonarQube {qg.phase} (bugs:{qg.bugs_count}, vulns:{qg.vulnerabilities_count}, smells:{qg.code_smells_count})
                            </span>
                            <StatusPill status={qg.status} />
                          </div>
                        ))}
                        {!taskDetail?.tests.length && !taskDetail?.security.length && !taskDetail?.qualityGates.length ? (
                          <p className="text-[11px] text-[var(--muted)]">No verification rows linked yet.</p>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
                    <input
                      placeholder="Reviewer comment (optional)"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      className="min-w-[220px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs"
                    />
                    <Button size="sm" onClick={() => void decide("APPROVED", false)}>
                      <Check className="h-3.5 w-3.5" />
                      Approve Fix
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void decide("APPROVED", true)}>
                      <GitPullRequest className="h-3.5 w-3.5" />
                      Approve & Open GitHub PR
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void decide("REVISION_REQUESTED")}>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Request Revision
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => void decide("REJECTED")}>
                      <X className="h-3.5 w-3.5" />
                      Reject
                    </Button>
                  </div>
                </CardBody>
              </Card>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
