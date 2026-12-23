# NightGuard AI REST & WebSocket API

Interactive OpenAPI documentation is served live at `GET /docs` and `GET /docs/json` when the API server is running.

## Health & Authentication

- `GET /health` — Liveness probe (`200 OK`)
- `GET /ready` — Database readiness probe (`200 OK` or `503`)
- `POST /api/v1/auth/login` — Authenticates user and returns a HS256 JWT bearer token
- `GET /api/v1/auth/me` — Returns authenticated user identity and role

## Core Endpoints (Versioned `/api/v1`)

| Resource | Endpoints | Required Role |
| --- | --- | --- |
| Repositories | `GET /api/v1/repositories`, `POST /api/v1/repositories`, `PATCH /api/v1/repositories/:id`, `POST /api/v1/repositories/:id/poll`, `GET /api/v1/repositories/:id/github-live` | `viewer` (GET), `operator` (POST/PATCH) |
| Agents | `GET /api/v1/agents`, `GET /api/v1/agents/executions`, `GET /api/v1/agents/tirion-doctor`, `GET /api/v1/agents/tirion-sessions` | `viewer` |
| Workflows | `GET /api/v1/workflows`, `GET /api/v1/workflows/:id`, `POST /api/v1/workflows/start`, `POST /api/v1/workflows/recover` | `viewer` (GET), `operator` (POST) |
| Night Shift | `GET /api/v1/night-shift/status`, `POST /api/v1/night-shift/stop` | `viewer` (GET), `operator` (POST) |
| Tasks & DLQ | `GET /api/v1/tasks`, `GET /api/v1/tasks/:id`, `GET /api/v1/tasks/dlq` | `viewer` |
| Issues | `GET /api/v1/issues` | `viewer` |
| Code Changes | `GET /api/v1/code-changes`, `POST /api/v1/code-changes/:id/decision` | `viewer` (GET), `operator` (decision) |
| Pull Requests | `GET /api/v1/pull-requests` | `viewer` |
| Quality & Security | `GET /api/v1/tests`, `GET /api/v1/quality-gates`, `GET /api/v1/security-findings` | `viewer` |
| Morning Reports | `GET /api/v1/reports`, `POST /api/v1/reports/generate`, `GET /api/v1/reports/:id/download?format=md|json` | `viewer` (GET), `operator` (generate) |
| Logs & Audits | `GET /api/v1/logs`, `GET /api/v1/audit-events`, `GET /api/v1/notifications`, `POST /api/v1/notifications/:id/read` | `viewer` |
| Analytics & Settings | `GET /api/v1/analytics`, `GET /api/v1/settings`, `PATCH /api/v1/settings` | `viewer` (GET), `admin` (PATCH) |
| Real-time Streams | `WS /api/v1/events/ws`, `GET /api/v1/events/stream` (SSE) | `viewer` |
