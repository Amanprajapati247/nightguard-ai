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
        <div>
          <h1 className="text-xl font-bold tracking-tight">Night Shift Monitor</h1>
          <p className="text-xs text-[var(--muted)]">
            Six-hour unattended execution telemetry, real wall-clock progress, live JSONL logs, and fault recovery queue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Night shift repository"
            value={repoId}
            onChange={(e) => setRepoId(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs"
          >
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
            className="w-20 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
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
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Workflow Status"
          value={shift?.active ? "ACTIVE" : "IDLE"}
          hint={shift?.workflowId ?? "No active run"}
        />
        <MetricTile
          label="Elapsed Duration"
          value={formatDuration(liveElapsed)}
          hint={`Target: ${formatDuration(shift?.targetDurationSeconds ?? durationHours * 3600)}`}
        />
        <MetricTile label="Repository Polls" value={shift?.pollsCompleted ?? 0} hint={`Worker: ${shift?.workerId ?? "-"}`} />
        <MetricTile label="Dead-Letter Tasks" value={dlq.length} hint="Exhausted retries requiring review" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Live Timestamped Execution Logs" subtitle="Persisted to PostgreSQL/SQLite and runs/<workflowId>/execution.jsonl" />
          <CardBody className="max-h-96 overflow-y-auto rounded-b-xl bg-[#070b14] p-4 font-mono text-[11px] leading-relaxed">
            {liveEvents.slice(0, 10).map((e) => (
              <div key={e.id} className="text-sky-300">
                [{e.timestamp}] [{e.agentRole ?? e.type}] {e.message}
              </div>
            ))}
            {logs.map((l) => (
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
                [{l.timestamp}] [{l.level}] [{l.event_type}] {l.message}
              </div>
            ))}
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Active Task Queue" subtitle={`${tasks.length} tracked task(s)`} />
            <CardBody className="max-h-56 space-y-2 overflow-y-auto text-xs">
              {tasks.slice(0, 10).map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{t.title}</div>
                    <div className="text-[10px] text-[var(--muted)]">
                      Step: {t.currentStep} • Attempt {t.attempt}
                    </div>
                  </div>
                  <StatusPill status={t.state} />
                </div>
              ))}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Resource & Token Consumption" subtitle="Tokens consumed per agent" />
            <CardBody className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={usageByAgent}>
                  <XAxis dataKey="agent_role" tick={{ fontSize: 10, fill: "#94a3b8" }} />
                  <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="tokens" stroke="#38bdf8" fill="#0ea5e933" />
                </AreaChart>
              </ResponsiveContainer>
            </CardBody>
          </Card>
        </div>
      </div>

      {dlq.length > 0 ? (
        <Card>
          <CardHeader title="Fault Recovery & Dead-Letter Queue" subtitle="Tasks that exceeded retry budgets" />
          <CardBody className="space-y-2 text-xs">
            {dlq.map((item) => (
              <div key={item.id} className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
                <div className="flex justify-between font-mono">
                  <span>Task {item.task_id}</span>
                  <span>Attempts: {item.attempts}</span>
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
