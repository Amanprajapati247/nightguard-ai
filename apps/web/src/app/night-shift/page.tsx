"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Play, RefreshCw, Square } from "lucide-react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiFetch } from "../../lib/api";
import { useAuth } from "../../components/AuthProvider";
import { Button, Card, CardBody, CardHeader, MetricTile, StatusPill } from "../../components/ui";

export default function NightShiftPage() {
  const { liveEvents } = useAuth();
  const [shift, setShift] = useState<{
    active: boolean;
    workflowId: string | null;
    startedAt: string | null;
    elapsedSeconds: number;
    targetDurationSeconds: number;
    pollsCompleted: number;
    workerId: string;
  } | null>(null);
  const [tasks, setTasks] = useState<Array<{ id: string; title: string; state: string; currentStep: string; attempt: number }>>([]);
  const [dlq, setDlq] = useState<Array<{ id: string; task_id: string; reason: string; attempts: number; created_at: string }>>([]);
  const [logs, setLogs] = useState<Array<{ id: string; level: string; event_type: string; message: string; timestamp: string }>>([]);
  const [repos, setRepos] = useState<Array<{ id: string; fullName: string }>>([]);
  const [repoId, setRepoId] = useState("");
  const [durationHours, setDurationHours] = useState(6);
  const [tickNow, setTickNow] = useState(Date.now());
  const [usageByAgent, setUsageByAgent] = useState<Array<{ agent_role: string; tokens: number; cost: number }>>([]);

  const load = useCallback(async () => {
    const [ns, tk, lg, rp, an] = await Promise.all([
      apiFetch<{ status: NonNullable<typeof shift>; deadLetterTasks: typeof dlq }>("/api/v1/night-shift/status"),
      apiFetch<{ tasks: typeof tasks }>("/api/v1/tasks"),
      apiFetch<{ logs: typeof logs }>("/api/v1/logs?limit=100"),
      apiFetch<{ repositories: typeof repos }>("/api/v1/repositories"),
      apiFetch<{ analytics: { modelUsageByAgent: typeof usageByAgent } }>("/api/v1/analytics")
    ]);
    setShift(ns.status);
    setDlq(ns.deadLetterTasks);
    setTasks(tk.tasks);
    setLogs(lg.logs);
    setRepos(rp.repositories);
    if (rp.repositories[0] && !repoId) setRepoId(rp.repositories[0].id);
    setUsageByAgent(an.analytics.modelUsageByAgent ?? []);
  }, [repoId]);

  useEffect(() => {
    void load();
    const poll = setInterval(() => void load(), 6_000);
    const clock = setInterval(() => setTickNow(Date.now()), 1_000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [load]);

  const liveElapsed =
    shift?.active && shift.startedAt
      ? Math.max(shift.elapsedSeconds, Math.floor((tickNow - Date.parse(shift.startedAt)) / 1000))
      : shift?.elapsedSeconds ?? 0;

  const targetSec = shift?.targetDurationSeconds ?? durationHours * 3600;
  const pct = targetSec > 0 ? Math.min(100, Math.round((liveElapsed / targetSec) * 100)) : 0;

  const formatDuration = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const startShift = async () => {
    if (!repoId) return;
    await apiFetch("/api/v1/workflows/start", {
      method: "POST",
      body: JSON.stringify({
        repositoryId: repoId,
        mode: "night-shift",
        durationSeconds: Math.max(60, Math.round(durationHours * 3600))
      })
    });
    await load();
  };

  const stopShift = async () => {
    await apiFetch("/api/v1/night-shift/stop", { method: "POST" });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">Night Shift Monitor</h1>
          <StatusPill status={shift?.active ? "ACTIVE" : "IDLE"} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Night shift repository"
            value={repoId}
            onChange={(e) => setRepoId(e.target.value)}
            className="ng-glass rounded-xl px-3 py-1.5 text-xs outline-none"
          >
            {repos.length === 0 ? <option value="">No repo connected</option> : null}
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.fullName}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={0.1}
            max={24}
            step={0.5}
            aria-label="Duration in hours"
            value={durationHours}
            onChange={(e) => setDurationHours(Number(e.target.value))}
            className="w-18 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs tabular-nums"
          />
          <span className="text-xs text-[var(--muted)]">hrs</span>
          {shift?.active ? (
            <Button variant="danger" size="sm" onClick={() => void stopShift()}>
              <Square className="h-3.5 w-3.5" />
              Stop Shift
            </Button>
          ) : (
            <Button size="sm" disabled={!repoId} onClick={() => void startShift()}>
              <Play className="h-3.5 w-3.5" />
              Start Night Shift
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh shift">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile label="Status" value={shift?.active ? "ACTIVE" : "IDLE"} hint={shift?.workflowId ?? "Standby"} />
        <MetricTile
          label="Wall Clock"
          value={formatDuration(liveElapsed)}
          hint={`Target ${formatDuration(targetSec)}`}
          percent={pct}
          tone="sky"
        />
        <MetricTile label="Polls" value={shift?.pollsCompleted ?? 0} hint={shift?.workerId ?? "-"} />
        <MetricTile label="Dead-Letter" value={dlq.length} hint="Escalated tasks" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Execution Console" subtitle="runs/night-shift.log • execution.jsonl" />
          <CardBody className="max-h-96 overflow-y-auto rounded-b-2xl bg-[#050912] p-4 font-mono text-[11px] leading-relaxed">
            {liveEvents.slice(0, 10).map((e) => (
              <div key={e.id} className="text-sky-300">
                [{e.timestamp.slice(11, 19)}] [{e.agentRole ?? e.type}] {e.message}
              </div>
            ))}
            {logs.length === 0 && liveEvents.length === 0 ? (
              <div className="text-slate-500">Awaiting overnight events...</div>
            ) : (
              logs.map((l) => (
                <div
                  key={l.id}
                  className={
                    l.level === "ERROR"
                      ? "text-rose-400"
                      : l.level === "WARN"
                        ? "text-amber-300"
                        : "text-slate-300"
                  }
                >
                  [{l.timestamp.slice(11, 19)}] [{l.level}] {l.event_type} — {l.message}
                </div>
              ))
            )}
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Task Queue" subtitle={`${tasks.length} tracked`} />
            <CardBody className="max-h-52 space-y-2 overflow-y-auto text-xs">
              {tasks.length === 0 ? (
                <div className="text-[var(--muted)]">Queue empty.</div>
              ) : (
                tasks.slice(0, 10).map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{t.title}</div>
                      <div className="font-mono text-[10px] text-[var(--muted)]">
                        {t.currentStep} • #{t.attempt}
                      </div>
                    </div>
                    <StatusPill status={t.state} />
                  </div>
                ))
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Token Velocity" />
            <CardBody className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={usageByAgent}>
                  <defs>
                    <linearGradient id="ngArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.45} />
                      <stop offset="100%" stopColor="#38bdf8" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="agent_role" tick={{ fontSize: 10, fill: "#8b9bb6" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: "#8b9bb6" }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Area type="monotone" dataKey="tokens" stroke="#38bdf8" strokeWidth={2} fill="url(#ngArea)" />
                </AreaChart>
              </ResponsiveContainer>
            </CardBody>
          </Card>
        </div>
      </div>

      {dlq.length > 0 ? (
        <Card>
          <CardHeader title="Dead-Letter Escalations" />
          <CardBody className="space-y-2 text-xs">
            {dlq.map((item) => (
              <div key={item.id} className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3">
                <div className="flex justify-between font-mono text-[11px]">
                  <span>Task {item.task_id}</span>
                  <span>{item.attempts} tries</span>
                </div>
                <p className="mt-1 text-rose-300">{item.reason}</p>
              </div>
            ))}
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
