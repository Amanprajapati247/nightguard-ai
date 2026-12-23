import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  PostgresWorkflowRunStore,
  SqliteMemoryStore,
  SqliteOmegaDurableTaskJournalStore,
  SqliteWorkflowRunStore,
  createWorkflowCheckpointer,
  type OmegaDurableTaskJournalStore,
  type WorkflowCheckpointer,
  type WorkflowRunStore
} from "@future-agi/omega-core";
import type { DbClient } from "./database.js";
import type { AppConfig } from "../config/env.js";

export interface OmegaDurableInfrastructure {
  readonly workflowRunStore: WorkflowRunStore;
  readonly checkpointer: WorkflowCheckpointer;
  readonly taskJournal: OmegaDurableTaskJournalStore;
  readonly memoryStore: SqliteMemoryStore;
  close(): Promise<void>;
}

export async function createOmegaInfrastructure(
  db: DbClient,
  config: AppConfig
): Promise<OmegaDurableInfrastructure> {
  mkdirSync(config.omegaStateDir, { recursive: true });

  const omegaDbPath = path.join(config.omegaStateDir, "omega-runtime.db");
  const memoryDbPath = path.join(config.omegaStateDir, "omega-memory.db");
  process.env.OMEGA_TOOL_JOURNAL_DIR ??= path.join(config.omegaStateDir, "tool-journal");
  mkdirSync(process.env.OMEGA_TOOL_JOURNAL_DIR, { recursive: true });

  let workflowRunStore: WorkflowRunStore;
  let sqliteWorkflowStore: SqliteWorkflowRunStore | undefined;
  if (db.dialect === "postgres" && db.getRawPgPool) {
    const pool = db.getRawPgPool();
    workflowRunStore = new PostgresWorkflowRunStore({
      client: pool,
      connect: async () => pool.connect(),
      table: "omega_workflow_runs",
      createTable: true
    });
  } else {
    sqliteWorkflowStore = await SqliteWorkflowRunStore.open(omegaDbPath, {
      timeoutMs: 5_000
    });
    workflowRunStore = sqliteWorkflowStore;
  }

  const checkpointer = createWorkflowCheckpointer({
    store: workflowRunStore,
    durability: "sync",
    maxCheckpoints: 50
  });

  const taskJournal = await SqliteOmegaDurableTaskJournalStore.open(omegaDbPath, {
    timeoutMs: 5_000
  });

  const memoryStore = await SqliteMemoryStore.open(memoryDbPath);

  return {
    workflowRunStore,
    checkpointer,
    taskJournal,
    memoryStore,
    async close() {
      sqliteWorkflowStore?.close();
      taskJournal.close();
      memoryStore.close();
    }
  };
}
