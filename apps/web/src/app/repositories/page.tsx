"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FolderGit2, Plus, Radar, RefreshCw } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, EmptyState, StatusPill } from "../../components/ui";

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
      setMessage("Authorized repository added.");
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to add repository");
    }
  };

  const pollRepo = async (id: string) => {
    setBusyId(id);
    setMessage(null);
    try {
      const res = await apiFetch<{ discoveredCount: number; healthScore: number }>(`/api/v1/repositories/${id}/poll`, {
        method: "POST"
      });
      setMessage(`Poll completed: discovered/updated ${res.discoveredCount} issue(s); health score ${res.healthScore}%.`);
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Repository poll failed");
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
        <div>
          <h1 className="text-xl font-bold tracking-tight">Repository Management</h1>
          <p className="text-xs text-[var(--muted)]">
            Configure authorized GitHub repositories, branches, SonarQube Cloud project keys, and polling policies.
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {message ? (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-300">
          {message}
        </div>
      ) : null}

      <Card>
        <CardHeader title="Authorize GitHub Repository" subtitle="Restricted to AUTHORIZED_REPOS when configured in server env" />
        <CardBody>
          <form onSubmit={addRepo} className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <input
              required
              placeholder="owner (e.g. future-agi)"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs"
            />
            <input
              required
              placeholder="repo name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs"
            />
            <input
              placeholder="branch (main)"
              value={defaultBranch}
              onChange={(e) => setDefaultBranch(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs"
            />
            <input
              placeholder="Sonar project key (optional)"
              value={sonarProjectKey}
              onChange={(e) => setSonarProjectKey(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs"
            />
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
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
          description="Connect a public or authorized GitHub repository above to start autonomous monitoring."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {repos.map((r) => (
            <Card key={r.id}>
              <CardHeader
                title={r.fullName}
                subtitle={`Default branch: ${r.defaultBranch} • Poll interval: ${r.pollIntervalSeconds}s`}
                action={<StatusPill status={r.monitoringEnabled ? "OK" : "PAUSED"} />}
              />
              <CardBody className="space-y-3 text-xs">
                <div className="flex flex-wrap gap-4">
                  <div>
                    <span className="text-[var(--muted)]">Health Score: </span>
                    <span className="font-bold text-emerald-400">{r.healthScore}%</span>
                  </div>
                  <div>
                    <span className="text-[var(--muted)]">SonarQube Gate: </span>
                    <span className="font-mono">{r.metadata?.sonarQualityGate ?? "UNCONFIGURED"}</span>
                  </div>
                  <div>
                    <span className="text-[var(--muted)]">Auto PR: </span>
                    <span>{r.autoCreatePr ? "Enabled (human merge gate)" : "Approval Required"}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <span className="text-[11px] text-[var(--muted)]">
                    Last polled: {r.lastPolledAt ? r.lastPolledAt.replace("T", " ").slice(0, 19) : "Never"}
                  </span>
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => void toggleMonitoring(r)}>
                      <FolderGit2 className="h-3.5 w-3.5" />
                      {r.monitoringEnabled ? "Pause Monitor" : "Enable Monitor"}
                    </Button>
                    <Button size="sm" disabled={busyId === r.id} onClick={() => void pollRepo(r.id)}>
                      <Radar className="h-3.5 w-3.5" />
                      {busyId === r.id ? "Polling..." : "Poll Now"}
                    </Button>
                  </div>
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
