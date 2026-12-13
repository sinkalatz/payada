import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Database as SqlJsDatabase, type SqlValue } from "sql.js";
import {
  extractSqlitePathFromUrl,
  loadRuntimeInstallConfig,
  resolveSqliteFilePath,
} from "./installConfig.ts";
import {
  COLLECTION_TABLE_MAP,
  cancelPendingSqlitePersist,
  coerceColumnValue,
  flushPendingSqlitePersistsSync,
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
} from "./sqlShared.ts";

export type MirrorOp =
  | { op: "upsert"; collectionName: string; docId: string; data: Record<string, unknown> }
  | { op: "delete"; collectionName: string; docId: string }
  | { op: "delete_collection"; collectionName: string; preserveIds?: string[] };

export interface SyncOutboxItem {
  seq: number;
  collectionName: string;
  docId: string;
  op: "upsert" | "delete" | "delete_collection";
  payload: Record<string, unknown> | null;
  preserveIds: string[];
  createdAt: string;
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = process.env.RUNTIME_CONFIG_DIR
  ? path.resolve(process.env.RUNTIME_CONFIG_DIR)
  : MODULE_DIR;

const MIRROR_INTERNAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS _sync_outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_name TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  op TEXT NOT NULL,
  payload_json TEXT,
  preserve_ids_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_col_doc ON _sync_outbox (collection_name, doc_id);

CREATE TABLE IF NOT EXISTS _sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

declare global {
  var _backupSqliteDb: SqlJsDatabase | undefined;
  var _backupSqlitePath: string | undefined;
  var _backupMirrorSchemaReadyPath: string | undefined;
  var _mirrorOutboxKnownEmpty: boolean | undefined;
}

let mirrorTxQueue: Promise<unknown> = Promise.resolve();

export function getSqliteBackupFilePath(): string {
  const envBackup = String(process.env.SQLITE_BACKUP_PATH || "").trim();
  const baseCandidate = envBackup
    ? resolveSqliteFilePath(envBackup)
    : path.resolve(RUNTIME_DIR, "data", "school-fees-backup.sqlite");

  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider === "sqlite" && cfg.connectionUrl) {
    try {
      const primaryPath = extractSqlitePathFromUrl(cfg.connectionUrl);
      if (path.resolve(primaryPath) === path.resolve(baseCandidate)) {
        const ext = path.extname(baseCandidate) || ".sqlite";
        const stem = baseCandidate.slice(0, baseCandidate.length - ext.length);
        return `${stem}-mirror${ext}`;
      }
    } catch {
      // Ignore path conflict inspection error
    }
  }
  return baseCandidate;
}

export function resetSqliteMirrorCache(): void {
  if (global._backupSqlitePath) {
    flushPendingSqlitePersistsSync(global._backupSqlitePath);
    cancelPendingSqlitePersist(global._backupSqlitePath);
  }
  if (global._backupSqliteDb) {
    try {
      global._backupSqliteDb.close();
    } catch {
      // ignore close errors
    }
    global._backupSqliteDb = undefined;
  }
  global._backupSqlitePath = undefined;
  global._backupMirrorSchemaReadyPath = undefined;
  global._mirrorOutboxKnownEmpty = undefined;
}

export async function getSqliteMirrorDb(): Promise<{ db: SqlJsDatabase; dbPath: string }> {
  const targetPath = getSqliteBackupFilePath();
  let fileExisted = true;
  if (!global._backupSqliteDb || global._backupSqlitePath !== targetPath) {
    if (global._backupSqlitePath) {
      flushPendingSqlitePersistsSync(global._backupSqlitePath);
      cancelPendingSqlitePersist(global._backupSqlitePath);
    }
    if (global._backupSqliteDb) {
      try {
        global._backupSqliteDb.close();
      } catch {
        // ignore close errors
      }
      global._backupSqliteDb = undefined;
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const SQL = await getSqlJsEngine();
    fileExisted = fs.existsSync(targetPath);
    const existing = fileExisted ? fs.readFileSync(targetPath) : undefined;
    global._backupSqliteDb =
      existing && existing.length > 0 ? new SQL.Database(existing) : new SQL.Database();
    global._backupSqlitePath = targetPath;
    global._backupMirrorSchemaReadyPath = undefined;
  }

  if (global._backupMirrorSchemaReadyPath !== targetPath) {
    const schemaSql = fs.readFileSync(new URL("./schema.sqlite.sql", import.meta.url), "utf8");
    global._backupSqliteDb.run(schemaSql);
    global._backupSqliteDb.run(MIRROR_INTERNAL_SCHEMA);
    if (!fileExisted) {
      persistSqliteDb(global._backupSqliteDb, targetPath, { immediate: true });
    } else {
      persistSqliteDb(global._backupSqliteDb, targetPath);
    }
    global._backupMirrorSchemaReadyPath = targetPath;
    global._mirrorOutboxKnownEmpty = undefined;
  }

  return { db: global._backupSqliteDb, dbPath: targetPath };
}

export function upsertRowIntoSqliteDb(
  db: SqlJsDatabase,
  collectionName: string,
  docId: string,
  rawPayload: Record<string, unknown>,
  mode: "set" | "merge" | "update",
): Record<string, unknown> {
  const cfg = getTableConfig(collectionName);
  const nowIso = new Date().toISOString();
  const resolved = resolveServerPayload(rawPayload, nowIso) as Record<string, unknown>;

  let finalData: Record<string, unknown>;
  if (mode === "merge" || mode === "update") {
    const list = sqliteQueryAll(db, `SELECT data FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
    if (mode === "update" && !list.length) {
      throw new Error(`Document ${collectionName}/${docId} not found.`);
    }
    const prev = list.length ? parseStoredData(list[0].data) : {};
    finalData = { ...prev, ...resolved };
  } else {
    finalData = { ...resolved };
  }

  const colNames: string[] = ["id", "data"];
  const values: unknown[] = [docId, JSON.stringify(finalData)];

  for (const [jsonKey, meta] of Object.entries(cfg.columns)) {
    if (jsonKey in finalData) {
      colNames.push(meta.col);
      values.push(coerceColumnValue(finalData[jsonKey], meta.type, "sqlite"));
    } else if (collectionName === "users" && jsonKey === "uid") {
      colNames.push(meta.col);
      values.push(docId);
    } else if (collectionName === "accessTokens" && jsonKey === "code") {
      colNames.push(meta.col);
      values.push(docId);
    }
  }

  const placeholders = colNames.map(() => "?").join(", ");
  const updateAssignments = colNames
    .filter((c) => c !== "id")
    .map((c) => `${c} = excluded.${c}`)
    .join(", ");
  const sql = `INSERT INTO ${cfg.table} (${colNames.join(", ")}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updateAssignments}`;
  sqliteRun(db, sql, values as SqlValue[]);
  return finalData;
}

export function deleteRowFromSqliteDb(db: SqlJsDatabase, collectionName: string, docId: string): void {
  const cfg = getTableConfig(collectionName);
  sqliteRun(db, `DELETE FROM ${cfg.table} WHERE id = ?`, [docId]);
}

export function deleteCollectionFromSqliteDb(
  db: SqlJsDatabase,
  collectionName: string,
  preserveIds: string[] = [],
): void {
  const cfg = getTableConfig(collectionName);
  if (preserveIds.length > 0) {
    const placeholders = preserveIds.map(() => "?").join(", ");
    sqliteRun(db, `DELETE FROM ${cfg.table} WHERE id NOT IN (${placeholders})`, preserveIds);
    return;
  }
  sqliteRun(db, `DELETE FROM ${cfg.table}`);
}

export function recordOutboxOp(db: SqlJsDatabase, item: MirrorOp): void {
  global._mirrorOutboxKnownEmpty = false;
  const nowIso = new Date().toISOString();
  if (item.op === "upsert") {
    sqliteRun(
      db,
      `DELETE FROM _sync_outbox WHERE collection_name = ? AND doc_id = ? AND op IN ('upsert', 'delete')`,
      [item.collectionName, item.docId],
    );
    sqliteRun(
      db,
      `INSERT INTO _sync_outbox (collection_name, doc_id, op, payload_json, preserve_ids_json, created_at) VALUES (?, ?, 'upsert', ?, NULL, ?)`,
      [item.collectionName, item.docId, JSON.stringify(item.data), nowIso],
    );
    return;
  }

  if (item.op === "delete") {
    sqliteRun(
      db,
      `DELETE FROM _sync_outbox WHERE collection_name = ? AND doc_id = ? AND op IN ('upsert', 'delete')`,
      [item.collectionName, item.docId],
    );
    sqliteRun(
      db,
      `INSERT INTO _sync_outbox (collection_name, doc_id, op, payload_json, preserve_ids_json, created_at) VALUES (?, ?, 'delete', NULL, NULL, ?)`,
      [item.collectionName, item.docId, nowIso],
    );
    return;
  }

  const preserve = Array.isArray(item.preserveIds) ? item.preserveIds : [];
  if (preserve.length > 0) {
    const placeholders = preserve.map(() => "?").join(", ");
    sqliteRun(
      db,
      `DELETE FROM _sync_outbox WHERE collection_name = ? AND op IN ('upsert', 'delete') AND doc_id NOT IN (${placeholders})`,
      [item.collectionName, ...preserve],
    );
  } else {
    sqliteRun(db, `DELETE FROM _sync_outbox WHERE collection_name = ?`, [item.collectionName]);
  }
  sqliteRun(
    db,
    `INSERT INTO _sync_outbox (collection_name, doc_id, op, payload_json, preserve_ids_json, created_at) VALUES (?, '__all__', 'delete_collection', NULL, ?, ?)`,
    [item.collectionName, JSON.stringify(preserve), nowIso],
  );
}

export function runInMirrorTransaction<T>(
  fn: (db: SqlJsDatabase, queueOp: (op: MirrorOp) => void) => Promise<T> | T,
  options: { queueOutbox?: boolean } = {},
): Promise<T> {
  const queueOutbox = Boolean(options.queueOutbox);
  const runTask = async (): Promise<T> => {
    const { db, dbPath } = await getSqliteMirrorDb();
    const ops: MirrorOp[] = [];
    db.run("BEGIN IMMEDIATE;");
    try {
      const result = await fn(db, (op) => ops.push(op));
      if (queueOutbox && ops.length > 0) {
        for (const op of ops) {
          recordOutboxOp(db, op);
        }
      }
      db.run("COMMIT;");
      persistSqliteDb(db, dbPath);
      return result;
    } catch (err) {
      try {
        db.run("ROLLBACK;");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  };
  const next = mirrorTxQueue.then(runTask, runTask);
  mirrorTxQueue = next.catch(() => undefined);
  return next;
}

export async function applyMirrorOps(
  ops: MirrorOp[],
  options: { queueOutbox?: boolean } = {},
): Promise<void> {
  if (!ops.length) return;
  await runInMirrorTransaction((db, queueOp) => {
    for (const op of ops) {
      if (op.op === "upsert") {
        upsertRowIntoSqliteDb(db, op.collectionName, op.docId, op.data, "set");
      } else if (op.op === "delete") {
        deleteRowFromSqliteDb(db, op.collectionName, op.docId);
      } else if (op.op === "delete_collection") {
        deleteCollectionFromSqliteDb(db, op.collectionName, op.preserveIds || []);
      }
      queueOp(op);
    }
  }, options);
}

export async function mirrorQueryCollectionRows(
  collectionName: string,
  filters: QueryFilter[] = [],
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const { db } = await getSqliteMirrorDb();
  const cfg = getTableConfig(collectionName);
  const whereClauses: string[] = [];
  const params: SqlValue[] = [];

  for (const filter of filters) {
    const field = validateFieldName(filter.field);
    const colMeta =
      field === "__name__" || field === "id" ? { col: "id", type: "text" as const } : cfg.columns[field];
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
        params.push(...arr);
        whereClauses.push(`CAST(${colMeta.col} AS TEXT) IN (${placeholders})`);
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

export async function mirrorGetDocumentRow(
  collectionName: string,
  docId: string,
): Promise<{ id: string; exists: boolean; data: Record<string, unknown> | null }> {
  const { db } = await getSqliteMirrorDb();
  const cfg = getTableConfig(collectionName);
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

export async function mirrorCountCollectionRows(collectionName: string): Promise<number> {
  const { db } = await getSqliteMirrorDb();
  const cfg = getTableConfig(collectionName);
  const rows = sqliteQueryAll(db, `SELECT COUNT(*) AS cnt FROM ${cfg.table}`);
  return Number(rows[0]?.cnt || 0);
}

export async function mirrorGetAllCollections(): Promise<
  Record<string, Array<{ id: string; data: Record<string, unknown> }>>
> {
  const { db } = await getSqliteMirrorDb();
  const out: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
  for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
    const rows = sqliteQueryAll(db, `SELECT * FROM ${cfg.table}`);
    out[colName] = rows.map((r) => ({
      id: String(r.id),
      data: hydrateRowDataFromSqlRecord(colName, r),
    }));
  }
  return out;
}

export async function getMirrorOutboxItems(limit = 1000): Promise<SyncOutboxItem[]> {
  const { db } = await getSqliteMirrorDb();
  const rows = sqliteQueryAll(
    db,
    `SELECT seq, collection_name, doc_id, op, payload_json, preserve_ids_json, created_at FROM _sync_outbox ORDER BY seq ASC LIMIT ?`,
    [limit],
  );
  return rows.map((r) => ({
    seq: Number(r.seq),
    collectionName: String(r.collection_name),
    docId: String(r.doc_id),
    op: String(r.op) as SyncOutboxItem["op"],
    payload: r.payload_json ? parseStoredData(r.payload_json) : null,
    preserveIds: r.preserve_ids_json ? (JSON.parse(String(r.preserve_ids_json)) as string[]) : [],
    createdAt: String(r.created_at || ""),
  }));
}

export async function getMirrorOutboxForCollection(collectionName: string): Promise<SyncOutboxItem[]> {
  if (global._mirrorOutboxKnownEmpty === true) {
    return [];
  }
  const { db } = await getSqliteMirrorDb();
  const rows = sqliteQueryAll(
    db,
    `SELECT seq, collection_name, doc_id, op, payload_json, preserve_ids_json, created_at FROM _sync_outbox WHERE collection_name = ? ORDER BY seq ASC`,
    [collectionName],
  );
  if (rows.length === 0) {
    const cntRows = sqliteQueryAll(db, `SELECT 1 AS has_row FROM _sync_outbox LIMIT 1`);
    global._mirrorOutboxKnownEmpty = cntRows.length === 0;
  } else {
    global._mirrorOutboxKnownEmpty = false;
  }
  return rows.map((r) => ({
    seq: Number(r.seq),
    collectionName: String(r.collection_name),
    docId: String(r.doc_id),
    op: String(r.op) as SyncOutboxItem["op"],
    payload: r.payload_json ? parseStoredData(r.payload_json) : null,
    preserveIds: r.preserve_ids_json ? (JSON.parse(String(r.preserve_ids_json)) as string[]) : [],
    createdAt: String(r.created_at || ""),
  }));
}

export async function getMirrorOutboxCount(): Promise<number> {
  if (global._mirrorOutboxKnownEmpty === true) {
    return 0;
  }
  const { db } = await getSqliteMirrorDb();
  const rows = sqliteQueryAll(db, `SELECT COUNT(*) AS cnt FROM _sync_outbox`);
  const cnt = Number(rows[0]?.cnt || 0);
  global._mirrorOutboxKnownEmpty = cnt === 0;
  return cnt;
}

export async function deleteMirrorOutboxSeqs(seqs: number[]): Promise<void> {
  if (!seqs.length) return;
  await runInMirrorTransaction((db) => {
    const placeholders = seqs.map(() => "?").join(", ");
    sqliteRun(db, `DELETE FROM _sync_outbox WHERE seq IN (${placeholders})`, seqs);
    const rem = sqliteQueryAll(db, `SELECT 1 AS has_row FROM _sync_outbox LIMIT 1`);
    global._mirrorOutboxKnownEmpty = rem.length === 0;
  });
}

export async function clearMirrorOutbox(): Promise<void> {
  await runInMirrorTransaction((db) => {
    sqliteRun(db, `DELETE FROM _sync_outbox`);
    global._mirrorOutboxKnownEmpty = true;
  });
}

export async function setMirrorStates(entries: Record<string, string>): Promise<void> {
  const list = Object.entries(entries);
  if (!list.length) return;
  await runInMirrorTransaction((db) => {
    for (const [k, v] of list) {
      sqliteRun(
        db,
        `INSERT INTO _sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [k, String(v ?? "")],
      );
    }
  });
}

export async function getMirrorStateMap(): Promise<Record<string, string>> {
  const { db } = await getSqliteMirrorDb();
  const rows = sqliteQueryAll(db, `SELECT key, value FROM _sync_state`);
  const out: Record<string, string> = {};
  for (const r of rows) {
    out[String(r.key)] = String(r.value ?? "");
  }
  return out;
}

function canonicalizeForCompare(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return val.map((item) => canonicalizeForCompare(item));
  }
  const obj = val as Record<string, unknown>;
  if (obj.__type === "timestamp" || obj.__type === "date") {
    const ms = parseAnyTimestampMs(obj);
    if (ms > 0) {
      return { __type: "timestamp", ms };
    }
  }
  const sortedKeys = Object.keys(obj).sort();
  const out: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    if (obj[k] !== undefined) {
      out[k] = canonicalizeForCompare(obj[k]);
    }
  }
  return out;
}

function canonicalSerialize(val: unknown): string {
  return JSON.stringify(canonicalizeForCompare(val));
}

function parseAnyTimestampMs(val: unknown): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === "number") {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return val < 1e12 ? val * 1000 : val;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if (typeof obj.ms === "number" && Number.isFinite(obj.ms) && obj.ms > 0) {
      return obj.ms;
    }
    if (typeof obj.seconds === "number" && Number.isFinite(obj.seconds) && obj.seconds > 0) {
      return obj.seconds * 1000 + Math.floor(Number(obj.nanoseconds || 0) / 1e6);
    }
    if (typeof obj.iso === "string") {
      const parsed = Date.parse(obj.iso);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
  }
  return 0;
}

const FRESHNESS_FIELDS = [
  "updatedAt",
  "lastLoginAt",
  "tokenVerifiedAt",
  "approvedAt",
  "usedAt",
  "paidAt",
  "lastUpdatedAt",
  "modifiedAt",
  "createdAt",
  "lastSeenAt",
];

function extractDocFreshnessMs(data: Record<string, unknown>): number {
  let maxMs = 0;
  for (const field of FRESHNESS_FIELDS) {
    const ms = parseAnyTimestampMs(data[field]);
    if (ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

function userStatusRank(status: unknown): number {
  if (status === "approved") return 3;
  if (status === "token_verified") return 2;
  if (status === "pending_token") return 1;
  return 0;
}

const INTENTIONALLY_NULLABLE_KEYS = new Set(["tokenDeadlineAt", "schoolId"]);

export function mergeTwoRecordsBidirectional(
  colName: string,
  docId: string,
  primaryData: Record<string, unknown>,
  mirrorData: Record<string, unknown>,
): {
  merged: Record<string, unknown>;
  primaryNeedsWrite: boolean;
  mirrorNeedsWrite: boolean;
} {
  const p = primaryData && typeof primaryData === "object" ? primaryData : {};
  const m = mirrorData && typeof mirrorData === "object" ? mirrorData : {};

  if (canonicalSerialize(p) === canonicalSerialize(m)) {
    return { merged: p, primaryNeedsWrite: false, mirrorNeedsWrite: false };
  }

  const pFresh = extractDocFreshnessMs(p);
  const mFresh = extractDocFreshnessMs(m);

  let preferMirror = mFresh > pFresh;
  if (colName === "users" && mFresh === pFresh) {
    if (userStatusRank(m.status) > userStatusRank(p.status)) {
      preferMirror = true;
    }
  }

  const newer = preferMirror ? m : p;
  const older = preferMirror ? p : m;
  const merged: Record<string, unknown> = { ...newer };

  for (const [k, olderVal] of Object.entries(older)) {
    if (olderVal === undefined || olderVal === null) continue;
    if (!(k in merged) || merged[k] === undefined) {
      merged[k] = olderVal;
    } else if (merged[k] === "" && typeof olderVal === "string" && olderVal !== "") {
      merged[k] = olderVal;
    } else if (merged[k] === null && !INTENTIONALLY_NULLABLE_KEYS.has(k)) {
      merged[k] = olderVal;
    }
  }

  if (colName === "schools") {
    if (Array.isArray(p.academicYears) || Array.isArray(m.academicYears)) {
      const yearMap = new Map<string, unknown>();
      const combined = [
        ...(Array.isArray(older.academicYears) ? older.academicYears : []),
        ...(Array.isArray(newer.academicYears) ? newer.academicYears : []),
      ];
      for (const y of combined) {
        if (y !== null && y !== undefined && String(y).trim() !== "") {
          yearMap.set(String(y), y);
        }
      }
      merged.academicYears = Array.from(yearMap.values()).sort((a, b) => Number(a) - Number(b));
    }
    if (
      p.routesByYear &&
      typeof p.routesByYear === "object" &&
      !Array.isArray(p.routesByYear) &&
      m.routesByYear &&
      typeof m.routesByYear === "object" &&
      !Array.isArray(m.routesByYear)
    ) {
      merged.routesByYear = {
        ...(older.routesByYear as Record<string, unknown>),
        ...(newer.routesByYear as Record<string, unknown>),
      };
    }
  }

  if (colName === "systemSettings") {
    if (docId === "academicYears" && (Array.isArray(p.years) || Array.isArray(m.years))) {
      const yearMap = new Map<string, unknown>();
      const combined = [
        ...(Array.isArray(older.years) ? older.years : []),
        ...(Array.isArray(newer.years) ? newer.years : []),
      ];
      for (const y of combined) {
        if (y !== null && y !== undefined && String(y).trim() !== "") {
          yearMap.set(String(y), y);
        }
      }
      merged.years = Array.from(yearMap.values()).sort((a, b) => Number(a) - Number(b));
    } else if (docId === "bootstrap") {
      merged.installed = Boolean(p.installed ?? m.installed ?? true);
    }
  }

  if (colName === "users") {
    if (!merged.uid) merged.uid = docId;
    if (!merged.passwordHash && typeof older.passwordHash === "string" && older.passwordHash) {
      merged.passwordHash = older.passwordHash;
    }
    if (mFresh === pFresh && userStatusRank(older.status) > userStatusRank(merged.status)) {
      merged.status = older.status;
      if (older.role) merged.role = older.role;
      if (older.schoolId !== undefined) merged.schoolId = older.schoolId;
      if (older.approvedAt) merged.approvedAt = older.approvedAt;
      if (older.tokenVerifiedAt) merged.tokenVerifiedAt = older.tokenVerifiedAt;
    }
    if (merged.status === "approved" || merged.status === "token_verified") {
      merged.tokenDeadlineAt = null;
    }
  }

  const mergedCanon = canonicalSerialize(merged);
  const primaryNeedsWrite = mergedCanon !== canonicalSerialize(p);
  const mirrorNeedsWrite = mergedCanon !== canonicalSerialize(m);

  return { merged, primaryNeedsWrite, mirrorNeedsWrite };
}

export interface BidirectionalReconcileResult {
  upsertedToMirror: number;
  pushedToPrimaryCount: number;
  toPushToPrimary: Array<{
    collectionName: string;
    docId: string;
    data: Record<string, unknown>;
  }>;
}

export async function reconcileBidirectionalSnapshot(
  snapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>>,
): Promise<BidirectionalReconcileResult> {
  let upsertedToMirror = 0;
  const toPushToPrimary: Array<{
    collectionName: string;
    docId: string;
    data: Record<string, unknown>;
  }> = [];

  await runInMirrorTransaction((db) => {
    for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
      const primaryRows = Array.isArray(snapshot[colName]) ? snapshot[colName] : [];
      const primaryMap = new Map<string, Record<string, unknown>>();
      for (const row of primaryRows) {
        if (!row || !row.id) continue;
        primaryMap.set(String(row.id), row.data && typeof row.data === "object" ? row.data : {});
      }

      const existingRows = sqliteQueryAll(db, `SELECT id, data FROM ${cfg.table}`);
      const mirrorMap = new Map<string, Record<string, unknown>>();
      for (const row of existingRows) {
        mirrorMap.set(String(row.id), parseStoredData(row.data));
      }

      for (const [docId, pData] of primaryMap.entries()) {
        const mData = mirrorMap.get(docId);
        if (!mData) {
          upsertRowIntoSqliteDb(db, colName, docId, pData, "set");
          upsertedToMirror += 1;
        } else {
          const mergedResult = mergeTwoRecordsBidirectional(colName, docId, pData, mData);
          if (mergedResult.mirrorNeedsWrite) {
            upsertRowIntoSqliteDb(db, colName, docId, mergedResult.merged, "set");
            upsertedToMirror += 1;
          }
          if (mergedResult.primaryNeedsWrite) {
            toPushToPrimary.push({
              collectionName: colName,
              docId,
              data: mergedResult.merged,
            });
          }
        }
      }

      for (const [docId, mData] of mirrorMap.entries()) {
        if (!primaryMap.has(docId)) {
          toPushToPrimary.push({
            collectionName: colName,
            docId,
            data: mData,
          });
        }
      }
    }
  });

  return {
    upsertedToMirror,
    pushedToPrimaryCount: toPushToPrimary.length,
    toPushToPrimary,
  };
}

export async function reconcilePrimarySnapshotIntoMirror(
  snapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>>,
): Promise<{ upserted: number; deleted: number; pushedToPrimaryCount: number; toPushToPrimary: Array<{ collectionName: string; docId: string; data: Record<string, unknown> }> }> {
  const res = await reconcileBidirectionalSnapshot(snapshot);
  return {
    upserted: res.upsertedToMirror,
    deleted: 0,
    pushedToPrimaryCount: res.pushedToPrimaryCount,
    toPushToPrimary: res.toPushToPrimary,
  };
}

export type ConflictResolutionChoice = "latest" | "external" | "mirror" | "skip";

export interface ConflictPreviewItem {
  key: string;
  collectionName: string;
  docId: string;
  displayLabel: string;
  externalUpdatedAtMs: number;
  externalUpdatedAtIso: string;
  mirrorUpdatedAtMs: number;
  mirrorUpdatedAtIso: string;
  recommendedWinner: "external" | "mirror" | "tie";
  externalSummary: Record<string, unknown>;
  mirrorSummary: Record<string, unknown>;
}

export interface SnapshotPreviewResult {
  externalTotalRecords: number;
  mirrorTotalRecords: number;
  onlyInExternalCount: number;
  onlyInMirrorCount: number;
  onlyInExternalByCollection: Record<string, number>;
  onlyInMirrorByCollection: Record<string, number>;
  conflictCount: number;
  conflicts: ConflictPreviewItem[];
  hasDifferences: boolean;
}

function sanitizeRecordForPreview(colName: string, data: Record<string, unknown>): Record<string, unknown> {
  if (colName !== "users" || !("passwordHash" in data)) return data;
  const copy = { ...data };
  delete copy.passwordHash;
  return copy;
}

function buildDisplayLabel(colName: string, docId: string, data: Record<string, unknown>): string {
  const candidates = [
    data.fullName,
    data.name,
    data.staffName,
    data.studentName,
    data.email,
    data.accountName,
    data.receiptNo,
    data.code,
    data.title,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) {
      return c.trim();
    }
  }
  return `${colName}/${docId}`;
}

function buildCompactSummary(colName: string, data: Record<string, unknown>): Record<string, unknown> {
  const safe = sanitizeRecordForPreview(colName, data);
  const summary: Record<string, unknown> = {};
  const priorityKeys = [
    "fullName",
    "name",
    "email",
    "role",
    "status",
    "schoolId",
    "year",
    "className",
    "stream",
    "amount",
    "receiptNo",
    "studentName",
    "staffName",
    "month",
    "netSalary",
    "bankName",
    "accountNo",
    "phone",
    "paidAt",
    "updatedAt",
    "lastLoginAt",
  ];
  for (const key of priorityKeys) {
    if (key in safe && safe[key] !== undefined && safe[key] !== null && safe[key] !== "") {
      const val = safe[key];
      if (val && typeof val === "object" && "__type" in (val as Record<string, unknown>)) {
        const ms = parseAnyTimestampMs(val);
        if (ms > 0) summary[key] = new Date(ms).toISOString();
      } else {
        summary[key] = val;
      }
    }
  }
  return summary;
}

function buildExternalMapForCollection(
  colName: string,
  rows: Array<{ id: string; data: Record<string, unknown> }> | undefined,
  skipBootstrap: boolean,
): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(rows)) return map;
  for (const row of rows) {
    if (!row || !row.id) continue;
    const docId = String(row.id);
    if (skipBootstrap && colName === "systemSettings" && docId === "bootstrap") continue;
    map.set(docId, row.data && typeof row.data === "object" ? row.data : {});
  }
  return map;
}

export async function previewBidirectionalSnapshot(
  externalSnapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>>,
  options: { skipBootstrap?: boolean; mirrorOverrideSnapshot?: Record<string, Array<{ id: string; data: Record<string, unknown> }>> } = {},
): Promise<SnapshotPreviewResult> {
  const skipBootstrap = Boolean(options.skipBootstrap);
  const { db } = await getSqliteMirrorDb();

  let externalTotalRecords = 0;
  let mirrorTotalRecords = 0;
  let onlyInExternalCount = 0;
  let onlyInMirrorCount = 0;
  const onlyInExternalByCollection: Record<string, number> = {};
  const onlyInMirrorByCollection: Record<string, number> = {};
  const conflicts: ConflictPreviewItem[] = [];

  for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
    const extMap = buildExternalMapForCollection(colName, externalSnapshot[colName], skipBootstrap);

    let mirrorMap: Map<string, Record<string, unknown>>;
    if (options.mirrorOverrideSnapshot) {
      mirrorMap = buildExternalMapForCollection(colName, options.mirrorOverrideSnapshot[colName], skipBootstrap);
    } else {
      mirrorMap = new Map<string, Record<string, unknown>>();
      const existingRows = sqliteQueryAll(db, `SELECT id, data FROM ${cfg.table}`);
      for (const row of existingRows) {
        const docId = String(row.id);
        if (skipBootstrap && colName === "systemSettings" && docId === "bootstrap") continue;
        mirrorMap.set(docId, parseStoredData(row.data));
      }
    }

    externalTotalRecords += extMap.size;
    mirrorTotalRecords += mirrorMap.size;

    let colOnlyExternal = 0;
    let colOnlyMirror = 0;

    for (const [docId, extData] of extMap.entries()) {
      const mData = mirrorMap.get(docId);
      if (!mData) {
        colOnlyExternal += 1;
        onlyInExternalCount += 1;
        continue;
      }
      if (canonicalSerialize(extData) !== canonicalSerialize(mData)) {
        const extMs = extractDocFreshnessMs(extData);
        const mirMs = extractDocFreshnessMs(mData);
        const recommendedWinner: "external" | "mirror" | "tie" =
          extMs > mirMs ? "external" : mirMs > extMs ? "mirror" : "tie";

        conflicts.push({
          key: `${colName}/${docId}`,
          collectionName: colName,
          docId,
          displayLabel: buildDisplayLabel(colName, docId, extData) || buildDisplayLabel(colName, docId, mData),
          externalUpdatedAtMs: extMs,
          externalUpdatedAtIso: extMs > 0 ? new Date(extMs).toISOString() : "",
          mirrorUpdatedAtMs: mirMs,
          mirrorUpdatedAtIso: mirMs > 0 ? new Date(mirMs).toISOString() : "",
          recommendedWinner,
          externalSummary: buildCompactSummary(colName, extData),
          mirrorSummary: buildCompactSummary(colName, mData),
        });
      }
    }

    for (const docId of mirrorMap.keys()) {
      if (!extMap.has(docId)) {
        colOnlyMirror += 1;
        onlyInMirrorCount += 1;
      }
    }

    if (colOnlyExternal > 0) onlyInExternalByCollection[colName] = colOnlyExternal;
    if (colOnlyMirror > 0) onlyInMirrorByCollection[colName] = colOnlyMirror;
  }

  return {
    externalTotalRecords,
    mirrorTotalRecords,
    onlyInExternalCount,
    onlyInMirrorCount,
    onlyInExternalByCollection,
    onlyInMirrorByCollection,
    conflictCount: conflicts.length,
    conflicts,
    hasDifferences: onlyInExternalCount > 0 || onlyInMirrorCount > 0 || conflicts.length > 0,
  };
}

export function resolveApprovedConflictRecord(
  colName: string,
  docId: string,
  extData: Record<string, unknown>,
  mirrorData: Record<string, unknown>,
  choice: ConflictResolutionChoice,
): {
  merged: Record<string, unknown>;
  writeToExternal: boolean;
  writeToMirror: boolean;
} {
  if (choice === "skip") {
    return { merged: mirrorData, writeToExternal: false, writeToMirror: false };
  }
  if (choice === "external") {
    const canonExt = canonicalSerialize(extData);
    return {
      merged: extData,
      writeToExternal: false,
      writeToMirror: canonExt !== canonicalSerialize(mirrorData),
    };
  }
  if (choice === "mirror") {
    const canonMir = canonicalSerialize(mirrorData);
    return {
      merged: mirrorData,
      writeToExternal: canonMir !== canonicalSerialize(extData),
      writeToMirror: false,
    };
  }
  const merged = mergeTwoRecordsBidirectional(colName, docId, extData, mirrorData);
  return {
    merged: merged.merged,
    writeToExternal: merged.primaryNeedsWrite,
    writeToMirror: merged.mirrorNeedsWrite,
  };
}

export async function applyApprovedSnapshotSync(
  externalSnapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>>,
  options: {
    syncExternalToMirror?: boolean;
    syncMirrorToExternal?: boolean;
    forceAllExternalToMirror?: boolean;
    forceAllMirrorToExternal?: boolean;
    resolutions?: Record<string, ConflictResolutionChoice>;
    skipBootstrap?: boolean;
  } = {},
): Promise<{
  copiedToMirrorCount: number;
  updatedMirrorFromConflicts: number;
  toPushToExternal: Array<{ collectionName: string; docId: string; data: Record<string, unknown> }>;
  touchedMirrorCollections: string[];
}> {
  const syncExternalToMirror = options.syncExternalToMirror !== false;
  const syncMirrorToExternal = options.syncMirrorToExternal !== false;
  const forceAllExternalToMirror = Boolean(options.forceAllExternalToMirror);
  const forceAllMirrorToExternal = Boolean(options.forceAllMirrorToExternal);
  const resolutions = options.resolutions || {};
  const skipBootstrap = Boolean(options.skipBootstrap);

  let copiedToMirrorCount = 0;
  let updatedMirrorFromConflicts = 0;
  const touchedSet = new Set<string>();
  const toPushToExternal: Array<{ collectionName: string; docId: string; data: Record<string, unknown> }> = [];

  await runInMirrorTransaction((db) => {
    for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
      const extMap = buildExternalMapForCollection(colName, externalSnapshot[colName], skipBootstrap);
      const existingRows = sqliteQueryAll(db, `SELECT id, data FROM ${cfg.table}`);
      const mirrorMap = new Map<string, Record<string, unknown>>();
      for (const row of existingRows) {
        const docId = String(row.id);
        if (skipBootstrap && colName === "systemSettings" && docId === "bootstrap") continue;
        mirrorMap.set(docId, parseStoredData(row.data));
      }

      for (const [docId, extData] of extMap.entries()) {
        const mData = mirrorMap.get(docId);
        if (!mData) {
          if (syncExternalToMirror) {
            upsertRowIntoSqliteDb(db, colName, docId, extData, "set");
            copiedToMirrorCount += 1;
            touchedSet.add(colName);
          }
        } else if (forceAllExternalToMirror && syncExternalToMirror) {
          upsertRowIntoSqliteDb(db, colName, docId, extData, "set");
          updatedMirrorFromConflicts += 1;
          touchedSet.add(colName);
        } else if (canonicalSerialize(extData) !== canonicalSerialize(mData)) {
          const choice = resolutions[`${colName}/${docId}`] || "latest";
          const res = resolveApprovedConflictRecord(colName, docId, extData, mData, choice);
          if (res.writeToMirror && syncExternalToMirror) {
            upsertRowIntoSqliteDb(db, colName, docId, res.merged, "set");
            updatedMirrorFromConflicts += 1;
            touchedSet.add(colName);
          }
          if (res.writeToExternal && syncMirrorToExternal) {
            toPushToExternal.push({
              collectionName: colName,
              docId,
              data: res.merged,
            });
          }
        }
      }

      if (syncMirrorToExternal) {
        for (const [docId, mData] of mirrorMap.entries()) {
          if (forceAllMirrorToExternal || !extMap.has(docId)) {
            toPushToExternal.push({
              collectionName: colName,
              docId,
              data: mData,
            });
          }
        }
      }
    }
  });

  return {
    copiedToMirrorCount,
    updatedMirrorFromConflicts,
    toPushToExternal,
    touchedMirrorCollections: [...touchedSet],
  };
}

export async function getMirrorSyncStats(): Promise<{
  backupPath: string;
  fileSizeBytes: number;
  pendingOutboxCount: number;
  totalMirroredRecords: number;
  collectionCounts: Record<string, number>;
  lastSyncAt: string;
  lastPushAt: string;
  lastPullAt: string;
  lastPrimaryOkAt: string;
  lastPrimaryError: string;
}> {
  const { db, dbPath } = await getSqliteMirrorDb();
  const states = await getMirrorStateMap();
  const pendingOutboxCount = await getMirrorOutboxCount();
  const collectionCounts: Record<string, number> = {};
  let totalMirroredRecords = 0;

  for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
    const rows = sqliteQueryAll(db, `SELECT COUNT(*) AS cnt FROM ${cfg.table}`);
    const count = Number(rows[0]?.cnt || 0);
    collectionCounts[colName] = count;
    totalMirroredRecords += count;
  }

  let fileSizeBytes = 0;
  try {
    if (fs.existsSync(dbPath)) {
      fileSizeBytes = fs.statSync(dbPath).size;
    }
  } catch {
    fileSizeBytes = 0;
  }

  return {
    backupPath: dbPath,
    fileSizeBytes,
    pendingOutboxCount,
    totalMirroredRecords,
    collectionCounts,
    lastSyncAt: states.last_sync_at || "",
    lastPushAt: states.last_push_at || "",
    lastPullAt: states.last_pull_at || "",
    lastPrimaryOkAt: states.last_primary_ok_at || "",
    lastPrimaryError: states.last_primary_error || "",
  };
}
