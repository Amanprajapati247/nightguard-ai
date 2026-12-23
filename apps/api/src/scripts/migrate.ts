import { loadConfig } from "../config/env.js";
import { createDatabase } from "../db/database.js";
import { runMigrations } from "../db/migrations.js";
import { NightGuardRepository } from "../db/repository.js";

async function main() {
  const config = loadConfig();
  const db = await createDatabase(config);
  try {
    const applied = await runMigrations(db);
    const repo = new NightGuardRepository(db, config);
    await repo.seedDefaults();
    console.log(
      JSON.stringify({
        ok: true,
        dialect: db.dialect,
        newlyAppliedMigrations: applied,
        timestamp: new Date().toISOString()
      })
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
