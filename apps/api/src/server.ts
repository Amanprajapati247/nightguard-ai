import { applyRuntimeSettings, loadConfig, type AppConfig } from "./config/env.js";
import { createDatabase } from "./db/database.js";
import { runMigrations } from "./db/migrations.js";
import { createOmegaInfrastructure } from "./db/omega-stores.js";
import { NightGuardRepository } from "./db/repository.js";
import { GitWorktreeManager } from "./integrations/git-worktree.js";
import { GitHubService } from "./integrations/github.js";
import { OmegaLlmRouter } from "./integrations/llm-router.js";
import { NotificationDispatcher } from "./integrations/notifications.js";
import { SonarQubeService } from "./integrations/sonarqube.js";
import { TirionRunner } from "./integrations/tirion.js";
import { NightGuardAgentSuite } from "./agents/specialists.js";
import { NightShiftManager } from "./orchestrator/night-shift-runner.js";
import { DurableRemediationOrchestrator, ShiftLogger } from "./orchestrator/omega-workflow.js";
import { buildApp } from "./app.js";

export async function bootstrapRuntime(configOverride?: AppConfig) {
  const config = configOverride ?? loadConfig();
  const db = await createDatabase(config);
  await runMigrations(db);

  const repo = new NightGuardRepository(db, config);
  await repo.seedDefaults();
  applyRuntimeSettings(config, await repo.getAllSettings());

  const omegaInfra = await createOmegaInfrastructure(db, config);
  const github = new GitHubService(config);
  const sonar = new SonarQubeService(config);
  const tirion = new TirionRunner(config);
  const worktrees = new GitWorktreeManager(config);
  const llm = new OmegaLlmRouter(config, repo);
  const notifications = new NotificationDispatcher(config);
  const logger = new ShiftLogger(repo, config);

  const agents = new NightGuardAgentSuite(
    config,
    repo,
    omegaInfra.memoryStore,
    github,
    sonar,
    tirion,
    worktrees,
    llm,
    notifications,
    logger
  );

  const orchestrator = new DurableRemediationOrchestrator(
    config,
    repo,
    omegaInfra,
    agents,
    worktrees,
    logger
  );

  const nightShift = new NightShiftManager(config, repo, agents, orchestrator, logger);

  return {
    config,
    db,
    repo,
    omegaInfra,
    github,
    sonar,
    tirion,
    worktrees,
    llm,
    notifications,
    logger,
    agents,
    orchestrator,
    nightShift
  };
}

async function main() {
  const runtime = await bootstrapRuntime();
  const app = await buildApp(runtime);

  // Resume any unfinished work left from a prior process crash without duplicating completed tasks
  void runtime.nightShift.recoverInterruptedWork().catch((err) => {
    app.log.error({ err }, "Startup recovery failed");
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Graceful shutdown initiated");
    await runtime.nightShift.stopShift(`Process received ${signal}`);
    await app.close();
    runtime.tirion.dispose();
    await runtime.omegaInfra.close();
    await runtime.db.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({
    host: runtime.config.apiHost,
    port: runtime.config.apiPort
  });
  app.log.info(`NightGuard AI API listening on http://${runtime.config.apiHost}:${runtime.config.apiPort}`);
}

const isEntrypoint = process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js");
if (isEntrypoint) {
  main().catch((err) => {
    console.error("Fatal API startup error:", err);
    process.exit(1);
  });
}
