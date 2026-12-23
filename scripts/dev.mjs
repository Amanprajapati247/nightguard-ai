import { spawn } from "node:child_process";

const children = [
  spawn(process.execPath, ["--run", "dev:api"], { stdio: "inherit", shell: false }),
  spawn(process.execPath, ["--run", "dev:web"], { stdio: "inherit", shell: false })
];

function shutdown(signal) {
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
