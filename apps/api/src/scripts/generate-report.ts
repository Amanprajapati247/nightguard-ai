import { loadConfig } from "../config/env.js";
import { bootstrapRuntime } from "../server.js";

async function main() {
  const workflowId = process.argv[2];
  const runtime = await bootstrapRuntime(loadConfig());
  try {
    const workflows = await runtime.repo.listWorkflows(1);
    const target = workflowId ?? workflows[0]?.id;
    const result = await runtime.agents.runMorningReport(target);
    console.log(JSON.stringify({ ok: true, ...result }));
  } finally {
    runtime.tirion.dispose();
    await runtime.omegaInfra.close();
    await runtime.db.close();
  }
}

main().catch((err) => {
  console.error("Report generation failed:", err);
  process.exit(1);
});
