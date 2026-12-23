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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Settings & Guardrails</h1>
          <p className="text-xs text-[var(--muted)]">
            Configure SonarQube Cloud, Omega LLM routing, cost budgets, Night Shift schedule, and approval policies. API secrets stay server-side in .env.
          </p>
        </div>
        <Button type="submit" size="sm" disabled={saving}>
          <Save className="h-3.5 w-3.5" />
          {saving ? "Saving..." : "Save Configuration"}
        </Button>
      </div>

      {message ? (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-300">
          {message}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="GitHub & SonarQube Cloud" subtitle="Credential readiness & target project" />
          <CardBody className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span>GitHub PAT / App Token</span>
              <StatusPill status={settings.githubTokenConfigured ? "OK" : "OFFLINE"} />
            </div>
            <div className="flex items-center justify-between">
              <span>SonarQube Cloud Token</span>
              <StatusPill status={settings.sonarTokenConfigured ? "OK" : "OFFLINE"} />
            </div>
            <div className="flex items-center justify-between">
              <span>Storage Engine</span>
              <span className="font-mono uppercase">{settings.storageDriver}</span>
            </div>
            <label className="block">
              <span className="text-[var(--muted)]">Authorized Repositories Allowlist (comma-separated owner/repo)</span>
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
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[var(--muted)]">SonarCloud Region</span>
                <select
                  value={settings.sonarCloudRegion}
                  onChange={(e) => setSettings({ ...settings, sonarCloudRegion: e.target.value as "us" | "eu" })}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                >
                  <option value="us">US (sonarcloud.io)</option>
                  <option value="eu">EU</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[var(--muted)]">SonarCloud Organization</span>
                <input
                  value={settings.sonarOrganization}
                  onChange={(e) => setSettings({ ...settings, sonarOrganization: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
              </label>
            </div>
            <label className="block">
              <span className="text-[var(--muted)]">SonarCloud Project Key</span>
              <input
                value={settings.sonarProjectKey}
                onChange={(e) => setSettings({ ...settings, sonarProjectKey: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
              />
            </label>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Model Providers & Cost Optimization" subtitle="Route routine vs. deep reasoning tiers" />
          <CardBody className="space-y-3 text-xs">
            <label className="block">
              <span className="text-[var(--muted)]">Default Routine Model</span>
              <input
                value={settings.defaultRoutineModel}
                onChange={(e) => setSettings({ ...settings, defaultRoutineModel: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono"
              />
            </label>
            <label className="block">
              <span className="text-[var(--muted)]">Default Reasoning Model</span>
              <input
                value={settings.defaultReasoningModel}
                onChange={(e) => setSettings({ ...settings, defaultReasoningModel: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono"
              />
            </label>
            <label className="block">
              <span className="text-[var(--muted)]">Local Ollama Endpoint</span>
              <input
                value={settings.ollamaBaseUrl}
                onChange={(e) => setSettings({ ...settings, ollamaBaseUrl: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[var(--muted)]">Max Daily Cost (USD)</span>
                <input
                  type="number"
                  step="0.5"
                  value={settings.maxDailyCostUsd}
                  onChange={(e) => setSettings({ ...settings, maxDailyCostUsd: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
              </label>
              <label className="block">
                <span className="text-[var(--muted)]">Max Task Cost (USD)</span>
                <input
                  type="number"
                  step="0.1"
                  value={settings.maxTaskCostUsd}
                  onChange={(e) => setSettings({ ...settings, maxTaskCostUsd: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
              </label>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Night Shift & Approval Guardrails" subtitle="Scheduling, retries, and PR gates" />
          <CardBody className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[var(--muted)]">Shift Duration (sec)</span>
                <input
                  type="number"
                  value={settings.nightShiftDurationSeconds}
                  onChange={(e) => setSettings({ ...settings, nightShiftDurationSeconds: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
              </label>
              <label className="block">
                <span className="text-[var(--muted)]">Poll Interval (sec)</span>
                <input
                  type="number"
                  value={settings.nightShiftPollIntervalSeconds}
                  onChange={(e) => setSettings({ ...settings, nightShiftPollIntervalSeconds: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[var(--muted)]">Max Retries</span>
                <input
                  type="number"
                  value={settings.maxTaskRetries}
                  onChange={(e) => setSettings({ ...settings, maxTaskRetries: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
              </label>
              <label className="block">
                <span className="text-[var(--muted)]">Approval Risk Threshold</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={settings.requireApprovalRiskThreshold}
                  onChange={(e) =>
                    setSettings({ ...settings, requireApprovalRiskThreshold: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                checked={settings.autoCreatePr}
                onChange={(e) => setSettings({ ...settings, autoCreatePr: e.target.checked })}
              />
              <span>Automatically create draft GitHub PRs for low-risk verified fixes</span>
            </label>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Notification Channels" subtitle="Slack, Discord, and SMTP Morning Report delivery" />
          <CardBody className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span>Slack Webhook</span>
              <StatusPill status={settings.slackWebhookConfigured ? "OK" : "UNCONFIGURED"} />
            </div>
            <div className="flex items-center justify-between">
              <span>Discord Webhook</span>
              <StatusPill status={settings.discordWebhookConfigured ? "OK" : "UNCONFIGURED"} />
            </div>
            <label className="block">
              <span className="text-[var(--muted)]">Morning Report Email Recipient</span>
              <input
                value={settings.reportEmailTo}
                onChange={(e) => setSettings({ ...settings, reportEmailTo: e.target.value })}
                placeholder="eng-oncall@company.com"
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
              />
            </label>
          </CardBody>
        </Card>
      </div>
    </form>
  );
}
