import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { initializeApp as initializeAdminApp, getApps as getAdminApps } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { OAuth2Client } from "google-auth-library";
import {
  buildSqlConnectionUrl,
  getPublicInstallInfo,
  hashPassword,
  isLocalHostName,
  loadRuntimeInstallConfig,
  normalizeDbProvider,
  saveRuntimeInstallConfig,
  signDeployDownloadTicket,
  signSessionToken,
  verifyDeployDownloadTicket,
  verifyPassword,
  verifySessionToken,
  type BackupDbTarget,
  type BulkSmsConfig,
  type DbProvider,
  type FirebaseWebConfig,
} from "./installConfig.ts";
import {
  COLLECTION_TABLE_MAP,
  countCollectionRows,
  deleteCollectionRowsWithTx,
  deleteDocumentWithTx,
  ensureNeonSchema,
  executeApprovedExternalIntoSqlDatabases,
  executeApprovedPrimaryMirrorSync,
  flushBackgroundPrimaryQueue,
  generateDocId,
  getActiveDbProvider,
  getDocumentRow,
  getFullMirrorSyncStatus,
  getSchemaSql,
  getSchoolSummaryCounts,
  isPrimaryFailoverActive,
  isSqlMode,
  maskEmailHint,
  previewExternalAgainstActiveLocal,
  previewPrimaryAndMirrorSync,
  queryCollectionRows,
  resetMirrorOnDatabaseSwitch,
  runFastSqlWriteBatch,
  runInSqlTransaction,
  scheduleExtraSqlBackupReplication,
  seedExtraSqlBackupDatabases,
  setSyncChangeNotifier,
  setSyncProgressNotifier,
  startBackgroundSyncLoop,
  syncPrimaryAndMirror,
  testSqlConnection,
  upsertBatchDirectWithTx,
  upsertDocumentWithTx,
  type FastWriteOpInput,
  type QueryFilter,
  type SyncProgressPayload,
} from "./neonDb.ts";
import {
  flushPendingSqlitePersistsSync,
  normalizeUserRole,
  normalizeUserStatus,
  stripDangerousKeys,
} from "./sqlShared.ts";
import {
  applyMirrorOps,
  deleteMirrorOutboxSeqs,
  getMirrorOutboxItems,
  getSqliteBackupFilePath,
  getSqliteMirrorDb,
  mirrorCountCollectionRows,
  reconcileBidirectionalSnapshot,
  setMirrorStates,
  type ConflictResolutionChoice,
  type MirrorOp,
} from "./sqliteMirror.ts";
import { generateMigrationSql } from "./migrationSql.ts";
import { getGitUpdateStatus, pullGitUpdates, saveGitUpdateConfig } from "./gitUpdater.ts";

function getFirebaseAdminAuth(projectId?: string) {
  const targetProject = String(
    projectId || loadRuntimeInstallConfig().firebaseConfig?.projectId || process.env.FIREBASE_PROJECT_ID || "",
  ).trim();
  if (!targetProject) {
    throw new Error("Firebase project is not configured yet. Complete system installation first.");
  }
  const existing = getAdminApps().find((a) => a.name === targetProject);
  if (existing) {
    return getAdminAuth(existing);
  }
  const app = initializeAdminApp({ projectId: targetProject }, targetProject);
  return getAdminAuth(app);
}

function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = String(ipRaw || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;
  if (ip.startsWith("::ffff:")) {
    return isPrivateOrReservedIp(ip.slice(7));
  }
  const v4Match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4Match) {
    const [a, b, c, d] = v4Match.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
    if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) return true;
    if (ip.startsWith("ff")) return true;
    return false;
  }
  return true;
}

export async function assertSafeBulkSmsEndpointUrl(rawUrl: string): Promise<URL> {
  const cleaned = String(rawUrl || "").trim();
  if (!cleaned) {
    throw new Error("Bulk SMS API endpoint URL is required.");
  }
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error("Invalid Bulk SMS endpoint URL format.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Bulk SMS endpoint URL must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Bulk SMS endpoint URL must not include embedded credentials.");
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || isLocalHostName(host) || host.endsWith(".internal") || host.endsWith(".localhost")) {
    throw new Error("Local or internal Bulk SMS endpoint hostnames are not allowed.");
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("Private or reserved IP addresses are not allowed for Bulk SMS endpoint.");
    }
    return parsed;
  }
  try {
    const resolved = await dns.lookup(host, { all: true });
    if (Array.isArray(resolved) && resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
      throw new Error("Bulk SMS endpoint resolves to a private or restricted IP address.");
    }
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes("private or restricted IP")) {
      throw err;
    }
  }
  return parsed;
}

interface VerifiedCaller {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  isCustomSession?: boolean;
  sid?: string;
  iat?: number;
  iatMs?: number;
  name?: string;
  picture?: string;
  firebase?: { sign_in_provider?: string };
}

interface AuthedRequest extends Request {
  authUser?: VerifiedCaller;
  callerProfile?: Record<string, unknown> | null;
  callerProfileDocId?: string;
  authViaCookie?: boolean;
}

export interface SessionPolicyConfig {
  idleTimeoutMinutes: number;
  countdownMinutes: number;
  lockTimeoutMinutes: number;
  sleepLockGraceSeconds: number;
  warningSeconds: number;
  maxSessionHours: number;
  singleDeviceOnly: boolean;
  restoreLastPageOnTimeout: boolean;
  requireReauthOnBrowserClose: boolean;
  logoutOnSleepDetect: boolean;
  sessionRevokedBeforeMs: number;
}

const DEFAULT_SESSION_POLICY: SessionPolicyConfig = {
  idleTimeoutMinutes: 15,
  countdownMinutes: 3,
  lockTimeoutMinutes: 2,
  sleepLockGraceSeconds: 60,
  warningSeconds: 180,
  maxSessionHours: 12,
  singleDeviceOnly: true,
  restoreLastPageOnTimeout: true,
  requireReauthOnBrowserClose: false,
  logoutOnSleepDetect: true,
  sessionRevokedBeforeMs: 0,
};

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeSessionPolicy(raw: Record<string, unknown> | null | undefined): SessionPolicyConfig {
  const src = raw && typeof raw === "object" ? raw : {};
  const legacyWarningSec = src.warningSeconds !== undefined ? Number(src.warningSeconds) : undefined;
  const derivedCountdown =
    legacyWarningSec !== undefined && Number.isFinite(legacyWarningSec)
      ? (legacyWarningSec <= 0 ? 0 : Math.max(1, Math.min(60, Math.round(legacyWarningSec / 60))))
      : DEFAULT_SESSION_POLICY.countdownMinutes;
  const countdownMinutes = clampInt(src.countdownMinutes, derivedCountdown, 0, 60);
  return {
    idleTimeoutMinutes: clampInt(src.idleTimeoutMinutes, DEFAULT_SESSION_POLICY.idleTimeoutMinutes, 1, 480),
    countdownMinutes,
    lockTimeoutMinutes: clampInt(src.lockTimeoutMinutes, DEFAULT_SESSION_POLICY.lockTimeoutMinutes, 0, 120),
    sleepLockGraceSeconds: clampInt(src.sleepLockGraceSeconds, DEFAULT_SESSION_POLICY.sleepLockGraceSeconds, 10, 600),
    warningSeconds: clampInt(src.warningSeconds, countdownMinutes * 60, 0, 3600),
    maxSessionHours: clampInt(src.maxSessionHours, DEFAULT_SESSION_POLICY.maxSessionHours, 1, 168),
    singleDeviceOnly: src.singleDeviceOnly === undefined ? DEFAULT_SESSION_POLICY.singleDeviceOnly : Boolean(src.singleDeviceOnly),
    restoreLastPageOnTimeout:
      src.restoreLastPageOnTimeout === undefined ? DEFAULT_SESSION_POLICY.restoreLastPageOnTimeout : Boolean(src.restoreLastPageOnTimeout),
    requireReauthOnBrowserClose:
      src.requireReauthOnBrowserClose === undefined ? DEFAULT_SESSION_POLICY.requireReauthOnBrowserClose : Boolean(src.requireReauthOnBrowserClose),
    logoutOnSleepDetect:
      src.logoutOnSleepDetect === undefined ? DEFAULT_SESSION_POLICY.logoutOnSleepDetect : Boolean(src.logoutOnSleepDetect),
    sessionRevokedBeforeMs: clampInt(src.sessionRevokedBeforeMs, 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

const SESSION_COOKIE_NAME = "sfm_session";
const PROFILE_CACHE_TTL_MS = 4000;
const POLICY_CACHE_TTL_MS = 3000;
let cachedSessionPolicy: { value: SessionPolicyConfig; expiresAt: number } | null = null;
const callerProfileCache = new Map<
  string,
  { docId: string; data: Record<string, unknown>; expiresAt: number }
>();

function invalidateSessionPolicyCache() {
  cachedSessionPolicy = null;
}

async function loadServerSessionPolicy(): Promise<SessionPolicyConfig> {
  if (cachedSessionPolicy && cachedSessionPolicy.expiresAt > Date.now()) {
    return cachedSessionPolicy.value;
  }
  if (getActiveDbProvider() === "none") {
    return DEFAULT_SESSION_POLICY;
  }
  try {
    const row = await getDocumentRow("systemSettings", "sessionPolicy");
    const normalized = normalizeSessionPolicy(row.exists ? row.data : null);
    cachedSessionPolicy = { value: normalized, expiresAt: Date.now() + POLICY_CACHE_TTL_MS };
    return normalized;
  } catch {
    return DEFAULT_SESSION_POLICY;
  }
}

function getSessionTtlSeconds(policy: SessionPolicyConfig): number {
  return clampInt(policy.maxSessionHours, DEFAULT_SESSION_POLICY.maxSessionHours, 1, 168) * 3600;
}

function invalidateCallerProfileCache(uidOrDocId?: string) {
  if (!uidOrDocId) {
    callerProfileCache.clear();
    return;
  }
  callerProfileCache.delete(uidOrDocId);
}

function makeServerSessionId(): string {
  return `sess_${Date.now().toString(36)}_${crypto.randomBytes(8).toString("hex")}`;
}

function parseCookies(req: Request): Record<string, string> {
  const header = String(req.headers.cookie || "");
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (proto === "https") return true;
  const origin = String(req.headers.origin || "").trim().toLowerCase();
  return origin.startsWith("https://");
}

function setSessionCookie(req: Request, res: Response, token: string, ttlSeconds = 12 * 3600): void {
  if (!token) return;
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${ttlSeconds}`,
    secure ? "SameSite=None" : "SameSite=Lax",
  ];
  if (secure) {
    parts.push("Secure", "Partitioned");
  }
  res.append("Set-Cookie", parts.join("; "));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const baseParts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];
  if (secure) {
    res.append("Set-Cookie", [...baseParts, "SameSite=None", "Secure", "Partitioned"].join("; "));
    res.append("Set-Cookie", [...baseParts, "SameSite=None", "Secure"].join("; "));
  } else {
    res.append("Set-Cookie", [...baseParts, "SameSite=Lax"].join("; "));
  }
}

function extractAuthToken(req: Request): { token: string; viaCookie: boolean } {
  const header = String(req.headers.authorization || "");
  if (header.startsWith("Bearer ")) {
    const t = header.slice("Bearer ".length).trim();
    if (t) return { token: t, viaCookie: false };
  }
  const cookies = parseCookies(req);
  const cookieToken = String(cookies[SESSION_COOKIE_NAME] || "").trim();
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: "", viaCookie: false };
}

const googleOAuthClient = new OAuth2Client();
const sseClients = new Set<{ res: Response; isSuperAdmin: boolean }>();
let latestSyncProgress: SyncProgressPayload | null = null;

function broadcastCollectionUpdates(collections: string[]) {
  if (!collections.length || !sseClients.size) return;
  const unique = [...new Set(collections)];
  const payload = `data: ${JSON.stringify({ type: "changed", collections: unique, at: Date.now() })}\n\n`;
  for (const client of sseClients) {
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function broadcastSyncProgress(progress: SyncProgressPayload) {
  latestSyncProgress = progress;
  if (!sseClients.size) return;
  const payload = `data: ${JSON.stringify({ type: "sync_progress", ...progress })}\n\n`;
  for (const client of sseClients) {
    if (!client.isSuperAdmin) continue;
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function sanitizeUserDoc(data: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!data) return null;
  const copy = { ...data };
  delete copy.passwordHash;
  delete copy.googleSub;
  return copy;
}

function parseAnyTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if (typeof obj.ms === "number" && Number.isFinite(obj.ms)) return obj.ms;
    if (typeof obj.seconds === "number" && Number.isFinite(obj.seconds)) return obj.seconds * 1000;
    if (typeof obj.iso === "string") {
      const parsed = Date.parse(obj.iso);
      return Number.isFinite(parsed) ? parsed : 0;
    }
  }
  return 0;
}

function sanitizeTokenDocForCaller(
  data: Record<string, unknown> | null,
  profile: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!data) return null;
  if (isApprovedSuperAdmin(profile) || (isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId)) {
    return data;
  }
  return {
    code: data.code,
    schoolId: data.schoolId,
    schoolName: data.schoolName,
    status: data.status,
    expiresAt: data.expiresAt,
  };
}

async function verifyIncomingToken(token: string): Promise<VerifiedCaller> {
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
      sid: claims.sid,
      iat: claims.iat,
      iatMs: claims.iatMs,
      name: claims.name,
      picture: claims.picture,
      firebase: {
        sign_in_provider: claims.authSource === "google_oauth" ? "google.com" : "password",
      },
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
      sign_in_provider: decoded.firebase?.sign_in_provider,
    },
  };
}

async function verifyGoogleCredential(credential: string, expectedClientId: string) {
  if (!credential || !expectedClientId) {
    throw new Error("Google credential and Google Cloud OAuth Client ID are required.");
  }
  const ticket = await googleOAuthClient.verifyIdToken({
    idToken: credential,
    audience: expectedClientId,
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
    picture: payload.picture || "",
  };
}

function scoreMatchedUserRow(row: { id: string; data: Record<string, unknown> }, caller: VerifiedCaller): number {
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

async function resolveCallerUserRow(
  caller: VerifiedCaller,
): Promise<{ docId: string; data: Record<string, unknown> } | null> {
  const cached = callerProfileCache.get(caller.uid);
  if (cached && cached.expiresAt > Date.now()) {
    return { docId: cached.docId, data: cached.data };
  }

  const direct = await getDocumentRow("users", caller.uid);
  if (direct.exists && direct.data) {
    callerProfileCache.set(caller.uid, {
      docId: direct.id,
      data: direct.data,
      expiresAt: Date.now() + PROFILE_CACHE_TTL_MS,
    });
    return { docId: direct.id, data: direct.data };
  }

  const uidMatches = await queryCollectionRows("users", [{ field: "uid", op: "==", value: caller.uid }]);
  if (uidMatches.length > 0) {
    uidMatches.sort((a, b) => scoreMatchedUserRow(a, caller) - scoreMatchedUserRow(b, caller));
    const best = uidMatches[0];
    callerProfileCache.set(caller.uid, {
      docId: best.id,
      data: best.data,
      expiresAt: Date.now() + PROFILE_CACHE_TTL_MS,
    });
    return { docId: best.id, data: best.data };
  }

  const callerEmail = String(caller.email || "").trim().toLowerCase();
  if (callerEmail && (caller.isCustomSession || caller.emailVerified)) {
    const emailMatches = await queryCollectionRows("users", [{ field: "email", op: "==", value: callerEmail }]);
    if (emailMatches.length > 0) {
      emailMatches.sort((a, b) => scoreMatchedUserRow(a, caller) - scoreMatchedUserRow(b, caller));
      const best = emailMatches[0];
      callerProfileCache.set(caller.uid, {
        docId: best.id,
        data: best.data,
        expiresAt: Date.now() + PROFILE_CACHE_TTL_MS,
      });
      return { docId: best.id, data: best.data };
    }
  }

  return null;
}

function decodeFirestoreScalar(val: Record<string, unknown> | undefined): unknown {
  if (!val || typeof val !== "object") return undefined;
  if (typeof val.stringValue === "string") return val.stringValue;
  if (typeof val.booleanValue === "boolean") return val.booleanValue;
  if (typeof val.integerValue === "string" || typeof val.integerValue === "number") return Number(val.integerValue);
  if (typeof val.doubleValue === "number") return val.doubleValue;
  if ("nullValue" in val) return null;
  if (typeof val.timestampValue === "string") return val.timestampValue;
  return undefined;
}

async function resolveFirestoreCallerProfile(
  caller: VerifiedCaller,
  firebaseIdToken: string,
): Promise<{ docId: string; data: Record<string, unknown> } | null> {
  if (caller.isCustomSession || !firebaseIdToken) return null;
  const cfg = loadRuntimeInstallConfig();
  const projectId = String(cfg.firebaseConfig?.projectId || process.env.FIREBASE_PROJECT_ID || "").trim();
  if (cfg.provider !== "firebase" || !projectId) return null;

  const cached = callerProfileCache.get(`fs:${caller.uid}`);
  if (cached && cached.expiresAt > Date.now()) {
    return { docId: cached.docId, data: cached.data };
  }

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(caller.uid)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${firebaseIdToken}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      fields?: Record<string, Record<string, unknown>>;
    } | null;
    if (!json?.fields) return null;

    const data: Record<string, unknown> = { uid: caller.uid };
    for (const key of ["uid", "email", "name", "username", "role", "status", "schoolId", "selectedYear"]) {
      const parsed = decodeFirestoreScalar(json.fields[key]);
      if (parsed !== undefined) {
        data[key] = parsed;
      }
    }
    callerProfileCache.set(`fs:${caller.uid}`, {
      docId: caller.uid,
      data,
      expiresAt: Date.now() + PROFILE_CACHE_TTL_MS,
    });
    return { docId: caller.uid, data };
  } catch {
    return null;
  }
}

function isCookieCsrfAllowed(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  if (req.headers["x-requested-with"]) return true;
  const origin = String(req.headers.origin || "").trim();
  const referer = String(req.headers.referer || "").trim();
  const reqHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
  if (!reqHost) return false;
  try {
    if (origin && new URL(origin).host.toLowerCase() === reqHost) return true;
  } catch {
    // ignore invalid origin
  }
  try {
    if (referer && new URL(referer).host.toLowerCase() === reqHost) return true;
  } catch {
    // ignore invalid referer
  }
  return false;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const { token, viaCookie } = extractAuthToken(req);
  if (!token) {
    return res.status(401).json({ error: "Unauthorized: missing auth token." });
  }
  if (viaCookie && !isCookieCsrfAllowed(req)) {
    return res.status(403).json({ error: "Forbidden: cross-site request rejected." });
  }
  try {
    const caller = await verifyIncomingToken(token);
    req.authUser = caller;
    req.authViaCookie = viaCookie;
    let profileLookupFailed = false;
    try {
      let resolved = await resolveCallerUserRow(caller);
      if (!resolved && !caller.isCustomSession) {
        resolved = await resolveFirestoreCallerProfile(caller, token);
      }
      req.callerProfile = resolved ? resolved.data : null;
      req.callerProfileDocId = resolved ? resolved.docId : caller.uid;
    } catch (err) {
      console.error("Failed resolving caller profile:", err);
      profileLookupFailed = true;
      req.callerProfile = null;
      req.callerProfileDocId = caller.uid;
    }

    const sessionPolicy = await loadServerSessionPolicy();

    if (caller.isCustomSession && (caller.iatMs || caller.iat)) {
      const issuedAtMs = Number(caller.iatMs || Number(caller.iat || 0) * 1000);
      if (
        sessionPolicy.sessionRevokedBeforeMs > 0 &&
        issuedAtMs < sessionPolicy.sessionRevokedBeforeMs &&
        !isApprovedSuperAdmin(req.callerProfile)
      ) {
        if (viaCookie) clearSessionCookie(req, res);
        return res.status(401).json({
          error: "Your session was ended by an administrator.",
          sessionRevoked: true,
          reason: "admin_revoked",
        });
      }
      if (
        sessionPolicy.maxSessionHours > 0 &&
        Date.now() - issuedAtMs > sessionPolicy.maxSessionHours * 3600 * 1000
      ) {
        if (viaCookie) clearSessionCookie(req, res);
        return res.status(401).json({
          error: "Maximum session duration expired. Sign in again to continue.",
          sessionRevoked: true,
          reason: "max_session_expired",
        });
      }
    }

    if (caller.isCustomSession && caller.sid && req.callerProfile) {
      const profileEnded =
        !req.callerProfile.activeSessionId &&
        (req.callerProfile.activeSessionId === null ||
          Boolean(req.callerProfile.activeSessionEndReason) ||
          Boolean(req.callerProfile.activeSessionEndedAt));
      const profileReplaced =
        sessionPolicy.singleDeviceOnly !== false &&
        typeof req.callerProfile.activeSessionId === "string" &&
        Boolean(req.callerProfile.activeSessionId) &&
        req.callerProfile.activeSessionId !== caller.sid;

      if (profileEnded || profileReplaced) {
        invalidateCallerProfileCache(caller.uid);
        const fresh = await resolveCallerUserRow(caller).catch(() => null);
        const freshData = fresh?.data;
        const freshEnded =
          freshData &&
          !freshData.activeSessionId &&
          (freshData.activeSessionId === null ||
            Boolean(freshData.activeSessionEndReason) ||
            Boolean(freshData.activeSessionEndedAt));
        const freshReplaced =
          sessionPolicy.singleDeviceOnly !== false &&
          typeof freshData?.activeSessionId === "string" &&
          Boolean(freshData.activeSessionId) &&
          freshData.activeSessionId !== caller.sid;

        if (freshEnded) {
          if (viaCookie) clearSessionCookie(req, res);
          const endReason = String(freshData?.activeSessionEndReason || "session_ended");
          return res.status(401).json({
            error:
              endReason === "admin_revoked"
                ? "Your session was ended by an administrator. Sign in again to continue."
                : "Your session has ended. Sign in again to continue.",
            sessionRevoked: true,
            reason: endReason,
          });
        }
        if (freshReplaced) {
          if (viaCookie) clearSessionCookie(req, res);
          return res.status(401).json({
            error: "Session ended because this account signed in on another browser.",
            sessionRevoked: true,
            reason: "signed_in_elsewhere",
          });
        }
        if (fresh) {
          req.callerProfile = fresh.data;
          req.callerProfileDocId = fresh.docId;
        }
      }
    }

    if (!profileLookupFailed && isSqlMode() && caller.isCustomSession && caller.sid && !req.callerProfile) {
      invalidateCallerProfileCache(caller.uid);
      if (viaCookie) clearSessionCookie(req, res);
      return res.status(401).json({
        error: "Your user account is no longer active.",
        sessionRevoked: true,
        reason: "account_deleted",
      });
    }

    return next();
  } catch (err) {
    console.error("Token verification failed:", err);
    if (viaCookie) clearSessionCookie(req, res);
    return res.status(401).json({ error: "Unauthorized: invalid or expired auth token." });
  }
}

function isApprovedSuperAdmin(profile: Record<string, unknown> | null | undefined): boolean {
  return (
    normalizeUserRole(profile?.role) === "super_admin" &&
    normalizeUserStatus(profile?.status) === "approved"
  );
}

function isApprovedStaff(profile: Record<string, unknown> | null | undefined): boolean {
  return (
    normalizeUserStatus(profile?.status) === "approved" &&
    Boolean(String(profile?.schoolId || "").trim())
  );
}

function isApprovedSchoolAdmin(profile: Record<string, unknown> | null | undefined): boolean {
  return (
    normalizeUserRole(profile?.role) === "school_admin" &&
    normalizeUserStatus(profile?.status) === "approved" &&
    Boolean(String(profile?.schoolId || "").trim())
  );
}

function sameSchool(profile: Record<string, unknown> | null | undefined, schoolId: unknown): boolean {
  const target = String(schoolId || "").trim();
  const mine = String(profile?.schoolId || "").trim();
  return isApprovedStaff(profile) && Boolean(target) && mine === target;
}

function canReadPayroll(profile: Record<string, unknown> | null | undefined, schoolId: unknown): boolean {
  return (
    isApprovedSuperAdmin(profile) ||
    (sameSchool(profile, schoolId) &&
      ["school_admin", "accountant", "head_of_school"].includes(normalizeUserRole(profile?.role)))
  );
}

function canWritePayroll(profile: Record<string, unknown> | null | undefined, schoolId: unknown): boolean {
  return (
    isApprovedSuperAdmin(profile) ||
    (sameSchool(profile, schoolId) &&
      ["school_admin", "accountant"].includes(normalizeUserRole(profile?.role)))
  );
}

function filterReadableRows(
  collectionName: string,
  rows: Array<{ id: string; data: Record<string, unknown> }>,
  uid: string,
  profile: Record<string, unknown> | null | undefined,
): Array<{ id: string; data: Record<string, unknown> }> {
  const mapped = isApprovedSuperAdmin(profile)
    ? rows
    : rows.filter(({ id, data }) => {
        switch (collectionName) {
          case "users":
            return id === uid || (isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId);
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
            return (
              (isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId) ||
              data.actorUid === uid
            );
          case "systemSettings":
            return (
              id === "bootstrap" ||
              id === "sessionPolicy" ||
              (id === "academicYears" && isApprovedStaff(profile)) ||
              ((id === "whatsapp" || id === "academicYears") && isApprovedSchoolAdmin(profile))
            );
          default:
            return false;
        }
      });

  if (collectionName === "users") {
    return mapped.map((row) => ({ id: row.id, data: sanitizeUserDoc(row.data) || {} }));
  }
  return mapped;
}

function canReadSingleDoc(
  collectionName: string,
  docId: string,
  data: Record<string, unknown> | null,
  uid: string,
  profile: Record<string, unknown> | null | undefined,
): boolean {
  if (isApprovedSuperAdmin(profile)) return true;
  if (collectionName === "systemSettings") {
    if (docId === "bootstrap" || docId === "sessionPolicy") return true;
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
    if (
      (collectionName === "setupRegistrations" || collectionName === "excelLayouts") &&
      isApprovedStaff(profile) &&
      docId.startsWith(`${String(profile?.schoolId || "")}_`)
    ) {
      return true;
    }
    return false;
  }
  if (collectionName === "accessTokens") {
    if (isApprovedSchoolAdmin(profile) && data.schoolId === profile?.schoolId) return true;
    if (data.status !== "active") return false;
    const expMs = parseAnyTimestampMs(data.expiresAt);
    return expMs <= 0 || Date.now() <= expMs;
  }
  return filterReadableRows(collectionName, [{ id: docId, data }], uid, profile).length > 0;
}

function assertFiniteNumericRange(
  val: unknown,
  fieldLabel: string,
  { min = 0, max = 1_000_000_000 }: { min?: number; max?: number } = {},
): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`Invalid ${fieldLabel}: expected a number between ${min} and ${max}.`);
  }
  return n;
}

function validateFinancialWritePayload(
  collectionName: string,
  op: "create" | "set" | "merge" | "update" | "delete",
  payload: Record<string, unknown>,
) {
  if (op === "delete") return;
  if (collectionName === "payments") {
    const isFullCreate = op === "create" || op === "set";
    if (isFullCreate) {
      if (!String(payload.schoolId || "").trim()) {
        throw new Error("Permission denied: payment requires a valid schoolId.");
      }
      if (!String(payload.studentId || "").trim()) {
        throw new Error("Permission denied: payment requires a valid studentId.");
      }
      assertFiniteNumericRange(payload.amount, "payment amount", { min: 0.01 });
    } else if ("amount" in payload) {
      assertFiniteNumericRange(payload.amount, "payment amount", { min: 0.01 });
    }
    return;
  }
  if (collectionName === "feeTypes" && "amount" in payload) {
    assertFiniteNumericRange(payload.amount, "fee amount", { min: 0 });
    return;
  }
  if (collectionName === "payrollEmployees" && "basicSalary" in payload) {
    assertFiniteNumericRange(payload.basicSalary, "basic salary", { min: 0 });
    return;
  }
  if (
    collectionName === "payrolls" ||
    collectionName === "payrollSettings" ||
    collectionName === "payrollContributions" ||
    collectionName === "payrollLoans"
  ) {
    for (const numField of [
      "amount",
      "principal",
      "monthlyDeduction",
      "balance",
      "paidAmount",
      "basicSalary",
      "grossSalary",
      "totalDeductions",
      "netSalary",
    ]) {
      if (numField in payload && payload[numField] !== null && payload[numField] !== "") {
        assertFiniteNumericRange(payload[numField], numField, { min: 0 });
      }
    }
  }
}

async function assertWriteAuthorized(
  collectionName: string,
  op: "create" | "set" | "merge" | "update" | "delete",
  docId: string,
  payload: Record<string, unknown>,
  authUser: VerifiedCaller,
  profile: Record<string, unknown> | null | undefined,
  profileDocId?: string,
  clientIp?: string,
) {
  validateFinancialWritePayload(collectionName, op, payload);

  const uid = authUser.uid;
  const selfDocId = profileDocId || uid;
  if (collectionName === "activityLogs" && (op === "create" || op === "set")) {
    payload.actorUid = selfDocId;
    if (authUser.email) payload.actorEmail = authUser.email;
    if (clientIp) payload.ipAddress = clientIp;
    payload.createdAt = { __type: "serverTimestamp" };
  }

  if (collectionName === "users" && op === "delete" && (docId === uid || docId === selfDocId)) {
    if (isApprovedSuperAdmin(profile)) {
      throw new Error("Permission denied: Super Admin cannot delete their own account.");
    }
  }

  if (isApprovedSuperAdmin(profile)) {
    return;
  }

  if (collectionName === "users") {
    delete payload.passwordHash;
    delete payload.googleSub;
    delete payload.bootstrappedSuperAdmin;
    delete payload.firebaseUid;
    delete payload.emailVerified;
  }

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
          if (
            authUser.firebase?.sign_in_provider === "google.com" &&
            payload.role === "super_admin" &&
            payload.status === "approved" &&
            payload.schoolId == null
          ) {
            return;
          }
        } else if (payload.role === "staff" && payload.status === "pending_token" && payload.schoolId == null) {
          return;
        }
        throw new Error("Permission denied creating user profile.");
      }
      if (isSelfDoc && existing) {
        const currentStatus = normalizeUserStatus(existing.status);
        const targetStatus = "status" in payload ? normalizeUserStatus(payload.status) : currentStatus;
        const protectedImmutableSelfFields = [
          "uid",
          "email",
          "authProvider",
          "bootstrappedSuperAdmin",
          "approvedAt",
          "firebaseUid",
          "googleSub",
          "emailVerified",
        ];
        for (const field of protectedImmutableSelfFields) {
          if (field in payload && payload[field] !== existing[field]) {
            throw new Error(`Permission denied modifying ${field}.`);
          }
        }
        if ("tokenDeadlineAt" in payload && payload.tokenDeadlineAt !== existing.tokenDeadlineAt) {
          const settingInitialDeadline =
            currentStatus === "pending_token" && !existing.tokenDeadlineAt && Boolean(payload.tokenDeadlineAt);
          const clearingOnTokenVerify =
            currentStatus === "pending_token" &&
            targetStatus === "token_verified" &&
            (payload.tokenDeadlineAt === null || payload.tokenDeadlineAt === undefined);
          if (!settingInitialDeadline && !clearingOnTokenVerify) {
            throw new Error("Permission denied modifying tokenDeadlineAt.");
          }
        }
        const touchesRestricted =
          ("role" in payload && normalizeUserRole(payload.role) !== normalizeUserRole(existing.role)) ||
          ("status" in payload && targetStatus !== currentStatus) ||
          ("schoolId" in payload && String(payload.schoolId || "").trim() !== String(existing.schoolId || "").trim());
        if (!touchesRestricted) return;
        const normalizedTokenCode = typeof payload.tokenCode === "string" ? payload.tokenCode.trim().toUpperCase() : "";
        if (
          (op === "update" || op === "merge") &&
          currentStatus === "pending_token" &&
          targetStatus === "token_verified" &&
          (!("role" in payload) || normalizeUserRole(payload.role) === "staff") &&
          normalizedTokenCode
        ) {
          const tokenRow = await getDocumentRow("accessTokens", normalizedTokenCode);
          if (
            tokenRow.exists &&
            tokenRow.data?.status === "used" &&
            (tokenRow.data?.usedBy === uid || tokenRow.data?.usedBy === selfDocId) &&
            String(payload.schoolId || "").trim() === String(tokenRow.data?.schoolId || "").trim()
          ) {
            return;
          }
        }
      }
      const existingRoleNorm = normalizeUserRole(existing?.role || "staff") || "staff";
      const targetRoleNorm = normalizeUserRole(payload.role || existing?.role || "staff") || existingRoleNorm;
      if (
        (op === "update" || op === "merge") &&
        isApprovedSchoolAdmin(profile) &&
        existing &&
        sameSchool(profile, existing.schoolId) &&
        sameSchool(profile, payload.schoolId) &&
        (!("uid" in payload) || payload.uid === existing.uid) &&
        (!("email" in payload) || payload.email === existing.email) &&
        (!("bootstrappedSuperAdmin" in payload) || payload.bootstrappedSuperAdmin === existing.bootstrappedSuperAdmin) &&
        ["staff", "accountant", "head_of_school"].includes(existingRoleNorm) &&
        ["staff", "accountant", "head_of_school"].includes(targetRoleNorm) &&
        normalizeUserStatus(existing.status) === "token_verified" &&
        normalizeUserStatus(payload.status) === "approved"
      ) {
        return;
      }
      throw new Error("Permission denied modifying user.");
    }
    case "accessTokens": {
      if (op === "delete") {
        if (isApprovedSchoolAdmin(profile) && sameSchool(profile, existing?.schoolId)) return;
        throw new Error("Permission denied deleting token.");
      }
      if (!existingRow.exists) {
        if (
          isApprovedSchoolAdmin(profile) &&
          String(payload.code || "").trim().toUpperCase() === String(docId || "").trim().toUpperCase() &&
          payload.status === "active" &&
          sameSchool(profile, payload.schoolId)
        ) {
          return;
        }
        throw new Error("Permission denied creating token.");
      }
      if (
        isApprovedSchoolAdmin(profile) &&
        existing &&
        sameSchool(profile, existing.schoolId) &&
        (!("schoolId" in payload) || sameSchool(profile, payload.schoolId))
      ) {
        return;
      }
      if (
        (op === "update" || op === "merge" || op === "set") &&
        existing?.status === "active" &&
        payload.status === "used" &&
        (payload.usedBy === uid || payload.usedBy === selfDocId) &&
        (!("schoolId" in payload) || String(payload.schoolId || "").trim() === String(existing.schoolId || "").trim()) &&
        (!("code" in payload) || String(payload.code || "").trim().toUpperCase() === String(existing.code || docId).trim().toUpperCase())
      ) {
        const expMs = parseAnyTimestampMs(existing.expiresAt);
        if (expMs > 0 && Date.now() > expMs) {
          throw new Error("Permission denied: access token has expired.");
        }
        const allowedClaimKeys = new Set(["status", "usedBy", "usedByEmail", "usedAt", "updatedAt", "schoolId", "code"]);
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
      const logSchoolAllowed =
        !("schoolId" in payload) ||
        payload.schoolId == null ||
        payload.schoolId === "" ||
        sameSchool(profile, payload.schoolId);
      if ((op === "create" || op === "set") && !existingRow.exists && logSchoolAllowed) {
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

function validateFirebaseConfigInput(raw: unknown): FirebaseWebConfig {
  if (!raw || typeof raw !== "object") {
    throw new Error("Firebase configuration object is required.");
  }
  const obj = raw as Record<string, unknown>;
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
    appId,
  };
}

async function verifyFirebaseLiveConfig(cfg: FirebaseWebConfig): Promise<{
  authorizedDomains: string[];
  firestoreReachable: boolean;
  existingSuperAdminCount: number;
  existingSuperAdminHints: string[];
  existingBootstrapEmail: string;
}> {
  const authUrl = `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(cfg.apiKey)}`;
  const authRes = await fetch(authUrl, { signal: AbortSignal.timeout(10000) });
  const authJson = (await authRes.json().catch(() => ({}))) as {
    authorizedDomains?: string[];
    error?: { message?: string };
  };
  if (!authRes.ok) {
    const errMsg = authJson.error?.message || "Invalid Firebase Web API Key.";
    throw new Error(`Firebase Auth check failed (${errMsg}). Verify apiKey from Firebase Console -> Project Settings.`);
  }

  const fsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/schools?pageSize=1&key=${encodeURIComponent(cfg.apiKey)}`;
  const fsRes = await fetch(fsUrl, { signal: AbortSignal.timeout(10000) });
  if (fsRes.status === 404) {
    const fsErr = (await fsRes.json().catch(() => null)) as { error?: { status?: string; message?: string } } | null;
    const errMsg = String(fsErr?.error?.message || "");
    if (fsErr?.error?.status === "NOT_FOUND" || /does not exist|not found/i.test(errMsg)) {
      throw new Error(
        `Firestore database '(default)' was not found in project '${cfg.projectId}'. Create Firestore Database in Firebase Console first.`,
      );
    }
  }

  let existingSuperAdminCount = 0;
  let existingBootstrapEmail = "";
  const existingSuperAdminHints: string[] = [];
  try {
    const bootUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/systemSettings/bootstrap?key=${encodeURIComponent(cfg.apiKey)}`;
    const bootRes = await fetch(bootUrl, { signal: AbortSignal.timeout(10000) });
    if (bootRes.ok) {
      const bootJson = (await bootRes.json().catch(() => null)) as {
        fields?: {
          installed?: { booleanValue?: boolean };
          firstSuperAdminEmail?: { stringValue?: string };
          firstSuperAdminUid?: { stringValue?: string };
        };
      } | null;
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
    // Ignore optional bootstrap probe errors
  }

  return {
    authorizedDomains: Array.isArray(authJson.authorizedDomains) ? authJson.authorizedDomains : [],
    firestoreReachable: fsRes.ok || fsRes.status === 403 || fsRes.status === 401,
    existingSuperAdminCount,
    existingSuperAdminHints,
    existingBootstrapEmail,
  };
}

async function canModifyInstallConfig(req: Request): Promise<{ allowed: boolean; caller?: VerifiedCaller; reason?: string }> {
  const cfg = loadRuntimeInstallConfig();
  if (!cfg.installed) {
    return { allowed: true };
  }
  const { token, viaCookie } = extractAuthToken(req);
  if (!token) {
    return { allowed: false, reason: "System is already installed. Super Admin sign-in is required." };
  }
  if (viaCookie && !isCookieCsrfAllowed(req)) {
    return { allowed: false, reason: "Forbidden: cross-site request rejected." };
  }
  try {
    const caller = await verifyIncomingToken(token);
    if (isSqlMode()) {
      const resolved = await resolveCallerUserRow(caller);
      if (isApprovedSuperAdmin(resolved?.data)) {
        return { allowed: true, caller };
      }
      return { allowed: false, reason: "Super Admin access required." };
    }
    if (
      cfg.installedByEmail &&
      caller.email?.toLowerCase() !== cfg.installedByEmail.toLowerCase()
    ) {
      return { allowed: false, reason: "Super Admin access required." };
    }
    return { allowed: true, caller };
  } catch {
    return { allowed: false, reason: "Invalid authentication token." };
  }
}

export interface BackendAppOptions {
  exposeRootStatus?: boolean;
}

export function createBackendApp(options: BackendAppOptions = {}): Express {
  const { exposeRootStatus = true } = options;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  const rateBuckets = new Map<string, number[]>();
  function checkRateLimit(bucketKey: string, maxHits: number, windowMs: number): boolean {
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
    if (rateBuckets.size > 5000) {
      for (const [key, list] of rateBuckets.entries()) {
        const filtered = list.filter((ts) => ts > cutoff);
        if (!filtered.length) rateBuckets.delete(key);
        else rateBuckets.set(key, filtered);
      }
    }
    return true;
  }

  function clientIpKey(req: Request): string {
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    return fwd || String(req.ip || req.socket?.remoteAddress || "unknown");
  }

  function rateLimitMiddleware(prefix: string, maxHits: number, windowMs: number) {
    return (req: Request, res: Response, next: NextFunction) => {
      const ok = checkRateLimit(`${prefix}:${clientIpKey(req)}`, maxHits, windowMs);
      if (!ok) {
        return res.status(429).json({ error: "Too many attempts. Please wait a moment and try again." });
      }
      return next();
    };
  }

  function extractHostWithoutPort(hostHeader: string): string {
    const raw = String(hostHeader || "").trim().toLowerCase();
    if (!raw) return "";
    if (raw.startsWith("[")) {
      const endBracket = raw.indexOf("]");
      return endBracket > 0 ? raw.slice(1, endBracket) : raw;
    }
    return raw.split(":")[0] || "";
  }

  function isTrustedDefaultOrigin(origin: string, reqHost: string): boolean {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
      const originHost = parsed.hostname.toLowerCase();
      const reqHostname = extractHostWithoutPort(reqHost);

      if (reqHost && parsed.host.toLowerCase() === reqHost.toLowerCase()) return true;
      // Same server hostname or IP across different ports (e.g. frontend :80/:3000 -> backend :4003)
      if (reqHostname && originHost === reqHostname) return true;
      // Treat localhost and 127.0.0.1 as same local machine over HTTP
      if (
        (originHost === "localhost" || originHost === "127.0.0.1") &&
        parsed.protocol === "http:"
      ) {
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

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");

    const origin = String(req.headers.origin || "").trim().replace(/\/+$/, "");
    const allowedRaw = String(process.env.ALLOWED_ORIGINS || "").trim();
    const reqHost = String(req.headers.host || "");
    if (origin) {
      let allowOriginHeader = "";
      if (allowedRaw) {
        const list = allowedRaw.split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
        if (list.includes("*") || list.includes(origin)) {
          allowOriginHeader = origin;
        }
      } else {
        const cfg = loadRuntimeInstallConfig();
        const savedOrigins = Array.isArray(cfg.allowedOrigins) ? cfg.allowedOrigins : [];
        const isPublicSetupOrHealth =
          req.path === "/api/health" ||
          req.path === "/health" ||
          req.path === "/api/install/status" ||
          req.path === "/" ||
          (!cfg.installed && req.path.startsWith("/api/install/"));
        if (
          isTrustedDefaultOrigin(origin, reqHost) ||
          savedOrigins.includes(origin) ||
          isPublicSetupOrHealth
        ) {
          allowOriginHeader = origin;
        }
      }
      if (allowOriginHeader) {
        res.setHeader("Access-Control-Allow-Origin", allowOriginHeader);
        res.setHeader("Access-Control-Allow-Credentials", "true");
      }
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Db-Failover, X-Requested-With");
    }
    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    return next();
  });

  app.use(express.json({ limit: "30mb" }));
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.body && typeof req.body === "object") {
      req.body = stripDangerousKeys(req.body);
    }
    return next();
  });

  const authPostRateLimiter = rateLimitMiddleware("auth", 30, 5 * 60 * 1000);
  app.use("/api/auth/", (req: Request, res: Response, next: NextFunction) => {
    if (
      (req.method === "GET" && (req.path === "/session" || req.path === "/session-policy")) ||
      (req.method === "POST" && req.path === "/logout")
    ) {
      return next();
    }
    return authPostRateLimiter(req, res, next);
  });
  app.use("/api/install/test-connection", rateLimitMiddleware("install-test", 30, 5 * 60 * 1000));
  app.use("/api/install/verify-google-token", rateLimitMiddleware("install-google", 25, 5 * 60 * 1000));
  app.use("/api/install/complete", rateLimitMiddleware("install-complete", 15, 5 * 60 * 1000));
  app.use("/api/download/", rateLimitMiddleware("deploy-download", 20, 5 * 60 * 1000));
  app.use("/download/", rateLimitMiddleware("deploy-download-file", 20, 5 * 60 * 1000));

  app.get("/health", (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      service: "school-fees-backend",
      provider: getActiveDbProvider(),
    });
  });

  app.get("/api/health", (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      service: "school-fees-backend",
      provider: getActiveDbProvider(),
    });
  });

  app.get("/api/install/status", async (_req: Request, res: Response) => {
    const cfg = loadRuntimeInstallConfig();
    const publicInfo = getPublicInstallInfo(cfg);
    if (cfg.provider === "none") {
      return res.json({
        service: "school-fees-backend",
        ...publicInfo,
        schemaReady: false,
        hasUsers: false,
      });
    }
    if (cfg.provider === "firebase" || !cfg.connectionUrl) {
      return res.json({
        service: "school-fees-backend",
        ...publicInfo,
        schemaReady: cfg.provider === "firebase" && Boolean(cfg.firebaseConfig?.apiKey && cfg.firebaseConfig?.projectId),
        hasUsers: false,
      });
    }
    try {
      const checkPromise = (async () => {
        await ensureNeonSchema();
        const userCount = await countCollectionRows("users");
        return { schemaReady: true, hasUsers: userCount > 0, timedOut: false };
      })();
      let statusTimer: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<{ schemaReady: boolean; hasUsers: boolean; timedOut: true }>((resolve) => {
        statusTimer = setTimeout(() => {
          resolve({ schemaReady: Boolean(cfg.installed), hasUsers: Boolean(cfg.installed), timedOut: true });
        }, 2200);
      });
      const result = await Promise.race([checkPromise, timeoutPromise]);
      if (statusTimer) clearTimeout(statusTimer);
      if (result.timedOut) {
        checkPromise.catch(() => {});
        const mirrorUsers = await mirrorCountCollectionRows("users").catch(() => 0);
        return res.json({
          service: "school-fees-backend",
          ...publicInfo,
          schemaReady: Boolean(cfg.installed || mirrorUsers > 0),
          hasUsers: mirrorUsers > 0 || Boolean(cfg.installed),
          primaryCheckDeferred: true,
        });
      }
      return res.json({
        service: "school-fees-backend",
        ...publicInfo,
        schemaReady: result.schemaReady,
        hasUsers: result.hasUsers,
      });
    } catch (err) {
      console.error("Install status SQL check failed:", err);
      const mirrorUsers = await mirrorCountCollectionRows("users").catch(() => 0);
      return res.json({
        service: "school-fees-backend",
        ...publicInfo,
        schemaReady: mirrorUsers > 0,
        hasUsers: mirrorUsers > 0,
        error: "Unable to reach configured SQL database.",
      });
    }
  });

  app.post("/api/install/test-connection", async (req: Request, res: Response) => {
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
          firestoreReachable: live.firestoreReachable,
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
        ssl: req.body?.ssl,
      });

      const testResult = await testSqlConnection({
        provider,
        connectionUrl,
        ssl: req.body?.ssl,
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
        effectiveConnectionUrl: provider === "sqlite" ? testResult.effectiveConnectionUrl : undefined,
        provider,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Database connection test failed.";
      return res.status(400).json({ ok: false, error: message });
    }
  });

  async function handleSuperAdminSwitchDatabase(req: Request, res: Response) {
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
        backupDatabases: [],
        allowedOrigins: currentCfg.allowedOrigins,
      });
      await resetMirrorOnDatabaseSwitch();
      invalidateCallerProfileCache();
      clearSessionCookie(req, res);
      return res.json({ ok: true });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to switch database configuration.";
      return res.status(500).json({ error: message });
    }
  }

  app.post("/api/admin/switch-database", handleSuperAdminSwitchDatabase);
  app.post("/api/install/reset-localhost", handleSuperAdminSwitchDatabase);

  app.post("/api/install/verify-google-token", async (req: Request, res: Response) => {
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
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Google token verification failed.";
      return res.status(400).json({ ok: false, error: message });
    }
  });

  app.post("/api/install/complete", async (req: Request, res: Response) => {
    const existingCfg = loadRuntimeInstallConfig();
    if (existingCfg.installed) {
      return res.status(403).json({ error: "System is already installed and locked." });
    }

    let tempRuntimeSaved = false;
    try {
      const hasMultiSelection = Array.isArray(req.body?.backupDatabases) && req.body.backupDatabases.length > 0;
      const explicitDefault = req.body?.defaultProvider !== undefined ? normalizeDbProvider(req.body.defaultProvider) : "none";
      const provider: DbProvider =
        explicitDefault !== "none" ? explicitDefault : normalizeDbProvider(req.body?.provider);
      if (provider === "none") {
        throw new Error(
          hasMultiSelection
            ? "Multiple databases were selected. Choose which database is the Default (Primary) database before installing."
            : "Select a valid database engine and test connection before installing.",
        );
      }
      const googleClientId = String(req.body?.googleClientId || "").trim();
      let firebaseConfig: FirebaseWebConfig | null = null;
      let firebaseLive: Awaited<ReturnType<typeof verifyFirebaseLiveConfig>> | null = null;

      let connectionUrl: string | undefined;
      let ssl: boolean | undefined;
      const supabaseUrl = String(req.body?.supabaseUrl || "").trim() || undefined;
      const supabaseAnonKey = String(req.body?.supabaseAnonKey || "").trim() || undefined;

      const rawBackupInputs = Array.isArray(req.body?.backupDatabases) ? req.body.backupDatabases : [];
      const validatedBackupDbs: BackupDbTarget[] = [];

      for (const rawItem of rawBackupInputs) {
        if (!rawItem || typeof rawItem !== "object") continue;
        const item = rawItem as Record<string, unknown>;
        const bProvider = normalizeDbProvider(item.provider);
        if (bProvider === "none") continue;
        if (bProvider === provider) {
          throw new Error(`Backup database (${bProvider}) cannot be the same engine as the Default database (${provider}).`);
        }
        if (validatedBackupDbs.some((existing) => existing.provider === bProvider)) {
          throw new Error(`Duplicate backup database engine (${bProvider}) selected.`);
        }
        if (bProvider === "firebase") {
          const bFbCfg = validateFirebaseConfigInput(item.firebaseConfig);
          const bFbLive = await verifyFirebaseLiveConfig(bFbCfg);
          if (!firebaseConfig) {
            firebaseConfig = bFbCfg;
            firebaseLive = bFbLive;
          }
          validatedBackupDbs.push({
            provider: "firebase",
            firebaseConfig: bFbCfg,
          });
        } else {
          const bSsl = item.ssl !== undefined ? Boolean(item.ssl) : undefined;
          const bRawUrl = buildSqlConnectionUrl({
            provider: bProvider,
            connectionUrl: String(item.sqlitePath || item.connectionUrl || ""),
            host: String(item.host || ""),
            port: item.port as string | number | undefined,
            database: String(item.database || ""),
            username: String(item.username || ""),
            password: String(item.password || ""),
            ssl: bSsl,
          });
          const bProbe = await testSqlConnection({
            provider: bProvider,
            connectionUrl: bRawUrl,
            ssl: bSsl,
            skipTableAndUserProbe: true,
          });
          validatedBackupDbs.push({
            provider: bProvider,
            connectionUrl: bProbe.effectiveConnectionUrl,
            ssl: bProbe.effectiveSsl,
            supabaseUrl: bProvider === "supabase" ? String(item.supabaseUrl || "").trim() || undefined : undefined,
            supabaseAnonKey: bProvider === "supabase" ? String(item.supabaseAnonKey || "").trim() || undefined : undefined,
          });
        }
      }

      if (provider === "firebase") {
        firebaseConfig = validateFirebaseConfigInput(req.body?.firebaseConfig);
        firebaseLive = await verifyFirebaseLiveConfig(firebaseConfig);
      } else {
        const rawFb = req.body?.firebaseConfig;
        if (rawFb && typeof rawFb === "object" && (rawFb.apiKey || rawFb.projectId || rawFb.appId || rawFb.authDomain)) {
          firebaseConfig = validateFirebaseConfigInput(rawFb);
          firebaseLive = await verifyFirebaseLiveConfig(firebaseConfig);
        }
        ssl = req.body?.ssl !== undefined ? Boolean(req.body.ssl) : undefined;
        const rawUrl = buildSqlConnectionUrl({
          provider,
          connectionUrl: req.body?.sqlitePath || req.body?.connectionUrl,
          host: req.body?.host,
          port: req.body?.port,
          database: req.body?.database,
          username: req.body?.username,
          password: req.body?.password,
          ssl,
        });
        const probe = await testSqlConnection({
          provider,
          connectionUrl: rawUrl,
          ssl,
          skipTableAndUserProbe: true,
        });
        connectionUrl = probe.effectiveConnectionUrl;
        ssl = probe.effectiveSsl;
      }

      const superAdminInput = req.body?.superAdmin || {};
      const rawAction = String(superAdminInput.action || "").trim().toLowerCase();
      const adminAction: "keep_existing" | "update_existing" | "replace_unknown" | "create_new" =
        rawAction === "keep_existing"
          ? "keep_existing"
          : rawAction === "update_existing"
            ? "update_existing"
            : rawAction === "replace_unknown"
              ? "replace_unknown"
              : "create_new";
      const confirmDeleteUnknownSuperAdmins = Boolean(superAdminInput.confirmDeleteUnknownSuperAdmins);

      const adminEmail = String(superAdminInput.email || "").trim().toLowerCase();
      const adminName = String(superAdminInput.name || "").trim();
      const adminUsername = String(superAdminInput.username || "").trim();
      const adminPassword = String(superAdminInput.password || "");
      const googleCredential = String(superAdminInput.googleCredential || "").trim();
      const firebaseIdToken = String(superAdminInput.firebaseIdToken || "").trim();

      let verifiedAdmin: {
        uid: string;
        sub?: string;
        email: string;
        name: string;
        picture: string;
        source: "google" | "firebase" | "password";
      } | null = null;

      if (provider === "firebase") {
        if (adminAction === "keep_existing") {
          const backupCols = req.body?.backup?.collections;
          const hasBackupRows =
            backupCols &&
            typeof backupCols === "object" &&
            Object.values(backupCols).some((v) => Array.isArray(v) && v.length > 0);
          if (hasBackupRows) {
            throw new Error("To restore a backup into Firebase Firestore, sign in with your Firebase Google Super Admin account.");
          }
          if (!firebaseLive || firebaseLive.existingSuperAdminCount <= 0) {
            throw new Error("No existing Super Admin was found in this Firebase project. Sign in with Google to create the initial Super Admin.");
          }
          const reqOrigin = String(req.headers.origin || "").trim().replace(/\/+$/, "");
          saveRuntimeInstallConfig({
            installed: true,
            provider: "firebase",
            firebaseConfig,
            backupDatabases: validatedBackupDbs,
            googleClientId,
            allowedOrigins: [
              ...(Array.isArray(existingCfg.allowedOrigins) ? existingCfg.allowedOrigins : []),
              ...(reqOrigin && /^https?:\/\//i.test(reqOrigin) ? [reqOrigin] : []),
            ],
            installedAt: new Date().toISOString(),
            installedByEmail: firebaseLive.existingBootstrapEmail || "",
          });
          await resetMirrorOnDatabaseSwitch();
          await getSqliteMirrorDb().catch(() => {});
          setImmediate(() => {
            seedExtraSqlBackupDatabases().catch(() => {});
          });
          return res.json({
            ok: true,
            provider: "firebase",
            installed: true,
            keptExistingSuperAdmin: true,
            sessionToken: "",
            googleClientId,
            firebaseConfig,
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
          source: "firebase",
        };
        const reqOrigin = String(req.headers.origin || "").trim().replace(/\/+$/, "");
        saveRuntimeInstallConfig({
          installed: true,
          provider: "firebase",
          firebaseConfig,
          backupDatabases: validatedBackupDbs,
          googleClientId,
          allowedOrigins: [
            ...(Array.isArray(existingCfg.allowedOrigins) ? existingCfg.allowedOrigins : []),
            ...(reqOrigin && /^https?:\/\//i.test(reqOrigin) ? [reqOrigin] : []),
          ],
          installedAt: new Date().toISOString(),
          installedByEmail: verifiedAdmin.email,
        });
        await resetMirrorOnDatabaseSwitch();
        await getSqliteMirrorDb().catch(() => {});
        setImmediate(() => {
          seedExtraSqlBackupDatabases().catch(() => {});
        });
        return res.json({
          ok: true,
          provider: "firebase",
          installed: true,
          googleClientId,
          firebaseConfig,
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
          source: "google",
        };
      } else if (firebaseIdToken && firebaseConfig) {
        const decoded = await getFirebaseAdminAuth(firebaseConfig.projectId).verifyIdToken(firebaseIdToken);
        if (!decoded.email) throw new Error("Verified Firebase account has no email.");
        verifiedAdmin = {
          uid: decoded.uid,
          email: decoded.email.toLowerCase(),
          name: adminName || decoded.name || decoded.email.split("@")[0],
          picture: decoded.picture || "",
          source: "firebase",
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
          source: "password",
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
          uid: `sa_${crypto.randomBytes(10).toString("hex")}`,
          email: adminEmail,
          name: adminName || adminEmail.split("@")[0],
          picture: "",
          source: "password",
        };
      }
      if (adminAction === "replace_unknown" && !confirmDeleteUnknownSuperAdmins) {
        throw new Error("Confirm deletion of unknown existing Super Admin accounts before replacing them.");
      }

      // Stage un-locked config temporarily so schema/transaction helpers target the chosen DB;
      // permanently lock installed=true ONLY after transaction succeeds.
      saveRuntimeInstallConfig({
        installed: false,
        provider,
        connectionUrl,
        ssl,
        supabaseUrl,
        supabaseAnonKey,
        firebaseConfig,
        backupDatabases: validatedBackupDbs,
        googleClientId,
        allowedOrigins: existingCfg.allowedOrigins,
      });
      tempRuntimeSaved = true;
      await resetMirrorOnDatabaseSwitch();
      await ensureNeonSchema();

      const backupCollections = req.body?.backup?.collections;
      const backupMode = req.body?.backup?.mode === "replace" ? "replace" : "merge";

      // Build effective post-restore users map in memory before writing anything,
      // so validation errors reject cleanly without leaving the installer half-locked.
      const existingDbUsers = await queryCollectionRows("users", []);
      const effectiveUsers = new Map<string, Record<string, unknown>>();
      if (!(backupCollections && typeof backupCollections === "object" && backupMode === "replace")) {
        for (const row of existingDbUsers) {
          effectiveUsers.set(row.id, { ...(row.data || {}), uid: row.data?.uid || row.id });
        }
      }
      if (backupCollections && typeof backupCollections === "object" && Array.isArray(backupCollections.users)) {
        for (const rawRow of backupCollections.users) {
          if (!rawRow || typeof rawRow !== "object") continue;
          const docObj = rawRow as Record<string, unknown>;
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
        ([, userData]) => String(userData.role || "").toLowerCase() === "super_admin",
      );

      let matchedExistingSa: { id: string; data: Record<string, unknown> } | null = null;
      if (adminAction === "keep_existing") {
        if (existingSuperAdmins.length === 0) {
          throw new Error(
            "No existing Super Admin account was found in the database or backup. Choose 'Update / Reset Existing Super Admin' or 'Create New Super Admin'.",
          );
        }
        const preferred =
          existingSuperAdmins.find(([, u]) => String(u.status || "").toLowerCase() === "approved") ||
          existingSuperAdmins[0];
        matchedExistingSa = { id: preferred[0], data: preferred[1] };
      } else if (adminAction === "update_existing") {
        const targetEmail = verifiedAdmin!.email;
        const foundSa = existingSuperAdmins.find(
          ([, u]) => String(u.email || "").trim().toLowerCase() === targetEmail,
        );
        if (!foundSa) {
          const nonAdminMatch = Array.from(effectiveUsers.values()).find(
            (u) => String(u.email || "").trim().toLowerCase() === targetEmail,
          );
          if (nonAdminMatch) {
            throw new Error(
              "That email belongs to a staff account, not a Super Admin. Enter the existing Super Admin email or create a new Super Admin.",
            );
          }
          throw new Error(
            "No existing Super Admin matches that email address. Double-check the email or choose 'Create New Super Admin'.",
          );
        }
        const [, existingSaData] = foundSa;
        if (
          verifiedAdmin!.source === "password" &&
          !adminPassword &&
          !existingSaData.passwordHash &&
          !existingSaData.googleSub
        ) {
          throw new Error(
            "This Super Admin account does not have a password or Google link yet. Enter a new password (min. 8 characters) or link Google to proceed.",
          );
        }
        matchedExistingSa = { id: foundSa[0], data: existingSaData };
      }

      const existingBootstrapRow =
        backupMode === "replace" || adminAction === "replace_unknown"
          ? { exists: false, data: null }
          : await getDocumentRow("systemSettings", "bootstrap");
      const restoredCounts: Record<string, number> = {};
      let deletedUnknownSuperAdmins = 0;
      let finalUid = matchedExistingSa?.id || verifiedAdmin?.uid || "";
      const installSessionId = adminAction !== "keep_existing" && verifiedAdmin ? makeServerSessionId() : "";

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
            const batchItems: Array<{ docId: string; data: Record<string, unknown> }> = [];
            for (const row of rows) {
              if (!row || typeof row !== "object") continue;
              const docObj = row as Record<string, unknown>;
              const rawId = typeof docObj.id === "string" ? docObj.id.trim() : String(docObj.id || "").trim();
              const docId = rawId || generateDocId();
              const payload = { ...docObj };
              delete payload.id;
              if (colName === "users") {
                if (
                  adminAction === "replace_unknown" &&
                  String(payload.role || "").toLowerCase() === "super_admin"
                ) {
                  continue;
                }
                if (!payload.uid) payload.uid = docId;
                if (
                  adminAction === "create_new" &&
                  verifiedAdmin &&
                  String(payload.email || "").toLowerCase() === verifiedAdmin.email &&
                  verifiedAdmin.source === "password"
                ) {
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
                updatedAt: nowObj,
              },
              "merge",
            );
          }
          return;
        }

        if (adminAction === "update_existing" && matchedExistingSa && verifiedAdmin) {
          finalUid = matchedExistingSa.id;
          const prev = matchedExistingSa.data;
          const updatePayload: Record<string, unknown> = {
            uid: finalUid,
            name: adminName || verifiedAdmin.name || String(prev.name || verifiedAdmin.email.split("@")[0]),
            username: adminUsername || String(prev.username || verifiedAdmin.email.split("@")[0]),
            email: verifiedAdmin.email,
            role: "super_admin",
            status: "approved",
            schoolId: null,
            selectedYear: Number(prev.selectedYear || new Date().getFullYear()),
            bootstrappedSuperAdmin: true,
            createdAt: prev.createdAt || nowObj,
            approvedAt: prev.approvedAt || nowObj,
            lastLoginAt: nowObj,
            updatedAt: nowObj,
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

          if (installSessionId) {
            updatePayload.activeSessionId = installSessionId;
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
              updatedAt: nowObj,
            },
            "merge",
          );
          return;
        }

        if (verifiedAdmin) {
          const passwordHash = adminPassword ? hashPassword(adminPassword) : undefined;
          const userPayload: Record<string, unknown> = {
            uid: finalUid,
            name: verifiedAdmin.name,
            username: adminUsername || verifiedAdmin.email.split("@")[0],
            email: verifiedAdmin.email,
            photoURL: verifiedAdmin.picture || "",
            ...(verifiedAdmin.sub ? { googleSub: verifiedAdmin.sub, emailVerified: true } : {}),
            ...(installSessionId ? { activeSessionId: installSessionId } : {}),
            role: "super_admin",
            status: "approved",
            schoolId: null,
            selectedYear: new Date().getFullYear(),
            bootstrappedSuperAdmin: true,
            authProvider: verifiedAdmin.source,
            createdAt: nowObj,
            approvedAt: nowObj,
            lastLoginAt: nowObj,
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
              updatedAt: nowObj,
            },
            adminAction === "replace_unknown" ? "set" : "merge",
          );
        }
      });

      const finalAdminEmail =
        adminAction === "keep_existing"
          ? String(matchedExistingSa?.data?.email || "").trim().toLowerCase()
          : verifiedAdmin?.email || adminEmail || "";
      const finalAdminName =
        adminAction === "update_existing"
          ? adminName || verifiedAdmin?.name || String(matchedExistingSa?.data?.name || "Super Admin")
          : verifiedAdmin?.name || "";
      const finalAdminPicture =
        verifiedAdmin?.picture || String(matchedExistingSa?.data?.photoURL || "");

      const requestOrigin = String(req.headers.origin || "").trim().replace(/\/+$/, "");
      const mergedAllowedOrigins = [
        ...(Array.isArray(existingCfg.allowedOrigins) ? existingCfg.allowedOrigins : []),
        ...(requestOrigin && /^https?:\/\//i.test(requestOrigin) ? [requestOrigin] : []),
      ];

      saveRuntimeInstallConfig({
        installed: true,
        provider,
        connectionUrl,
        ssl,
        supabaseUrl,
        supabaseAnonKey,
        firebaseConfig,
        backupDatabases: validatedBackupDbs,
        googleClientId,
        allowedOrigins: mergedAllowedOrigins,
        installedAt: new Date().toISOString(),
        installedByEmail: finalAdminEmail,
      });

      invalidateCallerProfileCache();

      setImmediate(() => {
        if (provider !== "sqlite") {
          syncPrimaryAndMirror({ reason: "install" }).catch(() => {});
        }
        seedExtraSqlBackupDatabases().catch(() => {});
      });

      const sessionToken =
        adminAction !== "keep_existing" && verifiedAdmin
          ? signSessionToken({
              uid: finalUid,
              email: verifiedAdmin.email,
              name: finalAdminName,
              picture: finalAdminPicture,
              sid: installSessionId,
              authSource: verifiedAdmin.source === "google" ? "google_oauth" : "password",
            })
          : "";

      if (sessionToken) {
        setSessionCookie(req, res, sessionToken);
      }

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
        sessionId: installSessionId,
        restoredCounts,
        googleClientId,
      });
    } catch (err: unknown) {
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
          backupDatabases: existingCfg.backupDatabases || [],
          allowedOrigins: existingCfg.allowedOrigins,
        });
      }
      const message = err instanceof Error ? err.message : "Installation failed.";
      console.error("Install complete error:", err);
      return res.status(400).json({ ok: false, error: message });
    }
  });

  app.post("/api/auth/google-session", async (req: Request, res: Response) => {
    try {
      const cfg = loadRuntimeInstallConfig();
      const clientId = String(cfg.googleClientId || "").trim();
      if (!clientId) {
        return res.status(400).json({ error: "Google Cloud OAuth Client ID is not configured." });
      }
      const credential = String(req.body?.credential || "").trim();
      const verified = await verifyGoogleCredential(credential, clientId);

      const sid = makeServerSessionId();
      const sessionPolicy = await loadServerSessionPolicy();
      const sessionTtlSec = getSessionTtlSeconds(sessionPolicy);
      if (!isSqlMode()) {
        const token = signSessionToken({
          uid: verified.uid,
          email: verified.email,
          name: verified.name,
          picture: verified.picture,
          sid,
          authSource: "google_oauth",
        }, sessionTtlSec);
        setSessionCookie(req, res, token, sessionTtlSec);
        return res.json({ token, sessionId: sid, user: verified, sessionPolicy });
      }

      await ensureNeonSchema();
      const [directRow, emailMatches] = await Promise.all([
        getDocumentRow("users", verified.uid),
        queryCollectionRows("users", [{ field: "email", op: "==", value: verified.email }]),
      ]);
      let targetUid = verified.uid;
      let existingUser: { id: string; data: Record<string, unknown> } | undefined =
        directRow.exists && directRow.data ? { id: directRow.id, data: directRow.data } : undefined;
      if (!existingUser && emailMatches.length > 0) {
        emailMatches.sort((a, b) => {
          const aRank = (a.data?.role === "super_admin" ? 0 : 2) + (a.data?.status === "approved" ? 0 : 1);
          const bRank = (b.data?.role === "super_admin" ? 0 : 2) + (b.data?.status === "approved" ? 0 : 1);
          return aRank - bRank;
        });
        existingUser = emailMatches[0];
        if (existingUser) targetUid = existingUser.id;
      }

      let finalProfile: Record<string, unknown>;
      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const deadlineMs = nowMs + 5 * 60 * 1000;
      const deadlineObj = { __type: "timestamp", iso: new Date(deadlineMs).toISOString(), ms: deadlineMs };
      let isNewRegistration = false;
      let isFirstBootstrap = false;

      if (!existingUser) {
        isNewRegistration = true;
        const [bootstrapRow, existingUserCount] = await Promise.all([
          getDocumentRow("systemSettings", "bootstrap"),
          countCollectionRows("users"),
        ]);
        const isFirst = !bootstrapRow.exists && existingUserCount === 0;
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
              selectedYear: new Date().getFullYear(),
              bootstrappedSuperAdmin: isFirst,
              authProvider: "google",
              activeSessionId: sid,
              lastSeenAt: nowObj,
              createdAt: nowObj,
              lastLoginAt: nowObj,
              ...(isFirst ? { approvedAt: nowObj } : { tokenDeadlineAt: deadlineObj }),
            },
            "set",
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
                createdAt: nowObj,
              },
              "set",
            );
          }
          return created;
        });
      } else {
        const existingData = existingUser.data || {};
        const existingDeadlineMs = Number((existingData.tokenDeadlineAt as Record<string, unknown> | undefined)?.ms || 0);
        const needsPendingDeadline =
          existingData.status === "pending_token" && (!existingData.tokenDeadlineAt || (existingDeadlineMs > 0 && existingDeadlineMs <= nowMs));
        const updatePayload: Record<string, unknown> = {
          name: existingData.name || verified.name,
          username: existingData.username || verified.email.split("@")[0],
          photoURL: verified.picture || existingData.photoURL || "",
          googleSub: verified.sub,
          emailVerified: true,
          authProvider: existingData.authProvider || "google",
          activeSessionId: sid,
          lastSeenAt: nowObj,
          lastLoginAt: nowObj,
        };
        if (needsPendingDeadline) {
          updatePayload.tokenDeadlineAt = deadlineObj;
        }
        finalProfile = await runInSqlTransaction((tx) =>
          upsertDocumentWithTx(tx, "users", targetUid, updatePayload, "merge"),
        );
      }

      invalidateCallerProfileCache(targetUid);
      if (targetUid !== verified.uid) {
        invalidateCallerProfileCache(verified.uid);
      }
      if (isNewRegistration) {
        broadcastCollectionUpdates(isFirstBootstrap ? ["users", "systemSettings"] : ["users"]);
      }

      const token = signSessionToken({
        uid: targetUid,
        email: verified.email,
        name: String(finalProfile.name || verified.name),
        picture: String(finalProfile.photoURL || verified.picture || ""),
        sid,
        authSource: "google_oauth",
      }, sessionTtlSec);
      setSessionCookie(req, res, token, sessionTtlSec);

      return res.json({
        token,
        sessionId: sid,
        sessionPolicy,
        user: {
          uid: targetUid,
          email: verified.email,
          displayName: String(finalProfile.name || verified.name),
          photoURL: String(finalProfile.photoURL || verified.picture || ""),
          providerData: [{ providerId: "google.com" }],
        },
        profile: sanitizeUserDoc(finalProfile),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Google Sign-In failed.";
      return res.status(401).json({ error: message });
    }
  });

  app.post("/api/auth/password-login", async (req: Request, res: Response) => {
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
      const verifiable = matches
        .filter((row) => {
          const storedHash = String(row.data?.passwordHash || "");
          return Boolean(storedHash && verifyPassword(password, storedHash));
        })
        .sort((a, b) => {
          const aRank = (a.data?.role === "super_admin" ? 0 : 2) + (a.data?.status === "approved" ? 0 : 1);
          const bRank = (b.data?.role === "super_admin" ? 0 : 2) + (b.data?.status === "approved" ? 0 : 1);
          return aRank - bRank;
        });

      const userRow = verifiable[0];
      if (!userRow) {
        return res.status(401).json({ error: "The email or password you entered is incorrect." });
      }

      const sessionPolicy = await loadServerSessionPolicy();
      const sessionTtlSec = getSessionTtlSeconds(sessionPolicy);
      const sid = makeServerSessionId();
      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const updatePatch: Record<string, unknown> = {
        lastLoginAt: nowObj,
        lastSeenAt: nowObj,
        activeSessionId: sid,
        activeSessionStartedAt: nowObj,
        activeSessionEndReason: null,
      };
      if (userRow.data?.status === "pending_token" && !userRow.data?.tokenDeadlineAt) {
        const deadlineMs = nowMs + 5 * 60 * 1000;
        updatePatch.tokenDeadlineAt = { __type: "timestamp", iso: new Date(deadlineMs).toISOString(), ms: deadlineMs };
      }
      const updated = await runInSqlTransaction((tx) =>
        upsertDocumentWithTx(tx, "users", userRow.id, updatePatch, "merge"),
      );
      invalidateCallerProfileCache(userRow.id);

      const token = signSessionToken({
        uid: userRow.id,
        email,
        name: String(updated.name || email.split("@")[0]),
        sid,
        authSource: "password",
      }, sessionTtlSec);
      setSessionCookie(req, res, token, sessionTtlSec);

      return res.json({
        token,
        sessionId: sid,
        sessionPolicy,
        user: {
          uid: userRow.id,
          email,
          displayName: String(updated.name || email.split("@")[0]),
          photoURL: String(updated.photoURL || ""),
          providerData: [{ providerId: "password" }],
        },
        profile: sanitizeUserDoc(updated),
      });
    } catch (err) {
      console.error("SQL password login error:", err);
      return res.status(500).json({ error: "Sign-in failed." });
    }
  });

  app.post("/api/auth/firebase-password-login", async (req: Request, res: Response) => {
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
      const sid = makeServerSessionId();
      const sessionPolicy = await loadServerSessionPolicy();
      const sessionTtlSec = getSessionTtlSeconds(sessionPolicy);

      if (!isSqlMode()) {
        const token = signSessionToken({
          uid: decoded.uid,
          email,
          name: displayName,
          picture,
          sid,
          authSource: signInProvider === "google.com" ? "google_oauth" : "password",
        }, sessionTtlSec);
        setSessionCookie(req, res, token, sessionTtlSec);
        return res.json({
          token,
          sessionId: sid,
          sessionPolicy,
          user: {
            uid: decoded.uid,
            email,
            displayName,
            photoURL: picture,
            providerData: [{ providerId: signInProvider }],
          },
        });
      }

      await ensureNeonSchema();
      const [directRow, rawEmailMatches] = await Promise.all([
        getDocumentRow("users", decoded.uid),
        queryCollectionRows("users", [{ field: "email", op: "==", value: email }]),
      ]);
      const emailMatches = [...rawEmailMatches].sort((a, b) => {
        const aScore =
          (a.data?.role === "super_admin" ? 0 : 10) +
          (a.data?.status === "approved" ? 0 : 5) +
          (a.id === decoded.uid ? 0 : 1);
        const bScore =
          (b.data?.role === "super_admin" ? 0 : 10) +
          (b.data?.status === "approved" ? 0 : 5) +
          (b.id === decoded.uid ? 0 : 1);
        return aScore - bScore;
      });

      const existingUser =
        emailMatches[0] ||
        (directRow.exists && directRow.data ? { id: directRow.id, data: directRow.data } : null);
      const targetUid = existingUser ? existingUser.id : decoded.uid;

      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const deadlineMs = nowMs + 5 * 60 * 1000;
      const deadlineObj = { __type: "timestamp", iso: new Date(deadlineMs).toISOString(), ms: deadlineMs };

      let finalProfile: Record<string, unknown>;
      let isNewRegistration = false;

      if (!existingUser) {
        isNewRegistration = true;
        finalProfile = await runInSqlTransaction((tx) =>
          upsertDocumentWithTx(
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
              selectedYear: new Date().getFullYear(),
              authProvider: signInProvider === "google.com" ? "google" : "password",
              activeSessionId: sid,
              activeSessionStartedAt: nowObj,
              activeSessionEndReason: null,
              lastSeenAt: nowObj,
              ...(rawPassword.length >= 6 ? { passwordHash: hashPassword(rawPassword) } : {}),
              createdAt: nowObj,
              lastLoginAt: nowObj,
              tokenDeadlineAt: deadlineObj,
            },
            "set",
          ),
        );
      } else {
        const existingData = existingUser.data || {};
        const updatePayload: Record<string, unknown> = {
          firebaseUid: decoded.uid,
          activeSessionId: sid,
          activeSessionStartedAt: nowObj,
          activeSessionEndReason: null,
          lastSeenAt: nowObj,
          lastLoginAt: nowObj,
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
        finalProfile = await runInSqlTransaction((tx) =>
          upsertDocumentWithTx(tx, "users", targetUid, updatePayload, "merge"),
        );
      }

      invalidateCallerProfileCache(targetUid);
      if (targetUid !== decoded.uid) {
        invalidateCallerProfileCache(decoded.uid);
      }
      if (isNewRegistration) {
        broadcastCollectionUpdates(["users"]);
      }

      const token = signSessionToken({
        uid: targetUid,
        email,
        name: String(finalProfile.name || displayName),
        picture: String(finalProfile.photoURL || picture),
        sid,
        authSource: signInProvider === "google.com" ? "google_oauth" : "password",
      }, sessionTtlSec);
      setSessionCookie(req, res, token, sessionTtlSec);

      return res.json({
        token,
        sessionId: sid,
        sessionPolicy,
        user: {
          uid: targetUid,
          email,
          displayName: String(finalProfile.name || displayName),
          photoURL: String(finalProfile.photoURL || picture),
          providerData: [{ providerId: signInProvider }],
        },
        profile: sanitizeUserDoc(finalProfile),
      });
    } catch (err) {
      console.error("Firebase verified session exchange failed:", err);
      return res.status(401).json({ error: "Firebase sign-in verification failed." });
    }
  });

  app.post("/api/auth/password-register", async (req: Request, res: Response) => {
    if (!isSqlMode()) {
      return res.status(400).json({ error: "SQL database is not active." });
    }
    try {
      await ensureNeonSchema();
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      const name = String(req.body?.name || "").trim();
      const username = String(req.body?.username || "").trim();
      const tokenCode = String(req.body?.tokenCode || "").trim().toUpperCase();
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

      let verifiedTokenSchoolId = "";
      if (tokenCode) {
        if (!checkRateLimit(`register-token:${clientIpKey(req)}`, 25, 5 * 60 * 1000)) {
          return res.status(429).json({ error: "Too many access token attempts. Please wait a few minutes." });
        }
        const tokenRow = await getDocumentRow("accessTokens", tokenCode);
        if (!tokenRow.exists || tokenRow.data?.status !== "active") {
          return res.status(400).json({ error: "Invalid or already used access token." });
        }
        const expMs = parseAnyTimestampMs(tokenRow.data?.expiresAt);
        if (expMs > 0 && Date.now() > expMs) {
          return res.status(400).json({ error: "Access token has expired. Ask your admin to generate a new one." });
        }
        verifiedTokenSchoolId = String(tokenRow.data?.schoolId || "").trim();
        if (!verifiedTokenSchoolId) {
          return res.status(400).json({ error: "This access token is not assigned to a valid school." });
        }
      }

      const uid = `usr_${crypto.randomBytes(10).toString("hex")}`;
      const sid = makeServerSessionId();
      const nowMs = Date.now();
      const deadlineMs = nowMs + 5 * 60 * 1000;
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const deadlineObj = { __type: "timestamp", iso: new Date(deadlineMs).toISOString(), ms: deadlineMs };

      const sessionPolicy = await loadServerSessionPolicy();
      const sessionTtlSec = getSessionTtlSeconds(sessionPolicy);

      const created = await runInSqlTransaction(async (tx) => {
        if (tokenCode) {
          const freshToken = await getDocumentRow("accessTokens", tokenCode);
          if (!freshToken.exists || freshToken.data?.status !== "active") {
            throw new Error("Invalid or already used access token.");
          }
          await upsertDocumentWithTx(
            tx,
            "accessTokens",
            tokenCode,
            {
              status: "used",
              usedBy: uid,
              usedByEmail: email,
              usedAt: nowObj,
              updatedAt: nowObj,
            },
            "merge",
          );
        }

        return upsertDocumentWithTx(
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
            status: tokenCode ? "token_verified" : "pending_token",
            schoolId: tokenCode ? verifiedTokenSchoolId : null,
            ...(tokenCode ? { tokenCode, tokenVerifiedAt: nowObj, tokenDeadlineAt: null } : { tokenDeadlineAt: deadlineObj }),
            selectedYear: new Date().getFullYear(),
            passwordHash: hashPassword(password),
            authProvider: "password",
            activeSessionId: sid,
            activeSessionStartedAt: nowObj,
            activeSessionEndReason: null,
            lastSeenAt: nowObj,
            createdAt: nowObj,
            lastLoginAt: nowObj,
          },
          "set",
        );
      });
      invalidateCallerProfileCache();
      broadcastCollectionUpdates(tokenCode ? ["users", "accessTokens"] : ["users"]);

      const token = signSessionToken({
        uid,
        email,
        name: String(created.name || ""),
        sid,
        authSource: "password",
      }, sessionTtlSec);
      setSessionCookie(req, res, token, sessionTtlSec);

      return res.json({
        token,
        sessionId: sid,
        sessionPolicy,
        user: {
          uid,
          email,
          displayName: String(created.name || ""),
          photoURL: "",
          providerData: [{ providerId: "password" }],
        },
        profile: sanitizeUserDoc(created),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Registration failed.";
      if (message.includes("access token")) {
        return res.status(400).json({ error: message });
      }
      console.error("SQL password register error:", err);
      return res.status(500).json({ error: "Registration failed." });
    }
  });

  app.post("/api/auth/verify-token", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isSqlMode() && !isPrimaryFailoverActive()) {
      return res.status(400).json({ error: "Use Firestore token verification when Firebase mode is active." });
    }
    try {
      await ensureNeonSchema();
      const caller = req.authUser!;
      if (!checkRateLimit(`token-verify:${caller.uid}`, 25, 5 * 60 * 1000)) {
        return res.status(429).json({ error: "Too many access token attempts. Please wait a few minutes." });
      }
      const normalizedCode = String(req.body?.code || "").trim().toUpperCase();
      if (!normalizedCode) {
        return res.status(400).json({ error: "Enter the access token provided by your administrator." });
      }

      const resolved = await resolveCallerUserRow(caller);
      const userDocId = resolved?.docId || req.callerProfileDocId || caller.uid;
      const userData = resolved?.data || req.callerProfile;
      if (!userData) {
        return res.status(404).json({ error: "User profile not found." });
      }
      const currentStatus = normalizeUserStatus(userData.status);
      if (currentStatus === "approved") {
        return res.status(400).json({ error: "Your account is already approved." });
      }
      if (currentStatus === "token_verified") {
        return res.json({
          ok: true,
          alreadyVerified: true,
          code: String(userData.tokenCode || normalizedCode),
          schoolId: String(userData.schoolId || ""),
          profile: sanitizeUserDoc(userData),
        });
      }
      if (currentStatus !== "pending_token") {
        return res.status(400).json({ error: "Your account status cannot verify a token right now." });
      }

      const tokenRow = await getDocumentRow("accessTokens", normalizedCode);
      if (!tokenRow.exists || tokenRow.data?.status !== "active") {
        return res.status(400).json({ error: "Invalid or already used token." });
      }
      const expMs = parseAnyTimestampMs(tokenRow.data?.expiresAt);
      if (expMs > 0 && Date.now() > expMs) {
        return res.status(400).json({ error: "Token has expired. Ask your admin to generate a new one." });
      }
      const schoolId = String(tokenRow.data?.schoolId || "").trim();
      if (!schoolId) {
        return res.status(400).json({ error: "This token is missing a valid school assignment." });
      }

      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const callerEmail = String(caller.email || userData.email || "").trim().toLowerCase();

      const updatedUser = await runInSqlTransaction(async (tx) => {
        const freshToken = await getDocumentRow("accessTokens", normalizedCode);
        if (!freshToken.exists || freshToken.data?.status !== "active") {
          throw new Error("Invalid or already used token.");
        }
        await upsertDocumentWithTx(
          tx,
          "accessTokens",
          normalizedCode,
          {
            status: "used",
            usedBy: userDocId,
            usedByEmail: callerEmail,
            usedAt: nowObj,
            updatedAt: nowObj,
          },
          "merge",
        );
        return upsertDocumentWithTx(
          tx,
          "users",
          userDocId,
          {
            status: "token_verified",
            role: normalizeUserRole(userData.role || "staff") || "staff",
            schoolId,
            tokenCode: normalizedCode,
            tokenDeadlineAt: null,
            tokenVerifiedAt: nowObj,
            updatedAt: nowObj,
          },
          "merge",
        );
      });

      invalidateCallerProfileCache(userDocId);
      broadcastCollectionUpdates(["accessTokens", "users"]);

      return res.json({
        ok: true,
        code: normalizedCode,
        schoolId,
        schoolName: String(tokenRow.data?.schoolName || ""),
        profile: sanitizeUserDoc(updatedUser),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to verify access token.";
      if (message.includes("token")) {
        return res.status(400).json({ error: message });
      }
      console.error("SQL verify token error:", err);
      return res.status(500).json({ error: "Failed to verify access token." });
    }
  });

  app.get("/api/auth/session-policy", requireAuth, async (_req: AuthedRequest, res: Response) => {
    const policy = await loadServerSessionPolicy();
    return res.json({ policy });
  });

  app.get("/api/auth/session", async (req: Request, res: Response) => {
    const { token } = extractAuthToken(req);
    if (!token) {
      return res.json({ authenticated: false, user: null, profile: null });
    }
    try {
      const caller = await verifyIncomingToken(token);
      const sessionPolicy = await loadServerSessionPolicy();
      if (isSqlMode()) {
        const resolved = await resolveCallerUserRow(caller);
        const profile = resolved?.data || null;
        if (caller.isCustomSession && (caller.iatMs || caller.iat)) {
          const issuedAtMs = Number(caller.iatMs || Number(caller.iat || 0) * 1000);
          if (
            sessionPolicy.sessionRevokedBeforeMs > 0 &&
            issuedAtMs < sessionPolicy.sessionRevokedBeforeMs &&
            !isApprovedSuperAdmin(profile)
          ) {
            invalidateCallerProfileCache(caller.uid);
            clearSessionCookie(req, res);
            return res.json({
              authenticated: false,
              sessionRevoked: true,
              reason: "admin_revoked",
              user: null,
              profile: null,
            });
          }
          if (
            sessionPolicy.maxSessionHours > 0 &&
            Date.now() - issuedAtMs > sessionPolicy.maxSessionHours * 3600 * 1000
          ) {
            invalidateCallerProfileCache(caller.uid);
            clearSessionCookie(req, res);
            return res.json({
              authenticated: false,
              sessionRevoked: true,
              reason: "max_session_expired",
              user: null,
              profile: null,
            });
          }
        }
        if (caller.isCustomSession && caller.sid && !profile) {
          invalidateCallerProfileCache(caller.uid);
          clearSessionCookie(req, res);
          return res.json({
            authenticated: false,
            sessionRevoked: true,
            reason: "account_deleted",
            user: null,
            profile: null,
          });
        }
        if (caller.isCustomSession && caller.sid && profile) {
          const profileEnded =
            !profile.activeSessionId &&
            (profile.activeSessionId === null ||
              Boolean(profile.activeSessionEndReason) ||
              Boolean(profile.activeSessionEndedAt));
          const profileReplaced =
            sessionPolicy.singleDeviceOnly !== false &&
            typeof profile.activeSessionId === "string" &&
            Boolean(profile.activeSessionId) &&
            profile.activeSessionId !== caller.sid;

          if (profileEnded || profileReplaced) {
            invalidateCallerProfileCache(caller.uid);
            clearSessionCookie(req, res);
            return res.json({
              authenticated: false,
              sessionRevoked: true,
              reason: profileEnded
                ? String(profile.activeSessionEndReason || "session_ended")
                : "signed_in_elsewhere",
              user: null,
              profile: null,
            });
          }
        }
        const effectiveUid = resolved?.docId || caller.uid;
        return res.json({
          authenticated: true,
          token: token.startsWith("sfm.") ? token : undefined,
          sessionId: caller.sid || "",
          sessionPolicy,
          user: {
            uid: effectiveUid,
            email: caller.email || String(profile?.email || ""),
            displayName: String(profile?.name || caller.name || ""),
            photoURL: String(profile?.photoURL || caller.picture || ""),
            providerData: [{ providerId: caller.firebase?.sign_in_provider || "password" }],
          },
          profile: sanitizeUserDoc(profile),
        });
      }
      return res.json({
        authenticated: true,
        token: token.startsWith("sfm.") ? token : undefined,
        sessionId: caller.sid || "",
        sessionPolicy,
        user: {
          uid: caller.uid,
          email: caller.email || "",
          displayName: caller.name || "",
          photoURL: caller.picture || "",
          providerData: [{ providerId: caller.firebase?.sign_in_provider || "password" }],
        },
        profile: null,
      });
    } catch {
      clearSessionCookie(req, res);
      return res.json({ authenticated: false, user: null, profile: null });
    }
  });

  app.post("/api/auth/logout", async (req: Request, res: Response) => {
    const { token, viaCookie } = extractAuthToken(req);
    if (viaCookie && !isCookieCsrfAllowed(req)) {
      return res.status(403).json({ error: "Forbidden: cross-site request rejected." });
    }
    const rawReason = String(req.body?.reason || "manual").trim().toLowerCase();
    const allowedReasons = new Set([
      "manual",
      "idle_timeout",
      "pc_locked",
      "max_session_expired",
      "browser_closed",
      "session_revoked",
      "admin_revoked",
    ]);
    const reason = allowedReasons.has(rawReason) ? rawReason : "manual";
    const nowMs = Date.now();
    const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
    try {
      if (token && isSqlMode()) {
        const caller = await verifyIncomingToken(token).catch(() => null);
        if (caller) {
          const resolved = await resolveCallerUserRow(caller).catch(() => null);
          const docId = resolved?.docId || caller.uid;
          if (
            resolved?.data &&
            (!caller.sid || !resolved.data.activeSessionId || resolved.data.activeSessionId === caller.sid)
          ) {
            await runInSqlTransaction((tx) =>
              upsertDocumentWithTx(
                tx,
                "users",
                docId,
                {
                  activeSessionId: null,
                  activeSessionEndedAt: nowObj,
                  activeSessionEndReason: reason,
                },
                "merge",
              ),
            ).catch(() => {});
          }
          invalidateCallerProfileCache(caller.uid);
          broadcastCollectionUpdates(["users"]);
        }
      }
    } finally {
      clearSessionCookie(req, res);
    }
    return res.json({ ok: true, reason });
  });

  app.post("/api/auth/change-password", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isSqlMode()) {
      return res.status(400).json({ error: "Password updates use Firebase Auth on Firebase mode." });
    }
    try {
      const uid = req.authUser!.uid;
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
      await runInSqlTransaction((tx) =>
        upsertDocumentWithTx(
          tx,
          "users",
          uid,
          { passwordHash: hashPassword(newPassword), updatedAt: { __type: "serverTimestamp" } },
          "merge",
        ),
      );
      invalidateCallerProfileCache(uid);
      return res.json({ ok: true });
    } catch (err) {
      console.error("Change password error:", err);
      return res.status(500).json({ error: "Failed to update password." });
    }
  });

  app.post("/api/admin/update-auth-config", requireAuth, async (req: AuthedRequest, res: Response) => {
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
        firebaseConfig,
      });
      return res.json({ ok: true, install: getPublicInstallInfo(saved) });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to update auth config.";
      return res.status(400).json({ error: message });
    }
  });

  app.get("/api/db/status", async (_req: Request, res: Response) => {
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
        sqliteMirrorReady: false,
      });
    }
    const sqlConfigured = isSqlMode();
    if (!sqlConfigured) {
      await getSqliteMirrorDb().catch(() => {});
      const fbReady = Boolean(cfg.firebaseConfig?.apiKey && cfg.firebaseConfig?.projectId);
      return res.json({
        provider: "firebase",
        neonConfigured: false,
        sqlConfigured: false,
        firebaseConfigured: fbReady,
        schemaReady: fbReady,
        installed: cfg.installed,
        failoverActive: false,
        sqliteMirrorReady: true,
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
        sqliteMirrorReady: true,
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
        error: `Unable to connect to ${provider} database.`,
      });
    }
  });

  app.get("/api/db/events", requireAuth, async (req: AuthedRequest, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: "connected", at: Date.now() })}\n\n`);

    const clientEntry = { res, isSuperAdmin: isAuthorizedSuperAdminRequest(req) };
    sseClients.add(clientEntry);
    if (clientEntry.isSuperAdmin && latestSyncProgress?.active) {
      res.write(`data: ${JSON.stringify({ type: "sync_progress", ...latestSyncProgress })}\n\n`);
    }
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(clientEntry);
      }
    }, 25000);

    req.on("close", () => {
      clearInterval(keepAlive);
      sseClients.delete(clientEntry);
    });
  });

  app.post("/api/db/query", requireAuth, async (req: AuthedRequest, res: Response) => {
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
      const rows = await queryCollectionRows(collectionName, filters as QueryFilter[]);
      const effectiveUid = req.callerProfileDocId || req.authUser!.uid;
      const visible = filterReadableRows(
        collectionName,
        rows,
        effectiveUid,
        req.callerProfile,
      );
      return res.json({ docs: visible });
    } catch (err) {
      console.error("SQL query failed:", err);
      const message = err instanceof Error ? err.message : "Database query failed.";
      return res.status(500).json({ error: message || "Database query failed." });
    }
  });

  app.post("/api/db/query-batch", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (getActiveDbProvider() === "none") {
      return res.status(503).json({ error: "Database is not configured." });
    }
    try {
      const { queries } = req.body || {};
      if (!Array.isArray(queries) || queries.length === 0 || queries.length > 16) {
        return res.status(400).json({ error: "Provide between 1 and 16 queries." });
      }
      const effectiveUid = req.callerProfileDocId || req.authUser!.uid;
      const entries = await Promise.all(
        queries.map(async (qItem: { key?: unknown; collection?: unknown; filters?: unknown }, index: number) => {
          const collectionName = typeof qItem?.collection === "string" ? qItem.collection : "";
          if (!COLLECTION_TABLE_MAP[collectionName]) {
            throw new Error(`Invalid collection name at index ${index}.`);
          }
          const filters = Array.isArray(qItem?.filters) ? (qItem.filters as QueryFilter[]) : [];
          const key = typeof qItem?.key === "string" && qItem.key ? qItem.key : `${collectionName}:${index}`;
          const rows = await queryCollectionRows(collectionName, filters);
          const visible = filterReadableRows(collectionName, rows, effectiveUid, req.callerProfile);
          return [key, { docs: visible }];
        }),
      );
      return res.json({ results: Object.fromEntries(entries) });
    } catch (err) {
      console.error("SQL batch query failed:", err);
      const message = err instanceof Error ? err.message : "Database batch query failed.";
      const status = message.startsWith("Invalid collection") ? 400 : 500;
      return res.status(status).json({ error: message || "Database batch query failed." });
    }
  });

  app.post("/api/db/doc", requireAuth, async (req: AuthedRequest, res: Response) => {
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
        const ok = checkRateLimit(`token-lookup:${req.authUser!.uid}`, 25, 5 * 60 * 1000);
        if (!ok) {
          return res.status(429).json({ error: "Too many access token attempts. Please wait a few minutes." });
        }
      }
      const effectiveUid = req.callerProfileDocId || req.authUser!.uid;
      let row = await getDocumentRow(collectionName, docId);
      if (
        collectionName === "users" &&
        !row.exists &&
        (docId === req.authUser!.uid || docId === effectiveUid) &&
        req.callerProfile
      ) {
        row = { id: effectiveUid, exists: true, data: req.callerProfile };
      }
      if (!canReadSingleDoc(collectionName, row.id, row.data, effectiveUid, req.callerProfile)) {
        return res.status(403).json({ error: "Missing or insufficient permissions." });
      }
      const safeData =
        collectionName === "users"
          ? sanitizeUserDoc(row.data)
          : collectionName === "accessTokens"
            ? sanitizeTokenDocForCaller(row.data, req.callerProfile)
            : row.data;
      return res.json({ id: row.id, exists: row.exists, data: safeData });
    } catch (err) {
      console.error("SQL getDoc failed:", err);
      const message = err instanceof Error ? err.message : "Database read failed.";
      return res.status(500).json({ error: message || "Database read failed." });
    }
  });

  app.get("/api/db/school-summary", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (getActiveDbProvider() === "none") {
      return res.status(503).json({ error: "Database is not configured." });
    }
    try {
      const effectiveUid = req.callerProfileDocId || req.authUser!.uid;
      const allSchools = await queryCollectionRows("schools", []);
      const visibleSchools = filterReadableRows("schools", allSchools, effectiveUid, req.callerProfile);
      const rawCounts = await getSchoolSummaryCounts();
      const statsBySchool: Record<string, { students: number; classes: number; payments: number }> = {};
      for (const s of visibleSchools) {
        statsBySchool[s.id] = rawCounts[s.id] || { students: 0, classes: 0, payments: 0 };
      }
      return res.json({ schools: visibleSchools, statsBySchool });
    } catch (err) {
      console.error("Failed loading school summary:", err);
      return res.status(500).json({ error: "Failed to load school summary." });
    }
  });

  app.post("/api/db/mutate", requireAuth, async (req: AuthedRequest, res: Response) => {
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
      const payload = typeof data === "object" && data !== null ? { ...(data as Record<string, unknown>) } : {};
      if (collectionName === "users") {
        delete payload.passwordHash;
      }

      await assertWriteAuthorized(
        collectionName,
        op,
        op === "create" && !requestedId ? "" : docId,
        payload,
        req.authUser!,
        req.callerProfile,
        req.callerProfileDocId,
        clientIpKey(req),
      );

      if (collectionName === "systemSettings" && docId === "sessionPolicy" && op !== "delete") {
        const cleanPolicy = normalizeSessionPolicy(payload);
        Object.assign(payload, cleanPolicy);
        invalidateSessionPolicyCache();
      }

      const fastRes = await runFastSqlWriteBatch([
        {
          op: op as FastWriteOpInput["op"],
          collectionName,
          docId,
          data: payload,
        },
      ]);
      const saved = fastRes.results[0]?.data ?? null;
      if (collectionName === "users") {
        invalidateCallerProfileCache(docId);
      }
      if (collectionName === "systemSettings") {
        invalidateSessionPolicyCache();
      }

      const payloadKeys = Object.keys(payload);
      const isQuietUserPresenceWrite =
        collectionName === "users" &&
        (op === "merge" || op === "update") &&
        payloadKeys.length > 0 &&
        payloadKeys.every((k) =>
          ["lastSeenAt", "lastLoginAt", "activeSessionStartedAt", "updatedAt"].includes(k),
        );
      if (!isQuietUserPresenceWrite) {
        broadcastCollectionUpdates([collectionName]);
      }
      return res.json({
        id: docId,
        data: collectionName === "users" ? sanitizeUserDoc(saved) : saved,
        backgroundSyncQueued: isSqlMode(),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Database write failed.";
      if (message.startsWith("Permission denied")) {
        return res.status(403).json({ error: message });
      }
      if (message.startsWith("Invalid ")) {
        return res.status(400).json({ error: message });
      }
      if (/^Document .+ not found\.$/i.test(message)) {
        return res.status(404).json({ error: message });
      }
      console.error("SQL mutate failed:", err);
      return res.status(500).json({ error: "Database write failed." });
    }
  });

  app.post("/api/db/batch", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (getActiveDbProvider() === "none") {
      return res.status(503).json({ error: "Database is not configured." });
    }
    try {
      await ensureNeonSchema();
      const { operations = [] } = req.body || {};
      if (!Array.isArray(operations) || operations.length === 0) {
        return res.json({ committed: 0 });
      }
      if (operations.length > 1000) {
        return res.status(400).json({ error: "Batch exceeds 1000 operations." });
      }

      const preparedOps: FastWriteOpInput[] = [];
      let touchesUsers = false;
      for (const item of operations) {
        if (!item || typeof item.collection !== "string" || !COLLECTION_TABLE_MAP[item.collection]) {
          return res.status(400).json({ error: "Invalid collection in batch." });
        }
        if (!["set", "merge", "update", "delete"].includes(item.op)) {
          return res.status(400).json({ error: "Invalid operation in batch." });
        }
        const docId = item.id ? String(item.id) : "";
        const payload = typeof item.data === "object" && item.data !== null ? { ...item.data } : {};
        if (item.collection === "users") {
          delete payload.passwordHash;
          touchesUsers = true;
        }
        await assertWriteAuthorized(
          item.collection,
          item.op,
          docId,
          payload,
          req.authUser!,
          req.callerProfile,
          req.callerProfileDocId,
          clientIpKey(req),
        );
        preparedOps.push({
          op: item.op,
          collectionName: item.collection,
          docId: docId || generateDocId(),
          data: payload,
        });
      }

      const fastRes = await runFastSqlWriteBatch(preparedOps);
      if (touchesUsers) {
        invalidateCallerProfileCache();
      }

      broadcastCollectionUpdates(fastRes.touchedCollections);
      return res.json({
        committed: preparedOps.length,
        backgroundSyncQueued: isSqlMode(),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Batch commit failed.";
      if (message.startsWith("Permission denied")) {
        return res.status(403).json({ error: message });
      }
      if (message.startsWith("Invalid ")) {
        return res.status(400).json({ error: message });
      }
      console.error("SQL batch failed:", err);
      return res.status(500).json({ error: "Batch database write failed." });
    }
  });

  app.get("/api/db/bootstrap-status", async (_req: Request, res: Response) => {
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

  app.post("/api/auth/sync-firebase-profile", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (getActiveDbProvider() === "none") {
      return res.json({ synced: false });
    }
    try {
      await ensureNeonSchema();
      const uid = req.authUser!.uid;
      if (req.callerProfile) {
        return res.json({
          synced: true,
          id: req.callerProfileDocId || uid,
          data: sanitizeUserDoc(req.callerProfile),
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
      const canBootstrapSuper =
        userCount === 0 &&
        !bootstrapRow.exists &&
        requestedRole === "super_admin" &&
        requestedStatus === "approved";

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
            email: String(req.authUser!.email || profilePayload.email || "").toLowerCase(),
          },
          "set",
        );
        if (canBootstrapSuper) {
          await upsertDocumentWithTx(
            tx,
            "systemSettings",
            "bootstrap",
            bootstrapPayload || {
              installed: true,
              firstSuperAdminUid: uid,
              firstSuperAdminEmail: String(req.authUser!.email || "").toLowerCase(),
              migratedFromFirebase: true,
            },
            "set",
          );
        }
        return upserted;
      });

      invalidateCallerProfileCache();
      broadcastCollectionUpdates(["users", "systemSettings"]);
      return res.json({ synced: true, data: sanitizeUserDoc(saved) });
    } catch (err) {
      console.error("Profile sync failed:", err);
      return res.status(500).json({ error: "Failed to sync profile to SQL database." });
    }
  });

  app.get("/api/admin/neon-schema", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    const requestedProvider = req.query.provider ? normalizeDbProvider(req.query.provider) : getActiveDbProvider();
    return res.json({
      provider: requestedProvider,
      sql: getSchemaSql(requestedProvider),
      tables: Object.entries(COLLECTION_TABLE_MAP).map(([collectionName, cfg]) => ({
        collection: collectionName,
        table: cfg.table,
      })),
    });
  });

  app.post("/api/admin/neon-init", requireAuth, async (req: AuthedRequest, res: Response) => {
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
      const counts: Record<string, number> = {};
      for (const colName of Object.keys(COLLECTION_TABLE_MAP)) {
        counts[colName] = await countCollectionRows(colName);
      }
      return res.json({
        ok: true,
        provider: getActiveDbProvider(),
        tables: Object.keys(COLLECTION_TABLE_MAP).length,
        counts,
      });
    } catch (err) {
      console.error("SQL init failed:", err);
      return res.status(500).json({ error: "Failed to initialize SQL tables." });
    }
  });

  app.post("/api/admin/migrate-from-firebase", requireAuth, async (req: AuthedRequest, res: Response) => {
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

      const importedCounts: Record<string, number> = {};
      await runInSqlTransaction(async (tx) => {
        for (const [colName, rows] of Object.entries(collections)) {
          if (!COLLECTION_TABLE_MAP[colName] || !Array.isArray(rows)) continue;
          const batchItems: Array<{ docId: string; data: Record<string, unknown> }> = [];
          for (const row of rows) {
            if (!row || typeof row !== "object") continue;
            const docObj = row as Record<string, unknown>;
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

  app.post("/api/admin/restore-backup", requireAuth, async (req: AuthedRequest, res: Response) => {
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
      const replaceCollections = Array.isArray(req.body?.replaceCollections)
        ? req.body.replaceCollections.filter((name: unknown): name is string => typeof name === "string" && Boolean(COLLECTION_TABLE_MAP[name]))
        : [];

      if (!collections || typeof collections !== "object") {
        return res.status(400).json({ error: "Missing collections payload." });
      }

      const callerUid = req.authUser!.uid;
      const restoredCounts: Record<string, number> = {};
      const touched = new Set<string>();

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
          const batchItems: Array<{ docId: string; data: Record<string, unknown> }> = [];
          for (const row of rows) {
            if (!row || typeof row !== "object") continue;
            const docObj = row as Record<string, unknown>;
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

      invalidateCallerProfileCache();
      broadcastCollectionUpdates([...touched]);
      return res.json({ ok: true, provider: getActiveDbProvider(), mode, restoredCounts });
    } catch (err) {
      console.error("SQL backup restore failed:", err);
      return res.status(500).json({ error: "Failed to restore backup into SQL database." });
    }
  });

  function isAuthorizedSuperAdminRequest(req: AuthedRequest): boolean {
    if (req.callerProfile) {
      return isApprovedSuperAdmin(req.callerProfile);
    }
    const cfg = loadRuntimeInstallConfig();
    return Boolean(
      cfg.provider === "firebase" &&
        cfg.installedByEmail &&
        req.authUser?.email?.toLowerCase() === cfg.installedByEmail.toLowerCase(),
    );
  }

  function normalizeClientSnapshot(
    rawSnapshot: unknown,
  ): Record<string, Array<{ id: string; data: Record<string, unknown> }>> {
    const cleanSnapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
    if (!rawSnapshot || typeof rawSnapshot !== "object") return cleanSnapshot;
    for (const [colName, rows] of Object.entries(rawSnapshot as Record<string, unknown>)) {
      if (!COLLECTION_TABLE_MAP[colName] || !Array.isArray(rows)) continue;
      cleanSnapshot[colName] = rows
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
        .map((r) => {
          const id = String(r.id || generateDocId());
          const copy = { ...r };
          delete copy.id;
          const keys = Object.keys(copy);
          const unwrapped =
            keys.length === 1 &&
            copy.data &&
            typeof copy.data === "object" &&
            !Array.isArray(copy.data)
              ? { ...(copy.data as Record<string, unknown>) }
              : copy;
          return { id, data: unwrapped };
        });
    }
    return cleanSnapshot;
  }

  function normalizeResolutionMap(raw: unknown): Record<string, ConflictResolutionChoice> {
    const out: Record<string, ConflictResolutionChoice> = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v === "latest" || v === "external" || v === "mirror" || v === "skip") {
        out[k] = v;
      }
    }
    return out;
  }

  app.get("/api/admin/mirror-status", requireAuth, async (req: AuthedRequest, res: Response) => {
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

  app.post("/api/admin/sync-preview", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required to inspect database sync." });
    }
    try {
      const primaryPreviewRaw = await previewPrimaryAndMirrorSync({ emitProgress: true });
      const { primarySnapshot: preloadedPrimarySnapshot, ...primaryToBackup } = primaryPreviewRaw;
      const status = await getFullMirrorSyncStatus();

      let firestorePartner: (Awaited<ReturnType<typeof previewExternalAgainstActiveLocal>> & {
        projectId: string;
      }) | null = null;
      if (req.body?.firestoreSnapshot && typeof req.body.firestoreSnapshot === "object") {
        const cleanFs = normalizeClientSnapshot(req.body.firestoreSnapshot);
        const fsPreview = await previewExternalAgainstActiveLocal(cleanFs, {
          primarySnapshot: preloadedPrimarySnapshot,
        });
        firestorePartner = {
          ...fsPreview,
          projectId: status.firestoreProjectId || "",
        };
      }

      const dbTotals = {
        primary: primaryToBackup.available ? primaryToBackup.externalTotalRecords : 0,
        sqlite: status.totalMirroredRecords,
        firestore: firestorePartner ? firestorePartner.externalTotalRecords : null,
      };

      const anyPendingSync = Boolean(
        primaryToBackup.hasDifferences || firestorePartner?.hasDifferences || status.pendingOutboxCount > 0,
      );

      return res.json({
        ok: true,
        status,
        dbTotals,
        primaryToBackup,
        firestorePartner,
        anyPendingSync,
      });
    } catch (err) {
      console.error("Sync preview failed:", err);
      return res.status(500).json({ error: "Failed to inspect database synchronization state." });
    }
  });

  app.post("/api/admin/sync-execute", requireAuth, async (req: AuthedRequest, res: Response) => {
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
        firestoreLocalResolutions = {},
      } = req.body || {};

      const hasPrimarySyncWork = Boolean(
        approvePrimaryToBackup ||
          approveBackupToPrimary ||
          forceAllPrimaryToBackup ||
          forceAllBackupToPrimary ||
          Object.keys(primaryBackupResolutions || {}).length > 0,
      );

      const primaryBackupResult = hasPrimarySyncWork
        ? await executeApprovedPrimaryMirrorSync({
            syncPrimaryToMirror: Boolean(approvePrimaryToBackup),
            syncMirrorToPrimary: Boolean(approveBackupToPrimary),
            forceAllPrimaryToMirror: Boolean(forceAllPrimaryToBackup),
            forceAllMirrorToPrimary: Boolean(forceAllBackupToPrimary),
            resolutions: normalizeResolutionMap(primaryBackupResolutions),
            progressBasePct: 5,
            progressSpanPct: firestoreSnapshot ? 40 : 90,
          })
        : null;

      let firestoreSyncResult: {
        copiedToLocalCount: number;
        copiedToPrimaryCount: number;
        copiedToSqliteCount: number;
        updatedLocalFromConflicts: number;
        toPushToFirestore: Array<{ collectionName: string; docId: string; data: Record<string, unknown> }>;
      } | null = null;

      if (firestoreSnapshot && typeof firestoreSnapshot === "object") {
        const cleanFs = normalizeClientSnapshot(firestoreSnapshot);
        const fsRes = await executeApprovedExternalIntoSqlDatabases(cleanFs, {
          syncExternalToLocal: Boolean(approveFirestoreToLocal),
          syncLocalToExternal: Boolean(approveLocalToFirestore),
          writeToPrimary:
            firestoreWriteToPrimary !== undefined ? Boolean(firestoreWriteToPrimary) : undefined,
          writeToSqlite:
            firestoreWriteToSqlite !== undefined ? Boolean(firestoreWriteToSqlite) : undefined,
          forceAllExternalToTargets: Boolean(forceAllFirestoreToTargets),
          forceAllLocalToExternal: Boolean(forceAllLocalToFirestore),
          localSourceForExternalPush:
            localSourceForFirestorePush === "sqlite" ? "sqlite" : "primary",
          resolutions: normalizeResolutionMap(firestoreLocalResolutions),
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
          toPushToFirestore: safePush,
        };
      }

      const status = await getFullMirrorSyncStatus();
      return res.json({
        ok: true,
        primaryBackupResult,
        firestoreSyncResult,
        status,
      });
    } catch (err) {
      console.error("Approved database sync execution failed:", err);
      return res.status(500).json({ error: "Failed to execute approved database synchronization." });
    }
  });

  app.post("/api/admin/sync-databases", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const syncResult = await syncPrimaryAndMirror({ reason: "manual" });
      await seedExtraSqlBackupDatabases().catch(() => {});
      const status = await getFullMirrorSyncStatus();
      return res.json({ ...syncResult, status });
    } catch (err) {
      console.error("Manual database sync failed:", err);
      return res.status(500).json({ error: "Failed to synchronize Primary DB and SQLite backup." });
    }
  });

  app.get("/api/admin/sync-live-status", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const status = await getFullMirrorSyncStatus();
      return res.json({
        ok: true,
        progress: latestSyncProgress,
        pendingOutboxCount: status.pendingOutboxCount,
        failoverActive: status.failoverActive,
      });
    } catch {
      return res.json({ ok: true, progress: latestSyncProgress, pendingOutboxCount: 0, failoverActive: false });
    }
  });

  app.post("/api/admin/flush-background-sync", requireAuth, async (req: AuthedRequest, res: Response) => {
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

  app.get("/api/admin/download-sqlite-backup", requireAuth, async (req: AuthedRequest, res: Response) => {
    const cfg = loadRuntimeInstallConfig();
    if (!isApprovedSuperAdmin(req.callerProfile)) {
      const canFallbackEmail =
        cfg.provider === "firebase" &&
        cfg.installedByEmail &&
        req.authUser?.email?.toLowerCase() === cfg.installedByEmail.toLowerCase();
      if (!canFallbackEmail) {
        return res.status(403).json({ error: "Super Admin access required." });
      }
    }
    try {
      await getSqliteMirrorDb();
      const backupPath = getSqliteBackupFilePath();
      flushPendingSqlitePersistsSync(backupPath);
      if (!fs.existsSync(backupPath)) {
        return res.status(404).json({ error: "SQLite backup file has not been initialized yet." });
      }
      return res.download(backupPath, "school-fees-backup.sqlite");
    } catch (err) {
      console.error("SQLite backup download failed:", err);
      return res.status(500).json({ error: "Failed to prepare SQLite backup file." });
    }
  });

  app.post("/api/admin/generate-migration-sql", requireAuth, async (req: AuthedRequest, res: Response) => {
    const cfg = loadRuntimeInstallConfig();
    if (!isApprovedSuperAdmin(req.callerProfile)) {
      const canFallbackEmail =
        cfg.provider === "firebase" &&
        cfg.installedByEmail &&
        req.authUser?.email?.toLowerCase() === cfg.installedByEmail.toLowerCase();
      if (!canFallbackEmail) {
        return res.status(403).json({ error: "Super Admin access required." });
      }
    }
    try {
      const result = generateMigrationSql({
        dialect: req.body?.dialect,
        defaultSchoolId: req.body?.defaultSchoolId,
        defaultYear: req.body?.defaultYear,
        tables: req.body?.tables,
      });
      return res.json({ ok: true, ...result });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to generate migration SQL.";
      return res.status(400).json({ error: message });
    }
  });

  app.get("/api/admin/git-update/status", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const fetchRemote = req.query?.fetch !== "0";
      const status = await getGitUpdateStatus({ fetchRemote });
      return res.json(status);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to check Git updates.";
      return res.status(500).json({ error: message });
    }
  });

  app.post("/api/admin/git-update/config", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const repoUrl = String(req.body?.repoUrl || "").trim();
      const branch = String(req.body?.branch || "").trim();
      const status = await saveGitUpdateConfig({ repoUrl, branch });
      return res.json(status);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to save Git repository link.";
      return res.status(400).json({ error: message });
    }
  });

  app.post("/api/admin/git-update/pull", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const result = await pullGitUpdates();
      return res.json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to pull updates from Git.";
      return res.status(400).json({ error: message });
    }
  });

  app.post("/api/admin/revoke-user-session", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    if (!isSqlMode() && !isPrimaryFailoverActive()) {
      return res.status(400).json({ error: "Use Firestore user update when Firebase mode is active." });
    }
    try {
      await ensureNeonSchema();
      const targetUserId = String(req.body?.userId || "").trim();
      if (!targetUserId) {
        return res.status(400).json({ error: "Target userId is required." });
      }
      const existingTarget = await getDocumentRow("users", targetUserId);
      if (!existingTarget) {
        return res.status(404).json({ error: "Target user account not found." });
      }
      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      await runInSqlTransaction((tx) =>
        upsertDocumentWithTx(
          tx,
          "users",
          targetUserId,
          {
            activeSessionId: null,
            activeSessionEndedAt: nowObj,
            activeSessionEndReason: "admin_revoked",
          },
          "merge",
        ),
      );
      invalidateCallerProfileCache(targetUserId);
      broadcastCollectionUpdates(["users"]);
      return res.json({ ok: true, userId: targetUserId });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to end user session.";
      return res.status(500).json({ error: message });
    }
  });

  app.post("/api/admin/delete-user", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const targetUserId = String(req.body?.userId || "").trim();
      if (!targetUserId) {
        return res.status(400).json({ error: "Target userId is required." });
      }
      const callerSelfIds = new Set(
        [req.authUser?.uid, req.callerProfileDocId, req.callerProfile?.uid]
          .map((v) => String(v || "").trim())
          .filter(Boolean),
      );
      if (callerSelfIds.has(targetUserId)) {
        return res.status(403).json({ error: "Super Admin cannot delete their own account." });
      }

      if (isSqlMode() || isPrimaryFailoverActive()) {
        await ensureNeonSchema();
        const existing = await getDocumentRow("users", targetUserId);
        if (!existing.exists) {
          return res.status(404).json({ error: "User account not found." });
        }
        await runInSqlTransaction((tx) => deleteDocumentWithTx(tx, "users", targetUserId));
        invalidateCallerProfileCache(targetUserId);
        broadcastCollectionUpdates(["users"]);
        return res.json({ ok: true, deletedUserId: targetUserId, mode: "sql" });
      }

      return res.json({ ok: true, deletedUserId: targetUserId, mode: "firebase_client" });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to delete user account.";
      return res.status(500).json({ error: message });
    }
  });

  const DEFAULT_BULK_SMS_ENDPOINT = "https://bulksms.oasistech.co.tz/v1/sms";
  const DEFAULT_BULK_SMS_TEMPLATE =
    "Hello Parent/Guardian of {student_name}, your child owes school fees for {fee_breakdown}. Total balance across all fees is {total_amount}. For further information, please visit the school for a solution.";

  function maskSecretValue(secret: string): string {
    const clean = String(secret || "").trim();
    if (!clean) return "";
    if (clean.length <= 8) return "••••••••";
    return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
  }

  function toPublicBulkSmsConfig(raw: BulkSmsConfig | null | undefined) {
    const endpointUrl = String(raw?.endpointUrl || DEFAULT_BULK_SMS_ENDPOINT).trim() || DEFAULT_BULK_SMS_ENDPOINT;
    const senderId = String(raw?.senderId || "").trim();
    const messageTemplate = String(raw?.messageTemplate || DEFAULT_BULK_SMS_TEMPLATE).trim() || DEFAULT_BULK_SMS_TEMPLATE;
    const useIdempotencyKey = raw?.useIdempotencyKey !== false;
    const apiKey = String(raw?.apiKey || "").trim();
    return {
      endpointUrl,
      senderId,
      messageTemplate,
      useIdempotencyKey,
      hasApiKey: Boolean(apiKey),
      apiKeyMasked: maskSecretValue(apiKey),
      updatedAt: raw?.updatedAt || "",
    };
  }

  app.get("/api/admin/bulksms/config", requireAuth, (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    const cfg = loadRuntimeInstallConfig();
    return res.json({
      ok: true,
      config: toPublicBulkSmsConfig(cfg.bulkSmsConfig),
    });
  });

  app.post("/api/admin/bulksms/config", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const cfg = loadRuntimeInstallConfig();
      const existing = cfg.bulkSmsConfig;
      const endpointUrlInput = String(req.body?.endpointUrl || existing?.endpointUrl || DEFAULT_BULK_SMS_ENDPOINT).trim();
      const parsedUrl = await assertSafeBulkSmsEndpointUrl(endpointUrlInput);

      const senderId = String(req.body?.senderId ?? existing?.senderId ?? "").trim();
      if (!senderId || senderId.length > 32) {
        return res.status(400).json({ error: "Sender ID is required (1 to 32 characters)." });
      }

      const rawIncomingKey = String(req.body?.apiKey ?? "").trim();
      const existingKey = String(existing?.apiKey || "").trim();
      const isMaskedPlaceholder =
        !rawIncomingKey ||
        rawIncomingKey === "••••••••" ||
        rawIncomingKey.includes("••••") ||
        (existingKey && rawIncomingKey === maskSecretValue(existingKey));
      const resolvedApiKey = isMaskedPlaceholder ? existingKey : rawIncomingKey;
      if (!resolvedApiKey) {
        return res.status(400).json({ error: "Bulk SMS API Key is required." });
      }
      if (resolvedApiKey === "YOUR_API_KEY" || senderId === "YOUR_SENDER_ID") {
        return res.status(400).json({ error: "Replace placeholder YOUR_API_KEY and YOUR_SENDER_ID with your real credentials." });
      }

      const messageTemplate = String(req.body?.messageTemplate ?? existing?.messageTemplate ?? DEFAULT_BULK_SMS_TEMPLATE).trim();
      if (!messageTemplate || messageTemplate.length > 1000) {
        return res.status(400).json({ error: "Message template must be between 1 and 1000 characters." });
      }

      const useIdempotencyKey =
        req.body?.useIdempotencyKey !== undefined
          ? Boolean(req.body.useIdempotencyKey)
          : existing?.useIdempotencyKey !== false;

      const nextBulkSms: BulkSmsConfig = {
        endpointUrl: parsedUrl.toString(),
        apiKey: resolvedApiKey,
        senderId,
        messageTemplate,
        useIdempotencyKey,
        updatedAt: new Date().toISOString(),
      };
      const savedCfg = saveRuntimeInstallConfig({
        ...cfg,
        bulkSmsConfig: nextBulkSms,
      });
      return res.json({
        ok: true,
        config: toPublicBulkSmsConfig(savedCfg.bulkSmsConfig),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to save Bulk SMS settings.";
      return res.status(400).json({ error: message });
    }
  });

  app.post("/api/admin/bulksms/send", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    try {
      const cfg = loadRuntimeInstallConfig();
      const smsCfg = cfg.bulkSmsConfig;
      if (!smsCfg?.endpointUrl || !smsCfg?.apiKey || !smsCfg?.senderId) {
        return res.status(400).json({
          error: "Bulk SMS settings are incomplete. Save API URL, API Key, and Sender ID first.",
        });
      }
      const parsedUrl = await assertSafeBulkSmsEndpointUrl(smsCfg.endpointUrl);

      const rawRecipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
      if (rawRecipients.length === 0) {
        return res.status(400).json({ error: "Select at least one student with a valid phone number." });
      }
      if (rawRecipients.length > 300) {
        return res.status(400).json({ error: "Maximum 300 SMS recipients per batch." });
      }

      const cleanedRecipients: Array<{
        studentId: string;
        studentName: string;
        phone: string;
        message: string;
      }> = [];

      for (const entry of rawRecipients) {
        if (!entry || typeof entry !== "object") continue;
        const item = entry as Record<string, unknown>;
        const phoneDigits = String(item.phone || "").replace(/\D/g, "");
        const message = String(item.message || "").trim();
        if (phoneDigits.length < 9 || phoneDigits.length > 15 || !message) continue;
        cleanedRecipients.push({
          studentId: String(item.studentId || ""),
          studentName: String(item.studentName || ""),
          phone: phoneDigits,
          message: message.slice(0, 1000),
        });
      }

      if (cleanedRecipients.length === 0) {
        return res.status(400).json({ error: "No valid recipient phone number and message found." });
      }

      const results: Array<{
        studentId: string;
        studentName: string;
        phone: string;
        ok: boolean;
        status: number;
        error?: string;
      }> = new Array(cleanedRecipients.length);

      let cursor = 0;
      const workerCount = Math.min(5, cleanedRecipients.length);
      const runWorker = async () => {
        while (true) {
          const idx = cursor;
          cursor += 1;
          if (idx >= cleanedRecipients.length) return;
          const item = cleanedRecipients[idx];
          const headers: Record<string, string> = {
            Authorization: `Bearer ${smsCfg.apiKey}`,
            "Content-Type": "application/json",
          };
          if (smsCfg.useIdempotencyKey !== false) {
            headers["Idempotency-Key"] = crypto.randomUUID();
          }
          try {
            const upstream = await fetch(parsedUrl.toString(), {
              method: "POST",
              headers,
              body: JSON.stringify({
                to: [item.phone],
                sender: smsCfg.senderId,
                message: item.message,
              }),
              redirect: "error",
              signal: AbortSignal.timeout(15000),
            });
            const bodyText = await upstream.text().catch(() => "");
            let parsedBody: Record<string, unknown> | null = null;
            try {
              parsedBody = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : null;
            } catch {
              parsedBody = null;
            }
            if (!upstream.ok) {
              const errMsg = String(parsedBody?.message || parsedBody?.error || `HTTP ${upstream.status}`);
              results[idx] = {
                studentId: item.studentId,
                studentName: item.studentName,
                phone: item.phone,
                ok: false,
                status: upstream.status,
                error: errMsg,
              };
            } else {
              results[idx] = {
                studentId: item.studentId,
                studentName: item.studentName,
                phone: item.phone,
                ok: true,
                status: upstream.status,
              };
            }
          } catch (sendErr: unknown) {
            results[idx] = {
              studentId: item.studentId,
              studentName: item.studentName,
              phone: item.phone,
              ok: false,
              status: 0,
              error: sendErr instanceof Error ? sendErr.message : "Network request failed.",
            };
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
      const sentCount = results.filter((r) => r?.ok).length;
      const failedCount = results.length - sentCount;

      return res.json({
        ok: true,
        total: results.length,
        sentCount,
        failedCount,
        results,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to send Bulk SMS.";
      return res.status(400).json({ error: message });
    }
  });

  app.post("/api/admin/revoke-all-sessions", requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    if (!isSqlMode() && !isPrimaryFailoverActive()) {
      return res.status(400).json({ error: "Use Firestore sessionPolicy update when Firebase mode is active." });
    }
    try {
      await ensureNeonSchema();
      const nowMs = Date.now();
      const nowObj = { __type: "timestamp", iso: new Date(nowMs).toISOString(), ms: nowMs };
      const callerId = String(req.callerProfileDocId || req.authUser?.uid || "");
      const allUsers = await queryCollectionRows("users", []);
      const targets = allUsers.filter(
        (u) => u.id !== callerId && normalizeUserRole(u.data?.role) !== "super_admin" && u.data?.activeSessionId,
      );
      const currentPolicy = await loadServerSessionPolicy();
      await runInSqlTransaction(async (tx) => {
        await upsertDocumentWithTx(
          tx,
          "systemSettings",
          "sessionPolicy",
          {
            ...currentPolicy,
            sessionRevokedBeforeMs: nowMs,
            updatedAt: nowObj,
          },
          "merge",
        );
        for (const u of targets) {
          await upsertDocumentWithTx(
            tx,
            "users",
            u.id,
            {
              activeSessionId: null,
              activeSessionEndedAt: nowObj,
              activeSessionEndReason: "admin_revoked",
            },
            "merge",
          );
        }
      });
      invalidateCallerProfileCache();
      invalidateSessionPolicyCache();
      broadcastCollectionUpdates(["users", "systemSettings"]);
      return res.json({ ok: true, revokedCount: targets.length, revokedAtMs: nowMs });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to end all user sessions.";
      return res.status(500).json({ error: message });
    }
  });

  app.post("/api/mirror/replicate", requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { operations = [], snapshot } = req.body || {};
      const mirrorOps: MirrorOp[] = [];

      if (snapshot && typeof snapshot === "object") {
        const cfg = loadRuntimeInstallConfig();
        const isAllowedFullSnapshot =
          isApprovedSuperAdmin(req.callerProfile) ||
          (cfg.installedByEmail && req.authUser?.email?.toLowerCase() === cfg.installedByEmail.toLowerCase());
        if (!isAllowedFullSnapshot) {
          return res.status(403).json({ error: "Super Admin access required for full snapshot sync." });
        }
        const cleanSnapshot: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
        for (const [colName, rows] of Object.entries(snapshot as Record<string, unknown>)) {
          if (!COLLECTION_TABLE_MAP[colName] || !Array.isArray(rows)) continue;
          cleanSnapshot[colName] = rows
            .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
            .map((r) => {
              const id = String(r.id || generateDocId());
              const copy = { ...r };
              delete copy.id;
              return { id, data: copy };
            });
        }
        const diff = await reconcileBidirectionalSnapshot(cleanSnapshot);
        const nowIso = new Date().toISOString();
        const nextStates: Record<string, string> = {
          last_pull_at: nowIso,
          last_sync_at: nowIso,
          last_primary_ok_at: nowIso,
          last_primary_error: "",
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
          toPushToPrimary: safePushItems,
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
        const payload =
          item.data && typeof item.data === "object"
            ? { ...(item.data as Record<string, unknown>) }
            : {};
        delete payload.passwordHash;

        if (opType === "cache") {
          if (!canReadSingleDoc(item.collection, docId, payload, req.authUser!.uid, req.callerProfile)) {
            continue;
          }
          if (item.collection === "users" && !isApprovedSuperAdmin(req.callerProfile) && docId !== req.authUser!.uid) {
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
            req.authUser!,
            req.callerProfile,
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
        scheduleExtraSqlBackupReplication(mirrorOps);
        const nowIso = new Date().toISOString();
        await setMirrorStates({ last_sync_at: nowIso, last_primary_ok_at: nowIso });
      }
      return res.json({ ok: true, applied: mirrorOps.length });
    } catch (err) {
      console.error("Mirror replication failed:", err);
      return res.status(500).json({ error: "Failed to replicate records into SQLite backup." });
    }
  });

  app.get("/api/mirror/outbox", requireAuth, async (req: AuthedRequest, res: Response) => {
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

  app.post("/api/mirror/ack-outbox", requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const rawSeqs = Array.isArray(req.body?.seqs)
        ? req.body.seqs.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
        : [];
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
          items
            .filter((item) => item.op !== "delete_collection" && item.payload?.schoolId === userSchoolId)
            .map((item) => item.seq),
        );
        allowedSeqs = rawSeqs.filter((seq: number) => ownedSet.has(seq));
      }
      if (allowedSeqs.length > 0) {
        await deleteMirrorOutboxSeqs(allowedSeqs);
        const nowIso = new Date().toISOString();
        await setMirrorStates({ last_push_at: nowIso, last_sync_at: nowIso });
      }
      return res.json({ ok: true, acked: allowedSeqs.length });
    } catch (err) {
      console.error("Failed to acknowledge mirror outbox:", err);
      return res.status(500).json({ error: "Failed to acknowledge synced queue items." });
    }
  });

  type DeployZipArchiveName =
    | "school-fees-server.zip"
    | "school-fees-backend.zip"
    | "school-fees-frontend.zip";

  function sanitizeDeployZipName(filename = "school-fees-server.zip"): DeployZipArchiveName {
    if (filename === "school-fees-backend.zip") return "school-fees-backend.zip";
    if (filename === "school-fees-frontend.zip") return "school-fees-frontend.zip";
    return "school-fees-server.zip";
  }

  function resolveDeployZipPath(filename = "school-fees-server.zip"): string | null {
    const safeName = sanitizeDeployZipName(filename);
    const candidates = [
      path.resolve(process.cwd(), "deploy", safeName),
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "deploy", safeName),
    ];
    return candidates.find((p) => fs.existsSync(p)) || null;
  }

  async function handleDeployZipDownload(req: AuthedRequest, res: Response, filename = "school-fees-server.zip") {
    const cfg = loadRuntimeInstallConfig();
    if (cfg.installed) {
      const ticketParam = typeof req.query?.ticket === "string" ? req.query.ticket.trim() : "";
      const validTicket = ticketParam ? verifyDeployDownloadTicket(ticketParam) : null;
      if (!validTicket) {
        const { token } = extractAuthToken(req);
        if (!token) {
          return res.status(401).json({ error: "Unauthorized: Super Admin sign-in or download ticket required." });
        }
        try {
          const caller = await verifyIncomingToken(token);
          req.authUser = caller;
          try {
            const resolved = await resolveCallerUserRow(caller);
            req.callerProfile = resolved ? resolved.data : null;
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

  app.post("/api/download/deploy-zip-ticket", requireAuth, (req: AuthedRequest, res: Response) => {
    if (!isAuthorizedSuperAdminRequest(req)) {
      return res.status(403).json({ error: "Super Admin access required." });
    }
    if (!resolveDeployZipPath()) {
      return res.status(404).json({ error: "Deployment archive not found." });
    }
    const ticket = signDeployDownloadTicket(req.authUser!.uid, 600);
    return res.json({
      ticket,
      expiresInSeconds: 600,
      downloadPath: `/download/school-fees-server.zip?ticket=${encodeURIComponent(ticket)}`,
    });
  });

  app.get("/api/download/deploy-zip", (req: AuthedRequest, res: Response) =>
    handleDeployZipDownload(req, res, "school-fees-server.zip"),
  );
  app.get("/download/school-fees-server.zip", (req: AuthedRequest, res: Response) =>
    handleDeployZipDownload(req, res, "school-fees-server.zip"),
  );
  app.get("/api/download/backend-zip", (req: AuthedRequest, res: Response) =>
    handleDeployZipDownload(req, res, "school-fees-backend.zip"),
  );
  app.get("/download/school-fees-backend.zip", (req: AuthedRequest, res: Response) =>
    handleDeployZipDownload(req, res, "school-fees-backend.zip"),
  );
  app.get("/api/download/frontend-zip", (req: AuthedRequest, res: Response) =>
    handleDeployZipDownload(req, res, "school-fees-frontend.zip"),
  );
  app.get("/download/school-fees-frontend.zip", (req: AuthedRequest, res: Response) =>
    handleDeployZipDownload(req, res, "school-fees-frontend.zip"),
  );

  app.all("/api/*", (_req: Request, res: Response) => {
    return res.status(404).json({ error: "API endpoint not found." });
  });

  if (exposeRootStatus) {
    app.get("/", (_req: Request, res: Response) => {
      return res.json({
        ok: true,
        service: "school-fees-backend",
        provider: getActiveDbProvider(),
        apiPrefix: "/api",
      });
    });
  }

  return app;
}
