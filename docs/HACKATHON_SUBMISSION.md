# Hackathon Submission Package — WeMakeDevs Night Shift 2026

## Project Name
**NightGuard AI — Autonomous Self-Healing Software Engineering Platform**

## Short Submission Description
NightGuard AI is a production-oriented multi-agent DevSecOps platform powered by **Future AGI Omega**, **Sonar Tirion**, and **SonarQube Cloud**. Built as a 10-agent system with durable superstep checkpoints and step-level idempotency journals, NightGuard AI autonomously monitors authorized GitHub repositories overnight, triages issues and CI failures, isolates root causes, invokes Sonar Tirion inside isolated Git worktrees, verifies changes through automated tests, defensive security audits, and SonarQube quality gates, recovers seamlessly from unexpected crashes (`SIGKILL` pull-the-plug safe), and delivers an explainable Morning Report with human-in-the-loop PR approval.

## Technical Stack
- **Agent Runtime:** `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`
- **Coding Agent:** Sonar Tirion CLI (`--cd`, `--format jsonl`, `--writes-in`, Sonar Vortex)
- **Quality & Security:** SonarQube Cloud REST API + GitHub Actions CI (`SonarSource/sonarqube-scan-action`)
- **Backend:** Node.js 22.18+ / 26, TypeScript, Fastify 5, OpenAPI/Swagger, WebSocket + SSE, Pino, PBKDF2 + JWT RBAC
- **Storage:** PostgreSQL 16/18 + SQLite (`node:sqlite`) dual driver with 21 domain tables (`+ schema_migrations`) & Omega durable workflow stores
- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS 4, Recharts, Lucide React

## WeMakeDevs Night Shift 2026 Submission Checklist
1. **Public GitHub Repository:** Live at https://github.com/Amanprajapati247/nightguard-ai with [README.md](../README.md) & [LICENSE](../LICENSE).
2. **SonarQube Cloud Project Link:** Live at https://sonarcloud.io/project/overview?id=Amanprajapati247_nightguard-ai (`organization: amanprajapati247`, `projectKey: Amanprajapati247_nightguard-ai`), automatically scanned on every `main` push by [ci.yml](../.github/workflows/ci.yml) (`Quality Gate: OK`).
3. **Genuine 6-Hour Run Log:** Run `npm run night-shift -- --repo <owner/repo> --duration 21600 --mode night-shift` to record timestamped execution logs in `runs/night-shift.log` and `runs/<workflow-id>/execution.jsonl` (when ready to publish logs/reports to GitHub, run `git add -f runs/night-shift.log runs/<workflow-id>/ reports/morning-report-*.md`).
4. **Pull-the-Plug Verification:** Demonstrated programmatically via `npm run test:recovery` and interactively in the **Live Workflow** dashboard.
5. **<= 3-Minute Demo Video:** Follow [DEMO_SCRIPT.md](DEMO_SCRIPT.md) showing Tirion CLI, Omega agents, pull-the-plug recovery, SonarQube gate, Code Fix Explorer, and Morning Report.
6. **Feedback Form & Community Perks:** Complete the WeMakeDevs Tirion/Omega feedback form (plus star `future-agi/omega` on GitHub and share on X/LinkedIn if participating in bonus draws).
