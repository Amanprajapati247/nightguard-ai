import { redactSecrets } from "@nightguard/shared";
import type { AppConfig } from "../config/env.js";

export interface SonarIssueSummary {
  readonly key: string;
  readonly rule: string;
  readonly severity: string;
  readonly type: string;
  readonly component: string;
  readonly line: number | null;
  readonly message: string;
  readonly effort: string | null;
}

export interface SonarQualityReport {
  readonly projectKey: string;
  readonly qualityGateStatus: "OK" | "WARN" | "ERROR" | "NONE" | "UNCONFIGURED";
  readonly conditions: readonly Record<string, unknown>[];
  readonly bugs: number;
  readonly vulnerabilities: number;
  readonly codeSmells: number;
  readonly securityHotspots: number;
  readonly coverage: number | null;
  readonly duplicatedLinesDensity: number | null;
  readonly issues: readonly SonarIssueSummary[];
  readonly source: string;
  readonly fetchedAt: string;
}

export class SonarQubeService {
  constructor(
    private readonly config: AppConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch
  ) {}

  private authHeaders(): Record<string, string> {
    if (!this.config.sonarToken) return {};
    const encoded = Buffer.from(`${this.config.sonarToken}:`, "utf8").toString("base64");
    return { Authorization: `Basic ${encoded}` };
  }

  private async getJson<T>(path: string): Promise<T> {
    const url = `${this.config.sonarHostUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          Accept: "application/json",
          ...this.authHeaders()
        },
        signal: controller.signal
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(
          redactSecrets(`SonarQube API ${response.status} on ${path}: ${text.slice(0, 300)}`, [
            this.config.sonarToken
          ])
        );
      }
      return JSON.parse(text) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchProjectQuality(
    projectKey?: string,
    branch?: string
  ): Promise<SonarQualityReport> {
    const resolvedKey = projectKey || this.config.sonarProjectKey;
    const now = new Date().toISOString();

    if (!resolvedKey) {
      return {
        projectKey: "unconfigured",
        qualityGateStatus: "UNCONFIGURED",
        conditions: [],
        bugs: 0,
        vulnerabilities: 0,
        codeSmells: 0,
        securityHotspots: 0,
        coverage: null,
        duplicatedLinesDensity: null,
        issues: [],
        source: "sonarqube-unconfigured",
        fetchedAt: now
      };
    }

    const branchParam = branch ? `&branch=${encodeURIComponent(branch)}` : "";
    const [qgRes, measuresRes, issuesRes, hotspotsRes] = await Promise.all([
      this.getJson<{
        projectStatus?: {
          status?: "OK" | "WARN" | "ERROR" | "NONE";
          conditions?: Array<Record<string, unknown>>;
        };
      }>(`/api/qualitygates/project_status?projectKey=${encodeURIComponent(resolvedKey)}${branchParam}`),
      this.getJson<{
        component?: {
          measures?: Array<{ metric: string; value?: string }>;
        };
      }>(
        `/api/measures/component?component=${encodeURIComponent(resolvedKey)}&metricKeys=bugs,vulnerabilities,code_smells,security_hotspots,coverage,duplicated_lines_density${branchParam}`
      ),
      this.getJson<{
        issues?: Array<{
          key: string;
          rule: string;
          severity: string;
          type: string;
          component: string;
          line?: number;
          message: string;
          effort?: string;
        }>;
      }>(
        `/api/issues/search?componentKeys=${encodeURIComponent(resolvedKey)}&resolved=false&ps=50${branchParam}`
      ),
      this.getJson<{
        paging?: { total?: number };
      }>(`/api/hotspots/search?projectKey=${encodeURIComponent(resolvedKey)}&ps=1${branchParam}`).catch(
        () => ({ paging: { total: 0 } })
      )
    ]);

    const measures = new Map<string, number>();
    for (const m of measuresRes.component?.measures ?? []) {
      const val = Number.parseFloat(m.value ?? "");
      if (Number.isFinite(val)) {
        measures.set(m.metric, val);
      }
    }

    const issues: SonarIssueSummary[] = (issuesRes.issues ?? []).map((item) => ({
      key: item.key,
      rule: item.rule,
      severity: item.severity,
      type: item.type,
      component: item.component,
      line: item.line ?? null,
      message: item.message,
      effort: item.effort ?? null
    }));

    return {
      projectKey: resolvedKey,
      qualityGateStatus: qgRes.projectStatus?.status ?? "NONE",
      conditions: qgRes.projectStatus?.conditions ?? [],
      bugs: measures.get("bugs") ?? 0,
      vulnerabilities: measures.get("vulnerabilities") ?? 0,
      codeSmells: measures.get("code_smells") ?? 0,
      securityHotspots: measures.get("security_hotspots") ?? hotspotsRes.paging?.total ?? 0,
      coverage: measures.get("coverage") ?? null,
      duplicatedLinesDensity: measures.get("duplicated_lines_density") ?? null,
      issues,
      source: "sonarcloud-api",
      fetchedAt: now
    };
  }
}
