"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bot, RefreshCw, Stethoscope } from "lucide-react";
import type { AgentMetadata } from "@nightguard/shared";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, RadialRing, StatusPill } from "../../components/ui";

export default function AgentsPage() {
  const [agents, setAgents] = useState<AgentMetadata[]>([]);
  const [executions, setExecutions] = useState<Array<{ id: string; agent_role: string; status: string; duration_ms: number | null; attempt: number; error_message: string | null; output_summary: string | null; started_at: string }>>([]);
  const [tirionDoctor, setTirionDoctor] = useState<{ installed: boolean; version: string | null; ok: boolean; error?: string } | null>(null);
  const [checkingTirion, setCheckingTirion] = useState(false);

  const load = useCallback(async () => {
    const [ag, ex] = await Promise.all([
      apiFetch<{ agents: AgentMetadata[] }>("/api/v1/agents"),
      apiFetch<{ executions: Array<{ id: string; agent_role: string; status: string; duration_ms: number | null; attempt: number; error_message: string | null; output_summary: string | null; started_at: string }> }>("/api/v1/agents/executions?limit=40")
    ]);
    setAgents(ag.agents);
    setExecutions(ex.executions);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const checkTirion = async () => {
    setCheckingTirion(true);
    try {
      const res = await apiFetch<{ tirion: { installed: boolean; version: string | null; ok: boolean; error?: string } }>("/api/v1/agents/tirion-doctor");
      setTirionDoctor(res.tirion);
    } finally {
      setCheckingTirion(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">Agent Control</h1>
          <span className="ng-glass rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-400">
            {agents.length} OMEGA ROLES
          </span>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={checkingTirion} onClick={checkTirion}>
            <Stethoscope className="h-4 w-4" />
            {checkingTirion ? "Probing..." : "Run Tirion Doctor"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh agents">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {tirionDoctor ? (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2.5">
              <span className="font-semibold">Sonar Tirion CLI</span>
              <StatusPill status={tirionDoctor.installed ? (tirionDoctor.ok ? "OK" : "WARN") : "OFFLINE"} />
              <span className="font-mono text-[11px] text-[var(--muted)]">
                v{tirionDoctor.version ?? "uninstalled"}
              </span>
            </div>
            {tirionDoctor.error ? <span className="text-amber-400">{tirionDoctor.error}</span> : null}
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {agents.map((agent, idx) => {
          const total = agent.successCount + agent.failureCount;
          const successRate = total > 0 ? Math.round((agent.successCount / total) * 100) : 100;
          return (
            <Card key={agent.id} delayMs={idx * 35} className="hover:-translate-y-0.5">
              <CardHeader
                title={agent.name}
                subtitle={`${agent.role} • ${agent.modelPreference}`}
                action={<StatusPill status={agent.status} />}
              />
              <CardBody className="flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span className="rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-[var(--text)]">
                      {Math.round(agent.avgDurationMs)}ms avg
                    </span>
                    <span className="rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-[var(--muted)]">
                      {agent.failureCount} err / {agent.retryCount} retry
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-[10px] text-[var(--muted)]">
                    <span className="uppercase tracking-wider">Deps:</span>
                    {agent.dependencies.length > 0 ? (
                      agent.dependencies.map((d) => (
                        <span key={d} className="rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[var(--text)]">
                          {d.split("-")[0]}
                        </span>
                      ))
                    ) : (
                      <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-sky-400">
                        root
                      </span>
                    )}
                  </div>
                </div>
                <RadialRing
                  percent={successRate}
                  size={52}
                  tone={successRate >= 85 ? "emerald" : successRate >= 60 ? "amber" : "rose"}
                  label={`${successRate}%`}
                />
              </CardBody>
            </Card>
          );
        })}
      </div>

      <Card delayMs={120}>
        <CardHeader title="Execution History" action={<Bot className="h-4 w-4 text-[var(--muted)]" />} />
        <CardBody className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] text-[10px] uppercase tracking-wider text-[var(--muted)]">
              <tr>
                <th className="py-2 pr-4">Agent</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Try</th>
                <th className="py-2 pr-4">Latency</th>
                <th className="py-2 pr-4">Result</th>
                <th className="py-2">Time</th>
              </tr>
            </thead>
            <tbody>
              {executions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[var(--muted)]">
                    No executions recorded yet
                  </td>
                </tr>
              ) : (
                executions.map((ex) => (
                  <tr key={ex.id} className="border-b border-[var(--border)]/50 transition-colors hover:bg-[var(--surface-2)]/50">
                    <td className="py-2.5 pr-4 font-mono font-medium">{ex.agent_role}</td>
                    <td className="py-2.5 pr-4">
                      <StatusPill status={ex.status} />
                    </td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums">#{ex.attempt}</td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums">{ex.duration_ms ?? "-"}ms</td>
                    <td className="py-2.5 pr-4 max-w-md truncate text-[var(--muted)]">
                      {ex.error_message || ex.output_summary || "-"}
                    </td>
                    <td className="py-2.5 font-mono text-[11px] tabular-nums text-[var(--muted)]">
                      {ex.started_at.slice(11, 19)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardBody>
      </Card>
    </div>
  );
}
