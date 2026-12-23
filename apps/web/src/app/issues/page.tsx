"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, SearchCheck } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, EmptyState, StatusPill } from "../../components/ui";

interface Issue {
  id: string;
  repositoryId: string;
  externalId: string;
  source: string;
  title: string;
  description: string;
  classification: string;
  severity: string;
  priorityScore: number;
  priorityLabel: string;
  affectedComponents: string[];
  complexity: string;
  resolutionStrategy: string;
  duplicateOfIssueId: string | null;
  status: string;
  rawUrl: string | null;
}

export default function IssuesPage() {
  const [issues, setIssues] = useState<Issue[]>([]);
  const [filter, setFilter] = useState<string>("ALL");
  const [selected, setSelected] = useState<Issue | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ issues: Issue[] }>("/api/v1/issues");
    setIssues(res.issues);
    if (res.issues[0] && !selected) setSelected(res.issues[0]);
  }, [selected]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = issues.filter((i) => filter === "ALL" || i.classification === filter || i.severity === filter);

  const triggerRemediation = async (issue: Issue) => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ workflow: { id: string } }>("/api/v1/workflows/start", {
        method: "POST",
        body: JSON.stringify({
          repositoryId: issue.repositoryId,
          mode: "single-pass",
          issueId: issue.id
        })
      });
      setFeedback(`Dispatched autonomous remediation workflow ${res.workflow.id} for issue ${issue.externalId}`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to dispatch workflow");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Issue Intelligence</h1>
          <p className="text-xs text-[var(--muted)]">
            AI triage, technical debt scoring, duplicate detection, and root-cause remediation strategies.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filter issues"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs"
          >
            <option value="ALL">All Issues ({issues.length})</option>
            <option value="BUG">Bugs</option>
            <option value="SECURITY">Security</option>
            <option value="CI_FAILURE">CI Failures</option>
            <option value="TECH_DEBT">Tech Debt</option>
            <option value="CRITICAL">Critical Severity</option>
            <option value="HIGH">High Severity</option>
          </select>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {feedback ? (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-300">
          {feedback}
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <EmptyState
          title="No classified issues yet"
          description="Poll a connected repository on the Repositories page to discover GitHub issues, CI failures, and SonarQube findings."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
          <div className="space-y-2.5 lg:col-span-2">
            {filtered.map((issue) => (
              <div
                key={issue.id}
                onClick={() => setSelected(issue)}
                className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                  selected?.id === issue.id
                    ? "border-sky-500 bg-sky-500/10"
                    : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-[var(--muted)]">
                    {issue.source} • {issue.priorityLabel} ({issue.priorityScore})
                  </span>
                  <StatusPill status={issue.severity} />
                </div>
                <div className="mt-1 text-sm font-semibold">{issue.title}</div>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--muted)]">
                  <span>{issue.classification}</span>
                  <span>•</span>
                  <span>Complexity: {issue.complexity}</span>
                  {issue.duplicateOfIssueId ? <span className="text-amber-400">• Duplicate</span> : null}
                </div>
              </div>
            ))}
          </div>

          <Card className="lg:col-span-3">
            {selected ? (
              <>
                <CardHeader
                  title={selected.title}
                  subtitle={`${selected.source} • ${selected.externalId} • Status: ${selected.status}`}
                  action={
                    <Button size="sm" onClick={() => void triggerRemediation(selected)}>
                      <SearchCheck className="h-3.5 w-3.5" />
                      Remediate with Tirion
                    </Button>
                  }
                />
                <CardBody className="space-y-4 text-xs">
                  <div className="flex flex-wrap gap-2">
                    <StatusPill status={selected.severity} />
                    <StatusPill status={selected.classification} />
                    <StatusPill status={`${selected.priorityLabel} Score ${selected.priorityScore}`} />
                  </div>
                  <div>
                    <h4 className="font-semibold text-[var(--text)]">Description</h4>
                    <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--surface-2)] p-3 font-mono text-[11px] text-[var(--muted)]">
                      {selected.description || "No description provided."}
                    </pre>
                  </div>
                  <div>
                    <h4 className="font-semibold text-[var(--text)]">Recommended Remediation Strategy</h4>
                    <p className="mt-1 text-[var(--muted)]">{selected.resolutionStrategy}</p>
                  </div>
                  <div>
                    <h4 className="font-semibold text-[var(--text)]">Affected Components</h4>
                    <p className="mt-1 font-mono text-[var(--muted)]">
                      {selected.affectedComponents.length > 0 ? selected.affectedComponents.join(", ") : "Determined during RCA"}
                    </p>
                  </div>
                  {selected.rawUrl ? (
                    <a
                      href={selected.rawUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block text-sky-400 hover:underline"
                    >
                      View source item on GitHub / SonarQube →
                    </a>
                  ) : null}
                </CardBody>
              </>
            ) : null}
          </Card>
        </div>
      )}
    </div>
  );
}
