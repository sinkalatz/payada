import React, { useEffect, useMemo, useState } from "react";
import { browserLocalPersistence, setPersistence } from "firebase/auth";
import {
  Timestamp,
  addDoc,
  clearDbClientCaches,
  collection,
  db,
  doc,
  fetchWithAuth,
  getActiveAuthUser,
  getActiveSessionId,
  getDoc,
  getDocs,
  hydrateDbValue,
  onSnapshot,
  onUnifiedAuthStateChanged,
  prefetchQueryBatch,
  query,
  serializeDbValue,
  serverTimestamp,
  setDoc,
  syncExistingFirebaseUserToNeon,
  unifiedSignOut,
  updateDoc,
  where,
  writeBatch,
} from "../services/dbClient";
import { auth } from "../services/firebase";
import { triggerBlobDownload } from "../services/backup";
import { clearLastAuthenticatedRoute, markLastRouteEndedBySession, resetManualSignOutLock } from "../router";

export const money = new Intl.NumberFormat("en-TZ", {
  style: "currency",
  currency: "TZS",
  maximumFractionDigits: 0,
});
export const collectionCache = new Map();

export const TOKEN_WINDOW_MS = 5 * 60 * 1000;
export const IDLE_LOGOUT_MS = 15 * 60 * 1000;
export const DEFAULT_SESSION_POLICY = {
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

function clampPolicyInt(raw, fallback, min, max) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeSessionPolicy(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const legacyWarningSec = src.warningSeconds !== undefined ? Number(src.warningSeconds) : undefined;
  const derivedCountdown =
    legacyWarningSec !== undefined && Number.isFinite(legacyWarningSec)
      ? (legacyWarningSec <= 0 ? 0 : Math.max(1, Math.min(60, Math.round(legacyWarningSec / 60))))
      : DEFAULT_SESSION_POLICY.countdownMinutes;
  const countdownMinutes = clampPolicyInt(src.countdownMinutes, derivedCountdown, 0, 60);
  return {
    idleTimeoutMinutes: clampPolicyInt(src.idleTimeoutMinutes, DEFAULT_SESSION_POLICY.idleTimeoutMinutes, 1, 480),
    countdownMinutes,
    lockTimeoutMinutes: clampPolicyInt(src.lockTimeoutMinutes, DEFAULT_SESSION_POLICY.lockTimeoutMinutes, 0, 120),
    sleepLockGraceSeconds: clampPolicyInt(src.sleepLockGraceSeconds, DEFAULT_SESSION_POLICY.sleepLockGraceSeconds, 10, 600),
    warningSeconds: clampPolicyInt(src.warningSeconds, countdownMinutes * 60, 0, 3600),
    maxSessionHours: clampPolicyInt(src.maxSessionHours, DEFAULT_SESSION_POLICY.maxSessionHours, 1, 168),
    singleDeviceOnly: src.singleDeviceOnly === undefined ? DEFAULT_SESSION_POLICY.singleDeviceOnly : Boolean(src.singleDeviceOnly),
    restoreLastPageOnTimeout:
      src.restoreLastPageOnTimeout === undefined ? DEFAULT_SESSION_POLICY.restoreLastPageOnTimeout : Boolean(src.restoreLastPageOnTimeout),
    requireReauthOnBrowserClose:
      src.requireReauthOnBrowserClose === undefined ? DEFAULT_SESSION_POLICY.requireReauthOnBrowserClose : Boolean(src.requireReauthOnBrowserClose),
    logoutOnSleepDetect:
      src.logoutOnSleepDetect === undefined ? DEFAULT_SESSION_POLICY.logoutOnSleepDetect : Boolean(src.logoutOnSleepDetect),
    sessionRevokedBeforeMs: clampPolicyInt(src.sessionRevokedBeforeMs, 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

export const SESSION_STORAGE_KEY = "schoolFeesActiveSessionId";
export const SESSION_UID_STORAGE_KEY = "sfm_session_uid_v1";
export const SESSION_STARTED_AT_KEY = "sfm_session_started_at_v1";
export const ACTIVE_MODULE_STORAGE_KEY = "schoolFeesActiveModule";
export const BOOTSTRAP_SETTINGS_ID = "bootstrap";
export const DEFAULT_WHATSAPP_TEMPLATE = "Hello, your login token for {school} is {token}. It expires in {minutes} minutes.";
export const DEFAULT_BULK_SMS_TEMPLATE =
  "Hello Parent/Guardian of {student_name}, your child owes school fees for {fee_breakdown}. Total balance across all fees is {total_amount}. For further information, please visit the school for a solution.";
export const currentYear = new Date().getFullYear();
export const todayDate = () => new Date().toISOString().slice(0, 10);
export const streams = ["A", "B", "C", "D", "E"];
export const roleLabels = {
  staff: "Staff",
  accountant: "Accountant",
  head_of_school: "Head of School",
  school_admin: "School admin",
  super_admin: "Super admin",
};
export const schoolRoleOptions = ["staff", "accountant", "head_of_school"];
export const superRoleOptions = [...schoolRoleOptions, "school_admin", "super_admin"];
export const studentTemplateBaseHeaders = ["Full name", "Sex", "Prem", "Guardian name", "Phone", "CLASS", "stream"];
export const studentTemplateBaseExample = ["Bless Mayemba", "Male", "0", "Mayemba", "", "II", "A"];
export const monthOptions = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
let locationRequest = null;
let ipRequest = null;

export function makeSessionId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function getLocalSessionId(expectedUid = "") {
  try {
    const cleanUid = String(expectedUid || "").trim();
    const sid = window.sessionStorage.getItem(SESSION_STORAGE_KEY) || window.localStorage.getItem(SESSION_STORAGE_KEY) || "";
    if (!sid) return "";
    if (cleanUid) {
      const storedUid = window.sessionStorage.getItem(SESSION_UID_STORAGE_KEY) || window.localStorage.getItem(SESSION_UID_STORAGE_KEY) || "";
      if (storedUid && storedUid !== cleanUid) {
        return "";
      }
    }
    return sid;
  } catch {
    return "";
  }
}

export function setLocalSessionId(sessionId, uid = "") {
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    window.localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    if (uid) {
      window.sessionStorage.setItem(SESSION_UID_STORAGE_KEY, String(uid));
      window.localStorage.setItem(SESSION_UID_STORAGE_KEY, String(uid));
    }
    if (!window.sessionStorage.getItem(SESSION_STARTED_AT_KEY)) {
      window.sessionStorage.setItem(SESSION_STARTED_AT_KEY, String(Date.now()));
    }
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

export function getLocalSessionStartedAt() {
  try {
    const raw = Number(window.sessionStorage.getItem(SESSION_STARTED_AT_KEY) || 0);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

export function setLocalSessionStartedAt(ms = Date.now()) {
  try {
    window.sessionStorage.setItem(SESSION_STARTED_AT_KEY, String(ms));
  } catch {
    // ignore storage errors
  }
}

export function clearLocalSessionId() {
  try {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    window.sessionStorage.removeItem(SESSION_UID_STORAGE_KEY);
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    window.localStorage.removeItem(SESSION_UID_STORAGE_KEY);
    window.sessionStorage.removeItem(SESSION_STARTED_AT_KEY);
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

export function getLocalActiveModule() {
  try {
    return window.localStorage.getItem(ACTIVE_MODULE_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setLocalActiveModule(moduleKey) {
  try {
    window.localStorage.setItem(ACTIVE_MODULE_STORAGE_KEY, moduleKey);
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

export function clearLocalActiveModule() {
  try {
    window.localStorage.removeItem(ACTIVE_MODULE_STORAGE_KEY);
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

export async function downloadDeployArchiveFile(target = "server") {
  const endpoint =
    target === "frontend"
      ? "/api/download/frontend-zip"
      : target === "backend"
        ? "/api/download/backend-zip"
        : "/api/download/deploy-zip";
  const filename =
    target === "frontend"
      ? "school-fees-frontend.zip"
      : target === "backend"
        ? "school-fees-backend.zip"
        : "school-fees-server.zip";

  const response = await fetchWithAuth(endpoint);
  if (!response.ok) {
    let errText = `HTTP ${response.status}`;
    try {
      const json = await response.json();
      if (json?.error) errText = json.error;
    } catch {
      // Ignore JSON parse fallback
    }
    throw new Error(errText);
  }
  const blob = await response.blob();
  triggerBlobDownload(blob, filename);
  return { filename, sizeBytes: blob.size };
}

export async function downloadDeploySystemZipFile() {
  return downloadDeployArchiveFile("server");
}

export function canAccessPayrollModule(profile) {
  return ["super_admin", "school_admin", "accountant", "head_of_school"].includes(profile?.role);
}

export function canAccessModule(moduleKey, profile) {
  if (moduleKey === "fees") return profile?.status === "approved";
  if (moduleKey === "payroll") return canAccessPayrollModule(profile);
  return false;
}

export function yearOptions(schoolExtraYears = []) {
  const latestAcademicYear = currentAcademicYear();
  const maxAllowedYear = latestAcademicYear + 1;
  const automaticYears = Array.from({ length: Math.max(latestAcademicYear - 2024 + 1, 1) }, (_, index) => 2024 + index);
  const manualYears = (schoolExtraYears || [])
    .map(Number)
    .filter((year) => Number.isFinite(year) && year <= maxAllowedYear);
  return [...new Set([...automaticYears, ...manualYears])].sort((a, b) => a - b);
}

export function currentAcademicYear() {
  const today = new Date();
  return Math.max(2024, today.getFullYear());
}

export function academicRolloverTarget(now = new Date()) {
  const calendarYear = now.getFullYear();
  const isWindowOpen = now.getMonth() >= 10 && now.getDate() >= 1;
  return {
    isWindowOpen,
    fromYear: calendarYear,
    toYear: calendarYear + 1,
  };
}

export function tokenDeadline() {
  return Timestamp.fromDate(new Date(Date.now() + TOKEN_WINDOW_MS));
}

export function parseTimestampMs(value) {
  if (!value) return 0;
  if (typeof value?.toMillis === "function") {
    const ms = value.toMillis();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value?.ms === "number" && Number.isFinite(value.ms)) {
    return value.ms;
  }
  if (typeof value?.seconds === "number" && Number.isFinite(value.seconds)) {
    return value.seconds * 1000;
  }
  if (typeof value?.iso === "string" && value.iso) {
    const parsed = Date.parse(value.iso);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function formatCountdown(milliseconds) {
  const remaining = Math.max(milliseconds, 0);
  const minutes = String(Math.floor(remaining / 60000)).padStart(2, "0");
  const seconds = String(Math.floor((remaining % 60000) / 1000)).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export function makeAccessToken() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  }
  return Array.from({ length: 8 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}

export function capitalizeEach(value) {
  return String(value || "").replace(/\S+/g, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

export function normalizeWhatsAppNumber(phone, countryCode = "255") {
  const trimmedCountryCode = String(countryCode || "255").replace(/\D/g, "") || "255";
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `${trimmedCountryCode}${digits.slice(1)}`;
  if (digits && digits.length <= 9 && !digits.startsWith(trimmedCountryCode)) digits = `${trimmedCountryCode}${digits}`;
  return digits;
}

export function buildTokenMessage(template, { token, schoolName }) {
  return String(template || DEFAULT_WHATSAPP_TEMPLATE)
    .replaceAll("{token}", token)
    .replaceAll("{school}", schoolName || "your school")
    .replaceAll("{minutes}", String(TOKEN_WINDOW_MS / 60000));
}

export function buildWhatsAppUrl(phone, message, countryCode) {
  const number = normalizeWhatsAppNumber(phone, countryCode);
  if (!number) return "";
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

export function validateLogoFile(file) {
  if (!file) return "";
  if (!file.type?.startsWith("image/")) return "Logo must be an image file.";
  if (file.size > 2 * 1024 * 1024) return "Logo must be less than 2MB.";
  return "";
}

export function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Logo image could not be read."));
      image.src = reader.result;
    };
    reader.onerror = () => reject(new Error("Logo file could not be read."));
    reader.readAsDataURL(file);
  });
}

export async function logoFileToDataUrl(file) {
  const error = validateLogoFile(file);
  if (error) throw new Error(error);
  const image = await fileToImage(file);
  const maxSize = 360;
  const ratio = Math.min(maxSize / image.width, maxSize / image.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/webp", 0.82);
  if (dataUrl.length > 700000) {
    throw new Error("Logo is still too large after compression. Please use a smaller logo.");
  }
  return dataUrl;
}

export async function logoFileToPngDataUrl(file) {
  const error = validateLogoFile(file);
  if (error) throw new Error(error);
  const image = await fileToImage(file);
  const maxSize = 160;
  const ratio = Math.min(maxSize / image.width, maxSize / image.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/png");
  if (dataUrl.length > 300000) {
    throw new Error("Logo is still too large after compression. Please use a smaller logo.");
  }
  return dataUrl;
}

export function roleLabel(role) {
  return roleLabels[role] || role || "Staff";
}

export function friendlyUploadError(error) {
  const message = error?.message || "";
  if (error?.code === "permission-denied" || message.includes("Missing or insufficient permissions")) {
    return "You do not have permission to save this logo. Make sure your account is approved and authorized to edit this school.";
  }
  return message || "Logo save failed.";
}

export function friendlyPdfLayoutError(error) {
  const message = error?.message || "";
  if (error?.code === "permission-denied" || message.includes("Missing or insufficient permissions")) {
    return "You do not have permission to save this PDF layout. Make sure you are signed in as an approved Super Admin.";
  }
  return message || "PDF layout save failed.";
}

export function getDeviceInfo() {
  if (typeof navigator === "undefined") return {};
  return {
    userAgent: navigator.userAgent || "",
    platform: navigator.platform || "",
    language: navigator.language || "",
    screen: typeof window === "undefined" ? "" : `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
  };
}

export function getLocationInfo() {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  if (!locationRequest) {
    locationRequest = new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        }),
        () => resolve(null),
        { enableHighAccuracy: false, maximumAge: 10 * 60 * 1000, timeout: 5000 },
      );
    });
  }
  return locationRequest;
}

export function getIpInfo() {
  if (typeof fetch === "undefined") return Promise.resolve(null);
  if (!ipRequest) {
    ipRequest = fetch("https://api.ipify.org?format=json", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => data?.ip || null)
      .catch(() => null);
  }
  return ipRequest;
}

export async function recordActivity({ action, actor, schoolId = null, entity = "", entityId = "", details = {} }) {
  if (!actor?.uid) return;
  try {
    const [location, ipAddress] = await Promise.all([getLocationInfo(), getIpInfo()]);
    await addDoc(collection(db, "activityLogs"), {
      action,
      actorUid: actor.uid,
      actorEmail: actor.email || "",
      actorName: actor.name || actor.displayName || "",
      actorRole: actor.role || "",
      schoolId: schoolId || actor.schoolId || null,
      entity,
      entityId,
      details,
      device: getDeviceInfo(),
      location,
      ipAddress: ipAddress || "",
      clientTime: new Date().toISOString(),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn("Activity log failed", error);
  }
}

export async function startUserSession(user, targetDocId = "", existingProfile = null) {
  const uid = String(user?.uid || targetDocId || "").trim();
  const existingSid = String(getActiveSessionId(uid) || getLocalSessionId(uid) || "").trim();
  const profileSid = String(existingProfile?.activeSessionId || "").trim();
  if (existingSid && (!profileSid || profileSid === existingSid)) {
    setLocalSessionId(existingSid, uid);
    return existingSid;
  }
  const sessionId = user?.isCustomSession && existingSid ? existingSid : makeSessionId();
  setLocalSessionId(sessionId, uid);
  const docId = String(targetDocId || user?.uid || "").trim();
  if (!docId) return sessionId;
  if (profileSid !== sessionId) {
    await updateDoc(doc(db, "users", docId), {
      activeSessionId: sessionId,
      activeSessionStartedAt: serverTimestamp(),
      lastSeenAt: serverTimestamp(),
    });
  }
  return sessionId;
}

export function isGoogleUser(user) {
  return user?.providerData?.some((provider) => provider.providerId === "google.com");
}

export function normalizeClientProfile(rawData, fallbackDocId = "") {
  if (!rawData || typeof rawData !== "object") return rawData;
  const rawRole = String(rawData.role || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const normalizedRole =
    rawRole === "superadmin" || rawRole === "root_admin" ? "super_admin"
    : rawRole === "schooladmin" ? "school_admin"
    : rawRole === "headofschool" || rawRole === "headmaster" || rawRole === "principal" ? "head_of_school"
    : rawRole === "bursar" ? "accountant"
    : rawRole === "teacher" || rawRole === "user" ? "staff"
    : rawRole || rawData.role;
  const rawStatus = String(rawData.status || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const normalizedStatus =
    rawStatus === "approved" || rawStatus === "active" || rawStatus === "verified" || rawStatus === "enabled"
      ? "approved"
      : rawStatus === "pending" ? "pending_token"
      : rawStatus || rawData.status;
  return {
    ...rawData,
    docId: String(rawData.docId || fallbackDocId || rawData.uid || "").trim(),
    uid: String(rawData.uid || fallbackDocId || "").trim(),
    role: normalizedRole,
    status: normalizedStatus,
    schoolId: rawData.schoolId === "" ? null : rawData.schoolId ?? null,
  };
}

export async function createInitialSuperAdminIfAllowed(user, userRef) {
  const bootstrapRef = doc(db, "systemSettings", BOOTSTRAP_SETTINGS_ID);
  const bootstrapSnap = await getDoc(bootstrapRef);
  if (bootstrapSnap.exists()) return false;
  if (!isGoogleUser(user)) {
    throw new Error("Initial Super Admin must be set using Google sign-in.");
  }
  const batch = writeBatch(db);
  batch.set(userRef, {
    uid: user.uid,
    name: user.displayName || user.email?.split("@")[0] || "Super Admin",
    username: user.email?.split("@")[0] || "superadmin",
    email: String(user.email || "").toLowerCase(),
    photoURL: user.photoURL || "",
    role: "super_admin",
    status: "approved",
    schoolId: null,
    selectedYear: currentYear,
    bootstrappedSuperAdmin: true,
    createdAt: serverTimestamp(),
    approvedAt: serverTimestamp(),
    lastLoginAt: serverTimestamp(),
  });
  batch.set(bootstrapRef, {
    installed: true,
    firstSuperAdminUid: user.uid,
    firstSuperAdminEmail: String(user.email || "").toLowerCase(),
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  return true;
}

let activeLogoutPromise = null;

export async function logoutUser(reason = "manual", profileDocId = "", options = {}) {
  if (activeLogoutPromise) return activeLogoutPromise;

  activeLogoutPromise = (async () => {
    const isManual = reason === "manual";
    if (isManual || options.restoreLastPage === false) {
      clearLastAuthenticatedRoute();
    } else {
      markLastRouteEndedBySession(reason, options.returnPath || "");
    }

    const user = getActiveAuthUser();
    const sessionId = getLocalSessionId();
    const docId = String(profileDocId || user?.uid || "").trim();
    const isCustom = Boolean(user?.isCustomSession);

    try {
      // In Firebase-only mode, attempt a quick non-blocking profile session clear before Firebase signOut drops auth credentials.
      if (user && !isCustom && sessionId && docId) {
        await Promise.race([
          updateDoc(doc(db, "users", docId), {
            activeSessionId: "",
            activeSessionEndedAt: serverTimestamp(),
            activeSessionEndReason: reason,
          }).catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
    } catch (error) {
      console.warn("Session cleanup failed", error);
    } finally {
      clearWarmQueryStorage();
      clearAllSharedSubscriptions();
      collectionCache.clear();
      clearLocalSessionId();
      clearLocalActiveModule();
      await unifiedSignOut(reason);
      activeLogoutPromise = null;
    }
  })();

  return activeLogoutPromise;
}

export function useAuthProfile() {
  const [state, setState] = useState({ loading: true, user: null, profile: null, error: "" });

  useEffect(() => {
    let profileUnsubscribe = null;
    let authEventSeq = 0;
    let cancelled = false;
    let activeAuthKey = "";
    if (auth) {
      setPersistence(auth, browserLocalPersistence).catch((error) => console.error("Auth persistence failed", error));
    }
    const authUnsubscribe = onUnifiedAuthStateChanged(async (user) => {
      const nextAuthKey = user
        ? `${user.uid}:${user.isCustomSession ? "custom" : "fb"}:${getActiveSessionId(user.uid) || ""}`
        : "";
      if (user && nextAuthKey && nextAuthKey === activeAuthKey && profileUnsubscribe) {
        return;
      }

      const mySeq = ++authEventSeq;
      try {
        if (profileUnsubscribe) {
          profileUnsubscribe();
          profileUnsubscribe = null;
        }
        if (!user || (activeAuthKey && !activeAuthKey.startsWith(`${user.uid}:`))) {
          clearAllSharedSubscriptions();
          collectionCache.clear();
        }

        if (!user) {
          activeAuthKey = "";
          clearWarmQueryStorage();
          if (!cancelled && mySeq === authEventSeq) {
            setState({ loading: false, user: null, profile: null, error: "" });
          }
          return;
        }

        activeAuthKey = nextAuthKey;
        resetManualSignOutLock();
        if (!getLocalSessionStartedAt()) {
          setLocalSessionStartedAt(Date.now());
        }

        // Immediately display the workspace Splash loader instead of leaving the login UI idle.
        setState((prev) => ({
          loading: prev.user?.uid === user.uid && Boolean(prev.profile) ? false : true,
          user,
          profile: prev.user?.uid === user.uid ? prev.profile : null,
          error: "",
        }));

        const userRef = doc(db, "users", user.uid);
        let snap = await Promise.race([
          getDoc(userRef),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Account profile request timed out. Please check your connection and retry.")), 15000),
          ),
        ]);
        if (cancelled || mySeq !== authEventSeq) return;

        if (!snap.exists() && !user.isCustomSession) {
          const synced = await Promise.race([
            syncExistingFirebaseUserToNeon(user.uid).catch(() => false),
            new Promise((resolve) => setTimeout(() => resolve(false), 8000)),
          ]);
          if (cancelled || mySeq !== authEventSeq) return;
          if (synced) {
            snap = await getDoc(userRef);
            if (cancelled || mySeq !== authEventSeq) return;
          }
        }

        const activeUserDocId = snap.exists() ? (snap.id || user.uid) : user.uid;
        const activeUserRef = doc(db, "users", activeUserDocId);

        if (!snap.exists()) {
          const bootstrapped = await createInitialSuperAdminIfAllowed(user, activeUserRef);
          if (cancelled || mySeq !== authEventSeq) return;
          const createdProfileFallback = normalizeClientProfile(
            bootstrapped
              ? {
                  uid: user.uid,
                  name: user.displayName || user.email?.split("@")[0] || "Super Admin",
                  username: user.email?.split("@")[0] || "superadmin",
                  email: String(user.email || "").toLowerCase(),
                  photoURL: user.photoURL || "",
                  role: "super_admin",
                  status: "approved",
                  schoolId: null,
                  selectedYear: currentYear,
                  bootstrappedSuperAdmin: true,
                }
              : {
                  uid: user.uid,
                  name: user.displayName || user.email?.split("@")[0] || "User",
                  username: user.email?.split("@")[0] || "",
                  email: String(user.email || "").toLowerCase(),
                  photoURL: user.photoURL || "",
                  role: "staff",
                  status: "pending_token",
                  schoolId: null,
                  selectedYear: currentYear,
                },
            activeUserDocId,
          );
          if (!bootstrapped) {
            await setDoc(activeUserRef, {
              uid: user.uid,
              name: createdProfileFallback.name,
              username: createdProfileFallback.username,
              email: createdProfileFallback.email,
              photoURL: createdProfileFallback.photoURL,
              role: "staff",
              status: "pending_token",
              schoolId: null,
              selectedYear: currentYear,
              tokenDeadlineAt: tokenDeadline(),
              createdAt: serverTimestamp(),
              lastLoginAt: serverTimestamp(),
            });
            if (cancelled || mySeq !== authEventSeq) return;
          }
          recordActivity({
            action: bootstrapped ? "auth.initial_super_admin_created" : "auth.account_created",
            actor: user,
            entity: "users",
            entityId: activeUserDocId,
            details: { email: user.email },
          });
          await startUserSession(user, activeUserDocId, null);
          if (cancelled || mySeq !== authEventSeq) return;
          setState({ loading: false, user, profile: createdProfileFallback, error: "" });
        } else {
          const profileData = normalizeClientProfile(snap.data(), activeUserDocId);
          const localSessionId = getActiveSessionId(user.uid) || getLocalSessionId(user.uid);
          if (profileData?.activeSessionId && localSessionId && profileData.activeSessionId !== localSessionId) {
            const policySnap = await getDoc(doc(db, "systemSettings", "sessionPolicy")).catch(() => null);
            if (cancelled || mySeq !== authEventSeq) return;
            const policy = normalizeSessionPolicy(policySnap?.exists?.() ? policySnap.data() : null);
            if (policy.singleDeviceOnly !== false) {
              if (policy.restoreLastPageOnTimeout !== false) {
                markLastRouteEndedBySession("session_revoked");
              } else {
                clearLastAuthenticatedRoute();
              }
              clearLocalSessionId();
              await unifiedSignOut("session_revoked");
              if (!cancelled && mySeq === authEventSeq) {
                activeAuthKey = "";
                setState({ loading: false, user: null, profile: null, error: "" });
              }
              return;
            }
          }

          if (profileData?.activeSessionStartedAt) {
            const startedMs = parseTimestampMs(profileData.activeSessionStartedAt);
            if (startedMs > 0) setLocalSessionStartedAt(startedMs);
          }

          // Open workspace immediately using the verified profile snapshot, then finish housekeeping in background.
          if (!cancelled && mySeq === authEventSeq) {
            setState({ loading: false, user, profile: profileData, error: "" });
          }

          const runPostLoginHousekeeping = async () => {
            if (cancelled || mySeq !== authEventSeq) return;
            const loginPatch = {};
            if (!user.isCustomSession) {
              loginPatch.lastLoginAt = serverTimestamp();
            }
            if (profileData.status === "pending_token" && !parseTimestampMs(profileData.tokenDeadlineAt)) {
              loginPatch.tokenDeadlineAt = tokenDeadline();
            }
            if (user.displayName && !profileData.name) {
              loginPatch.name = user.displayName;
            }
            if (user.photoURL && user.photoURL !== profileData.photoURL) {
              loginPatch.photoURL = user.photoURL;
            }
            if (Object.keys(loginPatch).length > 0) {
              await updateDoc(activeUserRef, loginPatch).catch(() => {});
            }
            if (cancelled || mySeq !== authEventSeq) return;
            if (profileData.role === "super_admin" && profileData.status === "approved") {
              const bootstrapRef = doc(db, "systemSettings", BOOTSTRAP_SETTINGS_ID);
              const bootstrapSnap = await getDoc(bootstrapRef).catch(() => null);
              if (cancelled || mySeq !== authEventSeq) return;
              if (bootstrapSnap && !bootstrapSnap.exists()) {
                await setDoc(bootstrapRef, {
                  installed: true,
                  firstSuperAdminUid: activeUserDocId,
                  firstSuperAdminEmail: String(user.email || profileData.email || "").toLowerCase(),
                  createdAt: serverTimestamp(),
                  migratedFromExistingSuperAdmin: true,
                }).catch(() => {});
              }
            }
            if (cancelled || mySeq !== authEventSeq) return;
            await startUserSession(user, activeUserDocId, profileData).catch(() => {});
            if (cancelled || mySeq !== authEventSeq) return;
            if (!user.isCustomSession) {
              recordActivity({
                action: "auth.sign_in",
                actor: { ...profileData, uid: activeUserDocId, email: user.email },
                schoolId: profileData.schoolId || null,
                entity: "users",
                entityId: activeUserDocId,
                details: { email: user.email },
              });
            }
          };

          if (user.isCustomSession) {
            void runPostLoginHousekeeping();
          } else {
            await runPostLoginHousekeeping();
          }
        }

        if (cancelled || mySeq !== authEventSeq) return;
        profileUnsubscribe = onSnapshot(
          activeUserRef,
          (fresh) => {
            if (cancelled || mySeq !== authEventSeq) return;
            const profileData = fresh.exists() ? normalizeClientProfile(fresh.data(), fresh.id || activeUserDocId) : null;
            const localSessionId = getActiveSessionId(user.uid) || getLocalSessionId(user.uid);
            const isAdminRevoked =
              profileData &&
              !profileData.activeSessionId &&
              profileData.activeSessionEndReason === "admin_revoked" &&
              parseTimestampMs(profileData.activeSessionEndedAt) >= getLocalSessionStartedAt() - 2000;
            const isMismatchedSession =
              profileData?.activeSessionId && localSessionId && profileData.activeSessionId !== localSessionId;

            if (isAdminRevoked || isMismatchedSession) {
              const endReason = isAdminRevoked ? "admin_revoked" : "session_revoked";
              markLastRouteEndedBySession(endReason);
              clearLocalSessionId();
              activeAuthKey = "";
              void unifiedSignOut(endReason);
              setState({ loading: false, user: null, profile: null, error: "" });
              return;
            }
            setState({ loading: false, user, profile: profileData, error: "" });
          },
          (error) => {
            if (cancelled || mySeq !== authEventSeq) return;
            console.error("Profile listener failed", error);
            setState((prev) => ({
              loading: false,
              user,
              profile: prev.profile || null,
              error: prev.profile ? "" : (error.message || "Failed to load profile."),
            }));
          },
        );
      } catch (error) {
        if (cancelled || mySeq !== authEventSeq) return;
        console.error("Auth profile load failed", error);
        activeAuthKey = "";
        setState({ loading: false, user: null, profile: null, error: error.message || "Failed to load account." });
        unifiedSignOut().catch(() => {});
      }
    });

    return () => {
      cancelled = true;
      authEventSeq += 1;
      if (profileUnsubscribe) profileUnsubscribe();
      authUnsubscribe();
    };
  }, []);

  return state;
}

const SUBSET_DERIVABLE_COLLECTIONS = new Set(["students", "classes", "payments", "feeTypes"]);
const WARM_STORAGE_PREFIX = "sfm_swr_v1:";
const WARM_STORAGE_MAX_CHARS = 180000;
const SHARED_SUB_GRACE_MS = 15000;
const sharedQueryEntries = new Map();
let lastWarmUid = "";

function makeQueryStoreKey(name, filters = []) {
  return JSON.stringify({ name, filters });
}

function getWarmUid() {
  return String(getActiveAuthUser()?.uid || "").trim();
}

function clearWarmQueryStorage() {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(WARM_STORAGE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
}

function readWarmQueryCache(queryKey) {
  const uid = getWarmUid();
  if (!uid || typeof window === "undefined" || !window.localStorage) return null;
  if (lastWarmUid && lastWarmUid !== uid) {
    clearWarmQueryStorage();
  }
  lastWarmUid = uid;
  try {
    const raw = window.localStorage.getItem(`${WARM_STORAGE_PREFIX}${uid}:${queryKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.rows)) return null;
    if (Date.now() - Number(parsed.at || 0) > 6 * 60 * 60 * 1000) return null;
    return parsed.rows.map((row) => hydrateDbValue(row));
  } catch {
    return null;
  }
}

function writeWarmQueryCache(queryKey, rows) {
  const uid = getWarmUid();
  if (!uid || typeof window === "undefined" || !window.localStorage) return;
  if (queryKey.includes('"activityLogs"')) return;
  lastWarmUid = uid;
  try {
    const encoded = JSON.stringify({
      at: Date.now(),
      rows: serializeDbValue(rows),
    });
    if (encoded.length > WARM_STORAGE_MAX_CHARS) return;
    window.localStorage.setItem(`${WARM_STORAGE_PREFIX}${uid}:${queryKey}`, encoded);
  } catch {
    // ignore quota errors
  }
}

function clearAllSharedSubscriptions() {
  for (const entry of sharedQueryEntries.values()) {
    if (entry.releaseTimer) {
      clearTimeout(entry.releaseTimer);
      entry.releaseTimer = null;
    }
    if (typeof entry.unsub === "function") {
      try {
        entry.unsub();
      } catch {
        // ignore
      }
    }
  }
  sharedQueryEntries.clear();
}

function extractSchoolYearScope(name, filters) {
  if (!SUBSET_DERIVABLE_COLLECTIONS.has(name)) return null;
  if (!Array.isArray(filters) || filters.length !== 2) return null;
  const [f0, f1] = filters;
  if (!Array.isArray(f0) || !Array.isArray(f1)) return null;
  if (f0[0] === "schoolId" && f0[1] === "==" && f1[0] === "year" && f1[1] === "==") {
    return { schoolId: f0[2], year: Number(f1[2]) };
  }
  if (f1[0] === "schoolId" && f1[1] === "==" && f0[0] === "year" && f0[1] === "==") {
    return { schoolId: f1[2], year: Number(f0[2]) };
  }
  return null;
}

function ensureSharedQueryEntry(name, filters) {
  const queryKey = makeQueryStoreKey(name, filters);
  let entry = sharedQueryEntries.get(queryKey);
  if (entry) {
    if (entry.releaseTimer) {
      clearTimeout(entry.releaseTimer);
      entry.releaseTimer = null;
    }
    return entry;
  }

  const warmRows = collectionCache.get(queryKey) || readWarmQueryCache(queryKey);
  entry = {
    queryKey,
    name,
    filters,
    rows: warmRows || [],
    loading: !warmRows,
    error: "",
    hasSnapshot: false,
    refCount: 0,
    listeners: new Set(),
    releaseTimer: null,
    unsub: null,
  };
  sharedQueryEntries.set(queryKey, entry);

  const parts = filters.map(([field, op, value]) => where(field, op, value));
  const q = query(collection(db, name), ...parts);
  entry.unsub = onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
      entry.rows = rows;
      entry.loading = false;
      entry.error = "";
      entry.hasSnapshot = true;
      collectionCache.set(queryKey, rows);
      writeWarmQueryCache(queryKey, rows);
      for (const listener of entry.listeners) {
        listener();
      }
    },
    (err) => {
      entry.error = err?.message || "Failed to load records.";
      entry.loading = false;
      for (const listener of entry.listeners) {
        listener();
      }
    },
  );

  return entry;
}

function retainSharedQueryEntry(entry, listener) {
  if (entry.releaseTimer) {
    clearTimeout(entry.releaseTimer);
    entry.releaseTimer = null;
  }
  entry.refCount += 1;
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
    entry.refCount = Math.max(0, entry.refCount - 1);
    if (entry.refCount === 0 && !entry.releaseTimer) {
      entry.releaseTimer = setTimeout(() => {
        if (entry.refCount === 0) {
          if (typeof entry.unsub === "function") {
            try {
              entry.unsub();
            } catch {
              // ignore
            }
          }
          sharedQueryEntries.delete(entry.queryKey);
        }
      }, SHARED_SUB_GRACE_MS);
    }
  };
}

export async function prefetchSchoolWorkspace(schoolId, year, isSuper = false) {
  if (!schoolId) return;
  const refs = [
    query(collection(db, "schools"), ...(isSuper ? [] : [where("__name__", "==", schoolId)])),
    query(collection(db, "students"), where("schoolId", "==", schoolId)),
    query(collection(db, "classes"), where("schoolId", "==", schoolId)),
    query(collection(db, "payments"), where("schoolId", "==", schoolId)),
    query(collection(db, "feeTypes"), where("schoolId", "==", schoolId)),
    query(collection(db, "bankAccounts"), where("schoolId", "==", schoolId)),
    ...(year
      ? [
          query(collection(db, "feeNames"), where("schoolId", "==", schoolId), where("year", "==", Number(year))),
          query(collection(db, "setupRegistrations"), where("schoolId", "==", schoolId)),
        ]
      : []),
  ];
  await prefetchQueryBatch(refs).catch(() => {});
}

export function useCollection(name, filters = [], sortField = "createdAt", enabled = true) {
  const queryKey = makeQueryStoreKey(name, filters);
  const subsetScope = useMemo(() => extractSchoolYearScope(name, filters), [queryKey]);

  const computeSnapshotState = () => {
    if (!enabled) {
      return { rows: [], loading: false, error: "" };
    }
    if (subsetScope && subsetScope.schoolId && subsetScope.schoolId !== "__none__") {
      const parentKey = makeQueryStoreKey(name, [["schoolId", "==", subsetScope.schoolId]]);
      const parentEntry = sharedQueryEntries.get(parentKey);
      if (parentEntry && (parentEntry.hasSnapshot || !parentEntry.loading || parentEntry.rows.length > 0)) {
        const filtered = parentEntry.rows.filter((item) => Number(item?.year) === subsetScope.year);
        return {
          rows: filtered,
          loading: parentEntry.loading && filtered.length === 0,
          error: parentEntry.error || "",
        };
      }
      const parentWarm = collectionCache.get(parentKey) || readWarmQueryCache(parentKey);
      if (parentWarm) {
        return {
          rows: parentWarm.filter((item) => Number(item?.year) === subsetScope.year),
          loading: false,
          error: "",
        };
      }
    }
    const existing = sharedQueryEntries.get(queryKey);
    if (existing) {
      return { rows: existing.rows, loading: existing.loading, error: existing.error };
    }
    const warm = collectionCache.get(queryKey) || readWarmQueryCache(queryKey);
    if (warm) {
      return { rows: warm, loading: false, error: "" };
    }
    return { rows: [], loading: true, error: "" };
  };

  const [rawState, setRawState] = useState(computeSnapshotState);

  useEffect(() => {
    if (!enabled) {
      setRawState({ rows: [], loading: false, error: "" });
      return undefined;
    }

    if (subsetScope && subsetScope.schoolId && subsetScope.schoolId !== "__none__") {
      const parentEntry = ensureSharedQueryEntry(name, [["schoolId", "==", subsetScope.schoolId]]);
      const syncFromParent = () => {
        const filtered = parentEntry.rows.filter((item) => Number(item?.year) === subsetScope.year);
        setRawState({
          rows: filtered,
          loading: parentEntry.loading && filtered.length === 0,
          error: parentEntry.error || "",
        });
      };
      syncFromParent();
      return retainSharedQueryEntry(parentEntry, syncFromParent);
    }

    const entry = ensureSharedQueryEntry(name, filters);
    const syncFromEntry = () => {
      setRawState({
        rows: entry.rows,
        loading: entry.loading,
        error: entry.error || "",
      });
    };
    syncFromEntry();
    return retainSharedQueryEntry(entry, syncFromEntry);
  }, [queryKey, enabled, name]);

  const items = useMemo(() => {
    if (!rawState.rows.length) return [];
    const copy = [...rawState.rows];
    copy.sort((a, b) => compareValues(a[sortField], b[sortField]));
    return copy;
  }, [rawState.rows, sortField]);

  return { items, loading: rawState.loading, error: rawState.error };
}

export function compareValues(a, b) {
  const first = a?.toMillis?.() ?? a ?? "";
  const second = b?.toMillis?.() ?? b ?? "";
  if (first < second) return -1;
  if (first > second) return 1;
  return 0;
}

export function dateInputValue(value) {
  const date = value?.toDate?.() || (value instanceof Date ? value : null);
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

export function dateFromValue(value) {
  if (!value) return null;
  const date = value?.toDate?.() || (value instanceof Date ? value : new Date(value));
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

export function formatDate(value) {
  const date = dateFromValue(value);
  if (!date) return "-";
  return date.toLocaleDateString("en-GB");
}

export function dateSearchTokens(value) {
  const date = dateFromValue(value);
  if (!date) return [];
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const monthName = date.toLocaleString("en-US", { month: "long" }).toLowerCase();
  const shortMonthName = date.toLocaleString("en-US", { month: "short" }).toLowerCase();
  return [
    `${year}-${month}-${day}`,
    `${day}/${month}/${year}`,
    `${month}/${year}`,
    `${year}-${month}`,
    `${monthName} ${year}`,
    `${shortMonthName} ${year}`,
  ];
}

export function compareDates(a, b) {
  const first = dateFromValue(a)?.getTime() ?? 0;
  const second = dateFromValue(b)?.getTime() ?? 0;
  return first - second;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function safeImageUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(raw)) {
    return raw;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    // Reject invalid/unsafe URL schemes
  }
  return "";
}

export function safeCssHexColor(value, fallback = "#e2e8f0") {
  const raw = String(value || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : fallback;
}

export function safeCssFontFamily(value) {
  const raw = String(value || "").trim();
  return fontOptions.includes(raw) ? raw : "Arial";
}

export function safeExcelCellValue(value) {
  if (typeof value !== "string") return value;
  const trimmedStart = value.replace(/^[\u0000-\u0020]+/, "");
  if (/^[=+\-@\t\r]/.test(trimmedStart)) {
    return `'${value}`;
  }
  return value;
}

export function safeExcelRows(rows) {
  return (rows || []).map((row) => (Array.isArray(row) ? row.map((cell) => safeExcelCellValue(cell)) : row));
}

export function feeBankInfo(fee) {
  const accountName = String(fee?.bankAccountName || "").trim();
  const bankLine = [fee?.bankName, fee?.bankAccountNo].filter(Boolean).join(" - ");
  return [accountName, bankLine].filter(Boolean).join("\n") || "-";
}

export function bankInfoHtml(bankInfo) {
  return String(bankInfo || "-").split("\n").map((line) => escapeHtml(line || "-")).join("<br>");
}

export const FEES_REPORT_LAYOUT_TYPE = "fees_report";
export const PAYMENTS_DOWNLOAD_EXCEL_LAYOUT_TYPE = "payments_download";
export const fontOptions = ["Arial", "Times New Roman", "Georgia", "Calibri", "Verdana", "Trebuchet MS"];
export const layoutTokens = [
  "school",
  "region",
  "district",
  "address",
  "email",
  "phone",
  "year",
  "term",
  "report",
  "student",
  "class",
  "stream",
  "students",
  "classes",
  "fee",
  "expected",
  "paid",
  "balance",
  "status",
  "date",
];
export const tokenHelpText = layoutTokens.map((token) => `{${token}}`).join(" ");

export function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(number, min), max);
}

export function defaultFeesReportLayout(school = {}) {
  return {
    schoolId: school.id || "",
    type: FEES_REPORT_LAYOUT_TYPE,
    fontFamily: "Arial",
    fontSize: 11,
    titleFontSize: 18,
    pageMargin: 8,
    contentPadding: 8,
    headerAlign: "left",
    logoSize: 76,
    accentColor: "#b7d8d5",
    borderColor: "#94a3b8",
    tableHeaderColor: "#eef8f7",
    headerText: "{region}\n{district}\n{school}",
    bodyNote: "",
    footerText: "",
    extraLogoDataUrl: "",
    watermarkLogoDataUrl: "",
    showSummary: true,
    showPayments: true,
    blocks: defaultFeesReportBlocks(school),
  };
}

export function defaultPaymentsExcelLayout(schoolId = "", year = currentYear) {
  return {
    schoolId,
    year: String(year),
    type: PAYMENTS_DOWNLOAD_EXCEL_LAYOUT_TYPE,
    headerRows: ["", "", "", "", ""],
    leftLogoDataUrl: "",
    rightLogoDataUrl: "",
    headerFontFamily: "Calibri",
    headerFontSize: 14,
    headerBold: true,
    headerItalic: false,
    headerUnderline: false,
    headerAlign: "center",
    tableFontFamily: "Calibri",
    tableFontSize: 11,
    tableBold: false,
    tableItalic: false,
    headerFillColor: "#eef8f7",
    borderColor: "#94a3b8",
    totalBold: true,
    moneyFormat: "#,##0",
  };
}

export function normalizePaymentsExcelLayout(saved = {}, schoolId = "", year = currentYear) {
  const defaults = defaultPaymentsExcelLayout(schoolId, year);
  const layout = { ...defaults, ...(saved || {}) };
  return {
    ...layout,
    schoolId: layout.schoolId || schoolId,
    year: String(layout.year || year),
    type: PAYMENTS_DOWNLOAD_EXCEL_LAYOUT_TYPE,
    headerRows: Array.from({ length: 5 }, (_, index) => String(layout.headerRows?.[index] ?? defaults.headerRows[index] ?? "")),
    leftLogoDataUrl: layout.leftLogoDataUrl || "",
    rightLogoDataUrl: layout.rightLogoDataUrl || "",
    headerFontFamily: fontOptions.includes(layout.headerFontFamily || layout.fontFamily) ? (layout.headerFontFamily || layout.fontFamily) : defaults.headerFontFamily,
    headerFontSize: clampNumber(layout.headerFontSize || layout.fontSize, 8, 28, defaults.headerFontSize),
    headerBold: layout.headerBold !== false,
    headerItalic: Boolean(layout.headerItalic),
    headerUnderline: Boolean(layout.headerUnderline),
    headerAlign: ["left", "center", "right"].includes(layout.headerAlign) ? layout.headerAlign : defaults.headerAlign,
    tableFontFamily: fontOptions.includes(layout.tableFontFamily || layout.fontFamily) ? (layout.tableFontFamily || layout.fontFamily) : defaults.tableFontFamily,
    tableFontSize: clampNumber(layout.tableFontSize || layout.fontSize, 8, 16, defaults.tableFontSize),
    tableBold: Boolean(layout.tableBold),
    tableItalic: Boolean(layout.tableItalic),
    headerFillColor: layout.headerFillColor || defaults.headerFillColor,
    borderColor: layout.borderColor || defaults.borderColor,
    totalBold: layout.totalBold !== false,
    moneyFormat: layout.moneyFormat || defaults.moneyFormat,
  };
}

export function defaultFeesReportBlocks(school = {}) {
  return {
    schoolLogo: { type: "logo", x: 500, y: 32, size: 76, hidden: !school.logoURL },
    systemLogo: { type: "logo", x: 34, y: 32, size: 76, hidden: true, dataUrl: "" },
    watermarkLogo: { type: "watermark", x: 98, y: 210, size: 400, hidden: true, dataUrl: "", opacity: 0.1 },
    header: { type: "text", x: 126, y: 32, w: 340, text: "{region}\n{district}\n{school}", bold: true, size: 13, align: "center" },
    title: { type: "text", x: 98, y: 104, w: 400, text: "{student} - {class} {stream}", bold: true, size: 18, align: "center" },
    meta: { type: "text", x: 98, y: 138, w: 400, text: "Collection report by student - {year} {term}\nPhone: {phone}", bold: false, size: 11, align: "center" },
    bodyNote: { type: "text", x: 42, y: 184, w: 510, text: "", bold: false, size: 11, align: "left", hidden: true },
    summary: { type: "summary", x: 42, y: 220, w: 510, hidden: false },
    payments: { type: "payments", x: 42, y: 334, w: 510, hidden: false },
    footer: { type: "text", x: 42, y: 760, w: 510, text: "", bold: false, size: 10, align: "center", hidden: true },
  };
}

export function normalizePdfBlock(saved, defaults, type) {
  const block = { ...defaults, ...(saved || {}) };
  const isLogoBlock = type === "logo" || type === "watermark";
  const normalized = {
    ...block,
    type,
    x: clampNumber(block.x, 0, 560, defaults.x || 0),
    y: clampNumber(block.y, 0, 810, defaults.y || 0),
    w: isLogoBlock ? undefined : clampNumber(block.w, 90, 560, defaults.w || 260),
    size: clampNumber(block.size, isLogoBlock ? 28 : 8, type === "watermark" ? 700 : type === "logo" ? 140 : 30, defaults.size || 12),
    hidden: Boolean(block.hidden),
  };
  if (type === "text") {
    normalized.text = block.text ?? defaults.text ?? "";
    normalized.bold = Boolean(block.bold);
    normalized.align = ["left", "center", "right"].includes(block.align) ? block.align : defaults.align || "left";
  }
  if (isLogoBlock) {
    normalized.dataUrl = block.dataUrl || "";
    delete normalized.w;
  }
  if (type === "watermark") {
    normalized.opacity = clampNumber(block.opacity, 0.03, 0.35, defaults.opacity || 0.1);
  }
  return normalized;
}

export function normalizeFeesReportBlocks(saved = {}, school = {}) {
  const defaults = defaultFeesReportBlocks(school);
  return {
    schoolLogo: normalizePdfBlock(saved.schoolLogo, defaults.schoolLogo, "logo"),
    systemLogo: normalizePdfBlock(saved.systemLogo, defaults.systemLogo, "logo"),
    watermarkLogo: normalizePdfBlock(saved.watermarkLogo, defaults.watermarkLogo, "watermark"),
    header: normalizePdfBlock(saved.header, defaults.header, "text"),
    title: normalizePdfBlock(saved.title, defaults.title, "text"),
    meta: normalizePdfBlock(saved.meta, defaults.meta, "text"),
    bodyNote: normalizePdfBlock(saved.bodyNote, defaults.bodyNote, "text"),
    summary: normalizePdfBlock(saved.summary, defaults.summary, "summary"),
    payments: normalizePdfBlock(saved.payments, defaults.payments, "payments"),
    footer: normalizePdfBlock(saved.footer, defaults.footer, "text"),
  };
}

export function normalizeFeesReportLayout(saved = {}, school = {}) {
  const defaults = defaultFeesReportLayout(school);
  const layout = { ...defaults, ...(saved || {}) };
  const migratedBlocks = {
    ...(layout.blocks || {}),
    schoolLogo: layout.blocks?.schoolLogo || {
      ...defaults.blocks.schoolLogo,
      hidden: layout.schoolLogoPosition ? layout.schoolLogoPosition === "hidden" : defaults.blocks.schoolLogo.hidden,
      x: layout.schoolLogoPosition === "left" ? 34 : layout.schoolLogoPosition === "center" ? 260 : defaults.blocks.schoolLogo.x,
      size: layout.logoSize || defaults.logoSize,
    },
    systemLogo: layout.blocks?.systemLogo || {
      ...defaults.blocks.systemLogo,
      hidden: layout.extraLogoPosition ? layout.extraLogoPosition === "hidden" : !layout.extraLogoDataUrl,
      x: layout.extraLogoPosition === "left" ? 34 : layout.extraLogoPosition === "center" ? 260 : defaults.blocks.systemLogo.x,
      size: layout.logoSize || defaults.logoSize,
      dataUrl: layout.extraLogoDataUrl || "",
    },
    watermarkLogo: layout.blocks?.watermarkLogo || {
      ...defaults.blocks.watermarkLogo,
      dataUrl: layout.watermarkLogoDataUrl || "",
      hidden: !layout.watermarkLogoDataUrl,
    },
    header: layout.blocks?.header || { ...defaults.blocks.header, text: layout.headerText ?? defaults.headerText, align: layout.headerAlign || defaults.headerAlign },
    title: layout.blocks?.title || { ...defaults.blocks.title, size: layout.titleFontSize || defaults.titleFontSize },
    bodyNote: layout.blocks?.bodyNote || { ...defaults.blocks.bodyNote, text: layout.bodyNote || "", hidden: !layout.bodyNote },
    footer: layout.blocks?.footer || { ...defaults.blocks.footer, text: layout.footerText || "", hidden: !layout.footerText },
    summary: layout.blocks?.summary || { ...defaults.blocks.summary, hidden: layout.showSummary === false },
    payments: layout.blocks?.payments || { ...defaults.blocks.payments, hidden: layout.showPayments === false },
  };
  return {
    ...layout,
    fontFamily: fontOptions.includes(layout.fontFamily) ? layout.fontFamily : defaults.fontFamily,
    fontSize: clampNumber(layout.fontSize, 8, 16, defaults.fontSize),
    titleFontSize: clampNumber(layout.titleFontSize, 12, 28, defaults.titleFontSize),
    pageMargin: clampNumber(layout.pageMargin, 4, 24, defaults.pageMargin),
    contentPadding: clampNumber(layout.contentPadding, 4, 20, defaults.contentPadding),
    logoSize: clampNumber(layout.logoSize, 32, 130, defaults.logoSize),
    headerAlign: ["left", "center", "right"].includes(layout.headerAlign) ? layout.headerAlign : defaults.headerAlign,
    accentColor: layout.accentColor || defaults.accentColor,
    borderColor: layout.borderColor || defaults.borderColor,
    tableHeaderColor: layout.tableHeaderColor || defaults.tableHeaderColor,
    headerText: layout.headerText ?? defaults.headerText,
    bodyNote: layout.bodyNote ?? "",
    footerText: layout.footerText ?? "",
    extraLogoDataUrl: layout.extraLogoDataUrl || "",
    watermarkLogoDataUrl: layout.watermarkLogoDataUrl || "",
    showSummary: layout.showSummary !== false,
    showPayments: layout.showPayments !== false,
    blocks: normalizeFeesReportBlocks(migratedBlocks, school),
  };
}

export function feesReportTokens(reportPreview, year) {
  return {
    school: reportPreview?.schoolName || "School",
    region: reportPreview?.schoolRegion || "",
    district: reportPreview?.schoolDistrict || "",
    address: reportPreview?.schoolAddress || "",
    email: reportPreview?.schoolEmail || "",
    student: reportPreview?.name || "",
    class: reportPreview?.className || "",
    stream: reportPreview?.stream || "",
    phone: reportPreview?.studentPhone || reportPreview?.schoolPhone || "",
    year: String(year || ""),
    term: reportPreview?.termLabel || "",
    report: reportPreview?.reportLabel || "",
    students: reportPreview?.studentsCount ?? "",
    classes: reportPreview?.classesCount ?? "",
    fee: reportPreview?.feeLabel || "All fees",
    expected: reportPreview ? money.format(reportPreview.expected) : "",
    paid: reportPreview ? money.format(reportPreview.paid) : "",
    balance: reportPreview ? money.format(Math.abs(Number(reportPreview.balance || 0))) : "",
    status: reportPreview?.status || "",
    date: reportPreview?.dateLabel || new Date().toLocaleDateString("en-GB"),
  };
}

export function applyFeesReportTokens(text, reportPreview, year) {
  const tokens = feesReportTokens(reportPreview, year);
  return String(text || "").replace(/\{([a-z]+)\}/gi, (match, key) => tokens[key.toLowerCase()] ?? match);
}

export function htmlLines(text, reportPreview, year, fallback = "") {
  const value = applyFeesReportTokens(text, reportPreview, year).trim() || fallback;
  return escapeHtml(value)
    .split(/\n+/)
    .map((line) => `<span>${line}</span>`)
    .join("");
}

export function lineArray(text, reportPreview, year, fallback = "") {
  const value = applyFeesReportTokens(text, reportPreview, year).trim() || fallback;
  return value.split(/\n+/).filter(Boolean);
}

export function useDocument(name, id, enabled = true) {
  const [item, setItem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled || !id) {
      setItem(null);
      setLoading(false);
      setError("");
      return undefined;
    }

    setLoading(true);
    return onSnapshot(
      doc(db, name, id),
      (snap) => {
        setItem(snap.exists() ? { id: snap.id, ...snap.data() } : null);
        setLoading(false);
        setError("");
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      },
    );
  }, [enabled, id, name]);

  return { item, loading, error };
}

export function classOrderValue(item) {
  const explicitIndex = Number(item?.classIndex);
  if (Number.isFinite(explicitIndex)) return explicitIndex;
  const codeIndex = String(item?.classCode || "").match(/class(\d+)/i);
  if (codeIndex) return Number(codeIndex[1]);
  const numeric = Number(item?.numeric ?? item?.classNumeric);
  return Number.isFinite(numeric) ? numeric : Number.MAX_SAFE_INTEGER;
}

export function classDisplayId(item) {
  if (!item) return "-";
  const order = classOrderValue(item);
  return item.classCode || (order !== Number.MAX_SAFE_INTEGER ? `class${order}` : item.id || "-");
}

export function classOptionLabel(item) {
  if (!item) return "-";
  return `${classDisplayId(item)} - ${item.name || ""}`;
}

export function cellText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(cellText).join(" ");
  if (React.isValidElement(value)) return cellText(value.props.children);
  return "";
}

export function compareTableCells(a, b) {
  const first = cellText(a).trim();
  const second = cellText(b).trim();
  const firstNumber = Number(first.replace(/[^0-9.-]/g, ""));
  const secondNumber = Number(second.replace(/[^0-9.-]/g, ""));
  if (first && second && Number.isFinite(firstNumber) && Number.isFinite(secondNumber)) {
    return firstNumber - secondNumber;
  }
  return first.localeCompare(second, undefined, { numeric: true, sensitivity: "base" });
}

export function studentDisplayName(students, studentId, fallback = "-") {
  return students.find((student) => student.id === studentId)?.fullName || fallback;
}

export function feeTypeDisplayName(feeTypes, feeTypeId, fallback = "-") {
  return feeTypes.find((fee) => fee.id === feeTypeId)?.name || fallback;
}

export function isTransportFee(fee) {
  return /transport|usafiri/i.test(fee?.name || "");
}

export const ROUTE_ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
export const ROUTE_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

export function numberToRouteWord(num) {
  const n = Math.max(Math.floor(Number(num) || 1), 1);
  if (n < 20) return ROUTE_ONES[n];
  if (n < 100) {
    const ten = Math.floor(n / 10);
    const rem = n % 10;
    return rem ? `${ROUTE_TENS[ten]}-${ROUTE_ONES[rem]}` : ROUTE_TENS[ten];
  }
  return String(n);
}

export function routeNumberLabel(index) {
  return `Route ${numberToRouteWord(index)}`;
}

export function schoolRoutesForYear(school, year) {
  const raw = school?.routesByYear?.[String(year)];
  if (!Array.isArray(raw)) return [];
  return [...raw]
    .filter((item) => item && item.id)
    .sort((a, b) => Number(a.routeIndex || 0) - Number(b.routeIndex || 0) || String(a.name || "").localeCompare(String(b.name || "")));
}

export function nextRouteNumberMeta(routes = []) {
  const maxIndex = routes.reduce((max, item) => {
    const val = Number(item?.routeIndex);
    return Number.isFinite(val) && val > max ? val : max;
  }, 0);
  const routeIndex = maxIndex + 1;
  return { routeIndex, routeCode: routeNumberLabel(routeIndex) };
}

export function feeRequiresRoute(fee, feeNameById = null) {
  if (!fee) return false;
  if (fee.assignRoutes) return true;
  if (feeNameById && fee.feeNameId) {
    return Boolean(feeNameById.get(fee.feeNameId)?.assignRoutes);
  }
  return false;
}

export function feeIsOptional(fee, feeNameById = null) {
  if (!fee) return false;
  if (fee.isOptional !== undefined) return Boolean(fee.isOptional);
  if (feeNameById && fee.feeNameId) {
    return Boolean(feeNameById.get(fee.feeNameId)?.isOptional);
  }
  return false;
}

export function feeHasExplicitRequirement(fee, feeNameById = null) {
  if (!fee) return false;
  if (fee.isOptional !== undefined) return true;
  if (feeNameById && fee.feeNameId) {
    return feeNameById.get(fee.feeNameId)?.isOptional !== undefined;
  }
  return false;
}

export function studentFeeSuspension(student, feeTypeId) {
  if (!student || !feeTypeId) return null;
  const entry = student?.suspendedFees?.[feeTypeId];
  if (!entry || typeof entry !== "object") return null;
  const reason = String(entry.reason || "").trim();
  if (!reason) return null;
  return { ...entry, reason };
}

export function resolveStudentRoute(student, targetRoutes = [], sourceRoutes = []) {
  if (!student) return null;
  const sourceRoute = student.routeId ? sourceRoutes.find((item) => item.id === student.routeId) : null;
  const routeName = sourceRoute?.name || student.routeName || "";
  const routeCode = sourceRoute?.routeCode || student.routeCode || "";
  if (student.routeId) {
    const byId = targetRoutes.find((item) => item.id === student.routeId);
    if (byId) return byId;
    const byCopiedId = targetRoutes.find((item) => item.copiedFromRouteId && item.copiedFromRouteId === student.routeId);
    if (byCopiedId) return byCopiedId;
  }
  const nameKey = normalizeCsvKey(routeName);
  if (nameKey) {
    const byName = targetRoutes.find((item) => normalizeCsvKey(item.name) === nameKey);
    if (byName) return byName;
  }
  if (!nameKey && routeCode) {
    const byCode = targetRoutes.find((item) => item.routeCode === routeCode);
    if (byCode) return byCode;
  }
  return null;
}

export async function commitFirestoreWrites(operations = []) {
  if (!operations.length) return;
  for (let index = 0; index < operations.length; index += 400) {
    const batch = writeBatch(db);
    operations.slice(index, index + 400).forEach((applyOp) => applyOp(batch));
    await batch.commit();
  }
}

export async function copySchoolSetupBetweenYears({
  schoolId,
  fromYear,
  toYear,
  profile,
  includeFees = true,
  includePayroll = true,
}) {
  const sourceYear = Number(fromYear);
  const targetYear = Number(toYear);
  if (!schoolId || !Number.isFinite(sourceYear) || !Number.isFinite(targetYear)) {
    throw new Error("Invalid school or year selected for setup transfer.");
  }
  if (!includeFees && !includePayroll) {
    throw new Error("Select at least one setup module to copy.");
  }

  const emptyDocs = { docs: [] };
  const [
    schoolSnap,
    sourceClassesSnap,
    targetClassesSnap,
    sourceFeeNamesSnap,
    targetFeeNamesSnap,
    allBankAccountsSnap,
    sourceFeeTypesSnap,
    targetFeeTypesSnap,
    payrollSettingsSnap,
    payrollContributionsSnap,
    payrollLoansSnap,
  ] = await Promise.all([
    includeFees ? getDoc(doc(db, "schools", schoolId)) : Promise.resolve(null),
    includeFees ? getDocs(query(collection(db, "classes"), where("schoolId", "==", schoolId), where("year", "==", sourceYear))) : Promise.resolve(emptyDocs),
    includeFees ? getDocs(query(collection(db, "classes"), where("schoolId", "==", schoolId), where("year", "==", targetYear))) : Promise.resolve(emptyDocs),
    includeFees ? getDocs(query(collection(db, "feeNames"), where("schoolId", "==", schoolId), where("year", "==", sourceYear))) : Promise.resolve(emptyDocs),
    includeFees ? getDocs(query(collection(db, "feeNames"), where("schoolId", "==", schoolId), where("year", "==", targetYear))) : Promise.resolve(emptyDocs),
    includeFees ? getDocs(query(collection(db, "bankAccounts"), where("schoolId", "==", schoolId))) : Promise.resolve(emptyDocs),
    includeFees ? getDocs(query(collection(db, "feeTypes"), where("schoolId", "==", schoolId), where("year", "==", sourceYear))) : Promise.resolve(emptyDocs),
    includeFees ? getDocs(query(collection(db, "feeTypes"), where("schoolId", "==", schoolId), where("year", "==", targetYear))) : Promise.resolve(emptyDocs),
    includePayroll ? getDocs(query(collection(db, "payrollSettings"), where("schoolId", "==", schoolId))) : Promise.resolve(emptyDocs),
    includePayroll ? getDocs(query(collection(db, "payrollContributions"), where("schoolId", "==", schoolId))) : Promise.resolve(emptyDocs),
    includePayroll ? getDocs(query(collection(db, "payrollLoans"), where("schoolId", "==", schoolId))) : Promise.resolve(emptyDocs),
  ]);

  const schoolData = schoolSnap && schoolSnap.exists() ? { id: schoolSnap.id, ...schoolSnap.data() } : null;
  const sourceClasses = sourceClassesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
  const targetClasses = targetClassesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
  const sourceFeeNames = sourceFeeNamesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
  const targetFeeNames = targetFeeNamesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
  const allBankAccounts = allBankAccountsSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
  const sourceFeeTypes = sourceFeeTypesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
  const targetFeeTypes = targetFeeTypesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));

  const nextClassByName = new Map(targetClasses.map((item) => [String(item.name || "").trim().toLowerCase(), item]));
  const nextFeeNameByName = new Map(targetFeeNames.map((item) => [String(item.name || "").trim().toLowerCase(), item]));
  const nextFeeTypeKeys = new Set(targetFeeTypes.map((item) => `${item.feeNameId}|${item.classId}`));
  const classById = new Map(sourceClasses.map((item) => [item.id, item]));
  const bankAccountById = new Map(allBankAccounts.map((item) => [item.id, item]));

  const feeNameIdMap = new Map();
  const classIdMap = new Map();
  const bankAccountIdMap = new Map();
  const nextBankAccountById = new Map();
  const nextBankAccountByFeeNameId = new Map();
  const setupOps = [];

  let copiedFeeNames = 0;
  let copiedClasses = 0;
  let copiedBankAccounts = 0;
  let copiedFeeTypes = 0;

  sourceFeeNames.forEach((item) => {
    const key = String(item.name || "").trim().toLowerCase();
    const existing = nextFeeNameByName.get(key);
    if (existing) {
      feeNameIdMap.set(item.id, existing.id);
      return;
    }
    const ref = doc(collection(db, "feeNames"));
    feeNameIdMap.set(item.id, ref.id);
    nextFeeNameByName.set(key, { ...item, id: ref.id });
    setupOps.push((batch) => {
      batch.set(ref, {
        name: item.name || "",
        amount: Number(item.amount || 0),
        assignRoutes: Boolean(item.assignRoutes),
        isOptional: Boolean(item.isOptional),
        periodCount: item.periodCount || item.paymentPeriods?.length || 1,
        paymentPeriods: item.paymentPeriods || [],
        schoolId,
        year: targetYear,
        academicYear: targetYear,
        copiedFromYear: sourceYear,
        copiedFromId: item.id,
        createdAt: serverTimestamp(),
      });
    });
    copiedFeeNames += 1;
  });

  sourceClasses.forEach((item) => {
    const key = String(item.name || "").trim().toLowerCase();
    const existing = nextClassByName.get(key);
    if (existing) {
      classIdMap.set(item.id, existing.id);
      return;
    }
    const ref = doc(collection(db, "classes"));
    classIdMap.set(item.id, ref.id);
    nextClassByName.set(key, { ...item, id: ref.id });
    setupOps.push((batch) => {
      batch.set(ref, {
        name: item.name || "",
        classCode: item.classCode || classDisplayId(item),
        classIndex: item.classIndex ?? classOrderValue(item),
        schoolId,
        year: targetYear,
        academicYear: targetYear,
        copiedFromYear: sourceYear,
        copiedFromId: item.id,
        createdAt: serverTimestamp(),
      });
    });
    copiedClasses += 1;
  });

  const existingTargetAccountsByFeeName = new Map();
  allBankAccounts.forEach((account) => {
    if (!account.feeNameId) return;
    if (!existingTargetAccountsByFeeName.has(account.feeNameId)) {
      existingTargetAccountsByFeeName.set(account.feeNameId, []);
    }
    existingTargetAccountsByFeeName.get(account.feeNameId).push(account);
  });

  sourceFeeNames.forEach((item) => {
    const nextFeeNameId = feeNameIdMap.get(item.id);
    if (!nextFeeNameId) return;
    const existingNextAccounts = existingTargetAccountsByFeeName.get(nextFeeNameId) || [];
    const existingSignatureMap = new Map(
      existingNextAccounts.map((acc) => [`${normalizeCsvKey(acc.bankName)}|${String(acc.accountNo || "").trim()}`, acc]),
    );
    if (existingNextAccounts[0]) {
      nextBankAccountByFeeNameId.set(nextFeeNameId, existingNextAccounts[0]);
      nextBankAccountById.set(existingNextAccounts[0].id, existingNextAccounts[0]);
    }
    const sourceAccounts = allBankAccounts.filter((account) => account.feeNameId === item.id);
    const fallbackFeeTypeAccount = !sourceAccounts.length
      ? sourceFeeTypes.find((feeType) => feeType.feeNameId === item.id && (feeType.bankAccountNo || feeType.bankAccountName || feeType.bankName))
      : null;
    const candidates = sourceAccounts.length
      ? sourceAccounts
      : fallbackFeeTypeAccount
      ? [{
        id: fallbackFeeTypeAccount.bankAccountId || fallbackFeeTypeAccount.id || "",
        accountNo: fallbackFeeTypeAccount.bankAccountNo || "",
        accountName: fallbackFeeTypeAccount.bankAccountName || "",
        bankName: fallbackFeeTypeAccount.bankName || "",
      }]
      : [];

    candidates.forEach((srcAccount) => {
      const signature = `${normalizeCsvKey(srcAccount.bankName)}|${String(srcAccount.accountNo || "").trim()}`;
      const matchedExisting = existingSignatureMap.get(signature);
      if (matchedExisting) {
        if (srcAccount.id) bankAccountIdMap.set(srcAccount.id, matchedExisting.id);
        nextBankAccountById.set(matchedExisting.id, matchedExisting);
        if (!nextBankAccountByFeeNameId.has(nextFeeNameId)) nextBankAccountByFeeNameId.set(nextFeeNameId, matchedExisting);
        return;
      }
      const ref = doc(collection(db, "bankAccounts"));
      const createdAccount = {
        id: ref.id,
        accountNo: srcAccount.accountNo || "",
        accountName: srcAccount.accountName || "",
        bankName: srcAccount.bankName || "",
        feeNameId: nextFeeNameId,
        feeName: item.name || "",
      };
      if (srcAccount.id) bankAccountIdMap.set(srcAccount.id, ref.id);
      existingSignatureMap.set(signature, createdAccount);
      nextBankAccountById.set(ref.id, createdAccount);
      if (!nextBankAccountByFeeNameId.has(nextFeeNameId)) {
        nextBankAccountByFeeNameId.set(nextFeeNameId, createdAccount);
      }
      setupOps.push((batch) => {
        batch.set(ref, {
          accountNo: createdAccount.accountNo,
          accountName: createdAccount.accountName,
          bankName: createdAccount.bankName,
          feeNameId: nextFeeNameId,
          feeName: item.name || "",
          schoolId,
          year: targetYear,
          academicYear: targetYear,
          copiedFromYear: sourceYear,
          copiedFromId: srcAccount.id || "",
          createdBy: profile.uid,
          createdAt: serverTimestamp(),
        });
      });
      copiedBankAccounts += 1;
    });
  });

  sourceFeeTypes.forEach((item) => {
    const nextFeeNameId = feeNameIdMap.get(item.feeNameId);
    const nextClassId = classIdMap.get(item.classId);
    if (!nextFeeNameId || !nextClassId || nextFeeTypeKeys.has(`${nextFeeNameId}|${nextClassId}`)) return;
    const mappedBankId = item.bankAccountId ? bankAccountIdMap.get(item.bankAccountId) : "";
    const resolvedAccount = (mappedBankId && nextBankAccountById.get(mappedBankId))
      || nextBankAccountByFeeNameId.get(nextFeeNameId)
      || (item.bankAccountId ? bankAccountById.get(item.bankAccountId) : null)
      || null;
    const classItem = classById.get(item.classId);
    const ref = doc(collection(db, "feeTypes"));
    nextFeeTypeKeys.add(`${nextFeeNameId}|${nextClassId}`);
    setupOps.push((batch) => {
      batch.set(ref, {
        feeNameId: nextFeeNameId,
        name: item.name || "",
        assignRoutes: Boolean(item.assignRoutes),
        isOptional: Boolean(item.isOptional),
        classId: nextClassId,
        className: item.className || classItem?.name || "",
        classCode: item.classCode || classItem?.classCode || "",
        classIndex: item.classIndex ?? classItem?.classIndex ?? "",
        amount: Number(item.amount || 0),
        schoolId,
        bankAccountId: resolvedAccount?.id || mappedBankId || item.bankAccountId || "",
        bankAccountName: resolvedAccount?.accountName || item.bankAccountName || "",
        bankAccountNo: resolvedAccount?.accountNo || item.bankAccountNo || "",
        bankName: resolvedAccount?.bankName || item.bankName || "",
        year: targetYear,
        academicYear: targetYear,
        copiedFromYear: sourceYear,
        copiedFromId: item.id,
        createdAt: serverTimestamp(),
      });
    });
    copiedFeeTypes += 1;
  });

  let copiedPayrollSettings = 0;
  let copiedPayrollContributions = 0;
  let copiedPayrollLoans = 0;

  if (includePayroll) {
    const allSettings = payrollSettingsSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
    const sourceSettings = allSettings.filter((item) => Number(item.year) === sourceYear && item.itemType !== "print_layout");
    const targetSettings = allSettings.filter((item) => Number(item.year) === targetYear);
    const existingSettingKeys = new Set(
      targetSettings.map((item) => `${item.itemType}::${String(item.acronym || item.name || "").trim().toLowerCase()}`),
    );
    sourceSettings.forEach((item) => {
      const key = `${item.itemType}::${String(item.acronym || item.name || "").trim().toLowerCase()}`;
      if (existingSettingKeys.has(key)) return;
      existingSettingKeys.add(key);
      const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = item;
      const ref = doc(collection(db, "payrollSettings"));
      setupOps.push((batch) => {
        batch.set(ref, {
          ...rest,
          name: String(rest.name || ""),
          amount: Number(rest.amount || 0),
          schoolId,
          year: targetYear,
          copiedFromYear: sourceYear,
          copiedFromId: item.id,
          createdAt: serverTimestamp(),
          createdBy: profile.uid,
        });
      });
      copiedPayrollSettings += 1;
    });

    const allContribs = payrollContributionsSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
    const sourceContribs = allContribs.filter((item) => Number(item.year) === sourceYear);
    const targetContribs = allContribs.filter((item) => Number(item.year) === targetYear);
    const existingContribKeys = new Set(
      targetContribs.map((item) => `${item.employeeId}::${String(item.acronym || item.name || "").trim().toLowerCase()}`),
    );
    sourceContribs.forEach((item) => {
      const key = `${item.employeeId}::${String(item.acronym || item.name || "").trim().toLowerCase()}`;
      if (existingContribKeys.has(key)) return;
      existingContribKeys.add(key);
      const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = item;
      const ref = doc(collection(db, "payrollContributions"));
      setupOps.push((batch) => {
        batch.set(ref, {
          ...rest,
          employeeId: String(rest.employeeId || ""),
          name: String(rest.name || ""),
          schoolId,
          year: targetYear,
          copiedFromYear: sourceYear,
          copiedFromId: item.id,
          createdAt: serverTimestamp(),
          createdBy: profile.uid,
        });
      });
      copiedPayrollContributions += 1;
    });

    const allLoans = payrollLoansSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
    const sourceLoans = allLoans.filter(
      (item) => Number(item.year) === sourceYear && item.status !== "closed" && Number(item.principal || 0) > Number(item.paidAmount || 0),
    );
    const targetLoans = allLoans.filter((item) => Number(item.year) === targetYear);
    const existingLoanKeys = new Set(
      targetLoans.map((item) => `${item.employeeId}::${String(item.lender || "").trim().toLowerCase()}`),
    );
    sourceLoans.forEach((loan) => {
      const key = `${loan.employeeId}::${String(loan.lender || "").trim().toLowerCase()}`;
      if (existingLoanKeys.has(key)) return;
      existingLoanKeys.add(key);
      const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = loan;
      const ref = doc(collection(db, "payrollLoans"));
      setupOps.push((batch) => {
        batch.set(ref, {
          ...rest,
          employeeId: String(rest.employeeId || ""),
          principal: Number(rest.principal || 0),
          schoolId,
          year: targetYear,
          copiedFromYear: sourceYear,
          copiedFromId: loan.id,
          createdAt: serverTimestamp(),
          createdBy: profile.uid,
        });
      });
      copiedPayrollLoans += 1;
    });
  }

  await commitFirestoreWrites(setupOps);

  const currentRoutes = includeFees ? schoolRoutesForYear(schoolData, sourceYear) : [];
  let copiedRoutes = 0;
  if (includeFees && currentRoutes.length > 0 && schoolData) {
    const nextRoutesByYear = { ...(schoolData.routesByYear || {}) };
    const existingNextRoutes = Array.isArray(nextRoutesByYear[String(targetYear)]) ? nextRoutesByYear[String(targetYear)] : [];
    const existingRouteNames = new Set(existingNextRoutes.map((r) => normalizeCsvKey(r.name)));
    const existingCopiedIds = new Set(existingNextRoutes.map((r) => r.copiedFromRouteId).filter(Boolean));
    let nextIndex = nextRouteNumberMeta(existingNextRoutes).routeIndex;
    const addedRoutes = [];
    currentRoutes.forEach((route) => {
      if (existingRouteNames.has(normalizeCsvKey(route.name)) || existingCopiedIds.has(route.id)) return;
      addedRoutes.push({
        id: makeSessionId(),
        routeIndex: nextIndex,
        routeCode: routeNumberLabel(nextIndex),
        name: route.name,
        year: targetYear,
        copiedFromYear: sourceYear,
        copiedFromRouteId: route.id,
        createdAt: Date.now(),
      });
      existingRouteNames.add(normalizeCsvKey(route.name));
      existingCopiedIds.add(route.id);
      nextIndex += 1;
    });
    copiedRoutes = addedRoutes.length;
    if (addedRoutes.length > 0) {
      nextRoutesByYear[String(targetYear)] = [...existingNextRoutes, ...addedRoutes];
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (["super_admin", "school_admin"].includes(profile?.role)) {
    const registrationId = `${schoolId}_${sourceYear}_${targetYear}`.replace(/[^A-Za-z0-9_-]/g, "_");
    const regPatch = {
      schoolId,
      fromYear: sourceYear,
      toYear: targetYear,
      academicYear: targetYear,
      registeredBy: profile.uid,
      updatedAt: serverTimestamp(),
    };
    if (includeFees) {
      regPatch.status = "registered";
      regPatch.feesRegistered = true;
      regPatch.copiedFeeNames = copiedFeeNames;
      regPatch.copiedClasses = copiedClasses;
      regPatch.copiedBankAccounts = copiedBankAccounts;
      regPatch.copiedFeeTypes = copiedFeeTypes;
      regPatch.copiedRoutes = copiedRoutes;
      regPatch.registeredAt = serverTimestamp();
    }
    if (includePayroll) {
      regPatch.payrollRegistered = true;
      regPatch.copiedPayrollSettings = copiedPayrollSettings;
      regPatch.copiedPayrollContributions = copiedPayrollContributions;
      regPatch.copiedPayrollLoans = copiedPayrollLoans;
      regPatch.payrollRegisteredAt = serverTimestamp();
    }
    await setDoc(doc(db, "setupRegistrations", registrationId), regPatch, { merge: true });
  }

  recordActivity({
    action: "setup.copied_to_next_year",
    actor: profile,
    schoolId,
    entity: "setup",
    details: {
      fromYear: sourceYear,
      toYear: targetYear,
      copiedFeeNames,
      copiedClasses,
      copiedBankAccounts,
      copiedFeeTypes,
      copiedRoutes,
      copiedPayrollSettings,
      copiedPayrollContributions,
      copiedPayrollLoans,
    },
  });

  return {
    copiedFeeNames,
    copiedClasses,
    copiedBankAccounts,
    copiedFeeTypes,
    copiedRoutes,
    copiedPayrollSettings,
    copiedPayrollContributions,
    copiedPayrollLoans,
    totalCopied:
      copiedFeeNames
      + copiedClasses
      + copiedBankAccounts
      + copiedFeeTypes
      + copiedRoutes
      + copiedPayrollSettings
      + copiedPayrollContributions
      + copiedPayrollLoans,
  };
}

export function classNameForId(classes, classId) {
  return String(classes.find((item) => item.id === classId)?.name || "").trim().toLowerCase();
}

export function sameClassByIdOrName(classId, otherClassId, classes = []) {
  if (!classId || !otherClassId) return false;
  if (classId === otherClassId) return true;
  const className = classNameForId(classes, classId);
  return Boolean(className && className === classNameForId(classes, otherClassId));
}

export function feeAmountForStudent(fee, student) {
  const customAmount = student?.customFeeAmounts?.[fee.id];
  if (customAmount !== undefined && customAmount !== "") {
    return Number(customAmount || 0);
  }
  if (isTransportFee(fee) && student?.transportAmount !== undefined && student.transportAmount !== "") {
    return Number(student.transportAmount || 0);
  }
  return Number(fee.amount || 0);
}

export function allFeeTypesForStudent(feeTypes, student, classes = []) {
  if (!student) return [];
  return feeTypes
    .filter((fee) => sameClassByIdOrName(fee.classId, student.classId, classes))
    .map((fee) => ({ ...fee, amount: feeAmountForStudent(fee, student) }));
}

export function feeTypesForStudent(feeTypes, student, classes = []) {
  const fees = allFeeTypesForStudent(feeTypes, student, classes);
  if (!Array.isArray(student?.assignedFeeTypeIds)) return fees;
  const assigned = new Set(student.assignedFeeTypeIds);
  return fees.filter((fee) => assigned.has(fee.id));
}

export function isActiveStudent(student) {
  return student?.status !== "inactive";
}

export function activeStudentIdSet(students) {
  return new Set(students.filter(isActiveStudent).map((student) => student.id));
}

export function buildSchoolFeeIndexes(classes = [], feeTypes = [], payments = [], feeNames = []) {
  const classById = new Map();
  const classKeyById = new Map();
  const classOrderById = new Map();
  classes.forEach((item) => {
    classById.set(item.id, item);
    classKeyById.set(item.id, String(item.name || "").trim().toLowerCase());
    classOrderById.set(item.id, classOrderValue(item));
  });

  const feeNameById = new Map();
  feeNames.forEach((item) => feeNameById.set(item.id, item));

  const feeTypeById = new Map();
  const feeTypesByClassKey = new Map();
  const feeTypesByClassId = new Map();
  feeTypes.forEach((fee) => {
    feeTypeById.set(fee.id, fee);
    const classKey = classKeyById.get(fee.classId) || "";
    if (classKey) {
      if (!feeTypesByClassKey.has(classKey)) feeTypesByClassKey.set(classKey, []);
      feeTypesByClassKey.get(classKey).push(fee);
    }
    if (fee.classId) {
      if (!feeTypesByClassId.has(fee.classId)) feeTypesByClassId.set(fee.classId, []);
      feeTypesByClassId.get(fee.classId).push(fee);
    }
  });

  const paidByStudentId = new Map();
  const paidByStudentFeeKey = new Map();
  const paymentsByStudentFeeKey = new Map();
  const paymentsByStudent = new Map();
  payments.forEach((payment) => {
    const amount = Number(payment.amount || 0);
    const studentId = payment.studentId;
    if (!studentId) return;
    if (!paymentsByStudent.has(studentId)) paymentsByStudent.set(studentId, []);
    paymentsByStudent.get(studentId).push(payment);
    paidByStudentId.set(studentId, (paidByStudentId.get(studentId) || 0) + amount);
    if (payment.feeTypeId) {
      const key = `${studentId}|${payment.feeTypeId}`;
      paidByStudentFeeKey.set(key, (paidByStudentFeeKey.get(key) || 0) + amount);
      if (!paymentsByStudentFeeKey.has(key)) paymentsByStudentFeeKey.set(key, []);
      paymentsByStudentFeeKey.get(key).push(payment);
    }
  });

  return {
    classById,
    classKeyById,
    classOrderById,
    feeNameById,
    feeTypeById,
    feeTypesByClassKey,
    feeTypesByClassId,
    paidByStudentId,
    paidByStudentFeeKey,
    paidByStudentAndFee: paidByStudentFeeKey,
    paymentsByStudentFeeKey,
    paymentsByStudent,
  };
}

export function getAssignableFeeTypesIndexed(indexes, classId) {
  if (!classId) return [];
  const classKey = indexes.classKeyById.get(classId) || "";
  const raw = classKey
    ? (indexes.feeTypesByClassKey.get(classKey) || [])
    : (indexes.feeTypesByClassId.get(classId) || []);
  return raw.filter((fee) => Number(fee.amount || 0) > 0);
}

export function getAllFeeTypesForStudentIndexed(indexes, student) {
  if (!student?.classId) return [];
  const classKey = indexes.classKeyById.get(student.classId) || "";
  const raw = classKey
    ? (indexes.feeTypesByClassKey.get(classKey) || [])
    : (indexes.feeTypesByClassId.get(student.classId) || []);
  return raw.map((fee) => ({
    ...fee,
    amount: feeAmountForStudent(fee, student),
    isOptional: feeIsOptional(fee, indexes.feeNameById),
  }));
}

export function resolveStudentFeeBreakdown(indexes, student, extraPaidByFeeTypeId = null) {
  if (!student?.classId) {
    return {
      fees: [],
      mandatoryCleared: false,
      mandatoryExpected: 0,
      mandatoryRemaining: 0,
      autoRemovableOptionalIds: [],
    };
  }
  const classFees = getAllFeeTypesForStudentIndexed(indexes, student);
  const assignedSet = Array.isArray(student?.assignedFeeTypeIds) ? new Set(student.assignedFeeTypeIds) : null;
  const pinnedSet = Array.isArray(student?.pinnedOptionalFeeTypeIds) ? new Set(student.pinnedOptionalFeeTypeIds) : new Set();

  let mandatoryCount = 0;
  let mandatoryExpected = 0;
  let mandatoryRemaining = 0;

  const evaluated = classFees.map((fee) => {
    const rawAmount = Number(fee.amount || 0);
    const isOptional = feeIsOptional(fee, indexes.feeNameById);
    const explicitReq = feeHasExplicitRequirement(fee, indexes.feeNameById);
    const suspension = studentFeeSuspension(student, fee.id);
    const paid = Number(indexes.paidByStudentFeeKey?.get(`${student.id}|${fee.id}`) || 0)
      + Number(extraPaidByFeeTypeId?.[fee.id] || 0);

    let included = false;
    if (suspension) {
      included = true;
    } else if (!isOptional) {
      included = explicitReq ? true : (!assignedSet || assignedSet.has(fee.id) || paid > 0);
    } else {
      included = Boolean(assignedSet ? assignedSet.has(fee.id) : false) || paid > 0;
    }

    if (included && !isOptional && !suspension && rawAmount > 0) {
      mandatoryCount += 1;
      mandatoryExpected += rawAmount;
      mandatoryRemaining += Math.max(rawAmount - paid, 0);
    }

    return {
      fee,
      rawAmount,
      isOptional,
      suspension,
      paid,
      included,
    };
  });

  const mandatoryCleared = mandatoryCount > 0 && mandatoryExpected > 0 && mandatoryRemaining <= 0;
  const autoRemovableOptionalIds = [];

  if (mandatoryCleared) {
    evaluated.forEach((item) => {
      if (item.included && item.isOptional && !item.suspension && item.paid <= 0 && !pinnedSet.has(item.fee.id)) {
        autoRemovableOptionalIds.push(item.fee.id);
      }
    });
  }

  const autoRemovedSet = new Set(autoRemovableOptionalIds);
  const fees = evaluated
    .filter((item) => item.included && !autoRemovedSet.has(item.fee.id))
    .map((item) => {
      const effectiveAmount = item.suspension
        ? (item.paid > 0 ? item.paid : 0)
        : item.rawAmount;
      return {
        ...item.fee,
        amount: effectiveAmount,
        originalAmount: item.rawAmount,
        isOptional: item.isOptional,
        isSuspended: Boolean(item.suspension),
        suspensionReason: item.suspension?.reason || "",
        suspendedAt: item.suspension?.suspendedAt || "",
      };
    });

  return {
    fees,
    mandatoryCleared,
    mandatoryExpected,
    mandatoryRemaining,
    autoRemovableOptionalIds,
  };
}

export function getStudentFeeTypesIndexed(indexes, student) {
  return resolveStudentFeeBreakdown(indexes, student).fees.filter((fee) => Number(fee.amount || 0) > 0);
}

export function buildStudentOptionalAutoRemovalPatch(indexes, student, extraPaidByFeeTypeId = null) {
  if (!student?.id || !isActiveStudent(student) || !Array.isArray(student.assignedFeeTypeIds)) return null;
  const breakdown = resolveStudentFeeBreakdown(indexes, student, extraPaidByFeeTypeId);
  const removable = breakdown.autoRemovableOptionalIds.filter((id) => (
    student.assignedFeeTypeIds.includes(id)
    || (student.customFeeAmounts && id in student.customFeeAmounts)
  ));
  if (removable.length === 0) return null;

  const removeSet = new Set(removable);
  const nextAssignedFeeTypeIds = student.assignedFeeTypeIds.filter((id) => !removeSet.has(id));
  const nextCustomFeeAmounts = { ...(student.customFeeAmounts || {}) };
  removable.forEach((id) => {
    delete nextCustomFeeAmounts[id];
  });
  const nextPinned = Array.isArray(student.pinnedOptionalFeeTypeIds)
    ? student.pinnedOptionalFeeTypeIds.filter((id) => !removeSet.has(id))
    : undefined;
  const remainingActiveFees = breakdown.fees.filter((fee) => !fee.isSuspended && Number(fee.amount || 0) > 0);
  const stillNeedsRoute = remainingActiveFees.some((fee) => feeRequiresRoute(fee, indexes.feeNameById));

  const patch = {
    assignedFeeTypeIds: nextAssignedFeeTypeIds,
    customFeeAmounts: nextCustomFeeAmounts,
    ...(nextPinned !== undefined ? { pinnedOptionalFeeTypeIds: nextPinned } : {}),
    updatedAt: serverTimestamp(),
  };
  if (!stillNeedsRoute && (student.routeId || student.routeCode || student.routeName)) {
    patch.routeId = "";
    patch.routeCode = "";
    patch.routeName = "";
  }
  return {
    studentId: student.id,
    studentName: student.fullName || "",
    removedFeeIds: removable,
    patch,
  };
}

export async function syncAutoRemovedOptionalFeesForStudents({
  students = [],
  indexes,
  schoolId,
  year,
  profile,
}) {
  if (!indexes || !students.length || !schoolId) return 0;
  const updates = [];
  for (const student of students) {
    const item = buildStudentOptionalAutoRemovalPatch(indexes, student);
    if (item) updates.push(item);
  }
  if (!updates.length) return 0;

  await commitFirestoreWrites(
    updates.map((item) => (batch) => {
      batch.update(doc(db, "students", item.studentId), item.patch);
    }),
  );

  recordActivity({
    action: "students.optional_fees_auto_removed",
    actor: profile,
    schoolId,
    entity: "students",
    details: {
      year: Number(year),
      count: updates.length,
      students: updates.slice(0, 20).map((item) => ({
        studentId: item.studentId,
        studentName: item.studentName,
        removedFeeIds: item.removedFeeIds,
      })),
    },
  });
  return updates.length;
}

export function buildPaymentBreakdown(feeRows) {
  const paymentColumns = feeRows.map((feeRow, index) => ({
    key: feeRow.feeTypeId || `fee-${index}`,
    label: feeRow.feeName || `Fee ${index + 1}`,
  }));
  const columnTotals = Object.fromEntries(paymentColumns.map((column) => [column.key, 0]));
  const rowsByDate = new Map();
  let globalSlotSeq = 0;

  feeRows.forEach((feeRow, feeIndex) => {
    const feeKey = feeRow.feeTypeId || `fee-${feeIndex}`;
    feeRow.payments.forEach((payment) => {
      const date = payment.date || "-";
      const rawReceipt = String(payment.receiptNo ?? "").trim();
      const receipt = rawReceipt && rawReceipt !== "-" ? rawReceipt : "";

      if (!rowsByDate.has(date)) rowsByDate.set(date, []);
      const dateRows = rowsByDate.get(date);

      let targetRow = null;
      if (receipt) {
        targetRow = dateRows.find(
          (row) => !Number(row.amounts?.[feeKey] || 0) && row.receiptList.includes(receipt),
        ) || null;
      }
      if (!targetRow) {
        targetRow = dateRows.find((row) => !Number(row.amounts?.[feeKey] || 0)) || null;
      }
      if (!targetRow) {
        globalSlotSeq += 1;
        targetRow = {
          key: `${date}__${dateRows.length + 1}`,
          slotIndex: globalSlotSeq,
          rawDate: payment.rawDate,
          date,
          receiptList: [],
          receiptNo: "-",
          amounts: {},
          total: 0,
        };
        dateRows.push(targetRow);
      }

      if (receipt && !targetRow.receiptList.includes(receipt)) {
        targetRow.receiptList.push(receipt);
        targetRow.receiptNo = targetRow.receiptList.join(", ");
      }
      if (compareDates(payment.rawDate, targetRow.rawDate) < 0) {
        targetRow.rawDate = payment.rawDate;
      }

      const amount = Number(payment.amount || 0);
      targetRow.amounts[feeKey] = Number(targetRow.amounts[feeKey] || 0) + amount;
      targetRow.total += amount;
      columnTotals[feeKey] = Number(columnTotals[feeKey] || 0) + amount;
    });
  });

  const paymentRows = Array.from(rowsByDate.values())
    .flat()
    .sort((a, b) => compareDates(a.rawDate, b.rawDate) || a.slotIndex - b.slotIndex);

  return {
    paymentColumns,
    paymentRows,
    paymentColumnTotals: columnTotals,
    paymentGrandTotal: paymentRows.reduce((sum, row) => sum + Number(row.total || 0), 0),
  };
}

export function reportBalanceDisplay(value) {
  const amount = Number(value || 0);
  return amount < 0 ? `(${money.format(Math.abs(amount))})` : money.format(amount);
}

export function reportPaymentsTop(layoutData, previewData) {
  const summary = layoutData?.blocks?.summary;
  const payments = layoutData?.blocks?.payments;
  if (!summary || !payments || summary.hidden) return Number(payments?.y || 0);
  const savedGap = Math.max(Number(payments.y || 0) - (Number(summary.y || 0) + 60), 8);
  const rowCount = Math.max(previewData?.feeRows?.length || 0, 1);
  return Number(summary.y || 0) + 30 + rowCount * 30 + 30 + savedGap;
}

export function renderBankInfo(bankInfo) {
  return String(bankInfo || "-").split("\n").map((line, index) =>
    React.createElement(
      React.Fragment,
      { key: `${line}-${index}` },
      index > 0 ? React.createElement("br") : null,
      line || "-",
    ),
  );
}

export function feePeriodTarget(feeName, feeAmount, periodIndex) {
  const periods = Array.isArray(feeName?.paymentPeriods) ? feeName.paymentPeriods : [];
  if (periodIndex === "" || periodIndex === null || periodIndex === undefined || !periods.length) {
    return Number(feeAmount || 0);
  }
  const index = Math.min(Math.max(Number(periodIndex), 0), periods.length - 1);
  const totalPeriodAmount = periods.reduce((sum, period) => sum + Number(period.amount || 0), 0);
  const cumulativePeriodAmount = periods.slice(0, index + 1).reduce((sum, period) => sum + Number(period.amount || 0), 0);
  const amount = Number(feeAmount || 0);
  if (totalPeriodAmount > 0 && amount > 0) {
    return Math.min(amount, (cumulativePeriodAmount / totalPeriodAmount) * amount);
  }
  return Math.min(amount, cumulativePeriodAmount || amount);
}

export function termName(period, index) {
  const savedName = typeof period === "string" ? period : period?.name;
  if (!savedName) return `Term ${index + 1}`;
  return String(savedName).replace(/^Period\b/i, "Term");
}

export function currentTermIndex(periods) {
  const currentMonth = monthOptions[new Date().getMonth()];
  const index = periods.findIndex((period) => Array.isArray(period?.months) && period.months.includes(currentMonth));
  return index >= 0 ? index : 0;
}

export function studentPromotionPayload(student, classId, nextYear, resolvedRoute = null) {
  const {
    id,
    createdAt,
    updatedAt,
    deactivatedAt,
    importedFrom,
    assignedFeeTypeIds,
    customFeeAmounts,
    suspendedFees,
    pinnedOptionalFeeTypeIds,
    routeId,
    routeCode,
    routeName,
    ...studentData
  } = student;
  const nextRouteId = resolvedRoute?.id || routeId || "";
  const nextRouteCode = resolvedRoute?.routeCode || routeCode || "";
  const nextRouteName = resolvedRoute?.name || routeName || "";
  return {
    ...studentData,
    classId,
    year: Number(nextYear),
    status: "active",
    routeId: nextRouteId,
    routeCode: nextRouteId ? nextRouteCode : "",
    routeName: nextRouteId ? nextRouteName : "",
    promotedFromStudentId: id,
    promotedFromYear: Number(student.year || 0),
    promotedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  };
}

export function defaultPaymentPeriods(count, feeNames = []) {
  const periodCount = Math.min(Math.max(Number(count) || 1, 1), 4);
  const monthsPerPeriod = periodCount === 1
    ? [monthOptions]
    : Array.from({ length: periodCount }, (_, index) => {
      const start = Math.floor((index * monthOptions.length) / periodCount);
      const end = Math.floor(((index + 1) * monthOptions.length) / periodCount);
      return monthOptions.slice(start, end);
    });
  return monthsPerPeriod.map((months, index) => ({
    id: `period-${index + 1}`,
    name: `Term ${index + 1}`,
    months,
    limits: Object.fromEntries(feeNames.map((feeNameItem) => [feeNameItem.id, ""])),
  }));
}

export function defaultFeePaymentPeriods(count) {
  return defaultPaymentPeriods(count, []).map((period) => ({
    ...period,
    amount: "",
  }));
}

export function normalizePaymentPeriods(setting, feeNames = []) {
  const count = Math.min(Math.max(Number(setting?.periodCount || setting?.periods?.length || 1), 1), 4);
  const defaults = defaultPaymentPeriods(count, feeNames);
  return {
    periodCount: count,
    periods: defaults.map((defaultPeriod, index) => {
      const saved = setting?.periods?.[index] || {};
      return {
        ...defaultPeriod,
        name: saved.name || defaultPeriod.name,
        months: Array.isArray(saved.months) ? saved.months.filter((month) => monthOptions.includes(month)) : defaultPeriod.months,
        limits: {
          ...defaultPeriod.limits,
          ...(saved.limits || {}),
        },
      };
    }),
  };
}

export function periodMonthLocked(periods, month, periodIndex) {
  const monthIndex = monthOptions.indexOf(month);
  const previousMax = Math.max(
    -1,
    ...periods
      .slice(0, periodIndex)
      .flatMap((period) => period.months.map((item) => monthOptions.indexOf(item)).filter((index) => index >= 0)),
  );
  const nextIndexes = periods
    .slice(periodIndex + 1)
    .flatMap((period) => period.months.map((item) => monthOptions.indexOf(item)).filter((index) => index >= 0));
  const nextMin = nextIndexes.length ? Math.min(...nextIndexes) : monthOptions.length;
  return monthIndex <= previousMax || monthIndex >= nextMin;
}

export function periodOrderError(periods) {
  for (let index = 0; index < periods.length; index += 1) {
    const period = periods[index];
    const invalidMonth = period.months.find((month) => periodMonthLocked(periods, month, index));
    if (invalidMonth) return `${termName(period, index)} cannot use ${invalidMonth}. Terms must follow month order without going backwards.`;
  }
  return "";
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (quoted) {
      if (char === "\"" && next === "\"") {
        value += "\"";
        index += 1;
      } else if (char === "\"") {
        quoted = false;
      } else {
        value += char;
      }
      continue;
    }

    if (char === "\"") {
      quoted = true;
    } else if (char === ",") {
      row.push(value);
      value = "";
    } else if (char === "\n") {
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
    } else if (char !== "\r") {
      value += char;
    }
  }

  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }

  return rows.filter((item) => item.some((cell) => String(cell || "").trim()));
}

export function normalizeCsvKey(value) {
  return String(value || "").trim().toLowerCase();
}

export function csvValue(row, headerMap, names) {
  const keys = Array.isArray(names) ? names : [names];
  for (const name of keys) {
    const index = headerMap.get(normalizeCsvKey(name));
    if (index !== undefined) return String(row[index] || "").trim();
  }
  return "";
}

export function parseImportAmount(value) {
  const normalized = String(value || "").replace(/[^0-9.-]/g, "");
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : 0;
}

export function parseImportDate(value) {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const utcDt = new Date(Math.round((value - 25569) * 86400 * 1000));
    if (Number.isNaN(utcDt.getTime())) return null;
    return new Date(utcDt.getUTCFullYear(), utcDt.getUTCMonth(), utcDt.getUTCDate(), 12, 0, 0);
  }
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const dt = new Date(`${text}T12:00:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const slashMatch = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(text);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const rawYear = slashMatch[3];
    const yyyy = rawYear.length === 2 ? (Number(rawYear) < 70 ? 2000 + Number(rawYear) : 1900 + Number(rawYear)) : Number(rawYear);
    let month = p2;
    let day = p1;
    if (p1 <= 12 && p2 > 12) {
      month = p1;
      day = p2;
    } else if (p1 > 12 && p2 <= 12) {
      day = p1;
      month = p2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const dt = new Date(yyyy, month - 1, day, 12, 0, 0);
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
  }
  const fallback = new Date(text);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

export async function downloadStudentTemplate(feeNames = []) {
  const xlsxModule = await import("xlsx-js-style");
  const XLSX = xlsxModule.default || xlsxModule;
  const templateFeeNames = [...feeNames].sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  const feeHeaders = templateFeeNames.map((feeName) => feeName.name || "Fee");
  const feeExamples = templateFeeNames.map((feeName) => Number(feeName.amount || 0) || "");
  const studentTemplateHeaders = [...studentTemplateBaseHeaders, ...feeHeaders];
  const studentTemplateExample = [...studentTemplateBaseExample, ...feeExamples];
  const rows = safeExcelRows([studentTemplateHeaders, studentTemplateExample]);
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  worksheet["!cols"] = studentTemplateHeaders.map((header) => ({ wch: Math.max(header.length + 4, 14) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Students");
  XLSX.writeFile(workbook, "student-import-template.xlsx", { bookType: "xlsx" });
}

export async function downloadSingleFeePaymentTemplate(feeName) {
  if (!feeName) return;
  const xlsxModule = await import("xlsx-js-style");
  const XLSX = xlsxModule.default || xlsxModule;
  const paymentHeaders = Array.from({ length: 10 }, (_, index) => [`Paid amount ${index + 1}`, `Date ${index + 1}`]).flat();
  const headers = [...studentTemplateBaseHeaders, feeName.name || "Fee", ...paymentHeaders];
  const example = [
    ...studentTemplateBaseExample,
    Number(feeName.amount || 0) || "",
    ...Array.from({ length: 10 }, (_, index) => (index === 0 ? ["10000", todayDate()] : ["", ""])).flat(),
  ];
  const rows = safeExcelRows([headers, example]);
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  worksheet["!cols"] = headers.map((header) => ({ wch: Math.max(String(header).length + 4, /date/i.test(header) ? 14 : 16) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Students Payments");
  XLSX.writeFile(workbook, `${normalizeCsvKey(feeName.name).replace(/[^a-z0-9]+/g, "-") || "fee"}-payments-template.xlsx`, { bookType: "xlsx" });
}

export async function rowsFromStudentFile(file) {
  if (!file) throw new Error("Choose a file first.");
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("Uploaded spreadsheet exceeds the 15MB size limit.");
  }
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "csv") {
    return parseCsv(await file.text());
  }

  if (extension === "xls" || extension === "xlsx") {
    const xlsxModule = await import("xlsx-js-style");
    const XLSX = xlsxModule.default || xlsxModule;
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    return XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], { header: 1, defval: "" });
  }

  throw new Error("Upload CSV, XLS, or XLSX file only.");
}

export function useScoped(name, schoolId, year, sortField = "createdAt") {
  return useCollection(name, [["schoolId", "==", schoolId || "__none__"], ["year", "==", Number(year)]], sortField, Boolean(schoolId && year));
}

export function reportStatusClassName(status) {
  const value = String(status || "").toLowerCase();
  if (value === "paid & promoted" || value === "completed") return "status-completed";
  if (value === "paid") return "status-paid";
  if (value === "partial") return "status-partial";
  return "status-unpaid";
}

