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
        apiFetch<{ executions: Array<{ id: string; agent_role: string; status: string; output_summary: string | null; duration_ms: number | null; started_at: string }> }>("/api/v1/agents/executions?limit=12")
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
      setFeedback(err instanceof Error ? err.message : "Failed to load telemetry");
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
      setFeedback("Connect a repository first.");
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ workflow: { id: string } }>("/api/v1/workflows/start", {
        method: "POST",
        body: JSON.stringify({ repositoryId: selectedRepoId, mode })
      });
      setFeedback(`Dispatched ${mode} (${res.workflow.id})`);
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
      setFeedback("Stop signal delivered.");
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to stop workflow");
    } finally {
      setBusy(false);
    }
  };

  const chartData = (analytics?.modelUsageByAgent ?? []).map((row) => ({
    agent: row.agent_role.replace("-analyst", "").replace("-reporter", ""),
    tokens: Number(row.tokens ?? 0)
  }));

  const healthScore = analytics?.avgHealthScore ?? 100;
  const passRate = analytics?.testPassRate ?? 100;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">Command Centre</h1>
          <span className="ng-glass rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-400">
            {analytics?.repositoriesCount ?? 0} REPO
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {repos.length > 0 ? (
            <select
              aria-label="Target repository"
              value={selectedRepoId}
              onChange={(e) => setSelectedRepoId(e.target.value)}
              className="ng-glass rounded-xl px-3 py-1.5 text-xs text-[var(--text)] outline-none"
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
                Single Pass
              </Button>
              <Button size="sm" disabled={busy} onClick={() => startShift("night-shift")}>
                <Clock className="h-3.5 w-3.5" />
                Start 6h Shift
              </Button>
            </>
          )}
          <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh telemetry">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {feedback ? (
        <div className="ng-glass animate-ng-in rounded-xl border-sky-500/35 px-4 py-2 text-xs text-sky-400">
          {feedback}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <MetricTile
          label="Repo Health"
          value={`${healthScore}%`}
          hint={`${analytics?.repositoriesCount ?? 0} authorized`}
          percent={healthScore}
          tone={healthScore >= 80 ? "emerald" : healthScore >= 50 ? "amber" : "rose"}
          icon={<ShieldCheck className="h-3.5 w-3.5" />}
        />
        <MetricTile
          label="Active Agents"
          value={`${activeAgentsCount} / ${agents.length}`}
          hint="Omega fleet"
          icon={<Cpu className="h-3.5 w-3.5" />}
        />
        <MetricTile
          label="Issues"
          value={`${analytics?.resolvedIssuesCount ?? 0} / ${analytics?.issuesCount ?? 0}`}
          hint={`${analytics?.openIssuesCount ?? 0} open`}
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
        />
        <MetricTile
          label="Approvals"
          value={analytics?.pendingApprovalsCount ?? 0}
          hint="PR gate"
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
        />
        <MetricTile
          label="Quality Gate"
          value={analytics?.latestQualityGate?.status ?? "UNCONFIGURED"}
          hint="Sonar • Tests"
          percent={passRate}
          tone={passRate >= 80 ? "sky" : "amber"}
          icon={<Activity className="h-3.5 w-3.5" />}
        />
        <MetricTile
          label="Shift Cost"
          value={`$${(dailyCost?.totalCostUsd ?? 0).toFixed(4)}`}
          hint={`${dailyCost?.totalTokens ?? 0} tok`}
          icon={<Clock className="h-3.5 w-3.5" />}
        />
      </div>

      <Card delayMs={60}>
        <CardHeader
          title="Night Shift & Fleet Matrix"
          subtitle={shift?.active ? `${shift.workflowId} • ${shift.elapsedSeconds}s / ${shift.targetDurationSeconds}s` : "Standby"}
          action={<StatusPill status={shift?.active ? "RUNNING" : "IDLE"} />}
        />
        <CardBody className="space-y-4">
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
            <div
              className="relative h-full overflow-hidden rounded-full bg-gradient-to-r from-sky-400 to-indigo-400 transition-all duration-700"
              style={{ width: `${shift?.active ? Math.max(4, shiftProgressPct) : 0}%` }}
            >
              {shift?.active ? (
                <div className="animate-ng-shimmer absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent" />
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {agents.map((ag) => {
                const running = ag.status === "RUNNING";
                const degraded = ag.status === "DEGRADED";
                return (
                  <Link
                    key={ag.id}
                    href="/agents"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[10px] font-mono transition-colors hover:border-sky-400/50"
                  >
                    <span className="relative flex h-1.5 w-1.5">
                      {running ? (
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-80" />
                      ) : null}
                      <span
                        className={`relative h-1.5 w-1.5 rounded-full ${
                          running ? "bg-sky-400" : degraded ? "bg-rose-400" : "bg-emerald-400"
                        }`}
                      />
                    </span>
                    <span className="text-[var(--text)]">{ag.role.split("-")[0]}</span>
                  </Link>
                );
              })}
            </div>

            <div className="flex gap-4 text-[11px] font-medium">
              <Link href="/workflow" className="text-sky-400 hover:underline">
                Live DAG →
              </Link>
              <Link href="/night-shift" className="text-sky-400 hover:underline">
                Logs →
              </Link>
              <Link href="/fixes" className="text-sky-400 hover:underline">
                Fixes →
              </Link>
            </div>
          </div>
        </CardBody>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2" delayMs={100}>
          <CardHeader title="Agent Activity Stream" subtitle="Real-time Omega + Tirion events" />
          <CardBody className="space-y-2.5">
            {liveEvents.slice(0, 4).map((evt) => (
              <div
                key={evt.id}
                className="animate-ng-in flex items-center justify-between gap-3 rounded-xl border border-sky-500/25 bg-sky-500/8 px-3.5 py-2 text-xs"
              >
                <div className="min-w-0 truncate">
                  <span className="font-mono text-[11px] font-semibold text-sky-400">{evt.agentRole ?? evt.type}</span>
                  <span className="ml-2 text-[var(--text)]">{evt.message}</span>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-[var(--muted)]">{evt.timestamp.slice(11, 19)}</span>
              </div>
            ))}
            {executions.length === 0 && liveEvents.length === 0 ? (
              <EmptyState title="Awaiting telemetry" description="Run a Single Pass or 6h Shift to stream live agent execution." />
            ) : (
              executions.slice(0, 7).map((ex) => (
                <div
                  key={ex.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="font-mono text-[11px] font-semibold">{ex.agent_role}</span>
                    <StatusPill status={ex.status} />
                    <span className="truncate text-[var(--muted)]">{ex.output_summary ?? "Running"}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted)]">
                    {ex.duration_ms !== null ? `${ex.duration_ms}ms` : "-"}
                  </span>
                </div>
              ))
            )}
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card delayMs={140}>
            <CardHeader
              title="Alerts"
              action={<Bell className="h-4 w-4 text-[var(--muted)]" />}
            />
            <CardBody className="space-y-2">
              {notifications.length === 0 ? (
                <div className="text-xs text-[var(--muted)]">All clear.</div>
              ) : (
                notifications.slice(0, 4).map((n) => (
                  <div key={n.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{n.title}</span>
                      <StatusPill status={n.severity} />
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-[var(--muted)]">{n.message}</p>
                    {!n.is_read ? (
                      <button
                        className="mt-1 text-[10px] font-semibold text-sky-400 hover:underline cursor-pointer"
                        onClick={async () => {
                          await apiFetch(`/api/v1/notifications/${n.id}/read`, { method: "POST" });
                          await load();
                        }}
                      >
                        Dismiss
                      </button>
                    ) : null}
                  </div>
                ))
              )}
            </CardBody>
          </Card>

          <Card delayMs={180}>
            <CardHeader title="Token Footprint" />
            <CardBody className="h-48">
              {chartData.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-[var(--muted)]">
                  No token telemetry yet
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <defs>
                      <linearGradient id="ngBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.95} />
                        <stop offset="100%" stopColor="#818cf8" stopOpacity={0.55} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="agent" tick={{ fontSize: 10, fill: "#8b9bb6" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "#8b9bb6" }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--surface-solid)",
                        borderColor: "var(--border)",
                        borderRadius: "10px",
                        fontSize: "11px"
                      }}
                    />
                    <Bar dataKey="tokens" fill="url(#ngBarGrad)" radius={[6, 6, 0, 0]} />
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
