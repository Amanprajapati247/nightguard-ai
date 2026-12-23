import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, resolveFixedGitExecutable } from "../config/env.js";
import { bootstrapRuntime } from "../server.js";

const THIS_FILE = fileURLToPath(import.meta.url);

function runGit(args: string[], cwd: string): void {
  execFileSync(resolveFixedGitExecutable(), args, { cwd, stdio: "pipe" });
}

async function setupFixtureGitRepo(repoDir: string): Promise<void> {
  await mkdir(repoDir, { recursive: true });
  runGit(["init", "-b", "main"], repoDir);
  await writeFile(
    path.join(repoDir, "package.json"),
    JSON.stringify(
      {
        name: "nightguard-crash-fixture",
        version: "1.0.0",
        type: "module",
        scripts: {
          test: "node --test"
        }
      },
      null,
      2
    ),
    "utf8"
  );
  await writeFile(
    path.join(repoDir, "math.js"),
    "export function add(a, b) {\n  return a - b; // bug\n}\nexport function mul(a, b) {\n  return a + b; // bug\n}\n",
    "utf8"
  );
  await writeFile(
    path.join(repoDir, "math.test.js"),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add, mul } from './math.js';\n\ntest('add works', () => assert.equal(add(2, 3), 5));\ntest('mul works', () => assert.equal(mul(3, 4), 12));\n",
    "utf8"
  );
  runGit(["add", "-A"], repoDir);
  runGit(["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "init buggy fixture"], repoDir);
}

async function runPhase1Worker(baseDir: string): Promise<void> {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    STORAGE_DRIVER: "sqlite",
    SQLITE_PATH: path.join(baseDir, "state.db"),
    OMEGA_STATE_DIR: path.join(baseDir, "omega"),
    WORKTREE_ROOT: path.join(baseDir, "worktrees"),
    RUNS_DIR: path.join(baseDir, "runs"),
    REPORTS_DIR: path.join(baseDir, "reports"),
    GEMINI_API_KEY: "",
    GOOGLE_API_KEY: "",
    OPENAI_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENROUTER_API_KEY: "",
    GROQ_API_KEY: "",
    DEEPSEEK_API_KEY: "",
    TIRION_BIN: "nonexistent-tirion-binary-crash-test",
    MAX_TASK_RETRIES: "2"
  });
  const runtime = await bootstrapRuntime(config);
  const fixtureRepoPath = path.join(baseDir, "source-repo");
  const counterFile = path.join(baseDir, "step-executions.log");

  const repository = await runtime.repo.createRepository({
    owner: "nightguard-test",
    name: "crash-fixture",
    defaultBranch: "main",
    monitoringEnabled: true,
    autoCreatePr: false,
    pollIntervalSeconds: 60
  });

  const wf = await runtime.repo.createWorkflow({
    id: "wf_pull_the_plug",
    repositoryId: repository.id,
    mode: "single-pass"
  });

  const t1 = await runtime.repo.createTaskIdempotent({
    workflowId: wf.id,
    repositoryId: repository.id,
    idempotencyKey: "crash-test-task-1",
    title: "Fix add() subtraction bug",
    priority: 90
  });
  const t2 = await runtime.repo.createTaskIdempotent({
    workflowId: wf.id,
    repositoryId: repository.id,
    idempotencyKey: "crash-test-task-2",
    title: "Fix mul() addition bug",
    priority: 80
  });

  // Complete Task 1 cleanly
  await runtime.orchestrator.executeTaskDurably(wf.id, repository, t1.task, {
    localMirrorSource: fixtureRepoPath,
    customCodingStep: async ({ worktreePath }) => {
      await writeFile(counterFile, "task1_code\n", { flag: "a" });
      const content = await readFile(path.join(worktreePath, "math.js"), "utf8");
      await writeFile(path.join(worktreePath, "math.js"), content.replace("return a - b; // bug", "return a + b;"), "utf8");
      await writeFile(
        path.join(worktreePath, "math.test.js"),
        "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './math.js';\ntest('add works', () => assert.equal(add(2, 3), 5));\n",
        "utf8"
      );
      const diff = await runtime.worktrees.inspectDiff(worktreePath, "main");
      const sha = await runtime.worktrees.commitWorktreeChanges(worktreePath, "fix: add()");
      return {
        sessionId: "sess_phase1_t1",
        diffText: diff.diffText,
        filesChanged: diff.filesChanged,
        linesAdded: diff.linesAdded,
        linesDeleted: diff.linesDeleted,
        commitSha: sha,
        summary: "Fixed add()"
      };
    }
  });

  // Mark Task 1 explicitly COMPLETED (simulating approved low-risk fix) so phase 2 must NOT repeat it
  const latestT1 = (await runtime.repo.getTask(t1.task.id))!;
  if (latestT1.state === "FAILED") {
    throw new Error(`Phase 1 Task 1 failed unexpectedly: ${latestT1.errorMessage}`);
  }
  if (latestT1.state === "AWAITING_APPROVAL") {
    await runtime.repo.transitionTaskState(t1.task.id, "COMPLETED", { currentStep: "APPROVED_DONE" });
  }

  // Start Task 2 and signal parent at start of ROOT_CAUSE_ANALYSIS (after PREPARE_WORKTREE and BASELINE_TESTS commit cleanly) to trigger SIGKILL
  await runtime.orchestrator.executeTaskDurably(wf.id, repository, t2.task, {
    localMirrorSource: fixtureRepoPath,
    observer: {
      onBeforeStep: async (stepName) => {
        if (stepName === "ROOT_CAUSE_ANALYSIS") {
          console.log("READY_FOR_CRASH");
          // Hold process open waiting for parent SIGKILL
          await new Promise(() => undefined);
        }
      },
      onAfterStep: async (stepName) => {
        await writeFile(counterFile, `task2_${stepName}\n`, { flag: "a" });
      }
    }
  });
}

async function runPhase2Recovery(baseDir: string): Promise<void> {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    STORAGE_DRIVER: "sqlite",
    SQLITE_PATH: path.join(baseDir, "state.db"),
    OMEGA_STATE_DIR: path.join(baseDir, "omega"),
    WORKTREE_ROOT: path.join(baseDir, "worktrees"),
    RUNS_DIR: path.join(baseDir, "runs"),
    REPORTS_DIR: path.join(baseDir, "reports"),
    GEMINI_API_KEY: "",
    GOOGLE_API_KEY: "",
    OPENAI_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENROUTER_API_KEY: "",
    GROQ_API_KEY: "",
    DEEPSEEK_API_KEY: "",
    TIRION_BIN: "nonexistent-tirion-binary-crash-test",
    MAX_TASK_RETRIES: "2"
  });
  const runtime = await bootstrapRuntime(config);
  const fixtureRepoPath = path.join(baseDir, "source-repo");
  const counterFile = path.join(baseDir, "step-executions.log");

  try {
    const recoverable = await runtime.repo.findRecoverableTasks();
    if (recoverable.length !== 1 || recoverable[0]?.idempotencyKey !== "crash-test-task-2") {
      throw new Error(`Expected exactly crash-test-task-2 recoverable, got: ${JSON.stringify(recoverable.map((t) => t.idempotencyKey))}`);
    }

    const repository = (await runtime.repo.getRepository(recoverable[0]!.repositoryId))!;
    const resumedTask = await runtime.orchestrator.executeTaskDurably(
      recoverable[0]!.workflowId,
      repository,
      recoverable[0]!,
      {
        localMirrorSource: fixtureRepoPath,
        observer: {
          onAfterStep: async (stepName) => {
            await writeFile(counterFile, `phase2_task2_${stepName}\n`, { flag: "a" });
          }
        },
        customCodingStep: async ({ worktreePath }) => {
          await writeFile(counterFile, "phase2_task2_code\n", { flag: "a" });
          await writeFile(
            path.join(worktreePath, "math.js"),
            "export function add(a, b) {\n  return a + b;\n}\nexport function mul(a, b) {\n  return a * b;\n}\n",
            "utf8"
          );
          await writeFile(
            path.join(worktreePath, "math.test.js"),
            "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add, mul } from './math.js';\ntest('add works', () => assert.equal(add(2, 3), 5));\ntest('mul works', () => assert.equal(mul(3, 4), 12));\n",
            "utf8"
          );
          const diff = await runtime.worktrees.inspectDiff(worktreePath, "main");
          const sha = await runtime.worktrees.commitWorktreeChanges(worktreePath, "fix: mul()");
          return {
            sessionId: "sess_phase2_t2",
            diffText: diff.diffText,
            filesChanged: diff.filesChanged,
            linesAdded: diff.linesAdded,
            linesDeleted: diff.linesDeleted,
            commitSha: sha,
            summary: "Fixed add() and mul()"
          };
        }
      }
    );

    const allTasks = await runtime.repo.listTasks({ workflowId: "wf_pull_the_plug" });
    const execLog = await readFile(counterFile, "utf8");
    const lines = execLog.trim().split(/\r?\n/);

    const t1Executions = lines.filter((l) => l === "task1_code").length;
    const t2PreWorktreeReplayed = !lines.includes("phase2_task2_PREPARE_WORKTREE");
    const t2BaselineReplayed = !lines.includes("phase2_task2_BASELINE_TESTS");
    const t2Checkpoints = await runtime.repo.listTaskCheckpoints(resumedTask.id);
    const logs = await runtime.repo.listExecutionLogs("wf_pull_the_plug", 100);
    const recoveryLogFound = logs.some((l) => String(l.event_type) === "task.recovered_from_checkpoint");

    if (t1Executions !== 1) throw new Error(`Task 1 executed ${t1Executions} times instead of 1!`);
    if (!t2PreWorktreeReplayed || !t2BaselineReplayed) {
      throw new Error(`Expected Task 2 completed steps to replay from Omega journal! Log:\n${execLog}`);
    }
    if (resumedTask.state !== "AWAITING_APPROVAL" && resumedTask.state !== "COMPLETED") {
      throw new Error(`Expected Task 2 finished state, got ${resumedTask.state}`);
    }
    if (!recoveryLogFound) {
      throw new Error("Missing task.recovered_from_checkpoint audit log entry!");
    }

    console.log(
      JSON.stringify(
        {
          pullThePlugTest: "PASSED",
          tasks: allTasks.map((t) => ({ id: t.id, key: t.idempotencyKey, state: t.state, step: t.currentStep })),
          task1ExecutionCount: t1Executions,
          task2CompletedStepsReplayedWithoutRerun: {
            prepareWorktree: t2PreWorktreeReplayed,
            baselineTests: t2BaselineReplayed
          },
          task2CheckpointsCount: t2Checkpoints.length,
          recoveryAuditLogged: recoveryLogFound
        },
        null,
        2
      )
    );
  } finally {
    runtime.tirion.dispose();
    await runtime.omegaInfra.close();
    await runtime.db.close();
  }
}

async function runCoordinator(): Promise<void> {
  const baseDir = await mkdtemp(path.join(os.tmpdir(), "nightguard-crash-proof-"));
  const repoDir = path.join(baseDir, "source-repo");
  await setupFixtureGitRepo(repoDir);

  const tsxCli = path.resolve(
    path.dirname(THIS_FILE),
    "../../../../node_modules/tsx/dist/cli.mjs"
  );

  try {
    // Spawn Phase 1 child process and kill it with SIGKILL mid-task
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [tsxCli, THIS_FILE, "--phase1", baseDir], {
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        env: {
          ...process.env,
          NODE_ENV: "test",
          GEMINI_API_KEY: "",
          GOOGLE_API_KEY: "",
          OPENAI_API_KEY: "",
          ANTHROPIC_API_KEY: "",
          OPENROUTER_API_KEY: "",
          GROQ_API_KEY: "",
          DEEPSEEK_API_KEY: ""
        }
      });
      let output = "";
      let killed = false;
      child.stdout.on("data", (d: Buffer) => {
        output += d.toString("utf8");
        if (!killed && output.includes("READY_FOR_CRASH")) {
          killed = true;
          child.kill("SIGKILL");
        }
      });
      child.stderr.on("data", (d: Buffer) => {
        output += d.toString("utf8");
      });
      child.on("close", () => {
        if (!killed) {
          reject(new Error(`Phase 1 exited before READY_FOR_CRASH:\n${output}`));
        } else {
          resolve();
        }
      });
      child.on("error", reject);
    });

    // Spawn Phase 2 recovery process
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [tsxCli, THIS_FILE, "--phase2", baseDir], {
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        env: {
          ...process.env,
          NODE_ENV: "test",
          GEMINI_API_KEY: "",
          GOOGLE_API_KEY: "",
          OPENAI_API_KEY: "",
          ANTHROPIC_API_KEY: "",
          OPENROUTER_API_KEY: "",
          GROQ_API_KEY: "",
          DEEPSEEK_API_KEY: ""
        }
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d: Buffer) => {
        stdout += d.toString("utf8");
      });
      child.stderr.on("data", (d: Buffer) => {
        stderr += d.toString("utf8");
      });
      child.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(`Phase 2 failed (code ${code}):\n${stdout}\n${stderr}`));
        } else {
          process.stdout.write(stdout);
          resolve();
        }
      });
      child.on("error", reject);
    });
  } finally {
    if (existsSync(baseDir)) {
      await rm(baseDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

const flag = process.argv[2];
const argDir = process.argv[3];

if (flag === "--phase1" && argDir) {
  runPhase1Worker(argDir).catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else if (flag === "--phase2" && argDir) {
  runPhase2Recovery(argDir).catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  runCoordinator().catch((e) => {
    console.error("Pull-the-plug test failed:", e);
    process.exit(1);
  });
}
