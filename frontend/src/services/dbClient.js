import {
  Bytes as FbBytes,
  GeoPoint as FbGeoPoint,
  Timestamp as FbTimestamp,
  addDoc as fbAddDoc,
  collection as fbCollection,
  deleteDoc as fbDeleteDoc,
  doc as fbDoc,
  getDoc as fbGetDoc,
  getDocs as fbGetDocs,
  onSnapshot as fbOnSnapshot,
  orderBy as fbOrderBy,
  query as fbQuery,
  serverTimestamp as fbServerTimestamp,
  setDoc as fbSetDoc,
  updateDoc as fbUpdateDoc,
  where as fbWhere,
  writeBatch as fbWriteBatch,
} from "firebase/firestore";
import {
  GoogleAuthProvider,
  onAuthStateChanged as fbOnAuthStateChanged,
  signInWithPopup,
  signOut as fbSignOut,
} from "firebase/auth";
import {
  applyCustomFirebaseConfig,
  auth,
  db as fbDb,
  getCurrentFirebaseConfig,
  isFirebaseReady,
  onFirebaseConfigChanged,
} from "./firebase";
import { markLastRouteEndedBySession, resetManualSignOutLock } from "../router";

export const ALL_COLLECTIONS = [
  "schools",
  "classes",
  "feeNames",
  "feeTypes",
  "bankAccounts",
  "students",
  "payments",
  "payrollEmployees",
  "payrollSettings",
  "payrollContributions",
  "payrollLoans",
  "payrolls",
  "setupRegistrations",
  "users",
  "accessTokens",
  "pdfLayouts",
  "excelLayouts",
  "systemSettings",
  "activityLogs",
];

// Live proxy so consumers like backup.js read options cleanly without stale null references.
export const db = new Proxy(
  {},
  {
    get(_target, prop) {
      if (!fbDb) return undefined;
      const val = fbDb[prop];
      return typeof val === "function" ? val.bind(fbDb) : val;
    },
  },
);

class NeonTimestamp {
  constructor(ms) {
    this._ms = Number.isFinite(Number(ms)) ? Number(ms) : Date.now();
  }
  get seconds() {
    return Math.floor(this._ms / 1000);
  }
  get nanoseconds() {
    return (this._ms % 1000) * 1e6;
  }
  toDate() {
    return new Date(this._ms);
  }
  toMillis() {
    return this._ms;
  }
  valueOf() {
    return this._ms;
  }
  toJSON() {
    return {
      __type: "timestamp",
      iso: new Date(this._ms).toISOString(),
      ms: this._ms,
    };
  }
}

export const Timestamp = {
  fromDate(date) {
    const d = date instanceof Date ? date : new Date(date);
    return new NeonTimestamp(Number.isNaN(d.getTime()) ? Date.now() : d.getTime());
  },
  now() {
    return new NeonTimestamp(Date.now());
  },
};

export function serverTimestamp() {
  return { __type: "serverTimestamp" };
}

function makeDocId() {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function toFirebaseValue(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof NeonTimestamp) {
    return FbTimestamp.fromDate(value.toDate());
  }
  if (typeof value === "object") {
    if (value.__type === "serverTimestamp") {
      return fbServerTimestamp();
    }
    if (value.__type === "timestamp") {
      if (typeof value.seconds === "number") {
        return new FbTimestamp(Math.trunc(value.seconds), Math.trunc(value.nanoseconds ?? 0));
      }
      const ms = typeof value.ms === "number" ? value.ms : Date.parse(value.iso || "");
      return Number.isFinite(ms) ? FbTimestamp.fromDate(new Date(ms)) : null;
    }
    if (value.__type === "date") {
      const ms = typeof value.ms === "number" ? value.ms : Date.parse(value.iso || "");
      return Number.isFinite(ms) ? FbTimestamp.fromDate(new Date(ms)) : null;
    }
    if (value.__type === "geopoint" && typeof value.latitude === "number" && typeof value.longitude === "number") {
      return new FbGeoPoint(value.latitude, value.longitude);
    }
    if (value.__type === "bytes" && typeof value.base64 === "string") {
      try {
        return FbBytes.fromBase64String(value.base64);
      } catch {
        return value.base64;
      }
    }
    if (value instanceof FbTimestamp || value instanceof Date) {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((item) => toFirebaseValue(item));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = toFirebaseValue(v);
      }
    }
    return out;
  }
  return value;
}

export function toNeonPayload(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof NeonTimestamp || value instanceof FbTimestamp) {
    const ms = value.toMillis();
    return { __type: "timestamp", iso: new Date(ms).toISOString(), ms };
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms)
      ? null
      : { __type: "timestamp", iso: value.toISOString(), ms };
  }
  if (typeof value === "object") {
    if (value.__type === "serverTimestamp") {
      return { __type: "serverTimestamp" };
    }
    if (value.__type === "timestamp" || value.__type === "date") {
      const ms =
        typeof value.ms === "number"
          ? value.ms
          : typeof value.seconds === "number"
            ? value.seconds * 1000 + Math.floor((value.nanoseconds ?? 0) / 1e6)
            : Date.parse(value.iso || "");
      return Number.isFinite(ms) ? { __type: "timestamp", iso: new Date(ms).toISOString(), ms } : null;
    }
    if (typeof value.toDate === "function" && typeof value.toMillis === "function") {
      const ms = value.toMillis();
      return { __type: "timestamp", iso: new Date(ms).toISOString(), ms };
    }
    if (Array.isArray(value)) {
      return value.map((item) => toNeonPayload(item));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = toNeonPayload(v);
      }
    }
    return out;
  }
  return value;
}

function hydrateNeonValue(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === "object") {
    if (value.__type === "timestamp" || value.__type === "date") {
      const ms =
        typeof value.ms === "number"
          ? value.ms
          : typeof value.seconds === "number"
            ? value.seconds * 1000
            : Date.parse(value.iso || "");
      return Number.isFinite(ms) ? new NeonTimestamp(ms) : null;
    }
    if (Array.isArray(value)) {
      return value.map((item) => hydrateNeonValue(item));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = hydrateNeonValue(v);
    }
    return out;
  }
  return value;
}

export function hydrateDbValue(value) {
  return hydrateNeonValue(value);
}

export function serializeDbValue(value) {
  return toNeonPayload(value);
}

let statusCache = null;
let statusPromise = null;
let installInfoCache = null;
let installStatusPromise = null;

const SESSION_ID_STORAGE_KEY = "sfm_session_id";
const CUSTOM_SESSION_TOKEN_KEY = "sfm_custom_token_v1";
const BROWSER_TAB_ACTIVE_KEY = "sfm_browser_tab_active_v1";
const DB_CACHE_TTL_MS = 45000;
const docSnapCache = new Map();
const querySnapCache = new Map();
const inflightDbRequests = new Map();
let activeDbReadCount = 0;
const activeDbReadListeners = new Set();
let activeDbWriteCount = 0;
const activeDbWriteListeners = new Set();

function emitActiveDbReads() {
  for (const listener of activeDbReadListeners) {
    try {
      listener(activeDbReadCount);
    } catch {
      // ignore listener errors
    }
  }
}

export function beginTrackedDbRead() {
  activeDbReadCount += 1;
  emitActiveDbReads();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activeDbReadCount = Math.max(0, activeDbReadCount - 1);
    emitActiveDbReads();
  };
}

export function subscribeActiveDbReads(callback) {
  if (typeof callback !== "function") return () => {};
  activeDbReadListeners.add(callback);
  try {
    callback(activeDbReadCount);
  } catch {
    // ignore
  }
  return () => {
    activeDbReadListeners.delete(callback);
  };
}

function emitActiveDbWrites() {
  for (const listener of activeDbWriteListeners) {
    try {
      listener(activeDbWriteCount);
    } catch {
      // ignore listener errors
    }
  }
}

export function beginTrackedDbWrite() {
  activeDbWriteCount += 1;
  emitActiveDbWrites();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activeDbWriteCount = Math.max(0, activeDbWriteCount - 1);
    emitActiveDbWrites();
  };
}

export function subscribeActiveDbWrites(callback) {
  if (typeof callback !== "function") return () => {};
  activeDbWriteListeners.add(callback);
  try {
    callback(activeDbWriteCount);
  } catch {
    // ignore
  }
  return () => {
    activeDbWriteListeners.delete(callback);
  };
}

// In-memory custom session hydrated via HttpOnly cookie (/api/auth/session) on page reload.
let customSession = null;
let sessionRestorePromise = null;
let signingOutForceNull = false;
const customAuthListeners = new Set();

function markBrowserTabActive(active) {
  if (typeof window === "undefined") return;
  try {
    if (active) {
      window.sessionStorage?.setItem(BROWSER_TAB_ACTIVE_KEY, "1");
    } else {
      window.sessionStorage?.removeItem(BROWSER_TAB_ACTIVE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function isBrowserTabMarkedActive() {
  if (typeof window === "undefined") return true;
  try {
    return window.sessionStorage?.getItem(BROWSER_TAB_ACTIVE_KEY) === "1";
  } catch {
    return true;
  }
}

function saveCustomTokenLocally(token) {
  if (typeof window === "undefined") return;
  try {
    const clean = String(token || "").trim();
    if (clean) {
      window.sessionStorage?.setItem(CUSTOM_SESSION_TOKEN_KEY, clean);
    } else {
      window.sessionStorage?.removeItem(CUSTOM_SESSION_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function getStoredCustomToken() {
  if (signingOutForceNull || typeof window === "undefined") return "";
  try {
    return String(window.sessionStorage?.getItem(CUSTOM_SESSION_TOKEN_KEY) || "").trim();
  } catch {
    return "";
  }
}

const SESSION_UID_STORAGE_KEY = "sfm_session_uid_v1";

function saveSessionIdLocally(sid, uid = "") {
  if (typeof window === "undefined") return;
  try {
    if (sid) {
      window.sessionStorage?.setItem(SESSION_ID_STORAGE_KEY, String(sid));
      window.localStorage?.setItem("schoolFeesActiveSessionId", String(sid));
      if (uid) {
        window.sessionStorage?.setItem(SESSION_UID_STORAGE_KEY, String(uid));
        window.localStorage?.setItem(SESSION_UID_STORAGE_KEY, String(uid));
      }
    } else {
      window.sessionStorage?.removeItem(SESSION_ID_STORAGE_KEY);
      window.sessionStorage?.removeItem(SESSION_UID_STORAGE_KEY);
      window.localStorage?.removeItem("schoolFeesActiveSessionId");
      window.localStorage?.removeItem(SESSION_UID_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getActiveSessionId(expectedUid = "") {
  const cleanExpectedUid = String(expectedUid || "").trim();
  if (customSession?.sessionId) {
    if (!cleanExpectedUid || customSession?.user?.uid === cleanExpectedUid) {
      return customSession.sessionId;
    }
  }
  if (typeof window !== "undefined") {
    try {
      const tabSid = window.sessionStorage?.getItem(SESSION_ID_STORAGE_KEY) || "";
      const tabUid = window.sessionStorage?.getItem(SESSION_UID_STORAGE_KEY) || "";
      if (tabSid && (!cleanExpectedUid || !tabUid || tabUid === cleanExpectedUid)) {
        return tabSid;
      }
      const localSid = window.localStorage?.getItem("schoolFeesActiveSessionId") || "";
      const localUid = window.localStorage?.getItem(SESSION_UID_STORAGE_KEY) || "";
      if (localSid && (!cleanExpectedUid || (localUid && localUid === cleanExpectedUid))) {
        return localSid;
      }
    } catch {
      return "";
    }
  }
  return "";
}

export function clearDbClientCaches(collectionName = "") {
  if (!collectionName) {
    docSnapCache.clear();
    querySnapCache.clear();
    return;
  }
  const docPrefix = `doc:${collectionName}/`;
  for (const key of docSnapCache.keys()) {
    if (key.startsWith(docPrefix)) docSnapCache.delete(key);
  }
  const queryPrefix = `query:${collectionName}:`;
  for (const key of querySnapCache.keys()) {
    if (key.startsWith(queryPrefix)) querySnapCache.delete(key);
  }
}

export function getActiveAuthUser() {
  return customSession?.user || auth?.currentUser || null;
}

export function isUsingCustomSession() {
  return Boolean(customSession?.token || customSession?.user?.isCustomSession);
}

function notifyUnifiedAuthListeners(forceNull = false) {
  const nextUser = forceNull ? null : getActiveAuthUser();
  for (const listener of customAuthListeners) {
    try {
      listener(nextUser);
    } catch {
      // ignore individual listener errors
    }
  }
}

function seedAuthProfileCache(user, profile) {
  if (!user?.uid) return;
  if (profile && typeof profile === "object") {
    const docId = String(profile.docId || profile.uid || user.uid);
    docSnapCache.set(`doc:users/${docId}`, {
      snap: makeDocSnapshot(docId, profile, true, "users"),
      at: Date.now(),
    });
    if (docId !== user.uid) {
      docSnapCache.set(`doc:users/${user.uid}`, {
        snap: makeDocSnapshot(docId, profile, true, "users"),
        at: Date.now(),
      });
    }
  }
  docSnapCache.set("doc:systemSettings/bootstrap", {
    snap: makeDocSnapshot("bootstrap", { installed: true }, true, "systemSettings"),
    at: Date.now(),
  });
}

export function setCustomAuthSession(session) {
  clearDbClientCaches();
  if (session?.user) {
    signingOutForceNull = false;
    resetManualSignOutLock();
    markBrowserTabActive(true);
  } else {
    markBrowserTabActive(false);
  }
  const targetUid = String(session?.user?.uid || "").trim();
  const resolvedSid = String(session?.sessionId || session?.sid || getActiveSessionId(targetUid) || "").trim();
  const resolvedToken = String(session?.token || "").trim();
  if (session?.sessionId || session?.sid) {
    saveSessionIdLocally(resolvedSid, targetUid);
  } else if (!session) {
    saveSessionIdLocally("");
  }
  saveCustomTokenLocally(session?.user ? resolvedToken : "");
  customSession = session
    ? {
        token: resolvedToken,
        sessionId: resolvedSid,
        user: {
          uid: session.user.uid,
          email: session.user.email || "",
          displayName: session.user.displayName || session.user.name || session.user.email?.split("@")[0] || "User",
          photoURL: session.user.photoURL || session.user.picture || "",
          providerData: session.user.providerData || [{ providerId: "password" }],
          isCustomSession: true,
        },
      }
    : null;
  if (customSession?.user) {
    seedAuthProfileCache(customSession.user, session?.profile);
  }
  notifyUnifiedAuthListeners(!customSession?.user);
}

export async function restoreSessionFromServer({ force = false } = {}) {
  if (!force && signingOutForceNull) {
    return null;
  }
  if (!force && customSession?.user && customSession?.token) {
    return customSession.user;
  }
  if (!force && sessionRestorePromise) {
    return sessionRestorePromise;
  }
  sessionRestorePromise = (async () => {
    try {
      await loadRuntimeBackendConfig(false);
      await getInstallStatus(false).catch(() => null);
      const storedToken = getStoredCustomToken();
      const headers = { "X-Requested-With": "fetch" };
      if (storedToken) {
        headers.Authorization = `Bearer ${storedToken}`;
      }
      const res = await fetchWithTimeout(
        resolveApiUrl("/api/auth/session"),
        {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          headers,
        },
        12000,
      );
      if (!res.ok) {
        if (res.status === 401) {
          saveCustomTokenLocally("");
        }
        return null;
      }
      const json = await res.json().catch(() => null);
      if (!json || !json.authenticated || !json.user?.uid) {
        if (json?.sessionRevoked) {
          markLastRouteEndedBySession(json?.reason || "session_revoked");
          saveSessionIdLocally("");
        }
        saveCustomTokenLocally("");
        customSession = null;
        return null;
      }
      if (json.sessionPolicy?.requireReauthOnBrowserClose && !isBrowserTabMarkedActive()) {
        if (json.sessionPolicy?.restoreLastPageOnTimeout !== false) {
          markLastRouteEndedBySession("browser_closed");
        }
        await unifiedSignOut("browser_closed");
        return null;
      }
      markBrowserTabActive(true);
      const sid = String(json.sessionId || getActiveSessionId(json.user.uid) || "").trim();
      if (sid) saveSessionIdLocally(sid, json.user.uid);
      const resolvedToken = String(json.token || storedToken || "").trim();
      saveCustomTokenLocally(resolvedToken);
      customSession = {
        token: resolvedToken,
        sessionId: sid,
        user: {
          uid: json.user.uid,
          email: json.user.email || "",
          displayName: json.user.displayName || json.user.email?.split("@")[0] || "User",
          photoURL: json.user.photoURL || "",
          providerData: json.user.providerData || [{ providerId: "password" }],
          isCustomSession: true,
        },
      };
      if (json.profile && typeof json.profile === "object") {
        seedAuthProfileCache(customSession.user, json.profile);
      }
      notifyUnifiedAuthListeners();
      return customSession.user;
    } catch {
      return null;
    } finally {
      sessionRestorePromise = null;
    }
  })();
  return sessionRestorePromise;
}

export function onUnifiedAuthStateChanged(callback) {
  let latestFbUser = auth?.currentUser || null;
  let unsubFb = null;
  let sessionBootResolved = Boolean(customSession?.user);
  let fbBootResolved = !auth || Boolean(auth?.currentUser);
  let hasEmitted = false;
  let lastEmittedKey = "";

  const emit = (forcedNull = false) => {
    if (forcedNull || signingOutForceNull) {
      latestFbUser = null;
      if (hasEmitted && lastEmittedKey === "__null__") return;
      hasEmitted = true;
      lastEmittedKey = "__null__";
      callback(null);
      return;
    }
    const firebasePrimary = installInfoCache?.provider === "firebase";
    const resolvedUser = customSession?.user || (firebasePrimary ? latestFbUser : null) || null;
    if (!resolvedUser && (!sessionBootResolved || (firebasePrimary && !fbBootResolved))) {
      return;
    }
    const nextKey = resolvedUser
      ? `${resolvedUser.uid}:${resolvedUser.isCustomSession ? "custom" : "fb"}:${customSession?.sessionId || ""}`
      : "__null__";
    if (hasEmitted && nextKey === lastEmittedKey) {
      return;
    }
    hasEmitted = true;
    lastEmittedKey = nextKey;
    callback(resolvedUser);
  };

  const authListener = (explicitNextUser) => {
    if (explicitNextUser === null && signingOutForceNull) {
      emit(true);
      return;
    }
    emit(false);
  };

  const bindFirebaseAuth = () => {
    if (unsubFb) {
      unsubFb();
      unsubFb = null;
    }
    if (auth) {
      latestFbUser = auth.currentUser || null;
      unsubFb = fbOnAuthStateChanged(auth, (fbUser) => {
        if (fbUser && !signingOutForceNull) {
          resetManualSignOutLock();
          markBrowserTabActive(true);
        }
        latestFbUser = fbUser;
        fbBootResolved = true;
        if (!customSession) {
          emit(false);
        }
      });
    } else {
      latestFbUser = null;
      fbBootResolved = true;
      if (!customSession) {
        emit(false);
      }
    }
  };

  customAuthListeners.add(authListener);
  const unsubConfig = onFirebaseConfigChanged(bindFirebaseAuth);
  bindFirebaseAuth();

  if (!sessionBootResolved) {
    restoreSessionFromServer()
      .catch(() => null)
      .finally(() => {
        sessionBootResolved = true;
        emit(false);
      });
  } else {
    emit(false);
  }

  return () => {
    customAuthListeners.delete(authListener);
    unsubConfig();
    if (unsubFb) unsubFb();
  };
}

export async function unifiedSignOut(reason = "manual") {
  const prevToken = customSession?.token || getStoredCustomToken() || "";
  signingOutForceNull = true;
  customSession = null;
  saveCustomTokenLocally("");
  saveSessionIdLocally("");
  markBrowserTabActive(false);
  clearDbClientCaches();
  if (sseAbort) {
    try {
      sseAbort.abort();
    } catch {
      // ignore
    }
  }

  // Immediately transition UI state to signed-out so sign-out never hangs on slow networks.
  notifyUnifiedAuthListeners(true);

  if (typeof window !== "undefined" && window.google?.accounts?.id) {
    try {
      window.google.accounts.id.disableAutoSelect();
    } catch {
      // ignore
    }
  }

  const serverLogoutPromise = fetchWithTimeout(
    resolveApiUrl("/api/auth/logout"),
    {
      method: "POST",
      credentials: "include",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "fetch",
        ...(prevToken ? { Authorization: `Bearer ${prevToken}` } : {}),
      },
      body: JSON.stringify({ reason: String(reason || "manual") }),
    },
    4000,
  ).catch(() => null);

  const firebaseLogoutPromise = auth
    ? fbSignOut(auth).catch(() => null)
    : Promise.resolve();

  try {
    await Promise.race([
      Promise.allSettled([serverLogoutPromise, firebaseLogoutPromise]),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  } finally {
    signingOutForceNull = false;
    customSession = null;
    saveCustomTokenLocally("");
    saveSessionIdLocally("");
    notifyUnifiedAuthListeners(true);
  }
}

const BACKEND_URL_STORAGE_KEY = "sfm_backend_url";
let runtimeConfigBackendUrl = "";
let runtimeConfigLoaded = false;
let runtimeConfigPromise = null;

export async function loadRuntimeBackendConfig(force = false) {
  if (typeof window !== "undefined" && window.location?.search) {
    try {
      const apiParam = new URLSearchParams(window.location.search).get("api");
      if (apiParam && /^https?:\/\//i.test(apiParam.trim())) {
        const cleanParam = apiParam.trim().replace(/\/+$/, "").replace(/\/api$/i, "");
        window.localStorage?.setItem(BACKEND_URL_STORAGE_KEY, cleanParam);
      }
    } catch {
      // ignore invalid query or storage errors
    }
  }
  if (runtimeConfigLoaded && !force) return runtimeConfigBackendUrl;
  if (runtimeConfigPromise && !force) return runtimeConfigPromise;
  runtimeConfigPromise = (async () => {
    try {
      if (typeof window === "undefined") return "";
      const res = await fetch("/config.json", { cache: "no-store" });
      if (!res.ok) return "";
      const json = await res.json().catch(() => null);
      const raw = String(json?.apiBaseUrl || "").trim().replace(/\/+$/, "").replace(/\/api$/i, "");
      if (raw && /^https?:\/\//i.test(raw)) {
        runtimeConfigBackendUrl = raw;
      } else {
        runtimeConfigBackendUrl = "";
      }
      return runtimeConfigBackendUrl;
    } catch {
      return "";
    } finally {
      runtimeConfigLoaded = true;
      runtimeConfigPromise = null;
    }
  })();
  return runtimeConfigPromise;
}

export function normalizeBackendUrl(rawUrl) {
  let trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    const looksLocalOrIpOrPort =
      /^(localhost|127\.0\.0\.1|\[::1\]|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\/|$)/i.test(trimmed) ||
      /:[0-9]{2,5}(?:\/|$)/.test(trimmed);
    const defaultProto =
      typeof window !== "undefined" && window.location?.protocol === "https:" && !looksLocalOrIpOrPort
        ? "https://"
        : "http://";
    trimmed = `${defaultProto}${trimmed}`;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error("Backend API URL must start with https:// or http://");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Enter a valid Backend API URL (for example http://localhost:4003 or https://api.yourschool.com).");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Backend API URL must use http:// or https://");
  }
  trimmed = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "").replace(/\/api$/i, "");
  return trimmed;
}

export function getConfiguredBackendUrl() {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const saved = String(window.localStorage.getItem(BACKEND_URL_STORAGE_KEY) || "")
        .trim()
        .replace(/\/+$/, "")
        .replace(/\/api$/i, "");
      if (saved) return saved;
    } catch {
      // ignore storage errors
    }
  }
  if (runtimeConfigBackendUrl) return runtimeConfigBackendUrl;
  const envBase = String(import.meta.env?.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "").replace(/\/api$/i, "");
  if (envBase) return envBase;
  return "";
}

export function setConfiguredBackendUrl(rawUrl) {
  const normalized = normalizeBackendUrl(rawUrl);
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      if (normalized) {
        window.localStorage.setItem(BACKEND_URL_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }
  clearInstallCaches();
  return normalized;
}

let backendApiFailureState = { failed: false, message: "" };
const backendApiFailureListeners = new Set();

function emitBackendApiFailure(failed, message = "") {
  const next = { failed: Boolean(failed), message: failed ? String(message || "") : "" };
  if (backendApiFailureState.failed === next.failed && backendApiFailureState.message === next.message) {
    return;
  }
  backendApiFailureState = next;
  backendApiFailureListeners.forEach((cb) => {
    try {
      cb(next);
    } catch {
      // ignore listener errors
    }
  });
}

export function isBackendApiFailed() {
  return Boolean(backendApiFailureState.failed);
}

export function subscribeBackendApiFailure(callback) {
  if (typeof callback !== "function") return () => {};
  backendApiFailureListeners.add(callback);
  return () => {
    backendApiFailureListeners.delete(callback);
  };
}

const DEFAULT_API_TIMEOUT_MS = 35000;

async function fetchWithTimeout(
  input,
  init = {},
  timeoutMs = DEFAULT_API_TIMEOUT_MS,
  { markUnreachableOnTimeout = false } = {},
) {
  const controller = new AbortController();
  let timedOut = false;
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const timer =
    typeof window !== "undefined"
      ? window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      const secs = Math.max(1, Math.round(timeoutMs / 1000));
      const e = new Error(
        markUnreachableOnTimeout
          ? `Timed out after ${secs}s waiting for the Backend API server. Make sure backend/ is running and reachable.`
          : `Request timed out after ${secs}s waiting for the database or Backend API response. Verify your database host is reachable or retry.`,
      );
      e.timedOut = true;
      if (markUnreachableOnTimeout) {
        e.backendUnreachable = true;
        emitBackendApiFailure(true, e.message);
      }
      throw e;
    }
    if (err?.name === "AbortError") {
      throw err;
    }
    const target = typeof input === "string" ? input : "/api";
    const e = new Error(
      `Unable to reach Backend API (${target}). Start the Node backend server (./start-forever.sh or cd backend && npm start) and open http://SERVER:4003, or connect your Backend API URL above.`,
    );
    e.backendUnreachable = true;
    emitBackendApiFailure(true, e.message);
    throw e;
  } finally {
    if (typeof window !== "undefined") {
      window.clearTimeout(timer);
    } else {
      clearTimeout(timer);
    }
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

async function parseJsonApiResponse(res) {
  const contentType = String(res.headers.get("content-type") || "").toLowerCase();
  const isJsonContent = contentType.includes("application/json") || contentType.includes("+json");
  let body = null;
  if (isJsonContent) {
    body = await res.json().catch(() => null);
  } else {
    const rawText = await res.text().catch(() => "");
    const trimmed = rawText.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        body = JSON.parse(trimmed);
      } catch {
        body = null;
      }
    }
  }

  if (!body || typeof body !== "object") {
    const err = new Error(
      `Backend API (/api) was not reached (HTTP ${res.status}, received ${contentType || "non-JSON"} instead of JSON). Run the Node backend (./start-forever.sh or cd backend && npm start) and open http://localhost:4003 (or connect your Backend API URL above) instead of opening static dist/ alone.`,
    );
    err.status = res.status;
    err.backendUnreachable = true;
    emitBackendApiFailure(true, err.message);
    throw err;
  }

  if (!res.ok) {
    if (res.status >= 502) {
      emitBackendApiFailure(true, body.error || `Backend API returned HTTP ${res.status}.`);
    } else {
      emitBackendApiFailure(false);
    }
    if (res.status === 401 && (body.sessionRevoked || customSession)) {
      markLastRouteEndedBySession(body.sessionRevoked ? (body.reason || "session_revoked") : "session_expired");
      customSession = null;
      saveCustomTokenLocally("");
      saveSessionIdLocally("");
      clearDbClientCaches();
      notifyUnifiedAuthListeners();
    }
    const fallbackMsg =
      res.status === 404
        ? "Backend API endpoint was not found (404). Ensure the standalone backend/ server is up to date and running."
        : `Request failed (${res.status})`;
    const rawError = String(body.error || "").trim();
    const friendlyError =
      res.status === 401 && /missing auth token/i.test(rawError)
        ? "Your session token was not attached or expired. Refresh the page or sign out and sign in again, then retry."
        : rawError || fallbackMsg;
    const err = new Error(friendlyError);
    err.status = res.status;
    err.sessionRevoked = Boolean(body.sessionRevoked);
    throw err;
  }

  emitBackendApiFailure(false);
  return body;
}

export async function testBackendConnection(rawUrl = "", { persist = true } = {}) {
  const base = normalizeBackendUrl(rawUrl);
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const targetLabel = base || (typeof window !== "undefined" ? window.location.origin : "same-origin");

  let healthRes;
  try {
    healthRes = await fetchWithTimeout(
      `${base}/api/health`,
      { cache: "no-store", credentials: "include" },
      12000,
      { markUnreachableOnTimeout: true },
    );
  } catch (err) {
    throw new Error(
      err?.message ||
        `Unable to reach ${targetLabel}/api/health. Ensure the backend/ server is running and ALLOWED_ORIGINS permits ${typeof window !== "undefined" ? window.location.origin : "this origin"}.`,
    );
  }

  const healthType = String(healthRes.headers.get("content-type") || "").toLowerCase();
  if (!healthRes.ok || !healthType.includes("application/json")) {
    throw new Error(
      `${targetLabel}/api/health returned HTTP ${healthRes.status} (${healthType || "non-JSON"}) instead of the backend API. Start backend/server.ts (cd backend && npm start) or check the URL.`,
    );
  }
  const healthJson = await healthRes.json().catch(() => null);
  if (!healthJson?.ok || healthJson?.service !== "school-fees-backend") {
    throw new Error(`Endpoint at ${targetLabel} is not the School Fees Backend API.`);
  }

  const statusRes = await fetchWithTimeout(
    `${base}/api/install/status`,
    { cache: "no-store", credentials: "include" },
    12000,
    { markUnreachableOnTimeout: true },
  );
  const statusType = String(statusRes.headers.get("content-type") || "").toLowerCase();
  if (!statusRes.ok || !statusType.includes("application/json")) {
    throw new Error(`${targetLabel}/api/install/status returned HTTP ${statusRes.status}.`);
  }
  const statusJson = await statusRes.json().catch(() => null);
  if (!statusJson || typeof statusJson !== "object") {
    throw new Error(`Invalid JSON returned by ${targetLabel}/api/install/status.`);
  }

  const ended = typeof performance !== "undefined" ? performance.now() : Date.now();
  const latencyMs = Math.max(1, Math.round(ended - started));

  if (persist) {
    setConfiguredBackendUrl(base);
    installInfoCache = statusJson;
  }
  emitBackendApiFailure(false);

  return {
    ok: true,
    baseUrl: base,
    latencyMs,
    service: healthJson.service,
    provider: healthJson.provider || statusJson.provider || "none",
    status: statusJson,
  };
}

export function resolveApiUrl(path) {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getConfiguredBackendUrl();
  return base ? `${base}${path}` : path;
}

export function buildSameServerBackendCandidates() {
  if (typeof window === "undefined" || !window.location) return [];
  const proto = window.location.protocol;
  const host = String(window.location.hostname || "").trim();
  const currentPort = String(window.location.port || "");
  if (!host) return [];

  const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "::1";
  const ports = ["4003", "4004", "4005", "4006"];
  const candidates = [];
  const pushUnique = (url) => {
    const clean = String(url || "").trim().replace(/\/+$/, "");
    if (clean && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  if (proto === "http:") {
    for (const port of ports) {
      if (port !== currentPort) {
        pushUnique(`http://${host}:${port}`);
      }
    }
    if (host === "localhost") {
      pushUnique("http://127.0.0.1:4003");
      pushUnique("http://127.0.0.1:4004");
    } else if (host === "127.0.0.1") {
      pushUnique("http://localhost:4003");
      pushUnique("http://localhost:4004");
    }
  } else if (proto === "https:") {
    if (currentPort !== "4003") {
      pushUnique(`https://${host}:4003`);
    }
    if (isLocalHost) {
      pushUnique(`http://${host}:4003`);
      pushUnique(`http://${host}:4004`);
      if (host === "localhost") {
        pushUnique("http://127.0.0.1:4003");
      } else {
        pushUnique("http://localhost:4003");
      }
    }
  }

  return candidates;
}

async function fetchInstallStatusFrom(baseUrl = "", timeoutMs = 5000) {
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/install/status`,
      { cache: "no-store", credentials: "include" },
      timeoutMs,
      { markUnreachableOnTimeout: true },
    );
    const contentType = String(res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || !contentType.includes("application/json")) {
      return null;
    }
    const json = await res.json().catch(() => null);
    if (!json || typeof json !== "object") return null;
    if (json.service && json.service !== "school-fees-backend") return null;
    if (!json.service && typeof json.provider !== "string") return null;
    return json;
  } catch {
    return null;
  }
}

export async function discoverSameServerBackend() {
  const checkedCandidates = ["Same Origin (/api)"];
  const sameOriginJson = await fetchInstallStatusFrom("", 5000);
  if (sameOriginJson) {
    return { baseUrl: "", status: sameOriginJson, checkedCandidates };
  }

  const sameServerUrls = buildSameServerBackendCandidates();
  if (sameServerUrls.length > 0) {
    checkedCandidates.push(...sameServerUrls);
    const probeResults = await Promise.all(
      sameServerUrls.map(async (candidateUrl) => {
        const probeJson = await fetchInstallStatusFrom(candidateUrl, 3000);
        return probeJson ? { baseUrl: candidateUrl, status: probeJson } : null;
      }),
    );
    const winner = probeResults.find(Boolean);
    if (winner) {
      return { baseUrl: winner.baseUrl, status: winner.status, checkedCandidates };
    }
  }

  return { baseUrl: null, status: null, checkedCandidates };
}

export async function getInstallStatus(forceRefresh = false) {
  if (!forceRefresh && installInfoCache) return installInfoCache;
  if (!forceRefresh && installStatusPromise) return installStatusPromise;
  const checkedCandidates = [];
  const task = (async () => {
    try {
      await loadRuntimeBackendConfig(forceRefresh);
      const explicitConfigBase =
        runtimeConfigBackendUrl || String(import.meta.env?.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");

      let json = null;
      let resolvedBase = "";

      if (explicitConfigBase) {
        checkedCandidates.push(explicitConfigBase);
        json = await fetchInstallStatusFrom(explicitConfigBase, 5000);
        if (json) {
          resolvedBase = explicitConfigBase;
        }
      }

      const savedBase = getConfiguredBackendUrl();
      if (!json && savedBase && savedBase !== explicitConfigBase) {
        checkedCandidates.push(savedBase);
        json = await fetchInstallStatusFrom(savedBase, 5000);
        if (json) {
          resolvedBase = savedBase;
        }
      }

      if (!json) {
        const discovered = await discoverSameServerBackend();
        checkedCandidates.push(...discovered.checkedCandidates.filter((c) => !checkedCandidates.includes(c)));
        if (discovered.status) {
          json = discovered.status;
          resolvedBase = discovered.baseUrl || "";
        }
      }

      if (json) {
        if (resolvedBase) {
          if (resolvedBase !== savedBase) {
            setConfiguredBackendUrl(resolvedBase);
          }
        } else if (!explicitConfigBase && typeof window !== "undefined" && window.localStorage) {
          try {
            window.localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
          } catch {
            // ignore storage errors
          }
        }

        if (json.firebaseConfig && json.firebaseConfig.apiKey && json.firebaseConfig.projectId) {
          applyCustomFirebaseConfig(json.firebaseConfig);
        } else if (!json.firebaseConfig) {
          applyCustomFirebaseConfig(null);
        }
        installInfoCache = json;
        if (!statusCache && typeof json.provider === "string" && json.schemaReady !== undefined) {
          statusCache = {
            provider: json.provider || "none",
            neonConfigured: json.provider === "neon",
            sqlConfigured: json.provider !== "firebase" && json.provider !== "none",
            firebaseConfigured: Boolean(json.firebaseConfig?.apiKey && json.firebaseConfig?.projectId),
            schemaReady: Boolean(json.schemaReady),
            installed: Boolean(json.installed),
            failoverActive: false,
            sqliteMirrorReady: true,
            error: json.error || "",
          };
        }
        if (!customSession) {
          notifyUnifiedAuthListeners();
        }
        return json;
      }

      const missingJson = {
        installed: false,
        provider: "none",
        backendMissing: true,
        checkedCandidates,
      };
      installInfoCache = missingJson;
      return missingJson;
    } catch {
      const missingJson = {
        installed: false,
        provider: "none",
        backendMissing: true,
        checkedCandidates,
      };
      installInfoCache = missingJson;
      return missingJson;
    } finally {
      if (installStatusPromise === task) {
        installStatusPromise = null;
      }
    }
  })();
  if (!forceRefresh) {
    installStatusPromise = task;
  }
  return task;
}

export function clearInstallCaches() {
  installInfoCache = null;
  installStatusPromise = null;
  statusCache = null;
}

export async function getNeonStatus(forceRefresh = false) {
  if (!forceRefresh && statusCache) return statusCache;
  if (!forceRefresh && statusPromise) return statusPromise;
  statusPromise = loadRuntimeBackendConfig()
    .then(() => fetch(resolveApiUrl("/api/db/status"), { credentials: "include" }))
    .then(async (res) => {
      const json = await res.json().catch(() => ({}));
      statusCache = {
        provider: json.provider || "none",
        neonConfigured: Boolean(json.neonConfigured),
        sqlConfigured: Boolean(json.sqlConfigured || json.neonConfigured),
        firebaseConfigured: Boolean(json.firebaseConfigured),
        schemaReady: Boolean(json.schemaReady),
        installed: Boolean(json.installed),
        failoverActive: Boolean(json.failoverActive),
        sqliteMirrorReady: Boolean(json.sqliteMirrorReady),
        error: json.error || "",
      };
      return statusCache;
    })
    .catch(() => {
      statusCache = {
        provider: "none",
        neonConfigured: false,
        sqlConfigured: false,
        firebaseConfigured: false,
        schemaReady: false,
        installed: false,
        failoverActive: false,
        sqliteMirrorReady: false,
        error: "",
      };
      return statusCache;
    })
    .finally(() => {
      statusPromise = null;
    });
  return statusPromise;
}

async function isSqlMode() {
  const status = await getNeonStatus();
  return status.provider !== "firebase" && status.provider !== "none" && status.schemaReady;
}

function assertFirebaseDbReady() {
  if (!isFirebaseReady() || !fbDb) {
    throw new Error("No database is configured yet. Complete First-Time System Installation first.");
  }
}

async function getIdToken({ forceRefresh = false } = {}) {
  if (customSession?.token) {
    return customSession.token;
  }
  const storedCustomToken = getStoredCustomToken();
  if (storedCustomToken) {
    return storedCustomToken;
  }
  if (!auth && !customSession) {
    await getInstallStatus(false).catch(() => null);
  }
  if (auth) {
    if (typeof auth.authStateReady === "function") {
      await auth.authStateReady().catch(() => {});
    }
    const fbUser = auth.currentUser;
    if (fbUser) {
      try {
        const tok = await fbUser.getIdToken(forceRefresh);
        if (tok) return tok;
      } catch {
        if (!forceRefresh) {
          const refreshed = await fbUser.getIdToken(true).catch(() => "");
          if (refreshed) return refreshed;
        }
      }
    }
  }
  if (customSession?.user) {
    await restoreSessionFromServer({ force: true }).catch(() => null);
    if (customSession?.token) {
      return customSession.token;
    }
    const afterRestoreToken = getStoredCustomToken();
    if (afterRestoreToken) {
      return afterRestoreToken;
    }
    return "";
  }
  throw new Error("Your session is not active. Please sign out and sign in again.");
}

export async function fetchWithAuth(url, options = {}, timeoutMs = DEFAULT_API_TIMEOUT_MS) {
  let token = "";
  let tokenErr = null;
  try {
    token = await getIdToken();
  } catch (err) {
    tokenErr = err;
  }
  if (!token && !customSession?.user) {
    await restoreSessionFromServer({ force: true }).catch(() => null);
    token = customSession?.token || getStoredCustomToken() || "";
  }
  if (!token && !customSession?.user && tokenErr) {
    throw tokenErr;
  }
  const buildHeaders = (bearer) => {
    const headers = {
      "X-Requested-With": "fetch",
      ...(options.headers || {}),
    };
    if (bearer) {
      headers.Authorization = `Bearer ${bearer}`;
    }
    return headers;
  };
  const resolvedUrl = resolveApiUrl(url);
  const res = await fetchWithTimeout(
    resolvedUrl,
    {
      ...options,
      credentials: "include",
      headers: buildHeaders(token),
    },
    timeoutMs,
  );
  if (res.status === 401 && auth?.currentUser && !signingOutForceNull) {
    const freshFbToken = await auth.currentUser.getIdToken(true).catch(() => "");
    if (freshFbToken && freshFbToken !== token) {
      return fetchWithTimeout(
        resolvedUrl,
        {
          ...options,
          credentials: "include",
          headers: buildHeaders(freshFbToken),
        },
        timeoutMs,
      );
    }
  }
  return res;
}

async function apiFetch(url, options = {}, timeoutMs = DEFAULT_API_TIMEOUT_MS) {
  const res = await fetchWithAuth(
    url,
    {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    },
    timeoutMs,
  );
  return parseJsonApiResponse(res);
}

async function publicApiPost(url, payload, timeoutMs = DEFAULT_API_TIMEOUT_MS) {
  const headers = {
    "Content-Type": "application/json",
    "X-Requested-With": "fetch",
  };
  if (customSession?.token) {
    headers.Authorization = `Bearer ${customSession.token}`;
  } else if (auth?.currentUser) {
    try {
      headers.Authorization = `Bearer ${await auth.currentUser.getIdToken()}`;
    } catch {
      // ignore
    }
  }
  const res = await fetchWithTimeout(
    resolveApiUrl(url),
    {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify(payload || {}),
    },
    timeoutMs,
  );
  return parseJsonApiResponse(res);
}

export async function testInstallConnection(payload) {
  return publicApiPost("/api/install/test-connection", payload, 120000);
}

export async function verifyGoogleInstallToken(payload) {
  return publicApiPost("/api/install/verify-google-token", payload, 60000);
}

export async function completeSystemInstall(payload) {
  const res = await publicApiPost("/api/install/complete", payload, 120000);
  clearInstallCaches();
  if (res.firebaseConfig) {
    applyCustomFirebaseConfig(res.firebaseConfig);
  }
  if (res.sessionToken && res.uid && !res.keptExistingSuperAdmin) {
    setCustomAuthSession({
      token: res.sessionToken,
      sessionId: res.sessionId || "",
      user: {
        uid: res.uid,
        email: res.email || payload.superAdmin?.email || "",
        displayName: res.displayName || payload.superAdmin?.name || payload.superAdmin?.username || "Super Admin",
        photoURL: res.photoURL || "",
        providerData: [{ providerId: payload.superAdmin?.googleCredential ? "google.com" : "password" }],
      },
    });
  } else {
    setCustomAuthSession(null);
  }
  return res;
}

export async function loginWithGoogleCredential(credential) {
  const res = await publicApiPost("/api/auth/google-session", { credential });
  if (res.token && res.user) {
    setCustomAuthSession({ token: res.token, sessionId: res.sessionId || "", user: res.user, profile: res.profile });
  }
  return res;
}

export async function loginWithSqlPassword({ email, password }) {
  const res = await publicApiPost("/api/auth/password-login", { email, password });
  if (res.token && res.user) {
    setCustomAuthSession({ token: res.token, sessionId: res.sessionId || "", user: res.user, profile: res.profile });
  }
  return res;
}

export async function loginWithFirebaseIdToken({ idToken, password = "" }) {
  const res = await publicApiPost("/api/auth/firebase-password-login", { idToken, password });
  if (res.token && res.user) {
    setCustomAuthSession({ token: res.token, sessionId: res.sessionId || "", user: res.user, profile: res.profile });
  }
  return res;
}

export async function registerWithSqlPassword({ name, username, email, password, tokenCode = "" }) {
  const cleanCode = String(tokenCode || "").trim().toUpperCase();
  const res = await publicApiPost("/api/auth/password-register", {
    name,
    username,
    email,
    password,
    ...(cleanCode ? { tokenCode: cleanCode } : {}),
  });
  if (res.token && res.user) {
    setCustomAuthSession({ token: res.token, sessionId: res.sessionId || "", user: res.user, profile: res.profile });
  }
  return res;
}

export async function verifySchoolAccessToken({ code, user, profile }) {
  const normalized = String(code || "").trim().toUpperCase();
  if (!normalized) {
    throw new Error("Enter the access token provided by your administrator.");
  }
  const endWrite = beginTrackedDbWrite();
  try {
    if ((await isSqlMode()) || firebaseFailoverActive) {
      const res = await apiFetch("/api/auth/verify-token", {
        method: "POST",
        body: JSON.stringify({ code: normalized }),
      });
      notifyCollectionSubscribers("accessTokens", { invalidate: true });
      notifyCollectionSubscribers("users", { invalidate: true });
      return {
        ok: true,
        code: normalized,
        schoolId: res.schoolId || res.profile?.schoolId || "",
        schoolName: res.schoolName || "",
        profile: res.profile || null,
      };
    }

    const tokenRef = doc(db, "accessTokens", normalized);
    const tokenSnap = await getDoc(tokenRef);
    if (!tokenSnap.exists() || tokenSnap.data()?.status !== "active") {
      throw new Error("Invalid or already used token.");
    }
    const token = tokenSnap.data();
    const expRaw = token.expiresAt;
    const expMs =
      typeof expRaw?.toMillis === "function"
        ? expRaw.toMillis()
        : typeof expRaw?.ms === "number"
          ? expRaw.ms
          : typeof expRaw?.seconds === "number"
            ? expRaw.seconds * 1000
            : Date.parse(expRaw || "");
    if (Number.isFinite(expMs) && expMs > 0 && expMs <= Date.now()) {
      throw new Error("Token has expired. Ask your admin to generate a new one.");
    }

    const activeUserId = String(user?.uid || "").trim();
    const targetProfileDocId = String(profile?.docId || profile?.uid || activeUserId).trim();
    const claimEmail = String(user?.email || profile?.email || "").trim();

    await updateDoc(tokenRef, {
      status: "used",
      usedBy: activeUserId,
      usedByEmail: claimEmail,
      usedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, "users", targetProfileDocId), {
      status: "token_verified",
      schoolId: token.schoolId,
      tokenCode: normalized,
      tokenDeadlineAt: null,
      tokenVerifiedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      ok: true,
      code: normalized,
      schoolId: token.schoolId || "",
      schoolName: token.schoolName || "",
      profile: null,
    };
  } finally {
    endWrite();
  }
}

export async function changeSqlPassword({ currentPassword, newPassword }) {
  const endWrite = beginTrackedDbWrite();
  try {
    return await apiFetch("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  } finally {
    endWrite();
  }
}

export async function updateAdminAuthConfig(payload) {
  const res = await apiFetch("/api/admin/update-auth-config", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  clearInstallCaches();
  if (res.install?.firebaseConfig) {
    applyCustomFirebaseConfig(res.install.firebaseConfig);
  } else if (payload?.firebaseConfig === null) {
    applyCustomFirebaseConfig(null);
  }
  return res;
}

export async function revokeUserSessionApi(userId) {
  const targetId = String(userId || "").trim();
  if (!targetId) throw new Error("Target user ID is required.");
  if ((await isSqlMode()) || firebaseFailoverActive) {
    const res = await apiFetch("/api/admin/revoke-user-session", {
      method: "POST",
      body: JSON.stringify({ userId: targetId }),
    });
    notifyCollectionSubscribers("users", { invalidate: true });
    return res;
  }
  await updateDoc(doc(db, "users", targetId), {
    activeSessionId: "",
    activeSessionEndedAt: serverTimestamp(),
    activeSessionEndReason: "admin_revoked",
  });
  return { ok: true, userId: targetId };
}

export async function revokeAllUserSessionsApi() {
  if ((await isSqlMode()) || firebaseFailoverActive) {
    const res = await apiFetch("/api/admin/revoke-all-sessions", {
      method: "POST",
      body: JSON.stringify({}),
    });
    notifyCollectionSubscribers("users", { invalidate: true });
    notifyCollectionSubscribers("systemSettings", { invalidate: true });
    return res;
  }
  const nowMs = Date.now();
  await setDoc(
    doc(db, "systemSettings", "sessionPolicy"),
    { sessionRevokedBeforeMs: nowMs, updatedAt: serverTimestamp() },
    { merge: true },
  );
  return { ok: true, revokedAtMs: nowMs };
}

export async function switchDatabaseEngine() {
  const res = await apiFetch("/api/admin/switch-database", {
    method: "POST",
    body: JSON.stringify({}),
  });
  clearInstallCaches();
  return res;
}

export async function resetInstallForLocalhostTest() {
  return switchDatabaseEngine();
}

const collectionSubscribers = new Map();
const syncProgressSubscribers = new Set();
let currentSyncProgress = null;
let lastInteractiveSyncAt = 0;
let sseStarted = false;
let sseAbort = null;

function sanitizeProgressState(next) {
  if (!next) return null;
  return {
    active: Boolean(next.active),
    kind: next.kind === "bg" ? "bg" : "sync",
    phase: String(next.phase || ""),
    stage: String(next.stage || ""),
    percent: Math.max(0, Math.min(100, Number(next.percent || 0))),
    processed: Number(next.processed || 0),
    total: Number(next.total || 0),
    detail: String(next.detail || ""),
    targets: Array.isArray(next.targets) ? next.targets : [],
    at: Number(next.at || Date.now()),
  };
}

export function emitClientSyncProgress(next, onProgress) {
  const clean = sanitizeProgressState(next);
  if (!clean || clean.kind === "bg") return;
  if (clean.active) {
    lastInteractiveSyncAt = Date.now();
  }
  currentSyncProgress = clean;
  if (typeof onProgress === "function") {
    try {
      onProgress(clean);
    } catch {
      // ignore local progress listener error
    }
  }
  for (const fn of syncProgressSubscribers) {
    try {
      fn(clean);
    } catch {
      // ignore global listener error
    }
  }
}

export function getCurrentSyncProgress() {
  return currentSyncProgress;
}

export function subscribeSyncProgress(cb) {
  if (typeof cb !== "function") return () => {};
  syncProgressSubscribers.add(cb);
  if (currentSyncProgress) {
    try {
      cb(currentSyncProgress);
    } catch {
      // ignore initial notify error
    }
  }
  return () => {
    syncProgressSubscribers.delete(cb);
  };
}

function notifyCollectionSubscribers(collectionName, { invalidate = true } = {}) {
  if (invalidate) {
    clearDbClientCaches(collectionName);
  }
  const listeners = collectionSubscribers.get(collectionName);
  if (!listeners || !listeners.size) return;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Listener errors are handled individually.
    }
  }
}

async function startSseStream() {
  if (sseStarted || !getActiveAuthUser()) return;
  const sqlActive = await isSqlMode();
  if (!sqlActive) return;
  sseStarted = true;
  sseAbort = new AbortController();

  try {
    const token = await getIdToken().catch(() => "");
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(resolveApiUrl("/api/db/events"), {
      credentials: "include",
      headers,
      signal: sseAbort.signal,
    });
    if (!res.ok || !res.body) {
      throw new Error("SSE stream unavailable");
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        try {
          const event = JSON.parse(raw);
          if (event.type === "changed" && Array.isArray(event.collections)) {
            event.collections.forEach((colName) => notifyCollectionSubscribers(colName, { invalidate: true }));
          } else if (event.type === "sync_progress") {
            if (event.kind === "bg") {
              continue;
            }
            emitClientSyncProgress(event);
          }
        } catch {
          // Ignore malformed event chunks.
        }
      }
    }
  } catch {
    // Reconnect gently only while subscribers remain active.
  } finally {
    sseStarted = false;
    sseAbort = null;
    if (collectionSubscribers.size > 0 && getActiveAuthUser()) {
      window.setTimeout(() => {
        startSseStream().catch(() => {});
      }, 3000);
    }
  }
}

export function collection(_dbArg, collectionName) {
  return {
    __kind: "collection",
    collectionName,
    filters: [],
    sorts: [],
  };
}

export function doc(dbOrCollectionRef, collectionName, id) {
  if (dbOrCollectionRef && dbOrCollectionRef.__kind === "collection") {
    const resolvedId = collectionName || makeDocId();
    return {
      __kind: "doc",
      collectionName: dbOrCollectionRef.collectionName,
      id: resolvedId,
      path: `${dbOrCollectionRef.collectionName}/${resolvedId}`,
    };
  }
  const resolvedId = id || makeDocId();
  return {
    __kind: "doc",
    collectionName,
    id: resolvedId,
    path: `${collectionName}/${resolvedId}`,
  };
}

export function where(field, op, value) {
  return { __kind: "where", field, op, value };
}

export function orderBy(field, direction = "asc") {
  return { __kind: "orderBy", field, direction };
}

export function query(baseRef, ...constraints) {
  const filters = [...(baseRef.filters || [])];
  const sorts = [...(baseRef.sorts || [])];
  for (const c of constraints) {
    if (!c) continue;
    if (c.__kind === "where") filters.push({ field: c.field, op: c.op, value: c.value });
    if (c.__kind === "orderBy") sorts.push({ field: c.field, direction: c.direction });
  }
  return {
    __kind: "query",
    collectionName: baseRef.collectionName,
    filters,
    sorts,
  };
}

function toFbTarget(ref) {
  assertFirebaseDbReady();
  if (ref.__kind === "doc") {
    return fbDoc(fbDb, ref.collectionName, ref.id);
  }
  const base = fbCollection(fbDb, ref.collectionName);
  const parts = [];
  for (const f of ref.filters || []) {
    parts.push(fbWhere(f.field, f.op, toFirebaseValue(f.value)));
  }
  for (const s of ref.sorts || []) {
    parts.push(fbOrderBy(s.field, s.direction));
  }
  return parts.length ? fbQuery(base, ...parts) : base;
}

function makeDocSnapshot(id, rawData, existsFlag, collectionName = "") {
  const hydrated = existsFlag && rawData ? hydrateNeonValue(rawData) : undefined;
  return {
    id,
    ref: collectionName ? doc(null, collectionName, id) : undefined,
    exists: () => Boolean(existsFlag),
    data: () => hydrated,
  };
}

function makeQuerySnapshot(rows, collectionName = "") {
  const docs = rows.map((row) => makeDocSnapshot(row.id, row.data, true, collectionName));
  return {
    docs,
    size: docs.length,
    empty: docs.length === 0,
    forEach: (cb) => docs.forEach(cb),
  };
}

let firebaseFailoverActive = false;

function isFirebaseConnectivityError(err) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "unavailable" ||
    code === "deadline-exceeded" ||
    code === "failed-precondition" ||
    code === "network-request-failed" ||
    msg.includes("client is offline") ||
    msg.includes("could not reach cloud firestore") ||
    msg.includes("network error") ||
    msg.includes("failed to get document because the client is offline")
  );
}

function mirrorFirebaseOperationsAsync(operations) {
  if (!operations || !operations.length || !getActiveAuthUser()) return;
  const chunks = [];
  for (let i = 0; i < operations.length; i += 250) {
    chunks.push(operations.slice(i, i + 250));
  }
  (async () => {
    for (const chunk of chunks) {
      await apiFetch("/api/mirror/replicate", {
        method: "POST",
        body: JSON.stringify({ operations: chunk }),
      }).catch(() => {});
    }
  })();
}

const pendingFirestoreBgMap = new Map();
let bgFirestoreFlushTimer = null;
let bgFirestoreFlushing = false;

async function flushBackgroundFirestoreQueue() {
  if (bgFirestoreFlushing) return;
  if (!isFirebaseReady() || !fbDb || !auth?.currentUser) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  if (pendingFirestoreBgMap.size === 0) return;

  bgFirestoreFlushing = true;
  try {
    const items = Array.from(pendingFirestoreBgMap.values());
    pendingFirestoreBgMap.clear();
    const total = items.length;
    let processed = 0;

    for (let i = 0; i < items.length; i += 200) {
      const chunk = items.slice(i, i + 200);
      const batch = fbWriteBatch(fbDb);
      let opsCount = 0;
      for (const item of chunk) {
        if (!item?.collectionName || !item?.docId) continue;
        if (item.collectionName === "systemSettings" && item.docId === "bootstrap") continue;
        const target = fbDoc(fbDb, item.collectionName, item.docId);
        if (item.op === "delete") {
          batch.delete(target);
          opsCount += 1;
        } else {
          const cleanPayload = item.data && typeof item.data === "object" ? { ...item.data } : {};
          if (item.collectionName === "users") delete cleanPayload.passwordHash;
          if (item.op === "update") {
            batch.set(target, toFirebaseValue(cleanPayload), { merge: true });
          } else if (item.op === "merge") {
            batch.set(target, toFirebaseValue(cleanPayload), { merge: true });
          } else {
            batch.set(target, toFirebaseValue(cleanPayload));
          }
          opsCount += 1;
        }
      }
      if (opsCount > 0) {
        await batch.commit();
        processed += opsCount;
      }
    }
  } catch {
    // Non-blocking background Firestore sync failures do not interrupt user saves.
  } finally {
    bgFirestoreFlushing = false;
    if (pendingFirestoreBgMap.size > 0) {
      scheduleBackgroundFirestoreFlush(250);
    }
  }
}

function scheduleBackgroundFirestoreFlush(delayMs = 120) {
  if (bgFirestoreFlushTimer) {
    window.clearTimeout(bgFirestoreFlushTimer);
  }
  bgFirestoreFlushTimer = window.setTimeout(() => {
    bgFirestoreFlushTimer = null;
    flushBackgroundFirestoreQueue().catch(() => {});
  }, delayMs);
}

function enqueueBackgroundFirestoreWrites(ops) {
  if (!ops || !ops.length) return;
  if (!isFirebaseReady() || !fbDb || !auth?.currentUser) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;

  for (const item of ops) {
    if (!item?.collectionName || !item?.docId) continue;
    const key = `${item.collectionName}/${item.docId}`;
    if (item.op === "delete") {
      pendingFirestoreBgMap.set(key, {
        op: "delete",
        collectionName: item.collectionName,
        docId: item.docId,
      });
    } else {
      const prev = pendingFirestoreBgMap.get(key);
      const mergedData =
        prev && prev.op !== "delete" && (item.op === "merge" || item.op === "update")
          ? { ...(prev.data || {}), ...(item.data || {}) }
          : { ...(item.data || {}) };
      pendingFirestoreBgMap.set(key, {
        op: item.op === "merge" || item.op === "update" ? "merge" : "set",
        collectionName: item.collectionName,
        docId: item.docId,
        data: mergedData,
      });
    }
  }
  scheduleBackgroundFirestoreFlush(80);
}

async function flushFirebaseMirrorOutbox() {
  if (!isFirebaseReady() || !fbDb || !getActiveAuthUser()) return 0;
  try {
    const res = await apiFetch("/api/mirror/outbox", { method: "GET" });
    const items = Array.isArray(res?.items) ? res.items : [];
    if (!items.length) {
      firebaseFailoverActive = false;
      return 0;
    }
    const acked = [];
    for (const item of items) {
      if (item.op === "delete") {
        await fbDeleteDoc(fbDoc(fbDb, item.collectionName, item.docId));
        acked.push(item.seq);
      } else if (item.op === "delete_collection") {
        const preserveSet = new Set(Array.isArray(item.preserveIds) ? item.preserveIds : []);
        const snap = await fbGetDocs(fbCollection(fbDb, item.collectionName));
        const targets = snap.docs.filter((d) => !preserveSet.has(d.id));
        for (let i = 0; i < targets.length; i += 400) {
          const batch = fbWriteBatch(fbDb);
          for (const d of targets.slice(i, i + 400)) {
            batch.delete(d.ref);
          }
          await batch.commit();
        }
        acked.push(item.seq);
      } else if (item.op === "upsert" && item.payload) {
        await fbSetDoc(fbDoc(fbDb, item.collectionName, item.docId), toFirebaseValue(item.payload));
        acked.push(item.seq);
      }
    }
    if (acked.length > 0) {
      await apiFetch("/api/mirror/ack-outbox", {
        method: "POST",
        body: JSON.stringify({ seqs: acked }),
      });
    }
    firebaseFailoverActive = false;
    return acked.length;
  } catch {
    return 0;
  }
}

function makeDocCacheKey(docRef) {
  return `doc:${docRef.collectionName}/${docRef.id}`;
}

function makeQueryCacheKey(queryRef) {
  const filters = (queryRef.filters || []).map((f) => [f.field, f.op, toNeonPayload(f.value)]);
  const sorts = (queryRef.sorts || []).map((s) => [s.field, s.direction]);
  return `query:${queryRef.collectionName}:${JSON.stringify(filters)}:${JSON.stringify(sorts)}`;
}

async function dedupeCachedRead(cacheMap, key, loader) {
  const cached = cacheMap.get(key);
  if (cached && Date.now() - cached.at < DB_CACHE_TTL_MS) {
    return cached.snap;
  }
  const existing = inflightDbRequests.get(key);
  if (existing) {
    return existing;
  }
  const endRead = beginTrackedDbRead();
  const reqPromise = Promise.resolve()
    .then(loader)
    .then((snap) => {
      cacheMap.set(key, { snap, at: Date.now() });
      return snap;
    })
    .finally(() => {
      endRead();
      inflightDbRequests.delete(key);
    });
  inflightDbRequests.set(key, reqPromise);
  return reqPromise;
}

function sortQuerySnapshotDocs(snap, queryRef) {
  if (Array.isArray(queryRef?.sorts) && queryRef.sorts.length > 0) {
    snap.docs.sort((aDoc, bDoc) => {
      const aData = aDoc.data() || {};
      const bData = bDoc.data() || {};
      for (const s of queryRef.sorts) {
        const av = s.field === "__name__" || s.field === "id" ? aDoc.id : aData[s.field];
        const bv = s.field === "__name__" || s.field === "id" ? bDoc.id : bData[s.field];
        const cmp = compareSortValues(av, bv);
        if (cmp !== 0) return String(s.direction).toLowerCase() === "desc" ? -cmp : cmp;
      }
      return 0;
    });
  }
  return snap;
}

async function mirrorGetDoc(docRef) {
  const key = makeDocCacheKey(docRef);
  return dedupeCachedRead(docSnapCache, key, async () => {
    const res = await apiFetch("/api/db/doc", {
      method: "POST",
      headers: { "X-Db-Failover": "1" },
      body: JSON.stringify({ collection: docRef.collectionName, id: docRef.id }),
    });
    return makeDocSnapshot(res.id || docRef.id, res.data, Boolean(res.exists), docRef.collectionName);
  });
}

async function mirrorGetDocs(queryRef) {
  const key = makeQueryCacheKey(queryRef);
  return dedupeCachedRead(querySnapCache, key, async () => {
    const serializedFilters = (queryRef.filters || []).map((f) => ({
      field: f.field,
      op: f.op,
      value: toNeonPayload(f.value),
    }));
    const res = await apiFetch("/api/db/query", {
      method: "POST",
      headers: { "X-Db-Failover": "1" },
      body: JSON.stringify({
        collection: queryRef.collectionName,
        filters: serializedFilters,
      }),
    });
    const snap = makeQuerySnapshot(res.docs || [], queryRef.collectionName);
    return sortQuerySnapshotDocs(snap, queryRef);
  });
}

export async function prefetchQueryBatch(queryRefs = []) {
  if (!Array.isArray(queryRefs) || queryRefs.length === 0) return;
  const now = Date.now();
  const pending = [];
  for (const ref of queryRefs) {
    if (!ref?.collectionName) continue;
    const key = makeQueryCacheKey(ref);
    const cached = querySnapCache.get(key);
    if (cached && now - cached.at < DB_CACHE_TTL_MS) continue;
    if (inflightDbRequests.has(key)) continue;
    pending.push({ ref, key });
  }
  if (!pending.length) return;

  if (!(await isSqlMode())) {
    if (!firebaseFailoverActive) {
      await Promise.allSettled(pending.map(({ ref }) => getDocs(ref)));
      return;
    }
  }

  const batchChunks = [];
  for (let i = 0; i < pending.length; i += 16) {
    batchChunks.push(pending.slice(i, i + 16));
  }

  for (const chunk of batchChunks) {
    const endRead = beginTrackedDbRead();
    const batchPromise = apiFetch("/api/db/query-batch", {
      method: "POST",
      headers: { "X-Db-Failover": "1" },
      body: JSON.stringify({
        queries: chunk.map(({ ref, key }) => ({
          key,
          collection: ref.collectionName,
          filters: (ref.filters || []).map((f) => ({
            field: f.field,
            op: f.op,
            value: toNeonPayload(f.value),
          })),
        })),
      }),
    })
      .then((res) => {
        const results = res?.results || {};
        const resolvedAt = Date.now();
        for (const { ref, key } of chunk) {
          const entry = results[key];
          if (entry && Array.isArray(entry.docs)) {
            const snap = sortQuerySnapshotDocs(makeQuerySnapshot(entry.docs, ref.collectionName), ref);
            querySnapCache.set(key, { snap, at: resolvedAt });
          }
        }
        return results;
      })
      .catch(() => null)
      .finally(() => {
        endRead();
        for (const { key } of chunk) {
          if (inflightDbRequests.get(key)) inflightDbRequests.delete(key);
        }
      });

    for (const { ref, key } of chunk) {
      inflightDbRequests.set(
        key,
        batchPromise.then((results) => {
          const cached = querySnapCache.get(key);
          if (cached) return cached.snap;
          const entry = results?.[key];
          return sortQuerySnapshotDocs(makeQuerySnapshot(entry?.docs || [], ref.collectionName), ref);
        }),
      );
    }
    await batchPromise;
  }
}

export async function fetchSchoolSummary() {
  return apiFetch("/api/db/school-summary", { method: "GET" });
}

export async function getDoc(docRef) {
  if (!(await isSqlMode())) {
    assertFirebaseDbReady();
    if (firebaseFailoverActive) {
      return mirrorGetDoc(docRef);
    }
    try {
      return await fbGetDoc(toFbTarget(docRef));
    } catch (err) {
      if (isFirebaseConnectivityError(err) && getActiveAuthUser()) {
        firebaseFailoverActive = true;
        return mirrorGetDoc(docRef);
      }
      throw err;
    }
  }
  if (docRef.collectionName === "systemSettings" && docRef.id === "bootstrap" && !getActiveAuthUser()) {
    const res = await fetch(resolveApiUrl("/api/db/bootstrap-status"), { credentials: "include" });
    const json = await res.json().catch(() => ({ installed: true }));
    return makeDocSnapshot("bootstrap", json.installed ? { installed: true } : null, Boolean(json.installed), "systemSettings");
  }
  const key = makeDocCacheKey(docRef);
  return dedupeCachedRead(docSnapCache, key, async () => {
    const res = await apiFetch("/api/db/doc", {
      method: "POST",
      body: JSON.stringify({ collection: docRef.collectionName, id: docRef.id }),
    });
    return makeDocSnapshot(res.id || docRef.id, res.data, Boolean(res.exists), docRef.collectionName);
  });
}

function compareSortValues(a, b) {
  const left = a?.toMillis?.() ?? a ?? "";
  const right = b?.toMillis?.() ?? b ?? "";
  if (typeof left === "number" && typeof right === "number") return left - right;
  return String(left).localeCompare(String(right));
}

export async function getDocs(queryRef) {
  if (!(await isSqlMode())) {
    if (firebaseFailoverActive) {
      return mirrorGetDocs(queryRef);
    }
    try {
      return await fbGetDocs(toFbTarget(queryRef));
    } catch (err) {
      if (isFirebaseConnectivityError(err) && getActiveAuthUser()) {
        firebaseFailoverActive = true;
        return mirrorGetDocs(queryRef);
      }
      throw err;
    }
  }
  return mirrorGetDocs(queryRef);
}

function isSilentBackgroundWrite(collectionName, data) {
  if (collectionName === "activityLogs") return true;
  if (collectionName === "users" && data && typeof data === "object") {
    const keys = Object.keys(data);
    if (keys.length === 1 && keys[0] === "lastSeenAt") return true;
  }
  return false;
}

export async function addDoc(colRef, data) {
  const endWrite = isSilentBackgroundWrite(colRef?.collectionName, data) ? () => {} : beginTrackedDbWrite();
  try {
    if (!(await isSqlMode())) {
      const newId = makeDocId();
      const docRef = doc(fbDb, colRef.collectionName, newId);
      if (!firebaseFailoverActive) {
        try {
          mirrorFirebaseOperationsAsync([
            { op: "upsert", collection: colRef.collectionName, id: newId, data: toNeonPayload(data) },
          ]);
          await fbSetDoc(toFbTarget(docRef), toFirebaseValue(data));
          flushFirebaseMirrorOutbox().catch(() => {});
          return docRef;
        } catch (err) {
          if (!isFirebaseConnectivityError(err)) throw err;
          firebaseFailoverActive = true;
        }
      }
      await apiFetch("/api/db/mutate", {
        method: "POST",
        headers: { "X-Db-Failover": "1" },
        body: JSON.stringify({
          op: "set",
          collection: colRef.collectionName,
          id: newId,
          data: toNeonPayload(data),
        }),
      });
      notifyCollectionSubscribers(colRef.collectionName);
      return docRef;
    }
    const neonPayload = toNeonPayload(data);
    const res = await apiFetch("/api/db/mutate", {
      method: "POST",
      body: JSON.stringify({
        op: "create",
        collection: colRef.collectionName,
        data: neonPayload,
      }),
    });
    const docId = res.id;
    enqueueBackgroundFirestoreWrites([
      { op: "set", collectionName: colRef.collectionName, docId, data: res.data || neonPayload },
    ]);
    notifyCollectionSubscribers(colRef.collectionName);
    return doc(fbDb, colRef.collectionName, docId);
  } finally {
    endWrite();
  }
}

export async function setDoc(docRef, data, options = {}) {
  const endWrite = isSilentBackgroundWrite(docRef?.collectionName, data) ? () => {} : beginTrackedDbWrite();
  try {
    if (!(await isSqlMode())) {
      if (!firebaseFailoverActive) {
        try {
          mirrorFirebaseOperationsAsync([
            { op: "upsert", collection: docRef.collectionName, id: docRef.id, data: toNeonPayload(data) },
          ]);
          await fbSetDoc(toFbTarget(docRef), toFirebaseValue(data), options);
          flushFirebaseMirrorOutbox().catch(() => {});
          return;
        } catch (err) {
          if (!isFirebaseConnectivityError(err)) throw err;
          firebaseFailoverActive = true;
        }
      }
      await apiFetch("/api/db/mutate", {
        method: "POST",
        headers: { "X-Db-Failover": "1" },
        body: JSON.stringify({
          op: options?.merge ? "merge" : "set",
          collection: docRef.collectionName,
          id: docRef.id,
          data: toNeonPayload(data),
        }),
      });
      notifyCollectionSubscribers(docRef.collectionName);
      return;
    }
    const neonPayload = toNeonPayload(data);
    const res = await apiFetch("/api/db/mutate", {
      method: "POST",
      body: JSON.stringify({
        op: options?.merge ? "merge" : "set",
        collection: docRef.collectionName,
        id: docRef.id,
        data: neonPayload,
      }),
    });
    enqueueBackgroundFirestoreWrites([
      {
        op: options?.merge ? "merge" : "set",
        collectionName: docRef.collectionName,
        docId: docRef.id,
        data: res.data || neonPayload,
      },
    ]);
    notifyCollectionSubscribers(docRef.collectionName);
  } finally {
    endWrite();
  }
}

export async function updateDoc(docRef, data) {
  const endWrite = isSilentBackgroundWrite(docRef?.collectionName, data) ? () => {} : beginTrackedDbWrite();
  try {
    if (!(await isSqlMode())) {
      if (!firebaseFailoverActive) {
        try {
          await fbUpdateDoc(toFbTarget(docRef), toFirebaseValue(data));
          fbGetDoc(toFbTarget(docRef))
            .then((fresh) => {
              if (fresh.exists()) {
                mirrorFirebaseOperationsAsync([
                  { op: "upsert", collection: docRef.collectionName, id: docRef.id, data: toNeonPayload(fresh.data()) },
                ]);
              }
            })
            .catch(() => {});
          flushFirebaseMirrorOutbox().catch(() => {});
          return;
        } catch (err) {
          if (!isFirebaseConnectivityError(err)) throw err;
          firebaseFailoverActive = true;
        }
      }
      await apiFetch("/api/db/mutate", {
        method: "POST",
        headers: { "X-Db-Failover": "1" },
        body: JSON.stringify({
          op: "update",
          collection: docRef.collectionName,
          id: docRef.id,
          data: toNeonPayload(data),
        }),
      });
      notifyCollectionSubscribers(docRef.collectionName);
      return;
    }
    const neonPayload = toNeonPayload(data);
    const res = await apiFetch("/api/db/mutate", {
      method: "POST",
      body: JSON.stringify({
        op: "update",
        collection: docRef.collectionName,
        id: docRef.id,
        data: neonPayload,
      }),
    });
    enqueueBackgroundFirestoreWrites([
      {
        op: res.data ? "set" : "merge",
        collectionName: docRef.collectionName,
        docId: docRef.id,
        data: res.data || neonPayload,
      },
    ]);
    notifyCollectionSubscribers(docRef.collectionName);
  } finally {
    endWrite();
  }
}

export async function deleteDoc(docRef) {
  const endWrite = beginTrackedDbWrite();
  try {
    if (!(await isSqlMode())) {
      if (!firebaseFailoverActive) {
        try {
          mirrorFirebaseOperationsAsync([
            { op: "delete", collection: docRef.collectionName, id: docRef.id },
          ]);
          await fbDeleteDoc(toFbTarget(docRef));
          flushFirebaseMirrorOutbox().catch(() => {});
          return;
        } catch (err) {
          if (!isFirebaseConnectivityError(err)) throw err;
          firebaseFailoverActive = true;
        }
      }
      await apiFetch("/api/db/mutate", {
        method: "POST",
        headers: { "X-Db-Failover": "1" },
        body: JSON.stringify({
          op: "delete",
          collection: docRef.collectionName,
          id: docRef.id,
        }),
      });
      notifyCollectionSubscribers(docRef.collectionName);
      return;
    }
    await apiFetch("/api/db/mutate", {
      method: "POST",
      body: JSON.stringify({
        op: "delete",
        collection: docRef.collectionName,
        id: docRef.id,
      }),
    });
    enqueueBackgroundFirestoreWrites([
      { op: "delete", collectionName: docRef.collectionName, docId: docRef.id },
    ]);
    notifyCollectionSubscribers(docRef.collectionName);
  } finally {
    endWrite();
  }
}

export function writeBatch(_dbArg) {
  const ops = [];
  const assertValidDocRef = (docRef) => {
    if (!docRef || !docRef.collectionName || !docRef.id) {
      throw new Error("Invalid document reference passed to batch operation.");
    }
  };
  return {
    set(docRef, data, options = {}) {
      assertValidDocRef(docRef);
      ops.push({
        op: options?.merge ? "merge" : "set",
        docRef,
        data,
        options,
      });
    },
    update(docRef, data) {
      assertValidDocRef(docRef);
      ops.push({
        op: "update",
        docRef,
        data,
      });
    },
    delete(docRef) {
      assertValidDocRef(docRef);
      ops.push({
        op: "delete",
        docRef,
      });
    },
    async commit() {
      if (!ops.length) return;
      const endWrite = beginTrackedDbWrite();
      try {
        if (!(await isSqlMode())) {
          if (!firebaseFailoverActive) {
            try {
              const fbBatch = fbWriteBatch(fbDb);
              for (const item of ops) {
                const target = toFbTarget(item.docRef);
                if (item.op === "delete") fbBatch.delete(target);
                else if (item.op === "update") fbBatch.update(target, toFirebaseValue(item.data));
                else fbBatch.set(target, toFirebaseValue(item.data), item.options || {});
              }
              mirrorFirebaseOperationsAsync(
                ops.map((item) => ({
                  op: item.op === "delete" ? "delete" : "cache",
                  collection: item.docRef.collectionName,
                  id: item.docRef.id,
                  data: item.data ? toNeonPayload(item.data) : undefined,
                })),
              );
              await fbBatch.commit();
              flushFirebaseMirrorOutbox().catch(() => {});
              return;
            } catch (err) {
              if (!isFirebaseConnectivityError(err)) throw err;
              firebaseFailoverActive = true;
            }
          }
          await apiFetch("/api/db/batch", {
            method: "POST",
            headers: { "X-Db-Failover": "1" },
            body: JSON.stringify({
              operations: ops.map((item) => ({
                op: item.op,
                collection: item.docRef.collectionName,
                id: item.docRef.id,
                data: item.data ? toNeonPayload(item.data) : undefined,
              })),
            }),
          });
          const touched = new Set(ops.map((item) => item.docRef.collectionName));
          touched.forEach((colName) => notifyCollectionSubscribers(colName));
          return;
        }

        const serializedOps = ops.map((item) => ({
          op: item.op,
          collection: item.docRef.collectionName,
          id: item.docRef.id,
          data: item.data ? toNeonPayload(item.data) : undefined,
        }));

        await apiFetch("/api/db/batch", {
          method: "POST",
          body: JSON.stringify({ operations: serializedOps }),
        });

        enqueueBackgroundFirestoreWrites(
          serializedOps.map((item) => ({
            op: item.op,
            collectionName: item.collection,
            docId: item.id,
            data: item.data,
          })),
        );

        const touched = new Set(ops.map((item) => item.docRef.collectionName));
        touched.forEach((colName) => notifyCollectionSubscribers(colName));
      } finally {
        endWrite();
      }
    },
  };
}

export function onSnapshot(targetRef, onNext, onError) {
  let cancelled = false;
  let fbUnsub = null;
  let sqlUnsub = null;

  (async () => {
    try {
      const fetchMirrorNow = async () => {
        if (cancelled) return;
        try {
          const snap =
            targetRef.__kind === "doc"
              ? await mirrorGetDoc(targetRef)
              : await mirrorGetDocs(targetRef);
          if (!cancelled) onNext(snap);
        } catch (err) {
          if (!cancelled && typeof onError === "function") onError(err);
        }
      };

      const registerMirrorSubscriber = () => {
        const colName = targetRef.collectionName;
        let set = collectionSubscribers.get(colName);
        if (!set) {
          set = new Set();
          collectionSubscribers.set(colName, set);
        }
        set.add(fetchMirrorNow);
        sqlUnsub = () => {
          const current = collectionSubscribers.get(colName);
          if (current) {
            current.delete(fetchMirrorNow);
            if (current.size === 0) collectionSubscribers.delete(colName);
          }
        };
      };

      if (!(await isSqlMode())) {
        if (cancelled) return;
        registerMirrorSubscriber();
        if (firebaseFailoverActive) {
          await fetchMirrorNow();
          return;
        }
        fbUnsub = fbOnSnapshot(
          toFbTarget(targetRef),
          (snap) => {
            if (cancelled) return;
            if (firebaseFailoverActive) {
              firebaseFailoverActive = false;
              flushFirebaseMirrorOutbox().catch(() => {});
            }
            onNext(snap);
          },
          async (err) => {
            if (cancelled) return;
            if (isFirebaseConnectivityError(err) && getActiveAuthUser()) {
              firebaseFailoverActive = true;
              await fetchMirrorNow();
              return;
            }
            if (typeof onError === "function") onError(err);
          },
        );
        return;
      }

      const fetchNow = async () => {
        if (cancelled) return;
        try {
          const snap =
            targetRef.__kind === "doc"
              ? await getDoc(targetRef)
              : await getDocs(targetRef);
          if (!cancelled) onNext(snap);
        } catch (err) {
          if (!cancelled && typeof onError === "function") onError(err);
        }
      };

      const colName = targetRef.collectionName;
      let set = collectionSubscribers.get(colName);
      if (!set) {
        set = new Set();
        collectionSubscribers.set(colName, set);
      }
      set.add(fetchNow);
      sqlUnsub = () => {
        const current = collectionSubscribers.get(colName);
        if (current) {
          current.delete(fetchNow);
          if (current.size === 0) collectionSubscribers.delete(colName);
        }
      };

      startSseStream().catch(() => {});
      await fetchNow();
    } catch (err) {
      if (!cancelled && typeof onError === "function") onError(err);
    }
  })();

  return () => {
    cancelled = true;
    if (fbUnsub) fbUnsub();
    if (sqlUnsub) sqlUnsub();
  };
}

export async function fetchMirrorSyncStatus() {
  return apiFetch("/api/admin/mirror-status", { method: "GET" });
}

async function readAllFirestoreCollectionsDetailed(onCollectionDone) {
  const collected = {};
  const readableCollections = [];
  const deniedCollections = [];
  let totalDocs = 0;
  let doneCount = 0;
  const totalCols = ALL_COLLECTIONS.length;

  await Promise.all(
    ALL_COLLECTIONS.map(async (colName) => {
      try {
        const snap = await fbGetDocs(fbCollection(fbDb, colName));
        readableCollections.push(colName);
        const rows = snap.docs
          .filter((item) => !(colName === "systemSettings" && item.id === "bootstrap"))
          .map((item) => ({
            id: item.id,
            ...toNeonPayload(item.data()),
          }));
        collected[colName] = rows;
        totalDocs += rows.length;
      } catch (err) {
        const code = String(err?.code || "").toLowerCase();
        const msg = String(err?.message || "").toLowerCase();
        if (code.includes("permission-denied") || msg.includes("insufficient permissions")) {
          deniedCollections.push(colName);
        }
      } finally {
        doneCount += 1;
        if (typeof onCollectionDone === "function") {
          onCollectionDone({ doneCount, totalCols, colName, totalDocs });
        }
      }
    }),
  );

  return { collected, readableCollections, deniedCollections, totalDocs };
}

async function signInFirebaseGoogleForSync() {
  if (!auth) throw new Error("Firebase Auth is not initialized.");
  const fbProvider = new GoogleAuthProvider();
  fbProvider.addScope("email");
  fbProvider.addScope("profile");
  await signInWithPopup(auth, fbProvider);
}

export async function scanAllDatabasesForSuperAdmin({ interactiveSignIn = false, onProgress } = {}) {
  await getInstallStatus(false).catch(() => null);
  const fbConfigured = isFirebaseReady() && fbDb && auth;

  let firestoreSnapshot = null;
  let firestoreAuthRequired = false;
  let deniedCollections = [];
  let firestoreReadError = "";
  let firestoreSignedInEmail = auth?.currentUser?.email || "";

  startSseStream().catch(() => {});

  emitClientSyncProgress(
    {
      active: true,
      kind: "sync",
      phase: "scan_start",
      stage: fbConfigured
        ? "Inspecting Cloud Firestore, Primary DB & SQLite..."
        : "Inspecting Primary DB & Local SQLite Backup...",
      percent: 5,
      processed: 0,
      total: ALL_COLLECTIONS.length,
      detail: "Starting fast parallel scan...",
      targets: fbConfigured ? ["Cloud Firestore", "Primary SQL", "Local SQLite"] : ["Primary SQL", "Local SQLite"],
    },
    onProgress,
  );

  let firestoreRecordsFound = 0;
  if (fbConfigured) {
    let scan = await readAllFirestoreCollectionsDetailed(({ doneCount, totalCols, colName, totalDocs }) => {
      firestoreRecordsFound = totalDocs;
      emitClientSyncProgress(
        {
          active: true,
          kind: "sync",
          phase: "scan_firestore",
          stage: `Inspecting Cloud Firestore (${colName})...`,
          percent: Math.min(48, 8 + Math.round((doneCount / Math.max(1, totalCols)) * 40)),
          processed: doneCount,
          total: totalCols,
          detail: `${totalDocs.toLocaleString()} actual records found`,
          targets: ["Cloud Firestore"],
        },
        onProgress,
      );
    });
    if (scan.deniedCollections.length > 0 && !auth.currentUser && interactiveSignIn) {
      await signInFirebaseGoogleForSync();
      firestoreSignedInEmail = auth.currentUser?.email || "";
      scan = await readAllFirestoreCollectionsDetailed(({ doneCount, totalCols, colName, totalDocs }) => {
        firestoreRecordsFound = totalDocs;
        emitClientSyncProgress(
          {
            active: true,
            kind: "sync",
            phase: "scan_firestore",
            stage: `Inspecting Cloud Firestore (${colName})...`,
            percent: Math.min(48, 8 + Math.round((doneCount / Math.max(1, totalCols)) * 40)),
            processed: doneCount,
            total: totalCols,
            detail: `${totalDocs.toLocaleString()} actual records found`,
            targets: ["Cloud Firestore"],
          },
          onProgress,
        );
      });
    }

    deniedCollections = scan.deniedCollections;
    if (scan.deniedCollections.length > 0) {
      if (!auth.currentUser) {
        firestoreAuthRequired = true;
      } else {
        firestoreReadError = `Firebase Google account (${auth.currentUser.email || "unknown"}) does not have permission to read: ${scan.deniedCollections.slice(0, 6).join(", ")}${scan.deniedCollections.length > 6 ? "..." : ""}. Sign in with the Super Admin account for this Firebase project.`;
      }
      if (scan.readableCollections.length > 0) {
        firestoreSnapshot = scan.collected;
      }
    } else {
      firestoreSnapshot = scan.collected;
    }
  }

  emitClientSyncProgress(
    {
      active: true,
      kind: "sync",
      phase: "scan_compare",
      stage: "Inspecting Primary DB & Local SQLite records...",
      percent: fbConfigured ? 54 : 15,
      processed: firestoreRecordsFound,
      total: firestoreRecordsFound || ALL_COLLECTIONS.length,
      detail: fbConfigured
        ? `Cloud Firestore: ${firestoreRecordsFound.toLocaleString()} records • Comparing with SQL...`
        : "Reading SQL tables...",
      targets: ["Primary SQL", "Local SQLite", ...(fbConfigured ? ["Cloud Firestore"] : [])],
    },
    onProgress,
  );

  const unsubScanBridge = subscribeSyncProgress((prog) => {
    if (prog.kind === "sync" && typeof onProgress === "function") {
      onProgress(prog);
    }
  });

  let previewRes;
  try {
    previewRes = await apiFetch(
      "/api/admin/sync-preview",
      {
        method: "POST",
        body: JSON.stringify(firestoreSnapshot ? { firestoreSnapshot } : {}),
      },
      180000,
    );
  } finally {
    unsubScanBridge();
  }

  const pCount = Number(previewRes?.dbTotals?.primary ?? previewRes?.primaryToBackup?.externalTotalRecords ?? 0);
  const sCount = Number(previewRes?.dbTotals?.sqlite ?? previewRes?.status?.totalMirroredRecords ?? 0);
  const fCount = previewRes?.dbTotals?.firestore;
  const totalSummaryParts = [];
  if (previewRes?.primaryToBackup?.available) {
    totalSummaryParts.push(`${previewRes.primaryToBackup.primaryLabel}: ${pCount.toLocaleString()}`);
  }
  totalSummaryParts.push(`SQLite: ${sCount.toLocaleString()}`);
  if (fCount !== null && fCount !== undefined) {
    totalSummaryParts.push(`Firestore: ${Number(fCount).toLocaleString()}`);
  }
  const grandTotal = (previewRes?.primaryToBackup?.available ? pCount : 0) + sCount + (fCount ? Number(fCount) : 0);

  emitClientSyncProgress(
    {
      active: false,
      kind: "sync",
      phase: "scan_done",
      stage: "Database inspection complete.",
      percent: 100,
      processed: grandTotal || 1,
      total: grandTotal || 1,
      detail: totalSummaryParts.join(" • "),
      targets: [
        ...(previewRes?.primaryToBackup?.available ? [previewRes.primaryToBackup.primaryLabel] : []),
        "Local SQLite",
        ...(fbConfigured ? ["Cloud Firestore"] : []),
      ],
    },
    onProgress,
  );

  return {
    ...previewRes,
    firestoreConfigured: Boolean(fbConfigured),
    firestoreProjectId: getCurrentFirebaseConfig()?.projectId || previewRes?.status?.firestoreProjectId || "",
    firestoreAuthRequired,
    firestoreSignedInEmail,
    deniedCollections,
    firestoreReadError,
    firestoreSnapshot,
  };
}

export async function executeApprovedDatabaseSync({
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
  localSourceForFirestorePush = "primary",
  firestoreLocalResolutions = {},
  interactiveSignIn = true,
  onProgress,
} = {}) {
  if (firestoreSnapshot && isFirebaseReady() && fbDb && auth && !auth.currentUser && interactiveSignIn && approveLocalToFirestore) {
    await signInFirebaseGoogleForSync();
  }

  startSseStream().catch(() => {});

  const targets = [
    ...(firestoreWriteToPrimary !== false ? ["Primary SQL"] : []),
    ...(firestoreWriteToSqlite !== false ? ["Local SQLite"] : []),
    ...(approveLocalToFirestore && firestoreSnapshot ? ["Cloud Firestore"] : []),
  ];
  emitClientSyncProgress(
    {
      active: true,
      kind: "sync",
      phase: "sql_sync",
      stage: "Preparing target database synchronization...",
      percent: 8,
      processed: 0,
      total: 1,
      detail: "Starting fast batched sync...",
      targets: targets.length ? targets : ["Selected Target DB"],
    },
    onProgress,
  );

  const unsubBridge = subscribeSyncProgress((prog) => {
    if (prog.kind === "sync" && typeof onProgress === "function") {
      onProgress(prog);
    }
  });

  let res;
  try {
    res = await apiFetch(
      "/api/admin/sync-execute",
      {
        method: "POST",
        body: JSON.stringify({
          approvePrimaryToBackup,
          approveBackupToPrimary,
          forceAllPrimaryToBackup,
          forceAllBackupToPrimary,
          primaryBackupResolutions,
          firestoreSnapshot,
          approveFirestoreToLocal,
          approveLocalToFirestore,
          firestoreWriteToPrimary,
          firestoreWriteToSqlite,
          forceAllFirestoreToTargets,
          forceAllLocalToFirestore,
          localSourceForFirestorePush,
          firestoreLocalResolutions,
        }),
      },
      180000,
    );
  } finally {
    unsubBridge();
  }

  let pushedToFirestore = 0;
  const toPush = (Array.isArray(res?.firestoreSyncResult?.toPushToFirestore)
    ? res.firestoreSyncResult.toPushToFirestore
    : []
  ).filter((item) => !(item?.collectionName === "systemSettings" && item?.docId === "bootstrap"));

  const sqlWrittenCount =
    Number(res?.primaryBackupResult?.pushedToPrimaryCount || 0) +
    Number(res?.primaryBackupResult?.pulledUpserts || 0) +
    Number(res?.firestoreSyncResult?.copiedToPrimaryCount || 0) +
    Number(res?.firestoreSyncResult?.copiedToSqliteCount || 0) +
    Number(res?.firestoreSyncResult?.updatedLocalFromConflicts || 0);

  if (toPush.length > 0 && isFirebaseReady() && fbDb) {
    const pushTotal = toPush.length;
    const basePct = sqlWrittenCount > 0 ? 78 : 12;
    const spanPct = 99 - basePct;
    emitClientSyncProgress(
      {
        active: true,
        kind: "sync",
        phase: "firestore_push",
        stage: `Saving records to Cloud Firestore (0/${pushTotal.toLocaleString()})...`,
        percent: basePct,
        processed: 0,
        total: pushTotal,
        detail: `0 / ${pushTotal.toLocaleString()} records saved to Cloud Firestore`,
        targets: ["Cloud Firestore"],
      },
      onProgress,
    );

    for (let i = 0; i < pushTotal; i += 400) {
      const chunk = toPush.slice(i, i + 400);
      const fbBatch = fbWriteBatch(fbDb);
      let added = 0;
      for (const item of chunk) {
        if (!item?.collectionName || !item?.docId || !item?.data) continue;
        fbBatch.set(fbDoc(fbDb, item.collectionName, item.docId), toFirebaseValue(item.data));
        added += 1;
      }
      if (added > 0) {
        await fbBatch.commit();
        pushedToFirestore += added;
        const pct = Math.min(99, basePct + Math.round((pushedToFirestore / pushTotal) * spanPct));
        emitClientSyncProgress(
          {
            active: true,
            kind: "sync",
            phase: "firestore_push",
            stage: `Saving records to Cloud Firestore (${pushedToFirestore.toLocaleString()}/${pushTotal.toLocaleString()})...`,
            percent: pct,
            processed: pushedToFirestore,
            total: pushTotal,
            detail: `${pushedToFirestore.toLocaleString()} / ${pushTotal.toLocaleString()} records saved`,
            targets: ["Cloud Firestore"],
          },
          onProgress,
        );
      }
    }
  }

  statusCache = null;
  for (const colName of ALL_COLLECTIONS) {
    notifyCollectionSubscribers(colName);
  }

  const totalSavedAll = sqlWrittenCount + pushedToFirestore;
  emitClientSyncProgress(
    {
      active: false,
      kind: "sync",
      phase: "done",
      stage: `Sync complete — ${totalSavedAll.toLocaleString()} record operation(s) saved.`,
      percent: 100,
      processed: totalSavedAll || 1,
      total: totalSavedAll || 1,
      detail: `${totalSavedAll.toLocaleString()} / ${(totalSavedAll || 0).toLocaleString()} saved`,
      targets: targets.length ? targets : ["Selected Target DB"],
    },
    onProgress,
  );

  return {
    ...res,
    pushedToFirestore,
  };
}

export async function syncSqlWithFirestorePartner({ interactiveSignIn = true, onProgress } = {}) {
  if (!isFirebaseReady() || !fbDb || !auth) {
    await getInstallStatus(true).catch(() => null);
  }
  if (!isFirebaseReady() || !fbDb || !auth) {
    throw new Error("Configure and verify your Firebase Firestore Sync credentials first.");
  }

  emitClientSyncProgress(
    {
      active: true,
      kind: "sync",
      phase: "firestore_read",
      stage: "Reading Cloud Firestore records...",
      percent: 10,
      processed: 0,
      total: ALL_COLLECTIONS.length,
      targets: ["Cloud Firestore", "Local SQLite", "PostgreSQL"],
    },
    onProgress,
  );

  let scan = await readAllFirestoreCollectionsDetailed(({ doneCount, totalCols, colName, totalDocs }) => {
    emitClientSyncProgress(
      {
        active: true,
        kind: "sync",
        phase: "firestore_read",
        stage: `Reading Cloud Firestore (${colName} • ${doneCount}/${totalCols})...`,
        percent: Math.min(45, 10 + Math.round((doneCount / Math.max(1, totalCols)) * 35)),
        processed: doneCount,
        total: totalCols,
        detail: `${totalDocs} records`,
        targets: ["Cloud Firestore"],
      },
      onProgress,
    );
  });

  if (scan.deniedCollections.length > 0 && !auth.currentUser && interactiveSignIn) {
    await signInFirebaseGoogleForSync();
    scan = await readAllFirestoreCollectionsDetailed();
  }

  if (scan.deniedCollections.length > 0) {
    throw new Error(
      auth.currentUser
        ? `Firestore denied access for ${auth.currentUser.email || "this Google account"} on: ${scan.deniedCollections.slice(0, 5).join(", ")}. Sign in with your Super Admin Google account that owns this Firebase project.`
        : "Sign in to your Firebase Google account to inspect & sync all Cloud Firestore collections.",
    );
  }

  emitClientSyncProgress(
    {
      active: true,
      kind: "sync",
      phase: "mirror_reconcile",
      stage: "Syncing records to SQLite Backup...",
      percent: 55,
      processed: 0,
      total: 100,
      targets: ["Local SQLite"],
    },
    onProgress,
  );

  const mirrorRes = await apiFetch(
    "/api/mirror/replicate",
    {
      method: "POST",
      body: JSON.stringify({ snapshot: scan.collected }),
    },
    180000,
  );

  const toPush = (Array.isArray(mirrorRes?.toPushToPrimary) ? mirrorRes.toPushToPrimary : []).filter(
    (item) => !(item?.collectionName === "systemSettings" && item?.docId === "bootstrap"),
  );
  let pushedToFirestore = 0;
  for (let i = 0; i < toPush.length; i += 200) {
    const chunk = toPush.slice(i, i + 200);
    const fbBatch = fbWriteBatch(fbDb);
    let added = 0;
    for (const item of chunk) {
      if (!item?.collectionName || !item?.docId || !item?.data) continue;
      fbBatch.set(fbDoc(fbDb, item.collectionName, item.docId), toFirebaseValue(item.data));
      added += 1;
    }
    if (added > 0) {
      await fbBatch.commit();
      pushedToFirestore += added;
      const pct = Math.min(82, 58 + Math.round((pushedToFirestore / Math.max(1, toPush.length)) * 24));
      emitClientSyncProgress(
        {
          active: true,
          kind: "sync",
          phase: "firestore_push",
          stage: `Pushing records to Cloud Firestore (${pushedToFirestore}/${toPush.length})...`,
          percent: pct,
          processed: pushedToFirestore,
          total: toPush.length,
          targets: ["Cloud Firestore"],
        },
        onProgress,
      );
    }
  }

  emitClientSyncProgress(
    {
      active: true,
      kind: "sync",
      phase: "primary_sync",
      stage: "Completing PostgreSQL <-> SQLite sync...",
      percent: 90,
      processed: 90,
      total: 100,
      targets: ["PostgreSQL", "Local SQLite"],
    },
    onProgress,
  );

  statusCache = null;
  const sqlSyncRes = await apiFetch(
    "/api/admin/sync-databases",
    {
      method: "POST",
      body: JSON.stringify({}),
    },
    180000,
  );

  for (const colName of ALL_COLLECTIONS) {
    notifyCollectionSubscribers(colName);
  }

  emitClientSyncProgress(
    {
      active: false,
      kind: "sync",
      phase: "done",
      stage: "Sync complete 100%.",
      percent: 100,
      processed: 100,
      total: 100,
      targets: ["PostgreSQL", "Local SQLite", "Cloud Firestore"],
    },
    onProgress,
  );

  const fbMeta = getCurrentFirebaseConfig();
  return {
    ok: true,
    firestoreProjectId: fbMeta?.projectId || "",
    pulledFromFirestore: Number(mirrorRes?.upsertedToMirror ?? mirrorRes?.upserted ?? 0),
    pushedToFirestore,
    syncedToPrimary:
      Number(sqlSyncRes?.pushedOutboxOps || 0) +
      Number(sqlSyncRes?.pushedToPrimaryCount ?? sqlSyncRes?.seededEmptyPrimaryRecords ?? 0),
    status: sqlSyncRes?.status || (await fetchMirrorSyncStatus().catch(() => null)),
  };
}

export async function triggerDatabaseSync({ onProgress } = {}) {
  const sqlActive = await isSqlMode();
  if (!sqlActive && isFirebaseReady() && fbDb) {
    emitClientSyncProgress(
      {
        active: true,
        kind: "sync",
        phase: "outbox",
        stage: "Pushing SQLite changes to Cloud Firestore...",
        percent: 20,
        processed: 0,
        total: 100,
        targets: ["Cloud Firestore", "Local SQLite"],
      },
      onProgress,
    );
    const flushedOutbox = await flushFirebaseMirrorOutbox();
    const scan = await readAllFirestoreCollectionsDetailed();
    const mirrorRes = await apiFetch(
      "/api/mirror/replicate",
      {
        method: "POST",
        body: JSON.stringify({ snapshot: scan.collected }),
      },
      180000,
    );
    const toPush = Array.isArray(mirrorRes?.toPushToPrimary) ? mirrorRes.toPushToPrimary : [];
    let pushedToFirebase = 0;
    for (let i = 0; i < toPush.length; i += 200) {
      const chunk = toPush.slice(i, i + 200);
      const fbBatch = fbWriteBatch(fbDb);
      for (const item of chunk) {
        if (!item?.collectionName || !item?.docId || !item?.data) continue;
        fbBatch.set(fbDoc(fbDb, item.collectionName, item.docId), toFirebaseValue(item.data));
      }
      await fbBatch.commit();
      pushedToFirebase += chunk.length;
      emitClientSyncProgress(
        {
          active: true,
          kind: "sync",
          phase: "firestore_push",
          stage: `Pushing to Cloud Firestore (${pushedToFirebase}/${toPush.length})...`,
          percent: Math.min(95, 50 + Math.round((pushedToFirebase / Math.max(1, toPush.length)) * 45)),
          processed: pushedToFirebase,
          total: toPush.length,
          targets: ["Cloud Firestore"],
        },
        onProgress,
      );
    }
    const status = await fetchMirrorSyncStatus();
    emitClientSyncProgress(
      {
        active: false,
        kind: "sync",
        phase: "done",
        stage: "Sync complete.",
        percent: 100,
        processed: 100,
        total: 100,
        targets: ["Cloud Firestore", "Local SQLite"],
      },
      onProgress,
    );
    return {
      ok: true,
      provider: "firebase",
      failoverActive: false,
      pushedOutboxOps: flushedOutbox,
      seededEmptyPrimaryRecords: pushedToFirebase,
      pushedToPrimaryCount: pushedToFirebase,
      pulledUpserts: Number(mirrorRes?.upsertedToMirror ?? mirrorRes?.upserted ?? 0),
      pulledDeletes: 0,
      status,
    };
  }
  statusCache = null;
  emitClientSyncProgress(
    {
      active: true,
      kind: "sync",
      phase: "sql_sync",
      stage: "Synchronizing PostgreSQL <-> Local SQLite...",
      percent: 25,
      processed: 0,
      total: 100,
      targets: ["PostgreSQL", "Local SQLite"],
    },
    onProgress,
  );
  const sqlSyncRes = await apiFetch(
    "/api/admin/sync-databases",
    {
      method: "POST",
      body: JSON.stringify({}),
    },
    180000,
  );
  if (sqlSyncRes?.ok && isFirebaseReady() && fbDb && auth?.currentUser) {
    const fsSync = await syncSqlWithFirestorePartner({ interactiveSignIn: false, onProgress }).catch(() => null);
    if (fsSync?.ok) {
      return {
        ...sqlSyncRes,
        firestoreSynced: true,
        pulledFromFirestore: fsSync.pulledFromFirestore,
        pushedToFirestore: fsSync.pushedToFirestore,
        status: fsSync.status || sqlSyncRes.status,
      };
    }
  }
  emitClientSyncProgress(
    {
      active: false,
      kind: "sync",
      phase: "done",
      stage: "Sync complete.",
      percent: 100,
      processed: 100,
      total: 100,
      targets: ["PostgreSQL", "Local SQLite"],
    },
    onProgress,
  );
  return sqlSyncRes;
}

export async function downloadSqliteBackupFile() {
  const res = await fetchWithAuth("/api/admin/download-sqlite-backup", { method: "GET" }, 60000);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Failed to download SQLite backup (${res.status}).`);
  }
  return res.blob();
}

export async function generateExternalMigrationSql(payload) {
  return apiFetch("/api/admin/generate-migration-sql", {
    method: "POST",
    body: JSON.stringify(payload || {}),
  });
}

export async function fetchNeonSchemaInfo(provider) {
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : "";
  return apiFetch(`/api/admin/neon-schema${qs}`, { method: "GET" });
}

export async function initializeNeonTables() {
  statusCache = null;
  return apiFetch("/api/admin/neon-init", { method: "POST", body: JSON.stringify({}) }, 120000);
}

export async function migrateAllFirebaseToNeon() {
  assertFirebaseDbReady();
  const collections = {};
  await Promise.all(
    ALL_COLLECTIONS.map(async (colName) => {
      try {
        const snap = await fbGetDocs(fbCollection(fbDb, colName));
        collections[colName] = snap.docs.map((item) => ({
          id: item.id,
          ...toNeonPayload(item.data()),
        }));
      } catch {
        collections[colName] = [];
      }
    }),
  );
  return apiFetch(
    "/api/admin/migrate-from-firebase",
    {
      method: "POST",
      body: JSON.stringify({ collections }),
    },
    180000,
  );
}

export async function restoreBackupCollections({ collections, mode = "merge", replaceCollections = [] }) {
  const sqlActive = await isSqlMode();
  const status = await getNeonStatus();

  if (sqlActive) {
    const normalized = {};
    for (const [colName, rows] of Object.entries(collections || {})) {
      if (!ALL_COLLECTIONS.includes(colName) || !Array.isArray(rows)) continue;
      normalized[colName] = rows.map((row) => {
        const copy = { ...toNeonPayload(row) };
        if (row?.id !== undefined && row?.id !== null) copy.id = String(row.id);
        return copy;
      });
    }
    const res = await apiFetch(
      "/api/admin/restore-backup",
      {
        method: "POST",
        body: JSON.stringify({
          collections: normalized,
          mode,
          replaceCollections,
        }),
      },
      180000,
    );
    for (const colName of Object.keys(normalized)) {
      notifyCollectionSubscribers(colName);
    }
    return { provider: res.provider || status.provider || "neon", restoredCounts: res.restoredCounts || {} };
  }

  assertFirebaseDbReady();
  const currentUid = getActiveAuthUser()?.uid || "";
  const restoredCounts = {};

  for (const [colName, rows] of Object.entries(collections || {})) {
    if (!ALL_COLLECTIONS.includes(colName) || !Array.isArray(rows)) continue;
    const incomingIds = new Set();
    const validRows = [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const docId = String(row.id || "").trim() || makeDocId();
      incomingIds.add(docId);
      const payload = { ...row };
      delete payload.id;
      if (colName === "users" && !payload.uid) {
        payload.uid = docId;
      }
      if (colName === "accessTokens" && !payload.code) {
        payload.code = docId;
      }
      validRows.push({ docId, payload });
    }

    if (mode === "replace" && replaceCollections.includes(colName)) {
      const existingSnap = await fbGetDocs(fbCollection(fbDb, colName));
      const staleIds = existingSnap.docs
        .map((d) => d.id)
        .filter((id) => !incomingIds.has(id) && !(colName === "users" && id === currentUid));
      for (let i = 0; i < staleIds.length; i += 400) {
        const delBatch = fbWriteBatch(fbDb);
        staleIds.slice(i, i + 400).forEach((staleId) => {
          delBatch.delete(fbDoc(fbDb, colName, staleId));
        });
        await delBatch.commit();
      }
    }

    for (let i = 0; i < validRows.length; i += 400) {
      const batch = fbWriteBatch(fbDb);
      validRows.slice(i, i + 400).forEach(({ docId, payload }) => {
        batch.set(fbDoc(fbDb, colName, docId), toFirebaseValue(payload));
      });
      await batch.commit();
    }
    restoredCounts[colName] = validRows.length;
  }

  return { provider: "firebase", restoredCounts };
}

export async function syncExistingFirebaseUserToNeon(uid) {
  if (!(await isSqlMode()) || !uid || !isFirebaseReady() || !fbDb) return false;
  try {
    const [fbUserSnap, fbBootSnap] = await Promise.all([
      fbGetDoc(fbDoc(fbDb, "users", uid)),
      fbGetDoc(fbDoc(fbDb, "systemSettings", "bootstrap")).catch(() => null),
    ]);
    if (!fbUserSnap.exists()) return false;
    const res = await apiFetch("/api/auth/sync-firebase-profile", {
      method: "POST",
      body: JSON.stringify({
        profile: toNeonPayload(fbUserSnap.data()),
        bootstrap: fbBootSnap?.exists?.() ? toNeonPayload(fbBootSnap.data()) : null,
      }),
    });
    return Boolean(res?.synced);
  } catch {
    return false;
  }
}

export async function fetchGitUpdateStatus({ fetchRemote = true } = {}) {
  return apiFetch(
    `/api/admin/git-update/status?fetch=${fetchRemote ? "1" : "0"}`,
    { method: "GET" },
    35000,
  );
}

export async function saveGitUpdateConfig({ repoUrl, branch = "" }) {
  const endWrite = beginTrackedDbWrite();
  try {
    return await apiFetch(
      "/api/admin/git-update/config",
      {
        method: "POST",
        body: JSON.stringify({ repoUrl, branch }),
      },
      60000,
    );
  } finally {
    endWrite();
  }
}

export async function pullGitSystemUpdates() {
  const endWrite = beginTrackedDbWrite();
  try {
    return await apiFetch(
      "/api/admin/git-update/pull",
      { method: "POST", body: JSON.stringify({}) },
      240000,
    );
  } finally {
    endWrite();
  }
}

export async function deleteUserAccountApi(userId) {
  const cleanId = String(userId || "").trim();
  if (!cleanId) {
    throw new Error("Target user ID is required.");
  }
  const endWrite = beginTrackedDbWrite();
  try {
    const res = await apiFetch(
      "/api/admin/delete-user",
      {
        method: "POST",
        body: JSON.stringify({ userId: cleanId }),
      },
      30000,
    );
    if (res?.mode === "firebase_client") {
      assertFirebaseDbReady();
      await fbDeleteDoc(fbDoc(fbDb, "users", cleanId));
    }
    clearDbClientCaches("users");
    notifyCollectionSubscribers("users");
    return res;
  } finally {
    endWrite();
  }
}

export async function fetchBulkSmsConfig() {
  return apiFetch("/api/admin/bulksms/config", { method: "GET" }, 20000);
}

export async function saveBulkSmsConfig(payload) {
  const endWrite = beginTrackedDbWrite();
  try {
    return await apiFetch(
      "/api/admin/bulksms/config",
      {
        method: "POST",
        body: JSON.stringify(payload || {}),
      },
      30000,
    );
  } finally {
    endWrite();
  }
}

export async function sendBulkSmsMessages(payload) {
  const endWrite = beginTrackedDbWrite();
  try {
    return await apiFetch(
      "/api/admin/bulksms/send",
      {
        method: "POST",
        body: JSON.stringify(payload || {}),
      },
      120000,
    );
  } finally {
    endWrite();
  }
}
