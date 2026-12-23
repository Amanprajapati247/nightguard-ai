"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import type { AgentMetadata } from "@nightguard/shared";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, PageTitle, RadialRing, StatusPill } from "../../components/ui";

interface NodePos {
  readonly role: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

const DAG_NODES: readonly NodePos[] = [
  { role: "supervisor", label: "Supervisor", x: 60, y: 40 },
  { role: "repo-monitor", label: "Repo Monitor", x: 280, y: 40 },
  { role: "issue-triage", label: "Issue Triage", x: 500, y: 40 },
  { role: "root-cause-analyst", label: "Root Cause", x: 720, y: 40 },
  { role: "tirion-coder", label: "Tirion Coder", x: 720, y: 175 },
  { role: "test-runner", label: "Auto Testing", x: 500, y: 175 },
  { role: "security-analyst", label: "Security Audit", x: 280, y: 175 },
  { role: "sonarqube-quality", label: "SonarQube Gate", x: 60, y: 175 },
  { role: "pr-manager", label: "Pull Request", x: 280, y: 310 },
  { role: "morning-reporter", label: "Morning Report", x: 540, y: 310 }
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
    setMsg(`Resumed ${res.recoveredTasks} interrupted task(s) from checkpoint.`);
    await load();
  };

  const agentByRole = new Map(agents.map((a) => [a.role, a]));
  const nodeMap = new Map(DAG_NODES.map((n) => [n.role, n]));
  const selectedAgent = agentByRole.get(selectedNode as AgentMetadata["role"]);
  const selTotal = (selectedAgent?.successCount ?? 0) + (selectedAgent?.failureCount ?? 0);
  const selRate = selTotal > 0 ? Math.round(((selectedAgent?.successCount ?? 0) / selTotal) * 100) : 100;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle code="MOD // 06" title="Live Workflow" badge="OMEGA DURABLE DAG" />
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => void triggerRecovery()}>
            <RotateCcw className="h-3.5 w-3.5" />
            Trigger Crash Recovery
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh workflow">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {msg ? (
        <div className="ng-glass animate-ng-in rounded-xl border-sky-500/35 px-4 py-2 text-xs text-sky-400">
          {msg}
        </div>
      ) : null}

      <Card>
        <CardHeader title="Multi-Agent Pipeline Graph" subtitle="Click node to inspect live Omega state" />
        <CardBody className="overflow-hidden rounded-b-2xl bg-slate-950/80">
          <svg viewBox="0 0 940 420" className="h-auto w-full">
            <defs>
              <linearGradient id="edgeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.65" />
                <stop offset="100%" stopColor="#818cf8" stopOpacity="0.85" />
              </linearGradient>
              <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#38bdf8" />
              </marker>
              <marker id="retry-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#fbbf24" />
              </marker>
              <filter id="ngGlow">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {DAG_EDGES.map(([from, to, label], idx) => {
              const a = nodeMap.get(from)!;
              const b = nodeMap.get(to)!;
              const x1 = a.x + 80;
              const y1 = a.y + 32;
              const x2 = b.x + 80;
              const y2 = b.y + 32;
              const midX = (x1 + x2) / 2;
              const midY = (y1 + y2) / 2;

              if (label === "retry") {
                const pathD = `M ${x1} ${a.y + 64} Q ${midX} ${a.y + 118} ${x2} ${b.y + 64}`;
                return (
                  <g key={`${from}-${to}`}>
                    <path
                      d={pathD}
                      fill="none"
                      stroke="#fbbf24"
                      strokeOpacity="0.7"
                      strokeWidth="2"
                      strokeDasharray="6,5"
                      markerEnd="url(#retry-arrow)"
                    />
                    <circle r="3" fill="#fbbf24" filter="url(#ngGlow)">
                      <animateMotion dur="3.6s" repeatCount="indefinite" path={pathD} />
                    </circle>
                    <text x={midX} y={a.y + 105} textAnchor="middle" fill="#fbbf24" fontSize="10" fontWeight="600">
                      retry (diagnostic feedback)
                    </text>
                  </g>
                );
              }

              const linePath = `M ${x1} ${y1} L ${x2} ${y2}`;
              return (
                <g key={`${from}-${to}`}>
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="url(#edgeGrad)"
                    strokeWidth="2"
                    className="animate-ng-flow"
                    markerEnd="url(#arrow)"
                  />
                  <circle r="2.8" fill="#38bdf8" filter="url(#ngGlow)">
                    <animateMotion dur={`${2.2 + (idx % 3) * 0.45}s`} repeatCount="indefinite" path={linePath} />
                  </circle>
                  <text x={midX} y={midY - 9} textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="monospace">
                    {label}
                  </text>
                </g>
              );
            })}

            {DAG_NODES.map((node) => {
              const ag = agentByRole.get(node.role as AgentMetadata["role"]);
              const status = ag?.status ?? "IDLE";
              const isSelected = selectedNode === node.role;
              const isRunning = status === "RUNNING";
              let border = "#23314a";
              let dotColor = "#34d399";
              if (isRunning) {
                border = "#38bdf8";
                dotColor = "#38bdf8";
              } else if (status === "DEGRADED") {
                border = "#fb7185";
                dotColor = "#fb7185";
              } else if (isSelected) {
                border = "#34d399";
              }
              return (
                <g
                  key={node.role}
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspect ${node.label}`}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => setSelectedNode(node.role)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedNode(node.role);
                    }
                  }}
                  className="cursor-pointer outline-none"
                >
                  <rect
                    width="160"
                    height="64"
                    rx="14"
                    fill="#0b1222"
                    stroke={border}
                    strokeWidth={isSelected || isRunning ? "2.5" : "1.5"}
                    filter={isSelected || isRunning ? "url(#ngGlow)" : undefined}
                  />
                  <circle cx="18" cy="23" r="4" fill={dotColor} />
                  <text x="30" y="27" fill="#eef4ff" fontSize="12" fontWeight="600">
                    {node.label}
                  </text>
                  <text x="18" y="47" fill="#8b9bb6" fontSize="10" fontFamily="monospace">
                    {status} • ok:{ag?.successCount ?? 0}
                  </text>
                </g>
              );
            })}
          </svg>
        </CardBody>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card delayMs={60}>
          <CardHeader title={`Node Inspector: ${selectedNode}`} subtitle={selectedAgent?.modelPreference} />
          <CardBody className="flex items-center justify-between gap-4 text-xs">
            <div className="space-y-2">
              <StatusPill status={selectedAgent?.status ?? "IDLE"} />
              <div className="font-mono text-[11px] text-[var(--muted)]">
                {selectedAgent?.successCount ?? 0} ok / {selectedAgent?.failureCount ?? 0} err
              </div>
            </div>
            <RadialRing percent={selRate} size={54} tone="emerald" label={`${selRate}%`} />
          </CardBody>
        </Card>

        <Card delayMs={100}>
          <CardHeader title="Checkpoints" subtitle="Durable step snapshots" />
          <CardBody className="space-y-2.5 text-xs">
            {tasks.length > 0 ? (
              <select
                aria-label="Select task checkpoints"
                value={selectedTaskId ?? ""}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                className="mb-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs"
              >
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.state})
                  </option>
                ))}
              </select>
            ) : null}
            {checkpoints.length === 0 ? (
              <div className="text-[var(--muted)]">No checkpoints yet.</div>
            ) : (
              checkpoints.map((cp) => (
                <div
                  key={cp.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                >
                  <div>
                    <div className="font-mono text-[11px] font-semibold">
                      #{cp.sequence} {cp.stepName}
                    </div>
                    <div className="text-[10px] text-[var(--muted)]">{cp.createdAt.slice(11, 19)}</div>
                  </div>
                  <StatusPill status="SAVED" />
                </div>
              ))
            )}
          </CardBody>
        </Card>

        <Card delayMs={140}>
          <CardHeader title="Recovery Feed" />
          <CardBody className="max-h-64 space-y-2 overflow-y-auto text-xs">
            {logs.length === 0 ? (
              <div className="text-[var(--muted)]">No events yet.</div>
            ) : (
              logs.slice(0, 12).map((l) => (
                <div key={l.id} className="rounded-xl bg-[var(--surface-2)] px-3 py-2">
                  <div className="flex justify-between font-mono text-[10px] text-sky-400">
                    <span>{l.event_type}</span>
                    <span>{l.timestamp.slice(11, 19)}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--text)]">{l.message}</div>
                </div>
              ))
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
