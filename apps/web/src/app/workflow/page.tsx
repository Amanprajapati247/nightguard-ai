"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import type { AgentMetadata } from "@nightguard/shared";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, StatusPill } from "../../components/ui";

interface NodePos {
  readonly role: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

const DAG_NODES: readonly NodePos[] = [
  { role: "supervisor", label: "Supervisor", x: 90, y: 40 },
  { role: "repo-monitor", label: "Repo Monitor", x: 300, y: 40 },
  { role: "issue-triage", label: "Issue Triage", x: 510, y: 40 },
  { role: "root-cause-analyst", label: "Root Cause", x: 720, y: 40 },
  { role: "tirion-coder", label: "Tirion Coder", x: 720, y: 170 },
  { role: "test-runner", label: "Auto Testing", x: 510, y: 170 },
  { role: "security-analyst", label: "Security Audit", x: 300, y: 170 },
  { role: "sonarqube-quality", label: "SonarQube Gate", x: 90, y: 170 },
  { role: "pr-manager", label: "Pull Request", x: 300, y: 300 },
  { role: "morning-reporter", label: "Morning Report", x: 550, y: 300 }
];

const DAG_EDGES: readonly [string, string, string][] = [
  ["supervisor", "repo-monitor", "schedule"],
  ["repo-monitor", "issue-triage", "issues"],
  ["issue-triage", "root-cause-analyst", "priority"],
  ["root-cause-analyst", "tirion-coder", "plan"],
  ["tirion-coder", "test-runner", "diff"],
  ["test-runner", "security-analyst", "pass"],
  ["security-analyst", "sonarqube-quality", "audit"],
  ["sonarqube-quality", "tirion-coder", "retry"],
  ["sonarqube-quality", "pr-manager", "verified"],
  ["pr-manager", "morning-reporter", "summary"]
];

export default function WorkflowPage() {
  const [agents, setAgents] = useState<AgentMetadata[]>([]);
  const [tasks, setTasks] = useState<Array<{ id: string; title: string; state: string; currentStep: string; attempt: number }>>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [checkpoints, setCheckpoints] = useState<Array<{ id: string; sequence: number; stepName: string; createdAt: string; state: Record<string, unknown> }>>([]);
  const [selectedNode, setSelectedNode] = useState<string>("supervisor");
  const [logs, setLogs] = useState<Array<{ id: string; event_type: string; message: string; timestamp: string }>>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [ag, tk, lg] = await Promise.all([
      apiFetch<{ agents: AgentMetadata[] }>("/api/v1/agents"),
      apiFetch<{ tasks: Array<{ id: string; title: string; state: string; currentStep: string; attempt: number }> }>("/api/v1/tasks"),
      apiFetch<{ logs: Array<{ id: string; event_type: string; message: string; timestamp: string }> }>("/api/v1/logs?limit=40")
    ]);
    setAgents(ag.agents);
    setTasks(tk.tasks);
    setLogs(lg.logs);
    if (tk.tasks[0] && !selectedTaskId) {
      setSelectedTaskId(tk.tasks[0].id);
    }
  }, [selectedTaskId]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 8_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!selectedTaskId) return;
    apiFetch<{ checkpoints: Array<{ id: string; sequence: number; stepName: string; createdAt: string; state: Record<string, unknown> }> }>(`/api/v1/tasks/${selectedTaskId}`)
      .then((res) => setCheckpoints(res.checkpoints))
      .catch(() => setCheckpoints([]));
  }, [selectedTaskId]);

  const triggerRecovery = async () => {
    const res = await apiFetch<{ recoveredTasks: number }>("/api/v1/workflows/recover", { method: "POST" });
    setMsg(`Recovery scan finished: resumed ${res.recoveredTasks} interrupted task(s).`);
    await load();
  };

  const agentByRole = new Map(agents.map((a) => [a.role, a]));
  const nodeMap = new Map(DAG_NODES.map((n) => [n.role, n]));
  const selectedAgent = agentByRole.get(selectedNode as AgentMetadata["role"]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Live Workflow Visualisation</h1>
          <p className="text-xs text-[var(--muted)]">
            Interactive multi-agent Omega DAG, communication edges, durable checkpoints, and recovery events.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => void triggerRecovery()}>
            <RotateCcw className="h-3.5 w-3.5" />
            Trigger Crash Recovery
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {msg ? (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-300">
          {msg}
        </div>
      ) : null}

      <Card>
        <CardHeader
          title="Omega Multi-Agent Execution Graph"
          subtitle="Click any agent node to inspect dependencies, live state, and metrics"
        />
        <CardBody className="overflow-x-auto">
          <svg viewBox="0 0 920 410" className="w-full min-w-[760px]">
            <defs>
              <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#38bdf8" />
              </marker>
              <marker id="retry-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#f59e0b" />
              </marker>
            </defs>
            {DAG_EDGES.map(([from, to, label]) => {
              const a = nodeMap.get(from)!;
              const b = nodeMap.get(to)!;
              const x1 = a.x + 80;
              const y1 = a.y + 30;
              const x2 = b.x + 80;
              const y2 = b.y + 30;
              const midX = (x1 + x2) / 2;
              const midY = (y1 + y2) / 2;

              if (label === "retry") {
                return (
                  <g key={`${from}-${to}`}>
                    <path
                      d={`M ${x1} ${a.y + 60} Q ${midX} ${a.y + 115} ${x2} ${b.y + 60}`}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="2"
                      strokeDasharray="5,4"
                      markerEnd="url(#retry-arrow)"
                    />
                    <text x={midX} y={a.y + 100} textAnchor="middle" fill="#fbbf24" fontSize="10" fontWeight="600">
                      retry (diagnostic feedback)
                    </text>
                  </g>
                );
              }

              return (
                <g key={`${from}-${to}`}>
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="#334155"
                    strokeWidth="2"
                    markerEnd="url(#arrow)"
                  />
                  <text x={midX} y={midY - 8} textAnchor="middle" fill="#94a3b8" fontSize="10">
                    {label}
                  </text>
                </g>
              );
            })}

            {DAG_NODES.map((node) => {
              const ag = agentByRole.get(node.role as AgentMetadata["role"]);
              const status = ag?.status ?? "IDLE";
              const isSelected = selectedNode === node.role;
              const border =
                status === "RUNNING"
                  ? "#38bdf8"
                  : status === "DEGRADED"
                    ? "#f87171"
                    : isSelected
                      ? "#34d399"
                      : "#334155";
              return (
                <g
                  key={node.role}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => setSelectedNode(node.role)}
                  className="cursor-pointer"
                >
                  <rect
                    width="160"
                    height="60"
                    rx="10"
                    fill="#0f1726"
                    stroke={border}
                    strokeWidth={isSelected || status === "RUNNING" ? "2.5" : "1.5"}
                  />
                  <text x="80" y="25" textAnchor="middle" fill="#e2e8f0" fontSize="12" fontWeight="600">
                    {node.label}
                  </text>
                  <text x="80" y="44" textAnchor="middle" fill="#94a3b8" fontSize="10">
                    {status} • ok:{ag?.successCount ?? 0}
                  </text>
                </g>
              );
            })}
          </svg>
        </CardBody>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title={`Node Inspector: ${selectedNode}`} subtitle={selectedAgent?.modelPreference} />
          <CardBody className="space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-[var(--muted)]">Status</span>
              <StatusPill status={selectedAgent?.status ?? "IDLE"} />
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--muted)]">Success / Failure</span>
              <span className="font-mono">
                {selectedAgent?.successCount ?? 0} / {selectedAgent?.failureCount ?? 0}
              </span>
            </div>
            <p className="pt-2 text-[var(--muted)]">{selectedAgent?.description}</p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Task Checkpoints" subtitle="Durable Omega state snapshots" />
          <CardBody className="space-y-2 text-xs">
            {tasks.length > 0 ? (
              <select
                aria-label="Select task checkpoints"
                value={selectedTaskId ?? ""}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                className="mb-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs"
              >
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.state})
                  </option>
                ))}
              </select>
            ) : null}
            {checkpoints.length === 0 ? (
              <p className="text-[var(--muted)]">No checkpoints saved for selected task.</p>
            ) : (
              checkpoints.map((cp) => (
                <div key={cp.id} className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2">
                  <div>
                    <div className="font-mono font-semibold">
                      #{cp.sequence} {cp.stepName}
                    </div>
                    <div className="text-[10px] text-[var(--muted)]">{cp.createdAt}</div>
                  </div>
                  <StatusPill status="SAVED" />
                </div>
              ))
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Recovery & Step Events" subtitle="Latest durable audit events" />
          <CardBody className="max-h-64 space-y-2 overflow-y-auto text-xs">
            {logs.slice(0, 12).map((l) => (
              <div key={l.id} className="rounded-lg bg-[var(--surface-2)] px-2.5 py-1.5">
                <div className="flex justify-between font-mono text-[10px] text-sky-400">
                  <span>{l.event_type}</span>
                  <span>{l.timestamp.slice(11, 19)}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--text)]">{l.message}</div>
              </div>
            ))}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
