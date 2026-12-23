"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, FileText, RefreshCw } from "lucide-react";
import { apiFetch, getReportDownloadUrl } from "../../lib/api";
import { useAuth } from "../../components/AuthProvider";
import { Button, Card, CardBody, CardHeader, EmptyState, MetricTile } from "../../components/ui";

interface MorningReport {
  id: string;
  workflow_id: string | null;
  title: string;
  executive_summary: string;
  metrics_json: string;
  markdown_content: string;
  delivered_channels_json: string;
  created_at: string;
}

export default function ReportsPage() {
  const { token } = useAuth();
  const [reports, setReports] = useState<MorningReport[]>([]);
  const [selected, setSelected] = useState<MorningReport | null>(null);
  const [generating, setGenerating] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  const load = useCallback(
    async (selectNewest = false) => {
      try {
        const res = await apiFetch<{ reports: MorningReport[] }>("/api/v1/reports");
        setReports(res.reports);
        if (res.reports[0] && (selectNewest || !selected)) {
          setSelected(res.reports[0]);
        }
      } catch (err) {
        setFeedback({
          kind: "error",
          text: err instanceof Error ? err.message : "Failed to load reports"
        });
      }
    },
    [selected]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const generateNow = async () => {
    setGenerating(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ reportId: string }>("/api/v1/reports/generate", {
        method: "POST",
        body: JSON.stringify({})
      });
      await load(true);
      setFeedback({ kind: "info", text: `Report ${res.reportId} generated.` });
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to generate report"
      });
    } finally {
      setGenerating(false);
    }
  };

  const metrics = selected ? (JSON.parse(selected.metrics_json || "{}") as Record<string, number>) : {};

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">Morning Report</h1>
          <span className="ng-glass rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-400">
            {reports.length} SAVED
          </span>
        </div>
        <div className="flex gap-2">
          <Button size="sm" disabled={generating} onClick={() => void generateNow()}>
            <FileText className="h-3.5 w-3.5" />
            {generating ? "Generating..." : "Generate Morning Report"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh reports">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {feedback ? (
        <div
          className={`ng-glass animate-ng-in rounded-xl px-4 py-2 text-xs ${
            feedback.kind === "error" ? "border-rose-500/40 text-rose-400" : "border-sky-500/35 text-sky-400"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {reports.length === 0 ? (
        <EmptyState
          title="No Morning Reports yet"
          description="Generate a live briefing snapshot now or let Night Shift deliver one at dawn."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-4">
          <div className="space-y-2.5">
            {reports.map((r) => (
              <div
                key={r.id}
                onClick={() => setSelected(r)}
                className={`ng-glass cursor-pointer rounded-2xl p-3.5 text-xs transition-all duration-200 hover:-translate-y-0.5 ${
                  selected?.id === r.id ? "border-sky-400/60 bg-sky-500/12" : ""
                }`}
              >
                <div className="font-semibold">{r.title}</div>
                <div className="mt-1 font-mono text-[10px] text-[var(--muted)]">
                  {r.created_at.replace("T", " ").slice(0, 19)}
                </div>
              </div>
            ))}
          </div>

          {selected ? (
            <div className="space-y-4 xl:col-span-3">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <MetricTile label="Completed" value={metrics.completedTasks ?? 0} tone="emerald" />
                <MetricTile label="Approvals" value={metrics.pendingHumanApprovals ?? 0} tone="amber" />
                <MetricTile label="Recoveries" value={metrics.recoveryEvents ?? 0} tone="sky" />
                <MetricTile label="Cost" value={`$${Number(metrics.estimatedCostUsd ?? 0).toFixed(4)}`} />
              </div>

              <Card>
                <CardHeader
                  title={selected.title}
                  subtitle={selected.executive_summary}
                  action={
                    token ? (
                      <div className="flex gap-2">
                        <a
                          href={getReportDownloadUrl(selected.id, "md", token)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium transition-colors hover:border-[var(--border-strong)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          MD
                        </a>
                        <a
                          href={getReportDownloadUrl(selected.id, "json", token)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium transition-colors hover:border-[var(--border-strong)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          JSON
                        </a>
                      </div>
                    ) : null
                  }
                />
                <CardBody>
                  <pre className="max-h-[480px] overflow-auto whitespace-pre-wrap rounded-xl bg-[var(--surface-2)] p-4 font-mono text-xs leading-relaxed">
                    {selected.markdown_content}
                  </pre>
                </CardBody>
              </Card>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
