import path from "node:path";
import { loadConfig } from "../config/env.js";
import { bootstrapRuntime } from "../server.js";

function parseArgs(argv: readonly string[]) {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const curr = argv[i]!;
    if (curr.startsWith("--")) {
      const key = curr.slice(2);
      const val = argv[i + 1];
      if (val && !val.startsWith("--")) {
        args[key] = val;
        i += 1;
      } else {
        args[key] = "true";
      }
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const runtime = await bootstrapRuntime(config);

  const durationSeconds = args.duration
    ? Number.parseInt(args.duration, 10)
    : config.nightShiftDurationSeconds;
  const mode = args.mode === "single-pass" ? "single-pass" : "night-shift";
  const repoFullName = args.repo || config.authorizedRepos[0];
  const localMirrorSource = args["local-repo"] ? path.resolve(process.cwd(), args["local-repo"]) : undefined;
  const explicitTaskTitle = args.task?.trim();

  if (!repoFullName) {
    throw new Error("Specify --repo owner/name or set AUTHORIZED_REPOS in .env before starting Night Shift.");
  }

  const [owner, name] = repoFullName.split("/");
  if (!owner || !name) {
    throw new Error(`Invalid repo format '${repoFullName}'. Expected owner/name.`);
  }

  const repository = await runtime.repo.createRepository({
    owner,
    name,
    defaultBranch: args.branch || "main",
    sonarProjectKey: config.sonarProjectKey || undefined,
    sonarOrganization: config.sonarOrganization || undefined,
    monitoringEnabled: true,
    autoCreatePr: config.autoCreatePr,
    pollIntervalSeconds: config.nightShiftPollIntervalSeconds
  });

  let issueId: string | undefined;
  if (explicitTaskTitle) {
    const triaged = await runtime.agents.runIssueTriage(undefined, repository, {
      externalId: `cli-${Date.now()}`,
      source: "cli",
      title: explicitTaskTitle,
      description: `Triggered via CLI on ${repository.fullName}${localMirrorSource ? ` (local mirror: ${localMirrorSource})` : ""}`
    }).catch(() => null);
    issueId = triaged?.id;
  }

  console.log(
    JSON.stringify({
      event: "night_shift.cli_start",
      repository: repository.fullName,
      mode,
      durationSeconds,
      localMirrorSource: localMirrorSource ?? null,
      runsDir: config.runsDir,
      timestamp: new Date().toISOString()
    })
  );

  await runtime.nightShift.recoverInterruptedWork();

  const wf = await runtime.nightShift.startShift({
    repository,
    mode,
    durationSeconds,
    issueId,
    localMirrorSource
  });

  const handleSignal = async (signal: string) => {
    console.log(JSON.stringify({ event: "night_shift.signal", signal, workflowId: wf.id }));
    await runtime.nightShift.stopShift(`CLI signal ${signal}`);
    runtime.tirion.dispose();
    await runtime.omegaInfra.close();
    await runtime.db.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void handleSignal("SIGINT"));
  process.on("SIGTERM", () => void handleSignal("SIGTERM"));

  await runtime.nightShift.waitUntilFinished();
  runtime.tirion.dispose();
  await runtime.omegaInfra.close();
  await runtime.db.close();
  console.log(
    JSON.stringify({
      event: "night_shift.cli_finished",
      workflowId: wf.id,
      logFilePath: wf.logFilePath,
      timestamp: new Date().toISOString()
    })
  );
}

main().catch((err) => {
  console.error("Night Shift runner failed:", err);
  process.exit(1);
});
