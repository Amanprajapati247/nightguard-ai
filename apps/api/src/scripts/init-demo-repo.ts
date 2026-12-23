import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT, resolveFixedGitExecutable } from "../config/env.js";

function git(args: readonly string[], cwd: string) {
  execFileSync(resolveFixedGitExecutable(), [...args], { cwd, stdio: "pipe" });
}

function main() {
  const targetDir = path.resolve(REPO_ROOT, "worktrees", "demo-target");
  mkdirSync(path.join(targetDir, "src"), { recursive: true });

  if (!existsSync(path.join(targetDir, ".git"))) {
    git(["init", "-b", "main"], targetDir);
  }

  writeFileSync(
    path.join(targetDir, "package.json"),
    JSON.stringify(
      {
        name: "nightguard-demo-target",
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

  // Genuine bug + maintainability issue for NightGuard agents + Tirion CLI to detect and fix on an isolated branch
  writeFileSync(
    path.join(targetDir, "src", "pricing.js"),
    [
      "export function applyDiscount(amountCents, percentOff) {",
      "  if (amountCents < 0 || percentOff < 0 || percentOff > 100) {",
      "    throw new RangeError('Invalid pricing input');",
      "  }",
      "  // BUG: adds discount instead of subtracting it",
      "  return Math.round(amountCents * (1 + percentOff / 100));",
      "}",
      ""
    ].join("\n"),
    "utf8"
  );

  writeFileSync(
    path.join(targetDir, "src", "pricing.test.js"),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { applyDiscount } from './pricing.js';",
      "",
      "test('applies percentage discount correctly', () => {",
      "  assert.equal(applyDiscount(10000, 20), 8000);",
      "});",
      ""
    ].join("\n"),
    "utf8"
  );

  git(["add", "-A"], targetDir);
  try {
    git(
      ["-c", "user.name=Demo Seeder", "-c", "user.email=demo@nightguard.local", "commit", "-m", "chore: seed target repo with failing discount test"],
      targetDir
    );
  } catch {
    // working tree already clean from previous init
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        demoTargetPath: targetDir,
        nextCommand: `npm run night-shift -- --repo demo-org/demo-service --local-repo "${targetDir}" --task "Fix failing applyDiscount test in src/pricing.js" --duration 21600 --mode night-shift`
      },
      null,
      2
    )
  );
}

main();
