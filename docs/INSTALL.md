# Installation & Troubleshooting Guide

## Prerequisites

- **Node.js** `22.18.0` or newer (tested on Node 22.18+ and Node 26)
- **Git** `2.40+`
- **Sonar Tirion CLI** (`tirion`)
- **PostgreSQL 16/18** (recommended for production) or built-in **SQLite** (`node:sqlite`, zero external DB setup for local dev)
- **Docker & Docker Compose** (optional containerized deployment)

## OS Installation Instructions

### Windows (PowerShell)

```powershell
# Install Tirion CLI
$installer = (iwr -UseBasicParsing 'https://raw.githubusercontent.com/tirioncode/tirion/main/install.ps1').Content
& ([scriptblock]::Create([string]$installer)) -NoApp

# Clone and install NightGuard AI
git clone <your-repo-url> nightguard-ai
cd nightguard-ai
copy .env.example .env
npm install
npm run db:migrate
npm run dev
```

### macOS & Linux

```bash
# Install Tirion CLI
curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh

# Clone and install NightGuard AI
git clone <your-repo-url> nightguard-ai
cd nightguard-ai
cp .env.example .env
npm install
npm run db:migrate
npm run dev
```

### Docker Compose (Production-Oriented)

```bash
cp .env.example .env
# Edit .env with real JWT_SECRET, BOOTSTRAP_ADMIN_PASSWORD, GITHUB_TOKEN, SONAR_TOKEN, and LLM keys
docker compose up --build -d
```

## Troubleshooting

- **`tirion` not found**: Restart your terminal after running the installer or set `TIRION_BIN` in `.env` to the full binary path (e.g., `C:\Users\<user>\AppData\Local\Programs\tirion\tirion.exe`).
- **No LLM API key**: Set `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or configure local Ollama (`OLLAMA_BASE_URL=http://localhost:11434` and `DEFAULT_ROUTINE_MODEL=ollama:qwen3-coder:latest`).
- **PostgreSQL connection error**: Ensure PostgreSQL is running and `DATABASE_URL` matches, or switch `STORAGE_DRIVER=sqlite` in `.env` for local development.
- **SonarQube Quality Gate shows `UNCONFIGURED`**: Set `SONAR_TOKEN`, `SONAR_ORGANIZATION`, and `SONAR_PROJECT_KEY` in `.env`.
