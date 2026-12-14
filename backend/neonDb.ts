import fs from "node:fs";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import mysql, { type Pool as MysqlPool, type PoolConnection as MysqlPoolConnection } from "mysql2/promise";
import { type Database as SqlJsDatabase, type SqlValue } from "sql.js";
import {
  extractSqlitePathFromUrl,
  getBackupDbDisplayList,
  getPrimaryDbDisplayInfo,
  isLocalDatabaseUrl,
  loadRuntimeInstallConfig,
  resolveSslPreference,
  type BackupDbTarget,
  type DbProvider,
} from "./installConfig.ts";
import {
  COLLECTION_TABLE_MAP,
  cancelPendingSqlitePersist,
  coerceColumnValue,
  flushPendingSqlitePersistsSync,
  generateDocId,
  getSqlJsEngine,
  getTableConfig,
  hydrateRowDataFromSqlRecord,
  parseStoredData,
  persistSqliteDb,
  resolveServerPayload,
  sqliteQueryAll,
  sqliteRun,
  validateFieldName,
  type QueryFilter,
  type TableConfig,
} from "./sqlShared.ts";
import {
  applyApprovedSnapshotSync,
  applyMirrorOps,
  clearMirrorOutbox,
  deleteCollectionFromSqliteDb,
  deleteMirrorOutboxSeqs,
  deleteRowFromSqliteDb,
  getMirrorOutboxCount,
  getMirrorOutboxForCollection,
  getMirrorOutboxItems,
  getMirrorStateMap,
  getMirrorSyncStats,
  getSqliteBackupFilePath,
  getSqliteMirrorDb,
  mirrorCountCollectionRows,
  mirrorGetAllCollections,
  mirrorGetDocumentRow,
  mirrorQueryCollectionRows,
  previewBidirectionalSnapshot,
  reconcileBidirectionalSnapshot,
  resetSqliteMirrorCache,
  resolveApprovedConflictRecord,
  runInMirrorTransaction,
  setMirrorStates,
  upsertRowIntoSqliteDb,
  type ConflictResolutionChoice,
  type MirrorOp,
  type SnapshotPreviewResult,
  type SyncOutboxItem,
} from "./sqliteMirror.ts";

export {
  COLLECTION_TABLE_MAP,
  generateDocId,
  getTableConfig,
  resolveServerPayload,
  type QueryFilter,
  type TableConfig,
};

export interface SyncProgressPayload {
  active: boolean;
  kind: "sync" | "bg";
  phase: string;
  stage: string;
  percent: number;
  processed: number;
  total: number;
  detail?: string;
  targets?: string[];
  at: number;
}

declare global {
  var _pgPool: Pool | undefined;
  var _pgPoolKey: string | undefined;
  var _mysqlPool: MysqlPool | undefined;
  var _mysqlPoolKey: string | undefined;
  var _sqliteDb: SqlJsDatabase | undefined;
  var _sqliteDbPath: string | undefined;
  var _sqlSchemaKey: string | undefined;
  var _sqlSchemaPromise: Promise<void> | undefined;
  var _primaryFailoverActive: boolean | undefined;
  var _lastPrimaryError: string | undefined;
  var _syncLockPromise: Promise<unknown> | undefined;
  var _syncTimerHandle: ReturnType<typeof setInterval> | undefined;
  var _lastPeriodicSyncMs: number | undefined;
  var _syncNotifyCallback: ((collections: string[]) => void) | undefined;
  var _syncProgressCallback: ((progress: SyncProgressPayload) => void) | undefined;
  var _bgFlushPromise: Promise<void> | undefined;
  var _bgFlushPendingAgain: boolean | undefined;
  var _inFlightOutboxByCollection: Map<string, SyncOutboxItem[]> | undefined;
  var _extraPgPools: Map<string, Pool> | undefined;
  var _extraMysqlPools: Map<string, MysqlPool> | undefined;
  var _extraSqliteDbs: Map<string, SqlJsDatabase> | undefined;
  var _extraSchemaPromises: Map<string, Promise<void>> | undefined;
}

let sqliteTxQueue: Promise<unknown> = Promise.resolve();
let extraBackupReplicationQueue: Promise<unknown> = Promise.resolve();

export function setSyncChangeNotifier(cb: ((collections: string[]) => void) | undefined): void {
  global._syncNotifyCallback = cb;
}

export function setSyncProgressNotifier(cb: ((progress: SyncProgressPayload) => void) | undefined): void {
  global._syncProgressCallback = cb;
}

function emitSyncProgress(payload: Omit<SyncProgressPayload, "at">): void {
  if (!global._syncProgressCallback) return;
  try {
    global._syncProgressCallback({ ...payload, at: Date.now() });
  } catch {
    // Ignore listener errors
  }
}

export function isPrimaryFailoverActive(): boolean {
  return Boolean(global._primaryFailoverActive);
}

export function getLastPrimaryError(): string {
  return String(global._lastPrimaryError || "");
}

function isFailoverWorthyError(err: unknown): boolean {
  const errObj = (err && typeof err === "object" ? err : {}) as { code?: unknown; errno?: unknown; message?: unknown };
  const code = String(errObj.code || errObj.errno || "").toUpperCase();
  const msg = String(err instanceof Error ? err.message : errObj.message || "").toLowerCase();

  if (
    msg.startsWith("unsupported collection:") ||
    msg.startsWith("invalid field name:") ||
    msg.startsWith("unsupported operator:") ||
    msg.startsWith("permission denied") ||
    /^document .+ not found\.$/i.test(msg)
  ) {
    return false;
  }

  // PostgreSQL syntax / undefined column / undefined table / data type / constraint errors
  // must NEVER silently mask Neon data behind an empty SQLite mirror.
  if (
    code === "42703" || // undefined_column
    code === "42P01" || // undefined_table
    code === "42601" || // syntax_error
    code === "42883" || // undefined_function
    code === "42804" || // datatype_mismatch
    code === "22P02" || // invalid_text_representation
    code.startsWith("23") // integrity_constraint_violation
  ) {
    return false;
  }

  // Real network, socket, pool, timeout, or DB-server-unavailable errors -> failover to SQLite mirror
  if (
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN" ||
    code === "ECONNRESET" ||
    code === "EPIPE" ||
    code === "ENETUNREACH" ||
    code === "EHOSTUNREACH" ||
    code === "PROTOCOL_CONNECTION_LOST" ||
    code === "ER_CON_COUNT_ERROR" ||
    code.startsWith("08") || // PG connection exception
    code === "57P01" || // admin_shutdown
    code === "57P02" || // crash_shutdown
    code === "57P03" || // cannot_connect_now
    code === "53300" // too_many_connections
  ) {
    return true;
  }

  return (
    msg.includes("econnrefused") ||
    msg.includes("etimedout") ||
    msg.includes("enotfound") ||
    msg.includes("econnreset") ||
    msg.includes("getaddrinfo") ||
    msg.includes("timeout exceeded") ||
    msg.includes("connection terminated") ||
    msg.includes("server closed the connection") ||
    msg.includes("cannot connect") ||
    msg.includes("database system is starting up") ||
    msg.includes("socket hang up") ||
    msg.includes("network is unreachable") ||
    msg.includes("pool is ending") ||
    msg.includes("database is not configured") ||
    msg.includes("pool unavailable")
  );
}

function activateFailover(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err || "Primary database unreachable.");
  const wasActive = Boolean(global._primaryFailoverActive);
  global._primaryFailoverActive = true;
  global._lastPrimaryError = msg;
  if (!wasActive) {
    console.warn(`[DB Failover] Primary DB failed (${msg}). Seamlessly serving from SQLite backup.`);
  }
  setMirrorStates({ last_primary_error: msg }).catch(() => {});
}

function markPrimaryHealthy(): void {
  const wasFailover = Boolean(global._primaryFailoverActive);
  global._primaryFailoverActive = false;
  global._lastPrimaryError = "";
  if (wasFailover) {
    console.log("[DB Recovery] Primary DB connection restored.");
  }
}

export function getActiveDbProvider(): DbProvider {
  return loadRuntimeInstallConfig().provider;
}

export function getDatabaseUrl(): string {
  const cfg = loadRuntimeInstallConfig();
  return String(cfg.connectionUrl || "").trim();
}

export function isSqlMode(): boolean {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider === "firebase" || cfg.provider === "none") return false;
  return Boolean(cfg.connectionUrl && !cfg.connectionUrl.includes("MY_DATABASE_URL"));
}

export function isNeonConfigured(): boolean {
  return isSqlMode();
}

export function getPgPool(): Pool | null {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider === "firebase" || cfg.provider === "none" || cfg.provider === "mysql" || cfg.provider === "sqlite") {
    return null;
  }
  const url = String(cfg.connectionUrl || "").trim();
  if (!url) return null;

  const useSsl = resolveSslPreference(url, cfg.ssl);
  const key = `${url}::${useSsl ? "ssl" : "plain"}`;

  if (!global._pgPool || global._pgPoolKey !== key) {
    if (global._pgPool) {
      global._pgPool.end().catch(() => {});
    }
    global._pgPool = new Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      statement_timeout: 20000,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
    });
    global._pgPoolKey = key;
    global._sqlSchemaPromise = undefined;
    global._pgPool.on("error", (err) => {
      console.error("Unexpected PostgreSQL pool error:", err);
      activateFailover(err);
    });
  }
  return global._pgPool;
}

export function getMysqlPool(): MysqlPool | null {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider !== "mysql") return null;
  const url = String(cfg.connectionUrl || "").trim();
  if (!url) return null;

  const useSsl = resolveSslPreference(url, cfg.ssl);
  const key = `${url}::${useSsl ? "ssl" : "plain"}`;

  if (!global._mysqlPool || global._mysqlPoolKey !== key) {
    if (global._mysqlPool) {
      global._mysqlPool.end().catch(() => {});
    }
    global._mysqlPool = mysql.createPool({
      uri: url,
      waitForConnections: true,
      connectionLimit: 10,
      connectTimeout: 10000,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
    global._mysqlPoolKey = key;
    global._sqlSchemaPromise = undefined;
  }
  return global._mysqlPool;
}

export async function getSqliteDb(): Promise<SqlJsDatabase | null> {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider !== "sqlite") return null;
  const dbPath = extractSqlitePathFromUrl(String(cfg.connectionUrl || ""));
  if (!global._sqliteDb || global._sqliteDbPath !== dbPath) {
    if (global._sqliteDb) {
      try {
        global._sqliteDb.close();
      } catch {
        // ignore close error
      }
      global._sqliteDb = undefined;
    }
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const SQL = await getSqlJsEngine();
    const existing = fs.existsSync(dbPath) ? fs.readFileSync(dbPath) : undefined;
    global._sqliteDb = existing && existing.length > 0 ? new SQL.Database(existing) : new SQL.Database();
    global._sqliteDbPath = dbPath;
    global._sqlSchemaPromise = undefined;
  }
  return global._sqliteDb;
}

export function getSchemaSql(provider: DbProvider = getActiveDbProvider()): string {
  const fileName =
    provider === "mysql"
      ? "./schema.mysql.sql"
      : provider === "sqlite"
        ? "./schema.sqlite.sql"
        : "./schema.sql";
  return fs.readFileSync(new URL(fileName, import.meta.url), "utf8");
}

function splitSqlStatements(sql: string): string[] {
  return sql
    .split(/;\s*\r?\n/)
    .map((chunk) =>
      chunk
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter(Boolean);
}

function columnSqlType(
  colType: "text" | "int" | "numeric" | "bool" | "timestamp" | "jsonb",
  dialect: "pg" | "mysql" | "sqlite",
): string {
  switch (colType) {
    case "int":
      return dialect === "sqlite" ? "INTEGER" : "INTEGER";
    case "numeric":
      return dialect === "sqlite" ? "REAL" : "NUMERIC(14,2)";
    case "bool":
      return dialect === "mysql" ? "TINYINT(1)" : dialect === "sqlite" ? "INTEGER" : "BOOLEAN";
    case "timestamp":
      return dialect === "mysql" ? "DATETIME(3)" : dialect === "sqlite" ? "TEXT" : "TIMESTAMPTZ";
    case "jsonb":
      return dialect === "mysql" ? "JSON" : dialect === "sqlite" ? "TEXT" : "JSONB";
    default:
      return dialect === "mysql" ? "VARCHAR(512)" : "TEXT";
  }
}

async function migrateExistingTableColumns(
  provider: DbProvider,
  conn: {
    pgPool?: Pool;
    mysqlPool?: MysqlPool;
    sqliteDb?: SqlJsDatabase;
    sqlitePath?: string;
  },
): Promise<void> {
  if (provider === "sqlite" && conn.sqliteDb && conn.sqlitePath) {
    let changed = false;
    for (const cfg of Object.values(COLLECTION_TABLE_MAP)) {
      const infoRows = sqliteQueryAll(conn.sqliteDb, `PRAGMA table_info(${cfg.table})`);
      const existingCols = new Set(infoRows.map((r) => String(r.name || "").toLowerCase()));
      if (!existingCols.has("data")) {
        conn.sqliteDb.run(`ALTER TABLE ${cfg.table} ADD COLUMN data TEXT NOT NULL DEFAULT '{}'`);
        changed = true;
      }
      for (const meta of Object.values(cfg.columns)) {
        if (!existingCols.has(meta.col.toLowerCase())) {
          conn.sqliteDb.run(`ALTER TABLE ${cfg.table} ADD COLUMN ${meta.col} ${columnSqlType(meta.type, "sqlite")}`);
          changed = true;
        }
      }
    }
    if (changed) {
      persistSqliteDb(conn.sqliteDb, conn.sqlitePath);
    }
    return;
  }

  if (provider === "mysql" && conn.mysqlPool) {
    const [colRows] = await conn.mysqlPool.query(
      `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS col FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE()`,
    );
    const colsByTable = new Map<string, Set<string>>();
    for (const r of colRows as Array<{ tbl?: string; col?: string }>) {
      const t = String(r.tbl || "").toLowerCase();
      const c = String(r.col || "").toLowerCase();
      if (!t || !c) continue;
      if (!colsByTable.has(t)) colsByTable.set(t, new Set());
      colsByTable.get(t)!.add(c);
    }
    for (const cfg of Object.values(COLLECTION_TABLE_MAP)) {
      const existingCols = colsByTable.get(cfg.table.toLowerCase());
      if (!existingCols) continue;
      if (!existingCols.has("data")) {
        await conn.mysqlPool.query(`ALTER TABLE ${cfg.table} ADD COLUMN data JSON NULL`).catch(() => {});
      }
      for (const meta of Object.values(cfg.columns)) {
        if (!existingCols.has(meta.col.toLowerCase())) {
          await conn.mysqlPool
            .query(`ALTER TABLE ${cfg.table} ADD COLUMN ${meta.col} ${columnSqlType(meta.type, "mysql")} NULL`)
            .catch(() => {});
        }
      }
    }
    return;
  }

  if (conn.pgPool) {
    const colRes = await conn.pgPool.query(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = ANY(current_schemas(false))`,
    );
    const colsByTable = new Map<string, Set<string>>();
    for (const r of colRes.rows as Array<{ table_name?: string; column_name?: string }>) {
      const t = String(r.table_name || "").toLowerCase();
      const c = String(r.column_name || "").toLowerCase();
      if (!t || !c) continue;
      if (!colsByTable.has(t)) colsByTable.set(t, new Set());
      colsByTable.get(t)!.add(c);
    }
    const alterStatements: string[] = [];
    for (const cfg of Object.values(COLLECTION_TABLE_MAP)) {
      const existingCols = colsByTable.get(cfg.table.toLowerCase());
      if (!existingCols) continue;
      if (!existingCols.has("data")) {
        alterStatements.push(`ALTER TABLE ${cfg.table} ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb`);
      }
      for (const meta of Object.values(cfg.columns)) {
        if (!existingCols.has(meta.col.toLowerCase())) {
          alterStatements.push(`ALTER TABLE ${cfg.table} ADD COLUMN IF NOT EXISTS ${meta.col} ${columnSqlType(meta.type, "pg")}`);
        }
      }
    }
    if (alterStatements.length > 0) {
      try {
        await conn.pgPool.query(`${alterStatements.join(";\n")};`);
      } catch {
        for (const stmt of alterStatements) {
          await conn.pgPool.query(stmt).catch(() => {});
        }
      }
    }
  }
}

function areAllExpectedColumnsPresent(colsByTable: Map<string, Set<string>>): boolean {
  for (const cfg of Object.values(COLLECTION_TABLE_MAP)) {
    const existingCols = colsByTable.get(cfg.table.toLowerCase());
    if (!existingCols || !existingCols.has("id") || !existingCols.has("data")) {
      return false;
    }
    for (const meta of Object.values(cfg.columns)) {
      if (!existingCols.has(meta.col.toLowerCase())) {
        return false;
      }
    }
  }
  return true;
}

async function ensurePrimarySchemaOnly(): Promise<boolean> {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider === "firebase" || cfg.provider === "none" || !cfg.connectionUrl) return false;

  const cacheKey = `${cfg.provider}::${cfg.connectionUrl}`;
  if (!global._sqlSchemaPromise || global._sqlSchemaKey !== cacheKey) {
    global._sqlSchemaKey = cacheKey;
    global._sqlSchemaPromise = (async () => {
      const allStatements = splitSqlStatements(getSchemaSql(cfg.provider));
      const indexStatements = allStatements.filter((s) => /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(s));
      const nonIndexStatements = allStatements.filter((s) => !/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(s));

      if (cfg.provider === "sqlite") {
        const db = await getSqliteDb();
        if (!db || !global._sqliteDbPath) throw new Error("SQLite database unavailable.");
        for (const stmt of nonIndexStatements) {
          db.run(stmt);
        }
        await migrateExistingTableColumns("sqlite", { sqliteDb: db, sqlitePath: global._sqliteDbPath });
        for (const stmt of indexStatements) {
          try {
            db.run(stmt);
          } catch {
            // Skip duplicate or incompatible pre-existing index safely
          }
        }
        persistSqliteDb(db, global._sqliteDbPath);
      } else if (cfg.provider === "mysql") {
        const pool = getMysqlPool();
        if (!pool) throw new Error("MySQL pool unavailable.");
        const [colRows] = await pool.query(
          `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS col FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE()`,
        );
        const colsByTable = new Map<string, Set<string>>();
        for (const r of colRows as Array<{ tbl?: string; col?: string }>) {
          const t = String(r.tbl || "").toLowerCase();
          const c = String(r.col || "").toLowerCase();
          if (!t || !c) continue;
          if (!colsByTable.has(t)) colsByTable.set(t, new Set());
          colsByTable.get(t)!.add(c);
        }
        if (areAllExpectedColumnsPresent(colsByTable)) {
          return;
        }
        for (const stmt of nonIndexStatements) {
          await pool.query(stmt);
        }
        await migrateExistingTableColumns("mysql", { mysqlPool: pool });
        for (const stmt of indexStatements) {
          await pool.query(stmt).catch(() => {});
        }
      } else {
        const pool = getPgPool();
        if (!pool) throw new Error("PostgreSQL pool unavailable.");
        const colRes = await pool.query(
          `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = ANY(current_schemas(false))`,
        );
        const colsByTable = new Map<string, Set<string>>();
        for (const r of colRes.rows as Array<{ table_name?: string; column_name?: string }>) {
          const t = String(r.table_name || "").toLowerCase();
          const c = String(r.column_name || "").toLowerCase();
          if (!t || !c) continue;
          if (!colsByTable.has(t)) colsByTable.set(t, new Set());
          colsByTable.get(t)!.add(c);
        }
        if (areAllExpectedColumnsPresent(colsByTable)) {
          return;
        }
        if (nonIndexStatements.length > 0) {
          try {
            await pool.query(`${nonIndexStatements.join(";\n")};`);
          } catch {
            for (const stmt of nonIndexStatements) {
              await pool.query(stmt);
            }
          }
        }
        await migrateExistingTableColumns(cfg.provider, { pgPool: pool });
        if (indexStatements.length > 0) {
          try {
            await pool.query(`${indexStatements.join(";\n")};`);
          } catch {
            for (const stmt of indexStatements) {
              await pool.query(stmt).catch(() => {});
            }
          }
        }
      }
    })().catch((err) => {
      global._sqlSchemaPromise = undefined;
      throw err;
    });
  }
  await global._sqlSchemaPromise;
  return true;
}

export async function ensureNeonSchema(): Promise<boolean> {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider === "firebase" || cfg.provider === "none" || !cfg.connectionUrl) return false;

  if (!global._backupSqliteDb || !global._backupMirrorSchemaReadyPath) {
    await getSqliteMirrorDb();
  }
  if (global._primaryFailoverActive) {
    return true;
  }

  try {
    return await ensurePrimarySchemaOnly();
  } catch (err) {
    if (isFailoverWorthyError(err)) {
      activateFailover(err);
      return true;
    }
    throw err;
  }
}

export function resetSqlPoolCache(): void {
  if (global._sqliteDbPath) {
    flushPendingSqlitePersistsSync(global._sqliteDbPath);
    cancelPendingSqlitePersist(global._sqliteDbPath);
  }
  if (global._pgPool) {
    global._pgPool.end().catch(() => {});
    global._pgPool = undefined;
  }
  if (global._mysqlPool) {
    global._mysqlPool.end().catch(() => {});
    global._mysqlPool = undefined;
  }
  if (global._sqliteDb) {
    try {
      global._sqliteDb.close();
    } catch {
      // ignore close error
    }
    global._sqliteDb = undefined;
  }
  if (global._extraPgPools) {
    for (const pool of global._extraPgPools.values()) {
      pool.end().catch(() => {});
    }
    global._extraPgPools.clear();
  }
  if (global._extraMysqlPools) {
    for (const pool of global._extraMysqlPools.values()) {
      pool.end().catch(() => {});
    }
    global._extraMysqlPools.clear();
  }
  if (global._extraSqliteDbs) {
    for (const [dbPath, db] of global._extraSqliteDbs.entries()) {
      flushPendingSqlitePersistsSync(dbPath);
      cancelPendingSqlitePersist(dbPath);
      try {
        db.close();
      } catch {
        // ignore close error
      }
    }
    global._extraSqliteDbs.clear();
  }
  global._extraSchemaPromises?.clear();
  global._pgPoolKey = undefined;
  global._mysqlPoolKey = undefined;
  global._sqliteDbPath = undefined;
  global._sqlSchemaKey = undefined;
  global._sqlSchemaPromise = undefined;
  global._primaryFailoverActive = false;
  global._lastPrimaryError = "";
  global._inFlightOutboxByCollection = undefined;
  resetSqliteMirrorCache();
}

export async function resetMirrorOnDatabaseSwitch(): Promise<void> {
  try {
    await clearMirrorOutbox();
    await setMirrorStates({
      last_primary_error: "",
      last_sync_at: "",
      last_push_at: "",
      last_pull_at: "",
    });
  } catch {
    // ignore errors when resetting mirror state
  }
  resetSqlPoolCache();
}

function replaceUrlHostname(rawUrl: string, targetHost: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() === targetHost.toLowerCase()) return null;
    parsed.hostname = targetHost;
    return parsed.toString();
  } catch {
    return null;
  }
}

function stripSslModeParam(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete("sslmode");
    parsed.searchParams.delete("ssl");
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function extractDatabaseNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const db = decodeURIComponent(parsed.pathname.replace(/^\/+/, "").split("/")[0] || "").trim();
    return /^[a-zA-Z0-9_$-]{1,63}$/.test(db) ? db : "";
  } catch {
    return "";
  }
}

function isSslUnsupportedError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || "").toLowerCase();
  return (
    msg.includes("does not support ssl") ||
    msg.includes("does not support secure connection") ||
    msg.includes("ssl is not enabled") ||
    msg.includes("no pg_hba.conf entry") ||
    msg.includes("self-signed")
  );
}

function isLocalRefusedError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || "");
  return code === "ECONNREFUSED" || code === "ETIMEDOUT";
}

async function ensureLocalDatabaseExists(
  provider: DbProvider,
  connectionUrl: string,
  useSsl: boolean,
): Promise<boolean> {
  if (!isLocalDatabaseUrl(connectionUrl)) return false;
  const dbName = extractDatabaseNameFromUrl(connectionUrl);
  if (!dbName) return false;

  if (provider === "mysql") {
    const adminUrl = new URL(connectionUrl);
    adminUrl.pathname = "/";
    const conn = await mysql.createConnection({
      uri: adminUrl.toString(),
      connectTimeout: 10000,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
    try {
      await conn.query(
        `CREATE DATABASE IF NOT EXISTS \`${dbName.replace(/`/g, "")}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      );
      return true;
    } finally {
      await conn.end().catch(() => {});
    }
  }

  if (dbName === "postgres") return false;
  const adminUrl = new URL(connectionUrl);
  adminUrl.pathname = "/postgres";
  const adminPool = new Pool({
    connectionString: adminUrl.toString(),
    max: 1,
    connectionTimeoutMillis: 10000,
    statement_timeout: 10000,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });
  try {
    const existsRes = await adminPool.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [dbName]);
    if (existsRes.rowCount === 0) {
      await adminPool.query(`CREATE DATABASE "${dbName.replace(/"/g, "")}"`);
      return true;
    }
    return false;
  } finally {
    await adminPool.end().catch(() => {});
  }
}

export function maskEmailHint(rawEmail: unknown): string {
  const email = String(rawEmail || "").trim().toLowerCase();
  const atIdx = email.indexOf("@");
  if (atIdx <= 0) return "";
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (!domain) return "";
  const maskedLocal =
    local.length <= 2
      ? `${local[0] || "*"}*`
      : `${local.slice(0, 2)}${"*".repeat(Math.min(Math.max(local.length - 3, 2), 6))}${local.slice(-1)}`;
  return `${maskedLocal}@${domain}`;
}

function collectMaskedSuperAdminHints(rows: Array<{ email?: unknown; data?: unknown }>): string[] {
  const hints = new Set<string>();
  for (const row of rows) {
    let rawEmail = row?.email;
    if (!rawEmail && row?.data) {
      try {
        const parsed = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
        if (parsed && typeof parsed === "object") {
          rawEmail = (parsed as Record<string, unknown>).email;
        }
      } catch {
        // ignore invalid JSON
      }
    }
    const hint = maskEmailHint(rawEmail);
    if (hint) hints.add(hint);
    if (hints.size >= 5) break;
  }
  return [...hints];
}

async function withHardTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          try {
            onTimeout?.();
          } catch {
            // ignore cleanup errors
          }
          const err = new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s. Verify your database host, port, credentials, and SSL setting.`);
          (err as { code?: string }).code = "ETIMEDOUT";
          reject(err);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function probeSqlOnce(
  provider: DbProvider,
  connectionUrl: string,
  useSsl: boolean,
  timeoutMs = 15000,
  skipTableAndUserProbe = false,
): Promise<{
  latencyMs: number;
  existingTables: number;
  hasExistingUsers: boolean;
  existingSuperAdminCount: number;
  existingSuperAdminHints: string[];
}> {
  const started = Date.now();
  if (provider === "mysql") {
    let connRef: MysqlPoolConnection | Awaited<ReturnType<typeof mysql.createConnection>> | null = null;
    const runMysqlProbe = async () => {
      const conn = await mysql.createConnection({
        uri: connectionUrl,
        connectTimeout: timeoutMs,
        ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
      });
      connRef = conn;
      try {
        await conn.query("SELECT 1");
        if (skipTableAndUserProbe) {
          return {
            latencyMs: Date.now() - started,
            existingTables: 0,
            hasExistingUsers: false,
            existingSuperAdminCount: 0,
            existingSuperAdminHints: [],
          };
        }
        await conn.query("CREATE TEMPORARY TABLE _sfm_install_probe (id INT)");
        await conn.query("DROP TEMPORARY TABLE _sfm_install_probe");
        const [tablesRows] = await conn.query(
          `SELECT COUNT(*) AS cnt FROM information_schema.tables WHERE table_schema = DATABASE()`,
        );
        const existingTables = Number((tablesRows as Array<{ cnt?: number }>)[0]?.cnt || 0);
        let hasExistingUsers = false;
        let existingSuperAdminCount = 0;
        let existingSuperAdminHints: string[] = [];
        try {
          const [cntRows] = await conn.query(`SELECT COUNT(*) AS cnt FROM users`);
          hasExistingUsers = Number((cntRows as Array<{ cnt?: number }>)[0]?.cnt || 0) > 0;
          if (hasExistingUsers) {
            try {
              const [saCntRows] = await conn.query(
                `SELECT COUNT(*) AS cnt FROM users WHERE LOWER(COALESCE(role, '')) = 'super_admin'`,
              );
              existingSuperAdminCount = Number((saCntRows as Array<{ cnt?: number }>)[0]?.cnt || 0);
              if (existingSuperAdminCount > 0) {
                const [saRows] = await conn.query(
                  `SELECT email, data FROM users WHERE LOWER(COALESCE(role, '')) = 'super_admin' LIMIT 10`,
                );
                existingSuperAdminHints = collectMaskedSuperAdminHints(
                  saRows as Array<{ email?: unknown; data?: unknown }>,
                );
              }
            } catch {
              const [userRows] = await conn.query(`SELECT * FROM users LIMIT 200`);
              const hydratedUsers = (userRows as Array<Record<string, unknown>>).map((row) =>
                hydrateRowDataFromSqlRecord("users", row),
              );
              const saRows = hydratedUsers.filter((u) => String(u.role || "").toLowerCase() === "super_admin");
              existingSuperAdminCount = saRows.length;
              if (existingSuperAdminCount > 0) {
                existingSuperAdminHints = collectMaskedSuperAdminHints(
                  saRows.slice(0, 10).map((u) => ({ email: u.email, data: u })),
                );
              }
            }
          }
        } catch {
          hasExistingUsers = false;
          existingSuperAdminCount = 0;
          existingSuperAdminHints = [];
        }
        return {
          latencyMs: Date.now() - started,
          existingTables,
          hasExistingUsers,
          existingSuperAdminCount,
          existingSuperAdminHints,
        };
      } finally {
        await conn.end().catch(() => {});
      }
    };
    return withHardTimeout(runMysqlProbe(), timeoutMs + 2500, "MySQL database probe", () => {
      try {
        (connRef as { destroy?: () => void } | null)?.destroy?.();
      } catch {
        // ignore
      }
    });
  }

  const tempPool = new Pool({
    connectionString: connectionUrl,
    max: 1,
    connectionTimeoutMillis: timeoutMs,
    statement_timeout: timeoutMs,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });
  const runPgProbe = async () => {
    try {
      await tempPool.query("SELECT 1");
      if (skipTableAndUserProbe) {
        return {
          latencyMs: Date.now() - started,
          existingTables: 0,
          hasExistingUsers: false,
          existingSuperAdminCount: 0,
          existingSuperAdminHints: [],
        };
      }
      await tempPool.query("CREATE TEMP TABLE _sfm_install_probe (id INT)");
      await tempPool.query("DROP TABLE _sfm_install_probe");
      const tablesRes = await tempPool.query(
        `SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = ANY(current_schemas(false))`,
      );
      const existingTables = Number(tablesRes.rows[0]?.cnt || 0);
      let hasExistingUsers = false;
      let existingSuperAdminCount = 0;
      let existingSuperAdminHints: string[] = [];
      try {
        const cntRes = await tempPool.query(`SELECT COUNT(*)::int AS cnt FROM users`);
        hasExistingUsers = Number(cntRes.rows[0]?.cnt || 0) > 0;
        if (hasExistingUsers) {
          try {
            const saCntRes = await tempPool.query(
              `SELECT COUNT(*)::int AS cnt FROM users WHERE LOWER(COALESCE(role, '')) = 'super_admin'`,
            );
            existingSuperAdminCount = Number(saCntRes.rows[0]?.cnt || 0);
            if (existingSuperAdminCount > 0) {
              const saRes = await tempPool.query(
                `SELECT email, data FROM users WHERE LOWER(COALESCE(role, '')) = 'super_admin' LIMIT 10`,
              );
              existingSuperAdminHints = collectMaskedSuperAdminHints(
                saRes.rows as Array<{ email?: unknown; data?: unknown }>,
              );
            }
          } catch {
            const userRes = await tempPool.query(`SELECT * FROM users LIMIT 200`);
            const hydratedUsers = (userRes.rows as Array<Record<string, unknown>>).map((row) =>
              hydrateRowDataFromSqlRecord("users", row),
            );
            const saRows = hydratedUsers.filter((u) => String(u.role || "").toLowerCase() === "super_admin");
            existingSuperAdminCount = saRows.length;
            if (existingSuperAdminCount > 0) {
              existingSuperAdminHints = collectMaskedSuperAdminHints(
                saRows.slice(0, 10).map((u) => ({ email: u.email, data: u })),
              );
            }
          }
        }
      } catch {
        hasExistingUsers = false;
        existingSuperAdminCount = 0;
        existingSuperAdminHints = [];
      }
      return {
        latencyMs: Date.now() - started,
        existingTables,
        hasExistingUsers,
        existingSuperAdminCount,
        existingSuperAdminHints,
      };
    } finally {
      await tempPool.end().catch(() => {});
    }
  };
  return withHardTimeout(runPgProbe(), timeoutMs + 2500, "PostgreSQL database probe", () => {
    tempPool.end().catch(() => {});
  });
}

export async function testSqlConnection(input: {
  provider: DbProvider;
  connectionUrl: string;
  ssl?: boolean;
  skipTableAndUserProbe?: boolean;
}): Promise<{
  ok: true;
  latencyMs: number;
  existingTables: number;
  hasExistingUsers: boolean;
  existingSuperAdminCount: number;
  existingSuperAdminHints: string[];
  effectiveConnectionUrl: string;
  effectiveSsl: boolean;
  databaseCreated: boolean;
}> {
  if (input.provider === "sqlite") {
    const started = Date.now();
    const dbPath = extractSqlitePathFromUrl(input.connectionUrl);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const SQL = await getSqlJsEngine();
    const fileExisted = fs.existsSync(dbPath);
    const existingBuf = fileExisted ? fs.readFileSync(dbPath) : undefined;
    const tempDb = existingBuf && existingBuf.length > 0 ? new SQL.Database(existingBuf) : new SQL.Database();
    try {
      tempDb.exec("SELECT 1;");
      if (input.skipTableAndUserProbe) {
        if (!fileExisted) {
          persistSqliteDb(tempDb, dbPath, { immediate: true });
        }
        return {
          ok: true,
          latencyMs: Date.now() - started,
          existingTables: 0,
          hasExistingUsers: false,
          existingSuperAdminCount: 0,
          existingSuperAdminHints: [],
          effectiveConnectionUrl: `sqlite:${dbPath}`,
          effectiveSsl: false,
          databaseCreated: !fileExisted,
        };
      }
      tempDb.exec("CREATE TEMP TABLE _sfm_install_probe (id INTEGER);");
      tempDb.exec("DROP TABLE _sfm_install_probe;");
      const tablesRows = sqliteQueryAll(
        tempDb,
        `SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
      );
      const existingTables = Number(tablesRows[0]?.cnt || 0);
      let hasExistingUsers = false;
      let existingSuperAdminCount = 0;
      let existingSuperAdminHints: string[] = [];
      try {
        const userRows = sqliteQueryAll(tempDb, `SELECT COUNT(*) AS cnt FROM users`);
        hasExistingUsers = Number(userRows[0]?.cnt || 0) > 0;
        if (hasExistingUsers) {
          const saCountRows = sqliteQueryAll(
            tempDb,
            `SELECT COUNT(*) AS cnt FROM users WHERE lower(coalesce(role, '')) = 'super_admin'`,
          );
          existingSuperAdminCount = Number(saCountRows[0]?.cnt || 0);
          if (existingSuperAdminCount > 0) {
            const saRows = sqliteQueryAll(
              tempDb,
              `SELECT email, data FROM users WHERE lower(coalesce(role, '')) = 'super_admin' LIMIT 10`,
            );
            existingSuperAdminHints = collectMaskedSuperAdminHints(
              saRows as Array<{ email?: unknown; data?: unknown }>,
            );
          }
        }
      } catch {
        hasExistingUsers = false;
        existingSuperAdminCount = 0;
        existingSuperAdminHints = [];
      }
      if (!fileExisted) {
        persistSqliteDb(tempDb, dbPath, { immediate: true });
      }
      return {
        ok: true,
        latencyMs: Date.now() - started,
        existingTables,
        hasExistingUsers,
        existingSuperAdminCount,
        existingSuperAdminHints,
        effectiveConnectionUrl: `sqlite:${dbPath}`,
        effectiveSsl: false,
        databaseCreated: !fileExisted,
      };
    } finally {
      tempDb.close();
    }
  }

  const isLocal = isLocalDatabaseUrl(input.connectionUrl);
  const initialSsl = resolveSslPreference(input.connectionUrl, input.ssl);

  const candidates: Array<{ url: string; ssl: boolean }> = [{ url: input.connectionUrl, ssl: initialSsl }];
  if (isLocal) {
    if (initialSsl) {
      candidates.push({ url: stripSslModeParam(input.connectionUrl), ssl: false });
    }
    const ipv4Alt = replaceUrlHostname(input.connectionUrl, "127.0.0.1");
    if (ipv4Alt) {
      candidates.push({ url: ipv4Alt, ssl: initialSsl });
      if (initialSsl) {
        candidates.push({ url: stripSslModeParam(ipv4Alt), ssl: false });
      }
    }
  }

  const probeTimeoutMs = isLocal ? 5000 : 18000;
  let lastError: unknown = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    try {
      const res = await probeSqlOnce(
        input.provider,
        candidate.url,
        candidate.ssl,
        probeTimeoutMs,
        Boolean(input.skipTableAndUserProbe),
      );
      return {
        ok: true,
        ...res,
        effectiveConnectionUrl: candidate.url,
        effectiveSsl: candidate.ssl,
        databaseCreated: false,
      };
    } catch (err: unknown) {
      lastError = err;
      const code = String((err as { code?: string })?.code || "");
      const errno = Number((err as { errno?: number })?.errno || 0);
      const isMissingLocalDb =
        isLocal &&
        ((input.provider === "mysql" && (code === "ER_BAD_DB_ERROR" || errno === 1049)) ||
          (input.provider !== "mysql" && code === "3D000"));
      if (isMissingLocalDb) {
        const created = await ensureLocalDatabaseExists(input.provider, candidate.url, candidate.ssl).catch(() => false);
        if (created) {
          const res = await probeSqlOnce(
            input.provider,
            candidate.url,
            candidate.ssl,
            probeTimeoutMs,
            Boolean(input.skipTableAndUserProbe),
          );
          return {
            ok: true,
            ...res,
            effectiveConnectionUrl: candidate.url,
            effectiveSsl: candidate.ssl,
            databaseCreated: true,
          };
        }
      }
      if (isLocal && (isSslUnsupportedError(err) || isLocalRefusedError(err)) && i < candidates.length - 1) {
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Database connection test failed.");
}

async function queryPrimaryCollectionRows(
  collectionName: string,
  filters: QueryFilter[] = [],
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const provider = getActiveDbProvider();
  const cfg = getTableConfig(collectionName);

  if (provider === "sqlite") {
    const db = await getSqliteDb();
    if (!db) throw new Error("SQLite database is not configured.");

    const whereClauses: string[] = [];
    const params: SqlValue[] = [];

    for (const filter of filters) {
      const field = validateFieldName(filter.field);
      const colMeta = field === "__name__" || field === "id" ? { col: "id", type: "text" as const } : cfg.columns[field];
      const jsonPath = `$.${field}`;

      if (filter.op === "==" && filter.value === null) {
        if (colMeta) {
          whereClauses.push(`${colMeta.col} IS NULL`);
        } else {
          params.push(jsonPath);
          whereClauses.push(`json_extract(data, ?) IS NULL`);
        }
        continue;
      }

      if (filter.op === "!=" && filter.value === null) {
        if (colMeta) {
          whereClauses.push(`${colMeta.col} IS NOT NULL`);
        } else {
          params.push(jsonPath);
          whereClauses.push(`json_extract(data, ?) IS NOT NULL`);
        }
        continue;
      }

      const opSql =
        filter.op === "==" ? "="
        : filter.op === "!=" ? "<>"
        : filter.op === "<" ? "<"
        : filter.op === "<=" ? "<="
        : filter.op === ">" ? ">"
        : filter.op === ">=" ? ">="
        : filter.op === "in" ? "IN"
        : null;

      if (!opSql) throw new Error(`Unsupported operator: ${filter.op}`);

      if (filter.op === "in") {
        const arr = Array.isArray(filter.value) ? filter.value.map(String) : [];
        if (arr.length === 0) return [];
        const placeholders = arr.map(() => "?").join(", ");
        if (colMeta) {
          params.push(...arr, jsonPath, ...arr);
          whereClauses.push(
            `(CAST(${colMeta.col} AS TEXT) IN (${placeholders}) OR (${colMeta.col} IS NULL AND CAST(json_extract(data, ?) AS TEXT) IN (${placeholders})))`,
          );
        } else {
          params.push(jsonPath, ...arr);
          whereClauses.push(`CAST(json_extract(data, ?) AS TEXT) IN (${placeholders})`);
        }
        continue;
      }

      if (colMeta) {
        if (collectionName === "users" && field === "email" && (filter.op === "==" || filter.op === "!=")) {
          params.push(jsonPath, String(filter.value ?? "").trim().toLowerCase());
          whereClauses.push(
            `LOWER(COALESCE(NULLIF(TRIM(${colMeta.col}), ''), json_extract(data, ?), '')) ${opSql} ?`,
          );
        } else {
          const coerced = coerceColumnValue(filter.value, colMeta.type, "sqlite") as SqlValue;
          params.push(coerced, jsonPath, coerced);
          whereClauses.push(
            `(${colMeta.col} ${opSql} ? OR (${colMeta.col} IS NULL AND json_extract(data, ?) ${opSql} ?))`,
          );
        }
      } else if (typeof filter.value === "number") {
        params.push(jsonPath, filter.value);
        whereClauses.push(`CAST(json_extract(data, ?) AS REAL) ${opSql} ?`);
      } else if (typeof filter.value === "boolean") {
        params.push(jsonPath, filter.value ? 1 : 0);
        whereClauses.push(`json_extract(data, ?) ${opSql} ?`);
      } else {
        params.push(jsonPath, String(filter.value ?? ""));
        whereClauses.push(`CAST(json_extract(data, ?) AS TEXT) ${opSql} ?`);
      }
    }

    const sql = `SELECT * FROM ${cfg.table}${whereClauses.length ? ` WHERE ${whereClauses.join(" AND ")}` : ""}`;
    const rows = sqliteQueryAll(db, sql, params);
    return rows.map((row) => ({
      id: String(row.id),
      data: hydrateRowDataFromSqlRecord(collectionName, row),
    }));
  }

  if (provider === "mysql") {
    const pool = getMysqlPool();
    if (!pool) throw new Error("MySQL database is not configured.");

    const whereClauses: string[] = [];
    const params: unknown[] = [];

    for (const filter of filters) {
      const field = validateFieldName(filter.field);
      const colMeta = field === "__name__" || field === "id" ? { col: "id", type: "text" as const } : cfg.columns[field];
      const jsonPath = `$.${field}`;

      if (filter.op === "==" && filter.value === null) {
        if (colMeta) {
          params.push(jsonPath);
          whereClauses.push(`(${colMeta.col} IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IS NULL)`);
        } else {
          params.push(jsonPath);
          whereClauses.push(`JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IS NULL`);
        }
        continue;
      }

      if (filter.op === "!=" && filter.value === null) {
        if (colMeta) {
          params.push(jsonPath);
          whereClauses.push(`(${colMeta.col} IS NOT NULL OR JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IS NOT NULL)`);
        } else {
          params.push(jsonPath);
          whereClauses.push(`JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IS NOT NULL`);
        }
        continue;
      }

      const opSql =
        filter.op === "==" ? "="
        : filter.op === "!=" ? "<>"
        : filter.op === "<" ? "<"
        : filter.op === "<=" ? "<="
        : filter.op === ">" ? ">"
        : filter.op === ">=" ? ">="
        : filter.op === "in" ? "IN"
        : null;

      if (!opSql) throw new Error(`Unsupported operator: ${filter.op}`);

      if (filter.op === "in") {
        const arr = Array.isArray(filter.value) ? filter.value.map(String) : [];
        if (arr.length === 0) return [];
        const placeholders = arr.map(() => "?").join(", ");
        if (colMeta) {
          params.push(...arr, jsonPath, ...arr);
          whereClauses.push(
            `(${colMeta.col} IN (${placeholders}) OR (${colMeta.col} IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IN (${placeholders})))`,
          );
        } else {
          params.push(jsonPath, ...arr);
          whereClauses.push(`JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IN (${placeholders})`);
        }
        continue;
      }

      if (colMeta) {
        if (collectionName === "users" && field === "email" && (filter.op === "==" || filter.op === "!=")) {
          params.push(jsonPath, String(filter.value ?? "").trim().toLowerCase());
          whereClauses.push(
            `LOWER(COALESCE(NULLIF(TRIM(${colMeta.col}), ''), JSON_UNQUOTE(JSON_EXTRACT(data, ?)), '')) ${opSql} ?`,
          );
        } else {
          const coerced = coerceColumnValue(filter.value, colMeta.type, "mysql");
          params.push(coerced, jsonPath, coerced);
          whereClauses.push(
            `(${colMeta.col} ${opSql} ? OR (${colMeta.col} IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(data, ?)) ${opSql} ?))`,
          );
        }
      } else if (typeof filter.value === "number") {
        params.push(jsonPath, filter.value);
        whereClauses.push(`CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(data, ?)), '') AS DECIMAL(18,4)) ${opSql} ?`);
      } else if (typeof filter.value === "boolean") {
        params.push(jsonPath, filter.value ? "true" : "false");
        whereClauses.push(`LOWER(JSON_UNQUOTE(JSON_EXTRACT(data, ?))) ${opSql} ?`);
      } else {
        params.push(jsonPath, String(filter.value ?? ""));
        whereClauses.push(`JSON_UNQUOTE(JSON_EXTRACT(data, ?)) ${opSql} ?`);
      }
    }

    const sql = `SELECT * FROM ${cfg.table}${whereClauses.length ? ` WHERE ${whereClauses.join(" AND ")}` : ""}`;
    const [rows] = await pool.query(sql, params);
    return (rows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      data: hydrateRowDataFromSqlRecord(collectionName, row),
    }));
  }

  const pool = getPgPool();
  if (!pool) throw new Error("SQL database is not configured.");

  const whereClauses: string[] = [];
  const params: unknown[] = [];

  for (const filter of filters) {
    const field = validateFieldName(filter.field);
    const colMeta = field === "__name__" || field === "id" ? { col: "id", type: "text" as const } : cfg.columns[field];

    if (filter.op === "==" && filter.value === null) {
      if (colMeta) {
        params.push(field);
        whereClauses.push(`(${colMeta.col} IS NULL AND (data->>$${params.length}) IS NULL)`);
      } else {
        params.push(field);
        whereClauses.push(`(data->>$${params.length}) IS NULL`);
      }
      continue;
    }

    if (filter.op === "!=" && filter.value === null) {
      if (colMeta) {
        params.push(field);
        whereClauses.push(`(${colMeta.col} IS NOT NULL OR (data->>$${params.length}) IS NOT NULL)`);
      } else {
        params.push(field);
        whereClauses.push(`(data->>$${params.length}) IS NOT NULL`);
      }
      continue;
    }

    const opSql =
      filter.op === "==" ? "="
      : filter.op === "!=" ? "<>"
      : filter.op === "<" ? "<"
      : filter.op === "<=" ? "<="
      : filter.op === ">" ? ">"
      : filter.op === ">=" ? ">="
      : filter.op === "in" ? "ANY"
      : null;

    if (!opSql) throw new Error(`Unsupported operator: ${filter.op}`);

    if (filter.op === "in") {
      const arr = Array.isArray(filter.value) ? filter.value.map(String) : [];
      if (arr.length === 0) return [];
      if (colMeta) {
        params.push(arr, field);
        whereClauses.push(
          `(${colMeta.col}::text = ANY($${params.length - 1}::text[]) OR (${colMeta.col} IS NULL AND data->>$${params.length} = ANY($${params.length - 1}::text[])))`,
        );
      } else {
        params.push(field, arr);
        whereClauses.push(`data->>$${params.length - 1} = ANY($${params.length}::text[])`);
      }
      continue;
    }

    if (colMeta) {
      if (collectionName === "users" && field === "email" && (filter.op === "==" || filter.op === "!=")) {
        params.push(String(filter.value ?? "").trim().toLowerCase());
        whereClauses.push(
          `LOWER(COALESCE(NULLIF(TRIM(${colMeta.col}), ''), data->>'email', '')) ${opSql} $${params.length}`,
        );
      } else {
        const coerced = coerceColumnValue(filter.value, colMeta.type, "pg");
        if (colMeta.type === "int" || colMeta.type === "numeric") {
          params.push(coerced, field);
          const colIdx = params.length - 1;
          const fieldIdx = params.length;
          whereClauses.push(
            `(${colMeta.col} ${opSql} $${colIdx} OR (${colMeta.col} IS NULL AND CASE WHEN COALESCE(data->>$${fieldIdx}, '') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (data->>$${fieldIdx})::numeric ${opSql} $${colIdx} ELSE FALSE END))`,
          );
        } else if (colMeta.type === "bool") {
          params.push(coerced, field);
          const colIdx = params.length - 1;
          const fieldIdx = params.length;
          whereClauses.push(
            `(${colMeta.col} ${opSql} $${colIdx} OR (${colMeta.col} IS NULL AND LOWER(COALESCE(data->>$${fieldIdx}, '')) IN ('true', 't', '1', 'false', 'f', '0') AND (data->>$${fieldIdx})::boolean ${opSql} $${colIdx}))`,
          );
        } else {
          params.push(coerced, field);
          const colIdx = params.length - 1;
          const fieldIdx = params.length;
          whereClauses.push(
            `(${colMeta.col} ${opSql} $${colIdx} OR (${colMeta.col} IS NULL AND (data->>$${fieldIdx}) ${opSql} $${colIdx}::text))`,
          );
        }
      }
    } else {
      params.push(field);
      const fieldIdx = params.length;
      if (typeof filter.value === "number") {
        params.push(filter.value);
        whereClauses.push(
          `(CASE WHEN COALESCE(data->>$${fieldIdx}, '') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (data->>$${fieldIdx})::numeric ${opSql} $${params.length} ELSE FALSE END)`,
        );
      } else if (typeof filter.value === "boolean") {
        params.push(filter.value);
        whereClauses.push(
          `(LOWER(COALESCE(data->>$${fieldIdx}, '')) IN ('true', 't', '1', 'false', 'f', '0') AND (data->>$${fieldIdx})::boolean ${opSql} $${params.length})`,
        );
      } else {
        params.push(String(filter.value ?? ""));
        whereClauses.push(`data->>$${fieldIdx} ${opSql} $${params.length}`);
      }
    }
  }

  const sql = `SELECT * FROM ${cfg.table}${whereClauses.length ? ` WHERE ${whereClauses.join(" AND ")}` : ""}`;
  const result = await pool.query(sql, params);
  return result.rows.map((row) => ({
    id: String(row.id),
    data: hydrateRowDataFromSqlRecord(collectionName, row as Record<string, unknown>),
  }));
}

function normalizeCompareFieldValue(v: unknown): unknown {
  if (v && typeof v === "object" && "__type" in (v as Record<string, unknown>)) {
    const obj = v as Record<string, unknown>;
    if (typeof obj.ms === "number") return obj.ms;
    if (typeof obj.iso === "string") {
      const parsed = Date.parse(obj.iso);
      return Number.isFinite(parsed) ? parsed : obj.iso;
    }
    if (typeof obj.seconds === "number") return obj.seconds * 1000;
  }
  return v;
}

function matchesQueryFilters(docData: Record<string, unknown>, docId: string, filters: QueryFilter[]): boolean {
  for (const filter of filters) {
    const rawLeft = filter.field === "__name__" || filter.field === "id" ? docId : docData[filter.field];
    if (filter.op === "==" && filter.value === null) {
      if (rawLeft !== null && rawLeft !== undefined) return false;
      continue;
    }
    if (filter.op === "!=" && filter.value === null) {
      if (rawLeft === null || rawLeft === undefined) return false;
      continue;
    }
    if (filter.op === "in") {
      const arr = Array.isArray(filter.value) ? filter.value.map(String) : [];
      if (!arr.includes(String(rawLeft ?? ""))) return false;
      continue;
    }
    const left = normalizeCompareFieldValue(rawLeft);
    const right = normalizeCompareFieldValue(filter.value);
    if (filter.op === "==") {
      if (String(left ?? "") !== String(right ?? "")) return false;
    } else if (filter.op === "!=") {
      if (String(left ?? "") === String(right ?? "")) return false;
    } else if (typeof left === "number" && typeof right === "number") {
      if (filter.op === "<" && !(left < right)) return false;
      if (filter.op === "<=" && !(left <= right)) return false;
      if (filter.op === ">" && !(left > right)) return false;
      if (filter.op === ">=" && !(left >= right)) return false;
    } else {
      const l = String(left ?? "");
      const r = String(right ?? "");
      if (filter.op === "<" && !(l < r)) return false;
      if (filter.op === "<=" && !(l <= r)) return false;
      if (filter.op === ">" && !(l > r)) return false;
      if (filter.op === ">=" && !(l >= r)) return false;
    }
  }
  return true;
}

async function getPendingItemsForCollection(collectionName: string): Promise<SyncOutboxItem[]> {
  const inFlight = global._inFlightOutboxByCollection?.get(collectionName) || [];
  const queued = await getMirrorOutboxForCollection(collectionName);
  if (!inFlight.length) return queued;
  if (!queued.length) return inFlight;
  return [...inFlight, ...queued].sort((a, b) => a.seq - b.seq);
}

async function overlayOutboxOnRows(
  collectionName: string,
  rows: Array<{ id: string; data: Record<string, unknown> }>,
  filters: QueryFilter[],
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const pending = await getPendingItemsForCollection(collectionName);
  if (!pending.length) return rows;

  const byId = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    byId.set(row.id, row.data);
  }

  for (const item of pending) {
    if (item.op === "delete") {
      byId.delete(item.docId);
    } else if (item.op === "delete_collection") {
      const preserve = new Set(item.preserveIds || []);
      for (const existingId of Array.from(byId.keys())) {
        if (!preserve.has(existingId)) {
          byId.delete(existingId);
        }
      }
    } else if (item.op === "upsert" && item.payload) {
      byId.set(item.docId, item.payload);
    }
  }

  const out: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const [id, data] of byId.entries()) {
    if (matchesQueryFilters(data, id, filters)) {
      out.push({ id, data });
    }
  }
  return out;
}

export async function queryCollectionRows(
  collectionName: string,
  filters: QueryFilter[] = [],
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  await ensureNeonSchema();
  if (!isSqlMode()) {
    return mirrorQueryCollectionRows(collectionName, filters);
  }
  if (global._primaryFailoverActive) {
    return mirrorQueryCollectionRows(collectionName, filters);
  }
  try {
    const rows = await queryPrimaryCollectionRows(collectionName, filters);
    return await overlayOutboxOnRows(collectionName, rows, filters);
  } catch (err) {
    if (isFailoverWorthyError(err)) {
      activateFailover(err);
      return mirrorQueryCollectionRows(collectionName, filters);
    }
    throw err;
  }
}

async function getPrimaryDocumentRow(
  collectionName: string,
  docId: string,
): Promise<{ id: string; exists: boolean; data: Record<string, unknown> | null }> {
  const provider = getActiveDbProvider();
  const cfg = getTableConfig(collectionName);

  if (provider === "sqlite") {
    const db = await getSqliteDb();
    if (!db) throw new Error("SQLite database is not configured.");
    const list = sqliteQueryAll(db, `SELECT * FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
    if (!list.length) {
      return { id: docId, exists: false, data: null };
    }
    return {
      id: String(list[0].id),
      exists: true,
      data: hydrateRowDataFromSqlRecord(collectionName, list[0]),
    };
  }

  if (provider === "mysql") {
    const pool = getMysqlPool();
    if (!pool) throw new Error("MySQL database is not configured.");
    const [rows] = await pool.query(`SELECT * FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
    const list = rows as Array<Record<string, unknown>>;
    if (!list.length) {
      return { id: docId, exists: false, data: null };
    }
    return {
      id: String(list[0].id),
      exists: true,
      data: hydrateRowDataFromSqlRecord(collectionName, list[0]),
    };
  }

  const pool = getPgPool();
  if (!pool) throw new Error("SQL database is not configured.");
  const res = await pool.query(`SELECT * FROM ${cfg.table} WHERE id = $1 LIMIT 1`, [docId]);
  if (!res.rows.length) {
    return { id: docId, exists: false, data: null };
  }
  return {
    id: String(res.rows[0].id),
    exists: true,
    data: hydrateRowDataFromSqlRecord(collectionName, res.rows[0] as Record<string, unknown>),
  };
}

export async function getDocumentRow(
  collectionName: string,
  docId: string,
): Promise<{ id: string; exists: boolean; data: Record<string, unknown> | null }> {
  await ensureNeonSchema();
  if (!isSqlMode()) {
    return mirrorGetDocumentRow(collectionName, docId);
  }
  const pending = await getPendingItemsForCollection(collectionName);
  if (pending.length > 0) {
    let latestForDoc: SyncOutboxItem | null = null;
    for (const item of pending) {
      if (item.op === "delete_collection") {
        const preserve = new Set(item.preserveIds || []);
        if (!preserve.has(docId)) {
          latestForDoc = item;
        }
      } else if (item.docId === docId) {
        latestForDoc = item;
      }
    }
    if (latestForDoc) {
      if (latestForDoc.op === "delete" || latestForDoc.op === "delete_collection") {
        return { id: docId, exists: false, data: null };
      }
      if (latestForDoc.op === "upsert" && latestForDoc.payload) {
        return { id: docId, exists: true, data: latestForDoc.payload };
      }
    }
  }
  if (global._primaryFailoverActive) {
    return mirrorGetDocumentRow(collectionName, docId);
  }
  try {
    return await getPrimaryDocumentRow(collectionName, docId);
  } catch (err) {
    if (isFailoverWorthyError(err)) {
      activateFailover(err);
      return mirrorGetDocumentRow(collectionName, docId);
    }
    throw err;
  }
}

async function countPrimaryCollectionRows(collectionName: string): Promise<number> {
  const provider = getActiveDbProvider();
  const cfg = getTableConfig(collectionName);

  if (provider === "sqlite") {
    const db = await getSqliteDb();
    if (!db) throw new Error("SQLite database is not configured.");
    const rows = sqliteQueryAll(db, `SELECT COUNT(*) AS cnt FROM ${cfg.table}`);
    return Number(rows[0]?.cnt || 0);
  }

  if (provider === "mysql") {
    const pool = getMysqlPool();
    if (!pool) throw new Error("MySQL database is not configured.");
    const [rows] = await pool.query(`SELECT COUNT(*) AS cnt FROM ${cfg.table}`);
    return Number((rows as Array<{ cnt?: number }>)[0]?.cnt || 0);
  }

  const pool = getPgPool();
  if (!pool) throw new Error("SQL database is not configured.");
  const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM ${cfg.table}`);
  return Number(res.rows[0]?.cnt || 0);
}

export async function countCollectionRows(collectionName: string): Promise<number> {
  await ensureNeonSchema();
  if (!isSqlMode()) {
    return mirrorCountCollectionRows(collectionName);
  }
  if (global._primaryFailoverActive) {
    return mirrorCountCollectionRows(collectionName);
  }
  const pending = await getPendingItemsForCollection(collectionName);
  if (pending.length > 0) {
    return mirrorCountCollectionRows(collectionName);
  }
  try {
    return await countPrimaryCollectionRows(collectionName);
  } catch (err) {
    if (isFailoverWorthyError(err)) {
      activateFailover(err);
      return mirrorCountCollectionRows(collectionName);
    }
    throw err;
  }
}

export async function getSchoolSummaryCounts(): Promise<
  Record<string, { students: number; classes: number; payments: number }>
> {
  await ensureNeonSchema();
  const out: Record<string, { students: number; classes: number; payments: number }> = {};
  const addCount = (schoolId: string, key: "students" | "classes" | "payments", cnt: number) => {
    const sid = String(schoolId || "").trim();
    if (!sid || !Number.isFinite(cnt) || cnt <= 0) return;
    if (!out[sid]) out[sid] = { students: 0, classes: 0, payments: 0 };
    out[sid][key] = (out[sid][key] || 0) + cnt;
  };

  const targets: Array<{ col: string; key: "students" | "classes" | "payments"; table: string }> = [
    { col: "students", key: "students", table: "students" },
    { col: "classes", key: "classes", table: "classes" },
    { col: "payments", key: "payments", table: "payments" },
  ];

  const countOnMirror = async () => {
    const { db } = await getSqliteMirrorDb();
    for (const t of targets) {
      const rows = sqliteQueryAll(
        db,
        `SELECT COALESCE(NULLIF(TRIM(school_id), ''), json_extract(data, '$.schoolId'), '') AS sid, COUNT(*) AS cnt FROM ${t.table} GROUP BY sid`,
      );
      for (const r of rows) {
        addCount(String(r.sid || ""), t.key, Number(r.cnt || 0));
      }
    }
    return out;
  };

  if (!isSqlMode() || global._primaryFailoverActive) {
    return countOnMirror();
  }

  const provider = getActiveDbProvider();
  try {
    if (provider === "sqlite") {
      const db = await getSqliteDb();
      if (!db) throw new Error("SQLite database is not configured.");
      for (const t of targets) {
        const rows = sqliteQueryAll(
          db,
          `SELECT COALESCE(NULLIF(TRIM(school_id), ''), json_extract(data, '$.schoolId'), '') AS sid, COUNT(*) AS cnt FROM ${t.table} GROUP BY sid`,
        );
        for (const r of rows) {
          addCount(String(r.sid || ""), t.key, Number(r.cnt || 0));
        }
      }
      return out;
    }
    if (provider === "mysql") {
      const pool = getMysqlPool();
      if (!pool) throw new Error("MySQL database is not configured.");
      await Promise.all(
        targets.map(async (t) => {
          const [rows] = await pool.query(
            `SELECT COALESCE(NULLIF(TRIM(school_id), ''), JSON_UNQUOTE(JSON_EXTRACT(data, '$.schoolId')), '') AS sid, COUNT(*) AS cnt FROM ${t.table} GROUP BY sid`,
          );
          for (const r of rows as Array<{ sid?: unknown; cnt?: unknown }>) {
            addCount(String(r.sid || ""), t.key, Number(r.cnt || 0));
          }
        }),
      );
      return out;
    }
    const pool = getPgPool();
    if (!pool) throw new Error("SQL database is not configured.");
    await Promise.all(
      targets.map(async (t) => {
        const res = await pool.query(
          `SELECT COALESCE(NULLIF(TRIM(school_id), ''), data->>'schoolId', '') AS sid, COUNT(*)::int AS cnt FROM ${t.table} GROUP BY 1`,
        );
        for (const r of res.rows as Array<{ sid?: unknown; cnt?: unknown }>) {
          addCount(String(r.sid || ""), t.key, Number(r.cnt || 0));
        }
      }),
    );
    return out;
  } catch (err) {
    if (isFailoverWorthyError(err)) {
      activateFailover(err);
      return countOnMirror();
    }
    throw err;
  }
}

export interface SqlTxContext {
  dialect: "pg" | "mysql" | "sqlite";
  pgClient?: PoolClient;
  mysqlConn?: MysqlPoolConnection;
  sqliteDb?: SqlJsDatabase;
  mirrorOps?: MirrorOp[];
  isMirrorFailover?: boolean;
}

async function runPrimarySqlTransaction<T>(
  fn: (tx: SqlTxContext) => Promise<T>,
): Promise<{ result: T; mirrorOps: MirrorOp[] }> {
  const provider = getActiveDbProvider();
  const mirrorOps: MirrorOp[] = [];

  if (provider === "sqlite") {
    const runTask = async (): Promise<{ result: T; mirrorOps: MirrorOp[] }> => {
      const db = await getSqliteDb();
      if (!db || !global._sqliteDbPath) throw new Error("SQLite database is not configured.");
      db.run("BEGIN IMMEDIATE;");
      try {
        const result = await fn({ dialect: "sqlite", sqliteDb: db, mirrorOps });
        db.run("COMMIT;");
        persistSqliteDb(db, global._sqliteDbPath);
        return { result, mirrorOps };
      } catch (err) {
        try {
          db.run("ROLLBACK;");
        } catch {
          // ignore rollback errors
        }
        throw err;
      }
    };
    const next = sqliteTxQueue.then(runTask, runTask);
    sqliteTxQueue = next.catch(() => undefined);
    return next;
  }

  if (provider === "mysql") {
    const pool = getMysqlPool();
    if (!pool) throw new Error("MySQL database is not configured.");
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn({ dialect: "mysql", mysqlConn: conn, mirrorOps });
      await conn.commit();
      return { result, mirrorOps };
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  }

  const pool = getPgPool();
  if (!pool) throw new Error("SQL database is not configured.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn({ dialect: "pg", pgClient: client, mirrorOps });
    await client.query("COMMIT");
    return { result, mirrorOps };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function runInSqlTransaction<T>(fn: (tx: SqlTxContext) => Promise<T>): Promise<T> {
  await ensureNeonSchema();

  const executeMirrorFailoverTx = () =>
    runInMirrorTransaction(async (mirrorDb, queueOp) => {
      const ops: MirrorOp[] = [];
      const res = await fn({
        dialect: "sqlite",
        sqliteDb: mirrorDb,
        mirrorOps: ops,
        isMirrorFailover: true,
      });
      for (const op of ops) {
        queueOp(op);
      }
      return res;
    }, { queueOutbox: true });

  if (!isSqlMode() || global._primaryFailoverActive) {
    const failoverRes = await executeMirrorFailoverTx();
    scheduleExtraSqlBackupReplicationFromMirrorQueueFallback();
    return failoverRes;
  }

  try {
    const { result, mirrorOps } = await runPrimarySqlTransaction(fn);
    if (mirrorOps.length > 0) {
      await applyMirrorOps(mirrorOps, { queueOutbox: false }).catch((mirrorErr) => {
        console.error("Failed to replicate primary transaction into SQLite backup:", mirrorErr);
      });
      await setMirrorStates({
        last_primary_ok_at: new Date().toISOString(),
        last_sync_at: new Date().toISOString(),
      }).catch(() => {});
      scheduleExtraSqlBackupReplication(mirrorOps);
    }
    return result;
  } catch (err) {
    if (isFailoverWorthyError(err)) {
      activateFailover(err);
      return executeMirrorFailoverTx();
    }
    throw err;
  }
}

export async function upsertDocumentWithTx(
  tx: SqlTxContext,
  collectionName: string,
  docId: string,
  rawPayload: Record<string, unknown>,
  mode: "set" | "merge" | "update",
): Promise<Record<string, unknown>> {
  if (tx.isMirrorFailover && tx.sqliteDb) {
    const finalData = upsertRowIntoSqliteDb(tx.sqliteDb, collectionName, docId, rawPayload, mode);
    tx.mirrorOps?.push({ op: "upsert", collectionName, docId, data: finalData });
    return finalData;
  }

  const cfg = getTableConfig(collectionName);
  const nowIso = new Date().toISOString();
  const resolved = resolveServerPayload(rawPayload, nowIso) as Record<string, unknown>;

  let finalData: Record<string, unknown>;
  if (mode === "merge" || mode === "update") {
    let prev: Record<string, unknown> | null = null;
    if (tx.dialect === "sqlite") {
      const list = sqliteQueryAll(tx.sqliteDb!, `SELECT data FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
      if (mode === "update" && !list.length) {
        throw new Error(`Document ${collectionName}/${docId} not found.`);
      }
      prev = list.length ? parseStoredData(list[0].data) : {};
    } else if (tx.dialect === "mysql") {
      const [rows] = await tx.mysqlConn!.query(`SELECT data FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
      const list = rows as Array<{ data: unknown }>;
      if (mode === "update" && !list.length) {
        throw new Error(`Document ${collectionName}/${docId} not found.`);
      }
      prev = list.length ? parseStoredData(list[0].data) : {};
    } else {
      const existingRes = await tx.pgClient!.query(`SELECT data FROM ${cfg.table} WHERE id = $1 LIMIT 1`, [docId]);
      if (mode === "update" && !existingRes.rows.length) {
        throw new Error(`Document ${collectionName}/${docId} not found.`);
      }
      prev = existingRes.rows.length ? parseStoredData(existingRes.rows[0].data) : {};
    }
    finalData = { ...prev, ...resolved };
  } else {
    finalData = { ...resolved };
  }

  const colNames: string[] = ["id", "data"];
  const values: unknown[] = [docId, JSON.stringify(finalData)];

  for (const [jsonKey, meta] of Object.entries(cfg.columns)) {
    if (jsonKey in finalData) {
      colNames.push(meta.col);
      values.push(coerceColumnValue(finalData[jsonKey], meta.type, tx.dialect));
    } else if (collectionName === "users" && jsonKey === "uid") {
      colNames.push(meta.col);
      values.push(docId);
    } else if (collectionName === "accessTokens" && jsonKey === "code") {
      colNames.push(meta.col);
      values.push(docId);
    }
  }

  if (tx.dialect === "sqlite") {
    const placeholders = colNames.map(() => "?").join(", ");
    const updateAssignments = colNames
      .filter((c) => c !== "id")
      .map((c) => `${c} = excluded.${c}`)
      .join(", ");
    const sql = `INSERT INTO ${cfg.table} (${colNames.join(", ")}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updateAssignments}`;
    sqliteRun(tx.sqliteDb!, sql, values as SqlValue[]);
  } else if (tx.dialect === "mysql") {
    const placeholders = colNames.map(() => "?").join(", ");
    const updateAssignments = colNames
      .filter((c) => c !== "id")
      .map((c) => `${c} = VALUES(${c})`)
      .join(", ");
    const sql = `INSERT INTO ${cfg.table} (${colNames.join(", ")}) VALUES (${placeholders}) ON DUPLICATE KEY UPDATE ${updateAssignments}`;
    await tx.mysqlConn!.query(sql, values);
  } else {
    const placeholders = colNames.map((_, idx) => `$${idx + 1}`).join(", ");
    const updateAssignments = colNames
      .filter((c) => c !== "id")
      .map((c) => `${c} = EXCLUDED.${c}`)
      .join(", ");
    const sql = `INSERT INTO ${cfg.table} (${colNames.join(", ")}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updateAssignments}`;
    await tx.pgClient!.query(sql, values);
  }

  tx.mirrorOps?.push({ op: "upsert", collectionName, docId, data: finalData });
  return finalData;
}

export async function deleteDocumentWithTx(
  tx: SqlTxContext,
  collectionName: string,
  docId: string,
): Promise<void> {
  if (tx.isMirrorFailover && tx.sqliteDb) {
    deleteRowFromSqliteDb(tx.sqliteDb, collectionName, docId);
    tx.mirrorOps?.push({ op: "delete", collectionName, docId });
    return;
  }

  const cfg = getTableConfig(collectionName);
  if (tx.dialect === "sqlite") {
    sqliteRun(tx.sqliteDb!, `DELETE FROM ${cfg.table} WHERE id = ?`, [docId]);
  } else if (tx.dialect === "mysql") {
    await tx.mysqlConn!.query(`DELETE FROM ${cfg.table} WHERE id = ?`, [docId]);
  } else {
    await tx.pgClient!.query(`DELETE FROM ${cfg.table} WHERE id = $1`, [docId]);
  }
  tx.mirrorOps?.push({ op: "delete", collectionName, docId });
}

export async function deleteCollectionRowsWithTx(
  tx: SqlTxContext,
  collectionName: string,
  preserveIds: string[] = [],
): Promise<void> {
  if (tx.isMirrorFailover && tx.sqliteDb) {
    deleteCollectionFromSqliteDb(tx.sqliteDb, collectionName, preserveIds);
    tx.mirrorOps?.push({ op: "delete_collection", collectionName, preserveIds });
    return;
  }

  const cfg = getTableConfig(collectionName);
  if (tx.dialect === "sqlite") {
    if (preserveIds.length > 0) {
      const placeholders = preserveIds.map(() => "?").join(", ");
      sqliteRun(tx.sqliteDb!, `DELETE FROM ${cfg.table} WHERE id NOT IN (${placeholders})`, preserveIds);
    } else {
      sqliteRun(tx.sqliteDb!, `DELETE FROM ${cfg.table}`);
    }
    tx.mirrorOps?.push({ op: "delete_collection", collectionName, preserveIds });
    return;
  }
  if (tx.dialect === "mysql") {
    if (preserveIds.length > 0) {
      const placeholders = preserveIds.map(() => "?").join(", ");
      await tx.mysqlConn!.query(`DELETE FROM ${cfg.table} WHERE id NOT IN (${placeholders})`, preserveIds);
    } else {
      await tx.mysqlConn!.query(`DELETE FROM ${cfg.table}`);
    }
    tx.mirrorOps?.push({ op: "delete_collection", collectionName, preserveIds });
    return;
  }
  if (preserveIds.length > 0) {
    await tx.pgClient!.query(`DELETE FROM ${cfg.table} WHERE id <> ALL($1::text[])`, [preserveIds]);
  } else {
    await tx.pgClient!.query(`DELETE FROM ${cfg.table}`);
  }
  tx.mirrorOps?.push({ op: "delete_collection", collectionName, preserveIds });
}

export async function upsertBatchDirectWithTx(
  tx: SqlTxContext,
  collectionName: string,
  items: Array<{ docId: string; data: Record<string, unknown> }>,
): Promise<void> {
  if (!items.length) return;
  if (tx.isMirrorFailover && tx.sqliteDb) {
    for (const item of items) {
      const finalData = upsertRowIntoSqliteDb(tx.sqliteDb, collectionName, item.docId, item.data, "set");
      tx.mirrorOps?.push({ op: "upsert", collectionName, docId: item.docId, data: finalData });
    }
    return;
  }

  if (tx.dialect === "sqlite") {
    for (const item of items) {
      const finalData = upsertRowIntoSqliteDb(tx.sqliteDb!, collectionName, item.docId, item.data, "set");
      tx.mirrorOps?.push({ op: "upsert", collectionName, docId: item.docId, data: finalData });
    }
    return;
  }

  const cfg = getTableConfig(collectionName);
  const nowIso = new Date().toISOString();
  const columnKeys = Object.entries(cfg.columns);
  const allColNames = ["id", "data", ...columnKeys.map(([, meta]) => meta.col)];
  const updateAssignmentsPg = allColNames
    .filter((c) => c !== "id")
    .map((c) => `${c} = EXCLUDED.${c}`)
    .join(", ");
  const updateAssignmentsMysql = allColNames
    .filter((c) => c !== "id")
    .map((c) => `${c} = VALUES(${c})`)
    .join(", ");

  const chunkSize = 400;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const values: unknown[] = [];
    const tupleSqls: string[] = [];
    let paramIdx = 1;

    for (const item of chunk) {
      const resolved = resolveServerPayload(item.data, nowIso) as Record<string, unknown>;
      const rowVals: unknown[] = [item.docId, JSON.stringify(resolved)];
      for (const [jsonKey, meta] of columnKeys) {
        if (jsonKey in resolved) {
          rowVals.push(coerceColumnValue(resolved[jsonKey], meta.type, tx.dialect));
        } else if (collectionName === "users" && jsonKey === "uid") {
          rowVals.push(item.docId);
        } else if (collectionName === "accessTokens" && jsonKey === "code") {
          rowVals.push(item.docId);
        } else {
          rowVals.push(null);
        }
      }
      if (tx.dialect === "pg") {
        const placeholders = rowVals.map(() => `$${paramIdx++}`).join(", ");
        tupleSqls.push(`(${placeholders})`);
      } else {
        tupleSqls.push(`(${rowVals.map(() => "?").join(", ")})`);
      }
      values.push(...rowVals);
      tx.mirrorOps?.push({ op: "upsert", collectionName, docId: item.docId, data: resolved });
    }

    if (tx.dialect === "pg") {
      const sql = `INSERT INTO ${cfg.table} (${allColNames.join(", ")}) VALUES ${tupleSqls.join(", ")} ON CONFLICT (id) DO UPDATE SET ${updateAssignmentsPg}`;
      await tx.pgClient!.query(sql, values);
    } else {
      const sql = `INSERT INTO ${cfg.table} (${allColNames.join(", ")}) VALUES ${tupleSqls.join(", ")} ON DUPLICATE KEY UPDATE ${updateAssignmentsMysql}`;
      await tx.mysqlConn!.query(sql, values);
    }
  }
}

async function applyOutboxItemsToPrimary(outbox: SyncOutboxItem[]): Promise<Set<string>> {
  const touched = new Set<string>();
  if (!outbox.length) return touched;

  // Compact to latest op per (collectionName, docId) preserving delete_collection order boundaries
  await runPrimarySqlTransaction(async (tx) => {
    let pendingUpsertsByCol = new Map<string, Array<{ docId: string; data: Record<string, unknown> }>>();

    const flushPendingUpserts = async () => {
      for (const [colName, batchItems] of pendingUpsertsByCol.entries()) {
        if (batchItems.length > 0) {
          await upsertBatchDirectWithTx(tx, colName, batchItems);
          touched.add(colName);
        }
      }
      pendingUpsertsByCol = new Map();
    };

    for (const item of outbox) {
      if (item.op === "upsert" && item.payload) {
        const arr = pendingUpsertsByCol.get(item.collectionName) || [];
        arr.push({ docId: item.docId, data: item.payload });
        pendingUpsertsByCol.set(item.collectionName, arr);
        continue;
      }
      await flushPendingUpserts();
      if (item.op === "delete") {
        await deleteDocumentWithTx(tx, item.collectionName, item.docId);
      } else if (item.op === "delete_collection") {
        await deleteCollectionRowsWithTx(tx, item.collectionName, item.preserveIds);
      }
      touched.add(item.collectionName);
    }

    await flushPendingUpserts();
  });

  return touched;
}

export async function flushBackgroundPrimaryQueue(): Promise<void> {
  if (!isSqlMode() || getActiveDbProvider() === "sqlite") return;
  if (global._bgFlushPromise) {
    global._bgFlushPendingAgain = true;
    return global._bgFlushPromise;
  }

  const runLoop = async () => {
    let totalProcessed = 0;
    let initialTotal = await getMirrorOutboxCount().catch(() => 0);
    if (initialTotal === 0) return;

    const cfg = loadRuntimeInstallConfig();
    const primaryLabel = getPrimaryDbDisplayInfo(cfg).label;

    try {
      while (true) {
        const outbox = await getMirrorOutboxItems(400);
        if (!outbox.length) break;

        const byCol = new Map<string, SyncOutboxItem[]>();
        for (const item of outbox) {
          const list = byCol.get(item.collectionName) || [];
          list.push(item);
          byCol.set(item.collectionName, list);
        }
        global._inFlightOutboxByCollection = byCol;

        try {
          await ensurePrimarySchemaOnly();
          await applyOutboxItemsToPrimary(outbox);
          await deleteMirrorOutboxSeqs(outbox.map((item) => item.seq));
          totalProcessed += outbox.length;
          markPrimaryHealthy();
        } finally {
          global._inFlightOutboxByCollection = undefined;
        }
      }

      if (totalProcessed > 0) {
        const nowIso = new Date().toISOString();
        await setMirrorStates({
          last_primary_ok_at: nowIso,
          last_push_at: nowIso,
          last_sync_at: nowIso,
          last_primary_error: "",
        }).catch(() => {});
      }
    } catch (err) {
      if (isFailoverWorthyError(err)) {
        activateFailover(err);
      }
    }
  };

  global._bgFlushPromise = (async () => {
    do {
      global._bgFlushPendingAgain = false;
      await runLoop();
    } while (global._bgFlushPendingAgain);
  })().finally(() => {
    global._bgFlushPromise = undefined;
  });

  return global._bgFlushPromise;
}

export function scheduleBackgroundPrimaryFlush(): void {
  if (!isSqlMode() || getActiveDbProvider() === "sqlite") return;
  setImmediate(() => {
    flushBackgroundPrimaryQueue().catch(() => {});
  });
}

export interface FastWriteOpInput {
  op: "create" | "set" | "merge" | "update" | "delete";
  collectionName: string;
  docId: string;
  data?: Record<string, unknown>;
}

export async function runFastSqlWriteBatch(
  operations: FastWriteOpInput[],
): Promise<{
  results: Array<{ docId: string; data: Record<string, unknown> | null }>;
  touchedCollections: string[];
}> {
  const provider = getActiveDbProvider();
  await getSqliteMirrorDb();

  // If SQLite is itself the Primary DB, write directly into Primary SQLite (<1ms RAM + coalesced disk)
  if (provider === "sqlite") {
    const results: Array<{ docId: string; data: Record<string, unknown> | null }> = [];
    const touched = new Set<string>();
    await runInSqlTransaction(async (tx) => {
      for (const item of operations) {
        touched.add(item.collectionName);
        if (item.op === "delete") {
          await deleteDocumentWithTx(tx, item.collectionName, item.docId);
          results.push({ docId: item.docId, data: null });
        } else {
          const mode = item.op === "create" ? "set" : item.op;
          const saved = await upsertDocumentWithTx(tx, item.collectionName, item.docId, item.data || {}, mode);
          results.push({ docId: item.docId, data: saved });
        }
      }
    });
    return { results, touchedCollections: [...touched] };
  }

  // Remote SQL Primary (Neon / PostgreSQL / MySQL) or Mirror Failover:
  // Write immediately to SQLite Mirror in RAM (<1ms), queue outbox, return immediately,
  // and replicate to Primary DB asynchronously in background!
  const missingUpdateSeedMap = new Map<string, Record<string, unknown>>();
  for (const item of operations) {
    if (item.op === "update" && !global._primaryFailoverActive) {
      const inMirror = await mirrorGetDocumentRow(item.collectionName, item.docId);
      if (!inMirror.exists) {
        const inPrimary = await getPrimaryDocumentRow(item.collectionName, item.docId).catch(() => null);
        if (inPrimary?.exists && inPrimary.data) {
          missingUpdateSeedMap.set(`${item.collectionName}/${item.docId}`, inPrimary.data);
        }
      }
    }
  }

  const results: Array<{ docId: string; data: Record<string, unknown> | null }> = [];
  const extraOps: MirrorOp[] = [];
  const touched = new Set<string>();
  const shouldQueueOutbox = isSqlMode();

  await runInMirrorTransaction(
    (mirrorDb, queueOp) => {
      for (const item of operations) {
        touched.add(item.collectionName);
        if (item.op === "delete") {
          deleteRowFromSqliteDb(mirrorDb, item.collectionName, item.docId);
          if (shouldQueueOutbox) {
            queueOp({ op: "delete", collectionName: item.collectionName, docId: item.docId });
          }
          extraOps.push({ op: "delete", collectionName: item.collectionName, docId: item.docId });
          results.push({ docId: item.docId, data: null });
        } else {
          const mode = item.op === "create" ? "set" : item.op;
          if (mode === "update") {
            const seeded = missingUpdateSeedMap.get(`${item.collectionName}/${item.docId}`);
            if (seeded) {
              upsertRowIntoSqliteDb(mirrorDb, item.collectionName, item.docId, seeded, "set");
            }
          }
          const finalData = upsertRowIntoSqliteDb(mirrorDb, item.collectionName, item.docId, item.data || {}, mode);
          if (shouldQueueOutbox) {
            queueOp({ op: "upsert", collectionName: item.collectionName, docId: item.docId, data: finalData });
          }
          extraOps.push({ op: "upsert", collectionName: item.collectionName, docId: item.docId, data: finalData });
          results.push({ docId: item.docId, data: finalData });
        }
      }
    },
    { queueOutbox: shouldQueueOutbox },
  );

  if (shouldQueueOutbox) {
    scheduleBackgroundPrimaryFlush();
  }
  if (extraOps.length > 0) {
    scheduleExtraSqlBackupReplication(extraOps);
  }

  return { results, touchedCollections: [...touched] };
}

function runWithSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = global._syncLockPromise || Promise.resolve();
  const next = prev.then(fn, fn);
  global._syncLockPromise = next.catch(() => undefined);
  return next;
}

export interface SyncRunResult {
  ok: boolean;
  provider: DbProvider;
  failoverActive: boolean;
  pushedOutboxOps: number;
  seededEmptyPrimaryRecords: number;
  pushedToPrimaryCount: number;
  pulledUpserts: number;
  pulledDeletes: number;
  error?: string;
}

export async function getPrimarySnapshot(
  options: {
    skipBootstrap?: boolean;
    onProgress?: (info: {
      colName: string;
      doneCols: number;
      totalCols: number;
      colRecords: number;
      totalRecords: number;
    }) => void;
  } = {},
): Promise<Record<string, Array<{ id: string; data: Record<string, unknown> }>>> {
  const skipBootstrap = Boolean(options.skipBootstrap);
  const colNames = Object.keys(COLLECTION_TABLE_MAP);
  const snapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
  let nextIdx = 0;
  let doneCols = 0;
  let totalRecords = 0;

  const workerCount = Math.min(6, Math.max(1, colNames.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < colNames.length) {
        const idx = nextIdx++;
        const colName = colNames[idx];
        const rows = await queryPrimaryCollectionRows(colName, []);
        const filtered =
          skipBootstrap && colName === "systemSettings"
            ? rows.filter((r) => r.id !== "bootstrap")
            : rows;
        snapshot[colName] = filtered;
        doneCols += 1;
        totalRecords += filtered.length;
        options.onProgress?.({
          colName,
          doneCols,
          totalCols: colNames.length,
          colRecords: filtered.length,
          totalRecords,
        });
      }
    }),
  );
  return snapshot;
}

export async function previewPrimaryAndMirrorSync(options: {
  primarySnapshot?: Record<string, Array<{ id: string; data: Record<string, unknown> }>>;
  emitProgress?: boolean;
} = {}): Promise<
  SnapshotPreviewResult & {
    available: boolean;
    primaryLabel: string;
    backupLabel: string;
    primarySnapshot?: Record<string, Array<{ id: string; data: Record<string, unknown> }>>;
    error?: string;
  }
> {
  const cfg = loadRuntimeInstallConfig();
  const primaryDisplay = getPrimaryDbDisplayInfo(cfg);
  await getSqliteMirrorDb();
  if (!cfg.installed || cfg.provider === "none" || cfg.provider === "firebase" || !cfg.connectionUrl || global._primaryFailoverActive) {
    return {
      available: false,
      primaryLabel: primaryDisplay.label,
      backupLabel: "Local SQLite Backup",
      externalTotalRecords: 0,
      mirrorTotalRecords: 0,
      onlyInExternalCount: 0,
      onlyInMirrorCount: 0,
      onlyInExternalByCollection: {},
      onlyInMirrorByCollection: {},
      conflictCount: 0,
      conflicts: [],
      hasDifferences: false,
    };
  }
  try {
    await ensurePrimarySchemaOnly();
    const shouldEmit = Boolean(options.emitProgress);
    const primarySnapshot =
      options.primarySnapshot ||
      (await getPrimarySnapshot({
        onProgress: shouldEmit
          ? ({ colName, doneCols, totalCols, totalRecords }) => {
              const pct = Math.min(78, 12 + Math.round((doneCols / Math.max(1, totalCols)) * 66));
              emitSyncProgress({
                active: true,
                kind: "sync",
                phase: "scan_primary",
                stage: `Inspecting ${primaryDisplay.label} (${colName})...`,
                percent: pct,
                processed: doneCols,
                total: totalCols,
                detail: `${totalRecords.toLocaleString()} actual records found`,
                targets: [primaryDisplay.label, "Local SQLite"],
              });
            }
          : undefined,
      }));
    if (shouldEmit) {
      const primaryTotal = Object.values(primarySnapshot).reduce((acc, rows) => acc + rows.length, 0);
      emitSyncProgress({
        active: true,
        kind: "sync",
        phase: "scan_compare",
        stage: `Comparing ${primaryDisplay.label} (${primaryTotal.toLocaleString()} records) with SQLite...`,
        percent: 84,
        processed: primaryTotal,
        total: primaryTotal,
        detail: `${primaryTotal.toLocaleString()} records compared`,
        targets: [primaryDisplay.label, "Local SQLite"],
      });
    }
    const preview = await previewBidirectionalSnapshot(primarySnapshot, { skipBootstrap: false });
    return {
      available: true,
      primaryLabel: primaryDisplay.label,
      backupLabel: "Local SQLite Backup",
      primarySnapshot,
      ...preview,
    };
  } catch (err) {
    return {
      available: false,
      primaryLabel: primaryDisplay.label,
      backupLabel: "Local SQLite Backup",
      externalTotalRecords: 0,
      mirrorTotalRecords: 0,
      onlyInExternalCount: 0,
      onlyInMirrorCount: 0,
      onlyInExternalByCollection: {},
      onlyInMirrorByCollection: {},
      conflictCount: 0,
      conflicts: [],
      hasDifferences: false,
      error: err instanceof Error ? err.message : String(err || "Primary database unavailable."),
    };
  }
}

export async function previewExternalAgainstActiveLocal(
  externalSnapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>>,
  options: {
    primarySnapshot?: Record<string, Array<{ id: string; data: Record<string, unknown> }>>;
  } = {},
): Promise<SnapshotPreviewResult & { localLabel: string }> {
  const cfg = loadRuntimeInstallConfig();
  const primaryDisplay = getPrimaryDbDisplayInfo(cfg);
  await getSqliteMirrorDb();

  if (isSqlMode() && !global._primaryFailoverActive && cfg.provider !== "sqlite") {
    try {
      await ensurePrimarySchemaOnly();
      const rawPrimary = options.primarySnapshot || (await getPrimarySnapshot({ skipBootstrap: true }));
      const cleanPrimary: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
      for (const [colName, rows] of Object.entries(rawPrimary)) {
        cleanPrimary[colName] =
          colName === "systemSettings" ? rows.filter((r) => r.id !== "bootstrap") : rows;
      }
      const preview = await previewBidirectionalSnapshot(externalSnapshot, {
        skipBootstrap: true,
        mirrorOverrideSnapshot: cleanPrimary,
      });
      return { localLabel: primaryDisplay.label, ...preview };
    } catch {
      // Fall back to comparing against SQLite backup if primary fails momentarily.
    }
  }

  const preview = await previewBidirectionalSnapshot(externalSnapshot, { skipBootstrap: true });
  return { localLabel: "Local SQLite Backup", ...preview };
}

export async function executeApprovedPrimaryMirrorSync(options: {
  syncPrimaryToMirror?: boolean;
  syncMirrorToPrimary?: boolean;
  resolutions?: Record<string, ConflictResolutionChoice>;
  forceAllPrimaryToMirror?: boolean;
  forceAllMirrorToPrimary?: boolean;
  progressBasePct?: number;
  progressSpanPct?: number;
}): Promise<SyncRunResult> {
  return runWithSyncLock(async () => {
    await getSqliteMirrorDb();
    const cfg = loadRuntimeInstallConfig();
    if (!cfg.installed || cfg.provider === "none" || cfg.provider === "firebase" || !cfg.connectionUrl) {
      return {
        ok: true,
        provider: cfg.provider,
        failoverActive: false,
        pushedOutboxOps: 0,
        seededEmptyPrimaryRecords: 0,
        pushedToPrimaryCount: 0,
        pulledUpserts: 0,
        pulledDeletes: 0,
      };
    }

    let pushedOutboxOps = 0;
    let pushedToPrimaryCount = 0;
    let pulledUpserts = 0;
    const touchedCollections = new Set<string>();
    const primaryLabel = getPrimaryDbDisplayInfo(cfg).label;
    const basePct = Number.isFinite(options.progressBasePct) ? Number(options.progressBasePct) : 5;
    const spanPct = Number.isFinite(options.progressSpanPct) ? Number(options.progressSpanPct) : 90;

    try {
      await ensurePrimarySchemaOnly();

      while (true) {
        const outbox = await getMirrorOutboxItems(500);
        if (outbox.length === 0) break;
        const flushedCols = await applyOutboxItemsToPrimary(outbox);
        flushedCols.forEach((c) => touchedCollections.add(c));
        await deleteMirrorOutboxSeqs(outbox.map((item) => item.seq));
        pushedOutboxOps += outbox.length;
      }

      emitSyncProgress({
        active: true,
        kind: "sync",
        phase: "primary_snapshot",
        stage: `Reading ${primaryLabel} & Local SQLite records...`,
        percent: basePct + Math.round(spanPct * 0.15),
        processed: pushedOutboxOps,
        total: Math.max(1, pushedOutboxOps),
        detail: pushedOutboxOps > 0 ? `${pushedOutboxOps} queued records flushed` : "Preparing records...",
        targets: [primaryLabel, "Local SQLite"],
      });

      const primarySnapshot = await getPrimarySnapshot();
      const applyRes = await applyApprovedSnapshotSync(primarySnapshot, {
        syncExternalToMirror: options.syncPrimaryToMirror !== false,
        syncMirrorToExternal: options.syncMirrorToPrimary !== false,
        resolutions: options.resolutions || {},
        skipBootstrap: false,
        forceAllExternalToMirror: Boolean(options.forceAllPrimaryToMirror),
        forceAllMirrorToExternal: Boolean(options.forceAllMirrorToPrimary),
      });

      pulledUpserts = applyRes.copiedToMirrorCount + applyRes.updatedMirrorFromConflicts;
      pushedToPrimaryCount = applyRes.toPushToExternal.length;
      for (const col of applyRes.touchedMirrorCollections) {
        touchedCollections.add(col);
      }

      const totalWork = pulledUpserts + pushedToPrimaryCount;
      if (pulledUpserts > 0 && pushedToPrimaryCount === 0) {
        emitSyncProgress({
          active: true,
          kind: "sync",
          phase: "sqlite_save",
          stage: `Saved ${pulledUpserts.toLocaleString()} records to Local SQLite Backup`,
          percent: basePct + spanPct,
          processed: pulledUpserts,
          total: totalWork,
          detail: `${pulledUpserts.toLocaleString()} / ${totalWork.toLocaleString()} records saved`,
          targets: ["Local SQLite"],
        });
      }

      if (applyRes.toPushToExternal.length > 0) {
        const totalToPush = applyRes.toPushToExternal.length;
        let pushedSoFar = 0;
        for (let i = 0; i < totalToPush; i += 600) {
          const chunk = applyRes.toPushToExternal.slice(i, i + 600);
          const grouped = new Map<string, Array<{ docId: string; data: Record<string, unknown> }>>();
          for (const item of chunk) {
            const arr = grouped.get(item.collectionName) || [];
            arr.push({ docId: item.docId, data: item.data });
            grouped.set(item.collectionName, arr);
            touchedCollections.add(item.collectionName);
          }
          await runPrimarySqlTransaction(async (tx) => {
            for (const [colName, rows] of grouped.entries()) {
              await upsertBatchDirectWithTx(tx, colName, rows);
            }
          });
          pushedSoFar += chunk.length;
          const totalDone = pulledUpserts + pushedSoFar;
          const pct = Math.min(99, basePct + Math.round((totalDone / Math.max(1, totalWork)) * spanPct));
          emitSyncProgress({
            active: true,
            kind: "sync",
            phase: "primary_push",
            stage: `Saving records to ${primaryLabel} (${pushedSoFar.toLocaleString()}/${totalToPush.toLocaleString()})...`,
            percent: pct,
            processed: totalDone,
            total: Math.max(1, totalWork),
            detail: `${totalDone.toLocaleString()} / ${totalWork.toLocaleString()} records saved`,
            targets: [primaryLabel, ...(pulledUpserts > 0 ? ["Local SQLite"] : [])],
          });
        }
      }

      const nowIso = new Date().toISOString();
      await setMirrorStates({
        last_pull_at: nowIso,
        last_sync_at: nowIso,
        last_primary_ok_at: nowIso,
        last_primary_error: "",
        ...(pushedOutboxOps > 0 || pushedToPrimaryCount > 0 ? { last_push_at: nowIso } : {}),
        pending_only_primary: "0",
        pending_only_mirror: "0",
        pending_conflicts: "0",
      });

      markPrimaryHealthy();
      global._lastPeriodicSyncMs = Date.now();
      if (touchedCollections.size > 0 && global._syncNotifyCallback) {
        global._syncNotifyCallback([...touchedCollections]);
      }

      return {
        ok: true,
        provider: cfg.provider,
        failoverActive: false,
        pushedOutboxOps,
        seededEmptyPrimaryRecords: pushedToPrimaryCount,
        pushedToPrimaryCount,
        pulledUpserts,
        pulledDeletes: 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || "Sync failed.");
      if (isFailoverWorthyError(err)) {
        activateFailover(err);
      }
      return {
        ok: false,
        provider: cfg.provider,
        failoverActive: Boolean(global._primaryFailoverActive),
        pushedOutboxOps,
        seededEmptyPrimaryRecords: pushedToPrimaryCount,
        pushedToPrimaryCount,
        pulledUpserts,
        pulledDeletes: 0,
        error: msg,
      };
    }
  });
}

export async function executeApprovedExternalIntoSqlDatabases(
  externalSnapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>>,
  options: {
    syncExternalToLocal?: boolean;
    syncLocalToExternal?: boolean;
    writeToPrimary?: boolean;
    writeToSqlite?: boolean;
    forceAllExternalToTargets?: boolean;
    forceAllLocalToExternal?: boolean;
    localSourceForExternalPush?: "primary" | "sqlite";
    resolutions?: Record<string, ConflictResolutionChoice>;
  } = {},
): Promise<{
  copiedToLocalCount: number;
  copiedToPrimaryCount: number;
  copiedToSqliteCount: number;
  updatedLocalFromConflicts: number;
  toPushToExternal: Array<{ collectionName: string; docId: string; data: Record<string, unknown> }>;
  touchedCollections: string[];
}> {
  return runWithSyncLock(async () => {
    await getSqliteMirrorDb();
    const cfg = loadRuntimeInstallConfig();
    const primaryDisplay = getPrimaryDbDisplayInfo(cfg);
    const hasRemotePrimary = isSqlMode() && cfg.provider !== "sqlite" && !global._primaryFailoverActive;
    const writeToPrimary = options.writeToPrimary !== undefined ? Boolean(options.writeToPrimary) : hasRemotePrimary;
    const writeToSqlite = options.writeToSqlite !== undefined ? Boolean(options.writeToSqlite) : true;
    const syncExternalToLocal =
      options.syncExternalToLocal !== false && (writeToPrimary || writeToSqlite);
    const syncLocalToExternal = options.syncLocalToExternal !== false;
    const forceAllExternalToTargets = Boolean(options.forceAllExternalToTargets);
    const forceAllLocalToExternal = Boolean(options.forceAllLocalToExternal);
    const resolutions = options.resolutions || {};

    const sourceMode: "primary" | "sqlite" =
      options.localSourceForExternalPush === "sqlite"
        ? "sqlite"
        : hasRemotePrimary
          ? "primary"
          : "sqlite";

    const activePrimarySnapshot = hasRemotePrimary ? await getPrimarySnapshot({ skipBootstrap: true }) : null;
    const mirrorMapAll = await mirrorGetAllCollections();

    const compareBaseSnapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>> =
      sourceMode === "primary" && activePrimarySnapshot
        ? activePrimarySnapshot
        : mirrorMapAll;

    const preview = await previewBidirectionalSnapshot(externalSnapshot, {
      skipBootstrap: true,
      mirrorOverrideSnapshot: compareBaseSnapshot,
    });

    const primaryMapByCol = new Map<string, Map<string, Record<string, unknown>>>();
    const sqliteMapByCol = new Map<string, Map<string, Record<string, unknown>>>();
    for (const colName of Object.keys(COLLECTION_TABLE_MAP)) {
      const pMap = new Map<string, Record<string, unknown>>();
      for (const r of activePrimarySnapshot?.[colName] || []) {
        if (colName === "systemSettings" && r.id === "bootstrap") continue;
        pMap.set(r.id, r.data || {});
      }
      primaryMapByCol.set(colName, pMap);

      const sMap = new Map<string, Record<string, unknown>>();
      for (const r of mirrorMapAll[colName] || []) {
        if (colName === "systemSettings" && r.id === "bootstrap") continue;
        sMap.set(r.id, r.data || {});
      }
      sqliteMapByCol.set(colName, sMap);
    }

    const diffOpsToWritePrimary: Array<{ collectionName: string; docId: string; data: Record<string, unknown>; isConflictUpdate: boolean }> = [];
    const diffOpsToWriteSqlite: Array<{ collectionName: string; docId: string; data: Record<string, unknown>; isConflictUpdate: boolean }> = [];
    const toPushToExternal: Array<{ collectionName: string; docId: string; data: Record<string, unknown> }> = [];
    const touchedSet = new Set<string>();

    for (const colName of Object.keys(COLLECTION_TABLE_MAP)) {
      const extRows = Array.isArray(externalSnapshot[colName]) ? externalSnapshot[colName] : [];
      const extMap = new Map<string, Record<string, unknown>>();
      for (const r of extRows) {
        if (!r || !r.id) continue;
        if (colName === "systemSettings" && String(r.id) === "bootstrap") continue;
        extMap.set(String(r.id), r.data && typeof r.data === "object" ? r.data : {});
      }

      const pMap = primaryMapByCol.get(colName) || new Map();
      const sMap = sqliteMapByCol.get(colName) || new Map();
      const compareMap = sourceMode === "primary" && hasRemotePrimary ? pMap : sMap;
      const conflictSet = new Set(
        preview.conflicts.filter((c) => c.collectionName === colName).map((c) => c.docId),
      );

      for (const [docId, extData] of extMap.entries()) {
        const cmpData = compareMap.get(docId);
        if (!cmpData) {
          if (syncExternalToLocal) {
            if (writeToPrimary && hasRemotePrimary && (forceAllExternalToTargets || !pMap.has(docId))) {
              diffOpsToWritePrimary.push({ collectionName: colName, docId, data: extData, isConflictUpdate: false });
            }
            if (writeToSqlite && (forceAllExternalToTargets || !sMap.has(docId))) {
              diffOpsToWriteSqlite.push({ collectionName: colName, docId, data: extData, isConflictUpdate: false });
            }
          }
        } else if (forceAllExternalToTargets && syncExternalToLocal) {
          if (writeToPrimary && hasRemotePrimary) {
            diffOpsToWritePrimary.push({ collectionName: colName, docId, data: extData, isConflictUpdate: true });
          }
          if (writeToSqlite) {
            diffOpsToWriteSqlite.push({ collectionName: colName, docId, data: extData, isConflictUpdate: true });
          }
        } else if (conflictSet.has(docId)) {
          const choice = resolutions[`${colName}/${docId}`] || "latest";
          const { merged, writeToExternal, writeToMirror } = resolveApprovedConflictRecord(
            colName,
            docId,
            extData,
            cmpData,
            choice,
          );
          if (writeToMirror && syncExternalToLocal) {
            if (writeToPrimary && hasRemotePrimary) {
              diffOpsToWritePrimary.push({ collectionName: colName, docId, data: merged, isConflictUpdate: true });
            }
            if (writeToSqlite) {
              diffOpsToWriteSqlite.push({ collectionName: colName, docId, data: merged, isConflictUpdate: true });
            }
          }
          if (writeToExternal && syncLocalToExternal) {
            toPushToExternal.push({ collectionName: colName, docId, data: merged });
          }
        } else {
          // Record already matches compareMap; still backfill secondary SQL target if selected & missing there
          if (syncExternalToLocal) {
            if (writeToPrimary && hasRemotePrimary && !pMap.has(docId)) {
              diffOpsToWritePrimary.push({ collectionName: colName, docId, data: extData, isConflictUpdate: false });
            }
            if (writeToSqlite && !sMap.has(docId)) {
              diffOpsToWriteSqlite.push({ collectionName: colName, docId, data: extData, isConflictUpdate: false });
            }
          }
        }
      }

      if (syncLocalToExternal) {
        for (const [docId, locData] of compareMap.entries()) {
          if (forceAllLocalToExternal || !extMap.has(docId)) {
            toPushToExternal.push({ collectionName: colName, docId, data: locData });
          }
        }
      }
    }

    const totalWriteWork = diffOpsToWritePrimary.length + diffOpsToWriteSqlite.length;
    let totalDoneWork = 0;
    let copiedToPrimaryCount = 0;
    let copiedToSqliteCount = 0;
    let updatedLocalFromConflicts = 0;
    const conflictCounted = new Set<string>();

    const targetLabels: string[] = [];
    if (writeToPrimary && hasRemotePrimary && diffOpsToWritePrimary.length > 0) targetLabels.push(primaryDisplay.label);
    if (writeToSqlite && diffOpsToWriteSqlite.length > 0) targetLabels.push("Local SQLite");

    if (writeToPrimary && hasRemotePrimary && diffOpsToWritePrimary.length > 0) {
      await ensurePrimarySchemaOnly();
      const totalPrimary = diffOpsToWritePrimary.length;
      let donePrimary = 0;
      for (let i = 0; i < totalPrimary; i += 600) {
        const chunk = diffOpsToWritePrimary.slice(i, i + 600);
        const grouped = new Map<string, Array<{ docId: string; data: Record<string, unknown> }>>();
        for (const item of chunk) {
          const arr = grouped.get(item.collectionName) || [];
          arr.push({ docId: item.docId, data: item.data });
          grouped.set(item.collectionName, arr);
          touchedSet.add(item.collectionName);
          if (item.isConflictUpdate) {
            const key = `${item.collectionName}/${item.docId}`;
            if (!conflictCounted.has(key)) {
              conflictCounted.add(key);
              updatedLocalFromConflicts += 1;
            }
          } else {
            copiedToPrimaryCount += 1;
          }
        }
        await runPrimarySqlTransaction(async (tx) => {
          for (const [colName, rows] of grouped.entries()) {
            await upsertBatchDirectWithTx(tx, colName, rows);
          }
        });
        donePrimary += chunk.length;
        totalDoneWork += chunk.length;
        const pct = Math.min(78, 18 + Math.round((totalDoneWork / Math.max(1, totalWriteWork)) * 60));
        emitSyncProgress({
          active: true,
          kind: "sync",
          phase: "target_primary_save",
          stage: `Saving to ${primaryDisplay.label} (${donePrimary.toLocaleString()}/${totalPrimary.toLocaleString()})...`,
          percent: pct,
          processed: totalDoneWork,
          total: Math.max(1, totalWriteWork),
          detail: `${totalDoneWork.toLocaleString()} / ${totalWriteWork.toLocaleString()} records saved`,
          targets: [primaryDisplay.label],
        });
      }
    }

    if (writeToSqlite && diffOpsToWriteSqlite.length > 0) {
      const totalSqlite = diffOpsToWriteSqlite.length;
      let doneSqlite = 0;
      for (let i = 0; i < totalSqlite; i += 800) {
        const chunk = diffOpsToWriteSqlite.slice(i, i + 800);
        await runInMirrorTransaction(
          (db) => {
            for (const item of chunk) {
              upsertRowIntoSqliteDb(db, item.collectionName, item.docId, item.data, "set");
              touchedSet.add(item.collectionName);
              if (item.isConflictUpdate) {
                const key = `${item.collectionName}/${item.docId}`;
                if (!conflictCounted.has(key)) {
                  conflictCounted.add(key);
                  updatedLocalFromConflicts += 1;
                }
              } else {
                copiedToSqliteCount += 1;
              }
            }
          },
          { queueOutbox: false },
        );
        doneSqlite += chunk.length;
        totalDoneWork += chunk.length;
        const pct = Math.min(82, 18 + Math.round((totalDoneWork / Math.max(1, totalWriteWork)) * 64));
        emitSyncProgress({
          active: true,
          kind: "sync",
          phase: "target_sqlite_save",
          stage: `Saving to Local SQLite Backup (${doneSqlite.toLocaleString()}/${totalSqlite.toLocaleString()})...`,
          percent: pct,
          processed: totalDoneWork,
          total: Math.max(1, totalWriteWork),
          detail: `${totalDoneWork.toLocaleString()} / ${totalWriteWork.toLocaleString()} records saved`,
          targets: ["Local SQLite"],
        });
      }
    }

    const copiedToLocalCount = Math.max(copiedToPrimaryCount, copiedToSqliteCount);

    const nowIso = new Date().toISOString();
    await setMirrorStates({
      last_pull_at: nowIso,
      last_sync_at: nowIso,
      last_primary_ok_at: nowIso,
      last_primary_error: "",
      ...(toPushToExternal.length > 0 || copiedToPrimaryCount > 0 ? { last_push_at: nowIso } : {}),
    });

    if (touchedSet.size > 0 && global._syncNotifyCallback) {
      global._syncNotifyCallback([...touchedSet]);
    }

    return {
      copiedToLocalCount,
      copiedToPrimaryCount,
      copiedToSqliteCount,
      updatedLocalFromConflicts,
      toPushToExternal,
      touchedCollections: [...touchedSet],
    };
  });
}

export async function syncPrimaryAndMirror(options: {
  reason?: string;
} = {}): Promise<SyncRunResult> {
  return runWithSyncLock(async () => {
    await getSqliteMirrorDb();
    const cfg = loadRuntimeInstallConfig();
    if (!cfg.installed || cfg.provider === "none" || cfg.provider === "firebase" || !cfg.connectionUrl) {
      return {
        ok: true,
        provider: cfg.provider,
        failoverActive: false,
        pushedOutboxOps: 0,
        seededEmptyPrimaryRecords: 0,
        pushedToPrimaryCount: 0,
        pulledUpserts: 0,
        pulledDeletes: 0,
      };
    }

    let pushedOutboxOps = 0;
    let pushedToPrimaryCount = 0;
    let pulledUpserts = 0;
    const pulledDeletes = 0;
    const touchedCollections = new Set<string>();

    try {
      await ensurePrimarySchemaOnly();

      while (true) {
        const outbox = await getMirrorOutboxItems(500);
        if (outbox.length === 0) break;

        const flushedCols = await applyOutboxItemsToPrimary(outbox);
        flushedCols.forEach((c) => touchedCollections.add(c));

        await deleteMirrorOutboxSeqs(outbox.map((item) => item.seq));
        pushedOutboxOps += outbox.length;
      }

      if ((await getMirrorOutboxCount()) === 0) {
        const primarySnapshot = await getPrimarySnapshot();
        const preview = await previewBidirectionalSnapshot(primarySnapshot, { skipBootstrap: false });
        const explicitBulkSync = options.reason === "manual" || options.reason === "restore";
        const cleanInstallMirror =
          options.reason === "install" && preview.onlyInMirrorCount === 0 && preview.conflictCount === 0;

        if (explicitBulkSync || cleanInstallMirror) {
          const diff = await reconcileBidirectionalSnapshot(primarySnapshot);
          pulledUpserts = diff.upsertedToMirror;
          pushedToPrimaryCount = diff.pushedToPrimaryCount;

          if (pulledUpserts > 0) {
            for (const colName of Object.keys(primarySnapshot)) {
              touchedCollections.add(colName);
            }
          }

          if (diff.toPushToPrimary.length > 0) {
            for (let i = 0; i < diff.toPushToPrimary.length; i += 600) {
              const chunk = diff.toPushToPrimary.slice(i, i + 600);
              const grouped = new Map<string, Array<{ docId: string; data: Record<string, unknown> }>>();
              for (const item of chunk) {
                const arr = grouped.get(item.collectionName) || [];
                arr.push({ docId: item.docId, data: item.data });
                grouped.set(item.collectionName, arr);
                touchedCollections.add(item.collectionName);
              }
              await runPrimarySqlTransaction(async (tx) => {
                for (const [colName, rows] of grouped.entries()) {
                  await upsertBatchDirectWithTx(tx, colName, rows);
                }
              });
            }
          }

          const nowIso = new Date().toISOString();
          await setMirrorStates({
            last_pull_at: nowIso,
            last_sync_at: nowIso,
            last_primary_ok_at: nowIso,
            last_primary_error: "",
            ...(pushedOutboxOps > 0 || pushedToPrimaryCount > 0 ? { last_push_at: nowIso } : {}),
            pending_only_primary: "0",
            pending_only_mirror: "0",
            pending_conflicts: "0",
          });
        } else {
          let remainingOnlyPrimary = preview.onlyInExternalCount;
          if (options.reason === "install" && preview.onlyInExternalCount > 0) {
            const pullOnlyRes = await applyApprovedSnapshotSync(primarySnapshot, {
              syncExternalToMirror: true,
              syncMirrorToExternal: false,
              skipBootstrap: false,
            });
            pulledUpserts = pullOnlyRes.copiedToMirrorCount;
            if (pulledUpserts > 0) {
              for (const colName of pullOnlyRes.touchedMirrorCollections) {
                touchedCollections.add(colName);
              }
              remainingOnlyPrimary = 0;
            }
          }
          await setMirrorStates({
            last_primary_ok_at: new Date().toISOString(),
            last_primary_error: "",
            pending_only_primary: String(remainingOnlyPrimary),
            pending_only_mirror: String(preview.onlyInMirrorCount),
            pending_conflicts: String(preview.conflictCount),
          });
        }
      } else if (pushedOutboxOps > 0) {
        await setMirrorStates({ last_push_at: new Date().toISOString() });
      }

      markPrimaryHealthy();
      global._lastPeriodicSyncMs = Date.now();
      void options.reason;

      if (touchedCollections.size > 0 && global._syncNotifyCallback) {
        global._syncNotifyCallback([...touchedCollections]);
      }

      return {
        ok: true,
        provider: cfg.provider,
        failoverActive: false,
        pushedOutboxOps,
        seededEmptyPrimaryRecords: pushedToPrimaryCount,
        pushedToPrimaryCount,
        pulledUpserts,
        pulledDeletes,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || "Sync failed.");
      if (isFailoverWorthyError(err)) {
        activateFailover(err);
      }
      return {
        ok: false,
        provider: cfg.provider,
        failoverActive: Boolean(global._primaryFailoverActive),
        pushedOutboxOps,
        seededEmptyPrimaryRecords: pushedToPrimaryCount,
        pushedToPrimaryCount,
        pulledUpserts,
        pulledDeletes,
        error: msg,
      };
    }
  });
}

function getExtraSqlBackupTargets(): BackupDbTarget[] {
  const cfg = loadRuntimeInstallConfig();
  const list = Array.isArray(cfg.backupDatabases) ? cfg.backupDatabases : [];
  if (list.length === 0) return [];
  const mirrorPath = path.resolve(getSqliteBackupFilePath());
  const primarySqlitePath =
    cfg.provider === "sqlite" && cfg.connectionUrl
      ? path.resolve(extractSqlitePathFromUrl(cfg.connectionUrl))
      : "";
  const seenKeys = new Set<string>();
  const valid: BackupDbTarget[] = [];
  for (const item of list) {
    if (!item || item.provider === "none" || item.provider === "firebase") continue;
    const url = String(item.connectionUrl || "").trim();
    if (!url) continue;
    if (item.provider === "sqlite") {
      const targetPath = path.resolve(extractSqlitePathFromUrl(url));
      if (targetPath === mirrorPath || (primarySqlitePath && targetPath === primarySqlitePath)) {
        continue;
      }
      const key = `sqlite::${targetPath}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      valid.push({ ...item, connectionUrl: `sqlite:${targetPath}` });
    } else {
      if (item.provider === cfg.provider && url === String(cfg.connectionUrl || "").trim()) {
        continue;
      }
      const key = `${item.provider}::${url}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      valid.push(item);
    }
  }
  return valid;
}

function getExtraPgPool(target: BackupDbTarget): Pool | null {
  const url = String(target.connectionUrl || "").trim();
  if (!url || target.provider === "mysql" || target.provider === "sqlite" || target.provider === "firebase") return null;
  const useSsl = resolveSslPreference(url, target.ssl);
  const key = `${target.provider}::${url}::${useSsl ? "ssl" : "plain"}`;
  if (!global._extraPgPools) global._extraPgPools = new Map();
  let pool = global._extraPgPools.get(key);
  if (!pool) {
    pool = new Pool({
      connectionString: url,
      max: 4,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      statement_timeout: 20000,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
    });
    pool.on("error", () => {});
    global._extraPgPools.set(key, pool);
  }
  return pool;
}

function getExtraMysqlPool(target: BackupDbTarget): MysqlPool | null {
  const url = String(target.connectionUrl || "").trim();
  if (!url || target.provider !== "mysql") return null;
  const useSsl = resolveSslPreference(url, target.ssl);
  const key = `mysql::${url}::${useSsl ? "ssl" : "plain"}`;
  if (!global._extraMysqlPools) global._extraMysqlPools = new Map();
  let pool = global._extraMysqlPools.get(key);
  if (!pool) {
    pool = mysql.createPool({
      uri: url,
      waitForConnections: true,
      connectionLimit: 4,
      connectTimeout: 10000,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
    global._extraMysqlPools.set(key, pool);
  }
  return pool;
}

async function getExtraSqliteDb(target: BackupDbTarget): Promise<{ db: SqlJsDatabase; dbPath: string } | null> {
  if (target.provider !== "sqlite" || !target.connectionUrl) return null;
  const dbPath = extractSqlitePathFromUrl(target.connectionUrl);
  if (!global._extraSqliteDbs) global._extraSqliteDbs = new Map();
  let db = global._extraSqliteDbs.get(dbPath);
  if (!db) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const SQL = await getSqlJsEngine();
    const existing = fs.existsSync(dbPath) ? fs.readFileSync(dbPath) : undefined;
    db = existing && existing.length > 0 ? new SQL.Database(existing) : new SQL.Database();
    global._extraSqliteDbs.set(dbPath, db);
  }
  return { db, dbPath };
}

async function ensureExtraBackupDbSchema(target: BackupDbTarget): Promise<void> {
  const key = `${target.provider}::${target.connectionUrl || ""}`;
  if (!global._extraSchemaPromises) global._extraSchemaPromises = new Map();
  let pending = global._extraSchemaPromises.get(key);
  if (!pending) {
    pending = (async () => {
      const allStatements = splitSqlStatements(getSchemaSql(target.provider));
      const indexStatements = allStatements.filter((s) => /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(s));
      const nonIndexStatements = allStatements.filter((s) => !/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(s));

      if (target.provider === "sqlite") {
        const res = await getExtraSqliteDb(target);
        if (!res) return;
        for (const stmt of nonIndexStatements) res.db.run(stmt);
        await migrateExistingTableColumns("sqlite", { sqliteDb: res.db, sqlitePath: res.dbPath });
        for (const stmt of indexStatements) {
          try {
            res.db.run(stmt);
          } catch {
            // ignore duplicate index
          }
        }
        persistSqliteDb(res.db, res.dbPath);
      } else if (target.provider === "mysql") {
        const pool = getExtraMysqlPool(target);
        if (!pool) return;
        for (const stmt of nonIndexStatements) await pool.query(stmt);
        await migrateExistingTableColumns("mysql", { mysqlPool: pool });
        for (const stmt of indexStatements) await pool.query(stmt).catch(() => {});
      } else {
        const pool = getExtraPgPool(target);
        if (!pool) return;
        if (nonIndexStatements.length > 0) {
          try {
            await pool.query(`${nonIndexStatements.join(";\n")};`);
          } catch {
            for (const stmt of nonIndexStatements) await pool.query(stmt);
          }
        }
        await migrateExistingTableColumns(target.provider, { pgPool: pool });
        for (const stmt of indexStatements) await pool.query(stmt).catch(() => {});
      }
    })().catch((err) => {
      global._extraSchemaPromises?.delete(key);
      throw err;
    });
    global._extraSchemaPromises.set(key, pending);
  }
  await pending;
}

async function applyOpsToExtraBackupTarget(target: BackupDbTarget, ops: MirrorOp[]): Promise<void> {
  if (!ops.length) return;
  await ensureExtraBackupDbSchema(target);

  if (target.provider === "sqlite") {
    const res = await getExtraSqliteDb(target);
    if (!res) return;
    res.db.run("BEGIN IMMEDIATE;");
    try {
      const tx: SqlTxContext = { dialect: "sqlite", sqliteDb: res.db };
      for (const op of ops) {
        if (op.op === "upsert") {
          upsertRowIntoSqliteDb(res.db, op.collectionName, op.docId, op.data, "set");
        } else if (op.op === "delete") {
          await deleteDocumentWithTx(tx, op.collectionName, op.docId);
        } else if (op.op === "delete_collection") {
          await deleteCollectionRowsWithTx(tx, op.collectionName, op.preserveIds || []);
        }
      }
      res.db.run("COMMIT;");
      persistSqliteDb(res.db, res.dbPath);
    } catch (err) {
      try {
        res.db.run("ROLLBACK;");
      } catch {
        // ignore
      }
      throw err;
    }
    return;
  }

  if (target.provider === "mysql") {
    const pool = getExtraMysqlPool(target);
    if (!pool) return;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const tx: SqlTxContext = { dialect: "mysql", mysqlConn: conn };
      let pendingUpserts = new Map<string, Array<{ docId: string; data: Record<string, unknown> }>>();
      const flushUpserts = async () => {
        for (const [colName, items] of pendingUpserts.entries()) {
          if (items.length > 0) await upsertBatchDirectWithTx(tx, colName, items);
        }
        pendingUpserts = new Map();
      };
      for (const op of ops) {
        if (op.op === "upsert") {
          const arr = pendingUpserts.get(op.collectionName) || [];
          arr.push({ docId: op.docId, data: op.data });
          pendingUpserts.set(op.collectionName, arr);
        } else {
          await flushUpserts();
          if (op.op === "delete") await deleteDocumentWithTx(tx, op.collectionName, op.docId);
          else if (op.op === "delete_collection") {
            await deleteCollectionRowsWithTx(tx, op.collectionName, op.preserveIds || []);
          }
        }
      }
      await flushUpserts();
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
    return;
  }

  const pool = getExtraPgPool(target);
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const tx: SqlTxContext = { dialect: "pg", pgClient: client };
    let pendingUpserts = new Map<string, Array<{ docId: string; data: Record<string, unknown> }>>();
    const flushUpserts = async () => {
      for (const [colName, items] of pendingUpserts.entries()) {
        if (items.length > 0) await upsertBatchDirectWithTx(tx, colName, items);
      }
      pendingUpserts = new Map();
    };
    for (const op of ops) {
      if (op.op === "upsert") {
        const arr = pendingUpserts.get(op.collectionName) || [];
        arr.push({ docId: op.docId, data: op.data });
        pendingUpserts.set(op.collectionName, arr);
      } else {
        await flushUpserts();
        if (op.op === "delete") await deleteDocumentWithTx(tx, op.collectionName, op.docId);
        else if (op.op === "delete_collection") {
          await deleteCollectionRowsWithTx(tx, op.collectionName, op.preserveIds || []);
        }
      }
    }
    await flushUpserts();
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function scheduleExtraSqlBackupReplication(ops: MirrorOp[]): void {
  if (!ops || ops.length === 0) return;
  const targets = getExtraSqlBackupTargets();
  if (targets.length === 0) return;
  const opsCopy = [...ops];
  const run = async () => {
    await Promise.allSettled(
      targets.map((target) =>
        applyOpsToExtraBackupTarget(target, opsCopy).catch((err) => {
          console.warn(
            `[Backup Replication] Secondary backup (${target.provider}) sync skipped:`,
            err instanceof Error ? err.message : err,
          );
        }),
      ),
    );
  };
  const next = extraBackupReplicationQueue.then(run, run);
  extraBackupReplicationQueue = next.catch(() => undefined);
}

function scheduleExtraSqlBackupReplicationFromMirrorQueueFallback(): void {
  // No-op when failover already wrote to mirror; sync will seed secondary backups when recovered.
}

export async function seedExtraSqlBackupDatabases(): Promise<void> {
  const targets = getExtraSqlBackupTargets();
  if (targets.length === 0) return;
  const cfg = loadRuntimeInstallConfig();
  let snapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
  try {
    if (isSqlMode() && cfg.provider !== "firebase" && !global._primaryFailoverActive) {
      await ensurePrimarySchemaOnly();
      snapshot = await getPrimarySnapshot();
    } else {
      await getSqliteMirrorDb();
      snapshot = await mirrorGetAllCollections();
    }
  } catch {
    await getSqliteMirrorDb().catch(() => {});
    snapshot = await mirrorGetAllCollections().catch(() => ({}));
  }

  const seedOps: MirrorOp[] = [];
  for (const [collectionName, rows] of Object.entries(snapshot)) {
    if (!COLLECTION_TABLE_MAP[collectionName] || !Array.isArray(rows)) continue;
    for (const row of rows) {
      seedOps.push({ op: "upsert", collectionName, docId: row.id, data: row.data });
    }
  }
  await Promise.allSettled(
    targets.map(async (target) => {
      await ensureExtraBackupDbSchema(target);
      if (seedOps.length > 0) {
        await applyOpsToExtraBackupTarget(target, seedOps);
      }
    }),
  );
}

export async function getFullMirrorSyncStatus() {
  const cfg = loadRuntimeInstallConfig();
  const primaryDisplay = getPrimaryDbDisplayInfo(cfg);
  const backupDatabases = getBackupDbDisplayList(cfg);
  const stats = await getMirrorSyncStats();
  const states = await getMirrorStateMap();
  const relBackup = path.relative(process.cwd(), stats.backupPath);
  const backupRelativePath =
    relBackup && !relBackup.startsWith("..") ? relBackup : `data/${path.basename(stats.backupPath)}`;
  return {
    ...stats,
    primaryProvider: cfg.provider,
    primaryLabel: primaryDisplay.label,
    primaryRole: primaryDisplay.roleLabel,
    primaryTarget: primaryDisplay.targetSummary,
    backupDatabases,
    backupLabel: "Local SQLite Backup & Failover",
    backupRelativePath,
    firestoreSyncConfigured: Boolean(cfg.firebaseConfig?.apiKey && cfg.firebaseConfig?.projectId),
    firestoreProjectId: cfg.firebaseConfig?.projectId || "",
    installed: Boolean(cfg.installed),
    failoverActive: Boolean(global._primaryFailoverActive),
    lastPrimaryError: global._lastPrimaryError || stats.lastPrimaryError || "",
    pendingReviewSummary: {
      onlyInPrimaryCount: Number(states.pending_only_primary || 0),
      onlyInMirrorCount: Number(states.pending_only_mirror || 0),
      conflictCount: Number(states.pending_conflicts || 0),
    },
  };
}

export function startBackgroundSyncLoop(): void {
  // Periodic full-table sync scanning is intentionally disabled so startup and runtime stay fast.
  // Pending failover outbox items flush automatically on writes via scheduleBackgroundPrimaryFlush().
  if (global._syncTimerHandle) {
    clearInterval(global._syncTimerHandle);
    global._syncTimerHandle = undefined;
  }
}
