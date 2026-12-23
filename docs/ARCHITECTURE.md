# NightGuard AI Architecture & Diagrams

## 1. System Architecture Diagram

```mermaid
flowchart TB
  UI["Next.js 16 Control Plane (9 Pages + WebSocket)"]
  API["Fastify 5 REST / OpenAPI / WS Server + RBAC"]
  ORCH["Future AGI Omega Orchestrator (defineWorkflow + Checkpointer + Durable Task Journal)"]
  AGENTS["10 Specialized AI Agents"]
  TIRION["Sonar Tirion CLI (Isolated Git Worktree + Vortex)"]
  GH["GitHub REST API v3"]
  SQ["SonarQube Cloud REST API"]
  LLM["Configurable LLM Router (Gemini / OpenAI / Anthropic / OpenRouter / Ollama)"]
  DB["PostgreSQL 16/18 or SQLite (21 Domain Tables + Omega Store)"]
  FILES["runs/*.jsonl & reports/*.md"]

  UI <-->|HTTPS + WebSocket| API
  API <--> ORCH
  ORCH <--> AGENTS
  AGENTS --> TIRION
  AGENTS --> GH
  AGENTS --> SQ
  AGENTS --> LLM
  ORCH <--> DB
  AGENTS --> DB
  ORCH --> FILES
```

## 2. Multi-Agent Autonomous Workflow Diagram

```mermaid
flowchart LR
  S["1. Supervisor Agent"] --> RM["2. Repo Monitoring Agent"]
  RM --> IT["3. Issue Triage Agent"]
  IT --> RCA["4. Root Cause Analysis Agent"]
  RCA --> TC["5. Tirion Coding Agent (git worktree)"]
  TC --> AT["7. Automated Testing Agent"]
  AT --> SA["6. Security Analysis Agent"]
  SA --> SQ["8. SonarQube Quality Agent"]
  SQ -->|Failed Gate / Tests| TC
  SQ -->|Verified| PR["9. Pull Request Agent + Risk Engine"]
  PR -->|Human Gate| MR["10. Morning Report Agent"]
```

## 3. Database Entity-Relationship (ER) Diagram

```mermaid
erDiagram
  USERS ||--o{ CODE_CHANGES : reviews
  REPOSITORIES ||--o{ WORKFLOWS : runs
  REPOSITORIES ||--o{ ISSUES : tracks
  REPOSITORIES ||--o{ QUALITY_GATE_RESULTS : measures
  WORKFLOWS ||--o{ TASKS : schedules
  WORKFLOWS ||--o{ AGENT_EXECUTIONS : records
  WORKFLOWS ||--o{ EXECUTION_LOGS : emits
  WORKFLOWS ||--o{ MORNING_REPORTS : summarizes
  ISSUES ||--o{ TASKS : spawns
  TASKS ||--o{ TASK_CHECKPOINTS : checkpoints
  TASKS ||--o{ CODE_CHANGES : produces
  TASKS ||--o{ TEST_RESULTS : verifies
  TASKS ||--o{ SECURITY_FINDINGS : audits
  TASKS ||--o{ DEAD_LETTER_TASKS : escalates
  CODE_CHANGES ||--o{ PULL_REQUESTS : opens
  WORKFLOWS ||--o{ MODEL_USAGE : meters
```
