import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { Pool, type PoolClient } from "pg";
import type { AppConfig } from "../config/env.js";

export type DbDialect = "sqlite" | "postgres";

export interface DbQueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  readonly rows: T[];
  readonly rowCount: number;
}

export interface DbClient {
  readonly dialect: DbDialect;
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[]
  ): Promise<DbQueryResult<T>>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  getRawSqlite?(): DatabaseSync;
  getRawPgPool?(): Pool;
}

function translateDollarParamsToSqlite(
  sql: string,
  params: readonly unknown[]
): { sql: string; bindings: SQLInputValue[] } {
  const bindings: SQLInputValue[] = [];
  let out = "";
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]!;
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }

    if (!inSingleQuote && ch === "$") {
      const rest = sql.slice(i + 1);
      const match = /^([1-9][0-9]*)/.exec(rest);
      if (match) {
        const index = Number.parseInt(match[1]!, 10) - 1;
        const val = params[index];
        bindings.push(normalizeSqliteParam(val));
        out += "?";
        i += match[1]!.length;
        continue;
      }
    }

    out += ch;
  }

  return { sql: out, bindings };
}

function normalizeSqliteParam(val: unknown): SQLInputValue {
  if (val === undefined || val === null) return null;
  if (typeof val === "boolean") return val ? 1 : 0;
  if (typeof val === "number" || typeof val === "string" || typeof val === "bigint") return val;
  if (val instanceof Uint8Array) return val;
  if (val instanceof Date) return val.toISOString();
  return JSON.stringify(val);
}

class SqliteDbClient implements DbClient {
  readonly dialect = "sqlite" as const;
  private inTx = false;

  constructor(private readonly db: DatabaseSync) {}

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<DbQueryResult<T>> {
    const translated = translateDollarParamsToSqlite(sql, params);
    const trimmed = translated.sql.trim().toUpperCase();
    const returnsRows =
      trimmed.startsWith("SELECT") ||
      trimmed.startsWith("PRAGMA") ||
      /\bRETURNING\b/i.test(translated.sql);

    const stmt = this.db.prepare(translated.sql);
    if (returnsRows) {
      const rows = stmt.all(...translated.bindings) as T[];
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...translated.bindings);
    return { rows: [], rowCount: Number(info.changes ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    if (this.inTx) {
      return fn(this);
    }
    this.inTx = true;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = await fn(this);
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      this.inTx = false;
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }

  getRawSqlite(): DatabaseSync {
    return this.db;
  }
}

class PostgresClientWrapper implements DbClient {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly pool: Pool,
    private readonly txClient?: PoolClient
  ) {}

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<DbQueryResult<T>> {
    const target = this.txClient ?? this.pool;
    const res = await target.query<T>(sql, [...params]);
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
  }

  async exec(sql: string): Promise<void> {
    const target = this.txClient ?? this.pool;
    await target.query(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    if (this.txClient) {
      return fn(this);
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const wrapped = new PostgresClientWrapper(this.pool, client);
      const result = await fn(wrapped);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (!this.txClient) {
      await this.pool.end();
    }
  }

  getRawPgPool(): Pool {
    return this.pool;
  }
}

export async function createDatabase(config: AppConfig): Promise<DbClient> {
  if (config.storageDriver === "postgres") {
    const pool = new Pool({
      connectionString: config.databaseUrl,
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000
    });
    await pool.query("SELECT 1");
    return new PostgresClientWrapper(pool);
  }

  if (config.sqlitePath !== ":memory:") {
    mkdirSync(path.dirname(config.sqlitePath), { recursive: true });
  }
  const db = new DatabaseSync(config.sqlitePath, { timeout: 5_000 });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  return new SqliteDbClient(db);
}
