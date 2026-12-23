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

  const load = useCallback(async (selectNewest = false) => {
    try {
      const res = await apiFetch<{ reports: MorningReport[] }>("/api/v1/reports");
      setReports(res.reports);
      if (res.reports[0] && (selectNewest || !selected)) {
        setSelected(res.reports[0]);
      }
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to load morning reports"
      });
    }
  }, [selected]);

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
      setFeedback({ kind: "info", text: `Generated morning report ${res.reportId}.` });
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to generate morning report"
      });
    } finally {
      setGenerating(false);
    }
  };

  const metrics = selected ? (JSON.parse(selected.metrics_json || "{}") as Record<string, number>) : {};

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Morning Report</h1>
          <p className="text-xs text-[var(--muted)]">
            Overnight executive summaries, quality deltas, recovery events, cost breakdowns, and downloadable briefings.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" disabled={generating} onClick={() => void generateNow()}>
            <FileText className="h-3.5 w-3.5" />
            {generating ? "Generating..." : "Generate Morning Report"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {feedback ? (
        <div
          className={`rounded-lg border px-4 py-2 text-xs ${
            feedback.kind === "error"
              ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
              : "border-sky-500/30 bg-sky-500/10 text-sky-300"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {reports.length === 0 ? (
        <EmptyState
          title="No Morning Reports generated yet"
          description="Click 'Generate Morning Report' above or wait for a Night Shift session to conclude automatically."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-4">
          <div className="space-y-2.5">
            {reports.map((r) => (
              <div
                key={r.id}
                onClick={() => setSelected(r)}
                className={`cursor-pointer rounded-xl border p-3.5 text-xs ${
                  selected?.id === r.id
                    ? "border-sky-500 bg-sky-500/10"
                    : "border-[var(--border)] bg-[var(--surface)]"
                }`}
              >
                <div className="font-semibold">{r.title}</div>
                <div className="mt-1 text-[11px] text-[var(--muted)]">
                  {r.created_at.replace("T", " ").slice(0, 19)}
                </div>
              </div>
            ))}
          </div>

          {selected ? (
            <div className="space-y-4 xl:col-span-3">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <MetricTile label="Tasks Completed" value={metrics.completedTasks ?? 0} />
                <MetricTile label="Pending Approvals" value={metrics.pendingHumanApprovals ?? 0} />
                <MetricTile label="Recovery Events" value={metrics.recoveryEvents ?? 0} />
                <MetricTile label="Est. Cost" value={`$${Number(metrics.estimatedCostUsd ?? 0).toFixed(4)}`} />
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
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium hover:opacity-90"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Markdown
                        </a>
                        <a
                          href={getReportDownloadUrl(selected.id, "json", token)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium hover:opacity-90"
                        >
                          <Download className="h-3.5 w-3.5" />
                          JSON
                        </a>
                      </div>
                    ) : null
                  }
                />
                <CardBody>
                  <pre className="max-h-[480px] overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--surface-2)] p-4 font-mono text-xs leading-relaxed">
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
