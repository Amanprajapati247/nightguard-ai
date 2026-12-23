# NightGuard AI — Autonomous Self-Healing Software Engineering Platform

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=Amanprajapati247_nightguard-ai&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=Amanprajapati247_nightguard-ai)
[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=Amanprajapati247_nightguard-ai&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=Amanprajapati247_nightguard-ai)

- **Repository:** https://github.com/Amanprajapati247/nightguard-ai
- **SonarQube Cloud:** https://sonarcloud.io/project/overview?id=Amanprajapati247_nightguard-ai

NightGuard AI is a production-oriented autonomous multi-agent software engineering platform built for the **WeMakeDevs Night Shift Hackathon 2026**. It monitors authorized GitHub repositories overnight, triages issues and CI/CD failures, performs evidence-backed root-cause analysis, delegates code remediation to **Sonar's Tirion CLI** inside isolated Git worktrees, validates fixes against automated tests, security audits, and **SonarQube Cloud**, recovers cleanly from crashes via **Future AGI Omega** durable checkpoints, and delivers an actionable **Morning Report**.

## Core Capabilities

- **10 Specialized Omega Agents**: Supervisor, Repository Monitoring, Intelligent Issue Triage, Root Cause Analysis, Tirion Coding, Security Analysis, Automated Testing, SonarQube Quality, Pull Request, and Morning Report agents.
- **Sonar Tirion Primary Coding Integration**: Executes `tirion --prompt ... --cd <worktree> --access workspace --format jsonl` inside isolated Git worktrees under Future AGI Omega's `SubagentSupervisor` + `LocalSandbox` (`FileSubagentSessionStore` + `createSubagentSessionReplay`, Cookbook Recipe 52) with Sonar Vortex checks. Never mutates `main` directly.
- **Future AGI Omega Durable Execution**: Uses `@future-agi/omega-core`, `@future-agi/omega-sdk`, and `@future-agi/omega-memory` (`defineWorkflow`, `createWorkflowCheckpointer`, `SqliteWorkflowRunStore` / `PostgresWorkflowRunStore`, `SqliteOmegaDurableTaskJournalStore`, `SqliteMemoryStore`) with step-level idempotency keys and checkpoint recovery.
- **Pull-the-Plug Crash Recovery**: Terminating the worker mid-task (`SIGKILL`) and restarting loads the last saved checkpoint, replays completed journal steps without repeating side effects or duplicating commits/PRs, and resumes unfinished work.
- **Six-Hour Night Shift Mode**: Unattended overnight execution loop with worker heartbeats, configurable token/USD budgets, real timestamped execution logs in `runs/night-shift.log` and `runs/<workflow-id>/execution.jsonl`, and automatic Morning Report delivery (Dashboard, Markdown/JSON download, Slack, Discord, Email).
- **Enterprise 9-Page Control Plane**: Next.js + React + TypeScript + Tailwind CSS + Recharts SaaS dashboard with live WebSocket/SSE telemetry, syntax-highlighted diff explorer, explainable risk scoring, interactive multi-agent DAG viewer, and RBAC authentication.

## Quick Start

```bash
# 1. Copy environment template and configure tokens
cp .env.example .env

# 2. Install workspace dependencies
npm install

# 3. Run database migrations & seed defaults
npm run db:migrate

# 4. Run full verification suite (lint, typecheck, tests, crash recovery)
npm run lint
npm run typecheck
npm run test:coverage
npm run test:recovery

# 5. Start API (port 4000) and Web UI (port 3000)
npm run dev
```

To test against a local sample target repo or run a 6-hour unattended Night Shift session directly from the CLI:

```bash
# Optional: initialize an isolated local buggy target repository inside ./worktrees/demo-target
npm run demo:init

# Start a genuine 6-hour unattended Night Shift against a GitHub repo or local mirror
npm run night-shift -- --repo owner/repository --duration 21600 --mode night-shift
```

## Architecture & Documentation

- [System Architecture, Workflow & ER Diagrams](docs/ARCHITECTURE.md)
- [Installation & Troubleshooting Guide (Windows / Linux / macOS)](docs/INSTALL.md)
- [REST & WebSocket API Reference](docs/API.md)
- [3-Minute Hackathon Demonstration Script](docs/DEMO_SCRIPT.md)
- [Hackathon Submission Summary](docs/HACKATHON_SUBMISSION.md)

## Security Posture

- Zero hardcoded secrets; `.env.example` contains placeholders only.
- Prompt-injection boundaries (`<untrusted_data>`) and secret redaction across logs, DB rows, and LLM prompts.
- Isolated `git worktree` sandboxing with `--cd <worktree> --access workspace` confinement and minimal environment passthrough to Tirion subprocesses.
- Human-in-the-loop approval required for merges, high-risk changes, and sensitive files.

## License

MIT — see [LICENSE](LICENSE).
