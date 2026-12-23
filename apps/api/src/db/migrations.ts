import type { DbClient } from "./database.js";

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sqliteSql: string;
  readonly postgresSql: string;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial_nightguard_schema",
    sqliteSql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS repositories (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        full_name TEXT NOT NULL UNIQUE,
        default_branch TEXT NOT NULL DEFAULT 'main',
        sonar_project_key TEXT,
        sonar_organization TEXT,
        monitoring_enabled INTEGER NOT NULL DEFAULT 1,
        auto_create_pr INTEGER NOT NULL DEFAULT 0,
        poll_interval_seconds INTEGER NOT NULL DEFAULT 300,
        health_score INTEGER NOT NULL DEFAULT 100,
        last_polled_at TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL,
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        current_task_id TEXT,
        last_heartbeat_at TEXT,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        retry_count INTEGER NOT NULL DEFAULT 0,
        avg_duration_ms REAL NOT NULL DEFAULT 0,
        model_preference TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        omega_run_id TEXT,
        thread_id TEXT NOT NULL UNIQUE,
        mode TEXT NOT NULL CHECK (mode IN ('single-pass', 'night-shift')),
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_limit_seconds INTEGER,
        log_file_path TEXT,
        summary_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflows_repo_status ON workflows(repository_id, status);

      CREATE TABLE IF NOT EXISTS issues (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        external_id TEXT NOT NULL,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        classification TEXT NOT NULL,
        severity TEXT NOT NULL,
        priority_score INTEGER NOT NULL DEFAULT 50,
        priority_label TEXT NOT NULL DEFAULT 'P2',
        affected_components_json TEXT NOT NULL DEFAULT '[]',
        complexity TEXT NOT NULL DEFAULT 'MEDIUM',
        resolution_strategy TEXT NOT NULL DEFAULT '',
        duplicate_of_issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'OPEN',
        raw_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(repository_id, source, external_id)
      );
      CREATE INDEX IF NOT EXISTS idx_issues_repo_priority ON issues(repository_id, priority_score DESC);

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        state TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
        attempt INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 3,
        next_retry_at TEXT,
        current_step TEXT NOT NULL DEFAULT 'DISCOVERY',
        assigned_agent TEXT,
        branch_name TEXT,
        worktree_path TEXT,
        rca_json TEXT,
        error_message TEXT,
        locked_by TEXT,
        locked_until TEXT,
        started_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_state_priority ON tasks(state, priority DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_workflow ON tasks(workflow_id);

      CREATE TABLE IF NOT EXISTS task_checkpoints (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        omega_checkpoint_id TEXT,
        step_name TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(task_id, sequence)
      );
      CREATE INDEX IF NOT EXISTS idx_task_checkpoints_task ON task_checkpoints(task_id, sequence DESC);

      CREATE TABLE IF NOT EXISTS agent_executions (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        agent_role TEXT NOT NULL,
        status TEXT NOT NULL,
        input_summary TEXT NOT NULL,
        output_summary TEXT,
        confidence REAL,
        duration_ms INTEGER,
        attempt INTEGER NOT NULL DEFAULT 1,
        error_message TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        started_at TEXT NOT NULL,
        ended_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_agent_exec_workflow ON agent_executions(workflow_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_exec_task ON agent_executions(task_id);

      CREATE TABLE IF NOT EXISTS code_changes (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        branch_name TEXT NOT NULL,
        commit_sha TEXT,
        summary TEXT NOT NULL,
        diff_text TEXT NOT NULL,
        files_changed_json TEXT NOT NULL DEFAULT '[]',
        lines_added INTEGER NOT NULL DEFAULT 0,
        lines_deleted INTEGER NOT NULL DEFAULT 0,
        risk_score INTEGER NOT NULL DEFAULT 0,
        risk_level TEXT NOT NULL DEFAULT 'LOW',
        risk_breakdown_json TEXT NOT NULL DEFAULT '[]',
        approval_status TEXT NOT NULL DEFAULT 'PENDING',
        approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        approval_comment TEXT,
        approved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_code_changes_task ON code_changes(task_id);
      CREATE INDEX IF NOT EXISTS idx_code_changes_approval ON code_changes(approval_status);

      CREATE TABLE IF NOT EXISTS pull_requests (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        code_change_id TEXT NOT NULL REFERENCES code_changes(id) ON DELETE CASCADE,
        idempotency_key TEXT NOT NULL UNIQUE,
        pr_number INTEGER,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        head_branch TEXT NOT NULL,
        base_branch TEXT NOT NULL,
        status TEXT NOT NULL,
        url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS test_results (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        phase TEXT NOT NULL CHECK (phase IN ('baseline', 'post-fix', 'regression', 'flaky-check')),
        command TEXT NOT NULL,
        passed INTEGER NOT NULL,
        total_tests INTEGER NOT NULL DEFAULT 0,
        passed_tests INTEGER NOT NULL DEFAULT 0,
        failed_tests INTEGER NOT NULL DEFAULT 0,
        skipped_tests INTEGER NOT NULL DEFAULT 0,
        flaky_detected INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        output_log TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_test_results_task ON test_results(task_id);

      CREATE TABLE IF NOT EXISTS quality_gate_results (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        phase TEXT NOT NULL CHECK (phase IN ('baseline', 'post-fix', 'periodic')),
        status TEXT NOT NULL,
        bugs_count INTEGER NOT NULL DEFAULT 0,
        vulnerabilities_count INTEGER NOT NULL DEFAULT 0,
        code_smells_count INTEGER NOT NULL DEFAULT 0,
        security_hotspots_count INTEGER NOT NULL DEFAULT 0,
        coverage REAL,
        duplicated_lines_density REAL,
        findings_json TEXT NOT NULL DEFAULT '[]',
        conditions_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'sonarcloud-api',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_qg_repo ON quality_gate_results(repository_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS security_findings (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        file_path TEXT,
        line_number INTEGER,
        description TEXT NOT NULL,
        remediation TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'OPEN',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_security_findings_task ON security_findings(task_id);

      CREATE TABLE IF NOT EXISTS execution_logs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        agent_role TEXT,
        level TEXT NOT NULL,
        event_type TEXT NOT NULL,
        message TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        timestamp TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_exec_logs_workflow_ts ON execution_logs(workflow_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS morning_reports (
        id TEXT PRIMARY KEY,
        workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        executive_summary TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        markdown_content TEXT NOT NULL,
        file_path TEXT,
        delivered_channels_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        link TEXT,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        actor_id TEXT,
        actor_role TEXT,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);

      CREATE TABLE IF NOT EXISTS model_usage (
        id TEXT PRIMARY KEY,
        workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        agent_role TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        cached INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_model_usage_created ON model_usage(created_at DESC);

      CREATE TABLE IF NOT EXISTS dead_letter_tasks (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        reason TEXT NOT NULL,
        last_checkpoint_json TEXT,
        attempts INTEGER NOT NULL,
        requeued INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS worker_heartbeats (
        worker_id TEXT PRIMARY KEY,
        pid INTEGER NOT NULL,
        hostname TEXT NOT NULL,
        active_workflow_id TEXT,
        active_task_id TEXT,
        status TEXT NOT NULL,
        last_heartbeat_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
    postgresSql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS repositories (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        full_name TEXT NOT NULL UNIQUE,
        default_branch TEXT NOT NULL DEFAULT 'main',
        sonar_project_key TEXT,
        sonar_organization TEXT,
        monitoring_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        auto_create_pr BOOLEAN NOT NULL DEFAULT FALSE,
        poll_interval_seconds INTEGER NOT NULL DEFAULT 300,
        health_score INTEGER NOT NULL DEFAULT 100,
        last_polled_at TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL,
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        current_task_id TEXT,
        last_heartbeat_at TEXT,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        retry_count INTEGER NOT NULL DEFAULT 0,
        avg_duration_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
        model_preference TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        omega_run_id TEXT,
        thread_id TEXT NOT NULL UNIQUE,
        mode TEXT NOT NULL CHECK (mode IN ('single-pass', 'night-shift')),
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_limit_seconds INTEGER,
        log_file_path TEXT,
        summary_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflows_repo_status ON workflows(repository_id, status);

      CREATE TABLE IF NOT EXISTS issues (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        external_id TEXT NOT NULL,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        classification TEXT NOT NULL,
        severity TEXT NOT NULL,
        priority_score INTEGER NOT NULL DEFAULT 50,
        priority_label TEXT NOT NULL DEFAULT 'P2',
        affected_components_json TEXT NOT NULL DEFAULT '[]',
        complexity TEXT NOT NULL DEFAULT 'MEDIUM',
        resolution_strategy TEXT NOT NULL DEFAULT '',
        duplicate_of_issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'OPEN',
        raw_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(repository_id, source, external_id)
      );
      CREATE INDEX IF NOT EXISTS idx_issues_repo_priority ON issues(repository_id, priority_score DESC);

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        state TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
        attempt INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 3,
        next_retry_at TEXT,
        current_step TEXT NOT NULL DEFAULT 'DISCOVERY',
        assigned_agent TEXT,
        branch_name TEXT,
        worktree_path TEXT,
        rca_json TEXT,
        error_message TEXT,
        locked_by TEXT,
        locked_until TEXT,
        started_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_state_priority ON tasks(state, priority DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_workflow ON tasks(workflow_id);

      CREATE TABLE IF NOT EXISTS task_checkpoints (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        omega_checkpoint_id TEXT,
        step_name TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(task_id, sequence)
      );
      CREATE INDEX IF NOT EXISTS idx_task_checkpoints_task ON task_checkpoints(task_id, sequence DESC);

      CREATE TABLE IF NOT EXISTS agent_executions (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        agent_role TEXT NOT NULL,
        status TEXT NOT NULL,
        input_summary TEXT NOT NULL,
        output_summary TEXT,
        confidence DOUBLE PRECISION,
        duration_ms INTEGER,
        attempt INTEGER NOT NULL DEFAULT 1,
        error_message TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        started_at TEXT NOT NULL,
        ended_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_agent_exec_workflow ON agent_executions(workflow_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_exec_task ON agent_executions(task_id);

      CREATE TABLE IF NOT EXISTS code_changes (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        branch_name TEXT NOT NULL,
        commit_sha TEXT,
        summary TEXT NOT NULL,
        diff_text TEXT NOT NULL,
        files_changed_json TEXT NOT NULL DEFAULT '[]',
        lines_added INTEGER NOT NULL DEFAULT 0,
        lines_deleted INTEGER NOT NULL DEFAULT 0,
        risk_score INTEGER NOT NULL DEFAULT 0,
        risk_level TEXT NOT NULL DEFAULT 'LOW',
        risk_breakdown_json TEXT NOT NULL DEFAULT '[]',
        approval_status TEXT NOT NULL DEFAULT 'PENDING',
        approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        approval_comment TEXT,
        approved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_code_changes_task ON code_changes(task_id);
      CREATE INDEX IF NOT EXISTS idx_code_changes_approval ON code_changes(approval_status);

      CREATE TABLE IF NOT EXISTS pull_requests (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        code_change_id TEXT NOT NULL REFERENCES code_changes(id) ON DELETE CASCADE,
        idempotency_key TEXT NOT NULL UNIQUE,
        pr_number INTEGER,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        head_branch TEXT NOT NULL,
        base_branch TEXT NOT NULL,
        status TEXT NOT NULL,
        url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS test_results (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        phase TEXT NOT NULL CHECK (phase IN ('baseline', 'post-fix', 'regression', 'flaky-check')),
        command TEXT NOT NULL,
        passed BOOLEAN NOT NULL,
        total_tests INTEGER NOT NULL DEFAULT 0,
        passed_tests INTEGER NOT NULL DEFAULT 0,
        failed_tests INTEGER NOT NULL DEFAULT 0,
        skipped_tests INTEGER NOT NULL DEFAULT 0,
        flaky_detected BOOLEAN NOT NULL DEFAULT FALSE,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        output_log TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_test_results_task ON test_results(task_id);

      CREATE TABLE IF NOT EXISTS quality_gate_results (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        phase TEXT NOT NULL CHECK (phase IN ('baseline', 'post-fix', 'periodic')),
        status TEXT NOT NULL,
        bugs_count INTEGER NOT NULL DEFAULT 0,
        vulnerabilities_count INTEGER NOT NULL DEFAULT 0,
        code_smells_count INTEGER NOT NULL DEFAULT 0,
        security_hotspots_count INTEGER NOT NULL DEFAULT 0,
        coverage DOUBLE PRECISION,
        duplicated_lines_density DOUBLE PRECISION,
        findings_json TEXT NOT NULL DEFAULT '[]',
        conditions_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'sonarcloud-api',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_qg_repo ON quality_gate_results(repository_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS security_findings (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        file_path TEXT,
        line_number INTEGER,
        description TEXT NOT NULL,
        remediation TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'OPEN',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_security_findings_task ON security_findings(task_id);

      CREATE TABLE IF NOT EXISTS execution_logs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        agent_role TEXT,
        level TEXT NOT NULL,
        event_type TEXT NOT NULL,
        message TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        timestamp TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_exec_logs_workflow_ts ON execution_logs(workflow_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS morning_reports (
        id TEXT PRIMARY KEY,
        workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        executive_summary TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        markdown_content TEXT NOT NULL,
        file_path TEXT,
        delivered_channels_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        link TEXT,
        is_read BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        actor_id TEXT,
        actor_role TEXT,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);

      CREATE TABLE IF NOT EXISTS model_usage (
        id TEXT PRIMARY KEY,
        workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        agent_role TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
        cached BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_model_usage_created ON model_usage(created_at DESC);

      CREATE TABLE IF NOT EXISTS dead_letter_tasks (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        reason TEXT NOT NULL,
        last_checkpoint_json TEXT,
        attempts INTEGER NOT NULL,
        requeued BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS worker_heartbeats (
        worker_id TEXT PRIMARY KEY,
        pid INTEGER NOT NULL,
        hostname TEXT NOT NULL,
        active_workflow_id TEXT,
        active_task_id TEXT,
        status TEXT NOT NULL,
        last_heartbeat_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `
  }
];

export async function runMigrations(db: DbClient): Promise<number> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRes = await db.query<{ version: number }>("SELECT version FROM schema_migrations");
  const applied = new Set(appliedRes.rows.map((r) => Number(r.version)));

  let newlyApplied = 0;
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await db.transaction(async (tx) => {
      const sql = db.dialect === "postgres" ? migration.postgresSql : migration.sqliteSql;
      await tx.exec(sql);
      await tx.query(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)",
        [migration.version, migration.name, new Date().toISOString()]
      );
    });
    newlyApplied += 1;
  }

  return newlyApplied;
}
