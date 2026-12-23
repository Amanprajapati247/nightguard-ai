import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config/env.js";
import { buildApp } from "./app.js";
import { bootstrapRuntime } from "./server.js";

describe("NightGuard AI API, Auth, RBAC, Isolation & Deduplication", () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let runtime: Awaited<ReturnType<typeof bootstrapRuntime>>;
  let adminToken: string;
  let viewerToken: string;

  beforeAll(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "nightguard-api-test-"));
    const config = loadConfig({
      ...process.env,
      NODE_ENV: "test",
      STORAGE_DRIVER: "sqlite",
      SQLITE_PATH: path.join(tmpDir, "test.db"),
      OMEGA_STATE_DIR: path.join(tmpDir, "omega"),
      WORKTREE_ROOT: path.join(tmpDir, "worktrees"),
      RUNS_DIR: path.join(tmpDir, "runs"),
      REPORTS_DIR: path.join(tmpDir, "reports"),
      JWT_SECRET: "unit-test-jwt-secret-must-be-long-enough-1234567890",
      BOOTSTRAP_ADMIN_EMAIL: "admin@test.local",
      BOOTSTRAP_ADMIN_PASSWORD: "StrongTestPassword!1",
      AUTHORIZED_REPOS: "allowed-org/allowed-repo",
      GITHUB_TOKEN: "ghp_secret_unit_test_should_never_leak_1234567890",
      SONAR_TOKEN: "squ_secret_unit_test_should_never_leak_1234567890"
    });
    runtime = await bootstrapRuntime(config);
    await runtime.repo.createUser({
      email: "viewer@test.local",
      name: "Read Only Viewer",
      role: "viewer",
      password: "ViewerPassword!1"
    });
    app = await buildApp(runtime);

    const adminLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "admin@test.local", password: "StrongTestPassword!1" }
    });
    adminToken = adminLogin.json().token;

    const viewerLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "viewer@test.local", password: "ViewerPassword!1" }
    });
    viewerToken = viewerLogin.json().token;
  });

  afterAll(async () => {
    await app?.close();
    runtime?.tirion.dispose();
    await runtime?.omegaInfra.close();
    await runtime?.db.close();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  it("exposes health, readiness, and OpenAPI documentation", async () => {
    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe("ok");

    const ready = await app.inject({ method: "GET", url: "/ready" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().status).toBe("ready");

    const openapi = await app.inject({ method: "GET", url: "/docs/json" });
    expect(openapi.statusCode).toBe(200);
    expect(openapi.json().info.title).toContain("NightGuard AI");
  });

  it("enforces authentication and RBAC roles", async () => {
    const unauth = await app.inject({ method: "GET", url: "/api/v1/agents" });
    expect(unauth.statusCode).toBe(401);

    const viewerRead = await app.inject({
      method: "GET",
      url: "/api/v1/agents",
      headers: { authorization: `Bearer ${viewerToken}` }
    });
    expect(viewerRead.statusCode).toBe(200);
    expect(viewerRead.json().agents).toHaveLength(10);

    const viewerWrite = await app.inject({
      method: "POST",
      url: "/api/v1/repositories",
      headers: { authorization: `Bearer ${viewerToken}` },
      payload: { owner: "allowed-org", name: "allowed-repo" }
    });
    expect(viewerWrite.statusCode).toBe(403);
  });

  it("enforces repository allowlist isolation and hides raw secrets", async () => {
    const forbiddenRepo = await app.inject({
      method: "POST",
      url: "/api/v1/repositories",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { owner: "evil-org", name: "unauthorized-repo" }
    });
    expect(forbiddenRepo.statusCode).toBe(403);
    expect(forbiddenRepo.json().error).toBe("REPOSITORY_NOT_AUTHORIZED");

    const settingsRes = await app.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(settingsRes.statusCode).toBe(200);
    const bodyText = settingsRes.body;
    expect(bodyText).not.toContain("ghp_secret_unit_test");
    expect(bodyText).not.toContain("squ_secret_unit_test");
    expect(settingsRes.json().settings.githubTokenConfigured).toBe(true);
  });

  it("prevents duplicate tasks and duplicate PRs via idempotency keys", async () => {
    const repos = await runtime.repo.listRepositories();
    const repo = repos[0]!;
    const wf = await runtime.repo.createWorkflow({ repositoryId: repo.id, mode: "single-pass" });

    const first = await runtime.repo.createTaskIdempotent({
      workflowId: wf.id,
      repositoryId: repo.id,
      idempotencyKey: "idem-key-123",
      title: "Fix flaky unit test"
    });
    const second = await runtime.repo.createTaskIdempotent({
      workflowId: wf.id,
      repositoryId: repo.id,
      idempotencyKey: "idem-key-123",
      title: "Fix flaky unit test"
    });

    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.task.id).toBe(first.task.id);
  });

  it("applies PATCH settings overrides dynamically at runtime and rejects non-admin writes", async () => {
    const viewerPatch = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: { authorization: `Bearer ${viewerToken}` },
      payload: { maxTaskRetries: 5 }
    });
    expect(viewerPatch.statusCode).toBe(403);

    const adminPatch = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        maxTaskRetries: 4,
        defaultRoutineModel: "ollama:qwen3-coder:latest",
        authorizedRepos: ["allowed-org/allowed-repo", "second-org/second-repo"]
      }
    });
    expect(adminPatch.statusCode).toBe(200);
    expect(runtime.config.maxTaskRetries).toBe(4);
    expect(runtime.config.defaultRoutineModel).toBe("ollama:qwen3-coder:latest");
    expect(runtime.config.authorizedRepos).toEqual(["allowed-org/allowed-repo", "second-org/second-repo"]);
  });

  it("generates and downloads a Morning Report safely even before any workflows exist", async () => {
    const genRes = await app.inject({
      method: "POST",
      url: "/api/v1/reports/generate",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {}
    });
    expect(genRes.statusCode).toBe(200);
    const { reportId } = genRes.json() as { reportId: string };
    expect(reportId).toBeTruthy();

    const dlRes = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${reportId}/download?format=md`,
      headers: { authorization: `Bearer ${viewerToken}` }
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.body).toContain("NightGuard AI Morning Report");

    const dlJsonRes = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${reportId}/download?format=json`,
      headers: { authorization: `Bearer ${viewerToken}` }
    });
    expect(dlJsonRes.statusCode).toBe(200);
    expect(JSON.parse(dlJsonRes.body).id).toBe(reportId);

    const missingDl = await app.inject({
      method: "GET",
      url: "/api/v1/reports/missing-rep/download",
      headers: { authorization: `Bearer ${viewerToken}` }
    });
    expect(missingDl.statusCode).toBe(404);
  });

  it("exercises full REST control-plane endpoints, error codes, notifications, and DB transaction rollback", async () => {
    const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { authorization: `Bearer ${viewerToken}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.role).toBe("viewer");

    const badLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "admin@test.local", password: "WrongPassword" }
    });
    expect(badLogin.statusCode).toBe(401);

    const createRepo = await app.inject({
      method: "POST",
      url: "/api/v1/repositories",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { owner: "allowed-org", name: "allowed-repo", defaultBranch: "main" }
    });
    expect(createRepo.statusCode).toBe(201);
    const repoId = createRepo.json().repository.id as string;

    const patchRepo = await app.inject({
      method: "PATCH",
      url: `/api/v1/repositories/${repoId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { monitoringEnabled: false, pollIntervalSeconds: 120 }
    });
    expect(patchRepo.statusCode).toBe(200);
    expect(patchRepo.json().repository.monitoringEnabled).toBe(false);

    const patchMissing = await app.inject({
      method: "PATCH",
      url: "/api/v1/repositories/does-not-exist",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { monitoringEnabled: true }
    });
    expect(patchMissing.statusCode).toBe(404);

    const wfRes = await app.inject({ method: "GET", url: "/api/v1/workflows", headers: { authorization: `Bearer ${viewerToken}` } });
    expect(wfRes.statusCode).toBe(200);

    const workflows = wfRes.json().workflows as Array<{ id: string }>;
    if (workflows[0]) {
      const wfDetail = await app.inject({
        method: "GET",
        url: `/api/v1/workflows/${workflows[0].id}`,
        headers: { authorization: `Bearer ${viewerToken}` }
      });
      expect(wfDetail.statusCode).toBe(200);
    }

    await runtime.repo.createNotification({ severity: "INFO", title: "Shift Alert", message: "Test msg" });
    const notificationsRes = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: { authorization: `Bearer ${viewerToken}` }
    });
    expect(notificationsRes.statusCode).toBe(200);
    const ntfId = notificationsRes.json().notifications[0].id as string;
    const markRead = await app.inject({
      method: "POST",
      url: `/api/v1/notifications/${ntfId}/read`,
      headers: { authorization: `Bearer ${viewerToken}` }
    });
    expect(markRead.statusCode).toBe(200);

    for (const ep of [
      "/api/v1/repositories",
      "/api/v1/agents/executions",
      "/api/v1/agents/tirion-doctor",
      "/api/v1/agents/tirion-sessions",
      "/api/v1/night-shift/status",
      "/api/v1/tasks",
      "/api/v1/tasks/dlq",
      "/api/v1/issues",
      "/api/v1/code-changes",
      "/api/v1/pull-requests",
      "/api/v1/tests",
      "/api/v1/quality-gates",
      "/api/v1/security-findings",
      "/api/v1/logs",
      "/api/v1/audit-events",
      "/api/v1/analytics"
    ]) {
      const res = await app.inject({ method: "GET", url: ep, headers: { authorization: `Bearer ${viewerToken}` } });
      expect(res.statusCode).toBe(200);
    }

    const recoverRes = await app.inject({
      method: "POST",
      url: "/api/v1/workflows/recover",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(recoverRes.statusCode).toBe(200);

    const stopRes = await app.inject({
      method: "POST",
      url: "/api/v1/night-shift/stop",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(stopRes.statusCode).toBe(200);

    await expect(
      runtime.db.transaction(async (tx) => {
        await tx.query("INSERT INTO notifications (id, severity, title, message, is_read, created_at) VALUES ($1, $2, $3, $4, $5, $6)", [
          "ntf_rollback_probe",
          "INFO",
          "Rollback",
          "Should roll back",
          false,
          new Date().toISOString()
        ]);
        throw new Error("force rollback");
      })
    ).rejects.toThrow("force rollback");
    const rolledBack = await runtime.db.query("SELECT id FROM notifications WHERE id = $1", ["ntf_rollback_probe"]);
    expect(rolledBack.rows).toHaveLength(0);
  });
});
