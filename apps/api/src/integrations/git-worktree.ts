import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { resolveFixedGitExecutable, type AppConfig } from "../config/env.js";

export interface DiffSummary {
  readonly diffText: string;
  readonly filesChanged: readonly string[];
  readonly linesAdded: number;
  readonly linesDeleted: number;
}

export class GitWorktreeManager {
  constructor(private readonly config: AppConfig) {}

  private runGit(args: readonly string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0"
      };
      const child = spawn(resolveFixedGitExecutable(), [...args], { cwd, env, shell: false });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", reject);
      child.on("close", (code) => {
        resolve({ code: code ?? 1, stdout, stderr });
      });
    });
  }

  private sanitizeSegment(input: string): string {
    return input.replace(/[^A-Za-z0-9._-]/g, "-");
  }

  private buildAuthenticatedCloneUrl(owner: string, repo: string): string {
    if (this.config.githubToken) {
      return `https://x-access-token:${encodeURIComponent(this.config.githubToken)}@github.com/${owner}/${repo}.git`;
    }
    return `https://github.com/${owner}/${repo}.git`;
  }

  async ensureRepoMirror(owner: string, repo: string, defaultBranch: string, localSourcePath?: string): Promise<string> {
    const mirrorsDir = path.join(this.config.worktreeRoot, "mirrors");
    await mkdir(mirrorsDir, { recursive: true });
    const mirrorPath = path.join(mirrorsDir, `${this.sanitizeSegment(owner)}__${this.sanitizeSegment(repo)}`);

    const sourceUrl = localSourcePath || this.buildAuthenticatedCloneUrl(owner, repo);

    if (!existsSync(path.join(mirrorPath, ".git"))) {
      const cloned = await this.runGit(["clone", "--branch", defaultBranch, sourceUrl, mirrorPath], mirrorsDir);
      if (cloned.code !== 0) {
        // fallback clone default branch if explicit branch failed
        const fallback = await this.runGit(["clone", sourceUrl, mirrorPath], mirrorsDir);
        if (fallback.code !== 0) {
          throw new Error(`Failed to clone ${owner}/${repo}: ${fallback.stderr.trim()}`);
        }
      }
      return mirrorPath;
    }

    await this.runGit(["fetch", "--all", "--prune"], mirrorPath);
    await this.runGit(["checkout", defaultBranch], mirrorPath);
    await this.runGit(["reset", "--hard", `origin/${defaultBranch}`], mirrorPath);
    return mirrorPath;
  }

  async createIsolatedWorktree(
    mirrorPath: string,
    branchName: string,
    baseBranch: string
  ): Promise<string> {
    if (branchName === "main" || branchName === "master" || branchName === baseBranch) {
      throw new Error(`Refusing to create worktree on protected branch '${branchName}'.`);
    }
    const wtBaseDir = path.join(this.config.worktreeRoot, "sandboxes");
    await mkdir(wtBaseDir, { recursive: true });
    const worktreePath = path.join(wtBaseDir, this.sanitizeSegment(branchName));

    if (existsSync(worktreePath)) {
      await this.runGit(["worktree", "remove", "--force", worktreePath], mirrorPath);
      await rm(worktreePath, { recursive: true, force: true }).catch(() => undefined);
    }

    const branchExists = await this.runGit(["rev-parse", "--verify", branchName], mirrorPath);
    const args =
      branchExists.code === 0
        ? ["worktree", "add", worktreePath, branchName]
        : ["worktree", "add", "-b", branchName, worktreePath, baseBranch];

    const created = await this.runGit(args, mirrorPath);
    if (created.code !== 0) {
      throw new Error(`git worktree add failed: ${created.stderr.trim()}`);
    }
    return worktreePath;
  }

  async inspectDiff(worktreePath: string, baseBranch = "HEAD"): Promise<DiffSummary> {
    await this.runGit(["add", "-N", "."], worktreePath);
    const diffRes = await this.runGit(["diff", baseBranch], worktreePath);
    const numStatRes = await this.runGit(["diff", "--numstat", baseBranch], worktreePath);

    const filesChanged: string[] = [];
    let linesAdded = 0;
    let linesDeleted = 0;

    for (const line of numStatRes.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\t+/);
      if (parts.length >= 3) {
        const added = Number.parseInt(parts[0]!, 10);
        const deleted = Number.parseInt(parts[1]!, 10);
        if (Number.isFinite(added)) linesAdded += added;
        if (Number.isFinite(deleted)) linesDeleted += deleted;
        filesChanged.push(parts[2]!);
      }
    }

    return {
      diffText: diffRes.stdout,
      filesChanged,
      linesAdded,
      linesDeleted
    };
  }

  async commitWorktreeChanges(worktreePath: string, message: string): Promise<string | null> {
    const status = await this.runGit(["status", "--porcelain"], worktreePath);
    if (!status.stdout.trim()) return null;

    await this.runGit(["add", "-A"], worktreePath);
    const commit = await this.runGit(
      ["-c", "user.name=NightGuard AI", "-c", "user.email=nightguard-bot@users.noreply.github.com", "commit", "-m", message],
      worktreePath
    );
    if (commit.code !== 0) {
      throw new Error(`git commit failed: ${commit.stderr.trim()}`);
    }
    const shaRes = await this.runGit(["rev-parse", "HEAD"], worktreePath);
    return shaRes.stdout.trim() || null;
  }

  async pushBranch(worktreePath: string, branchName: string): Promise<void> {
    if (branchName === "main" || branchName === "master") {
      throw new Error("Refusing to push directly to main/master.");
    }
    const pushed = await this.runGit(["push", "-u", "origin", branchName], worktreePath);
    if (pushed.code !== 0) {
      throw new Error(`git push failed: ${pushed.stderr.trim()}`);
    }
  }
}
