"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FolderGit2, Plus, Radar, RefreshCw } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, EmptyState, RadialRing, StatusPill } from "../../components/ui";

interface Repository {
  id: string;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  sonarProjectKey: string | null;
  sonarOrganization: string | null;
  monitoringEnabled: boolean;
  autoCreatePr: boolean;
  pollIntervalSeconds: number;
  healthScore: number;
  lastPolledAt: string | null;
  metadata: { branches?: string[]; openPrCount?: number; sonarQualityGate?: string };
}

export default function RepositoriesPage() {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [owner, setOwner] = useState("");
  const [name, setName] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [sonarProjectKey, setSonarProjectKey] = useState("");
  const [autoCreatePr, setAutoCreatePr] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ repositories: Repository[] }>("/api/v1/repositories");
    setRepos(res.repositories);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const addRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      await apiFetch("/api/v1/repositories", {
        method: "POST",
        body: JSON.stringify({
          owner: owner.trim(),
          name: name.trim(),
          defaultBranch: defaultBranch.trim() || "main",
          sonarProjectKey: sonarProjectKey.trim() || undefined,
          monitoringEnabled: true,
          autoCreatePr
        })
      });
      setOwner("");
      setName("");
      setSonarProjectKey("");
      setMessage("Repository connected.");
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to connect repository");
    }
  };

  const pollRepo = async (id: string) => {
    setBusyId(id);
    setMessage(null);
    try {
      const res = await apiFetch<{ discoveredCount: number; healthScore: number }>(`/api/v1/repositories/${id}/poll`, {
        method: "POST"
      });
      setMessage(`Scanned: ${res.discoveredCount} issue(s) • Health ${res.healthScore}%`);
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Poll failed");
    } finally {
      setBusyId(null);
    }
  };

  const toggleMonitoring = async (repo: Repository) => {
    await apiFetch(`/api/v1/repositories/${repo.id}`, {
      method: "PATCH",
      body: JSON.stringify({ monitoringEnabled: !repo.monitoringEnabled })
    });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">Repositories</h1>
          <span className="ng-glass rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-400">
            {repos.length} CONNECTED
          </span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh repositories">
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {message ? (
        <div className="ng-glass animate-ng-in rounded-xl border-sky-500/35 px-4 py-2 text-xs text-sky-400">
          {message}
        </div>
      ) : null}

      <Card>
        <CardHeader title="Connect GitHub Repository" />
        <CardBody>
          <form onSubmit={addRepo} className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <input
              required
              placeholder="owner (e.g. acme)"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs outline-none focus:border-sky-400"
            />
            <input
              required
              placeholder="repo name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs outline-none focus:border-sky-400"
            />
            <input
              placeholder="branch (main)"
              value={defaultBranch}
              onChange={(e) => setDefaultBranch(e.target.value)}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs outline-none focus:border-sky-400"
            />
            <input
              placeholder="Sonar key (optional)"
              value={sonarProjectKey}
              onChange={(e) => setSonarProjectKey(e.target.value)}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs outline-none focus:border-sky-400"
            />
            <div className="flex items-center gap-3">
              <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-[var(--muted)]">
                <input
                  type="checkbox"
                  checked={autoCreatePr}
                  onChange={(e) => setAutoCreatePr(e.target.checked)}
                />
                Auto PR
              </label>
              <Button type="submit" size="sm" className="ml-auto">
                <Plus className="h-3.5 w-3.5" />
                Connect
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      {repos.length === 0 ? (
        <EmptyState
          title="No repositories connected"
          description="Add an authorized GitHub repo above to enable autonomous scanning."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {repos.map((r, idx) => (
            <Card key={r.id} delayMs={idx * 45} className="hover:-translate-y-0.5">
              <CardHeader
                title={r.fullName}
                subtitle={`${r.defaultBranch} • every ${r.pollIntervalSeconds}s`}
                action={<StatusPill status={r.monitoringEnabled ? "OK" : "PAUSED"} />}
              />
              <CardBody className="flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                    <span className="rounded-lg bg-[var(--surface-2)] px-2.5 py-1">
                      Sonar: {r.metadata?.sonarQualityGate ?? "UNCONFIGURED"}
                    </span>
                    <span className="rounded-lg bg-[var(--surface-2)] px-2.5 py-1">
                      {r.autoCreatePr ? "Draft PR Auto" : "Approval Gate"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => void toggleMonitoring(r)}>
                      <FolderGit2 className="h-3.5 w-3.5" />
                      {r.monitoringEnabled ? "Pause" : "Resume"}
                    </Button>
                    <Button size="sm" disabled={busyId === r.id} onClick={() => void pollRepo(r.id)}>
                      <Radar className="h-3.5 w-3.5" />
                      {busyId === r.id ? "Scanning..." : "Poll Now"}
                    </Button>
                  </div>
                </div>
                <RadialRing
                  percent={r.healthScore}
                  size={56}
                  tone={r.healthScore >= 80 ? "emerald" : r.healthScore >= 50 ? "amber" : "rose"}
                  label={`${r.healthScore}%`}
                />
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
