import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type DbProvider = "none" | "sqlite" | "neon" | "supabase" | "postgres" | "mysql" | "firebase";

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

export interface BackupDbTarget {
  provider: DbProvider;
  connectionUrl?: string;
  ssl?: boolean;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  firebaseConfig?: FirebaseWebConfig | null;
}

export interface BulkSmsConfig {
  endpointUrl: string;
  apiKey: string;
  senderId: string;
  messageTemplate: string;
  useIdempotencyKey: boolean;
  updatedAt?: string;
}

export interface RuntimeInstallConfig {
  installed: boolean;
  provider: DbProvider;
  connectionUrl?: string;
  ssl?: boolean;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  firebaseConfig?: FirebaseWebConfig | null;
  backupDatabases?: BackupDbTarget[];
  googleClientId?: string;
  allowedOrigins?: string[];
  gitRepoUrl?: string;
  gitBranch?: string;
  bulkSmsConfig?: BulkSmsConfig | null;
  installedAt?: string;
  installedByEmail?: string;
}

export interface SqlConnectionInput {
  provider: DbProvider;
  connectionUrl?: string;
  host?: string;
  port?: string | number;
  database?: string;
  username?: string;
  password?: string;
  ssl?: boolean;
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = process.env.RUNTIME_CONFIG_DIR
  ? path.resolve(process.env.RUNTIME_CONFIG_DIR)
  : MODULE_DIR;
const ENC_FILE_PATH = path.resolve(RUNTIME_DIR, ".runtime-install.enc");
const KEY_FILE_PATH = path.resolve(RUNTIME_DIR, ".runtime-install.key");
const LEGACY_CWD_ENC_PATH = path.resolve(process.cwd(), ".runtime-install.enc");
const LEGACY_CWD_KEY_PATH = path.resolve(process.cwd(), ".runtime-install.key");

declare global {
  var _cachedRuntimeInstallConfig: RuntimeInstallConfig | undefined;
  var _ephemeralMasterKey: Buffer | undefined;
}

function resolveKeyFilePath(): string {
  if (!fs.existsSync(KEY_FILE_PATH) && fs.existsSync(LEGACY_CWD_KEY_PATH) && KEY_FILE_PATH !== LEGACY_CWD_KEY_PATH) {
    return LEGACY_CWD_KEY_PATH;
  }
  return KEY_FILE_PATH;
}

function getMasterKey(): Buffer {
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
    fs.writeFileSync(KEY_FILE_PATH, generated.toString("hex"), { mode: 0o600 });
    global._ephemeralMasterKey = generated;
    return generated;
  } catch {
    global._ephemeralMasterKey = crypto.randomBytes(32);
    return global._ephemeralMasterKey;
  }
}

function encryptJson(data: unknown): string {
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
    payload: encrypted.toString("base64"),
  });
}

function decryptJson<T>(raw: string): T | null {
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
    return JSON.parse(decrypted.toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function normalizeDbProvider(raw: unknown): DbProvider {
  const val = String(raw || "").trim().toLowerCase();
  if (
    val === "sqlite" ||
    val === "neon" ||
    val === "supabase" ||
    val === "postgres" ||
    val === "mysql" ||
    val === "firebase"
  ) {
    return val;
  }
  if (val === "sqlite3") return "sqlite";
  if (val === "postgresql") return "postgres";
  return "none";
}

export function resolveSqliteFilePath(rawInput?: string, { allowOutsideRuntime = false } = {}): string {
  let cleaned = String(rawInput || "")
    .trim()
    .replace(/^['"]+|['"]+$/g, "")
    .trim();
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

export function extractSqlitePathFromUrl(connectionUrl: string): string {
  return resolveSqliteFilePath(connectionUrl, { allowOutsideRuntime: true });
}

export function isLocalHostName(hostname: string): boolean {
  const clean = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    clean === "localhost" ||
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean === "0.0.0.0" ||
    clean === "host.docker.internal" ||
    clean.endsWith(".local")
  );
}

export function isLocalDatabaseUrl(connectionUrl: string): boolean {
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

export function resolveSslPreference(connectionUrl: string, explicitSsl?: boolean): boolean {
  const raw = String(connectionUrl || "").trim();
  try {
    const normalized = raw.replace(/^mysql2:\/\//i, "mysql://").replace(/^postgres:\/\//i, "postgresql://");
    const parsed = new URL(normalized);
    const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();
    const sslParam = (parsed.searchParams.get("ssl") || "").toLowerCase();
    if (sslMode === "disable" || sslParam === "false" || sslParam === "0") {
      return false;
    }
    if (
      sslMode === "require" ||
      sslMode === "verify-full" ||
      sslMode === "verify-ca" ||
      sslParam === "true" ||
      sslParam === "1"
    ) {
      return true;
    }
  } catch {
    // Fall back to hostname heuristic below.
  }
  if (isLocalDatabaseUrl(raw)) {
    return false;
  }
  return explicitSsl !== undefined ? Boolean(explicitSsl) : true;
}

export function buildSqlConnectionUrl(input: SqlConnectionInput): string {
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
  const auth = password
    ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}`
    : encodeURIComponent(username);
  const sslQuery =
    input.ssl && input.provider !== "mysql" && !isLocalHostName(host) ? "?sslmode=require" : "";
  return `${scheme}://${auth}@${host}:${port}/${encodeURIComponent(database)}${sslQuery}`;
}

export function loadRuntimeInstallConfig(): RuntimeInstallConfig {
  const envPostgresUrl = String(process.env.DATABASE_URL || "").trim();
  const envMysqlUrl = String(process.env.MYSQL_URL || "").trim();
  const envSqlitePath = String(process.env.SQLITE_PATH || "").trim();
  const envProviderRaw = String(process.env.DB_PROVIDER || "").trim();
  const envGoogleClientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();

  const readEncPath = fs.existsSync(ENC_FILE_PATH)
    ? ENC_FILE_PATH
    : fs.existsSync(LEGACY_CWD_ENC_PATH)
      ? LEGACY_CWD_ENC_PATH
      : "";

  let stored: RuntimeInstallConfig | null = global._cachedRuntimeInstallConfig || null;
  if (!stored && readEncPath) {
    try {
      const raw = fs.readFileSync(readEncPath, "utf8");
      stored = decryptJson<RuntimeInstallConfig>(raw);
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
      backupDatabases: Array.isArray(stored?.backupDatabases) ? stored.backupDatabases : [],
      gitRepoUrl: stored?.gitRepoUrl || "",
      gitBranch: stored?.gitBranch || "",
      bulkSmsConfig: stored?.bulkSmsConfig || null,
      installedAt: stored?.installedAt || "",
      installedByEmail: stored?.installedByEmail || "",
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
      backupDatabases: Array.isArray(stored?.backupDatabases) ? stored.backupDatabases : [],
      gitRepoUrl: stored?.gitRepoUrl || "",
      gitBranch: stored?.gitBranch || "",
      bulkSmsConfig: stored?.bulkSmsConfig || null,
      installedAt: stored?.installedAt || "",
      installedByEmail: stored?.installedByEmail || "",
    };
  }

  if (envPostgresUrl && !envPostgresUrl.includes("MY_DATABASE_URL")) {
    const inferredProvider: DbProvider = envProviderRaw
      ? normalizeDbProvider(envProviderRaw)
      : envPostgresUrl.includes("neon.tech")
        ? "neon"
        : envPostgresUrl.includes("supabase")
          ? "supabase"
          : "postgres";
    return {
      installed: true,
      provider: inferredProvider,
      connectionUrl: envPostgresUrl,
      ssl: stored?.ssl ?? resolveSslPreference(envPostgresUrl),
      supabaseUrl: stored?.supabaseUrl || "",
      supabaseAnonKey: stored?.supabaseAnonKey || "",
      googleClientId: envGoogleClientId || stored?.googleClientId || "",
      firebaseConfig: stored?.firebaseConfig || null,
      backupDatabases: Array.isArray(stored?.backupDatabases) ? stored.backupDatabases : [],
      gitRepoUrl: stored?.gitRepoUrl || "",
      gitBranch: stored?.gitBranch || "",
      bulkSmsConfig: stored?.bulkSmsConfig || null,
      installedAt: stored?.installedAt || "",
      installedByEmail: stored?.installedByEmail || "",
    };
  }

  if (stored) {
    return {
      ...stored,
      backupDatabases: Array.isArray(stored.backupDatabases) ? stored.backupDatabases : [],
      googleClientId: envGoogleClientId || stored.googleClientId || "",
      gitRepoUrl: stored.gitRepoUrl || "",
      gitBranch: stored.gitBranch || "",
      bulkSmsConfig: stored.bulkSmsConfig || null,
    };
  }

  return {
    installed: false,
    provider: envProviderRaw ? normalizeDbProvider(envProviderRaw) : "none",
    googleClientId: envGoogleClientId || "",
    firebaseConfig: null,
    backupDatabases: [],
    bulkSmsConfig: null,
  };
}

function sanitizeBackupDatabases(rawList: unknown): BackupDbTarget[] {
  if (!Array.isArray(rawList)) return [];
  const out: BackupDbTarget[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const raw = item as BackupDbTarget;
    const provider = normalizeDbProvider(raw.provider);
    if (provider === "none") continue;
    out.push({
      provider,
      connectionUrl: raw.connectionUrl ? String(raw.connectionUrl).trim() : undefined,
      ssl: raw.ssl !== undefined ? Boolean(raw.ssl) : undefined,
      supabaseUrl: raw.supabaseUrl ? String(raw.supabaseUrl).trim() : undefined,
      supabaseAnonKey: raw.supabaseAnonKey ? String(raw.supabaseAnonKey).trim() : undefined,
      firebaseConfig: raw.firebaseConfig || null,
    });
  }
  return out;
}

export function saveRuntimeInstallConfig(next: RuntimeInstallConfig): RuntimeInstallConfig {
  const sanitized: RuntimeInstallConfig = {
    installed: Boolean(next.installed),
    provider: normalizeDbProvider(next.provider),
    connectionUrl: next.connectionUrl ? String(next.connectionUrl).trim() : undefined,
    ssl: next.ssl !== undefined ? Boolean(next.ssl) : undefined,
    supabaseUrl: next.supabaseUrl ? String(next.supabaseUrl).trim() : undefined,
    supabaseAnonKey: next.supabaseAnonKey ? String(next.supabaseAnonKey).trim() : undefined,
    firebaseConfig: next.firebaseConfig || null,
    backupDatabases: sanitizeBackupDatabases(next.backupDatabases),
    googleClientId: next.googleClientId ? String(next.googleClientId).trim() : "",
    allowedOrigins: Array.isArray(next.allowedOrigins)
      ? [...new Set(next.allowedOrigins.map((o) => String(o || "").trim().replace(/\/+$/, "")).filter(Boolean))]
      : undefined,
    gitRepoUrl: next.gitRepoUrl ? String(next.gitRepoUrl).trim() : "",
    gitBranch: next.gitBranch ? String(next.gitBranch).trim() : "",
    bulkSmsConfig:
      next.bulkSmsConfig && typeof next.bulkSmsConfig === "object"
        ? {
            endpointUrl: String(next.bulkSmsConfig.endpointUrl || "").trim(),
            apiKey: String(next.bulkSmsConfig.apiKey || "").trim(),
            senderId: String(next.bulkSmsConfig.senderId || "").trim(),
            messageTemplate: String(next.bulkSmsConfig.messageTemplate || "").trim(),
            useIdempotencyKey: next.bulkSmsConfig.useIdempotencyKey !== false,
            updatedAt: String(next.bulkSmsConfig.updatedAt || new Date().toISOString()),
          }
        : null,
    installedAt: next.installedAt || new Date().toISOString(),
    installedByEmail: next.installedByEmail || "",
  };

  global._cachedRuntimeInstallConfig = sanitized;
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  fs.writeFileSync(ENC_FILE_PATH, encryptJson(sanitized), { mode: 0o600 });
  return sanitized;
}

export function getPublicInstallInfo(cfg = loadRuntimeInstallConfig()) {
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
    installedAt: cfg.installedAt || "",
  };
}

const DB_PROVIDER_LABEL_MAP: Record<DbProvider, string> = {
  neon: "Neon Serverless PostgreSQL",
  supabase: "Supabase Managed PostgreSQL",
  postgres: "PostgreSQL Server",
  mysql: "MySQL / MariaDB Server",
  sqlite: "Local SQLite File Database",
  firebase: "Google Firebase Cloud Firestore",
  none: "Not Configured",
};

function formatDbTargetSummary(
  provider: DbProvider,
  connectionUrl?: string,
  firebaseConfig?: FirebaseWebConfig | null,
): string {
  if (provider === "firebase") {
    return firebaseConfig?.projectId
      ? `Firebase Project: ${firebaseConfig.projectId}`
      : "Firebase project";
  }
  if (provider === "sqlite" && connectionUrl) {
    try {
      const fullPath = extractSqlitePathFromUrl(connectionUrl);
      const rel = path.relative(RUNTIME_DIR, fullPath);
      return rel && !rel.startsWith("..") ? rel : fullPath;
    } catch {
      return connectionUrl;
    }
  }
  if (connectionUrl) {
    try {
      const normalized = connectionUrl
        .replace(/^mysql2:\/\//i, "mysql://")
        .replace(/^postgres:\/\//i, "postgresql://");
      const parsed = new URL(normalized);
      const dbName = parsed.pathname.replace(/^\/+/, "") || "(default)";
      const hostPort = `${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
      return `${hostPort}/${dbName}`;
    } catch {
      return `${provider} connection`;
    }
  }
  return "Not configured";
}

export function getPrimaryDbDisplayInfo(cfg = loadRuntimeInstallConfig()): {
  provider: DbProvider;
  label: string;
  roleLabel: string;
  targetSummary: string;
} {
  const provider = cfg.provider;
  const label = DB_PROVIDER_LABEL_MAP[provider] || "Database";
  const roleLabel =
    provider === "sqlite"
      ? "Local Primary Database"
      : provider === "firebase"
        ? "Cloud Primary Database"
        : provider === "none"
          ? "Unconfigured"
          : "Primary SQL Database";

  const targetSummary = formatDbTargetSummary(provider, cfg.connectionUrl, cfg.firebaseConfig);
  return { provider, label, roleLabel, targetSummary };
}

export function getBackupDbDisplayList(cfg = loadRuntimeInstallConfig()): Array<{
  provider: DbProvider;
  label: string;
  roleLabel: string;
  targetSummary: string;
}> {
  const list = Array.isArray(cfg.backupDatabases) ? cfg.backupDatabases : [];
  return list
    .filter((entry) => entry && normalizeDbProvider(entry.provider) !== "none")
    .map((entry) => {
      const provider = normalizeDbProvider(entry.provider);
      return {
        provider,
        label: DB_PROVIDER_LABEL_MAP[provider] || "Backup Database",
        roleLabel: "Backup Database",
        targetSummary: formatDbTargetSummary(provider, entry.connectionUrl, entry.firebaseConfig),
      };
    });
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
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

export interface CustomSessionClaims {
  uid: string;
  email: string;
  name?: string;
  picture?: string;
  sid?: string;
  authSource: "google_oauth" | "password";
  iat: number;
  iatMs?: number;
  exp: number;
}

export function signSessionToken(claims: Omit<CustomSessionClaims, "iat" | "iatMs" | "exp">, ttlSeconds = 12 * 3600): string {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const fullClaims: CustomSessionClaims = {
    ...claims,
    iat: now,
    iatMs: nowMs,
    exp: now + ttlSeconds,
  };
  const headerB64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(fullClaims)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getMasterKey())
    .update(`${headerB64}.${payloadB64}`)
    .digest("base64url");
  return `sfm.${headerB64}.${payloadB64}.${sig}`;
}

export function verifySessionToken(token: string): CustomSessionClaims | null {
  if (!token || !token.startsWith("sfm.")) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [, headerB64, payloadB64, sigB64] = parts;
  try {
    const expectedSig = crypto
      .createHmac("sha256", getMasterKey())
      .update(`${headerB64}.${payloadB64}`)
      .digest("base64url");
    const sigBuf = Buffer.from(sigB64);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as CustomSessionClaims;
    if (!claims?.uid || !claims?.exp || claims.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

export function signDeployDownloadTicket(uid: string, ttlSeconds = 600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadB64 = Buffer.from(JSON.stringify({ purpose: "deploy_zip", uid, exp })).toString("base64url");
  const sig = crypto.createHmac("sha256", getMasterKey()).update(payloadB64).digest("base64url");
  return `${payloadB64}.${sig}`;
}

export function verifyDeployDownloadTicket(ticket: string): { uid: string; exp: number } | null {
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
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      purpose?: string;
      uid?: string;
      exp?: number;
    };
    if (
      parsed?.purpose !== "deploy_zip" ||
      !parsed?.uid ||
      !parsed?.exp ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return { uid: parsed.uid, exp: parsed.exp };
  } catch {
    return null;
  }
}
