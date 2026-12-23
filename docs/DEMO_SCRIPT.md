# NightGuard AI — 3-Minute Demonstration Script

**Total Runtime:** 2 minutes 50 seconds

## [0:00 – 0:30] Problem & Vision
- **Visual:** Open Command Centre (`http://localhost:3000`).
- **Narration:** "Software teams wake up to broken CI builds, security alerts, and SonarQube technical debt. NightGuard AI is an autonomous multi-agent engineering platform built on Future AGI Omega, Sonar Tirion, and SonarQube Cloud that resolves issues overnight inside isolated Git worktrees—never touching main—and hands engineers verified fixes with a Morning Report."

## [0:30 – 1:15] Live Discovery, Triage & Tirion Remediation
- **Visual:** Navigate to **Repositories** -> click **Poll Now**, then **Issue Intelligence**, then **Agent Control Centre**.
- **Narration:** "The Repository Monitoring Agent pulls live GitHub issues, failed CI workflow runs, and SonarQube Cloud alerts. Issue Triage prioritizes technical debt, Root Cause Analysis inspects source files and stack traces, and our Tirion Coding Agent invokes `tirion --prompt ... --writes-in=<worktree>` on an isolated remediation branch."

## [1:15 – 1:55] Pull-the-Plug Crash Recovery Proof
- **Visual:** Switch to **Live Workflow Visualisation** and run `npm run test:recovery` in terminal split.
- **Narration:** "Durability is non-negotiable for a six-hour unattended shift. Every Omega workflow superstep and durable task step writes atomic checkpoints and idempotency keys. Here, we complete Task 1, launch Task 2, and kill the worker process with `SIGKILL` mid-flight. Restarting loads the saved checkpoint, skips Task 1 completely, replays completed steps from Omega's durable journal, and finishes Task 2 with zero duplicate commits or PRs."

## [1:55 – 2:30] Verification Gate, Code Fix Explorer & Human Approval
- **Visual:** Open **Code Fix Explorer** (`/fixes`).
- **Narration:** "Before any code can reach a pull request, Automated Testing, Security Analysis, and SonarQube Quality Agents validate the diff. Our explainable risk engine computes a deterministic score across security severity, test coverage, and sensitive paths. Engineers inspect the highlighted diff, test logs, and click **Approve & Open GitHub PR**."

## [2:30 – 2:50] Six-Hour Night Shift & Morning Report
- **Visual:** Open **Night Shift Monitor** and **Morning Report** (`/reports`).
- **Narration:** "In the morning, the Night Shift Monitor shows exact wall-clock runtime and token cost, and the Morning Report summarizes resolved bugs, quality gate status, recovery audit events, and downloadable Markdown/JSON briefings. NightGuard AI: safe, durable, verifiable overnight engineering."
