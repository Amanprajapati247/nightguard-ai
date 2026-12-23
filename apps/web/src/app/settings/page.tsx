"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Save } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { Button, Card, CardBody, CardHeader, StatusPill } from "../../components/ui";

interface SettingsState {
  storageDriver: string;
  githubApiUrl: string;
  githubTokenConfigured: boolean;
  authorizedRepos: string[];
  sonarHostUrl: string;
  sonarTokenConfigured: boolean;
  sonarOrganization: string;
  sonarProjectKey: string;
  sonarCloudRegion: "us" | "eu";
  defaultRoutineModel: string;
  defaultReasoningModel: string;
  ollamaBaseUrl: string;
  nightShiftDurationSeconds: number;
  nightShiftPollIntervalSeconds: number;
  maxDailyCostUsd: number;
  maxTaskCostUsd: number;
  maxTaskRetries: number;
  autoCreatePr: boolean;
  requireApprovalRiskThreshold: number;
  slackWebhookConfigured: boolean;
  discordWebhookConfigured: boolean;
  reportEmailTo: string;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsState | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ settings: SettingsState }>("/api/v1/settings");
    setSettings(res.settings);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setMessage(null);
    try {
      await apiFetch("/api/v1/settings", {
        method: "PATCH",
        body: JSON.stringify({
          authorizedRepos: settings.authorizedRepos,
          sonarHostUrl: settings.sonarHostUrl,
          sonarOrganization: settings.sonarOrganization,
          sonarProjectKey: settings.sonarProjectKey,
          sonarCloudRegion: settings.sonarCloudRegion,
          defaultRoutineModel: settings.defaultRoutineModel,
          defaultReasoningModel: settings.defaultReasoningModel,
          ollamaBaseUrl: settings.ollamaBaseUrl,
          nightShiftDurationSeconds: Number(settings.nightShiftDurationSeconds),
          nightShiftPollIntervalSeconds: Number(settings.nightShiftPollIntervalSeconds),
          maxDailyCostUsd: Number(settings.maxDailyCostUsd),
          maxTaskCostUsd: Number(settings.maxTaskCostUsd),
          maxTaskRetries: Number(settings.maxTaskRetries),
          autoCreatePr: settings.autoCreatePr,
          requireApprovalRiskThreshold: Number(settings.requireApprovalRiskThreshold),
          reportEmailTo: settings.reportEmailTo
        })
      });
      setMessage("Settings saved and applied live.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  if (!settings) {
    return <div className="text-xs text-[var(--muted)]">Loading settings...</div>;
  }

  return (
    <form onSubmit={save} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">Settings</h1>
          <span className="ng-glass rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-sky-400">
            {settings.storageDriver}
          </span>
        </div>
        <Button type="submit" size="sm" disabled={saving}>
          <Save className="h-3.5 w-3.5" />
          {saving ? "Saving..." : "Save Configuration"}
        </Button>
      </div>

      {message ? (
        <div className="ng-glass animate-ng-in rounded-xl border-sky-500/35 px-4 py-2 text-xs text-sky-400">
          {message}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card delayMs={40}>
          <CardHeader title="GitHub & SonarQube" subtitle="Server tokens stay in .env" />
          <CardBody className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center justify-between rounded-xl bg-[var(--surface-2)] px-3 py-2">
                <span>GitHub</span>
                <StatusPill status={settings.githubTokenConfigured ? "OK" : "OFFLINE"} />
              </div>
              <div className="flex items-center justify-between rounded-xl bg-[var(--surface-2)] px-3 py-2">
                <span>SonarCloud</span>
                <StatusPill status={settings.sonarTokenConfigured ? "OK" : "OFFLINE"} />
              </div>
            </div>

            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                Authorized Repos (owner/repo)
              </span>
              <input
                value={settings.authorizedRepos.join(", ")}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    authorizedRepos: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean)
                  })
                }
                placeholder="owner/repo-one, owner/repo-two"
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono outline-none focus:border-sky-400"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Region</span>
                <select
                  value={settings.sonarCloudRegion}
                  onChange={(e) => setSettings({ ...settings, sonarCloudRegion: e.target.value as "us" | "eu" })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 outline-none focus:border-sky-400"
                >
                  <option value="us">US (sonarcloud.io)</option>
                  <option value="eu">EU</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Org Key</span>
                <input
                  value={settings.sonarOrganization}
                  onChange={(e) => setSettings({ ...settings, sonarOrganization: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 outline-none focus:border-sky-400"
                />
              </label>
            </div>
            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Project Key</span>
              <input
                value={settings.sonarProjectKey}
                onChange={(e) => setSettings({ ...settings, sonarProjectKey: e.target.value })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 outline-none focus:border-sky-400"
              />
            </label>
          </CardBody>
        </Card>

        <Card delayMs={80}>
          <CardHeader title="Model Routing & Budgets" subtitle="Omega cost tiers" />
          <CardBody className="space-y-3 text-xs">
            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Routine Model</span>
              <input
                value={settings.defaultRoutineModel}
                onChange={(e) => setSettings({ ...settings, defaultRoutineModel: e.target.value })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono outline-none focus:border-sky-400"
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Reasoning Model</span>
              <input
                value={settings.defaultReasoningModel}
                onChange={(e) => setSettings({ ...settings, defaultReasoningModel: e.target.value })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono outline-none focus:border-sky-400"
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Ollama URL</span>
              <input
                value={settings.ollamaBaseUrl}
                onChange={(e) => setSettings({ ...settings, ollamaBaseUrl: e.target.value })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono outline-none focus:border-sky-400"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Daily Cap (USD)</span>
                <input
                  type="number"
                  step="0.5"
                  value={settings.maxDailyCostUsd}
                  onChange={(e) => setSettings({ ...settings, maxDailyCostUsd: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 tabular-nums outline-none focus:border-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Task Cap (USD)</span>
                <input
                  type="number"
                  step="0.1"
                  value={settings.maxTaskCostUsd}
                  onChange={(e) => setSettings({ ...settings, maxTaskCostUsd: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 tabular-nums outline-none focus:border-sky-400"
                />
              </label>
            </div>
          </CardBody>
        </Card>

        <Card delayMs={120}>
          <CardHeader title="Shift & PR Policies" />
          <CardBody className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Duration (sec)</span>
                <input
                  type="number"
                  value={settings.nightShiftDurationSeconds}
                  onChange={(e) => setSettings({ ...settings, nightShiftDurationSeconds: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 tabular-nums outline-none focus:border-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Poll (sec)</span>
                <input
                  type="number"
                  value={settings.nightShiftPollIntervalSeconds}
                  onChange={(e) => setSettings({ ...settings, nightShiftPollIntervalSeconds: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 tabular-nums outline-none focus:border-sky-400"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Max Retries</span>
                <input
                  type="number"
                  value={settings.maxTaskRetries}
                  onChange={(e) => setSettings({ ...settings, maxTaskRetries: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 tabular-nums outline-none focus:border-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Risk Gate (0-100)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={settings.requireApprovalRiskThreshold}
                  onChange={(e) =>
                    setSettings({ ...settings, requireApprovalRiskThreshold: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 tabular-nums outline-none focus:border-sky-400"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                checked={settings.autoCreatePr}
                onChange={(e) => setSettings({ ...settings, autoCreatePr: e.target.checked })}
              />
              <span>Auto draft PRs below risk threshold</span>
            </label>
          </CardBody>
        </Card>

        <Card delayMs={160}>
          <CardHeader title="Webhooks & Email" />
          <CardBody className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center justify-between rounded-xl bg-[var(--surface-2)] px-3 py-2">
                <span>Slack</span>
                <StatusPill status={settings.slackWebhookConfigured ? "OK" : "UNCONFIGURED"} />
              </div>
              <div className="flex items-center justify-between rounded-xl bg-[var(--surface-2)] px-3 py-2">
                <span>Discord</span>
                <StatusPill status={settings.discordWebhookConfigured ? "OK" : "UNCONFIGURED"} />
              </div>
            </div>
            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Report Email</span>
              <input
                value={settings.reportEmailTo}
                onChange={(e) => setSettings({ ...settings, reportEmailTo: e.target.value })}
                placeholder="oncall@company.com"
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 outline-none focus:border-sky-400"
              />
            </label>
          </CardBody>
        </Card>
      </div>
    </form>
  );
}
