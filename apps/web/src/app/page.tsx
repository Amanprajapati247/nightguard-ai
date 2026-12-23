"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Cpu,
  Play,
  RefreshCw,
  ShieldCheck,
  Square
} from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiFetch } from "../lib/api";
import { useAuth } from "../components/AuthProvider";
import { Button, Card, CardBody, CardHeader, EmptyState, MetricTile, StatusPill } from "../components/ui";

interface AnalyticsData {
  repositoriesCount: number;
  avgHealthScore: number;
  tasksCount: number;
  tasksByState: Record<string, number>;
  issuesCount: number;
  openIssuesCount: number;
  resolvedIssuesCount: number;
  pendingApprovalsCount: number;
  pullRequestsCount: number;
  testPassRate: number;
  latestQualityGate: { status?: string; bugs_count?: number; vulnerabilities_count?: number } | null;
  modelUsageByAgent: Array<{ agent_role: string; tokens: number; cost: number; calls: number }>;
}

export default function CommandCentrePage() {
  const { liveEvents } = useAuth();
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [dailyCost, setDailyCost] = useState<{ totalCostUsd: number; totalTokens: number; calls: number } | null>(null);
  const [agents, setAgents] = useState<Array<{ id: string; role: string; name: string; status: string }>>([]);
  const [repos, setRepos] = useState<Array<{ id: string; fullName: string; healthScore: number }>>([]);
  const [shift, setShift] = useState<{ active: boolean; elapsedSeconds: number; targetDurationSeconds: number; workflowId: string | null } | null>(null);
  const [notifications, setNotifications] = useState<Array<{ id: string; severity: string; title: string; message: string; is_read: boolean; created_at: string }>>([]);
  const [executions, setExecutions] = useState<Array<{ id: string; agent_role: string; status: string; output_summary: string | null; duration_ms: number | null; started_at: string }>>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [an, ag, rp, ns, nt, ex] = await Promise.all([
        apiFetch<{ analytics: AnalyticsData; dailyCost: { totalCostUsd: number; totalTokens: number; calls: number } }>("/api/v1/analytics"),
        apiFetch<{ agents: Array<{ id: string; role: string; name: string; status: string }> }>("/api/v1/agents"),
        apiFetch<{ repositories: Array<{ id: string; fullName: string; healthScore: number }> }>("/api/v1/repositories"),
        apiFetch<{ status: { active: boolean; elapsedSeconds: number; targetDurationSeconds: number; workflowId: string | null } }>("/api/v1/night-shift/status"),
        apiFetch<{ notifications: Array<{ id: string; severity: string; title: string; message: string; is_read: boolean; created_at: string }> }>("/api/v1/notifications"),
        apiFetch<{ executions: Array<{ id: string; agent_role: string; status: string; output_summary: string | null; duration_ms: number | null; started_at: string }> }>("/api/v1/agents/executions?limit=15")
      ]);
      setAnalytics(an.analytics);
      setDailyCost(an.dailyCost);
      setAgents(ag.agents);
      setRepos(rp.repositories);
      if (rp.repositories[0] && !selectedRepoId) {
        setSelectedRepoId(rp.repositories[0].id);
      }
      setShift(ns.status);
      setNotifications(nt.notifications);
      setExecutions(ex.executions);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to load dashboard");
    }
  }, [selectedRepoId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 10_000);
    return () => clearInterval(timer);
  }, [load]);

  const activeAgentsCount = agents.filter((a) => a.status === "RUNNING").length;
  const shiftProgressPct =
    shift && shift.targetDurationSeconds > 0
      ? Math.min(100, Math.round((shift.elapsedSeconds / shift.targetDurationSeconds) * 100))
      : 0;

  const startShift = async (mode: "single-pass" | "night-shift") => {
    if (!selectedRepoId) {
      setFeedback("Add an authorized repository in Repository Management first.");
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ workflow: { id: string } }>("/api/v1/workflows/start", {
        method: "POST",
        body: JSON.stringify({ repositoryId: selectedRepoId, mode })
      });
      setFeedback(`Started ${mode} workflow ${res.workflow.id}`);
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to start workflow");
    } finally {
      setBusy(false);
    }
  };

  const stopShift = async () => {
    setBusy(true);
    try {
      await apiFetch("/api/v1/night-shift/stop", { method: "POST" });
      setFeedback("Graceful stop signal sent to active Night Shift.");
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to stop workflow");
    } finally {
      setBusy(false);
    }
  };

  const chartData = (analytics?.modelUsageByAgent ?? []).map((row) => ({
    agent: row.agent_role,
    tokens: Number(row.tokens ?? 0)
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Command Centre</h1>
          <p className="text-xs text-[var(--muted)]">
            Real-time overnight fleet telemetry, repository health, quality gates, and pending approvals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {repos.length > 0 ? (
            <select
              aria-label="Target repository"
              value={selectedRepoId}
              onChange={(e) => setSelectedRepoId(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)]"
            >
              {repos.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.fullName} ({r.healthScore}%)
                </option>
              ))}
            </select>
          ) : null}
          {shift?.active ? (
            <Button variant="danger" size="sm" disabled={busy} onClick={stopShift}>
              <Square className="h-3.5 w-3.5" />
              Stop Shift
            </Button>
          ) : (
            <>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => startShift("single-pass")}>
                <Play className="h-3.5 w-3.5" />
                Run Single Pass
              </Button>
              <Button size="sm" disabled={busy} onClick={() => startShift("night-shift")}>
                <Clock className="h-3.5 w-3.5" />
                Start 6h Night Shift
              </Button>
            </>
          )}
          <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh telemetry">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {feedback ? (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-300">
          {feedback}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <MetricTile
          label="Repo Health"
          value={`${analytics?.avgHealthScore ?? 100}%`}
          hint={`${analytics?.repositoriesCount ?? 0} authorized repo(s)`}
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <MetricTile
          label="Active Agents"
          value={`${activeAgentsCount} / ${agents.length}`}
          hint="10 specialized Omega roles"
          icon={<Cpu className="h-4 w-4" />}
        />
        <MetricTile
          label="Issues"
          value={`${analytics?.resolvedIssuesCount ?? 0} / ${analytics?.issuesCount ?? 0}`}
          hint={`${analytics?.openIssuesCount ?? 0} open`}
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
        <MetricTile
          label="Pending Approvals"
          value={analytics?.pendingApprovalsCount ?? 0}
          hint="Human-in-the-loop gate"
          icon={<AlertTriangle className="h-4 w-4" />}
        />
        <MetricTile
          label="Quality Gate"
          value={analytics?.latestQualityGate?.status ?? "UNCONFIGURED"}
          hint={`Test pass rate ${analytics?.testPassRate ?? 100}%`}
          icon={<Activity className="h-4 w-4" />}
        />
        <MetricTile
          label="Shift Cost Today"
          value={`$${(dailyCost?.totalCostUsd ?? 0).toFixed(4)}`}
          hint={`${dailyCost?.totalTokens ?? 0} tokens`}
          icon={<Clock className="h-4 w-4" />}
        />
      </div>

      <Card>
        <CardHeader
          title="Night Shift Progress"
          subtitle={
            shift?.active
              ? `Active workflow ${shift.workflowId} • Elapsed ${shift.elapsedSeconds}s of ${shift.targetDurationSeconds}s`
              : "No active Night Shift loop running"
          }
          action={<StatusPill status={shift?.active ? "RUNNING" : "IDLE"} />}
        />
        <CardBody>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
            <div
              className="h-full bg-sky-500 transition-all duration-500"
              style={{ width: `${shift?.active ? Math.max(2, shiftProgressPct) : 0}%` }}
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between text-xs text-[var(--muted)]">
            <span>Progress: {shiftProgressPct}%</span>
            <div className="flex gap-4">
              <Link href="/night-shift" className="text-sky-400 hover:underline">
                Open Live Night Shift Logs →
              </Link>
              <Link href="/fixes" className="text-sky-400 hover:underline">
                Review Pending Fixes →
              </Link>
            </div>
          </div>
        </CardBody>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Agent Activity Timeline" subtitle="Latest persistent executions and live WebSocket stream" />
          <CardBody className="space-y-3">
            {liveEvents.slice(0, 4).map((evt) => (
              <div
                key={evt.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-sky-400">{evt.agentRole ?? evt.type}</span>
                  <span className="ml-2 text-[var(--text)]">{evt.message}</span>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-[var(--muted)]">
                  {evt.timestamp.slice(11, 19)}
                </span>
              </div>
            ))}
            {executions.length === 0 && liveEvents.length === 0 ? (
              <EmptyState
                title="No agent executions recorded yet"
                description="Authorize a repository and start a Single Pass or 6-Hour Night Shift to see live agent activity."
              />
            ) : (
              executions.slice(0, 8).map((ex) => (
                <div
                  key={ex.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold">{ex.agent_role}</span>
                      <StatusPill status={ex.status} />
                    </div>
                    <div className="mt-0.5 truncate text-[var(--muted)]">{ex.output_summary ?? "Executing..."}</div>
                  </div>
                  <div className="shrink-0 text-right font-mono text-[11px] text-[var(--muted)]">
                    {ex.duration_ms !== null ? `${ex.duration_ms}ms` : "-"}
                  </div>
                </div>
              ))
            )}
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Notifications"
              subtitle="Approvals & recovery alerts"
              action={<Bell className="h-4 w-4 text-[var(--muted)]" />}
            />
            <CardBody className="space-y-2.5">
              {notifications.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">No unread notifications.</p>
              ) : (
                notifications.slice(0, 5).map((n) => (
                  <div key={n.id} className="rounded-lg border border-[var(--border)] p-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{n.title}</span>
                      <StatusPill status={n.severity} />
                    </div>
                    <p className="mt-1 text-[var(--muted)]">{n.message}</p>
                    {!n.is_read ? (
                      <button
                        className="mt-1.5 text-[11px] text-sky-400 hover:underline cursor-pointer"
                        onClick={async () => {
                          await apiFetch(`/api/v1/notifications/${n.id}/read`, { method: "POST" });
                          await load();
                        }}
                      >
                        Mark read
                      </button>
                    ) : null}
                  </div>
                ))
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Token Usage by Agent" subtitle="Real recorded model consumption" />
            <CardBody className="h-52">
              {chartData.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-[var(--muted)]">
                  No model usage recorded yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <XAxis dataKey="agent" tick={{ fontSize: 10, fill: "#94a3b8" }} />
                    <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} />
                    <Tooltip />
                    <Bar dataKey="tokens" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
