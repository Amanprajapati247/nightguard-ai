import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import websocket from "@fastify/websocket";
import {
  AppSettingsUpdateSchema,
  CodeChangeApprovalSchema,
  RepositoryCreateSchema,
  WorkflowStartSchema,
  type ApprovalDecision,
  type TaskState
} from "@nightguard/shared";
import { z } from "zod";
import type { AppConfig } from "./config/env.js";
import { applyRuntimeSettings } from "./config/env.js";
import type { DbClient } from "./db/database.js";
import type { OmegaDurableInfrastructure } from "./db/omega-stores.js";
import type { NightGuardRepository } from "./db/repository.js";
import type { GitWorktreeManager } from "./integrations/git-worktree.js";
import type { GitHubService } from "./integrations/github.js";
import type { SonarQubeService } from "./integrations/sonarqube.js";
import type { TirionRunner } from "./integrations/tirion.js";
import type { NightGuardAgentSuite } from "./agents/specialists.js";
import type { NightShiftManager } from "./orchestrator/night-shift-runner.js";
import type { ShiftLogger } from "./orchestrator/omega-workflow.js";
import { requireAuth, signAccessToken, verifyPassword } from "./security/auth.js";

export interface AppDependencies {
  readonly config: AppConfig;
  readonly db: DbClient;
  readonly repo: NightGuardRepository;
  readonly omegaInfra: OmegaDurableInfrastructure;
  readonly github: GitHubService;
  readonly sonar: SonarQubeService;
  readonly tirion: TirionRunner;
  readonly worktrees: GitWorktreeManager;
  readonly agents: NightGuardAgentSuite;
  readonly nightShift: NightShiftManager;
  readonly logger: ShiftLogger;
}

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1)
});

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: deps.config.nodeEnv === "test" ? "silent" : "info",
      redact: ["req.headers.authorization", "body.password"]
    }
  });

  await app.register(cors, {
    origin: deps.config.corsOrigin === "*" ? true : deps.config.corsOrigin.split(",").map((s) => s.trim()),
    credentials: true
  });

  await app.register(rateLimit, {
    max: 300,
    timeWindow: "1 minute"
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "NightGuard AI API",
        description: "Autonomous Self-Healing Software Engineering Platform powered by Future AGI Omega, Sonar Tirion, and SonarQube Cloud",
        version: "1.0.0"
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT"
          }
        }
      }
    }
  });

  await app.register(swaggerUi, {
    routePrefix: "/docs"
  });

  await app.register(websocket);

  // Security headers
  app.addHook("onSend", async (_req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
  });

  app.setErrorHandler((err, _req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    const message = err instanceof Error ? err.message : "Internal server error";
    reply.code(status).send({
      error: status >= 500 ? "INTERNAL_ERROR" : "REQUEST_ERROR",
      message
    });
  });

  // Health & Readiness
  app.get("/health", async () => ({
    status: "ok",
    service: "nightguard-api",
    timestamp: new Date().toISOString()
  }));

  app.get("/ready", async (_req, reply) => {
    try {
      await deps.db.query("SELECT 1");
      return {
        status: "ready",
        storageDriver: deps.db.dialect,
        timestamp: new Date().toISOString()
      };
    } catch (err) {
      return reply.code(503).send({
        status: "not_ready",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  });

  // Auth
  app.post("/api/v1/auth/login", async (request, reply) => {
    const parsed = LoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    }
    const user = await deps.repo.findUserByEmail(parsed.data.email);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return reply.code(401).send({ error: "INVALID_CREDENTIALS", message: "Invalid email or password." });
    }
    const token = await signAccessToken(user, deps.config.jwtSecret);
    await deps.repo.recordAuditEvent({
      actorId: user.id,
      actorRole: user.role,
      action: "auth.login",
      resourceType: "user",
      resourceId: user.id,
      ipAddress: request.ip
    });
    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role
      }
    };
  });

  const authAny = requireAuth(deps.config.jwtSecret);
  const authOperator = requireAuth(deps.config.jwtSecret, ["admin", "operator"]);
  const authAdmin = requireAuth(deps.config.jwtSecret, ["admin"]);

  app.get("/api/v1/auth/me", { preHandler: authAny }, async (request) => ({
    user: request.authUser
  }));

  // Repositories
  app.get("/api/v1/repositories", { preHandler: authAny }, async () => ({
    repositories: await deps.repo.listRepositories()
  }));

  app.post("/api/v1/repositories", { preHandler: authOperator }, async (request, reply) => {
    const parsed = RepositoryCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    }
    try {
      deps.github.assertAuthorizedRepo(parsed.data.owner, parsed.data.name);
    } catch (err) {
      return reply.code(403).send({
        error: "REPOSITORY_NOT_AUTHORIZED",
        message: err instanceof Error ? err.message : String(err)
      });
    }
    const repo = await deps.repo.createRepository(parsed.data);
    await deps.repo.recordAuditEvent({
      actorId: request.authUser?.id,
      actorRole: request.authUser?.role,
      action: "repository.added",
      resourceType: "repository",
      resourceId: repo.id,
      details: { fullName: repo.fullName },
      ipAddress: request.ip
    });
    return reply.code(201).send({ repository: repo });
  });

  app.patch("/api/v1/repositories/:id", { preHandler: authOperator }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as Record<string, unknown>;
    const updated = await deps.repo.updateRepositorySettings(id, {
      ...(typeof body.defaultBranch === "string" ? { defaultBranch: body.defaultBranch } : {}),
      ...(body.sonarProjectKey !== undefined
        ? { sonarProjectKey: body.sonarProjectKey ? String(body.sonarProjectKey) : null }
        : {}),
      ...(body.sonarOrganization !== undefined
        ? { sonarOrganization: body.sonarOrganization ? String(body.sonarOrganization) : null }
        : {}),
      ...(typeof body.monitoringEnabled === "boolean" ? { monitoringEnabled: body.monitoringEnabled } : {}),
      ...(typeof body.autoCreatePr === "boolean" ? { autoCreatePr: body.autoCreatePr } : {}),
      ...(typeof body.pollIntervalSeconds === "number" ? { pollIntervalSeconds: body.pollIntervalSeconds } : {})
    });
    if (!updated) return reply.code(404).send({ error: "NOT_FOUND", message: "Repository not found." });
    return { repository: updated };
  });

  app.post("/api/v1/repositories/:id/poll", { preHandler: authOperator }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const repository = await deps.repo.getRepository(id);
    if (!repository) return reply.code(404).send({ error: "NOT_FOUND", message: "Repository not found." });
    const wf = await deps.repo.createWorkflow({
      repositoryId: repository.id,
      mode: "single-pass"
    });
    const result = await deps.agents.runRepositoryMonitoring(wf.id, repository);
    await deps.repo.updateWorkflow(wf.id, {
      status: "COMPLETED",
      endedAt: new Date().toISOString(),
      summary: { discoveredCount: result.discoveredIssues.length, healthScore: result.healthScore }
    });
    return {
      workflowId: wf.id,
      healthScore: result.healthScore,
      discoveredCount: result.discoveredIssues.length,
      issues: result.discoveredIssues
    };
  });

  app.get("/api/v1/repositories/:id/github-live", { preHandler: authAny }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const repository = await deps.repo.getRepository(id);
    if (!repository) return reply.code(404).send({ error: "NOT_FOUND", message: "Repository not found." });
    const snapshot = await deps.github.inspectRepository(repository.owner, repository.name);
    return { snapshot };
  });

  // Agents
  app.get("/api/v1/agents", { preHandler: authAny }, async () => ({
    agents: await deps.repo.listAgents(),
    heartbeats: await deps.repo.listWorkerHeartbeats()
  }));

  app.get("/api/v1/agents/executions", { preHandler: authAny }, async (request) => {
    const { workflowId, limit } = request.query as { workflowId?: string; limit?: string };
    return {
      executions: await deps.repo.listAgentExecutions(
        workflowId,
        limit ? Math.min(200, Number.parseInt(limit, 10) || 100) : 100
      )
    };
  });

  app.get("/api/v1/agents/tirion-doctor", { preHandler: authAny }, async () => ({
    tirion: await deps.tirion.checkDoctor()
  }));

  app.get("/api/v1/agents/tirion-sessions", { preHandler: authAny }, async () => ({
    sessions: await deps.tirion.listSupervisedSessions(25)
  }));

  // Workflows & Night Shift
  app.get("/api/v1/workflows", { preHandler: authAny }, async () => ({
    workflows: await deps.repo.listWorkflows(50)
  }));

  app.get("/api/v1/workflows/:id", { preHandler: authAny }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const workflow = await deps.repo.getWorkflow(id);
    if (!workflow) return reply.code(404).send({ error: "NOT_FOUND", message: "Workflow not found." });
    const tasks = await deps.repo.listTasks({ workflowId: id });
    const executions = await deps.repo.listAgentExecutions(id, 200);
    return { workflow, tasks, executions };
  });

  app.post("/api/v1/workflows/start", { preHandler: authOperator }, async (request, reply) => {
    const parsed = WorkflowStartSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    }
    const repository = await deps.repo.getRepository(parsed.data.repositoryId);
    if (!repository) return reply.code(404).send({ error: "NOT_FOUND", message: "Repository not found." });

    const wf = await deps.nightShift.startShift({
      repository,
      mode: parsed.data.mode,
      durationSeconds: parsed.data.durationSeconds,
      issueId: parsed.data.issueId
    });
    await deps.repo.recordAuditEvent({
      actorId: request.authUser?.id,
      actorRole: request.authUser?.role,
      action: "workflow.started",
      resourceType: "workflow",
      resourceId: wf.id,
      details: { mode: parsed.data.mode, repository: repository.fullName },
      ipAddress: request.ip
    });
    return reply.code(201).send({ workflow: wf });
  });

  app.post("/api/v1/workflows/recover", { preHandler: authOperator }, async (request) => {
    const res = await deps.nightShift.recoverInterruptedWork();
    await deps.repo.recordAuditEvent({
      actorId: request.authUser?.id,
      actorRole: request.authUser?.role,
      action: "workflow.recovery_triggered",
      resourceType: "system",
      resourceId: "recovery",
      details: res,
      ipAddress: request.ip
    });
    return res;
  });

  app.get("/api/v1/night-shift/status", { preHandler: authAny }, async () => ({
    status: deps.nightShift.getStatus(),
    heartbeats: await deps.repo.listWorkerHeartbeats(),
    deadLetterTasks: await deps.repo.listDeadLetterTasks()
  }));

  app.post("/api/v1/night-shift/stop", { preHandler: authOperator }, async (request) => {
    await deps.nightShift.stopShift(`Stopped by ${request.authUser?.email ?? "operator"}`);
    return { stopped: true, status: deps.nightShift.getStatus() };
  });

  // Tasks & Checkpoints
  app.get("/api/v1/tasks", { preHandler: authAny }, async (request) => {
    const { workflowId, state } = request.query as { workflowId?: string; state?: TaskState };
    return { tasks: await deps.repo.listTasks({ workflowId, state }) };
  });

  app.get("/api/v1/tasks/dlq", { preHandler: authAny }, async () => ({
    deadLetterTasks: await deps.repo.listDeadLetterTasks()
  }));

  app.get("/api/v1/tasks/:id", { preHandler: authAny }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = await deps.repo.getTask(id);
    if (!task) return reply.code(404).send({ error: "NOT_FOUND", message: "Task not found." });
    const [checkpoints, tests, security, qualityGates] = await Promise.all([
      deps.repo.listTaskCheckpoints(id),
      deps.repo.listTestResults(id),
      deps.repo.listSecurityFindings(id),
      deps.repo.listQualityGateResults(undefined, id)
    ]);
    return { task, checkpoints, tests, security, qualityGates };
  });

  // Issues
  app.get("/api/v1/issues", { preHandler: authAny }, async (request) => {
    const { repositoryId } = request.query as { repositoryId?: string };
    return { issues: await deps.repo.listIssues(repositoryId) };
  });

  // Code Changes & Human-in-the-Loop Approvals
  app.get("/api/v1/code-changes", { preHandler: authAny }, async (request) => {
    const { approvalStatus } = request.query as { approvalStatus?: ApprovalDecision };
    return { codeChanges: await deps.repo.listCodeChanges(approvalStatus) };
  });

  app.post("/api/v1/code-changes/:id/decision", { preHandler: authOperator }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = CodeChangeApprovalSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    }
    const existing = await deps.repo.getCodeChange(id);
    if (!existing) return reply.code(404).send({ error: "NOT_FOUND", message: "Code change not found." });

    const updated = await deps.repo.updateCodeChangeApproval(
      id,
      parsed.data.decision,
      request.authUser!.id,
      parsed.data.comment
    );

    const task = await deps.repo.getTask(existing.taskId);
    if (task && task.state === "AWAITING_APPROVAL") {
      if (parsed.data.decision === "APPROVED") {
        await deps.repo.transitionTaskState(task.id, "COMPLETED", { currentStep: "APPROVED_DONE" });
        if (task.issueId) await deps.repo.updateIssueStatus(task.issueId, "RESOLVED");
      } else if (parsed.data.decision === "REJECTED") {
        await deps.repo.transitionTaskState(task.id, "CANCELLED", {
          currentStep: "HUMAN_REJECTED",
          errorMessage: parsed.data.comment ?? "Rejected during human review"
        });
      }
    }

    let createdPr: Awaited<ReturnType<typeof deps.repo.upsertPullRequest>> | null = null;
    if (parsed.data.decision === "APPROVED" && parsed.data.createPr) {
      const repository = await deps.repo.getRepository(existing.repositoryId);
      if (repository && task) {
        if (task.worktreePath && deps.config.githubToken) {
          await deps.worktrees.pushBranch(task.worktreePath, existing.branchName);
          const pr = await deps.github.createPullRequest({
            owner: repository.owner,
            repo: repository.name,
            title: `fix(nightguard): ${task.title}`,
            body: `Approved by ${request.authUser?.email}\n\n${existing.summary}`,
            head: existing.branchName,
            base: repository.defaultBranch,
            draft: false
          });
          createdPr = await deps.repo.upsertPullRequest({
            taskId: task.id,
            repositoryId: repository.id,
            codeChangeId: existing.id,
            idempotencyKey: `pr:${task.idempotencyKey}`,
            prNumber: pr.number,
            title: `fix(nightguard): ${task.title}`,
            body: existing.summary,
            headBranch: existing.branchName,
            baseBranch: repository.defaultBranch,
            status: pr.state,
            url: pr.url
          });
        }
      }
    }

    await deps.repo.recordAuditEvent({
      actorId: request.authUser?.id,
      actorRole: request.authUser?.role,
      action: `code_change.${parsed.data.decision.toLowerCase()}`,
      resourceType: "code_change",
      resourceId: id,
      details: { createPr: Boolean(parsed.data.createPr), prCreated: Boolean(createdPr) },
      ipAddress: request.ip
    });

    return { codeChange: updated, pullRequest: createdPr };
  });

  app.get("/api/v1/pull-requests", { preHandler: authAny }, async () => ({
    pullRequests: await deps.repo.listPullRequests()
  }));

  // Verification Results
  app.get("/api/v1/tests", { preHandler: authAny }, async (request) => {
    const { taskId } = request.query as { taskId?: string };
    return { tests: await deps.repo.listTestResults(taskId) };
  });

  app.get("/api/v1/quality-gates", { preHandler: authAny }, async (request) => {
    const { repositoryId } = request.query as { repositoryId?: string };
    return {
      qualityGates: await deps.repo.listQualityGateResults(repositoryId),
      liveSnapshot: await deps.sonar.fetchProjectQuality().catch(() => null)
    };
  });

  app.get("/api/v1/security-findings", { preHandler: authAny }, async (request) => {
    const { taskId } = request.query as { taskId?: string };
    return { findings: await deps.repo.listSecurityFindings(taskId) };
  });

  // Logs, Notifications, Audits
  app.get("/api/v1/logs", { preHandler: authAny }, async (request) => {
    const { workflowId, limit } = request.query as { workflowId?: string; limit?: string };
    return {
      logs: await deps.repo.listExecutionLogs(
        workflowId,
        limit ? Math.min(500, Number.parseInt(limit, 10) || 150) : 150
      )
    };
  });

  app.get("/api/v1/notifications", { preHandler: authAny }, async () => ({
    notifications: await deps.repo.listNotifications(50)
  }));

  app.post("/api/v1/notifications/:id/read", { preHandler: authAny }, async (request) => {
    const { id } = request.params as { id: string };
    await deps.repo.markNotificationRead(id);
    return { ok: true };
  });

  app.get("/api/v1/audit-events", { preHandler: authAny }, async () => ({
    auditEvents: await deps.repo.listAuditEvents(100)
  }));

  // Morning Reports
  app.get("/api/v1/reports", { preHandler: authAny }, async () => ({
    reports: await deps.repo.listMorningReports()
  }));

  app.post("/api/v1/reports/generate", { preHandler: authOperator }, async (request, reply) => {
    const body = (request.body ?? {}) as { workflowId?: string };
    if (body.workflowId) {
      const wf = await deps.repo.getWorkflow(body.workflowId);
      if (!wf) return reply.code(404).send({ error: "NOT_FOUND", message: "Workflow not found." });
      return await deps.agents.runMorningReport(wf.id);
    }
    const workflows = await deps.repo.listWorkflows(1);
    return await deps.agents.runMorningReport(workflows[0]?.id);
  });

  app.get("/api/v1/reports/:id/download", { preHandler: authAny }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { format } = request.query as { format?: string };
    const report = await deps.repo.getMorningReport(id);
    if (!report) return reply.code(404).send({ error: "NOT_FOUND", message: "Report not found." });

    if (format === "json") {
      reply.header("Content-Type", "application/json; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="${id}.json"`);
      return JSON.stringify(report, null, 2);
    }
    reply.header("Content-Type", "text/markdown; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="${id}.md"`);
    return String(report.markdown_content);
  });

  // Analytics & Settings (never expose raw secret tokens!)
  app.get("/api/v1/analytics", { preHandler: authAny }, async () => ({
    analytics: await deps.repo.getAnalyticsSummary(),
    dailyCost: await deps.repo.getDailyCostSummary()
  }));

  app.get("/api/v1/settings", { preHandler: authAny }, async () => {
    const overrides = await deps.repo.getAllSettings();
    return {
      settings: {
        storageDriver: deps.config.storageDriver,
        githubApiUrl: overrides.githubApiUrl ?? deps.config.githubApiUrl,
        githubTokenConfigured: Boolean(deps.config.githubToken),
        authorizedRepos: overrides.authorizedRepos ?? deps.config.authorizedRepos,
        sonarHostUrl: overrides.sonarHostUrl ?? deps.config.sonarHostUrl,
        sonarTokenConfigured: Boolean(deps.config.sonarToken),
        sonarOrganization: overrides.sonarOrganization ?? deps.config.sonarOrganization,
        sonarProjectKey: overrides.sonarProjectKey ?? deps.config.sonarProjectKey,
        sonarCloudRegion: overrides.sonarCloudRegion ?? deps.config.sonarCloudRegion,
        defaultRoutineModel: overrides.defaultRoutineModel ?? deps.config.defaultRoutineModel,
        defaultReasoningModel: overrides.defaultReasoningModel ?? deps.config.defaultReasoningModel,
        ollamaBaseUrl: overrides.ollamaBaseUrl ?? deps.config.ollamaBaseUrl,
        nightShiftDurationSeconds: overrides.nightShiftDurationSeconds ?? deps.config.nightShiftDurationSeconds,
        nightShiftPollIntervalSeconds: overrides.nightShiftPollIntervalSeconds ?? deps.config.nightShiftPollIntervalSeconds,
        maxDailyCostUsd: overrides.maxDailyCostUsd ?? deps.config.maxDailyCostUsd,
        maxTaskCostUsd: overrides.maxTaskCostUsd ?? deps.config.maxTaskCostUsd,
        maxTaskRetries: overrides.maxTaskRetries ?? deps.config.maxTaskRetries,
        autoCreatePr: overrides.autoCreatePr ?? deps.config.autoCreatePr,
        requireApprovalRiskThreshold: overrides.requireApprovalRiskThreshold ?? deps.config.requireApprovalRiskThreshold,
        slackWebhookConfigured: Boolean(overrides.slackWebhookUrl || deps.config.slackWebhookUrl),
        discordWebhookConfigured: Boolean(overrides.discordWebhookUrl || deps.config.discordWebhookUrl),
        reportEmailTo: overrides.reportEmailTo ?? deps.config.reportEmailTo
      }
    };
  });

  app.patch("/api/v1/settings", { preHandler: authAdmin }, async (request, reply) => {
    const parsed = AppSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    }
    for (const [key, value] of Object.entries(parsed.data)) {
      if (value !== undefined) {
        await deps.repo.saveSetting(key, value);
      }
    }
    applyRuntimeSettings(deps.config, parsed.data as Record<string, unknown>);
    await deps.repo.recordAuditEvent({
      actorId: request.authUser?.id,
      actorRole: request.authUser?.role,
      action: "settings.updated",
      resourceType: "settings",
      resourceId: "global",
      details: { keys: Object.keys(parsed.data) },
      ipAddress: request.ip
    });
    return { updated: true };
  });

  // Real-time WebSocket stream
  app.get("/api/v1/events/ws", { websocket: true, preHandler: authAny }, (socket) => {
    socket.send(
      JSON.stringify({
        id: "ws_connected",
        timestamp: new Date().toISOString(),
        type: "night_shift.tick",
        message: "Connected to NightGuard AI live telemetry stream",
        payload: deps.nightShift.getStatus()
      })
    );
    const unsub = deps.logger.subscribe((event) => {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(event));
      }
    });
    socket.on("close", unsub);
  });

  // Server-Sent Events fallback stream
  app.get("/api/v1/events/stream", { preHandler: authAny }, (request, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive"
    });
    const send = (payload: unknown) => {
      reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    send({
      id: "sse_connected",
      timestamp: new Date().toISOString(),
      type: "night_shift.tick",
      message: "SSE stream established",
      payload: deps.nightShift.getStatus()
    });
    const unsub = deps.logger.subscribe(send);
    request.raw.on("close", unsub);
  });

  return app;
}
