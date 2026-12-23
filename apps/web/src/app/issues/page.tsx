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
      setFeedback(`Dispatched ${res.workflow.id}`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to dispatch");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">Issue Intelligence</h1>
          <span className="ng-glass rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-400">
            {issues.length} TRIAGED
          </span>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filter issues"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="ng-glass rounded-xl px-3 py-1.5 text-xs outline-none"
          >
            <option value="ALL">All Issues ({issues.length})</option>
            <option value="BUG">Bugs</option>
            <option value="SECURITY">Security</option>
            <option value="CI_FAILURE">CI Failures</option>
            <option value="TECH_DEBT">Tech Debt</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
          </select>
          <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh issues">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {feedback ? (
        <div className="ng-glass animate-ng-in rounded-xl border-sky-500/35 px-4 py-2 text-xs text-sky-400">
          {feedback}
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <EmptyState
          title="No classified issues"
          description="Poll a connected repo to discover GitHub issues, CI failures, and Sonar alerts."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
          <div className="space-y-2.5 lg:col-span-2">
            {filtered.map((issue) => (
              <div
                key={issue.id}
                onClick={() => setSelected(issue)}
                className={`ng-glass cursor-pointer rounded-2xl p-3.5 transition-all duration-200 hover:-translate-y-0.5 ${
                  selected?.id === issue.id ? "border-sky-400/60 bg-sky-500/12" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-[var(--muted)]">
                    {issue.source} • {issue.priorityLabel} ({issue.priorityScore})
                  </span>
                  <StatusPill status={issue.severity} />
                </div>
                <div className="mt-1.5 text-sm font-semibold">{issue.title}</div>
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-400 to-indigo-400"
                    style={{ width: `${Math.min(100, issue.priorityScore)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <Card className="lg:col-span-3">
            {selected ? (
              <>
                <CardHeader
                  title={selected.title}
                  subtitle={`${selected.source} • #${selected.externalId}`}
                  action={
                    <Button size="sm" onClick={() => void triggerRemediation(selected)}>
                      <SearchCheck className="h-3.5 w-3.5" />
                      Remediate
                    </Button>
                  }
                />
                <CardBody className="space-y-4 text-xs">
                  <div className="flex flex-wrap gap-2">
                    <StatusPill status={selected.severity} />
                    <StatusPill status={selected.classification} />
                    <StatusPill status={`${selected.priorityLabel} • ${selected.priorityScore}`} />
                    <StatusPill status={selected.complexity} />
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Context</div>
                    <pre className="mt-1.5 max-h-44 overflow-auto whitespace-pre-wrap rounded-xl bg-[var(--surface-2)] p-3 font-mono text-[11px] text-[var(--text)]">
                      {selected.description || "None"}
                    </pre>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Strategy</div>
                    <p className="mt-1 text-[var(--text)]">{selected.resolutionStrategy}</p>
                  </div>
                  {selected.rawUrl ? (
                    <a
                      href={selected.rawUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block text-sky-400 hover:underline"
                    >
                      Source Link →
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
