"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, GitPullRequest, RefreshCw, RotateCcw, X } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, EmptyState, RadialRing, StatusPill } from "../../components/ui";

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
          ? `Approved • PR: ${res.pullRequest.url}`
          : `Decision: ${decision}`
      );
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to submit decision");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">Code Fix Explorer</h1>
          <span className="ng-glass rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-400">
            {changes.length} PATCHES
          </span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh code fixes">
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {message ? (
        <div className="ng-glass animate-ng-in rounded-xl border-sky-500/35 px-4 py-2 text-xs text-sky-400">
          {message}
        </div>
      ) : null}

      {changes.length === 0 ? (
        <EmptyState
          title="No generated patches"
          description="Tirion commits isolated diffs, test proof, and risk scores here once validated."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-4">
          <div className="space-y-2.5">
            {changes.map((c) => (
              <div
                key={c.id}
                onClick={() => setSelected(c)}
                className={`ng-glass cursor-pointer rounded-2xl p-3.5 text-xs transition-all duration-200 hover:-translate-y-0.5 ${
                  selected?.id === c.id ? "border-sky-400/60 bg-sky-500/12" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[10px] text-[var(--muted)]">{c.branchName}</span>
                  <StatusPill status={c.approvalStatus} />
                </div>
                <div className="mt-1.5 font-semibold line-clamp-2">{c.summary}</div>
                <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-[var(--muted)]">
                  <span>
                    <span className="text-emerald-400">+{c.linesAdded}</span> /{" "}
                    <span className="text-rose-400">-{c.linesDeleted}</span>
                  </span>
                  <span>Risk {c.riskScore}</span>
                </div>
              </div>
            ))}
          </div>

          {selected ? (
            <div className="space-y-4 xl:col-span-3">
              <Card>
                <CardHeader
                  title={selected.branchName}
                  subtitle={`${selected.commitSha?.slice(0, 8) ?? "pending"} • ${selected.filesChanged.length} file(s)`}
                  action={
                    <div className="flex items-center gap-3">
                      <RadialRing
                        percent={selected.riskScore}
                        size={42}
                        tone={selected.riskScore >= 60 ? "rose" : selected.riskScore >= 30 ? "amber" : "emerald"}
                        label={`${selected.riskScore}`}
                      />
                      <StatusPill status={selected.approvalStatus} />
                    </div>
                  }
                />
                <CardBody className="space-y-4">
                  {taskDetail?.rca?.probableRootCause ? (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-400">Root Cause</span>
                        {typeof taskDetail.rca.confidence === "number" ? (
                          <span className="font-mono text-[10px] text-emerald-400">
                            {Math.round(taskDetail.rca.confidence * 100)}% conf
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-[var(--text)]">{taskDetail.rca.probableRootCause}</p>
                    </div>
                  ) : null}

                  <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[#060a14]">
                    <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2 font-mono text-[10px] text-slate-400">
                      <span>{selected.filesChanged.join(", ") || "diff"}</span>
                      <span>
                        +{selected.linesAdded} / -{selected.linesDeleted}
                      </span>
                    </div>
                    <div className="max-h-96 overflow-x-auto p-3 font-mono text-[11px] leading-relaxed">
                      {(selected.diffText || "No diff available.").split(/\r?\n/).map((line, idx) => {
                        const cls =
                          line.startsWith("+") && !line.startsWith("+++")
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
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3.5 text-xs">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                        Risk Breakdown ({selected.riskScore}/100)
                      </div>
                      <div className="mt-2.5 space-y-2">
                        {selected.riskBreakdown.map((f, i) => (
                          <div key={i} className="space-y-1 text-[11px]">
                            <div className="flex justify-between gap-2">
                              <span className="truncate text-[var(--text)]">{f.reason}</span>
                              <span className="shrink-0 font-mono text-[var(--muted)]">
                                {f.points}/{f.weight}
                              </span>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800/60">
                              <div
                                className="h-full rounded-full bg-sky-400"
                                style={{ width: `${f.weight > 0 ? Math.min(100, (f.points / f.weight) * 100) : 0}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3.5 text-xs">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                        Verification Gates
                      </div>
                      <div className="mt-2.5 space-y-2">
                        {taskDetail?.tests.map((t) => (
                          <div key={t.id} className="flex items-center justify-between text-[11px]">
                            <span className="font-mono">
                              {t.phase} ({t.passed_tests}/{t.total_tests})
                            </span>
                            <StatusPill status={t.passed ? "PASSED" : "FAILED"} />
                          </div>
                        ))}
                        {taskDetail?.qualityGates.map((qg) => (
                          <div key={qg.id} className="flex items-center justify-between text-[11px]">
                            <span className="font-mono">
                              Sonar {qg.phase} ({qg.bugs_count}B/{qg.vulnerabilities_count}V)
                            </span>
                            <StatusPill status={qg.status} />
                          </div>
                        ))}
                        {taskDetail?.security.map((s) => (
                          <div key={s.id} className="flex items-center justify-between text-[11px] text-rose-400">
                            <span className="truncate">{s.title}</span>
                            <StatusPill status={s.severity} />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
                    <input
                      placeholder="Review note (optional)"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      className="min-w-[200px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs outline-none focus:border-sky-400"
                    />
                    <Button size="sm" onClick={() => void decide("APPROVED", false)}>
                      <Check className="h-3.5 w-3.5" />
                      Approve
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void decide("APPROVED", true)}>
                      <GitPullRequest className="h-3.5 w-3.5" />
                      Approve & Open PR
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void decide("REVISION_REQUESTED")}>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Revise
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
