import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic, type SqlValue } from "sql.js";

export interface TableConfig {
  table: string;
  columns: Record<
    string,
    {
      col: string;
      type: "text" | "int" | "numeric" | "bool" | "timestamp" | "jsonb";
    }
  >;
}

export interface QueryFilter {
  field: string;
  op: "==" | "!=" | "<" | "<=" | ">" | ">=" | "in";
  value: unknown;
}

export const COLLECTION_TABLE_MAP: Record<string, TableConfig> = {
  users: {
    table: "users",
    columns: {
      uid: { col: "uid", type: "text" },
      email: { col: "email", type: "text" },
      name: { col: "name", type: "text" },
      username: { col: "username", type: "text" },
      photoURL: { col: "photo_url", type: "text" },
      role: { col: "role", type: "text" },
      status: { col: "status", type: "text" },
      schoolId: { col: "school_id", type: "text" },
      selectedYear: { col: "selected_year", type: "int" },
      tokenCode: { col: "token_code", type: "text" },
      activeSessionId: { col: "active_session_id", type: "text" },
      bootstrappedSuperAdmin: { col: "bootstrapped_super_admin", type: "bool" },
      tokenDeadlineAt: { col: "token_deadline_at", type: "timestamp" },
      tokenVerifiedAt: { col: "token_verified_at", type: "timestamp" },
      approvedAt: { col: "approved_at", type: "timestamp" },
      lastLoginAt: { col: "last_login_at", type: "timestamp" },
      lastSeenAt: { col: "last_seen_at", type: "timestamp" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  accessTokens: {
    table: "access_tokens",
    columns: {
      code: { col: "code", type: "text" },
      schoolId: { col: "school_id", type: "text" },
      schoolName: { col: "school_name", type: "text" },
      status: { col: "status", type: "text" },
      expiresAt: { col: "expires_at", type: "timestamp" },
      recipientPhone: { col: "recipient_phone", type: "text" },
      whatsappStatus: { col: "whatsapp_status", type: "text" },
      whatsappError: { col: "whatsapp_error", type: "text" },
      whatsappQueuedAt: { col: "whatsapp_queued_at", type: "timestamp" },
      usedBy: { col: "used_by", type: "text" },
      usedByEmail: { col: "used_by_email", type: "text" },
      usedAt: { col: "used_at", type: "timestamp" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  schools: {
    table: "schools",
    columns: {
      name: { col: "name", type: "text" },
      address: { col: "address", type: "text" },
      region: { col: "region", type: "text" },
      district: { col: "district", type: "text" },
      phone: { col: "phone", type: "text" },
      email: { col: "email", type: "text" },
      logoURL: { col: "logo_url", type: "text" },
      academicYears: { col: "academic_years", type: "jsonb" },
      routesByYear: { col: "routes_by_year", type: "jsonb" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  classes: {
    table: "classes",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      name: { col: "name", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  feeNames: {
    table: "fee_names",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      name: { col: "name", type: "text" },
      hasRoute: { col: "has_route", type: "bool" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  feeTypes: {
    table: "fee_types",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      name: { col: "name", type: "text" },
      feeNameId: { col: "fee_name_id", type: "text" },
      feeName: { col: "fee_name", type: "text" },
      classId: { col: "class_id", type: "text" },
      className: { col: "class_name", type: "text" },
      amount: { col: "amount", type: "numeric" },
      bankAccountId: { col: "bank_account_id", type: "text" },
      bankName: { col: "bank_name", type: "text" },
      bankAccountNo: { col: "bank_account_no", type: "text" },
      bankAccountName: { col: "bank_account_name", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  bankAccounts: {
    table: "bank_accounts",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      feeNameId: { col: "fee_name_id", type: "text" },
      feeName: { col: "fee_name", type: "text" },
      bankName: { col: "bank_name", type: "text" },
      accountNo: { col: "account_no", type: "text" },
      accountName: { col: "account_name", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  students: {
    table: "students",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      fullName: { col: "full_name", type: "text" },
      sex: { col: "sex", type: "text" },
      prem: { col: "prem", type: "text" },
      guardianName: { col: "guardian_name", type: "text" },
      phone: { col: "phone", type: "text" },
      classId: { col: "class_id", type: "text" },
      className: { col: "class_name", type: "text" },
      stream: { col: "stream", type: "text" },
      routeId: { col: "route_id", type: "text" },
      routeName: { col: "route_name", type: "text" },
      status: { col: "status", type: "text" },
      feeRoutes: { col: "fee_routes", type: "jsonb" },
      importedFrom: { col: "imported_from", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  payments: {
    table: "payments",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      studentId: { col: "student_id", type: "text" },
      studentName: { col: "student_name", type: "text" },
      classId: { col: "class_id", type: "text" },
      feeTypeId: { col: "fee_type_id", type: "text" },
      feeTypeName: { col: "fee_type_name", type: "text" },
      feeNameId: { col: "fee_name_id", type: "text" },
      feeName: { col: "fee_name", type: "text" },
      amount: { col: "amount", type: "numeric" },
      receiptNo: { col: "receipt_no", type: "text" },
      paidAt: { col: "paid_at", type: "timestamp" },
      notes: { col: "notes", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  payrollEmployees: {
    table: "payroll_employees",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      fullName: { col: "full_name", type: "text" },
      roleTitle: { col: "role_title", type: "text" },
      phone: { col: "phone", type: "text" },
      email: { col: "email", type: "text" },
      bankName: { col: "bank_name", type: "text" },
      bankAccountNo: { col: "bank_account_no", type: "text" },
      basicSalary: { col: "basic_salary", type: "numeric" },
      status: { col: "status", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  payrollSettings: {
    table: "payroll_settings",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      category: { col: "category", type: "text" },
      name: { col: "name", type: "text" },
      amount: { col: "amount", type: "numeric" },
      percent: { col: "percent", type: "numeric" },
      bankName: { col: "bank_name", type: "text" },
      accountNo: { col: "account_no", type: "text" },
      accountName: { col: "account_name", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  payrollContributions: {
    table: "payroll_contributions",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      employeeId: { col: "employee_id", type: "text" },
      employeeName: { col: "employee_name", type: "text" },
      name: { col: "name", type: "text" },
      amount: { col: "amount", type: "numeric" },
      percent: { col: "percent", type: "numeric" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  payrollLoans: {
    table: "payroll_loans",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      employeeId: { col: "employee_id", type: "text" },
      employeeName: { col: "employee_name", type: "text" },
      lender: { col: "lender", type: "text" },
      principal: { col: "principal", type: "numeric" },
      monthlyDeduction: { col: "monthly_deduction", type: "numeric" },
      balance: { col: "balance", type: "numeric" },
      paidAmount: { col: "paid_amount", type: "numeric" },
      status: { col: "status", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  payrolls: {
    table: "payrolls",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      month: { col: "month", type: "text" },
      employeeId: { col: "employee_id", type: "text" },
      staffName: { col: "staff_name", type: "text" },
      basicSalary: { col: "basic_salary", type: "numeric" },
      grossSalary: { col: "gross_salary", type: "numeric" },
      totalDeductions: { col: "total_deductions", type: "numeric" },
      netSalary: { col: "net_salary", type: "numeric" },
      status: { col: "status", type: "text" },
      paidAt: { col: "paid_at", type: "timestamp" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  pdfLayouts: {
    table: "pdf_layouts",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      type: { col: "type", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  excelLayouts: {
    table: "excel_layouts",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "text" },
      type: { col: "type", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  activityLogs: {
    table: "activity_logs",
    columns: {
      actorUid: { col: "actor_uid", type: "text" },
      actorEmail: { col: "actor_email", type: "text" },
      actorName: { col: "actor_name", type: "text" },
      schoolId: { col: "school_id", type: "text" },
      action: { col: "action", type: "text" },
      entity: { col: "entity", type: "text" },
      entityId: { col: "entity_id", type: "text" },
      ipAddress: { col: "ip_address", type: "text" },
      clientTime: { col: "client_time", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
    },
  },
  systemSettings: {
    table: "system_settings",
    columns: {
      updatedBy: { col: "updated_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
  setupRegistrations: {
    table: "setup_registrations",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      feesRegistered: { col: "fees_registered", type: "bool" },
      payrollRegistered: { col: "payroll_registered", type: "bool" },
      registeredBy: { col: "registered_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" },
    },
  },
};

declare global {
  var _sqlJsStaticPromise: Promise<SqlJsStatic> | undefined;
}

const nodeRequire = createRequire(import.meta.url);

export async function getSqlJsEngine(): Promise<SqlJsStatic> {
  if (!global._sqlJsStaticPromise) {
    let wasmFilePath = "";
    try {
      wasmFilePath = nodeRequire.resolve("sql.js/dist/sql-wasm.wasm");
    } catch {
      const baseDir = path.dirname(fileURLToPath(import.meta.url));
      const candidate1 = path.resolve(baseDir, "node_modules/sql.js/dist/sql-wasm.wasm");
      const candidate2 = path.resolve(baseDir, "../node_modules/sql.js/dist/sql-wasm.wasm");
      wasmFilePath = fs.existsSync(candidate1) ? candidate1 : candidate2;
    }
    global._sqlJsStaticPromise = initSqlJs({
      locateFile: (file: string) => {
        if (file === "sql-wasm.wasm" && wasmFilePath && fs.existsSync(wasmFilePath)) {
          return wasmFilePath;
        }
        return path.join(path.dirname(wasmFilePath || process.cwd()), file);
      },
    }).catch((err) => {
      global._sqlJsStaticPromise = undefined;
      throw err;
    });
  }
  return global._sqlJsStaticPromise;
}

interface PendingSqlitePersistEntry {
  db: SqlJsDatabase;
  dbPath: string;
  timer: ReturnType<typeof setTimeout> | null;
  dirtyWhileWriting: boolean;
  inFlight: Promise<void> | null;
}

declare global {
  var _pendingSqlitePersists: Map<string, PendingSqlitePersistEntry> | undefined;
  var _sqliteExitHookRegistered: boolean | undefined;
}

function getPendingPersistMap(): Map<string, PendingSqlitePersistEntry> {
  if (!global._pendingSqlitePersists) {
    global._pendingSqlitePersists = new Map();
  }
  if (!global._sqliteExitHookRegistered) {
    global._sqliteExitHookRegistered = true;
    process.once("beforeExit", () => {
      flushPendingSqlitePersistsSync();
    });
  }
  return global._pendingSqlitePersists;
}

function writeSqliteBufferSync(db: SqlJsDatabase, resolvedPath: string): void {
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  const data = db.export();
  const tmpPath = `${resolvedPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, Buffer.from(data));
  fs.renameSync(tmpPath, resolvedPath);
}

async function runAsyncSqliteFlush(resolvedPath: string): Promise<void> {
  const map = getPendingPersistMap();
  const entry = map.get(resolvedPath);
  if (!entry) return;

  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }

  if (entry.inFlight) {
    entry.dirtyWhileWriting = true;
    await entry.inFlight;
    return;
  }

  const doWrite = async () => {
    do {
      entry.dirtyWhileWriting = false;
      let exported: Uint8Array;
      try {
        exported = entry.db.export();
      } catch {
        // DB handle was closed cleanly; skip further flushing.
        break;
      }
      await fs.promises.mkdir(path.dirname(resolvedPath), { recursive: true });
      const tmpPath = `${resolvedPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      await fs.promises.writeFile(tmpPath, Buffer.from(exported));
      await fs.promises.rename(tmpPath, resolvedPath);
    } while (entry.dirtyWhileWriting);
  };

  const p = doWrite().finally(() => {
    entry.inFlight = null;
    if (!entry.dirtyWhileWriting && !entry.timer) {
      map.delete(resolvedPath);
    }
  });
  entry.inFlight = p;
  await p;
}

export function cancelPendingSqlitePersist(dbPath: string): void {
  const resolvedPath = path.resolve(dbPath);
  const map = getPendingPersistMap();
  const entry = map.get(resolvedPath);
  if (!entry) return;
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  entry.dirtyWhileWriting = false;
  if (!entry.inFlight) {
    map.delete(resolvedPath);
  }
}

export function flushPendingSqlitePersistsSync(targetPath?: string): void {
  const map = getPendingPersistMap();
  const targets = targetPath
    ? [path.resolve(targetPath)]
    : Array.from(map.keys());
  for (const resolvedPath of targets) {
    const entry = map.get(resolvedPath);
    if (!entry) continue;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.dirtyWhileWriting = false;
    try {
      writeSqliteBufferSync(entry.db, resolvedPath);
    } catch {
      // Ignore if DB handle was already closed
    }
    if (!entry.inFlight) {
      map.delete(resolvedPath);
    }
  }
}

export async function flushPendingSqlitePersists(targetPath?: string): Promise<void> {
  const map = getPendingPersistMap();
  const targets = targetPath
    ? [path.resolve(targetPath)]
    : Array.from(map.keys());
  await Promise.all(targets.map((p) => runAsyncSqliteFlush(p).catch(() => {})));
}

export function persistSqliteDb(
  db: SqlJsDatabase,
  dbPath: string,
  options: { immediate?: boolean; debounceMs?: number } = {},
): void {
  const resolvedPath = path.resolve(dbPath);
  const map = getPendingPersistMap();
  if (options.immediate) {
    const prev = map.get(resolvedPath);
    if (prev?.timer) {
      clearTimeout(prev.timer);
      prev.timer = null;
    }
    if (prev) prev.dirtyWhileWriting = false;
    writeSqliteBufferSync(db, resolvedPath);
    if (prev && !prev.inFlight) {
      map.delete(resolvedPath);
    }
    return;
  }

  let entry = map.get(resolvedPath);
  if (!entry) {
    entry = {
      db,
      dbPath: resolvedPath,
      timer: null,
      dirtyWhileWriting: false,
      inFlight: null,
    };
    map.set(resolvedPath, entry);
  } else {
    entry.db = db;
  }

  if (entry.inFlight) {
    entry.dirtyWhileWriting = true;
    return;
  }

  if (entry.timer) {
    clearTimeout(entry.timer);
  }
  const delay = typeof options.debounceMs === "number" ? Math.max(20, options.debounceMs) : 180;
  entry.timer = setTimeout(() => {
    runAsyncSqliteFlush(resolvedPath).catch((err) => {
      console.error(`Async SQLite persist failed (${resolvedPath}):`, err);
    });
  }, delay);
  if (typeof entry.timer.unref === "function") {
    entry.timer.unref();
  }
}

export function sqliteQueryAll(
  db: SqlJsDatabase,
  sql: string,
  params: SqlValue[] = [],
): Array<Record<string, SqlValue>> {
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) {
      stmt.bind(params);
    }
    const rows: Array<Record<string, SqlValue>> = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}

export function sqliteRun(db: SqlJsDatabase, sql: string, params: SqlValue[] = []): void {
  const stmt = db.prepare(sql);
  try {
    stmt.run(params);
  } finally {
    stmt.free();
  }
}

export function getTableConfig(collectionName: string): TableConfig {
  const cfg = COLLECTION_TABLE_MAP[collectionName];
  if (!cfg) {
    throw new Error(`Unsupported collection: ${collectionName}`);
  }
  return cfg;
}

export function generateDocId(): string {
  return crypto.randomBytes(10).toString("hex");
}

export function validateFieldName(field: string): string {
  if (!/^[a-zA-Z0-9_]+$/.test(field)) {
    throw new Error(`Invalid field name: ${field}`);
  }
  return field;
}

export function parseTimestampValue(val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "object" && val !== null) {
    const obj = val as Record<string, unknown>;
    if (obj.__type === "serverTimestamp") {
      return new Date().toISOString();
    }
    if (typeof obj.iso === "string" && obj.iso) {
      const parsed = new Date(obj.iso);
      return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
    }
    if (typeof obj.seconds === "number") {
      return new Date(obj.seconds * 1000).toISOString();
    }
    if (typeof obj.ms === "number") {
      return new Date(obj.ms).toISOString();
    }
  }
  if (typeof val === "number") {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const parsed = new Date(String(val));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

const DANGEROUS_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function stripDangerousKeys(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined && !DANGEROUS_OBJECT_KEYS.has(k)) {
      out[k] = stripDangerousKeys(v);
    }
  }
  return out;
}

export function resolveServerPayload(value: unknown, serverNowIso: string): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "object") {
    if (Array.isArray(value)) {
      return value.map((item) => resolveServerPayload(item, serverNowIso));
    }
    const obj = value as Record<string, unknown>;
    if (obj.__type === "serverTimestamp") {
      return { __type: "timestamp", iso: serverNowIso, ms: Date.parse(serverNowIso) };
    }
    if (obj.__type === "timestamp" || obj.__type === "date") {
      const iso = parseTimestampValue(obj);
      return iso ? { __type: "timestamp", iso, ms: Date.parse(iso) } : null;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined && !DANGEROUS_OBJECT_KEYS.has(k)) {
        out[k] = resolveServerPayload(v, serverNowIso);
      }
    }
    return out;
  }
  return value;
}

export function toMysqlDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 23).replace("T", " ");
}

export function coerceColumnValue(
  val: unknown,
  type: "text" | "int" | "numeric" | "bool" | "timestamp" | "jsonb",
  dialect: "pg" | "mysql" | "sqlite",
): unknown {
  if (val === undefined || val === null) return null;
  switch (type) {
    case "text":
      return String(val);
    case "int": {
      const n = Number(val);
      return Number.isFinite(n) ? Math.trunc(n) : null;
    }
    case "numeric": {
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    }
    case "bool":
      return dialect === "mysql" || dialect === "sqlite" ? (Boolean(val) ? 1 : 0) : Boolean(val);
    case "timestamp": {
      const iso = parseTimestampValue(val);
      return dialect === "mysql" ? toMysqlDateTime(iso) : iso;
    }
    case "jsonb":
      return JSON.stringify(val);
    default:
      return val;
  }
}

export function parseStoredData(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (typeof raw === "object") return raw as Record<string, unknown>;
  return {};
}

export function normalizeUserRole(raw: unknown): string {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!cleaned) return "";
  if (cleaned === "super_admin" || cleaned === "superadmin" || cleaned === "root_admin") {
    return "super_admin";
  }
  if (cleaned === "school_admin" || cleaned === "schooladmin") {
    return "school_admin";
  }
  if (cleaned === "head_of_school" || cleaned === "headofschool" || cleaned === "headmaster" || cleaned === "principal") {
    return "head_of_school";
  }
  if (cleaned === "accountant" || cleaned === "bursar") {
    return "accountant";
  }
  if (cleaned === "staff" || cleaned === "teacher" || cleaned === "user") {
    return "staff";
  }
  return cleaned;
}

export function normalizeUserStatus(raw: unknown): string {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!cleaned) return "";
  if (cleaned === "approved" || cleaned === "active" || cleaned === "verified" || cleaned === "enabled") {
    return "approved";
  }
  if (cleaned === "pending_token" || cleaned === "pending") {
    return "pending_token";
  }
  if (cleaned === "token_verified") {
    return "token_verified";
  }
  return cleaned;
}

function fromSqlColumnValue(
  val: unknown,
  type: "text" | "int" | "numeric" | "bool" | "timestamp" | "jsonb",
): unknown {
  if (val === undefined || val === null) return undefined;
  switch (type) {
    case "text":
      return val instanceof Date ? val.toISOString() : String(val);
    case "int": {
      const n = Number(val);
      return Number.isFinite(n) ? Math.trunc(n) : undefined;
    }
    case "numeric": {
      const n = Number(val);
      return Number.isFinite(n) ? n : undefined;
    }
    case "bool": {
      if (typeof val === "boolean") return val;
      if (typeof val === "number") return val !== 0;
      const s = String(val).trim().toLowerCase();
      if (s === "true" || s === "t" || s === "1" || s === "yes") return true;
      if (s === "false" || s === "f" || s === "0" || s === "no" || s === "") return false;
      return Boolean(val);
    }
    case "timestamp": {
      if (val instanceof Date) {
        const ms = val.getTime();
        if (!Number.isFinite(ms)) return undefined;
        return { __type: "timestamp", iso: val.toISOString(), ms };
      }
      if (typeof val === "object" && val !== null && "__type" in (val as Record<string, unknown>)) {
        return val;
      }
      const iso = parseTimestampValue(val);
      if (!iso) return undefined;
      return { __type: "timestamp", iso, ms: Date.parse(iso) };
    }
    case "jsonb": {
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (!trimmed) return undefined;
        try {
          return JSON.parse(trimmed);
        } catch {
          return val;
        }
      }
      return val;
    }
    default:
      return val;
  }
}

export function hydrateRowDataFromSqlRecord(
  collectionName: string,
  rawRow: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!rawRow || typeof rawRow !== "object") return {};
  const out: Record<string, unknown> = {
    ...parseStoredData(rawRow.data),
  };

  const cfg = COLLECTION_TABLE_MAP[collectionName];
  if (cfg) {
    for (const [jsonKey, meta] of Object.entries(cfg.columns)) {
      const colRaw =
        rawRow[meta.col] !== undefined
          ? rawRow[meta.col]
          : rawRow[meta.col.toLowerCase()] !== undefined
            ? rawRow[meta.col.toLowerCase()]
            : rawRow[jsonKey];
      if (colRaw === undefined || colRaw === null) continue;

      const parsedVal = fromSqlColumnValue(colRaw, meta.type);
      if (parsedVal === undefined) continue;

      if (out[jsonKey] === undefined || out[jsonKey] === null) {
        out[jsonKey] = parsedVal;
      }
    }
  }

  const rowId = rawRow.id !== undefined && rawRow.id !== null ? String(rawRow.id) : "";
  if (collectionName === "users") {
    if (!out.uid && rowId) {
      out.uid = rowId;
    }
    if (out.email !== undefined && out.email !== null) {
      out.email = String(out.email).trim();
    }
    if (out.role !== undefined && out.role !== null) {
      out.role = normalizeUserRole(out.role);
    }
    if (out.status !== undefined && out.status !== null) {
      out.status = normalizeUserStatus(out.status);
    }
    if (out.schoolId === "") {
      out.schoolId = null;
    }
  } else if (collectionName === "accessTokens") {
    if (!out.code && rowId) {
      out.code = rowId;
    }
  }

  return out;
}
