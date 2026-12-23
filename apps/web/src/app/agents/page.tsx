"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bot, RefreshCw, Stethoscope } from "lucide-react";
import type { AgentMetadata } from "@nightguard/shared";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, StatusPill } from "../../components/ui";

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
        <div>
          <h1 className="text-xl font-bold tracking-tight">Agent Control Centre</h1>
          <p className="text-xs text-[var(--muted)]">
            Health, dependencies, success rates, execution durations, and Sonar Tirion CLI readiness across all 10 Omega agents.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={checkingTirion} onClick={checkTirion}>
            <Stethoscope className="h-4 w-4" />
            {checkingTirion ? "Probing Tirion..." : "Run Tirion Doctor"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {tirionDoctor ? (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold">Sonar Tirion CLI Probe:</span>
              <StatusPill status={tirionDoctor.installed ? (tirionDoctor.ok ? "OK" : "WARN") : "OFFLINE"} />
              <span className="font-mono text-[var(--muted)]">
                version={tirionDoctor.version ?? "not installed"}
              </span>
            </div>
            {tirionDoctor.error ? <span className="text-amber-400">{tirionDoctor.error}</span> : null}
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {agents.map((agent) => {
          const total = agent.successCount + agent.failureCount;
          const successRate = total > 0 ? Math.round((agent.successCount / total) * 100) : 100;
          return (
            <Card key={agent.id}>
              <CardHeader
                title={agent.name}
                subtitle={`Role: ${agent.role} • Model/Tool: ${agent.modelPreference}`}
                action={<StatusPill status={agent.status} />}
              />
              <CardBody className="space-y-3 text-xs">
                <p className="text-[var(--muted)]">{agent.description}</p>
                <div className="grid grid-cols-3 gap-2 rounded-lg bg-[var(--surface-2)] p-2.5 text-center">
                  <div>
                    <div className="text-[10px] uppercase text-[var(--muted)]">Success</div>
                    <div className="font-bold text-emerald-400">{successRate}%</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[var(--muted)]">Avg ms</div>
                    <div className="font-bold">{Math.round(agent.avgDurationMs)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[var(--muted)]">Failures / Retries</div>
                    <div className="font-bold">
                      {agent.failureCount} / {agent.retryCount}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                  <span>
                    Depends on:{" "}
                    <span className="font-mono text-[var(--text)]">
                      {agent.dependencies.length > 0 ? agent.dependencies.join(", ") : "root"}
                    </span>
                  </span>
                  <span>Task: {agent.currentTaskId ?? "none"}</span>
                </div>
              </CardBody>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader
          title="Recent Agent Executions"
          subtitle="Audited input/output summaries and retry telemetry"
          action={<Bot className="h-4 w-4 text-[var(--muted)]" />}
        />
        <CardBody className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] text-[var(--muted)]">
              <tr>
                <th className="py-2 pr-4">Agent</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Attempt</th>
                <th className="py-2 pr-4">Duration</th>
                <th className="py-2 pr-4">Summary</th>
                <th className="py-2">Started</th>
              </tr>
            </thead>
            <tbody>
              {executions.map((ex) => (
                <tr key={ex.id} className="border-b border-[var(--border)]/60">
                  <td className="py-2.5 pr-4 font-mono font-medium">{ex.agent_role}</td>
                  <td className="py-2.5 pr-4">
                    <StatusPill status={ex.status} />
                  </td>
                  <td className="py-2.5 pr-4 font-mono">{ex.attempt}</td>
                  <td className="py-2.5 pr-4 font-mono">{ex.duration_ms ?? "-"}ms</td>
                  <td className="py-2.5 pr-4 max-w-md truncate text-[var(--muted)]">
                    {ex.error_message || ex.output_summary || "-"}
                  </td>
                  <td className="py-2.5 font-mono text-[11px] text-[var(--muted)]">
                    {ex.started_at.replace("T", " ").slice(0, 19)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardBody>
      </Card>
    </div>
  );
}
