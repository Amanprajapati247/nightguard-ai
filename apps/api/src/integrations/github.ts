import { redactSecrets } from "@nightguard/shared";
import type { AppConfig } from "../config/env.js";

export interface GitHubIssueItem {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly state: string;
  readonly labels: readonly string[];
  readonly htmlUrl: string;
  readonly updatedAt: string;
}

export interface GitHubPullRequestItem {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly headRef: string;
  readonly baseRef: string;
  readonly htmlUrl: string;
  readonly draft: boolean;
}

export interface GitHubWorkflowRunFailure {
  readonly id: number;
  readonly name: string;
  readonly headBranch: string;
  readonly headSha: string;
  readonly conclusion: string;
  readonly htmlUrl: string;
  readonly updatedAt: string;
}

export interface GitHubRepoSnapshot {
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly openIssuesCount: number;
  readonly stargazersCount: number;
  readonly branches: readonly string[];
  readonly issues: readonly GitHubIssueItem[];
  readonly pullRequests: readonly GitHubPullRequestItem[];
  readonly failedWorkflowRuns: readonly GitHubWorkflowRunFailure[];
  readonly latestCommitSha: string | null;
  readonly authenticated: boolean;
}

export class GitHubClientError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "GitHubClientError";
  }
}

export class GitHubService {
  constructor(
    private readonly config: AppConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch
  ) {}

  assertAuthorizedRepo(owner: string, repo: string): void {
    const fullName = `${owner}/${repo}`;
    if (
      this.config.authorizedRepos.length > 0 &&
      !this.config.authorizedRepos.some((allowed) => allowed.toLowerCase() === fullName.toLowerCase())
    ) {
      throw new GitHubClientError(
        403,
        `Repository '${fullName}' is outside AUTHORIZED_REPOS allowlist.`
      );
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = `${this.config.githubApiUrl}${path}`;
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "nightguard-ai/1.0",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (this.config.githubToken) {
      headers.Authorization = `Bearer ${this.config.githubToken}`;
    }
    if (init.body) {
      headers["Content-Type"] = "application/json";
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await this.fetchImpl(url, {
        ...init,
        headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
        signal: controller.signal
      });
      const text = await response.text();
      if (!response.ok) {
        throw new GitHubClientError(
          response.status,
          redactSecrets(`GitHub API ${response.status} on ${path}: ${text.slice(0, 300)}`, [
            this.config.githubToken
          ])
        );
      }
      return text ? (JSON.parse(text) as T) : ({} as T);
    } finally {
      clearTimeout(timer);
    }
  }

  async inspectRepository(owner: string, repo: string): Promise<GitHubRepoSnapshot> {
    this.assertAuthorizedRepo(owner, repo);
    const repoMeta = await this.request<{
      full_name: string;
      default_branch: string;
      open_issues_count: number;
      stargazers_count: number;
    }>(`/repos/${owner}/${repo}`);

    const [branchesRaw, issuesRaw, pullsRaw, runsRaw, commitsRaw] = await Promise.all([
      this.request<Array<{ name: string }>>(`/repos/${owner}/${repo}/branches?per_page=30`).catch(() => []),
      this.request<
        Array<{
          number: number;
          title: string;
          body: string | null;
          state: string;
          labels: Array<{ name: string }>;
          html_url: string;
          updated_at: string;
          pull_request?: unknown;
        }>
      >(`/repos/${owner}/${repo}/issues?state=open&per_page=30`).catch(() => []),
      this.request<
        Array<{
          number: number;
          title: string;
          state: string;
          head: { ref: string };
          base: { ref: string };
          html_url: string;
          draft: boolean;
        }>
      >(`/repos/${owner}/${repo}/pulls?state=open&per_page=20`).catch(() => []),
      this.request<{
        workflow_runs: Array<{
          id: number;
          name: string;
          head_branch: string;
          head_sha: string;
          conclusion: string | null;
          html_url: string;
          updated_at: string;
        }>;
      }>(`/repos/${owner}/${repo}/actions/runs?status=failure&per_page=10`).catch(() => ({
        workflow_runs: []
      })),
      this.request<Array<{ sha: string }>>(
        `/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(repoMeta.default_branch)}&per_page=1`
      ).catch(() => [])
    ]);

    const issues: GitHubIssueItem[] = issuesRaw
      .filter((item) => !item.pull_request)
      .map((item) => ({
        number: item.number,
        title: item.title,
        body: item.body ?? "",
        state: item.state,
        labels: item.labels.map((l) => l.name),
        htmlUrl: item.html_url,
        updatedAt: item.updated_at
      }));

    const pullRequests: GitHubPullRequestItem[] = pullsRaw.map((pr) => ({
      number: pr.number,
      title: pr.title,
      state: pr.state,
      headRef: pr.head.ref,
      baseRef: pr.base.ref,
      htmlUrl: pr.html_url,
      draft: Boolean(pr.draft)
    }));

    const failedWorkflowRuns: GitHubWorkflowRunFailure[] = (runsRaw.workflow_runs ?? [])
      .filter((run) => run.conclusion === "failure" || run.conclusion === "timed_out")
      .map((run) => ({
        id: run.id,
        name: run.name,
        headBranch: run.head_branch,
        headSha: run.head_sha,
        conclusion: run.conclusion ?? "failure",
        htmlUrl: run.html_url,
        updatedAt: run.updated_at
      }));

    return {
      fullName: repoMeta.full_name,
      defaultBranch: repoMeta.default_branch,
      openIssuesCount: repoMeta.open_issues_count,
      stargazersCount: repoMeta.stargazers_count,
      branches: branchesRaw.map((b) => b.name),
      issues,
      pullRequests,
      failedWorkflowRuns,
      latestCommitSha: commitsRaw[0]?.sha ?? null,
      authenticated: Boolean(this.config.githubToken)
    };
  }

  async findExistingPullRequest(
    owner: string,
    repo: string,
    headBranch: string,
    baseBranch: string
  ): Promise<{ number: number; url: string; state: string } | null> {
    this.assertAuthorizedRepo(owner, repo);
    const list = await this.request<Array<{ number: number; html_url: string; state: string }>>(
      `/repos/${owner}/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${headBranch}`)}&base=${encodeURIComponent(baseBranch)}`
    );
    const first = list[0];
    if (!first) return null;
    return { number: first.number, url: first.html_url, state: first.state };
  }

  async createPullRequest(input: {
    owner: string;
    repo: string;
    title: string;
    body: string;
    head: string;
    base: string;
    draft?: boolean;
  }): Promise<{ number: number; url: string; state: string; deduplicated: boolean }> {
    this.assertAuthorizedRepo(input.owner, input.repo);
    if (!this.config.githubToken) {
      throw new GitHubClientError(401, "GITHUB_TOKEN is required to create pull requests on GitHub.");
    }
    if (input.head === input.base || input.head === "main" || input.head === "master") {
      throw new GitHubClientError(400, "Refusing to open a pull request directly from main/master.");
    }

    const existing = await this.findExistingPullRequest(
      input.owner,
      input.repo,
      input.head,
      input.base
    );
    if (existing) {
      return { ...existing, deduplicated: true };
    }

    const created = await this.request<{ number: number; html_url: string; state: string }>(
      `/repos/${input.owner}/${input.repo}/pulls`,
      {
        method: "POST",
        body: JSON.stringify({
          title: input.title,
          body: input.body,
          head: input.head,
          base: input.base,
          draft: input.draft ?? false
        })
      }
    );

    return {
      number: created.number,
      url: created.html_url,
      state: created.state,
      deduplicated: false
    };
  }
}
