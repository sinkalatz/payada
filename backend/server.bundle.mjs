// backend/server.ts
import "dotenv/config";
import dotenv from "dotenv";
import fs6 from "node:fs";
import os from "node:os";
import path6 from "node:path";
import { fileURLToPath as fileURLToPath5 } from "node:url";
import express2 from "express";

// backend/app.ts
import crypto3 from "node:crypto";
import fs5 from "node:fs";
import path5 from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";
import express from "express";
import { initializeApp as initializeAdminApp, getApps as getAdminApps } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { OAuth2Client } from "google-auth-library";

// backend/installConfig.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
var MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
var RUNTIME_DIR = process.env.RUNTIME_CONFIG_DIR ? path.resolve(process.env.RUNTIME_CONFIG_DIR) : MODULE_DIR;
var ENC_FILE_PATH = path.resolve(RUNTIME_DIR, ".runtime-install.enc");
var KEY_FILE_PATH = path.resolve(RUNTIME_DIR, ".runtime-install.key");
var LEGACY_CWD_ENC_PATH = path.resolve(process.cwd(), ".runtime-install.enc");
var LEGACY_CWD_KEY_PATH = path.resolve(process.cwd(), ".runtime-install.key");
function resolveKeyFilePath() {
  if (!fs.existsSync(KEY_FILE_PATH) && fs.existsSync(LEGACY_CWD_KEY_PATH) && KEY_FILE_PATH !== LEGACY_CWD_KEY_PATH) {
    return LEGACY_CWD_KEY_PATH;
  }
  return KEY_FILE_PATH;
}
function getMasterKey() {
  const envSecret = String(process.env.CONFIG_SECRET_KEY || process.env.SESSION_SECRET || "").trim();
  if (envSecret) {
    return crypto.createHash("sha256").update(envSecret).digest();
  }
  if (global._ephemeralMasterKey) {
    return global._ephemeralMasterKey;
  }
  try {
    const readKeyPath = resolveKeyFilePath();
    if (fs.existsSync(readKeyPath)) {
      const hex = fs.readFileSync(readKeyPath, "utf8").trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        global._ephemeralMasterKey = Buffer.from(hex, "hex");
        return global._ephemeralMasterKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(KEY_FILE_PATH, generated.toString("hex"), { mode: 384 });
    global._ephemeralMasterKey = generated;
    return generated;
  } catch {
    global._ephemeralMasterKey = crypto.randomBytes(32);
    return global._ephemeralMasterKey;
  }
}
function encryptJson(data) {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(data), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    payload: encrypted.toString("base64")
  });
}
function decryptJson(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== 1) return null;
    const key = getMasterKey();
    const iv = Buffer.from(parsed.iv, "base64");
    const tag = Buffer.from(parsed.tag, "base64");
    const payload = Buffer.from(parsed.payload, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(payload), decipher.final()]);
    return JSON.parse(decrypted.toString("utf8"));
  } catch {
    return null;
  }
}
function normalizeDbProvider(raw) {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "sqlite" || val === "neon" || val === "supabase" || val === "postgres" || val === "mysql" || val === "firebase") {
    return val;
  }
  if (val === "sqlite3") return "sqlite";
  if (val === "postgresql") return "postgres";
  return "none";
}
function resolveSqliteFilePath(rawInput, { allowOutsideRuntime = false } = {}) {
  let cleaned = String(rawInput || "").trim().replace(/^['"]+|['"]+$/g, "").trim();
  cleaned = cleaned.replace(/^sqlite3?:\/\//i, "").replace(/^sqlite3?:/i, "").replace(/^file:\/\//i, "").replace(/^file:/i, "").trim();
  if (cleaned === ":memory:") {
    throw new Error("In-memory SQLite (:memory:) is not supported. Provide a persistent file path such as data/school-fees.sqlite.");
  }
  if (!cleaned) {
    return path.resolve(RUNTIME_DIR, "data", "school-fees.sqlite");
  }
  if (!allowOutsideRuntime && (cleaned.includes("\0") || /(^|[\\/])\.\.([\\/]|$)/.test(cleaned))) {
    throw new Error("Invalid SQLite file path: directory traversal segments ('..') are not allowed.");
  }
  const resolved = path.isAbsolute(cleaned) ? path.resolve(cleaned) : path.resolve(RUNTIME_DIR, cleaned);
  if (!allowOutsideRuntime) {
    const rel = path.relative(RUNTIME_DIR, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error("SQLite file path must reside inside the application runtime directory.");
    }
  }
  if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    throw new Error("SQLite path points to a directory. Specify a file path ending in .sqlite or .db.");
  }
  return resolved;
}
function extractSqlitePathFromUrl(connectionUrl) {
  return resolveSqliteFilePath(connectionUrl, { allowOutsideRuntime: true });
}
function isLocalHostName(hostname) {
  const clean = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return clean === "localhost" || clean === "127.0.0.1" || clean === "::1" || clean === "0.0.0.0" || clean === "host.docker.internal" || clean.endsWith(".local");
}
function isLocalDatabaseUrl(connectionUrl) {
  const raw = String(connectionUrl || "").trim();
  if (!raw) return false;
  try {
    const normalized = raw.replace(/^mysql2:\/\//i, "mysql://").replace(/^postgres:\/\//i, "postgresql://");
    const parsed = new URL(normalized);
    return isLocalHostName(parsed.hostname);
  } catch {
    return /@(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:|\/|$)/i.test(raw);
  }
}
function resolveSslPreference(connectionUrl, explicitSsl) {
  const raw = String(connectionUrl || "").trim();
  try {
    const normalized = raw.replace(/^mysql2:\/\//i, "mysql://").replace(/^postgres:\/\//i, "postgresql://");
    const parsed = new URL(normalized);
    const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();
    const sslParam = (parsed.searchParams.get("ssl") || "").toLowerCase();
    if (sslMode === "disable" || sslParam === "false" || sslParam === "0") {
      return false;
    }
    if (sslMode === "require" || sslMode === "verify-full" || sslMode === "verify-ca" || sslParam === "true" || sslParam === "1") {
      return true;
    }
  } catch {
  }
  if (isLocalDatabaseUrl(raw)) {
    return false;
  }
  return explicitSsl !== void 0 ? Boolean(explicitSsl) : true;
}
function buildSqlConnectionUrl(input) {
  if (input.provider === "sqlite") {
    const sqlitePath = resolveSqliteFilePath(input.connectionUrl || input.database);
    return `sqlite:${sqlitePath}`;
  }
  let direct = String(input.connectionUrl || "").trim();
  if (/^psql\s+/i.test(direct)) {
    direct = direct.replace(/^psql\s+/i, "").trim();
  }
  direct = direct.replace(/^['"]+|['"]+$/g, "").trim();
  if (direct) {
    if (input.provider === "mysql") {
      if (!/^mysql2?:\/\//i.test(direct)) {
        throw new Error("MySQL connection string must start with mysql://");
      }
      direct = direct.replace(/^mysql2:\/\//i, "mysql://");
    } else if (!/^postgres(ql)?:\/\//i.test(direct)) {
      throw new Error("PostgreSQL connection string must start with postgresql:// or postgres://");
    }
    return direct;
  }
  const host = String(input.host || "").trim();
  const database = String(input.database || "").trim();
  const username = String(input.username || "").trim();
  const password = String(input.password || "");
  if (!host || !database || !username) {
    throw new Error("Provide a connection string or Host, Database name, and Username.");
  }
  const defaultPort = input.provider === "mysql" ? 3306 : 5432;
  const portNum = Number(input.port || defaultPort);
  const port = Number.isFinite(portNum) && portNum > 0 ? Math.trunc(portNum) : defaultPort;
  const scheme = input.provider === "mysql" ? "mysql" : "postgresql";
  const auth = password ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}` : encodeURIComponent(username);
  const sslQuery = input.ssl && input.provider !== "mysql" && !isLocalHostName(host) ? "?sslmode=require" : "";
  return `${scheme}://${auth}@${host}:${port}/${encodeURIComponent(database)}${sslQuery}`;
}
function loadRuntimeInstallConfig() {
  const envPostgresUrl = String(process.env.DATABASE_URL || "").trim();
  const envMysqlUrl = String(process.env.MYSQL_URL || "").trim();
  const envSqlitePath = String(process.env.SQLITE_PATH || "").trim();
  const envProviderRaw = String(process.env.DB_PROVIDER || "").trim();
  const envGoogleClientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();
  const readEncPath = fs.existsSync(ENC_FILE_PATH) ? ENC_FILE_PATH : fs.existsSync(LEGACY_CWD_ENC_PATH) ? LEGACY_CWD_ENC_PATH : "";
  let stored = global._cachedRuntimeInstallConfig || null;
  if (!stored && readEncPath) {
    try {
      const raw = fs.readFileSync(readEncPath, "utf8");
      stored = decryptJson(raw);
      if (stored) {
        global._cachedRuntimeInstallConfig = stored;
      }
    } catch {
      stored = null;
    }
  }
  if (normalizeDbProvider(envProviderRaw) === "sqlite") {
    return {
      installed: true,
      provider: "sqlite",
      connectionUrl: `sqlite:${resolveSqliteFilePath(envSqlitePath)}`,
      ssl: false,
      googleClientId: envGoogleClientId || stored?.googleClientId || "",
      firebaseConfig: stored?.firebaseConfig || null,
      installedAt: stored?.installedAt || "",
      installedByEmail: stored?.installedByEmail || ""
    };
  }
  if (envMysqlUrl && !envMysqlUrl.includes("MY_MYSQL_URL")) {
    return {
      installed: true,
      provider: "mysql",
      connectionUrl: envMysqlUrl,
      ssl: stored?.ssl ?? false,
      googleClientId: envGoogleClientId || stored?.googleClientId || "",
      firebaseConfig: stored?.firebaseConfig || null,
      installedAt: stored?.installedAt || "",
      installedByEmail: stored?.installedByEmail || ""
    };
  }
  if (envPostgresUrl && !envPostgresUrl.includes("MY_DATABASE_URL")) {
    const inferredProvider = envProviderRaw ? normalizeDbProvider(envProviderRaw) : envPostgresUrl.includes("neon.tech") ? "neon" : envPostgresUrl.includes("supabase") ? "supabase" : "postgres";
    return {
      installed: true,
      provider: inferredProvider,
      connectionUrl: envPostgresUrl,
      ssl: stored?.ssl ?? resolveSslPreference(envPostgresUrl),
      supabaseUrl: stored?.supabaseUrl || "",
      supabaseAnonKey: stored?.supabaseAnonKey || "",
      googleClientId: envGoogleClientId || stored?.googleClientId || "",
      firebaseConfig: stored?.firebaseConfig || null,
      installedAt: stored?.installedAt || "",
      installedByEmail: stored?.installedByEmail || ""
    };
  }
  if (stored) {
    return {
      ...stored,
      googleClientId: envGoogleClientId || stored.googleClientId || ""
    };
  }
  return {
    installed: false,
    provider: envProviderRaw ? normalizeDbProvider(envProviderRaw) : "none",
    googleClientId: envGoogleClientId || "",
    firebaseConfig: null
  };
}
function saveRuntimeInstallConfig(next) {
  const sanitized = {
    installed: Boolean(next.installed),
    provider: normalizeDbProvider(next.provider),
    connectionUrl: next.connectionUrl ? String(next.connectionUrl).trim() : void 0,
    ssl: next.ssl !== void 0 ? Boolean(next.ssl) : void 0,
    supabaseUrl: next.supabaseUrl ? String(next.supabaseUrl).trim() : void 0,
    supabaseAnonKey: next.supabaseAnonKey ? String(next.supabaseAnonKey).trim() : void 0,
    firebaseConfig: next.firebaseConfig || null,
    googleClientId: next.googleClientId ? String(next.googleClientId).trim() : "",
    allowedOrigins: Array.isArray(next.allowedOrigins) ? [...new Set(next.allowedOrigins.map((o) => String(o || "").trim().replace(/\/+$/, "")).filter(Boolean))] : void 0,
    installedAt: next.installedAt || (/* @__PURE__ */ new Date()).toISOString(),
    installedByEmail: next.installedByEmail || ""
  };
  global._cachedRuntimeInstallConfig = sanitized;
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  fs.writeFileSync(ENC_FILE_PATH, encryptJson(sanitized), { mode: 384 });
  return sanitized;
}
function getPublicInstallInfo(cfg = loadRuntimeInstallConfig()) {
  const isSql = cfg.provider !== "firebase" && cfg.provider !== "none";
  const isFirebase = cfg.provider === "firebase" && Boolean(cfg.firebaseConfig?.apiKey && cfg.firebaseConfig?.projectId);
  return {
    installed: Boolean(cfg.installed),
    provider: cfg.provider,
    sqlConfigured: isSql && Boolean(cfg.connectionUrl),
    firebaseConfigured: isFirebase,
    googleClientId: cfg.googleClientId || "",
    supabaseUrl: cfg.supabaseUrl || "",
    firebaseConfig: cfg.firebaseConfig || null,
    installedAt: cfg.installedAt || ""
  };
}
function getPrimaryDbDisplayInfo(cfg = loadRuntimeInstallConfig()) {
  const provider = cfg.provider;
  const labelMap = {
    neon: "Neon Serverless PostgreSQL",
    supabase: "Supabase Managed PostgreSQL",
    postgres: "PostgreSQL Server",
    mysql: "MySQL / MariaDB Server",
    sqlite: "Local SQLite File Database",
    firebase: "Google Firebase Cloud Firestore",
    none: "Not Configured"
  };
  const label = labelMap[provider] || "Database";
  const roleLabel = provider === "sqlite" ? "Local Primary Database" : provider === "firebase" ? "Cloud Primary Database" : provider === "none" ? "Unconfigured" : "Primary SQL Database";
  let targetSummary = "Not configured";
  if (provider === "firebase") {
    targetSummary = cfg.firebaseConfig?.projectId ? `Firebase Project: ${cfg.firebaseConfig.projectId}` : "Firebase project";
  } else if (provider === "sqlite" && cfg.connectionUrl) {
    try {
      const fullPath = extractSqlitePathFromUrl(cfg.connectionUrl);
      const rel = path.relative(RUNTIME_DIR, fullPath);
      targetSummary = rel && !rel.startsWith("..") ? rel : fullPath;
    } catch {
      targetSummary = cfg.connectionUrl;
    }
  } else if (cfg.connectionUrl) {
    try {
      const normalized = cfg.connectionUrl.replace(/^mysql2:\/\//i, "mysql://").replace(/^postgres:\/\//i, "postgresql://");
      const parsed = new URL(normalized);
      const dbName = parsed.pathname.replace(/^\/+/, "") || "(default)";
      const hostPort = `${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
      targetSummary = `${hostPort}/${dbName}`;
    } catch {
      targetSummary = `${provider} connection`;
    }
  }
  return { provider, label, roleLabel, targetSummary };
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}
function verifyPassword(password, storedHash) {
  if (!password || !storedHash || !storedHash.startsWith("scrypt$")) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexHash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
function signSessionToken(claims, ttlSeconds = 12 * 3600) {
  const now = Math.floor(Date.now() / 1e3);
  const fullClaims = {
    ...claims,
    iat: now,
    exp: now + ttlSeconds
  };
  const headerB64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(fullClaims)).toString("base64url");
  const sig = crypto.createHmac("sha256", getMasterKey()).update(`${headerB64}.${payloadB64}`).digest("base64url");
  return `sfm.${headerB64}.${payloadB64}.${sig}`;
}
function verifySessionToken(token) {
  if (!token || !token.startsWith("sfm.")) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [, headerB64, payloadB64, sigB64] = parts;
  try {
    const expectedSig = crypto.createHmac("sha256", getMasterKey()).update(`${headerB64}.${payloadB64}`).digest("base64url");
    const sigBuf = Buffer.from(sigB64);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!claims?.uid || !claims?.exp || claims.exp < Math.floor(Date.now() / 1e3)) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}
function signDeployDownloadTicket(uid, ttlSeconds = 600) {
  const exp = Math.floor(Date.now() / 1e3) + ttlSeconds;
  const payloadB64 = Buffer.from(JSON.stringify({ purpose: "deploy_zip", uid, exp })).toString("base64url");
  const sig = crypto.createHmac("sha256", getMasterKey()).update(payloadB64).digest("base64url");
  return `${payloadB64}.${sig}`;
}
function verifyDeployDownloadTicket(ticket) {
  if (!ticket || !ticket.includes(".")) return null;
  const parts = ticket.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  try {
    const expectedSig = crypto.createHmac("sha256", getMasterKey()).update(payloadB64).digest("base64url");
    const sigBuf = Buffer.from(sigB64);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (parsed?.purpose !== "deploy_zip" || !parsed?.uid || !parsed?.exp || parsed.exp < Math.floor(Date.now() / 1e3)) {
      return null;
    }
    return { uid: parsed.uid, exp: parsed.exp };
  } catch {
    return null;
  }
}

// backend/neonDb.ts
import fs4 from "node:fs";
import path4 from "node:path";
import { Pool } from "pg";
import mysql from "mysql2/promise";

// backend/sqlShared.ts
import fs2 from "node:fs";
import path2 from "node:path";
import crypto2 from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath as fileURLToPath2 } from "node:url";
import initSqlJs from "sql.js";
var COLLECTION_TABLE_MAP = {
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
  },
  classes: {
    table: "classes",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "int" },
      name: { col: "name", type: "text" },
      createdBy: { col: "created_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
  },
  pdfLayouts: {
    table: "pdf_layouts",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      type: { col: "type", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
  },
  excelLayouts: {
    table: "excel_layouts",
    columns: {
      schoolId: { col: "school_id", type: "text" },
      year: { col: "year", type: "text" },
      type: { col: "type", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      createdAt: { col: "created_at", type: "timestamp" }
    }
  },
  systemSettings: {
    table: "system_settings",
    columns: {
      updatedBy: { col: "updated_by", type: "text" },
      createdAt: { col: "created_at", type: "timestamp" },
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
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
      updatedAt: { col: "updated_at", type: "timestamp" }
    }
  }
};
var nodeRequire = createRequire(import.meta.url);
async function getSqlJsEngine() {
  if (!global._sqlJsStaticPromise) {
    let wasmFilePath = "";
    try {
      wasmFilePath = nodeRequire.resolve("sql.js/dist/sql-wasm.wasm");
    } catch {
      const baseDir = path2.dirname(fileURLToPath2(import.meta.url));
      const candidate1 = path2.resolve(baseDir, "node_modules/sql.js/dist/sql-wasm.wasm");
      const candidate2 = path2.resolve(baseDir, "../node_modules/sql.js/dist/sql-wasm.wasm");
      wasmFilePath = fs2.existsSync(candidate1) ? candidate1 : candidate2;
    }
    global._sqlJsStaticPromise = initSqlJs({
      locateFile: (file) => {
        if (file === "sql-wasm.wasm" && wasmFilePath && fs2.existsSync(wasmFilePath)) {
          return wasmFilePath;
        }
        return path2.join(path2.dirname(wasmFilePath || process.cwd()), file);
      }
    }).catch((err) => {
      global._sqlJsStaticPromise = void 0;
      throw err;
    });
  }
  return global._sqlJsStaticPromise;
}
function getPendingPersistMap() {
  if (!global._pendingSqlitePersists) {
    global._pendingSqlitePersists = /* @__PURE__ */ new Map();
  }
  if (!global._sqliteExitHookRegistered) {
    global._sqliteExitHookRegistered = true;
    process.once("beforeExit", () => {
      flushPendingSqlitePersistsSync();
    });
  }
  return global._pendingSqlitePersists;
}
function writeSqliteBufferSync(db, resolvedPath) {
  fs2.mkdirSync(path2.dirname(resolvedPath), { recursive: true });
  const data = db.export();
  const tmpPath = `${resolvedPath}.tmp-${process.pid}-${Date.now()}`;
  fs2.writeFileSync(tmpPath, Buffer.from(data));
  fs2.renameSync(tmpPath, resolvedPath);
}
async function runAsyncSqliteFlush(resolvedPath) {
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
      let exported;
      try {
        exported = entry.db.export();
      } catch {
        break;
      }
      await fs2.promises.mkdir(path2.dirname(resolvedPath), { recursive: true });
      const tmpPath = `${resolvedPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      await fs2.promises.writeFile(tmpPath, Buffer.from(exported));
      await fs2.promises.rename(tmpPath, resolvedPath);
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
function cancelPendingSqlitePersist(dbPath) {
  const resolvedPath = path2.resolve(dbPath);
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
function flushPendingSqlitePersistsSync(targetPath) {
  const map = getPendingPersistMap();
  const targets = targetPath ? [path2.resolve(targetPath)] : Array.from(map.keys());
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
    }
    if (!entry.inFlight) {
      map.delete(resolvedPath);
    }
  }
}
function persistSqliteDb(db, dbPath, options = {}) {
  const resolvedPath = path2.resolve(dbPath);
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
      inFlight: null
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
function sqliteQueryAll(db, sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) {
      stmt.bind(params);
    }
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}
function sqliteRun(db, sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.run(params);
  } finally {
    stmt.free();
  }
}
function getTableConfig(collectionName) {
  const cfg = COLLECTION_TABLE_MAP[collectionName];
  if (!cfg) {
    throw new Error(`Unsupported collection: ${collectionName}`);
  }
  return cfg;
}
function generateDocId() {
  return crypto2.randomBytes(10).toString("hex");
}
function validateFieldName(field) {
  if (!/^[a-zA-Z0-9_]+$/.test(field)) {
    throw new Error(`Invalid field name: ${field}`);
  }
  return field;
}
function parseTimestampValue(val) {
  if (val === null || val === void 0 || val === "") return null;
  if (typeof val === "object" && val !== null) {
    const obj = val;
    if (obj.__type === "serverTimestamp") {
      return (/* @__PURE__ */ new Date()).toISOString();
    }
    if (typeof obj.iso === "string" && obj.iso) {
      const parsed2 = new Date(obj.iso);
      return Number.isNaN(parsed2.getTime()) ? null : parsed2.toISOString();
    }
    if (typeof obj.seconds === "number") {
      return new Date(obj.seconds * 1e3).toISOString();
    }
    if (typeof obj.ms === "number") {
      return new Date(obj.ms).toISOString();
    }
  }
  if (typeof val === "number") {
    const parsed2 = new Date(val);
    return Number.isNaN(parsed2.getTime()) ? null : parsed2.toISOString();
  }
  const parsed = new Date(String(val));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}
var DANGEROUS_OBJECT_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
function stripDangerousKeys(value) {
  if (value === null || value === void 0) return value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== void 0 && !DANGEROUS_OBJECT_KEYS.has(k)) {
      out[k] = stripDangerousKeys(v);
    }
  }
  return out;
}
function resolveServerPayload(value, serverNowIso) {
  if (value === null || value === void 0) return value;
  if (typeof value === "object") {
    if (Array.isArray(value)) {
      return value.map((item) => resolveServerPayload(item, serverNowIso));
    }
    const obj = value;
    if (obj.__type === "serverTimestamp") {
      return { __type: "timestamp", iso: serverNowIso, ms: Date.parse(serverNowIso) };
    }
    if (obj.__type === "timestamp" || obj.__type === "date") {
      const iso = parseTimestampValue(obj);
      return iso ? { __type: "timestamp", iso, ms: Date.parse(iso) } : null;
    }
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== void 0 && !DANGEROUS_OBJECT_KEYS.has(k)) {
        out[k] = resolveServerPayload(v, serverNowIso);
      }
    }
    return out;
  }
  return value;
}
function toMysqlDateTime(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 23).replace("T", " ");
}
function coerceColumnValue(val, type, dialect) {
  if (val === void 0 || val === null) return null;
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
      return dialect === "mysql" || dialect === "sqlite" ? Boolean(val) ? 1 : 0 : Boolean(val);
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
function parseStoredData(raw) {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  if (typeof raw === "object") return raw;
  return {};
}
function normalizeUserRole(raw) {
  const cleaned = String(raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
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
function normalizeUserStatus(raw) {
  const cleaned = String(raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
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
function fromSqlColumnValue(val, type) {
  if (val === void 0 || val === null) return void 0;
  switch (type) {
    case "text":
      return val instanceof Date ? val.toISOString() : String(val);
    case "int": {
      const n = Number(val);
      return Number.isFinite(n) ? Math.trunc(n) : void 0;
    }
    case "numeric": {
      const n = Number(val);
      return Number.isFinite(n) ? n : void 0;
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
        if (!Number.isFinite(ms)) return void 0;
        return { __type: "timestamp", iso: val.toISOString(), ms };
      }
      if (typeof val === "object" && val !== null && "__type" in val) {
        return val;
      }
      const iso = parseTimestampValue(val);
      if (!iso) return void 0;
      return { __type: "timestamp", iso, ms: Date.parse(iso) };
    }
    case "jsonb": {
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (!trimmed) return void 0;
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
function hydrateRowDataFromSqlRecord(collectionName, rawRow) {
  if (!rawRow || typeof rawRow !== "object") return {};
  const out = {
    ...parseStoredData(rawRow.data)
  };
  const cfg = COLLECTION_TABLE_MAP[collectionName];
  if (cfg) {
    for (const [jsonKey, meta] of Object.entries(cfg.columns)) {
      const colRaw = rawRow[meta.col] !== void 0 ? rawRow[meta.col] : rawRow[meta.col.toLowerCase()] !== void 0 ? rawRow[meta.col.toLowerCase()] : rawRow[jsonKey];
      if (colRaw === void 0 || colRaw === null) continue;
      const parsedVal = fromSqlColumnValue(colRaw, meta.type);
      if (parsedVal === void 0) continue;
      if (out[jsonKey] === void 0 || out[jsonKey] === null) {
        out[jsonKey] = parsedVal;
      }
    }
  }
  const rowId = rawRow.id !== void 0 && rawRow.id !== null ? String(rawRow.id) : "";
  if (collectionName === "users") {
    if (!out.uid && rowId) {
      out.uid = rowId;
    }
    if (out.email !== void 0 && out.email !== null) {
      out.email = String(out.email).trim();
    }
    if (out.role !== void 0 && out.role !== null) {
      out.role = normalizeUserRole(out.role);
    }
    if (out.status !== void 0 && out.status !== null) {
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

// backend/sqliteMirror.ts
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var MODULE_DIR2 = path3.dirname(fileURLToPath3(import.meta.url));
var RUNTIME_DIR2 = process.env.RUNTIME_CONFIG_DIR ? path3.resolve(process.env.RUNTIME_CONFIG_DIR) : MODULE_DIR2;
var MIRROR_INTERNAL_SCHEMA = `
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
var mirrorTxQueue = Promise.resolve();
function getSqliteBackupFilePath() {
  const envBackup = String(process.env.SQLITE_BACKUP_PATH || "").trim();
  const baseCandidate = envBackup ? resolveSqliteFilePath(envBackup) : path3.resolve(RUNTIME_DIR2, "data", "school-fees-backup.sqlite");
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider === "sqlite" && cfg.connectionUrl) {
    try {
      const primaryPath = extractSqlitePathFromUrl(cfg.connectionUrl);
      if (path3.resolve(primaryPath) === path3.resolve(baseCandidate)) {
        const ext = path3.extname(baseCandidate) || ".sqlite";
        const stem = baseCandidate.slice(0, baseCandidate.length - ext.length);
        return `${stem}-mirror${ext}`;
      }
    } catch {
    }
  }
  return baseCandidate;
}
function resetSqliteMirrorCache() {
  if (global._backupSqlitePath) {
    flushPendingSqlitePersistsSync(global._backupSqlitePath);
    cancelPendingSqlitePersist(global._backupSqlitePath);
  }
  if (global._backupSqliteDb) {
    try {
      global._backupSqliteDb.close();
    } catch {
    }
    global._backupSqliteDb = void 0;
  }
  global._backupSqlitePath = void 0;
  global._backupMirrorSchemaReadyPath = void 0;
}
async function getSqliteMirrorDb() {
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
      }
      global._backupSqliteDb = void 0;
    }
    fs3.mkdirSync(path3.dirname(targetPath), { recursive: true });
    const SQL = await getSqlJsEngine();
    fileExisted = fs3.existsSync(targetPath);
    const existing = fileExisted ? fs3.readFileSync(targetPath) : void 0;
    global._backupSqliteDb = existing && existing.length > 0 ? new SQL.Database(existing) : new SQL.Database();
    global._backupSqlitePath = targetPath;
    global._backupMirrorSchemaReadyPath = void 0;
  }
  if (global._backupMirrorSchemaReadyPath !== targetPath) {
    const schemaSql = fs3.readFileSync(new URL("./schema.sqlite.sql", import.meta.url), "utf8");
    global._backupSqliteDb.run(schemaSql);
    global._backupSqliteDb.run(MIRROR_INTERNAL_SCHEMA);
    if (!fileExisted) {
      persistSqliteDb(global._backupSqliteDb, targetPath, { immediate: true });
    } else {
      persistSqliteDb(global._backupSqliteDb, targetPath);
    }
    global._backupMirrorSchemaReadyPath = targetPath;
  }
  return { db: global._backupSqliteDb, dbPath: targetPath };
}
function upsertRowIntoSqliteDb(db, collectionName, docId, rawPayload, mode) {
  const cfg = getTableConfig(collectionName);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const resolved = resolveServerPayload(rawPayload, nowIso);
  let finalData;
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
  const colNames = ["id", "data"];
  const values = [docId, JSON.stringify(finalData)];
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
  const updateAssignments = colNames.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`).join(", ");
  const sql = `INSERT INTO ${cfg.table} (${colNames.join(", ")}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updateAssignments}`;
  sqliteRun(db, sql, values);
  return finalData;
}
function deleteRowFromSqliteDb(db, collectionName, docId) {
  const cfg = getTableConfig(collectionName);
  sqliteRun(db, `DELETE FROM ${cfg.table} WHERE id = ?`, [docId]);
}
function deleteCollectionFromSqliteDb(db, collectionName, preserveIds = []) {
  const cfg = getTableConfig(collectionName);
  if (preserveIds.length > 0) {
    const placeholders = preserveIds.map(() => "?").join(", ");
    sqliteRun(db, `DELETE FROM ${cfg.table} WHERE id NOT IN (${placeholders})`, preserveIds);
    return;
  }
  sqliteRun(db, `DELETE FROM ${cfg.table}`);
}
function recordOutboxOp(db, item) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (item.op === "upsert") {
    sqliteRun(
      db,
      `DELETE FROM _sync_outbox WHERE collection_name = ? AND doc_id = ? AND op IN ('upsert', 'delete')`,
      [item.collectionName, item.docId]
    );
    sqliteRun(
      db,
      `INSERT INTO _sync_outbox (collection_name, doc_id, op, payload_json, preserve_ids_json, created_at) VALUES (?, ?, 'upsert', ?, NULL, ?)`,
      [item.collectionName, item.docId, JSON.stringify(item.data), nowIso]
    );
    return;
  }
  if (item.op === "delete") {
    sqliteRun(
      db,
      `DELETE FROM _sync_outbox WHERE collection_name = ? AND doc_id = ? AND op IN ('upsert', 'delete')`,
      [item.collectionName, item.docId]
    );
    sqliteRun(
      db,
      `INSERT INTO _sync_outbox (collection_name, doc_id, op, payload_json, preserve_ids_json, created_at) VALUES (?, ?, 'delete', NULL, NULL, ?)`,
      [item.collectionName, item.docId, nowIso]
    );
    return;
  }
  const preserve = Array.isArray(item.preserveIds) ? item.preserveIds : [];
  if (preserve.length > 0) {
    const placeholders = preserve.map(() => "?").join(", ");
    sqliteRun(
      db,
      `DELETE FROM _sync_outbox WHERE collection_name = ? AND op IN ('upsert', 'delete') AND doc_id NOT IN (${placeholders})`,
      [item.collectionName, ...preserve]
    );
  } else {
    sqliteRun(db, `DELETE FROM _sync_outbox WHERE collection_name = ?`, [item.collectionName]);
  }
  sqliteRun(
    db,
    `INSERT INTO _sync_outbox (collection_name, doc_id, op, payload_json, preserve_ids_json, created_at) VALUES (?, '__all__', 'delete_collection', NULL, ?, ?)`,
    [item.collectionName, JSON.stringify(preserve), nowIso]
  );
}
function runInMirrorTransaction(fn, options = {}) {
  const queueOutbox = Boolean(options.queueOutbox);
  const runTask = async () => {
    const { db, dbPath } = await getSqliteMirrorDb();
    const ops = [];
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
      }
      throw err;
    }
  };
  const next = mirrorTxQueue.then(runTask, runTask);
  mirrorTxQueue = next.catch(() => void 0);
  return next;
}
async function applyMirrorOps(ops, options = {}) {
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
async function mirrorQueryCollectionRows(collectionName, filters = []) {
  const { db } = await getSqliteMirrorDb();
  const cfg = getTableConfig(collectionName);
  const whereClauses = [];
  const params = [];
  for (const filter of filters) {
    const field = validateFieldName(filter.field);
    const colMeta = field === "__name__" || field === "id" ? { col: "id", type: "text" } : cfg.columns[field];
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
    const opSql = filter.op === "==" ? "=" : filter.op === "!=" ? "<>" : filter.op === "<" ? "<" : filter.op === "<=" ? "<=" : filter.op === ">" ? ">" : filter.op === ">=" ? ">=" : filter.op === "in" ? "IN" : null;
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
          `LOWER(COALESCE(NULLIF(TRIM(${colMeta.col}), ''), json_extract(data, ?), '')) ${opSql} ?`
        );
      } else {
        const coerced = coerceColumnValue(filter.value, colMeta.type, "sqlite");
        params.push(coerced, jsonPath, coerced);
        whereClauses.push(
          `(${colMeta.col} ${opSql} ? OR (${colMeta.col} IS NULL AND json_extract(data, ?) ${opSql} ?))`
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
    data: hydrateRowDataFromSqlRecord(collectionName, row)
  }));
}
async function mirrorGetDocumentRow(collectionName, docId) {
  const { db } = await getSqliteMirrorDb();
  const cfg = getTableConfig(collectionName);
  const list = sqliteQueryAll(db, `SELECT * FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
  if (!list.length) {
    return { id: docId, exists: false, data: null };
  }
  return {
    id: String(list[0].id),
    exists: true,
    data: hydrateRowDataFromSqlRecord(collectionName, list[0])
  };
}
async function mirrorCountCollectionRows(collectionName) {
  const { db } = await getSqliteMirrorDb();
  const cfg = getTableConfig(collectionName);
  const rows = sqliteQueryAll(db, `SELECT COUNT(*) AS cnt FROM ${cfg.table}`);
  return Number(rows[0]?.cnt || 0);
}
async function mirrorGetAllCollections() {
  const { db } = await getSqliteMirrorDb();
  const out = {};
  for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
    const rows = sqliteQueryAll(db, `SELECT * FROM ${cfg.table}`);
    out[colName] = rows.map((r) => ({
      id: String(r.id),
      data: hydrateRowDataFromSqlRecord(colName, r)
    }));
  }
  return out;
}
async function getMirrorOutboxItems(limit = 1e3) {
  const { db } = await getSqliteMirrorDb();
  const rows = sqliteQueryAll(
    db,
    `SELECT seq, collection_name, doc_id, op, payload_json, preserve_ids_json, created_at FROM _sync_outbox ORDER BY seq ASC LIMIT ?`,
    [limit]
  );
  return rows.map((r) => ({
    seq: Number(r.seq),
    collectionName: String(r.collection_name),
    docId: String(r.doc_id),
    op: String(r.op),
    payload: r.payload_json ? parseStoredData(r.payload_json) : null,
    preserveIds: r.preserve_ids_json ? JSON.parse(String(r.preserve_ids_json)) : [],
    createdAt: String(r.created_at || "")
  }));
}
async function getMirrorOutboxForCollection(collectionName) {
  const { db } = await getSqliteMirrorDb();
  const rows = sqliteQueryAll(
    db,
    `SELECT seq, collection_name, doc_id, op, payload_json, preserve_ids_json, created_at FROM _sync_outbox WHERE collection_name = ? ORDER BY seq ASC`,
    [collectionName]
  );
  return rows.map((r) => ({
    seq: Number(r.seq),
    collectionName: String(r.collection_name),
    docId: String(r.doc_id),
    op: String(r.op),
    payload: r.payload_json ? parseStoredData(r.payload_json) : null,
    preserveIds: r.preserve_ids_json ? JSON.parse(String(r.preserve_ids_json)) : [],
    createdAt: String(r.created_at || "")
  }));
}
async function getMirrorOutboxCount() {
  const { db } = await getSqliteMirrorDb();
  const rows = sqliteQueryAll(db, `SELECT COUNT(*) AS cnt FROM _sync_outbox`);
  return Number(rows[0]?.cnt || 0);
}
async function deleteMirrorOutboxSeqs(seqs) {
  if (!seqs.length) return;
  await runInMirrorTransaction((db) => {
    const placeholders = seqs.map(() => "?").join(", ");
    sqliteRun(db, `DELETE FROM _sync_outbox WHERE seq IN (${placeholders})`, seqs);
  });
}
async function clearMirrorOutbox() {
  await runInMirrorTransaction((db) => {
    sqliteRun(db, `DELETE FROM _sync_outbox`);
  });
}
async function setMirrorStates(entries) {
  const list = Object.entries(entries);
  if (!list.length) return;
  await runInMirrorTransaction((db) => {
    for (const [k, v] of list) {
      sqliteRun(
        db,
        `INSERT INTO _sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [k, String(v ?? "")]
      );
    }
  });
}
async function getMirrorStateMap() {
  const { db } = await getSqliteMirrorDb();
  const rows = sqliteQueryAll(db, `SELECT key, value FROM _sync_state`);
  const out = {};
  for (const r of rows) {
    out[String(r.key)] = String(r.value ?? "");
  }
  return out;
}
function canonicalizeForCompare(val) {
  if (val === null || val === void 0) return null;
  if (typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return val.map((item) => canonicalizeForCompare(item));
  }
  const obj = val;
  if (obj.__type === "timestamp" || obj.__type === "date") {
    const ms = parseAnyTimestampMs(obj);
    if (ms > 0) {
      return { __type: "timestamp", ms };
    }
  }
  const sortedKeys = Object.keys(obj).sort();
  const out = {};
  for (const k of sortedKeys) {
    if (obj[k] !== void 0) {
      out[k] = canonicalizeForCompare(obj[k]);
    }
  }
  return out;
}
function canonicalSerialize(val) {
  return JSON.stringify(canonicalizeForCompare(val));
}
function parseAnyTimestampMs(val) {
  if (val === null || val === void 0) return 0;
  if (typeof val === "number") {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return val < 1e12 ? val * 1e3 : val;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  if (typeof val === "object") {
    const obj = val;
    if (typeof obj.ms === "number" && Number.isFinite(obj.ms) && obj.ms > 0) {
      return obj.ms;
    }
    if (typeof obj.seconds === "number" && Number.isFinite(obj.seconds) && obj.seconds > 0) {
      return obj.seconds * 1e3 + Math.floor(Number(obj.nanoseconds || 0) / 1e6);
    }
    if (typeof obj.iso === "string") {
      const parsed = Date.parse(obj.iso);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
  }
  return 0;
}
var FRESHNESS_FIELDS = [
  "updatedAt",
  "lastLoginAt",
  "tokenVerifiedAt",
  "approvedAt",
  "usedAt",
  "paidAt",
  "lastUpdatedAt",
  "modifiedAt",
  "createdAt",
  "lastSeenAt"
];
function extractDocFreshnessMs(data) {
  let maxMs = 0;
  for (const field of FRESHNESS_FIELDS) {
    const ms = parseAnyTimestampMs(data[field]);
    if (ms > maxMs) maxMs = ms;
  }
  return maxMs;
}
function userStatusRank(status) {
  if (status === "approved") return 3;
  if (status === "token_verified") return 2;
  if (status === "pending_token") return 1;
  return 0;
}
var INTENTIONALLY_NULLABLE_KEYS = /* @__PURE__ */ new Set(["tokenDeadlineAt", "schoolId"]);
function mergeTwoRecordsBidirectional(colName, docId, primaryData, mirrorData) {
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
  const merged = { ...newer };
  for (const [k, olderVal] of Object.entries(older)) {
    if (olderVal === void 0 || olderVal === null) continue;
    if (!(k in merged) || merged[k] === void 0) {
      merged[k] = olderVal;
    } else if (merged[k] === "" && typeof olderVal === "string" && olderVal !== "") {
      merged[k] = olderVal;
    } else if (merged[k] === null && !INTENTIONALLY_NULLABLE_KEYS.has(k)) {
      merged[k] = olderVal;
    }
  }
  if (colName === "schools") {
    if (Array.isArray(p.academicYears) || Array.isArray(m.academicYears)) {
      const yearMap = /* @__PURE__ */ new Map();
      const combined = [
        ...Array.isArray(older.academicYears) ? older.academicYears : [],
        ...Array.isArray(newer.academicYears) ? newer.academicYears : []
      ];
      for (const y of combined) {
        if (y !== null && y !== void 0 && String(y).trim() !== "") {
          yearMap.set(String(y), y);
        }
      }
      merged.academicYears = Array.from(yearMap.values()).sort((a, b) => Number(a) - Number(b));
    }
    if (p.routesByYear && typeof p.routesByYear === "object" && !Array.isArray(p.routesByYear) && m.routesByYear && typeof m.routesByYear === "object" && !Array.isArray(m.routesByYear)) {
      merged.routesByYear = {
        ...older.routesByYear,
        ...newer.routesByYear
      };
    }
  }
  if (colName === "systemSettings") {
    if (docId === "academicYears" && (Array.isArray(p.years) || Array.isArray(m.years))) {
      const yearMap = /* @__PURE__ */ new Map();
      const combined = [
        ...Array.isArray(older.years) ? older.years : [],
        ...Array.isArray(newer.years) ? newer.years : []
      ];
      for (const y of combined) {
        if (y !== null && y !== void 0 && String(y).trim() !== "") {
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
      if (older.schoolId !== void 0) merged.schoolId = older.schoolId;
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
async function reconcileBidirectionalSnapshot(snapshot) {
  let upsertedToMirror = 0;
  const toPushToPrimary = [];
  await runInMirrorTransaction((db) => {
    for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
      const primaryRows = Array.isArray(snapshot[colName]) ? snapshot[colName] : [];
      const primaryMap = /* @__PURE__ */ new Map();
      for (const row of primaryRows) {
        if (!row || !row.id) continue;
        primaryMap.set(String(row.id), row.data && typeof row.data === "object" ? row.data : {});
      }
      const existingRows = sqliteQueryAll(db, `SELECT id, data FROM ${cfg.table}`);
      const mirrorMap = /* @__PURE__ */ new Map();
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
              data: mergedResult.merged
            });
          }
        }
      }
      for (const [docId, mData] of mirrorMap.entries()) {
        if (!primaryMap.has(docId)) {
          toPushToPrimary.push({
            collectionName: colName,
            docId,
            data: mData
          });
        }
      }
    }
  });
  return {
    upsertedToMirror,
    pushedToPrimaryCount: toPushToPrimary.length,
    toPushToPrimary
  };
}
function sanitizeRecordForPreview(colName, data) {
  if (colName !== "users" || !("passwordHash" in data)) return data;
  const copy = { ...data };
  delete copy.passwordHash;
  return copy;
}
function buildDisplayLabel(colName, docId, data) {
  const candidates = [
    data.fullName,
    data.name,
    data.staffName,
    data.studentName,
    data.email,
    data.accountName,
    data.receiptNo,
    data.code,
    data.title
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) {
      return c.trim();
    }
  }
  return `${colName}/${docId}`;
}
function buildCompactSummary(colName, data) {
  const safe = sanitizeRecordForPreview(colName, data);
  const summary = {};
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
    "lastLoginAt"
  ];
  for (const key of priorityKeys) {
    if (key in safe && safe[key] !== void 0 && safe[key] !== null && safe[key] !== "") {
      const val = safe[key];
      if (val && typeof val === "object" && "__type" in val) {
        const ms = parseAnyTimestampMs(val);
        if (ms > 0) summary[key] = new Date(ms).toISOString();
      } else {
        summary[key] = val;
      }
    }
  }
  return summary;
}
function buildExternalMapForCollection(colName, rows, skipBootstrap) {
  const map = /* @__PURE__ */ new Map();
  if (!Array.isArray(rows)) return map;
  for (const row of rows) {
    if (!row || !row.id) continue;
    const docId = String(row.id);
    if (skipBootstrap && colName === "systemSettings" && docId === "bootstrap") continue;
    map.set(docId, row.data && typeof row.data === "object" ? row.data : {});
  }
  return map;
}
async function previewBidirectionalSnapshot(externalSnapshot, options = {}) {
  const skipBootstrap = Boolean(options.skipBootstrap);
  const { db } = await getSqliteMirrorDb();
  let externalTotalRecords = 0;
  let mirrorTotalRecords = 0;
  let onlyInExternalCount = 0;
  let onlyInMirrorCount = 0;
  const onlyInExternalByCollection = {};
  const onlyInMirrorByCollection = {};
  const conflicts = [];
  for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
    const extMap = buildExternalMapForCollection(colName, externalSnapshot[colName], skipBootstrap);
    let mirrorMap;
    if (options.mirrorOverrideSnapshot) {
      mirrorMap = buildExternalMapForCollection(colName, options.mirrorOverrideSnapshot[colName], skipBootstrap);
    } else {
      mirrorMap = /* @__PURE__ */ new Map();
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
        const recommendedWinner = extMs > mirMs ? "external" : mirMs > extMs ? "mirror" : "tie";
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
          mirrorSummary: buildCompactSummary(colName, mData)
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
    hasDifferences: onlyInExternalCount > 0 || onlyInMirrorCount > 0 || conflicts.length > 0
  };
}
function resolveApprovedConflictRecord(colName, docId, extData, mirrorData, choice) {
  if (choice === "skip") {
    return { merged: mirrorData, writeToExternal: false, writeToMirror: false };
  }
  if (choice === "external") {
    const canonExt = canonicalSerialize(extData);
    return {
      merged: extData,
      writeToExternal: false,
      writeToMirror: canonExt !== canonicalSerialize(mirrorData)
    };
  }
  if (choice === "mirror") {
    const canonMir = canonicalSerialize(mirrorData);
    return {
      merged: mirrorData,
      writeToExternal: canonMir !== canonicalSerialize(extData),
      writeToMirror: false
    };
  }
  const merged = mergeTwoRecordsBidirectional(colName, docId, extData, mirrorData);
  return {
    merged: merged.merged,
    writeToExternal: merged.primaryNeedsWrite,
    writeToMirror: merged.mirrorNeedsWrite
  };
}
async function applyApprovedSnapshotSync(externalSnapshot, options = {}) {
  const syncExternalToMirror = options.syncExternalToMirror !== false;
  const syncMirrorToExternal = options.syncMirrorToExternal !== false;
  const forceAllExternalToMirror = Boolean(options.forceAllExternalToMirror);
  const forceAllMirrorToExternal = Boolean(options.forceAllMirrorToExternal);
  const resolutions = options.resolutions || {};
  const skipBootstrap = Boolean(options.skipBootstrap);
  let copiedToMirrorCount = 0;
  let updatedMirrorFromConflicts = 0;
  const touchedSet = /* @__PURE__ */ new Set();
  const toPushToExternal = [];
  await runInMirrorTransaction((db) => {
    for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
      const extMap = buildExternalMapForCollection(colName, externalSnapshot[colName], skipBootstrap);
      const existingRows = sqliteQueryAll(db, `SELECT id, data FROM ${cfg.table}`);
      const mirrorMap = /* @__PURE__ */ new Map();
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
              data: res.merged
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
              data: mData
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
    touchedMirrorCollections: [...touchedSet]
  };
}
async function getMirrorSyncStats() {
  const { db, dbPath } = await getSqliteMirrorDb();
  const states = await getMirrorStateMap();
  const pendingOutboxCount = await getMirrorOutboxCount();
  const collectionCounts = {};
  let totalMirroredRecords = 0;
  for (const [colName, cfg] of Object.entries(COLLECTION_TABLE_MAP)) {
    const rows = sqliteQueryAll(db, `SELECT COUNT(*) AS cnt FROM ${cfg.table}`);
    const count = Number(rows[0]?.cnt || 0);
    collectionCounts[colName] = count;
    totalMirroredRecords += count;
  }
  let fileSizeBytes = 0;
  try {
    if (fs3.existsSync(dbPath)) {
      fileSizeBytes = fs3.statSync(dbPath).size;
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
    lastPrimaryError: states.last_primary_error || ""
  };
}

// backend/neonDb.ts
var sqliteTxQueue = Promise.resolve();
function setSyncChangeNotifier(cb) {
  global._syncNotifyCallback = cb;
}
function setSyncProgressNotifier(cb) {
  global._syncProgressCallback = cb;
}
function emitSyncProgress(payload) {
  if (!global._syncProgressCallback) return;
  try {
    global._syncProgressCallback({ ...payload, at: Date.now() });
  } catch {
  }
}
function isPrimaryFailoverActive() {
  return Boolean(global._primaryFailoverActive);
}
function isFailoverWorthyError(err) {
  const errObj = err && typeof err === "object" ? err : {};
  const code = String(errObj.code || errObj.errno || "").toUpperCase();
  const msg = String(err instanceof Error ? err.message : errObj.message || "").toLowerCase();
  if (msg.startsWith("unsupported collection:") || msg.startsWith("invalid field name:") || msg.startsWith("unsupported operator:") || msg.startsWith("permission denied") || /^document .+ not found\.$/i.test(msg)) {
    return false;
  }
  if (code === "42703" || // undefined_column
  code === "42P01" || // undefined_table
  code === "42601" || // syntax_error
  code === "42883" || // undefined_function
  code === "42804" || // datatype_mismatch
  code === "22P02" || // invalid_text_representation
  code.startsWith("23")) {
    return false;
  }
  if (code === "ECONNREFUSED" || code === "ETIMEDOUT" || code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ECONNRESET" || code === "EPIPE" || code === "ENETUNREACH" || code === "EHOSTUNREACH" || code === "PROTOCOL_CONNECTION_LOST" || code === "ER_CON_COUNT_ERROR" || code.startsWith("08") || // PG connection exception
  code === "57P01" || // admin_shutdown
  code === "57P02" || // crash_shutdown
  code === "57P03" || // cannot_connect_now
  code === "53300") {
    return true;
  }
  return msg.includes("econnrefused") || msg.includes("etimedout") || msg.includes("enotfound") || msg.includes("econnreset") || msg.includes("getaddrinfo") || msg.includes("timeout exceeded") || msg.includes("connection terminated") || msg.includes("server closed the connection") || msg.includes("cannot connect") || msg.includes("database system is starting up") || msg.includes("socket hang up") || msg.includes("network is unreachable") || msg.includes("pool is ending") || msg.includes("database is not configured") || msg.includes("pool unavailable");
}
function activateFailover(err) {
  const msg = err instanceof Error ? err.message : String(err || "Primary database unreachable.");
  const wasActive = Boolean(global._primaryFailoverActive);
  global._primaryFailoverActive = true;
  global._lastPrimaryError = msg;
  if (!wasActive) {
    console.warn(`[DB Failover] Primary DB failed (${msg}). Seamlessly serving from SQLite backup.`);
  }
  setMirrorStates({ last_primary_error: msg }).catch(() => {
  });
}
function markPrimaryHealthy() {
  const wasFailover = Boolean(global._primaryFailoverActive);
  global._primaryFailoverActive = false;
  global._lastPrimaryError = "";
  if (wasFailover) {
    console.log("[DB Recovery] Primary DB connection restored.");
  }
}
function getActiveDbProvider() {
  return loadRuntimeInstallConfig().provider;
}
function isSqlMode() {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider === "firebase" || cfg.provider === "none") return false;
  return Boolean(cfg.connectionUrl && !cfg.connectionUrl.includes("MY_DATABASE_URL"));
}
function getPgPool() {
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
      global._pgPool.end().catch(() => {
      });
    }
    global._pgPool = new Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 3e4,
      connectionTimeoutMillis: 1e4,
      statement_timeout: 2e4,
      ssl: useSsl ? { rejectUnauthorized: false } : false
    });
    global._pgPoolKey = key;
    global._sqlSchemaPromise = void 0;
    global._pgPool.on("error", (err) => {
      console.error("Unexpected PostgreSQL pool error:", err);
      activateFailover(err);
    });
  }
  return global._pgPool;
}
function getMysqlPool() {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider !== "mysql") return null;
  const url = String(cfg.connectionUrl || "").trim();
  if (!url) return null;
  const useSsl = resolveSslPreference(url, cfg.ssl);
  const key = `${url}::${useSsl ? "ssl" : "plain"}`;
  if (!global._mysqlPool || global._mysqlPoolKey !== key) {
    if (global._mysqlPool) {
      global._mysqlPool.end().catch(() => {
      });
    }
    global._mysqlPool = mysql.createPool({
      uri: url,
      waitForConnections: true,
      connectionLimit: 10,
      connectTimeout: 1e4,
      ...useSsl ? { ssl: { rejectUnauthorized: false } } : {}
    });
    global._mysqlPoolKey = key;
    global._sqlSchemaPromise = void 0;
  }
  return global._mysqlPool;
}
async function getSqliteDb() {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider !== "sqlite") return null;
  const dbPath = extractSqlitePathFromUrl(String(cfg.connectionUrl || ""));
  if (!global._sqliteDb || global._sqliteDbPath !== dbPath) {
    if (global._sqliteDb) {
      try {
        global._sqliteDb.close();
      } catch {
      }
      global._sqliteDb = void 0;
    }
    fs4.mkdirSync(path4.dirname(dbPath), { recursive: true });
    const SQL = await getSqlJsEngine();
    const existing = fs4.existsSync(dbPath) ? fs4.readFileSync(dbPath) : void 0;
    global._sqliteDb = existing && existing.length > 0 ? new SQL.Database(existing) : new SQL.Database();
    global._sqliteDbPath = dbPath;
    global._sqlSchemaPromise = void 0;
  }
  return global._sqliteDb;
}
function getSchemaSql(provider = getActiveDbProvider()) {
  const fileName = provider === "mysql" ? "./schema.mysql.sql" : provider === "sqlite" ? "./schema.sqlite.sql" : "./schema.sql";
  return fs4.readFileSync(new URL(fileName, import.meta.url), "utf8");
}
function splitSqlStatements(sql) {
  return sql.split(/;\s*\r?\n/).map(
    (chunk) => chunk.split(/\r?\n/).filter((line) => !line.trim().startsWith("--")).join("\n").trim()
  ).filter(Boolean);
}
function columnSqlType(colType, dialect) {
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
async function migrateExistingTableColumns(provider, conn) {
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
      `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS col FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE()`
    );
    const colsByTable = /* @__PURE__ */ new Map();
    for (const r of colRows) {
      const t = String(r.tbl || "").toLowerCase();
      const c = String(r.col || "").toLowerCase();
      if (!t || !c) continue;
      if (!colsByTable.has(t)) colsByTable.set(t, /* @__PURE__ */ new Set());
      colsByTable.get(t).add(c);
    }
    for (const cfg of Object.values(COLLECTION_TABLE_MAP)) {
      const existingCols = colsByTable.get(cfg.table.toLowerCase());
      if (!existingCols) continue;
      if (!existingCols.has("data")) {
        await conn.mysqlPool.query(`ALTER TABLE ${cfg.table} ADD COLUMN data JSON NULL`).catch(() => {
        });
      }
      for (const meta of Object.values(cfg.columns)) {
        if (!existingCols.has(meta.col.toLowerCase())) {
          await conn.mysqlPool.query(`ALTER TABLE ${cfg.table} ADD COLUMN ${meta.col} ${columnSqlType(meta.type, "mysql")} NULL`).catch(() => {
          });
        }
      }
    }
    return;
  }
  if (conn.pgPool) {
    const colRes = await conn.pgPool.query(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = ANY(current_schemas(false))`
    );
    const colsByTable = /* @__PURE__ */ new Map();
    for (const r of colRes.rows) {
      const t = String(r.table_name || "").toLowerCase();
      const c = String(r.column_name || "").toLowerCase();
      if (!t || !c) continue;
      if (!colsByTable.has(t)) colsByTable.set(t, /* @__PURE__ */ new Set());
      colsByTable.get(t).add(c);
    }
    const alterStatements = [];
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
          await conn.pgPool.query(stmt).catch(() => {
          });
        }
      }
    }
  }
}
function areAllExpectedColumnsPresent(colsByTable) {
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
async function ensurePrimarySchemaOnly() {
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
          }
        }
        persistSqliteDb(db, global._sqliteDbPath);
      } else if (cfg.provider === "mysql") {
        const pool = getMysqlPool();
        if (!pool) throw new Error("MySQL pool unavailable.");
        const [colRows] = await pool.query(
          `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS col FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE()`
        );
        const colsByTable = /* @__PURE__ */ new Map();
        for (const r of colRows) {
          const t = String(r.tbl || "").toLowerCase();
          const c = String(r.col || "").toLowerCase();
          if (!t || !c) continue;
          if (!colsByTable.has(t)) colsByTable.set(t, /* @__PURE__ */ new Set());
          colsByTable.get(t).add(c);
        }
        if (areAllExpectedColumnsPresent(colsByTable)) {
          return;
        }
        for (const stmt of nonIndexStatements) {
          await pool.query(stmt);
        }
        await migrateExistingTableColumns("mysql", { mysqlPool: pool });
        for (const stmt of indexStatements) {
          await pool.query(stmt).catch(() => {
          });
        }
      } else {
        const pool = getPgPool();
        if (!pool) throw new Error("PostgreSQL pool unavailable.");
        const colRes = await pool.query(
          `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = ANY(current_schemas(false))`
        );
        const colsByTable = /* @__PURE__ */ new Map();
        for (const r of colRes.rows) {
          const t = String(r.table_name || "").toLowerCase();
          const c = String(r.column_name || "").toLowerCase();
          if (!t || !c) continue;
          if (!colsByTable.has(t)) colsByTable.set(t, /* @__PURE__ */ new Set());
          colsByTable.get(t).add(c);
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
              await pool.query(stmt).catch(() => {
              });
            }
          }
        }
      }
    })().catch((err) => {
      global._sqlSchemaPromise = void 0;
      throw err;
    });
  }
  await global._sqlSchemaPromise;
  return true;
}
async function ensureNeonSchema() {
  const cfg = loadRuntimeInstallConfig();
  if (cfg.provider === "firebase" || cfg.provider === "none" || !cfg.connectionUrl) return false;
  await getSqliteMirrorDb();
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
function resetSqlPoolCache() {
  if (global._sqliteDbPath) {
    flushPendingSqlitePersistsSync(global._sqliteDbPath);
    cancelPendingSqlitePersist(global._sqliteDbPath);
  }
  if (global._pgPool) {
    global._pgPool.end().catch(() => {
    });
    global._pgPool = void 0;
  }
  if (global._mysqlPool) {
    global._mysqlPool.end().catch(() => {
    });
    global._mysqlPool = void 0;
  }
  if (global._sqliteDb) {
    try {
      global._sqliteDb.close();
    } catch {
    }
    global._sqliteDb = void 0;
  }
  global._pgPoolKey = void 0;
  global._mysqlPoolKey = void 0;
  global._sqliteDbPath = void 0;
  global._sqlSchemaKey = void 0;
  global._sqlSchemaPromise = void 0;
  global._primaryFailoverActive = false;
  global._lastPrimaryError = "";
  global._inFlightOutboxByCollection = void 0;
  resetSqliteMirrorCache();
}
async function resetMirrorOnDatabaseSwitch() {
  try {
    await clearMirrorOutbox();
    await setMirrorStates({
      last_primary_error: "",
      last_sync_at: "",
      last_push_at: "",
      last_pull_at: ""
    });
  } catch {
  }
  resetSqlPoolCache();
}
function replaceUrlHostname(rawUrl, targetHost) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() === targetHost.toLowerCase()) return null;
    parsed.hostname = targetHost;
    return parsed.toString();
  } catch {
    return null;
  }
}
function stripSslModeParam(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete("sslmode");
    parsed.searchParams.delete("ssl");
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}
function extractDatabaseNameFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const db = decodeURIComponent(parsed.pathname.replace(/^\/+/, "").split("/")[0] || "").trim();
    return /^[a-zA-Z0-9_$-]{1,63}$/.test(db) ? db : "";
  } catch {
    return "";
  }
}
function isSslUnsupportedError(err) {
  const msg = String(err?.message || "").toLowerCase();
  return msg.includes("does not support ssl") || msg.includes("does not support secure connection") || msg.includes("ssl is not enabled") || msg.includes("no pg_hba.conf entry") || msg.includes("self-signed");
}
function isLocalRefusedError(err) {
  const code = String(err?.code || "");
  return code === "ECONNREFUSED" || code === "ETIMEDOUT";
}
async function ensureLocalDatabaseExists(provider, connectionUrl, useSsl) {
  if (!isLocalDatabaseUrl(connectionUrl)) return false;
  const dbName = extractDatabaseNameFromUrl(connectionUrl);
  if (!dbName) return false;
  if (provider === "mysql") {
    const adminUrl2 = new URL(connectionUrl);
    adminUrl2.pathname = "/";
    const conn = await mysql.createConnection({
      uri: adminUrl2.toString(),
      connectTimeout: 1e4,
      ...useSsl ? { ssl: { rejectUnauthorized: false } } : {}
    });
    try {
      await conn.query(
        `CREATE DATABASE IF NOT EXISTS \`${dbName.replace(/`/g, "")}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
      return true;
    } finally {
      await conn.end().catch(() => {
      });
    }
  }
  if (dbName === "postgres") return false;
  const adminUrl = new URL(connectionUrl);
  adminUrl.pathname = "/postgres";
  const adminPool = new Pool({
    connectionString: adminUrl.toString(),
    max: 1,
    connectionTimeoutMillis: 1e4,
    statement_timeout: 1e4,
    ssl: useSsl ? { rejectUnauthorized: false } : false
  });
  try {
    const existsRes = await adminPool.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [dbName]);
    if (existsRes.rowCount === 0) {
      await adminPool.query(`CREATE DATABASE "${dbName.replace(/"/g, "")}"`);
      return true;
    }
    return false;
  } finally {
    await adminPool.end().catch(() => {
    });
  }
}
function maskEmailHint(rawEmail) {
  const email = String(rawEmail || "").trim().toLowerCase();
  const atIdx = email.indexOf("@");
  if (atIdx <= 0) return "";
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (!domain) return "";
  const maskedLocal = local.length <= 2 ? `${local[0] || "*"}*` : `${local.slice(0, 2)}${"*".repeat(Math.min(Math.max(local.length - 3, 2), 6))}${local.slice(-1)}`;
  return `${maskedLocal}@${domain}`;
}
function collectMaskedSuperAdminHints(rows) {
  const hints = /* @__PURE__ */ new Set();
  for (const row of rows) {
    let rawEmail = row?.email;
    if (!rawEmail && row?.data) {
      try {
        const parsed = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
        if (parsed && typeof parsed === "object") {
          rawEmail = parsed.email;
        }
      } catch {
      }
    }
    const hint = maskEmailHint(rawEmail);
    if (hint) hints.add(hint);
    if (hints.size >= 5) break;
  }
  return [...hints];
}
async function withHardTimeout(promise, timeoutMs, label, onTimeout) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          try {
            onTimeout?.();
          } catch {
          }
          const err = new Error(`${label} timed out after ${Math.round(timeoutMs / 1e3)}s. Verify your database host, port, credentials, and SSL setting.`);
          err.code = "ETIMEDOUT";
          reject(err);
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function probeSqlOnce(provider, connectionUrl, useSsl, timeoutMs = 15e3) {
  const started = Date.now();
  if (provider === "mysql") {
    let connRef = null;
    const runMysqlProbe = async () => {
      const conn = await mysql.createConnection({
        uri: connectionUrl,
        connectTimeout: timeoutMs,
        ...useSsl ? { ssl: { rejectUnauthorized: false } } : {}
      });
      connRef = conn;
      try {
        await conn.query("SELECT 1");
        await conn.query("CREATE TEMPORARY TABLE _sfm_install_probe (id INT)");
        await conn.query("DROP TEMPORARY TABLE _sfm_install_probe");
        const [tablesRows] = await conn.query(
          `SELECT COUNT(*) AS cnt FROM information_schema.tables WHERE table_schema = DATABASE()`
        );
        const existingTables = Number(tablesRows[0]?.cnt || 0);
        let hasExistingUsers = false;
        let existingSuperAdminCount = 0;
        let existingSuperAdminHints = [];
        try {
          const [cntRows] = await conn.query(`SELECT COUNT(*) AS cnt FROM users`);
          hasExistingUsers = Number(cntRows[0]?.cnt || 0) > 0;
          if (hasExistingUsers) {
            try {
              const [saCntRows] = await conn.query(
                `SELECT COUNT(*) AS cnt FROM users WHERE LOWER(COALESCE(role, '')) = 'super_admin'`
              );
              existingSuperAdminCount = Number(saCntRows[0]?.cnt || 0);
              if (existingSuperAdminCount > 0) {
                const [saRows] = await conn.query(
                  `SELECT email, data FROM users WHERE LOWER(COALESCE(role, '')) = 'super_admin' LIMIT 10`
                );
                existingSuperAdminHints = collectMaskedSuperAdminHints(
                  saRows
                );
              }
            } catch {
              const [userRows] = await conn.query(`SELECT * FROM users LIMIT 200`);
              const hydratedUsers = userRows.map(
                (row) => hydrateRowDataFromSqlRecord("users", row)
              );
              const saRows = hydratedUsers.filter((u) => String(u.role || "").toLowerCase() === "super_admin");
              existingSuperAdminCount = saRows.length;
              if (existingSuperAdminCount > 0) {
                existingSuperAdminHints = collectMaskedSuperAdminHints(
                  saRows.slice(0, 10).map((u) => ({ email: u.email, data: u }))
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
          existingSuperAdminHints
        };
      } finally {
        await conn.end().catch(() => {
        });
      }
    };
    return withHardTimeout(runMysqlProbe(), timeoutMs + 2500, "MySQL database probe", () => {
      try {
        connRef?.destroy?.();
      } catch {
      }
    });
  }
  const tempPool = new Pool({
    connectionString: connectionUrl,
    max: 1,
    connectionTimeoutMillis: timeoutMs,
    statement_timeout: timeoutMs,
    ssl: useSsl ? { rejectUnauthorized: false } : false
  });
  const runPgProbe = async () => {
    try {
      await tempPool.query("SELECT 1");
      await tempPool.query("CREATE TEMP TABLE _sfm_install_probe (id INT)");
      await tempPool.query("DROP TABLE _sfm_install_probe");
      const tablesRes = await tempPool.query(
        `SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = ANY(current_schemas(false))`
      );
      const existingTables = Number(tablesRes.rows[0]?.cnt || 0);
      let hasExistingUsers = false;
      let existingSuperAdminCount = 0;
      let existingSuperAdminHints = [];
      try {
        const cntRes = await tempPool.query(`SELECT COUNT(*)::int AS cnt FROM users`);
        hasExistingUsers = Number(cntRes.rows[0]?.cnt || 0) > 0;
        if (hasExistingUsers) {
          try {
            const saCntRes = await tempPool.query(
              `SELECT COUNT(*)::int AS cnt FROM users WHERE LOWER(COALESCE(role, '')) = 'super_admin'`
            );
            existingSuperAdminCount = Number(saCntRes.rows[0]?.cnt || 0);
            if (existingSuperAdminCount > 0) {
              const saRes = await tempPool.query(
                `SELECT email, data FROM users WHERE LOWER(COALESCE(role, '')) = 'super_admin' LIMIT 10`
              );
              existingSuperAdminHints = collectMaskedSuperAdminHints(
                saRes.rows
              );
            }
          } catch {
            const userRes = await tempPool.query(`SELECT * FROM users LIMIT 200`);
            const hydratedUsers = userRes.rows.map(
              (row) => hydrateRowDataFromSqlRecord("users", row)
            );
            const saRows = hydratedUsers.filter((u) => String(u.role || "").toLowerCase() === "super_admin");
            existingSuperAdminCount = saRows.length;
            if (existingSuperAdminCount > 0) {
              existingSuperAdminHints = collectMaskedSuperAdminHints(
                saRows.slice(0, 10).map((u) => ({ email: u.email, data: u }))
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
        existingSuperAdminHints
      };
    } finally {
      await tempPool.end().catch(() => {
      });
    }
  };
  return withHardTimeout(runPgProbe(), timeoutMs + 2500, "PostgreSQL database probe", () => {
    tempPool.end().catch(() => {
    });
  });
}
async function testSqlConnection(input) {
  if (input.provider === "sqlite") {
    const started = Date.now();
    const dbPath = extractSqlitePathFromUrl(input.connectionUrl);
    fs4.mkdirSync(path4.dirname(dbPath), { recursive: true });
    const SQL = await getSqlJsEngine();
    const fileExisted = fs4.existsSync(dbPath);
    const existingBuf = fileExisted ? fs4.readFileSync(dbPath) : void 0;
    const tempDb = existingBuf && existingBuf.length > 0 ? new SQL.Database(existingBuf) : new SQL.Database();
    try {
      tempDb.exec("SELECT 1;");
      tempDb.exec("CREATE TEMP TABLE _sfm_install_probe (id INTEGER);");
      tempDb.exec("DROP TABLE _sfm_install_probe;");
      const tablesRows = sqliteQueryAll(
        tempDb,
        `SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
      );
      const existingTables = Number(tablesRows[0]?.cnt || 0);
      let hasExistingUsers = false;
      let existingSuperAdminCount = 0;
      let existingSuperAdminHints = [];
      try {
        const userRows = sqliteQueryAll(tempDb, `SELECT COUNT(*) AS cnt FROM users`);
        hasExistingUsers = Number(userRows[0]?.cnt || 0) > 0;
        if (hasExistingUsers) {
          const saCountRows = sqliteQueryAll(
            tempDb,
            `SELECT COUNT(*) AS cnt FROM users WHERE lower(coalesce(role, '')) = 'super_admin'`
          );
          existingSuperAdminCount = Number(saCountRows[0]?.cnt || 0);
          if (existingSuperAdminCount > 0) {
            const saRows = sqliteQueryAll(
              tempDb,
              `SELECT email, data FROM users WHERE lower(coalesce(role, '')) = 'super_admin' LIMIT 10`
            );
            existingSuperAdminHints = collectMaskedSuperAdminHints(
              saRows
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
        databaseCreated: !fileExisted
      };
    } finally {
      tempDb.close();
    }
  }
  const isLocal = isLocalDatabaseUrl(input.connectionUrl);
  const initialSsl = resolveSslPreference(input.connectionUrl, input.ssl);
  const candidates = [{ url: input.connectionUrl, ssl: initialSsl }];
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
  const probeTimeoutMs = isLocal ? 5e3 : 18e3;
  let lastError = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    try {
      const res = await probeSqlOnce(input.provider, candidate.url, candidate.ssl, probeTimeoutMs);
      return {
        ok: true,
        ...res,
        effectiveConnectionUrl: candidate.url,
        effectiveSsl: candidate.ssl,
        databaseCreated: false
      };
    } catch (err) {
      lastError = err;
      const code = String(err?.code || "");
      const errno = Number(err?.errno || 0);
      const isMissingLocalDb = isLocal && (input.provider === "mysql" && (code === "ER_BAD_DB_ERROR" || errno === 1049) || input.provider !== "mysql" && code === "3D000");
      if (isMissingLocalDb) {
        const created = await ensureLocalDatabaseExists(input.provider, candidate.url, candidate.ssl).catch(() => false);
        if (created) {
          const res = await probeSqlOnce(input.provider, candidate.url, candidate.ssl, probeTimeoutMs);
          return {
            ok: true,
            ...res,
            effectiveConnectionUrl: candidate.url,
            effectiveSsl: candidate.ssl,
            databaseCreated: true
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
async function queryPrimaryCollectionRows(collectionName, filters = []) {
  const provider = getActiveDbProvider();
  const cfg = getTableConfig(collectionName);
  if (provider === "sqlite") {
    const db = await getSqliteDb();
    if (!db) throw new Error("SQLite database is not configured.");
    const whereClauses2 = [];
    const params2 = [];
    for (const filter of filters) {
      const field = validateFieldName(filter.field);
      const colMeta = field === "__name__" || field === "id" ? { col: "id", type: "text" } : cfg.columns[field];
      const jsonPath = `$.${field}`;
      if (filter.op === "==" && filter.value === null) {
        if (colMeta) {
          whereClauses2.push(`${colMeta.col} IS NULL`);
        } else {
          params2.push(jsonPath);
          whereClauses2.push(`json_extract(data, ?) IS NULL`);
        }
        continue;
      }
      if (filter.op === "!=" && filter.value === null) {
        if (colMeta) {
          whereClauses2.push(`${colMeta.col} IS NOT NULL`);
        } else {
          params2.push(jsonPath);
          whereClauses2.push(`json_extract(data, ?) IS NOT NULL`);
        }
        continue;
      }
      const opSql = filter.op === "==" ? "=" : filter.op === "!=" ? "<>" : filter.op === "<" ? "<" : filter.op === "<=" ? "<=" : filter.op === ">" ? ">" : filter.op === ">=" ? ">=" : filter.op === "in" ? "IN" : null;
      if (!opSql) throw new Error(`Unsupported operator: ${filter.op}`);
      if (filter.op === "in") {
        const arr = Array.isArray(filter.value) ? filter.value.map(String) : [];
        if (arr.length === 0) return [];
        const placeholders = arr.map(() => "?").join(", ");
        if (colMeta) {
          params2.push(...arr, jsonPath, ...arr);
          whereClauses2.push(
            `(CAST(${colMeta.col} AS TEXT) IN (${placeholders}) OR (${colMeta.col} IS NULL AND CAST(json_extract(data, ?) AS TEXT) IN (${placeholders})))`
          );
        } else {
          params2.push(jsonPath, ...arr);
          whereClauses2.push(`CAST(json_extract(data, ?) AS TEXT) IN (${placeholders})`);
        }
        continue;
      }
      if (colMeta) {
        if (collectionName === "users" && field === "email" && (filter.op === "==" || filter.op === "!=")) {
          params2.push(jsonPath, String(filter.value ?? "").trim().toLowerCase());
          whereClauses2.push(
            `LOWER(COALESCE(NULLIF(TRIM(${colMeta.col}), ''), json_extract(data, ?), '')) ${opSql} ?`
          );
        } else {
          const coerced = coerceColumnValue(filter.value, colMeta.type, "sqlite");
          params2.push(coerced, jsonPath, coerced);
          whereClauses2.push(
            `(${colMeta.col} ${opSql} ? OR (${colMeta.col} IS NULL AND json_extract(data, ?) ${opSql} ?))`
          );
        }
      } else if (typeof filter.value === "number") {
        params2.push(jsonPath, filter.value);
        whereClauses2.push(`CAST(json_extract(data, ?) AS REAL) ${opSql} ?`);
      } else if (typeof filter.value === "boolean") {
        params2.push(jsonPath, filter.value ? 1 : 0);
        whereClauses2.push(`json_extract(data, ?) ${opSql} ?`);
      } else {
        params2.push(jsonPath, String(filter.value ?? ""));
        whereClauses2.push(`CAST(json_extract(data, ?) AS TEXT) ${opSql} ?`);
      }
    }
    const sql2 = `SELECT * FROM ${cfg.table}${whereClauses2.length ? ` WHERE ${whereClauses2.join(" AND ")}` : ""}`;
    const rows = sqliteQueryAll(db, sql2, params2);
    return rows.map((row) => ({
      id: String(row.id),
      data: hydrateRowDataFromSqlRecord(collectionName, row)
    }));
  }
  if (provider === "mysql") {
    const pool2 = getMysqlPool();
    if (!pool2) throw new Error("MySQL database is not configured.");
    const whereClauses2 = [];
    const params2 = [];
    for (const filter of filters) {
      const field = validateFieldName(filter.field);
      const colMeta = field === "__name__" || field === "id" ? { col: "id", type: "text" } : cfg.columns[field];
      const jsonPath = `$.${field}`;
      if (filter.op === "==" && filter.value === null) {
        if (colMeta) {
          params2.push(jsonPath);
          whereClauses2.push(`(${colMeta.col} IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IS NULL)`);
        } else {
          params2.push(jsonPath);
          whereClauses2.push(`JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IS NULL`);
        }
        continue;
      }
      if (filter.op === "!=" && filter.value === null) {
        if (colMeta) {
          params2.push(jsonPath);
          whereClauses2.push(`(${colMeta.col} IS NOT NULL OR JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IS NOT NULL)`);
        } else {
          params2.push(jsonPath);
          whereClauses2.push(`JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IS NOT NULL`);
        }
        continue;
      }
      const opSql = filter.op === "==" ? "=" : filter.op === "!=" ? "<>" : filter.op === "<" ? "<" : filter.op === "<=" ? "<=" : filter.op === ">" ? ">" : filter.op === ">=" ? ">=" : filter.op === "in" ? "IN" : null;
      if (!opSql) throw new Error(`Unsupported operator: ${filter.op}`);
      if (filter.op === "in") {
        const arr = Array.isArray(filter.value) ? filter.value.map(String) : [];
        if (arr.length === 0) return [];
        const placeholders = arr.map(() => "?").join(", ");
        if (colMeta) {
          params2.push(...arr, jsonPath, ...arr);
          whereClauses2.push(
            `(${colMeta.col} IN (${placeholders}) OR (${colMeta.col} IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IN (${placeholders})))`
          );
        } else {
          params2.push(jsonPath, ...arr);
          whereClauses2.push(`JSON_UNQUOTE(JSON_EXTRACT(data, ?)) IN (${placeholders})`);
        }
        continue;
      }
      if (colMeta) {
        if (collectionName === "users" && field === "email" && (filter.op === "==" || filter.op === "!=")) {
          params2.push(jsonPath, String(filter.value ?? "").trim().toLowerCase());
          whereClauses2.push(
            `LOWER(COALESCE(NULLIF(TRIM(${colMeta.col}), ''), JSON_UNQUOTE(JSON_EXTRACT(data, ?)), '')) ${opSql} ?`
          );
        } else {
          const coerced = coerceColumnValue(filter.value, colMeta.type, "mysql");
          params2.push(coerced, jsonPath, coerced);
          whereClauses2.push(
            `(${colMeta.col} ${opSql} ? OR (${colMeta.col} IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(data, ?)) ${opSql} ?))`
          );
        }
      } else if (typeof filter.value === "number") {
        params2.push(jsonPath, filter.value);
        whereClauses2.push(`CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(data, ?)), '') AS DECIMAL(18,4)) ${opSql} ?`);
      } else if (typeof filter.value === "boolean") {
        params2.push(jsonPath, filter.value ? "true" : "false");
        whereClauses2.push(`LOWER(JSON_UNQUOTE(JSON_EXTRACT(data, ?))) ${opSql} ?`);
      } else {
        params2.push(jsonPath, String(filter.value ?? ""));
        whereClauses2.push(`JSON_UNQUOTE(JSON_EXTRACT(data, ?)) ${opSql} ?`);
      }
    }
    const sql2 = `SELECT * FROM ${cfg.table}${whereClauses2.length ? ` WHERE ${whereClauses2.join(" AND ")}` : ""}`;
    const [rows] = await pool2.query(sql2, params2);
    return rows.map((row) => ({
      id: String(row.id),
      data: hydrateRowDataFromSqlRecord(collectionName, row)
    }));
  }
  const pool = getPgPool();
  if (!pool) throw new Error("SQL database is not configured.");
  const whereClauses = [];
  const params = [];
  for (const filter of filters) {
    const field = validateFieldName(filter.field);
    const colMeta = field === "__name__" || field === "id" ? { col: "id", type: "text" } : cfg.columns[field];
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
    const opSql = filter.op === "==" ? "=" : filter.op === "!=" ? "<>" : filter.op === "<" ? "<" : filter.op === "<=" ? "<=" : filter.op === ">" ? ">" : filter.op === ">=" ? ">=" : filter.op === "in" ? "ANY" : null;
    if (!opSql) throw new Error(`Unsupported operator: ${filter.op}`);
    if (filter.op === "in") {
      const arr = Array.isArray(filter.value) ? filter.value.map(String) : [];
      if (arr.length === 0) return [];
      if (colMeta) {
        params.push(arr, field);
        whereClauses.push(
          `(${colMeta.col}::text = ANY($${params.length - 1}::text[]) OR (${colMeta.col} IS NULL AND data->>$${params.length} = ANY($${params.length - 1}::text[])))`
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
          `LOWER(COALESCE(NULLIF(TRIM(${colMeta.col}), ''), data->>'email', '')) ${opSql} $${params.length}`
        );
      } else {
        const coerced = coerceColumnValue(filter.value, colMeta.type, "pg");
        if (colMeta.type === "int" || colMeta.type === "numeric") {
          params.push(coerced, field);
          const colIdx = params.length - 1;
          const fieldIdx = params.length;
          whereClauses.push(
            `(${colMeta.col} ${opSql} $${colIdx} OR (${colMeta.col} IS NULL AND CASE WHEN COALESCE(data->>$${fieldIdx}, '') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (data->>$${fieldIdx})::numeric ${opSql} $${colIdx} ELSE FALSE END))`
          );
        } else if (colMeta.type === "bool") {
          params.push(coerced, field);
          const colIdx = params.length - 1;
          const fieldIdx = params.length;
          whereClauses.push(
            `(${colMeta.col} ${opSql} $${colIdx} OR (${colMeta.col} IS NULL AND LOWER(COALESCE(data->>$${fieldIdx}, '')) IN ('true', 't', '1', 'false', 'f', '0') AND (data->>$${fieldIdx})::boolean ${opSql} $${colIdx}))`
          );
        } else {
          params.push(coerced, field);
          const colIdx = params.length - 1;
          const fieldIdx = params.length;
          whereClauses.push(
            `(${colMeta.col} ${opSql} $${colIdx} OR (${colMeta.col} IS NULL AND (data->>$${fieldIdx}) ${opSql} $${colIdx}::text))`
          );
        }
      }
    } else {
      params.push(field);
      const fieldIdx = params.length;
      if (typeof filter.value === "number") {
        params.push(filter.value);
        whereClauses.push(
          `(CASE WHEN COALESCE(data->>$${fieldIdx}, '') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (data->>$${fieldIdx})::numeric ${opSql} $${params.length} ELSE FALSE END)`
        );
      } else if (typeof filter.value === "boolean") {
        params.push(filter.value);
        whereClauses.push(
          `(LOWER(COALESCE(data->>$${fieldIdx}, '')) IN ('true', 't', '1', 'false', 'f', '0') AND (data->>$${fieldIdx})::boolean ${opSql} $${params.length})`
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
    data: hydrateRowDataFromSqlRecord(collectionName, row)
  }));
}
function normalizeCompareFieldValue(v) {
  if (v && typeof v === "object" && "__type" in v) {
    const obj = v;
    if (typeof obj.ms === "number") return obj.ms;
    if (typeof obj.iso === "string") {
      const parsed = Date.parse(obj.iso);
      return Number.isFinite(parsed) ? parsed : obj.iso;
    }
    if (typeof obj.seconds === "number") return obj.seconds * 1e3;
  }
  return v;
}
function matchesQueryFilters(docData, docId, filters) {
  for (const filter of filters) {
    const rawLeft = filter.field === "__name__" || filter.field === "id" ? docId : docData[filter.field];
    if (filter.op === "==" && filter.value === null) {
      if (rawLeft !== null && rawLeft !== void 0) return false;
      continue;
    }
    if (filter.op === "!=" && filter.value === null) {
      if (rawLeft === null || rawLeft === void 0) return false;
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
async function getPendingItemsForCollection(collectionName) {
  const inFlight = global._inFlightOutboxByCollection?.get(collectionName) || [];
  const queued = await getMirrorOutboxForCollection(collectionName);
  if (!inFlight.length) return queued;
  if (!queued.length) return inFlight;
  return [...inFlight, ...queued].sort((a, b) => a.seq - b.seq);
}
async function overlayOutboxOnRows(collectionName, rows, filters) {
  const pending = await getPendingItemsForCollection(collectionName);
  if (!pending.length) return rows;
  const byId = /* @__PURE__ */ new Map();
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
  const out = [];
  for (const [id, data] of byId.entries()) {
    if (matchesQueryFilters(data, id, filters)) {
      out.push({ id, data });
    }
  }
  return out;
}
async function queryCollectionRows(collectionName, filters = []) {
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
async function getPrimaryDocumentRow(collectionName, docId) {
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
      data: hydrateRowDataFromSqlRecord(collectionName, list[0])
    };
  }
  if (provider === "mysql") {
    const pool2 = getMysqlPool();
    if (!pool2) throw new Error("MySQL database is not configured.");
    const [rows] = await pool2.query(`SELECT * FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
    const list = rows;
    if (!list.length) {
      return { id: docId, exists: false, data: null };
    }
    return {
      id: String(list[0].id),
      exists: true,
      data: hydrateRowDataFromSqlRecord(collectionName, list[0])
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
    data: hydrateRowDataFromSqlRecord(collectionName, res.rows[0])
  };
}
async function getDocumentRow(collectionName, docId) {
  await ensureNeonSchema();
  if (!isSqlMode()) {
    return mirrorGetDocumentRow(collectionName, docId);
  }
  const pending = await getPendingItemsForCollection(collectionName);
  if (pending.length > 0) {
    let latestForDoc = null;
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
async function countPrimaryCollectionRows(collectionName) {
  const provider = getActiveDbProvider();
  const cfg = getTableConfig(collectionName);
  if (provider === "sqlite") {
    const db = await getSqliteDb();
    if (!db) throw new Error("SQLite database is not configured.");
    const rows = sqliteQueryAll(db, `SELECT COUNT(*) AS cnt FROM ${cfg.table}`);
    return Number(rows[0]?.cnt || 0);
  }
  if (provider === "mysql") {
    const pool2 = getMysqlPool();
    if (!pool2) throw new Error("MySQL database is not configured.");
    const [rows] = await pool2.query(`SELECT COUNT(*) AS cnt FROM ${cfg.table}`);
    return Number(rows[0]?.cnt || 0);
  }
  const pool = getPgPool();
  if (!pool) throw new Error("SQL database is not configured.");
  const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM ${cfg.table}`);
  return Number(res.rows[0]?.cnt || 0);
}
async function countCollectionRows(collectionName) {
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
async function runPrimarySqlTransaction(fn) {
  const provider = getActiveDbProvider();
  const mirrorOps = [];
  if (provider === "sqlite") {
    const runTask = async () => {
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
        }
        throw err;
      }
    };
    const next = sqliteTxQueue.then(runTask, runTask);
    sqliteTxQueue = next.catch(() => void 0);
    return next;
  }
  if (provider === "mysql") {
    const pool2 = getMysqlPool();
    if (!pool2) throw new Error("MySQL database is not configured.");
    const conn = await pool2.getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn({ dialect: "mysql", mysqlConn: conn, mirrorOps });
      await conn.commit();
      return { result, mirrorOps };
    } catch (err) {
      await conn.rollback().catch(() => {
      });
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
    await client.query("ROLLBACK").catch(() => {
    });
    throw err;
  } finally {
    client.release();
  }
}
async function runInSqlTransaction(fn) {
  await ensureNeonSchema();
  const executeMirrorFailoverTx = () => runInMirrorTransaction(async (mirrorDb, queueOp) => {
    const ops = [];
    const res = await fn({
      dialect: "sqlite",
      sqliteDb: mirrorDb,
      mirrorOps: ops,
      isMirrorFailover: true
    });
    for (const op of ops) {
      queueOp(op);
    }
    return res;
  }, { queueOutbox: true });
  if (!isSqlMode() || global._primaryFailoverActive) {
    return executeMirrorFailoverTx();
  }
  try {
    const { result, mirrorOps } = await runPrimarySqlTransaction(fn);
    if (mirrorOps.length > 0) {
      await applyMirrorOps(mirrorOps, { queueOutbox: false }).catch((mirrorErr) => {
        console.error("Failed to replicate primary transaction into SQLite backup:", mirrorErr);
      });
      await setMirrorStates({
        last_primary_ok_at: (/* @__PURE__ */ new Date()).toISOString(),
        last_sync_at: (/* @__PURE__ */ new Date()).toISOString()
      }).catch(() => {
      });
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
async function upsertDocumentWithTx(tx, collectionName, docId, rawPayload, mode) {
  if (tx.isMirrorFailover && tx.sqliteDb) {
    const finalData2 = upsertRowIntoSqliteDb(tx.sqliteDb, collectionName, docId, rawPayload, mode);
    tx.mirrorOps?.push({ op: "upsert", collectionName, docId, data: finalData2 });
    return finalData2;
  }
  const cfg = getTableConfig(collectionName);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const resolved = resolveServerPayload(rawPayload, nowIso);
  let finalData;
  if (mode === "merge" || mode === "update") {
    let prev = null;
    if (tx.dialect === "sqlite") {
      const list = sqliteQueryAll(tx.sqliteDb, `SELECT data FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
      if (mode === "update" && !list.length) {
        throw new Error(`Document ${collectionName}/${docId} not found.`);
      }
      prev = list.length ? parseStoredData(list[0].data) : {};
    } else if (tx.dialect === "mysql") {
      const [rows] = await tx.mysqlConn.query(`SELECT data FROM ${cfg.table} WHERE id = ? LIMIT 1`, [docId]);
      const list = rows;
      if (mode === "update" && !list.length) {
        throw new Error(`Document ${collectionName}/${docId} not found.`);
      }
      prev = list.length ? parseStoredData(list[0].data) : {};
    } else {
      const existingRes = await tx.pgClient.query(`SELECT data FROM ${cfg.table} WHERE id = $1 LIMIT 1`, [docId]);
      if (mode === "update" && !existingRes.rows.length) {
        throw new Error(`Document ${collectionName}/${docId} not found.`);
      }
      prev = existingRes.rows.length ? parseStoredData(existingRes.rows[0].data) : {};
    }
    finalData = { ...prev, ...resolved };
  } else {
    finalData = { ...resolved };
  }
  const colNames = ["id", "data"];
  const values = [docId, JSON.stringify(finalData)];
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
    const updateAssignments = colNames.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`).join(", ");
    const sql = `INSERT INTO ${cfg.table} (${colNames.join(", ")}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updateAssignments}`;
    sqliteRun(tx.sqliteDb, sql, values);
  } else if (tx.dialect === "mysql") {
    const placeholders = colNames.map(() => "?").join(", ");
    const updateAssignments = colNames.filter((c) => c !== "id").map((c) => `${c} = VALUES(${c})`).join(", ");
    const sql = `INSERT INTO ${cfg.table} (${colNames.join(", ")}) VALUES (${placeholders}) ON DUPLICATE KEY UPDATE ${updateAssignments}`;
    await tx.mysqlConn.query(sql, values);
  } else {
    const placeholders = colNames.map((_, idx) => `$${idx + 1}`).join(", ");
    const updateAssignments = colNames.filter((c) => c !== "id").map((c) => `${c} = EXCLUDED.${c}`).join(", ");
    const sql = `INSERT INTO ${cfg.table} (${colNames.join(", ")}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updateAssignments}`;
    await tx.pgClient.query(sql, values);
  }
  tx.mirrorOps?.push({ op: "upsert", collectionName, docId, data: finalData });
  return finalData;
}
async function deleteDocumentWithTx(tx, collectionName, docId) {
  if (tx.isMirrorFailover && tx.sqliteDb) {
    deleteRowFromSqliteDb(tx.sqliteDb, collectionName, docId);
    tx.mirrorOps?.push({ op: "delete", collectionName, docId });
    return;
  }
  const cfg = getTableConfig(collectionName);
  if (tx.dialect === "sqlite") {
    sqliteRun(tx.sqliteDb, `DELETE FROM ${cfg.table} WHERE id = ?`, [docId]);
  } else if (tx.dialect === "mysql") {
    await tx.mysqlConn.query(`DELETE FROM ${cfg.table} WHERE id = ?`, [docId]);
  } else {
    await tx.pgClient.query(`DELETE FROM ${cfg.table} WHERE id = $1`, [docId]);
  }
  tx.mirrorOps?.push({ op: "delete", collectionName, docId });
}
async function deleteCollectionRowsWithTx(tx, collectionName, preserveIds = []) {
  if (tx.isMirrorFailover && tx.sqliteDb) {
    deleteCollectionFromSqliteDb(tx.sqliteDb, collectionName, preserveIds);
    tx.mirrorOps?.push({ op: "delete_collection", collectionName, preserveIds });
    return;
  }
  const cfg = getTableConfig(collectionName);
  if (tx.dialect === "sqlite") {
    if (preserveIds.length > 0) {
      const placeholders = preserveIds.map(() => "?").join(", ");
      sqliteRun(tx.sqliteDb, `DELETE FROM ${cfg.table} WHERE id NOT IN (${placeholders})`, preserveIds);
    } else {
      sqliteRun(tx.sqliteDb, `DELETE FROM ${cfg.table}`);
    }
    tx.mirrorOps?.push({ op: "delete_collection", collectionName, preserveIds });
    return;
  }
  if (tx.dialect === "mysql") {
    if (preserveIds.length > 0) {
      const placeholders = preserveIds.map(() => "?").join(", ");
      await tx.mysqlConn.query(`DELETE FROM ${cfg.table} WHERE id NOT IN (${placeholders})`, preserveIds);
    } else {
      await tx.mysqlConn.query(`DELETE FROM ${cfg.table}`);
    }
    tx.mirrorOps?.push({ op: "delete_collection", collectionName, preserveIds });
    return;
  }
  if (preserveIds.length > 0) {
    await tx.pgClient.query(`DELETE FROM ${cfg.table} WHERE id <> ALL($1::text[])`, [preserveIds]);
  } else {
    await tx.pgClient.query(`DELETE FROM ${cfg.table}`);
  }
  tx.mirrorOps?.push({ op: "delete_collection", collectionName, preserveIds });
}
async function upsertBatchDirectWithTx(tx, collectionName, items) {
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
      const finalData = upsertRowIntoSqliteDb(tx.sqliteDb, collectionName, item.docId, item.data, "set");
      tx.mirrorOps?.push({ op: "upsert", collectionName, docId: item.docId, data: finalData });
    }
    return;
  }
  const cfg = getTableConfig(collectionName);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const columnKeys = Object.entries(cfg.columns);
  const allColNames = ["id", "data", ...columnKeys.map(([, meta]) => meta.col)];
  const updateAssignmentsPg = allColNames.filter((c) => c !== "id").map((c) => `${c} = EXCLUDED.${c}`).join(", ");
  const updateAssignmentsMysql = allColNames.filter((c) => c !== "id").map((c) => `${c} = VALUES(${c})`).join(", ");
  const chunkSize = 400;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const values = [];
    const tupleSqls = [];
    let paramIdx = 1;
    for (const item of chunk) {
      const resolved = resolveServerPayload(item.data, nowIso);
      const rowVals = [item.docId, JSON.stringify(resolved)];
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
      await tx.pgClient.query(sql, values);
    } else {
      const sql = `INSERT INTO ${cfg.table} (${allColNames.join(", ")}) VALUES ${tupleSqls.join(", ")} ON DUPLICATE KEY UPDATE ${updateAssignmentsMysql}`;
      await tx.mysqlConn.query(sql, values);
    }
  }
}
async function applyOutboxItemsToPrimary(outbox) {
  const touched = /* @__PURE__ */ new Set();
  if (!outbox.length) return touched;
  await runPrimarySqlTransaction(async (tx) => {
    let pendingUpsertsByCol = /* @__PURE__ */ new Map();
    const flushPendingUpserts = async () => {
      for (const [colName, batchItems] of pendingUpsertsByCol.entries()) {
        if (batchItems.length > 0) {
          await upsertBatchDirectWithTx(tx, colName, batchItems);
          touched.add(colName);
        }
      }
      pendingUpsertsByCol = /* @__PURE__ */ new Map();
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
async function flushBackgroundPrimaryQueue() {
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
        const byCol = /* @__PURE__ */ new Map();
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
          global._inFlightOutboxByCollection = void 0;
        }
      }
      if (totalProcessed > 0) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        await setMirrorStates({
          last_primary_ok_at: nowIso,
          last_push_at: nowIso,
          last_sync_at: nowIso,
          last_primary_error: ""
        }).catch(() => {
        });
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
    global._bgFlushPromise = void 0;
  });
  return global._bgFlushPromise;
}
function scheduleBackgroundPrimaryFlush() {
  if (!isSqlMode() || getActiveDbProvider() === "sqlite") return;
  setImmediate(() => {
    flushBackgroundPrimaryQueue().catch(() => {
    });
  });
}
async function runFastSqlWriteBatch(operations) {
  const provider = getActiveDbProvider();
  await getSqliteMirrorDb();
  if (provider === "sqlite") {
    const results2 = [];
    const touched2 = /* @__PURE__ */ new Set();
    await runInSqlTransaction(async (tx) => {
      for (const item of operations) {
        touched2.add(item.collectionName);
        if (item.op === "delete") {
          await deleteDocumentWithTx(tx, item.collectionName, item.docId);
          results2.push({ docId: item.docId, data: null });
        } else {
          const mode = item.op === "create" ? "set" : item.op;
          const saved = await upsertDocumentWithTx(tx, item.collectionName, item.docId, item.data || {}, mode);
          results2.push({ docId: item.docId, data: saved });
        }
      }
    });
    return { results: results2, touchedCollections: [...touched2] };
  }
  const missingUpdateSeedMap = /* @__PURE__ */ new Map();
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
  const results = [];
  const touched = /* @__PURE__ */ new Set();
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
          results.push({ docId: item.docId, data: finalData });
        }
      }
    },
    { queueOutbox: shouldQueueOutbox }
  );
  if (shouldQueueOutbox) {
    scheduleBackgroundPrimaryFlush();
  }
  return { results, touchedCollections: [...touched] };
}
function runWithSyncLock(fn) {
  const prev = global._syncLockPromise || Promise.resolve();
  const next = prev.then(fn, fn);
  global._syncLockPromise = next.catch(() => void 0);
  return next;
}
async function getPrimarySnapshot(options = {}) {
  const skipBootstrap = Boolean(options.skipBootstrap);
  const colNames = Object.keys(COLLECTION_TABLE_MAP);
  const snapshot = {};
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
        const filtered = skipBootstrap && colName === "systemSettings" ? rows.filter((r) => r.id !== "bootstrap") : rows;
        snapshot[colName] = filtered;
        doneCols += 1;
        totalRecords += filtered.length;
        options.onProgress?.({
          colName,
          doneCols,
          totalCols: colNames.length,
          colRecords: filtered.length,
          totalRecords
        });
      }
    })
  );
  return snapshot;
}
async function previewPrimaryAndMirrorSync(options = {}) {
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
      hasDifferences: false
    };
  }
  try {
    await ensurePrimarySchemaOnly();
    const shouldEmit = Boolean(options.emitProgress);
    const primarySnapshot = options.primarySnapshot || await getPrimarySnapshot({
      onProgress: shouldEmit ? ({ colName, doneCols, totalCols, totalRecords }) => {
        const pct = Math.min(78, 12 + Math.round(doneCols / Math.max(1, totalCols) * 66));
        emitSyncProgress({
          active: true,
          kind: "sync",
          phase: "scan_primary",
          stage: `Inspecting ${primaryDisplay.label} (${colName})...`,
          percent: pct,
          processed: doneCols,
          total: totalCols,
          detail: `${totalRecords.toLocaleString()} actual records found`,
          targets: [primaryDisplay.label, "Local SQLite"]
        });
      } : void 0
    });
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
        targets: [primaryDisplay.label, "Local SQLite"]
      });
    }
    const preview = await previewBidirectionalSnapshot(primarySnapshot, { skipBootstrap: false });
    return {
      available: true,
      primaryLabel: primaryDisplay.label,
      backupLabel: "Local SQLite Backup",
      primarySnapshot,
      ...preview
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
      error: err instanceof Error ? err.message : String(err || "Primary database unavailable.")
    };
  }
}
async function previewExternalAgainstActiveLocal(externalSnapshot, options = {}) {
  const cfg = loadRuntimeInstallConfig();
  const primaryDisplay = getPrimaryDbDisplayInfo(cfg);
  await getSqliteMirrorDb();
  if (isSqlMode() && !global._primaryFailoverActive && cfg.provider !== "sqlite") {
    try {
      await ensurePrimarySchemaOnly();
      const rawPrimary = options.primarySnapshot || await getPrimarySnapshot({ skipBootstrap: true });
      const cleanPrimary = {};
      for (const [colName, rows] of Object.entries(rawPrimary)) {
        cleanPrimary[colName] = colName === "systemSettings" ? rows.filter((r) => r.id !== "bootstrap") : rows;
      }
      const preview2 = await previewBidirectionalSnapshot(externalSnapshot, {
        skipBootstrap: true,
        mirrorOverrideSnapshot: cleanPrimary
      });
      return { localLabel: primaryDisplay.label, ...preview2 };
    } catch {
    }
  }
  const preview = await previewBidirectionalSnapshot(externalSnapshot, { skipBootstrap: true });
  return { localLabel: "Local SQLite Backup", ...preview };
}
async function executeApprovedPrimaryMirrorSync(options) {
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
        pulledDeletes: 0
      };
    }
    let pushedOutboxOps = 0;
    let pushedToPrimaryCount = 0;
    let pulledUpserts = 0;
    const touchedCollections = /* @__PURE__ */ new Set();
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
        targets: [primaryLabel, "Local SQLite"]
      });
      const primarySnapshot = await getPrimarySnapshot();
      const applyRes = await applyApprovedSnapshotSync(primarySnapshot, {
        syncExternalToMirror: options.syncPrimaryToMirror !== false,
        syncMirrorToExternal: options.syncMirrorToPrimary !== false,
        resolutions: options.resolutions || {},
        skipBootstrap: false,
        forceAllExternalToMirror: Boolean(options.forceAllPrimaryToMirror),
        forceAllMirrorToExternal: Boolean(options.forceAllMirrorToPrimary)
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
          targets: ["Local SQLite"]
        });
      }
      if (applyRes.toPushToExternal.length > 0) {
        const totalToPush = applyRes.toPushToExternal.length;
        let pushedSoFar = 0;
        for (let i = 0; i < totalToPush; i += 600) {
          const chunk = applyRes.toPushToExternal.slice(i, i + 600);
          const grouped = /* @__PURE__ */ new Map();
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
          const pct = Math.min(99, basePct + Math.round(totalDone / Math.max(1, totalWork) * spanPct));
          emitSyncProgress({
            active: true,
            kind: "sync",
            phase: "primary_push",
            stage: `Saving records to ${primaryLabel} (${pushedSoFar.toLocaleString()}/${totalToPush.toLocaleString()})...`,
            percent: pct,
            processed: totalDone,
            total: Math.max(1, totalWork),
            detail: `${totalDone.toLocaleString()} / ${totalWork.toLocaleString()} records saved`,
            targets: [primaryLabel, ...pulledUpserts > 0 ? ["Local SQLite"] : []]
          });
        }
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      await setMirrorStates({
        last_pull_at: nowIso,
        last_sync_at: nowIso,
        last_primary_ok_at: nowIso,
        last_primary_error: "",
        ...pushedOutboxOps > 0 || pushedToPrimaryCount > 0 ? { last_push_at: nowIso } : {},
        pending_only_primary: "0",
        pending_only_mirror: "0",
        pending_conflicts: "0"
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
        pulledDeletes: 0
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
        error: msg
      };
    }
  });
}
async function executeApprovedExternalIntoSqlDatabases(externalSnapshot, options = {}) {
  return runWithSyncLock(async () => {
    await getSqliteMirrorDb();
    const cfg = loadRuntimeInstallConfig();
    const primaryDisplay = getPrimaryDbDisplayInfo(cfg);
    const hasRemotePrimary = isSqlMode() && cfg.provider !== "sqlite" && !global._primaryFailoverActive;
    const writeToPrimary = options.writeToPrimary !== void 0 ? Boolean(options.writeToPrimary) : hasRemotePrimary;
    const writeToSqlite = options.writeToSqlite !== void 0 ? Boolean(options.writeToSqlite) : true;
    const syncExternalToLocal = options.syncExternalToLocal !== false && (writeToPrimary || writeToSqlite);
    const syncLocalToExternal = options.syncLocalToExternal !== false;
    const forceAllExternalToTargets = Boolean(options.forceAllExternalToTargets);
    const forceAllLocalToExternal = Boolean(options.forceAllLocalToExternal);
    const resolutions = options.resolutions || {};
    const sourceMode = options.localSourceForExternalPush === "sqlite" ? "sqlite" : hasRemotePrimary ? "primary" : "sqlite";
    const activePrimarySnapshot = hasRemotePrimary ? await getPrimarySnapshot({ skipBootstrap: true }) : null;
    const mirrorMapAll = await mirrorGetAllCollections();
    const compareBaseSnapshot = sourceMode === "primary" && activePrimarySnapshot ? activePrimarySnapshot : mirrorMapAll;
    const preview = await previewBidirectionalSnapshot(externalSnapshot, {
      skipBootstrap: true,
      mirrorOverrideSnapshot: compareBaseSnapshot
    });
    const primaryMapByCol = /* @__PURE__ */ new Map();
    const sqliteMapByCol = /* @__PURE__ */ new Map();
    for (const colName of Object.keys(COLLECTION_TABLE_MAP)) {
      const pMap = /* @__PURE__ */ new Map();
      for (const r of activePrimarySnapshot?.[colName] || []) {
        if (colName === "systemSettings" && r.id === "bootstrap") continue;
        pMap.set(r.id, r.data || {});
      }
      primaryMapByCol.set(colName, pMap);
      const sMap = /* @__PURE__ */ new Map();
      for (const r of mirrorMapAll[colName] || []) {
        if (colName === "systemSettings" && r.id === "bootstrap") continue;
        sMap.set(r.id, r.data || {});
      }
      sqliteMapByCol.set(colName, sMap);
    }
    const diffOpsToWritePrimary = [];
    const diffOpsToWriteSqlite = [];
    const toPushToExternal = [];
    const touchedSet = /* @__PURE__ */ new Set();
    for (const colName of Object.keys(COLLECTION_TABLE_MAP)) {
      const extRows = Array.isArray(externalSnapshot[colName]) ? externalSnapshot[colName] : [];
      const extMap = /* @__PURE__ */ new Map();
      for (const r of extRows) {
        if (!r || !r.id) continue;
        if (colName === "systemSettings" && String(r.id) === "bootstrap") continue;
        extMap.set(String(r.id), r.data && typeof r.data === "object" ? r.data : {});
      }
      const pMap = primaryMapByCol.get(colName) || /* @__PURE__ */ new Map();
      const sMap = sqliteMapByCol.get(colName) || /* @__PURE__ */ new Map();
      const compareMap = sourceMode === "primary" && hasRemotePrimary ? pMap : sMap;
      const conflictSet = new Set(
        preview.conflicts.filter((c) => c.collectionName === colName).map((c) => c.docId)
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
            choice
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
    const conflictCounted = /* @__PURE__ */ new Set();
    const targetLabels = [];
    if (writeToPrimary && hasRemotePrimary && diffOpsToWritePrimary.length > 0) targetLabels.push(primaryDisplay.label);
    if (writeToSqlite && diffOpsToWriteSqlite.length > 0) targetLabels.push("Local SQLite");
    if (writeToPrimary && hasRemotePrimary && diffOpsToWritePrimary.length > 0) {
      await ensurePrimarySchemaOnly();
      const totalPrimary = diffOpsToWritePrimary.length;
      let donePrimary = 0;
      for (let i = 0; i < totalPrimary; i += 600) {
        const chunk = diffOpsToWritePrimary.slice(i, i + 600);
        const grouped = /* @__PURE__ */ new Map();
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
        const pct = Math.min(78, 18 + Math.round(totalDoneWork / Math.max(1, totalWriteWork) * 60));
        emitSyncProgress({
          active: true,
          kind: "sync",
          phase: "target_primary_save",
          stage: `Saving to ${primaryDisplay.label} (${donePrimary.toLocaleString()}/${totalPrimary.toLocaleString()})...`,
          percent: pct,
          processed: totalDoneWork,
          total: Math.max(1, totalWriteWork),
          detail: `${totalDoneWork.toLocaleString()} / ${totalWriteWork.toLocaleString()} records saved`,
          targets: [primaryDisplay.label]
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
          { queueOutbox: false }
        );
        doneSqlite += chunk.length;
        totalDoneWork += chunk.length;
        const pct = Math.min(82, 18 + Math.round(totalDoneWork / Math.max(1, totalWriteWork) * 64));
        emitSyncProgress({
          active: true,
          kind: "sync",
          phase: "target_sqlite_save",
          stage: `Saving to Local SQLite Backup (${doneSqlite.toLocaleString()}/${totalSqlite.toLocaleString()})...`,
          percent: pct,
          processed: totalDoneWork,
          total: Math.max(1, totalWriteWork),
          detail: `${totalDoneWork.toLocaleString()} / ${totalWriteWork.toLocaleString()} records saved`,
          targets: ["Local SQLite"]
        });
      }
    }
    const copiedToLocalCount = Math.max(copiedToPrimaryCount, copiedToSqliteCount);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await setMirrorStates({
      last_pull_at: nowIso,
      last_sync_at: nowIso,
      last_primary_ok_at: nowIso,
      last_primary_error: "",
      ...toPushToExternal.length > 0 || copiedToPrimaryCount > 0 ? { last_push_at: nowIso } : {}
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
      touchedCollections: [...touchedSet]
    };
  });
}
async function syncPrimaryAndMirror(options = {}) {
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
        pulledDeletes: 0
      };
    }
    let pushedOutboxOps = 0;
    let pushedToPrimaryCount = 0;
    let pulledUpserts = 0;
    const pulledDeletes = 0;
    const touchedCollections = /* @__PURE__ */ new Set();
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
      if (await getMirrorOutboxCount() === 0) {
        const primarySnapshot = await getPrimarySnapshot();
        const preview = await previewBidirectionalSnapshot(primarySnapshot, { skipBootstrap: false });
        const explicitBulkSync = options.reason === "manual" || options.reason === "restore";
        const cleanInstallMirror = options.reason === "install" && preview.onlyInMirrorCount === 0 && preview.conflictCount === 0;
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
              const grouped = /* @__PURE__ */ new Map();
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
          const nowIso = (/* @__PURE__ */ new Date()).toISOString();
          await setMirrorStates({
            last_pull_at: nowIso,
            last_sync_at: nowIso,
            last_primary_ok_at: nowIso,
            last_primary_error: "",
            ...pushedOutboxOps > 0 || pushedToPrimaryCount > 0 ? { last_push_at: nowIso } : {},
            pending_only_primary: "0",
            pending_only_mirror: "0",
            pending_conflicts: "0"
          });
        } else {
          let remainingOnlyPrimary = preview.onlyInExternalCount;
          if (options.reason === "install" && preview.onlyInExternalCount > 0) {
            const pullOnlyRes = await applyApprovedSnapshotSync(primarySnapshot, {
              syncExternalToMirror: true,
              syncMirrorToExternal: false,
              skipBootstrap: false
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
            last_primary_ok_at: (/* @__PURE__ */ new Date()).toISOString(),
            last_primary_error: "",
            pending_only_primary: String(remainingOnlyPrimary),
            pending_only_mirror: String(preview.onlyInMirrorCount),
            pending_conflicts: String(preview.conflictCount)
          });
        }
      } else if (pushedOutboxOps > 0) {
        await setMirrorStates({ last_push_at: (/* @__PURE__ */ new Date()).toISOString() });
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
        pulledDeletes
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
        error: msg
      };
    }
  });
}
async function getFullMirrorSyncStatus() {
  const cfg = loadRuntimeInstallConfig();
  const primaryDisplay = getPrimaryDbDisplayInfo(cfg);
  const stats = await getMirrorSyncStats();
  const states = await getMirrorStateMap();
  const relBackup = path4.relative(process.cwd(), stats.backupPath);
  const backupRelativePath = relBackup && !relBackup.startsWith("..") ? relBackup : `data/${path4.basename(stats.backupPath)}`;
  return {
    ...stats,
    primaryProvider: cfg.provider,
    primaryLabel: primaryDisplay.label,
    primaryRole: primaryDisplay.roleLabel,
    primaryTarget: primaryDisplay.targetSummary,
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
      conflictCount: Number(states.pending_conflicts || 0)
    }
  };
}
function startBackgroundSyncLoop() {
  if (global._syncTimerHandle) {
    clearInterval(global._syncTimerHandle);
    global._syncTimerHandle = void 0;
  }
}

// backend/migrationSql.ts
var DEFAULT_SOURCE_TABLES = {
  schools: "schools",
  classes: "classes",
  feeNames: "fee_names",
  bankAccounts: "bank_accounts",
  feeTypes: "fee_types",
  students: "students",
  payments: "payments",
  payrollEmployees: "payroll_employees",
  payrollSettings: "payroll_settings",
  payrollContributions: "payroll_contributions",
  payrollLoans: "payroll_loans",
  payrolls: "payrolls"
};
function sanitizeSqlIdentifier(raw, fallback) {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return fallback;
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)?$/.test(cleaned)) {
    throw new Error(
      `Invalid SQL table identifier '${cleaned}'. Use only letters, numbers, underscores, and an optional schema prefix (e.g. public.students).`
    );
  }
  return cleaned;
}
function quoteSqlString(val) {
  return `'${val.replace(/'/g, "''")}'`;
}
function normalizeMigrationOptions(input) {
  const rawDialect = String(input.dialect || "postgres").trim().toLowerCase();
  const dialect = rawDialect === "mysql" ? "mysql" : rawDialect === "sqlite" ? "sqlite" : "postgres";
  const rawSchoolId = String(input.defaultSchoolId || "school_1").trim();
  const defaultSchoolId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawSchoolId) ? rawSchoolId : "school_1";
  const yearNum = Number(input.defaultYear || (/* @__PURE__ */ new Date()).getFullYear());
  const defaultYear = Number.isFinite(yearNum) && yearNum >= 2e3 && yearNum <= 2100 ? Math.trunc(yearNum) : (/* @__PURE__ */ new Date()).getFullYear();
  const tables = {
    schools: sanitizeSqlIdentifier(input.tables?.schools, DEFAULT_SOURCE_TABLES.schools),
    classes: sanitizeSqlIdentifier(input.tables?.classes, DEFAULT_SOURCE_TABLES.classes),
    feeNames: sanitizeSqlIdentifier(input.tables?.feeNames, DEFAULT_SOURCE_TABLES.feeNames),
    bankAccounts: sanitizeSqlIdentifier(input.tables?.bankAccounts, DEFAULT_SOURCE_TABLES.bankAccounts),
    feeTypes: sanitizeSqlIdentifier(input.tables?.feeTypes, DEFAULT_SOURCE_TABLES.feeTypes),
    students: sanitizeSqlIdentifier(input.tables?.students, DEFAULT_SOURCE_TABLES.students),
    payments: sanitizeSqlIdentifier(input.tables?.payments, DEFAULT_SOURCE_TABLES.payments),
    payrollEmployees: sanitizeSqlIdentifier(
      input.tables?.payrollEmployees,
      DEFAULT_SOURCE_TABLES.payrollEmployees
    ),
    payrollSettings: sanitizeSqlIdentifier(
      input.tables?.payrollSettings,
      DEFAULT_SOURCE_TABLES.payrollSettings
    ),
    payrollContributions: sanitizeSqlIdentifier(
      input.tables?.payrollContributions,
      DEFAULT_SOURCE_TABLES.payrollContributions
    ),
    payrollLoans: sanitizeSqlIdentifier(input.tables?.payrollLoans, DEFAULT_SOURCE_TABLES.payrollLoans),
    payrolls: sanitizeSqlIdentifier(input.tables?.payrolls, DEFAULT_SOURCE_TABLES.payrolls)
  };
  return { dialect, defaultSchoolId, defaultYear, tables };
}
function tsExpr(dialect, colExpr, aliasFallbackNow = true) {
  if (dialect === "postgres") {
    const base2 = aliasFallbackNow ? `COALESCE(${colExpr}, NOW())` : colExpr;
    return `jsonb_build_object('__type', 'timestamp', 'iso', to_char((${base2}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))`;
  }
  if (dialect === "mysql") {
    const base2 = aliasFallbackNow ? `COALESCE(${colExpr}, UTC_TIMESTAMP())` : colExpr;
    return `JSON_OBJECT('__type', 'timestamp', 'iso', DATE_FORMAT(${base2}, '%Y-%m-%dT%H:%i:%sZ'))`;
  }
  const base = aliasFallbackNow ? `COALESCE(${colExpr}, CURRENT_TIMESTAMP)` : colExpr;
  return `json_object('__type', 'timestamp', 'iso', strftime('%Y-%m-%dT%H:%M:%SZ', ${base}))`;
}
function txtExpr(dialect, colExpr, fallbackSql = "''") {
  if (dialect === "mysql") {
    return `CAST(COALESCE(${colExpr}, ${fallbackSql}) AS CHAR)`;
  }
  return `CAST(COALESCE(${colExpr}, ${fallbackSql}) AS TEXT)`;
}
function numExpr(dialect, colExpr, fallback = "0") {
  if (dialect === "postgres") {
    return `CAST(COALESCE(${colExpr}, ${fallback}) AS DOUBLE PRECISION)`;
  }
  if (dialect === "mysql") {
    return `CAST(COALESCE(${colExpr}, ${fallback}) AS DECIMAL(18,2))`;
  }
  return `CAST(COALESCE(${colExpr}, ${fallback}) AS REAL)`;
}
function intExpr(dialect, colExpr, fallback) {
  if (dialect === "postgres") {
    return `CAST(COALESCE(${colExpr}, ${fallback}) AS INTEGER)`;
  }
  if (dialect === "mysql") {
    return `CAST(COALESCE(${colExpr}, ${fallback}) AS SIGNED)`;
  }
  return `CAST(COALESCE(${colExpr}, ${fallback}) AS INTEGER)`;
}
function boolExpr(dialect, colExpr) {
  if (dialect === "mysql") {
    return `(COALESCE(${colExpr}, 0) <> 0)`;
  }
  if (dialect === "sqlite") {
    return `json(CASE WHEN COALESCE(${colExpr}, 0) <> 0 THEN 'true' ELSE 'false' END)`;
  }
  return `COALESCE(${colExpr}, false)`;
}
function objFn(dialect) {
  if (dialect === "postgres") return "jsonb_build_object";
  if (dialect === "mysql") return "JSON_OBJECT";
  return "json_object";
}
function aggArray(dialect, innerSelect) {
  if (dialect === "postgres") {
    return `COALESCE((SELECT jsonb_agg(row_json) FROM (${innerSelect}) AS t), '[]'::jsonb)`;
  }
  if (dialect === "mysql") {
    return `CAST(COALESCE((SELECT JSON_ARRAYAGG(row_json) FROM (${innerSelect}) AS t), JSON_ARRAY()) AS JSON)`;
  }
  return `json(COALESCE((SELECT json_group_array(json(row_json)) FROM (${innerSelect}) AS t), '[]'))`;
}
function emptyArrayExpr(dialect) {
  if (dialect === "postgres") return `'[]'::jsonb`;
  if (dialect === "mysql") return `JSON_ARRAY()`;
  return `json('[]')`;
}
function emptyObjectExpr(dialect) {
  if (dialect === "postgres") return `'{}'::jsonb`;
  if (dialect === "mysql") return `JSON_OBJECT()`;
  return `json('{}')`;
}
function jsonArrayAggExpr(dialect, expr) {
  if (dialect === "postgres") return `COALESCE(jsonb_agg(${expr}), '[]'::jsonb)`;
  if (dialect === "mysql") return `CAST(COALESCE(JSON_ARRAYAGG(${expr}), JSON_ARRAY()) AS JSON)`;
  return `json(COALESCE(json_group_array(${expr}), '[]'))`;
}
function generateMigrationSql(rawInput = {}) {
  const { dialect, defaultSchoolId, defaultYear, tables } = normalizeMigrationOptions(rawInput);
  const fn = objFn(dialect);
  const schoolFallback = quoteSqlString(defaultSchoolId);
  const headerComment = [
    `-- ============================================================================`,
    `-- School Fees & Payroll \u2014 External Database Migration SQL (${dialect.toUpperCase()})`,
    `-- ============================================================================`,
    `-- Purpose:`,
    `--   Extracts data from your external SQL tables into our exact 19-collection`,
    `--   JSON backup schema (matching IDs, foreign keys, amounts, and timestamps).`,
    `--`,
    `-- How to use (zero data mismatch):`,
    `--   1. Adjust any source column names below if your external tables differ.`,
    `--   2. Run this query against your external ${dialect.toUpperCase()} database.`,
    `--   3. Export/save the result as migration-backup.json.`,
    `--   4. Open Super Admin -> Backup & Restore -> Choose Backup File and upload`,
    `--      migration-backup.json (or upload during Step 2 of Server Installation).`,
    `-- ============================================================================`,
    ``
  ].join("\n");
  const schoolsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "s.id")},
      'name', ${txtExpr(dialect, "s.name", "'Main School'")},
      'address', ${txtExpr(dialect, "s.address", "''")},
      'region', ${txtExpr(dialect, "s.region", "''")},
      'district', ${txtExpr(dialect, "s.district", "''")},
      'phone', ${txtExpr(dialect, "s.phone", "''")},
      'email', ${txtExpr(dialect, "s.email", "''")},
      'academicYears', ${dialect === "postgres" ? `jsonb_build_array(${defaultYear})` : dialect === "mysql" ? `JSON_ARRAY(${defaultYear})` : `json_array(${defaultYear})`},
      'createdAt', ${tsExpr(dialect, "s.created_at")}
    ) AS row_json
    FROM ${tables.schools} s
  `.trim();
  const classesSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "c.id")},
      'schoolId', ${txtExpr(dialect, "c.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "c.year", defaultYear)},
      'name', ${txtExpr(dialect, "c.name", "'Class'")},
      'createdAt', ${tsExpr(dialect, "c.created_at")}
    ) AS row_json
    FROM ${tables.classes} c
  `.trim();
  const feeNamesSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "fnm.id")},
      'schoolId', ${txtExpr(dialect, "fnm.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "fnm.year", defaultYear)},
      'name', ${txtExpr(dialect, "fnm.name", "'Tuition Fee'")},
      'hasRoute', ${boolExpr(dialect, "fnm.has_route")},
      'createdAt', ${tsExpr(dialect, "fnm.created_at")}
    ) AS row_json
    FROM ${tables.feeNames} fnm
  `.trim();
  const bankAccountsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "b.id")},
      'schoolId', ${txtExpr(dialect, "b.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "b.year", defaultYear)},
      'feeNameId', ${txtExpr(dialect, "b.fee_name_id", "''")},
      'feeName', ${txtExpr(dialect, "b.fee_name", "''")},
      'bankName', ${txtExpr(dialect, "b.bank_name", "''")},
      'accountNo', ${txtExpr(dialect, "b.account_no", "''")},
      'accountName', ${txtExpr(dialect, "b.account_name", "''")},
      'createdAt', ${tsExpr(dialect, "b.created_at")}
    ) AS row_json
    FROM ${tables.bankAccounts} b
  `.trim();
  const feeTypesSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "ft.id")},
      'schoolId', ${txtExpr(dialect, "ft.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "ft.year", defaultYear)},
      'name', ${txtExpr(dialect, "ft.name", "'Fee Item'")},
      'feeNameId', ${txtExpr(dialect, "ft.fee_name_id", "''")},
      'feeName', ${txtExpr(dialect, "ft.fee_name", "''")},
      'classId', ${txtExpr(dialect, "ft.class_id", "''")},
      'className', ${txtExpr(dialect, "ft.class_name", "''")},
      'amount', ${numExpr(dialect, "ft.amount", "0")},
      'bankAccountId', ${txtExpr(dialect, "ft.bank_account_id", "''")},
      'bankName', ${txtExpr(dialect, "ft.bank_name", "''")},
      'bankAccountNo', ${txtExpr(dialect, "ft.bank_account_no", "''")},
      'bankAccountName', ${txtExpr(dialect, "ft.bank_account_name", "''")},
      'createdAt', ${tsExpr(dialect, "ft.created_at")}
    ) AS row_json
    FROM ${tables.feeTypes} ft
  `.trim();
  const studentsFeeIdsRaw = `
    COALESCE(
      (
        SELECT ${jsonArrayAggExpr(dialect, txtExpr(dialect, "ft_sub.id"))}
        FROM ${tables.feeTypes} ft_sub
        WHERE ${txtExpr(dialect, "ft_sub.school_id", schoolFallback)} = ${txtExpr(dialect, "st.school_id", schoolFallback)}
          AND ${intExpr(dialect, "ft_sub.year", defaultYear)} = ${intExpr(dialect, "st.year", defaultYear)}
          AND ${txtExpr(dialect, "ft_sub.class_id", "''")} = ${txtExpr(dialect, "st.class_id", "''")}
      ),
      ${emptyArrayExpr(dialect)}
    )
  `.trim();
  const studentsFeeIdsSubquery = dialect === "sqlite" ? `json(${studentsFeeIdsRaw})` : dialect === "mysql" ? `CAST(${studentsFeeIdsRaw} AS JSON)` : studentsFeeIdsRaw;
  const studentsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "st.id")},
      'schoolId', ${txtExpr(dialect, "st.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "st.year", defaultYear)},
      'fullName', ${txtExpr(dialect, "st.full_name", "'Student'")},
      'admissionNumber', ${txtExpr(dialect, "st.admission_number", "''")},
      'sex', ${txtExpr(dialect, "st.sex", "''")},
      'prem', ${txtExpr(dialect, "st.prem", "''")},
      'guardianName', ${txtExpr(dialect, "st.guardian_name", "''")},
      'phone', ${txtExpr(dialect, "st.phone", "''")},
      'classId', ${txtExpr(dialect, "st.class_id", "''")},
      'className', ${txtExpr(dialect, "st.class_name", "''")},
      'stream', ${txtExpr(dialect, "st.stream", "'A'")},
      'assignedFeeTypeIds', ${studentsFeeIdsSubquery},
      'customFeeAmounts', ${emptyObjectExpr(dialect)},
      'routeId', ${txtExpr(dialect, "st.route_id", "''")},
      'routeName', ${txtExpr(dialect, "st.route_name", "''")},
      'status', ${txtExpr(dialect, "st.status", "'active'")},
      'importedFrom', 'external_sql_migration',
      'createdAt', ${tsExpr(dialect, "st.created_at")}
    ) AS row_json
    FROM ${tables.students} st
  `.trim();
  const paymentsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "p.id")},
      'schoolId', ${txtExpr(dialect, "p.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "p.year", defaultYear)},
      'studentId', ${txtExpr(dialect, "p.student_id")},
      'studentName', ${txtExpr(dialect, "p.student_name", "''")},
      'classId', ${txtExpr(dialect, "p.class_id", "''")},
      'feeTypeId', ${txtExpr(dialect, "p.fee_type_id", "''")},
      'feeTypeName', ${txtExpr(dialect, "p.fee_type_name", "''")},
      'feeNameId', ${txtExpr(dialect, "p.fee_name_id", "''")},
      'feeName', ${txtExpr(dialect, "p.fee_name", "''")},
      'amount', ${numExpr(dialect, "p.amount", "0")},
      'method', ${txtExpr(dialect, "p.method", "'Bank'")},
      'receiptNo', ${txtExpr(dialect, "p.receipt_no", "''")},
      'notes', ${txtExpr(dialect, "p.notes", "''")},
      'paidAt', ${tsExpr(dialect, "p.paid_at")},
      'createdAt', ${tsExpr(dialect, "p.created_at")}
    ) AS row_json
    FROM ${tables.payments} p
  `.trim();
  const payrollEmployeesSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "emp.id")},
      'schoolId', ${txtExpr(dialect, "emp.school_id", schoolFallback)},
      'firstName', ${txtExpr(dialect, "emp.first_name", "''")},
      'secondName', ${txtExpr(dialect, "emp.second_name", "''")},
      'lastName', ${txtExpr(dialect, "emp.last_name", "''")},
      'fullName', ${txtExpr(dialect, "emp.full_name", "'Staff Member'")},
      'staffId', ${txtExpr(dialect, "emp.staff_id", "''")},
      'employeeNo', ${txtExpr(dialect, "emp.employee_no", "''")},
      'role', ${txtExpr(dialect, "emp.role_title", "''")},
      'department', ${txtExpr(dialect, "emp.department", "''")},
      'phone', ${txtExpr(dialect, "emp.phone", "''")},
      'email', ${txtExpr(dialect, "emp.email", "''")},
      'bankName', ${txtExpr(dialect, "emp.bank_name", "''")},
      'bankAccount', ${txtExpr(dialect, "emp.bank_account_no", "''")},
      'bankAccountNo', ${txtExpr(dialect, "emp.bank_account_no", "''")},
      'basicSalary', ${numExpr(dialect, "emp.basic_salary", "0")},
      'status', ${txtExpr(dialect, "emp.status", "'active'")},
      'createdAt', ${tsExpr(dialect, "emp.created_at")}
    ) AS row_json
    FROM ${tables.payrollEmployees} emp
  `.trim();
  const payrollSettingsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "ps.id")},
      'schoolId', ${txtExpr(dialect, "ps.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "ps.year", defaultYear)},
      'itemType', ${txtExpr(dialect, "ps.category", "'allowance'")},
      'category', ${txtExpr(dialect, "ps.category", "'allowance'")},
      'name', ${txtExpr(dialect, "ps.name", "'Setting'")},
      'amount', ${numExpr(dialect, "ps.amount", "0")},
      'percent', ${numExpr(dialect, "ps.percent", "0")},
      'bankName', ${txtExpr(dialect, "ps.bank_name", "''")},
      'accountNo', ${txtExpr(dialect, "ps.account_no", "''")},
      'accountName', ${txtExpr(dialect, "ps.account_name", "''")},
      'createdAt', ${tsExpr(dialect, "ps.created_at")}
    ) AS row_json
    FROM ${tables.payrollSettings} ps
  `.trim();
  const payrollContributionsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "pc.id")},
      'schoolId', ${txtExpr(dialect, "pc.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "pc.year", defaultYear)},
      'employeeId', ${txtExpr(dialect, "pc.employee_id")},
      'employeeName', ${txtExpr(dialect, "pc.employee_name", "''")},
      'name', ${txtExpr(dialect, "pc.name", "''")},
      'amount', ${numExpr(dialect, "pc.amount", "0")},
      'percent', ${numExpr(dialect, "pc.percent", "0")},
      'createdAt', ${tsExpr(dialect, "pc.created_at")}
    ) AS row_json
    FROM ${tables.payrollContributions} pc
  `.trim();
  const payrollLoansSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "pl.id")},
      'schoolId', ${txtExpr(dialect, "pl.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "pl.year", defaultYear)},
      'employeeId', ${txtExpr(dialect, "pl.employee_id")},
      'employeeName', ${txtExpr(dialect, "pl.employee_name", "''")},
      'lender', ${txtExpr(dialect, "pl.lender", "''")},
      'principal', ${numExpr(dialect, "pl.principal", "0")},
      'monthlyDeduction', ${numExpr(dialect, "pl.monthly_deduction", "0")},
      'paidAmount', ${numExpr(dialect, "pl.paid_amount", "0")},
      'balance', ${numExpr(dialect, "pl.balance", "0")},
      'status', ${txtExpr(dialect, "pl.status", "'active'")},
      'createdAt', ${tsExpr(dialect, "pl.created_at")}
    ) AS row_json
    FROM ${tables.payrollLoans} pl
  `.trim();
  const payrollsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "pr.id")},
      'schoolId', ${txtExpr(dialect, "pr.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "pr.year", defaultYear)},
      'month', ${txtExpr(dialect, "pr.month", "'January'")},
      'employeeId', ${txtExpr(dialect, "pr.employee_id")},
      'staffName', ${txtExpr(dialect, "pr.staff_name", "''")},
      'basicSalary', ${numExpr(dialect, "pr.basic_salary", "0")},
      'grossSalary', ${numExpr(dialect, "pr.gross_salary", "0")},
      'totalDeductions', ${numExpr(dialect, "pr.total_deductions", "0")},
      'netSalary', ${numExpr(dialect, "pr.net_salary", "0")},
      'status', ${txtExpr(dialect, "pr.status", "'pending'")},
      'paidAt', ${tsExpr(dialect, "pr.paid_at")},
      'createdAt', ${tsExpr(dialect, "pr.created_at")}
    ) AS row_json
    FROM ${tables.payrolls} pr
  `.trim();
  const fullBackupSql = [
    headerComment,
    `SELECT ${fn}(`,
    `  'version', 2,`,
    `  'backupType', 'database',`,
    `  'manifest', ${fn}(`,
    `    'backupType', 'database',`,
    `    'databaseProvider', 'external_${dialect}',`,
    `    'exportedAt', ${tsExpr(dialect, dialect === "postgres" ? "NOW()" : dialect === "mysql" ? "UTC_TIMESTAMP()" : "CURRENT_TIMESTAMP", false)}`,
    `  ),`,
    `  'collections', ${fn}(`,
    `    'schools', ${aggArray(dialect, schoolsSelect)},`,
    `    'classes', ${aggArray(dialect, classesSelect)},`,
    `    'feeNames', ${aggArray(dialect, feeNamesSelect)},`,
    `    'bankAccounts', ${aggArray(dialect, bankAccountsSelect)},`,
    `    'feeTypes', ${aggArray(dialect, feeTypesSelect)},`,
    `    'students', ${aggArray(dialect, studentsSelect)},`,
    `    'payments', ${aggArray(dialect, paymentsSelect)},`,
    `    'payrollEmployees', ${aggArray(dialect, payrollEmployeesSelect)},`,
    `    'payrollSettings', ${aggArray(dialect, payrollSettingsSelect)},`,
    `    'payrollContributions', ${aggArray(dialect, payrollContributionsSelect)},`,
    `    'payrollLoans', ${aggArray(dialect, payrollLoansSelect)},`,
    `    'payrolls', ${aggArray(dialect, payrollsSelect)}`,
    `  )`,
    `) AS school_fees_backup_json;`
  ].join("\n");
  return {
    dialect,
    defaultSchoolId,
    defaultYear,
    tables,
    sql: fullBackupSql,
    filename: `school-fees-pull-${dialect}.sql`,
    collectionsIncluded: Object.keys(tables)
  };
}

// backend/app.ts
function getFirebaseAdminAuth(projectId) {
  const targetProject = String(
    projectId || loadRuntimeInstallConfig().firebaseConfig?.projectId || process.env.FIREBASE_PROJECT_ID || ""
  ).trim();
  if (!targetProject) {
    throw new Error("Firebase project is not configured yet. Complete system installation first.");
  }
  const existing = getAdminApps().find((a) => a.name === targetProject);
  if (existing) {
    return getAdminAuth(existing);
  }
  const app2 = initializeAdminApp({ projectId: targetProject }, targetProject);
  return getAdminAuth(app2);
}
var googleOAuthClient = new OAuth2Client();
var sseClients = /* @__PURE__ */ new Set();
var latestSyncProgress = null;
function broadcastCollectionUpdates(collections) {
  if (!collections.length || !sseClients.size) return;
  const unique = [...new Set(collections)];
  const payload = `data: ${JSON.stringify({ type: "changed", collections: unique, at: Date.now() })}

`;
  for (const client of sseClients) {
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}
function broadcastSyncProgress(progress) {
  latestSyncProgress = progress;
  if (!sseClients.size) return;
  const payload = `data: ${JSON.stringify({ type: "sync_progress", ...progress })}

`;
  for (const client of sseClients) {
    if (!client.isSuperAdmin) continue;
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}
function sanitizeUserDoc(data) {
  if (!data) return null;
  const copy = { ...data };
  delete copy.passwordHash;
  delete copy.googleSub;
  return copy;
}
function parseAnyTimestampMs2(val) {
  if (!val) return 0;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof val === "object") {
    const obj = val;
    if (typeof obj.ms === "number" && Number.isFinite(obj.ms)) return obj.ms;
    if (typeof obj.seconds === "number" && Number.isFinite(obj.seconds)) return obj.seconds * 1e3;
    if (typeof obj.iso === "string") {
      const parsed = Date.parse(obj.iso);
      return Number.isFinite(parsed) ? parsed : 0;
    }
  }
  return 0;
}
function sanitizeTokenDocForCaller(data, profile) {
  if (!data) return null;
  if (isApprovedSuperAdmin(profile) || isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId) {
    return data;
  }
  const copy = { ...data };
  delete copy.recipientPhone;
  delete copy.whatsappError;
  return copy;
}
async function verifyIncomingToken(token) {
  if (token.startsWith("sfm.")) {
    const claims = verifySessionToken(token);
    if (!claims) {
      throw new Error("Invalid or expired session token.");
    }
    return {
      uid: claims.uid,
      email: claims.email,
      emailVerified: true,
      isCustomSession: true,
      name: claims.name,
      picture: claims.picture,
      firebase: {
        sign_in_provider: claims.authSource === "google_oauth" ? "google.com" : "password"
      }
    };
  }
  const adminAuth = getFirebaseAdminAuth();
  const decoded = await adminAuth.verifyIdToken(token);
  return {
    uid: decoded.uid,
    email: decoded.email,
    emailVerified: Boolean(decoded.email_verified),
    isCustomSession: false,
    name: decoded.name,
    picture: decoded.picture,
    firebase: {
      sign_in_provider: decoded.firebase?.sign_in_provider
    }
  };
}
async function verifyGoogleCredential(credential, expectedClientId) {
  if (!credential || !expectedClientId) {
    throw new Error("Google credential and Google Cloud OAuth Client ID are required.");
  }
  const ticket = await googleOAuthClient.verifyIdToken({
    idToken: credential,
    audience: expectedClientId
  });
  const payload = ticket.getPayload();
  if (!payload || !payload.email || !payload.email_verified) {
    throw new Error("Google account email could not be verified.");
  }
  return {
    uid: `google_${payload.sub}`,
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    name: payload.name || payload.email.split("@")[0],
    picture: payload.picture || ""
  };
}
function scoreMatchedUserRow(row, caller) {
  const role = normalizeUserRole(row.data?.role);
  const status = normalizeUserStatus(row.data?.status);
  let score = 0;
  if (row.id === caller.uid) score -= 100;
  else if (String(row.data?.uid || "") === caller.uid || String(row.data?.firebaseUid || "") === caller.uid) score -= 50;
  if (status === "approved") score -= 20;
  if (role === "super_admin") score -= 10;
  else if (role === "school_admin") score -= 5;
  return score;
}
async function resolveCallerUserRow(caller) {
  const direct = await getDocumentRow("users", caller.uid);
  if (direct.exists && direct.data) {
    return { docId: direct.id, data: direct.data };
  }
  const allUsers = await queryCollectionRows("users", []);
  const uidMatches = allUsers.filter(
    (u) => u.id === caller.uid || String(u.data?.uid || "").trim() === caller.uid || String(u.data?.firebaseUid || "").trim() === caller.uid
  );
  if (uidMatches.length > 0) {
    uidMatches.sort((a, b) => scoreMatchedUserRow(a, caller) - scoreMatchedUserRow(b, caller));
    return { docId: uidMatches[0].id, data: uidMatches[0].data };
  }
  const callerEmail = String(caller.email || "").trim().toLowerCase();
  if (callerEmail && (caller.isCustomSession || caller.emailVerified)) {
    const emailMatches = allUsers.filter(
      (u) => String(u.data?.email || "").trim().toLowerCase() === callerEmail
    );
    if (emailMatches.length > 0) {
      emailMatches.sort((a, b) => scoreMatchedUserRow(a, caller) - scoreMatchedUserRow(b, caller));
      return { docId: emailMatches[0].id, data: emailMatches[0].data };
    }
  }
  return null;
}
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized: missing auth token." });
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    return res.status(401).json({ error: "Unauthorized: empty auth token." });
  }
  try {
    const caller = await verifyIncomingToken(token);
    req.authUser = caller;
    try {
      const resolved = await resolveCallerUserRow(caller);
      req.callerProfile = resolved ? resolved.data : null;
      req.callerProfileDocId = resolved ? resolved.docId : caller.uid;
    } catch (err) {
      console.error("Failed resolving caller profile:", err);
      req.callerProfile = null;
      req.callerProfileDocId = caller.uid;
    }
    return next();
  } catch (err) {
    console.error("Token verification failed:", err);
    return res.status(401).json({ error: "Unauthorized: invalid or expired auth token." });
  }
}
function isApprovedSuperAdmin(profile) {
  return normalizeUserRole(profile?.role) === "super_admin" && normalizeUserStatus(profile?.status) === "approved";
}
function isApprovedStaff(profile) {
  return normalizeUserStatus(profile?.status) === "approved" && Boolean(String(profile?.schoolId || "").trim());
}
function isApprovedSchoolAdmin(profile) {
  return normalizeUserRole(profile?.role) === "school_admin" && normalizeUserStatus(profile?.status) === "approved" && Boolean(String(profile?.schoolId || "").trim());
}
function sameSchool(profile, schoolId) {
  const target = String(schoolId || "").trim();
  const mine = String(profile?.schoolId || "").trim();
  return isApprovedStaff(profile) && Boolean(target) && mine === target;
}
function canReadPayroll(profile, schoolId) {
  return isApprovedSuperAdmin(profile) || sameSchool(profile, schoolId) && ["school_admin", "accountant", "head_of_school"].includes(normalizeUserRole(profile?.role));
}
function canWritePayroll(profile, schoolId) {
  return isApprovedSuperAdmin(profile) || sameSchool(profile, schoolId) && ["school_admin", "accountant"].includes(normalizeUserRole(profile?.role));
}
function filterReadableRows(collectionName, rows, uid, profile) {
  const mapped = isApprovedSuperAdmin(profile) ? rows : rows.filter(({ id, data }) => {
    switch (collectionName) {
      case "users":
        return id === uid || isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId;
      case "accessTokens":
        return isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId;
      case "schools":
        return sameSchool(profile, id);
      case "classes":
      case "feeNames":
      case "feeTypes":
      case "bankAccounts":
      case "students":
      case "payments":
      case "setupRegistrations":
        return sameSchool(profile, data.schoolId);
      case "payrolls":
      case "payrollEmployees":
      case "payrollSettings":
      case "payrollContributions":
      case "payrollLoans":
        return canReadPayroll(profile, data.schoolId);
      case "pdfLayouts":
        return isApprovedStaff(profile) && id === `${String(profile?.schoolId || "")}_fees_report`;
      case "excelLayouts":
        return isApprovedStaff(profile) && data.schoolId === profile?.schoolId;
      case "activityLogs":
        return isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId || data.actorUid === uid;
      case "systemSettings":
        return id === "bootstrap" || id === "academicYears" && isApprovedStaff(profile) || (id === "whatsapp" || id === "academicYears") && isApprovedSchoolAdmin(profile);
      default:
        return false;
    }
  });
  if (collectionName === "users") {
    return mapped.map((row) => ({ id: row.id, data: sanitizeUserDoc(row.data) || {} }));
  }
  return mapped;
}
function canReadSingleDoc(collectionName, docId, data, uid, profile) {
  if (isApprovedSuperAdmin(profile)) return true;
  if (collectionName === "systemSettings") {
    if (docId === "bootstrap") return true;
    if (docId === "academicYears") return isApprovedStaff(profile) || isApprovedSchoolAdmin(profile);
    if (docId === "whatsapp") return isApprovedSchoolAdmin(profile);
    return false;
  }
  if (!data) {
    if (collectionName === "users" && docId === uid) return true;
    if (collectionName === "accessTokens") return true;
    if (collectionName === "schools" && sameSchool(profile, docId)) return true;
    if (collectionName === "pdfLayouts" && isApprovedStaff(profile) && docId === `${String(profile?.schoolId || "")}_fees_report`) {
      return true;
    }
    if ((collectionName === "setupRegistrations" || collectionName === "excelLayouts") && isApprovedStaff(profile) && docId.startsWith(`${String(profile?.schoolId || "")}_`)) {
      return true;
    }
    return false;
  }
  if (collectionName === "accessTokens") {
    if (isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId) return true;
    if (data.status !== "active") return false;
    const expMs = parseAnyTimestampMs2(data.expiresAt);
    return expMs <= 0 || Date.now() <= expMs;
  }
  return filterReadableRows(collectionName, [{ id: docId, data }], uid, profile).length > 0;
}
async function assertWriteAuthorized(collectionName, op, docId, payload, authUser, profile, profileDocId) {
  if (isApprovedSuperAdmin(profile)) {
    return;
  }
  const uid = authUser.uid;
  const selfDocId = profileDocId || uid;
  const isSelfDoc = docId === uid || docId === selfDocId;
  const existingRow = docId ? await getDocumentRow(collectionName, docId) : { id: "", exists: false, data: null };
  const existing = existingRow.data;
  switch (collectionName) {
    case "systemSettings": {
      if (docId === "bootstrap" && (op === "create" || op === "set") && !existingRow.exists) {
        const signInProvider = authUser.firebase?.sign_in_provider;
        if (signInProvider === "google.com" && payload.firstSuperAdminUid === uid) {
          return;
        }
      }
      throw new Error("Permission denied on systemSettings.");
    }
    case "users": {
      if (op === "delete") {
        if (isSelfDoc && existing?.status === "pending_token") return;
        throw new Error("Permission denied deleting user.");
      }
      if (!existingRow.exists && docId === uid) {
        const bootstrapRow = await getDocumentRow("systemSettings", "bootstrap");
        if (!bootstrapRow.exists) {
          if (authUser.firebase?.sign_in_provider === "google.com" && payload.role === "super_admin" && payload.status === "approved" && payload.schoolId == null) {
            return;
          }
        } else if (payload.role === "staff" && payload.status === "pending_token" && payload.schoolId == null) {
          return;
        }
        throw new Error("Permission denied creating user profile.");
      }
      if (isSelfDoc && existing) {
        const protectedImmutableSelfFields = [
          "uid",
          "email",
          "authProvider",
          "bootstrappedSuperAdmin",
          "approvedAt",
          "firebaseUid",
          "googleSub",
          "emailVerified",
          "tokenDeadlineAt"
        ];
        for (const field of protectedImmutableSelfFields) {
          if (field in payload && payload[field] !== existing[field]) {
            throw new Error(`Permission denied modifying ${field}.`);
          }
        }
        const touchesRestricted = "role" in payload && payload.role !== existing.role || "status" in payload && payload.status !== existing.status || "schoolId" in payload && payload.schoolId !== existing.schoolId;
        if (!touchesRestricted) return;
        if ((op === "update" || op === "merge") && existing.status === "pending_token" && payload.status === "token_verified" && (!("role" in payload) || payload.role === "staff") && typeof payload.tokenCode === "string") {
          const tokenRow = await getDocumentRow("accessTokens", payload.tokenCode);
          if (tokenRow.exists && tokenRow.data?.status === "used" && (tokenRow.data?.usedBy === uid || tokenRow.data?.usedBy === selfDocId) && payload.schoolId === tokenRow.data?.schoolId) {
            return;
          }
        }
      }
      if ((op === "update" || op === "merge") && isApprovedSchoolAdmin(profile) && existing && sameSchool(profile, existing.schoolId) && sameSchool(profile, payload.schoolId) && (!("uid" in payload) || payload.uid === existing.uid) && (!("email" in payload) || payload.email === existing.email) && (!("bootstrappedSuperAdmin" in payload) || payload.bootstrappedSuperAdmin === existing.bootstrappedSuperAdmin) && ["staff", "accountant", "head_of_school"].includes(String(existing.role || "")) && ["staff", "accountant", "head_of_school"].includes(String(payload.role || existing.role)) && existing.status === "token_verified" && payload.status === "approved") {
        return;
      }
      throw new Error("Permission denied modifying user.");
    }
    case "accessTokens": {
      if (op === "delete") {
        if (isApprovedSchoolAdmin(profile) && existing?.schoolId === profile?.schoolId) return;
        throw new Error("Permission denied deleting token.");
      }
      if (!existingRow.exists) {
        if (isApprovedSchoolAdmin(profile) && payload.code === docId && payload.status === "active" && payload.schoolId === profile?.schoolId) {
          return;
        }
        throw new Error("Permission denied creating token.");
      }
      if (isApprovedSchoolAdmin(profile) && existing && existing.schoolId === profile?.schoolId && (!("schoolId" in payload) || payload.schoolId === existing.schoolId)) {
        return;
      }
      if ((op === "update" || op === "merge" || op === "set") && existing?.status === "active" && payload.status === "used" && payload.usedBy === uid && (!("schoolId" in payload) || payload.schoolId === existing.schoolId) && (!("code" in payload) || payload.code === existing.code)) {
        const expMs = parseAnyTimestampMs2(existing.expiresAt);
        if (expMs > 0 && Date.now() > expMs) {
          throw new Error("Permission denied: access token has expired.");
        }
        const allowedClaimKeys = /* @__PURE__ */ new Set(["status", "usedBy", "usedByEmail", "usedAt", "updatedAt", "schoolId", "code"]);
        const hasUnexpectedKey = Object.keys(payload).some((key) => !allowedClaimKeys.has(key));
        if (!hasUnexpectedKey) {
          return;
        }
      }
      throw new Error("Permission denied modifying token.");
    }
    case "schools": {
      if (op === "update" && isApprovedSchoolAdmin(profile) && sameSchool(profile, docId)) {
        if (!("name" in payload) || payload.name === existing?.name) return;
      }
      throw new Error("Permission denied on schools.");
    }
    case "classes":
    case "feeNames":
    case "feeTypes":
    case "bankAccounts":
    case "setupRegistrations": {
      if (existing && "schoolId" in payload && String(payload.schoolId || "").trim() !== String(existing.schoolId || "").trim()) {
        throw new Error("Permission denied changing schoolId.");
      }
      const targetSchoolId = existing ? existing.schoolId : payload.schoolId;
      if (isApprovedSchoolAdmin(profile) && sameSchool(profile, targetSchoolId)) {
        if (op === "delete" && collectionName === "setupRegistrations") {
          throw new Error("Permission denied deleting setup registration.");
        }
        return;
      }
      throw new Error(`Permission denied on ${collectionName}.`);
    }
    case "students":
    case "payments": {
      if (existing && "schoolId" in payload && String(payload.schoolId || "").trim() !== String(existing.schoolId || "").trim()) {
        throw new Error("Permission denied changing schoolId.");
      }
      const targetSchoolId = existing ? existing.schoolId : payload.schoolId;
      if (sameSchool(profile, targetSchoolId)) {
        if (!existingRow.exists && collectionName === "students" && "importedFrom" in payload) {
          if (isApprovedSchoolAdmin(profile)) return;
          throw new Error("Permission denied importing students.");
        }
        return;
      }
      throw new Error(`Permission denied on ${collectionName}.`);
    }
    case "payrolls":
    case "payrollEmployees":
    case "payrollSettings":
    case "payrollContributions":
    case "payrollLoans": {
      if (existing && "schoolId" in payload && String(payload.schoolId || "").trim() !== String(existing.schoolId || "").trim()) {
        throw new Error("Permission denied changing schoolId.");
      }
      const targetSchoolId = existing ? existing.schoolId : payload.schoolId;
      if (canWritePayroll(profile, targetSchoolId)) return;
      throw new Error(`Permission denied on ${collectionName}.`);
    }
    case "activityLogs": {
      const logSchoolAllowed = !("schoolId" in payload) || payload.schoolId == null || payload.schoolId === "" || sameSchool(profile, payload.schoolId);
      const actorOk = payload.actorUid === uid || payload.actorUid === selfDocId;
      if ((op === "create" || op === "set") && !existingRow.exists && actorOk && logSchoolAllowed) {
        return;
      }
      throw new Error("Permission denied on activityLogs.");
    }
    case "pdfLayouts":
    case "excelLayouts":
    default:
      throw new Error(`Permission denied on ${collectionName}.`);
  }
}
function validateFirebaseConfigInput(raw) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Firebase configuration object is required.");
  }
  const obj = raw;
  const apiKey = String(obj.apiKey || "").trim();
  const authDomain = String(obj.authDomain || "").trim();
  const projectId = String(obj.projectId || "").trim();
  const appId = String(obj.appId || "").trim();
  if (!apiKey || !authDomain || !projectId || !appId) {
    throw new Error("Firebase requires apiKey, authDomain, projectId, and appId.");
  }
  if (!/^[a-zA-Z0-9_-]{3,80}$/.test(projectId)) {
    throw new Error("Invalid Firebase projectId format.");
  }
  if (!/^[\x21-\x7E]{10,120}$/.test(apiKey)) {
    throw new Error("Invalid Firebase Web apiKey format.");
  }
  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: String(obj.storageBucket || "").trim(),
    messagingSenderId: String(obj.messagingSenderId || "").trim(),
    appId
  };
}
async function verifyFirebaseLiveConfig(cfg) {
  const authUrl = `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(cfg.apiKey)}`;
  const authRes = await fetch(authUrl, { signal: AbortSignal.timeout(1e4) });
  const authJson = await authRes.json().catch(() => ({}));
  if (!authRes.ok) {
    const errMsg = authJson.error?.message || "Invalid Firebase Web API Key.";
    throw new Error(`Firebase Auth check failed (${errMsg}). Verify apiKey from Firebase Console -> Project Settings.`);
  }
  const fsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/schools?pageSize=1&key=${encodeURIComponent(cfg.apiKey)}`;
  const fsRes = await fetch(fsUrl, { signal: AbortSignal.timeout(1e4) });
  if (fsRes.status === 404) {
    const fsErr = await fsRes.json().catch(() => null);
    const errMsg = String(fsErr?.error?.message || "");
    if (fsErr?.error?.status === "NOT_FOUND" || /does not exist|not found/i.test(errMsg)) {
      throw new Error(
        `Firestore database '(default)' was not found in project '${cfg.projectId}'. Create Firestore Database in Firebase Console first.`
      );
    }
  }
  let existingSuperAdminCount = 0;
  let existingBootstrapEmail = "";
  const existingSuperAdminHints = [];
  try {
    const bootUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/systemSettings/bootstrap?key=${encodeURIComponent(cfg.apiKey)}`;
    const bootRes = await fetch(bootUrl, { signal: AbortSignal.timeout(1e4) });
    if (bootRes.ok) {
      const bootJson = await bootRes.json().catch(() => null);
      if (bootJson?.fields) {
        const installedVal = bootJson.fields.installed?.booleanValue;
        const firstEmail = String(bootJson.fields.firstSuperAdminEmail?.stringValue || "").trim().toLowerCase();
        const firstUid = String(bootJson.fields.firstSuperAdminUid?.stringValue || "").trim();
        if (installedVal || firstEmail || firstUid) {
          existingSuperAdminCount = 1;
          existingBootstrapEmail = firstEmail;
          const hint = maskEmailHint(firstEmail);
          if (hint) existingSuperAdminHints.push(hint);
        }
      }
    }
  } catch {
  }
  return {
    authorizedDomains: Array.isArray(authJson.authorizedDomains) ? authJson.authorizedDomains : [],
    firestoreReachable: fsRes.ok || fsRes.status === 403 || fsRes.status === 401,
    existingSuperAdminCount,
    existingSuperAdminHints,
    existingBootstrapEmail
  };
}
async function canModifyInstallConfig(req) {
  const cfg = loadRuntimeInstallConfig();
  if (!cfg.installed) {
    return { allowed: true };
  }
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    return { allowed: false, reason: "System is already installed. Super Admin sign-in is required." };
  }
  try {
    const caller = await verifyIncomingToken(header.slice("Bearer ".length).trim());
    if (isSqlMode()) {
      const row = await getDocumentRow("users", caller.uid);
      if (isApprovedSuperAdmin(row.data)) {
        return { allowed: true, caller };
      }
      return { allowed: false, reason: "Super Admin access required." };
    }
    if (cfg.installedByEmail && caller.email?.toLowerCase() !== cfg.installedByEmail.toLowerCase()) {
      return { allowed: false, reason: "Super Admin access required." };
    }
    return { allowed: true, caller };
  } catch {
    return { allowed: false, reason: "Invalid authentication token." };
  }
}
function createBackendApp(options = {}) {
  const { exposeRootStatus = true } = options;
  const app2 = express();
  app2.disable("x-powered-by");
  app2.set("trust proxy", 1);
  const rateBuckets = /* @__PURE__ */ new Map();
  function checkRateLimit(bucketKey, maxHits, windowMs) {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = rateBuckets.get(bucketKey) || [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= maxHits) {
      rateBuckets.set(bucketKey, recent);
      return false;
    }
    recent.push(now);
    rateBuckets.set(bucketKey, recent);
    if (rateBuckets.size > 5e3) {
      for (const [key, list] of rateBuckets.entries()) {
        const filtered = list.filter((ts) => ts > cutoff);
        if (!filtered.length) rateBuckets.delete(key);
        else rateBuckets.set(key, filtered);
      }
    }
    return true;
  }
  function clientIpKey(req) {
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    return fwd || String(req.ip || req.socket?.remoteAddress || "unknown");
  }
  function rateLimitMiddleware(prefix, maxHits, windowMs) {
    return (req, res, next) => {
      const ok = checkRateLimit(`${prefix}:${clientIpKey(req)}`, maxHits, windowMs);
      if (!ok) {
        return res.status(429).json({ error: "Too many attempts. Please wait a moment and try again." });
      }
      return next();
    };
  }
  function extractHostWithoutPort(hostHeader) {
    const raw = String(hostHeader || "").trim().toLowerCase();
    if (!raw) return "";
    if (raw.startsWith("[")) {
      const endBracket = raw.indexOf("]");
      return endBracket > 0 ? raw.slice(1, endBracket) : raw;
    }
    return raw.split(":")[0] || "";
  }
  function isTrustedDefaultOrigin(origin, reqHost) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
      const originHost = parsed.hostname.toLowerCase();
      const reqHostname = extractHostWithoutPort(reqHost);
      if (reqHost && parsed.host.toLowerCase() === reqHost.toLowerCase()) return true;
      if (reqHostname && originHost === reqHostname) return true;
      if ((originHost === "localhost" || originHost === "127.0.0.1") && parsed.protocol === "http:") {
        return true;
      }
      if (parsed.protocol === "https:" && originHost.endsWith(".run.app")) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  setSyncChangeNotifier((collections) => broadcastCollectionUpdates(collections));
  setSyncProgressNotifier((progress) => broadcastSyncProgress(progress));
  startBackgroundSyncLoop();
  app2.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    const origin = String(req.headers.origin || "").trim().replace(/\/+$/, "");
    const allowedRaw = String(process.env.ALLOWED_ORIGINS || "").trim();
    const reqHost = String(req.headers.host || "");
    if (origin) {
      if (allowedRaw) {
        const list = allowedRaw.split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
        if (list.includes("*") || list.includes(origin)) {
          res.setHeader("Access-Control-Allow-Origin", list.includes("*") ? "*" : origin);
        }
      } else {
        const cfg = loadRuntimeInstallConfig();
        const savedOrigins = Array.isArray(cfg.allowedOrigins) ? cfg.allowedOrigins : [];
        const isPublicSetupOrHealth = req.path === "/api/health" || req.path === "/health" || req.path === "/api/install/status" || req.path === "/" || !cfg.installed && req.path.startsWith("/api/install/");
        if (isTrustedDefaultOrigin(origin, reqHost) || savedOrigins.includes(origin) || isPublicSetupOrHealth) {
          res.setHeader("Access-Control-Allow-Origin", origin);
        }
      }
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Db-Failover");
    }
    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    return next();
  });
  app2.use(express.json({ limit: "30mb" }));
  app2.use((req, _res, next) => {
    if (req.body && typeof req.body === "object") {
      req.body = stripDangerousKeys(req.body);
    }
    return next();
  });
  app2.use("/api/auth/", rateLimitMiddleware("auth", 30, 5 * 60 * 1e3));
  app2.use("/api/install/test-connection", rateLimitMiddleware("install-test", 30, 5 * 60 * 1e3));
  app2.use("/api/install/verify-google-token", rateLimitMiddleware("install-google", 25, 5 * 60 * 1e3));
  app2.use("/api/install/complete", rateLimitMiddleware("install-complete", 15, 5 * 60 * 1e3));
  app2.use("/api/download/", rateLimitMiddleware("deploy-download", 20, 5 * 60 * 1e3));
  app2.use("/download/", rateLimitMiddleware("deploy-download-file", 20, 5 * 60 * 1e3));
  app2.get("/health", (_req, res) => {
    return res.json({
      ok: true,
      service: "school-fees-backend",
      provider: getActiveDbProvider()
    });
  });
  app2.get("/api/health", (_req, res) => {
    return res.json({
      ok: true,
      service: "school-fees-backend",
      provider: getActiveDbProvider()
    });
  });
  app2.get("/api/install/status", async (_req, res) => {
    const cfg = loadRuntimeInstallConfig();
    const publicInfo = getPublicInstallInfo(cfg);
    if (cfg.provider === "none") {
      return res.json({
        service: "school-fees-backend",
        ...publicInfo,
        schemaReady: false,
        hasUsers: false
      });
    }
    if (cfg.provider === "firebase" || !cfg.connectionUrl) {
      return res.json({
        service: "school-fees-backend",
        ...publicInfo,
        schemaReady: cfg.provider === "firebase" && Boolean(cfg.firebaseConfig?.apiKey && cfg.firebaseConfig?.projectId),
        hasUsers: false
      });
    }
    try {
      const checkPromise = (async () => {
        await ensureNeonSchema();
        const userCount = await countCollectionRows("users");
        return { schemaReady: true, hasUsers: userCount > 0, timedOut: false };
      })();
      let statusTimer;
      const timeoutPromise = new Promise((resolve) => {
        statusTimer = setTimeout(() => {
          resolve({ schemaReady: Boolean(cfg.installed), hasUsers: Boolean(cfg.installed), timedOut: true });
        }, 2200);
      });
      const result = await Promise.race([checkPromise, timeoutPromise]);
      if (statusTimer) clearTimeout(statusTimer);
      if (result.timedOut) {
        checkPromise.catch(() => {
        });
        const mirrorUsers = await mirrorCountCollectionRows("users").catch(() => 0);
        return res.json({
          service: "school-fees-backend",
          ...publicInfo,
          schemaReady: Boolean(cfg.installed || mirrorUsers > 0),
          hasUsers: mirrorUsers > 0 || Boolean(cfg.installed),
          primaryCheckDeferred: true
        });
      }
      return res.json({
        service: "school-fees-backend",
        ...publicInfo,
        schemaReady: result.schemaReady,
        hasUsers: result.hasUsers
      });
    } catch (err) {
      console.error("Install status SQL check failed:", err);
      const mirrorUsers = await mirrorCountCollectionRows("users").catch(() => 0);
      return res.json({
        service: "school-fees-backend",
        ...publicInfo,
        schemaReady: mirrorUsers > 0,
        hasUsers: mirrorUsers > 0,
        error: "Unable to reach configured SQL database."
      });
    }
  });
  app2.post("/api/install/test-connection", async (req, res) => {
    const guard = await canModifyInstallConfig(req);
    if (!guard.allowed) {
      return res.status(403).json({ error: guard.reason });
    }
    try {
      const provider = normalizeDbProvider(req.body?.provider);
      if (provider === "none") {
        return res.status(400).json({ ok: false, error: "Select a database engine first." });
      }
      if (provider === "firebase") {
        const started = Date.now();
        const fbCfg = validateFirebaseConfigInput(req.body?.firebaseConfig);
        const live = await verifyFirebaseLiveConfig(fbCfg);
        return res.json({
          ok: true,
          provider: "firebase",
          latencyMs: Date.now() - started,
          existingTables: 19,
          hasExistingUsers: live.existingSuperAdminCount > 0,
          existingSuperAdminCount: live.existingSuperAdminCount,
          existingSuperAdminHints: live.existingSuperAdminHints,
          authorizedDomains: live.authorizedDomains,
          firestoreReachable: live.firestoreReachable
        });
      }
      if (provider === "supabase" && req.body?.supabaseUrl) {
        const rawUrl = String(req.body.supabaseUrl).trim();
        if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?|^https:\/\/[a-z0-9.-]+/i.test(rawUrl)) {
          throw new Error("Supabase Project URL must start with https:// (or http://localhost for local Supabase CLI).");
        }
      }
      const connectionUrl = buildSqlConnectionUrl({
        provider,
        connectionUrl: req.body?.sqlitePath || req.body?.connectionUrl,
        host: req.body?.host,
        port: req.body?.port,
        database: req.body?.database,
        username: req.body?.username,
        password: req.body?.password,
        ssl: req.body?.ssl
      });
      const testResult = await testSqlConnection({
        provider,
        connectionUrl,
        ssl: req.body?.ssl
      });
      return res.json({
        ok: true,
        latencyMs: testResult.latencyMs,
        existingTables: testResult.existingTables,
        hasExistingUsers: testResult.hasExistingUsers,
        existingSuperAdminCount: testResult.existingSuperAdminCount,
        existingSuperAdminHints: testResult.existingSuperAdminHints,
        databaseCreated: testResult.databaseCreated,
        effectiveSsl: testResult.effectiveSsl,
        effectiveConnectionUrl: provider === "sqlite" ? testResult.effectiveConnectionUrl : void 0,
        provider
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database connection test failed.";
      return res.status(400).json({ ok: false, error: message });
    }
  });
  async function handleSuperAdminSwitchDatabase(req, res) {
    const guard = await canModifyInstallConfig(req);
    if (!guard.allowed) {
      return res.status(403).json({ error: guard.reason || "Super Admin sign-in is required." });
    }
    const currentCfg = loadRuntimeInstallConfig();
    try {
      saveRuntimeInstallConfig({
        installed: false,
        provider: "none",
        googleClientId: currentCfg.googleClientId || "",
        firebaseConfig: currentCfg.firebaseConfig || null,
        allowedOrigins: currentCfg.allowedOrigins
      });
      await resetMirrorOnDatabaseSwitch();
      return res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to switch database configuration.";
      return res.status(500).json({ error: message });
    }
  }
  app2.post("/api/admin/switch-database", handleSuperAdminSwitchDatabase);
  app2.post("/api/install/reset-localhost", handleSuperAdminSwitchDatabase);
  app2.post("/api/install/verify-google-token", async (req, res) => {
    const guard = await canModifyInstallConfig(req);
    if (!guard.allowed) {
      return res.status(403).json({ error: guard.reason || "Super Admin sign-in is required." });
    }
    try {
      const credential = String(req.body?.credential || "").trim();
      const cfg = loadRuntimeInstallConfig();
      const clientId = String(req.body?.googleClientId || cfg.googleClientId || "").trim();
      const verified = await verifyGoogleCredential(credential, clientId);
      return res.json({ ok: true, ...verified });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Google token verification failed.";
      return res.status(400).json({ ok: false, error: message });
    }
  });
  app2.post("/api/install/complete", async (req, res) => {
    const existingCfg = loadRuntimeInstallConfig();
    if (existingCfg.installed) {
      return res.status(403).json({ error: "System is already installed and locked." });
    }
    let tempRuntimeSaved = false;
    try {
      const provider = normalizeDbProvider(req.body?.provider);
      if (provider === "none") {
        throw new Error("Select a valid database engine and test connection before installing.");
      }
      const googleClientId = String(req.body?.googleClientId || "").trim();
      let firebaseConfig = null;
      let firebaseLive = null;
      let connectionUrl;
      let ssl;
      const supabaseUrl = String(req.body?.supabaseUrl || "").trim() || void 0;
      const supabaseAnonKey = String(req.body?.supabaseAnonKey || "").trim() || void 0;
      if (provider === "firebase") {
        firebaseConfig = validateFirebaseConfigInput(req.body?.firebaseConfig);
        firebaseLive = await verifyFirebaseLiveConfig(firebaseConfig);
      } else {
        const rawFb = req.body?.firebaseConfig;
        if (rawFb && typeof rawFb === "object" && (rawFb.apiKey || rawFb.projectId || rawFb.appId || rawFb.authDomain)) {
          firebaseConfig = validateFirebaseConfigInput(rawFb);
          firebaseLive = await verifyFirebaseLiveConfig(firebaseConfig);
        }
        ssl = req.body?.ssl !== void 0 ? Boolean(req.body.ssl) : void 0;
        const rawUrl = buildSqlConnectionUrl({
          provider,
          connectionUrl: req.body?.sqlitePath || req.body?.connectionUrl,
          host: req.body?.host,
          port: req.body?.port,
          database: req.body?.database,
          username: req.body?.username,
          password: req.body?.password,
          ssl
        });
        const probe = await testSqlConnection({ provider, connectionUrl: rawUrl, ssl });
        connectionUrl = probe.effectiveConnectionUrl;
        ssl = probe.effectiveSsl;
      }
      const superAdminInput = req.body?.superAdmin || {};
      const rawAction = String(superAdminInput.action || "").trim().toLowerCase();
      const adminAction = rawAction === "keep_existing" ? "keep_existing" : rawAction === "update_existing" ? "update_existing" : rawAction === "replace_unknown" ? "replace_unknown" : "create_new";
      const confirmDeleteUnknownSuperAdmins = Boolean(superAdminInput.confirmDeleteUnknownSuperAdmins);
      const adminEmail = String(superAdminInput.email || "").trim().toLowerCase();
      const adminName = String(superAdminInput.name || "").trim();
      const adminUsername = String(superAdminInput.username || "").trim();
      const adminPassword = String(superAdminInput.password || "");
      const googleCredential = String(superAdminInput.googleCredential || "").trim();
      const firebaseIdToken = String(superAdminInput.firebaseIdToken || "").trim();
      let verifiedAdmin = null;
      if (provider === "firebase") {
        if (adminAction === "keep_existing") {
          const backupCols = req.body?.backup?.collections;
          const hasBackupRows = backupCols && typeof backupCols === "object" && Object.values(backupCols).some((v) => Array.isArray(v) && v.length > 0);
          if (hasBackupRows) {
            throw new Error("To restore a backup into Firebase Firestore, sign in with your Firebase Google Super Admin account.");
          }
          if (!firebaseLive || firebaseLive.existingSuperAdminCount <= 0) {
            throw new Error("No existing Super Admin was found in this Firebase project. Sign in with Google to create the initial Super Admin.");
          }
          const reqOrigin2 = String(req.headers.origin || "").trim().replace(/\/+$/, "");
          saveRuntimeInstallConfig({
            installed: true,
            provider: "firebase",
            firebaseConfig,
            googleClientId,
            allowedOrigins: [
              ...Array.isArray(existingCfg.allowedOrigins) ? existingCfg.allowedOrigins : [],
              ...reqOrigin2 && /^https?:\/\//i.test(reqOrigin2) ? [reqOrigin2] : []
            ],
            installedAt: (/* @__PURE__ */ new Date()).toISOString(),
            installedByEmail: firebaseLive.existingBootstrapEmail || ""
          });
          await resetMirrorOnDatabaseSwitch();
          await getSqliteMirrorDb().catch(() => {
          });
          return res.json({
            ok: true,
            provider: "firebase",
            installed: true,
            keptExistingSuperAdmin: true,
            sessionToken: "",
            googleClientId,
            firebaseConfig
          });
        }
        if (!firebaseIdToken || !firebaseConfig) {
          throw new Error("Authenticate the Super Admin with Firebase Google Sign-In first.");
        }
        const decoded = await getFirebaseAdminAuth(firebaseConfig.projectId).verifyIdToken(firebaseIdToken);
        if (!decoded.email) throw new Error("Verified Firebase account has no email.");
        verifiedAdmin = {
          uid: decoded.uid,
          email: decoded.email.toLowerCase(),
          name: adminName || decoded.name || decoded.email.split("@")[0],
          picture: decoded.picture || "",
          source: "firebase"
        };
        const reqOrigin = String(req.headers.origin || "").trim().replace(/\/+$/, "");
        saveRuntimeInstallConfig({
          installed: true,
          provider: "firebase",
          firebaseConfig,
          googleClientId,
          allowedOrigins: [
            ...Array.isArray(existingCfg.allowedOrigins) ? existingCfg.allowedOrigins : [],
            ...reqOrigin && /^https?:\/\//i.test(reqOrigin) ? [reqOrigin] : []
          ],
          installedAt: (/* @__PURE__ */ new Date()).toISOString(),
          installedByEmail: verifiedAdmin.email
        });
        await resetMirrorOnDatabaseSwitch();
        await getSqliteMirrorDb().catch(() => {
        });
        return res.json({
          ok: true,
          provider: "firebase",
          installed: true,
          googleClientId,
          firebaseConfig
        });
      }
      if (adminAction === "keep_existing") {
        verifiedAdmin = null;
      } else if (googleCredential && googleClientId) {
        const g = await verifyGoogleCredential(googleCredential, googleClientId);
        verifiedAdmin = {
          uid: g.uid,
          sub: g.sub,
          email: g.email,
          name: adminName || g.name,
          picture: g.picture,
          source: "google"
        };
      } else if (firebaseIdToken && firebaseConfig) {
        const decoded = await getFirebaseAdminAuth(firebaseConfig.projectId).verifyIdToken(firebaseIdToken);
        if (!decoded.email) throw new Error("Verified Firebase account has no email.");
        verifiedAdmin = {
          uid: decoded.uid,
          email: decoded.email.toLowerCase(),
          name: adminName || decoded.name || decoded.email.split("@")[0],
          picture: decoded.picture || "",
          source: "firebase"
        };
      } else if (adminAction === "update_existing") {
        if (!adminEmail || !adminEmail.includes("@")) {
          throw new Error("Enter the email address of the existing Super Admin account to update.");
        }
        if (adminPassword && adminPassword.length < 8) {
          throw new Error("New Super Admin password must be at least 8 characters.");
        }
        verifiedAdmin = {
          uid: "",
          email: adminEmail,
          name: adminName,
          picture: "",
          source: "password"
        };
      } else {
        if (adminAction === "replace_unknown" && !confirmDeleteUnknownSuperAdmins) {
          throw new Error("Confirm deletion of unknown existing Super Admin accounts before replacing them.");
        }
        if (!adminEmail || !adminEmail.includes("@")) {
          throw new Error("Enter a valid Super Admin email address.");
        }
        if (adminPassword.length < 8) {
          throw new Error("Super Admin password must be at least 8 characters.");
        }
        verifiedAdmin = {
          uid: `sa_${crypto3.randomBytes(10).toString("hex")}`,
          email: adminEmail,
          name: adminName || adminEmail.split("@")[0],
          picture: "",
          source: "password"
        };
      }
      if (adminAction === "replace_unknown" && !confirmDeleteUnknownSuperAdmins) {
        throw new Error("Confirm deletion of unknown existing Super Admin accounts before replacing them.");
      }
      saveRuntimeInstallConfig({
        installed: false,
        provider,
        connectionUrl,
        ssl,
        supabaseUrl,
        supabaseAnonKey,
        firebaseConfig,
        googleClientId,
        allowedOrigins: existingCfg.allowedOrigins
      });
      tempRuntimeSaved = true;
      await resetMirrorOnDatabaseSwitch();
      await ensureNeonSchema();
      const backupCollections = req.body?.backup?.collections;
      const backupMode = req.body?.backup?.mode === "replace" ? "replace" : "merge";
      const existingDbUsers = await queryCollectionRows("users", []);
      const effectiveUsers = /* @__PURE__ */ new Map();
      if (!(backupCollections && typeof backupCollections === "object" && backupMode === "replace")) {
        for (const row of existingDbUsers) {
          effectiveUsers.set(row.id, { ...row.data || {}, uid: row.data?.uid || row.id });
        }
      }
      if (backupCollections && typeof backupCollections === "object" && Array.isArray(backupCollections.users)) {
        for (const rawRow of backupCollections.users) {
          if (!rawRow || typeof rawRow !== "object") continue;
          const docObj = rawRow;
          const rawId = typeof docObj.id === "string" ? docObj.id.trim() : String(docObj.id || "").trim();
          const docId = rawId || String(docObj.uid || "").trim();
          if (!docId) continue;
          const copy = { ...docObj };
          delete copy.id;
          if (!copy.uid) copy.uid = docId;
          effectiveUsers.set(docId, copy);
        }
      }
      const existingSuperAdmins = Array.from(effectiveUsers.entries()).filter(
        ([, userData]) => String(userData.role || "").toLowerCase() === "super_admin"
      );
      let matchedExistingSa = null;
      if (adminAction === "keep_existing") {
        if (existingSuperAdmins.length === 0) {
          throw new Error(
            "No existing Super Admin account was found in the database or backup. Choose 'Update / Reset Existing Super Admin' or 'Create New Super Admin'."
          );
        }
        const preferred = existingSuperAdmins.find(([, u]) => String(u.status || "").toLowerCase() === "approved") || existingSuperAdmins[0];
        matchedExistingSa = { id: preferred[0], data: preferred[1] };
      } else if (adminAction === "update_existing") {
        const targetEmail = verifiedAdmin.email;
        const foundSa = existingSuperAdmins.find(
          ([, u]) => String(u.email || "").trim().toLowerCase() === targetEmail
        );
        if (!foundSa) {
          const nonAdminMatch = Array.from(effectiveUsers.values()).find(
            (u) => String(u.email || "").trim().toLowerCase() === targetEmail
          );
          if (nonAdminMatch) {
            throw new Error(
              "That email belongs to a staff account, not a Super Admin. Enter the existing Super Admin email or create a new Super Admin."
            );
          }
          throw new Error(
            "No existing Super Admin matches that email address. Double-check the email or choose 'Create New Super Admin'."
          );
        }
        const [, existingSaData] = foundSa;
        if (verifiedAdmin.source === "password" && !adminPassword && !existingSaData.passwordHash && !existingSaData.googleSub) {
          throw new Error(
            "This Super Admin account does not have a password or Google link yet. Enter a new password (min. 8 characters) or link Google to proceed."
          );
        }
        matchedExistingSa = { id: foundSa[0], data: existingSaData };
      }
      const existingBootstrapRow = backupMode === "replace" || adminAction === "replace_unknown" ? { exists: false, data: null } : await getDocumentRow("systemSettings", "bootstrap");
      const restoredCounts = {};
      let deletedUnknownSuperAdmins = 0;
      let finalUid = matchedExistingSa?.id || verifiedAdmin?.uid || "";
      await runInSqlTransaction(async (tx) => {
        if (backupCollections && typeof backupCollections === "object") {
          if (backupMode === "replace") {
            for (const colName of Object.keys(backupCollections)) {
              if (!COLLECTION_TABLE_MAP[colName]) continue;
              await deleteCollectionRowsWithTx(tx, colName);
            }
          }
          for (const [colName, rows] of Object.entries(backupCollections)) {
            if (!COLLECTION_TABLE_MAP[colName] || !Array.isArray(rows)) continue;
            const batchItems = [];
            for (const row of rows) {
              if (!row || typeof row !== "object") continue;
              const docObj = row;
              const rawId = typeof docObj.id === "string" ? docObj.id.trim() : String(docObj.id || "").trim();
              const docId = rawId || generateDocId();
              const payload = { ...docObj };
              delete payload.id;
              if (colName === "users") {
                if (adminAction === "replace_unknown" && String(payload.role || "").toLowerCase() === "super_admin") {
                  continue;
                }
                if (!payload.uid) payload.uid = docId;
                if (adminAction === "create_new" && verifiedAdmin && String(payload.email || "").toLowerCase() === verifiedAdmin.email && verifiedAdmin.source === "password") {
                  finalUid = docId;
                }
              }
              if (colName === "accessTokens" && !payload.code) {
                payload.code = docId;
              }
              batchItems.push({ docId, data: payload });
            }
            if (batchItems.length > 0) {
              await upsertBatchDirectWithTx(tx, colName, batchItems);
            }
            restoredCounts[colName] = batchItems.length;
          }
        }
        if (adminAction === "replace_unknown") {
          for (const [saId] of existingSuperAdmins) {
            if (saId === finalUid) continue;
            await deleteDocumentWithTx(tx, "users", saId);
            deletedUnknownSuperAdmins += 1;
          }
        }
        const nowMs = Date.now();
        const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
        if (adminAction === "keep_existing" && matchedExistingSa) {
          const saEmail = String(matchedExistingSa.data.email || "").trim().toLowerCase();
          if (!existingBootstrapRow.exists && !(backupCollections?.systemSettings && restoredCounts.systemSettings)) {
            await upsertDocumentWithTx(
              tx,
              "systemSettings",
              "bootstrap",
              {
                installed: true,
                provider,
                firstSuperAdminUid: matchedExistingSa.id,
                firstSuperAdminEmail: saEmail,
                createdAt: nowObj,
                updatedAt: nowObj
              },
              "merge"
            );
          }
          return;
        }
        if (adminAction === "update_existing" && matchedExistingSa && verifiedAdmin) {
          finalUid = matchedExistingSa.id;
          const prev = matchedExistingSa.data;
          const updatePayload = {
            uid: finalUid,
            name: adminName || verifiedAdmin.name || String(prev.name || verifiedAdmin.email.split("@")[0]),
            username: adminUsername || String(prev.username || verifiedAdmin.email.split("@")[0]),
            email: verifiedAdmin.email,
            role: "super_admin",
            status: "approved",
            schoolId: null,
            selectedYear: Number(prev.selectedYear || (/* @__PURE__ */ new Date()).getFullYear()),
            bootstrappedSuperAdmin: true,
            createdAt: prev.createdAt || nowObj,
            approvedAt: prev.approvedAt || nowObj,
            lastLoginAt: nowObj,
            updatedAt: nowObj
          };
          if (adminPassword) {
            updatePayload.passwordHash = hashPassword(adminPassword);
            if (!prev.authProvider) {
              updatePayload.authProvider = "password";
            }
          }
          if (verifiedAdmin.source === "google") {
            if (verifiedAdmin.sub) updatePayload.googleSub = verifiedAdmin.sub;
            if (verifiedAdmin.picture) updatePayload.photoURL = verifiedAdmin.picture;
            updatePayload.emailVerified = true;
            updatePayload.authProvider = prev.passwordHash ? String(prev.authProvider || "google") : "google";
          } else if (verifiedAdmin.picture) {
            updatePayload.photoURL = verifiedAdmin.picture;
          }
          await upsertDocumentWithTx(tx, "users", finalUid, updatePayload, "merge");
          await upsertDocumentWithTx(
            tx,
            "systemSettings",
            "bootstrap",
            {
              installed: true,
              provider,
              firstSuperAdminUid: finalUid,
              firstSuperAdminEmail: verifiedAdmin.email,
              createdAt: existingBootstrapRow.data?.createdAt || prev.createdAt || nowObj,
              updatedAt: nowObj
            },
            "merge"
          );
          return;
        }
        if (verifiedAdmin) {
          const passwordHash = adminPassword ? hashPassword(adminPassword) : void 0;
          const userPayload = {
            uid: finalUid,
            name: verifiedAdmin.name,
            username: adminUsername || verifiedAdmin.email.split("@")[0],
            email: verifiedAdmin.email,
            photoURL: verifiedAdmin.picture || "",
            ...verifiedAdmin.sub ? { googleSub: verifiedAdmin.sub, emailVerified: true } : {},
            role: "super_admin",
            status: "approved",
            schoolId: null,
            selectedYear: (/* @__PURE__ */ new Date()).getFullYear(),
            bootstrappedSuperAdmin: true,
            authProvider: verifiedAdmin.source,
            createdAt: nowObj,
            approvedAt: nowObj,
            lastLoginAt: nowObj
          };
          if (passwordHash) {
            userPayload.passwordHash = passwordHash;
          }
          await upsertDocumentWithTx(tx, "users", finalUid, userPayload, "merge");
          await upsertDocumentWithTx(
            tx,
            "systemSettings",
            "bootstrap",
            {
              installed: true,
              provider,
              firstSuperAdminUid: finalUid,
              firstSuperAdminEmail: verifiedAdmin.email,
              createdAt: existingBootstrapRow.data?.createdAt || nowObj,
              updatedAt: nowObj
            },
            adminAction === "replace_unknown" ? "set" : "merge"
          );
        }
      });
      const finalAdminEmail = adminAction === "keep_existing" ? String(matchedExistingSa?.data?.email || "").trim().toLowerCase() : verifiedAdmin?.email || adminEmail || "";
      const finalAdminName = adminAction === "update_existing" ? adminName || verifiedAdmin?.name || String(matchedExistingSa?.data?.name || "Super Admin") : verifiedAdmin?.name || "";
      const finalAdminPicture = verifiedAdmin?.picture || String(matchedExistingSa?.data?.photoURL || "");
      const requestOrigin = String(req.headers.origin || "").trim().replace(/\/+$/, "");
      const mergedAllowedOrigins = [
        ...Array.isArray(existingCfg.allowedOrigins) ? existingCfg.allowedOrigins : [],
        ...requestOrigin && /^https?:\/\//i.test(requestOrigin) ? [requestOrigin] : []
      ];
      saveRuntimeInstallConfig({
        installed: true,
        provider,
        connectionUrl,
        ssl,
        supabaseUrl,
        supabaseAnonKey,
        firebaseConfig,
        googleClientId,
        allowedOrigins: mergedAllowedOrigins,
        installedAt: (/* @__PURE__ */ new Date()).toISOString(),
        installedByEmail: finalAdminEmail
      });
      await syncPrimaryAndMirror({ reason: "install" }).catch(() => {
      });
      const sessionToken = adminAction !== "keep_existing" && verifiedAdmin ? signSessionToken({
        uid: finalUid,
        email: verifiedAdmin.email,
        name: finalAdminName,
        picture: finalAdminPicture,
        authSource: verifiedAdmin.source === "google" ? "google_oauth" : "password"
      }) : "";
      return res.json({
        ok: true,
        provider,
        installed: true,
        keptExistingSuperAdmin: adminAction === "keep_existing",
        updatedExistingSuperAdmin: adminAction === "update_existing",
        deletedUnknownSuperAdmins,
        uid: adminAction === "keep_existing" ? "" : finalUid,
        email: adminAction === "keep_existing" ? "" : finalAdminEmail,
        displayName: adminAction === "keep_existing" ? "" : finalAdminName,
        photoURL: adminAction === "keep_existing" ? "" : finalAdminPicture,
        sessionToken,
        restoredCounts,
        googleClientId
      });
    } catch (err) {
      if (tempRuntimeSaved) {
        saveRuntimeInstallConfig({
          installed: false,
          provider: existingCfg.provider || "none",
          connectionUrl: existingCfg.connectionUrl,
          ssl: existingCfg.ssl,
          supabaseUrl: existingCfg.supabaseUrl,
          supabaseAnonKey: existingCfg.supabaseAnonKey,
          googleClientId: existingCfg.googleClientId || "",
          firebaseConfig: existingCfg.firebaseConfig || null,
          allowedOrigins: existingCfg.allowedOrigins
        });
      }
      const message = err instanceof Error ? err.message : "Installation failed.";
      console.error("Install complete error:", err);
      return res.status(400).json({ ok: false, error: message });
    }
  });
  app2.post("/api/auth/google-session", async (req, res) => {
    try {
      const cfg = loadRuntimeInstallConfig();
      const clientId = String(cfg.googleClientId || "").trim();
      if (!clientId) {
        return res.status(400).json({ error: "Google Cloud OAuth Client ID is not configured." });
      }
      const credential = String(req.body?.credential || "").trim();
      const verified = await verifyGoogleCredential(credential, clientId);
      if (!isSqlMode()) {
        const token2 = signSessionToken({
          uid: verified.uid,
          email: verified.email,
          name: verified.name,
          picture: verified.picture,
          authSource: "google_oauth"
        });
        return res.json({ token: token2, user: verified });
      }
      await ensureNeonSchema();
      const allUsers = await queryCollectionRows("users", []);
      let targetUid = verified.uid;
      let existingUser = allUsers.find((u) => u.id === verified.uid);
      if (!existingUser) {
        existingUser = allUsers.find(
          (u) => String(u.data?.email || "").toLowerCase() === verified.email
        );
        if (existingUser) targetUid = existingUser.id;
      }
      let finalProfile;
      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const deadlineMs = nowMs + 5 * 60 * 1e3;
      const deadlineObj = { __type: "timestamp", iso: new Date(deadlineMs).toISOString(), ms: deadlineMs };
      let isNewRegistration = false;
      let isFirstBootstrap = false;
      if (!existingUser) {
        isNewRegistration = true;
        const bootstrapRow = await getDocumentRow("systemSettings", "bootstrap");
        const isFirst = !bootstrapRow.exists && allUsers.length === 0;
        isFirstBootstrap = isFirst;
        finalProfile = await runInSqlTransaction(async (tx) => {
          const created = await upsertDocumentWithTx(
            tx,
            "users",
            targetUid,
            {
              uid: targetUid,
              name: verified.name,
              username: verified.email.split("@")[0],
              email: verified.email,
              photoURL: verified.picture,
              googleSub: verified.sub,
              emailVerified: true,
              role: isFirst ? "super_admin" : "staff",
              status: isFirst ? "approved" : "pending_token",
              schoolId: null,
              selectedYear: (/* @__PURE__ */ new Date()).getFullYear(),
              bootstrappedSuperAdmin: isFirst,
              authProvider: "google",
              createdAt: nowObj,
              lastLoginAt: nowObj,
              ...isFirst ? { approvedAt: nowObj } : { tokenDeadlineAt: deadlineObj }
            },
            "set"
          );
          if (isFirst) {
            await upsertDocumentWithTx(
              tx,
              "systemSettings",
              "bootstrap",
              {
                installed: true,
                firstSuperAdminUid: targetUid,
                firstSuperAdminEmail: verified.email,
                createdAt: nowObj
              },
              "set"
            );
          }
          return created;
        });
      } else {
        const existingData = existingUser.data || {};
        const existingDeadlineMs = Number(existingData.tokenDeadlineAt?.ms || 0);
        const needsPendingDeadline = existingData.status === "pending_token" && (!existingData.tokenDeadlineAt || existingDeadlineMs > 0 && existingDeadlineMs <= nowMs);
        const updatePayload = {
          name: existingData.name || verified.name,
          username: existingData.username || verified.email.split("@")[0],
          photoURL: verified.picture || existingData.photoURL || "",
          googleSub: verified.sub,
          emailVerified: true,
          authProvider: existingData.authProvider || "google",
          lastLoginAt: nowObj
        };
        if (needsPendingDeadline) {
          updatePayload.tokenDeadlineAt = deadlineObj;
        }
        finalProfile = await runInSqlTransaction(
          (tx) => upsertDocumentWithTx(tx, "users", targetUid, updatePayload, "merge")
        );
      }
      if (isNewRegistration) {
        broadcastCollectionUpdates(isFirstBootstrap ? ["users", "systemSettings"] : ["users"]);
      }
      const token = signSessionToken({
        uid: targetUid,
        email: verified.email,
        name: String(finalProfile.name || verified.name),
        picture: String(finalProfile.photoURL || verified.picture || ""),
        authSource: "google_oauth"
      });
      return res.json({
        token,
        user: {
          uid: targetUid,
          email: verified.email,
          displayName: String(finalProfile.name || verified.name),
          photoURL: String(finalProfile.photoURL || verified.picture || ""),
          providerData: [{ providerId: "google.com" }]
        },
        profile: sanitizeUserDoc(finalProfile)
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Google Sign-In failed.";
      return res.status(401).json({ error: message });
    }
  });
  app2.post("/api/auth/password-login", async (req, res) => {
    if (!isSqlMode()) {
      return res.status(400).json({ error: "Password endpoint is active only for SQL databases." });
    }
    try {
      await ensureNeonSchema();
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      if (!email || !password) {
        return res.status(400).json({ error: "Email and password are required." });
      }
      const matches = await queryCollectionRows("users", [{ field: "email", op: "==", value: email }]);
      const verifiable = matches.filter((row) => {
        const storedHash = String(row.data?.passwordHash || "");
        return Boolean(storedHash && verifyPassword(password, storedHash));
      }).sort((a, b) => {
        const aRank = (a.data?.role === "super_admin" ? 0 : 2) + (a.data?.status === "approved" ? 0 : 1);
        const bRank = (b.data?.role === "super_admin" ? 0 : 2) + (b.data?.status === "approved" ? 0 : 1);
        return aRank - bRank;
      });
      const userRow = verifiable[0];
      if (!userRow) {
        return res.status(401).json({ error: "The email or password you entered is incorrect." });
      }
      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const updatePatch = { lastLoginAt: nowObj };
      if (userRow.data?.status === "pending_token" && !userRow.data?.tokenDeadlineAt) {
        const deadlineMs = nowMs + 5 * 60 * 1e3;
        updatePatch.tokenDeadlineAt = { __type: "timestamp", iso: new Date(deadlineMs).toISOString(), ms: deadlineMs };
      }
      const updated = await runInSqlTransaction(
        (tx) => upsertDocumentWithTx(tx, "users", userRow.id, updatePatch, "merge")
      );
      const token = signSessionToken({
        uid: userRow.id,
        email,
        name: String(updated.name || email.split("@")[0]),
        authSource: "password"
      });
      return res.json({
        token,
        user: {
          uid: userRow.id,
          email,
          displayName: String(updated.name || email.split("@")[0]),
          photoURL: String(updated.photoURL || ""),
          providerData: [{ providerId: "password" }]
        },
        profile: sanitizeUserDoc(updated)
      });
    } catch (err) {
      console.error("SQL password login error:", err);
      return res.status(500).json({ error: "Sign-in failed." });
    }
  });
  app2.post("/api/auth/firebase-password-login", async (req, res) => {
    try {
      const idToken = String(req.body?.idToken || "").trim();
      const rawPassword = typeof req.body?.password === "string" ? req.body.password : "";
      if (!idToken) {
        return res.status(400).json({ error: "Firebase ID token is required." });
      }
      const adminAuth = getFirebaseAdminAuth();
      const decoded = await adminAuth.verifyIdToken(idToken);
      const email = String(decoded.email || "").trim().toLowerCase();
      if (!email) {
        return res.status(401).json({ error: "Firebase account does not include an email address." });
      }
      const signInProvider = decoded.firebase?.sign_in_provider || "password";
      const displayName = String(decoded.name || email.split("@")[0] || "User");
      const picture = String(decoded.picture || "");
      if (!isSqlMode()) {
        const token2 = signSessionToken({
          uid: decoded.uid,
          email,
          name: displayName,
          picture,
          authSource: signInProvider === "google.com" ? "google_oauth" : "password"
        });
        return res.json({
          token: token2,
          user: {
            uid: decoded.uid,
            email,
            displayName,
            photoURL: picture,
            providerData: [{ providerId: signInProvider }]
          }
        });
      }
      await ensureNeonSchema();
      const allUsers = await queryCollectionRows("users", []);
      const emailMatches = allUsers.filter((u) => String(u.data?.email || "").trim().toLowerCase() === email).sort((a, b) => {
        const aScore = (a.data?.role === "super_admin" ? 0 : 10) + (a.data?.status === "approved" ? 0 : 5) + (a.id === decoded.uid ? 0 : 1);
        const bScore = (b.data?.role === "super_admin" ? 0 : 10) + (b.data?.status === "approved" ? 0 : 5) + (b.id === decoded.uid ? 0 : 1);
        return aScore - bScore;
      });
      const existingUser = emailMatches[0] || allUsers.find((u) => u.id === decoded.uid) || null;
      const targetUid = existingUser ? existingUser.id : decoded.uid;
      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const deadlineMs = nowMs + 5 * 60 * 1e3;
      const deadlineObj = { __type: "timestamp", iso: new Date(deadlineMs).toISOString(), ms: deadlineMs };
      let finalProfile;
      let isNewRegistration = false;
      if (!existingUser) {
        isNewRegistration = true;
        finalProfile = await runInSqlTransaction(
          (tx) => upsertDocumentWithTx(
            tx,
            "users",
            targetUid,
            {
              uid: targetUid,
              firebaseUid: decoded.uid,
              name: displayName,
              username: email.split("@")[0],
              email,
              photoURL: picture,
              emailVerified: Boolean(decoded.email_verified),
              role: "staff",
              status: "pending_token",
              schoolId: null,
              selectedYear: (/* @__PURE__ */ new Date()).getFullYear(),
              authProvider: signInProvider === "google.com" ? "google" : "password",
              ...rawPassword.length >= 6 ? { passwordHash: hashPassword(rawPassword) } : {},
              createdAt: nowObj,
              lastLoginAt: nowObj,
              tokenDeadlineAt: deadlineObj
            },
            "set"
          )
        );
      } else {
        const existingData = existingUser.data || {};
        const updatePayload = {
          firebaseUid: decoded.uid,
          lastLoginAt: nowObj
        };
        if (picture && !existingData.photoURL) {
          updatePayload.photoURL = picture;
        }
        if (existingData.status === "pending_token" && !existingData.tokenDeadlineAt) {
          updatePayload.tokenDeadlineAt = deadlineObj;
        }
        if (rawPassword.length >= 6 && (signInProvider === "password" || !existingData.passwordHash)) {
          updatePayload.passwordHash = hashPassword(rawPassword);
        }
        finalProfile = await runInSqlTransaction(
          (tx) => upsertDocumentWithTx(tx, "users", targetUid, updatePayload, "merge")
        );
      }
      if (isNewRegistration) {
        broadcastCollectionUpdates(["users"]);
      }
      const token = signSessionToken({
        uid: targetUid,
        email,
        name: String(finalProfile.name || displayName),
        picture: String(finalProfile.photoURL || picture),
        authSource: signInProvider === "google.com" ? "google_oauth" : "password"
      });
      return res.json({
        token,
        user: {
          uid: targetUid,
          email,
          displayName: String(finalProfile.name || displayName),
          photoURL: String(finalProfile.photoURL || picture),
          providerData: [{ providerId: signInProvider }]
        },
        profile: sanitizeUserDoc(finalProfile)
      });
    } catch (err) {
      console.error("Firebase verified session exchange failed:", err);
      return res.status(401).json({ error: "Firebase sign-in verification failed." });
    }
  });
  app2.post("/api/auth/password-register", async (req, res) => {
    if (!isSqlMode()) {
      return res.status(400).json({ error: "SQL database is not active." });
    }
    try {
      await ensureNeonSchema();
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      const name = String(req.body?.name || "").trim();
      const username = String(req.body?.username || "").trim();
      if (!email || !email.includes("@")) {
        return res.status(400).json({ error: "Enter a valid email address." });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters." });
      }
      const bootstrapRow = await getDocumentRow("systemSettings", "bootstrap");
      if (!bootstrapRow.exists) {
        return res.status(403).json({ error: "Complete first-time installation before registering staff accounts." });
      }
      const existing = await queryCollectionRows("users", [{ field: "email", op: "==", value: email }]);
      if (existing.length > 0) {
        return res.status(409).json({ error: "An account with this email already exists. Please sign in instead." });
      }
      const uid = `usr_${crypto3.randomBytes(10).toString("hex")}`;
      const nowMs = Date.now();
      const deadlineMs = nowMs + 5 * 60 * 1e3;
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const deadlineObj = { __type: "timestamp", iso: new Date(deadlineMs).toISOString(), ms: deadlineMs };
      const created = await runInSqlTransaction(
        (tx) => upsertDocumentWithTx(
          tx,
          "users",
          uid,
          {
            uid,
            name: name || username || email.split("@")[0],
            username: username || email.split("@")[0],
            email,
            photoURL: "",
            role: "staff",
            status: "pending_token",
            schoolId: null,
            selectedYear: (/* @__PURE__ */ new Date()).getFullYear(),
            tokenDeadlineAt: deadlineObj,
            passwordHash: hashPassword(password),
            authProvider: "password",
            createdAt: nowObj,
            lastLoginAt: nowObj
          },
          "set"
        )
      );
      broadcastCollectionUpdates(["users"]);
      const token = signSessionToken({
        uid,
        email,
        name: String(created.name || ""),
        authSource: "password"
      });
      return res.json({
        token,
        user: {
          uid,
          email,
          displayName: String(created.name || ""),
          photoURL: "",
          providerData: [{ providerId: "password" }]
        },
        profile: sanitizeUserDoc(created)
      });
    } catch (err) {
      console.error("SQL password register error:", err);
      return res.status(500).json({ error: "Registration failed." });
    }
  });
  app2.post("/api/auth/change-password", requireAuth, async (req, res) => {
    if (!isSqlMode()) {
      return res.status(400).json({ error: "Password updates use Firebase Auth on Firebase mode." });
    }
    try {
      const uid = req.authUser.uid;
      const currentPassword = String(req.body?.currentPassword || "");
      const newPassword = String(req.body?.newPassword || "");
      if (newPassword.length < 6) {
        return res.status(400).json({ error: "New password must be at least 6 characters." });
      }
      const userRow = await getDocumentRow("users", uid);
      if (!userRow.exists || !userRow.data) {
        return res.status(404).json({ error: "Account not found." });
      }
      if (userRow.data.passwordHash) {
        if (!verifyPassword(currentPassword, String(userRow.data.passwordHash))) {
          return res.status(403).json({ error: "Current password is incorrect." });
        }
      }
      await runInSqlTransaction(
        (tx) => upsertDocumentWithTx(
          tx,
          "users",
          uid,
          { passwordHash: hashPassword(newPassword), updatedAt: { __type: "serverTimestamp" } },
          "merge"
        )
      );
      return res.json({ ok: true });
    } catch (err) {
      console.error("Change password error:", err);
      return res.status(500).json({ error: "Failed to update password." });
    }
  });
  app2.post("/api/admin/update-auth-config", requireAuth, async (req, res) => {
    const cfg = loadRuntimeInstallConfig();
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const googleClientId = String(req.body?.googleClientId ?? cfg.googleClientId ?? "").trim();
      let firebaseConfig = cfg.firebaseConfig || null;
      if (req.body?.firebaseConfig === null) {
        firebaseConfig = null;
      } else if (req.body?.firebaseConfig) {
        firebaseConfig = validateFirebaseConfigInput(req.body.firebaseConfig);
        await verifyFirebaseLiveConfig(firebaseConfig);
      }
      const saved = saveRuntimeInstallConfig({
        ...cfg,
        installed: true,
        googleClientId,
        firebaseConfig
      });
      return res.json({ ok: true, install: getPublicInstallInfo(saved) });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to update auth config.";
      return res.status(400).json({ error: message });
    }
  });
  app2.get("/api/db/status", async (_req, res) => {
    const cfg = loadRuntimeInstallConfig();
    const provider = cfg.provider;
    if (provider === "none") {
      return res.json({
        provider: "none",
        neonConfigured: false,
        sqlConfigured: false,
        firebaseConfigured: false,
        schemaReady: false,
        installed: false,
        failoverActive: false,
        sqliteMirrorReady: false
      });
    }
    const sqlConfigured = isSqlMode();
    if (!sqlConfigured) {
      await getSqliteMirrorDb().catch(() => {
      });
      const fbReady = Boolean(cfg.firebaseConfig?.apiKey && cfg.firebaseConfig?.projectId);
      return res.json({
        provider: "firebase",
        neonConfigured: false,
        sqlConfigured: false,
        firebaseConfigured: fbReady,
        schemaReady: fbReady,
        installed: cfg.installed,
        failoverActive: false,
        sqliteMirrorReady: true
      });
    }
    try {
      await ensureNeonSchema();
      return res.json({
        provider,
        neonConfigured: provider === "neon",
        sqlConfigured: true,
        firebaseConfigured: Boolean(cfg.firebaseConfig?.apiKey && cfg.firebaseConfig?.projectId),
        schemaReady: true,
        installed: cfg.installed,
        failoverActive: isPrimaryFailoverActive(),
        sqliteMirrorReady: true
      });
    } catch (err) {
      console.error("SQL connection check failed:", err);
      return res.status(503).json({
        provider,
        neonConfigured: provider === "neon",
        sqlConfigured: true,
        firebaseConfigured: false,
        schemaReady: false,
        installed: cfg.installed,
        failoverActive: isPrimaryFailoverActive(),
        sqliteMirrorReady: true,
        error: `Unable to connect to ${provider} database.`
      });
    }
  });
  app2.get("/api/db/events", requireAuth, async (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: "connected", at: Date.now() })}

`);
    const clientEntry = { res, isSuperAdmin: isAuthorizedSuperAdminRequest(req) };
    sseClients.add(clientEntry);
    if (clientEntry.isSuperAdmin && latestSyncProgress?.active) {
      res.write(`data: ${JSON.stringify({ type: "sync_progress", ...latestSyncProgress })}

`);
    }
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(clientEntry);
      }
    }, 25e3);
    req.on("close", () => {
      clearInterval(keepAlive);
      sseClients.delete(clientEntry);
    });
  });
  app2.post("/api/db/query", requireAuth, async (req, res) => {
    if (getActiveDbProvider() === "none") {
      return res.status(503).json({ error: "Database is not configured." });
    }
    try {
      const { collection: collectionName, filters = [] } = req.body || {};
      if (typeof collectionName !== "string" || !COLLECTION_TABLE_MAP[collectionName]) {
        return res.status(400).json({ error: "Invalid collection name." });
      }
      if (!Array.isArray(filters)) {
        return res.status(400).json({ error: "Invalid query filters." });
      }
      const rows = await queryCollectionRows(collectionName, filters);
      const effectiveUid = req.callerProfileDocId || req.authUser.uid;
      const visible = filterReadableRows(
        collectionName,
        rows,
        effectiveUid,
        req.callerProfile
      );
      return res.json({ docs: visible });
    } catch (err) {
      console.error("SQL query failed:", err);
      const message = err instanceof Error ? err.message : "Database query failed.";
      return res.status(500).json({ error: message || "Database query failed." });
    }
  });
  app2.post("/api/db/doc", requireAuth, async (req, res) => {
    if (getActiveDbProvider() === "none") {
      return res.status(503).json({ error: "Database is not configured." });
    }
    try {
      const { collection: collectionName, id: docId } = req.body || {};
      if (typeof collectionName !== "string" || !COLLECTION_TABLE_MAP[collectionName]) {
        return res.status(400).json({ error: "Invalid collection name." });
      }
      if (typeof docId !== "string" || !docId) {
        return res.status(400).json({ error: "Invalid document ID." });
      }
      if (collectionName === "accessTokens" && !isApprovedSuperAdmin(req.callerProfile) && !isApprovedSchoolAdmin(req.callerProfile)) {
        const ok = checkRateLimit(`token-lookup:${req.authUser.uid}`, 25, 5 * 60 * 1e3);
        if (!ok) {
          return res.status(429).json({ error: "Too many access token attempts. Please wait a few minutes." });
        }
      }
      const effectiveUid = req.callerProfileDocId || req.authUser.uid;
      let row = await getDocumentRow(collectionName, docId);
      if (collectionName === "users" && !row.exists && (docId === req.authUser.uid || docId === effectiveUid) && req.callerProfile) {
        row = { id: effectiveUid, exists: true, data: req.callerProfile };
      }
      if (!canReadSingleDoc(collectionName, row.id, row.data, effectiveUid, req.callerProfile)) {
        return res.status(403).json({ error: "Missing or insufficient permissions." });
      }
      const safeData = collectionName === "users" ? sanitizeUserDoc(row.data) : collectionName === "accessTokens" ? sanitizeTokenDocForCaller(row.data, req.callerProfile) : row.data;
      return res.json({ id: row.id, exists: row.exists, data: safeData });
    } catch (err) {
      console.error("SQL getDoc failed:", err);
      const message = err instanceof Error ? err.message : "Database read failed.";
      return res.status(500).json({ error: message || "Database read failed." });
    }
  });
  app2.post("/api/db/mutate", requireAuth, async (req, res) => {
    if (getActiveDbProvider() === "none") {
      return res.status(503).json({ error: "Database is not configured." });
    }
    try {
      await ensureNeonSchema();
      const { op, collection: collectionName, id: requestedId, data = {} } = req.body || {};
      if (typeof collectionName !== "string" || !COLLECTION_TABLE_MAP[collectionName]) {
        return res.status(400).json({ error: "Invalid collection name." });
      }
      if (!["create", "set", "merge", "update", "delete"].includes(op)) {
        return res.status(400).json({ error: "Invalid mutation operation." });
      }
      const docId = requestedId ? String(requestedId) : generateDocId();
      const payload = typeof data === "object" && data !== null ? { ...data } : {};
      if (collectionName === "users") {
        delete payload.passwordHash;
      }
      await assertWriteAuthorized(
        collectionName,
        op,
        op === "create" && !requestedId ? "" : docId,
        payload,
        req.authUser,
        req.callerProfile,
        req.callerProfileDocId
      );
      const fastRes = await runFastSqlWriteBatch([
        {
          op,
          collectionName,
          docId,
          data: payload
        }
      ]);
      const saved = fastRes.results[0]?.data ?? null;
      broadcastCollectionUpdates([collectionName]);
      return res.json({
        id: docId,
        data: collectionName === "users" ? sanitizeUserDoc(saved) : saved,
        backgroundSyncQueued: isSqlMode()
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database write failed.";
      if (message.startsWith("Permission denied")) {
        return res.status(403).json({ error: message });
      }
      if (/^Document .+ not found\.$/i.test(message)) {
        return res.status(404).json({ error: message });
      }
      console.error("SQL mutate failed:", err);
      return res.status(500).json({ error: "Database write failed." });
    }
  });
  app2.post("/api/db/batch", requireAuth, async (req, res) => {
    if (getActiveDbProvider() === "none") {
      return res.status(503).json({ error: "Database is not configured." });
    }
    try {
      await ensureNeonSchema();
      const { operations = [] } = req.body || {};
      if (!Array.isArray(operations) || operations.length === 0) {
        return res.json({ committed: 0 });
      }
      if (operations.length > 1e3) {
        return res.status(400).json({ error: "Batch exceeds 1000 operations." });
      }
      const preparedOps = [];
      for (const item of operations) {
        if (!item || typeof item.collection !== "string" || !COLLECTION_TABLE_MAP[item.collection]) {
          return res.status(400).json({ error: "Invalid collection in batch." });
        }
        if (!["set", "merge", "update", "delete"].includes(item.op)) {
          return res.status(400).json({ error: "Invalid operation in batch." });
        }
        const docId = item.id ? String(item.id) : "";
        const payload = typeof item.data === "object" && item.data !== null ? { ...item.data } : {};
        if (item.collection === "users") delete payload.passwordHash;
        await assertWriteAuthorized(
          item.collection,
          item.op,
          docId,
          payload,
          req.authUser,
          req.callerProfile,
          req.callerProfileDocId
        );
        preparedOps.push({
          op: item.op,
          collectionName: item.collection,
          docId: docId || generateDocId(),
          data: payload
        });
      }
      const fastRes = await runFastSqlWriteBatch(preparedOps);
      broadcastCollectionUpdates(fastRes.touchedCollections);
      return res.json({
        committed: preparedOps.length,
        backgroundSyncQueued: isSqlMode()
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Batch commit failed.";
      if (message.startsWith("Permission denied")) {
        return res.status(403).json({ error: message });
      }
      console.error("SQL batch failed:", err);
      return res.status(500).json({ error: "Batch database write failed." });
    }
  });
  app2.get("/api/db/bootstrap-status", async (_req, res) => {
    if (!isSqlMode()) {
      return res.json({ installed: true });
    }
    try {
      const row = await getDocumentRow("systemSettings", "bootstrap");
      return res.json({ installed: row.exists });
    } catch (err) {
      console.error("Bootstrap status check failed:", err);
      return res.json({ installed: true });
    }
  });
  app2.post("/api/auth/sync-firebase-profile", requireAuth, async (req, res) => {
    if (getActiveDbProvider() === "none") {
      return res.json({ synced: false });
    }
    try {
      await ensureNeonSchema();
      const uid = req.authUser.uid;
      if (req.callerProfile) {
        return res.json({
          synced: true,
          id: req.callerProfileDocId || uid,
          data: sanitizeUserDoc(req.callerProfile)
        });
      }
      const existing = await getDocumentRow("users", uid);
      if (existing.exists) {
        return res.json({ synced: true, id: existing.id, data: sanitizeUserDoc(existing.data) });
      }
      const userCount = await countCollectionRows("users");
      const bootstrapRow = await getDocumentRow("systemSettings", "bootstrap");
      const profilePayload = typeof req.body?.profile === "object" && req.body.profile ? req.body.profile : null;
      const bootstrapPayload = typeof req.body?.bootstrap === "object" && req.body.bootstrap ? req.body.bootstrap : null;
      if (!profilePayload) {
        return res.json({ synced: false });
      }
      const requestedRole = String(profilePayload.role || "staff");
      const requestedStatus = String(profilePayload.status || "pending_token");
      const canBootstrapSuper = userCount === 0 && !bootstrapRow.exists && requestedRole === "super_admin" && requestedStatus === "approved";
      if (!canBootstrapSuper && (requestedRole !== "staff" || requestedStatus !== "pending_token")) {
        return res.status(403).json({ error: "Only the initial Super Admin or pending staff profile can be auto-synced on empty database." });
      }
      const saved = await runInSqlTransaction(async (tx) => {
        const upserted = await upsertDocumentWithTx(
          tx,
          "users",
          uid,
          {
            ...profilePayload,
            uid,
            email: String(req.authUser.email || profilePayload.email || "").toLowerCase()
          },
          "set"
        );
        if (canBootstrapSuper) {
          await upsertDocumentWithTx(
            tx,
            "systemSettings",
            "bootstrap",
            bootstrapPayload || {
              installed: true,
              firstSuperAdminUid: uid,
              firstSuperAdminEmail: String(req.authUser.email || "").toLowerCase(),
              migratedFromFirebase: true
            },
            "set"
          );
        }
        return upserted;
      });
      broadcastCollectionUpdates(["users", "systemSettings"]);
      return res.json({ synced: true, data: sanitizeUserDoc(saved) });
    } catch (err) {
      console.error("Profile sync failed:", err);
      return res.status(500).json({ error: "Failed to sync profile to SQL database." });
    }
  });
  app2.get("/api/admin/neon-schema", requireAuth, async (req, res) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    const requestedProvider = req.query.provider ? normalizeDbProvider(req.query.provider) : getActiveDbProvider();
    return res.json({
      provider: requestedProvider,
      sql: getSchemaSql(requestedProvider),
      tables: Object.entries(COLLECTION_TABLE_MAP).map(([collectionName, cfg]) => ({
        collection: collectionName,
        table: cfg.table
      }))
    });
  });
  app2.post("/api/admin/neon-init", requireAuth, async (req, res) => {
    if (!isSqlMode()) {
      return res.status(400).json({ error: "No SQL database is connected yet." });
    }
    try {
      await ensureNeonSchema();
      const userCount = await countCollectionRows("users");
      const bootstrapRow = await getDocumentRow("systemSettings", "bootstrap");
      if ((userCount > 0 || bootstrapRow.exists) && !isAuthorizedSuperAdminRequest(req)) {
        return res.status(403).json({ error: "Super Admin access required." });
      }
      const counts = {};
      for (const colName of Object.keys(COLLECTION_TABLE_MAP)) {
        counts[colName] = await countCollectionRows(colName);
      }
      return res.json({
        ok: true,
        provider: getActiveDbProvider(),
        tables: Object.keys(COLLECTION_TABLE_MAP).length,
        counts
      });
    } catch (err) {
      console.error("SQL init failed:", err);
      return res.status(500).json({ error: "Failed to initialize SQL tables." });
    }
  });
  app2.post("/api/admin/migrate-from-firebase", requireAuth, async (req, res) => {
    if (!isSqlMode()) {
      return res.status(400).json({ error: "No SQL database is connected yet." });
    }
    try {
      await ensureNeonSchema();
      const userCount = await countCollectionRows("users");
      const bootstrapRow = await getDocumentRow("systemSettings", "bootstrap");
      if ((userCount > 0 || bootstrapRow.exists) && !isAuthorizedSuperAdminRequest(req)) {
        return res.status(403).json({ error: "Super Admin access required." });
      }
      const collections = req.body?.collections;
      if (!collections || typeof collections !== "object") {
        return res.status(400).json({ error: "Missing collections payload." });
      }
      const importedCounts = {};
      await runInSqlTransaction(async (tx) => {
        for (const [colName, rows] of Object.entries(collections)) {
          if (!COLLECTION_TABLE_MAP[colName] || !Array.isArray(rows)) continue;
          const batchItems = [];
          for (const row of rows) {
            if (!row || typeof row !== "object") continue;
            const docObj = row;
            const docId = String(docObj.id || generateDocId());
            const payload = { ...docObj };
            delete payload.id;
            batchItems.push({ docId, data: payload });
          }
          if (batchItems.length > 0) {
            await upsertBatchDirectWithTx(tx, colName, batchItems);
          }
          importedCounts[colName] = batchItems.length;
        }
      });
      broadcastCollectionUpdates(Object.keys(importedCounts));
      return res.json({ ok: true, provider: getActiveDbProvider(), importedCounts });
    } catch (err) {
      console.error("SQL migration failed:", err);
      return res.status(500).json({ error: "Failed to migrate records into SQL database." });
    }
  });
  app2.post("/api/admin/restore-backup", requireAuth, async (req, res) => {
    if (!isSqlMode()) {
      return res.status(400).json({ error: "No SQL database is connected yet." });
    }
    try {
      await ensureNeonSchema();
      const userCount = await countCollectionRows("users");
      const bootstrapRow = await getDocumentRow("systemSettings", "bootstrap");
      if ((userCount > 0 || bootstrapRow.exists) && !isAuthorizedSuperAdminRequest(req)) {
        return res.status(403).json({ error: "Super Admin access required." });
      }
      const collections = req.body?.collections;
      const mode = req.body?.mode === "replace" ? "replace" : "merge";
      const replaceCollections = Array.isArray(req.body?.replaceCollections) ? req.body.replaceCollections.filter((name) => typeof name === "string" && Boolean(COLLECTION_TABLE_MAP[name])) : [];
      if (!collections || typeof collections !== "object") {
        return res.status(400).json({ error: "Missing collections payload." });
      }
      const callerUid = req.authUser.uid;
      const restoredCounts = {};
      const touched = /* @__PURE__ */ new Set();
      await runInSqlTransaction(async (tx) => {
        if (mode === "replace") {
          for (const colName of replaceCollections) {
            const preserve = colName === "users" ? [callerUid] : [];
            await deleteCollectionRowsWithTx(tx, colName, preserve);
            touched.add(colName);
          }
        }
        for (const [colName, rows] of Object.entries(collections)) {
          if (!COLLECTION_TABLE_MAP[colName] || !Array.isArray(rows)) continue;
          const batchItems = [];
          for (const row of rows) {
            if (!row || typeof row !== "object") continue;
            const docObj = row;
            const rawId = typeof docObj.id === "string" ? docObj.id.trim() : String(docObj.id || "").trim();
            const docId = rawId || generateDocId();
            const payload = { ...docObj };
            delete payload.id;
            if (colName === "users" && !payload.uid) {
              payload.uid = docId;
            }
            if (colName === "accessTokens" && !payload.code) {
              payload.code = docId;
            }
            batchItems.push({ docId, data: payload });
          }
          if (batchItems.length > 0) {
            await upsertBatchDirectWithTx(tx, colName, batchItems);
          }
          restoredCounts[colName] = batchItems.length;
          touched.add(colName);
        }
      });
      broadcastCollectionUpdates([...touched]);
      return res.json({ ok: true, provider: getActiveDbProvider(), mode, restoredCounts });
    } catch (err) {
      console.error("SQL backup restore failed:", err);
      return res.status(500).json({ error: "Failed to restore backup into SQL database." });
    }
  });
  function isAuthorizedSuperAdminRequest(req) {
    if (req.callerProfile) {
      return isApprovedSuperAdmin(req.callerProfile);
    }
    const cfg = loadRuntimeInstallConfig();
    return Boolean(
      cfg.provider === "firebase" && cfg.installedByEmail && req.authUser?.email?.toLowerCase() === cfg.installedByEmail.toLowerCase()
    );
  }
  function normalizeClientSnapshot(rawSnapshot) {
    const cleanSnapshot = {};
    if (!rawSnapshot || typeof rawSnapshot !== "object") return cleanSnapshot;
    for (const [colName, rows] of Object.entries(rawSnapshot)) {
      if (!COLLECTION_TABLE_MAP[colName] || !Array.isArray(rows)) continue;
      cleanSnapshot[colName] = rows.filter((r) => Boolean(r && typeof r === "object")).map((r) => {
        const id = String(r.id || generateDocId());
        const copy = { ...r };
        delete copy.id;
        const keys = Object.keys(copy);
        const unwrapped = keys.length === 1 && copy.data && typeof copy.data === "object" && !Array.isArray(copy.data) ? { ...copy.data } : copy;
        return { id, data: unwrapped };
      });
    }
    return cleanSnapshot;
  }
  function normalizeResolutionMap(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [k, v] of Object.entries(raw)) {
      if (v === "latest" || v === "external" || v === "mirror" || v === "skip") {
        out[k] = v;
      }
    }
    return out;
  }
  app2.get("/api/admin/mirror-status", requireAuth, async (req, res) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const status = await getFullMirrorSyncStatus();
      return res.json({ ok: true, ...status });
    } catch (err) {
      console.error("Failed to read mirror status:", err);
      return res.status(500).json({ error: "Failed to read SQLite backup status." });
    }
  });
  app2.post("/api/admin/sync-preview", requireAuth, async (req, res) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required to inspect database sync." });
    }
    try {
      const primaryPreviewRaw = await previewPrimaryAndMirrorSync({ emitProgress: true });
      const { primarySnapshot: preloadedPrimarySnapshot, ...primaryToBackup } = primaryPreviewRaw;
      const status = await getFullMirrorSyncStatus();
      let firestorePartner = null;
      if (req.body?.firestoreSnapshot && typeof req.body.firestoreSnapshot === "object") {
        const cleanFs = normalizeClientSnapshot(req.body.firestoreSnapshot);
        const fsPreview = await previewExternalAgainstActiveLocal(cleanFs, {
          primarySnapshot: preloadedPrimarySnapshot
        });
        firestorePartner = {
          ...fsPreview,
          projectId: status.firestoreProjectId || ""
        };
      }
      const dbTotals = {
        primary: primaryToBackup.available ? primaryToBackup.externalTotalRecords : 0,
        sqlite: status.totalMirroredRecords,
        firestore: firestorePartner ? firestorePartner.externalTotalRecords : null
      };
      const anyPendingSync = Boolean(
        primaryToBackup.hasDifferences || firestorePartner?.hasDifferences || status.pendingOutboxCount > 0
      );
      return res.json({
        ok: true,
        status,
        dbTotals,
        primaryToBackup,
        firestorePartner,
        anyPendingSync
      });
    } catch (err) {
      console.error("Sync preview failed:", err);
      return res.status(500).json({ error: "Failed to inspect database synchronization state." });
    }
  });
  app2.post("/api/admin/sync-execute", requireAuth, async (req, res) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required to execute database sync." });
    }
    try {
      const {
        approvePrimaryToBackup = true,
        approveBackupToPrimary = true,
        forceAllPrimaryToBackup = false,
        forceAllBackupToPrimary = false,
        primaryBackupResolutions = {},
        firestoreSnapshot = null,
        approveFirestoreToLocal = true,
        approveLocalToFirestore = true,
        firestoreWriteToPrimary,
        firestoreWriteToSqlite,
        forceAllFirestoreToTargets = false,
        forceAllLocalToFirestore = false,
        localSourceForFirestorePush,
        firestoreLocalResolutions = {}
      } = req.body || {};
      const hasPrimarySyncWork = Boolean(
        approvePrimaryToBackup || approveBackupToPrimary || forceAllPrimaryToBackup || forceAllBackupToPrimary || Object.keys(primaryBackupResolutions || {}).length > 0
      );
      const primaryBackupResult = hasPrimarySyncWork ? await executeApprovedPrimaryMirrorSync({
        syncPrimaryToMirror: Boolean(approvePrimaryToBackup),
        syncMirrorToPrimary: Boolean(approveBackupToPrimary),
        forceAllPrimaryToMirror: Boolean(forceAllPrimaryToBackup),
        forceAllMirrorToPrimary: Boolean(forceAllBackupToPrimary),
        resolutions: normalizeResolutionMap(primaryBackupResolutions),
        progressBasePct: 5,
        progressSpanPct: firestoreSnapshot ? 40 : 90
      }) : null;
      let firestoreSyncResult = null;
      if (firestoreSnapshot && typeof firestoreSnapshot === "object") {
        const cleanFs = normalizeClientSnapshot(firestoreSnapshot);
        const fsRes = await executeApprovedExternalIntoSqlDatabases(cleanFs, {
          syncExternalToLocal: Boolean(approveFirestoreToLocal),
          syncLocalToExternal: Boolean(approveLocalToFirestore),
          writeToPrimary: firestoreWriteToPrimary !== void 0 ? Boolean(firestoreWriteToPrimary) : void 0,
          writeToSqlite: firestoreWriteToSqlite !== void 0 ? Boolean(firestoreWriteToSqlite) : void 0,
          forceAllExternalToTargets: Boolean(forceAllFirestoreToTargets),
          forceAllLocalToExternal: Boolean(forceAllLocalToFirestore),
          localSourceForExternalPush: localSourceForFirestorePush === "sqlite" ? "sqlite" : "primary",
          resolutions: normalizeResolutionMap(firestoreLocalResolutions)
        });
        const safePush = fsRes.toPushToExternal.map((item) => {
          if (item.collectionName === "users") {
            const safeData = sanitizeUserDoc(item.data) || {};
            return { ...item, data: safeData };
          }
          return item;
        });
        firestoreSyncResult = {
          copiedToLocalCount: fsRes.copiedToLocalCount,
          copiedToPrimaryCount: fsRes.copiedToPrimaryCount,
          copiedToSqliteCount: fsRes.copiedToSqliteCount,
          updatedLocalFromConflicts: fsRes.updatedLocalFromConflicts,
          toPushToFirestore: safePush
        };
      }
      const status = await getFullMirrorSyncStatus();
      return res.json({
        ok: true,
        primaryBackupResult,
        firestoreSyncResult,
        status
      });
    } catch (err) {
      console.error("Approved database sync execution failed:", err);
      return res.status(500).json({ error: "Failed to execute approved database synchronization." });
    }
  });
  app2.post("/api/admin/sync-databases", requireAuth, async (req, res) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const syncResult = await syncPrimaryAndMirror({ reason: "manual" });
      const status = await getFullMirrorSyncStatus();
      return res.json({ ...syncResult, status });
    } catch (err) {
      console.error("Manual database sync failed:", err);
      return res.status(500).json({ error: "Failed to synchronize Primary DB and SQLite backup." });
    }
  });
  app2.get("/api/admin/sync-live-status", requireAuth, async (req, res) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const status = await getFullMirrorSyncStatus();
      return res.json({
        ok: true,
        progress: latestSyncProgress,
        pendingOutboxCount: status.pendingOutboxCount,
        failoverActive: status.failoverActive
      });
    } catch {
      return res.json({ ok: true, progress: latestSyncProgress, pendingOutboxCount: 0, failoverActive: false });
    }
  });
  app2.post("/api/admin/flush-background-sync", requireAuth, async (req, res) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      await flushBackgroundPrimaryQueue();
      const status = await getFullMirrorSyncStatus();
      return res.json({ ok: true, status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : "Flush failed." });
    }
  });
  app2.get("/api/admin/download-sqlite-backup", requireAuth, async (req, res) => {
    const cfg = loadRuntimeInstallConfig();
    if (!isApprovedSuperAdmin(req.callerProfile)) {
      const canFallbackEmail = cfg.provider === "firebase" && cfg.installedByEmail && req.authUser?.email?.toLowerCase() === cfg.installedByEmail.toLowerCase();
      if (!canFallbackEmail) {
        return res.status(403).json({ error: "Super Admin access required." });
      }
    }
    try {
      await getSqliteMirrorDb();
      const backupPath = getSqliteBackupFilePath();
      flushPendingSqlitePersistsSync(backupPath);
      if (!fs5.existsSync(backupPath)) {
        return res.status(404).json({ error: "SQLite backup file has not been initialized yet." });
      }
      return res.download(backupPath, "school-fees-backup.sqlite");
    } catch (err) {
      console.error("SQLite backup download failed:", err);
      return res.status(500).json({ error: "Failed to prepare SQLite backup file." });
    }
  });
  app2.post("/api/admin/generate-migration-sql", requireAuth, async (req, res) => {
    const cfg = loadRuntimeInstallConfig();
    if (!isApprovedSuperAdmin(req.callerProfile)) {
      const canFallbackEmail = cfg.provider === "firebase" && cfg.installedByEmail && req.authUser?.email?.toLowerCase() === cfg.installedByEmail.toLowerCase();
      if (!canFallbackEmail) {
        return res.status(403).json({ error: "Super Admin access required." });
      }
    }
    try {
      const result = generateMigrationSql({
        dialect: req.body?.dialect,
        defaultSchoolId: req.body?.defaultSchoolId,
        defaultYear: req.body?.defaultYear,
        tables: req.body?.tables
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to generate migration SQL.";
      return res.status(400).json({ error: message });
    }
  });
  app2.post("/api/mirror/replicate", requireAuth, async (req, res) => {
    try {
      const { operations = [], snapshot } = req.body || {};
      const mirrorOps = [];
      if (snapshot && typeof snapshot === "object") {
        const cfg = loadRuntimeInstallConfig();
        const isAllowedFullSnapshot = isApprovedSuperAdmin(req.callerProfile) || cfg.installedByEmail && req.authUser?.email?.toLowerCase() === cfg.installedByEmail.toLowerCase();
        if (!isAllowedFullSnapshot) {
          return res.status(403).json({ error: "Super Admin access required for full snapshot sync." });
        }
        const cleanSnapshot = {};
        for (const [colName, rows] of Object.entries(snapshot)) {
          if (!COLLECTION_TABLE_MAP[colName] || !Array.isArray(rows)) continue;
          cleanSnapshot[colName] = rows.filter((r) => Boolean(r && typeof r === "object")).map((r) => {
            const id = String(r.id || generateDocId());
            const copy = { ...r };
            delete copy.id;
            return { id, data: copy };
          });
        }
        const diff = await reconcileBidirectionalSnapshot(cleanSnapshot);
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const nextStates = {
          last_pull_at: nowIso,
          last_sync_at: nowIso,
          last_primary_ok_at: nowIso,
          last_primary_error: ""
        };
        if (diff.pushedToPrimaryCount > 0) {
          nextStates.last_push_at = nowIso;
        }
        await setMirrorStates(nextStates);
        const safePushItems = diff.toPushToPrimary.map((item) => {
          if (item.collectionName === "users") {
            const safeData = { ...item.data };
            delete safeData.passwordHash;
            return { ...item, data: safeData };
          }
          return item;
        });
        return res.json({
          ok: true,
          upserted: diff.upsertedToMirror,
          upsertedToMirror: diff.upsertedToMirror,
          deleted: 0,
          pushedToPrimaryCount: safePushItems.length,
          toPushToPrimary: safePushItems
        });
      }
      if (!Array.isArray(operations) || operations.length === 0) {
        return res.json({ ok: true, applied: 0 });
      }
      if (operations.length > 500) {
        return res.status(400).json({ error: "Mirror batch exceeds 500 operations." });
      }
      for (const item of operations) {
        if (!item || typeof item.collection !== "string" || !COLLECTION_TABLE_MAP[item.collection]) continue;
        const docId = String(item.id || "").trim();
        if (!docId) continue;
        const opType = item.op === "delete" ? "delete" : item.op === "cache" ? "cache" : "upsert";
        const payload = item.data && typeof item.data === "object" ? { ...item.data } : {};
        delete payload.passwordHash;
        if (opType === "cache") {
          if (!canReadSingleDoc(item.collection, docId, payload, req.authUser.uid, req.callerProfile)) {
            continue;
          }
          if (item.collection === "users" && !isApprovedSuperAdmin(req.callerProfile) && docId !== req.authUser.uid) {
            continue;
          }
          mirrorOps.push({ op: "upsert", collectionName: item.collection, docId, data: payload });
          continue;
        }
        const writeOp = opType === "delete" ? "delete" : "set";
        try {
          await assertWriteAuthorized(
            item.collection,
            writeOp,
            docId,
            payload,
            req.authUser,
            req.callerProfile
          );
        } catch {
          continue;
        }
        if (opType === "delete") {
          mirrorOps.push({ op: "delete", collectionName: item.collection, docId });
        } else {
          mirrorOps.push({ op: "upsert", collectionName: item.collection, docId, data: payload });
        }
      }
      if (mirrorOps.length > 0) {
        await applyMirrorOps(mirrorOps, { queueOutbox: false });
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        await setMirrorStates({ last_sync_at: nowIso, last_primary_ok_at: nowIso });
      }
      return res.json({ ok: true, applied: mirrorOps.length });
    } catch (err) {
      console.error("Mirror replication failed:", err);
      return res.status(500).json({ error: "Failed to replicate records into SQLite backup." });
    }
  });
  app2.get("/api/mirror/outbox", requireAuth, async (req, res) => {
    try {
      const items = await getMirrorOutboxItems(500);
      if (isApprovedSuperAdmin(req.callerProfile)) {
        return res.json({ items });
      }
      const userSchoolId = req.callerProfile?.schoolId;
      const scoped = items.filter((item) => {
        if (item.op === "delete_collection") return false;
        const targetSchool = item.payload?.schoolId;
        return Boolean(userSchoolId && targetSchool && targetSchool === userSchoolId);
      });
      return res.json({ items: scoped });
    } catch (err) {
      console.error("Failed to fetch mirror outbox:", err);
      return res.status(500).json({ error: "Failed to load pending sync queue." });
    }
  });
  app2.post("/api/mirror/ack-outbox", requireAuth, async (req, res) => {
    try {
      const rawSeqs = Array.isArray(req.body?.seqs) ? req.body.seqs.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0) : [];
      if (!rawSeqs.length) {
        return res.json({ ok: true, acked: 0 });
      }
      let allowedSeqs = rawSeqs;
      if (!isApprovedSuperAdmin(req.callerProfile)) {
        const userSchoolId = req.callerProfile?.schoolId;
        if (!userSchoolId) {
          return res.status(403).json({ error: "Permission denied acknowledging sync outbox." });
        }
        const items = await getMirrorOutboxItems(500);
        const ownedSet = new Set(
          items.filter((item) => item.op !== "delete_collection" && item.payload?.schoolId === userSchoolId).map((item) => item.seq)
        );
        allowedSeqs = rawSeqs.filter((seq) => ownedSet.has(seq));
      }
      if (allowedSeqs.length > 0) {
        await deleteMirrorOutboxSeqs(allowedSeqs);
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        await setMirrorStates({ last_push_at: nowIso, last_sync_at: nowIso });
      }
      return res.json({ ok: true, acked: allowedSeqs.length });
    } catch (err) {
      console.error("Failed to acknowledge mirror outbox:", err);
      return res.status(500).json({ error: "Failed to acknowledge synced queue items." });
    }
  });
  function sanitizeDeployZipName(filename = "school-fees-server.zip") {
    if (filename === "school-fees-backend.zip") return "school-fees-backend.zip";
    if (filename === "school-fees-frontend.zip") return "school-fees-frontend.zip";
    return "school-fees-server.zip";
  }
  function resolveDeployZipPath(filename = "school-fees-server.zip") {
    const safeName = sanitizeDeployZipName(filename);
    const candidates = [
      path5.resolve(process.cwd(), "deploy", safeName),
      path5.resolve(path5.dirname(fileURLToPath4(import.meta.url)), "..", "deploy", safeName)
    ];
    return candidates.find((p) => fs5.existsSync(p)) || null;
  }
  async function handleDeployZipDownload(req, res, filename = "school-fees-server.zip") {
    const cfg = loadRuntimeInstallConfig();
    if (cfg.installed) {
      const ticketParam = typeof req.query?.ticket === "string" ? req.query.ticket.trim() : "";
      const validTicket = ticketParam ? verifyDeployDownloadTicket(ticketParam) : null;
      if (!validTicket) {
        const header = req.headers.authorization || "";
        if (!header.startsWith("Bearer ")) {
          return res.status(401).json({ error: "Unauthorized: Super Admin sign-in or download ticket required." });
        }
        const token = header.slice("Bearer ".length).trim();
        if (!token) {
          return res.status(401).json({ error: "Unauthorized: empty auth token." });
        }
        try {
          const caller = await verifyIncomingToken(token);
          req.authUser = caller;
          try {
            const userRow = await getDocumentRow("users", caller.uid);
            req.callerProfile = userRow.exists ? userRow.data : null;
          } catch {
            req.callerProfile = null;
          }
          if (!isAuthorizedSuperAdminRequest(req)) {
            return res.status(403).json({ error: "Super Admin access required." });
          }
        } catch {
          return res.status(401).json({ error: "Unauthorized: invalid or expired auth token." });
        }
      }
    }
    const downloadName = sanitizeDeployZipName(filename);
    const found = resolveDeployZipPath(downloadName);
    if (!found) {
      return res.status(404).json({ error: "Deployment archive not found. Build with npm run build && npm run package:deploy." });
    }
    return res.download(found, downloadName);
  }
  app2.post("/api/download/deploy-zip-ticket", requireAuth, (req, res) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    if (!resolveDeployZipPath()) {
      return res.status(404).json({ error: "Deployment archive not found." });
    }
    const ticket = signDeployDownloadTicket(req.authUser.uid, 600);
    return res.json({
      ticket,
      expiresInSeconds: 600,
      downloadPath: `/download/school-fees-server.zip?ticket=${encodeURIComponent(ticket)}`
    });
  });
  app2.get(
    "/api/download/deploy-zip",
    (req, res) => handleDeployZipDownload(req, res, "school-fees-server.zip")
  );
  app2.get(
    "/download/school-fees-server.zip",
    (req, res) => handleDeployZipDownload(req, res, "school-fees-server.zip")
  );
  app2.get(
    "/api/download/backend-zip",
    (req, res) => handleDeployZipDownload(req, res, "school-fees-backend.zip")
  );
  app2.get(
    "/download/school-fees-backend.zip",
    (req, res) => handleDeployZipDownload(req, res, "school-fees-backend.zip")
  );
  app2.get(
    "/api/download/frontend-zip",
    (req, res) => handleDeployZipDownload(req, res, "school-fees-frontend.zip")
  );
  app2.get(
    "/download/school-fees-frontend.zip",
    (req, res) => handleDeployZipDownload(req, res, "school-fees-frontend.zip")
  );
  app2.all("/api/*", (_req, res) => {
    return res.status(404).json({ error: "API endpoint not found." });
  });
  if (exposeRootStatus) {
    app2.get("/", (_req, res) => {
      return res.json({
        ok: true,
        service: "school-fees-backend",
        provider: getActiveDbProvider(),
        apiPrefix: "/api"
      });
    });
  }
  return app2;
}

// backend/server.ts
var backendDir = path6.dirname(fileURLToPath5(import.meta.url));
var backendEnvPath = path6.join(backendDir, ".env");
var backendEnvExamplePath = path6.join(backendDir, ".env.example");
var rootEnvPath = path6.resolve(backendDir, "..", ".env");
try {
  if (!fs6.existsSync(backendEnvPath) && fs6.existsSync(backendEnvExamplePath)) {
    fs6.copyFileSync(backendEnvExamplePath, backendEnvPath);
  }
} catch {
}
dotenv.config({ path: backendEnvPath });
if (fs6.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}
var candidateDistDirs = [
  process.env.DIST_DIR ? path6.resolve(process.env.DIST_DIR) : "",
  path6.resolve(backendDir, "..", "frontend", "dist"),
  path6.resolve(backendDir, "..", "dist"),
  path6.resolve(backendDir, "dist"),
  path6.resolve(process.cwd(), "frontend", "dist"),
  path6.resolve(process.cwd(), "dist"),
  path6.resolve(process.cwd(), "..", "frontend", "dist"),
  path6.resolve(process.cwd(), "..", "dist")
].filter(Boolean);
var distDir = candidateDistDirs.find((dir) => fs6.existsSync(path6.join(dir, "index.html"))) || "";
var distIndex = distDir ? path6.join(distDir, "index.html") : "";
var shouldServeDist = process.env.SERVE_DIST !== "false" && Boolean(distIndex);
var app = createBackendApp({ exposeRootStatus: !shouldServeDist });
if (shouldServeDist) {
  app.use(express2.static(distDir));
  app.get("*", (_req, res) => {
    return res.sendFile(distIndex);
  });
}
var preferredPort = Number(process.env.PORT || 4e3);
var allowPortFallback = process.env.AUTO_PORT_FALLBACK !== "false" && !process.env.PASSENGER_APP_ENV && !process.env.PASSENGER_BASE_URI;
function getBackendApiLinks(targetPort) {
  const localLinks = [`http://localhost:${targetPort}`, `http://127.0.0.1:${targetPort}`];
  const networkLinks = [];
  try {
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      if (!Array.isArray(entries)) continue;
      for (const iface of entries) {
        const isIpv4 = iface.family === "IPv4" || iface.family === 4;
        if (!isIpv4 || iface.internal || !iface.address || iface.address.startsWith("169.254.")) continue;
        const url = `http://${iface.address}:${targetPort}`;
        if (!networkLinks.includes(url)) {
          networkLinks.push(url);
        }
      }
    }
  } catch {
  }
  return { localLinks, networkLinks };
}
function printStartupBanner(targetPort, bindHost) {
  const modeLabel = shouldServeDist ? `Frontend (dist) + Backend API (${distDir})` : "Standalone Backend API Server (/api only)";
  const { localLinks, networkLinks } = getBackendApiLinks(targetPort);
  console.log("");
  console.log("==================================================================");
  console.log("  School Fees Backend API Server is RUNNING");
  console.log("==================================================================");
  console.log(`  Mode         : ${modeLabel}`);
  console.log(`  Database     : ${getActiveDbProvider()}`);
  console.log(`  Listening    : ${bindHost || "0.0.0.0 + ::"} port ${targetPort}`);
  console.log("");
  console.log("  Local Backend API Link(s) (paste in Frontend if needed):");
  for (const link of localLinks) {
    console.log(`    -> ${link}`);
  }
  if (networkLinks.length > 0) {
    console.log("");
    console.log("  Network / Server IP Backend API Link(s):");
    for (const link of networkLinks) {
      console.log(`    -> ${link}`);
    }
  }
  console.log("");
  console.log(`  Health Check : http://localhost:${targetPort}/api/health`);
  console.log("  Tip          : Same-server frontend connects automatically.");
  console.log("                 If separated, enter any API link above in Frontend.");
  console.log("==================================================================");
  console.log("");
}
async function isExistingSchoolFeesServer(targetPort) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`http://127.0.0.1:${targetPort}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const json = await res.json().catch(() => null);
    return Boolean(json?.ok && json?.service === "school-fees-backend");
  } catch {
    return false;
  }
}
function listenWithFallback(targetPort, maxFallbackPort, forceIpv4Only = false) {
  const explicitHost = String(process.env.HOST || "").trim();
  const bindHost = explicitHost || (forceIpv4Only ? "0.0.0.0" : void 0);
  const onListening = () => {
    if (targetPort !== preferredPort) {
      console.warn(
        `Note: Port ${preferredPort} was busy, so School Fees Backend switched to port ${targetPort}. Update Nginx proxy_pass to http://127.0.0.1:${targetPort} OR free port ${preferredPort}.`
      );
    }
    printStartupBanner(targetPort, bindHost);
  };
  const server = bindHost ? app.listen(targetPort, bindHost, onListening) : app.listen(targetPort, onListening);
  server.on("error", async (err) => {
    if (!forceIpv4Only && !explicitHost && (err?.code === "EAFNOSUPPORT" || err?.code === "EADDRNOTAVAIL")) {
      listenWithFallback(targetPort, maxFallbackPort, true);
      return;
    }
    if (err?.code === "EADDRINUSE") {
      const alreadyOurs = await isExistingSchoolFeesServer(targetPort);
      if (alreadyOurs) {
        const { localLinks, networkLinks } = getBackendApiLinks(targetPort);
        console.error(
          `
Port ${targetPort} is ALREADY running School Fees Backend API!
  Local API Link : ${localLinks[0]}
` + (networkLinks[0] ? `  Server API Link: ${networkLinks[0]}
` : "") + `Stop the existing process (e.g. 'pm2 stop school-fees-backend') or set another PORT in backend/.env.
`
        );
        process.exit(1);
      }
      if (allowPortFallback && targetPort < maxFallbackPort) {
        console.warn(`Port ${targetPort} is in use by another program. Trying port ${targetPort + 1}...`);
        listenWithFallback(targetPort + 1, maxFallbackPort, forceIpv4Only);
        return;
      }
      console.error(
        `
Port ${targetPort} is already in use by another program.
Change PORT=4000 to another port (e.g. PORT=4500) in backend/.env, or stop the app using port ${targetPort}.
`
      );
      process.exit(1);
    }
    console.error("Server startup error:", err);
    process.exit(1);
  });
}
listenWithFallback(preferredPort, preferredPort + 10);
