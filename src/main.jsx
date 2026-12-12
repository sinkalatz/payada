import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import XLSX from "xlsx-js-style";
import ExcelJS from "exceljs";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BadgeDollarSign,
  Banknote,
  BarChart3,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Copy,
  Database,
  Download,
  FileDown,
  GraduationCap,
  KeyRound,
  Landmark,
  LogOut,
  Menu,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  Route,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  Trash2,
  Upload,
  UserCheck,
  UserRound,
  UsersRound,
  UserX,
  Wallet,
  X,
} from "lucide-react";
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  getRedirectResult,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  setPersistence,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
} from "firebase/auth";
import {
  Timestamp,
  addDoc,
  changeSqlPassword,
  clearInstallCaches,
  collection,
  db,
  deleteDoc,
  doc,
  downloadSqliteBackupFile,
  executeApprovedDatabaseSync,
  fetchMirrorSyncStatus,
  fetchNeonSchemaInfo,
  fetchWithAuth,
  generateExternalMigrationSql,
  getActiveAuthUser,
  getConfiguredBackendUrl,
  getCurrentSyncProgress,
  getDoc,
  getDocs,
  getInstallStatus,
  getNeonStatus,
  initializeNeonTables,
  loginWithFirebaseIdToken,
  loginWithGoogleCredential,
  loginWithSqlPassword,
  onSnapshot,
  onUnifiedAuthStateChanged,
  orderBy,
  query,
  registerWithSqlPassword,
  scanAllDatabasesForSuperAdmin,
  subscribeSyncProgress,
  switchDatabaseEngine,
  serverTimestamp,
  setDoc,
  syncExistingFirebaseUserToNeon,
  testBackendConnection,
  testInstallConnection,
  unifiedSignOut,
  updateAdminAuthConfig,
  updateDoc,
  where,
  writeBatch,
} from "./services/dbClient";
import { auth, isFirebaseReady, parseFirebaseConfigSnippet } from "./services/firebase";
import BrandMark from "./components/BrandMark";
import BackendConnectGate from "./components/BackendConnectGate";
import { FirstInstallWizard, GoogleGsiButton } from "./components/InstallWizard";
import {
  formatByteSize,
  inspectBackupFile,
  restoreBackupBundle,
  runDatabaseBackup,
  runSystemBackup,
  triggerBlobDownload,
} from "./services/backup";
import {
  PAYROLL_PRINT_SETTING_SUFFIX,
  amountToWords,
  buildFullPayrollPrintHtml,
  buildSalarySlipsPrintHtml,
  buildSlipReference,
  normalizePayrollPrintSetup,
  resolveThemeColors,
} from "./services/payrollPrint";
import { PayrollPrintSetup } from "./components/PayrollPrintSetup";
import {
  downloadSchoolYearExcelTemplate,
  executeSchoolYearExcelMigration,
  inspectSchoolYearExcelMigration,
} from "./services/excelMigration";
import "./styles.css";

const money = new Intl.NumberFormat("en-TZ", {
  style: "currency",
  currency: "TZS",
  maximumFractionDigits: 0,
});
const collectionCache = new Map();

const TOKEN_WINDOW_MS = 5 * 60 * 1000;
const IDLE_LOGOUT_MS = 15 * 60 * 1000;
const SESSION_STORAGE_KEY = "schoolFeesActiveSessionId";
const ACTIVE_MODULE_STORAGE_KEY = "schoolFeesActiveModule";
const BOOTSTRAP_SETTINGS_ID = "bootstrap";
const DEFAULT_WHATSAPP_TEMPLATE = "Hello, your login token for {school} is {token}. It expires in {minutes} minutes.";
const currentYear = new Date().getFullYear();
const todayDate = () => new Date().toISOString().slice(0, 10);
const streams = ["A", "B", "C", "D", "E"];
const roleLabels = {
  staff: "Staff",
  accountant: "Accountant",
  head_of_school: "Head of School",
  school_admin: "School admin",
  super_admin: "Super admin",
};
const schoolRoleOptions = ["staff", "accountant", "head_of_school"];
const superRoleOptions = [...schoolRoleOptions, "school_admin", "super_admin"];
const studentTemplateBaseHeaders = ["Full name", "Sex", "Prem", "Guardian name", "Phone", "CLASS", "stream"];
const studentTemplateBaseExample = ["Bless Mayemba", "Male", "0", "Mayemba", "", "II", "A"];
const monthOptions = [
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

function makeSessionId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getLocalSessionId() {
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function setLocalSessionId(sessionId) {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

function clearLocalSessionId() {
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

function getLocalActiveModule() {
  try {
    return window.localStorage.getItem(ACTIVE_MODULE_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function setLocalActiveModule(moduleKey) {
  try {
    window.localStorage.setItem(ACTIVE_MODULE_STORAGE_KEY, moduleKey);
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

function clearLocalActiveModule() {
  try {
    window.localStorage.removeItem(ACTIVE_MODULE_STORAGE_KEY);
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

async function downloadDeployArchiveFile(target = "server") {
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

async function downloadDeploySystemZipFile() {
  return downloadDeployArchiveFile("server");
}

function canAccessPayrollModule(profile) {
  return ["super_admin", "school_admin", "accountant", "head_of_school"].includes(profile?.role);
}

function canAccessModule(moduleKey, profile) {
  if (moduleKey === "fees") return profile?.status === "approved";
  if (moduleKey === "payroll") return canAccessPayrollModule(profile);
  return false;
}

function yearOptions(schoolExtraYears = []) {
  const latestAcademicYear = currentAcademicYear();
  const maxAllowedYear = latestAcademicYear + 1;
  const automaticYears = Array.from({ length: Math.max(latestAcademicYear - 2024 + 1, 1) }, (_, index) => 2024 + index);
  const manualYears = (schoolExtraYears || [])
    .map(Number)
    .filter((year) => Number.isFinite(year) && year <= maxAllowedYear);
  return [...new Set([...automaticYears, ...manualYears])].sort((a, b) => a - b);
}

function currentAcademicYear() {
  const today = new Date();
  return Math.max(2024, today.getFullYear());
}

function academicRolloverTarget(now = new Date()) {
  const calendarYear = now.getFullYear();
  const isWindowOpen = now.getMonth() >= 10 && now.getDate() >= 1;
  return {
    isWindowOpen,
    fromYear: calendarYear,
    toYear: calendarYear + 1,
  };
}

function tokenDeadline() {
  return Timestamp.fromDate(new Date(Date.now() + TOKEN_WINDOW_MS));
}

function parseTimestampMs(value) {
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

function formatCountdown(milliseconds) {
  const remaining = Math.max(milliseconds, 0);
  const minutes = String(Math.floor(remaining / 60000)).padStart(2, "0");
  const seconds = String(Math.floor((remaining % 60000) / 1000)).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function makeAccessToken() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  }
  return Array.from({ length: 8 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}

function capitalizeEach(value) {
  return String(value || "").replace(/\S+/g, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

function normalizeWhatsAppNumber(phone, countryCode = "255") {
  const trimmedCountryCode = String(countryCode || "255").replace(/\D/g, "") || "255";
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `${trimmedCountryCode}${digits.slice(1)}`;
  if (digits && digits.length <= 9 && !digits.startsWith(trimmedCountryCode)) digits = `${trimmedCountryCode}${digits}`;
  return digits;
}

function buildTokenMessage(template, { token, schoolName }) {
  return String(template || DEFAULT_WHATSAPP_TEMPLATE)
    .replaceAll("{token}", token)
    .replaceAll("{school}", schoolName || "your school")
    .replaceAll("{minutes}", String(TOKEN_WINDOW_MS / 60000));
}

function buildWhatsAppUrl(phone, message, countryCode) {
  const number = normalizeWhatsAppNumber(phone, countryCode);
  if (!number) return "";
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

function validateLogoFile(file) {
  if (!file) return "";
  if (!file.type?.startsWith("image/")) return "Logo must be an image file.";
  if (file.size > 2 * 1024 * 1024) return "Logo must be less than 2MB.";
  return "";
}

function fileToImage(file) {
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

async function logoFileToDataUrl(file) {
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

async function logoFileToPngDataUrl(file) {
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

function roleLabel(role) {
  return roleLabels[role] || role || "Staff";
}

function friendlyUploadError(error) {
  const message = error?.message || "";
  if (error?.code === "permission-denied" || message.includes("Missing or insufficient permissions")) {
    return "You do not have permission to save this logo. Make sure your account is approved and authorized to edit this school.";
  }
  return message || "Logo save failed.";
}

function friendlyPdfLayoutError(error) {
  const message = error?.message || "";
  if (error?.code === "permission-denied" || message.includes("Missing or insufficient permissions")) {
    return "You do not have permission to save this PDF layout. Make sure you are signed in as an approved Super Admin.";
  }
  return message || "PDF layout save failed.";
}

function getDeviceInfo() {
  if (typeof navigator === "undefined") return {};
  return {
    userAgent: navigator.userAgent || "",
    platform: navigator.platform || "",
    language: navigator.language || "",
    screen: typeof window === "undefined" ? "" : `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
  };
}

function getLocationInfo() {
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

function getIpInfo() {
  if (typeof fetch === "undefined") return Promise.resolve(null);
  if (!ipRequest) {
    ipRequest = fetch("https://api.ipify.org?format=json", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => data?.ip || null)
      .catch(() => null);
  }
  return ipRequest;
}

async function recordActivity({ action, actor, schoolId = null, entity = "", entityId = "", details = {} }) {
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

async function startUserSession(user, targetDocId = "") {
  const sessionId = makeSessionId();
  setLocalSessionId(sessionId);
  const docId = String(targetDocId || user?.uid || "").trim();
  if (!docId) return sessionId;
  await updateDoc(doc(db, "users", docId), {
    activeSessionId: sessionId,
    activeSessionStartedAt: serverTimestamp(),
    lastSeenAt: serverTimestamp(),
  });
  return sessionId;
}

function isGoogleUser(user) {
  return user?.providerData?.some((provider) => provider.providerId === "google.com");
}

function normalizeClientProfile(rawData, fallbackDocId = "") {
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

async function createInitialSuperAdminIfAllowed(user, userRef) {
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

async function logoutUser(reason = "manual", profileDocId = "") {
  const user = getActiveAuthUser();
  const sessionId = getLocalSessionId();
  const docId = String(profileDocId || user?.uid || "").trim();
  try {
    if (user && sessionId && docId) {
      await updateDoc(doc(db, "users", docId), {
        activeSessionId: "",
        activeSessionEndedAt: serverTimestamp(),
        activeSessionEndReason: reason,
      });
    }
  } catch (error) {
    console.warn("Session cleanup failed", error);
  } finally {
    collectionCache.clear();
    clearLocalSessionId();
    clearLocalActiveModule();
    await unifiedSignOut();
  }
}

function useAuthProfile() {
  const [state, setState] = useState({ loading: true, user: null, profile: null, error: "" });

  useEffect(() => {
    let profileUnsubscribe = null;
    if (auth) {
      setPersistence(auth, browserLocalPersistence).catch((error) => console.error("Auth persistence failed", error));
    }
    const authUnsubscribe = onUnifiedAuthStateChanged(async (user) => {
      try {
        if (profileUnsubscribe) profileUnsubscribe();
        collectionCache.clear();

        if (!user) {
          setState({ loading: false, user: null, profile: null, error: "" });
          return;
        }

        const userRef = doc(db, "users", user.uid);
        let snap = await getDoc(userRef);
        if (!snap.exists() && !user.isCustomSession) {
          const synced = await syncExistingFirebaseUserToNeon(user.uid);
          if (synced) {
            snap = await getDoc(userRef);
          }
        }

        const activeUserDocId = snap.exists() ? (snap.id || user.uid) : user.uid;
        const activeUserRef = doc(db, "users", activeUserDocId);

        if (!snap.exists()) {
          const bootstrapped = await createInitialSuperAdminIfAllowed(user, activeUserRef);
          if (!bootstrapped) {
            await setDoc(activeUserRef, {
              uid: user.uid,
              name: user.displayName || user.email?.split("@")[0] || "User",
              username: user.email?.split("@")[0] || "",
              email: String(user.email || "").toLowerCase(),
              photoURL: user.photoURL || "",
              role: "staff",
              status: "pending_token",
              schoolId: null,
              selectedYear: currentYear,
              tokenDeadlineAt: tokenDeadline(),
              createdAt: serverTimestamp(),
              lastLoginAt: serverTimestamp(),
            });
          }
          recordActivity({
            action: bootstrapped ? "auth.initial_super_admin_created" : "auth.account_created",
            actor: user,
            entity: "users",
            entityId: activeUserDocId,
            details: { email: user.email },
          });
        } else {
          const profileData = normalizeClientProfile(snap.data(), activeUserDocId);
          const loginPatch = { lastLoginAt: serverTimestamp() };
          if (profileData.status === "pending_token" && !parseTimestampMs(profileData.tokenDeadlineAt)) {
            loginPatch.tokenDeadlineAt = tokenDeadline();
          }
          if (user.displayName && !profileData.name) {
            loginPatch.name = user.displayName;
          }
          if (user.photoURL && user.photoURL !== profileData.photoURL) {
            loginPatch.photoURL = user.photoURL;
          }
          await updateDoc(activeUserRef, loginPatch);
          if (profileData.role === "super_admin" && profileData.status === "approved") {
            const bootstrapRef = doc(db, "systemSettings", BOOTSTRAP_SETTINGS_ID);
            const bootstrapSnap = await getDoc(bootstrapRef);
            if (!bootstrapSnap.exists()) {
              await setDoc(bootstrapRef, {
                installed: true,
                firstSuperAdminUid: activeUserDocId,
                firstSuperAdminEmail: String(user.email || profileData.email || "").toLowerCase(),
                createdAt: serverTimestamp(),
                migratedFromExistingSuperAdmin: true,
              });
            }
          }
          recordActivity({
            action: "auth.sign_in",
            actor: { ...profileData, uid: activeUserDocId, email: user.email },
            schoolId: profileData.schoolId || null,
            entity: "users",
            entityId: activeUserDocId,
            details: { email: user.email },
          });
        }
        await startUserSession(user, activeUserDocId);

        profileUnsubscribe = onSnapshot(
          activeUserRef,
          (fresh) => {
            const profileData = fresh.exists() ? normalizeClientProfile(fresh.data(), fresh.id || activeUserDocId) : null;
            const localSessionId = getLocalSessionId();
            if (profileData?.activeSessionId && localSessionId && profileData.activeSessionId !== localSessionId) {
              clearLocalSessionId();
              unifiedSignOut();
              setState({ loading: false, user: null, profile: null, error: "" });
              return;
            }
            setState({ loading: false, user, profile: profileData, error: "" });
          },
          (error) => {
            console.error("Profile listener failed", error);
            setState({ loading: false, user, profile: null, error: error.message || "Failed to load profile." });
          },
        );
      } catch (error) {
        console.error("Auth profile load failed", error);
        setState({ loading: false, user: null, profile: null, error: error.message || "Failed to load account." });
        unifiedSignOut().catch(() => {});
      }
    });

    return () => {
      if (profileUnsubscribe) profileUnsubscribe();
      authUnsubscribe();
    };
  }, []);

  return state;
}

function useCollection(name, filters = [], sortField = "createdAt", enabled = true) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const cacheKey = JSON.stringify({ name, filters, sortField });

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      setLoading(false);
      setError("");
      return;
    }

    const cached = collectionCache.get(cacheKey);
    if (cached) {
      setItems(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }

    const parts = filters.map(([field, op, value]) => where(field, op, value));
    const q = query(collection(db, name), ...parts);
    return onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
        rows.sort((a, b) => compareValues(a[sortField], b[sortField]));
        collectionCache.set(cacheKey, rows);
        setItems(rows);
        setLoading(false);
        setError("");
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      },
    );
  }, [cacheKey, enabled, name, sortField]);

  return { items, loading, error };
}

function compareValues(a, b) {
  const first = a?.toMillis?.() ?? a ?? "";
  const second = b?.toMillis?.() ?? b ?? "";
  if (first < second) return -1;
  if (first > second) return 1;
  return 0;
}

function dateInputValue(value) {
  const date = value?.toDate?.() || (value instanceof Date ? value : null);
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function dateFromValue(value) {
  if (!value) return null;
  const date = value?.toDate?.() || (value instanceof Date ? value : new Date(value));
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function formatDate(value) {
  const date = dateFromValue(value);
  if (!date) return "-";
  return date.toLocaleDateString("en-GB");
}

function dateSearchTokens(value) {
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

function compareDates(a, b) {
  const first = dateFromValue(a)?.getTime() ?? 0;
  const second = dateFromValue(b)?.getTime() ?? 0;
  return first - second;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function safeImageUrl(value) {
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

function safeCssHexColor(value, fallback = "#e2e8f0") {
  const raw = String(value || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : fallback;
}

function safeCssFontFamily(value) {
  const raw = String(value || "").trim();
  return fontOptions.includes(raw) ? raw : "Arial";
}

function safeExcelCellValue(value) {
  if (typeof value !== "string") return value;
  const trimmedStart = value.replace(/^[\u0000-\u0020]+/, "");
  if (/^[=+\-@\t\r]/.test(trimmedStart)) {
    return `'${value}`;
  }
  return value;
}

function safeExcelRows(rows) {
  return (rows || []).map((row) => (Array.isArray(row) ? row.map((cell) => safeExcelCellValue(cell)) : row));
}

function feeBankInfo(fee) {
  const accountName = String(fee?.bankAccountName || "").trim();
  const bankLine = [fee?.bankName, fee?.bankAccountNo].filter(Boolean).join(" - ");
  return [accountName, bankLine].filter(Boolean).join("\n") || "-";
}

function bankInfoHtml(bankInfo) {
  return String(bankInfo || "-").split("\n").map((line) => escapeHtml(line || "-")).join("<br>");
}

const FEES_REPORT_LAYOUT_TYPE = "fees_report";
const PAYMENTS_DOWNLOAD_EXCEL_LAYOUT_TYPE = "payments_download";
const fontOptions = ["Arial", "Times New Roman", "Georgia", "Calibri", "Verdana", "Trebuchet MS"];
const layoutTokens = [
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
const tokenHelpText = layoutTokens.map((token) => `{${token}}`).join(" ");

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(number, min), max);
}

function defaultFeesReportLayout(school = {}) {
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

function defaultPaymentsExcelLayout(schoolId = "", year = currentYear) {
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

function normalizePaymentsExcelLayout(saved = {}, schoolId = "", year = currentYear) {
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

function defaultFeesReportBlocks(school = {}) {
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

function normalizePdfBlock(saved, defaults, type) {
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

function normalizeFeesReportBlocks(saved = {}, school = {}) {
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

function normalizeFeesReportLayout(saved = {}, school = {}) {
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

function feesReportTokens(reportPreview, year) {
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

function applyFeesReportTokens(text, reportPreview, year) {
  const tokens = feesReportTokens(reportPreview, year);
  return String(text || "").replace(/\{([a-z]+)\}/gi, (match, key) => tokens[key.toLowerCase()] ?? match);
}

function htmlLines(text, reportPreview, year, fallback = "") {
  const value = applyFeesReportTokens(text, reportPreview, year).trim() || fallback;
  return escapeHtml(value)
    .split(/\n+/)
    .map((line) => `<span>${line}</span>`)
    .join("");
}

function lineArray(text, reportPreview, year, fallback = "") {
  const value = applyFeesReportTokens(text, reportPreview, year).trim() || fallback;
  return value.split(/\n+/).filter(Boolean);
}

function useDocument(name, id, enabled = true) {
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

function classOrderValue(item) {
  const explicitIndex = Number(item?.classIndex);
  if (Number.isFinite(explicitIndex)) return explicitIndex;
  const codeIndex = String(item?.classCode || "").match(/class(\d+)/i);
  if (codeIndex) return Number(codeIndex[1]);
  const numeric = Number(item?.numeric ?? item?.classNumeric);
  return Number.isFinite(numeric) ? numeric : Number.MAX_SAFE_INTEGER;
}

function classDisplayId(item) {
  if (!item) return "-";
  const order = classOrderValue(item);
  return item.classCode || (order !== Number.MAX_SAFE_INTEGER ? `class${order}` : item.id || "-");
}

function classOptionLabel(item) {
  if (!item) return "-";
  return `${classDisplayId(item)} - ${item.name || ""}`;
}

function cellText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(cellText).join(" ");
  if (React.isValidElement(value)) return cellText(value.props.children);
  return "";
}

function compareTableCells(a, b) {
  const first = cellText(a).trim();
  const second = cellText(b).trim();
  const firstNumber = Number(first.replace(/[^0-9.-]/g, ""));
  const secondNumber = Number(second.replace(/[^0-9.-]/g, ""));
  if (first && second && Number.isFinite(firstNumber) && Number.isFinite(secondNumber)) {
    return firstNumber - secondNumber;
  }
  return first.localeCompare(second, undefined, { numeric: true, sensitivity: "base" });
}

function studentDisplayName(students, studentId, fallback = "-") {
  return students.find((student) => student.id === studentId)?.fullName || fallback;
}

function feeTypeDisplayName(feeTypes, feeTypeId, fallback = "-") {
  return feeTypes.find((fee) => fee.id === feeTypeId)?.name || fallback;
}

function isTransportFee(fee) {
  return /transport|usafiri/i.test(fee?.name || "");
}

const ROUTE_ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const ROUTE_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function numberToRouteWord(num) {
  const n = Math.max(Math.floor(Number(num) || 1), 1);
  if (n < 20) return ROUTE_ONES[n];
  if (n < 100) {
    const ten = Math.floor(n / 10);
    const rem = n % 10;
    return rem ? `${ROUTE_TENS[ten]}-${ROUTE_ONES[rem]}` : ROUTE_TENS[ten];
  }
  return String(n);
}

function routeNumberLabel(index) {
  return `Route ${numberToRouteWord(index)}`;
}

function schoolRoutesForYear(school, year) {
  const raw = school?.routesByYear?.[String(year)];
  if (!Array.isArray(raw)) return [];
  return [...raw]
    .filter((item) => item && item.id)
    .sort((a, b) => Number(a.routeIndex || 0) - Number(b.routeIndex || 0) || String(a.name || "").localeCompare(String(b.name || "")));
}

function nextRouteNumberMeta(routes = []) {
  const maxIndex = routes.reduce((max, item) => {
    const val = Number(item?.routeIndex);
    return Number.isFinite(val) && val > max ? val : max;
  }, 0);
  const routeIndex = maxIndex + 1;
  return { routeIndex, routeCode: routeNumberLabel(routeIndex) };
}

function feeRequiresRoute(fee, feeNameById = null) {
  if (!fee) return false;
  if (fee.assignRoutes) return true;
  if (feeNameById && fee.feeNameId) {
    return Boolean(feeNameById.get(fee.feeNameId)?.assignRoutes);
  }
  return false;
}

function resolveStudentRoute(student, targetRoutes = [], sourceRoutes = []) {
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

async function commitFirestoreWrites(operations = []) {
  if (!operations.length) return;
  for (let index = 0; index < operations.length; index += 400) {
    const batch = writeBatch(db);
    operations.slice(index, index + 400).forEach((applyOp) => applyOp(batch));
    await batch.commit();
  }
}

async function copySchoolSetupBetweenYears({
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

function classNameForId(classes, classId) {
  return String(classes.find((item) => item.id === classId)?.name || "").trim().toLowerCase();
}

function sameClassByIdOrName(classId, otherClassId, classes = []) {
  if (!classId || !otherClassId) return false;
  if (classId === otherClassId) return true;
  const className = classNameForId(classes, classId);
  return Boolean(className && className === classNameForId(classes, otherClassId));
}

function feeAmountForStudent(fee, student) {
  const customAmount = student?.customFeeAmounts?.[fee.id];
  if (customAmount !== undefined && customAmount !== "") {
    return Number(customAmount || 0);
  }
  if (isTransportFee(fee) && student?.transportAmount !== undefined && student.transportAmount !== "") {
    return Number(student.transportAmount || 0);
  }
  return Number(fee.amount || 0);
}

function allFeeTypesForStudent(feeTypes, student, classes = []) {
  if (!student) return [];
  return feeTypes
    .filter((fee) => sameClassByIdOrName(fee.classId, student.classId, classes))
    .map((fee) => ({ ...fee, amount: feeAmountForStudent(fee, student) }));
}

function feeTypesForStudent(feeTypes, student, classes = []) {
  const fees = allFeeTypesForStudent(feeTypes, student, classes);
  if (!Array.isArray(student?.assignedFeeTypeIds)) return fees;
  const assigned = new Set(student.assignedFeeTypeIds);
  return fees.filter((fee) => assigned.has(fee.id));
}

function isActiveStudent(student) {
  return student?.status !== "inactive";
}

function activeStudentIdSet(students) {
  return new Set(students.filter(isActiveStudent).map((student) => student.id));
}

function buildSchoolFeeIndexes(classes = [], feeTypes = [], payments = [], feeNames = []) {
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

function getAssignableFeeTypesIndexed(indexes, classId) {
  if (!classId) return [];
  const classKey = indexes.classKeyById.get(classId) || "";
  const raw = classKey
    ? (indexes.feeTypesByClassKey.get(classKey) || [])
    : (indexes.feeTypesByClassId.get(classId) || []);
  return raw.filter((fee) => Number(fee.amount || 0) > 0);
}

function getAllFeeTypesForStudentIndexed(indexes, student) {
  if (!student?.classId) return [];
  const classKey = indexes.classKeyById.get(student.classId) || "";
  const raw = classKey
    ? (indexes.feeTypesByClassKey.get(classKey) || [])
    : (indexes.feeTypesByClassId.get(student.classId) || []);
  return raw.map((fee) => ({ ...fee, amount: feeAmountForStudent(fee, student) }));
}

function getStudentFeeTypesIndexed(indexes, student) {
  const fees = getAllFeeTypesForStudentIndexed(indexes, student);
  if (!Array.isArray(student?.assignedFeeTypeIds)) {
    return fees.filter((fee) => Number(fee.amount || 0) > 0);
  }
  const assigned = new Set(student.assignedFeeTypeIds);
  return fees.filter((fee) => assigned.has(fee.id) && Number(fee.amount || 0) > 0);
}

function buildPaymentBreakdown(feeRows) {
  const paymentColumns = feeRows.map((feeRow, index) => ({
    key: feeRow.feeTypeId || `fee-${index}`,
    label: feeRow.feeName || `Fee ${index + 1}`,
  }));
  const columnTotals = Object.fromEntries(paymentColumns.map((column) => [column.key, 0]));
  const rowMap = new Map();
  feeRows.forEach((feeRow, feeIndex) => {
    const feeKey = feeRow.feeTypeId || `fee-${feeIndex}`;
    feeRow.payments.forEach((payment) => {
      const date = payment.date || "-";
      const receiptNo = payment.receiptNo || "-";
      const groupKey = `${date}__${receiptNo}`;
      if (!rowMap.has(groupKey)) {
        rowMap.set(groupKey, {
          key: groupKey,
          rawDate: payment.rawDate,
          date,
          receiptNo,
          amounts: {},
          total: 0,
        });
      }
      const row = rowMap.get(groupKey);
      row.amounts[feeKey] = Number(row.amounts[feeKey] || 0) + Number(payment.amount || 0);
      row.total += Number(payment.amount || 0);
      columnTotals[feeKey] = Number(columnTotals[feeKey] || 0) + Number(payment.amount || 0);
    });
  });
  const paymentRows = Array.from(rowMap.values()).sort((a, b) => compareDates(b.rawDate, a.rawDate));
  return {
    paymentColumns,
    paymentRows,
    paymentColumnTotals: columnTotals,
    paymentGrandTotal: paymentRows.reduce((sum, row) => sum + Number(row.total || 0), 0),
  };
}

function reportBalanceDisplay(value) {
  const amount = Number(value || 0);
  return amount < 0 ? `(${money.format(Math.abs(amount))})` : money.format(amount);
}

function reportPaymentsTop(layoutData, previewData) {
  const summary = layoutData?.blocks?.summary;
  const payments = layoutData?.blocks?.payments;
  if (!summary || !payments || summary.hidden) return Number(payments?.y || 0);
  const savedGap = Math.max(Number(payments.y || 0) - (Number(summary.y || 0) + 60), 8);
  const rowCount = Math.max(previewData?.feeRows?.length || 0, 1);
  return Number(summary.y || 0) + 30 + rowCount * 30 + 30 + savedGap;
}

function renderBankInfo(bankInfo) {
  return String(bankInfo || "-").split("\n").map((line, index) => (
    <React.Fragment key={`${line}-${index}`}>
      {index > 0 && <br />}
      {line || "-"}
    </React.Fragment>
  ));
}

function feePeriodTarget(feeName, feeAmount, periodIndex) {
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

function termName(period, index) {
  const savedName = typeof period === "string" ? period : period?.name;
  if (!savedName) return `Term ${index + 1}`;
  return String(savedName).replace(/^Period\b/i, "Term");
}

function currentTermIndex(periods) {
  const currentMonth = monthOptions[new Date().getMonth()];
  const index = periods.findIndex((period) => Array.isArray(period?.months) && period.months.includes(currentMonth));
  return index >= 0 ? index : 0;
}

function studentPromotionPayload(student, classId, nextYear, resolvedRoute = null) {
  const {
    id,
    createdAt,
    updatedAt,
    deactivatedAt,
    importedFrom,
    assignedFeeTypeIds,
    customFeeAmounts,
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

function defaultPaymentPeriods(count, feeNames = []) {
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

function defaultFeePaymentPeriods(count) {
  return defaultPaymentPeriods(count, []).map((period) => ({
    ...period,
    amount: "",
  }));
}

function normalizePaymentPeriods(setting, feeNames = []) {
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

function periodMonthLocked(periods, month, periodIndex) {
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

function periodOrderError(periods) {
  for (let index = 0; index < periods.length; index += 1) {
    const period = periods[index];
    const invalidMonth = period.months.find((month) => periodMonthLocked(periods, month, index));
    if (invalidMonth) return `${termName(period, index)} cannot use ${invalidMonth}. Terms must follow month order without going backwards.`;
  }
  return "";
}

function parseCsv(text) {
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

function normalizeCsvKey(value) {
  return String(value || "").trim().toLowerCase();
}

function csvValue(row, headerMap, names) {
  const keys = Array.isArray(names) ? names : [names];
  for (const name of keys) {
    const index = headerMap.get(normalizeCsvKey(name));
    if (index !== undefined) return String(row[index] || "").trim();
  }
  return "";
}

function parseImportAmount(value) {
  const normalized = String(value || "").replace(/[^0-9.-]/g, "");
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : 0;
}

function parseImportDate(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(Math.round((value - 25569) * 86400 * 1000));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const text = String(value).trim();
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T12:00:00`) : new Date(text);
  return Number.isNaN(isoDate.getTime()) ? null : isoDate;
}

function downloadStudentTemplate(feeNames = []) {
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

function downloadSingleFeePaymentTemplate(feeName) {
  if (!feeName) return;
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

async function rowsFromStudentFile(file) {
  if (!file) throw new Error("Choose a file first.");
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("Uploaded spreadsheet exceeds the 15MB size limit.");
  }
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "csv") {
    return parseCsv(await file.text());
  }

  if (extension === "xls" || extension === "xlsx") {
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    return XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], { header: 1, defval: "" });
  }

  throw new Error("Upload CSV, XLS, or XLSX file only.");
}

function App() {
  const { loading, user, profile, error: authProfileError } = useAuthProfile();
  const [activeModule, setActiveModule] = useState(() => getLocalActiveModule());
  const [installState, setInstallState] = useState({ loading: true, status: null });
  const [installNotice, setInstallNotice] = useState("");

  useEffect(() => {
    let active = true;
    getInstallStatus()
      .then((status) => {
        if (active) setInstallState({ loading: false, status });
      })
      .catch(() => {
        if (active) setInstallState({ loading: false, status: { installed: false, provider: "none" } });
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    const activeDocId = profile?.docId || profile?.uid || user.uid;
    let timeoutId = null;
    let lastSeenUpdate = 0;
    const resetTimer = () => {
      if (timeoutId) clearTimeout(timeoutId);
      const now = Date.now();
      if (now - lastSeenUpdate > 60 * 1000) {
        lastSeenUpdate = now;
        updateDoc(doc(db, "users", activeDocId), { lastSeenAt: serverTimestamp() }).catch(() => {});
      }
      timeoutId = setTimeout(() => {
        logoutUser("idle_timeout", activeDocId);
      }, IDLE_LOGOUT_MS);
    };
    const events = ["mousemove", "mousedown", "click", "keydown", "input", "touchstart", "scroll", "focus"];
    events.forEach((eventName) => window.addEventListener(eventName, resetTimer, { passive: true }));
    resetTimer();
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      events.forEach((eventName) => window.removeEventListener(eventName, resetTimer));
    };
  }, [user]);

  useEffect(() => {
    if (!user && activeModule) {
      clearLocalActiveModule();
      setActiveModule("");
    }
  }, [activeModule, user]);

  if (loading || installState.loading) return <Splash />;
  if (installState.status?.backendMissing) {
    return (
      <BackendConnectGate
        installStatus={installState.status}
        onConnected={async () => {
          clearInstallCaches();
          const fresh = await getInstallStatus(true);
          setInstallState({ loading: false, status: fresh });
          return fresh;
        }}
      />
    );
  }
  if (authProfileError) return <AuthLoadError message={authProfileError} />;
  if (installState.status && !installState.status.installed && !user) {
    return (
      <FirstInstallWizard
        installStatus={installState.status}
        onRefreshInstallStatus={async () => {
          clearInstallCaches();
          const fresh = await getInstallStatus(true);
          setInstallState({ loading: false, status: fresh });
          return fresh;
        }}
        onInstalled={async (res) => {
          clearInstallCaches();
          const fresh = await getInstallStatus(true);
          setInstallState({ loading: false, status: fresh });
          if (res?.keptExistingSuperAdmin) {
            setInstallNotice("Installation complete. Sign in with your existing Super Admin credentials.");
          } else {
            setInstallNotice("");
          }
        }}
      />
    );
  }
  if (!user) {
    return (
      <AuthScreen
        installStatus={installState.status}
        installNotice={installNotice}
        onRefreshInstallStatus={async () => {
          clearInstallCaches();
          const fresh = await getInstallStatus(true);
          setInstallState({ loading: false, status: fresh });
          return fresh;
        }}
      />
    );
  }
  if (profile?.status === "pending_token") return <TokenGate user={user} profile={profile} />;
  if (profile?.status === "token_verified") return <PendingApproval profile={profile} tokenVerified />;
  if (!profile || profile.status !== "approved") return <PendingApproval profile={profile} />;

  function chooseModule(moduleKey) {
    setLocalActiveModule(moduleKey);
    setActiveModule(moduleKey);
  }

  function leaveModule() {
    clearLocalActiveModule();
    setActiveModule("");
  }

  const isApprovedSuperAdmin = profile?.role === "super_admin" && profile?.status === "approved";

  return (
    <>
      {isApprovedSuperAdmin && <SuperAdminSyncAdvisor profile={profile} />}
      {!canAccessModule(activeModule, profile) ? (
        <ModuleChooser user={user} profile={profile} onChoose={chooseModule} />
      ) : (
        <Dashboard user={user} profile={profile} activeModule={activeModule} onModuleBack={leaveModule} />
      )}
    </>
  );
}

const SYNC_COLLECTION_LABELS = {
  schools: "Schools",
  users: "Users",
  accessTokens: "Access Tokens",
  classes: "Classes",
  feeNames: "Fee Names",
  bankAccounts: "Bank Accounts",
  feeTypes: "Fee Types",
  students: "Students",
  payments: "Payments",
  payrollEmployees: "Payroll Employees",
  payrollSettings: "Payroll Settings",
  payrollContributions: "Payroll Contributions",
  payrollLoans: "Payroll Loans",
  payrolls: "Payroll Runs",
  pdfLayouts: "PDF Layouts",
  excelLayouts: "Excel Layouts",
  activityLogs: "Activity Logs",
  systemSettings: "System Settings",
  setupRegistrations: "Setup Registrations",
};

function formatSyncCollectionName(name) {
  return SYNC_COLLECTION_LABELS[name] || name;
}

function formatSyncTimestampLabel(iso, ms) {
  const num = Number(ms || 0);
  if (!iso && !num) return "Unknown (No timestamp)";
  const dt = new Date(iso || num);
  if (Number.isNaN(dt.getTime())) return iso || "Unknown";
  return dt.toLocaleString();
}

function summarizeConflictRecord(summary) {
  if (!summary || typeof summary !== "object") return "{}";
  const preferredKeys = [
    "fullName",
    "name",
    "staffName",
    "studentName",
    "email",
    "role",
    "status",
    "schoolId",
    "year",
    "className",
    "amount",
    "receiptNo",
    "paidAt",
    "updatedAt",
    "createdAt",
  ];
  const lines = [];
  for (const k of preferredKeys) {
    if (summary[k] !== undefined && summary[k] !== null && summary[k] !== "") {
      lines.push(`${k}: ${typeof summary[k] === "object" ? JSON.stringify(summary[k]) : String(summary[k])}`);
    }
  }
  if (lines.length === 0) {
    Object.entries(summary)
      .slice(0, 6)
      .forEach(([k, v]) => {
        if (v !== undefined && v !== null && k !== "passwordHash") {
          lines.push(`${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
        }
      });
  }
  return lines.join("\n");
}

function renderCollectionBreakdownChips(byCollection) {
  const entries = Object.entries(byCollection || {}).filter(([, count]) => Number(count || 0) > 0);
  if (entries.length === 0) return null;
  return (
    <div className="sync-collection-pills">
      {entries.map(([col, count]) => (
        <span key={col} className="sync-collection-chip">
          <span>{formatSyncCollectionName(col)}</span>
          <strong>{count}</strong>
        </span>
      ))}
    </div>
  );
}

function SyncProgressCard({ progress, compact = false }) {
  if (!progress) return null;
  const pct = Math.max(0, Math.min(100, Math.round(Number(progress.percent || 0))));
  const isComplete = !progress.active && pct >= 100;
  const processedNum = Number(progress.processed || 0);
  const totalNum = Number(progress.total || 0);
  const hasCount = totalNum > 0;
  const targetLabel = Array.isArray(progress.targets) && progress.targets.length
    ? progress.targets.join(" + ")
    : "Primary SQL + SQLite";

  return (
    <div
      className={`sync-progress-card ${isComplete ? "is-complete" : ""}`}
      style={compact ? { padding: "8px 12px", gap: 6 } : undefined}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <div className="sync-progress-header">
        <div className="sync-progress-targets">
          {progress.active ? <Loader small /> : <CheckCircle2 size={15} style={{ color: "#16a34a" }} />}
          <strong>{progress.stage || (progress.active ? "Syncing..." : "Sync complete.")}</strong>
        </div>
        <span className="sync-progress-percent">{pct}%</span>
      </div>
      <div className="sync-progress-track">
        <div className="sync-progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="sync-progress-meta">
        <span>Target: <strong>{targetLabel}</strong></span>
        <span>
          {hasCount ? `${processedNum.toLocaleString()} / ${totalNum.toLocaleString()}` : ""}
          {progress.detail ? `${hasCount ? " • " : ""}${progress.detail}` : ""}
        </span>
      </div>
    </div>
  );
}

function SuperAdminSyncAdvisor({ profile }) {
  const isSuperApproved = profile?.role === "super_admin" && profile?.status === "approved";

  const [scanData, setScanData] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [scanError, setScanError] = useState("");
  const [execError, setExecError] = useState("");
  const [execSuccess, setExecSuccess] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [bannerHidden, setBannerHidden] = useState(false);
  const [syncProgress, setSyncProgress] = useState(() => getCurrentSyncProgress());

  const [approvePrimaryToBackup, setApprovePrimaryToBackup] = useState(false);
  const [approveBackupToPrimary, setApproveBackupToPrimary] = useState(false);
  const [primaryBackupResolutions, setPrimaryBackupResolutions] = useState({});

  const [approveFirestoreToLocal, setApproveFirestoreToLocal] = useState(false);
  const [firestoreWriteToPrimary, setFirestoreWriteToPrimary] = useState(true);
  const [firestoreWriteToSqlite, setFirestoreWriteToSqlite] = useState(true);
  const [approveLocalToFirestore, setApproveLocalToFirestore] = useState(false);
  const [localSourceForFirestorePush, setLocalSourceForFirestorePush] = useState("primary");
  const [firestoreLocalResolutions, setFirestoreLocalResolutions] = useState({});

  const [customRouteEnabled, setCustomRouteEnabled] = useState(false);
  const [customSourceDb, setCustomSourceDb] = useState("firestore");
  const [customTargetPrimary, setCustomTargetPrimary] = useState(true);
  const [customTargetSqlite, setCustomTargetSqlite] = useState(true);
  const [customTargetFirestore, setCustomTargetFirestore] = useState(false);

  const runScanRef = useRef(null);
  const dismissStorageKey = `sfsSyncPromptDismissed:${profile?.uid || "anon"}:${profile?.activeSessionId || "default"}`;

  useEffect(() => {
    if (!isSuperApproved) return undefined;
    const unsub = subscribeSyncProgress((prog) => {
      if (prog.kind !== "bg") {
        setSyncProgress(prog);
      }
    });
    return () => {
      unsub();
    };
  }, [isSuperApproved]);

  function applyScanSelections(nextScan) {
    const p2b = nextScan?.primaryToBackup;
    setApprovePrimaryToBackup(Boolean(p2b?.available && p2b?.onlyInExternalCount > 0));
    setApproveBackupToPrimary(Boolean(p2b?.available && p2b?.onlyInMirrorCount > 0));
    const p2bRes = {};
    (p2b?.conflicts || []).forEach((c) => {
      p2bRes[c.key] = c.recommendedWinner === "tie" ? "skip" : "latest";
    });
    setPrimaryBackupResolutions(p2bRes);

    const fs = nextScan?.firestorePartner;
    setApproveFirestoreToLocal(Boolean(fs && fs.onlyInExternalCount > 0));
    setFirestoreWriteToPrimary(Boolean(p2b?.available));
    setFirestoreWriteToSqlite(true);
    setApproveLocalToFirestore(Boolean(fs && fs.onlyInMirrorCount > 0));
    setLocalSourceForFirestorePush(p2b?.available ? "primary" : "sqlite");
    const fsRes = {};
    (fs?.conflicts || []).forEach((c) => {
      fsRes[c.key] = c.recommendedWinner === "tie" ? "skip" : "latest";
    });
    setFirestoreLocalResolutions(fsRes);

    if (fs) {
      setCustomSourceDb("firestore");
      setCustomTargetPrimary(Boolean(p2b?.available));
      setCustomTargetSqlite(true);
      setCustomTargetFirestore(false);
    } else if (p2b?.available) {
      setCustomSourceDb("primary");
      setCustomTargetPrimary(false);
      setCustomTargetSqlite(true);
      setCustomTargetFirestore(false);
    } else {
      setCustomSourceDb("sqlite");
      setCustomTargetPrimary(false);
      setCustomTargetSqlite(false);
      setCustomTargetFirestore(Boolean(nextScan?.firestoreConfigured));
    }
  }

  async function runDatabaseScan({ interactiveSignIn = false, forceOpen = false } = {}) {
    if (!isSuperApproved || scanning || executing) return;
    setScanning(true);
    setScanError("");
    setExecError("");
    if (forceOpen) {
      setExecSuccess("");
      setModalOpen(true);
      setBannerHidden(false);
    }
    try {
      const nextScan = await scanAllDatabasesForSuperAdmin({
        interactiveSignIn,
        onProgress: (prog) => setSyncProgress(prog),
      });
      setScanData(nextScan);
      applyScanSelections(nextScan);
    } catch (err) {
      setScanError(err?.message || "Failed to inspect database differences.");
      if (forceOpen) {
        setModalOpen(true);
      }
    } finally {
      setScanning(false);
    }
  }

  runScanRef.current = runDatabaseScan;

  useEffect(() => {
    if (!isSuperApproved) return undefined;
    function onOpenRequested(event) {
      runScanRef.current?.({
        interactiveSignIn: Boolean(event?.detail?.interactiveSignIn),
        forceOpen: true,
      });
    }
    window.addEventListener("sfs-open-sync-review", onOpenRequested);
    return () => window.removeEventListener("sfs-open-sync-review", onOpenRequested);
  }, [isSuperApproved]);

  if (!isSuperApproved) {
    return null;
  }

  function handleDismissModal() {
    setModalOpen(false);
    try {
      window.sessionStorage.setItem(dismissStorageKey, "1");
    } catch {
      // Ignore sessionStorage errors
    }
  }

  function setAllConflictsChoice(pairKey, choice) {
    if (pairKey === "primary") {
      const next = {};
      (scanData?.primaryToBackup?.conflicts || []).forEach((c) => {
        next[c.key] = choice;
      });
      setPrimaryBackupResolutions(next);
    } else {
      const next = {};
      (scanData?.firestorePartner?.conflicts || []).forEach((c) => {
        next[c.key] = choice;
      });
      setFirestoreLocalResolutions(next);
    }
  }

  async function handleConfirmExecuteSync() {
    if (!scanData || executing) return;
    setExecuting(true);
    setExecError("");
    setExecSuccess("");
    try {
      const p2bAvail = Boolean(scanData?.primaryToBackup?.available);
      let payload;

      if (customRouteEnabled) {
        if (customSourceDb === "firestore") {
          payload = {
            approvePrimaryToBackup: false,
            approveBackupToPrimary: false,
            primaryBackupResolutions: {},
            firestoreSnapshot: scanData.firestoreSnapshot || null,
            approveFirestoreToLocal: Boolean(customTargetPrimary || customTargetSqlite),
            firestoreWriteToPrimary: Boolean(p2bAvail && customTargetPrimary),
            firestoreWriteToSqlite: Boolean(customTargetSqlite),
            forceAllFirestoreToTargets: true,
            approveLocalToFirestore: false,
            forceAllLocalToFirestore: false,
            firestoreLocalResolutions: {},
          };
        } else if (customSourceDb === "primary") {
          payload = {
            approvePrimaryToBackup: Boolean(p2bAvail && customTargetSqlite),
            approveBackupToPrimary: false,
            forceAllPrimaryToBackup: Boolean(p2bAvail && customTargetSqlite),
            primaryBackupResolutions: {},
            firestoreSnapshot: scanData.firestoreSnapshot || null,
            approveFirestoreToLocal: false,
            approveLocalToFirestore: Boolean(customTargetFirestore),
            forceAllLocalToFirestore: Boolean(customTargetFirestore),
            localSourceForFirestorePush: "primary",
            firestoreLocalResolutions: {},
          };
        } else {
          payload = {
            approvePrimaryToBackup: false,
            approveBackupToPrimary: Boolean(p2bAvail && customTargetPrimary),
            forceAllBackupToPrimary: Boolean(p2bAvail && customTargetPrimary),
            primaryBackupResolutions: {},
            firestoreSnapshot: scanData.firestoreSnapshot || null,
            approveFirestoreToLocal: false,
            approveLocalToFirestore: Boolean(customTargetFirestore),
            forceAllLocalToFirestore: Boolean(customTargetFirestore),
            localSourceForFirestorePush: "sqlite",
            firestoreLocalResolutions: {},
          };
        }
      } else {
        payload = {
          approvePrimaryToBackup,
          approveBackupToPrimary,
          primaryBackupResolutions,
          firestoreSnapshot: scanData.firestoreSnapshot || null,
          approveFirestoreToLocal: Boolean(
            approveFirestoreToLocal && (firestoreWriteToPrimary || firestoreWriteToSqlite),
          ),
          firestoreWriteToPrimary: Boolean(p2bAvail && firestoreWriteToPrimary),
          firestoreWriteToSqlite: Boolean(firestoreWriteToSqlite),
          approveLocalToFirestore,
          localSourceForFirestorePush,
          firestoreLocalResolutions,
        };
      }

      const result = await executeApprovedDatabaseSync({
        ...payload,
        interactiveSignIn: true,
        onProgress: (prog) => setSyncProgress(prog),
      });

      const parts = [];
      if (result.primaryBackupResult) {
        parts.push(
          `${scanData.primaryToBackup?.primaryLabel || "Primary"} <-> SQLite: ${result.primaryBackupResult.pushedToPrimaryCount || 0} saved to Primary, ${result.primaryBackupResult.pulledUpserts || 0} saved to SQLite`,
        );
      }
      if (result.firestoreSyncResult || result.pushedToFirestore > 0) {
        const toPrimary = Number(result.firestoreSyncResult?.copiedToPrimaryCount || 0);
        const toSqlite = Number(result.firestoreSyncResult?.copiedToSqliteCount || 0);
        const updated = Number(result.firestoreSyncResult?.updatedLocalFromConflicts || 0);
        const toFs = Number(result.pushedToFirestore || 0);
        parts.push(
          `Firestore Sync: ${toPrimary} to ${scanData.primaryToBackup?.primaryLabel || "Primary"}, ${toSqlite} to SQLite${updated ? `, ${updated} merged` : ""}, ${toFs} to Cloud Firestore`,
        );
      }
      const summaryMsg = parts.length > 0
        ? `Sync complete (${parts.join(" • ")}).`
        : "Sync complete (no changes required).";
      setExecSuccess(summaryMsg);

      window.dispatchEvent(new CustomEvent("sfs-databases-synced", { detail: { ...result, message: summaryMsg } }));

      const refreshed = await scanAllDatabasesForSuperAdmin({ interactiveSignIn: false }).catch(() => null);
      if (refreshed) {
        setScanData(refreshed);
        applyScanSelections(refreshed);
      }
    } catch (err) {
      setExecError(err?.message || "Failed to synchronize databases.");
    } finally {
      setExecuting(false);
    }
  }

  const p2b = scanData?.primaryToBackup;
  const fs = scanData?.firestorePartner;
  const needsBanner =
    !bannerHidden &&
    !modalOpen &&
    Boolean(scanData?.firestoreAuthRequired || scanData?.firestoreReadError || scanData?.anyPendingSync);

  const hasCustomWork = Boolean(
    customRouteEnabled &&
      ((customTargetPrimary && p2b?.available && customSourceDb !== "primary") ||
        (customTargetSqlite && customSourceDb !== "sqlite") ||
        (customTargetFirestore && scanData?.firestoreSnapshot && customSourceDb !== "firestore")),
  );

  const hasSelectedWork = Boolean(
    hasCustomWork ||
      (!customRouteEnabled &&
        ((p2b?.available &&
          (approvePrimaryToBackup ||
            approveBackupToPrimary ||
            Object.values(primaryBackupResolutions).some((v) => v && v !== "skip"))) ||
          (fs &&
            ((approveFirestoreToLocal && (firestoreWriteToPrimary || firestoreWriteToSqlite)) ||
              approveLocalToFirestore ||
              Object.values(firestoreLocalResolutions).some((v) => v && v !== "skip"))))),
  );

  return (
    <>

      {needsBanner && (
        <div className="sync-advisor-banner" role="region" aria-label="Database synchronization status for Super Admin">
          <div className="sync-advisor-banner-info">
            <AlertTriangle size={18} style={{ color: "var(--warning)", flexShrink: 0 }} />
            <div>
              <strong>Database Inspection (Super Admin Only): </strong>
              {scanData?.firestoreAuthRequired ? (
                <span>
                  Cloud Firestore (<code>{scanData.firestoreProjectId || "Firebase"}</code>) is connected, but you need to sign in with the Firebase Super Admin Google account to inspect and sync all your existing data.
                </span>
              ) : scanData?.firestoreReadError ? (
                <span>{scanData.firestoreReadError}</span>
              ) : (
                <span>
                  There are records awaiting your approval to sync across databases (
                  {p2b?.hasDifferences ? `${p2b.onlyInExternalCount + p2b.onlyInMirrorCount} missing, ${p2b.conflictCount} conflicts Primary/SQLite` : ""}
                  {p2b?.hasDifferences && fs?.hasDifferences ? " • " : ""}
                  {fs?.hasDifferences ? `${fs.onlyInExternalCount + fs.onlyInMirrorCount} missing, ${fs.conflictCount} conflicts Firestore/Local` : ""}
                  ).
                </span>
              )}
            </div>
          </div>
          <div className="sync-advisor-banner-actions">
            {scanData?.firestoreAuthRequired && (
              <button
                type="button"
                className="action-button primary compact-button"
                onClick={() => runDatabaseScan({ interactiveSignIn: true, forceOpen: true })}
                disabled={scanning}
              >
                {scanning ? <Loader small /> : <RefreshCw size={14} />}
                Sign In &amp; Check Firestore
              </button>
            )}
            <button
              type="button"
              className="action-button secondary-button compact-button"
              onClick={() => setModalOpen(true)}
              disabled={scanning}
            >
              <Database size={14} /> Review &amp; Sync Now
            </button>
            <button
              type="button"
              className="action-button secondary-button compact-button"
              onClick={() => setBannerHidden(true)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {modalOpen && (
        <Modal
          title="Database Sync Review & Approval (Super Admin Only)"
          onClose={() => !executing && handleDismissModal()}
        >
          <div className="sync-review-modal">
            <p className="notice" style={{ margin: 0 }}>
              Manual Sync &amp; Inspection (Super Admin Only). Inspect connected databases and choose exact target
              database(s) to save into without deleting records.
            </p>

            {(scanning || executing || syncProgress?.active || (execSuccess && syncProgress?.phase === "done")) && syncProgress && (
              <SyncProgressCard progress={syncProgress} />
            )}

            {scanning && !scanData && (
              <div className="loading-state-box">
                <Loader />
                <span>Scanning connected databases...</span>
              </div>
            )}

            {scanData?.dbTotals && !scanning && (
              <div className="backup-button-grid" style={{ gap: 8 }}>
                {p2b?.available && (
                  <div className="backup-card" style={{ padding: 10 }}>
                    <strong>{p2b.primaryLabel} (Primary DB)</strong>
                    <small>
                      <strong>{Number(scanData.dbTotals.primary || 0).toLocaleString()}</strong> actual records
                    </small>
                  </div>
                )}
                <div className="backup-card" style={{ padding: 10 }}>
                  <strong>Local SQLite Backup</strong>
                  <small>
                    <strong>{Number(scanData.dbTotals.sqlite || 0).toLocaleString()}</strong> actual records
                  </small>
                </div>
                {scanData.firestoreConfigured && (
                  <div className="backup-card" style={{ padding: 10 }}>
                    <strong>Cloud Firestore ({scanData.firestoreProjectId || "Firebase"})</strong>
                    <small>
                      {scanData.dbTotals.firestore !== null && scanData.dbTotals.firestore !== undefined
                        ? <><strong>{Number(scanData.dbTotals.firestore).toLocaleString()}</strong> actual records</>
                        : "Sign in to inspect"}
                    </small>
                  </div>
                )}
              </div>
            )}

            {scanError && <p className="error" style={{ margin: 0 }}>{scanError}</p>}
            {execError && <p className="error" style={{ margin: 0 }}>{execError}</p>}
            {execSuccess && <p className="success" style={{ margin: 0 }}>{execSuccess}</p>}

            {scanData && !scanning && (
              <div className="sync-pair-card">
                <div className="sync-pair-header" style={{ borderBottom: customRouteEnabled ? undefined : "none", paddingBottom: customRouteEnabled ? undefined : 0 }}>
                  <div>
                    <strong>Save Data from Any Source to Selected Target Database(s)</strong>
                    <div className="sync-pair-counts">
                      Optional override to copy all records from a chosen source DB into any selected target DB(s)
                    </div>
                  </div>
                  <label className="sync-direction-option" style={{ margin: 0, padding: "4px 10px" }}>
                    <input
                      type="checkbox"
                      checked={customRouteEnabled}
                      onChange={(e) => setCustomRouteEnabled(e.target.checked)}
                      disabled={executing}
                    />
                    <span>Choose Custom Targets</span>
                  </label>
                </div>

                {customRouteEnabled && (
                  <div style={{ display: "grid", gap: 10 }}>
                    <label>
                      Source Database (Read From)
                      <select
                        value={customSourceDb}
                        onChange={(e) => setCustomSourceDb(e.target.value)}
                        disabled={executing}
                      >
                        {scanData.firestoreSnapshot && (
                          <option value="firestore">
                            Cloud Firestore ({Number(scanData.dbTotals?.firestore || 0).toLocaleString()} records)
                          </option>
                        )}
                        {p2b?.available && (
                          <option value="primary">
                            {p2b.primaryLabel} ({Number(scanData.dbTotals?.primary || 0).toLocaleString()} records)
                          </option>
                        )}
                        <option value="sqlite">
                          Local SQLite Backup ({Number(scanData.dbTotals?.sqlite || 0).toLocaleString()} records)
                        </option>
                      </select>
                    </label>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                      {p2b?.available && customSourceDb !== "primary" && (
                        <label className="sync-direction-option" style={{ flex: "1 1 200px" }}>
                          <input
                            type="checkbox"
                            checked={customTargetPrimary}
                            onChange={(e) => setCustomTargetPrimary(e.target.checked)}
                            disabled={executing}
                          />
                          <span>Save to <strong>{p2b.primaryLabel}</strong></span>
                        </label>
                      )}
                      {customSourceDb !== "sqlite" && (
                        <label className="sync-direction-option" style={{ flex: "1 1 200px" }}>
                          <input
                            type="checkbox"
                            checked={customTargetSqlite}
                            onChange={(e) => setCustomTargetSqlite(e.target.checked)}
                            disabled={executing}
                          />
                          <span>Save to <strong>Local SQLite Backup</strong></span>
                        </label>
                      )}
                      {scanData.firestoreSnapshot && customSourceDb !== "firestore" && (
                        <label className="sync-direction-option" style={{ flex: "1 1 200px" }}>
                          <input
                            type="checkbox"
                            checked={customTargetFirestore}
                            onChange={(e) => setCustomTargetFirestore(e.target.checked)}
                            disabled={executing}
                          />
                          <span>Save to <strong>Cloud Firestore</strong></span>
                        </label>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {scanData?.firestoreConfigured && (scanData.firestoreAuthRequired || scanData.firestoreReadError) && (
              <div className="sync-pair-card">
                <div className="sync-pair-header">
                  <div>
                    <strong>Cloud Firestore ({scanData.firestoreProjectId || "Firebase"})</strong>
                    <div className="sync-pair-counts">
                      {scanData.firestoreSignedInEmail
                        ? `Current account: ${scanData.firestoreSignedInEmail}`
                        : "Not signed in to Firebase Google Auth to inspect Firestore data yet"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="action-button primary compact-button"
                    onClick={() => runDatabaseScan({ interactiveSignIn: true, forceOpen: true })}
                    disabled={scanning || executing}
                  >
                    {scanning ? <Loader small /> : <KeyRound size={14} />}
                    {scanData.firestoreAuthRequired ? "Sign In with Google to Check Firestore" : "Switch Account / Re-check"}
                  </button>
                </div>
                {scanData.firestoreReadError && <p className="error" style={{ margin: 0 }}>{scanData.firestoreReadError}</p>}
              </div>
            )}

            {!customRouteEnabled && p2b?.available && (
              <div className="sync-pair-card">
                <div className="sync-pair-header">
                  <div>
                    <strong>{p2b.primaryLabel} &lt;-&gt; {p2b.backupLabel}</strong>
                    <div className="sync-pair-counts">
                      <span>{p2b.primaryLabel}: <strong>{p2b.externalTotalRecords.toLocaleString()}</strong> records</span>
                      <span>•</span>
                      <span>{p2b.backupLabel}: <strong>{p2b.mirrorTotalRecords.toLocaleString()}</strong> records</span>
                    </div>
                  </div>
                  {!p2b.hasDifferences && (
                    <span className="sync-newer-badge">100% In Sync</span>
                  )}
                </div>

                {p2b.onlyInExternalCount > 0 && (
                  <label className="sync-direction-option">
                    <input
                      type="checkbox"
                      checked={approvePrimaryToBackup}
                      onChange={(e) => setApprovePrimaryToBackup(e.target.checked)}
                      disabled={executing}
                    />
                    <div>
                      <strong>
                        {p2b.primaryLabel} has {p2b.onlyInExternalCount.toLocaleString()} record(s) not in {p2b.backupLabel} — Save to {p2b.backupLabel}?
                      </strong>
                      {renderCollectionBreakdownChips(p2b.onlyInExternalByCollection)}
                    </div>
                  </label>
                )}

                {p2b.onlyInMirrorCount > 0 && (
                  <label className="sync-direction-option">
                    <input
                      type="checkbox"
                      checked={approveBackupToPrimary}
                      onChange={(e) => setApproveBackupToPrimary(e.target.checked)}
                      disabled={executing}
                    />
                    <div>
                      <strong>
                        {p2b.backupLabel} has {p2b.onlyInMirrorCount.toLocaleString()} record(s) not in {p2b.primaryLabel} — Save to {p2b.primaryLabel}?
                      </strong>
                      {renderCollectionBreakdownChips(p2b.onlyInMirrorByCollection)}
                    </div>
                  </label>
                )}

                {p2b.conflictCount > 0 && (
                  <div style={{ display: "grid", gap: 10 }}>
                    <div className="sync-pair-header" style={{ borderBottom: "none", paddingBottom: 0 }}>
                      <strong>
                        {p2b.conflictCount} Conflicting / Duplicate Record(s) — Choose which version to keep based on Last Updated:
                      </strong>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="action-button secondary-button compact-button"
                          onClick={() => setAllConflictsChoice("primary", "latest")}
                          disabled={executing}
                        >
                          Use Latest for All
                        </button>
                        <button
                          type="button"
                          className="action-button secondary-button compact-button"
                          onClick={() => setAllConflictsChoice("primary", "skip")}
                          disabled={executing}
                        >
                          Skip All
                        </button>
                      </div>
                    </div>
                    <div className="sync-conflict-list">
                      {p2b.conflicts.map((conflict) => {
                        const choice = primaryBackupResolutions[conflict.key] || "skip";
                        return (
                          <div key={conflict.key} className="sync-conflict-card">
                            <div className="sync-conflict-top">
                              <div>
                                <strong>{formatSyncCollectionName(conflict.collectionName)}: {conflict.displayLabel}</strong>
                                <div className="sync-pair-counts">ID: <code>{conflict.docId}</code></div>
                              </div>
                              <select
                                value={choice}
                                onChange={(e) =>
                                  setPrimaryBackupResolutions((prev) => ({ ...prev, [conflict.key]: e.target.value }))
                                }
                                disabled={executing}
                              >
                                <option value="latest">
                                  Update older with newest Last Update (
                                  {conflict.recommendedWinner === "external"
                                    ? p2b.primaryLabel
                                    : conflict.recommendedWinner === "mirror"
                                      ? p2b.backupLabel
                                      : "Equal"}
                                  )
                                </option>
                                <option value="external">Use {p2b.primaryLabel} data</option>
                                <option value="mirror">Use {p2b.backupLabel} data</option>
                                <option value="skip">Keep unchanged (Skip)</option>
                              </select>
                            </div>
                            <div className="sync-conflict-grid">
                              <div className={`sync-side-box ${conflict.recommendedWinner === "external" ? "is-newer" : ""}`}>
                                <div className="sync-side-meta">
                                  <span>{p2b.primaryLabel}</span>
                                  {conflict.recommendedWinner === "external" && <span className="sync-newer-badge">Newer Last Update</span>}
                                </div>
                                <div>Last Updated: <strong>{formatSyncTimestampLabel(conflict.externalUpdatedAtIso, conflict.externalUpdatedAtMs)}</strong></div>
                                <pre className="sync-side-fields">{summarizeConflictRecord(conflict.externalSummary)}</pre>
                              </div>
                              <div className={`sync-side-box ${conflict.recommendedWinner === "mirror" ? "is-newer" : ""}`}>
                                <div className="sync-side-meta">
                                  <span>{p2b.backupLabel}</span>
                                  {conflict.recommendedWinner === "mirror" && <span className="sync-newer-badge">Newer Last Update</span>}
                                </div>
                                <div>Last Updated: <strong>{formatSyncTimestampLabel(conflict.mirrorUpdatedAtIso, conflict.mirrorUpdatedAtMs)}</strong></div>
                                <pre className="sync-side-fields">{summarizeConflictRecord(conflict.mirrorSummary)}</pre>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {!customRouteEnabled && fs && (
              <div className="sync-pair-card">
                <div className="sync-pair-header">
                  <div>
                    <strong>Cloud Firestore ({fs.projectId || scanData.firestoreProjectId || "Firebase"}) &lt;-&gt; {fs.localLabel}</strong>
                    <div className="sync-pair-counts">
                      <span>Cloud Firestore: <strong>{fs.externalTotalRecords.toLocaleString()}</strong> records</span>
                      <span>•</span>
                      <span>{fs.localLabel}: <strong>{fs.mirrorTotalRecords.toLocaleString()}</strong> records</span>
                    </div>
                  </div>
                  {!fs.hasDifferences && (
                    <span className="sync-newer-badge">100% In Sync</span>
                  )}
                </div>

                {fs.onlyInExternalCount > 0 && (
                  <div style={{ display: "grid", gap: 6 }}>
                    <label className="sync-direction-option">
                      <input
                        type="checkbox"
                        checked={approveFirestoreToLocal}
                        onChange={(e) => setApproveFirestoreToLocal(e.target.checked)}
                        disabled={executing}
                      />
                      <div>
                        <strong>
                          Cloud Firestore has {fs.onlyInExternalCount.toLocaleString()} record(s) not in {fs.localLabel} — Save to selected target DB(s):
                        </strong>
                        {renderCollectionBreakdownChips(fs.onlyInExternalByCollection)}
                      </div>
                    </label>
                    {approveFirestoreToLocal && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, paddingLeft: 24 }}>
                        {p2b?.available && (
                          <label className="sync-direction-option" style={{ padding: "4px 10px" }}>
                            <input
                              type="checkbox"
                              checked={firestoreWriteToPrimary}
                              onChange={(e) => setFirestoreWriteToPrimary(e.target.checked)}
                              disabled={executing}
                            />
                            <span>Save to <strong>{p2b.primaryLabel}</strong></span>
                          </label>
                        )}
                        <label className="sync-direction-option" style={{ padding: "4px 10px" }}>
                          <input
                            type="checkbox"
                            checked={firestoreWriteToSqlite}
                            onChange={(e) => setFirestoreWriteToSqlite(e.target.checked)}
                            disabled={executing}
                          />
                          <span>Save to <strong>Local SQLite Backup</strong></span>
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {fs.onlyInMirrorCount > 0 && (
                  <div style={{ display: "grid", gap: 6 }}>
                    <label className="sync-direction-option">
                      <input
                        type="checkbox"
                        checked={approveLocalToFirestore}
                        onChange={(e) => setApproveLocalToFirestore(e.target.checked)}
                        disabled={executing}
                      />
                      <div>
                        <strong>
                          {fs.localLabel} has {fs.onlyInMirrorCount.toLocaleString()} record(s) not in Cloud Firestore — Save to Cloud Firestore?
                        </strong>
                        {renderCollectionBreakdownChips(fs.onlyInMirrorByCollection)}
                      </div>
                    </label>
                    {approveLocalToFirestore && p2b?.available && (
                      <div style={{ paddingLeft: 24 }}>
                        <label style={{ fontSize: "0.85rem" }}>
                          Source database to push into Cloud Firestore:{" "}
                          <select
                            value={localSourceForFirestorePush}
                            onChange={(e) => setLocalSourceForFirestorePush(e.target.value)}
                            disabled={executing}
                          >
                            <option value="primary">{p2b.primaryLabel}</option>
                            <option value="sqlite">Local SQLite Backup</option>
                          </select>
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {!customRouteEnabled && fs.conflictCount > 0 && (
                  <div style={{ display: "grid", gap: 10 }}>
                    <div className="sync-pair-header" style={{ borderBottom: "none", paddingBottom: 0 }}>
                      <strong>
                        {fs.conflictCount} Conflicting / Duplicate Record(s) — Choose which version to keep based on Last Updated:
                      </strong>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="action-button secondary-button compact-button"
                          onClick={() => setAllConflictsChoice("firestore", "latest")}
                          disabled={executing}
                        >
                          Use Latest for All
                        </button>
                        <button
                          type="button"
                          className="action-button secondary-button compact-button"
                          onClick={() => setAllConflictsChoice("firestore", "skip")}
                          disabled={executing}
                        >
                          Skip All
                        </button>
                      </div>
                    </div>
                    <div className="sync-conflict-list">
                      {fs.conflicts.map((conflict) => {
                        const choice = firestoreLocalResolutions[conflict.key] || "skip";
                        return (
                          <div key={conflict.key} className="sync-conflict-card">
                            <div className="sync-conflict-top">
                              <div>
                                <strong>{formatSyncCollectionName(conflict.collectionName)}: {conflict.displayLabel}</strong>
                                <div className="sync-pair-counts">ID: <code>{conflict.docId}</code></div>
                              </div>
                              <select
                                value={choice}
                                onChange={(e) =>
                                  setFirestoreLocalResolutions((prev) => ({ ...prev, [conflict.key]: e.target.value }))
                                }
                                disabled={executing}
                              >
                                <option value="latest">
                                  Update older with newest Last Update (
                                  {conflict.recommendedWinner === "external"
                                    ? "Cloud Firestore"
                                    : conflict.recommendedWinner === "mirror"
                                      ? fs.localLabel
                                      : "Equal"}
                                  )
                                </option>
                                <option value="external">Use Cloud Firestore data</option>
                                <option value="mirror">Use {fs.localLabel} data</option>
                                <option value="skip">Keep unchanged (Skip)</option>
                              </select>
                            </div>
                            <div className="sync-conflict-grid">
                              <div className={`sync-side-box ${conflict.recommendedWinner === "external" ? "is-newer" : ""}`}>
                                <div className="sync-side-meta">
                                  <span>Cloud Firestore</span>
                                  {conflict.recommendedWinner === "external" && <span className="sync-newer-badge">Newer Last Update</span>}
                                </div>
                                <div>Last Updated: <strong>{formatSyncTimestampLabel(conflict.externalUpdatedAtIso, conflict.externalUpdatedAtMs)}</strong></div>
                                <pre className="sync-side-fields">{summarizeConflictRecord(conflict.externalSummary)}</pre>
                              </div>
                              <div className={`sync-side-box ${conflict.recommendedWinner === "mirror" ? "is-newer" : ""}`}>
                                <div className="sync-side-meta">
                                  <span>{fs.localLabel}</span>
                                  {conflict.recommendedWinner === "mirror" && <span className="sync-newer-badge">Newer Last Update</span>}
                                </div>
                                <div>Last Updated: <strong>{formatSyncTimestampLabel(conflict.mirrorUpdatedAtIso, conflict.mirrorUpdatedAtMs)}</strong></div>
                                <pre className="sync-side-fields">{summarizeConflictRecord(conflict.mirrorSummary)}</pre>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="modal-actions" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <button
                type="button"
                className="action-button secondary-button"
                onClick={() => runDatabaseScan({ interactiveSignIn: false, forceOpen: true })}
                disabled={scanning || executing}
              >
                {scanning ? <Loader small /> : <RefreshCw size={15} />}
                Re-scan
              </button>
              <div className="row-actions">
                <button
                  type="button"
                  className="action-button secondary-button"
                  onClick={handleDismissModal}
                  disabled={executing}
                >
                  Close / Review Later
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={handleConfirmExecuteSync}
                  disabled={executing || scanning || !hasSelectedWork}
                >
                  {executing ? <Loader small /> : <CheckCircle2 size={16} />}
                  {executing ? "Synchronizing..." : "Approve & Sync Data (No Deletes)"}
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

function ModuleChooser({ user, profile, onChoose }) {
  const canUsePayroll = canAccessPayrollModule(profile);
  const isSuper = profile.role === "super_admin";
  const [downloadingSystemZip, setDownloadingSystemZip] = useState(false);
  const [zipError, setZipError] = useState("");

  async function handleDownloadSystemZip() {
    if (downloadingSystemZip) return;
    setDownloadingSystemZip(true);
    setZipError("");
    try {
      await downloadDeploySystemZipFile();
    } catch (err) {
      setZipError(err?.message || "Failed to download system ZIP.");
    } finally {
      setDownloadingSystemZip(false);
    }
  }

  const options = [
    {
      key: "fees",
      title: "School Fees",
      description: "Students, fee setup, collections, reports, downloads, and school administration.",
      Icon: GraduationCap,
      enabled: true,
    },
    {
      key: "payroll",
      title: "Payroll",
      description: "Staff salaries, allowances, deductions, net pay, and monthly payroll tracking.",
      Icon: BadgeDollarSign,
      enabled: canUsePayroll,
    },
  ];

  return (
    <main className="module-choice-page">
      <section className="module-choice-shell">
        <header className="module-choice-header">
          <div className="module-choice-brand">
            <BrandMark size={48} />
            <div>
              <span className="module-choice-eyebrow">{roleLabel(profile.role)}</span>
              <h1>Choose system</h1>
              <p>{user.email}</p>
            </div>
          </div>
          <div className="row-actions" style={{ flexWrap: "wrap", gap: 8 }}>
            {isSuper && (
              <button
                type="button"
                className="action-button secondary-button"
                onClick={handleDownloadSystemZip}
                disabled={downloadingSystemZip}
                title="Download standalone deployable system package (school-fees-server.zip)"
              >
                {downloadingSystemZip ? <Loader small /> : <FileDown size={17} />}
                {downloadingSystemZip ? "Preparing ZIP..." : "Download System ZIP"}
              </button>
            )}
            <button className="action-button secondary-button" onClick={() => logoutUser("manual")}><LogOut size={17} /> Sign out</button>
          </div>
        </header>
        {zipError && <p className="error" style={{ marginBottom: 12 }}>{zipError}</p>}
        <div className="module-choice-grid">
          {options.map(({ key, title, description, Icon, enabled }) => (
            <button
              type="button"
              key={key}
              className="module-choice-card"
              disabled={!enabled}
              onClick={() => onChoose(key)}
            >
              <Icon size={34} />
              <strong>{title}</strong>
              <span>{description}</span>
              <small>{enabled ? "Open" : "Not allowed for this role"} <ArrowRight size={15} /></small>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}

function AuthLoadError({ message }) {
  return (
    <main className="pending">
      <div className="pending-card">
        <div className="pending-icon"><ShieldCheck size={32} /></div>
        <h1>Account loading failed</h1>
        <p>{message}</p>
        <button className="action-button secondary-button" onClick={() => logoutUser("manual")}>Sign out and retry</button>
      </div>
    </main>
  );
}

function Splash() {
  return (
    <main className="splash">
      <Loader />
      <p className="splash-status-text">Loading system...</p>
    </main>
  );
}

function Loader({ small = false, className = "" }) {
  const classes = [small ? "loader loader-small" : "loader", className].filter(Boolean).join(" ");
  return <div className={classes} role="status" aria-label="Loading" />;
}

function AuthScreen({ installStatus, installNotice = "", onRefreshInstallStatus }) {
  const [mode, setMode] = useState("signin");
  const [form, setForm] = useState({ name: "", username: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [bootstrapReady, setBootstrapReady] = useState(null);
  const [showApiConfig, setShowApiConfig] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState(() => getConfiguredBackendUrl());
  const [apiBusy, setApiBusy] = useState(false);
  const [apiMsg, setApiMsg] = useState({ type: "", text: "" });

  const activeProvider = installStatus?.provider || "none";
  const isSqlProvider = activeProvider !== "firebase" && activeProvider !== "none";
  const googleClientId = installStatus?.googleClientId || "";

  useEffect(() => {
    let active = true;
    getDoc(doc(db, "systemSettings", BOOTSTRAP_SETTINGS_ID))
      .then((snap) => {
        if (active) setBootstrapReady(snap.exists());
      })
      .catch(() => {
        if (active) setBootstrapReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const firstInstall = bootstrapReady === false;

  const hasFirebaseAuth = isFirebaseReady() && Boolean(auth);

  async function submit(event) {
    event.preventDefault();
    setError("");
    const email = form.email.trim().toLowerCase();
    if (firstInstall && mode === "signup") {
      setError("Complete first-time installation before registering staff accounts.");
      return;
    }
    setBusy(true);
    try {
      if (isSqlProvider) {
        if (mode === "signup") {
          await registerWithSqlPassword({
            name: form.name,
            username: form.username,
            email,
            password: form.password,
          });
        } else {
          try {
            await loginWithSqlPassword({ email, password: form.password });
          } catch (sqlErr) {
            if (sqlErr?.status === 401 && hasFirebaseAuth) {
              try {
                const fbCred = await signInWithEmailAndPassword(auth, email, form.password);
                const fbIdToken = await fbCred.user.getIdToken();
                await loginWithFirebaseIdToken({ idToken: fbIdToken, password: form.password });
                return;
              } catch {
                // Keep unified non-enumerating error below
              }
            }
            if (sqlErr?.status === 401 && (googleClientId || hasFirebaseAuth)) {
              throw new Error(
                "The email or password you entered is incorrect. If you originally registered with Google Sign-In, click Continue with Google below.",
              );
            }
            throw sqlErr;
          }
        }
      } else if (mode === "signup") {
        if (!auth) throw new Error("Firebase is not configured.");
        const credential = await createUserWithEmailAndPassword(auth, email, form.password);
        await updateProfile(credential.user, { displayName: form.name || form.username });
        await setDoc(doc(db, "users", credential.user.uid), {
          uid: credential.user.uid,
          name: form.name,
          username: form.username,
          email,
          photoURL: "",
          role: "staff",
          status: "pending_token",
          schoolId: null,
          selectedYear: currentYear,
          tokenDeadlineAt: tokenDeadline(),
          createdAt: serverTimestamp(),
          lastLoginAt: serverTimestamp(),
        });
      } else {
        if (!auth) throw new Error("Firebase is not configured.");
        await signInWithEmailAndPassword(auth, email, form.password);
      }
    } catch (err) {
      console.error("Email sign-in failed", err);
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleCredential(credential) {
    setError("");
    setBusy(true);
    try {
      if (isSqlProvider) {
        await loginWithGoogleCredential(credential);
      } else {
        if (!auth) throw new Error("Firebase is not configured.");
        await signInWithCredential(auth, GoogleAuthProvider.credential(credential));
      }
    } catch (err) {
      console.error("Google OAuth sign-in failed", err);
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  async function googleSignin() {
    setError("");
    setBusy(true);
    try {
      if (!auth) throw new Error("Firebase is not configured.");
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({
        prompt: "consent",
        access_type: "offline",
      });
      provider.addScope("email");
      provider.addScope("profile");
      const cred = await signInWithPopup(auth, provider);
      if (isSqlProvider) {
        const fbIdToken = await cred.user.getIdToken();
        await loginWithFirebaseIdToken({ idToken: fbIdToken });
      }
    } catch (err) {
      console.error("Google sign-in failed", err);
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-brand">
        <div className="auth-brand-head">
          <div className="brand-mark"><BrandMark size={52} /></div>
          <div>
            <span className="auth-brand-eyebrow">School Administration Suite</span>
            <span className="auth-brand-sub">Unified Academic Ledger &amp; Payroll</span>
          </div>
        </div>
        <h1>School Fees Manager</h1>
        <p>Register students, define class fees, collect payments, and view collection reports by student and school.</p>
        <div className="auth-brand-features">
          <div className="auth-feature-item"><UsersRound size={17} /><div><strong>Student Registry</strong><span>Class enrollment &amp; fee mapping</span></div></div>
          <div className="auth-feature-item"><CircleDollarSign size={17} /><div><strong>Fee Collections</strong><span>Instant receipts &amp; bank breakdown</span></div></div>
          <div className="auth-feature-item"><TrendingUp size={17} /><div><strong>Financial Reports</strong><span>Term statements, PDF &amp; Excel exports</span></div></div>
          <div className="auth-feature-item"><BadgeDollarSign size={17} /><div><strong>Staff Payroll</strong><span>Salaries, deductions &amp; slips</span></div></div>
        </div>
      </section>

      <section className="auth-panel">
        <div className="tabs">
          <button type="button" className={mode === "signin" ? "active" : ""} onClick={() => { setMode("signin"); setError(""); }}>Sign in</button>
          <button type="button" className={mode === "signup" ? "active" : ""} onClick={() => { setMode("signup"); setError(""); }} disabled={firstInstall}>Register</button>
        </div>

        {installNotice && !error && <p className="success">{installNotice}</p>}

        {firstInstall && (
          <p className="notice">
            First setup: use Google to create the first Super Admin. Existing Super Admins can still sign in normally.
          </p>
        )}

        <form onSubmit={submit} className="form-stack">
          {mode === "signup" && (
            <>
              <label>Full name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Username<input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
            </>
          )}
          <label>Email<input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label>Password<input required type="password" minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
          {error && <p className="error">{error}</p>}
          <button className="primary" disabled={busy || (firstInstall && mode === "signup")}>{busy ? <Loader small /> : mode === "signup" ? "Create account" : "Sign in"}</button>
        </form>

        {(googleClientId || !isSqlProvider || hasFirebaseAuth) && (
          <div style={{ display: "grid", gap: 10, marginTop: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--muted)", fontSize: "0.82rem" }}>
              <span style={{ flex: 1, height: 1, background: "var(--line)" }} />
              <span>OR</span>
              <span style={{ flex: 1, height: 1, background: "var(--line)" }} />
            </div>
            {googleClientId ? (
              <GoogleGsiButton
                googleClientId={googleClientId}
                onCredential={handleGoogleCredential}
                onError={setError}
                text="continue_with"
                disabled={busy}
              />
            ) : (
              <button type="button" className="google" onClick={googleSignin} disabled={busy}>
                {busy ? <Loader small /> : (firstInstall ? "Set Super Admin with Google" : "Continue with Google")}
              </button>
            )}
          </div>
        )}

        <div style={{ borderTop: "1px solid var(--line)", paddingTop: 12, marginTop: 6, display: "grid", gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <small style={{ color: "var(--muted)" }}>
              Backend API: <code>{getConfiguredBackendUrl() || "Same Origin (/api)"}</code>
            </small>
            <button
              type="button"
              className="secondary compact-button"
              onClick={() => {
                setShowApiConfig((prev) => !prev);
                setApiMsg({ type: "", text: "" });
              }}
            >
              <Server size={13} />
              {showApiConfig ? "Hide API URL" : "Change API URL"}
            </button>
          </div>
          {showApiConfig && (
            <div style={{ display: "grid", gap: 8 }}>
              <input
                type="url"
                placeholder="https://api.yourschool.com or http://YOUR_SERVER:4000"
                value={apiUrlInput}
                onChange={(e) => {
                  setApiUrlInput(e.target.value);
                  setApiMsg({ type: "", text: "" });
                }}
              />
              <div className="row-actions">
                <button
                  type="button"
                  className="primary compact-button"
                  disabled={apiBusy}
                  onClick={async () => {
                    setApiBusy(true);
                    setApiMsg({ type: "", text: "" });
                    try {
                      const res = await testBackendConnection(apiUrlInput.trim(), { persist: true });
                      setApiMsg({
                        type: "success",
                        text: `Connected to ${res.baseUrl || "Same Origin"} (${res.latencyMs}ms).`,
                      });
                      await onRefreshInstallStatus?.();
                    } catch (err) {
                      setApiMsg({
                        type: "error",
                        text: err?.message || "Failed to reach Backend API server.",
                      });
                    } finally {
                      setApiBusy(false);
                    }
                  }}
                >
                  {apiBusy && <Loader small />}
                  {apiBusy ? "Connecting..." : "Connect Backend API"}
                </button>
                {getConfiguredBackendUrl() && (
                  <button
                    type="button"
                    className="secondary compact-button"
                    disabled={apiBusy}
                    onClick={async () => {
                      setApiBusy(true);
                      setApiMsg({ type: "", text: "" });
                      try {
                        setApiUrlInput("");
                        const res = await testBackendConnection("", { persist: true });
                        setApiMsg({ type: "success", text: `Reset to Same Origin (${res.latencyMs}ms).` });
                        await onRefreshInstallStatus?.();
                      } catch (err) {
                        setApiMsg({ type: "error", text: err?.message || "Same-origin /api is unreachable." });
                      } finally {
                        setApiBusy(false);
                      }
                    }}
                  >
                    {apiBusy && <Loader small />}
                    Use Same Origin
                  </button>
                )}
              </div>
              {apiMsg.text && (
                <p className={apiMsg.type === "error" ? "error" : "success"} style={{ margin: 0 }}>
                  {apiMsg.text}
                </p>
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

function formatAuthError(error) {
  const code = error?.code || "";
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(code)) {
    return "The email or password you entered is incorrect.";
  }
  if (code === "auth/invalid-email") {
    return "Enter a valid email address.";
  }
  if (code === "auth/email-already-in-use") {
    return "An account with this email already exists. Please sign in instead.";
  }
  if (code === "auth/credential-already-in-use") {
    return "This sign-in credential is already linked to another account.";
  }
  if (code === "auth/weak-password") {
    return "Use a stronger password with at least 6 characters.";
  }
  if (code === "auth/requires-recent-login") {
    return "For security, sign out and sign in again, then retry this action.";
  }
  if (code === "auth/user-disabled") {
    return "This account has been disabled. Contact the administrator.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Sign-in was cancelled before it was completed.";
  }
  if (code === "auth/network-request-failed") {
    return "Network problem. Check your connection and try again.";
  }
  if (code === "auth/operation-not-allowed") {
    return "This sign-in method is not enabled. Contact the system administrator.";
  }
  if (code === "auth/unauthorized-domain") {
    const host = typeof window !== "undefined" ? window.location.hostname : "";
    return `This domain${host ? ` (${host})` : ""} is not yet authorized for Google sign-in. Contact the system administrator or sign in with Email & Password.`;
  }
  if (code === "auth/popup-blocked") {
    return "The Google sign-in popup was blocked by your browser. Allow popups or sign in with Email & Password.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many failed attempts. Wait a few minutes, then try again.";
  }
  if (code === "auth/configuration-not-found" || code === "auth/invalid-api-key") {
    return "Sign-in service is not configured yet. Contact the system administrator.";
  }
  return `Sign-in failed${code ? ` (${code})` : ""}. ${error?.message || "Please try again."}`;
}

function TokenGate({ user, profile }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(TOKEN_WINDOW_MS);
  const deletingRef = useRef(false);
  const fallbackDeadlineRef = useRef(Date.now() + TOKEN_WINDOW_MS);

  useEffect(() => {
    if (profile?.status !== "pending_token") return undefined;

    const explicitEnd = parseTimestampMs(profile.tokenDeadlineAt);
    if (!explicitEnd && !deletingRef.current) {
      fallbackDeadlineRef.current = Date.now() + TOKEN_WINDOW_MS;
      updateDoc(doc(db, "users", user.uid), {
        tokenDeadlineAt: tokenDeadline(),
      }).catch(() => {});
    }

    const tick = async () => {
      if (profile?.status !== "pending_token" || deletingRef.current) return;
      const end = parseTimestampMs(profile.tokenDeadlineAt) || fallbackDeadlineRef.current;
      const next = Math.max(end - Date.now(), 0);
      setRemaining(next);

      if (next === 0) {
        deletingRef.current = true;
        await removeUnverifiedAccount(user.uid);
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [profile?.status, profile?.tokenDeadlineAt, user.uid]);

  async function removeUnverifiedAccount(uid) {
    try {
      await deleteDoc(doc(db, "users", uid));
      if (user.isCustomSession) {
        await unifiedSignOut();
      } else {
        await deleteUser(user);
      }
    } catch (err) {
      deletingRef.current = false;
      setError("Your token time has expired. Please sign out and contact the administrator if the account remains visible.");
    }
  }

  async function verifyToken(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const normalized = code.trim().toUpperCase();
      const tokenRef = doc(db, "accessTokens", normalized);
      const tokenSnap = await getDoc(tokenRef);

      if (!tokenSnap.exists() || tokenSnap.data().status !== "active") {
        throw new Error("Invalid or already used token.");
      }

      const token = tokenSnap.data();
      if (token.expiresAt?.toMillis?.() && token.expiresAt.toMillis() <= Date.now()) {
        throw new Error("Token has expired.");
      }
      await updateDoc(tokenRef, {
        status: "used",
        usedBy: user.uid,
        usedByEmail: user.email,
        usedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, "users", user.uid), {
        status: "token_verified",
        schoolId: token.schoolId,
        tokenCode: normalized,
        tokenDeadlineAt: null,
        tokenVerifiedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "auth.token_verified",
        actor: { ...profile, uid: user.uid, email: user.email },
        schoolId: token.schoolId,
        entity: "accessTokens",
        entityId: normalized,
        details: { tokenCode: normalized },
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="pending">
      <div className="pending-card">
        <div className="pending-icon"><KeyRound size={32} /></div>
        <h1>Enter access token</h1>
        <p>Your administrator must give you a school token before you can continue.</p>
        <strong className="timer">{formatCountdown(remaining)}</strong>
        <form onSubmit={verifyToken} className="token-form">
          <input
            required
            maxLength={12}
            placeholder="ACCESS TOKEN"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
          />
          <button className="primary" disabled={busy || remaining === 0}>{busy ? <Loader small /> : "Verify token"}</button>
        </form>
        {error && <p className="error">{error}</p>}
        <button className="action-button secondary-button" onClick={() => logoutUser("manual")}>Sign out</button>
      </div>
    </main>
  );
}

function PendingApproval({ profile, tokenVerified = false }) {
  return (
    <main className="pending">
      <div className="pending-card">
        <div className="pending-icon"><ShieldCheck size={32} /></div>
        <h1>{tokenVerified ? "Token accepted" : "Account pending approval"}</h1>
        <p>{tokenVerified ? "An administrator must now assign your role before you can use the system." : "An administrator must approve this account and assign it to a school before you can use the system."}</p>
        <p className="muted">{profile?.email}</p>
        <button className="action-button secondary-button" onClick={() => logoutUser("manual")}>Sign out</button>
      </div>
    </main>
  );
}

function Dashboard({ user, profile, activeModule, onModuleBack }) {
  const [page, setPage] = useState(activeModule === "payroll" ? "payroll_dashboard" : "overview");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [selectedSchool, setSelectedSchool] = useState(profile.schoolId || "");
  const userPickedSchoolRef = useRef(false);
  const [manualYearOverride, setManualYearOverride] = useState(false);
  const [paymentDateFilter, setPaymentDateFilter] = useState(() => ({ filterBy: "", from: todayDate(), to: todayDate() }));
  const [yearConfirmOpen, setYearConfirmOpen] = useState(false);
  const [yearSaving, setYearSaving] = useState(false);
  const [rolloverModal, setRolloverModal] = useState(null);
  const [rolloverBusy, setRolloverBusy] = useState(false);
  const [rolloverError, setRolloverError] = useState("");
  const [rolloverCopyFees, setRolloverCopyFees] = useState(true);
  const [rolloverCopyPayroll, setRolloverCopyPayroll] = useState(true);
  const [dismissedYearNoticeKey, setDismissedYearNoticeKey] = useState("");
  const isSuper = profile.role === "super_admin";
  const schoolFilter = isSuper ? selectedSchool : profile.schoolId;
  const schoolFilters = useMemo(() => (isSuper ? [] : [["__name__", "==", profile.schoolId]]), [isSuper, profile.schoolId]);
  const { items: rawSchools, loading: schoolsLoading, error: schoolsError } = useCollection("schools", schoolFilters, "name", isSuper || Boolean(profile.schoolId));
  const { items: discoveryStudents } = useCollection("students", [], "fullName", isSuper);
  const { items: discoveryClasses } = useCollection("classes", [], "name", isSuper);
  const { items: discoveryPayments } = useCollection("payments", [], "paidAt", isSuper);
  const schools = useMemo(() => {
    if (!isSuper) return rawSchools;
    const byId = new Map(rawSchools.map((s) => [s.id, s]));
    [...discoveryStudents, ...discoveryClasses, ...discoveryPayments].forEach((row) => {
      const sid = String(row?.schoolId || "").trim();
      if (sid && !byId.has(sid)) {
        byId.set(sid, { id: sid, name: String(row.schoolName || sid), __synthesizedFromRecords: true });
      }
    });
    return Array.from(byId.values()).sort((a, b) => compareValues(a.name || a.id, b.name || b.id));
  }, [isSuper, rawSchools, discoveryStudents, discoveryClasses, discoveryPayments]);
  const schoolRecordCountById = useMemo(() => {
    const counts = new Map();
    if (!isSuper) return counts;
    [...discoveryStudents, ...discoveryClasses, ...discoveryPayments].forEach((row) => {
      const sid = String(row?.schoolId || "").trim();
      if (sid) counts.set(sid, (counts.get(sid) || 0) + 1);
    });
    return counts;
  }, [isSuper, discoveryStudents, discoveryClasses, discoveryPayments]);
  const { items: allSchoolStudents, loading: allSchoolStudentsLoading } = useCollection(
    "students",
    schoolFilter ? [["schoolId", "==", schoolFilter]] : [],
    "fullName",
    Boolean(schoolFilter),
  );
  const { items: allSchoolClasses, loading: allSchoolClassesLoading } = useCollection(
    "classes",
    schoolFilter ? [["schoolId", "==", schoolFilter]] : [],
    "name",
    Boolean(schoolFilter),
  );
  const { items: allSchoolPayments, loading: allSchoolPaymentsLoading } = useCollection(
    "payments",
    schoolFilter ? [["schoolId", "==", schoolFilter]] : [],
    "paidAt",
    Boolean(schoolFilter),
  );
  const { items: allSchoolFeeTypes, loading: allSchoolFeeTypesLoading } = useCollection(
    "feeTypes",
    schoolFilter ? [["schoolId", "==", schoolFilter]] : [],
    "name",
    Boolean(schoolFilter),
  );
  const currentSchool = useMemo(() => schools.find((school) => school.id === schoolFilter), [schools, schoolFilter]);
  const schoolRecordYearStats = useMemo(() => {
    const counts = new Map();
    [...allSchoolStudents, ...allSchoolClasses, ...allSchoolPayments, ...allSchoolFeeTypes].forEach((row) => {
      const yr = Number(row?.year);
      if (Number.isFinite(yr) && yr >= 2015 && yr <= currentAcademicYear() + 1) {
        counts.set(yr, (counts.get(yr) || 0) + 1);
      }
    });
    return counts;
  }, [allSchoolStudents, allSchoolClasses, allSchoolPayments, allSchoolFeeTypes]);
  const schoolAcademicYears = useMemo(
    () => (currentSchool?.academicYears || []).map(Number).filter((yr) => Number.isFinite(yr)),
    [currentSchool?.academicYears],
  );
  const availableYears = useMemo(
    () =>
      yearOptions([
        ...schoolAcademicYears,
        ...Array.from(schoolRecordYearStats.keys()),
      ]),
    [schoolAcademicYears, schoolRecordYearStats],
  );
  const yearsWithDataDesc = useMemo(
    () =>
      Array.from(schoolRecordYearStats.entries())
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[0] - a[0]),
    [schoolRecordYearStats],
  );
  const selectedYear = useMemo(() => {
    const profileYr = Number(profile.selectedYear || currentYear);
    const baseYear = availableYears.includes(profileYr) ? profileYr : (availableYears[availableYears.length - 1] || currentYear);
    const schoolYearLoading =
      allSchoolStudentsLoading || allSchoolClassesLoading || allSchoolPaymentsLoading || allSchoolFeeTypesLoading;
    if (
      !manualYearOverride &&
      !schoolYearLoading &&
      schoolFilter &&
      (schoolRecordYearStats.get(baseYear) || 0) === 0 &&
      yearsWithDataDesc.length > 0
    ) {
      return yearsWithDataDesc[0][0];
    }
    return baseYear;
  }, [
    profile.selectedYear,
    availableYears,
    manualYearOverride,
    allSchoolStudentsLoading,
    allSchoolClassesLoading,
    allSchoolPaymentsLoading,
    allSchoolFeeTypesLoading,
    schoolFilter,
    schoolRecordYearStats,
    yearsWithDataDesc,
  ]);
  const suggestedDataYear = useMemo(() => {
    if (allSchoolStudentsLoading || allSchoolClassesLoading || allSchoolPaymentsLoading || !schoolFilter) return null;
    if ((schoolRecordYearStats.get(selectedYear) || 0) > 0) return null;
    const candidate = yearsWithDataDesc[0] ? { year: yearsWithDataDesc[0][0], count: yearsWithDataDesc[0][1] } : null;
    if (!candidate) return null;
    const noticeKey = `${schoolFilter}:${selectedYear}:${candidate.year}`;
    if (dismissedYearNoticeKey === noticeKey) return null;
    return { ...candidate, noticeKey };
  }, [allSchoolStudentsLoading, allSchoolClassesLoading, allSchoolPaymentsLoading, schoolFilter, schoolRecordYearStats, selectedYear, yearsWithDataDesc, dismissedYearNoticeKey]);
  const manualNextYear = currentAcademicYear() + 1;
  const schoolAlreadyHasFutureYear = useMemo(
    () => schoolAcademicYears.some((yr) => yr > currentAcademicYear()),
    [schoolAcademicYears],
  );
  const nextYearAlreadyAdded = Boolean(
    schoolFilter &&
      currentSchool &&
      (schoolAlreadyHasFutureYear || schoolAcademicYears.includes(manualNextYear) || availableYears.includes(manualNextYear)),
  );
  const canAddAcademicYear = isSuper && Boolean(schoolFilter && currentSchool) && !nextYearAlreadyAdded;
  const moduleLabel = activeModule === "payroll" ? "Payroll" : "School Fees";

  useEffect(() => {
    if (!isSuper || schools.length === 0) return;
    if (!selectedSchool) {
      const populated = [...schools].sort(
        (a, b) => (schoolRecordCountById.get(b.id) || 0) - (schoolRecordCountById.get(a.id) || 0),
      )[0];
      if (populated) setSelectedSchool(populated.id);
      return;
    }
    if (!userPickedSchoolRef.current && (schoolRecordCountById.get(selectedSchool) || 0) === 0) {
      const populated = [...schools].find((s) => (schoolRecordCountById.get(s.id) || 0) > 0);
      if (populated && populated.id !== selectedSchool) {
        setSelectedSchool(populated.id);
      }
    }
  }, [isSuper, schools, selectedSchool, schoolRecordCountById]);

  async function changeYear(nextYear) {
    setManualYearOverride(true);
    const profileDocId = profile.docId || profile.uid || user.uid;
    await updateDoc(doc(db, "users", profileDocId), {
      selectedYear: Number(nextYear),
      updatedAt: serverTimestamp(),
    });
  }

  function addAcademicYear() {
    if (!isSuper || !schoolFilter || !currentSchool || nextYearAlreadyAdded) return;
    setRolloverError("");
    setYearConfirmOpen(true);
  }

  async function registerNewAcademicYear(targetYear) {
    const cleanTargetYear = Number(targetYear);
    const maxAllowedYear = currentAcademicYear() + 1;
    if (!schoolFilter || !currentSchool) {
      throw new Error("Select a school first before adding an academic year.");
    }
    if (!Number.isFinite(cleanTargetYear) || cleanTargetYear > maxAllowedYear) {
      throw new Error(`Cannot add ${cleanTargetYear}. While in ${currentAcademicYear()}, you can only add up to ${maxAllowedYear}.`);
    }
    const existingSchoolYears = [...new Set((currentSchool.academicYears || []).map(Number).filter(Number.isFinite))];
    if (existingSchoolYears.includes(cleanTargetYear) || availableYears.includes(cleanTargetYear)) {
      throw new Error(`Academic year ${cleanTargetYear} is already added for ${currentSchool.name || "this school"}.`);
    }
    if (cleanTargetYear > currentAcademicYear() && existingSchoolYears.some((yr) => yr > currentAcademicYear())) {
      throw new Error(`Only one upcoming academic year can be added for ${currentSchool.name || "this school"}.`);
    }
    const schoolYears = [...new Set([...existingSchoolYears, cleanTargetYear])].sort((a, b) => a - b);
    await updateDoc(doc(db, "schools", schoolFilter), {
      academicYears: schoolYears,
      updatedAt: serverTimestamp(),
    });
    recordActivity({
      action: "academic_years.school_updated",
      actor: profile,
      schoolId: schoolFilter,
      entity: "schools",
      entityId: schoolFilter,
      details: { addedYear: cleanTargetYear, years: schoolYears },
    });
  }

  async function confirmAddAcademicYear() {
    if (nextYearAlreadyAdded || manualNextYear > currentAcademicYear() + 1 || !schoolFilter || !currentSchool) return;
    setYearSaving(true);
    setRolloverError("");
    try {
      await registerNewAcademicYear(manualNextYear);
      setYearConfirmOpen(false);
      setRolloverModal({
        step: "ask_setup",
        fromYear: manualNextYear - 1,
        toYear: manualNextYear,
      });
    } catch (error) {
      setRolloverError(error?.message || `Failed to add academic year ${manualNextYear}.`);
    } finally {
      setYearSaving(false);
    }
  }

  function dismissRolloverPrompt() {
    setRolloverError("");
    setRolloverModal(null);
  }

  async function confirmCopyRolloverSetup() {
    if (!rolloverModal) return;
    if (!rolloverCopyFees && !rolloverCopyPayroll) {
      setRolloverError("Select at least one setup (School Fees Setup or Payroll Setup) to carry forward.");
      return;
    }
    if (!schoolFilter) {
      setRolloverError("Select a school first before copying setup.");
      return;
    }
    setRolloverBusy(true);
    setRolloverError("");
    try {
      const res = await copySchoolSetupBetweenYears({
        schoolId: schoolFilter,
        fromYear: rolloverModal.fromYear,
        toYear: rolloverModal.toYear,
        profile,
        includeFees: rolloverCopyFees,
        includePayroll: rolloverCopyPayroll,
      });
      await changeYear(rolloverModal.toYear);
      setRolloverModal({
        step: "done",
        fromYear: rolloverModal.fromYear,
        toYear: rolloverModal.toYear,
        totals: {
          copiedFeeNames: res.copiedFeeNames,
          copiedClasses: res.copiedClasses,
          copiedBankAccounts: res.copiedBankAccounts,
          copiedFeeTypes: res.copiedFeeTypes,
          copiedRoutes: res.copiedRoutes,
          copiedPayrollSettings: res.copiedPayrollSettings,
          copiedPayrollContributions: res.copiedPayrollContributions,
          copiedPayrollLoans: res.copiedPayrollLoans,
        },
        copiedFees: rolloverCopyFees,
        copiedPayroll: rolloverCopyPayroll,
      });
    } catch (error) {
      setRolloverError(error?.message || "Failed to copy previous year setup.");
    } finally {
      setRolloverBusy(false);
    }
  }

  const navGroups = useMemo(() => {
    if (activeModule === "payroll") {
      const adminItems = [
        ...(isSuper || profile.role === "school_admin" ? [["admin", "School & Users", UserCheck]] : []),
      ];
      return [
        {
          label: "Payroll Operations",
          items: [
            ["payroll_dashboard", "Dashboard", BarChart3],
            ["payroll_employees", "Employees", UsersRound],
            ["payroll_records", "Payroll Run", Banknote],
            ["payroll_slips", "Salary Slips", FileDown],
          ],
        },
        {
          label: "Pay Rules & Banking",
          items: [
            ["payroll_setup", "Salary Setup", ReceiptText],
            ["payroll_contributions", "Contributions", CircleDollarSign],
            ["payroll_loans", "Loans", BadgeDollarSign],
            ["payroll_banks", "Banks", Landmark],
          ],
        },
        {
          label: "Templates & Exports",
          items: [
            ["payroll_print_setup", "Print & Slip Setup", SlidersHorizontal],
            ["payroll_downloads", "Downloads", Download],
          ],
        },
        ...(adminItems.length ? [{ label: "Administration", items: adminItems }] : []),
      ];
    }

    return [
      {
        label: "Operations",
        items: [
          ["overview", "Overview", BarChart3],
          ["students", "Students", UsersRound],
          ["inactive_students", "Inactive Students", UserX],
          ["routes", "Transport Routes", Route],
          ["payments", "Payments", Banknote],
        ],
      },
      {
        label: "Reports & Exports",
        items: [
          ["reports", "Reports", TrendingUp],
          ["downloads", "Downloads", FileDown],
        ],
      },
      {
        label: "Configuration & Admin",
        items: [
          ["setup", "Academic Setup", Building2],
          ...(isSuper || profile.role === "school_admin" ? [["admin", "School & Users", UserCheck]] : []),
          ...(isSuper ? [["cleanup", "Data Cleanup", Trash2]] : []),
        ],
      },
    ];
  }, [activeModule, isSuper, profile.role]);

  const pages = useMemo(
    () => [
      ...navGroups.flatMap((group) => group.items),
      ["profile", "Profile & Security", UserRound],
    ],
    [navGroups],
  );

  useEffect(() => {
    if (!pages.some(([key]) => key === page)) {
      setPage(pages[0]?.[0] || "overview");
    }
  }, [page, pages]);

  const currentPageLabel = pages.find(([key]) => key === page)?.[1] || moduleLabel;

  return (
    <div className="app-shell">
      <aside className={mobileNavOpen ? "sidebar nav-open" : "sidebar"}>
        <div className="logo-row">
          {safeImageUrl(currentSchool?.logoURL)
            ? <img src={safeImageUrl(currentSchool.logoURL)} alt="" />
            : <BrandMark size={42} />}
          <div>
            <strong>{currentSchool?.name || moduleLabel}</strong>
            <span>{moduleLabel} · {roleLabel(profile.role)}</span>
          </div>
          <button
            type="button"
            className="mobile-nav-toggle"
            aria-expanded={mobileNavOpen}
            aria-label={mobileNavOpen ? "Close menu" : "Open menu"}
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            {mobileNavOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
        <nav aria-label={`${moduleLabel} navigation`}>
          <button type="button" className="nav-switch-btn" onClick={() => { setMobileNavOpen(false); onModuleBack(); }}>
            <ArrowRight size={16} /> Switch System
          </button>
          {navGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map(([key, label, Icon]) => (
                <button
                  type="button"
                  key={key}
                  className={page === key ? "active" : ""}
                  onClick={() => { setPage(key); setMobileNavOpen(false); }}
                >
                  <Icon size={17} /> {label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button
            type="button"
            className={`sidebar-account-btn ${page === "profile" ? "active" : ""}`}
            onClick={() => { setPage("profile"); setMobileNavOpen(false); }}
          >
            <UserRound size={18} />
            <div>
              <strong>{profile.name || profile.username || "Account Profile"}</strong>
              <small>{user.email}</small>
            </div>
          </button>
          <button type="button" className="sidebar-signout-btn" onClick={() => logoutUser("manual", profile.docId)}>
            <LogOut size={16} /> Sign out
          </button>
        </div>
      </aside>

      <main className="content">
        <header className="topbar">
          <div>
            <span className="topbar-eyebrow">{moduleLabel} · {selectedYear}{currentSchool?.name ? ` · ${currentSchool.name}` : ""}</span>
            <h1>{currentPageLabel}</h1>
          </div>
          <div className="top-actions">
            <div className="year-school-stack">
              {isSuper && (
                <select
                  aria-label="Select school"
                  value={selectedSchool}
                  onChange={(e) => {
                    userPickedSchoolRef.current = true;
                    setManualYearOverride(false);
                    setSelectedSchool(e.target.value);
                  }}
                >
                  <option value="">Select school</option>
                  {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
                </select>
              )}
              <label className="year-control">
                Academic Year
                <select value={selectedYear} onChange={(e) => changeYear(e.target.value)}>
                  {availableYears.map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
              </label>
              {canAddAcademicYear && (
                <button type="button" className="year-add-button" onClick={addAcademicYear} title={`Add academic year ${manualNextYear} for ${currentSchool?.name || "this school"}`}>
                  <Plus size={15} /> Add {manualNextYear}
                </button>
              )}
            </div>
            <button className={`icon-button ${page === "profile" ? "active" : ""}`} onClick={() => setPage("profile")} title="Profile & Security">
              <UserRound size={18} />
            </button>
            <button className="icon-button" onClick={() => logoutUser("manual", profile.docId)} title="Sign out"><LogOut size={18} /></button>
          </div>
        </header>

        {schoolsError && (
          <div className="year-data-alert" role="alert">
            <div>
              <strong>Database read error: </strong>
              {schoolsError}
            </div>
          </div>
        )}

        {suggestedDataYear && (
          <div className="year-data-alert" role="status">
            <div>
              <strong>Records found in another year ({currentSchool?.name || "Current school"}): </strong>
              Academic year <strong>{selectedYear}</strong> has no students or classes yet, while{" "}
              <strong>{suggestedDataYear.count}</strong> record(s) exist in <strong>{suggestedDataYear.year}</strong>.
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="action-button primary compact-button"
                onClick={() => changeYear(suggestedDataYear.year)}
              >
                <CalendarDays size={15} />
                Open {suggestedDataYear.year}
              </button>
              <button
                type="button"
                className="action-button secondary-button compact-button"
                onClick={() => setDismissedYearNoticeKey(suggestedDataYear.noticeKey)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {schoolsLoading && schools.length === 0 && (
          <div className="year-data-alert" role="status">
            <div className="loading-inline">
              <Loader small />
              <span>Loading schools &amp; database records...</span>
            </div>
          </div>
        )}

        {isSuper && !schoolsLoading && schools.length === 0 && (
          <div className="year-data-alert" role="status">
            <div>
              <strong>No schools visible yet: </strong>
              If your existing records are stored in SQLite or Cloud Firestore, click Review &amp; Sync to restore them.
            </div>
            <button
              type="button"
              className="action-button primary compact-button"
              onClick={() => window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }))}
            >
              <RefreshCw size={15} />
              Review &amp; Sync Database
            </button>
          </div>
        )}

        {page === "overview" && <Overview schoolId={schoolFilter} year={selectedYear} currentSchool={currentSchool} />}
        {page === "students" && <Students schoolId={schoolFilter} year={selectedYear} profile={profile} currentSchool={currentSchool} />}
        {page === "inactive_students" && <Students schoolId={schoolFilter} year={selectedYear} profile={profile} currentSchool={currentSchool} inactiveOnly />}
        {page === "routes" && <RoutesManager schoolId={schoolFilter} year={selectedYear} profile={profile} currentSchool={currentSchool} />}
        {page === "payments" && <Payments schoolId={schoolFilter} year={selectedYear} profile={profile} dateFilter={paymentDateFilter} onDateFilterChange={setPaymentDateFilter} />}
        {page.startsWith("payroll_") && canAccessPayrollModule(profile) && <Payroll view={page} schoolId={schoolFilter} year={selectedYear} profile={profile} currentSchool={currentSchool} availableYears={availableYears} schools={schools} onNavigate={setPage} />}
        {page === "reports" && <Reports schoolId={schoolFilter} year={selectedYear} profile={profile} availableYears={availableYears} currentSchool={currentSchool} />}
        {page === "downloads" && <Downloads schoolId={schoolFilter} year={selectedYear} currentSchool={currentSchool} profile={profile} isSuper={isSuper} />}
        {page === "setup" && <Setup schoolId={schoolFilter} year={selectedYear} profile={profile} isSuper={isSuper} availableYears={availableYears} schools={schools} currentSchool={currentSchool} />}
        {page === "profile" && <ProfilePage user={user} profile={profile} currentSchool={currentSchool} />}
        {page === "cleanup" && isSuper && <DataCleanup schools={schools} profile={profile} />}
        {page === "admin" && (isSuper || profile.role === "school_admin") && (
          <Admin
            schools={schools}
            schoolsLoading={schoolsLoading}
            schoolId={schoolFilter}
            currentSchool={currentSchool}
            profile={profile}
            isSuper={isSuper}
            activeYear={selectedYear}
            availableYears={availableYears}
          />
        )}
      </main>
      {yearConfirmOpen && (
        <Modal title={`Add academic year ${manualNextYear} (${currentSchool?.name || "Selected school"})`} onClose={() => !yearSaving && setYearConfirmOpen(false)}>
          <div className="form-stack">
            <p className="notice">
              Add academic year <strong>{manualNextYear}</strong> for <strong>{currentSchool?.name || "this school"}</strong>?
              While in {currentAcademicYear()}, only one upcoming academic year ({manualNextYear}) can be added per school.
            </p>
            {rolloverError && <p className="error">{rolloverError}</p>}
            <div className="modal-actions">
              <button type="button" className="action-button secondary-button" onClick={() => setYearConfirmOpen(false)} disabled={yearSaving}>Cancel</button>
              <button type="button" className="primary" onClick={confirmAddAcademicYear} disabled={yearSaving || nextYearAlreadyAdded}>{yearSaving ? <Loader small /> : <Plus size={16} />} Confirm add {manualNextYear}</button>
            </div>
          </div>
        </Modal>
      )}
      {rolloverModal && (
        <Modal
          title={
            rolloverModal.step === "ask_setup"
              ? `Carry Setup to ${rolloverModal.toYear}`
              : `Academic Year ${rolloverModal.toYear} Ready`
          }
          onClose={() => !rolloverBusy && dismissRolloverPrompt()}
        >
          <div className="form-stack">
            {rolloverModal.step === "ask_setup" && (
              <>
                <p className="notice">
                  Academic year <strong>{rolloverModal.toYear}</strong> is ready for <strong>{currentSchool?.name || "this school"}</strong>! Choose which previous year (<strong>{rolloverModal.fromYear}</strong>) setups to carry into <strong>{rolloverModal.toYear}</strong>:
                </p>
                <div className="form-stack">
                  <label className="checkbox-line">
                    <input
                      type="checkbox"
                      checked={rolloverCopyFees}
                      onChange={(e) => setRolloverCopyFees(e.target.checked)}
                      disabled={rolloverBusy}
                    />
                    <span><strong>School Fees Setup</strong> (Classes, Fees, Bank Accounts, Configured Fee Types, Routes)</span>
                  </label>
                  <label className="checkbox-line">
                    <input
                      type="checkbox"
                      checked={rolloverCopyPayroll}
                      onChange={(e) => setRolloverCopyPayroll(e.target.checked)}
                      disabled={rolloverBusy}
                    />
                    <span><strong>Payroll Setup</strong> (Salary Rules, Payroll Banks, Contribution Rules, Employee Contributions, Active Loans)</span>
                  </label>
                </div>
                <div className="payroll-inline-hint">
                  Students, fee payments, and monthly payroll runs are not copied automatically.
                </div>
                {rolloverError && <p className="error">{rolloverError}</p>}
                <div className="modal-actions">
                  <button type="button" className="action-button secondary-button" onClick={dismissRolloverPrompt} disabled={rolloverBusy}>Skip for now</button>
                  <button type="button" className="primary" onClick={confirmCopyRolloverSetup} disabled={rolloverBusy || (!rolloverCopyFees && !rolloverCopyPayroll)}>
                    {rolloverBusy ? <Loader small /> : <Sparkles size={16} />} Accept & Copy Setup to {rolloverModal.toYear}
                  </button>
                </div>
              </>
            )}

            {rolloverModal.step === "done" && (
              <>
                <p className="success">
                  Academic year <strong>{rolloverModal.toYear}</strong> is active for <strong>{currentSchool?.name || "this school"}</strong> and selected setup from <strong>{rolloverModal.fromYear}</strong> has been transferred.
                </p>
                <div className="payroll-inline-hint">
                  {rolloverModal.copiedFees && (
                    <div>
                      <strong>Fees Setup:</strong> {rolloverModal.totals.copiedClasses} classes, {rolloverModal.totals.copiedFeeNames} fees, {rolloverModal.totals.copiedBankAccounts} bank accounts, {rolloverModal.totals.copiedFeeTypes} fee configurations, {rolloverModal.totals.copiedRoutes} routes.
                    </div>
                  )}
                  {rolloverModal.copiedPayroll && (
                    <div>
                      <strong>Payroll Setup:</strong> {rolloverModal.totals.copiedPayrollSettings} salary/bank/contribution rules, {rolloverModal.totals.copiedPayrollContributions} employee contributions, {rolloverModal.totals.copiedPayrollLoans} active loans.
                    </div>
                  )}
                </div>
                <div className="modal-actions">
                  <button type="button" className="primary" onClick={() => setRolloverModal(null)}>
                    <CheckCircle2 size={16} /> Continue to {rolloverModal.toYear}
                  </button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

function Overview({ schoolId, year, currentSchool = null }) {
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const {
    activeStudents,
    activePayments,
    totalCollected,
    expected,
    outstanding,
    collectionRate,
    recentPayments,
    classSummaries,
    feeNameSummaries,
    studentNameById,
    feeTypeNameById,
  } = useMemo(() => {
    const indexes = buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames);
    const activeStudents = students.filter(isActiveStudent);
    const activeStudentIds = new Set(activeStudents.map((s) => s.id));
    const activePayments = payments.filter((p) => activeStudentIds.has(p.studentId));
    const totalCollected = activePayments.reduce((sum, item) => sum + Number(item.amount || 0), 0);

    const expectedByClassKey = new Map();
    const collectedByClassKey = new Map();
    const studentsCountByClassKey = new Map();
    const expectedByFeeNameId = new Map();
    const collectedByFeeNameId = new Map();
    const collectedWithoutFeeName = new Map();

    let expected = 0;
    const studentNameById = new Map();
    students.forEach((s) => studentNameById.set(s.id, s.fullName || "Student"));
    const feeTypeNameById = new Map();
    feeTypes.forEach((f) => feeTypeNameById.set(f.id, f.name || "-"));

    activeStudents.forEach((student) => {
      const classKey = indexes.classKeyById.get(student.classId) || "";
      if (classKey) studentsCountByClassKey.set(classKey, (studentsCountByClassKey.get(classKey) || 0) + 1);
      const fees = getStudentFeeTypesIndexed(indexes, student);
      let studentExpected = 0;
      fees.forEach((fee) => {
        const amt = Number(fee.amount || 0);
        studentExpected += amt;
        if (fee.feeNameId) {
          expectedByFeeNameId.set(fee.feeNameId, (expectedByFeeNameId.get(fee.feeNameId) || 0) + amt);
        }
      });
      expected += studentExpected;
      if (classKey) {
        expectedByClassKey.set(classKey, (expectedByClassKey.get(classKey) || 0) + studentExpected);
      }
      const studentPaid = indexes.paidByStudentId.get(student.id) || 0;
      if (classKey && studentPaid > 0) {
        collectedByClassKey.set(classKey, (collectedByClassKey.get(classKey) || 0) + studentPaid);
      }
    });

    activePayments.forEach((payment) => {
      const amt = Number(payment.amount || 0);
      const feeType = indexes.feeTypeById.get(payment.feeTypeId);
      if (feeType?.feeNameId) {
        collectedByFeeNameId.set(feeType.feeNameId, (collectedByFeeNameId.get(feeType.feeNameId) || 0) + amt);
      } else if (feeType) {
        const key = `fee-type-${feeType.id}`;
        const existing = collectedWithoutFeeName.get(key) || {
          id: key,
          name: feeType.name || payment.feeTypeName || "Fee",
          expected: 0,
          collected: 0,
          rate: 100,
        };
        existing.collected += amt;
        collectedWithoutFeeName.set(key, existing);
      }
    });

    const outstanding = Math.max(expected - totalCollected, 0);
    const collectionRate = expected > 0 ? Math.min((totalCollected / expected) * 100, 100) : 0;
    const recentPayments = [...activePayments]
      .sort((a, b) => compareValues(b.paidAt, a.paidAt))
      .slice(0, 5);

    const seenClassKeys = new Set();
    const classSummaries = classes
      .filter((c) => {
        const key = String(c.name || "").trim().toLowerCase();
        if (!key || seenClassKeys.has(key)) return true;
        seenClassKeys.add(key);
        return true;
      })
      .map((classItem) => {
        const classKey = indexes.classKeyById.get(classItem.id) || "";
        const studentCount = classKey ? (studentsCountByClassKey.get(classKey) || 0) : 0;
        const classExpected = classKey ? (expectedByClassKey.get(classKey) || 0) : 0;
        const classCollected = classKey ? (collectedByClassKey.get(classKey) || 0) : 0;
        return {
          id: classItem.id,
          name: classItem.name || "-",
          students: studentCount,
          expected: classExpected,
          collected: classCollected,
          rate: classExpected > 0 ? Math.min((classCollected / classExpected) * 100, 100) : 0,
        };
      })
      .sort((a, b) => b.expected - a.expected)
      .slice(0, 6);

    const feeNameSummaries = feeNames
      .map((feeName) => {
        const expectedByFeeName = expectedByFeeNameId.get(feeName.id) || 0;
        const collectedByFeeName = collectedByFeeNameId.get(feeName.id) || 0;
        return {
          id: feeName.id,
          name: feeName.name || "Fee",
          expected: expectedByFeeName,
          collected: collectedByFeeName,
          rate: expectedByFeeName > 0 ? Math.min((collectedByFeeName / expectedByFeeName) * 100, 100) : 0,
        };
      })
      .filter((item) => item.expected > 0 || item.collected > 0)
      .sort((a, b) => b.expected - a.expected);

    collectedWithoutFeeName.forEach((item) => feeNameSummaries.push(item));

    return {
      activeStudents,
      activePayments,
      totalCollected,
      expected,
      outstanding,
      collectionRate,
      recentPayments,
      classSummaries,
      feeNameSummaries,
      studentNameById,
      feeTypeNameById,
    };
  }, [classes, feeNames, feeTypes, payments, students]);
  const loading = classesLoading || studentsLoading || paymentsLoading || feeTypesLoading || feeNamesLoading;

  if (!schoolId) {
    return (
      <section className="overview-page">
        <Panel title="School Status">
          <p className="notice">Select a school from the top bar to view its dashboard status.</p>
        </Panel>
      </section>
    );
  }

  return (
    <section className="overview-page">
      <div className="overview-hero">
        <div>
          <span><Sparkles size={16} /> {currentSchool?.name ? `${currentSchool.name} · ` : ""}Academic year {year}</span>
          <h2>Financial snapshot</h2>
          <p>{loading ? <span className="loading-inline"><Loader small /> Loading school records...</span> : `${activeStudents.length} active students across ${classes.length} classes.`}</p>
        </div>
        <div className="overview-meter" style={{ "--progress": `${collectionRate}%` }}>
          <strong>{collectionRate.toFixed(0)}%</strong>
          <span>Collected</span>
        </div>
      </div>

      <section className="grid stats-grid">
        <Stat title="Expected fees" value={money.format(expected)} icon={BadgeDollarSign} hint={`${feeTypes.length} configured fees across ${classes.length} classes`} variant="amount" />
        <Stat title="Total collected" value={money.format(totalCollected)} icon={Banknote} hint={`${activePayments.length} recorded receipts`} variant="amount" />
        <Stat title="Outstanding balance" value={money.format(outstanding)} icon={ShieldCheck} hint={`${collectionRate.toFixed(1)}% collection rate`} variant="amount" />
        <Stat title="Active students" value={activeStudents.length} icon={UsersRound} hint={`${students.length - activeStudents.length} inactive`} />
        <Stat title="Classes & fees" value={`${classes.length} / ${feeTypes.length}`} icon={Building2} hint={`Academic year ${year}`} />
      </section>

      <section className="overview-grid">
        <Panel title="Collection by class">
          {loading && classSummaries.length === 0 ? (
            <div className="loading-state-box">
              <Loader />
              <span>Loading class summary...</span>
            </div>
          ) : classSummaries.length === 0 ? <p className="empty-inline">No class data yet.</p> : (
            <div className="class-progress-list">
              {classSummaries.map((item) => (
                <div className="class-progress-row" key={item.id}>
                  <div>
                    <strong>{item.name}</strong>
                    <span>{item.students} students - {money.format(item.collected)} / {money.format(item.expected)}</span>
                  </div>
                  <div className="progress-track"><span style={{ width: `${item.rate}%` }} /></div>
                  <b>{item.rate.toFixed(0)}%</b>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <div className="overview-side-stack">
          <Panel title="Fee name collection">
            {loading && feeNameSummaries.length === 0 ? (
              <div className="loading-state-box">
                <Loader />
                <span>Loading fee collections...</span>
              </div>
            ) : feeNameSummaries.length === 0 ? <p className="empty-inline">No fee name collection data yet.</p> : (
              <div className="class-progress-list overview-overflow-card">
                {feeNameSummaries.map((item) => (
                  <div className="class-progress-row" key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <span>{money.format(item.collected)} / {money.format(item.expected)}</span>
                    </div>
                    <div className="progress-track"><span style={{ width: `${item.rate}%` }} /></div>
                    <b>{item.rate.toFixed(0)}%</b>
                  </div>
                ))}
              </div>
            )}
          </Panel>
          <Panel title="Recent payments">
            {loading && recentPayments.length === 0 ? (
              <div className="loading-state-box">
                <Loader />
                <span>Loading recent payments...</span>
              </div>
            ) : recentPayments.length === 0 ? <p className="empty-inline">No payments recorded yet.</p> : (
              <div className="recent-payment-list overview-overflow-card">
                {recentPayments.map((payment) => (
                  <div className="recent-payment-row" key={payment.id}>
                    <span><Banknote size={16} /></span>
                    <div>
                      <strong>{studentNameById.get(payment.studentId) || "Student"}</strong>
                      <small>{payment.feeTypeName || feeTypeNameById.get(payment.feeTypeId) || "-"} - {dateInputValue(payment.paidAt) || "-"}</small>
                    </div>
                    <b>{money.format(Number(payment.amount || 0))}</b>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </section>
    </section>
  );
}

function Stat({ title, value, icon: Icon, hint = "", variant = "" }) {
  return <article className={`stat ${variant === "amount" ? "stat-amount" : ""}`}><Icon /><span>{title}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</article>;
}

function ProfilePage({ user, profile, currentSchool }) {
  const hasPasswordProvider = user.providerData.some((item) => item.providerId === "password");
  const hasGoogleProvider = user.providerData.some((item) => item.providerId === "google.com");
  const [profileForm, setProfileForm] = useState({
    name: profile.name || user.displayName || "",
    username: profile.username || "",
  });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  async function saveProfile(event) {
    event.preventDefault();
    setProfileError("");
    setProfileMessage("");
    setSavingProfile(true);
    try {
      const name = capitalizeEach(profileForm.name);
      const username = profileForm.username.trim();
      if (!user.isCustomSession) {
        await updateProfile(user, { displayName: name || username || user.displayName || "" });
      }
      const profileDocId = profile.docId || profile.uid || user.uid;
      await updateDoc(doc(db, "users", profileDocId), {
        name,
        username,
        updatedAt: serverTimestamp(),
      });
      setProfileMessage("Profile updated.");
      recordActivity({
        action: "profile.updated",
        actor: profile,
        schoolId: profile.schoolId || null,
        entity: "users",
        entityId: profileDocId,
        details: { name, username },
      });
    } catch (error) {
      setProfileError(error.message || "Profile update failed.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    setPasswordError("");
    setPasswordMessage("");
    const newPassword = passwordForm.newPassword;
    if (newPassword.length < 6) {
      setPasswordError("Password must have at least 6 characters.");
      return;
    }
    if (newPassword !== passwordForm.confirmPassword) {
      setPasswordError("New password and confirmation do not match.");
      return;
    }
    if (hasPasswordProvider && !passwordForm.currentPassword) {
      setPasswordError("Enter your current password first.");
      return;
    }
    setSavingPassword(true);
    try {
      if (user.isCustomSession) {
        await changeSqlPassword({
          currentPassword: passwordForm.currentPassword,
          newPassword,
        });
        setPasswordMessage("Password updated. You can continue signing in with email/password.");
      } else if (hasPasswordProvider) {
        const credential = EmailAuthProvider.credential(user.email, passwordForm.currentPassword);
        await reauthenticateWithCredential(user, credential);
        await updatePassword(user, newPassword);
        setPasswordMessage("Password changed. You can continue signing in with email/password.");
      } else {
        const credential = EmailAuthProvider.credential(user.email, newPassword);
        try {
          await linkWithCredential(user, credential);
        } catch (error) {
          if (error.code === "auth/requires-recent-login" && hasGoogleProvider) {
            await reauthenticateWithPopup(user, new GoogleAuthProvider());
            await linkWithCredential(user, credential);
          } else {
            throw error;
          }
        }
        setPasswordMessage("Password set. You can now sign in with Google or email/password.");
      }
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      recordActivity({
        action: hasPasswordProvider ? "profile.password_changed" : "profile.password_set",
        actor: profile,
        schoolId: profile.schoolId || null,
        entity: "users",
        entityId: profile.uid,
        details: { providers: user.providerData.map((item) => item.providerId) },
      });
    } catch (error) {
      setPasswordError(user.isCustomSession ? (error?.message || "Password update failed.") : formatAuthError(error));
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <section className="profile-page">
      <Panel title="User profile">
        <div className="profile-header">
          <div className="profile-avatar"><UserRound size={30} /></div>
          <div>
            <strong>{profile.name || user.displayName || user.email}</strong>
            <span>{user.email}</span>
            <small>{roleLabel(profile.role)}{currentSchool?.name ? ` - ${currentSchool.name}` : ""}</small>
          </div>
        </div>
        <form className="form-grid" onSubmit={saveProfile}>
          <label>Full name<input value={profileForm.name} onChange={(event) => setProfileForm({ ...profileForm, name: event.target.value })} /></label>
          <label>Username<input value={profileForm.username} onChange={(event) => setProfileForm({ ...profileForm, username: event.target.value })} /></label>
          {profileError && <p className="error full-span">{profileError}</p>}
          {profileMessage && <p className="success full-span">{profileMessage}</p>}
          <button className="primary full-span" disabled={savingProfile}>{savingProfile ? <Loader small /> : <UserRound size={17} />} Save profile</button>
        </form>
      </Panel>

      <Panel title={hasPasswordProvider ? "Change password" : "Set password"}>
        <div className="password-provider-note">
          <KeyRound size={18} />
          <span>{hasPasswordProvider ? "This account already supports email/password sign-in." : "This Google account can be linked with an email/password login."}</span>
        </div>
        <form className="form-stack" onSubmit={savePassword}>
          {hasPasswordProvider && (
            <label>Current password<input type="password" value={passwordForm.currentPassword} onChange={(event) => setPasswordForm({ ...passwordForm, currentPassword: event.target.value })} /></label>
          )}
          <label>New password<input required type="password" minLength={6} value={passwordForm.newPassword} onChange={(event) => setPasswordForm({ ...passwordForm, newPassword: event.target.value })} /></label>
          <label>Confirm new password<input required type="password" minLength={6} value={passwordForm.confirmPassword} onChange={(event) => setPasswordForm({ ...passwordForm, confirmPassword: event.target.value })} /></label>
          {passwordError && <p className="error">{passwordError}</p>}
          {passwordMessage && <p className="success">{passwordMessage}</p>}
          <button className="primary" disabled={savingPassword}>{savingPassword ? <Loader small /> : <KeyRound size={17} />} {hasPasswordProvider ? "Change password" : "Set password"}</button>
        </form>
      </Panel>
    </section>
  );
}

async function deleteCollectionBySchool(collectionName, schoolId) {
  const snapshot = await getDocs(query(collection(db, collectionName), where("schoolId", "==", schoolId)));
  let deleted = 0;
  let batch = writeBatch(db);
  let count = 0;
  for (const item of snapshot.docs) {
    batch.delete(item.ref);
    count += 1;
    deleted += 1;
    if (count >= 430) {
      await batch.commit();
      batch = writeBatch(db);
      count = 0;
    }
  }
  if (count > 0) await batch.commit();
  return deleted;
}

function DataCleanup({ schools, profile }) {
  const [schoolId, setSchoolId] = useState("");
  const [cleanupMode, setCleanupMode] = useState("payments");
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const selectedSchool = schools.find((school) => school.id === schoolId);
  const requiredConfirm = cleanupMode === "all" ? "DELETE ALL" : "DELETE PAYMENTS";
  const ready = Boolean(schoolId && confirmText.trim().toUpperCase() === requiredConfirm);

  async function runCleanup(event) {
    event.preventDefault();
    setMessage("");
    setError("");
    if (!ready) {
      setError(`Type ${requiredConfirm} to confirm.`);
      return;
    }
    const actionLabel = cleanupMode === "all" ? "students and payments" : "payments only";
    const confirmed = window.confirm(`This will permanently delete ${actionLabel} for ${selectedSchool?.name || "the selected school"}. Continue?`);
    if (!confirmed) return;
    setBusy(true);
    try {
      const deletedPayments = await deleteCollectionBySchool("payments", schoolId);
      const deletedStudents = cleanupMode === "all" ? await deleteCollectionBySchool("students", schoolId) : 0;
      recordActivity({
        action: cleanupMode === "all" ? "cleanup.students_payments_deleted" : "cleanup.payments_deleted",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: {
          schoolName: selectedSchool?.name || "",
          deletedPayments,
          deletedStudents,
        },
      });
      setMessage(`Deleted ${deletedPayments} payments${cleanupMode === "all" ? ` and ${deletedStudents} students` : ""}.`);
      setConfirmText("");
    } catch (err) {
      setError(err.message || "Cleanup failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cleanup-page">
      <Panel title="Super Admin data cleanup">
        <div className="danger-zone">
          <Trash2 size={24} />
          <div>
            <strong>Permanent delete action</strong>
            <span>Use this only when you intentionally want to clear payments or students for one school. This cannot be undone.</span>
          </div>
        </div>
        <form className="form-stack" onSubmit={runCleanup}>
          <label>School
            <select required value={schoolId} onChange={(event) => {
              setSchoolId(event.target.value);
              setMessage("");
              setError("");
            }}>
              <option value="">Select school</option>
              {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
            </select>
          </label>
          <div className="cleanup-mode-grid">
            <label className="cleanup-option">
              <input type="radio" name="cleanupMode" value="payments" checked={cleanupMode === "payments"} onChange={() => {
                setCleanupMode("payments");
                setConfirmText("");
              }} />
              <span><strong>Delete payments only</strong><small>Students remain, all payment records for this school are removed.</small></span>
            </label>
            <label className="cleanup-option">
              <input type="radio" name="cleanupMode" value="all" checked={cleanupMode === "all"} onChange={() => {
                setCleanupMode("all");
                setConfirmText("");
              }} />
              <span><strong>Delete students + payments</strong><small>Payment records are removed first, then all students for this school.</small></span>
            </label>
          </div>
          <label>Confirmation
            <input
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              placeholder={`Type ${requiredConfirm}`}
            />
          </label>
          {error && <p className="error">{error}</p>}
          {message && <p className="success">{message}</p>}
          <button className="action-button danger-button cleanup-submit" disabled={!ready || busy}>
            {busy ? <Loader small /> : <Trash2 size={17} />} Delete selected data
          </button>
        </form>
      </Panel>
    </section>
  );
}

function useScoped(name, schoolId, year, sortField = "createdAt") {
  return useCollection(name, [["schoolId", "==", schoolId || "__none__"], ["year", "==", Number(year)]], sortField, Boolean(schoolId && year));
}

function StudentCollectionReportModal({ reportPreview, pdfLayout, currentSchool, year, onClose }) {
  if (!reportPreview) return null;
  const layout = normalizeFeesReportLayout(pdfLayout, currentSchool);
  const pdfTextBlocks = ["header", "title", "meta", "bodyNote", "footer"];

  function renderReportPreviewTextBlock(blockId) {
    const block = layout.blocks?.[blockId];
    if (!block || block.hidden) return null;
    const renderedText = applyFeesReportTokens(block.text, reportPreview, year).trim();
    if (!renderedText) return null;
    return (
      <div
        className="pdf-report-block pdf-report-text"
        style={{
          left: block.x,
          top: block.y,
          width: block.w,
          fontSize: `${block.size}px`,
          fontWeight: block.bold ? 800 : 400,
          textAlign: block.align,
        }}
        key={blockId}
      >
        {renderedText}
      </div>
    );
  }

  function renderReportPreviewLogoBlock(blockId, src) {
    const block = layout.blocks?.[blockId];
    if (!block || block.hidden || !src) return null;
    const watermark = block.type === "watermark";
    return (
      <img
        className={`pdf-report-block pdf-report-logo ${watermark ? "pdf-report-watermark" : ""}`}
        style={{ left: block.x, top: block.y, width: block.size, height: block.size, opacity: watermark ? block.opacity : 1 }}
        src={src}
        alt=""
        key={blockId}
      />
    );
  }

  function printReportPreview() {
    const paymentColumns = reportPreview.paymentColumns || [];
    const paymentColgroup = [
      `<col style="width:18%">`,
      `<col style="width:17%">`,
      ...paymentColumns.map(() => `<col>`),
      `<col style="width:16%">`,
    ].join("");
    const paymentHeaderCells = paymentColumns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("");
    const paymentRows = reportPreview.paymentRows.length
      ? reportPreview.paymentRows.map((payment) => `
        <tr>
          <td>${escapeHtml(payment.date || "-")}</td>
          <td>${escapeHtml(payment.receiptNo)}</td>
          ${paymentColumns.map((column) => `<td class="money-cell">${Number(payment.amounts?.[column.key] || 0) > 0 ? escapeHtml(money.format(payment.amounts[column.key])) : "-"}</td>`).join("")}
          <td class="money-cell total-cell">${escapeHtml(money.format(payment.total || 0))}</td>
        </tr>
      `).join("")
      : `<tr><td colspan="${3 + paymentColumns.length}">No payments recorded for this student.</td></tr>`;
    const paymentTotalsRow = reportPreview.paymentRows.length
      ? `<tr>
          <td colspan="2"><strong>Total</strong></td>
          ${paymentColumns.map((column) => `<td class="money-cell total-cell">${escapeHtml(money.format(reportPreview.paymentColumnTotals?.[column.key] || 0))}</td>`).join("")}
          <td class="money-cell total-cell">${escapeHtml(money.format(reportPreview.paymentGrandTotal || 0))}</td>
        </tr>`
      : "";
    const feeSummaryRows = reportPreview.feeRows.length
      ? reportPreview.feeRows.map((feeRow) => `
        <tr>
          <td>${escapeHtml(feeRow.feeName)}</td>
          <td>${bankInfoHtml(feeRow.bankInfo)}</td>
          <td>${escapeHtml(money.format(feeRow.expected))}</td>
          <td>${escapeHtml(money.format(feeRow.paid))}</td>
          <td>${escapeHtml(reportBalanceDisplay(feeRow.balance))}</td>
        </tr>
      `).join("")
      : `<tr><td colspan="5">No registered fees found for this student.</td></tr>`;
    const { blocks } = layout;
    const blockStyle = (block) => `left:${Number(block.x || 0)}px;top:${Number(block.y || 0)}px;${block.w ? `width:${Number(block.w)}px;` : ""}`;
    const textBlockHtml = (blockId) => {
      const block = blocks[blockId];
      if (!block || block.hidden) return "";
      const renderedText = applyFeesReportTokens(block.text, reportPreview, year).trim();
      if (!renderedText) return "";
      const safeAlign = ["left", "center", "right"].includes(block.align) ? block.align : "left";
      return `<div class="pdf-item text-block" style="${blockStyle(block)}font-size:${Number(block.size) || 11}px;font-weight:${block.bold ? 800 : 400};text-align:${safeAlign};">${escapeHtml(renderedText).replaceAll("\n", "<br>")}</div>`;
    };
    const logoBlockHtml = (blockId, src, label) => {
      const block = blocks[blockId];
      const safeSrc = safeImageUrl(src);
      if (!block || block.hidden || !safeSrc) return "";
      const logoSize = Number(block.size) || 72;
      return `<img class="pdf-item logo-block" style="${blockStyle(block)}width:${logoSize}px;height:${logoSize}px;" src="${escapeHtml(safeSrc)}" alt="${escapeHtml(label)}" />`;
    };
    const watermarkBlockHtml = () => {
      const block = blocks.watermarkLogo;
      const safeSrc = safeImageUrl(block?.dataUrl || layout.watermarkLogoDataUrl);
      if (!block || block.hidden || !safeSrc) return "";
      const wmSize = Number(block.size) || 260;
      return `<img class="pdf-item watermark-block" style="${blockStyle(block)}width:${wmSize}px;height:${wmSize}px;opacity:${Number(block.opacity || 0.1)};" src="${escapeHtml(safeSrc)}" alt="Watermark logo" />`;
    };
    const summaryBlock = blocks.summary;
    const paymentsBlock = blocks.payments;
    const paymentsPrintStyle = paymentsBlock
      ? `left:${Number(paymentsBlock.x || 0)}px;top:${reportPaymentsTop(layout, reportPreview)}px;${paymentsBlock.w ? `width:${Number(paymentsBlock.w)}px;` : ""}`
      : "";
    const printMarginMm = Number(layout.pageMargin || 0);
    const mmToPx = 96 / 25.4;
    const printScale = Math.min(((210 - (printMarginMm * 2)) * mmToPx) / 595, ((297 - (printMarginMm * 2)) * mmToPx) / 842);
    const safeFont = safeCssFontFamily(layout.fontFamily);
    const safeFontSize = Number(layout.fontSize) || 11;
    const safeHeaderColor = safeCssHexColor(layout.tableHeaderColor, "#e6f2f4");
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>${escapeHtml(reportPreview.name)} fee report</title>
          <style>
            @page { size: A4 portrait; margin: 0; }
            * { box-sizing: border-box; }
            html, body { width: 210mm; min-height: 297mm; margin: 0; background: white; }
            body { color: #0f172a; font-family: "${safeFont}", Arial, sans-serif; font-size: ${safeFontSize}px; }
            .print-page { width: 210mm; height: 297mm; overflow: hidden; padding: ${printMarginMm}mm; background: white; }
            .print-scale { width: ${595 * printScale}px; height: ${842 * printScale}px; overflow: visible; transform-origin: top left; transform: scale(${printScale}); }
            .report { position: relative; width: 595px; height: 842px; border: 0; padding: 0; overflow: hidden; }
            .pdf-item { position: absolute; }
            .text-block { line-height: 1.25; white-space: normal; overflow-wrap: anywhere; }
            .logo-block { object-fit: contain; border: 1px solid #cbd5e1; padding: 4px; background: white; }
            .watermark-block { object-fit: contain; pointer-events: none; z-index: 0; }
            .text-block, .logo-block, .summary, .payments-wrap { z-index: 1; }
            table { width: 100%; border-collapse: collapse; table-layout: fixed; page-break-inside: auto; }
            th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; word-break: break-word; overflow-wrap: anywhere; }
            th { background: ${safeHeaderColor}; color: #254451; font-weight: 700; }
            .summary { position: absolute; }
            .summary col:nth-child(1) { width: 17%; }
            .summary col:nth-child(2) { width: 29%; }
            .summary col:nth-child(3),
            .summary col:nth-child(4),
            .summary col:nth-child(5) { width: 18%; }
            .summary th:nth-child(3),
            .summary th:nth-child(4),
            .summary th:nth-child(5),
            .summary td:nth-child(3),
            .summary td:nth-child(4),
            .summary td:nth-child(5) { white-space: nowrap; word-break: normal; overflow-wrap: normal; text-align: right; }
            .summary tfoot td { font-weight: 800; background: #f8fbfc; }
            .payments-wrap { position: absolute; }
            .payments-title { margin: 0 0 6px; font-size: 13px; font-weight: 800; }
            .payments .money-cell { white-space: nowrap; word-break: normal; overflow-wrap: normal; text-align: right; }
            .payments .total-cell { font-weight: 800; background: #f8fbfc; }
            tr { page-break-inside: avoid; }
          </style>
        </head>
        <body>
          <div class="print-page">
            <div class="print-scale">
              <section class="report">
                ${watermarkBlockHtml()}
                ${logoBlockHtml("schoolLogo", reportPreview.schoolLogoURL, "School logo")}
                ${logoBlockHtml("systemLogo", blocks.systemLogo.dataUrl || layout.extraLogoDataUrl, "System logo")}
                ${textBlockHtml("header")}
                ${textBlockHtml("title")}
                ${textBlockHtml("meta")}
                ${textBlockHtml("bodyNote")}
                ${summaryBlock && !summaryBlock.hidden ? `<table class="summary" style="${blockStyle(summaryBlock)}">
                  <colgroup><col><col><col><col><col></colgroup>
                  <thead>
                    <tr><th>Fee type</th><th>Bank</th><th>Expected</th><th>Paid</th><th>Debt</th></tr>
                  </thead>
                  <tbody>${feeSummaryRows}</tbody>
                  <tfoot>
                    <tr><td>Total</td><td>-</td><td>${escapeHtml(money.format(reportPreview.expected))}</td><td>${escapeHtml(money.format(reportPreview.paid))}</td><td>${escapeHtml(reportBalanceDisplay(reportPreview.balance))}</td></tr>
                  </tfoot>
                </table>` : ""}
                ${paymentsBlock && !paymentsBlock.hidden ? `<div class="payments-wrap" style="${paymentsPrintStyle}">
                  <div class="payments-title">Fee payment breakdown</div>
                  <table class="payments">
                    <colgroup>${paymentColgroup}</colgroup>
                    <thead>
                      <tr><th>Payment date</th><th>Receipt</th>${paymentHeaderCells}<th>Total</th></tr>
                    </thead>
                    <tbody>${paymentRows}</tbody>
                    ${paymentTotalsRow ? `<tfoot>${paymentTotalsRow}</tfoot>` : ""}
                  </table>
                </div>` : ""}
                ${textBlockHtml("footer")}
              </section>
            </div>
          </div>
        </body>
      </html>
    `;
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    const frameWindow = frame.contentWindow;
    const frameDocument = frameWindow?.document;
    if (!frameWindow || !frameDocument) {
      frame.remove();
      return;
    }
    frameDocument.open();
    frameDocument.write(html);
    frameDocument.close();
    setTimeout(() => {
      frameWindow.focus();
      frameWindow.print();
      setTimeout(() => frame.remove(), 1000);
    }, 250);
  }

  return (
    <Modal title="Student collection report" onClose={onClose}>
      <div className="report-a4-preview-wrap">
        <div
          className="pdf-report-page"
          style={{
            fontFamily: `${layout.fontFamily}, Arial, sans-serif`,
            borderColor: layout.borderColor,
          }}
        >
          {renderReportPreviewLogoBlock("watermarkLogo", layout.blocks.watermarkLogo.dataUrl || layout.watermarkLogoDataUrl)}
          {renderReportPreviewLogoBlock("schoolLogo", reportPreview.schoolLogoURL)}
          {renderReportPreviewLogoBlock("systemLogo", layout.blocks.systemLogo.dataUrl || layout.extraLogoDataUrl)}
          {pdfTextBlocks.map((blockId) => renderReportPreviewTextBlock(blockId))}
          {!layout.blocks.summary.hidden && (
            <table
              className="pdf-report-block pdf-report-table"
              style={{ left: layout.blocks.summary.x, top: layout.blocks.summary.y, width: layout.blocks.summary.w }}
            >
              <colgroup className="fee-summary-cols"><col /><col /><col /><col /><col /></colgroup>
              <thead>
                <tr><th style={{ background: layout.tableHeaderColor }}>Fee type</th><th style={{ background: layout.tableHeaderColor }}>Bank</th><th style={{ background: layout.tableHeaderColor }}>Expected</th><th style={{ background: layout.tableHeaderColor }}>Paid</th><th style={{ background: layout.tableHeaderColor }}>Debt</th></tr>
              </thead>
              <tbody>
                {reportPreview.feeRows.length === 0 ? (
                  <tr><td colSpan="5">No registered fees found for this student.</td></tr>
                ) : reportPreview.feeRows.map((feeRow, index) => (
                  <tr key={`${feeRow.feeName}-${index}`}>
                    <td>{feeRow.feeName}</td>
                    <td>{renderBankInfo(feeRow.bankInfo)}</td>
                    <td>{money.format(feeRow.expected)}</td>
                    <td>{money.format(feeRow.paid)}</td>
                    <td>{reportBalanceDisplay(feeRow.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td>Total</td><td>-</td><td>{money.format(reportPreview.expected)}</td><td>{money.format(reportPreview.paid)}</td><td>{reportBalanceDisplay(reportPreview.balance)}</td></tr>
              </tfoot>
            </table>
          )}
          {!layout.blocks.payments.hidden && (
            <div
              className="pdf-report-block pdf-report-payments"
              style={{ left: layout.blocks.payments.x, top: reportPaymentsTop(layout, reportPreview), width: layout.blocks.payments.w }}
            >
              <strong>Fee payment breakdown</strong>
              <table>
                <colgroup>
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "17%" }} />
                  {(reportPreview.paymentColumns || []).map((column) => <col key={column.key} />)}
                  <col style={{ width: "16%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={{ background: layout.tableHeaderColor }}>Payment date</th>
                    <th style={{ background: layout.tableHeaderColor }}>Receipt</th>
                    {(reportPreview.paymentColumns || []).map((column) => (
                      <th key={column.key} style={{ background: layout.tableHeaderColor }}>{column.label}</th>
                    ))}
                    <th style={{ background: layout.tableHeaderColor }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {reportPreview.paymentRows.length === 0 ? (
                    <tr><td colSpan={3 + (reportPreview.paymentColumns || []).length}>No payments recorded for this student.</td></tr>
                  ) : reportPreview.paymentRows.map((payment, index) => (
                    <tr key={`${payment.key || "payment"}-${index}`}>
                      <td>{payment.date || "-"}</td>
                      <td>{payment.receiptNo || "-"}</td>
                      {(reportPreview.paymentColumns || []).map((column) => (
                        <td key={column.key} className="money-cell">{Number(payment.amounts?.[column.key] || 0) > 0 ? money.format(payment.amounts[column.key]) : "-"}</td>
                      ))}
                      <td className="money-cell total-cell">{money.format(payment.total || 0)}</td>
                    </tr>
                  ))}
                </tbody>
                {reportPreview.paymentRows.length > 0 && (
                  <tfoot>
                    <tr>
                      <td colSpan="2">Total</td>
                      {(reportPreview.paymentColumns || []).map((column) => (
                        <td key={column.key} className="money-cell total-cell">{money.format(reportPreview.paymentColumnTotals?.[column.key] || 0)}</td>
                      ))}
                      <td className="money-cell total-cell">{money.format(reportPreview.paymentGrandTotal || 0)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      </div>
      <button type="button" className="primary" onClick={printReportPreview}><Download size={17} /> Print / Save PDF</button>
    </Modal>
  );
}

const EMPTY_STUDENT_FORM = {
  fullName: "",
  admissionNumber: "",
  sex: "",
  classId: "",
  stream: "A",
  guardianName: "",
  phone: "",
  routeId: "",
  assignedFeeTypeIds: [],
  customFeeAmounts: {},
};

function RegisterStudentModal({ year, schoolId, orderedClasses, indexes, routes = [], onSave, onClose }) {
  const [form, setForm] = useState(EMPTY_STUDENT_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const classFees = useMemo(
    () => getAssignableFeeTypesIndexed(indexes, form.classId),
    [indexes, form.classId],
  );
  const selectedFeeIds = Array.isArray(form.assignedFeeTypeIds)
    ? form.assignedFeeTypeIds
    : classFees.map((f) => f.id);
  const requiresRoute = useMemo(
    () => classFees.some((fee) => selectedFeeIds.includes(fee.id) && feeRequiresRoute(fee, indexes.feeNameById)),
    [classFees, selectedFeeIds, indexes.feeNameById],
  );

  function handleClassChange(classId) {
    const nextFees = getAssignableFeeTypesIndexed(indexes, classId);
    const customFeeAmounts = { ...(form.customFeeAmounts || {}) };
    nextFees.forEach((fee) => {
      if (customFeeAmounts[fee.id] === undefined || customFeeAmounts[fee.id] === "") {
        customFeeAmounts[fee.id] = Number(fee.amount || 0);
      }
    });
    setForm({
      ...form,
      classId,
      assignedFeeTypeIds: nextFees.map((fee) => fee.id),
      customFeeAmounts,
    });
  }

  function toggleFee(feeTypeId) {
    const current = new Set(selectedFeeIds);
    const customFeeAmounts = { ...(form.customFeeAmounts || {}) };
    if (current.has(feeTypeId)) {
      current.delete(feeTypeId);
      delete customFeeAmounts[feeTypeId];
    } else {
      const fee = indexes.feeTypeById.get(feeTypeId);
      current.add(feeTypeId);
      customFeeAmounts[feeTypeId] = customFeeAmounts[feeTypeId] ?? Number(fee?.amount || 0);
    }
    setError("");
    setForm({ ...form, assignedFeeTypeIds: [...current], customFeeAmounts });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (requiresRoute && !form.routeId) {
      setError("Select a route for this student because one of the selected fees requires a route.");
      return;
    }
    setSaving(true);
    try {
      await onSave(form);
    } catch (err) {
      setError(err?.message || "Failed to save student.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Register student - ${year}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form-grid student-form">
        <label>Full name<input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: capitalizeEach(e.target.value) })} /></label>
        <label>Sex<select required value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}><option value="">Select sex</option><option value="Male">Male</option><option value="Female">Female</option></select></label>
        <label className="prem-field">Prem<input required value={form.admissionNumber} onChange={(e) => setForm({ ...form, admissionNumber: e.target.value })} /></label>
        <label className="class-field">Class<select required value={form.classId} onChange={(e) => handleClassChange(e.target.value)}><option value="">Select class</option>{orderedClasses.map((item) => <option key={item.id} value={item.id}>{item.name || "-"}</option>)}</select></label>
        <label className="stream-field">Stream<select required value={form.stream} onChange={(e) => setForm({ ...form, stream: e.target.value })}>{streams.map((stream) => <option key={stream} value={stream}>{stream}</option>)}</select></label>
        <label>Guardian name<input value={form.guardianName} onChange={(e) => setForm({ ...form, guardianName: capitalizeEach(e.target.value) })} /></label>
        <label>Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <div className="checkbox-group full-span">
          <span>Student fees</span>
          {classFees.length === 0 ? <p className="empty-inline">Select class first.</p> : classFees.map((fee) => {
            const checked = selectedFeeIds.includes(fee.id);
            const hasRoute = feeRequiresRoute(fee, indexes.feeNameById);
            return (
              <div className="checkbox-line student-fee-line" key={fee.id}>
                <label>
                  <input type="checkbox" checked={checked} onChange={() => toggleFee(fee.id)} />
                  <span>{fee.name} - {money.format(fee.amount || 0)}{hasRoute ? " (Route)" : ""}</span>
                </label>
                {checked && (
                  <input
                    type="number"
                    min="0"
                    value={form.customFeeAmounts?.[fee.id] ?? fee.amount ?? ""}
                    onChange={(e) => setForm({
                      ...form,
                      customFeeAmounts: { ...(form.customFeeAmounts || {}), [fee.id]: e.target.value },
                    })}
                    aria-label={`${fee.name} student amount`}
                  />
                )}
              </div>
            );
          })}
        </div>
        {requiresRoute && (
          <label className="full-span">
            Route name *
            <select required value={form.routeId || ""} onChange={(e) => {
              setError("");
              setForm({ ...form, routeId: e.target.value });
            }}>
              <option value="">Select route name</option>
              {routes.map((route) => (
                <option key={route.id} value={route.id}>{route.name} ({route.routeCode})</option>
              ))}
            </select>
            {routes.length === 0 && <span className="row-note">No routes found yet. Add routes in Setup -&gt; Add route first.</span>}
          </label>
        )}
        {error && <p className="error full-span">{error}</p>}
        <button className="primary full-span" disabled={!schoolId || saving}>{saving ? <Loader small /> : <Plus size={17} />} Save student</button>
      </form>
    </Modal>
  );
}

function EditStudentModal({ student, year, orderedClasses, indexes, routes = [], onSaveEdit, onClose }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!student) {
      setDraft(null);
      setError("");
      return;
    }
    const baseFees = getAssignableFeeTypesIndexed(indexes, student.classId);
    const assignedFeeTypeIds = Array.isArray(student.assignedFeeTypeIds)
      ? student.assignedFeeTypeIds
      : baseFees.map((fee) => fee.id);
    const customFeeAmounts = { ...(student.customFeeAmounts || {}) };
    baseFees.forEach((fee) => {
      if (customFeeAmounts[fee.id] === undefined || customFeeAmounts[fee.id] === "") {
        customFeeAmounts[fee.id] = Number(fee.amount || 0);
      }
    });
    const matchedRoute = resolveStudentRoute(student, routes);
    setDraft({ ...student, routeId: matchedRoute ? matchedRoute.id : (student.routeId || ""), assignedFeeTypeIds, customFeeAmounts });
    setError("");
  }, [student, indexes, routes]);

  const classFees = useMemo(
    () => (draft ? getAssignableFeeTypesIndexed(indexes, draft.classId) : []),
    [indexes, draft?.classId],
  );
  const selectedFeeIds = useMemo(
    () => (draft ? (Array.isArray(draft.assignedFeeTypeIds) ? draft.assignedFeeTypeIds : classFees.map((fee) => fee.id)) : []),
    [draft, classFees],
  );
  const requiresRoute = useMemo(
    () => classFees.some((fee) => selectedFeeIds.includes(fee.id) && feeRequiresRoute(fee, indexes.feeNameById)),
    [classFees, selectedFeeIds, indexes.feeNameById],
  );

  if (!student || !draft) return null;

  function handleClassChange(classId) {
    const nextFees = getAssignableFeeTypesIndexed(indexes, classId);
    const customFeeAmounts = { ...(draft.customFeeAmounts || {}) };
    nextFees.forEach((fee) => {
      if (customFeeAmounts[fee.id] === undefined || customFeeAmounts[fee.id] === "") {
        customFeeAmounts[fee.id] = Number(fee.amount || 0);
      }
    });
    setError("");
    setDraft({
      ...draft,
      classId,
      assignedFeeTypeIds: nextFees.map((fee) => fee.id),
      customFeeAmounts,
    });
  }

  function toggleFee(feeTypeId) {
    const current = new Set(selectedFeeIds);
    const customFeeAmounts = { ...(draft.customFeeAmounts || {}) };
    if (current.has(feeTypeId)) {
      current.delete(feeTypeId);
      delete customFeeAmounts[feeTypeId];
    } else {
      const fee = indexes.feeTypeById.get(feeTypeId);
      current.add(feeTypeId);
      customFeeAmounts[feeTypeId] = customFeeAmounts[feeTypeId] ?? Number(fee?.amount || 0);
    }
    setError("");
    setDraft({ ...draft, assignedFeeTypeIds: [...current], customFeeAmounts });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (requiresRoute && !draft.routeId) {
      setError("Select a route for this student because one of the selected fees requires a route.");
      return;
    }
    setSaving(true);
    try {
      const errMessage = await onSaveEdit(draft);
      if (errMessage) setError(errMessage);
    } catch (err) {
      setError(err?.message || "Failed to update student.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Edit student - ${year}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form-grid student-form">
        <label>Full name<input required value={draft.fullName || ""} onChange={(e) => setDraft({ ...draft, fullName: capitalizeEach(e.target.value) })} /></label>
        <label>Sex<select required value={draft.sex || ""} onChange={(e) => setDraft({ ...draft, sex: e.target.value })}><option value="">Select sex</option><option value="Male">Male</option><option value="Female">Female</option></select></label>
        <label className="prem-field">Prem<input required value={draft.admissionNumber || ""} onChange={(e) => setDraft({ ...draft, admissionNumber: e.target.value })} /></label>
        <label className="class-field">Class<select required value={draft.classId || ""} onChange={(e) => handleClassChange(e.target.value)}><option value="">Select class</option>{orderedClasses.map((item) => <option key={item.id} value={item.id}>{item.name || "-"}</option>)}</select></label>
        <label className="stream-field">Stream<select required value={draft.stream || "A"} onChange={(e) => setDraft({ ...draft, stream: e.target.value })}>{streams.map((stream) => <option key={stream} value={stream}>{stream}</option>)}</select></label>
        <label>Guardian name<input value={draft.guardianName || ""} onChange={(e) => setDraft({ ...draft, guardianName: capitalizeEach(e.target.value) })} /></label>
        <label>Phone<input value={draft.phone || ""} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></label>
        <div className="checkbox-group full-span">
          <span>Student fees</span>
          {classFees.length === 0 ? <p className="empty-inline">Select class first.</p> : classFees.map((fee) => {
            const checked = selectedFeeIds.includes(fee.id);
            const paid = indexes.paidByStudentFeeKey.get(`${draft.id}|${fee.id}`) || 0;
            const hasRoute = feeRequiresRoute(fee, indexes.feeNameById);
            return (
              <div className="checkbox-line student-fee-line" key={fee.id}>
                <label>
                  <input type="checkbox" checked={checked} onChange={() => toggleFee(fee.id)} />
                  <span>{fee.name} - {money.format(fee.amount || 0)}{hasRoute ? " (Route)" : ""}</span>
                </label>
                {checked && (
                  <input
                    type="number"
                    min={paid}
                    value={draft.customFeeAmounts?.[fee.id] ?? fee.amount ?? ""}
                    onChange={(e) => {
                      setError("");
                      setDraft({
                        ...draft,
                        customFeeAmounts: { ...(draft.customFeeAmounts || {}), [fee.id]: e.target.value },
                      });
                    }}
                    aria-label={`${fee.name} student amount`}
                  />
                )}
              </div>
            );
          })}
        </div>
        {(requiresRoute || Boolean(draft.routeId)) && (
          <label className="full-span">
            Route name {requiresRoute ? "*" : ""}
            <select required={requiresRoute} value={draft.routeId || ""} onChange={(e) => {
              setError("");
              setDraft({ ...draft, routeId: e.target.value });
            }}>
              <option value="">{requiresRoute ? "Select route name" : "-- No route --"}</option>
              {draft.routeId && !routes.some((route) => route.id === draft.routeId) && student.routeName && (
                <option value={draft.routeId}>{student.routeName} ({student.routeCode || "Route"})</option>
              )}
              {routes.map((route) => (
                <option key={route.id} value={route.id}>{route.name} ({route.routeCode})</option>
              ))}
            </select>
            {routes.length === 0 && <span className="row-note">No routes found yet. Add routes in Setup -&gt; Add route first.</span>}
          </label>
        )}
        {error && <p className="error full-span">{error}</p>}
        <button className="primary full-span" disabled={saving}>{saving ? <Loader small /> : <Pencil size={17} />} Save changes</button>
      </form>
    </Modal>
  );
}

function PayFeesModal({ student, indexes, onSavePayment, onClose }) {
  const [studentPayment, setStudentPayment] = useState({
    amounts: {},
    paidDate: todayDate(),
    receiptNo: "",
    method: "Bank",
  });
  const [error, setError] = useState("");
  const [warning, setWarning] = useState(null);
  const [saving, setSaving] = useState(false);

  const studentFees = useMemo(
    () => (student ? getStudentFeeTypesIndexed(indexes, student) : []),
    [indexes, student],
  );

  useEffect(() => {
    if (!student) return;
    const hasBalance = studentFees.some(
      (fee) => Math.max(Number(fee.amount || 0) - (indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0), 0) > 0,
    );
    setStudentPayment({
      amounts: {},
      paidDate: todayDate(),
      receiptNo: "",
      method: "Bank",
    });
    setError(!hasBalance ? "This student has no remaining balance." : "");
    setWarning(null);
  }, [student, studentFees, indexes]);

  if (!student) return null;

  const totalEntered = Object.values(studentPayment.amounts || {}).reduce(
    (sum, value) => sum + Number(value || 0),
    0,
  );

  async function handleSubmit(event, allowOverpay = false) {
    event?.preventDefault?.();
    const paymentsToSave = studentFees
      .map((fee) => {
        const paid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
        const balance = Math.max(Number(fee.amount || 0) - paid, 0);
        return {
          fee,
          amount: Number(studentPayment.amounts?.[fee.id] || 0),
          balance,
        };
      })
      .filter((item) => item.amount > 0);

    if (paymentsToSave.length === 0) {
      setError("Enter payment amount for at least one fee.");
      return;
    }

    const overpaidFees = paymentsToSave.filter((item) => item.amount > item.balance);
    if (overpaidFees.length && !allowOverpay) {
      setWarning({
        title: "Payment exceeds the expected balance",
        message: "The amount entered is higher than the expected balance. Are you sure this payment amount is correct?",
        items: overpaidFees.map((item) => ({
          feeName: item.fee.name,
          extraAmount: item.amount - item.balance,
        })),
      });
      return;
    }

    setWarning(null);
    setSaving(true);
    try {
      await onSavePayment(student, paymentsToSave, studentPayment);
    } catch (err) {
      setError(err?.message || "Failed to save payment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Pay fees - ${student.fullName}`} onClose={onClose}>
      <form onSubmit={(event) => handleSubmit(event, false)} className="form-grid payment-form" style={{ position: "relative" }}>
        {saving && (
          <div style={{
            position: "absolute",
            inset: 0,
            backgroundColor: "rgba(255, 255, 255, 0.88)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 10,
            borderRadius: "8px",
          }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "12px" }}>
              <Loader />
              <span style={{ fontWeight: 600, color: "#475569" }}>Saving payment...</span>
            </div>
          </div>
        )}
        <div className="payment-summary-strip full-span">
          <div>
            <span>Total entered</span>
            <strong>{money.format(totalEntered)}</strong>
          </div>
          <div>
            <span>Payment mode</span>
            <strong>Bank</strong>
          </div>
        </div>
        <div className="payment-fees-table full-span">
          <table>
            <thead><tr><th>Fee</th><th>Expected</th><th>Paid</th><th>Debt</th><th>Pay</th></tr></thead>
            <tbody>
              {studentFees.map((fee) => {
                const paid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
                const balance = Math.max(Number(fee.amount || 0) - paid, 0);
                const entered = Number(studentPayment.amounts?.[fee.id] || 0);
                const remaining = balance - entered;
                const overpaid = remaining < 0;
                return (
                  <tr className={entered > 0 ? "payment-active-row" : ""} key={fee.id}>
                    <td><strong>{fee.name}</strong></td>
                    <td className="money-cell">{money.format(fee.amount)}</td>
                    <td className="money-cell">{money.format(paid)}</td>
                    <td>
                      <span className={overpaid ? "balance-overpaid-pill" : remaining === 0 && balance > 0 ? "balance-clear-pill" : "balance-live-pill"}>
                        {overpaid ? `(${money.format(Math.abs(remaining))})` : money.format(remaining)}
                      </span>
                    </td>
                    <td>{balance > 0 ? (
                      <input
                        type="number"
                        min="1"
                        placeholder={`Should pay ${money.format(balance)}`}
                        value={studentPayment.amounts?.[fee.id] || ""}
                        onChange={(event) => {
                          setError("");
                          setWarning(null);
                          setStudentPayment({
                            ...studentPayment,
                            amounts: { ...(studentPayment.amounts || {}), [fee.id]: event.target.value },
                          });
                        }}
                        disabled={saving}
                      />
                    ) : "Paid"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <label>Payment date<input required type="date" value={studentPayment.paidDate} onChange={(e) => setStudentPayment({ ...studentPayment, paidDate: e.target.value })} disabled={saving} /></label>
        <label>Payment method<input value="Bank" disabled /></label>
        <label>Receipt number<input value={studentPayment.receiptNo} onChange={(e) => setStudentPayment({ ...studentPayment, receiptNo: capitalizeEach(e.target.value) })} disabled={saving} /></label>
        {warning && (
          <div className="payment-warning-box full-span">
            <strong>{warning.title}</strong>
            <p>{warning.message}</p>
            <div className="payment-warning-list">
              {warning.items.map((item) => (
                <span key={item.feeName}>{item.feeName}: ({money.format(item.extraAmount)})</span>
              ))}
            </div>
            <div className="row-actions payment-warning-actions">
              <button type="button" className="primary action-button" onClick={() => handleSubmit(null, true)} disabled={saving}>Yes, save payment</button>
              <button type="button" className="action-button secondary-button" onClick={() => setWarning(null)} disabled={saving}>No, let me correct it</button>
            </div>
          </div>
        )}
        {error && <p className="error full-span">{error}</p>}
        <button className="primary full-span" disabled={Boolean(error || warning || saving)}>
          {saving ? <Loader small /> : <CircleDollarSign size={17} />} {saving ? "Saving payment..." : "Save payment"}
        </button>
      </form>
    </Modal>
  );
}

function Students({ schoolId, year, profile, currentSchool, inactiveOnly = false }) {
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const studentsFetching = classesLoading || studentsLoading || feeNamesLoading || feeTypesLoading || paymentsLoading;
  const pdfLayoutId = schoolId ? `${schoolId}_${FEES_REPORT_LAYOUT_TYPE}` : "";
  const { item: savedPdfLayout } = useDocument("pdfLayouts", pdfLayoutId, Boolean(schoolId));
  const pdfLayout = useMemo(
    () => normalizeFeesReportLayout(currentSchool?.feesReportPdfLayout || savedPdfLayout, currentSchool),
    [currentSchool, savedPdfLayout],
  );
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [classFilter, setClassFilter] = useState("");
  const [showRegisterStudent, setShowRegisterStudent] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [paymentStudent, setPaymentStudent] = useState(null);
  const [confirmToggleStudent, setConfirmToggleStudent] = useState(null);
  const [confirmToggleBusy, setConfirmToggleBusy] = useState(false);
  const [importingStudents, setImportingStudents] = useState(false);
  const [studentImportMessage, setStudentImportMessage] = useState("");
  const [studentImportError, setStudentImportError] = useState("");
  const canUploadStudents = profile.role === "super_admin" || profile.role === "school_admin";
  const canUseSingleFeePaymentImport = profile.role === "super_admin";
  const canPayFeesFromStudents = profile.role !== "school_admin";
  const [showInactiveStudents, setShowInactiveStudents] = useState(Boolean(inactiveOnly));
  const [reportPreview, setReportPreview] = useState(null);
  const [singleFeeImportOpen, setSingleFeeImportOpen] = useState(false);
  const [singleFeeNameId, setSingleFeeNameId] = useState("");
  const selectedSingleFeeName = useMemo(
    () => feeNames.find((item) => item.id === singleFeeNameId),
    [feeNames, singleFeeNameId],
  );
  const indexes = useMemo(
    () => buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames),
    [classes, feeTypes, payments, feeNames],
  );
  const orderedClasses = useMemo(
    () => [...classes].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [classes],
  );
  const routes = useMemo(
    () => schoolRoutesForYear(currentSchool, year),
    [currentSchool, year],
  );
  const routeById = useMemo(
    () => new Map(routes.map((route) => [route.id, route])),
    [routes],
  );

  useEffect(() => {
    setClassFilter("");
    setSingleFeeNameId("");
  }, [schoolId, year]);

  useEffect(() => {
    setShowInactiveStudents(Boolean(inactiveOnly));
  }, [inactiveOnly]);

  function cleanStudentPayload(payload) {
    const selectedFeeIds = Array.isArray(payload.assignedFeeTypeIds) ? payload.assignedFeeTypeIds : [];
    const customFeeAmounts = selectedFeeIds.reduce((amounts, feeTypeId) => {
      const fee = feeTypes.find((item) => item.id === feeTypeId);
      const rawAmount = payload.customFeeAmounts?.[feeTypeId];
      amounts[feeTypeId] = Number(rawAmount !== undefined && rawAmount !== "" ? rawAmount : fee?.amount || 0);
      return amounts;
    }, {});
    const needsRoute = selectedFeeIds.some((feeTypeId) => feeRequiresRoute(indexes.feeTypeById.get(feeTypeId), indexes.feeNameById));
    const chosenRoute = needsRoute && payload.routeId
      ? (routeById.get(payload.routeId) || resolveStudentRoute(payload, routes))
      : null;
    const keepCarriedRoute = needsRoute && !chosenRoute && payload.routeId && payload.routeName;
    return {
      fullName: capitalizeEach(payload.fullName),
      admissionNumber: String(payload.admissionNumber || "").trim(),
      sex: payload.sex,
      classId: payload.classId,
      stream: payload.stream || "A",
      guardianName: capitalizeEach(payload.guardianName),
      phone: String(payload.phone || "").trim(),
      assignedFeeTypeIds: selectedFeeIds,
      customFeeAmounts,
      routeId: chosenRoute ? chosenRoute.id : (keepCarriedRoute ? payload.routeId : ""),
      routeCode: chosenRoute ? chosenRoute.routeCode : (keepCarriedRoute ? (payload.routeCode || "") : ""),
      routeName: chosenRoute ? chosenRoute.name : (keepCarriedRoute ? payload.routeName : ""),
    };
  }

  function feePaidAmount(studentId, feeTypeId) {
    return indexes.paidByStudentFeeKey.get(`${studentId}|${feeTypeId}`) || 0;
  }

  function openInactiveStudentReport(student) {
    const studentClass = indexes.classById.get(student.classId);
    const feeRows = getStudentFeeTypesIndexed(indexes, student)
      .map((fee) => {
        const feeName = indexes.feeNameById.get(fee.feeNameId);
        const expected = Number(fee.amount || 0);
        const feePayments = [...(indexes.paymentsByStudentFeeKey.get(`${student.id}|${fee.id}`) || [])]
          .sort((a, b) => compareDates(b.paidAt, a.paidAt));
        const paid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
        return {
          feeTypeId: fee.id,
          feeName: feeName?.name || fee.name || "Fee",
          bankInfo: feeBankInfo(fee),
          expected,
          paid,
          balance: expected - paid,
          status: paid >= expected ? "Paid" : paid > 0 ? "Partial" : "Unpaid",
          payments: feePayments.map((payment) => ({
            id: payment.id,
            rawDate: payment.paidAt,
            date: formatDate(payment.paidAt),
            amount: Number(payment.amount || 0),
            receiptNo: payment.receiptNo || "-",
            method: payment.method || "Bank",
          })),
        };
      });
    const expected = feeRows.reduce((sum, row) => sum + row.expected, 0);
    const paid = feeRows.reduce((sum, row) => sum + row.paid, 0);
    setReportPreview({
      student,
      name: student.fullName,
      admission: student.admissionNumber,
      sex: student.sex || "-",
      className: studentClass?.name || "-",
      stream: student.stream || "A",
      expected,
      paid,
      balance: expected - paid,
      status: "Inactive",
      schoolName: currentSchool?.name || "",
      schoolRegion: currentSchool?.region || "",
      schoolDistrict: currentSchool?.district || "",
      schoolAddress: currentSchool?.address || "",
      schoolEmail: currentSchool?.email || "",
      schoolPhone: currentSchool?.phone || "",
      schoolLogoURL: currentSchool?.logoURL || "",
      studentPhone: student.phone || "",
      feeLabel: "All fees",
      termLabel: "",
      reportLabel: "Inactive student",
      dateLabel: new Date().toLocaleDateString("en-GB"),
      feeRows,
      ...buildPaymentBreakdown(feeRows),
    });
  }

  async function commitImportBatch(batchState) {
    if (batchState.count === 0) return batchState;
    await batchState.batch.commit();
    return { batch: writeBatch(db), count: 0 };
  }

  async function importStudentsFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!schoolId) {
      setStudentImportError("Select a school first.");
      return;
    }
    if (!canUploadStudents) {
      setStudentImportError("Student upload is allowed for admins only.");
      return;
    }

    setImportingStudents(true);
    setStudentImportMessage("");
    setStudentImportError("");

    try {
      const rows = await rowsFromStudentFile(file);
      if (rows.length < 2) throw new Error("The uploaded file has no records to import.");

      const headers = rows[0];
      const headerMap = new Map(headers.map((header, index) => [normalizeCsvKey(header), index]));
      const requiredGroups = [
        { label: "Full name", names: ["Full name", "NAME", "fullName", "Student"] },
        { label: "Prem", names: ["Prem", "ID", "admissionNumber"] },
        { label: "CLASS", names: ["CLASS", "class"] },
      ];
      const missingHeaders = requiredGroups.filter((group) => group.names.every((name) => !headerMap.has(normalizeCsvKey(name))));
      if (missingHeaders.length) throw new Error(`The file is missing required column(s): ${missingHeaders.map((group) => group.label).join(", ")}.`);

      const classIdByKey = new Map(classes.map((item) => [
        String(item.name || "").trim().toLowerCase(),
        item.id,
      ]));
      const classNameById = new Map(classes.map((item) => [item.id, String(item.name || "").trim().toLowerCase()]));
      const feeNameByHeaderKey = new Map(feeNames.map((item) => [normalizeCsvKey(item.name), item]));
      const feeColumns = headers
        .map((header, index) => ({ header, index, feeName: feeNameByHeaderKey.get(normalizeCsvKey(header)) }))
        .filter((item) => item.index >= studentTemplateBaseHeaders.length && item.feeName);
      const feeTypeByClassAndFeeName = new Map(feeTypes.map((item) => [`${item.classId}|${item.feeNameId}`, item]));
      const existingStudentKeys = new Set(students.flatMap((student) => {
        const admission = String(student.admissionNumber || "").trim();
        const className = classNameById.get(student.classId) || "";
        const classKey = `${student.fullName || ""}|${className}|${student.stream || "A"}|${student.phone || ""}`.toLowerCase();
        return [
          admission && admission !== "0" ? `prem:${admission}` : "",
          `student:${classKey}`,
        ].filter(Boolean);
      }));

      let batchState = { batch: writeBatch(db), count: 0 };
      let imported = 0;
      let skipped = 0;
      let createdClasses = 0;
      let nextImportClassIndex = (() => {
        const indexes = classes.map(classOrderValue).filter((value) => value !== Number.MAX_SAFE_INTEGER);
        return indexes.length ? Math.max(...indexes) + 1 : classes.length;
      })();

      for (const row of rows.slice(1)) {
        const admissionNumber = csvValue(row, headerMap, ["Prem", "ID", "admissionNumber"]);
        const fullName = csvValue(row, headerMap, ["Full name", "NAME", "fullName", "Student"]);
        if (!fullName) {
          skipped += 1;
          continue;
        }

        const className = csvValue(row, headerMap, ["CLASS", "class"]) || "Unassigned";
        const stream = (csvValue(row, headerMap, "stream") || "A").toUpperCase();
        const phone = csvValue(row, headerMap, ["Phone", "contact", "phone"]);
        const duplicateKey = admissionNumber && admissionNumber !== "0"
          ? `prem:${admissionNumber}`
          : `student:${`${capitalizeEach(fullName)}|${className.trim().toLowerCase()}|${stream}|${phone}`.toLowerCase()}`;
        if (existingStudentKeys.has(duplicateKey)) {
          skipped += 1;
          continue;
        }

        const classKey = className.trim().toLowerCase();
        let classId = classIdByKey.get(classKey);

        if (!classId) {
          const classRef = doc(collection(db, "classes"));
          const classIndex = nextImportClassIndex;
          const classCode = `class${classIndex}`;
          nextImportClassIndex += 1;
          classId = classRef.id;
          classIdByKey.set(classKey, classId);
          batchState.batch.set(classRef, {
            name: className,
            classCode,
            classIndex,
            schoolId,
            year: Number(year),
            createdAt: serverTimestamp(),
          });
          batchState.count += 1;
          createdClasses += 1;
        }

        const assignedFeeTypeIds = [];
        const customFeeAmounts = {};
        feeColumns.forEach(({ index, feeName }) => {
          const amount = parseImportAmount(row[index]);
          if (!Number.isFinite(amount) || amount <= 0) return;
          const feeType = feeTypeByClassAndFeeName.get(`${classId}|${feeName.id}`);
          if (!feeType) return;
          assignedFeeTypeIds.push(feeType.id);
          customFeeAmounts[feeType.id] = amount;
        });
        const explicitFeeSelection = feeColumns.length > 0;
        const rawRouteValue = csvValue(row, headerMap, ["Route name", "Route", "routeName", "route", "routeCode"]);
        const matchedImportRoute = rawRouteValue
          ? (resolveStudentRoute({ routeName: rawRouteValue, routeCode: rawRouteValue }, routes)
            || routes.find((r) => normalizeCsvKey(r.routeCode) === normalizeCsvKey(rawRouteValue)))
          : null;
        const studentRef = doc(collection(db, "students"));
        const studentPayload = {
          fullName: capitalizeEach(fullName),
          admissionNumber,
          oldSystemId: admissionNumber,
          sex: capitalizeEach(csvValue(row, headerMap, ["sex", "SEX", "gender"])),
          classId,
          stream,
          guardianName: capitalizeEach(csvValue(row, headerMap, ["Guardian name", "guardianName", "guardian"])),
          phone,
          routeId: matchedImportRoute ? matchedImportRoute.id : "",
          routeCode: matchedImportRoute ? matchedImportRoute.routeCode : "",
          routeName: matchedImportRoute ? matchedImportRoute.name : "",
          importedFrom: file.name,
          status: csvValue(row, headerMap, "delete_status") === "1" ? "inactive" : "active",
          schoolId,
          year: Number(year),
          createdAt: serverTimestamp(),
        };
        if (explicitFeeSelection) {
          studentPayload.assignedFeeTypeIds = assignedFeeTypeIds;
          studentPayload.customFeeAmounts = customFeeAmounts;
        }
        batchState.batch.set(studentRef, studentPayload);
        batchState.count += 1;
        imported += 1;
        existingStudentKeys.add(duplicateKey);

        if (batchState.count >= 450) {
          batchState = await commitImportBatch(batchState);
        }
      }

      await commitImportBatch(batchState);
      setStudentImportMessage(`Imported ${imported} students. Skipped ${skipped} duplicates/invalid rows. Created ${createdClasses} classes.`);
      recordActivity({
        action: "students.imported",
        actor: profile,
        schoolId,
        entity: "students",
        details: { fileName: file.name, imported, skipped, createdClasses, year: Number(year) },
      });
    } catch (error) {
      setStudentImportError(friendlyUploadError(error));
    } finally {
      setImportingStudents(false);
    }
  }

  async function importSingleFeePaymentFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!schoolId) {
      setStudentImportError("Select a school first.");
      return;
    }
    if (!canUseSingleFeePaymentImport) {
      setStudentImportError("This upload is allowed for Super Admin only.");
      return;
    }
    if (!selectedSingleFeeName) {
      setStudentImportError("Select a fee type first.");
      return;
    }

    setImportingStudents(true);
    setStudentImportMessage("");
    setStudentImportError("");

    try {
      const rows = await rowsFromStudentFile(file);
      if (rows.length < 2) throw new Error("The uploaded file has no records to import.");

      const headers = rows[0];
      const headerMap = new Map(headers.map((header, index) => [normalizeCsvKey(header), index]));
      const requiredGroups = [
        { label: "Full name", names: ["Full name", "NAME", "fullName", "Student"] },
        { label: "Prem", names: ["Prem", "ID", "admissionNumber"] },
        { label: "CLASS", names: ["CLASS", "class"] },
      ];
      const missingHeaders = requiredGroups.filter((group) => group.names.every((name) => !headerMap.has(normalizeCsvKey(name))));
      if (missingHeaders.length) throw new Error(`The file is missing required column(s): ${missingHeaders.map((group) => group.label).join(", ")}.`);

      const classIdByKey = new Map(classes.map((item) => [String(item.name || "").trim().toLowerCase(), item.id]));
      const classNameById = new Map(classes.map((item) => [item.id, String(item.name || "").trim().toLowerCase()]));
      const feeTypeByClassAndFeeName = new Map(feeTypes.map((item) => [`${item.classId}|${item.feeNameId}`, item]));
      const studentsByPrem = new Map();
      const studentsByComposite = new Map();
      students.forEach((student) => {
        const admission = String(student.admissionNumber || "").trim();
        if (admission && admission !== "0") studentsByPrem.set(admission, student);
        const className = classNameById.get(student.classId) || "";
        const key = `${student.fullName || ""}|${className}|${student.stream || "A"}|${student.phone || ""}`.toLowerCase();
        studentsByComposite.set(key, student);
      });

      const feeAmountColumnIndex = headerMap.get(normalizeCsvKey(selectedSingleFeeName.name));
      if (feeAmountColumnIndex === undefined) throw new Error(`The file is missing the fee column: ${selectedSingleFeeName.name}.`);

      let batchState = { batch: writeBatch(db), count: 0 };
      let importedStudents = 0;
      let updatedStudents = 0;
      let paymentsImported = 0;
      let skipped = 0;
      let createdClasses = 0;
      let missingFeeTypes = 0;
      let nextImportClassIndex = (() => {
        const indexes = classes.map(classOrderValue).filter((value) => value !== Number.MAX_SAFE_INTEGER);
        return indexes.length ? Math.max(...indexes) + 1 : classes.length;
      })();

      for (const row of rows.slice(1)) {
        const admissionNumber = csvValue(row, headerMap, ["Prem", "ID", "admissionNumber"]);
        const fullName = csvValue(row, headerMap, ["Full name", "NAME", "fullName", "Student"]);
        if (!fullName) {
          skipped += 1;
          continue;
        }

        const className = csvValue(row, headerMap, ["CLASS", "class"]) || "Unassigned";
        const classKey = className.trim().toLowerCase();
        const stream = (csvValue(row, headerMap, "stream") || "A").toUpperCase();
        const phone = csvValue(row, headerMap, ["Phone", "contact", "phone"]);
        let classId = classIdByKey.get(classKey);
        if (!classId) {
          const classRef = doc(collection(db, "classes"));
          const classIndex = nextImportClassIndex;
          const classCode = `class${classIndex}`;
          nextImportClassIndex += 1;
          classId = classRef.id;
          classIdByKey.set(classKey, classId);
          batchState.batch.set(classRef, {
            name: className,
            classCode,
            classIndex,
            schoolId,
            year: Number(year),
            createdAt: serverTimestamp(),
          });
          batchState.count += 1;
          createdClasses += 1;
        }

        const duplicateKey = admissionNumber && admissionNumber !== "0"
          ? `prem:${admissionNumber}`
          : `student:${`${capitalizeEach(fullName)}|${className.trim().toLowerCase()}|${stream}|${phone}`.toLowerCase()}`;
        const compositeKey = `${capitalizeEach(fullName)}|${className.trim().toLowerCase()}|${stream}|${phone}`.toLowerCase();
        const existingStudent = (admissionNumber && admissionNumber !== "0" ? studentsByPrem.get(admissionNumber) : null) || studentsByComposite.get(compositeKey);
        const studentRef = existingStudent ? doc(db, "students", existingStudent.id) : doc(collection(db, "students"));
        const feeType = feeTypeByClassAndFeeName.get(`${classId}|${selectedSingleFeeName.id}`);
        const feeExpectedAmount = parseImportAmount(row[feeAmountColumnIndex]);
        const shouldAssignFee = feeExpectedAmount > 0 && feeType;

        const paymentEntries = Array.from({ length: 10 }, (_, index) => {
          const amount = parseImportAmount(csvValue(row, headerMap, [`Paid amount ${index + 1}`, `paid amount ${index + 1}`, `Paid Amount ${index + 1}`]));
          const dateColumnIndex = headerMap.get(normalizeCsvKey(`Date ${index + 1}`));
          const paidDate = dateColumnIndex === undefined ? null : parseImportDate(row[dateColumnIndex]);
          return { amount, paidDate };
        }).filter((entry) => entry.amount > 0);

        if (feeExpectedAmount > 0 && !feeType) {
          missingFeeTypes += 1;
          skipped += 1;
          continue;
        }

        const existingAssignedFees = new Set(existingStudent?.assignedFeeTypeIds || []);
        const customFeeAmounts = { ...(existingStudent?.customFeeAmounts || {}) };
        if (shouldAssignFee) {
          existingAssignedFees.add(feeType.id);
          customFeeAmounts[feeType.id] = feeExpectedAmount;
        }

        if (existingStudent) {
          const studentUpdate = {
            fullName: capitalizeEach(fullName),
            admissionNumber,
            oldSystemId: admissionNumber,
            sex: capitalizeEach(csvValue(row, headerMap, ["sex", "SEX", "gender"])) || existingStudent.sex || "",
            classId,
            stream,
            guardianName: capitalizeEach(csvValue(row, headerMap, ["Guardian name", "guardianName", "guardian"])) || existingStudent.guardianName || "",
            phone: phone || existingStudent.phone || "",
            updatedAt: serverTimestamp(),
          };
          if (shouldAssignFee || Array.isArray(existingStudent.assignedFeeTypeIds)) {
            studentUpdate.assignedFeeTypeIds = [...existingAssignedFees];
            studentUpdate.customFeeAmounts = customFeeAmounts;
          }
          batchState.batch.update(studentRef, studentUpdate);
          updatedStudents += 1;
        } else {
          batchState.batch.set(studentRef, {
            fullName: capitalizeEach(fullName),
            admissionNumber,
            oldSystemId: admissionNumber,
            sex: capitalizeEach(csvValue(row, headerMap, ["sex", "SEX", "gender"])),
            classId,
            stream,
            guardianName: capitalizeEach(csvValue(row, headerMap, ["Guardian name", "guardianName", "guardian"])),
            phone,
            assignedFeeTypeIds: shouldAssignFee ? [feeType.id] : [],
            customFeeAmounts: shouldAssignFee ? customFeeAmounts : {},
            importedFrom: file.name,
            status: csvValue(row, headerMap, "delete_status") === "1" ? "inactive" : "active",
            schoolId,
            year: Number(year),
            createdAt: serverTimestamp(),
          });
          importedStudents += 1;
          if (admissionNumber && admissionNumber !== "0") studentsByPrem.set(admissionNumber, { id: studentRef.id });
          studentsByComposite.set(compositeKey, { id: studentRef.id });
        }
        batchState.count += 1;

        if (shouldAssignFee) {
          paymentEntries.forEach(({ amount, paidDate }) => {
            const paymentRef = doc(collection(db, "payments"));
            const validDate = paidDate && !Number.isNaN(paidDate.getTime()) ? paidDate : new Date(`${todayDate()}T12:00:00`);
            batchState.batch.set(paymentRef, {
              studentId: studentRef.id,
              studentName: capitalizeEach(fullName),
              feeTypeId: feeType.id,
              amount,
              method: "Bank",
              receiptNo: "",
              schoolId,
              year: Number(year),
              feeTypeName: feeType.name || selectedSingleFeeName.name || "",
              stream,
              recordedBy: profile.uid,
              paidAt: Timestamp.fromDate(validDate),
              importedFrom: file.name,
              createdAt: serverTimestamp(),
            });
            batchState.count += 1;
            paymentsImported += 1;
          });
        }

        if (batchState.count >= 430) {
          batchState = await commitImportBatch(batchState);
        }
      }

      await commitImportBatch(batchState);
      setStudentImportMessage(`Imported ${importedStudents} students, updated ${updatedStudents}, payments ${paymentsImported}. Skipped ${skipped}${missingFeeTypes ? `, missing fee setup ${missingFeeTypes}` : ""}. Created ${createdClasses} classes.`);
      setSingleFeeImportOpen(false);
      recordActivity({
        action: "students.single_fee_payments_imported",
        actor: profile,
        schoolId,
        entity: "students",
        details: { fileName: file.name, feeNameId: selectedSingleFeeName.id, feeName: selectedSingleFeeName.name, importedStudents, updatedStudents, paymentsImported, skipped, missingFeeTypes, year: Number(year) },
      });
    } catch (error) {
      setStudentImportError(friendlyUploadError(error));
    } finally {
      setImportingStudents(false);
    }
  }

  async function saveNewStudent(formPayload) {
    const studentData = cleanStudentPayload(formPayload);
    const docRef = await addDoc(collection(db, "students"), { ...studentData, status: "active", schoolId, year: Number(year), createdAt: serverTimestamp() });
    recordActivity({
      action: "students.created",
      actor: profile,
      schoolId,
      entity: "students",
      entityId: docRef.id,
      details: { admissionNumber: studentData.admissionNumber, fullName: studentData.fullName, year: Number(year) },
    });
    setShowRegisterStudent(false);
  }

  async function saveStudentEdit(draftPayload) {
    const studentData = cleanStudentPayload(draftPayload);
    const assignedFeeIds = new Set(studentData.assignedFeeTypeIds || []);
    const paidRemovedFee = payments.find((payment) => (
      payment.studentId === draftPayload.id
      && Number(payment.amount || 0) > 0
      && !assignedFeeIds.has(payment.feeTypeId)
    ));
    if (paidRemovedFee) {
      return `${paidRemovedFee.feeTypeName || "Paid fee"} already has payments, so it can't be removed from this student.`;
    }
    const assignable = getAssignableFeeTypesIndexed(indexes, studentData.classId);
    const underpaidFee = assignable.find((fee) => (
      assignedFeeIds.has(fee.id)
      && Number(studentData.customFeeAmounts?.[fee.id] || 0) < feePaidAmount(draftPayload.id, fee.id)
    ));
    if (underpaidFee) {
      return `${underpaidFee.name} amount cannot be less than paid amount ${money.format(feePaidAmount(draftPayload.id, underpaidFee.id))}.`;
    }
    const batch = writeBatch(db);
    batch.update(doc(db, "students", draftPayload.id), {
      ...studentData,
      updatedAt: serverTimestamp(),
    });
    payments.filter((payment) => payment.studentId === draftPayload.id).forEach((payment) => {
      batch.update(doc(db, "payments", payment.id), {
        studentName: studentData.fullName,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
    recordActivity({
      action: "students.updated",
      actor: profile,
      schoolId,
      entity: "students",
      entityId: draftPayload.id,
      details: { admissionNumber: studentData.admissionNumber, fullName: studentData.fullName, year: Number(year) },
    });
    setEditingStudent(null);
    return "";
  }

  async function confirmDeactivateStudent() {
    if (!confirmToggleStudent) return;
    const student = confirmToggleStudent;
    const isInactive = student.status === "inactive";
    setConfirmToggleBusy(true);
    try {
      await updateDoc(doc(db, "students", student.id), {
        status: isInactive ? "active" : "inactive",
        deactivatedAt: isInactive ? null : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: isInactive ? "students.activated" : "students.deactivated",
        actor: profile,
        schoolId,
        entity: "students",
        entityId: student.id,
        details: { fullName: student.fullName, admissionNumber: student.admissionNumber },
      });
      setConfirmToggleStudent(null);
    } finally {
      setConfirmToggleBusy(false);
    }
  }

  async function saveStudentPayment(student, paymentsToSave, studentPayment) {
    const batch = writeBatch(db);
    const paymentRefs = paymentsToSave.map((item) => ({ ...item, ref: doc(collection(db, "payments")) }));
    paymentRefs.forEach(({ fee, amount, ref }) => {
      batch.set(ref, {
        studentId: student.id,
        feeTypeId: fee.id,
        amount,
        method: "Bank",
        receiptNo: capitalizeEach(studentPayment.receiptNo),
        schoolId,
        year: Number(year),
        feeTypeName: fee?.name || "",
        stream: student.stream || fee?.stream || "A",
        recordedBy: profile.uid,
        paidAt: Timestamp.fromDate(new Date(`${studentPayment.paidDate}T12:00:00`)),
        createdAt: serverTimestamp(),
      });
    });
    await batch.commit();
    recordActivity({
      action: "payments.recorded",
      actor: profile,
      schoolId,
      entity: "payments",
      entityId: paymentRefs.map((item) => item.ref.id).join(","),
      details: {
        studentId: student.id,
        studentName: student.fullName || "",
        payments: paymentsToSave.map(({ fee, amount }) => ({ feeTypeId: fee.id, feeTypeName: fee.name, amount })),
        amount: paymentsToSave.reduce((sum, item) => sum + item.amount, 0),
        method: "Bank",
        year: Number(year),
      },
    });
    setPaymentStudent(null);
  }

  const { activeStudents, inactiveStudents, studentSummaryById } = useMemo(() => {
    const active = [];
    const inactive = [];
    const summaryMap = new Map();
    students.forEach((student) => {
      if (isActiveStudent(student)) active.push(student);
      else inactive.push(student);
      const fees = getStudentFeeTypesIndexed(indexes, student);
      let expected = 0;
      let hasBalance = false;
      fees.forEach((fee) => {
        const feeAmt = Number(fee.amount || 0);
        expected += feeAmt;
        const feePaid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
        if (feeAmt - feePaid > 0) hasBalance = true;
      });
      const paid = indexes.paidByStudentId.get(student.id) || 0;
      const classLabelText = `${indexes.classById.get(student.classId)?.name || "-"}-${student.stream || "A"}`;
      const needsRoute = fees.some((fee) => feeRequiresRoute(fee, indexes.feeNameById));
      const matchedRoute = resolveStudentRoute(student, routes);
      const routeDisplay = matchedRoute
        ? `${matchedRoute.name} (${matchedRoute.routeCode})`
        : (student.routeId && student.routeName ? `${student.routeName} (${student.routeCode || "Route"})` : "");
      summaryMap.set(student.id, { expected, paid, hasBalance, classLabel: classLabelText, needsRoute, routeDisplay });
    });
    return { activeStudents: active, inactiveStudents: inactive, studentSummaryById: summaryMap };
  }, [students, indexes, routes]);

  const visibleStudents = showInactiveStudents ? inactiveStudents : activeStudents;
  const shown = useMemo(() => {
    const term = deferredSearch.trim().toLowerCase();
    return visibleStudents.filter((student) => (
      (!classFilter || student.classId === classFilter)
      && (!term || `${student.fullName || ""} ${student.admissionNumber || ""}`.toLowerCase().includes(term))
    ));
  }, [visibleStudents, classFilter, deferredSearch]);

  const getStudentSortValue = useMemo(() => (student, colIndex) => {
    const meta = studentSummaryById.get(student.id);
    if (colIndex === 0) return student.fullName || "";
    if (colIndex === 1) return student.sex || "-";
    if (colIndex === 2) return meta?.classLabel || "-";
    if (colIndex === 3) return meta?.expected || 0;
    if (colIndex === 4) return meta?.paid || 0;
    return "";
  }, [studentSummaryById]);

  const renderStudentRow = (student) => {
    const meta = studentSummaryById.get(student.id) || { expected: 0, paid: 0, hasBalance: false, classLabel: "-", needsRoute: false, routeDisplay: "" };
    return [
      <div>
        <strong>{student.fullName}</strong>
        {meta.routeDisplay ? (
          <div className="muted" style={{ fontSize: "12px" }}>Route: {meta.routeDisplay}</div>
        ) : meta.needsRoute ? (
          <div className="row-note" style={{ color: "var(--warning)" }}>Route required (Edit student or open Routes)</div>
        ) : null}
      </div>,
      student.sex || "-",
      meta.classLabel,
      <span className="money-cell">{money.format(meta.expected)}</span>,
      <span className="money-cell">{money.format(meta.paid)}</span>,
      showInactiveStudents ? (
        <div className="table-actions">
          <button className="icon-button promoted-action-button" onClick={() => setConfirmToggleStudent(student)} title="Restore student"><UserCheck size={17} /></button>
          <button className="icon-button" onClick={() => openInactiveStudentReport(student)} title="View PDF report"><Download size={17} /></button>
        </div>
      ) : (
        <div className="table-actions">
          <button className="icon-button" onClick={() => setEditingStudent(student)} title="Edit student"><Pencil size={17} /></button>
          {canPayFeesFromStudents && (
            <button
              className={`icon-button ${meta.hasBalance ? "" : "muted-action-button"}`}
              onClick={() => setPaymentStudent(student)}
              disabled={!meta.hasBalance}
              title={meta.hasBalance ? "Pay fees" : "Fees fully paid"}
            ><CircleDollarSign size={17} /></button>
          )}
          <button className="icon-button danger-button" onClick={() => setConfirmToggleStudent(student)} title="Deactivate student"><UserX size={17} /></button>
        </div>
      ),
    ];
  };

  return (
    <section>
      <div className="student-filter-bar">
        <label>School
          <input value={currentSchool?.name || "Assigned school"} disabled />
        </label>
        <label>Academic Year
          <input value={year} disabled />
        </label>
        <label>Class
          <select value={classFilter} onChange={(e) => setClassFilter(e.target.value)} disabled={!schoolId}>
            <option value="">All classes</option>
            {orderedClasses.map((classItem) => <option key={classItem.id} value={classItem.id}>{classItem.name || "-"}</option>)}
          </select>
        </label>
      </div>
      <div className="page-actions">
        <button className="primary" onClick={() => setShowRegisterStudent(true)} disabled={!schoolId}><Plus size={17} /> Register student</button>
        <button className="button-link" type="button" onClick={() => downloadStudentTemplate(feeNames)}><Download size={17} /> Download template</button>
        {canUseSingleFeePaymentImport && (
          <button
            className="button-link"
            type="button"
            onClick={() => {
              setStudentImportError("");
              setStudentImportMessage("");
              setSingleFeeNameId((current) => current || feeNames[0]?.id || "");
              setSingleFeeImportOpen(true);
            }}
            disabled={!schoolId || feeNames.length === 0}
          >
            <Download size={17} /> Single fee payments
          </button>
        )}
        {canUploadStudents && (
          <label className={`file-button ${importingStudents ? "disabled" : ""}`}>
            {importingStudents ? <Loader small /> : <Upload size={17} />}
            Upload students file
            <input type="file" accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importStudentsFile} disabled={importingStudents || !schoolId} />
          </label>
        )}
        {!inactiveOnly && (
          <button
            className={`button-link page-actions-right ${showInactiveStudents ? "filter-active-button" : ""}`}
            type="button"
            onClick={() => setShowInactiveStudents((value) => !value)}
            disabled={!schoolId}
          >
            <UserX size={17} /> Inactive students ({inactiveStudents.length})
          </button>
        )}
      </div>
      {studentImportMessage && <p className="success">{studentImportMessage}</p>}
      {studentImportError && <p className="error">{studentImportError}</p>}
      {singleFeeImportOpen && (
        <Modal title="Single fee payments template" onClose={() => setSingleFeeImportOpen(false)}>
          <div className="form-stack">
            <label>Fee type
              <select required value={singleFeeNameId} onChange={(event) => setSingleFeeNameId(event.target.value)}>
                <option value="">Select fee type</option>
                {feeNames.map((feeName) => (
                  <option value={feeName.id} key={feeName.id}>{feeName.name} - {money.format(feeName.amount || 0)}</option>
                ))}
              </select>
            </label>
            <div className="page-actions">
              <button type="button" className="button-link" disabled={!selectedSingleFeeName} onClick={() => downloadSingleFeePaymentTemplate(selectedSingleFeeName)}>
                <Download size={17} /> Download selected fee template
              </button>
              <label className={`file-button ${importingStudents || !selectedSingleFeeName ? "disabled" : ""}`}>
                {importingStudents ? <Loader small /> : <Upload size={17} />}
                Upload selected fee payments
                <input type="file" accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importSingleFeePaymentFile} disabled={importingStudents || !selectedSingleFeeName || !schoolId} />
              </label>
            </div>
            <p className="empty-inline">This template contains one fee type, Paid amount 1-10, and Date 1-10. Blank amount cells are skipped.</p>
          </div>
        </Modal>
      )}
      {showRegisterStudent && (
        <RegisterStudentModal
          year={year}
          schoolId={schoolId}
          orderedClasses={orderedClasses}
          indexes={indexes}
          routes={routes}
          onSave={saveNewStudent}
          onClose={() => setShowRegisterStudent(false)}
        />
      )}
      {editingStudent && (
        <EditStudentModal
          student={editingStudent}
          year={year}
          orderedClasses={orderedClasses}
          indexes={indexes}
          routes={routes}
          onSaveEdit={saveStudentEdit}
          onClose={() => setEditingStudent(null)}
        />
      )}
      {paymentStudent && (
        <PayFeesModal
          student={paymentStudent}
          indexes={indexes}
          onSavePayment={saveStudentPayment}
          onClose={() => setPaymentStudent(null)}
        />
      )}
      {confirmToggleStudent && (
        <Modal
          title={`${confirmToggleStudent.status === "inactive" ? "Restore" : "Deactivate"} student`}
          onClose={() => !confirmToggleBusy && setConfirmToggleStudent(null)}
        >
          <div className="form-stack">
            <p className="notice">
              {confirmToggleStudent.status === "inactive" ? "Activate" : "Deactivate"} <strong>{confirmToggleStudent.fullName}</strong>?
            </p>
            <div className="modal-actions">
              <button type="button" className="action-button secondary-button" onClick={() => setConfirmToggleStudent(null)} disabled={confirmToggleBusy}>Cancel</button>
              <button type="button" className="primary" onClick={confirmDeactivateStudent} disabled={confirmToggleBusy}>
                {confirmToggleBusy ? <Loader small /> : confirmToggleStudent.status === "inactive" ? "Activate student" : "Deactivate student"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      <StudentCollectionReportModal
        reportPreview={reportPreview}
        pdfLayout={pdfLayout}
        currentSchool={currentSchool}
        year={year}
        onClose={() => setReportPreview(null)}
      />
      <Panel title={showInactiveStudents ? "Inactive students" : "Students"}>
        <div className="search"><Search size={16} /><input placeholder="Search students" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <DataTable
          columns={["Name", "Sex", "Class", "Expected", "Paid", "Actions"]}
          items={shown}
          getSortValue={getStudentSortValue}
          renderRow={renderStudentRow}
          loading={studentsFetching}
          loadingText="Loading students..."
        />
      </Panel>
    </section>
  );
}

function RoutePdfPreviewModal({ open, routes, routeRows, initialRouteId = "", currentSchool, year, onClose }) {
  const [pdfRouteFilter, setPdfRouteFilter] = useState(initialRouteId);

  useEffect(() => {
    if (open) {
      setPdfRouteFilter(initialRouteId || "");
    }
  }, [open, initialRouteId]);

  const sections = useMemo(() => {
    if (!open) return [];
    const routeMap = new Map(routes.map((route) => [route.id, route]));
    const selectedSingle = pdfRouteFilter && pdfRouteFilter !== "__all__";
    if (selectedSingle) {
      if (pdfRouteFilter === "__unassigned__") {
        const items = routeRows.filter((row) => !row.route);
        return [{
          key: "__unassigned__",
          title: "Unassigned Students (No Route)",
          subtitle: `${items.length} students`,
          items,
        }];
      }
      const route = routeMap.get(pdfRouteFilter);
      const items = routeRows.filter((row) => row.routeId === pdfRouteFilter);
      return [{
        key: pdfRouteFilter,
        title: route ? `${route.routeCode} - ${route.name}` : "Selected Route",
        subtitle: `${items.length} students`,
        items,
      }];
    }
    const grouped = routes.map((route) => {
      const items = routeRows.filter((row) => row.routeId === route.id);
      return {
        key: route.id,
        title: `${route.routeCode} - ${route.name}`,
        subtitle: `${items.length} students`,
        items,
      };
    }).filter((section) => section.items.length > 0);
    const unassigned = routeRows.filter((row) => !row.route);
    if (unassigned.length > 0) {
      grouped.push({
        key: "__unassigned__",
        title: "Unassigned Students (No Route)",
        subtitle: `${unassigned.length} students`,
        items: unassigned,
      });
    }
    return grouped;
  }, [open, routes, routeRows, pdfRouteFilter]);

  if (!open) return null;

  const totalStudentsCount = sections.reduce((sum, sec) => sum + sec.items.length, 0);
  const totalExpected = sections.reduce((sum, sec) => sum + sec.items.reduce((s, item) => s + item.expected, 0), 0);
  const totalPaid = sections.reduce((sum, sec) => sum + sec.items.reduce((s, item) => s + item.paid, 0), 0);
  const totalDebt = Math.max(totalExpected - totalPaid, 0);

  function printRoutePdf() {
    const selectedTitle = pdfRouteFilter === "__unassigned__"
      ? "Unassigned Route Students"
      : pdfRouteFilter && routes.find((r) => r.id === pdfRouteFilter)
      ? `${routes.find((r) => r.id === pdfRouteFilter).routeCode} - ${routes.find((r) => r.id === pdfRouteFilter).name}`
      : "All Routes Student List";

    const sectionHtml = sections.length ? sections.map((sec) => {
      const secExpected = sec.items.reduce((s, item) => s + item.expected, 0);
      const secPaid = sec.items.reduce((s, item) => s + item.paid, 0);
      const secDebt = Math.max(secExpected - secPaid, 0);
      const rowsHtml = sec.items.map((item, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td>${escapeHtml(item.name)}</td>
          <td>${escapeHtml(item.admission || "-")}</td>
          <td>${escapeHtml(item.classLabel)}</td>
          <td>${escapeHtml(item.phone || "-")}</td>
          <td>${escapeHtml(item.feeLabel)}</td>
          <td class="money">${escapeHtml(money.format(item.expected))}</td>
          <td class="money">${escapeHtml(money.format(item.paid))}</td>
          <td class="money">${escapeHtml(money.format(item.balance))}</td>
          <td>${escapeHtml(item.status)}</td>
        </tr>
      `).join("");
      return `
        <section class="route-section">
          <div class="route-section-head">
            <h3>${escapeHtml(sec.title)}</h3>
            <span>${sec.items.length} students</span>
          </div>
          <table>
            <thead>
              <tr>
                <th style="width:34px">SN</th>
                <th>Student Name</th>
                <th style="width:76px">Prem</th>
                <th style="width:72px">Class</th>
                <th style="width:88px">Phone</th>
                <th style="width:86px">Fee</th>
                <th class="money" style="width:78px">Expected</th>
                <th class="money" style="width:78px">Paid</th>
                <th class="money" style="width:78px">Debt</th>
                <th style="width:66px">Status</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="6"><strong>Subtotal (${sec.items.length})</strong></td>
                <td class="money"><strong>${escapeHtml(money.format(secExpected))}</strong></td>
                <td class="money"><strong>${escapeHtml(money.format(secPaid))}</strong></td>
                <td class="money"><strong>${escapeHtml(money.format(secDebt))}</strong></td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </section>
      `;
    }).join("") : `<p class="empty">No students found for the selected route.</p>`;

    const html = `
      <!doctype html>
      <html>
        <head>
          <title>${escapeHtml(selectedTitle)} - ${year}</title>
          <style>
            @page { size: A4 portrait; margin: 12mm; }
            * { box-sizing: border-box; }
            body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11px; }
            .doc-header { display: flex; justify-content: space-between; align-items: center; gap: 14px; border-bottom: 2px solid #0f766e; padding-bottom: 10px; margin-bottom: 14px; }
            .doc-header h1 { margin: 0 0 3px; font-size: 16px; color: #0f172a; }
            .doc-header p { margin: 2px 0; color: #475569; font-size: 11px; }
            .doc-header img { width: 58px; height: 58px; object-fit: contain; border: 1px solid #cbd5e1; padding: 3px; border-radius: 6px; }
            .doc-meta { display: flex; justify-content: space-between; margin-bottom: 12px; padding: 8px 10px; background: #f0fdfa; border: 1px solid #99f6e4; border-radius: 6px; font-weight: 700; }
            .route-section { margin-bottom: 16px; break-inside: avoid-page; }
            .route-section-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; padding: 6px 8px; background: #0f172a; color: #ffffff; border-radius: 4px; }
            .route-section-head h3 { margin: 0; font-size: 12px; }
            table { width: 100%; border-collapse: collapse; }
            th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; }
            th { background: #f1f5f9; font-weight: 700; font-size: 10px; text-transform: uppercase; }
            td.money, th.money { text-align: right; white-space: nowrap; }
            tfoot td { background: #f8fafc; }
            tr { page-break-inside: avoid; }
          </style>
        </head>
        <body>
          <header class="doc-header">
            <div>
              <h1>${escapeHtml(currentSchool?.name || "School")} — ${escapeHtml(selectedTitle)}</h1>
              <p>${[currentSchool?.region, currentSchool?.district, currentSchool?.phone].filter(Boolean).map(escapeHtml).join(" | ")}</p>
              <p>Academic Year: ${escapeHtml(String(year))} | Printed: ${escapeHtml(new Date().toLocaleDateString("en-GB"))}</p>
            </div>
            ${safeImageUrl(currentSchool?.logoURL) ? `<img src="${escapeHtml(safeImageUrl(currentSchool.logoURL))}" alt="School logo" />` : ""}
          </header>
          <div class="doc-meta">
            <span>Total Students: ${totalStudentsCount}</span>
            <span>Expected: ${escapeHtml(money.format(totalExpected))}</span>
            <span>Paid: ${escapeHtml(money.format(totalPaid))}</span>
            <span>Debt: ${escapeHtml(money.format(totalDebt))}</span>
          </div>
          ${sectionHtml}
        </body>
      </html>
    `;
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    const frameWindow = frame.contentWindow;
    const frameDocument = frameWindow?.document;
    if (!frameWindow || !frameDocument) {
      frame.remove();
      return;
    }
    frameDocument.open();
    frameDocument.write(html);
    frameDocument.close();
    setTimeout(() => {
      frameWindow.focus();
      frameWindow.print();
      setTimeout(() => frame.remove(), 1000);
    }, 250);
  }

  return (
    <Modal title={`Route student list PDF - ${year}`} onClose={onClose}>
      <div className="form-stack">
        <div className="route-pdf-toolbar">
          <label>
            Select Route
            <select value={pdfRouteFilter} onChange={(e) => setPdfRouteFilter(e.target.value)}>
              <option value="">All routes (Grouped)</option>
              {routes.map((route) => (
                <option key={route.id} value={route.id}>{route.routeCode} - {route.name}</option>
              ))}
              <option value="__unassigned__">Unassigned students</option>
            </select>
          </label>
          <button type="button" className="primary" onClick={printRoutePdf} disabled={totalStudentsCount === 0}>
            <Download size={17} /> Print / Save PDF
          </button>
        </div>
        <div className="route-pdf-preview-box">
          <div className="route-pdf-summary">
            <span>Students: <strong>{totalStudentsCount}</strong></span>
            <span>Expected: <strong>{money.format(totalExpected)}</strong></span>
            <span>Paid: <strong>{money.format(totalPaid)}</strong></span>
            <span>Debt: <strong>{money.format(totalDebt)}</strong></span>
          </div>
          {sections.length === 0 ? (
            <p className="empty-inline">No students match the selected route filter.</p>
          ) : sections.map((sec) => (
            <div className="route-pdf-section" key={sec.key}>
              <div className="route-pdf-section-title">
                <strong>{sec.title}</strong>
                <span>{sec.subtitle}</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>SN</th>
                      <th>Student</th>
                      <th>Prem</th>
                      <th>Class</th>
                      <th>Phone</th>
                      <th>Fee</th>
                      <th>Expected</th>
                      <th>Paid</th>
                      <th>Debt</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sec.items.map((item, idx) => (
                      <tr key={item.id}>
                        <td>{idx + 1}</td>
                        <td>{item.name}</td>
                        <td>{item.admission || "-"}</td>
                        <td>{item.classLabel}</td>
                        <td>{item.phone || "-"}</td>
                        <td>{item.feeLabel}</td>
                        <td className="money-cell">{money.format(item.expected)}</td>
                        <td className="money-cell">{money.format(item.paid)}</td>
                        <td className="money-cell">{money.format(item.balance)}</td>
                        <td><span className={`status-pill ${reportStatusClassName(item.status)}`}>{item.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function RoutesManager({ schoolId, year, profile, currentSchool }) {
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const routesFetching = classesLoading || studentsLoading || feeNamesLoading || feeTypesLoading || paymentsLoading;

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [classFilter, setClassFilter] = useState("");
  const [routeFilter, setRouteFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [targetRouteId, setTargetRouteId] = useState("");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pdfModalOpen, setPdfModalOpen] = useState(false);

  const routes = useMemo(
    () => schoolRoutesForYear(currentSchool, year),
    [currentSchool, year],
  );
  const routeById = useMemo(
    () => new Map(routes.map((route) => [route.id, route])),
    [routes],
  );
  const orderedClasses = useMemo(
    () => [...classes].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [classes],
  );
  const indexes = useMemo(
    () => buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames),
    [classes, feeTypes, payments, feeNames],
  );
  const hasAnyRouteAssignedFee = useMemo(
    () => feeNames.some((fn) => fn.assignRoutes) || feeTypes.some((ft) => ft.assignRoutes),
    [feeNames, feeTypes],
  );

  useEffect(() => {
    setSelectedIds(new Set());
    setMessage("");
    setError("");
  }, [schoolId, year]);

  const routeStudents = useMemo(() => {
    const list = [];
    for (const student of students) {
      if (!isActiveStudent(student)) continue;
      const studentFees = getStudentFeeTypesIndexed(indexes, student);
      const routeFees = studentFees.filter((fee) => feeRequiresRoute(fee, indexes.feeNameById));
      if (routeFees.length === 0) continue;
      let expected = 0;
      let paid = 0;
      const feeLabels = [];
      routeFees.forEach((fee) => {
        const feeAmt = Number(fee.amount || 0);
        expected += feeAmt;
        paid += indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
        const name = indexes.feeNameById.get(fee.feeNameId)?.name || fee.name || "Fee";
        if (!feeLabels.includes(name)) feeLabels.push(name);
      });
      const balance = Math.max(expected - paid, 0);
      const status = expected > 0 && paid >= expected ? "Paid" : paid > 0 ? "Partial" : "Unpaid";
      const matchedRoute = resolveStudentRoute(student, routes);
      const assignedRoute = matchedRoute || (
        student.routeId && student.routeName
          ? { id: student.routeId, routeCode: student.routeCode || "Route", name: student.routeName }
          : null
      );
      const studentClass = indexes.classById.get(student.classId);
      list.push({
        id: student.id,
        student,
        name: student.fullName || "-",
        admission: student.admissionNumber || "",
        phone: student.phone || "",
        classId: student.classId || "",
        classOrder: classOrderValue(studentClass),
        classLabel: `${studentClass?.name || "-"}-${student.stream || "A"}`,
        feeLabel: feeLabels.join(", "),
        expected,
        paid,
        balance,
        status,
        routeId: assignedRoute ? assignedRoute.id : "",
        route: assignedRoute,
        routeLabel: assignedRoute ? `${assignedRoute.routeCode} - ${assignedRoute.name}` : "Unassigned",
      });
    }
    list.sort((a, b) => a.classOrder - b.classOrder || String(a.name).localeCompare(String(b.name)));
    return list;
  }, [students, indexes, routes]);

  const filteredRows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return routeStudents.filter((row) => {
      if (classFilter && row.classId !== classFilter) return false;
      if (routeFilter === "__unassigned__" && row.route) return false;
      if (routeFilter && routeFilter !== "__unassigned__" && row.routeId !== routeFilter) return false;
      if (statusFilter && row.status !== statusFilter) return false;
      if (q) {
        const haystack = `${row.name} ${row.admission} ${row.phone} ${row.routeLabel}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [routeStudents, classFilter, routeFilter, statusFilter, deferredSearch]);

  const assignedCount = useMemo(() => routeStudents.filter((r) => Boolean(r.route)).length, [routeStudents]);
  const unassignedCount = routeStudents.length - assignedCount;
  const paidCount = useMemo(() => routeStudents.filter((r) => r.status === "Paid").length, [routeStudents]);

  function toggleStudentSelection(row) {
    setError("");
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
  }

  const allVisibleSelected = filteredRows.length > 0 && filteredRows.every((row) => selectedIds.has(row.id));

  function toggleSelectAllVisible() {
    setError("");
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredRows.forEach((row) => next.delete(row.id));
      } else {
        filteredRows.forEach((row) => next.add(row.id));
      }
      return next;
    });
  }

  async function assignSelectedToRoute() {
    setError("");
    setMessage("");
    const route = routeById.get(targetRouteId);
    if (!route) {
      setError("Select a route first.");
      return;
    }
    const chosenRows = routeStudents.filter((row) => selectedIds.has(row.id));
    if (chosenRows.length === 0) {
      setError("Select at least one student using the checkboxes.");
      return;
    }
    const toUpdate = chosenRows.filter((row) => row.routeId !== route.id);
    if (toUpdate.length === 0) {
      setMessage(`Selected students are already assigned to ${route.routeCode} - ${route.name}.`);
      return;
    }
    const changedCount = toUpdate.filter((row) => Boolean(row.routeId)).length;
    setBusy(true);
    try {
      for (let i = 0; i < toUpdate.length; i += 450) {
        const batch = writeBatch(db);
        toUpdate.slice(i, i + 450).forEach((row) => {
          batch.update(doc(db, "students", row.id), {
            routeId: route.id,
            routeCode: route.routeCode,
            routeName: route.name,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      recordActivity({
        action: "routes.students_assigned",
        actor: profile,
        schoolId,
        entity: "students",
        details: { routeId: route.id, routeCode: route.routeCode, routeName: route.name, count: toUpdate.length, changedCount, year: Number(year) },
      });
      setSelectedIds(new Set());
      setMessage(
        changedCount > 0
          ? `Assigned ${toUpdate.length} student(s) to ${route.routeCode} - ${route.name} (${changedCount} changed from previous route).`
          : `Assigned ${toUpdate.length} student(s) to ${route.routeCode} - ${route.name}.`,
      );
    } catch (err) {
      setError(err?.message || "Failed to assign students to route.");
    } finally {
      setBusy(false);
    }
  }

  async function changeSingleStudentRoute(row, nextRouteId) {
    if (!row || busy) return;
    if (!nextRouteId) {
      return unassignStudents([row]);
    }
    const route = routeById.get(nextRouteId);
    if (!route || row.routeId === route.id) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await updateDoc(doc(db, "students", row.id), {
        routeId: route.id,
        routeCode: route.routeCode,
        routeName: route.name,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: row.routeId ? "routes.student_changed" : "routes.student_assigned",
        actor: profile,
        schoolId,
        entity: "students",
        entityId: row.id,
        details: {
          studentName: row.name,
          fromRouteId: row.routeId || "",
          toRouteId: route.id,
          routeCode: route.routeCode,
          routeName: route.name,
          year: Number(year),
        },
      });
      setMessage(`${row.routeId ? "Changed" : "Assigned"} ${row.name} to ${route.routeCode} - ${route.name}.`);
    } catch (err) {
      setError(err?.message || "Failed to update student route.");
    } finally {
      setBusy(false);
    }
  }

  async function unassignStudents(targetRows) {
    const valid = targetRows.filter((row) => Boolean(row.routeId));
    if (valid.length === 0) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      for (let i = 0; i < valid.length; i += 450) {
        const batch = writeBatch(db);
        valid.slice(i, i + 450).forEach((row) => {
          batch.update(doc(db, "students", row.id), {
            routeId: "",
            routeCode: "",
            routeName: "",
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      recordActivity({
        action: "routes.students_unassigned",
        actor: profile,
        schoolId,
        entity: "students",
        details: { count: valid.length, year: Number(year) },
      });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        valid.forEach((row) => next.delete(row.id));
        return next;
      });
      setMessage(`Removed route assignment from ${valid.length} student(s).`);
    } catch (err) {
      setError(err?.message || "Failed to unassign route.");
    } finally {
      setBusy(false);
    }
  }

  const selectedRows = routeStudents.filter((row) => selectedIds.has(row.id));
  const selectedAssignedRows = selectedRows.filter((row) => Boolean(row.routeId));

  return (
    <section className="routes-page">
      <div className="payment-summary-strip payroll-summary-strip">
        <div>
          <span>Route students</span>
          <strong>{routeStudents.length}</strong>
        </div>
        <div>
          <span>Assigned</span>
          <strong>{assignedCount}</strong>
        </div>
        <div>
          <span>Unassigned</span>
          <strong>{unassignedCount}</strong>
        </div>
        <div>
          <span>Route fee paid</span>
          <strong>{paidCount}</strong>
        </div>
      </div>

      {!hasAnyRouteAssignedFee && (
        <p className="notice">
          No fees have route assignment enabled yet. Go to <strong>Setup -&gt; Add fees</strong> and tick <em>Assign routes to this fee</em>.
        </p>
      )}
      {routes.length === 0 && (
        <p className="notice">
          No routes have been created for {year}. Go to <strong>Setup -&gt; Add route</strong> to create Route One, Route Two, etc.
        </p>
      )}

      <Panel
        title={`Route students & assignment - ${year}`}
        actions={(
          <button type="button" className="primary" onClick={() => setPdfModalOpen(true)} disabled={!schoolId || routeStudents.length === 0}>
            <Download size={17} /> Download Route PDF
          </button>
        )}
      >
        <div className="routes-filter-grid">
          <div className="search">
            <Search size={16} />
            <input placeholder="Search student, Prem, phone or route" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Class" value={classFilter} onChange={(e) => setClassFilter(e.target.value)}>
            <option value="">All classes</option>
            {orderedClasses.map((classItem) => (
              <option key={classItem.id} value={classItem.id}>{classItem.name || "-"}</option>
            ))}
          </select>
          <select aria-label="Route filter" value={routeFilter} onChange={(e) => setRouteFilter(e.target.value)}>
            <option value="">All routes</option>
            <option value="__unassigned__">Unassigned only</option>
            {routes.map((route) => (
              <option key={route.id} value={route.id}>{route.routeCode} - {route.name}</option>
            ))}
          </select>
          <select aria-label="Fee status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All fee statuses</option>
            <option value="Paid">Paid</option>
            <option value="Partial">Partial</option>
            <option value="Unpaid">Unpaid</option>
          </select>
        </div>

        <div className="routes-bulk-bar">
          <label className="checkbox-line routes-select-all">
            <input
              type="checkbox"
              className="route-row-checkbox"
              checked={allVisibleSelected}
              disabled={filteredRows.length === 0 || busy}
              onChange={toggleSelectAllVisible}
            />
            <span>Select all ({filteredRows.length})</span>
          </label>
          <select
            aria-label="Target route"
            value={targetRouteId}
            onChange={(e) => {
              setTargetRouteId(e.target.value);
              setError("");
            }}
          >
            <option value="">Select route name to assign...</option>
            {routes.map((route) => (
              <option key={route.id} value={route.id}>{route.name} ({route.routeCode})</option>
            ))}
          </select>
          <button
            type="button"
            className="primary"
            disabled={!targetRouteId || selectedIds.size === 0 || busy}
            onClick={assignSelectedToRoute}
          >
            {busy ? <Loader small /> : <Check size={17} />} Assign / Change ({selectedIds.size})
          </button>
          {selectedAssignedRows.length > 0 && (
            <button
              type="button"
              className="action-button danger-button"
              disabled={busy}
              onClick={() => unassignStudents(selectedAssignedRows)}
            >
              Unassign selected ({selectedAssignedRows.length})
            </button>
          )}
          {selectedIds.size > 0 && (
            <button
              type="button"
              className="action-button secondary-button"
              disabled={busy}
              onClick={() => setSelectedIds(new Set())}
            >
              Clear ({selectedIds.size})
            </button>
          )}
        </div>

        {message && <p className="success">{message}</p>}
        {error && <p className="error">{error}</p>}

        <DataTable
          columns={["Select", "Student", "Class", "Route Fee", "Expected", "Paid", "Debt", "Fee Status", "Assigned Route", "Change / Action"]}
          items={filteredRows}
          emptyText="No students with a route-assigned fee found."
          loading={routesFetching}
          loadingText="Loading transport routes..."
          getSortValue={(row, colIndex) => {
            if (colIndex === 0) return selectedIds.has(row.id) ? 0 : 1;
            if (colIndex === 1) return row.name;
            if (colIndex === 2) return row.classOrder;
            if (colIndex === 3) return row.feeLabel;
            if (colIndex === 4) return row.expected;
            if (colIndex === 5) return row.paid;
            if (colIndex === 6) return row.balance;
            if (colIndex === 7) return row.status;
            if (colIndex === 8) return row.routeLabel;
            return "";
          }}
          renderRow={(row) => {
            const checked = selectedIds.has(row.id);
            const selectedInlineRouteId = routeById.has(row.routeId) ? row.routeId : "";
            return [
              <input
                type="checkbox"
                className="route-row-checkbox"
                checked={checked}
                disabled={busy}
                title={`Select ${row.name}`}
                onChange={() => toggleStudentSelection(row)}
              />,
              <div>
                <strong>{row.name}</strong>
                {row.admission ? <div className="muted" style={{ fontSize: "12px" }}>Prem: {row.admission}</div> : null}
              </div>,
              row.classLabel,
              row.feeLabel,
              <span className="money-cell">{money.format(row.expected)}</span>,
              <span className="money-cell">{money.format(row.paid)}</span>,
              <span className="money-cell">{money.format(row.balance)}</span>,
              <span className={`status-pill ${reportStatusClassName(row.status)}`}>{row.status}</span>,
              row.route ? (
                <span className="route-badge">{row.route.name} ({row.route.routeCode})</span>
              ) : (
                <span className="status-pill status-disabled">Unassigned</span>
              ),
              <div className="row-actions">
                <select
                  className="route-inline-select"
                  aria-label={`Route for ${row.name}`}
                  value={selectedInlineRouteId}
                  disabled={busy || routes.length === 0}
                  onChange={(e) => changeSingleStudentRoute(row, e.target.value)}
                >
                  <option value="">{row.route ? "-- Remove route --" : "Select route name..."}</option>
                  {routes.map((route) => (
                    <option key={route.id} value={route.id}>{route.name} ({route.routeCode})</option>
                  ))}
                </select>
              </div>,
            ];
          }}
        />
      </Panel>

      <RoutePdfPreviewModal
        open={pdfModalOpen}
        routes={routes}
        routeRows={routeStudents}
        initialRouteId={routeFilter}
        currentSchool={currentSchool}
        year={year}
        onClose={() => setPdfModalOpen(false)}
      />
    </section>
  );
}

function ExcelLayoutModal({ open, initialLayout, schoolId, year, savedExcelLayout, profile, previewContext, onClose }) {
  const [draft, setDraft] = useState(null);
  const [headerIndex, setHeaderIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setDraft(normalizePaymentsExcelLayout(initialLayout, schoolId, year));
      setHeaderIndex(0);
      setError("");
    } else {
      setDraft(null);
    }
  }, [open, initialLayout, schoolId, year]);

  if (!open || !draft) return null;

  function insertHeaderToken(token) {
    setDraft((current) => {
      if (!current) return current;
      const headerRows = [...current.headerRows];
      const index = Math.min(Math.max(Number(headerIndex || 0), 0), 4);
      const val = headerRows[index] || "";
      headerRows[index] = `${val}${val && !/\s$/.test(val) ? " " : ""}{${token}}`;
      return { ...current, headerRows };
    });
  }

  async function updateLogo(side, file) {
    if (!file) return;
    try {
      const dataUrl = await logoFileToPngDataUrl(file);
      setDraft((current) => ({
        ...current,
        [side === "left" ? "leftLogoDataUrl" : "rightLogoDataUrl"]: dataUrl,
      }));
      setError("");
    } catch (err) {
      setError(err.message || "Logo upload failed.");
    }
  }

  async function handleSave(event) {
    event.preventDefault();
    if (!schoolId || !draft) return;
    setSaving(true);
    setError("");
    try {
      const normalized = normalizePaymentsExcelLayout(draft, schoolId, year);
      const layoutPayload = {
        ...normalized,
        updatedAt: serverTimestamp(),
        updatedBy: profile?.uid || "",
        createdAt: savedExcelLayout?.createdAt || serverTimestamp(),
      };
      await updateDoc(doc(db, "schools", schoolId), {
        paymentsExcelLayout: layoutPayload,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "downloads.excel_layout_saved",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: { year, type: PAYMENTS_DOWNLOAD_EXCEL_LAYOUT_TYPE },
      });
      onClose();
    } catch (err) {
      setError(err.message || "Excel layout save failed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Payments Excel layout" onClose={onClose}>
      <form className="excel-layout-form" onSubmit={handleSave}>
        <div className="excel-header-row-editor">
          {draft.headerRows.map((text, index) => (
            <label key={`header-${index}`}>
              Header {index + 1}
              <input
                value={text}
                onFocus={() => setHeaderIndex(index)}
                onChange={(event) => {
                  const headerRows = [...draft.headerRows];
                  headerRows[index] = event.target.value;
                  setDraft({ ...draft, headerRows });
                }}
                placeholder={`Header ${index + 1}`}
              />
            </label>
          ))}
        </div>
        <div className="excel-token-panel">
          <div className="excel-token-target">
            <span>Insert token into</span>
            <select value={headerIndex} onChange={(event) => setHeaderIndex(Number(event.target.value))}>
              {draft.headerRows.map((item, index) => <option key={`target-${index}`} value={index}>Header {index + 1}</option>)}
            </select>
          </div>
          <div className="excel-token-buttons">
            {layoutTokens.map((token) => (
              <button type="button" key={token} onClick={() => insertHeaderToken(token)}>{`{${token}}`}</button>
            ))}
          </div>
          <p className="empty-inline pdf-token-strip">Tokens: {tokenHelpText}</p>
        </div>
        <div className="excel-logo-row">
          <label className="logo-upload-preview pdf-logo-upload">
            <Upload size={18} />
            <span>{draft.leftLogoDataUrl ? "Change left logo" : "Left logo"}<small>Shows on the left side of Excel header.</small></span>
            <input type="file" accept="image/*" onChange={(event) => updateLogo("left", event.target.files?.[0])} />
          </label>
          {draft.leftLogoDataUrl && <button type="button" className="action-button secondary-button compact-button" onClick={() => setDraft({ ...draft, leftLogoDataUrl: "" })}>Remove left logo</button>}
          <label className="logo-upload-preview pdf-logo-upload">
            <Upload size={18} />
            <span>{draft.rightLogoDataUrl ? "Change right logo" : "Right logo"}<small>Shows on the right side of Excel header.</small></span>
            <input type="file" accept="image/*" onChange={(event) => updateLogo("right", event.target.files?.[0])} />
          </label>
          {draft.rightLogoDataUrl && <button type="button" className="action-button secondary-button compact-button" onClick={() => setDraft({ ...draft, rightLogoDataUrl: "" })}>Remove right logo</button>}
        </div>
        <div className="excel-layout-grid">
          <label>
            Header font
            <select value={draft.headerFontFamily} onChange={(event) => setDraft({ ...draft, headerFontFamily: event.target.value })}>
              {fontOptions.map((font) => <option key={font} value={font}>{font}</option>)}
            </select>
          </label>
          <label>
            Header size
            <input type="number" min="8" max="28" value={draft.headerFontSize} onChange={(event) => setDraft({ ...draft, headerFontSize: event.target.value })} />
          </label>
          <label>
            Header align
            <select value={draft.headerAlign} onChange={(event) => setDraft({ ...draft, headerAlign: event.target.value })}>
              <option value="left">Left</option>
              <option value="center">Center</option>
              <option value="right">Right</option>
            </select>
          </label>
          <label>
            Table font
            <select value={draft.tableFontFamily} onChange={(event) => setDraft({ ...draft, tableFontFamily: event.target.value })}>
              {fontOptions.map((font) => <option key={font} value={font}>{font}</option>)}
            </select>
          </label>
          <label>
            Table size
            <input type="number" min="8" max="16" value={draft.tableFontSize} onChange={(event) => setDraft({ ...draft, tableFontSize: event.target.value })} />
          </label>
          <label>
            Header color
            <input type="color" value={draft.headerFillColor} onChange={(event) => setDraft({ ...draft, headerFillColor: event.target.value })} />
          </label>
          <label>
            Border color
            <input type="color" value={draft.borderColor} onChange={(event) => setDraft({ ...draft, borderColor: event.target.value })} />
          </label>
          <label>
            Money format
            <select value={draft.moneyFormat} onChange={(event) => setDraft({ ...draft, moneyFormat: event.target.value })}>
              <option value="#,##0">2,000,000,000</option>
              <option value="#,##0.00">2,000,000,000.00</option>
            </select>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.headerBold} onChange={(event) => setDraft({ ...draft, headerBold: event.target.checked })} />
            Bold header
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.headerItalic} onChange={(event) => setDraft({ ...draft, headerItalic: event.target.checked })} />
            Italic header
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.headerUnderline} onChange={(event) => setDraft({ ...draft, headerUnderline: event.target.checked })} />
            Underline header
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.tableBold} onChange={(event) => setDraft({ ...draft, tableBold: event.target.checked })} />
            Bold table data
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.tableItalic} onChange={(event) => setDraft({ ...draft, tableItalic: event.target.checked })} />
            Italic table data
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.totalBold} onChange={(event) => setDraft({ ...draft, totalBold: event.target.checked })} />
            Bold total
          </label>
        </div>
        <div className="excel-layout-preview">
          <div className="excel-preview-headers" style={{ fontFamily: draft.headerFontFamily, fontSize: `${draft.headerFontSize}px`, fontWeight: draft.headerBold ? 800 : 500, fontStyle: draft.headerItalic ? "italic" : "normal", textDecoration: draft.headerUnderline ? "underline" : "none", textAlign: draft.headerAlign }}>
            {draft.leftLogoDataUrl && <img src={draft.leftLogoDataUrl} alt="" />}
            <div>
              {draft.headerRows.map((item, index) => <p key={`preview-${index}`}>{applyFeesReportTokens(item, previewContext, year) || `Header ${index + 1}`}</p>)}
            </div>
            {draft.rightLogoDataUrl && <img src={draft.rightLogoDataUrl} alt="" />}
          </div>
          <table style={{ fontFamily: draft.tableFontFamily, fontSize: `${draft.tableFontSize}px`, fontWeight: draft.tableBold ? 700 : 400, fontStyle: draft.tableItalic ? "italic" : "normal" }}>
            <thead>
              <tr>
                {["S/N", "Student name", "Phone", "Fees", "Total paid"].map((item) => (
                  <th key={item} style={{ background: draft.headerFillColor, borderColor: draft.borderColor, fontWeight: draft.headerBold ? 800 : 500 }}>{item}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={{ borderColor: draft.borderColor }}>1</td>
                <td style={{ borderColor: draft.borderColor }}>Sample Student</td>
                <td style={{ borderColor: draft.borderColor }}>0712345678</td>
                <td style={{ borderColor: draft.borderColor }}>2,000,000</td>
                <td style={{ borderColor: draft.borderColor }}>2,000,000</td>
              </tr>
              <tr>
                <td style={{ borderColor: draft.borderColor }} />
                <td style={{ borderColor: draft.borderColor, fontWeight: draft.totalBold ? 800 : 500 }}>Total</td>
                <td style={{ borderColor: draft.borderColor }} />
                <td style={{ borderColor: draft.borderColor, fontWeight: draft.totalBold ? 800 : 500 }}>2,000,000</td>
                <td style={{ borderColor: draft.borderColor, fontWeight: draft.totalBold ? 800 : 500 }}>2,000,000</td>
              </tr>
            </tbody>
          </table>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="action-button secondary-button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={saving}>{saving ? <Loader small /> : <Pencil size={17} />} Save Excel layout</button>
        </div>
      </form>
    </Modal>
  );
}

function Downloads({ schoolId, year, currentSchool, profile, isSuper = false }) {
  const [downloadFeeNameFilter, setDownloadFeeNameFilter] = useState("");
  const [downloadMode, setDownloadMode] = useState("payments");
  const [downloadSearch, setDownloadSearch] = useState("");
  const deferredSearch = useDeferredValue(downloadSearch);
  const [excelLayoutOpen, setExcelLayoutOpen] = useState(false);
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const downloadsLoading = classesLoading || studentsLoading || paymentsLoading || feeTypesLoading || feeNamesLoading;
  const savedExcelLayout = currentSchool?.paymentsExcelLayout || null;
  const excelLayout = useMemo(() => normalizePaymentsExcelLayout(savedExcelLayout, schoolId, year), [savedExcelLayout, schoolId, year]);
  const singleFeeDownloadView = Boolean(downloadFeeNameFilter);

  const {
    visibleFeeNames,
    displayFeeNames,
    mappedRows,
  } = useMemo(() => {
    const indexes = buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames);
    const activeStudents = students.filter(isActiveStudent);
    const activeStudentIds = new Set(activeStudents.map((s) => s.id));
    const activePayments = payments.filter((p) => activeStudentIds.has(p.studentId));
    const studentAssignedFeeNameIds = new Map();
    const registeredFeeNameIds = new Set();

    activeStudents.forEach((student) => {
      const ids = new Set(
        getStudentFeeTypesIndexed(indexes, student).map((fee) => fee.feeNameId).filter(Boolean),
      );
      studentAssignedFeeNameIds.set(student.id, ids);
      ids.forEach((id) => registeredFeeNameIds.add(id));
    });

    const visibleFeeNames = [...feeNames]
      .filter((feeName) => registeredFeeNameIds.has(feeName.id))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true, sensitivity: "base" }));
    const displayFeeNames = downloadFeeNameFilter
      ? visibleFeeNames.filter((feeName) => feeName.id === downloadFeeNameFilter)
      : visibleFeeNames;

    const studentPaymentKeys = (student) => [
      `id:${student?.id || ""}`,
      `name:${normalizeCsvKey(student?.fullName || "")}`,
      `name:${normalizeCsvKey(student?.studentName || "")}`,
    ].filter((item) => !item.endsWith(":"));
    const paymentStudentKeys = (payment) => [
      `id:${payment?.studentId || ""}`,
      `name:${normalizeCsvKey(payment?.studentName || "")}`,
    ].filter((item) => !item.endsWith(":"));

    const paymentTotalsByStudentFeeName = new Map();
    const paymentTotalsByStudentFeeType = new Map();
    activePayments.forEach((payment) => {
      const amount = Number(payment.amount || 0);
      const sKeys = paymentStudentKeys(payment);
      const feeNameId = indexes.feeTypeById.get(payment.feeTypeId)?.feeNameId;
      if (feeNameId) {
        sKeys.forEach((sk) => {
          const k = `${sk}|${feeNameId}`;
          paymentTotalsByStudentFeeName.set(k, (paymentTotalsByStudentFeeName.get(k) || 0) + amount);
        });
      }
      if (payment.feeTypeId) {
        sKeys.forEach((sk) => {
          const k = `${sk}|${payment.feeTypeId}`;
          paymentTotalsByStudentFeeType.set(k, (paymentTotalsByStudentFeeType.get(k) || 0) + amount);
        });
      }
    });

    const displayFeeNameIds = new Set(displayFeeNames.map((fn) => fn.id));

    const mappedRows = activeStudents
      .filter((student) => !singleFeeDownloadView || studentAssignedFeeNameIds.get(student.id)?.has(downloadFeeNameFilter))
      .map((student) => {
        const assignedFees = getStudentFeeTypesIndexed(indexes, student);
        const assignedFeeNameIds = studentAssignedFeeNameIds.get(student.id) || new Set();
        const sKeys = studentPaymentKeys(student);
        const paidByFeeName = (feeNameId) => Math.max(...sKeys.map((sk) => paymentTotalsByStudentFeeName.get(`${sk}|${feeNameId}`) || 0), 0);
        const paidByFeeType = (feeTypeId) => Math.max(...sKeys.map((sk) => paymentTotalsByStudentFeeType.get(`${sk}|${feeTypeId}`) || 0), 0);

        const feeNameAmounts = displayFeeNames.map((feeName) => {
          if (!assignedFeeNameIds.has(feeName.id)) return 0;
          const exactFeeTypePaid = assignedFees
            .filter((fee) => fee.feeNameId === feeName.id)
            .reduce((sum, fee) => sum + paidByFeeType(fee.id), 0);
          return Math.max(exactFeeTypePaid, paidByFeeName(feeName.id));
        });
        const feeNameExpectedAmounts = displayFeeNames.map((feeName) => assignedFees
          .filter((fee) => fee.feeNameId === feeName.id)
          .reduce((sum, fee) => sum + Number(fee.amount || 0), 0));
        const feeNameTermExpectedAmounts = displayFeeNames.map((feeName) => {
          const periods = Array.isArray(feeName?.paymentPeriods) ? feeName.paymentPeriods : [];
          const termIndex = periods.length ? currentTermIndex(periods) : "";
          return assignedFees
            .filter((fee) => fee.feeNameId === feeName.id)
            .reduce((sum, fee) => sum + feePeriodTarget(feeName, Number(fee.amount || 0), termIndex), 0);
        });
        const expectedTerm = assignedFees
          .filter((fee) => displayFeeNameIds.has(fee.feeNameId))
          .reduce((sum, fee) => {
            const feeName = indexes.feeNameById.get(fee.feeNameId);
            const periods = Array.isArray(feeName?.paymentPeriods) ? feeName.paymentPeriods : [];
            const termIndex = periods.length ? currentTermIndex(periods) : "";
            return sum + feePeriodTarget(feeName, Number(fee.amount || 0), termIndex);
          }, 0);
        const paidTerm = feeNameAmounts.reduce((sum, amount) => sum + amount, 0);
        const debtTerm = Math.max(expectedTerm - paidTerm, 0);
        const feeNameDebtAmounts = feeNameTermExpectedAmounts.map((exp, idx) => Math.max(Number(exp || 0) - Number(feeNameAmounts[idx] || 0), 0));
        const feeNameFullDebtAmounts = feeNameExpectedAmounts.map((exp, idx) => Math.max(Number(exp || 0) - Number(feeNameAmounts[idx] || 0), 0));
        const totalExpected = feeNameExpectedAmounts.reduce((sum, amount) => sum + Number(amount || 0), 0);
        const totalDebt = feeNameDebtAmounts.reduce((sum, amount) => sum + Number(amount || 0), 0);
        const totalFullDebt = feeNameFullDebtAmounts.reduce((sum, amount) => sum + Number(amount || 0), 0);
        const totalPaidBasedDebt = Math.max(totalExpected - paidTerm, 0);
        const className = indexes.classById.get(student.classId)?.name || "";
        return {
          student,
          className,
          searchText: `${student.fullName || ""} ${student.phone || ""} ${student.stream || ""} ${className}`.toLowerCase(),
          feeNameAmounts,
          feeNameExpectedAmounts,
          feeNameTermExpectedAmounts,
          feeNameDebtAmounts,
          feeNameFullDebtAmounts,
          totalExpected,
          totalPaid: paidTerm,
          totalDebt,
          totalFullDebt,
          totalPaidBasedDebt,
          expectedTerm,
          paidTerm,
          debtTerm,
        };
      })
      .sort((a, b) => {
        const aDebtSortValue = downloadMode === "debt"
          ? (singleFeeDownloadView ? a.totalFullDebt : a.totalPaidBasedDebt)
          : a.debtTerm;
        const bDebtSortValue = downloadMode === "debt"
          ? (singleFeeDownloadView ? b.totalFullDebt : b.totalPaidBasedDebt)
          : b.debtTerm;
        const debtDiff = downloadMode === "debt"
          ? Number(bDebtSortValue || 0) - Number(aDebtSortValue || 0)
          : Number(a.debtTerm || 0) - Number(b.debtTerm || 0);
        if (debtDiff !== 0) return debtDiff;
        return String(a.student.fullName || "").localeCompare(String(b.student.fullName || ""), undefined, { numeric: true, sensitivity: "base" });
      });

    return { visibleFeeNames, displayFeeNames, mappedRows };
  }, [classes, feeTypes, payments, feeNames, students, downloadFeeNameFilter, downloadMode, singleFeeDownloadView]);

  const rows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return mappedRows.filter((row) => {
      if (downloadMode === "debt") {
        const hasDebt = singleFeeDownloadView
          ? Number(row.totalFullDebt || 0) > 0
          : Number(row.totalPaidBasedDebt || 0) > 0;
        if (!hasDebt) return false;
      }
      return !q || row.searchText.includes(q);
    });
  }, [mappedRows, downloadMode, singleFeeDownloadView, deferredSearch]);

  const {
    feeNameTotals,
    feeNameExpectedTotals,
    feeNamePaidTotals,
    expectedTermGrandTotal,
    paidTermGrandTotal,
    debtTermGrandTotal,
    totalFullDebtGrandTotal,
    totalPaidBasedDebtGrandTotal,
  } = useMemo(() => {
    const totals = {};
    const expectedTotals = {};
    const paidTotals = {};
    displayFeeNames.forEach((fn, feeIndex) => {
      let tSum = 0;
      let eSum = 0;
      let pSum = 0;
      rows.forEach((row) => {
        tSum += Number((downloadMode === "debt" ? row.feeNameFullDebtAmounts : row.feeNameAmounts)[feeIndex] || 0);
        eSum += Number(row.feeNameExpectedAmounts[feeIndex] || 0);
        pSum += Number(row.feeNameAmounts[feeIndex] || 0);
      });
      totals[fn.id] = tSum;
      expectedTotals[fn.id] = eSum;
      paidTotals[fn.id] = pSum;
    });
    let expTerm = 0;
    let paidTerm = 0;
    let debtTerm = 0;
    let fullDebt = 0;
    let paidBasedDebt = 0;
    rows.forEach((row) => {
      expTerm += Number(row.expectedTerm || 0);
      paidTerm += Number(row.paidTerm || 0);
      debtTerm += Number(row.debtTerm || 0);
      fullDebt += Number(row.totalFullDebt || 0);
      paidBasedDebt += Number(row.totalPaidBasedDebt || 0);
    });
    return {
      feeNameTotals: totals,
      feeNameExpectedTotals: expectedTotals,
      feeNamePaidTotals: paidTotals,
      expectedTermGrandTotal: expTerm,
      paidTermGrandTotal: paidTerm,
      debtTermGrandTotal: debtTerm,
      totalFullDebtGrandTotal: fullDebt,
      totalPaidBasedDebtGrandTotal: paidBasedDebt,
    };
  }, [displayFeeNames, rows, downloadMode]);

  const tableFeeColumnCount = singleFeeDownloadView
    ? displayFeeNames.length * (downloadMode === "debt" ? 3 : 2)
    : displayFeeNames.length;
  const tableColumnCount = tableFeeColumnCount + (singleFeeDownloadView ? 6 : 4);
  const visibleDebtGrandTotal = downloadMode === "debt" ? (singleFeeDownloadView ? totalFullDebtGrandTotal : totalPaidBasedDebtGrandTotal) : debtTermGrandTotal;
  const excelPreviewContext = {
    schoolName: currentSchool?.name || "School",
    schoolRegion: currentSchool?.region || "",
    schoolDistrict: currentSchool?.district || "",
    schoolAddress: currentSchool?.address || "",
    schoolEmail: currentSchool?.email || "",
    schoolPhone: currentSchool?.phone || "",
    name: rows[0]?.student?.fullName || "",
    className: rows[0]?.className || "",
    stream: rows[0]?.student?.stream || "",
    studentPhone: rows[0]?.student?.phone || currentSchool?.phone || "",
    termLabel: downloadsCurrentTermLabel(),
    reportLabel: downloadMode === "debt" ? "Debt" : "Payments",
    studentsCount: rows.length,
    classesCount: classes.length,
    feeLabel: downloadFeeNameFilter ? displayFeeNames[0]?.name || "Fee" : "All fees",
    expected: expectedTermGrandTotal,
    paid: paidTermGrandTotal,
    balance: downloadMode === "debt" ? visibleDebtGrandTotal : debtTermGrandTotal,
    status: (downloadMode === "debt" ? visibleDebtGrandTotal : debtTermGrandTotal) > 0 ? "Has debt" : "Cleared",
    dateLabel: new Date().toLocaleDateString("en-GB"),
  };

  function excelHeaderText(text, context = excelPreviewContext) {
    return applyFeesReportTokens(text, context, year);
  }

  function downloadsCurrentTermLabel() {
    const feeName = downloadFeeNameFilter
      ? displayFeeNames[0]
      : displayFeeNames.find((item) => Array.isArray(item.paymentPeriods) && item.paymentPeriods.length);
    const periods = Array.isArray(feeName?.paymentPeriods) ? feeName.paymentPeriods : [];
    if (!periods.length) return "";
    const index = currentTermIndex(periods);
    return termName(periods[index], index);
  }

  function openExcelLayout() {
    setExcelLayoutOpen(true);
  }

  async function downloadPaymentsMatrix() {
    const header = singleFeeDownloadView
      ? [
        "S/N",
        "Student name",
        "Phone",
        ...displayFeeNames.flatMap((feeName) => (downloadMode === "debt" ? [`${feeName.name || "Fee"} Expected`, `${feeName.name || "Fee"} Paid`, `${feeName.name || "Fee"} Debt`] : [`${feeName.name || "Fee"} Expected`, `${feeName.name || "Fee"} Paid`])),
        "Expected this term",
        "Paid this term",
        "Debt this term",
      ]
      : ["S/N", "Student name", "Phone", ...displayFeeNames.map((feeName) => `${feeName.name || "Fee"} ${downloadMode === "debt" ? "Debt" : "Paid"}`), downloadMode === "debt" ? "Total Debt" : "Total Paid"];
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "School Fees Manager";
    workbook.created = new Date();
    const excelMoneyText = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
    const excelColor = (value, fallback = "94A3B8") => String(value || fallback).replace("#", "").toUpperCase().slice(0, 6) || fallback;
    const tableBorder = {
      top: { style: "thin", color: { argb: `FF${excelColor(excelLayout.borderColor)}` } },
      right: { style: "thin", color: { argb: `FF${excelColor(excelLayout.borderColor)}` } },
      bottom: { style: "thin", color: { argb: `FF${excelColor(excelLayout.borderColor)}` } },
      left: { style: "thin", color: { argb: `FF${excelColor(excelLayout.borderColor)}` } },
    };
    const logoExtension = (dataUrl) => String(dataUrl || "").includes("image/jpeg") ? "jpeg" : "png";
    const addSheetLogo = (worksheet, dataUrl, position) => {
      if (!dataUrl) return;
      const imageId = workbook.addImage({ base64: dataUrl, extension: logoExtension(dataUrl) });
      const columnIndex = position === "right" ? Math.max(header.length - 1, 1) : 0;
      worksheet.addImage(imageId, {
        tl: { col: columnIndex, row: 0.5 },
        ext: { width: 120, height: 120 },
        editAs: "oneCell",
      });
    };
    const sheetCellText = (value, columnIndex) => {
      if (value === null || value === undefined) return "";
      if (columnIndex >= 3 && typeof value === "number" && Number.isFinite(value)) {
        return excelMoneyText.format(value);
      }
      return String(value);
    };
    const usedSheetNames = new Set();
    const sheetName = (value) => {
      const base = String(value || "Class")
        .replace(/[\[\]\:\*\?\/\\]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 31) || "Class";
      let name = base;
      let suffix = 2;
      while (usedSheetNames.has(name)) {
        const label = ` ${suffix}`;
        name = `${base.slice(0, 31 - label.length)}${label}`;
        suffix += 1;
      }
      usedSheetNames.add(name);
      return name;
    };
    const classGroups = [];
    const groupedStudentIds = new Set();
    [...classes]
      .sort((a, b) => {
        const orderDiff = classOrderValue(a) - classOrderValue(b);
        if (orderDiff !== 0) return orderDiff;
        return String(a.name || classDisplayId(a)).localeCompare(String(b.name || classDisplayId(b)), undefined, { numeric: true, sensitivity: "base" });
      })
      .forEach((classItem) => {
        const classRows = rows.filter((row) => sameClassByIdOrName(row.student.classId, classItem.id, classes));
        if (!classRows.length) return;
        classRows.forEach((row) => groupedStudentIds.add(row.student.id));
        classGroups.push({
          label: classItem.name || classDisplayId(classItem),
          rows: classRows,
        });
      });
    const ungroupedRows = rows.filter((row) => !groupedStudentIds.has(row.student.id));
    if (ungroupedRows.length) {
      classGroups.push({ label: "Unassigned", rows: ungroupedRows });
    }
    if (!classGroups.length) {
      classGroups.push({ label: "Students", rows: [] });
    }
    classGroups.forEach((group) => {
      const body = group.rows.map((row, index) => [
        index + 1,
        row.student.fullName || "",
        row.student.phone || "",
        ...(singleFeeDownloadView
          ? displayFeeNames.flatMap((feeName, feeIndex) => (downloadMode === "debt" ? [row.feeNameExpectedAmounts[feeIndex], row.feeNameAmounts[feeIndex], row.feeNameFullDebtAmounts[feeIndex]] : [row.feeNameExpectedAmounts[feeIndex], row.feeNameAmounts[feeIndex]]))
          : downloadMode === "debt" ? row.feeNameFullDebtAmounts : row.feeNameAmounts),
        ...(singleFeeDownloadView ? [row.expectedTerm, row.paidTerm, row.debtTerm] : [downloadMode === "debt" ? row.totalPaidBasedDebt : row.totalPaid]),
      ]);
      const classFeeNameTotals = displayFeeNames.map((feeName, feeIndex) => (
        group.rows.reduce((sum, row) => sum + Number((downloadMode === "debt" ? row.feeNameFullDebtAmounts : row.feeNameAmounts)[feeIndex] || 0), 0)
      ));
      const classFeeNameExpectedTotals = displayFeeNames.map((feeName, feeIndex) => (
        group.rows.reduce((sum, row) => sum + Number(row.feeNameExpectedAmounts[feeIndex] || 0), 0)
      ));
      const classExpectedTermTotal = group.rows.reduce((sum, row) => sum + Number(row.expectedTerm || 0), 0);
      const classPaidTermTotal = group.rows.reduce((sum, row) => sum + Number(row.paidTerm || 0), 0);
      const classDebtTermTotal = group.rows.reduce((sum, row) => sum + Number(row.debtTerm || 0), 0);
      const classTotalFullDebt = group.rows.reduce((sum, row) => sum + Number(row.totalFullDebt || 0), 0);
      const classTotalPaidBasedDebt = group.rows.reduce((sum, row) => sum + Number(row.totalPaidBasedDebt || 0), 0);
      const totals = singleFeeDownloadView
        ? ["", "Total", "", ...displayFeeNames.flatMap((feeName, feeIndex) => (downloadMode === "debt" ? [classFeeNameExpectedTotals[feeIndex], group.rows.reduce((sum, row) => sum + Number(row.feeNameAmounts[feeIndex] || 0), 0), classFeeNameTotals[feeIndex]] : [classFeeNameExpectedTotals[feeIndex], classFeeNameTotals[feeIndex]])), classExpectedTermTotal, classPaidTermTotal, classDebtTermTotal]
        : ["", "Total", "", ...classFeeNameTotals, downloadMode === "debt" ? classTotalPaidBasedDebt : classPaidTermTotal];
      const sheetRows = [header, ...body, totals];
      const firstStudent = group.rows[0]?.student;
      const sheetHeaderContext = {
        schoolName: currentSchool?.name || "School",
        schoolRegion: currentSchool?.region || "",
        schoolDistrict: currentSchool?.district || "",
        schoolAddress: currentSchool?.address || "",
        schoolEmail: currentSchool?.email || "",
        schoolPhone: currentSchool?.phone || "",
        name: firstStudent?.fullName || "",
        className: group.label,
        stream: firstStudent?.stream || "",
        studentPhone: firstStudent?.phone || currentSchool?.phone || "",
        termLabel: downloadsCurrentTermLabel(),
        reportLabel: downloadMode === "debt" ? "Debt" : "Payments",
        studentsCount: group.rows.length,
        classesCount: classes.length,
        feeLabel: downloadFeeNameFilter ? displayFeeNames[0]?.name || "Fee" : "All fees",
        expected: classExpectedTermTotal,
        paid: classPaidTermTotal,
        balance: downloadMode === "debt" ? (singleFeeDownloadView ? classTotalFullDebt : classTotalPaidBasedDebt) : classDebtTermTotal,
        status: (downloadMode === "debt" ? (singleFeeDownloadView ? classTotalFullDebt : classTotalPaidBasedDebt) : classDebtTermTotal) > 0 ? "Has debt" : "Cleared",
        dateLabel: new Date().toLocaleDateString("en-GB"),
      };
      const worksheet = workbook.addWorksheet(sheetName(group.label), {
        views: [{ state: "frozen", ySplit: 6 }],
      });
      addSheetLogo(worksheet, excelLayout.leftLogoDataUrl, "left");
      addSheetLogo(worksheet, excelLayout.rightLogoDataUrl, "right");
      const columnCount = header.length;
      Array.from({ length: 5 }, (_, index) => excelLayout.headerRows[index] || "").forEach((headerText, index) => {
        const rowNumber = index + 1;
        worksheet.mergeCells(rowNumber, 1, rowNumber, columnCount);
        const cell = worksheet.getCell(rowNumber, 1);
        cell.value = excelHeaderText(headerText, sheetHeaderContext);
        cell.font = {
          name: excelLayout.headerFontFamily,
          size: excelLayout.headerFontSize,
          bold: excelLayout.headerBold,
          italic: excelLayout.headerItalic,
          underline: excelLayout.headerUnderline,
        };
        cell.alignment = { horizontal: excelLayout.headerAlign, vertical: "middle", wrapText: true };
        worksheet.getRow(rowNumber).height = 30;
      });
      sheetRows.forEach((row, rowIndex) => {
        const excelRowNumber = rowIndex + 6;
        row.forEach((value, columnIndex) => {
          const cell = worksheet.getCell(excelRowNumber, columnIndex + 1);
          cell.value = value;
          const isHeaderRow = rowIndex === 0;
          const isTotalRow = rowIndex === sheetRows.length - 1;
          const isMoneyColumn = columnIndex >= 3 && typeof value === "number" && Number.isFinite(value);
          cell.font = {
            name: excelLayout.tableFontFamily,
            size: excelLayout.tableFontSize,
            bold: Boolean(excelLayout.tableBold || (isHeaderRow && excelLayout.headerBold) || (isTotalRow && excelLayout.totalBold)),
            italic: Boolean(excelLayout.tableItalic),
          };
          cell.border = tableBorder;
          cell.alignment = { vertical: "middle", horizontal: isMoneyColumn ? "right" : "left" };
          if (isHeaderRow) {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${excelColor(excelLayout.headerFillColor, "EEF8F7")}` } };
            cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
          }
          if (isMoneyColumn) {
            cell.numFmt = excelLayout.moneyFormat;
          }
        });
      });
      worksheet.columns = header.map((item, index) => {
        const maxLength = sheetRows.reduce((max, row) => {
          const text = sheetCellText(row[index], index);
          return Math.max(max, text.length);
        }, sheetCellText(item, index).length);
        const minWidth = index === 0 ? 6 : index === 1 ? 18 : index === 2 ? 14 : 13;
        return { width: Math.max(maxLength + 2, minWidth) };
      });
    });
    const schoolName = normalizeCsvKey(currentSchool?.name || "school").replace(/[^a-z0-9]+/g, "-") || "school";
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${schoolName}-${year}-${downloadMode === "debt" ? "debt" : "payments"}-summary.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <Panel
      title={(
        <span className="downloads-title-row">
          <span>{downloadMode === "debt" ? "Debit" : "Payments"} - {year}</span>
          <span className="downloads-mode-buttons">
            <button type="button" className={`action-button compact-button ${downloadMode === "payments" ? "filter-active-button" : "secondary-button"}`} onClick={() => setDownloadMode("payments")}>Payments</button>
            <button type="button" className={`action-button compact-button ${downloadMode === "debt" ? "filter-active-button" : "secondary-button"}`} onClick={() => setDownloadMode("debt")}>Debt</button>
          </span>
        </span>
      )}
      className="downloads-panel"
    >
      <div className="downloads-actions">
        <div className="fee-filter-buttons downloads-fee-filter-buttons">
          <button type="button" className={`action-button compact-button ${downloadFeeNameFilter ? "secondary-button" : "filter-active-button"}`} onClick={() => setDownloadFeeNameFilter("")}>All fees</button>
          {visibleFeeNames.map((feeName) => (
            <button
              type="button"
              className={`action-button compact-button ${downloadFeeNameFilter === feeName.id ? "filter-active-button" : "secondary-button"}`}
              onClick={() => setDownloadFeeNameFilter(feeName.id)}
              key={feeName.id}
            >
              {feeName.name || "Fee"}
            </button>
          ))}
        </div>
        <div className="downloads-action-buttons">
          <div className="search downloads-search">
            <Search size={16} />
            <input placeholder="Search student, phone, class" value={downloadSearch} onChange={(event) => setDownloadSearch(event.target.value)} />
          </div>
          {isSuper && (
            <button className="button-link" type="button" onClick={openExcelLayout} disabled={!schoolId}>
              <Pencil size={17} /> Excel layout
            </button>
          )}
          <button className="button-link downloads-excel-button" type="button" onClick={downloadPaymentsMatrix} disabled={!schoolId || rows.length === 0}>
            <Download size={17} /> Download Excel
          </button>
        </div>
      </div>
      {!schoolId ? (
        <p className="empty-inline">Select school first.</p>
      ) : downloadsLoading && visibleFeeNames.length === 0 ? (
        <div className="loading-state-box">
          <Loader />
          <span>Loading fee collection matrix...</span>
        </div>
      ) : visibleFeeNames.length === 0 ? (
        <p className="empty-inline">No fee names found for this year.</p>
      ) : (
        <div className="downloads-table-wrap">
          <table className="downloads-table downloads-student-table">
            <thead>
              <tr>
                <th>S/N</th>
                <th>Student name</th>
                <th>Phone</th>
                {singleFeeDownloadView
                  ? displayFeeNames.flatMap((feeName) => [
                    <th key={`${feeName.id}-expected`}>{feeName.name || "Fee"} Expected</th>,
                    <th key={`${feeName.id}-paid`}>{feeName.name || "Fee"} Paid</th>,
                    ...(downloadMode === "debt" ? [<th key={`${feeName.id}-debt`}>{feeName.name || "Fee"} Debt</th>] : []),
                  ])
                  : displayFeeNames.map((feeName) => <th key={feeName.id}>{feeName.name || "Fee"} {downloadMode === "debt" ? "Debt" : "Paid"}</th>)}
                {singleFeeDownloadView ? (
                  <>
                    <th>Expected this term</th>
                    <th>Paid this term</th>
                    <th>Debt this term</th>
                  </>
                ) : (
                  <th>{downloadMode === "debt" ? "Total Debt" : "Total Paid"}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={tableColumnCount} className="empty">No students found.</td></tr>
              ) : rows.map((row, index) => (
                <tr key={row.student.id}>
                  <td>{index + 1}</td>
                  <td>{row.student.fullName || "-"}</td>
                  <td>{row.student.phone || "-"}</td>
                  {singleFeeDownloadView ? displayFeeNames.flatMap((feeName, feeIndex) => [
                    <td key={`${feeName.id}-expected`} className="money-cell">{row.feeNameExpectedAmounts[feeIndex] > 0 ? money.format(row.feeNameExpectedAmounts[feeIndex]) : "-"}</td>,
                    <td key={`${feeName.id}-paid`} className="money-cell">{row.feeNameAmounts[feeIndex] > 0 ? money.format(row.feeNameAmounts[feeIndex]) : "-"}</td>,
                    ...(downloadMode === "debt" ? [<td key={`${feeName.id}-debt`} className="money-cell">{row.feeNameFullDebtAmounts[feeIndex] > 0 ? money.format(row.feeNameFullDebtAmounts[feeIndex]) : "-"}</td>] : []),
                  ]) : displayFeeNames.map((feeName, feeIndex) => (
                    <td key={feeName.id} className="money-cell">{(downloadMode === "debt" ? row.feeNameFullDebtAmounts[feeIndex] : row.feeNameAmounts[feeIndex]) > 0 ? money.format((downloadMode === "debt" ? row.feeNameFullDebtAmounts[feeIndex] : row.feeNameAmounts[feeIndex])) : "-"}</td>
                  ))}
                  {singleFeeDownloadView ? (
                    <>
                      <td className="money-cell total-cell">{money.format(row.expectedTerm)}</td>
                      <td className="money-cell total-cell">{money.format(row.paidTerm)}</td>
                      <td className="money-cell total-cell">{money.format(row.debtTerm)}</td>
                    </>
                  ) : (
                    <td className="money-cell total-cell">{money.format(downloadMode === "debt" ? row.totalPaidBasedDebt : row.totalPaid)}</td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td />
                <td>Total</td>
                <td />
                {singleFeeDownloadView ? displayFeeNames.flatMap((feeName) => [
                  <td key={`${feeName.id}-expected`} className="money-cell total-cell">{money.format(feeNameExpectedTotals[feeName.id] || 0)}</td>,
                  <td key={`${feeName.id}-paid`} className="money-cell total-cell">{money.format(feeNamePaidTotals[feeName.id] || 0)}</td>,
                  ...(downloadMode === "debt" ? [<td key={`${feeName.id}-debt`} className="money-cell total-cell">{money.format(feeNameTotals[feeName.id] || 0)}</td>] : []),
                ]) : displayFeeNames.map((feeName) => (
                  <td key={feeName.id} className="money-cell total-cell">{money.format(feeNameTotals[feeName.id] || 0)}</td>
                ))}
                {singleFeeDownloadView ? (
                  <>
                    <td className="money-cell total-cell">{money.format(expectedTermGrandTotal)}</td>
                    <td className="money-cell total-cell">{money.format(paidTermGrandTotal)}</td>
                    <td className="money-cell total-cell">{money.format(debtTermGrandTotal)}</td>
                  </>
                ) : (
                  <td className="money-cell total-cell">{money.format(downloadMode === "debt" ? totalPaidBasedDebtGrandTotal : paidTermGrandTotal)}</td>
                )}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <ExcelLayoutModal
        open={excelLayoutOpen}
        initialLayout={savedExcelLayout}
        schoolId={schoolId}
        year={year}
        savedExcelLayout={savedExcelLayout}
        profile={profile}
        previewContext={excelPreviewContext}
        onClose={() => setExcelLayoutOpen(false)}
      />
    </Panel>
  );
}

function EditPaymentModal({ payment, studentName, maxAmount, onSave, onClose }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!payment) {
      setDraft(null);
      setError("");
      return;
    }
    setDraft({
      ...payment,
      amount: Number(payment.amount || 0),
      paidDate: dateInputValue(payment.paidAt) || todayDate(),
    });
    setError("");
  }, [payment]);

  if (!payment || !draft) return null;

  async function handleSubmit(event) {
    event.preventDefault();
    const amount = Number(draft.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter a valid payment amount.");
      return;
    }
    if (amount > maxAmount) {
      setError(`Amount must not exceed ${money.format(maxAmount)} for this fee.`);
      return;
    }
    setSaving(true);
    try {
      await onSave(draft, amount);
    } catch (err) {
      setError(err?.message || "Failed to update payment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Edit payment - ${studentName}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form-grid">
        <label>
          Amount
          <input required type="number" min="1" max={maxAmount} value={draft.amount} onChange={(event) => {
            setError("");
            setDraft({ ...draft, amount: event.target.value });
          }} />
        </label>
        <label>
          Paid date
          <input required type="date" value={draft.paidDate} onChange={(event) => setDraft({ ...draft, paidDate: event.target.value })} />
        </label>
        {error && <p className="error full-span">{error}</p>}
        <button className="primary full-span" disabled={saving}>{saving ? <Loader small /> : <Pencil size={17} />} Save changes</button>
      </form>
    </Modal>
  );
}

function Payments({ schoolId, year, profile, dateFilter, onDateFilterChange }) {
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const paymentsFetching = studentsLoading || classesLoading || feeTypesLoading || paymentsLoading;
  const [editingPayment, setEditingPayment] = useState(null);
  const [deletingPayment, setDeletingPayment] = useState(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [paymentSearch, setPaymentSearch] = useState("");
  const deferredSearch = useDeferredValue(paymentSearch);
  const canDeletePayments = ["super_admin", "school_admin", "accountant"].includes(profile.role);

  const { indexes, studentById, indexedPayments } = useMemo(() => {
    const indexes = buildSchoolFeeIndexes(classes, feeTypes, payments);
    const studentById = new Map();
    const activeIds = new Set();
    students.forEach((student) => {
      studentById.set(student.id, student);
      if (isActiveStudent(student)) activeIds.add(student.id);
    });
    const list = [];
    for (let i = payments.length - 1; i >= 0; i -= 1) {
      const payment = payments[i];
      if (!activeIds.has(payment.studentId)) continue;
      const studentName = studentById.get(payment.studentId)?.fullName || payment.studentName || "-";
      const feeName = indexes.feeTypeById.get(payment.feeTypeId)?.name || payment.feeTypeName || "-";
      const paidDateStr = dateInputValue(payment.paidAt) || "";
      const createdDateStr = dateInputValue(payment.createdAt) || "";
      const searchText = [
        studentName,
        feeName,
        payment.stream || "",
        payment.method || "",
        Number(payment.amount || 0),
        money.format(Number(payment.amount || 0)),
        paidDateStr,
        createdDateStr,
        ...dateSearchTokens(payment.paidAt),
        ...dateSearchTokens(payment.createdAt),
      ].join(" ").toLowerCase();
      list.push({
        payment,
        id: payment.id,
        studentName,
        feeName,
        paidDateStr,
        createdDateStr,
        paidDisplay: payment.paidAt?.toDate?.().toLocaleDateString() || "-",
        createdDisplay: payment.createdAt?.toDate?.().toLocaleString() || "-",
        searchText,
      });
    }
    return { indexes, studentById, indexedPayments: list };
  }, [classes, feeTypes, payments, students]);

  const filteredPayments = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return indexedPayments.filter((item) => {
      if (dateFilter?.filterBy) {
        const filterDate = dateFilter.filterBy === "paidAt" ? item.paidDateStr : item.createdDateStr;
        if (!filterDate) {
          if (dateFilter?.from || dateFilter?.to) return false;
        } else if ((dateFilter?.from && filterDate < dateFilter.from) || (dateFilter?.to && filterDate > dateFilter.to)) {
          return false;
        }
      }
      return !q || item.searchText.includes(q);
    });
  }, [indexedPayments, dateFilter, deferredSearch]);

  const editingPaymentMaxAmount = useMemo(() => {
    if (!editingPayment) return Number.MAX_SAFE_INTEGER;
    const student = studentById.get(editingPayment.studentId);
    const studentFees = student ? getStudentFeeTypesIndexed(indexes, student) : [];
    const fee = studentFees.find((item) => item.id === editingPayment.feeTypeId) || indexes.feeTypeById.get(editingPayment.feeTypeId);
    if (!fee) return Number.MAX_SAFE_INTEGER;
    const totalPaid = indexes.paidByStudentFeeKey.get(`${editingPayment.studentId}|${editingPayment.feeTypeId}`) || 0;
    const paidByOtherPayments = Math.max(totalPaid - Number(editingPayment.amount || 0), 0);
    return Math.max(Number(fee.amount || 0) - paidByOtherPayments, 0);
  }, [editingPayment, indexes, studentById]);

  async function savePaymentEdit(draft, amount) {
    await updateDoc(doc(db, "payments", draft.id), {
      amount,
      method: "Bank",
      paidAt: Timestamp.fromDate(new Date(`${draft.paidDate}T12:00:00`)),
      updatedAt: serverTimestamp(),
      updatedBy: profile.uid,
    });
    recordActivity({
      action: "payments.updated",
      actor: profile,
      schoolId,
      entity: "payments",
      entityId: draft.id,
      details: {
        studentId: draft.studentId,
        studentName: studentById.get(draft.studentId)?.fullName || draft.studentName || "",
        feeTypeId: draft.feeTypeId,
        feeTypeName: indexes.feeTypeById.get(draft.feeTypeId)?.name || draft.feeTypeName || "",
        amount,
        paidDate: draft.paidDate,
        year: Number(year),
      },
    });
    setEditingPayment(null);
  }

  async function confirmDeletePayment() {
    if (!deletingPayment) return;
    setDeletingBusy(true);
    try {
      await deleteDoc(doc(db, "payments", deletingPayment.id));
      recordActivity({
        action: "payments.deleted",
        actor: profile,
        schoolId,
        entity: "payments",
        entityId: deletingPayment.id,
        details: {
          studentId: deletingPayment.studentId,
          studentName: studentById.get(deletingPayment.studentId)?.fullName || deletingPayment.studentName || "",
          feeTypeId: deletingPayment.feeTypeId,
          feeTypeName: indexes.feeTypeById.get(deletingPayment.feeTypeId)?.name || deletingPayment.feeTypeName || "",
          amount: deletingPayment.amount,
          year: Number(year),
        },
      });
      setDeletingPayment(null);
    } finally {
      setDeletingBusy(false);
    }
  }

  const getPaymentSortValue = useMemo(() => (item, colIndex) => {
    if (colIndex === 0) return item.studentName;
    if (colIndex === 1) return item.feeName;
    if (colIndex === 2) return item.payment.stream || "A";
    if (colIndex === 3) return Number(item.payment.amount || 0);
    if (colIndex === 4) return item.payment.method || "";
    if (colIndex === 5) return item.paidDateStr;
    if (colIndex === 6) return item.createdDateStr;
    return "";
  }, []);

  const renderPaymentRow = (item) => [
    item.studentName,
    item.feeName,
    item.payment.stream || "A",
    <span className="money-cell">{money.format(item.payment.amount)}</span>,
    item.payment.method,
    item.paidDisplay,
    item.createdDisplay,
    <div className="table-actions">
      <button className="icon-button" onClick={() => setEditingPayment(item.payment)} title="Edit payment"><Pencil size={17} /></button>
      {canDeletePayments && <button className="icon-button danger-button" onClick={() => setDeletingPayment(item.payment)} title="Delete payment"><Trash2 size={17} /></button>}
    </div>,
  ];

  return (
    <section>
      <EditPaymentModal
        payment={editingPayment}
        studentName={editingPayment ? (studentById.get(editingPayment.studentId)?.fullName || editingPayment.studentName || "-") : "-"}
        maxAmount={editingPaymentMaxAmount}
        onSave={savePaymentEdit}
        onClose={() => setEditingPayment(null)}
      />
      {deletingPayment && (
        <Modal title="Delete payment" onClose={() => !deletingBusy && setDeletingPayment(null)}>
          <div className="form-stack">
            <p className="notice">
              Are you sure you want to delete the payment of <strong>{money.format(deletingPayment.amount || 0)}</strong> for{" "}
              <strong>{studentById.get(deletingPayment.studentId)?.fullName || deletingPayment.studentName || "this student"}</strong>? This action cannot be undone.
            </p>
            <div className="modal-actions">
              <button type="button" className="action-button secondary-button" onClick={() => setDeletingPayment(null)} disabled={deletingBusy}>Cancel</button>
              <button type="button" className="action-button danger-button" onClick={confirmDeletePayment} disabled={deletingBusy}>
                {deletingBusy ? <Loader small /> : <Trash2 size={16} />} Delete payment
              </button>
            </div>
          </div>
        </Modal>
      )}
      <div className="payments-filter-bar">
        <div className="date-filter-stack" aria-label="Filter recent payments by date">
          <label>
            Filter by
            <select
              value={dateFilter?.filterBy || ""}
              onChange={(event) => onDateFilterChange?.({
                ...dateFilter,
                filterBy: event.target.value,
              })}
            >
              <option value="">All dates</option>
              <option value="paidAt">Paid date</option>
              <option value="createdAt">Recorded date</option>
            </select>
          </label>
          <label>
            From
            <input
              type="date"
              value={dateFilter?.from || ""}
              disabled={!dateFilter?.filterBy}
              onChange={(event) => onDateFilterChange?.({ ...dateFilter, from: event.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={dateFilter?.to || ""}
              disabled={!dateFilter?.filterBy}
              onChange={(event) => onDateFilterChange?.({ ...dateFilter, to: event.target.value })}
            />
          </label>
          {dateFilter?.filterBy && (
            <button
              className="action-button secondary-button"
              type="button"
              onClick={() => onDateFilterChange?.({ ...dateFilter, from: todayDate(), to: todayDate() })}
            >
              Today
            </button>
          )}
          {dateFilter?.filterBy && (
            <button
              className="action-button secondary-button"
              type="button"
              onClick={() => onDateFilterChange?.({ filterBy: "", from: todayDate(), to: todayDate() })}
            >
              Clear
            </button>
          )}
        </div>
        <div className="search panel-search">
          <Search size={16} />
          <input
            placeholder="Search student, fee, date, amount"
            value={paymentSearch}
            onChange={(event) => setPaymentSearch(event.target.value)}
          />
        </div>
      </div>
      <Panel title={`Recorded payments (${filteredPayments.length})`}>
        <DataTable
          columns={["Student", "Fee", "Stream", "Amount", "Method", "Paid Date", "Recorded Date", "Actions"]}
          items={filteredPayments}
          getSortValue={getPaymentSortValue}
          renderRow={renderPaymentRow}
          loading={paymentsFetching}
          loadingText="Loading payments..."
        />
      </Panel>
    </section>
  );
}

const payrollStatusLabels = {
  pending: "Pending",
  paid: "Paid",
};

const salarySetupTypes = {
  allowance: "Allowance",
  deduction: "Deduction",
};

const loanStatusLabels = {
  active: "Active",
  closed: "Closed",
};

function blankPayrollForm() {
  const now = new Date();
  return {
    employeeId: "",
    staffName: "",
    role: "",
    month: monthOptions[now.getMonth()],
    basicSalary: "",
    allowances: "",
    deductions: "",
    status: "pending",
    paidDate: todayDate(),
    notes: "",
  };
}

function payrollGross(record) {
  return Number(record?.basicSalary || 0) + Number(record?.allowances || 0);
}

function payrollRawNet(record) {
  return payrollGross(record) - Number(record?.deductions || 0);
}

function payrollNet(record) {
  return Math.max(payrollRawNet(record), 0);
}

function blankEmployeeForm() {
  return {
    firstName: "",
    secondName: "",
    lastName: "",
    fullName: "",
    sex: "",
    birthDate: "",
    staffId: "",
    employeeNo: "",
    role: "",
    department: "",
    hireDate: "",
    employmentType: "Permanent",
    employmentEndDate: "",
    phone: "",
    bankName: "",
    bankFullName: "",
    bankAccount: "",
    tin: "",
    basicSalary: "",
    status: "active",
  };
}

function normalizeSingleName(value) {
  const compact = String(value || "").replace(/\s+/g, "");
  if (!compact) return "";
  return compact.charAt(0).toUpperCase() + compact.slice(1).toLowerCase();
}

function hasWhitespace(value) {
  return /\s/.test(String(value || ""));
}

function digitsOnly(value, maxLength) {
  return String(value || "").replace(/\D/g, "").slice(0, maxLength);
}

function formatTin(value) {
  const digits = digitsOnly(value, 9);
  return [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 9)].filter(Boolean).join("-");
}

function formatPayrollPhone(value) {
  const digits = digitsOnly(value, 12);
  if (digits.length <= 10) {
    return [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7, 10)].filter(Boolean).join("-");
  }
  return digits;
}

function parsePayrollMoney(value) {
  const cleaned = String(value || "").replace(/,/g, "");
  const [whole = "", decimal = ""] = cleaned.split(".");
  const wholeDigits = whole.replace(/\D/g, "");
  const decimalDigits = decimal.replace(/\D/g, "").slice(0, 2);
  const numericText = `${wholeDigits || "0"}.${decimalDigits.padEnd(2, "0")}`;
  return Number(numericText);
}

function formatPayrollMoneyInput(value) {
  const cleaned = String(value || "").replace(/,/g, "");
  const hadDecimal = cleaned.includes(".");
  const [whole = "", decimal = ""] = cleaned.split(".");
  const wholeDigits = whole.replace(/\D/g, "");
  const decimalDigits = decimal.replace(/\D/g, "").slice(0, 2);
  const grouped = wholeDigits ? Number(wholeDigits).toLocaleString("en-US") : "";
  if (hadDecimal) return `${grouped || "0"}.${decimalDigits}`;
  return grouped;
}

function formatPayrollMoneyFinal(value) {
  const amount = parsePayrollMoney(value);
  return amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function blankSetupForm() {
  return {
    name: "",
    itemType: "allowance",
    calculation: "fixed",
    calcBase: "basic",
    amount: "",
    required: false,
  };
}

function blankBankForm() {
  return {
    name: "",
    acronym: "",
    itemType: "bank",
  };
}

function blankContributionForm() {
  return {
    name: "",
    acronym: "",
    contributionKind: "mandatory",
    calculation: "percent",
    calcBase: "basic",
    amount: "",
  };
}

function blankEmployeeContributionForm(employeeId = "") {
  return {
    employeeId,
    sourceContributionId: "manual",
    name: "",
    acronym: "",
    description: "",
    calculation: "fixed",
    calcBase: "basic",
    rate: "",
    amount: "",
  };
}

function blankLoanForm() {
  return {
    employeeId: "",
    lender: "",
    principal: "",
    monthlyDeduction: "",
    paidAmount: "",
    startDate: todayDate(),
    status: "active",
    notes: "",
  };
}

function employeeName(employees, employeeId, fallback = "-") {
  return employees.find((employee) => employee.id === employeeId)?.fullName || fallback;
}

function payrollMonthIndex(month) {
  const index = monthOptions.indexOf(month);
  return index === -1 ? 99 : index;
}

function Payroll({ view, schoolId, year, profile, currentSchool, availableYears = [], schools = [], onNavigate }) {
  const { items: payrolls, loading: payrollLoading, error: payrollError } = useScoped("payrolls", schoolId, year, "month");
  const { items: employees, loading: employeesLoading, error: employeesError } = useCollection("payrollEmployees", [["schoolId", "==", schoolId || "__none__"]], "fullName", Boolean(schoolId));
  const { items: allSchoolSettings, loading: setupLoading, error: setupError } = useCollection("payrollSettings", [["schoolId", "==", schoolId || "__none__"]], "name", Boolean(schoolId));
  const { items: allEmployeeContributions, loading: employeeContributionsLoading, error: employeeContributionsError } = useCollection("payrollContributions", [["schoolId", "==", schoolId || "__none__"]], "name", Boolean(schoolId));
  const { items: allSchoolLoans, loading: loansLoading, error: loansError } = useCollection("payrollLoans", [["schoolId", "==", schoolId || "__none__"]], "lender", Boolean(schoolId));
  const payrollDataLoading = payrollLoading || employeesLoading || setupLoading || employeeContributionsLoading || loansLoading;

  const nextAcademicYear = Number(year) + 1;
  const nextYearIsAvailable = availableYears.includes(nextAcademicYear);
  const transferTargetSchools = useMemo(() => schools.filter((item) => item.id !== schoolId), [schools, schoolId]);

  const setupItems = useMemo(
    () => allSchoolSettings.filter((item) => Number(item.year) === Number(year)),
    [allSchoolSettings, year],
  );
  const nextYearSettings = useMemo(
    () => allSchoolSettings.filter((item) => Number(item.year) === nextAcademicYear),
    [allSchoolSettings, nextAcademicYear],
  );
  const previousYearSettings = useMemo(
    () => allSchoolSettings.filter((item) => Number(item.year) === Number(year) - 1),
    [allSchoolSettings, year],
  );
  const employeeContributions = useMemo(
    () => allEmployeeContributions.filter((item) => Number(item.year) === Number(year)),
    [allEmployeeContributions, year],
  );
  const previousYearEmployeeContributions = useMemo(
    () => allEmployeeContributions.filter((item) => Number(item.year) === Number(year) - 1),
    [allEmployeeContributions, year],
  );
  const loans = useMemo(
    () => allSchoolLoans.filter((item) => Number(item.year) === Number(year)),
    [allSchoolLoans, year],
  );
  const previousYearActiveLoans = useMemo(
    () => allSchoolLoans.filter((item) => Number(item.year) === Number(year) - 1 && item.status !== "closed" && Number(item.principal || 0) > Number(item.paidAmount || 0)),
    [allSchoolLoans, year],
  );

  const [form, setForm] = useState(blankPayrollForm());
  const [showManualPayrollModal, setShowManualPayrollModal] = useState(false);
  const [editingPayroll, setEditingPayroll] = useState(null);
  const [viewingPayroll, setViewingPayroll] = useState(null);
  const [generatePayrollDraft, setGeneratePayrollDraft] = useState(null);
  const [employeeForm, setEmployeeForm] = useState(blankEmployeeForm());
  const [showEmployeeForm, setShowEmployeeForm] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [setupForm, setSetupForm] = useState(blankSetupForm());
  const [editingSetup, setEditingSetup] = useState(null);
  const [bankForm, setBankForm] = useState(blankBankForm());
  const [editingBank, setEditingBank] = useState(null);
  const [contributionForm, setContributionForm] = useState(blankContributionForm());
  const [showContributionForm, setShowContributionForm] = useState(false);
  const [showSavedContributions, setShowSavedContributions] = useState(false);
  const [editingContribution, setEditingContribution] = useState(null);
  const [employeeContributionForm, setEmployeeContributionForm] = useState(blankEmployeeContributionForm());
  const [employeeContributionTarget, setEmployeeContributionTarget] = useState(null);
  const [managingContribEmployee, setManagingContribEmployee] = useState(null);
  const [editingDirectContrib, setEditingDirectContrib] = useState(null);
  const [loanForm, setLoanForm] = useState(blankLoanForm());
  const [editingLoan, setEditingLoan] = useState(null);
  const [loanPaymentTarget, setLoanPaymentTarget] = useState(null);
  const [loanPaymentAmount, setLoanPaymentAmount] = useState("");
  const [search, setSearch] = useState("");
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [employeeStatusFilter, setEmployeeStatusFilter] = useState("all");
  const [payrollStatusFilter, setPayrollStatusFilter] = useState("all");
  const [selectedPayrollKeys, setSelectedPayrollKeys] = useState([]);
  const [loanSearch, setLoanSearch] = useState("");
  const [loanStatusFilter, setLoanStatusFilter] = useState("all");
  const [contribSearch, setContribSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState(monthOptions[new Date().getMonth()]);
  const [downloadMonthFilter, setDownloadMonthFilter] = useState("all");
  const [selectedSlipId, setSelectedSlipId] = useState("");
  const [slipMonthFilter, setSlipMonthFilter] = useState(monthOptions[new Date().getMonth()]);
  const [slipPrintLayout, setSlipPrintLayout] = useState("single");
  const [formError, setFormError] = useState("");
  const [banner, setBanner] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [busyAction, setBusyAction] = useState(false);
  const [payrollTransferOpen, setPayrollTransferOpen] = useState(false);
  const [payrollTransferTargetId, setPayrollTransferTargetId] = useState("");

  useEffect(() => {
    if (!banner) return undefined;
    const timer = window.setTimeout(() => setBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [banner]);

  function notify(type, text) {
    setBanner({ type, text });
  }

  const canWritePayroll = ["super_admin", "school_admin", "accountant"].includes(profile.role);
  const isSuperAdmin = profile.role === "super_admin";
  const activeEmployees = employees.filter((employee) => employee.status !== "inactive");
  const inactiveEmployees = employees.filter((employee) => employee.status === "inactive");
  const activeLoans = loans.filter((loan) => loan.status !== "closed");
  const yearBanks = setupItems.filter((item) => item.itemType === "bank");
  const fallbackBanks = useMemo(() => {
    const map = new Map();
    allSchoolSettings.filter((item) => item.itemType === "bank").forEach((item) => {
      const key = String(item.acronym || item.bankCode || item.shortName || item.name || "").trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, item);
    });
    return [...map.values()];
  }, [allSchoolSettings]);
  const payrollBanks = yearBanks.length > 0 ? yearBanks : fallbackBanks;
  const salarySetupItems = setupItems.filter((item) => !["bank", "contribution", "print_layout"].includes(item.itemType));
  const savedContributionItems = setupItems.filter((item) => item.itemType === "contribution");
  const mandatoryContributionItems = savedContributionItems.filter((item) => item.contributionKind === "mandatory" || item.required);
  const savedPrintSetupDoc = useMemo(
    () => allSchoolSettings.find((item) => item.itemType === "print_layout" || item.id === `${schoolId}${PAYROLL_PRINT_SETTING_SUFFIX}`) || null,
    [allSchoolSettings, schoolId],
  );
  const printSetup = useMemo(
    () => normalizePayrollPrintSetup(savedPrintSetupDoc?.config || savedPrintSetupDoc || {}, currentSchool || {}),
    [savedPrintSetupDoc, currentSchool],
  );
  const slipTheme = useMemo(() => resolveThemeColors(printSetup.accentColor), [printSetup.accentColor]);
  const currentMonth = monthOptions[new Date().getMonth()];
  const selectedPayrollMonth = monthFilter || currentMonth;

  useEffect(() => {
    setSlipPrintLayout(printSetup.slipLayoutMode || "single");
  }, [schoolId, printSetup.slipLayoutMode]);

  useEffect(() => {
    setSelectedPayrollKeys([]);
  }, [selectedPayrollMonth, year]);

  function loanRemainingBalance(loan) {
    return Math.max(Number(loan.principal || 0) - Number(loan.paidAmount || 0), 0);
  }

  function employeeLoanItems(employeeId) {
    return activeLoans
      .filter((loan) => loan.employeeId === employeeId)
      .map((loan) => {
        const remaining = loanRemainingBalance(loan);
        const amount = Math.min(Number(loan.monthlyDeduction || 0), remaining);
        return {
          loanId: loan.id,
          lender: loan.lender || "Loan",
          amount,
          remainingBefore: remaining,
          remainingAfter: Math.max(remaining - amount, 0),
        };
      })
      .filter((item) => item.amount > 0);
  }

  function employeeLoanDeduction(employeeId) {
    return employeeLoanItems(employeeId).reduce((sum, item) => sum + Number(item.amount || 0), 0);
  }

  function setupBreakdownItems(type, basicSalary, grossSalary = basicSalary) {
    return setupItems
      .filter((item) => item.itemType === type && item.required)
      .map((item) => {
        const raw = Number(item.amount || 0);
        const calcBase = item.calcBase === "gross" ? Number(grossSalary || basicSalary || 0) : Number(basicSalary || 0);
        const computed = item.calculation === "percent" ? (calcBase * raw) / 100 : raw;
        return {
          id: item.id,
          name: item.name || type,
          calculation: item.calculation || "fixed",
          calcBase: item.calcBase || "basic",
          rate: raw,
          amount: Math.round(computed),
        };
      })
      .filter((item) => item.amount > 0);
  }

  function contributionAmountForEmployee(contribution, employee, grossSalaryOverride = null) {
    const amount = Number(contribution.amount ?? contribution.rate ?? 0);
    const basicSalary = Number(employee.basicSalary || 0);
    const grossSalary = grossSalaryOverride !== null
      ? Number(grossSalaryOverride)
      : basicSalary + setupBreakdownItems("allowance", basicSalary).reduce((sum, item) => sum + item.amount, 0);
    const baseSalary = contribution.calcBase === "gross" ? grossSalary : basicSalary;
    return Math.round(contribution.calculation === "percent" ? (baseSalary * amount) / 100 : amount);
  }

  function contributionValueLabel(item) {
    if (item.calculation === "percent") {
      return `${Number(item.amount || 0)}% of ${item.calcBase === "gross" ? "Gross" : "Basic"}`;
    }
    return money.format(item.amount || 0);
  }

  function contributionTypeLabel(item) {
    return item.contributionKind === "optional" ? "Optional" : "Mandatory";
  }

  function bankAcronym(bank) {
    return String(bank?.acronym || bank?.bankCode || bank?.shortName || bank?.bankShortName || bank?.bankName || bank?.name || "").trim().toUpperCase();
  }

  function contributionIdentities(item) {
    return [
      item.sourceContributionId && item.sourceContributionId !== "manual" ? item.sourceContributionId : "",
      item.id || "",
      item.acronym || "",
      item.name || "",
    ].map((value) => String(value).trim().toLowerCase()).filter(Boolean);
  }

  function employeeAssignedContributions(employee, grossSalaryOverride = null) {
    const basicSalary = Number(employee.basicSalary || 0);
    const grossSalary = grossSalaryOverride !== null
      ? Number(grossSalaryOverride)
      : basicSalary + setupBreakdownItems("allowance", basicSalary).reduce((sum, item) => sum + item.amount, 0);

    const directContributions = employeeContributions
      .filter((item) => item.employeeId === employee.id)
      .map((item) => {
        const linkedRule = item.sourceContributionId && item.sourceContributionId !== "manual"
          ? savedContributionItems.find((rule) => rule.id === item.sourceContributionId)
          : null;
        const isPercentLinked = (item.calculation === "percent" && Number(item.rate || 0) > 0) || linkedRule?.calculation === "percent";
        const computedAmount = isPercentLinked
          ? contributionAmountForEmployee(
            linkedRule || {
              calculation: "percent",
              calcBase: item.calcBase || "basic",
              amount: Number(item.rate || 0),
            },
            employee,
            grossSalary,
          )
          : Number(item.amount || 0);
        return {
          ...item,
          computedAmount,
          automatic: false,
        };
      });
    const automaticContributions = mandatoryContributionItems.map((item) => ({
      ...item,
      sourceContributionId: item.id,
      computedAmount: contributionAmountForEmployee(item, employee, grossSalary),
      automatic: true,
    }));
    return [...automaticContributions, ...directContributions];
  }

  function employeeContributionDeduction(employeeId) {
    const emp = employees.find((item) => item.id === employeeId);
    if (!emp) {
      return employeeContributions.filter((item) => item.employeeId === employeeId).reduce((sum, item) => sum + Number(item.amount || 0), 0);
    }
    return employeeAssignedContributions(emp).reduce((sum, item) => sum + Number(item.computedAmount || 0), 0);
  }

  function employeeContributionDisplay(employee) {
    const assignedContributions = employeeAssignedContributions(employee);
    const mandatoryTotal = assignedContributions.filter((item) => item.automatic).reduce((sum, item) => sum + item.computedAmount, 0);
    const directLabels = assignedContributions
      .filter((item) => !item.automatic)
      .map((item) => `${item.acronym || item.name}: ${money.format(item.computedAmount)}`);
    return [
      mandatoryTotal > 0 ? `Mandatory: ${money.format(mandatoryTotal)}` : "",
      ...directLabels,
    ].filter(Boolean).join(", ") || "-";
  }

  function payrollDraftForEmployee(employee, month) {
    const basicSalary = Number(employee.basicSalary || 0);
    const allowanceItems = setupBreakdownItems("allowance", basicSalary);
    const allowances = allowanceItems.reduce((sum, item) => sum + item.amount, 0);
    const grossSalary = basicSalary + allowances;
    const deductionItems = setupBreakdownItems("deduction", basicSalary, grossSalary);
    const contributionItems = employeeAssignedContributions(employee, grossSalary).map((item) => ({
      id: item.id || item.sourceContributionId || "",
      name: item.name || "Contribution",
      acronym: item.acronym || "",
      kind: item.automatic ? "mandatory" : "optional",
      amount: Number(item.computedAmount || 0),
    })).filter((item) => item.amount > 0);
    const loanItems = employeeLoanItems(employee.id);

    const deductions =
      deductionItems.reduce((sum, item) => sum + item.amount, 0)
      + contributionItems.reduce((sum, item) => sum + item.amount, 0)
      + loanItems.reduce((sum, item) => sum + item.amount, 0);

    return {
      employeeId: employee.id,
      staffName: employee.fullName || [employee.firstName, employee.secondName, employee.lastName].filter(Boolean).join(" "),
      employeeNo: employee.staffId || employee.employeeNo || "",
      tin: employee.tin || "",
      role: employee.role || "",
      department: employee.department || "",
      bankName: employee.bankName || "",
      bankAccount: employee.bankAccount || "",
      month,
      basicSalary,
      allowances,
      deductions,
      allowanceItems,
      deductionItems,
      contributionItems,
      loanItems,
      status: "pending",
      paidAt: null,
      paidDate: todayDate(),
      notes: "",
      generated: false,
    };
  }

  function reconcilePayrollBreakdown(record) {
    const targetAllowances = Number(record?.allowances || 0);
    const baseAllowances = Array.isArray(record?.allowanceItems)
      ? record.allowanceItems.map((item) => ({ ...item, amount: Number(item.amount || 0) })).filter((item) => item.amount > 0)
      : [];
    const baseAllowanceSum = baseAllowances.reduce((sum, item) => sum + item.amount, 0);
    let allowanceItems = baseAllowances;
    if (allowanceItems.length === 0 && targetAllowances > 0) {
      allowanceItems = [{ name: "Allowances", amount: targetAllowances }];
    } else if (targetAllowances > baseAllowanceSum) {
      allowanceItems = [...baseAllowances, { name: "Other / Adjusted Allowance", amount: targetAllowances - baseAllowanceSum }];
    } else if (targetAllowances < baseAllowanceSum) {
      allowanceItems = targetAllowances > 0 ? [{ name: "Adjusted Allowances", amount: targetAllowances }] : [];
    }

    const targetDeductions = Number(record?.deductions || 0);
    const baseDeductionItems = Array.isArray(record?.deductionItems)
      ? record.deductionItems.map((d) => ({ label: d.name || d.label || "Deduction", category: "deduction", amount: Number(d.amount || 0) })).filter((d) => d.amount > 0)
      : [];
    const baseContributionItems = Array.isArray(record?.contributionItems)
      ? record.contributionItems.map((c) => ({ label: `${c.acronym ? `${c.acronym} · ` : ""}${c.name || "Contribution"}`, category: "contribution", amount: Number(c.amount || 0) })).filter((c) => c.amount > 0)
      : [];
    const baseLoanItems = Array.isArray(record?.loanItems)
      ? record.loanItems.map((l) => ({ label: `Loan · ${l.lender || "Lender"}`, category: "loan", amount: Number(l.amount || 0), remainingAfter: l.remainingAfter })).filter((l) => l.amount > 0)
      : [];
    const combinedDeductions = [...baseDeductionItems, ...baseContributionItems, ...baseLoanItems];
    const combinedSum = combinedDeductions.reduce((sum, item) => sum + item.amount, 0);

    let deductionItems = combinedDeductions;
    if (deductionItems.length === 0 && targetDeductions > 0) {
      deductionItems = [{ label: "Total Deductions", category: "deduction", amount: targetDeductions }];
    } else if (targetDeductions > combinedSum) {
      deductionItems = [...combinedDeductions, { label: "Other / Adjusted Deduction", category: "deduction", amount: targetDeductions - combinedSum }];
    } else if (targetDeductions < combinedSum) {
      deductionItems = targetDeductions > 0 ? [{ label: "Adjusted Deductions", category: "deduction", amount: targetDeductions }] : [];
    }

    return { allowanceItems, deductionItems };
  }

  function payrollRowForEmployee(employee, month) {
    const savedRecord = payrolls.find((item) => item.employeeId === employee.id && item.month === month);
    return savedRecord ? { ...savedRecord, generated: true } : payrollDraftForEmployee(employee, month);
  }

  function paidDateValue(record) {
    return dateInputValue(record.paidAt) || record.paidDate || "";
  }

  function payrollDisplayStatus(record) {
    if (!record.generated) return "not_generated";
    if (record.status === "paid") return "paid";
    const paidDate = dateFromValue(record.paidAt) || dateFromValue(record.paidDate);
    if (paidDate && record.status !== "pending") {
      const today = new Date(`${todayDate()}T12:00:00`);
      return paidDate <= today ? "paid" : "pending";
    }
    if (record.status === "pending") return "pending";
    if (paidDate) {
      const today = new Date(`${todayDate()}T12:00:00`);
      return paidDate <= today ? "paid" : "pending";
    }
    return "pending";
  }

  function isPayrollLocked(record) {
    if (!record.generated) return false;
    const monthIndex = payrollMonthIndex(record.month);
    if (monthIndex === 99) return false;
    const now = new Date();
    const nowYear = now.getFullYear();
    const payrollYear = Number(record.year || year);
    const monthDistance = (nowYear - payrollYear) * 12 + now.getMonth() - monthIndex;
    return monthDistance > 1 || (monthDistance === 1 && now.getDate() > 15);
  }

  const payrollRecordRows = activeEmployees.map((employee) => payrollRowForEmployee(employee, selectedPayrollMonth));
  const manualPayrollsInMonth = payrolls.filter(
    (item) => item.month === selectedPayrollMonth && !activeEmployees.some((emp) => emp.id === item.employeeId),
  ).map((item) => ({ ...item, generated: true }));
  const allMonthPayrollRows = [...payrollRecordRows, ...manualPayrollsInMonth];

  const visiblePayrolls = allMonthPayrollRows.filter((item) => {
    const displayStatus = payrollDisplayStatus(item);
    if (payrollStatusFilter !== "all" && displayStatus !== payrollStatusFilter) return false;
    const queryText = [
      item.staffName,
      item.employeeNo,
      item.bankName,
      item.month,
      item.generated ? "generated" : "not generated",
      payrollStatusLabels[displayStatus] || displayStatus,
      item.notes,
      money.format(payrollNet(item)),
      formatDate(item.paidAt),
    ].join(" ").toLowerCase();
    return !search.trim() || queryText.includes(search.trim().toLowerCase());
  });

  const totalGross = visiblePayrolls.reduce((sum, item) => sum + Number(item.basicSalary || 0) + Number(item.allowances || 0), 0);
  const totalDeductions = visiblePayrolls.reduce((sum, item) => sum + Number(item.deductions || 0), 0);
  const totalNet = visiblePayrolls.reduce((sum, item) => sum + payrollNet(item), 0);
  const paidNet = visiblePayrolls.filter((item) => payrollDisplayStatus(item) === "paid").reduce((sum, item) => sum + payrollNet(item), 0);
  const pendingGeneratedInMonth = allMonthPayrollRows.filter((item) => item.generated && payrollDisplayStatus(item) === "pending");
  const ungeneratedCountInMonth = payrollRecordRows.filter((item) => !item.generated).length;

  const totalMandatoryContributions = activeEmployees.reduce((employeeSum, employee) => (
    employeeSum + mandatoryContributionItems.reduce((sum, item) => sum + contributionAmountForEmployee(item, employee), 0)
  ), 0);

  const bankDisbursements = Object.values(
    allMonthPayrollRows
      .filter((item) => item.generated)
      .reduce((acc, item) => {
        const emp = employees.find((e) => e.id === item.employeeId);
        const bank = (item.bankName || emp?.bankName || "UNASSIGNED").toUpperCase();
        if (!acc[bank]) acc[bank] = { bank, count: 0, net: 0, paidNet: 0 };
        acc[bank].count += 1;
        const net = payrollNet(item);
        acc[bank].net += net;
        if (payrollDisplayStatus(item) === "paid") acc[bank].paidNet += net;
        return acc;
      }, {}),
  ).sort((a, b) => b.net - a.net);

  function availableContributionsForEmployee(employee) {
    const assignedKeys = new Set(employeeAssignedContributions(employee).flatMap(contributionIdentities));
    return savedContributionItems.filter((item) => contributionIdentities(item).every((key) => !assignedKeys.has(key)));
  }

  function openEmployeeContribution(employee) {
    setFormError("");
    setEmployeeContributionTarget(employee);
    setEmployeeContributionForm(blankEmployeeContributionForm(employee.id));
  }

  function updateEmployeeContributionSource(value) {
    if (value === "manual") {
      setEmployeeContributionForm(blankEmployeeContributionForm(employeeContributionTarget?.id || ""));
      return;
    }
    const selected = savedContributionItems.find((item) => item.id === value);
    setEmployeeContributionForm({
      employeeId: employeeContributionTarget?.id || "",
      sourceContributionId: selected?.id || "manual",
      name: selected?.name || "",
      acronym: selected?.acronym || "",
      description: selected?.description || "",
      calculation: selected?.calculation || "fixed",
      calcBase: selected?.calcBase || "basic",
      rate: selected?.calculation === "percent" ? Number(selected.amount || 0) : "",
      amount: selected && employeeContributionTarget ? contributionAmountForEmployee(selected, employeeContributionTarget) : "",
    });
  }

  function employeeContributionPayload(source) {
    const employee = employees.find((item) => item.id === source.employeeId);
    return {
      employeeId: source.employeeId || "",
      employeeName: employee?.fullName || "",
      sourceContributionId: source.sourceContributionId || "manual",
      name: capitalizeEach(source.name).trim(),
      acronym: String(source.acronym || "").trim().toUpperCase(),
      description: String(source.description || "").trim(),
      calculation: source.calculation || "fixed",
      calcBase: source.calcBase || "basic",
      rate: source.calculation === "percent" ? Number(source.rate || 0) : 0,
      amount: Number(source.amount || 0),
      schoolId,
      year: Number(year),
    };
  }

  function updatePayrollDraft(setter, key, value) {
    setter((current) => {
      const next = { ...current, [key]: value };
      if (key === "employeeId") {
        const employee = employees.find((item) => item.id === value);
        if (employee) {
          const draft = payrollDraftForEmployee(employee, next.month || selectedPayrollMonth);
          next.staffName = draft.staffName;
          next.basicSalary = draft.basicSalary;
          next.allowances = draft.allowances;
          next.deductions = draft.deductions;
          next.allowanceItems = draft.allowanceItems;
          next.deductionItems = draft.deductionItems;
          next.contributionItems = draft.contributionItems;
          next.loanItems = draft.loanItems;
          next.employeeNo = draft.employeeNo;
          next.tin = draft.tin;
          next.role = draft.role;
          next.department = draft.department;
          next.bankName = draft.bankName;
          next.bankAccount = draft.bankAccount;
        }
      }
      return next;
    });
  }

  function recalculatePayrollDraftFromEmployee(setter, draft) {
    const employee = employees.find((item) => item.id === draft?.employeeId);
    if (!employee) return;
    const fresh = payrollDraftForEmployee(employee, draft.month || selectedPayrollMonth);
    setter((current) => ({
      ...current,
      staffName: fresh.staffName,
      basicSalary: fresh.basicSalary,
      allowances: fresh.allowances,
      deductions: fresh.deductions,
      allowanceItems: fresh.allowanceItems,
      deductionItems: fresh.deductionItems,
      contributionItems: fresh.contributionItems,
      loanItems: fresh.loanItems,
      employeeNo: fresh.employeeNo,
      tin: fresh.tin,
      role: fresh.role,
      department: fresh.department,
      bankName: fresh.bankName,
      bankAccount: fresh.bankAccount,
    }));
  }

  function payrollPayload(source) {
    const staffName = capitalizeEach(source.staffName).trim();
    const paidDate = source.paidDate || paidDateValue(source);
    const displayStatus = source.status || (paidDate && dateFromValue(paidDate) <= new Date(`${todayDate()}T12:00:00`) ? "paid" : "pending");
    const employee = employees.find((item) => item.id === source.employeeId);
    const reconciled = reconcilePayrollBreakdown(source);
    return {
      employeeId: source.employeeId || "",
      staffName,
      employeeNo: source.employeeNo || employee?.staffId || employee?.employeeNo || "",
      tin: source.tin || employee?.tin || "",
      role: source.role || employee?.role || "",
      department: source.department || employee?.department || "",
      bankName: source.bankName || employee?.bankName || "",
      bankAccount: source.bankAccount || employee?.bankAccount || "",
      month: source.month,
      basicSalary: Number(source.basicSalary || 0),
      allowances: Number(source.allowances || 0),
      deductions: Number(source.deductions || 0),
      allowanceItems: reconciled.allowanceItems,
      deductionItems: Array.isArray(source.deductionItems) ? source.deductionItems : [],
      contributionItems: Array.isArray(source.contributionItems) ? source.contributionItems : [],
      loanItems: Array.isArray(source.loanItems) ? source.loanItems : [],
      netPay: payrollNet(source),
      status: displayStatus,
      paidAt: paidDate ? Timestamp.fromDate(new Date(`${paidDate}T12:00:00`)) : null,
      notes: String(source.notes || "").trim(),
      schoolId,
      year: Number(year),
    };
  }

  function validatePayroll(source) {
    const payload = payrollPayload(source);
    if (!payload.staffName) return "Enter staff name.";
    if (!payload.month) return "Select month.";
    if (payload.basicSalary <= 0) return "Enter a valid basic salary.";
    if (payload.allowances < 0 || payload.deductions < 0) return "Allowances and deductions cannot be negative.";
    return "";
  }

  function nextGeneratedStaffId() {
    const existingIds = new Set(employees.map((item) => String(item.staffId || item.employeeNo || "").trim().toUpperCase()));
    let seq = employees.length + 1;
    while (existingIds.has(`EMP-${String(seq).padStart(3, "0")}`)) seq += 1;
    return `EMP-${String(seq).padStart(3, "0")}`;
  }

  function employeePayload(source, existingEmployee = null) {
    const firstName = normalizeSingleName(source.firstName);
    const secondName = normalizeSingleName(source.secondName);
    const lastName = normalizeSingleName(source.lastName);
    const fullName = [firstName, secondName, lastName].filter(Boolean).join(" ") || capitalizeEach(source.fullName).trim();
    const tinDigits = digitsOnly(source.tin, 9);
    const tin = tinDigits ? formatTin(tinDigits) : "";
    const manualStaffId = String(source.staffId || source.employeeNo || "").trim().toUpperCase();
    const existingStaffId = String(existingEmployee?.staffId || existingEmployee?.employeeNo || "").trim().toUpperCase();
    const staffId = manualStaffId || tinDigits || existingStaffId || nextGeneratedStaffId();
    const phone = formatPayrollPhone(source.phone);
    const employmentType = source.employmentType || "Permanent";
    const isFixedTerm = employmentType === "Contract" || employmentType === "Temporary";
    return {
      firstName,
      secondName,
      lastName,
      fullName,
      sex: source.sex || "",
      birthAt: source.birthDate ? Timestamp.fromDate(new Date(`${source.birthDate}T12:00:00`)) : null,
      staffId,
      employeeNo: staffId,
      role: capitalizeEach(source.role).trim(),
      department: capitalizeEach(source.department).trim(),
      hiredAt: source.hireDate ? Timestamp.fromDate(new Date(`${source.hireDate}T12:00:00`)) : null,
      employmentType,
      employmentEndAt: isFixedTerm && source.employmentEndDate ? Timestamp.fromDate(new Date(`${source.employmentEndDate}T12:00:00`)) : null,
      phone,
      bankName: String(source.bankName || "").trim().toUpperCase(),
      bankFullName: capitalizeEach(source.bankFullName).trim(),
      bankAccount: String(source.bankAccount || "").trim(),
      tin,
      basicSalary: parsePayrollMoney(source.basicSalary),
      status: source.status || "active",
      schoolId,
    };
  }

  function setupPayload(source) {
    const calculation = source.calculation || "fixed";
    return {
      name: capitalizeEach(source.name).trim(),
      itemType: source.itemType || "allowance",
      calculation,
      calcBase: calculation === "percent" && source.itemType === "deduction" ? (source.calcBase || "basic") : "basic",
      amount: Number(source.amount || 0),
      required: Boolean(source.required),
      schoolId,
      year: Number(year),
    };
  }

  function bankPayload(source) {
    const name = capitalizeEach(source.name).trim();
    const acronym = String(source.acronym || bankAcronym(source) || "").trim().toUpperCase();
    return {
      name,
      bankFullName: name,
      acronym,
      bankCode: acronym,
      shortName: acronym,
      bankShortName: acronym,
      itemType: "bank",
      calculation: "fixed",
      amount: 0,
      required: false,
      schoolId,
      year: Number(year),
    };
  }

  function contributionPayload(source) {
    const contributionKind = source.contributionKind || "mandatory";
    const acronym = String(source.acronym || "").trim().toUpperCase();
    const calculation = source.calculation || "percent";
    return {
      name: capitalizeEach(source.name).trim(),
      acronym,
      itemType: "contribution",
      contributionKind,
      calculation,
      calcBase: calculation === "percent" ? (source.calcBase || "basic") : "basic",
      amount: Number(source.amount || 0),
      required: contributionKind === "mandatory",
      schoolId,
      year: Number(year),
    };
  }

  function loanPayload(source) {
    const employee = employees.find((item) => item.id === source.employeeId);
    const principal = Number(source.principal || 0);
    const paidAmount = Math.min(Number(source.paidAmount || 0), principal);
    const status = paidAmount >= principal && principal > 0 ? "closed" : (source.status || "active");
    return {
      employeeId: source.employeeId || "",
      employeeName: employee?.fullName || source.employeeName || "",
      lender: capitalizeEach(source.lender).trim(),
      principal,
      monthlyDeduction: Number(source.monthlyDeduction || 0),
      paidAmount,
      startAt: source.startDate ? Timestamp.fromDate(new Date(`${source.startDate}T12:00:00`)) : null,
      status,
      notes: String(source.notes || "").trim(),
      schoolId,
      year: Number(year),
    };
  }

  async function importPreviousYearPayrollSetup() {
    if (!canWritePayroll || !schoolId) return;
    setBusyAction(true);
    try {
      const res = await copySchoolSetupBetweenYears({
        schoolId,
        fromYear: Number(year) - 1,
        toYear: Number(year),
        profile,
        includeFees: false,
        includePayroll: true,
      });
      const total = res.copiedPayrollSettings + res.copiedPayrollContributions + res.copiedPayrollLoans;
      if (total === 0) {
        notify("success", `All payroll settings, contributions, and active loans from ${Number(year) - 1} are already in ${year}.`);
      } else {
        notify(
          "success",
          `Imported from ${Number(year) - 1}: ${res.copiedPayrollSettings} salary/bank/contribution rule(s), ${res.copiedPayrollContributions} employee contribution(s), ${res.copiedPayrollLoans} active loan(s).`,
        );
      }
    } catch (error) {
      notify("error", error?.message || "Failed to import previous year payroll setup.");
    } finally {
      setBusyAction(false);
    }
  }

  function requestRegisterPayrollNextYear() {
    if (!canWritePayroll || !schoolId || !nextYearIsAvailable) return;
    if (!setupItems.length && !employeeContributions.length && !loans.some((l) => l.status !== "closed" && loanRemainingBalance(l) > 0)) {
      notify("error", `No payroll setup or active loans in ${year} to register into ${nextAcademicYear}.`);
      return;
    }
    setConfirmState({
      title: `Register payroll setup in ${nextAcademicYear}`,
      message: `Copy salary setup, banks, contribution rules, employee contributions, and active loans from ${year} into ${nextAcademicYear}?${nextYearSettings.length ? " Existing matching rules in the target year will be preserved." : ""}`,
      onConfirm: async () => {
        const res = await copySchoolSetupBetweenYears({
          schoolId,
          fromYear: Number(year),
          toYear: nextAcademicYear,
          profile,
          includeFees: false,
          includePayroll: true,
        });
        notify(
          "success",
          `Payroll setup registered in ${nextAcademicYear}: ${res.copiedPayrollSettings} rules/banks, ${res.copiedPayrollContributions} employee contributions, ${res.copiedPayrollLoans} active loans.`,
        );
      },
    });
  }

  async function transferPayrollSetupToSchool(event) {
    event.preventDefault();
    if (!isSuperAdmin || !schoolId || !payrollTransferTargetId || payrollTransferTargetId === schoolId) {
      setFormError("Select a different destination school.");
      return;
    }
    if (!setupItems.length) {
      setFormError(`No payroll rules or banks in ${year} to transfer.`);
      return;
    }
    setBusyAction(true);
    setFormError("");
    try {
      const targetSnap = await getDocs(query(collection(db, "payrollSettings"), where("schoolId", "==", payrollTransferTargetId)));
      const targetSettings = targetSnap.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => Number(item.year) === Number(year));
      const existingKeys = new Set(
        targetSettings.map((item) => `${item.itemType}::${String(item.acronym || item.name || "").trim().toLowerCase()}`),
      );
      const ops = [];
      let copied = 0;
      setupItems.filter((item) => item.itemType !== "print_layout").forEach((item) => {
        const key = `${item.itemType}::${String(item.acronym || item.name || "").trim().toLowerCase()}`;
        if (existingKeys.has(key)) return;
        existingKeys.add(key);
        const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = item;
        const ref = doc(collection(db, "payrollSettings"));
        ops.push((batch) => {
          batch.set(ref, {
            ...rest,
            name: String(rest.name || ""),
            amount: Number(rest.amount || 0),
            schoolId: payrollTransferTargetId,
            year: Number(year),
            copiedFromSchoolId: schoolId,
            copiedFromId: item.id,
            createdAt: serverTimestamp(),
            createdBy: profile.uid,
          });
        });
        copied += 1;
      });
      await commitFirestoreWrites(ops);
      const targetName = schools.find((s) => s.id === payrollTransferTargetId)?.name || "destination school";
      setPayrollTransferOpen(false);
      notify("success", `Transferred ${copied} payroll setup rule(s)/bank(s) for ${year} to ${targetName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to transfer payroll setup.");
    } finally {
      setBusyAction(false);
    }
  }

  async function savePayroll(event) {
    event.preventDefault();
    const validation = validatePayroll(form);
    if (validation) {
      setFormError(validation);
      return;
    }
    setBusyAction(true);
    try {
      const payload = payrollPayload(form);
      const docRef = await addDoc(collection(db, "payrolls"), {
        ...payload,
        createdAt: serverTimestamp(),
        createdBy: profile.uid,
      });
      recordActivity({
        action: "payroll.created",
        actor: profile,
        schoolId,
        entity: "payrolls",
        entityId: docRef.id,
        details: { staffName: payload.staffName, month: payload.month, netPay: payload.netPay, year: Number(year) },
      });
      setForm(blankPayrollForm());
      setFormError("");
      setShowManualPayrollModal(false);
      notify("success", `Payroll entry saved for ${payload.staffName} (${payload.month}).`);
    } catch (error) {
      setFormError(error?.message || "Failed to save payroll entry.");
    } finally {
      setBusyAction(false);
    }
  }

  function openGeneratePayroll(customTargetEmployees = null) {
    setFormError("");
    setGeneratePayrollDraft({
      month: selectedPayrollMonth,
      paidDate: todayDate(),
      statusMode: "auto",
      applyLoans: true,
      targetEmployeeIds: Array.isArray(customTargetEmployees) ? customTargetEmployees.map((emp) => emp.employeeId || emp.id) : null,
    });
  }

  async function generateSinglePayroll(employeeRow) {
    if (!canWritePayroll || !schoolId || employeeRow.generated) return;
    const emp = employees.find((item) => item.id === employeeRow.employeeId);
    if (!emp) return;
    const alreadyExists = payrolls.some((item) => item.employeeId === emp.id && item.month === selectedPayrollMonth);
    if (alreadyExists) {
      notify("error", `Payroll already exists for ${emp.fullName} in ${selectedPayrollMonth}.`);
      return;
    }
    setBusyAction(true);
    try {
      const draft = payrollDraftForEmployee(emp, selectedPayrollMonth);
      const payload = payrollPayload({ ...draft, paidDate: todayDate(), status: "pending" });
      const batch = writeBatch(db);
      const payrollRef = doc(collection(db, "payrolls"));
      batch.set(payrollRef, {
        ...payload,
        loansApplied: true,
        createdAt: serverTimestamp(),
        createdBy: profile.uid,
      });
      (draft.loanItems || []).forEach((loanItem) => {
        const loanDoc = loans.find((l) => l.id === loanItem.loanId);
        if (!loanDoc) return;
        const nextPaid = Math.min(Number(loanDoc.paidAmount || 0) + Number(loanItem.amount || 0), Number(loanDoc.principal || 0));
        batch.update(doc(db, "payrollLoans", loanDoc.id), {
          paidAmount: nextPaid,
          status: nextPaid >= Number(loanDoc.principal || 0) ? "closed" : "active",
          updatedAt: serverTimestamp(),
          updatedBy: profile.uid,
        });
      });
      await batch.commit();
      recordActivity({
        action: "payroll.created",
        actor: profile,
        schoolId,
        entity: "payrolls",
        entityId: payrollRef.id,
        details: { staffName: payload.staffName, month: payload.month, netPay: payload.netPay, year: Number(year) },
      });
      notify("success", `Generated payroll for ${payload.staffName} (${selectedPayrollMonth}).`);
    } catch (error) {
      notify("error", error?.message || "Failed to generate payroll.");
    } finally {
      setBusyAction(false);
    }
  }

  async function generatePayrollForMonth(event) {
    event.preventDefault();
    if (!schoolId || activeEmployees.length === 0) {
      setFormError("No active employees to generate payroll.");
      return;
    }
    const month = generatePayrollDraft?.month || selectedPayrollMonth;
    const paidDate = generatePayrollDraft?.paidDate || "";
    if (!paidDate) {
      setFormError("Select paid date.");
      return;
    }
    const generatedStatus = generatePayrollDraft.statusMode === "paid"
      ? "paid"
      : generatePayrollDraft.statusMode === "pending"
        ? "pending"
        : (dateFromValue(paidDate) <= new Date(`${todayDate()}T12:00:00`) ? "paid" : "pending");

    const targetIds = Array.isArray(generatePayrollDraft?.targetEmployeeIds)
      ? new Set(generatePayrollDraft.targetEmployeeIds)
      : null;

    const missingEmployees = activeEmployees.filter(
      (employee) => (!targetIds || targetIds.has(employee.id)) && !payrolls.some((item) => item.employeeId === employee.id && item.month === month),
    );
    if (missingEmployees.length === 0) {
      setFormError(`Payroll for ${month} is already generated for the selected employee(s).`);
      return;
    }

    setBusyAction(true);
    try {
      const batch = writeBatch(db);
      const loanIncrements = new Map();
      missingEmployees.forEach((employee) => {
        const draft = payrollDraftForEmployee(employee, month);
        const payload = payrollPayload({ ...draft, paidDate, status: generatedStatus });
        const payrollRef = doc(collection(db, "payrolls"));
        batch.set(payrollRef, {
          ...payload,
          loansApplied: Boolean(generatePayrollDraft.applyLoans),
          createdAt: serverTimestamp(),
          createdBy: profile.uid,
        });
        if (generatePayrollDraft.applyLoans) {
          (draft.loanItems || []).forEach((loanItem) => {
            loanIncrements.set(loanItem.loanId, (loanIncrements.get(loanItem.loanId) || 0) + Number(loanItem.amount || 0));
          });
        }
      });

      if (generatePayrollDraft.applyLoans) {
        loanIncrements.forEach((addedAmount, loanId) => {
          const loanDoc = loans.find((item) => item.id === loanId);
          if (!loanDoc) return;
          const nextPaid = Math.min(Number(loanDoc.paidAmount || 0) + addedAmount, Number(loanDoc.principal || 0));
          batch.update(doc(db, "payrollLoans", loanDoc.id), {
            paidAmount: nextPaid,
            status: nextPaid >= Number(loanDoc.principal || 0) ? "closed" : "active",
            updatedAt: serverTimestamp(),
            updatedBy: profile.uid,
          });
        });
      }

      await batch.commit();
      recordActivity({
        action: "payroll.month_generated",
        actor: profile,
        schoolId,
        entity: "payrolls",
        entityId: `${month}-${year}`,
        details: { month, paidDate, status: generatedStatus, year: Number(year), employees: missingEmployees.length },
      });
      setGeneratePayrollDraft(null);
      setSelectedPayrollKeys([]);
      setFormError("");
      notify("success", `Generated ${month} payroll for ${missingEmployees.length} employee(s).`);
    } catch (error) {
      setFormError(error?.message || "Failed to generate monthly payroll.");
    } finally {
      setBusyAction(false);
    }
  }

  async function markPayrollPaid(item) {
    if (!item?.id || !canWritePayroll) return;
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrolls", item.id), {
        status: "paid",
        paidAt: Timestamp.fromDate(new Date(`${todayDate()}T12:00:00`)),
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      notify("success", `${item.staffName} marked as Paid.`);
    } catch (error) {
      notify("error", error?.message || "Failed to update payroll status.");
    } finally {
      setBusyAction(false);
    }
  }

  async function markPayrollsPaidBatch(itemsToMark) {
    const eligible = (itemsToMark || []).filter((item) => item?.id && item.generated && payrollDisplayStatus(item) === "pending");
    if (!canWritePayroll || eligible.length === 0) return;
    setBusyAction(true);
    try {
      const batch = writeBatch(db);
      eligible.forEach((item) => {
        batch.update(doc(db, "payrolls", item.id), {
          status: "paid",
          paidAt: Timestamp.fromDate(new Date(`${todayDate()}T12:00:00`)),
          updatedAt: serverTimestamp(),
          updatedBy: profile.uid,
        });
      });
      await batch.commit();
      setSelectedPayrollKeys([]);
      notify("success", `Marked ${eligible.length} pending ${selectedPayrollMonth} record(s) as Paid.`);
    } catch (error) {
      notify("error", error?.message || "Failed to mark pending payrolls as paid.");
    } finally {
      setBusyAction(false);
    }
  }

  async function markAllPendingPaid() {
    await markPayrollsPaidBatch(pendingGeneratedInMonth);
  }

  function openPayrollEdit(item) {
    if (!item.generated) return;
    setFormError("");
    setEditingPayroll({
      ...item,
      basicSalary: Number(item.basicSalary || 0),
      allowances: Number(item.allowances || 0),
      deductions: Number(item.deductions || 0),
      status: payrollDisplayStatus(item),
      paidDate: paidDateValue(item) || todayDate(),
    });
  }

  async function savePayrollEdit(event) {
    event.preventDefault();
    const validation = validatePayroll(editingPayroll);
    if (validation) {
      setFormError(validation);
      return;
    }
    setBusyAction(true);
    try {
      const payload = payrollPayload(editingPayroll);
      await updateDoc(doc(db, "payrolls", editingPayroll.id), {
        ...payload,
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      recordActivity({
        action: "payroll.updated",
        actor: profile,
        schoolId,
        entity: "payrolls",
        entityId: editingPayroll.id,
        details: { staffName: payload.staffName, month: payload.month, netPay: payload.netPay, year: Number(year) },
      });
      setEditingPayroll(null);
      setFormError("");
      notify("success", `Updated payroll for ${payload.staffName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to update payroll.");
    } finally {
      setBusyAction(false);
    }
  }

  function requestDeletePayroll(item) {
    const loanReversals = item.loansApplied && Array.isArray(item.loanItems) ? item.loanItems.filter((l) => l?.loanId && Number(l.amount || 0) > 0) : [];
    setConfirmState({
      title: "Delete payroll record",
      message: loanReversals.length > 0
        ? `Delete payroll record for ${item.staffName || "this staff"} (${item.month || "-"}) and reverse ${loanReversals.length} deducted loan installment(s) back to the loan balance?`
        : `Delete payroll record for ${item.staffName || "this staff"} (${item.month || "-"})?`,
      onConfirm: async () => {
        const batch = writeBatch(db);
        batch.delete(doc(db, "payrolls", item.id));
        if (loanReversals.length > 0) {
          const reversalByLoan = new Map();
          loanReversals.forEach((l) => {
            reversalByLoan.set(l.loanId, (reversalByLoan.get(l.loanId) || 0) + Number(l.amount || 0));
          });
          reversalByLoan.forEach((amountToReverse, loanId) => {
            const loanDoc = allSchoolLoans.find((l) => l.id === loanId);
            if (!loanDoc) return;
            const nextPaid = Math.max(Number(loanDoc.paidAmount || 0) - amountToReverse, 0);
            batch.update(doc(db, "payrollLoans", loanDoc.id), {
              paidAmount: nextPaid,
              status: nextPaid >= Number(loanDoc.principal || 0) && Number(loanDoc.principal || 0) > 0 ? "closed" : "active",
              updatedAt: serverTimestamp(),
              updatedBy: profile.uid,
            });
          });
        }
        await batch.commit();
        recordActivity({
          action: "payroll.deleted",
          actor: profile,
          schoolId,
          entity: "payrolls",
          entityId: item.id,
          details: { staffName: item.staffName || "", month: item.month || "", netPay: payrollNet(item), year: Number(year), loansReversed: loanReversals.length },
        });
        notify("success", `Deleted payroll record for ${item.staffName}.`);
      },
    });
  }

  function openEditEmployeeModal(item) {
    setFormError("");
    setEditingEmployee({
      ...blankEmployeeForm(),
      ...item,
      staffId: item.staffId || item.employeeNo || "",
      employmentType: item.employmentType || "Permanent",
      birthDate: item.birthDate || dateInputValue(item.birthAt) || "",
      hireDate: item.hireDate || dateInputValue(item.hiredAt) || "",
      employmentEndDate: item.employmentEndDate || dateInputValue(item.employmentEndAt) || "",
      basicSalary: item.basicSalary !== undefined && item.basicSalary !== "" ? formatPayrollMoneyFinal(item.basicSalary) : "",
    });
  }

  function validateEmployeeDraft(draft, existingId = "") {
    if (hasWhitespace(draft.firstName) || hasWhitespace(draft.secondName) || hasWhitespace(draft.lastName)) {
      return { error: "First name, middle name, and last name should be single words (no spaces)." };
    }
    const existingEmployee = existingId ? employees.find((item) => item.id === existingId) : null;
    const payload = employeePayload(draft, existingEmployee);
    if (!payload.firstName || !payload.lastName || !payload.sex || !payload.birthAt || !payload.hiredAt || !payload.employmentType || !payload.phone) {
      return { error: "Enter first name, last name, sex, date of birth, hire date, employment type, and phone number." };
    }
    const isFixedTerm = payload.employmentType === "Contract" || payload.employmentType === "Temporary";
    if (isFixedTerm && !payload.employmentEndAt) {
      return { error: `Enter employment end date for ${payload.employmentType} employees.` };
    }
    const tinDigits = digitsOnly(draft.tin, 9);
    if (tinDigits && tinDigits.length !== 9) {
      return { error: "TIN must have exactly 9 digits if provided." };
    }
    const phoneDigits = digitsOnly(payload.phone, 12);
    if (phoneDigits.length < 9 || phoneDigits.length > 12) {
      return { error: "Enter a valid phone number (9 to 12 digits)." };
    }
    if (payload.basicSalary <= 0) {
      return { error: "Enter a valid basic salary." };
    }
    if (!payload.bankName || !payload.bankAccount) {
      return { error: "Select bank name and enter bank account #." };
    }
    const duplicateEmployee = employees.find((employee) => {
      if (existingId && employee.id === existingId) return false;
      const empTin = digitsOnly(employee.tin, 9);
      const empStaffId = String(employee.staffId || employee.employeeNo || "").trim().toUpperCase();
      return (tinDigits && empTin === tinDigits) || (payload.staffId && empStaffId === payload.staffId);
    });
    if (duplicateEmployee) {
      return { error: `TIN or Staff ID already belongs to ${duplicateEmployee.fullName || "another employee"}.` };
    }
    return { payload, error: "" };
  }

  async function saveEmployee(event) {
    event.preventDefault();
    const { payload, error } = validateEmployeeDraft(employeeForm);
    if (error) {
      setFormError(error);
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollEmployees"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.employee_created", actor: profile, schoolId, entity: "payrollEmployees", entityId: docRef.id, details: { fullName: payload.fullName, staffId: payload.staffId } });
      setEmployeeForm(blankEmployeeForm());
      setFormError("");
      setShowEmployeeForm(false);
      notify("success", `Employee ${payload.fullName} (${payload.staffId}) added.`);
    } catch (err) {
      setFormError(err?.message || "Failed to save employee.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveEmployeeEdit(event) {
    event.preventDefault();
    const { payload, error } = validateEmployeeDraft(editingEmployee, editingEmployee.id);
    if (error) {
      setFormError(error);
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollEmployees", editingEmployee.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingEmployee(null);
      setFormError("");
      notify("success", `Employee ${payload.fullName} updated.`);
    } catch (err) {
      setFormError(err?.message || "Failed to update employee.");
    } finally {
      setBusyAction(false);
    }
  }

  async function toggleEmployeeStatus(employee) {
    if (!canWritePayroll) return;
    const nextStatus = employee.status === "inactive" ? "active" : "inactive";
    try {
      await updateDoc(doc(db, "payrollEmployees", employee.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      notify("success", `${employee.fullName} is now ${nextStatus === "active" ? "Active" : "Inactive"}.`);
    } catch (error) {
      notify("error", error?.message || "Failed to change employee status.");
    }
  }

  async function saveSetup(event) {
    event.preventDefault();
    const payload = setupPayload(setupForm);
    if (!payload.name || payload.amount < 0) {
      setFormError("Enter setup name and valid amount.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollSettings"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.setup_created", actor: profile, schoolId, entity: "payrollSettings", entityId: docRef.id, details: { name: payload.name, itemType: payload.itemType } });
      setSetupForm(blankSetupForm());
      setFormError("");
      notify("success", `Saved salary setup "${payload.name}".`);
    } catch (error) {
      setFormError(error?.message || "Failed to save salary setup.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveSetupEdit(event) {
    event.preventDefault();
    const payload = setupPayload(editingSetup);
    if (!payload.name || payload.amount < 0) {
      setFormError("Enter setup name and valid amount.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollSettings", editingSetup.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingSetup(null);
      setFormError("");
      notify("success", `Updated "${payload.name}".`);
    } catch (error) {
      setFormError(error?.message || "Failed to update salary setup.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveBank(event) {
    event.preventDefault();
    const payload = bankPayload(bankForm);
    if (!payload.name || !payload.acronym) {
      setFormError("Enter full bank name and acronym.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollSettings"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.bank_created", actor: profile, schoolId, entity: "payrollSettings", entityId: docRef.id, details: { name: payload.name, acronym: payload.acronym } });
      setBankForm(blankBankForm());
      setFormError("");
      notify("success", `Added bank ${payload.acronym}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to add bank.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveBankEdit(event) {
    event.preventDefault();
    const payload = bankPayload(editingBank);
    if (!payload.name || !payload.acronym) {
      setFormError("Enter full bank name and acronym.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollSettings", editingBank.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingBank(null);
      setFormError("");
      notify("success", `Updated bank ${payload.acronym}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to update bank.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveContribution(event) {
    event.preventDefault();
    const payload = contributionPayload(contributionForm);
    if (!payload.name || !payload.acronym || payload.amount <= 0) {
      setFormError("Enter contribution name, acronym, and valid value.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollSettings"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.contribution_created", actor: profile, schoolId, entity: "payrollSettings", entityId: docRef.id, details: { name: payload.name, acronym: payload.acronym, type: payload.contributionKind } });
      setContributionForm(blankContributionForm());
      setFormError("");
      setShowContributionForm(false);
      setShowSavedContributions(true);
      notify("success", `Saved contribution "${payload.acronym}".`);
    } catch (error) {
      setFormError(error?.message || "Failed to save contribution rule.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveContributionEdit(event) {
    event.preventDefault();
    const payload = contributionPayload(editingContribution);
    if (!payload.name || !payload.acronym || payload.amount <= 0) {
      setFormError("Enter contribution name, acronym, and valid value.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollSettings", editingContribution.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingContribution(null);
      setFormError("");
      notify("success", `Updated contribution "${payload.acronym}".`);
    } catch (error) {
      setFormError(error?.message || "Failed to update contribution.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveEmployeeContribution(event) {
    event.preventDefault();
    const payload = employeeContributionPayload(employeeContributionForm);
    if (!payload.employeeId || !payload.name || !payload.acronym || payload.amount <= 0) {
      setFormError("Enter contribution name, acronym, and valid amount.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollContributions"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.employee_contribution_created", actor: profile, schoolId, entity: "payrollContributions", entityId: docRef.id, details: { employeeName: payload.employeeName, name: payload.name, amount: payload.amount } });
      setEmployeeContributionForm(blankEmployeeContributionForm());
      setEmployeeContributionTarget(null);
      setFormError("");
      notify("success", `Assigned ${payload.acronym} to ${payload.employeeName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to save employee contribution.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveDirectContributionEdit(event) {
    event.preventDefault();
    if (!editingDirectContrib) return;
    const amount = Number(editingDirectContrib.amount || 0);
    if (!editingDirectContrib.name?.trim() || !editingDirectContrib.acronym?.trim() || amount <= 0) {
      setFormError("Enter valid name, acronym, and amount.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollContributions", editingDirectContrib.id), {
        name: capitalizeEach(editingDirectContrib.name).trim(),
        acronym: String(editingDirectContrib.acronym).trim().toUpperCase(),
        description: String(editingDirectContrib.description || "").trim(),
        calculation: "fixed",
        rate: 0,
        amount,
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      setEditingDirectContrib(null);
      setFormError("");
      notify("success", "Employee contribution updated.");
    } catch (error) {
      setFormError(error?.message || "Failed to update employee contribution.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveLoan(event) {
    event.preventDefault();
    const payload = loanPayload(loanForm);
    if (!payload.employeeId || !payload.lender || payload.principal <= 0) {
      setFormError("Select employee, lender, and valid loan amount.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollLoans"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.loan_created", actor: profile, schoolId, entity: "payrollLoans", entityId: docRef.id, details: { employeeName: payload.employeeName, lender: payload.lender, principal: payload.principal } });
      setLoanForm(blankLoanForm());
      setFormError("");
      notify("success", `Loan registered for ${payload.employeeName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to register loan.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveLoanEdit(event) {
    event.preventDefault();
    const payload = loanPayload(editingLoan);
    if (!payload.employeeId || !payload.lender || payload.principal <= 0) {
      setFormError("Select employee, lender, and valid loan amount.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollLoans", editingLoan.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingLoan(null);
      setFormError("");
      notify("success", `Loan updated for ${payload.employeeName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to update loan.");
    } finally {
      setBusyAction(false);
    }
  }

  async function recordLoanPayment(event) {
    event.preventDefault();
    if (!loanPaymentTarget) return;
    const payAmt = Number(loanPaymentAmount || 0);
    const remaining = loanRemainingBalance(loanPaymentTarget);
    if (payAmt <= 0 || payAmt > remaining) {
      setFormError(`Enter a valid repayment amount between 1 and ${money.format(remaining)}.`);
      return;
    }
    setBusyAction(true);
    try {
      const nextPaid = Math.min(Number(loanPaymentTarget.paidAmount || 0) + payAmt, Number(loanPaymentTarget.principal || 0));
      await updateDoc(doc(db, "payrollLoans", loanPaymentTarget.id), {
        paidAmount: nextPaid,
        status: nextPaid >= Number(loanPaymentTarget.principal || 0) ? "closed" : "active",
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      setLoanPaymentTarget(null);
      setLoanPaymentAmount("");
      setFormError("");
      notify("success", `Recorded loan repayment of ${money.format(payAmt)}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to record repayment.");
    } finally {
      setBusyAction(false);
    }
  }

  function requestDeletePayrollDoc(collectionName, item, label) {
    setConfirmState({
      title: "Confirm delete",
      message: `Delete "${label}"? This action cannot be undone.`,
      onConfirm: async () => {
        await deleteDoc(doc(db, collectionName, item.id));
        notify("success", `Deleted "${label}".`);
      },
    });
  }

  function payrollFormFields(draft, setter) {
    const gross = payrollGross(draft);
    const rawNet = payrollRawNet(draft);
    const net = payrollNet(draft);
    return (
      <>
        <label>Employee
          <select value={draft.employeeId || ""} onChange={(event) => updatePayrollDraft(setter, "employeeId", event.target.value)}>
            <option value="">Manual entry</option>
            {activeEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName} ({employee.staffId || employee.employeeNo || "-"})</option>)}
          </select>
        </label>
        <label>Staff name<input required value={draft.staffName || ""} onChange={(event) => updatePayrollDraft(setter, "staffName", event.target.value)} /></label>
        <label>Month<select required value={draft.month || ""} onChange={(event) => updatePayrollDraft(setter, "month", event.target.value)}><option value="">Select month</option>{monthOptions.map((month) => <option key={month} value={month}>{month}</option>)}</select></label>
        <label>Status<select value={draft.status || "pending"} onChange={(event) => updatePayrollDraft(setter, "status", event.target.value)}><option value="pending">Pending</option><option value="paid">Paid</option></select></label>
        <label>Basic salary<input required type="number" min="1" value={draft.basicSalary ?? ""} onChange={(event) => updatePayrollDraft(setter, "basicSalary", event.target.value)} /></label>
        <label>Allowances<input type="number" min="0" value={draft.allowances ?? ""} onChange={(event) => updatePayrollDraft(setter, "allowances", event.target.value)} /></label>
        <label>Deductions<input type="number" min="0" value={draft.deductions ?? ""} onChange={(event) => updatePayrollDraft(setter, "deductions", event.target.value)} /></label>
        <label>Paid date<input type="date" value={draft.paidDate || todayDate()} onChange={(event) => updatePayrollDraft(setter, "paidDate", event.target.value)} /></label>
        {draft.employeeId && (
          <div className="full-span">
            <button type="button" className="action-button secondary-button compact-button" onClick={() => recalculatePayrollDraftFromEmployee(setter, draft)}>
              <Sparkles size={14} /> Recalculate from setup, contributions & loans
            </button>
          </div>
        )}
        <label className="full-span">Notes<textarea value={draft.notes || ""} onChange={(event) => updatePayrollDraft(setter, "notes", event.target.value)} /></label>
        {rawNet < 0 && (
          <p className="error full-span">Warning: Total deductions ({money.format(draft.deductions || 0)}) exceed gross pay ({money.format(gross)}).</p>
        )}
        <div className="payroll-live-net full-span">
          <div>
            <span>Gross: {money.format(gross)} · Ded: {money.format(draft.deductions || 0)}</span>
            <strong>Net pay: {money.format(net)}</strong>
          </div>
        </div>
      </>
    );
  }

  function employeeFormFields(draft, setter) {
    const isFixedTerm = draft.employmentType === "Contract" || draft.employmentType === "Temporary";
    const previewDraft = parsePayrollMoney(draft.basicSalary) > 0
      ? payrollDraftForEmployee({ ...draft, basicSalary: parsePayrollMoney(draft.basicSalary), id: draft.id || "__preview__" }, selectedPayrollMonth)
      : null;

    return (
      <>
        <label>First name *<input required value={draft.firstName || ""} onChange={(event) => setter({ ...draft, firstName: normalizeSingleName(event.target.value) })} /></label>
        <label>Middle name (Optional)<input value={draft.secondName || ""} onChange={(event) => setter({ ...draft, secondName: normalizeSingleName(event.target.value) })} /></label>
        <label>Last name *<input required value={draft.lastName || ""} onChange={(event) => setter({ ...draft, lastName: normalizeSingleName(event.target.value) })} /></label>
        <label>Sex *<select required value={draft.sex || ""} onChange={(event) => setter({ ...draft, sex: event.target.value })}><option value="">Select sex</option><option value="Male">Male</option><option value="Female">Female</option></select></label>
        <label>Date of birth *<input required type="date" value={draft.birthDate || dateInputValue(draft.birthAt) || ""} onChange={(event) => setter({ ...draft, birthDate: event.target.value })} /></label>
        <label>Hire date *<input required type="date" value={draft.hireDate || dateInputValue(draft.hiredAt) || ""} onChange={(event) => setter({ ...draft, hireDate: event.target.value })} /></label>
        <label>Employment type *
          <select required value={draft.employmentType || "Permanent"} onChange={(event) => setter({ ...draft, employmentType: event.target.value })}>
            <option value="Permanent">Permanent</option>
            <option value="Contract">Contract</option>
            <option value="Temporary">Temporary</option>
          </select>
        </label>
        <label>
          {isFixedTerm ? "Contract end date *" : "End date (Permanent = N/A)"}
          <input
            required={isFixedTerm}
            disabled={!isFixedTerm}
            type="date"
            value={isFixedTerm ? (draft.employmentEndDate || dateInputValue(draft.employmentEndAt) || "") : ""}
            onChange={(event) => setter({ ...draft, employmentEndDate: event.target.value })}
          />
        </label>
        <label>Role / Position<input placeholder="e.g. Teacher, Bursar" value={draft.role || ""} onChange={(event) => setter({ ...draft, role: event.target.value })} /></label>
        <label>Department<input placeholder="e.g. Academics, Finance" value={draft.department || ""} onChange={(event) => setter({ ...draft, department: event.target.value })} /></label>
        <label>Phone # *<input required inputMode="numeric" placeholder="0712-345-678" value={draft.phone || ""} onChange={(event) => setter({ ...draft, phone: formatPayrollPhone(event.target.value) })} /></label>
        <label>Staff ID (Auto if blank)<input placeholder="e.g. EMP-001 or TIN" value={draft.staffId || draft.employeeNo || ""} onChange={(event) => {
          const val = event.target.value.toUpperCase();
          setter({ ...draft, staffId: val, employeeNo: val });
        }} /></label>
        <label>TIN (Optional)<input inputMode="numeric" placeholder="123-456-789" value={draft.tin || ""} onChange={(event) => {
          const tin = formatTin(event.target.value);
          setter({ ...draft, tin });
        }} /></label>
        <div className="payroll-form-section full-span">
          <span>Salary & Bank Details</span>
        </div>
        <label>Basic salary *
          <input
            required
            inputMode="decimal"
            value={draft.basicSalary || ""}
            onBlur={(event) => setter({ ...draft, basicSalary: formatPayrollMoneyFinal(event.target.value) })}
            onChange={(event) => setter({ ...draft, basicSalary: formatPayrollMoneyInput(event.target.value) })}
          />
        </label>
        <label>Bank name *
          <select required value={String(draft.bankName || "").trim().toUpperCase()} onChange={(event) => {
            const selectedBank = payrollBanks.find((bank) => bankAcronym(bank) === event.target.value);
            setter({
              ...draft,
              bankName: event.target.value,
              bankFullName: selectedBank?.bankFullName || selectedBank?.name || "",
              bankAccount: draft.bankName === event.target.value ? (draft.bankAccount || "") : "",
            });
          }}>
            <option value="">{payrollBanks.length ? "Select bank" : "No banks configured yet"}</option>
            {payrollBanks.map((bank) => {
              const acronym = bankAcronym(bank);
              return <option key={bank.id} value={acronym}>{acronym}{bank.name && bank.name !== acronym ? ` — ${bank.name}` : ""}</option>;
            })}
          </select>
        </label>
        {payrollBanks.length === 0 && (
          <div className="full-span payroll-inline-hint">
            <span>No banks found for {year}. Add banks under the <strong>Banks</strong> tab first.</span>
          </div>
        )}
        {draft.bankName && <label className="full-span">Bank Account # *<input required value={draft.bankAccount || ""} onChange={(event) => setter({ ...draft, bankAccount: event.target.value })} /></label>}
        {previewDraft && (
          <div className="payroll-live-net full-span">
            <div>
              <span>Est. Gross: {money.format(payrollGross(previewDraft))} · Auto Ded & Contrib: {money.format(previewDraft.deductions)}</span>
              <strong>Est. Monthly Net: {money.format(payrollNet(previewDraft))}</strong>
            </div>
          </div>
        )}
      </>
    );
  }

  function setupFormFields(draft, setter) {
    const isPercentDeduction = draft.calculation === "percent" && draft.itemType === "deduction";
    return (
      <>
        <label>Type<select value={draft.itemType || "allowance"} onChange={(event) => setter({ ...draft, itemType: event.target.value })}>{Object.entries(salarySetupTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Name<input required value={draft.name || ""} onChange={(event) => setter({ ...draft, name: event.target.value })} /></label>
        <label>Calculation<select value={draft.calculation || "fixed"} onChange={(event) => setter({ ...draft, calculation: event.target.value })}><option value="fixed">Fixed amount</option><option value="percent">Percent (%)</option></select></label>
        {isPercentDeduction && (
          <label>Percent base
            <select value={draft.calcBase || "basic"} onChange={(event) => setter({ ...draft, calcBase: event.target.value })}>
              <option value="basic">Basic Salary</option>
              <option value="gross">Gross Pay (Basic + Allowances)</option>
            </select>
          </label>
        )}
        <label>{draft.calculation === "percent" ? "Percent (%)" : "Amount (TZS)"}<input required type="number" min="0" step={draft.calculation === "percent" ? "0.01" : "1"} value={draft.amount ?? ""} onChange={(event) => setter({ ...draft, amount: event.target.value })} /></label>
        <label className="checkbox-row full-span"><input type="checkbox" checked={Boolean(draft.required)} onChange={(event) => setter({ ...draft, required: event.target.checked })} /> Apply automatically to new payroll</label>
      </>
    );
  }

  function bankFormFields(draft, setter) {
    return (
      <>
        <label>Full bank name<input required value={draft.name || ""} onChange={(event) => setter({ ...draft, name: event.target.value })} /></label>
        <label>Acronym<input required value={draft.acronym || draft.bankCode || draft.shortName || draft.bankShortName || ""} onChange={(event) => {
          const acronym = event.target.value.toUpperCase();
          setter({ ...draft, acronym, bankCode: acronym, shortName: acronym, bankShortName: acronym });
        }} /></label>
      </>
    );
  }

  function contributionFormFields(draft, setter) {
    return (
      <>
        <label>Contribution name<input required value={draft.name || ""} onChange={(event) => setter({ ...draft, name: event.target.value })} /></label>
        <label>Acronym<input required value={draft.acronym || ""} onChange={(event) => setter({ ...draft, acronym: event.target.value.toUpperCase() })} /></label>
        <label>Contribution type
          <select value={draft.contributionKind || "mandatory"} onChange={(event) => setter({ ...draft, contributionKind: event.target.value })}>
            <option value="mandatory">Mandatory</option>
            <option value="optional">Optional</option>
          </select>
        </label>
        <label>Calculate by
          <select value={draft.calculation || "percent"} onChange={(event) => setter({ ...draft, calculation: event.target.value })}>
            <option value="percent">%</option>
            <option value="fixed">Fixed amount</option>
          </select>
        </label>
        {draft.calculation === "percent" && (
          <label>Percent base
            <select value={draft.calcBase || "basic"} onChange={(event) => setter({ ...draft, calcBase: event.target.value })}>
              <option value="basic">Basic Salary</option>
              <option value="gross">Gross Pay (Basic + Allowances)</option>
            </select>
          </label>
        )}
        <label>{draft.calculation === "percent" ? `Percent of ${draft.calcBase === "gross" ? "gross pay" : "basic salary"}` : "Amount (TZS)"}
          <input required type="number" min="0" step={draft.calculation === "percent" ? "0.01" : "1"} value={draft.amount ?? ""} onChange={(event) => setter({ ...draft, amount: event.target.value })} />
        </label>
      </>
    );
  }

  function loanFormFields(draft, setter) {
    return (
      <>
        <label>Employee<select required value={draft.employeeId || ""} onChange={(event) => setter({ ...draft, employeeId: event.target.value })}><option value="">Select employee</option>{activeEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label>
        <label>Lender<input required value={draft.lender || ""} onChange={(event) => setter({ ...draft, lender: event.target.value })} /></label>
        <label>Principal<input required type="number" min="1" value={draft.principal ?? ""} onChange={(event) => setter({ ...draft, principal: event.target.value })} /></label>
        <label>Monthly deduction<input type="number" min="0" value={draft.monthlyDeduction ?? ""} onChange={(event) => setter({ ...draft, monthlyDeduction: event.target.value })} /></label>
        <label>Paid amount<input type="number" min="0" value={draft.paidAmount ?? ""} onChange={(event) => setter({ ...draft, paidAmount: event.target.value })} /></label>
        <label>Start date<input type="date" value={draft.startDate || dateInputValue(draft.startAt) || todayDate()} onChange={(event) => setter({ ...draft, startDate: event.target.value })} /></label>
        <label>Status<select value={draft.status || "active"} onChange={(event) => setter({ ...draft, status: event.target.value })}><option value="active">Active</option><option value="closed">Closed</option></select></label>
        <label className="full-span">Notes<textarea value={draft.notes || ""} onChange={(event) => setter({ ...draft, notes: event.target.value })} /></label>
      </>
    );
  }

  function slipDetails(slip) {
    if (!slip) return null;
    const employee = employees.find((item) => item.id === slip.employeeId) || {};
    const displayStatus = slip.generated === false ? "not_generated" : payrollDisplayStatus({ ...slip, generated: true });
    const reconciled = reconcilePayrollBreakdown(slip);
    const gross = payrollGross(slip);
    const rawNet = payrollRawNet(slip);
    return {
      slip,
      employee,
      displayStatus,
      staffName: slip.staffName || employee.fullName || "-",
      staffId: slip.employeeNo || employee.staffId || employee.employeeNo || "-",
      tin: slip.tin || employee.tin || "-",
      role: slip.role || employee.role || "-",
      department: slip.department || employee.department || "-",
      bank: [slip.bankName || employee.bankName, slip.bankAccount || employee.bankAccount].filter(Boolean).join(" - ") || "-",
      allowanceItems: reconciled.allowanceItems,
      deductionItems: reconciled.deductionItems,
      gross,
      rawNet,
      net: payrollNet(slip),
    };
  }

  function openPrintIframe(html, errorMessage = "Unable to initialize print view.") {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!frameDoc) {
      iframe.remove();
      notify("error", errorMessage);
      return;
    }
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();
    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        window.setTimeout(() => iframe.remove(), 1500);
      }
    }, 220);
  }

  async function savePayrollPrintSetup(config) {
    if (!canWritePayroll || !schoolId) return;
    const normalized = normalizePayrollPrintSetup(config, currentSchool || {});
    const docId = `${schoolId}${PAYROLL_PRINT_SETTING_SUFFIX}`;
    await setDoc(doc(db, "payrollSettings", docId), {
      schoolId,
      year: 0,
      itemType: "print_layout",
      name: "Payroll & Salary Slip Print Setup",
      amount: 0,
      config: normalized,
      updatedAt: serverTimestamp(),
      updatedBy: profile.uid,
      ...(savedPrintSetupDoc?.createdAt ? { createdAt: savedPrintSetupDoc.createdAt } : { createdAt: serverTimestamp() }),
    });
    recordActivity({
      action: "payroll.print_setup_saved",
      actor: profile,
      schoolId,
      entity: "payrollSettings",
      entityId: docId,
      details: {
        slipTemplate: normalized.slipTemplate,
        slipLayoutMode: normalized.slipLayoutMode,
        registerOrientation: normalized.registerOrientation,
        themeColor: normalized.accentColor,
      },
    });
  }

  function printSalarySlipsList(slipsToPrint, layoutMode = slipPrintLayout) {
    const sorted = [...(slipsToPrint || [])].sort((a, b) => (
      payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
      || String(a.staffName || "").localeCompare(String(b.staffName || ""))
    ));
    if (!sorted.length) {
      notify("error", "No salary slips available to print or download.");
      return;
    }
    const html = buildSalarySlipsPrintHtml({
      slips: sorted,
      employees,
      school: currentSchool || {},
      year,
      setup: printSetup,
      layoutModeOverride: layoutMode,
      previewMode: false,
      formatMoney: (val) => money.format(val || 0),
      formatDate,
      payrollStatusLabels,
      payrollDisplayStatus,
      reconcileBreakdown: reconcilePayrollBreakdown,
      payrollGross,
      payrollNet,
      payrollMonthIndex,
    });
    openPrintIframe(html, "Unable to initialize salary slips print view.");
  }

  function printFullPayrollReport(recordsToPrint, titleLabel = "") {
    const records = [...(recordsToPrint || [])].sort((a, b) => (
      payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
      || String(a.staffName || "").localeCompare(String(b.staffName || ""))
    ));
    if (!records.length) {
      notify("error", "No payroll records available to print.");
      return;
    }
    const heading = titleLabel || `${printSetup.registerTitle || "MONTHLY PAYROLL REGISTER"} · ${selectedPayrollMonth} ${year}`;
    const html = buildFullPayrollPrintHtml({
      records,
      employees,
      school: currentSchool || {},
      year,
      titleLabel: heading,
      setup: printSetup,
      previewMode: false,
      formatMoney: (val) => money.format(val || 0),
      formatDate,
      payrollStatusLabels,
      payrollDisplayStatus,
      payrollNet,
      payrollMonthIndex,
    });
    openPrintIframe(html, "Unable to initialize full payroll print view.");
  }

  function downloadPayrollWorkbook(mode = "summary") {
    const filteredPayrolls = (downloadMonthFilter === "all"
      ? payrolls
      : payrolls.filter((item) => item.month === downloadMonthFilter)
    ).slice().sort((a, b) => (
      payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
      || String(a.staffName || "").localeCompare(String(b.staffName || ""))
    ));
    const monthSuffix = downloadMonthFilter === "all" ? "all-months" : downloadMonthFilter.toLowerCase();

    if (mode === "employees") {
      const rows = [
        ["Staff ID", "Full Name", "Role", "Department", "Employment Type", "Sex", "Phone #", "TIN", "Basic Salary", "Bank", "Account #", "Status"],
        ...employees.map((item) => [
          item.staffId || item.employeeNo || item.tin || "",
          item.fullName || [item.firstName, item.secondName, item.lastName].filter(Boolean).join(" "),
          item.role || "",
          item.department || "",
          item.employmentType || "",
          item.sex || "",
          item.phone || "",
          item.tin || "",
          Number(item.basicSalary || 0),
          item.bankName || "",
          item.bankAccount || "",
          item.status === "inactive" ? "Inactive" : "Active",
        ]),
      ];
      const ws = XLSX.utils.aoa_to_sheet(safeExcelRows(rows));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Employees");
      XLSX.writeFile(wb, `payroll-employees-${year}.xlsx`, { bookType: "xlsx" });
      return;
    }

    if (mode === "bank_schedule") {
      const rows = [
        ["Month", "Employee Name", "Staff ID", "Bank Acronym", "Bank Account #", "Net Pay (TZS)", "Status", "Paid Date"],
        ...filteredPayrolls.map((item) => {
          const emp = employees.find((e) => e.id === item.employeeId);
          return [
            item.month || "",
            item.staffName || emp?.fullName || "",
            item.employeeNo || emp?.staffId || "",
            item.bankName || emp?.bankName || "",
            item.bankAccount || emp?.bankAccount || "",
            payrollNet(item),
            payrollStatusLabels[payrollDisplayStatus({ ...item, generated: true })] || item.status || "",
            formatDate(item.paidAt),
          ];
        }),
      ];
      const totalBankNet = filteredPayrolls.reduce((sum, item) => sum + payrollNet(item), 0);
      rows.push(["", "TOTAL DISBURSEMENT", "", "", "", totalBankNet, "", ""]);
      const ws = XLSX.utils.aoa_to_sheet(safeExcelRows(rows));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Bank Transfer");
      XLSX.writeFile(wb, `payroll-bank-transfer-${monthSuffix}-${year}.xlsx`, { bookType: "xlsx" });
      return;
    }

    if (mode === "contributions") {
      const rows = [
        ["Staff ID", "Employee Name", "Basic Salary", "Contributions Breakdown", "Total Deductions"],
        ...activeEmployees.map((emp) => {
          const assigned = employeeAssignedContributions(emp);
          const total = assigned.reduce((sum, item) => sum + item.computedAmount, 0);
          return [
            emp.staffId || emp.employeeNo || "",
            emp.fullName || "",
            Number(emp.basicSalary || 0),
            assigned.map((item) => `${item.acronym || item.name}: ${item.computedAmount}`).join("; ") || "-",
            total,
          ];
        }),
      ];
      const ws = XLSX.utils.aoa_to_sheet(safeExcelRows(rows));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Contributions");
      XLSX.writeFile(wb, `payroll-contributions-${year}.xlsx`, { bookType: "xlsx" });
      return;
    }

    const sumBasic = filteredPayrolls.reduce((sum, item) => sum + Number(item.basicSalary || 0), 0);
    const sumAllow = filteredPayrolls.reduce((sum, item) => sum + Number(item.allowances || 0), 0);
    const sumGross = sumBasic + sumAllow;
    const sumDed = filteredPayrolls.reduce((sum, item) => sum + Number(item.deductions || 0), 0);
    const sumNet = filteredPayrolls.reduce((sum, item) => sum + payrollNet(item), 0);

    const rows = [
      ["Month", "Employee", "Staff ID", "Role / Dept", "Bank", "Account #", "Basic Salary", "Allowances", "Gross Pay", "Deductions", "Net Pay", "Status", "Paid Date"],
      ...filteredPayrolls.map((item) => {
        const emp = employees.find((e) => e.id === item.employeeId);
        const basic = Number(item.basicSalary || 0);
        const allow = Number(item.allowances || 0);
        return [
          item.month || "",
          item.staffName || "",
          item.employeeNo || emp?.staffId || "",
          [item.role || emp?.role, item.department || emp?.department].filter(Boolean).join(" / "),
          item.bankName || emp?.bankName || "",
          item.bankAccount || emp?.bankAccount || "",
          basic,
          allow,
          basic + allow,
          Number(item.deductions || 0),
          payrollNet(item),
          payrollStatusLabels[payrollDisplayStatus({ ...item, generated: true })] || item.status || "",
          formatDate(item.paidAt),
        ];
      }),
      ["", "TOTAL", "", "", "", "", sumBasic, sumAllow, sumGross, sumDed, sumNet, "", ""],
    ];
    const worksheet = XLSX.utils.aoa_to_sheet(safeExcelRows(rows));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Payroll");
    XLSX.writeFile(workbook, `payroll-summary-${monthSuffix}-${year}.xlsx`, { bookType: "xlsx" });
  }

  const filteredSlips = useMemo(() => (
    payrolls
      .filter((item) => slipMonthFilter === "all" || item.month === slipMonthFilter)
      .slice()
      .sort((a, b) => (
        payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
        || String(a.staffName || "").localeCompare(String(b.staffName || ""))
      ))
  ), [payrolls, slipMonthFilter]);

  function selectedSlip() {
    return filteredSlips.find((item) => item.id === selectedSlipId) || filteredSlips[0] || null;
  }

  const visibleEmployees = employees.filter((item) => {
    const isInactive = item.status === "inactive";
    if (employeeStatusFilter === "active" && isInactive) return false;
    if (employeeStatusFilter === "inactive" && !isInactive) return false;
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return true;
    return [
      item.staffId,
      item.employeeNo,
      item.fullName,
      item.role,
      item.department,
      item.bankName,
      item.phone,
      item.tin,
    ].join(" ").toLowerCase().includes(q);
  });

  const visibleLoans = loans.filter((item) => {
    if (loanStatusFilter === "active" && item.status === "closed") return false;
    if (loanStatusFilter === "closed" && item.status !== "closed") return false;
    const q = loanSearch.trim().toLowerCase();
    if (!q) return true;
    return [
      employeeName(employees, item.employeeId, item.employeeName || ""),
      item.lender,
      item.notes,
    ].join(" ").toLowerCase().includes(q);
  });

  const visibleContribEmployees = activeEmployees.filter((employee) => {
    const q = contribSearch.trim().toLowerCase();
    if (!q) return true;
    return [
      employee.fullName,
      employee.staffId,
      employee.department,
      employeeContributionDisplay(employee),
    ].join(" ").toLowerCase().includes(q);
  });

  function payrollRowKey(item) {
    return item.id || `draft:${item.employeeId || item.staffName}:${item.month}`;
  }

  function payrollRecordsView() {
    const sortedPayrolls = [...visiblePayrolls].sort((a, b) => String(a.staffName || "").localeCompare(String(b.staffName || "")));
    const generatedInView = sortedPayrolls.filter((item) => item.generated);
    const selectedSet = new Set(selectedPayrollKeys);
    const selectedRows = sortedPayrolls.filter((item) => selectedSet.has(payrollRowKey(item)));
    const selectedUngenerated = selectedRows.filter((item) => !item.generated);
    const selectedPending = selectedRows.filter((item) => item.generated && payrollDisplayStatus(item) === "pending");
    const selectedGenerated = selectedRows.filter((item) => item.generated);
    const allSelected = sortedPayrolls.length > 0 && sortedPayrolls.every((item) => selectedSet.has(payrollRowKey(item)));
    const employeesMissingBank = activeEmployees.filter((emp) => !emp.bankName || !emp.bankAccount).length;

    return (
      <>
        <div className="payment-summary-strip payroll-summary-strip">
          <div><span>Gross pay</span><strong>{money.format(totalGross)}</strong></div>
          <div><span>Deductions</span><strong>{money.format(totalDeductions)}</strong></div>
          <div><span>Net payroll</span><strong>{money.format(totalNet)}</strong></div>
          <div><span>Paid net</span><strong>{money.format(paidNet)}</strong></div>
        </div>
        {(employeesMissingBank > 0 || (setupItems.length === 0 && previousYearSettings.length > 0)) && (
          <div className="payroll-banner payroll-banner-info">
            <span>
              {setupItems.length === 0 && previousYearSettings.length > 0
                ? `No salary setup or banks saved for ${year} yet (${previousYearSettings.length} found in ${Number(year) - 1}). `
                : ""}
              {employeesMissingBank > 0 ? `${employeesMissingBank} active employee(s) are missing bank details.` : ""}
            </span>
            {canWritePayroll && setupItems.length === 0 && previousYearSettings.length > 0 && (
              <button type="button" className="action-button secondary-button compact-button" onClick={importPreviousYearPayrollSetup} disabled={busyAction}>
                {busyAction ? <Loader small /> : <Sparkles size={14} />} Import {Number(year) - 1} setup
              </button>
            )}
          </div>
        )}
        <div className="grid">
          <Panel
            title={`Payroll run · ${selectedPayrollMonth} ${year}`}
            actions={(
              <div className="payroll-actions">
                {canWritePayroll && (
                  <>
                    <button
                      className="primary"
                      type="button"
                      onClick={() => openGeneratePayroll(selectedUngenerated.length > 0 ? selectedUngenerated : null)}
                      disabled={!schoolId || activeEmployees.length === 0 || (selectedUngenerated.length === 0 && ungeneratedCountInMonth === 0) || busyAction}
                    >
                      {busyAction ? <Loader small /> : <Sparkles size={17} />}{" "}
                      {selectedUngenerated.length > 0
                        ? `Generate selected (${selectedUngenerated.length})`
                        : `Generate payroll${ungeneratedCountInMonth > 0 ? ` (${ungeneratedCountInMonth})` : ""}`}
                    </button>
                    {(selectedPending.length > 0 || pendingGeneratedInMonth.length > 0) && (
                      <button
                        className="action-button secondary-button"
                        type="button"
                        onClick={() => markPayrollsPaidBatch(selectedPending.length > 0 ? selectedPending : pendingGeneratedInMonth)}
                        disabled={busyAction}
                      >
                        {busyAction ? <Loader small /> : <Check size={16} />}{" "}
                        {selectedPending.length > 0
                          ? `Mark selected paid (${selectedPending.length})`
                          : `Mark all paid (${pendingGeneratedInMonth.length})`}
                      </button>
                    )}
                    <button
                      className="action-button secondary-button"
                      type="button"
                      onClick={() => {
                        setFormError("");
                        setForm({ ...blankPayrollForm(), month: selectedPayrollMonth });
                        setShowManualPayrollModal(true);
                      }}
                      disabled={!schoolId}
                    >
                      <Plus size={16} /> Manual entry
                    </button>
                  </>
                )}
                <button
                  className="action-button secondary-button"
                  type="button"
                  onClick={() => printFullPayrollReport(
                    selectedRows.length > 0 ? selectedRows : sortedPayrolls,
                    `Payroll Register · ${selectedPayrollMonth} ${year}`,
                  )}
                  disabled={sortedPayrolls.length === 0}
                >
                  <Printer size={16} /> Print full payroll ({selectedRows.length > 0 ? selectedRows.length : sortedPayrolls.length})
                </button>
                <button
                  className="action-button secondary-button"
                  type="button"
                  onClick={() => printSalarySlipsList(selectedGenerated.length > 0 ? selectedGenerated : generatedInView)}
                  disabled={generatedInView.length === 0}
                >
                  <FileDown size={16} /> Print all slips ({selectedGenerated.length > 0 ? selectedGenerated.length : generatedInView.length})
                </button>
                {onNavigate && (
                  <button
                    className="action-button secondary-button"
                    type="button"
                    onClick={() => onNavigate("payroll_print_setup")}
                    title="Customize payroll register and salary slip PDF layout"
                  >
                    <SlidersHorizontal size={16} /> Print Setup
                  </button>
                )}
                <select value={monthFilter} onChange={(event) => setMonthFilter(event.target.value)}>
                  {monthOptions.map((month) => <option key={month} value={month}>{month}</option>)}
                </select>
                <select value={payrollStatusFilter} onChange={(event) => setPayrollStatusFilter(event.target.value)}>
                  <option value="all">All statuses</option>
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                  <option value="not_generated">Not generated</option>
                </select>
                <div className="search panel-search">
                  <Search size={16} />
                  <input placeholder="Search staff, bank, status" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
              </div>
            )}
          >
            {payrollError && <p className="error">{payrollError}</p>}
            <DataTable
              loading={payrollDataLoading}
              loadingText="Loading payroll records..."
              columns={[
                <input
                  key="sel-all"
                  type="checkbox"
                  aria-label="Select all payroll rows"
                  checked={allSelected}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedPayrollKeys(sortedPayrolls.map(payrollRowKey));
                    } else {
                      setSelectedPayrollKeys([]);
                    }
                  }}
                />,
                "Staff & Role",
                "Bank",
                "Basic",
                "Allowances",
                "Deductions",
                "Net Pay",
                "Status",
                "Paid Date",
                "Actions",
              ]}
              rows={sortedPayrolls.map((item) => {
                const key = payrollRowKey(item);
                const displayStatus = payrollDisplayStatus(item);
                const locked = isPayrollLocked(item) && !isSuperAdmin;
                const emp = employees.find((e) => e.id === item.employeeId) || {};
                const bankStr = [item.bankName || emp.bankName, item.bankAccount || emp.bankAccount].filter(Boolean).join(" · ") || "-";
                const roleStr = [item.role || emp.role, item.department || emp.department].filter(Boolean).join(" · ");
                return [
                  <input
                    key={key}
                    type="checkbox"
                    aria-label={`Select ${item.staffName || "employee"}`}
                    checked={selectedSet.has(key)}
                    onChange={(e) => {
                      setSelectedPayrollKeys((current) => (
                        e.target.checked ? [...new Set([...current, key])] : current.filter((k) => k !== key)
                      ));
                    }}
                  />,
                  <div className="payroll-staff-cell">
                    <strong>{item.staffName || "-"}</strong>
                    {roleStr && <small>{roleStr}</small>}
                  </div>,
                  bankStr,
                  money.format(Number(item.basicSalary || 0)),
                  money.format(Number(item.allowances || 0)),
                  money.format(Number(item.deductions || 0)),
                  <strong>{money.format(payrollNet(item))}</strong>,
                  item.generated
                    ? <span className={`status-pill status-${displayStatus}`}>{payrollStatusLabels[displayStatus] || displayStatus}{isPayrollLocked(item) ? " · Locked" : ""}</span>
                    : <span className="status-pill status-disabled">Not generated</span>,
                  item.generated ? formatDate(item.paidAt) : "-",
                  canWritePayroll ? (
                    item.generated ? (
                      <div className="table-actions">
                        {displayStatus === "pending" && !locked && (
                          <button className="icon-button" onClick={() => markPayrollPaid(item)} title="Mark as paid" disabled={busyAction}>
                            {busyAction ? <Loader small /> : <CheckCircle2 size={17} />}
                          </button>
                        )}
                        <button className="icon-button" onClick={() => setViewingPayroll(item)} title="View breakdown">
                          <ReceiptText size={17} />
                        </button>
                        <button className="icon-button" onClick={() => printSalarySlipsList([item])} title="Print slip">
                          <Printer size={17} />
                        </button>
                        {!locked && (
                          <>
                            <button className="icon-button" onClick={() => openPayrollEdit(item)} title="Edit payroll"><Pencil size={17} /></button>
                            <button className="icon-button danger-button" onClick={() => requestDeletePayroll(item)} title="Delete payroll"><Trash2 size={17} /></button>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="table-actions">
                        <button className="icon-button" onClick={() => setViewingPayroll(item)} title="Preview salary breakdown">
                          <ReceiptText size={17} />
                        </button>
                        <button
                          className="action-button secondary-button compact-button"
                          type="button"
                          onClick={() => generateSinglePayroll(item)}
                          disabled={busyAction}
                        >
                          {busyAction ? <Loader small /> : <Sparkles size={14} />} Generate
                        </button>
                      </div>
                    )
                  ) : (
                    <button className="icon-button" onClick={() => setViewingPayroll(item)} title="View breakdown"><ReceiptText size={17} /></button>
                  ),
                ];
              })}
            />
          </Panel>
        </div>
      </>
    );
  }

  return (
    <section className="payroll-page">
      {banner && (
        <div className={`payroll-banner ${banner.type === "error" ? "payroll-banner-error" : "payroll-banner-success"}`} role="status">
          <span>{banner.text}</span>
          <button type="button" className="icon-button" onClick={() => setBanner(null)} aria-label="Dismiss notification">
            <X size={15} />
          </button>
        </div>
      )}

      {confirmState && (
        <Modal title={confirmState.title} onClose={() => setConfirmState(null)}>
          <div className="form-stack">
            <p>{confirmState.message}</p>
            <div className="modal-actions">
              <button type="button" className="action-button secondary-button" onClick={() => setConfirmState(null)}>Cancel</button>
              <button
                type="button"
                className="action-button danger-button"
                onClick={async () => {
                  const fn = confirmState.onConfirm;
                  setConfirmState(null);
                  await fn();
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </Modal>
      )}

      {showManualPayrollModal && (
        <Modal title="Add manual payroll entry" onClose={() => { setShowManualPayrollModal(false); setFormError(""); }}>
          <form className="form-grid" onSubmit={savePayroll}>
            {formError && <p className="error full-span">{formError}</p>}
            {payrollFormFields(form, setForm)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save payroll entry</button>
          </form>
        </Modal>
      )}

      {editingPayroll && (
        <Modal title={`Edit payroll - ${editingPayroll.staffName || "-"}`} onClose={() => { setEditingPayroll(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={savePayrollEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {payrollFormFields(editingPayroll, setEditingPayroll)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save payroll</button>
          </form>
        </Modal>
      )}

      {viewingPayroll && (() => {
        const info = slipDetails(viewingPayroll);
        return (
          <Modal title={`Payroll breakdown - ${info.staffName}`} onClose={() => setViewingPayroll(null)}>
            <div className="salary-slip-preview" style={{ borderTop: `4px solid ${slipTheme.accent}` }}>
              <header>
                <div>
                  <strong>{info.staffName}</strong>
                  <span>{printSetup.slipTitle} · {viewingPayroll.month} {year} · Ref: {buildSlipReference(viewingPayroll, year)}</span>
                </div>
                <button className="action-button" type="button" onClick={() => printSalarySlipsList([viewingPayroll], "single")}>
                  <Printer size={17} /> Print / Save PDF
                </button>
              </header>
              <div className="slip-meta-grid">
                <div><span>Staff ID / TIN</span><strong>{info.staffId} · {info.tin}</strong></div>
                <div><span>Role / Dept</span><strong>{info.role} · {info.department}</strong></div>
                <div><span>Bank</span><strong>{info.bank}</strong></div>
                <div><span>Paid Date / Status</span><strong>{viewingPayroll.generated === false ? "-" : formatDate(viewingPayroll.paidAt)} · {payrollStatusLabels[info.displayStatus] || info.displayStatus}</strong></div>
              </div>
              <div className="slip-breakdown-grid">
                <table>
                  <thead><tr><th style={{ background: slipTheme.soft, color: slipTheme.dark }}>Earnings</th><th className="money-cell" style={{ background: slipTheme.soft, color: slipTheme.dark }}>Amount</th></tr></thead>
                  <tbody>
                    <tr><td>Basic Salary</td><td className="money-cell">{money.format(viewingPayroll.basicSalary || 0)}</td></tr>
                    {info.allowanceItems.map((a, idx) => (
                      <tr key={`${a.name}-${idx}`}><td>{a.name}</td><td className="money-cell">{money.format(a.amount || 0)}</td></tr>
                    ))}
                  </tbody>
                  <tfoot><tr><th>Gross Pay</th><th className="money-cell">{money.format(info.gross)}</th></tr></tfoot>
                </table>
                <table>
                  <thead><tr><th style={{ background: slipTheme.soft, color: slipTheme.dark }}>Deductions</th><th className="money-cell" style={{ background: slipTheme.soft, color: slipTheme.dark }}>Amount</th></tr></thead>
                  <tbody>
                    {info.deductionItems.length === 0 ? (
                      <tr><td>None</td><td className="money-cell">{money.format(0)}</td></tr>
                    ) : info.deductionItems.map((d, idx) => (
                      <tr key={`${d.label}-${idx}`}>
                        <td>{d.label}{printSetup.slipShowLoanBalance && d.remainingAfter !== undefined ? ` (Bal: ${money.format(d.remainingAfter)})` : ""}</td>
                        <td className="money-cell">{money.format(d.amount || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><th>Total Deductions</th><th className="money-cell">{money.format(viewingPayroll.deductions || 0)}</th></tr></tfoot>
                </table>
              </div>
              <footer>
                <div>
                  <span>Net pay ({printSetup.currencyCode})</span>
                  {printSetup.slipShowAmountInWords && <small className="slip-words-inline">{amountToWords(info.net, printSetup.currencyWords)}</small>}
                </div>
                <strong style={{ color: slipTheme.accent }}>{money.format(info.net)}</strong>
              </footer>
            </div>
          </Modal>
        );
      })()}

      {generatePayrollDraft && (
        <Modal title={`Generate payroll - ${generatePayrollDraft.month || selectedPayrollMonth}`} onClose={() => { setGeneratePayrollDraft(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={generatePayrollForMonth}>
            {formError && <p className="error full-span">{formError}</p>}
            <label>Month
              <select value={generatePayrollDraft.month || selectedPayrollMonth} onChange={(event) => setGeneratePayrollDraft({ ...generatePayrollDraft, month: event.target.value })}>
                {monthOptions.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <label>Paid date
              <input required type="date" value={generatePayrollDraft.paidDate || ""} onChange={(event) => setGeneratePayrollDraft({ ...generatePayrollDraft, paidDate: event.target.value })} />
            </label>
            <label className="full-span">Initial status
              <select value={generatePayrollDraft.statusMode || "auto"} onChange={(event) => setGeneratePayrollDraft({ ...generatePayrollDraft, statusMode: event.target.value })}>
                <option value="auto">Automatic (based on paid date)</option>
                <option value="pending">Pending (wait for disbursement approval)</option>
                <option value="paid">Paid immediately</option>
              </select>
            </label>
            <label className="checkbox-row full-span">
              <input
                type="checkbox"
                checked={Boolean(generatePayrollDraft.applyLoans)}
                onChange={(event) => setGeneratePayrollDraft({ ...generatePayrollDraft, applyLoans: event.target.checked })}
              />
              Apply monthly loan deductions to active loan balances automatically
            </label>
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Sparkles size={17} />} Generate payroll</button>
          </form>
        </Modal>
      )}

      {editingEmployee && (
        <Modal title={`Edit employee - ${editingEmployee.fullName || "-"}`} onClose={() => { setEditingEmployee(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveEmployeeEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {employeeFormFields(editingEmployee, setEditingEmployee)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save employee</button>
          </form>
        </Modal>
      )}

      {showEmployeeForm && (
        <Modal title="Add employee" onClose={() => { setShowEmployeeForm(false); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveEmployee}>
            {formError && <p className="error full-span">{formError}</p>}
            {employeeFormFields(employeeForm, setEmployeeForm)}
            <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save employee</button>
          </form>
        </Modal>
      )}

      {editingSetup && (
        <Modal title={`Edit setup - ${editingSetup.name || "-"}`} onClose={() => { setEditingSetup(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveSetupEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {setupFormFields(editingSetup, setEditingSetup)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save setup</button>
          </form>
        </Modal>
      )}

      {editingBank && (
        <Modal title={`Edit bank - ${editingBank.name || "-"}`} onClose={() => { setEditingBank(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveBankEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {bankFormFields(editingBank, setEditingBank)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save bank</button>
          </form>
        </Modal>
      )}

      {editingContribution && (
        <Modal title={`Edit contribution - ${editingContribution.name || "-"}`} onClose={() => { setEditingContribution(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveContributionEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {contributionFormFields(editingContribution, setEditingContribution)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save contribution</button>
          </form>
        </Modal>
      )}

      {showContributionForm && (
        <Modal title="Add contribution" onClose={() => { setShowContributionForm(false); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveContribution}>
            {formError && <p className="error full-span">{formError}</p>}
            {contributionFormFields(contributionForm, setContributionForm)}
            <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save contribution</button>
          </form>
          <div className="modal-actions full-span">
            <button className="secondary" type="button" onClick={() => setShowSavedContributions((current) => !current)}>
              <ReceiptText size={17} /> {showSavedContributions ? "Hide saved contributions" : "View saved contributions"}
            </button>
          </div>
          {showSavedContributions && (
            <DataTable loading={setupLoading} loadingText="Loading saved contributions..." columns={["Contribution name", "Acronym", "Type", "Mode", "Value", "Actions"]} rows={savedContributionItems.map((item) => [
              item.name || "-",
              item.acronym || "-",
              contributionTypeLabel(item),
              item.calculation === "percent" ? "%" : "Fixed amount",
              contributionValueLabel(item),
              canWritePayroll ? <div className="table-actions"><button className="icon-button" onClick={() => { setFormError(""); setEditingContribution(item); }} title="Edit contribution"><Pencil size={17} /></button><button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollSettings", item, item.name || "contribution")} title="Delete contribution"><Trash2 size={17} /></button></div> : "-",
            ])} />
          )}
        </Modal>
      )}

      {employeeContributionTarget && (
        <Modal title={`Add contribution - ${employeeContributionTarget.fullName || "-"}`} onClose={() => { setEmployeeContributionTarget(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveEmployeeContribution}>
            {formError && <p className="error full-span">{formError}</p>}
            <label className="full-span">Contribution
              <select value={employeeContributionForm.sourceContributionId || "manual"} onChange={(event) => updateEmployeeContributionSource(event.target.value)}>
                <option value="manual">Manual input</option>
                {availableContributionsForEmployee(employeeContributionTarget).map((item) => <option key={item.id} value={item.id}>{item.acronym || item.name} - {item.name}</option>)}
              </select>
            </label>
            {employeeContributionForm.sourceContributionId === "manual" && (
              <>
                <label>Contribution name<input required value={employeeContributionForm.name || ""} onChange={(event) => setEmployeeContributionForm({ ...employeeContributionForm, name: event.target.value })} /></label>
                <label>Acronym<input required value={employeeContributionForm.acronym || ""} onChange={(event) => setEmployeeContributionForm({ ...employeeContributionForm, acronym: event.target.value.toUpperCase() })} /></label>
                <label className="full-span">Description<input value={employeeContributionForm.description || ""} onChange={(event) => setEmployeeContributionForm({ ...employeeContributionForm, description: event.target.value })} /></label>
              </>
            )}
            {employeeContributionForm.sourceContributionId !== "manual" && (
              <>
                <label>Contribution name<input readOnly value={employeeContributionForm.name || ""} /></label>
                <label>Acronym<input readOnly value={employeeContributionForm.acronym || ""} /></label>
                <label className="full-span">Description<input readOnly value={employeeContributionForm.description || ""} /></label>
              </>
            )}
            <label>Amount<input required type="number" min="1" value={employeeContributionForm.amount ?? ""} onChange={(event) => setEmployeeContributionForm({ ...employeeContributionForm, amount: event.target.value })} /></label>
            <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save employee contribution</button>
          </form>
        </Modal>
      )}

      {managingContribEmployee && (() => {
        const assigned = employeeAssignedContributions(managingContribEmployee);
        return (
          <Modal title={`Manage contributions - ${managingContribEmployee.fullName}`} onClose={() => { setManagingContribEmployee(null); setEditingDirectContrib(null); setFormError(""); }}>
            <div className="form-stack">
              {formError && <p className="error">{formError}</p>}
              <DataTable
                loading={setupLoading || employeeContributionsLoading}
                loadingText="Loading employee contributions..."
                columns={["Contribution", "Kind", "Amount", "Actions"]}
                rows={assigned.map((item) => [
                  `${item.acronym ? `${item.acronym} - ` : ""}${item.name || "-"}`,
                  item.automatic ? "Mandatory (Auto)" : "Optional / Direct",
                  money.format(item.computedAmount || 0),
                  item.automatic ? (
                    <span className="empty-inline">Rule-managed</span>
                  ) : canWritePayroll ? (
                    <div className="table-actions">
                      <button className="icon-button" type="button" onClick={() => { setFormError(""); setEditingDirectContrib({ ...item }); }} title="Edit"><Pencil size={16} /></button>
                      <button className="icon-button danger-button" type="button" onClick={() => requestDeletePayrollDoc("payrollContributions", item, item.name || "contribution")} title="Remove"><Trash2 size={16} /></button>
                    </div>
                  ) : "-",
                ])}
              />
              {editingDirectContrib && (
                <form className="form-grid" onSubmit={saveDirectContributionEdit}>
                  <label>Name<input required value={editingDirectContrib.name || ""} onChange={(e) => setEditingDirectContrib({ ...editingDirectContrib, name: e.target.value })} /></label>
                  <label>Acronym<input required value={editingDirectContrib.acronym || ""} onChange={(e) => setEditingDirectContrib({ ...editingDirectContrib, acronym: e.target.value.toUpperCase() })} /></label>
                  <label>Amount<input required type="number" min="1" value={editingDirectContrib.amount ?? ""} onChange={(e) => setEditingDirectContrib({ ...editingDirectContrib, amount: e.target.value })} /></label>
                  <div className="row-actions full-span">
                    <button className="primary action-button" type="submit" disabled={busyAction}>{busyAction ? <Loader small /> : null} Save change</button>
                    <button className="action-button secondary-button" type="button" onClick={() => setEditingDirectContrib(null)}>Cancel</button>
                  </div>
                </form>
              )}
              {canWritePayroll && (
                <div className="modal-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      const target = managingContribEmployee;
                      setManagingContribEmployee(null);
                      openEmployeeContribution(target);
                    }}
                  >
                    <Plus size={16} /> Add contribution to {managingContribEmployee.firstName || "employee"}
                  </button>
                </div>
              )}
            </div>
          </Modal>
        );
      })()}

      {editingLoan && (
        <Modal title={`Edit loan - ${editingLoan.lender || "-"}`} onClose={() => { setEditingLoan(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveLoanEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {loanFormFields(editingLoan, setEditingLoan)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save loan</button>
          </form>
        </Modal>
      )}

      {loanPaymentTarget && (
        <Modal title={`Record loan payment - ${loanPaymentTarget.lender}`} onClose={() => { setLoanPaymentTarget(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={recordLoanPayment}>
            {formError && <p className="error full-span">{formError}</p>}
            <div className="payroll-live-net full-span">
              <span>Remaining balance</span>
              <strong>{money.format(loanRemainingBalance(loanPaymentTarget))}</strong>
            </div>
            <label className="full-span">Payment amount (TZS)
              <input
                required
                type="number"
                min="1"
                max={loanRemainingBalance(loanPaymentTarget)}
                value={loanPaymentAmount}
                onChange={(event) => setLoanPaymentAmount(event.target.value)}
              />
            </label>
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Wallet size={17} />} Record repayment</button>
          </form>
        </Modal>
      )}

      {view === "payroll_dashboard" && (() => {
        const monthGenerated = allMonthPayrollRows.filter((item) => item.generated);
        return (
          <>
            <div className="overview-hero payroll-hero">
              <div>
                <span><BadgeDollarSign size={17} /> {currentSchool?.name ? `${currentSchool.name} · ` : ""}Payroll workspace · {selectedPayrollMonth} {year}</span>
                <h2>{money.format(monthGenerated.reduce((sum, item) => sum + payrollNet(item), 0))}</h2>
                <p>
                  {monthGenerated.length} of {activeEmployees.length} active employees generated ·{" "}
                  {monthGenerated.filter((item) => payrollDisplayStatus(item) === "paid").length} paid ·{" "}
                  {pendingGeneratedInMonth.length} pending
                </p>
              </div>
              <div className="payroll-hero-controls">
                <select value={monthFilter} onChange={(event) => setMonthFilter(event.target.value)} aria-label="Select dashboard month">
                  {monthOptions.map((month) => <option key={month} value={month}>{month}</option>)}
                </select>
                {onNavigate && (
                  <button type="button" className="primary" onClick={() => onNavigate("payroll_records")}>
                    <Banknote size={17} /> Open Payroll Run
                  </button>
                )}
                <button
                  type="button"
                  className="action-button secondary-button"
                  onClick={() => printFullPayrollReport(monthGenerated.length ? monthGenerated : allMonthPayrollRows, `Payroll Register · ${selectedPayrollMonth} ${year}`)}
                  disabled={allMonthPayrollRows.length === 0}
                >
                  <Printer size={16} /> Print Payroll
                </button>
                <button
                  type="button"
                  className="action-button secondary-button"
                  onClick={() => printSalarySlipsList(monthGenerated)}
                  disabled={monthGenerated.length === 0}
                >
                  <FileDown size={16} /> All Slips ({monthGenerated.length})
                </button>
                <div className="overview-meter" style={{ "--progress": `${Math.min((monthGenerated.length / Math.max(activeEmployees.length, 1)) * 100, 100)}%` }}>
                  <strong>{activeEmployees.length}</strong>
                  <span>Employees</span>
                </div>
              </div>
            </div>

            {setupItems.length === 0 && previousYearSettings.length > 0 && canWritePayroll && (
              <div className="payroll-banner payroll-banner-info">
                <span>No banks or salary setup rules saved for {year} yet ({previousYearSettings.length} available from {Number(year) - 1}).</span>
                <button type="button" className="action-button secondary-button compact-button" onClick={importPreviousYearPayrollSetup} disabled={busyAction}>
                  {busyAction ? <Loader small /> : <Sparkles size={14} />} Import {Number(year) - 1} setup & loans
                </button>
              </div>
            )}

            <div className="stats-grid">
              <div className="stat"><UsersRound /><span>Active employees</span><strong>{activeEmployees.length}</strong><small>{inactiveEmployees.length} inactive</small></div>
              <div className="stat"><ReceiptText /><span>Salary setup</span><strong>{salarySetupItems.length}</strong><small>{salarySetupItems.filter((item) => item.required).length} automatic items</small></div>
              <div className="stat"><CircleDollarSign /><span>Mandatory contributions</span><strong>{money.format(totalMandatoryContributions)}</strong><small>{mandatoryContributionItems.length} saved rules</small></div>
              <div className="stat"><BadgeDollarSign /><span>Active loans</span><strong>{activeLoans.length}</strong><small>{money.format(activeLoans.reduce((sum, item) => sum + loanRemainingBalance(item), 0))} outstanding</small></div>
            </div>

            <div className="two-col payroll-grid">
              <Panel title={`Bank disbursement (${selectedPayrollMonth})`}>
                <DataTable
                  loading={payrollDataLoading}
                  loadingText="Loading bank disbursements..."
                  columns={["Bank", "Staff", "Total Net", "Paid"]}
                  rows={bankDisbursements.map((item) => [
                    item.bank,
                    item.count,
                    money.format(item.net),
                    money.format(item.paidNet),
                  ])}
                />
              </Panel>

              <Panel
                title={`Salary slips (${selectedPayrollMonth})`}
                actions={onNavigate ? <button type="button" className="action-button secondary-button" onClick={() => onNavigate("payroll_slips")}>View all slips</button> : null}
              >
                <DataTable
                  loading={payrollDataLoading}
                  loadingText="Loading salary slips..."
                  columns={["Employee", "Gross", "Deductions", "Net", "Status"]}
                  rows={monthGenerated.slice(0, 8).map((item) => {
                    const st = payrollDisplayStatus(item);
                    return [
                      item.staffName || "-",
                      money.format(payrollGross(item)),
                      money.format(item.deductions || 0),
                      money.format(payrollNet(item)),
                      <span className={`status-pill status-${st}`}>{payrollStatusLabels[st] || st}</span>,
                    ];
                  })}
                />
              </Panel>
            </div>
          </>
        );
      })()}

      {view === "payroll_employees" && (
        <div className="grid">
          <Panel
            title={`Employees (${visibleEmployees.length})`}
            actions={(
              <div className="payroll-actions">
                <select value={employeeStatusFilter} onChange={(e) => setEmployeeStatusFilter(e.target.value)}>
                  <option value="all">All ({employees.length})</option>
                  <option value="active">Active ({activeEmployees.length})</option>
                  <option value="inactive">Inactive ({inactiveEmployees.length})</option>
                </select>
                <div className="search panel-search">
                  <Search size={16} />
                  <input placeholder="Search name, ID, TIN, role, bank" value={employeeSearch} onChange={(e) => setEmployeeSearch(e.target.value)} />
                </div>
                {canWritePayroll && (
                  <button className="primary" type="button" onClick={() => { setFormError(""); setShowEmployeeForm(true); }} disabled={!schoolId}>
                    <Plus size={17} /> Add employee
                  </button>
                )}
              </div>
            )}
          >
            {employeesError && <p className="error">{employeesError}</p>}
            <DataTable
              loading={payrollDataLoading}
              loadingText="Loading employees..."
              columns={["Staff ID", "Staff name", "Role / Dept", "Type", "Bank & Account", "Basic Salary", "Est. Net Pay", "Status", "Actions"]}
              rows={visibleEmployees.map((item) => {
                const isInactive = item.status === "inactive";
                const estDraft = payrollDraftForEmployee(item, selectedPayrollMonth);
                return [
                  item.staffId || item.employeeNo || item.tin || "-",
                  <div className="payroll-staff-cell">
                    <strong>{item.fullName || [item.firstName, item.secondName, item.lastName].filter(Boolean).join(" ") || "-"}</strong>
                    {item.phone && <small>{item.phone}{item.tin ? ` · TIN: ${item.tin}` : ""}</small>}
                  </div>,
                  [item.role, item.department].filter(Boolean).join(" · ") || "-",
                  item.employmentType || "Permanent",
                  [item.bankName, item.bankAccount].filter(Boolean).join(" - ") || "-",
                  money.format(item.basicSalary || 0),
                  <strong>{money.format(payrollNet(estDraft))}</strong>,
                  <span className={`status-pill ${isInactive ? "status-disabled" : "status-approved"}`}>{isInactive ? "Inactive" : "Active"}</span>,
                  canWritePayroll ? (
                    <div className="table-actions">
                      <button className="icon-button" onClick={() => openEditEmployeeModal(item)} title="Edit employee"><Pencil size={17} /></button>
                      <button
                        className="icon-button"
                        onClick={() => toggleEmployeeStatus(item)}
                        title={isInactive ? "Activate employee" : "Deactivate employee"}
                      >
                        {isInactive ? <UserCheck size={17} /> : <UserX size={17} />}
                      </button>
                      <button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollEmployees", item, item.fullName || "employee")} title="Delete employee"><Trash2 size={17} /></button>
                    </div>
                  ) : "-",
                ];
              })}
            />
          </Panel>
        </div>
      )}

      {view === "payroll_setup" && (
        <div className="two-col payroll-grid">
          {canWritePayroll && (
            <Panel title={`Salary setup - ${year}`}>
              <form className="form-grid" onSubmit={saveSetup}>
                {formError && <p className="error full-span">{formError}</p>}
                {setupFormFields(setupForm, setSetupForm)}
                <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save setup</button>
              </form>
            </Panel>
          )}
          <Panel
            title="Salary setup"
            className={canWritePayroll ? "" : "full-span"}
            actions={canWritePayroll ? (
              <div className="payroll-actions">
                {salarySetupItems.length === 0 && (previousYearSettings.some((i) => !["bank", "contribution"].includes(i.itemType)) || previousYearEmployeeContributions.length > 0 || previousYearActiveLoans.length > 0) && (
                  <button type="button" className="action-button secondary-button compact-button" onClick={importPreviousYearPayrollSetup} disabled={busyAction}>
                    {busyAction ? <Loader small /> : <Sparkles size={14} />} Import {Number(year) - 1} setup
                  </button>
                )}
                {nextYearIsAvailable && (
                  <button type="button" className="primary compact-button" onClick={requestRegisterPayrollNextYear} disabled={!schoolId || busyAction}>
                    {busyAction ? <Loader small /> : <Plus size={14} />} Register payroll setup in {nextAcademicYear}
                  </button>
                )}
                {isSuperAdmin && transferTargetSchools.length > 0 && (
                  <button
                    type="button"
                    className="action-button secondary-button compact-button"
                    onClick={() => {
                      setFormError("");
                      setPayrollTransferTargetId(transferTargetSchools[0]?.id || "");
                      setPayrollTransferOpen(true);
                    }}
                    disabled={!schoolId || busyAction}
                  >
                    <ArrowRight size={14} /> Transfer setup
                  </button>
                )}
              </div>
            ) : null}
          >
            {setupError && <p className="error">{setupError}</p>}
            <DataTable loading={payrollDataLoading} loadingText="Loading salary setup..." columns={["Name", "Type", "Calculation", "Amount", "Auto", "Actions"]} rows={salarySetupItems.map((item) => [
              item.name || "-",
              salarySetupTypes[item.itemType] || item.itemType || "-",
              item.calculation === "percent" ? `Percent (${item.calcBase === "gross" ? "Gross" : "Basic"})` : "Fixed",
              item.calculation === "percent" ? `${Number(item.amount || 0)}%` : money.format(item.amount || 0),
              item.required ? "Yes" : "No",
              canWritePayroll ? <div className="table-actions"><button className="icon-button" onClick={() => { setFormError(""); setEditingSetup(item); }} title="Edit setup"><Pencil size={17} /></button><button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollSettings", item, item.name || "setup")} title="Delete setup"><Trash2 size={17} /></button></div> : "-",
            ])} />
          </Panel>
        </div>
      )}

      {view === "payroll_banks" && (
        <div className="two-col payroll-grid">
          {canWritePayroll && (
            <Panel title="Bank setup">
              <form className="form-grid" onSubmit={saveBank}>
                {formError && <p className="error full-span">{formError}</p>}
                {bankFormFields(bankForm, setBankForm)}
                <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save bank</button>
              </form>
            </Panel>
          )}
          <Panel
            title="Banks"
            className={canWritePayroll ? "" : "full-span"}
            actions={canWritePayroll && yearBanks.length === 0 && previousYearSettings.some((i) => i.itemType === "bank") ? (
              <button type="button" className="action-button secondary-button compact-button" onClick={importPreviousYearPayrollSetup} disabled={busyAction}>
                {busyAction ? <Loader small /> : <Sparkles size={14} />} Import {Number(year) - 1} banks
              </button>
            ) : null}
          >
            {setupError && <p className="error">{setupError}</p>}
            <DataTable loading={payrollDataLoading} loadingText="Loading banks..." columns={["Full bank name", "Acronym", "Actions"]} rows={payrollBanks.map((item) => [
              item.bankFullName || item.name || "-",
              item.acronym || item.bankCode || item.shortName || item.bankShortName || "-",
              canWritePayroll && Number(item.year) === Number(year) ? <div className="table-actions"><button className="icon-button" onClick={() => { setFormError(""); setEditingBank(item); }} title="Edit bank"><Pencil size={17} /></button><button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollSettings", item, item.name || "bank")} title="Delete bank"><Trash2 size={17} /></button></div> : "-",
            ])} />
          </Panel>
        </div>
      )}

      {view === "payroll_contributions" && (
        <div className="grid">
          <Panel
            title="Employee contributions"
            actions={(
              <div className="payroll-actions">
                <div className="search panel-search">
                  <Search size={16} />
                  <input placeholder="Search staff or contribution" value={contribSearch} onChange={(e) => setContribSearch(e.target.value)} />
                </div>
                {canWritePayroll && (
                  <button className="primary" type="button" onClick={() => { setFormError(""); setShowContributionForm(true); }} disabled={!schoolId}>
                    <Plus size={17} /> Contribution rules ({savedContributionItems.length})
                  </button>
                )}
              </div>
            )}
          >
            {(setupError || employeeContributionsError) && <p className="error">{setupError || employeeContributionsError}</p>}
            <DataTable loading={payrollDataLoading} loadingText="Loading contributions..." columns={["Staff name", "Basic Salary", "Contributions", "Total deductions", "Actions"]} rows={visibleContribEmployees.map((employee) => {
              const assignedContributions = employeeAssignedContributions(employee);
              const total = assignedContributions.reduce((sum, item) => sum + item.computedAmount, 0);
              return [
                employee.fullName || [employee.firstName, employee.secondName, employee.lastName].filter(Boolean).join(" ") || "-",
                money.format(employee.basicSalary || 0),
                employeeContributionDisplay(employee),
                money.format(total),
                canWritePayroll ? (
                  <div className="table-actions">
                    <button className="icon-button" type="button" onClick={() => openEmployeeContribution(employee)} title="Add contribution"><Plus size={17} /></button>
                    <button className="icon-button" type="button" onClick={() => { setFormError(""); setManagingContribEmployee(employee); }} title="Manage contributions"><SlidersHorizontal size={17} /></button>
                  </div>
                ) : "-",
              ];
            })} />
          </Panel>
        </div>
      )}

      {view === "payroll_loans" && (
        <>
          <div className="payment-summary-strip payroll-summary-strip">
            <div><span>Total principal</span><strong>{money.format(loans.reduce((sum, item) => sum + Number(item.principal || 0), 0))}</strong></div>
            <div><span>Total repaid</span><strong>{money.format(loans.reduce((sum, item) => sum + Number(item.paidAmount || 0), 0))}</strong></div>
            <div><span>Outstanding balance</span><strong>{money.format(activeLoans.reduce((sum, item) => sum + loanRemainingBalance(item), 0))}</strong></div>
            <div><span>Monthly deductions</span><strong>{money.format(activeLoans.reduce((sum, item) => sum + Math.min(Number(item.monthlyDeduction || 0), loanRemainingBalance(item)), 0))}</strong></div>
          </div>
          <div className="two-col payroll-grid">
            {canWritePayroll && (
              <Panel title="Register loan">
                <form className="form-grid" onSubmit={saveLoan}>
                  {formError && <p className="error full-span">{formError}</p>}
                  {loanFormFields(loanForm, setLoanForm)}
                  <button className="primary full-span" disabled={!schoolId || activeEmployees.length === 0 || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save loan</button>
                </form>
              </Panel>
            )}
            <Panel
              title="Loans"
              className={canWritePayroll ? "" : "full-span"}
              actions={(
                <div className="payroll-actions">
                  <select value={loanStatusFilter} onChange={(e) => setLoanStatusFilter(e.target.value)}>
                    <option value="all">All ({loans.length})</option>
                    <option value="active">Active ({activeLoans.length})</option>
                    <option value="closed">Closed ({loans.length - activeLoans.length})</option>
                  </select>
                  <div className="search panel-search">
                    <Search size={16} />
                    <input placeholder="Search employee or lender" value={loanSearch} onChange={(e) => setLoanSearch(e.target.value)} />
                  </div>
                </div>
              )}
            >
              {loansError && <p className="error">{loansError}</p>}
              <DataTable loading={payrollDataLoading} loadingText="Loading loans..." columns={["Employee", "Lender", "Principal", "Paid", "Balance", "Monthly", "Status", "Actions"]} rows={visibleLoans.map((item) => {
                const balance = loanRemainingBalance(item);
                return [
                  employeeName(employees, item.employeeId, item.employeeName || "-"),
                  item.lender || "-",
                  money.format(item.principal || 0),
                  money.format(item.paidAmount || 0),
                  money.format(balance),
                  money.format(item.monthlyDeduction || 0),
                  <span className={`status-pill status-${item.status === "closed" ? "disabled" : "approved"}`}>{loanStatusLabels[item.status] || item.status || "Active"}</span>,
                  canWritePayroll ? (
                    <div className="table-actions">
                      {balance > 0 && item.status !== "closed" && (
                        <button
                          className="icon-button"
                          onClick={() => { setFormError(""); setLoanPaymentTarget(item); setLoanPaymentAmount(String(Math.min(Number(item.monthlyDeduction || balance), balance))); }}
                          title="Record repayment"
                        >
                          <Wallet size={17} />
                        </button>
                      )}
                      <button className="icon-button" onClick={() => { setFormError(""); setEditingLoan({ ...item, startDate: dateInputValue(item.startAt) || todayDate() }); }} title="Edit loan"><Pencil size={17} /></button>
                      <button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollLoans", item, item.lender || "loan")} title="Delete loan"><Trash2 size={17} /></button>
                    </div>
                  ) : "-",
                ];
              })} />
            </Panel>
          </div>
        </>
      )}

      {view === "payroll_slips" && (() => {
        const slip = selectedSlip();
        const info = slipDetails(slip);
        return (
          <div className="grid">
            <Panel
              title={`Salary slips (${filteredSlips.length})`}
              actions={(
                <div className="payroll-actions">
                  <select value={slipMonthFilter} onChange={(event) => { setSlipMonthFilter(event.target.value); setSelectedSlipId(""); }}>
                    <option value="all">All months ({payrolls.length})</option>
                    {monthOptions.map((m) => {
                      const count = payrolls.filter((p) => p.month === m).length;
                      return <option key={m} value={m}>{m}{count > 0 ? ` (${count})` : ""}</option>;
                    })}
                  </select>
                  <select value={selectedSlipId} onChange={(event) => setSelectedSlipId(event.target.value)}>
                    <option value="">Select employee slip</option>
                    {filteredSlips.map((item) => <option key={item.id} value={item.id}>{item.staffName} - {item.month}</option>)}
                  </select>
                  <select value={slipPrintLayout} onChange={(event) => setSlipPrintLayout(event.target.value)} aria-label="PDF print layout">
                    <option value="single">1 Slip / Page</option>
                    <option value="two_per_page">2 Slips / Page</option>
                  </select>
                  {filteredSlips.length > 0 && (
                    <button className="primary" type="button" onClick={() => printSalarySlipsList(filteredSlips, slipPrintLayout)}>
                      <Printer size={16} /> Download / Print ALL Slips ({filteredSlips.length})
                    </button>
                  )}
                  {onNavigate && (
                    <button className="action-button secondary-button" type="button" onClick={() => onNavigate("payroll_print_setup")}>
                      <SlidersHorizontal size={16} /> Print &amp; Slip Setup
                    </button>
                  )}
                </div>
              )}
            >
              {slip && info ? (
                <div className="two-col payroll-grid">
                  <div className="salary-slip-preview" style={{ borderTop: `4px solid ${slipTheme.accent}` }}>
                    <header>
                      <div className="slip-preview-brand">
                        {printSetup.showSchoolLogo && safeImageUrl(currentSchool?.logoURL) && (
                          <img className="slip-preview-logo" src={safeImageUrl(currentSchool.logoURL)} alt="" />
                        )}
                        <div>
                          <strong>{currentSchool?.name || "School"}</strong>
                          <span>{printSetup.slipTitle} · {slip.month} {year} · Ref: {buildSlipReference(slip, year)}</span>
                        </div>
                      </div>
                      <button className="action-button" type="button" onClick={() => printSalarySlipsList([slip], "single")}>
                        <FileDown size={17} /> Print / PDF Slip
                      </button>
                    </header>
                    <div className="slip-meta-grid">
                      <div><span>Employee</span><strong>{info.staffName}</strong></div>
                      <div><span>Staff ID / TIN</span><strong>{info.staffId} · {info.tin}</strong></div>
                      <div><span>Role / Dept</span><strong>{info.role} · {info.department}</strong></div>
                      <div><span>Bank</span><strong>{info.bank}</strong></div>
                      <div><span>Paid Date / Status</span><strong>{formatDate(slip.paidAt)} · {payrollStatusLabels[info.displayStatus] || info.displayStatus}</strong></div>
                    </div>
                    <div className="slip-breakdown-grid">
                      <table>
                        <thead><tr><th style={{ background: slipTheme.soft, color: slipTheme.dark }}>Earnings</th><th className="money-cell" style={{ background: slipTheme.soft, color: slipTheme.dark }}>Amount</th></tr></thead>
                        <tbody>
                          <tr><td>Basic Salary</td><td className="money-cell">{money.format(slip.basicSalary || 0)}</td></tr>
                          {info.allowanceItems.map((a, idx) => (
                            <tr key={`${a.name}-${idx}`}><td>{a.name}</td><td className="money-cell">{money.format(a.amount || 0)}</td></tr>
                          ))}
                        </tbody>
                        <tfoot><tr><th>Gross Pay</th><th className="money-cell">{money.format(info.gross)}</th></tr></tfoot>
                      </table>
                      <table>
                        <thead><tr><th style={{ background: slipTheme.soft, color: slipTheme.dark }}>Deductions</th><th className="money-cell" style={{ background: slipTheme.soft, color: slipTheme.dark }}>Amount</th></tr></thead>
                        <tbody>
                          {info.deductionItems.length === 0 ? (
                            <tr><td>No deductions</td><td className="money-cell">{money.format(0)}</td></tr>
                          ) : info.deductionItems.map((d, idx) => (
                            <tr key={`${d.label}-${idx}`}>
                              <td>{d.label}{printSetup.slipShowLoanBalance && d.remainingAfter !== undefined ? ` (Bal: ${money.format(d.remainingAfter)})` : ""}</td>
                              <td className="money-cell">{money.format(d.amount || 0)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot><tr><th>Total Deductions</th><th className="money-cell">{money.format(slip.deductions || 0)}</th></tr></tfoot>
                      </table>
                    </div>
                    <footer>
                      <div>
                        <span>Net pay ({printSetup.currencyCode})</span>
                        {printSetup.slipShowAmountInWords && <small className="slip-words-inline">{amountToWords(info.net, printSetup.currencyWords)}</small>}
                      </div>
                      <strong style={{ color: slipTheme.accent }}>{money.format(info.net)}</strong>
                    </footer>
                  </div>
                  <div className="slip-employee-list">
                    <div className="slip-list-head">
                      <strong>Employees in filter ({filteredSlips.length})</strong>
                      <small>Click any row to preview</small>
                    </div>
                    <div className="slip-list-scroll">
                      {filteredSlips.map((item) => {
                        const isActive = slip?.id === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`slip-list-item${isActive ? " active" : ""}`}
                            onClick={() => setSelectedSlipId(item.id)}
                          >
                            <div>
                              <strong>{item.staffName}</strong>
                              <span>{item.month} · {item.bankName || "-"}</span>
                            </div>
                            <strong>{money.format(payrollNet(item))}</strong>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : payrollDataLoading ? (
                <div className="loading-state-box">
                  <Loader />
                  <span>Loading salary slips...</span>
                </div>
              ) : (
                <div className="payroll-banner payroll-banner-info">
                  <span>No salary slips generated for {slipMonthFilter === "all" ? year : slipMonthFilter}. Select another month or generate payroll first.</span>
                  {payrolls.length > 0 && slipMonthFilter !== "all" && (
                    <button type="button" className="action-button secondary-button compact-button" onClick={() => setSlipMonthFilter("all")}>
                      Show all months ({payrolls.length})
                    </button>
                  )}
                </div>
              )}
            </Panel>
          </div>
        );
      })()}

      {view === "payroll_print_setup" && (
        <PayrollPrintSetup
          key={schoolId || "none"}
          schoolId={schoolId}
          currentSchool={currentSchool}
          year={year}
          monthOptions={monthOptions}
          payrolls={payrolls}
          employees={employees}
          savedSetup={savedPrintSetupDoc?.config || savedPrintSetupDoc || null}
          canWrite={canWritePayroll}
          onSaveSetup={savePayrollPrintSetup}
          onPrintHtml={openPrintIframe}
          encodeLogoFile={logoFileToDataUrl}
          formatMoney={(val) => money.format(val || 0)}
          formatDate={formatDate}
          payrollStatusLabels={payrollStatusLabels}
          payrollDisplayStatus={payrollDisplayStatus}
          reconcileBreakdown={reconcilePayrollBreakdown}
          payrollGross={payrollGross}
          payrollNet={payrollNet}
          payrollMonthIndex={payrollMonthIndex}
        />
      )}

      {view === "payroll_downloads" && (() => {
        const dlPayrolls = downloadMonthFilter === "all"
          ? payrolls
          : payrolls.filter((item) => item.month === downloadMonthFilter);
        const dlTitle = downloadMonthFilter === "all"
          ? `${printSetup.registerTitle || "FULL PAYROLL REGISTER"} · All Months ${year}`
          : `${printSetup.registerTitle || "PAYROLL REGISTER"} · ${downloadMonthFilter} ${year}`;
        return (
          <Panel
            title="Payroll downloads & PDF reports"
            actions={(
              <div className="payroll-actions">
                <select value={downloadMonthFilter} onChange={(e) => setDownloadMonthFilter(e.target.value)}>
                  <option value="all">All months ({year})</option>
                  {monthOptions.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <select value={slipPrintLayout} onChange={(e) => setSlipPrintLayout(e.target.value)} aria-label="Slip layout">
                  <option value="single">1 Slip / Page</option>
                  <option value="two_per_page">2 Slips / Page</option>
                </select>
                {onNavigate && (
                  <button className="action-button secondary-button" type="button" onClick={() => onNavigate("payroll_print_setup")}>
                    <SlidersHorizontal size={16} /> Print &amp; Slip Setup
                  </button>
                )}
              </div>
            )}
          >
            <div className="page-actions">
              <button className="primary" type="button" onClick={() => printFullPayrollReport(dlPayrolls, dlTitle)} disabled={dlPayrolls.length === 0}>
                <Printer size={17} /> Print / Save Full Payroll PDF ({dlPayrolls.length})
              </button>
              <button className="primary" type="button" onClick={() => printSalarySlipsList(dlPayrolls, slipPrintLayout)} disabled={dlPayrolls.length === 0}>
                <FileDown size={17} /> Download / Print All Salary Slips PDF ({dlPayrolls.length})
              </button>
              <button className="button-link" type="button" onClick={() => downloadPayrollWorkbook("summary")} disabled={dlPayrolls.length === 0}>
                <Download size={17} /> Payroll summary Excel
              </button>
              <button className="button-link" type="button" onClick={() => downloadPayrollWorkbook("bank_schedule")} disabled={dlPayrolls.length === 0}>
                <Landmark size={17} /> Bank transfer schedule Excel
              </button>
              <button className="button-link" type="button" onClick={() => downloadPayrollWorkbook("contributions")} disabled={activeEmployees.length === 0}>
                <CircleDollarSign size={17} /> Contributions Excel
              </button>
              <button className="button-link" type="button" onClick={() => downloadPayrollWorkbook("employees")} disabled={employees.length === 0}>
                <UsersRound size={17} /> Employees master Excel
              </button>
            </div>
            <DataTable columns={["Report / File", "Records", "Use"]} rows={[
              ["Full Payroll Register (PDF)", dlPayrolls.length, "Printable/PDF complete payroll table across all employees with earnings, deductions, net pay, bank accounts & grand totals"],
              ["All Employees Salary Slips (PDF)", dlPayrolls.length, "Downloads/prints every employee's salary slip at once in one combined PDF document"],
              ["Payroll summary (Excel)", dlPayrolls.length, "Monthly payroll audit with role, bank, gross, deductions, net pay, and grand totals"],
              ["Bank transfer schedule (Excel)", dlPayrolls.length, "Ready-to-upload bank transfer schedule with account numbers and net pay"],
              ["Contributions report (Excel)", activeEmployees.length, "Breakdown of mandatory and optional contributions per employee"],
              ["Employees master list (Excel)", employees.length, "Staff roster with role, department, TIN, phone, salary, and bank details"],
            ]} />
          </Panel>
        );
      })()}

      {view === "payroll_records" && payrollRecordsView()}

      {payrollTransferOpen && (
        <Modal title={`Transfer payroll setup - ${year}`} onClose={() => !busyAction && setPayrollTransferOpen(false)}>
          <form className="form-stack" onSubmit={transferPayrollSetupToSchool}>
            <label>Destination school
              <select required value={payrollTransferTargetId} onChange={(e) => setPayrollTransferTargetId(e.target.value)}>
                <option value="">Select school</option>
                {transferTargetSchools.map((school) => (
                  <option key={school.id} value={school.id}>{school.name}</option>
                ))}
              </select>
            </label>
            <p className="empty-inline">Copies payroll salary setup rules, payroll banks, and contribution rules for {year}. Employees, loans, and payroll runs are not copied.</p>
            {formError && <p className="error">{formError}</p>}
            <button className="primary" disabled={!payrollTransferTargetId || busyAction}>
              {busyAction ? <Loader small /> : <ArrowRight size={17} />} Transfer payroll setup
            </button>
          </form>
        </Modal>
      )}
    </section>
  );
}

function reportStatusClassName(status) {
  const value = String(status || "").toLowerCase();
  if (value === "paid & promoted" || value === "completed") return "status-completed";
  if (value === "paid") return "status-paid";
  if (value === "partial") return "status-partial";
  return "status-unpaid";
}

function PromoteStudentModal({
  student,
  year,
  nextAcademicYear,
  promotableClasses,
  defaultClassId,
  canPromote,
  overpaidFees,
  nextClassFeeOptions,
  carryoverTargetFeeTypeId,
  onPromote,
  onClose,
}) {
  const [promoteClassId, setPromoteClassId] = useState(defaultClassId);
  const [carryoverTargets, setCarryoverTargets] = useState({});
  const [promoteError, setPromoteError] = useState("");
  const [saving, setSaving] = useState(false);
  const nextFeeOptions = nextClassFeeOptions(promoteClassId);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!promoteClassId || saving) return;
    setPromoteError("");
    setSaving(true);
    try {
      const errorMessage = await onPromote(student, promoteClassId, carryoverTargets);
      if (errorMessage) setPromoteError(errorMessage);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Promote ${student.fullName} to ${nextAcademicYear}`} onClose={onClose}>
      <form className="form-stack" onSubmit={handleSubmit}>
        <label>Next year class
          <select required value={promoteClassId} onChange={(event) => {
            setPromoteClassId(event.target.value);
            setCarryoverTargets({});
          }}>
            <option value="">Select class</option>
            {promotableClasses.map((classItem) => (
              <option value={classItem.id} key={classItem.id}>{classItem.name || "-"}</option>
            ))}
          </select>
        </label>
        {promotableClasses.length === 0 && <p className="error">No eligible classes found for {nextAcademicYear}. Register next year setup first.</p>}
        {!canPromote && <p className="error">This student has not completed all fees for {year}.</p>}
        {overpaidFees.length > 0 && (
          <div className="carryover-targets">
            <strong>Overpaid amount transfer</strong>
            <span>Select which {nextAcademicYear} fee should receive each overpaid amount.</span>
            {nextFeeOptions.length === 0 && <p className="error">The selected next year class has no fees. Add fees for this class first.</p>}
            {overpaidFees.map(({ fee, extraAmount }) => (
              <label key={fee.id}>
                {fee.name || "Fee"} overpaid {money.format(extraAmount)}
                <select
                  required
                  value={carryoverTargetFeeTypeId(fee, promoteClassId, carryoverTargets)}
                  onChange={(event) => setCarryoverTargets((current) => ({ ...current, [fee.id]: event.target.value }))}
                >
                  <option value="">Select next year fee</option>
                  {nextFeeOptions.map((feeType) => (
                    <option value={feeType.id} key={feeType.id}>
                      {feeType.feeName} - {money.format(Number(feeType.amount || 0))}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
        {promoteError && <p className="error">{promoteError}</p>}
        <button className="primary" disabled={!canPromote || !promoteClassId || promotableClasses.length === 0 || saving}>
          {saving ? <Loader small /> : <ArrowUp size={17} />} Promote student
        </button>
      </form>
    </Modal>
  );
}

function BulkPromoteModal({
  className,
  nextAcademicYear,
  promotableClasses,
  defaultClassId,
  carryoverFees,
  nextClassFeeOptions,
  carryoverTargetFeeTypeId,
  busy,
  onPromoteClass,
  onClose,
}) {
  const [bulkPromoteClassId, setBulkPromoteClassId] = useState(defaultClassId);
  const [bulkCarryoverTargets, setBulkCarryoverTargets] = useState({});
  const [bulkPromoteError, setBulkPromoteError] = useState("");
  const nextFeeOptions = nextClassFeeOptions(bulkPromoteClassId);

  async function handleSubmit(event) {
    event.preventDefault();
    setBulkPromoteError("");
    const errorMessage = await onPromoteClass(bulkPromoteClassId, bulkCarryoverTargets);
    if (errorMessage) setBulkPromoteError(errorMessage);
  }

  return (
    <Modal title={`Promote ${className || "selected class"} to ${nextAcademicYear}`} onClose={onClose}>
      <form className="form-stack" onSubmit={handleSubmit}>
        <label>Next year class
          <select required value={bulkPromoteClassId} onChange={(event) => {
            setBulkPromoteClassId(event.target.value);
            setBulkCarryoverTargets({});
          }}>
            <option value="">Select class</option>
            {promotableClasses.map((classItem) => (
              <option value={classItem.id} key={classItem.id}>{classItem.name || "-"}</option>
            ))}
          </select>
        </label>
        {carryoverFees.length > 0 && (
          <div className="carryover-targets">
            <strong>Overpaid amount transfer</strong>
            <span>Select which {nextAcademicYear} fee should receive overpaid amounts for this class.</span>
            {nextFeeOptions.length === 0 && <p className="error">The selected next year class has no fees. Add fees for this class first.</p>}
            {carryoverFees.map(({ fee, extraAmount }) => (
              <label key={fee.id}>
                {fee.name || "Fee"} overpaid total {money.format(extraAmount)}
                <select
                  required
                  value={carryoverTargetFeeTypeId(fee, bulkPromoteClassId, bulkCarryoverTargets)}
                  onChange={(event) => setBulkCarryoverTargets((current) => ({ ...current, [fee.id]: event.target.value }))}
                >
                  <option value="">Select next year fee</option>
                  {nextFeeOptions.map((feeType) => (
                    <option value={feeType.id} key={feeType.id}>
                      {feeType.feeName} - {money.format(Number(feeType.amount || 0))}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
        {promotableClasses.length === 0 && <p className="error">No eligible classes found for {nextAcademicYear}. Register next year setup first.</p>}
        {bulkPromoteError && <p className="error">{bulkPromoteError}</p>}
        <button className="primary" disabled={!bulkPromoteClassId || busy || promotableClasses.length === 0}>
          {busy ? <Loader small /> : <UsersRound size={17} />} Promote class
        </button>
      </form>
    </Modal>
  );
}

const PDF_TEXT_BLOCKS = ["header", "title", "meta", "bodyNote", "footer"];
const PDF_BLOCK_LABELS = {
  schoolLogo: "School logo",
  systemLogo: "System logo",
  watermarkLogo: "Watermark logo",
  header: "Header",
  title: "Title",
  meta: "Report info",
  bodyNote: "Body note",
  summary: "Summary",
  payments: "Payments",
  footer: "Footer",
};

function renderBankInfoLines(bankInfo) {
  return String(bankInfo || "-").split("\n").map((line, index) => (
    <React.Fragment key={`${line}-${index}`}>
      {index > 0 && <br />}
      {line || "-"}
    </React.Fragment>
  ));
}

function estimatedFeeSummaryHeight(rowCount) {
  return 30 + Math.max(rowCount, 1) * 30 + 30;
}

function dynamicPaymentsTop(layoutData, previewData) {
  const summary = layoutData?.blocks?.summary;
  const paymentsBlock = layoutData?.blocks?.payments;
  if (!summary || !paymentsBlock || summary.hidden) return Number(paymentsBlock?.y || 0);
  const savedGap = Math.max(Number(paymentsBlock.y || 0) - (Number(summary.y || 0) + estimatedFeeSummaryHeight(1)), 8);
  const rowCount = Math.max(previewData?.feeRows?.length || 0, 1);
  return Number(summary.y || 0) + estimatedFeeSummaryHeight(rowCount) + savedGap;
}

function balanceDisplayValue(value) {
  const amount = Number(value || 0);
  return amount < 0 ? `(${money.format(Math.abs(amount))})` : money.format(amount);
}

function PdfDesignerModal({
  initialLayout,
  currentSchool,
  designerPreview,
  year,
  isSuper,
  schoolId,
  savedPdfLayout,
  profile,
  onClose,
}) {
  const [pdfDraft, setPdfDraft] = useState(() => normalizeFeesReportLayout(initialLayout, currentSchool));
  const [pdfSelectedBlock, setPdfSelectedBlock] = useState("header");
  const [pdfLayoutSaving, setPdfLayoutSaving] = useState(false);
  const [pdfLayoutError, setPdfLayoutError] = useState("");
  const selectedPdfBlock = pdfDraft?.blocks?.[pdfSelectedBlock];

  function updatePdfDraft(field, value) {
    setPdfLayoutError("");
    setPdfDraft((current) => ({ ...normalizeFeesReportLayout(current, currentSchool), [field]: value }));
  }

  function updatePdfBlock(blockId, patch) {
    setPdfLayoutError("");
    setPdfDraft((current) => {
      const normalized = normalizeFeesReportLayout(current, currentSchool);
      return {
        ...normalized,
        blocks: {
          ...normalized.blocks,
          [blockId]: {
            ...normalized.blocks[blockId],
            ...patch,
          },
        },
      };
    });
  }

  function movePdfBlock(blockId, dx, dy) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block) return;
    updatePdfBlock(blockId, {
      x: clampNumber(Number(block.x || 0) + dx, 0, 560, block.x || 0),
      y: clampNumber(Number(block.y || 0) + dy, 0, 810, block.y || 0),
    });
  }

  async function handleExtraLogoUpload(file) {
    if (!file) return;
    try {
      const dataUrl = await logoFileToDataUrl(file);
      setPdfDraft((current) => {
        const normalized = normalizeFeesReportLayout(current, currentSchool);
        return {
          ...normalized,
          extraLogoDataUrl: dataUrl,
          blocks: {
            ...normalized.blocks,
            systemLogo: {
              ...normalized.blocks.systemLogo,
              dataUrl,
              hidden: false,
            },
          },
        };
      });
    } catch (error) {
      setPdfLayoutError(friendlyPdfLayoutError(error));
    }
  }

  async function handleWatermarkLogoUpload(file) {
    if (!file) return;
    try {
      const dataUrl = await logoFileToDataUrl(file);
      setPdfDraft((current) => {
        const normalized = normalizeFeesReportLayout(current, currentSchool);
        return {
          ...normalized,
          watermarkLogoDataUrl: dataUrl,
          blocks: {
            ...normalized.blocks,
            watermarkLogo: {
              ...normalized.blocks.watermarkLogo,
              dataUrl,
              hidden: false,
            },
          },
        };
      });
    } catch (error) {
      setPdfLayoutError(friendlyPdfLayoutError(error));
    }
  }

  function removeUploadedPdfLogo(blockId, dataField) {
    setPdfDraft((current) => {
      const normalized = normalizeFeesReportLayout(current, currentSchool);
      return {
        ...normalized,
        [dataField]: "",
        blocks: {
          ...normalized.blocks,
          [blockId]: {
            ...normalized.blocks[blockId],
            dataUrl: "",
            hidden: true,
          },
        },
      };
    });
  }

  async function savePdfLayout(event) {
    event.preventDefault();
    if (!isSuper || !schoolId || !pdfDraft) return;
    setPdfLayoutSaving(true);
    setPdfLayoutError("");
    const normalized = normalizeFeesReportLayout(pdfDraft, currentSchool);
    try {
      const layoutPayload = {
        ...normalized,
        schoolId,
        type: FEES_REPORT_LAYOUT_TYPE,
        updatedBy: profile.uid,
        updatedAt: serverTimestamp(),
        createdAt: savedPdfLayout?.createdAt || serverTimestamp(),
      };
      await updateDoc(doc(db, "schools", schoolId), {
        feesReportPdfLayout: layoutPayload,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "reports.pdf_layout_saved",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: {
          type: FEES_REPORT_LAYOUT_TYPE,
          fontFamily: normalized.fontFamily,
          systemLogo: !normalized.blocks.systemLogo.hidden,
          movedBlocks: Object.keys(normalized.blocks).length,
        },
      });
      onClose();
    } catch (error) {
      setPdfLayoutError(friendlyPdfLayoutError(error));
    } finally {
      setPdfLayoutSaving(false);
    }
  }

  function pdfBlockText(blockId) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block) return "";
    return pdfSelectedBlock === blockId
      ? block.text || ""
      : applyFeesReportTokens(block.text, designerPreview, year);
  }

  function renderPdfEditorTextBlock(blockId) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block || block.hidden) return null;
    const selected = pdfSelectedBlock === blockId;
    return (
      <button
        type="button"
        className={`pdf-word-block pdf-word-text ${selected ? "selected" : ""}`}
        style={{
          left: block.x,
          top: block.y,
          width: block.w,
          fontSize: `${block.size}px`,
          fontWeight: block.bold ? 800 : 400,
          textAlign: block.align,
        }}
        onClick={() => setPdfSelectedBlock(blockId)}
        key={blockId}
      >
        {selected ? (
          <textarea
            value={pdfBlockText(blockId)}
            onChange={(event) => updatePdfBlock(blockId, { text: event.target.value, hidden: false })}
            onClick={(event) => event.stopPropagation()}
          />
        ) : (
          <span>{pdfBlockText(blockId) || PDF_BLOCK_LABELS[blockId]}</span>
        )}
      </button>
    );
  }

  function renderPdfEditorLogoBlock(blockId, src) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block || block.hidden || !src) return null;
    const selected = pdfSelectedBlock === blockId;
    const watermark = block.type === "watermark";
    return (
      <button
        type="button"
        className={`pdf-word-block pdf-word-logo ${watermark ? "pdf-word-watermark" : ""} ${selected ? "selected" : ""}`}
        style={{ left: block.x, top: block.y, width: block.size, height: block.size, opacity: watermark ? block.opacity : 1 }}
        onClick={() => setPdfSelectedBlock(blockId)}
        key={blockId}
      >
        <img src={src} alt="" />
        {selected && <strong>{PDF_BLOCK_LABELS[blockId]}</strong>}
      </button>
    );
  }

  return (
    <Modal title="Fee report PDF layout" onClose={onClose}>
      <form className="pdf-designer word-mode" onSubmit={savePdfLayout}>
        <div className="pdf-word-toolbar">
          <select value={pdfDraft.fontFamily} onChange={(event) => updatePdfDraft("fontFamily", event.target.value)} aria-label="Font">
            {fontOptions.map((font) => <option value={font} key={font}>{font}</option>)}
          </select>
          <label>Margin<input type="number" min="4" max="24" value={pdfDraft.pageMargin} onChange={(event) => updatePdfDraft("pageMargin", event.target.value)} /></label>
          <label>Border<input type="color" value={pdfDraft.borderColor} onChange={(event) => updatePdfDraft("borderColor", event.target.value)} /></label>
          <label>Table<input type="color" value={pdfDraft.tableHeaderColor} onChange={(event) => updatePdfDraft("tableHeaderColor", event.target.value)} /></label>
          <label className="logo-upload-preview pdf-logo-upload">
            <Upload size={18} />
            <span>System logo<small>Upload using the same school logo control.</small></span>
            <input type="file" accept="image/*" onChange={(event) => handleExtraLogoUpload(event.target.files?.[0])} />
          </label>
          <label className="logo-upload-preview pdf-logo-upload">
            <Upload size={18} />
            <span>Watermark logo<small>Background logo behind the report.</small></span>
            <input type="file" accept="image/*" onChange={(event) => handleWatermarkLogoUpload(event.target.files?.[0])} />
          </label>
          <button className="primary" disabled={pdfLayoutSaving}>{pdfLayoutSaving ? <Loader small /> : <Pencil size={17} />} Save PDF layout</button>
        </div>
        <div className="pdf-word-tools">
          <div className="pdf-block-tabs">
            {Object.keys(pdfDraft.blocks).map((blockId) => (
              <button
                type="button"
                className={pdfSelectedBlock === blockId ? "active" : ""}
                onClick={() => setPdfSelectedBlock(blockId)}
                key={blockId}
              >
                {PDF_BLOCK_LABELS[blockId]}
              </button>
            ))}
          </div>
          {selectedPdfBlock && (
            <div className="pdf-selected-tools">
              <button type="button" onClick={() => movePdfBlock(pdfSelectedBlock, 0, -8)}>Up</button>
              <button type="button" onClick={() => movePdfBlock(pdfSelectedBlock, 0, 8)}>Down</button>
              <button type="button" onClick={() => movePdfBlock(pdfSelectedBlock, -8, 0)}>Left</button>
              <button type="button" onClick={() => movePdfBlock(pdfSelectedBlock, 8, 0)}>Right</button>
              <label>X<input type="number" value={selectedPdfBlock.x || 0} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { x: event.target.value })} /></label>
              <label>Y<input type="number" value={selectedPdfBlock.y || 0} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { y: event.target.value })} /></label>
              {selectedPdfBlock.type !== "logo" && selectedPdfBlock.type !== "watermark" && <label>Width<input type="number" min="90" max="560" value={selectedPdfBlock.w || 240} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { w: event.target.value })} /></label>}
              <label>Size<input type="number" min={selectedPdfBlock.type === "logo" || selectedPdfBlock.type === "watermark" ? 28 : 8} max={selectedPdfBlock.type === "watermark" ? 700 : selectedPdfBlock.type === "logo" ? 140 : 30} value={selectedPdfBlock.size || 12} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { size: event.target.value })} /></label>
              {selectedPdfBlock.type === "watermark" && <label>Opacity<input type="number" min="0.03" max="0.35" step="0.01" value={selectedPdfBlock.opacity || 0.1} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { opacity: event.target.value })} /></label>}
              {selectedPdfBlock.type === "text" && <button type="button" className={selectedPdfBlock.bold ? "active" : ""} onClick={() => updatePdfBlock(pdfSelectedBlock, { bold: !selectedPdfBlock.bold })}>Bold</button>}
              {selectedPdfBlock.type === "text" && (
                <select value={selectedPdfBlock.align || "left"} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { align: event.target.value })} aria-label="Align">
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              )}
              <label><input type="checkbox" checked={!selectedPdfBlock.hidden} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { hidden: !event.target.checked })} /> Show</label>
              {pdfSelectedBlock === "watermarkLogo" && (
                <label className="logo-upload-preview pdf-logo-upload pdf-selected-upload">
                  <Upload size={16} />
                  <span>{selectedPdfBlock.dataUrl || pdfDraft.watermarkLogoDataUrl ? "Change watermark" : "Upload watermark"}</span>
                  <input type="file" accept="image/*" onChange={(event) => handleWatermarkLogoUpload(event.target.files?.[0])} />
                </label>
              )}
              {pdfSelectedBlock === "systemLogo" && (
                <label className="logo-upload-preview pdf-logo-upload pdf-selected-upload">
                  <Upload size={16} />
                  <span>{selectedPdfBlock.dataUrl || pdfDraft.extraLogoDataUrl ? "Change system logo" : "Upload system logo"}</span>
                  <input type="file" accept="image/*" onChange={(event) => handleExtraLogoUpload(event.target.files?.[0])} />
                </label>
              )}
              {pdfSelectedBlock === "systemLogo" && (selectedPdfBlock.dataUrl || pdfDraft.extraLogoDataUrl) && <button type="button" onClick={() => removeUploadedPdfLogo("systemLogo", "extraLogoDataUrl")}>Remove system logo</button>}
              {pdfSelectedBlock === "watermarkLogo" && (selectedPdfBlock.dataUrl || pdfDraft.watermarkLogoDataUrl) && <button type="button" onClick={() => removeUploadedPdfLogo("watermarkLogo", "watermarkLogoDataUrl")}>Remove watermark</button>}
            </div>
          )}
        </div>
        <div className="pdf-word-page-wrap">
          <div
            className="pdf-word-page"
            style={{
              fontFamily: `${pdfDraft.fontFamily}, Arial, sans-serif`,
              borderColor: pdfDraft.borderColor,
            }}
          >
            {renderPdfEditorLogoBlock("watermarkLogo", pdfDraft.blocks.watermarkLogo.dataUrl || pdfDraft.watermarkLogoDataUrl)}
            {renderPdfEditorLogoBlock("schoolLogo", designerPreview.schoolLogoURL)}
            {renderPdfEditorLogoBlock("systemLogo", pdfDraft.blocks.systemLogo.dataUrl || pdfDraft.extraLogoDataUrl)}
            {PDF_TEXT_BLOCKS.map((blockId) => renderPdfEditorTextBlock(blockId))}
            {!pdfDraft.blocks.summary.hidden && (
              <button
                type="button"
                className={`pdf-word-block pdf-word-table ${pdfSelectedBlock === "summary" ? "selected" : ""}`}
                style={{ left: pdfDraft.blocks.summary.x, top: pdfDraft.blocks.summary.y, width: pdfDraft.blocks.summary.w }}
                onClick={() => setPdfSelectedBlock("summary")}
              >
                <table>
                  <colgroup className="fee-summary-cols"><col /><col /><col /><col /><col /></colgroup>
                  <thead>
                    <tr><th style={{ background: pdfDraft.tableHeaderColor }}>Fee type</th><th style={{ background: pdfDraft.tableHeaderColor }}>Bank</th><th style={{ background: pdfDraft.tableHeaderColor }}>Expected</th><th style={{ background: pdfDraft.tableHeaderColor }}>Paid</th><th style={{ background: pdfDraft.tableHeaderColor }}>Debt</th></tr>
                  </thead>
                  <tbody>
                    {designerPreview.feeRows.map((feeRow, index) => (
                      <tr key={`${feeRow.feeName}-${index}`}>
                        <td>{feeRow.feeName}</td>
                        <td>{renderBankInfoLines(feeRow.bankInfo)}</td>
                        <td>{money.format(feeRow.expected)}</td>
                        <td>{money.format(feeRow.paid)}</td>
                        <td>{balanceDisplayValue(feeRow.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr><td>Total</td><td>-</td><td>{money.format(designerPreview.expected)}</td><td>{money.format(designerPreview.paid)}</td><td>{balanceDisplayValue(designerPreview.balance)}</td></tr>
                  </tfoot>
                </table>
              </button>
            )}
            {!pdfDraft.blocks.payments.hidden && (
              <button
                type="button"
                className={`pdf-word-block pdf-word-table ${pdfSelectedBlock === "payments" ? "selected" : ""}`}
                style={{ left: pdfDraft.blocks.payments.x, top: dynamicPaymentsTop(pdfDraft, designerPreview), width: pdfDraft.blocks.payments.w }}
                onClick={() => setPdfSelectedBlock("payments")}
              >
                <strong>Fee payment breakdown</strong>
                <table>
                  <colgroup>
                    <col style={{ width: "18%" }} />
                    <col style={{ width: "17%" }} />
                    {(designerPreview.paymentColumns || []).map((column) => <col key={column.key} />)}
                    <col style={{ width: "16%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th style={{ background: pdfDraft.tableHeaderColor }}>Payment date</th>
                      <th style={{ background: pdfDraft.tableHeaderColor }}>Receipt</th>
                      {(designerPreview.paymentColumns || []).map((column) => (
                        <th key={column.key} style={{ background: pdfDraft.tableHeaderColor }}>{column.label}</th>
                      ))}
                      <th style={{ background: pdfDraft.tableHeaderColor }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(designerPreview.paymentRows || []).map((payment) => (
                      <tr key={payment.key}>
                        <td>{payment.date || "-"}</td>
                        <td>{payment.receiptNo || "-"}</td>
                        {(designerPreview.paymentColumns || []).map((column) => (
                          <td key={column.key} className="money-cell">{Number(payment.amounts?.[column.key] || 0) > 0 ? money.format(payment.amounts[column.key]) : "-"}</td>
                        ))}
                        <td className="money-cell total-cell">{money.format(payment.total || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan="2">Total</td>
                      {(designerPreview.paymentColumns || []).map((column) => (
                        <td key={column.key} className="money-cell total-cell">{money.format(designerPreview.paymentColumnTotals?.[column.key] || 0)}</td>
                      ))}
                      <td className="money-cell total-cell">{money.format(designerPreview.paymentGrandTotal || 0)}</td>
                    </tr>
                  </tfoot>
                </table>
              </button>
            )}
          </div>
        </div>
        <p className="empty-inline pdf-token-strip">Tokens: {tokenHelpText}</p>
        {pdfLayoutError && <p className="error">{pdfLayoutError}</p>}
      </form>
    </Modal>
  );
}

function ReportPreviewModal({ reportPreview, pdfLayout, currentSchool, year, onPrint, onClose }) {
  const layout = normalizeFeesReportLayout(pdfLayout, currentSchool);

  function renderPreviewTextBlock(blockId) {
    const block = layout.blocks?.[blockId];
    if (!block || block.hidden) return null;
    const renderedText = applyFeesReportTokens(block.text, reportPreview, year).trim();
    if (!renderedText) return null;
    return (
      <div
        className="pdf-report-block pdf-report-text"
        style={{
          left: block.x,
          top: block.y,
          width: block.w,
          fontSize: `${block.size}px`,
          fontWeight: block.bold ? 800 : 400,
          textAlign: block.align,
        }}
        key={blockId}
      >
        {renderedText}
      </div>
    );
  }

  function renderPreviewLogoBlock(blockId, src) {
    const block = layout.blocks?.[blockId];
    if (!block || block.hidden || !src) return null;
    const watermark = block.type === "watermark";
    return (
      <img
        className={`pdf-report-block pdf-report-logo ${watermark ? "pdf-report-watermark" : ""}`}
        style={{ left: block.x, top: block.y, width: block.size, height: block.size, opacity: watermark ? block.opacity : 1 }}
        src={src}
        alt=""
        key={blockId}
      />
    );
  }

  return (
    <Modal title="Student collection report" onClose={onClose}>
      <div className="report-a4-preview-wrap">
        <div
          className="pdf-report-page"
          style={{
            fontFamily: `${layout.fontFamily}, Arial, sans-serif`,
            borderColor: layout.borderColor,
          }}
        >
          {renderPreviewLogoBlock("watermarkLogo", layout.blocks.watermarkLogo.dataUrl || layout.watermarkLogoDataUrl)}
          {renderPreviewLogoBlock("schoolLogo", reportPreview.schoolLogoURL)}
          {renderPreviewLogoBlock("systemLogo", layout.blocks.systemLogo.dataUrl || layout.extraLogoDataUrl)}
          {PDF_TEXT_BLOCKS.map((blockId) => renderPreviewTextBlock(blockId))}
          {!layout.blocks.summary.hidden && (
            <table
              className="pdf-report-block pdf-report-table"
              style={{ left: layout.blocks.summary.x, top: layout.blocks.summary.y, width: layout.blocks.summary.w }}
            >
              <colgroup className="fee-summary-cols"><col /><col /><col /><col /><col /></colgroup>
              <thead>
                <tr><th style={{ background: layout.tableHeaderColor }}>Fee type</th><th style={{ background: layout.tableHeaderColor }}>Bank</th><th style={{ background: layout.tableHeaderColor }}>Expected</th><th style={{ background: layout.tableHeaderColor }}>Paid</th><th style={{ background: layout.tableHeaderColor }}>Debt</th></tr>
              </thead>
              <tbody>
                {reportPreview.feeRows.length === 0 ? (
                  <tr><td colSpan="5">No registered fees found for this student.</td></tr>
                ) : reportPreview.feeRows.map((feeRow, index) => (
                  <tr key={`${feeRow.feeName}-${index}`}>
                    <td>{feeRow.feeName}</td>
                    <td>{renderBankInfoLines(feeRow.bankInfo)}</td>
                    <td>{money.format(feeRow.expected)}</td>
                    <td>{money.format(feeRow.paid)}</td>
                    <td>{balanceDisplayValue(feeRow.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td>Total</td><td>-</td><td>{money.format(reportPreview.expected)}</td><td>{money.format(reportPreview.paid)}</td><td>{balanceDisplayValue(reportPreview.balance)}</td></tr>
              </tfoot>
            </table>
          )}
          {!layout.blocks.payments.hidden && (
            <div
              className="pdf-report-block pdf-report-payments"
              style={{ left: layout.blocks.payments.x, top: dynamicPaymentsTop(layout, reportPreview), width: layout.blocks.payments.w }}
            >
              <strong>Fee payment breakdown</strong>
              <table>
                <colgroup>
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "17%" }} />
                  {(reportPreview.paymentColumns || []).map((column) => <col key={column.key} />)}
                  <col style={{ width: "16%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={{ background: layout.tableHeaderColor }}>Payment date</th>
                    <th style={{ background: layout.tableHeaderColor }}>Receipt</th>
                    {(reportPreview.paymentColumns || []).map((column) => (
                      <th key={column.key} style={{ background: layout.tableHeaderColor }}>{column.label}</th>
                    ))}
                    <th style={{ background: layout.tableHeaderColor }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {reportPreview.paymentRows.length === 0 ? (
                    <tr><td colSpan={3 + (reportPreview.paymentColumns || []).length}>No payments recorded for this student.</td></tr>
                  ) : reportPreview.paymentRows.map((payment, index) => (
                    <tr key={`${payment.key || "payment"}-${index}`}>
                      <td>{payment.date || "-"}</td>
                      <td>{payment.receiptNo || "-"}</td>
                      {(reportPreview.paymentColumns || []).map((column) => (
                        <td key={column.key} className="money-cell">{Number(payment.amounts?.[column.key] || 0) > 0 ? money.format(payment.amounts[column.key]) : "-"}</td>
                      ))}
                      <td className="money-cell total-cell">{money.format(payment.total || 0)}</td>
                    </tr>
                  ))}
                </tbody>
                {reportPreview.paymentRows.length > 0 && (
                  <tfoot>
                    <tr>
                      <td colSpan="2">Total</td>
                      {(reportPreview.paymentColumns || []).map((column) => (
                        <td key={column.key} className="money-cell total-cell">{money.format(reportPreview.paymentColumnTotals?.[column.key] || 0)}</td>
                      ))}
                      <td className="money-cell total-cell">{money.format(reportPreview.paymentGrandTotal || 0)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      </div>
      <button type="button" className="primary" onClick={onPrint}><Download size={17} /> Print / Save PDF</button>
    </Modal>
  );
}

function Reports({ schoolId, year, profile, availableYears = [], currentSchool }) {
  const isSuper = profile.role === "super_admin";
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const reportsFetching = studentsLoading || classesLoading || feeNamesLoading || feeTypesLoading || paymentsLoading;
  const pdfLayoutId = schoolId ? `${schoolId}_${FEES_REPORT_LAYOUT_TYPE}` : "";
  const { item: savedPdfLayout } = useDocument("pdfLayouts", pdfLayoutId, Boolean(schoolId));
  const nextAcademicYear = Number(year) + 1;
  const nextYearIsAvailable = availableYears.includes(nextAcademicYear);
  const { items: nextYearClasses } = useScoped("classes", schoolId, nextAcademicYear, "name");
  const { items: nextYearFeeNames } = useScoped("feeNames", schoolId, nextAcademicYear, "name");
  const { items: nextYearFeeTypes } = useScoped("feeTypes", schoolId, nextAcademicYear, "name");
  const { items: nextYearStudents } = useScoped("students", schoolId, nextAcademicYear, "fullName");
  const [classFilter, setClassFilter] = useState("");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [feeNameFilter, setFeeNameFilter] = useState("");
  const [periodFilter, setPeriodFilter] = useState("");
  const [promotingStudent, setPromotingStudent] = useState(null);
  const [bulkPromoting, setBulkPromoting] = useState(false);
  const [bulkPromoteOpen, setBulkPromoteOpen] = useState(false);
  const [bulkPromoteMessage, setBulkPromoteMessage] = useState("");
  const [bulkPromoteError, setBulkPromoteError] = useState("");
  const [reportPreview, setReportPreview] = useState(null);
  const [showPdfDesigner, setShowPdfDesigner] = useState(false);
  const savedSchoolPdfLayout = currentSchool?.feesReportPdfLayout || null;
  const pdfLayout = useMemo(
    () => normalizeFeesReportLayout(savedSchoolPdfLayout || savedPdfLayout, currentSchool),
    [savedSchoolPdfLayout, savedPdfLayout, currentSchool],
  );

  const orderedClasses = useMemo(
    () => [...classes].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [classes],
  );
  const orderedNextYearClasses = useMemo(
    () => [...nextYearClasses].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [nextYearClasses],
  );
  const orderedFeeNames = useMemo(
    () => [...feeNames].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))),
    [feeNames],
  );
  const selectedFeeName = useMemo(
    () => feeNames.find((feeName) => feeName.id === feeNameFilter),
    [feeNames, feeNameFilter],
  );
  const selectedPeriods = Array.isArray(selectedFeeName?.paymentPeriods) ? selectedFeeName.paymentPeriods : [];

  const nextFeeNameByName = useMemo(
    () => new Map(nextYearFeeNames.map((item) => [normalizeCsvKey(item.name), item])),
    [nextYearFeeNames],
  );
  const nextFeeTypeByClassAndFeeName = useMemo(
    () => new Map(nextYearFeeTypes.map((item) => [`${item.classId}|${item.feeNameId}`, item])),
    [nextYearFeeTypes],
  );
  const nextFeeNameById = useMemo(
    () => new Map(nextYearFeeNames.map((item) => [item.id, item])),
    [nextYearFeeNames],
  );
  const currentYearRoutes = useMemo(
    () => schoolRoutesForYear(currentSchool, year),
    [currentSchool, year],
  );
  const nextYearRoutes = useMemo(
    () => schoolRoutesForYear(currentSchool, nextAcademicYear),
    [currentSchool, nextAcademicYear],
  );

  const indexes = useMemo(
    () => buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames),
    [classes, feeTypes, payments, feeNames],
  );
  const promotedStudentIdSet = useMemo(
    () => new Set(nextYearStudents.map((nextStudent) => nextStudent.promotedFromStudentId).filter(Boolean)),
    [nextYearStudents],
  );

  useEffect(() => {
    if (!feeNameFilter) {
      setPeriodFilter("");
      return;
    }
    if (selectedPeriods.length > 0) {
      setPeriodFilter(currentTermIndex(selectedPeriods));
    }
  }, [feeNameFilter, selectedFeeName?.paymentPeriods]);

  const studentPromotionMeta = useMemo(() => {
    const meta = new Map();
    for (const student of students) {
      if (!isActiveStudent(student)) continue;
      const studentFees = getStudentFeeTypesIndexed(indexes, student);
      const nonZeroFees = studentFees.filter((fee) => Number(fee.amount || 0) > 0);
      let overallBalance = 0;
      for (const fee of studentFees) {
        const expected = Number(fee.amount || 0);
        const paid = indexes.paidByStudentAndFee.get(`${student.id}|${fee.id}`) || 0;
        overallBalance += Math.max(expected - paid, 0);
      }
      const canPromote = nonZeroFees.length > 0 && overallBalance <= 0;
      const isPromoted = promotedStudentIdSet.has(student.id);
      const currentClass = indexes.classById.get(student.classId);
      const currentOrder = classOrderValue(currentClass);
      const promoteOptionsCount = currentOrder === Number.MAX_SAFE_INTEGER
        ? orderedNextYearClasses.length
        : orderedNextYearClasses.filter((item) => classOrderValue(item) >= currentOrder).length;
      meta.set(student.id, {
        studentClass: currentClass,
        studentFees,
        canPromote,
        isPromoted,
        promoteOptionsCount,
      });
    }
    return meta;
  }, [students, indexes, promotedStudentIdSet, orderedNextYearClasses]);

  const report = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const rows = [];
    for (const student of students) {
      if (!isActiveStudent(student)) continue;
      if (classFilter && student.classId !== classFilter) continue;
      if (q) {
        const query = `${student.fullName || ""} ${student.admissionNumber || ""}`.toLowerCase();
        if (!query.includes(q)) continue;
      }
      const meta = studentPromotionMeta.get(student.id);
      const studentClass = meta?.studentClass || indexes.classById.get(student.classId);
      const allFees = meta?.studentFees || getStudentFeeTypesIndexed(indexes, student);
      const selectedFees = feeNameFilter
        ? allFees.filter((fee) => fee.feeNameId === feeNameFilter)
        : allFees;
      let expected = 0;
      let paid = 0;
      let periodExpected = 0;
      for (const fee of selectedFees) {
        expected += Number(fee.amount || 0);
        paid += indexes.paidByStudentAndFee.get(`${student.id}|${fee.id}`) || 0;
        if (feeNameFilter && selectedFeeName) {
          periodExpected += feePeriodTarget(selectedFeeName, fee.amount, periodFilter);
        }
      }
      const resolvedPeriodExpected = feeNameFilter && selectedFeeName && selectedFees.length
        ? periodExpected
        : expected;
      const reportExpected = periodFilter !== "" ? resolvedPeriodExpected : expected;
      if (feeNameFilter && reportExpected <= 0) continue;
      const rawBalance = reportExpected - paid;
      const promotionReady = Boolean(meta?.canPromote);
      const promoted = promotionReady && Boolean(meta?.isPromoted);
      const status = !feeNameFilter && promoted
        ? "Paid & Promoted"
        : periodFilter !== ""
        ? (paid >= reportExpected && reportExpected > 0 ? "Completed" : "Not completed")
        : (paid >= reportExpected && reportExpected > 0 ? "Paid" : paid > 0 ? "Partial" : "Unpaid");
      rows.push({
        id: student.id,
        student,
        name: student.fullName,
        admission: student.admissionNumber,
        sex: student.sex || "-",
        className: studentClass?.name || "-",
        classOrder: classOrderValue(studentClass),
        stream: student.stream || "A",
        expected: reportExpected,
        paid,
        balance: rawBalance,
        status,
        promotionReady,
        promoted,
        promoteOptionsCount: meta?.promoteOptionsCount || 0,
      });
    }
    rows.sort((a, b) => a.classOrder - b.classOrder || String(a.name).localeCompare(String(b.name)));
    return rows;
  }, [students, classFilter, deferredSearch, feeNameFilter, periodFilter, selectedFeeName, indexes, studentPromotionMeta]);

  function isStudentPromoted(student) {
    return promotedStudentIdSet.has(student.id);
  }

  function promotableNextClasses(student) {
    const currentClass = indexes.classById.get(student.classId);
    const currentOrder = classOrderValue(currentClass);
    if (currentOrder === Number.MAX_SAFE_INTEGER) return orderedNextYearClasses;
    return orderedNextYearClasses.filter((item) => classOrderValue(item) >= currentOrder);
  }

  function defaultNextClassId(student) {
    const options = promotableNextClasses(student);
    const currentClass = indexes.classById.get(student.classId);
    return (
      options.find((item) => classOrderValue(item) === classOrderValue(currentClass))
      || options[0]
    )?.id || "";
  }

  function promotableNextClassesForSelectedClass() {
    const currentClass = indexes.classById.get(classFilter);
    const currentOrder = classOrderValue(currentClass);
    if (currentOrder === Number.MAX_SAFE_INTEGER) return orderedNextYearClasses;
    return orderedNextYearClasses.filter((item) => classOrderValue(item) >= currentOrder);
  }

  function canPromoteStudent(student) {
    return Boolean(studentPromotionMeta.get(student.id)?.canPromote);
  }

  function carryoverPaymentDate(payment) {
    const date = dateFromValue(payment.paidAt);
    return date ? Timestamp.fromDate(date) : Timestamp.fromDate(new Date(`${todayDate()}T12:00:00`));
  }

  function studentOverpaidCarryovers(student) {
    const studentPayments = indexes.paymentsByStudent.get(student.id) || [];
    return getStudentFeeTypesIndexed(indexes, student).flatMap((fee) => {
      const expected = Number(fee.amount || 0);
      if (expected <= 0) return [];
      let covered = 0;
      return studentPayments
        .filter((payment) => payment.feeTypeId === fee.id)
        .sort((a, b) => compareDates(a.paidAt, b.paidAt))
        .flatMap((payment) => {
          const amount = Number(payment.amount || 0);
          if (amount <= 0) return [];
          const amountUsedForExpected = Math.max(Math.min(expected - covered, amount), 0);
          const carryoverAmount = amount - amountUsedForExpected;
          covered += amount;
          if (carryoverAmount <= 0) return [];
          return [{
            fee,
            amount: carryoverAmount,
            paidAt: carryoverPaymentDate(payment),
            receiptNo: payment.receiptNo || `Carryover ${year}`,
            method: payment.method || "Bank",
          }];
        });
    });
  }

  function studentOverpaidFees(student) {
    const totals = new Map();
    studentOverpaidCarryovers(student).forEach(({ fee, amount }) => {
      const current = totals.get(fee.id) || { fee, extraAmount: 0 };
      current.extraAmount += amount;
      totals.set(fee.id, current);
    });
    return [...totals.values()];
  }

  function nextClassFeeOptions(classId) {
    return nextYearFeeTypes
      .filter((feeType) => feeType.classId === classId)
      .map((feeType) => ({
        ...feeType,
        feeName: nextFeeNameById.get(feeType.feeNameId)?.name || feeType.name || "Fee",
      }))
      .sort((a, b) => String(a.feeName || "").localeCompare(String(b.feeName || "")));
  }

  function suggestedCarryoverFeeTypeId(fee, classId) {
    const currentFeeName = indexes.feeNameById.get(fee.feeNameId);
    const nextFeeName = nextFeeNameByName.get(normalizeCsvKey(currentFeeName?.name));
    const nextFeeType = nextFeeName ? nextFeeTypeByClassAndFeeName.get(`${classId}|${nextFeeName.id}`) : null;
    return nextFeeType?.id || "";
  }

  function carryoverTargetFeeTypeId(fee, classId, targets) {
    return targets[fee.id] || suggestedCarryoverFeeTypeId(fee, classId);
  }

  function carryoverFeesForStudents(selectedStudents) {
    const totals = new Map();
    selectedStudents.forEach((student) => {
      studentOverpaidFees(student).forEach(({ fee, extraAmount }) => {
        const current = totals.get(fee.id) || { fee, extraAmount: 0 };
        current.extraAmount += extraAmount;
        totals.set(fee.id, current);
      });
    });
    return [...totals.values()].sort((a, b) => String(a.fee.name || "").localeCompare(String(b.fee.name || "")));
  }

  function missingCarryoverTargets(selectedStudents, classId, targets) {
    if (!classId) return [];
    const options = nextClassFeeOptions(classId);
    const optionIds = new Set(options.map((option) => option.id));
    return carryoverFeesForStudents(selectedStudents).filter(({ fee }) => {
      const targetId = carryoverTargetFeeTypeId(fee, classId, targets);
      return !targetId || !optionIds.has(targetId);
    });
  }

  async function ensureNextYearRoutesForPromotion(targetStudents) {
    const canEditSchool = profile.role === "super_admin" || profile.role === "school_admin";
    let baseSchool = currentSchool;
    if (schoolId) {
      try {
        const snap = await getDoc(doc(db, "schools", schoolId));
        if (snap.exists()) baseSchool = { id: snap.id, ...snap.data() };
      } catch {
        baseSchool = currentSchool;
      }
    }
    const sourceRoutes = schoolRoutesForYear(baseSchool, year);
    const workingNextRoutes = [...schoolRoutesForYear(baseSchool, nextAcademicYear)];
    if (!canEditSchool || !schoolId) {
      return { sourceRoutes, nextRoutes: workingNextRoutes };
    }
    let nextIndex = nextRouteNumberMeta(workingNextRoutes).routeIndex;
    let added = false;
    targetStudents.forEach((student) => {
      if (!student?.routeId && !student?.routeName) return;
      const sourceRoute = student.routeId ? sourceRoutes.find((r) => r.id === student.routeId) : null;
      const routeName = sourceRoute?.name || student.routeName || "";
      if (!routeName) return;
      const existing = resolveStudentRoute(student, workingNextRoutes, sourceRoutes);
      if (existing) return;
      workingNextRoutes.push({
        id: makeSessionId(),
        routeIndex: nextIndex,
        routeCode: routeNumberLabel(nextIndex),
        name: routeName,
        year: Number(nextAcademicYear),
        copiedFromYear: Number(year),
        copiedFromRouteId: sourceRoute?.id || student.routeId || "",
        createdAt: Date.now(),
      });
      nextIndex += 1;
      added = true;
    });
    if (added) {
      const nextRoutesByYear = {
        ...(baseSchool?.routesByYear || {}),
        [String(nextAcademicYear)]: workingNextRoutes,
      };
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
    }
    return { sourceRoutes, nextRoutes: workingNextRoutes };
  }

  function addStudentPromotionToBatch(batch, student, classId, targets = {}, targetNextRoutes = nextYearRoutes, sourceRoutes = currentYearRoutes) {
    const studentRef = doc(collection(db, "students"));
    const carriedPayments = [];
    const matchedNextRoute = resolveStudentRoute(student, targetNextRoutes, sourceRoutes)
      || sourceRoutes.find((item) => item.id === student.routeId)
      || null;
    batch.set(studentRef, studentPromotionPayload(student, classId, nextAcademicYear, matchedNextRoute));
    studentOverpaidCarryovers(student).forEach(({ fee, amount, paidAt, receiptNo, method }) => {
      const nextFeeTypeId = carryoverTargetFeeTypeId(fee, classId, targets);
      const nextFeeType = nextYearFeeTypes.find((item) => item.id === nextFeeTypeId && item.classId === classId);
      if (!nextFeeType) return;
      const nextFeeName = nextFeeNameById.get(nextFeeType.feeNameId);
      const paymentRef = doc(collection(db, "payments"));
      batch.set(paymentRef, {
        studentId: studentRef.id,
        studentName: student.fullName || "",
        feeTypeId: nextFeeType.id,
        amount,
        method: method || "Bank",
        receiptNo,
        schoolId,
        year: nextAcademicYear,
        feeTypeName: nextFeeName?.name || nextFeeType.name || fee.name || "",
        stream: student.stream || "A",
        recordedBy: profile.uid,
        paidAt,
        carryoverFromYear: Number(year),
        carryoverFromStudentId: student.id,
        carryoverFromFeeTypeId: fee.id,
        createdAt: serverTimestamp(),
      });
      carriedPayments.push({ feeTypeId: nextFeeType.id, amount, feeTypeName: nextFeeName?.name || nextFeeType.name || fee.name || "", paidAt });
    });
    return { studentRef, carriedPayments, writeCount: 1 + carriedPayments.length };
  }

  async function promoteStudent(student, promoteClassId, carryoverTargets) {
    if (!student || !promoteClassId) return "";
    if (!canPromoteStudent(student)) {
      return `${student.fullName} has not completed all fees for ${year}.`;
    }
    const missingTargets = missingCarryoverTargets([student], promoteClassId, carryoverTargets);
    if (missingTargets.length > 0) {
      return "Select a next year fee for every overpaid fee before promoting.";
    }
    if (isStudentPromoted(student)) {
      return `${student.fullName} is already registered in ${nextAcademicYear}.`;
    }
    const { sourceRoutes, nextRoutes } = await ensureNextYearRoutesForPromotion([student]);
    const batch = writeBatch(db);
    const { studentRef, carriedPayments } = addStudentPromotionToBatch(batch, student, promoteClassId, carryoverTargets, nextRoutes, sourceRoutes);
    await batch.commit();
    recordActivity({
      action: "students.promoted",
      actor: profile,
      schoolId,
      entity: "students",
      entityId: studentRef.id,
      details: {
        fullName: student.fullName,
        admissionNumber: student.admissionNumber,
        fromYear: Number(year),
        toYear: nextAcademicYear,
        classId: promoteClassId,
        carriedPayments,
      },
    });
    setPromotingStudent(null);
    return "";
  }

  async function promoteSelectedClass(bulkPromoteClassId, bulkCarryoverTargets) {
    setBulkPromoteMessage("");
    setBulkPromoteError("");
    if (!classFilter) return "Select one class before promoting a whole class.";
    if (feeNameFilter) return "Bulk promote is available on All fees only.";
    if (!bulkPromoteClassId) return "Select next year class.";
    const className = indexes.classById.get(classFilter)?.name || "selected class";
    const classStudents = students.filter((student) => student.classId === classFilter && student.status !== "inactive");
    const promotableStudents = classStudents.filter((student) => canPromoteStudent(student) && !isStudentPromoted(student));
    const skipped = classStudents.length - promotableStudents.length;

    if (promotableStudents.length === 0) {
      return `No eligible students found in ${className}.`;
    }
    const missingTargets = missingCarryoverTargets(promotableStudents, bulkPromoteClassId, bulkCarryoverTargets);
    if (missingTargets.length > 0) {
      return "Select a next year fee for every overpaid fee before promoting this class.";
    }
    setBulkPromoting(true);
    try {
      const { sourceRoutes, nextRoutes } = await ensureNextYearRoutesForPromotion(promotableStudents);
      let batch = writeBatch(db);
      let batchWrites = 0;
      let promoted = 0;
      let carriedPayments = [];
      for (const student of promotableStudents) {
        const promotion = addStudentPromotionToBatch(batch, student, bulkPromoteClassId, bulkCarryoverTargets, nextRoutes, sourceRoutes);
        batchWrites += promotion.writeCount;
        promoted += 1;
        carriedPayments = carriedPayments.concat(promotion.carriedPayments);
        if (batchWrites >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          batchWrites = 0;
        }
      }
      if (batchWrites > 0) await batch.commit();
      recordActivity({
        action: "students.bulk_promoted",
        actor: profile,
        schoolId,
        entity: "students",
        details: {
          classId: classFilter,
          className,
          fromYear: Number(year),
          toYear: nextAcademicYear,
          promoted,
          skipped,
          carriedPaymentCount: carriedPayments.length,
          carriedAmount: carriedPayments.reduce((sum, item) => sum + Number(item.amount || 0), 0),
        },
      });
      setBulkPromoteMessage(`Promoted ${promoted} students from ${className}. ${skipped > 0 ? `Skipped ${skipped}.` : ""}`);
      setBulkPromoteOpen(false);
      return "";
    } catch (error) {
      return friendlyUploadError(error);
    } finally {
      setBulkPromoting(false);
    }
  }

  function buildPaymentBreakdown(feeRows) {
    const paymentColumns = feeRows.map((feeRow, index) => ({
      key: feeRow.feeTypeId || `fee-${index}`,
      label: feeRow.feeName || `Fee ${index + 1}`,
    }));
    const columnTotals = Object.fromEntries(paymentColumns.map((column) => [column.key, 0]));
    const rowMap = new Map();
    feeRows.forEach((feeRow, feeIndex) => {
      const feeKey = feeRow.feeTypeId || `fee-${feeIndex}`;
      feeRow.payments.forEach((payment) => {
        const date = payment.date || "-";
        const receiptNo = payment.receiptNo || "-";
        const groupKey = `${date}__${receiptNo}`;
        if (!rowMap.has(groupKey)) {
          rowMap.set(groupKey, {
            key: groupKey,
            rawDate: payment.rawDate,
            date,
            receiptNo,
            amounts: {},
            total: 0,
          });
        }
        const row = rowMap.get(groupKey);
        row.amounts[feeKey] = Number(row.amounts[feeKey] || 0) + Number(payment.amount || 0);
        row.total += Number(payment.amount || 0);
        columnTotals[feeKey] = Number(columnTotals[feeKey] || 0) + Number(payment.amount || 0);
      });
    });
    const paymentRows = Array.from(rowMap.values()).sort((a, b) => compareDates(b.rawDate, a.rawDate));
    return {
      paymentColumns,
      paymentRows,
      paymentColumnTotals: columnTotals,
      paymentGrandTotal: paymentRows.reduce((sum, row) => sum + Number(row.total || 0), 0),
    };
  }

  function openStudentReport(item) {
    const studentPayments = indexes.paymentsByStudent.get(item.student.id) || [];
    const feeRows = getStudentFeeTypesIndexed(indexes, item.student)
      .filter((fee) => Number(fee.amount || 0) > 0)
      .map((fee) => {
        const feeName = indexes.feeNameById.get(fee.feeNameId);
        const expected = Number(fee.amount || 0);
        const feePayments = studentPayments
          .filter((payment) => payment.feeTypeId === fee.id)
          .sort((a, b) => compareDates(b.paidAt, a.paidAt));
        const paid = feePayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
        const balance = expected - paid;
        return {
          feeTypeId: fee.id,
          feeName: feeName?.name || fee.name || "Fee",
          bankInfo: feeBankInfo(fee),
          expected,
          paid,
          balance,
          status: paid >= expected ? "Paid" : paid > 0 ? "Partial" : "Unpaid",
          payments: feePayments.map((payment) => ({
            id: payment.id,
            rawDate: payment.paidAt,
            date: formatDate(payment.paidAt),
            amount: Number(payment.amount || 0),
            receiptNo: payment.receiptNo || "-",
            method: payment.method || "Bank",
          })),
        };
      });
    const paymentBreakdown = buildPaymentBreakdown(feeRows);
    setReportPreview({
      ...item,
      schoolName: currentSchool?.name || "",
      schoolRegion: currentSchool?.region || "",
      schoolDistrict: currentSchool?.district || "",
      schoolPhone: currentSchool?.phone || "",
      schoolLogoURL: currentSchool?.logoURL || "",
      studentPhone: item.student?.phone || "",
      feeLabel: selectedFeeName?.name || "All fees",
      termLabel: selectedPeriods.length && periodFilter !== "" ? termName(selectedPeriods[Number(periodFilter)], Number(periodFilter)) : "",
      feeRows,
      ...paymentBreakdown,
    });
  }

  function printReportPreview() {
    if (!reportPreview) return;
    const layout = normalizeFeesReportLayout(pdfLayout, currentSchool);
    const paymentColumns = reportPreview.paymentColumns || [];
    const paymentColgroup = [
      `<col style="width:18%">`,
      `<col style="width:17%">`,
      ...paymentColumns.map(() => `<col>`),
      `<col style="width:16%">`,
    ].join("");
    const paymentHeaderCells = paymentColumns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("");
    const paymentRows = reportPreview.paymentRows.length
      ? reportPreview.paymentRows.map((payment) => `
        <tr>
          <td>${escapeHtml(payment.date || "-")}</td>
          <td>${escapeHtml(payment.receiptNo)}</td>
          ${paymentColumns.map((column) => `<td class="money-cell">${Number(payment.amounts?.[column.key] || 0) > 0 ? escapeHtml(money.format(payment.amounts[column.key])) : "-"}</td>`).join("")}
          <td class="money-cell total-cell">${escapeHtml(money.format(payment.total || 0))}</td>
        </tr>
      `).join("")
      : `<tr><td colspan="${3 + paymentColumns.length}">No payments recorded for this student.</td></tr>`;
    const paymentTotalsRow = reportPreview.paymentRows.length
      ? `<tr>
          <td colspan="2"><strong>Total</strong></td>
          ${paymentColumns.map((column) => `<td class="money-cell total-cell">${escapeHtml(money.format(reportPreview.paymentColumnTotals?.[column.key] || 0))}</td>`).join("")}
          <td class="money-cell total-cell">${escapeHtml(money.format(reportPreview.paymentGrandTotal || 0))}</td>
        </tr>`
      : "";
    const feeSummaryRows = reportPreview.feeRows.length
      ? reportPreview.feeRows.map((feeRow) => `
        <tr>
          <td>${escapeHtml(feeRow.feeName)}</td>
          <td>${bankInfoHtml(feeRow.bankInfo)}</td>
          <td>${escapeHtml(money.format(feeRow.expected))}</td>
          <td>${escapeHtml(money.format(feeRow.paid))}</td>
          <td>${escapeHtml(balanceDisplayValue(feeRow.balance))}</td>
        </tr>
      `).join("")
      : `<tr><td colspan="5">No registered fees found for this student.</td></tr>`;
    const { blocks } = layout;
    const blockStyle = (block) => `left:${Number(block.x || 0)}px;top:${Number(block.y || 0)}px;${block.w ? `width:${Number(block.w)}px;` : ""}`;
    const textBlockHtml = (blockId) => {
      const block = blocks[blockId];
      if (!block || block.hidden) return "";
      const renderedText = applyFeesReportTokens(block.text, reportPreview, year).trim();
      if (!renderedText) return "";
      const safeAlign = ["left", "center", "right"].includes(block.align) ? block.align : "left";
      return `<div class="pdf-item text-block" style="${blockStyle(block)}font-size:${Number(block.size) || 11}px;font-weight:${block.bold ? 800 : 400};text-align:${safeAlign};">${escapeHtml(renderedText).replaceAll("\n", "<br>")}</div>`;
    };
    const logoBlockHtml = (blockId, src, label) => {
      const block = blocks[blockId];
      const safeSrc = safeImageUrl(src);
      if (!block || block.hidden || !safeSrc) return "";
      const logoSize = Number(block.size) || 72;
      return `<img class="pdf-item logo-block" style="${blockStyle(block)}width:${logoSize}px;height:${logoSize}px;" src="${escapeHtml(safeSrc)}" alt="${escapeHtml(label)}" />`;
    };
    const watermarkBlockHtml = () => {
      const block = blocks.watermarkLogo;
      const safeSrc = safeImageUrl(block?.dataUrl || layout.watermarkLogoDataUrl);
      if (!block || block.hidden || !safeSrc) return "";
      const wmSize = Number(block.size) || 260;
      return `<img class="pdf-item watermark-block" style="${blockStyle(block)}width:${wmSize}px;height:${wmSize}px;opacity:${Number(block.opacity || 0.1)};" src="${escapeHtml(safeSrc)}" alt="Watermark logo" />`;
    };
    const summaryBlock = blocks.summary;
    const paymentsBlock = blocks.payments;
    const paymentsPrintStyle = paymentsBlock
      ? `left:${Number(paymentsBlock.x || 0)}px;top:${dynamicPaymentsTop(layout, reportPreview)}px;${paymentsBlock.w ? `width:${Number(paymentsBlock.w)}px;` : ""}`
      : "";
    const printMarginMm = Number(layout.pageMargin || 0);
    const mmToPx = 96 / 25.4;
    const printScale = Math.min(((210 - (printMarginMm * 2)) * mmToPx) / 595, ((297 - (printMarginMm * 2)) * mmToPx) / 842);
    const safeFont = safeCssFontFamily(layout.fontFamily);
    const safeFontSize = Number(layout.fontSize) || 11;
    const safeHeaderColor = safeCssHexColor(layout.tableHeaderColor, "#e6f2f4");
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>${escapeHtml(reportPreview.name)} fee report</title>
          <style>
            @page { size: A4 portrait; margin: 0; }
            * { box-sizing: border-box; }
            html, body { width: 210mm; min-height: 297mm; margin: 0; background: white; }
            body { color: #0f172a; font-family: "${safeFont}", Arial, sans-serif; font-size: ${safeFontSize}px; }
            .print-page { width: 210mm; height: 297mm; overflow: hidden; padding: ${printMarginMm}mm; background: white; }
            .print-scale { width: ${595 * printScale}px; height: ${842 * printScale}px; overflow: visible; transform-origin: top left; transform: scale(${printScale}); }
            .report { position: relative; width: 595px; height: 842px; border: 0; padding: 0; overflow: hidden; }
            .pdf-item { position: absolute; }
            .text-block { line-height: 1.25; white-space: normal; overflow-wrap: anywhere; }
            .logo-block { object-fit: contain; border: 1px solid #cbd5e1; padding: 4px; background: white; }
            .watermark-block { object-fit: contain; pointer-events: none; z-index: 0; }
            .text-block, .logo-block, .summary, .payments-wrap { z-index: 1; }
            table { width: 100%; border-collapse: collapse; table-layout: fixed; page-break-inside: auto; }
            th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; word-break: break-word; overflow-wrap: anywhere; }
            th { background: ${safeHeaderColor}; color: #254451; font-weight: 700; }
            .summary { position: absolute; }
            .summary col:nth-child(1) { width: 17%; }
            .summary col:nth-child(2) { width: 29%; }
            .summary col:nth-child(3),
            .summary col:nth-child(4),
            .summary col:nth-child(5) { width: 18%; }
            .summary th:nth-child(3),
            .summary th:nth-child(4),
            .summary th:nth-child(5),
            .summary td:nth-child(3),
            .summary td:nth-child(4),
            .summary td:nth-child(5) { white-space: nowrap; word-break: normal; overflow-wrap: normal; text-align: right; }
            .summary tfoot td { font-weight: 800; background: #f8fbfc; }
            .payments-wrap { position: absolute; }
            .payments-title { margin: 0 0 6px; font-size: 13px; font-weight: 800; }
            .payments .money-cell { white-space: nowrap; word-break: normal; overflow-wrap: normal; text-align: right; }
            .payments .total-cell { font-weight: 800; background: #f8fbfc; }
            tr { page-break-inside: avoid; }
          </style>
        </head>
        <body>
          <div class="print-page">
            <div class="print-scale">
              <section class="report">
                ${watermarkBlockHtml()}
                ${logoBlockHtml("schoolLogo", reportPreview.schoolLogoURL, "School logo")}
                ${logoBlockHtml("systemLogo", blocks.systemLogo.dataUrl || layout.extraLogoDataUrl, "System logo")}
                ${textBlockHtml("header")}
                ${textBlockHtml("title")}
                ${textBlockHtml("meta")}
                ${textBlockHtml("bodyNote")}
                ${summaryBlock && !summaryBlock.hidden ? `<table class="summary" style="${blockStyle(summaryBlock)}">
                  <colgroup><col><col><col><col><col></colgroup>
                  <thead>
                    <tr><th>Fee type</th><th>Bank</th><th>Expected</th><th>Paid</th><th>Debt</th></tr>
                  </thead>
                  <tbody>${feeSummaryRows}</tbody>
                  <tfoot>
                    <tr><td>Total</td><td>-</td><td>${escapeHtml(money.format(reportPreview.expected))}</td><td>${escapeHtml(money.format(reportPreview.paid))}</td><td>${escapeHtml(balanceDisplayValue(reportPreview.balance))}</td></tr>
                  </tfoot>
                </table>` : ""}
                ${paymentsBlock && !paymentsBlock.hidden ? `<div class="payments-wrap" style="${paymentsPrintStyle}">
                  <div class="payments-title">Fee payment breakdown</div>
                  <table class="payments">
                    <colgroup>${paymentColgroup}</colgroup>
                    <thead>
                      <tr><th>Payment date</th><th>Receipt</th>${paymentHeaderCells}<th>Total</th></tr>
                    </thead>
                    <tbody>${paymentRows}</tbody>
                    ${paymentTotalsRow ? `<tfoot>${paymentTotalsRow}</tfoot>` : ""}
                  </table>
                </div>` : ""}
                ${textBlockHtml("footer")}
              </section>
            </div>
          </div>
        </body>
      </html>
    `;
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    const frameWindow = frame.contentWindow;
    const frameDocument = frameWindow?.document;
    if (!frameWindow || !frameDocument) {
      frame.remove();
      return;
    }
    frameDocument.open();
    frameDocument.write(html);
    frameDocument.close();
    setTimeout(() => {
      frameWindow.focus();
      frameWindow.print();
      setTimeout(() => frame.remove(), 1000);
    }, 250);
  }

  const designerPreview = useMemo(() => reportPreview || {
    name: report[0]?.name || "Student Name",
    className: report[0]?.className || "Class",
    stream: report[0]?.stream || "A",
    expected: report[0]?.expected || 0,
    paid: report[0]?.paid || 0,
    balance: report[0]?.balance || 0,
    status: report[0]?.status || "Status",
    schoolName: currentSchool?.name || "School",
    schoolRegion: currentSchool?.region || "",
    schoolDistrict: currentSchool?.district || "",
    schoolPhone: currentSchool?.phone || "",
    schoolLogoURL: currentSchool?.logoURL || "",
    studentPhone: "",
    feeLabel: selectedFeeName?.name || "All fees",
    termLabel: selectedPeriods.length && periodFilter !== "" ? termName(selectedPeriods[Number(periodFilter)], Number(periodFilter)) : "",
    feeRows: [
      {
        feeTypeId: "sample-fee",
        feeName: selectedFeeName?.name || "Registered fee",
        bankInfo: "Account name\nBank name - Account number",
        expected: report[0]?.expected || 0,
        paid: report[0]?.paid || 0,
        balance: report[0]?.balance || 0,
        status: report[0]?.status || "Status",
      },
    ],
    paymentColumns: [{ key: "sample-fee", label: selectedFeeName?.name || "Registered fee" }],
    paymentRows: [{
      key: "sample-row",
      date: todayDate(),
      receiptNo: "Receipt",
      amounts: { "sample-fee": report[0]?.paid || 0 },
      total: report[0]?.paid || 0,
    }],
    paymentColumnTotals: { "sample-fee": report[0]?.paid || 0 },
    paymentGrandTotal: report[0]?.paid || 0,
  }, [reportPreview, report, currentSchool, selectedFeeName, selectedPeriods, periodFilter]);

  const reportColumns = feeNameFilter
    ? ["Student", "Class", "Stream", "Expected", "Paid", "Debt", "Status"]
    : ["Student", "Class", "Stream", "Expected", "Paid", "Debt", "Status", "Actions"];

  const bulkPromotableOptions = useMemo(() => {
    if (!bulkPromoteOpen) return [];
    return promotableNextClassesForSelectedClass();
  }, [bulkPromoteOpen, classFilter, indexes, orderedNextYearClasses]);

  const bulkDefaultClassId = useMemo(() => {
    if (!bulkPromoteOpen) return "";
    const selectedOrder = classOrderValue(indexes.classById.get(classFilter));
    return (bulkPromotableOptions.find((item) => classOrderValue(item) === selectedOrder) || bulkPromotableOptions[0])?.id || "";
  }, [bulkPromoteOpen, bulkPromotableOptions, classFilter, indexes]);

  const bulkCarryoverFees = useMemo(() => {
    if (!bulkPromoteOpen || !classFilter) return [];
    const eligibleStudents = students.filter(
      (student) => student.classId === classFilter && student.status !== "inactive" && canPromoteStudent(student) && !isStudentPromoted(student),
    );
    return carryoverFeesForStudents(eligibleStudents);
  }, [bulkPromoteOpen, classFilter, students, studentPromotionMeta, promotedStudentIdSet]);

  return (
    <Panel title={`Collection report by student - ${year}`}>
      <div className="report-toolbar">
        <div className="fee-filter-buttons report-fee-filter-buttons">
          <button type="button" className={`action-button compact-button ${feeNameFilter ? "secondary-button" : "filter-active-button"}`} onClick={() => setFeeNameFilter("")}>All fees</button>
          {orderedFeeNames.map((feeName) => (
            <button
              type="button"
              className={`action-button compact-button ${feeNameFilter === feeName.id ? "filter-active-button" : "secondary-button"}`}
              onClick={() => setFeeNameFilter(feeName.id)}
              key={feeName.id}
            >
              {feeName.name}
            </button>
          ))}
        </div>
        <div className="report-filter-bar">
          {isSuper && (
            <button
              type="button"
              className="action-button secondary-button report-promote-class-button"
              onClick={() => setShowPdfDesigner(true)}
              title="Set fee report PDF layout"
            >
              <Pencil size={17} /> PDF layout
            </button>
          )}
          {!feeNameFilter && (
            <button
              type="button"
              className="primary action-button report-promote-class-button"
              onClick={() => {
                setBulkPromoteMessage("");
                setBulkPromoteError("");
                setBulkPromoteOpen(true);
              }}
              disabled={!classFilter || bulkPromoting || !nextYearIsAvailable}
              title={!classFilter ? "Select one class first" : `Promote selected class to ${nextAcademicYear}`}
            >
              {bulkPromoting ? <Loader small /> : <UsersRound size={17} />} Promote class
            </button>
          )}
          <div className="search report-search"><Search size={16} /><input placeholder="Search student or Prem" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <select aria-label="Class" value={classFilter} onChange={(event) => setClassFilter(event.target.value)}>
            <option value="">All classes</option>
            {orderedClasses.map((classItem) => <option key={classItem.id} value={classItem.id}>{classItem.name || "-"}</option>)}
          </select>
        </div>
      </div>
      {bulkPromoteMessage && <p className="success">{bulkPromoteMessage}</p>}
      {bulkPromoteError && <p className="error">{bulkPromoteError}</p>}
      {feeNameFilter && selectedPeriods.length > 0 && (
        <div className="term-filter-row">
          <select aria-label="Term" value={periodFilter} onChange={(event) => setPeriodFilter(Number(event.target.value))}>
            {selectedPeriods.map((period, index) => (
              <option value={index} key={period.id || `${selectedFeeName.id}-${index}`}>
                {termName(period, index)}
              </option>
            ))}
          </select>
        </div>
      )}
      <DataTable
        loading={reportsFetching}
        loadingText="Loading fee reports..."
        columns={reportColumns}
        items={report}
        getSortValue={(item, colIndex) => {
          if (colIndex === 0) return item.name;
          if (colIndex === 1) return item.classOrder;
          if (colIndex === 2) return item.stream;
          if (colIndex === 3) return item.expected;
          if (colIndex === 4) return item.paid;
          if (colIndex === 5) return item.balance;
          if (colIndex === 6) return item.status;
          return "";
        }}
        renderRow={(item) => {
          const baseRow = [
            item.name,
            item.className,
            item.stream,
            <span className="money-cell">{money.format(item.expected)}</span>,
            <span className="money-cell">{money.format(item.paid)}</span>,
            <span className="money-cell">{balanceDisplayValue(item.balance)}</span>,
            <span className={`status-pill ${reportStatusClassName(item.status)}`}>{item.status}</span>,
          ];
          if (feeNameFilter) return baseRow;
          return [
            ...baseRow,
            <div className="table-actions">
              {item.promoted ? (
                <button type="button" className="icon-button promoted-action-button" disabled title={`Promoted to ${nextAcademicYear}`}>
                  <CheckCircle2 size={17} />
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setPromotingStudent(item.student)}
                  disabled={!item.promotionReady || !nextYearIsAvailable || item.promoteOptionsCount === 0}
                  title={!item.promotionReady ? "Student has not completed all fees" : nextYearIsAvailable && item.promoteOptionsCount ? `Promote to ${nextAcademicYear}` : `No eligible ${nextAcademicYear} classes`}
                >
                  <ArrowUp size={17} />
                </button>
              )}
              <button type="button" className="icon-button" onClick={() => openStudentReport(item)} title="Download PDF">
                <Download size={17} />
              </button>
            </div>,
          ];
        }}
      />
      {promotingStudent && (
        <PromoteStudentModal
          key={promotingStudent.id}
          student={promotingStudent}
          year={year}
          nextAcademicYear={nextAcademicYear}
          promotableClasses={promotableNextClasses(promotingStudent)}
          defaultClassId={defaultNextClassId(promotingStudent)}
          canPromote={canPromoteStudent(promotingStudent)}
          overpaidFees={studentOverpaidFees(promotingStudent)}
          nextClassFeeOptions={nextClassFeeOptions}
          carryoverTargetFeeTypeId={carryoverTargetFeeTypeId}
          onPromote={promoteStudent}
          onClose={() => setPromotingStudent(null)}
        />
      )}
      {bulkPromoteOpen && (
        <BulkPromoteModal
          className={indexes.classById.get(classFilter)?.name || "selected class"}
          nextAcademicYear={nextAcademicYear}
          promotableClasses={bulkPromotableOptions}
          defaultClassId={bulkDefaultClassId}
          carryoverFees={bulkCarryoverFees}
          nextClassFeeOptions={nextClassFeeOptions}
          carryoverTargetFeeTypeId={carryoverTargetFeeTypeId}
          busy={bulkPromoting}
          onPromoteClass={promoteSelectedClass}
          onClose={() => setBulkPromoteOpen(false)}
        />
      )}
      {showPdfDesigner && (
        <PdfDesignerModal
          initialLayout={savedSchoolPdfLayout || savedPdfLayout}
          currentSchool={currentSchool}
          designerPreview={designerPreview}
          year={year}
          isSuper={isSuper}
          schoolId={schoolId}
          savedPdfLayout={savedPdfLayout}
          profile={profile}
          onClose={() => setShowPdfDesigner(false)}
        />
      )}
      {reportPreview && (
        <ReportPreviewModal
          reportPreview={reportPreview}
          pdfLayout={pdfLayout}
          currentSchool={currentSchool}
          year={year}
          onPrint={printReportPreview}
          onClose={() => setReportPreview(null)}
        />
      )}
    </Panel>
  );
}

function ConfirmActionModal({ title, message, confirmLabel = "Confirm", danger = false, busy = false, onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="form-stack">
        <p className="notice">{message}</p>
        <div className="row-actions">
          <button type="button" className="action-button secondary-button" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            type="button"
            className={danger ? "action-button danger-button" : "primary action-button"}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? <Loader small /> : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function SetupTransferModal({
  year,
  schoolId,
  schools,
  currentSchool,
  transferTargetSchools,
  classes,
  orderedClasses,
  feeNames,
  feeTypes,
  bankAccounts,
  profile,
  onSuccess,
  onClose,
}) {
  const [targetSchoolId, setTargetSchoolId] = useState(() => transferTargetSchools[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (!schoolId) {
      setError("Select source school first.");
      return;
    }
    if (!targetSchoolId || targetSchoolId === schoolId) {
      setError("Select another destination school.");
      return;
    }
    const fallbackRoutes = schoolRoutesForYear(currentSchool || schools.find((item) => item.id === schoolId), year);
    if (!classes.length && !feeNames.length && !feeTypes.length && !bankAccounts.length && !fallbackRoutes.length) {
      setError("No setup found to transfer.");
      return;
    }

    setBusy(true);
    try {
      const [
        targetClassesSnap,
        targetFeeNamesSnap,
        targetBankAccountsSnap,
        targetFeeTypesSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, "classes"), where("schoolId", "==", targetSchoolId), where("year", "==", Number(year)))),
        getDocs(query(collection(db, "feeNames"), where("schoolId", "==", targetSchoolId), where("year", "==", Number(year)))),
        getDocs(query(collection(db, "bankAccounts"), where("schoolId", "==", targetSchoolId))),
        getDocs(query(collection(db, "feeTypes"), where("schoolId", "==", targetSchoolId), where("year", "==", Number(year)))),
      ]);
      const targetClasses = targetClassesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const targetFeeNames = targetFeeNamesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const targetBankAccounts = targetBankAccountsSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const targetFeeTypes = targetFeeTypesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const targetClassByName = new Map(targetClasses.map((item) => [normalizeCsvKey(item.name), item]));
      const targetFeeNameByName = new Map(targetFeeNames.map((item) => [normalizeCsvKey(item.name), item]));
      const targetBankByFeeName = new Map(targetBankAccounts.map((item) => [item.feeNameId, item]));
      const targetFeeTypeKeys = new Set(targetFeeTypes.map((item) => `${item.classId}|${item.feeNameId}`));

      let batch = writeBatch(db);
      let batchWrites = 0;
      const commitIfNeeded = async (force = false) => {
        if (!batchWrites || (!force && batchWrites < 430)) return;
        await batch.commit();
        batch = writeBatch(db);
        batchWrites = 0;
      };

      const feeNameIdMap = new Map();
      let copiedFeeNames = 0;
      for (const feeNameItem of feeNames) {
        const key = normalizeCsvKey(feeNameItem.name);
        const existing = targetFeeNameByName.get(key);
        if (existing) {
          feeNameIdMap.set(feeNameItem.id, existing.id);
          continue;
        }
        const ref = doc(collection(db, "feeNames"));
        feeNameIdMap.set(feeNameItem.id, ref.id);
        targetFeeNameByName.set(key, { ...feeNameItem, id: ref.id });
        const { id, createdAt, updatedAt, ...data } = feeNameItem;
        batch.set(ref, {
          ...data,
          schoolId: targetSchoolId,
          year: Number(year),
          copiedFromSchoolId: schoolId,
          copiedFromId: id,
          createdAt: serverTimestamp(),
        });
        batchWrites += 1;
        copiedFeeNames += 1;
        await commitIfNeeded();
      }

      const bankAccountIdMap = new Map();
      let copiedBankAccounts = 0;
      for (const account of bankAccounts) {
        const targetFeeNameId = feeNameIdMap.get(account.feeNameId);
        if (!targetFeeNameId) continue;
        const existing = targetBankByFeeName.get(targetFeeNameId);
        if (existing) {
          bankAccountIdMap.set(account.id, existing.id);
          continue;
        }
        const ref = doc(collection(db, "bankAccounts"));
        bankAccountIdMap.set(account.id, ref.id);
        targetBankByFeeName.set(targetFeeNameId, { ...account, id: ref.id, feeNameId: targetFeeNameId });
        const targetFeeName = [...targetFeeNameByName.values()].find((item) => item.id === targetFeeNameId);
        const { id, createdAt, updatedAt, ...data } = account;
        batch.set(ref, {
          ...data,
          schoolId: targetSchoolId,
          feeNameId: targetFeeNameId,
          feeName: targetFeeName?.name || account.feeName || "",
          copiedFromSchoolId: schoolId,
          copiedFromId: id,
          createdAt: serverTimestamp(),
        });
        batchWrites += 1;
        copiedBankAccounts += 1;
        await commitIfNeeded();
      }

      const classIdMap = new Map();
      let copiedClasses = 0;
      for (const classItem of orderedClasses) {
        const key = normalizeCsvKey(classItem.name);
        const existing = targetClassByName.get(key);
        if (existing) {
          classIdMap.set(classItem.id, existing.id);
          continue;
        }
        const ref = doc(collection(db, "classes"));
        classIdMap.set(classItem.id, ref.id);
        targetClassByName.set(key, { ...classItem, id: ref.id });
        const { id, createdAt, updatedAt, ...data } = classItem;
        batch.set(ref, {
          ...data,
          schoolId: targetSchoolId,
          year: Number(year),
          copiedFromSchoolId: schoolId,
          copiedFromId: id,
          createdAt: serverTimestamp(),
        });
        batchWrites += 1;
        copiedClasses += 1;
        await commitIfNeeded();
      }

      let copiedFeeTypes = 0;
      for (const feeType of feeTypes) {
        const targetClassId = classIdMap.get(feeType.classId);
        const targetFeeNameId = feeNameIdMap.get(feeType.feeNameId);
        if (!targetClassId || !targetFeeNameId) continue;
        const key = `${targetClassId}|${targetFeeNameId}`;
        if (targetFeeTypeKeys.has(key)) continue;
        const ref = doc(collection(db, "feeTypes"));
        const targetClass = [...targetClassByName.values()].find((item) => item.id === targetClassId);
        const targetFeeName = [...targetFeeNameByName.values()].find((item) => item.id === targetFeeNameId);
        const targetBankAccount = targetBankByFeeName.get(targetFeeNameId);
        const { id, createdAt, updatedAt, ...data } = feeType;
        batch.set(ref, {
          ...data,
          schoolId: targetSchoolId,
          year: Number(year),
          classId: targetClassId,
          className: targetClass?.name || feeType.className || "",
          classCode: targetClass?.classCode || feeType.classCode || "",
          classIndex: targetClass?.classIndex ?? feeType.classIndex ?? "",
          feeNameId: targetFeeNameId,
          name: targetFeeName?.name || feeType.name || "",
          amount: Number(targetFeeName?.amount ?? feeType.amount ?? 0),
          bankAccountId: targetBankAccount?.id || "",
          bankAccountName: targetBankAccount?.accountName || feeType.bankAccountName || "",
          bankAccountNo: targetBankAccount?.accountNo || feeType.bankAccountNo || "",
          bankName: targetBankAccount?.bankName || feeType.bankName || "",
          copiedFromSchoolId: schoolId,
          copiedFromId: id,
          createdAt: serverTimestamp(),
        });
        targetFeeTypeKeys.add(key);
        batchWrites += 1;
        copiedFeeTypes += 1;
        await commitIfNeeded();
      }

      await commitIfNeeded(true);
      const sourceSchoolSnap = await getDoc(doc(db, "schools", schoolId));
      const sourceSchoolObj = sourceSchoolSnap.exists()
        ? { id: sourceSchoolSnap.id, ...sourceSchoolSnap.data() }
        : (currentSchool || schools.find((item) => item.id === schoolId));
      const sourceRoutes = schoolRoutesForYear(sourceSchoolObj, year);
      let copiedRoutesCount = 0;
      if (sourceRoutes.length > 0) {
        const targetSchoolSnap = await getDoc(doc(db, "schools", targetSchoolId));
        const targetRoutesByYear = { ...(targetSchoolSnap.data()?.routesByYear || {}) };
        const existingTargetRoutes = Array.isArray(targetRoutesByYear[String(year)]) ? targetRoutesByYear[String(year)] : [];
        const existingKeys = new Set(existingTargetRoutes.map((r) => normalizeCsvKey(r.name)));
        const existingCopiedIds = new Set(existingTargetRoutes.map((r) => r.copiedFromRouteId).filter(Boolean));
        let nextIndex = nextRouteNumberMeta(existingTargetRoutes).routeIndex;
        const addedRoutes = [];
        sourceRoutes.forEach((route) => {
          if (existingKeys.has(normalizeCsvKey(route.name)) || existingCopiedIds.has(route.id)) return;
          addedRoutes.push({
            id: makeSessionId(),
            routeIndex: nextIndex,
            routeCode: routeNumberLabel(nextIndex),
            name: route.name,
            year: Number(year),
            copiedFromSchoolId: schoolId,
            copiedFromRouteId: route.id,
            createdAt: Date.now(),
          });
          existingKeys.add(normalizeCsvKey(route.name));
          existingCopiedIds.add(route.id);
          nextIndex += 1;
        });
        copiedRoutesCount = addedRoutes.length;
        if (addedRoutes.length > 0) {
          targetRoutesByYear[String(year)] = [...existingTargetRoutes, ...addedRoutes];
          await updateDoc(doc(db, "schools", targetSchoolId), {
            routesByYear: targetRoutesByYear,
            updatedAt: serverTimestamp(),
          });
        }
      }
      const sourceSchoolName = sourceSchoolObj?.name || "source school";
      const targetSchoolName = schools.find((item) => item.id === targetSchoolId)?.name || "destination school";
      recordActivity({
        action: "setup.transferred_to_school",
        actor: profile,
        schoolId,
        entity: "setup",
        details: {
          fromSchoolId: schoolId,
          toSchoolId: targetSchoolId,
          year: Number(year),
          copiedFeeNames,
          copiedBankAccounts,
          copiedClasses,
          copiedFeeTypes,
          copiedRoutes: copiedRoutesCount,
        },
      });
      onSuccess(`Transferred setup from ${sourceSchoolName} to ${targetSchoolName}: ${copiedFeeNames} fees, ${copiedBankAccounts} bank accounts, ${copiedClasses} classes, ${copiedFeeTypes} fee types, ${copiedRoutesCount} routes.`);
    } catch (err) {
      setError(err?.message || "Setup transfer failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Transfer setup - ${year}`} onClose={onClose}>
      <form className="form-stack" onSubmit={handleSubmit}>
        <label>Destination school
          <select required value={targetSchoolId} onChange={(event) => setTargetSchoolId(event.target.value)}>
            <option value="">Select school</option>
            {transferTargetSchools.map((school) => (
              <option value={school.id} key={school.id}>{school.name}</option>
            ))}
          </select>
        </label>
        <p className="empty-inline">This copies fee names, bank accounts, classes, routes, and configured fee types for {year}. Students and payments are not copied.</p>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={!targetSchoolId || busy}>
          {busy ? <Loader small /> : <ArrowRight size={17} />} Transfer setup
        </button>
      </form>
    </Modal>
  );
}

function SetupRoutesModal({ schoolId, year, profile, currentSchool, students = [], onClose }) {
  const routes = useMemo(() => schoolRoutesForYear(currentSchool, year), [currentSchool, year]);
  const nextMeta = useMemo(() => nextRouteNumberMeta(routes), [routes]);
  const [routeName, setRouteName] = useState("");
  const [editingRoute, setEditingRoute] = useState(null);
  const [expanded, setExpanded] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [error, setError] = useState("");
  const [editError, setEditError] = useState("");
  const [saving, setSaving] = useState(false);

  const studentCountByRouteId = useMemo(() => {
    const map = new Map();
    students.forEach((student) => {
      if (isActiveStudent(student) && student.routeId) {
        map.set(student.routeId, (map.get(student.routeId) || 0) + 1);
      }
    });
    return map;
  }, [students]);

  async function addRoute(event) {
    event.preventDefault();
    const cleanName = capitalizeEach(routeName).trim();
    if (!cleanName) {
      setError("Enter route name.");
      return;
    }
    if (routes.some((item) => item.name.trim().toLowerCase() === cleanName.toLowerCase())) {
      setError("A route with this name already exists.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const nextRoute = {
        id: makeSessionId(),
        routeIndex: nextMeta.routeIndex,
        routeCode: nextMeta.routeCode,
        name: cleanName,
        year: Number(year),
        createdAt: Date.now(),
      };
      const nextRoutesByYear = {
        ...(currentSchool?.routesByYear || {}),
        [String(year)]: [...routes, nextRoute],
      };
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "routes.created",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: { routeCode: nextRoute.routeCode, name: cleanName, year: Number(year) },
      });
      setRouteName("");
    } catch (err) {
      setError(err?.message || "Failed to save route.");
    } finally {
      setSaving(false);
    }
  }

  async function saveRouteEdit() {
    if (!editingRoute) return;
    const cleanName = capitalizeEach(editingRoute.name).trim();
    if (!cleanName) {
      setEditError("Enter route name.");
      return;
    }
    if (routes.some((item) => item.id !== editingRoute.id && item.name.trim().toLowerCase() === cleanName.toLowerCase())) {
      setEditError("A route with this name already exists.");
      return;
    }
    setSaving(true);
    setEditError("");
    try {
      const updatedList = routes.map((item) => item.id === editingRoute.id ? { ...item, name: cleanName } : item);
      const nextRoutesByYear = {
        ...(currentSchool?.routesByYear || {}),
        [String(year)]: updatedList,
      };
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
      const affectedStudents = students.filter((student) => student.routeId === editingRoute.id);
      for (let i = 0; i < affectedStudents.length; i += 450) {
        const batch = writeBatch(db);
        affectedStudents.slice(i, i + 450).forEach((student) => {
          batch.update(doc(db, "students", student.id), {
            routeCode: editingRoute.routeCode,
            routeName: cleanName,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      recordActivity({
        action: "routes.updated",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: { routeId: editingRoute.id, routeCode: editingRoute.routeCode, name: cleanName, year: Number(year) },
      });
      setEditingRoute(null);
    } catch (err) {
      setEditError(err?.message || "Failed to update route.");
    } finally {
      setSaving(false);
    }
  }

  function requestDeleteRoute(routeItem) {
    const count = studentCountByRouteId.get(routeItem.id) || 0;
    if (count > 0) {
      setEditError(`${routeItem.routeCode} (${routeItem.name}) is assigned to ${count} student(s), so can't be deleted.`);
      setEditingRoute({ ...routeItem });
      return;
    }
    setConfirmDeleteId(routeItem.id);
  }

  async function confirmDeleteRoute(routeItem) {
    setSaving(true);
    try {
      const updatedList = routes.filter((item) => item.id !== routeItem.id);
      const nextRoutesByYear = {
        ...(currentSchool?.routesByYear || {}),
        [String(year)]: updatedList,
      };
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "routes.deleted",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: { routeId: routeItem.id, routeCode: routeItem.routeCode, name: routeItem.name, year: Number(year) },
      });
      setConfirmDeleteId("");
      setEditingRoute(null);
      setEditError("");
    } catch (err) {
      setEditError(err?.message || "Failed to delete route.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Manage routes - ${year}`} onClose={onClose}>
      <form onSubmit={addRoute} className="form-stack">
        <label>
          Route #
          <input value={nextMeta.routeCode} readOnly disabled />
        </label>
        <label>
          Route name
          <input
            required
            placeholder="e.g. Kimara - Mbezi"
            value={routeName}
            onChange={(e) => {
              setError("");
              setRouteName(capitalizeEach(e.target.value));
            }}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary setup-submit-button" disabled={!schoolId || saving}>
          {saving ? <Loader small /> : <Plus size={17} />} Add route
        </button>
      </form>
      <div className="setup-fold-area">
        <button type="button" className="setup-fold-trigger" onClick={() => setExpanded((value) => !value)}>
          <span>{expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />} Saved routes</span>
          <strong>{routes.length}</strong>
        </button>
        {expanded && (
          <div className="setup-inline-list">
            {routes.length === 0 ? <p className="empty-inline">No routes yet</p> : routes.map((item) => {
              const isEditing = editingRoute?.id === item.id;
              const assignedCount = studentCountByRouteId.get(item.id) || 0;
              return (
                <div className="setup-list-row" key={item.id}>
                  <strong>{item.routeCode}</strong>
                  {isEditing ? (
                    <input
                      required
                      value={editingRoute.name}
                      onChange={(e) => {
                        setEditError("");
                        setEditingRoute({ ...editingRoute, name: capitalizeEach(e.target.value) });
                      }}
                    />
                  ) : (
                    <span>{item.name} ({assignedCount} students)</span>
                  )}
                  <div className="row-actions">
                    {isEditing ? (
                      <>
                        <button type="button" className="primary action-button compact-button" onClick={saveRouteEdit} disabled={saving}>Save</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setEditingRoute(null);
                          setEditError("");
                        }}>Cancel</button>
                      </>
                    ) : confirmDeleteId === item.id ? (
                      <>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => confirmDeleteRoute(item)} disabled={saving}>Confirm</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => setConfirmDeleteId("")}>No</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setEditError("");
                          setConfirmDeleteId("");
                          setEditingRoute({ ...item });
                        }}>Edit</button>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => requestDeleteRoute(item)}>Delete</button>
                      </>
                    )}
                  </div>
                  {isEditing && editError && <p className="error full-span">{editError}</p>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

function SetupFeesModal({ schoolId, year, profile, feeNames, feeTypes, bankAccounts, onClose }) {
  const [feeName, setFeeName] = useState({ name: "", amount: "", periodCount: 1, periods: defaultFeePaymentPeriods(1), assignRoutes: false });
  const [editingFeeName, setEditingFeeName] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!expanded) return undefined;
    function closeExpandedSection(event) {
      if (!event.target.closest(".setup-fold-area")) {
        setExpanded(false);
      }
    }
    document.addEventListener("mousedown", closeExpandedSection);
    return () => document.removeEventListener("mousedown", closeExpandedSection);
  }, [expanded]);

  function feePeriodAllocated() {
    return (feeName.periods || []).reduce((sum, period) => sum + Number(period.amount || 0), 0);
  }

  function feePeriodAllocatedExcluding(periodIndex) {
    return (feeName.periods || []).reduce((sum, period, index) => index === periodIndex ? sum : sum + Number(period.amount || 0), 0);
  }

  function feePeriodRemainingForInput(periodIndex) {
    return Math.max(Number(feeName.amount || 0) - feePeriodAllocatedExcluding(periodIndex), 0);
  }

  function feePeriodsBalanced() {
    return Number(feeName.amount || 0) > 0 && feePeriodAllocated() === Number(feeName.amount || 0);
  }

  function changeFeePeriodCount(count) {
    setError("");
    setFeeName((current) => ({ ...current, periodCount: Number(count), periods: defaultFeePaymentPeriods(Number(count)) }));
  }

  function toggleFeePeriodMonth(periodIndex, month) {
    const period = feeName.periods?.[periodIndex];
    const isSelected = period?.months.includes(month);
    if (!isSelected && periodMonthLocked(feeName.periods || [], month, periodIndex)) return;
    setError("");
    setFeeName((current) => ({
      ...current,
      periods: current.periods.map((item, index) => {
        if (index !== periodIndex) return item;
        const hasMonth = item.months.includes(month);
        return {
          ...item,
          months: hasMonth
            ? item.months.filter((m) => m !== month)
            : [...item.months, month].sort((a, b) => monthOptions.indexOf(a) - monthOptions.indexOf(b)),
        };
      }),
    }));
  }

  function setFeePeriodAmount(periodIndex, value) {
    setError("");
    const numericValue = Number(value || 0);
    const maxValue = feePeriodRemainingForInput(periodIndex);
    const nextValue = value === "" ? "" : String(Math.min(Math.max(numericValue, 0), maxValue));
    setFeeName((current) => ({
      ...current,
      periods: current.periods.map((period, index) => index === periodIndex ? { ...period, amount: nextValue } : period),
    }));
  }

  function feeNamePeriodsForEdit(item) {
    if (Array.isArray(item?.paymentPeriods) && item.paymentPeriods.length) {
      return item.paymentPeriods.map((period, index) => ({
        id: period.id || `period-${index + 1}`,
        name: termName(period, index),
        months: Array.isArray(period.months) ? period.months.filter((month) => monthOptions.includes(month)) : [],
        amount: period.amount === undefined ? "" : String(period.amount),
      }));
    }
    return defaultFeePaymentPeriods(item?.periodCount || 1);
  }

  function editingFeeAllocated() {
    return (editingFeeName?.periods || []).reduce((sum, period) => sum + Number(period.amount || 0), 0);
  }

  function editingFeeAllocatedExcluding(periodIndex) {
    return (editingFeeName?.periods || []).reduce((sum, period, index) => index === periodIndex ? sum : sum + Number(period.amount || 0), 0);
  }

  function editingFeeRemainingForInput(periodIndex) {
    return Math.max(Number(editingFeeName?.amount || 0) - editingFeeAllocatedExcluding(periodIndex), 0);
  }

  function editingFeePeriodsBalanced() {
    return Number(editingFeeName?.amount || 0) > 0 && editingFeeAllocated() === Number(editingFeeName.amount || 0);
  }

  function changeEditingFeePeriodCount(count) {
    setError("");
    setEditingFeeName((current) => ({ ...current, periodCount: Number(count), periods: defaultFeePaymentPeriods(Number(count)) }));
  }

  function toggleEditingFeePeriodMonth(periodIndex, month) {
    const periods = editingFeeName?.periods || [];
    const period = periods[periodIndex];
    const isSelected = period?.months.includes(month);
    if (!isSelected && periodMonthLocked(periods, month, periodIndex)) return;
    setError("");
    setEditingFeeName((current) => ({
      ...current,
      periods: current.periods.map((item, index) => {
        if (index !== periodIndex) return item;
        const hasMonth = item.months.includes(month);
        return {
          ...item,
          months: hasMonth
            ? item.months.filter((m) => m !== month)
            : [...item.months, month].sort((a, b) => monthOptions.indexOf(a) - monthOptions.indexOf(b)),
        };
      }),
    }));
  }

  function setEditingFeePeriodAmount(periodIndex, value) {
    setError("");
    const numericValue = Number(value || 0);
    const maxValue = editingFeeRemainingForInput(periodIndex);
    const nextValue = value === "" ? "" : String(Math.min(Math.max(numericValue, 0), maxValue));
    setEditingFeeName((current) => ({
      ...current,
      periods: current.periods.map((period, index) => index === periodIndex ? { ...period, amount: nextValue } : period),
    }));
  }

  async function addFeeName(event) {
    event.preventDefault();
    const cleanFeeName = feeName.name.trim();
    const feeNameAmount = Number(feeName.amount);
    if (!feeNameAmount || feeNameAmount <= 0) {
      setError("Enter fee amount.");
      return;
    }
    const emptyPeriod = feeName.periods.find((period) => period.months.length === 0);
    if (emptyPeriod) {
      const emptyIndex = feeName.periods.findIndex((period) => period.id === emptyPeriod.id);
      setError(`${termName(emptyPeriod, emptyIndex >= 0 ? emptyIndex : 0)} must have at least one month.`);
      return;
    }
    const orderError = periodOrderError(feeName.periods);
    if (orderError) {
      setError(orderError);
      return;
    }
    if (!feePeriodsBalanced()) {
      setError("Fee terms must balance before saving.");
      return;
    }
    setSaving(true);
    try {
      const paymentPeriods = feeName.periods.map((period, index) => ({
        id: period.id || `period-${index + 1}`,
        name: termName(period, index),
        months: monthOptions.filter((month) => period.months.includes(month)),
        amount: Number(period.amount || 0),
      }));
      const docRef = await addDoc(collection(db, "feeNames"), {
        name: cleanFeeName,
        amount: feeNameAmount,
        assignRoutes: Boolean(feeName.assignRoutes),
        periodCount: Number(feeName.periodCount || paymentPeriods.length),
        paymentPeriods,
        schoolId,
        year: Number(year),
        createdAt: serverTimestamp(),
      });
      recordActivity({
        action: "fee_names.created",
        actor: profile,
        schoolId,
        entity: "feeNames",
        entityId: docRef.id,
        details: { name: cleanFeeName, amount: feeNameAmount, assignRoutes: Boolean(feeName.assignRoutes), year: Number(year) },
      });
      setFeeName({ name: "", amount: "", periodCount: 1, periods: defaultFeePaymentPeriods(1), assignRoutes: false });
      setError("");
    } finally {
      setSaving(false);
    }
  }

  async function saveFeeNameEdit() {
    const cleanFeeName = editingFeeName.name.trim();
    if (!cleanFeeName) {
      setError("Enter fee name.");
      return;
    }
    const feeNameAmount = Number(editingFeeName.amount);
    const emptyPeriod = editingFeeName.periods.find((period) => period.months.length === 0);
    if (emptyPeriod) {
      const emptyIndex = editingFeeName.periods.findIndex((period) => period.id === emptyPeriod.id);
      setError(`${termName(emptyPeriod, emptyIndex >= 0 ? emptyIndex : 0)} must have at least one month.`);
      return;
    }
    const orderError = periodOrderError(editingFeeName.periods);
    if (orderError) {
      setError(orderError);
      return;
    }
    if (!editingFeePeriodsBalanced()) {
      setError("Fee terms must balance before saving.");
      return;
    }
    setSaving(true);
    try {
      const paymentPeriods = editingFeeName.periods.map((period, index) => ({
        id: period.id || `period-${index + 1}`,
        name: termName(period, index),
        months: monthOptions.filter((month) => period.months.includes(month)),
        amount: Number(period.amount || 0),
      }));
      const batch = writeBatch(db);
      batch.update(doc(db, "feeNames", editingFeeName.id), {
        name: cleanFeeName,
        amount: feeNameAmount,
        assignRoutes: Boolean(editingFeeName.assignRoutes),
        periodCount: Number(editingFeeName.periodCount || paymentPeriods.length),
        paymentPeriods,
        updatedAt: serverTimestamp(),
      });
      feeTypes.filter((item) => item.feeNameId === editingFeeName.id).forEach((item) => {
        batch.update(doc(db, "feeTypes", item.id), {
          name: cleanFeeName,
          amount: feeNameAmount,
          assignRoutes: Boolean(editingFeeName.assignRoutes),
          updatedAt: serverTimestamp(),
        });
      });
      bankAccounts.filter((item) => item.feeNameId === editingFeeName.id).forEach((item) => {
        batch.update(doc(db, "bankAccounts", item.id), {
          feeName: cleanFeeName,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      recordActivity({
        action: "fee_names.updated",
        actor: profile,
        schoolId,
        entity: "feeNames",
        entityId: editingFeeName.id,
        details: { name: cleanFeeName, amount: feeNameAmount, year: Number(year) },
      });
      setEditingFeeName(null);
      setError("");
    } finally {
      setSaving(false);
    }
  }

  function requestDeleteFeeName(feeNameItem) {
    const usedInFeeTypes = feeTypes.some((item) => item.feeNameId === feeNameItem.id);
    const usedInBankAccounts = bankAccounts.some((item) => item.feeNameId === feeNameItem.id);
    if (usedInFeeTypes || usedInBankAccounts) {
      const places = [
        usedInFeeTypes ? "assigned fees" : "",
        usedInBankAccounts ? "bank accounts" : "",
      ].filter(Boolean).join(", ");
      setError(`Fee name ${feeNameItem.name} is used in ${places}, so can't be deleted.`);
      setEditingFeeName({
        ...feeNameItem,
        amount: String(feeNameItem.amount || ""),
        periodCount: feeNameItem.periodCount || feeNameItem.paymentPeriods?.length || 1,
        periods: feeNamePeriodsForEdit(feeNameItem),
      });
      return;
    }
    setConfirmDelete(feeNameItem);
  }

  async function confirmDeleteFeeName() {
    if (!confirmDelete) return;
    setSaving(true);
    try {
      await deleteDoc(doc(db, "feeNames", confirmDelete.id));
      recordActivity({
        action: "fee_names.deleted",
        actor: profile,
        schoolId,
        entity: "feeNames",
        entityId: confirmDelete.id,
        details: { name: confirmDelete.name, amount: Number(confirmDelete.amount || 0), year: Number(year) },
      });
      setConfirmDelete(null);
      setEditingFeeName(null);
      setError("");
    } finally {
      setSaving(false);
    }
  }

  const allocated = feePeriodAllocated();
  const balance = Number(feeName.amount || 0) - allocated;

  return (
    <Modal title="Add fees" onClose={onClose}>
      <form onSubmit={addFeeName} className="form-stack payment-period-form">
        <div className="form-grid">
          <label>Fee name<input required placeholder="Fee name" value={feeName.name} onChange={(e) => setFeeName({ ...feeName, name: e.target.value })} /></label>
          <label>Amount<input required type="number" min="0" placeholder="Amount" value={feeName.amount} onChange={(e) => setFeeName({ ...feeName, amount: e.target.value })} /></label>
          <label className="full-span">Payment terms
            <select value={feeName.periodCount} onChange={(event) => changeFeePeriodCount(event.target.value)}>
              <option value="1">One term</option>
              <option value="2">Two terms</option>
              <option value="3">Three terms</option>
              <option value="4">Four terms</option>
            </select>
          </label>
          <label className="checkbox-line full-span">
            <input
              type="checkbox"
              checked={Boolean(feeName.assignRoutes)}
              onChange={(event) => setFeeName({ ...feeName, assignRoutes: event.target.checked })}
            />
            <span>Assign routes to this fee (students with this fee must select a route)</span>
          </label>
        </div>
        <div className="payment-period-grid">
          {feeName.periods.map((period, periodIndex) => {
            const inputMax = feePeriodRemainingForInput(periodIndex);
            return (
              <section className="payment-period-box" key={period.id}>
                <h3>{termName(period, periodIndex)}</h3>
                <div className="month-grid">
                  {monthOptions.map((month) => {
                    const locked = periodMonthLocked(feeName.periods || [], month, periodIndex);
                    const selected = period.months.includes(month);
                    return (
                      <label className={`checkbox-line month-option ${locked ? "month-locked" : ""}`} key={month}>
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={locked && !selected}
                          onChange={() => toggleFeePeriodMonth(periodIndex, month)}
                        />
                        <span>{month}</span>
                      </label>
                    );
                  })}
                </div>
                <label className={`period-fee-limit ${balance === 0 && Number(feeName.amount || 0) > 0 ? "balance-ok-inline" : ""}`}>
                  <span className="period-fee-title">{feeName.name || "Fee"}</span>
                  <span className="period-fee-meta">
                    Total {money.format(feeName.amount || 0)} | Allocated {money.format(allocated)} | Debt {money.format(balance)}
                  </span>
                  <input
                    type="number"
                    min="0"
                    max={inputMax}
                    value={period.amount || ""}
                    onChange={(event) => setFeePeriodAmount(periodIndex, event.target.value)}
                  />
                </label>
              </section>
            );
          })}
        </div>
        {error && <p className="error">{error}</p>}
        <button className="primary setup-submit-button" disabled={!schoolId || !feePeriodsBalanced() || saving}>
          {saving ? <Loader small /> : <Plus size={17} />} Add fee name
        </button>
      </form>
      <div className="setup-fold-area">
        <button type="button" className="setup-fold-trigger" onClick={() => setExpanded((value) => !value)}>
          <span>{expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />} Saved fee names</span>
          <strong>{feeNames.length}</strong>
        </button>
        {expanded && (
          <div className="setup-inline-list">
            {feeNames.length === 0 ? <p className="empty-inline">No fee names yet</p> : feeNames.map((item) => {
              const isEditing = editingFeeName?.id === item.id;
              const editAllocated = isEditing ? editingFeeAllocated() : 0;
              const editBalance = isEditing ? Number(editingFeeName.amount || 0) - editAllocated : 0;
              return (
                <div className="setup-list-row" key={item.id}>
                  {isEditing ? (
                    <>
                      <input required value={editingFeeName.name} onChange={(e) => setEditingFeeName({ ...editingFeeName, name: e.target.value })} />
                      <input required type="number" min="0" value={editingFeeName.amount} onChange={(e) => setEditingFeeName({ ...editingFeeName, amount: e.target.value })} />
                      <div className="fee-edit-periods full-span">
                        <label>Payment terms
                          <select value={editingFeeName.periodCount || editingFeeName.periods?.length || 1} onChange={(event) => changeEditingFeePeriodCount(event.target.value)}>
                            <option value="1">One term</option>
                            <option value="2">Two terms</option>
                            <option value="3">Three terms</option>
                            <option value="4">Four terms</option>
                          </select>
                        </label>
                        <label className="checkbox-line">
                          <input
                            type="checkbox"
                            checked={Boolean(editingFeeName.assignRoutes)}
                            onChange={(event) => setEditingFeeName({ ...editingFeeName, assignRoutes: event.target.checked })}
                          />
                          <span>Assign routes to this fee (students must select a route)</span>
                        </label>
                        <div className="payment-period-grid">
                          {(editingFeeName.periods || []).map((period, periodIndex) => {
                            const inputMax = editingFeeRemainingForInput(periodIndex);
                            return (
                              <section className="payment-period-box" key={period.id}>
                                <h3>{termName(period, periodIndex)}</h3>
                                <div className="month-grid">
                                  {monthOptions.map((month) => {
                                    const locked = periodMonthLocked(editingFeeName.periods || [], month, periodIndex);
                                    const selected = period.months.includes(month);
                                    return (
                                      <label className={`checkbox-line month-option ${locked ? "month-locked" : ""}`} key={month}>
                                        <input
                                          type="checkbox"
                                          checked={selected}
                                          disabled={locked && !selected}
                                          onChange={() => toggleEditingFeePeriodMonth(periodIndex, month)}
                                        />
                                        <span>{month}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                                <label className={`period-fee-limit ${editBalance === 0 && Number(editingFeeName.amount || 0) > 0 ? "balance-ok-inline" : ""}`}>
                                  <span className="period-fee-title">{editingFeeName.name || "Fee"}</span>
                                  <span className="period-fee-meta">
                                    Total {money.format(editingFeeName.amount || 0)} | Allocated {money.format(editAllocated)} | Debt {money.format(editBalance)}
                                  </span>
                                  <input
                                    type="number"
                                    min="0"
                                    max={inputMax}
                                    value={period.amount || ""}
                                    onChange={(event) => setEditingFeePeriodAmount(periodIndex, event.target.value)}
                                  />
                                </label>
                              </section>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  ) : (
                      <>
                        <span>{item.name}{item.assignRoutes ? " (Routes)" : ""}</span>
                        <strong>{money.format(item.amount || 0)}</strong>
                      </>
                    )}
                  <div className="row-actions">
                    {isEditing ? (
                      <>
                        <button type="button" className="primary action-button compact-button" onClick={saveFeeNameEdit} disabled={saving}>Save</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setEditingFeeName(null);
                          setError("");
                        }}>Cancel</button>
                      </>
                    ) : confirmDelete?.id === item.id ? (
                      <>
                        <button type="button" className="action-button danger-button compact-button" onClick={confirmDeleteFeeName} disabled={saving}>Confirm</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => setConfirmDelete(null)}>No</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setError("");
                          setConfirmDelete(null);
                          setEditingFeeName({
                            ...item,
                            amount: String(item.amount || ""),
                            assignRoutes: Boolean(item.assignRoutes),
                            periodCount: item.periodCount || item.paymentPeriods?.length || 1,
                            periods: feeNamePeriodsForEdit(item),
                          });
                        }}>Edit</button>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => requestDeleteFeeName(item)}>Delete</button>
                      </>
                    )}
                  </div>
                  {isEditing && error && <p className="error full-span">{error}</p>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

function SetupClassModal({
  schoolId,
  year,
  profile,
  classes,
  orderedClasses,
  feeNames,
  feeTypes,
  students,
  payments,
  bankAccountByFeeNameId,
  nextClassIndex,
  onClose,
}) {
  const [klass, setKlass] = useState({ name: "", feeNameIds: [] });
  const [editingClass, setEditingClass] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [classError, setClassError] = useState("");
  const [classEditError, setClassEditError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!expanded) return undefined;
    function closeExpandedSection(event) {
      if (!event.target.closest(".setup-fold-area")) {
        setExpanded(false);
      }
    }
    document.addEventListener("mousedown", closeExpandedSection);
    return () => document.removeEventListener("mousedown", closeExpandedSection);
  }, [expanded]);

  function toggleClassFeeName(feeNameId) {
    setKlass((current) => ({
      ...current,
      feeNameIds: current.feeNameIds.includes(feeNameId)
        ? current.feeNameIds.filter((item) => item !== feeNameId)
        : [...current.feeNameIds, feeNameId],
    }));
  }

  function toggleEditingClassFeeName(feeNameId) {
    setEditingClass((current) => ({
      ...current,
      feeNameIds: current.feeNameIds.includes(feeNameId)
        ? current.feeNameIds.filter((item) => item !== feeNameId)
        : [...current.feeNameIds, feeNameId],
    }));
  }

  function classFeeNameIds(classId) {
    return feeTypes.filter((item) => item.classId === classId).map((item) => item.feeNameId);
  }

  async function addClass(event) {
    event.preventDefault();
    const cleanClassName = klass.name.trim();
    const selectedFeeNames = feeNames.filter((item) => klass.feeNameIds.includes(item.id));
    const missingBankAccounts = selectedFeeNames.filter((item) => !bankAccountByFeeNameId.get(item.id));
    if (missingBankAccounts.length) {
      setClassError(`Register a bank account first for: ${missingBankAccounts.map((item) => item.name).join(", ")}.`);
      return;
    }

    setSaving(true);
    try {
      const classIndex = nextClassIndex;
      const classCode = `class${classIndex}`;
      const classRef = await addDoc(collection(db, "classes"), {
        name: cleanClassName,
        classCode,
        classIndex,
        schoolId,
        year: Number(year),
        createdAt: serverTimestamp(),
      });
      if (selectedFeeNames.length) {
        const batch = writeBatch(db);
        selectedFeeNames.forEach((selectedFee) => {
          const selectedBankAccount = bankAccountByFeeNameId.get(selectedFee.id);
          const feeTypeRef = doc(collection(db, "feeTypes"));
          batch.set(feeTypeRef, {
            feeNameId: selectedFee.id,
            name: selectedFee.name || "",
            assignRoutes: Boolean(selectedFee.assignRoutes),
            classId: classRef.id,
            className: cleanClassName,
            classCode,
            classIndex,
            amount: Number(selectedFee.amount || 0),
            schoolId,
            bankAccountId: selectedBankAccount.id,
            bankAccountName: selectedBankAccount.accountName || "",
            bankAccountNo: selectedBankAccount.accountNo || "",
            bankName: selectedBankAccount.bankName || "",
            year: Number(year),
            createdAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      recordActivity({
        action: "classes.created",
        actor: profile,
        schoolId,
        entity: "classes",
        entityId: classRef.id,
        details: { name: cleanClassName, classCode, feeNameIds: klass.feeNameIds, year: Number(year) },
      });
      setKlass({ name: "", feeNameIds: [] });
      setClassError("");
    } finally {
      setSaving(false);
    }
  }

  async function saveClassEdit() {
    const cleanClassName = editingClass.name.trim();
    if (!cleanClassName) {
      setClassEditError("Enter class name.");
      return;
    }
    const existingClassFeeTypes = feeTypes.filter((item) => item.classId === editingClass.id);
    const selectedFeeNameIds = new Set(editingClass.feeNameIds);
    const feeTypesToDelete = existingClassFeeTypes.filter((item) => !selectedFeeNameIds.has(item.feeNameId));
    const usedFeeTypesToDelete = feeTypesToDelete.filter((feeType) => payments.some((payment) => payment.feeTypeId === feeType.id));
    if (usedFeeTypesToDelete.length) {
      setClassEditError(`Class ${classDisplayId(editingClass)} has fee records used in payments, so those fees can't be removed.`);
      return;
    }

    const existingFeeNameIds = new Set(existingClassFeeTypes.map((item) => item.feeNameId));
    const selectedFeeNames = feeNames.filter((item) => editingClass.feeNameIds.includes(item.id));
    const feeNamesToAdd = selectedFeeNames.filter((item) => !existingFeeNameIds.has(item.id));
    const missingBankAccounts = feeNamesToAdd.filter((item) => !bankAccountByFeeNameId.get(item.id));
    if (missingBankAccounts.length) {
      setClassEditError(`Register a bank account first for: ${missingBankAccounts.map((item) => item.name).join(", ")}.`);
      return;
    }
    setSaving(true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "classes", editingClass.id), {
        name: cleanClassName,
        updatedAt: serverTimestamp(),
      });
      feeTypes.filter((item) => item.classId === editingClass.id).forEach((item) => {
        batch.update(doc(db, "feeTypes", item.id), {
          className: cleanClassName,
          updatedAt: serverTimestamp(),
        });
      });
      feeTypesToDelete.forEach((item) => {
        batch.delete(doc(db, "feeTypes", item.id));
      });
      feeNamesToAdd.forEach((selectedFee) => {
        const selectedBankAccount = bankAccountByFeeNameId.get(selectedFee.id);
        const feeTypeRef = doc(collection(db, "feeTypes"));
        batch.set(feeTypeRef, {
          feeNameId: selectedFee.id,
          name: selectedFee.name || "",
          assignRoutes: Boolean(selectedFee.assignRoutes),
          classId: editingClass.id,
          className: cleanClassName,
          classCode: editingClass.classCode || classDisplayId(editingClass),
          classIndex: editingClass.classIndex ?? classOrderValue(editingClass),
          amount: Number(selectedFee.amount || 0),
          schoolId,
          bankAccountId: selectedBankAccount.id,
          bankAccountName: selectedBankAccount.accountName || "",
          bankAccountNo: selectedBankAccount.accountNo || "",
          bankName: selectedBankAccount.bankName || "",
          year: Number(year),
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();
      recordActivity({
        action: "classes.updated",
        actor: profile,
        schoolId,
        entity: "classes",
        entityId: editingClass.id,
        details: { name: cleanClassName, classCode: classDisplayId(editingClass), feeNameIds: editingClass.feeNameIds, year: Number(year) },
      });
      setEditingClass(null);
      setClassEditError("");
    } finally {
      setSaving(false);
    }
  }

  function requestDeleteClass(classItem) {
    const label = classOptionLabel(classItem);
    const usedInStudents = students.some((student) => student.classId === classItem.id);
    const usedInFeeTypes = feeTypes.some((item) => item.classId === classItem.id);
    if (usedInStudents || usedInFeeTypes) {
      const places = [
        usedInStudents ? "students" : "",
        usedInFeeTypes ? "assigned fees" : "",
      ].filter(Boolean).join(", ");
      setClassEditError(`Class ${label} is used in ${places}, so can't be deleted.`);
      setEditingClass({ ...classItem, feeNameIds: classFeeNameIds(classItem.id) });
      return;
    }
    setConfirmDeleteId(classItem.id);
  }

  async function confirmDeleteClass(classItem) {
    setSaving(true);
    try {
      await deleteDoc(doc(db, "classes", classItem.id));
      recordActivity({
        action: "classes.deleted",
        actor: profile,
        schoolId,
        entity: "classes",
        entityId: classItem.id,
        details: { name: classItem.name, classCode: classDisplayId(classItem), year: Number(year) },
      });
      setConfirmDeleteId("");
      setEditingClass(null);
      setClassEditError("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Add class" onClose={onClose}>
      <form onSubmit={addClass} className="form-stack setup-class-form">
        <label>Class name<input required placeholder={`Next class ID: class${nextClassIndex}`} value={klass.name} onChange={(e) => setKlass({ ...klass, name: e.target.value })} /></label>
        <div className="checkbox-group">
          <span>Fee names</span>
          {feeNames.length === 0 ? <p className="empty-inline">Add fee names first.</p> : feeNames.map((item) => (
            <label className="checkbox-line" key={item.id}>
              <input type="checkbox" checked={klass.feeNameIds.includes(item.id)} onChange={() => toggleClassFeeName(item.id)} />
              <span>{item.name} - {money.format(item.amount || 0)}</span>
            </label>
          ))}
        </div>
        {classError && <p className="error">{classError}</p>}
        <button className="primary setup-submit-button" disabled={!schoolId || saving}>
          {saving ? <Loader small /> : <Plus size={17} />} Add class
        </button>
      </form>
      <div className="setup-fold-area">
        <button type="button" className="setup-fold-trigger" onClick={() => setExpanded((value) => !value)}>
          <span>{expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />} Saved classes</span>
          <strong>{orderedClasses.length}</strong>
        </button>
        {expanded && (
          <div className="setup-inline-list">
            {orderedClasses.length === 0 ? <p className="empty-inline">No classes yet</p> : orderedClasses.map((item) => {
              const isEditing = editingClass?.id === item.id;
              return (
                <div className="setup-list-row class-list-row" key={item.id}>
                  {isEditing ? (
                    <input required value={editingClass.name} onChange={(e) => setEditingClass({ ...editingClass, name: e.target.value })} />
                  ) : (
                    <span>{item.name}</span>
                  )}
                  <strong>{classDisplayId(item)}</strong>
                  <div className="row-actions">
                    {isEditing ? (
                      <>
                        <button type="button" className="primary action-button compact-button" onClick={saveClassEdit} disabled={saving}>Save</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setEditingClass(null);
                          setClassEditError("");
                        }}>Cancel</button>
                      </>
                    ) : confirmDeleteId === item.id ? (
                      <>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => confirmDeleteClass(item)} disabled={saving}>Confirm</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => setConfirmDeleteId("")}>No</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setClassEditError("");
                          setConfirmDeleteId("");
                          setEditingClass({ ...item, feeNameIds: classFeeNameIds(item.id) });
                        }}>Edit</button>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => requestDeleteClass(item)}>Delete</button>
                      </>
                    )}
                  </div>
                  {isEditing && (
                    <div className="checkbox-group class-edit-fees full-span">
                      <span>Fee names</span>
                      {feeNames.length === 0 ? <p className="empty-inline">Add fee names first.</p> : feeNames.map((feeNameItem) => (
                        <label className="checkbox-line" key={feeNameItem.id}>
                          <input type="checkbox" checked={editingClass.feeNameIds.includes(feeNameItem.id)} onChange={() => toggleEditingClassFeeName(feeNameItem.id)} />
                          <span>{feeNameItem.name} - {money.format(feeNameItem.amount || 0)}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  {isEditing && classEditError && <p className="error full-span">{classEditError}</p>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

function SetupBankModal({
  schoolId,
  profile,
  feeNames,
  feeTypes,
  bankAccounts,
  bankAccountsError,
  bankAccountByFeeNameId,
  canManageBankAccounts,
  onClose,
}) {
  const [bankAccount, setBankAccount] = useState({ accountNo: "", accountName: "", bankName: "", feeNameId: "" });
  const [editingBankAccount, setEditingBankAccount] = useState(null);
  const [bankAccountError, setBankAccountError] = useState("");
  const [bankAccountEditError, setBankAccountEditError] = useState("");
  const [saving, setSaving] = useState(false);

  async function addBankAccount(event) {
    event.preventDefault();
    const assignedAccount = bankAccountByFeeNameId.get(bankAccount.feeNameId);
    if (assignedAccount) {
      setBankAccountError("Already assigned account.");
      return;
    }
    setSaving(true);
    try {
      const selectedFeeName = feeNames.find((item) => item.id === bankAccount.feeNameId);
      const bankAccountData = {
        accountNo: bankAccount.accountNo.trim(),
        accountName: bankAccount.accountName.trim(),
        bankName: bankAccount.bankName.trim(),
        feeNameId: bankAccount.feeNameId,
        feeName: selectedFeeName?.name || "",
        schoolId,
        createdBy: profile.uid,
        createdAt: serverTimestamp(),
      };
      const bankAccountRef = await addDoc(collection(db, "bankAccounts"), bankAccountData);
      const batch = writeBatch(db);
      feeTypes.filter((item) => item.feeNameId === bankAccount.feeNameId).forEach((item) => {
        batch.update(doc(db, "feeTypes", item.id), {
          bankAccountId: bankAccountRef.id,
          bankAccountName: bankAccountData.accountName,
          bankAccountNo: bankAccountData.accountNo,
          bankName: bankAccountData.bankName,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      recordActivity({
        action: "bank_accounts.created",
        actor: profile,
        schoolId,
        entity: "bankAccounts",
        entityId: bankAccountRef.id,
        details: { feeName: bankAccountData.feeName, bankName: bankAccountData.bankName, accountName: bankAccountData.accountName },
      });
      setBankAccount({ accountNo: "", accountName: "", bankName: "", feeNameId: "" });
      setBankAccountError("");
    } finally {
      setSaving(false);
    }
  }

  async function saveBankAccountEdit() {
    const assignedAccount = bankAccountByFeeNameId.get(editingBankAccount.feeNameId);
    if (assignedAccount && assignedAccount.id !== editingBankAccount.id) {
      setBankAccountEditError("Already assigned account.");
      return;
    }
    setSaving(true);
    try {
      const selectedFeeName = feeNames.find((item) => item.id === editingBankAccount.feeNameId);
      const batch = writeBatch(db);
      const bankAccountData = {
        accountNo: editingBankAccount.accountNo.trim(),
        accountName: editingBankAccount.accountName.trim(),
        bankName: editingBankAccount.bankName.trim(),
        feeNameId: editingBankAccount.feeNameId,
        feeName: selectedFeeName?.name || "",
        updatedAt: serverTimestamp(),
      };
      batch.update(doc(db, "bankAccounts", editingBankAccount.id), bankAccountData);
      feeTypes.filter((item) => item.feeNameId === editingBankAccount.feeNameId).forEach((item) => {
        batch.update(doc(db, "feeTypes", item.id), {
          bankAccountId: editingBankAccount.id,
          bankAccountName: bankAccountData.accountName,
          bankAccountNo: bankAccountData.accountNo,
          bankName: bankAccountData.bankName,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      recordActivity({
        action: "bank_accounts.updated",
        actor: profile,
        schoolId,
        entity: "bankAccounts",
        entityId: editingBankAccount.id,
        details: { feeName: bankAccountData.feeName, bankName: bankAccountData.bankName, accountName: bankAccountData.accountName },
      });
      setEditingBankAccount(null);
      setBankAccountEditError("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Bank account" onClose={onClose}>
      {bankAccountsError && <p className="error">{bankAccountsError}</p>}
      <form onSubmit={addBankAccount} className="form-stack">
        <label>Fee name<select required value={bankAccount.feeNameId} onChange={(e) => {
          const assignedAccount = bankAccountByFeeNameId.get(e.target.value);
          setBankAccount({ ...bankAccount, feeNameId: e.target.value });
          setBankAccountError(assignedAccount ? "Already assigned account." : "");
        }}><option value="">Select fee name</option>{feeNames.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {bankAccountError && <p className="error">{bankAccountError}</p>}
        <label>Account number<input required value={bankAccount.accountNo} onChange={(e) => setBankAccount({ ...bankAccount, accountNo: e.target.value })} /></label>
        <label>Account name<input required value={bankAccount.accountName} onChange={(e) => setBankAccount({ ...bankAccount, accountName: e.target.value })} /></label>
        <label>Bank name<input required value={bankAccount.bankName} onChange={(e) => setBankAccount({ ...bankAccount, bankName: e.target.value })} /></label>
        <button className="primary setup-submit-button" disabled={!schoolId || Boolean(bankAccountError) || saving}>
          {saving ? <Loader small /> : <Plus size={17} />} Add bank account
        </button>
      </form>
      <h3 className="subheading">Saved accounts</h3>
      <DataTable
        columns={["Fee", "Account No", "Account Name", "Bank Name", "Action"]}
        rows={bankAccounts.map((item) => {
          const isEditing = editingBankAccount?.id === item.id;
          return [
            isEditing ? <select required value={editingBankAccount.feeNameId} onChange={(e) => {
              const assignedAccount = bankAccountByFeeNameId.get(e.target.value);
              setEditingBankAccount({ ...editingBankAccount, feeNameId: e.target.value });
              setBankAccountEditError(assignedAccount && assignedAccount.id !== editingBankAccount.id ? "Already assigned account." : "");
            }}><option value="">Select fee name</option>{feeNames.map((feeNameItem) => <option key={feeNameItem.id} value={feeNameItem.id}>{feeNameItem.name}</option>)}</select> : item.feeName || feeNames.find((feeNameItem) => feeNameItem.id === item.feeNameId)?.name || "-",
            isEditing ? <input required value={editingBankAccount.accountNo} onChange={(e) => setEditingBankAccount({ ...editingBankAccount, accountNo: e.target.value })} /> : item.accountNo,
            isEditing ? <input required value={editingBankAccount.accountName} onChange={(e) => setEditingBankAccount({ ...editingBankAccount, accountName: e.target.value })} /> : item.accountName,
            isEditing ? <input required value={editingBankAccount.bankName} onChange={(e) => setEditingBankAccount({ ...editingBankAccount, bankName: e.target.value })} /> : item.bankName,
            isEditing ? (
              <div>
                {bankAccountEditError && <p className="error">{bankAccountEditError}</p>}
                <div className="row-actions">
                  <button className="primary action-button compact-button" onClick={saveBankAccountEdit} disabled={Boolean(bankAccountEditError) || saving}>Save</button>
                  <button className="action-button secondary-button compact-button" onClick={() => setEditingBankAccount(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <button className="action-button secondary-button compact-button" onClick={() => {
                setBankAccountEditError("");
                setEditingBankAccount({ ...item, feeNameId: item.feeNameId || "" });
              }} disabled={!canManageBankAccounts}>Edit</button>
            ),
          ];
        })}
      />
    </Modal>
  );
}

function Setup({ schoolId, year, profile, isSuper, availableYears = [], schools = [], currentSchool = null }) {
  const { items: classes, loading: classesLoading, error: classesError } = useScoped("classes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading, error: feeNamesError } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading, error: feeTypesError } = useScoped("feeTypes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const nextAcademicYear = Number(year) + 1;
  const nextYearIsAvailable = availableYears.includes(nextAcademicYear);
  const { items: nextYearClasses } = useScoped("classes", schoolId, nextAcademicYear, "name");
  const { items: nextYearFeeNames } = useScoped("feeNames", schoolId, nextAcademicYear, "name");
  const { items: nextYearFeeTypes } = useScoped("feeTypes", schoolId, nextAcademicYear, "name");
  const { items: setupRegistrations } = useCollection("setupRegistrations", [
    ["schoolId", "==", schoolId || "__none__"],
    ["fromYear", "==", Number(year)],
    ["toYear", "==", nextAcademicYear],
  ], "createdAt", Boolean(schoolId && year && nextYearIsAvailable));
  const { items: bankAccounts, loading: bankAccountsLoading, error: bankAccountsError } = useCollection("bankAccounts", [["schoolId", "==", schoolId || "__none__"]], "bankName", Boolean(schoolId));
  const setupFetching = classesLoading || feeNamesLoading || feeTypesLoading || studentsLoading || paymentsLoading || bankAccountsLoading;
  const hasNextYearSetup = Boolean(nextYearClasses.length || nextYearFeeNames.length || nextYearFeeTypes.length);
  const setupRegistration = hasNextYearSetup ? setupRegistrations.find((item) => item.status === "registered") || null : null;
  const canCopyToNextYear = nextYearIsAvailable && !setupRegistration;

  const [editingFeeType, setEditingFeeType] = useState(null);
  const [activeSetupModal, setActiveSetupModal] = useState(null);
  const [feeEditError, setFeeEditError] = useState("");
  const [copySetupMessage, setCopySetupMessage] = useState("");
  const [copySetupError, setCopySetupError] = useState("");
  const [setupTransferOpen, setSetupTransferOpen] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const canAssignFees = isSuper || profile.role === "school_admin";
  const canManageBankAccounts = isSuper || profile.role === "school_admin";
  const transferTargetSchools = useMemo(
    () => schools.filter((school) => school.id !== schoolId),
    [schools, schoolId],
  );
  const orderedClasses = useMemo(
    () => [...classes].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [classes],
  );
  const classById = useMemo(
    () => new Map(classes.map((item) => [item.id, item])),
    [classes],
  );
  const feeNameById = useMemo(
    () => new Map(feeNames.map((item) => [item.id, item])),
    [feeNames],
  );
  const bankAccountById = useMemo(
    () => new Map(bankAccounts.map((item) => [item.id, item])),
    [bankAccounts],
  );
  const bankAccountByFeeNameId = useMemo(() => {
    const map = new Map();
    for (const account of bankAccounts) {
      if (account.feeNameId && !map.has(account.feeNameId)) map.set(account.feeNameId, account);
    }
    return map;
  }, [bankAccounts]);
  const bankAccountsByFeeNameId = useMemo(() => {
    const map = new Map();
    for (const account of bankAccounts) {
      if (!account.feeNameId) continue;
      if (!map.has(account.feeNameId)) map.set(account.feeNameId, []);
      map.get(account.feeNameId).push(account);
    }
    return map;
  }, [bankAccounts]);
  const nextClassIndexValue = useMemo(() => {
    const existingIndexes = classes.map(classOrderValue).filter((value) => value !== Number.MAX_SAFE_INTEGER);
    return existingIndexes.length ? Math.max(...existingIndexes) + 1 : classes.length;
  }, [classes]);
  const sortedFeeTypes = useMemo(
    () => [...feeTypes].sort((a, b) => (
      classOrderValue(classById.get(a.classId)) - classOrderValue(classById.get(b.classId))
      || String(a.name || "").localeCompare(String(b.name || ""))
    )),
    [feeTypes, classById],
  );

  function accountLabel(account) {
    if (!account) return "-";
    return `${account.bankName} - ${account.accountName} - ${account.accountNo}`;
  }

  function feeClassAssigned({ feeNameId, classId }, ignoreId = "") {
    if (!feeNameId || !classId) return false;
    return feeTypes.some((item) => (
      item.id !== ignoreId
      && item.feeNameId === feeNameId
      && sameClassByIdOrName(item.classId, classId, classes)
    ));
  }

  function feeAssignmentMessage(isAssigned) {
    return isAssigned ? "Fee name and class already assigned." : "";
  }

  const currentYearRoutes = useMemo(() => schoolRoutesForYear(currentSchool, year), [currentSchool, year]);
  const nextYearRoutes = useMemo(() => schoolRoutesForYear(currentSchool, nextAcademicYear), [currentSchool, nextAcademicYear]);
  const missingNextYearRoutes = useMemo(() => {
    const nextNames = new Set(nextYearRoutes.map((r) => normalizeCsvKey(r.name)));
    const nextCopiedIds = new Set(nextYearRoutes.map((r) => r.copiedFromRouteId).filter(Boolean));
    return currentYearRoutes.filter((r) => !nextNames.has(normalizeCsvKey(r.name)) && !nextCopiedIds.has(r.id));
  }, [currentYearRoutes, nextYearRoutes]);

  function requestCopySetupToNextYear() {
    setCopySetupMessage("");
    setCopySetupError("");
    if (!canAssignFees || !canCopyToNextYear) return;
    if (!schoolId) {
      setCopySetupError("Select a school first.");
      return;
    }
    if (!feeNames.length && !classes.length && !feeTypes.length && !currentYearRoutes.length) {
      setCopySetupError("No current setup to copy.");
      return;
    }
    if (setupRegistration) {
      setCopySetupMessage(`Registered in ${nextAcademicYear}.`);
      return;
    }
    const hasExistingNextSetup = nextYearFeeNames.length || nextYearClasses.length || nextYearFeeTypes.length || nextYearRoutes.length;
    const message = hasExistingNextSetup
      ? `Some setup exists in ${nextAcademicYear}. Missing classes, fees, bank accounts, routes, and configured fee types only will be added. Continue?`
      : `Register current classes, fees, bank accounts, routes, and configured fee types in ${nextAcademicYear}?`;
    setConfirmDialog({
      type: "copyNextYear",
      title: `Register setup in ${nextAcademicYear}`,
      message,
      confirmLabel: "Register setup",
      danger: false,
    });
  }

  async function syncRoutesToNextYear() {
    if (!schoolId || !nextYearIsAvailable) return;
    setCopySetupMessage("");
    setCopySetupError("");
    setConfirmBusy(true);
    try {
      const schoolSnap = await getDoc(doc(db, "schools", schoolId));
      const schoolData = schoolSnap.exists() ? { id: schoolSnap.id, ...schoolSnap.data() } : currentSchool;
      const sourceRoutes = schoolRoutesForYear(schoolData, year);
      const nextRoutesByYear = { ...(schoolData?.routesByYear || {}) };
      const existingNextRoutes = Array.isArray(nextRoutesByYear[String(nextAcademicYear)]) ? nextRoutesByYear[String(nextAcademicYear)] : [];
      const existingNames = new Set(existingNextRoutes.map((r) => normalizeCsvKey(r.name)));
      const existingCopiedIds = new Set(existingNextRoutes.map((r) => r.copiedFromRouteId).filter(Boolean));
      let nextIndex = nextRouteNumberMeta(existingNextRoutes).routeIndex;
      const copiedRoutes = [];
      sourceRoutes.forEach((route) => {
        if (existingNames.has(normalizeCsvKey(route.name)) || existingCopiedIds.has(route.id)) return;
        copiedRoutes.push({
          id: makeSessionId(),
          routeIndex: nextIndex,
          routeCode: routeNumberLabel(nextIndex),
          name: route.name,
          year: nextAcademicYear,
          copiedFromYear: Number(year),
          copiedFromRouteId: route.id,
          createdAt: Date.now(),
        });
        existingNames.add(normalizeCsvKey(route.name));
        existingCopiedIds.add(route.id);
        nextIndex += 1;
      });
      if (copiedRoutes.length > 0) {
        nextRoutesByYear[String(nextAcademicYear)] = [...existingNextRoutes, ...copiedRoutes];
        await updateDoc(doc(db, "schools", schoolId), {
          routesByYear: nextRoutesByYear,
          updatedAt: serverTimestamp(),
        });
        recordActivity({
          action: "routes.synced_to_next_year",
          actor: profile,
          schoolId,
          entity: "schools",
          entityId: schoolId,
          details: { fromYear: Number(year), toYear: nextAcademicYear, count: copiedRoutes.length },
        });
        setCopySetupMessage(`Copied ${copiedRoutes.length} route(s) to ${nextAcademicYear}.`);
      } else {
        setCopySetupMessage(`All routes are already present in ${nextAcademicYear}.`);
      }
    } catch (err) {
      setCopySetupError(err?.message || "Failed to copy routes.");
    } finally {
      setConfirmBusy(false);
    }
  }

  async function executeCopySetupToNextYear() {
    setConfirmBusy(true);
    try {
      const summary = await copySchoolSetupBetweenYears({
        schoolId,
        fromYear: Number(year),
        toYear: nextAcademicYear,
        profile,
        includeFees: true,
        includePayroll: false,
      });
      setCopySetupMessage(
        `Registered Fees setup in ${nextAcademicYear}. Copied: ${summary.copiedFeeNames} fees, ${summary.copiedClasses} classes, ${summary.copiedBankAccounts} bank accounts, ${summary.copiedFeeTypes} configured fee types, ${summary.copiedRoutes} routes.`,
      );
      setConfirmDialog(null);
    } catch (error) {
      setCopySetupError(error?.message || "Setup registration failed.");
      setConfirmDialog(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  async function saveFeeTypeEdit() {
    if (feeClassAssigned(editingFeeType, editingFeeType.id)) {
      setFeeEditError(feeAssignmentMessage(true));
      return;
    }
    if (!editingFeeType.bankAccountId) {
      setFeeEditError("Select bank account.");
      return;
    }

    const selectedFeeName = feeNames.find((item) => item.id === editingFeeType.feeNameId);
    const selectedBankAccount = bankAccountById.get(editingFeeType.bankAccountId);
    const targetClass = classById.get(editingFeeType.classId);
    await updateDoc(doc(db, "feeTypes", editingFeeType.id), {
      feeNameId: editingFeeType.feeNameId,
      name: selectedFeeName?.name || "",
      assignRoutes: Boolean(selectedFeeName?.assignRoutes),
      classId: editingFeeType.classId,
      className: targetClass?.name || "",
      classCode: targetClass?.classCode || "",
      classIndex: targetClass?.classIndex ?? "",
      amount: Number(editingFeeType.amount),
      bankAccountId: editingFeeType.bankAccountId,
      bankAccountName: selectedBankAccount?.accountName || "",
      bankAccountNo: selectedBankAccount?.accountNo || "",
      bankName: selectedBankAccount?.bankName || "",
      updatedAt: serverTimestamp(),
    });
    recordActivity({
      action: "fee_types.updated",
      actor: profile,
      schoolId,
      entity: "feeTypes",
      entityId: editingFeeType.id,
      details: { feeNameId: editingFeeType.feeNameId, classId: editingFeeType.classId, amount: Number(editingFeeType.amount) },
    });
    setEditingFeeType(null);
    setFeeEditError("");
  }

  function requestDeleteFeeTypeItem(feeTypeItem) {
    if (payments.some((payment) => payment.feeTypeId === feeTypeItem.id)) {
      setFeeEditError(`Configured fee ${feeTypeItem.name} is used in payments, so can't be deleted.`);
      setEditingFeeType({ ...feeTypeItem, amount: String(feeTypeItem.amount || ""), bankAccountId: feeTypeItem.bankAccountId || "" });
      return;
    }
    const className = classById.get(feeTypeItem.classId)?.name || "this class";
    setConfirmDialog({
      type: "deleteFeeType",
      item: feeTypeItem,
      title: "Delete configured fee",
      message: `Delete ${feeTypeItem.name} for ${className}?`,
      confirmLabel: "Delete",
      danger: true,
    });
  }

  async function executeDeleteFeeTypeItem(feeTypeItem) {
    setConfirmBusy(true);
    try {
      await deleteDoc(doc(db, "feeTypes", feeTypeItem.id));
      recordActivity({
        action: "fee_types.deleted",
        actor: profile,
        schoolId,
        entity: "feeTypes",
        entityId: feeTypeItem.id,
        details: { feeNameId: feeTypeItem.feeNameId, classId: feeTypeItem.classId, amount: Number(feeTypeItem.amount || 0), year: Number(year) },
      });
      setEditingFeeType(null);
      setFeeEditError("");
      setConfirmDialog(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <>
      <div className="page-actions">
        {canAssignFees ? (
          <>
            <button className="primary setup-action-button" onClick={() => setActiveSetupModal("fees")} disabled={!schoolId}>
              <Plus size={17} /> 1. Fee names
            </button>
            <button className="primary setup-action-button" onClick={() => {
              setCopySetupMessage("");
              setCopySetupError("");
              setActiveSetupModal("class");
            }} disabled={!schoolId}>
              <Plus size={17} /> 2. Classes &amp; fees
            </button>
            <button className="primary setup-action-button" onClick={() => setActiveSetupModal("bank")} disabled={!schoolId}>
              <Plus size={17} /> 3. Bank accounts
            </button>
            <button className="primary setup-action-button" onClick={() => setActiveSetupModal("routes")} disabled={!schoolId}>
              <Route size={17} /> 4. Transport routes
            </button>
          </>
        ) : (
          <p className="notice">Only school admins and super admins can configure academic setup.</p>
        )}
      </div>
      <Panel title="Configured fee types">
        {!schoolId && <p className="notice">Select a school first.</p>}
        {classesError && <p className="error">{classesError}</p>}
        {feeNamesError && <p className="error">{feeNamesError}</p>}
        {feeTypesError && <p className="error">{feeTypesError}</p>}
        {canAssignFees && (nextYearIsAvailable || isSuper) && (
          <div className="setup-copy-box">
            {nextYearIsAvailable && (
              <button type="button" className="primary setup-action-button" onClick={requestCopySetupToNextYear} disabled={!schoolId || Boolean(setupRegistration) || confirmBusy}>
                {confirmBusy ? <Loader small /> : <Plus size={17} />} {setupRegistration ? `Registered in ${nextAcademicYear}` : `Register setup in ${nextAcademicYear}`}
              </button>
            )}
            {nextYearIsAvailable && setupRegistration && missingNextYearRoutes.length > 0 && (
              <button
                type="button"
                className="action-button secondary-button setup-action-button"
                onClick={syncRoutesToNextYear}
                disabled={!schoolId || confirmBusy}
              >
                {confirmBusy ? <Loader small /> : <Route size={17} />} Copy {missingNextYearRoutes.length} route(s) to {nextAcademicYear}
              </button>
            )}
            {isSuper && (
              <button
                type="button"
                className="action-button secondary-button setup-action-button"
                onClick={() => setSetupTransferOpen(true)}
                disabled={!schoolId || transferTargetSchools.length === 0}
              >
                <ArrowRight size={17} /> Transfer setup
              </button>
            )}
            {nextYearIsAvailable && setupRegistration && <p className="success">Registered in {nextAcademicYear}.</p>}
            {copySetupMessage && <p className="success">{copySetupMessage}</p>}
            {copySetupError && <p className="error">{copySetupError}</p>}
          </div>
        )}
        <DataTable
          loading={setupFetching}
          loadingText="Loading academic setup..."
          columns={["Fee", "Class", "Bank Account", "Amount", "Action"]}
          items={sortedFeeTypes}
          getSortValue={(item, colIndex) => {
            if (colIndex === 0) return item.name || "";
            if (colIndex === 1) return classOrderValue(classById.get(item.classId));
            if (colIndex === 2) {
              const account = bankAccountById.get(item.bankAccountId);
              return accountLabel(account) !== "-" ? accountLabel(account) : `${item.bankName || ""} ${item.bankAccountName || ""} ${item.bankAccountNo || ""}`.trim();
            }
            if (colIndex === 3) return Number(item.amount || 0);
            return "";
          }}
          renderRow={(item) => {
            const account = bankAccountById.get(item.bankAccountId);
            const isEditing = editingFeeType?.id === item.id;
            const editingFeeBankAccounts = isEditing ? (bankAccountsByFeeNameId.get(editingFeeType.feeNameId) || []) : [];
            const editIsAlreadyAssigned = isEditing && feeClassAssigned(editingFeeType, editingFeeType.id);
            const bankDisplay = accountLabel(account) !== "-"
              ? accountLabel(account)
              : `${item.bankName || ""} ${item.bankAccountName || ""} ${item.bankAccountNo || ""}`.trim() || "-";
            const hasRoute = feeRequiresRoute(item, feeNameById);
            return [
              isEditing ? (
                <select required value={editingFeeType.feeNameId} onChange={(e) => {
                  const linkedAccount = bankAccountByFeeNameId.get(e.target.value);
                  const selectedFeeName = feeNames.find((feeNameItem) => feeNameItem.id === e.target.value);
                  const nextFee = { ...editingFeeType, feeNameId: e.target.value, amount: selectedFeeName?.amount !== undefined ? String(selectedFeeName.amount) : editingFeeType.amount, bankAccountId: linkedAccount?.id || "" };
                  setEditingFeeType(nextFee);
                  setFeeEditError(feeAssignmentMessage(feeClassAssigned(nextFee, editingFeeType.id)));
                }}>
                  <option value="">Select fee name</option>
                  {feeNames.map((feeNameItem) => <option key={feeNameItem.id} value={feeNameItem.id}>{feeNameItem.name} - {money.format(feeNameItem.amount || 0)}</option>)}
                </select>
              ) : (
                <span>
                  {item.name}
                  {hasRoute && <> <span className="route-badge">Route assigned</span></>}
                </span>
              ),
              isEditing ? (
                <select required value={editingFeeType.classId} onChange={(e) => {
                  const nextFee = { ...editingFeeType, classId: e.target.value };
                  setEditingFeeType(nextFee);
                  setFeeEditError(feeAssignmentMessage(feeClassAssigned(nextFee, editingFeeType.id)));
                }}>
                  <option value="">Select class</option>
                  {orderedClasses.map((classItem) => <option key={classItem.id} value={classItem.id}>{classOptionLabel(classItem)}</option>)}
                </select>
              ) : classById.get(item.classId)?.name || "-",
              isEditing ? (
                <select required value={editingFeeType.bankAccountId} onChange={(e) => setEditingFeeType({ ...editingFeeType, bankAccountId: e.target.value })}>
                  <option value="">{editingFeeType.feeNameId ? "Select bank account" : "Select fee name first"}</option>
                  {editingFeeBankAccounts.map((bankAccountItem) => <option key={bankAccountItem.id} value={bankAccountItem.id}>{accountLabel(bankAccountItem)}</option>)}
                </select>
              ) : bankDisplay,
              isEditing ? (
                <input required type="number" min="0" value={editingFeeType.amount} onChange={(e) => setEditingFeeType({ ...editingFeeType, amount: e.target.value })} />
              ) : (
                <span className="money-cell">{money.format(item.amount)}</span>
              ),
              isEditing ? (
                <div>
                  {(feeEditError || editIsAlreadyAssigned) && <p className="error">{feeEditError || feeAssignmentMessage(editIsAlreadyAssigned)}</p>}
                  <div className="row-actions">
                    <button className="primary action-button compact-button" onClick={saveFeeTypeEdit} disabled={Boolean(feeEditError) || editIsAlreadyAssigned}>Save</button>
                    <button className="action-button secondary-button compact-button" onClick={() => {
                      setEditingFeeType(null);
                      setFeeEditError("");
                    }}>Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="row-actions">
                  <button className="action-button secondary-button compact-button" onClick={() => {
                    setFeeEditError("");
                    setEditingFeeType({ ...item, amount: String(item.amount || ""), bankAccountId: item.bankAccountId || account?.id || "" });
                  }} disabled={!canAssignFees}>Edit</button>
                  <button className="action-button danger-button compact-button" onClick={() => requestDeleteFeeTypeItem(item)} disabled={!canAssignFees}>Delete</button>
                </div>
              ),
            ];
          }}
        />
      </Panel>
      {setupTransferOpen && (
        <SetupTransferModal
          year={year}
          schoolId={schoolId}
          schools={schools}
          currentSchool={currentSchool}
          transferTargetSchools={transferTargetSchools}
          classes={classes}
          orderedClasses={orderedClasses}
          feeNames={feeNames}
          feeTypes={feeTypes}
          bankAccounts={bankAccounts}
          profile={profile}
          onSuccess={(message) => {
            setCopySetupMessage(message);
            setSetupTransferOpen(false);
          }}
          onClose={() => setSetupTransferOpen(false)}
        />
      )}
      {activeSetupModal === "fees" && (
        <SetupFeesModal
          schoolId={schoolId}
          year={year}
          profile={profile}
          feeNames={feeNames}
          feeTypes={feeTypes}
          bankAccounts={bankAccounts}
          onClose={() => setActiveSetupModal(null)}
        />
      )}
      {activeSetupModal === "class" && (
        <SetupClassModal
          schoolId={schoolId}
          year={year}
          profile={profile}
          classes={classes}
          orderedClasses={orderedClasses}
          feeNames={feeNames}
          feeTypes={feeTypes}
          students={students}
          payments={payments}
          bankAccountByFeeNameId={bankAccountByFeeNameId}
          nextClassIndex={nextClassIndexValue}
          onClose={() => setActiveSetupModal(null)}
        />
      )}
      {activeSetupModal === "bank" && (
        <SetupBankModal
          schoolId={schoolId}
          profile={profile}
          feeNames={feeNames}
          feeTypes={feeTypes}
          bankAccounts={bankAccounts}
          bankAccountsError={bankAccountsError}
          bankAccountByFeeNameId={bankAccountByFeeNameId}
          canManageBankAccounts={canManageBankAccounts}
          onClose={() => setActiveSetupModal(null)}
        />
      )}
      {activeSetupModal === "routes" && (
        <SetupRoutesModal
          schoolId={schoolId}
          year={year}
          profile={profile}
          currentSchool={currentSchool}
          students={students}
          onClose={() => setActiveSetupModal(null)}
        />
      )}
      {confirmDialog && (
        <ConfirmActionModal
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          danger={confirmDialog.danger}
          busy={confirmBusy}
          onConfirm={() => {
            if (confirmDialog.type === "copyNextYear") return executeCopySetupToNextYear();
            if (confirmDialog.type === "deleteFeeType") return executeDeleteFeeTypeItem(confirmDialog.item);
            return undefined;
          }}
          onClose={() => !confirmBusy && setConfirmDialog(null)}
        />
      )}
    </>
  );
}

function RegisterSchoolModal({ profile, onClose }) {
  const [school, setSchool] = useState({ name: "", address: "", region: "", district: "", phone: "", email: "" });
  const [logoFile, setLogoFile] = useState(null);
  const [schoolSaveError, setSchoolSaveError] = useState("");
  const [savingSchool, setSavingSchool] = useState(false);

  async function saveSchool(event) {
    event.preventDefault();
    setSchoolSaveError("");
    const logoError = validateLogoFile(logoFile);
    if (logoError) {
      setSchoolSaveError(logoError);
      return;
    }
    setSavingSchool(true);
    try {
      const logoURL = logoFile ? await logoFileToDataUrl(logoFile) : "";
      const docRef = await addDoc(collection(db, "schools"), { ...school, logoURL, createdAt: serverTimestamp() });
      recordActivity({
        action: "schools.created",
        actor: profile,
        schoolId: docRef.id,
        entity: "schools",
        entityId: docRef.id,
        details: { name: school.name, address: school.address, region: school.region, district: school.district, phone: school.phone, email: school.email, logoUploaded: Boolean(logoURL) },
      });
      onClose();
    } catch (err) {
      setSchoolSaveError(friendlyUploadError(err));
    } finally {
      setSavingSchool(false);
    }
  }

  return (
    <Modal title="Register school" onClose={onClose}>
      <form onSubmit={saveSchool} className="form-stack">
        <label>School name<input required value={school.name} onChange={(e) => setSchool({ ...school, name: e.target.value })} /></label>
        <label>Address<input value={school.address} onChange={(e) => setSchool({ ...school, address: e.target.value })} /></label>
        <label>Region<input value={school.region} onChange={(e) => setSchool({ ...school, region: capitalizeEach(e.target.value) })} /></label>
        <label>District<input value={school.district} onChange={(e) => setSchool({ ...school, district: capitalizeEach(e.target.value) })} /></label>
        <label>Phone<input value={school.phone} onChange={(e) => setSchool({ ...school, phone: e.target.value })} /></label>
        <label>Email<input type="email" value={school.email} onChange={(e) => setSchool({ ...school, email: e.target.value })} /></label>
        <label>Logo<input type="file" accept="image/*" onChange={(e) => {
          const file = e.target.files?.[0] || null;
          setLogoFile(file);
          setSchoolSaveError(validateLogoFile(file));
        }} /></label>
        {logoFile && <div className="logo-upload-preview"><span>{logoFile.name}</span><small>{Math.ceil(logoFile.size / 1024)} KB selected</small></div>}
        {schoolSaveError && <p className="error">{schoolSaveError}</p>}
        <button className="primary" disabled={savingSchool || Boolean(schoolSaveError)}>{savingSchool ? <Loader small /> : <Building2 size={17} />} Save school</button>
      </form>
    </Modal>
  );
}

function EditSchoolModal({ schoolItem, isSuper, profile, onClose }) {
  const [editingSchool, setEditingSchool] = useState(() => ({ ...schoolItem }));
  const [editingSchoolLogo, setEditingSchoolLogo] = useState(null);
  const [schoolEditError, setSchoolEditError] = useState("");
  const [savingSchoolDetails, setSavingSchoolDetails] = useState(false);

  async function saveSchoolDetails(event) {
    event.preventDefault();
    setSchoolEditError("");
    const logoError = validateLogoFile(editingSchoolLogo);
    if (logoError) {
      setSchoolEditError(logoError);
      return;
    }
    setSavingSchoolDetails(true);
    const update = {
      address: editingSchool.address ?? "",
      region: editingSchool.region ?? "",
      district: editingSchool.district ?? "",
      phone: editingSchool.phone ?? "",
      email: editingSchool.email ?? "",
      updatedAt: serverTimestamp(),
    };
    if (isSuper) update.name = editingSchool.name ?? "";

    try {
      if (editingSchoolLogo) {
        update.logoURL = await logoFileToDataUrl(editingSchoolLogo);
      }
      await updateDoc(doc(db, "schools", editingSchool.id), update);
      recordActivity({
        action: "schools.updated",
        actor: profile,
        schoolId: editingSchool.id,
        entity: "schools",
        entityId: editingSchool.id,
        details: { editedName: Boolean(isSuper), address: update.address, region: update.region, district: update.district, phone: update.phone, email: update.email, logoUpdated: Boolean(update.logoURL) },
      });
      onClose();
    } catch (err) {
      setSchoolEditError(friendlyUploadError(err));
    } finally {
      setSavingSchoolDetails(false);
    }
  }

  return (
    <Modal title="Edit school details" onClose={onClose}>
      <form onSubmit={saveSchoolDetails} className="form-stack">
        {safeImageUrl(editingSchool.logoURL) && (
          <div className="logo-upload-preview logo-current-preview">
            <img src={safeImageUrl(editingSchool.logoURL)} alt="" />
            <div><span>Current logo</span><small>Saved on this school</small></div>
          </div>
        )}
        <label>School name<input required disabled={!isSuper} className={!isSuper ? "muted-input" : ""} value={editingSchool.name || ""} onChange={(e) => setEditingSchool({ ...editingSchool, name: e.target.value })} /></label>
        <label>Address<input value={editingSchool.address || ""} onChange={(e) => setEditingSchool({ ...editingSchool, address: e.target.value })} /></label>
        <label>Region<input value={editingSchool.region || ""} onChange={(e) => setEditingSchool({ ...editingSchool, region: capitalizeEach(e.target.value) })} /></label>
        <label>District<input value={editingSchool.district || ""} onChange={(e) => setEditingSchool({ ...editingSchool, district: capitalizeEach(e.target.value) })} /></label>
        <label>Phone<input value={editingSchool.phone || ""} onChange={(e) => setEditingSchool({ ...editingSchool, phone: e.target.value })} /></label>
        <label>Email<input type="email" value={editingSchool.email || ""} onChange={(e) => setEditingSchool({ ...editingSchool, email: e.target.value })} /></label>
        <label>Logo<input type="file" accept="image/*" onChange={(e) => {
          const file = e.target.files?.[0] || null;
          setEditingSchoolLogo(file);
          setSchoolEditError(validateLogoFile(file));
        }} /></label>
        {editingSchoolLogo && <div className="logo-upload-preview"><span>{editingSchoolLogo.name}</span><small>{Math.ceil(editingSchoolLogo.size / 1024)} KB selected</small></div>}
        {schoolEditError && <p className="error">{schoolEditError}</p>}
        <button className="primary" disabled={savingSchoolDetails || Boolean(schoolEditError)}>{savingSchoolDetails ? <Loader small /> : "Save changes"}</button>
      </form>
    </Modal>
  );
}

function WhatsappSettingsPanel({ profile, settings, externalError }) {
  const [draft, setDraft] = useState(settings);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  async function saveWhatsappSettings(event) {
    event.preventDefault();
    setSaved("");
    setError("");
    setSaving(true);
    try {
      await setDoc(doc(db, "systemSettings", "whatsapp"), {
        enabled: Boolean(draft.enabled),
        countryCode: normalizeWhatsAppNumber(draft.countryCode, "255"),
        template: draft.template.trim() || DEFAULT_WHATSAPP_TEMPLATE,
        updatedBy: profile.uid,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      recordActivity({
        action: "whatsapp_settings.updated",
        actor: profile,
        entity: "systemSettings",
        entityId: "whatsapp",
        details: { enabled: Boolean(draft.enabled), countryCode: draft.countryCode },
      });
      setSaved("WhatsApp settings saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="WhatsApp token settings" className="full-span">
      <form onSubmit={saveWhatsappSettings} className="form-stack">
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={Boolean(draft.enabled)}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          />
          Enable free WhatsApp send links
        </label>
        <label>Default country code
          <input
            required
            inputMode="numeric"
            value={draft.countryCode}
            onChange={(e) => setDraft({ ...draft, countryCode: e.target.value })}
          />
        </label>
        <label>Token message template
          <textarea
            required
            rows={3}
            value={draft.template}
            onChange={(e) => setDraft({ ...draft, template: e.target.value })}
          />
        </label>
        <p className="notice">Free mode opens WhatsApp with the token message already written. It does not use Cloud API, Blaze, or paid services.</p>
        {saved && <p className="success">{saved}</p>}
        {(error || externalError) && <p className="error">{error || externalError}</p>}
        <button className="primary" disabled={saving}>{saving ? <Loader small /> : "Save WhatsApp settings"}</button>
      </form>
    </Panel>
  );
}

function SchoolAccessTokensPanel({ schools, schoolId = "", schoolById, profile, isSuper, whatsappSettings }) {
  const effectiveSchoolId = isSuper ? (schoolId || "") : (profile.schoolId || "");
  const tokenFilters = effectiveSchoolId
    ? [["status", "==", "active"], ["schoolId", "==", effectiveSchoolId]]
    : isSuper
      ? [["status", "==", "active"]]
      : [["status", "==", "active"], ["schoolId", "==", "__none__"]];
  const { items: tokens, loading: tokensLoading, error: tokensError } = useCollection("accessTokens", tokenFilters, "createdAt");
  const [tokenSchoolId, setTokenSchoolId] = useState(effectiveSchoolId);
  const [tokenRecipientPhone, setTokenRecipientPhone] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setTokenSchoolId(effectiveSchoolId);
  }, [effectiveSchoolId]);

  useEffect(() => {
    if (!tokens.length) return undefined;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [tokens.length]);

  useEffect(() => {
    tokens.forEach((item) => {
      if (item.expiresAt?.toMillis?.() && item.expiresAt.toMillis() <= Date.now()) {
        deleteDoc(doc(db, "accessTokens", item.id));
      }
    });
  }, [tokens]);

  const activeTokens = useMemo(
    () => tokens.filter((item) => !item.expiresAt?.toMillis?.() || item.expiresAt.toMillis() > now),
    [tokens, now],
  );

  async function createToken(event) {
    event.preventDefault();
    const code = makeAccessToken();
    const targetSchoolId = isSuper ? tokenSchoolId : profile.schoolId;
    const selected = schoolById.get(targetSchoolId);
    const recipientPhone = normalizeWhatsAppNumber(tokenRecipientPhone, whatsappSettings.countryCode);
    await setDoc(doc(db, "accessTokens", code), {
      code,
      schoolId: targetSchoolId,
      schoolName: selected?.name || "",
      status: "active",
      expiresAt: tokenDeadline(),
      recipientPhone,
      createdBy: profile.uid,
      whatsappStatus: recipientPhone && whatsappSettings.enabled ? "ready" : "not_ready",
      createdAt: serverTimestamp(),
    });
    recordActivity({
      action: "access_tokens.created",
      actor: profile,
      schoolId: targetSchoolId,
      entity: "accessTokens",
      entityId: code,
      details: { schoolName: selected?.name || "", expiresInMinutes: 5, recipientPhoneProvided: Boolean(recipientPhone) },
    });
    setTokenSchoolId("");
    setTokenRecipientPhone("");
  }

  return (
    <Panel title="School access tokens" className="full-span">
      {tokensError && <p className="error">{tokensError}</p>}
      <form onSubmit={createToken} className="inline-form token-create-form">
        {isSuper ? (
          <select required value={tokenSchoolId} onChange={(e) => setTokenSchoolId(e.target.value)}>
            <option value="">Select school</option>
            {schools.map((schoolItem) => <option key={schoolItem.id} value={schoolItem.id}>{schoolItem.name}</option>)}
          </select>
        ) : <input value={schoolById.get(profile.schoolId)?.name || "Assigned school"} disabled />}
        <input
          inputMode="tel"
          placeholder="Recipient WhatsApp number"
          value={tokenRecipientPhone}
          onChange={(e) => setTokenRecipientPhone(e.target.value)}
        />
        <button className="primary"><Plus size={17} /> Generate</button>
      </form>
      <DataTable
        loading={tokensLoading}
        loadingText="Loading access tokens..."
        columns={["Token", "School", "Recipient", "Expires in", "Action"]}
        rows={activeTokens.map((item) => {
          const schoolName = item.schoolName || schoolById.get(item.schoolId)?.name || "-";
          const message = buildTokenMessage(whatsappSettings.template, { token: item.code, schoolName });
          const whatsappUrl = whatsappSettings.enabled ? buildWhatsAppUrl(item.recipientPhone, message, whatsappSettings.countryCode) : "";
          return [
            item.code,
            schoolName,
            item.recipientPhone || "-",
            item.expiresAt?.toMillis?.() ? formatCountdown(item.expiresAt.toMillis() - now) : "05:00",
            whatsappUrl ? (
              <a
                className="button-link"
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                onClick={() => recordActivity({
                  action: "access_tokens.whatsapp_opened",
                  actor: profile,
                  schoolId: item.schoolId,
                  entity: "accessTokens",
                  entityId: item.code,
                  details: { recipientPhone: item.recipientPhone || "" },
                })}
              >
                <MessageCircle size={17} /> Send
              </a>
            ) : "-",
          ];
        })}
      />
    </Panel>
  );
}

function SuperAdminBackupPanel({ schools, schoolId = "", currentSchool = null, users, activityLogs, profile, activeYear, availableYears }) {
  const [busyMode, setBusyMode] = useState("");
  const [backupMessage, setBackupMessage] = useState("");
  const [backupError, setBackupError] = useState("");
  const [dbStatus, setDbStatus] = useState({ loading: true, provider: "none", sqlConfigured: false, schemaReady: false, error: "" });
  const [googleClientId, setGoogleClientId] = useState("");
  const [restorePreview, setRestorePreview] = useState(null);
  const [restoreMode, setRestoreMode] = useState("merge");
  const [confirmDbSwitch, setConfirmDbSwitch] = useState(false);
  const [mirrorInfo, setMirrorInfo] = useState(null);
  const [fsSyncForm, setFsSyncForm] = useState({
    apiKey: "",
    authDomain: "",
    projectId: "",
    storageBucket: "",
    messagingSenderId: "",
    appId: "",
  });
  const [fsSnippetText, setFsSnippetText] = useState("");
  const [migDialect, setMigDialect] = useState("postgres");
  const [migSchoolId, setMigSchoolId] = useState(() => schoolId || schools[0]?.id || "school_1");
  const [migYear, setMigYear] = useState(() => String(activeYear || currentYear));
  const [migShowTableMap, setMigShowTableMap] = useState(false);
  const [migTables, setMigTables] = useState({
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
    payrolls: "payrolls",
  });
  const [migResult, setMigResult] = useState(null);
  const [migCopied, setMigCopied] = useState(false);
  const [excelMigSchoolId, setExcelMigSchoolId] = useState(() => schoolId || schools[0]?.id || "");
  const [excelMigYear, setExcelMigYear] = useState(() => String(activeYear || currentYear));
  const [excelMigIncludeFees, setExcelMigIncludeFees] = useState(true);
  const [excelMigIncludePayroll, setExcelMigIncludePayroll] = useState(true);
  const [excelMigMode, setExcelMigMode] = useState("merge");
  const [excelMigPreview, setExcelMigPreview] = useState(null);
  const [excelMigProgress, setExcelMigProgress] = useState(null);
  const [excelMigMessage, setExcelMigMessage] = useState("");
  const [excelMigError, setExcelMigError] = useState("");
  const [panelSyncProgress, setPanelSyncProgress] = useState(() => getCurrentSyncProgress());

  useEffect(() => {
    if (schoolId) {
      setExcelMigSchoolId(schoolId);
      setMigSchoolId(schoolId);
    } else if (!excelMigSchoolId && schools[0]?.id) {
      setExcelMigSchoolId(schools[0].id);
    }
  }, [schoolId, schools]);

  useEffect(() => {
    if (activeYear) {
      setExcelMigYear(String(activeYear));
      setMigYear(String(activeYear));
    }
  }, [activeYear]);

  useEffect(() => {
    return subscribeSyncProgress((prog) => {
      setPanelSyncProgress(prog);
      if (!prog.active && prog.phase === "done") {
        refreshDbStatus(true).catch(() => {});
      }
    });
  }, []);

  async function refreshDbStatus(force = false) {
    setDbStatus((prev) => ({ ...prev, loading: true }));
    const [next, installInfo, mirrorRes] = await Promise.all([
      getNeonStatus(force),
      getInstallStatus(force).catch(() => ({})),
      fetchMirrorSyncStatus().catch(() => null),
    ]);
    setDbStatus({ loading: false, ...next });
    if (mirrorRes) {
      setMirrorInfo(mirrorRes);
    }
    if (typeof installInfo.googleClientId === "string") {
      setGoogleClientId(installInfo.googleClientId);
    }
    if (installInfo.firebaseConfig && typeof installInfo.firebaseConfig === "object") {
      setFsSyncForm({
        apiKey: installInfo.firebaseConfig.apiKey || "",
        authDomain: installInfo.firebaseConfig.authDomain || "",
        projectId: installInfo.firebaseConfig.projectId || "",
        storageBucket: installInfo.firebaseConfig.storageBucket || "",
        messagingSenderId: installInfo.firebaseConfig.messagingSenderId || "",
        appId: installInfo.firebaseConfig.appId || "",
      });
    }
  }

  useEffect(() => {
    refreshDbStatus(true);
    function handleDatabasesSynced(event) {
      refreshDbStatus(true);
      if (event?.detail?.message) {
        setBackupMessage(event.detail.message);
      }
    }
    window.addEventListener("sfs-databases-synced", handleDatabasesSynced);
    return () => window.removeEventListener("sfs-databases-synced", handleDatabasesSynced);
  }, []);

  async function handleDatabaseBackup() {
    if (busyMode) return;
    setBusyMode("database");
    setBackupMessage("");
    setBackupError("");
    try {
      const result = await runDatabaseBackup({
        profile,
        preloaded: { schools, users, activityLogs },
      });
      const seconds = (result.durationMs / 1000).toFixed(2);
      const partialNote = result.failedCollections.length
        ? ` (${result.failedCollections.length} collection(s) skipped)`
        : "";
      setBackupMessage(
        `Data backup ready: ${result.filename} (${result.totalDocuments} records across ${result.totalCollections} collections, ${formatByteSize(result.sizeBytes)}, ${seconds}s)${partialNote}.`,
      );
    } catch (err) {
      setBackupError(err?.message || "Failed to create data backup.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleSystemBackup() {
    if (busyMode) return;
    setBusyMode("system");
    setBackupMessage("");
    setBackupError("");
    try {
      const result = await runSystemBackup({
        profile,
        preloaded: { schools, users },
        activeYear,
        availableYears,
      });
      const seconds = (result.durationMs / 1000).toFixed(2);
      const partialNote = result.failedCollections.length
        ? ` (${result.failedCollections.length} collection(s) skipped)`
        : "";
      setBackupMessage(
        `System backup ready: ${result.filename} (${result.totalDocuments} system config records, ${formatByteSize(result.sizeBytes)}, ${seconds}s)${partialNote}.`,
      );
    } catch (err) {
      setBackupError(err?.message || "Failed to create system backup.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleDownloadDeployZip(target = "server") {
    if (busyMode) return;
    const modeKey =
      target === "frontend" ? "frontend_zip" : target === "backend" ? "backend_zip" : "deploy_zip";
    setBusyMode(modeKey);
    setBackupMessage("");
    setBackupError("");
    try {
      const res = await downloadDeployArchiveFile(target);
      setBackupMessage(`Downloaded ${res.filename} (${formatByteSize(res.sizeBytes)}).`);
    } catch (err) {
      setBackupError(err?.message || "Failed to download deployment ZIP.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleSelectRestoreFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusyMode("inspect_restore");
    setBackupMessage("");
    setBackupError("");
    try {
      const parsed = await inspectBackupFile(file);
      setRestorePreview(parsed);
      setRestoreMode("merge");
    } catch (err) {
      setRestorePreview(null);
      setBackupError(err?.message || "Could not read backup file.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleConfirmRestore() {
    if (!restorePreview || busyMode) return;
    setBusyMode("restore");
    setBackupMessage("");
    setBackupError("");
    try {
      const res = await restoreBackupBundle({
        collections: restorePreview.collections,
        mode: restoreMode,
      });
      const restoredTotal = Object.values(res.restoredCounts || {}).reduce((sum, n) => sum + Number(n || 0), 0);
      const colCount = Object.keys(res.restoredCounts || {}).length;
      setBackupMessage(
        `Restore complete (${restoreMode}): restored ${restoredTotal} records across ${colCount} collections with exact IDs preserved.`,
      );
      setRestorePreview(null);
    } catch (err) {
      setBackupError(err?.message || "Failed to restore backup.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleDownloadNeonSql(targetProvider) {
    if (busyMode) return;
    setBusyMode("neon_sql");
    setBackupMessage("");
    setBackupError("");
    try {
      const resolved =
        targetProvider ||
        (dbStatus.provider === "mysql" ? "mysql" : dbStatus.provider === "sqlite" ? "sqlite" : "postgres");
      const info = await fetchNeonSchemaInfo(resolved);
      const filename =
        resolved === "mysql"
          ? "school-fees-mysql-schema.sql"
          : resolved === "sqlite"
            ? "school-fees-sqlite-schema.sql"
            : "school-fees-postgres-schema.sql";
      const sqlBlob = new Blob([info.sql || ""], { type: "application/sql;charset=utf-8" });
      triggerBlobDownload(sqlBlob, filename);
      setBackupMessage(`Downloaded ${filename} (${info.tables?.length || 19} tables ready).`);
    } catch (err) {
      setBackupError(err?.message || "Failed to download SQL schema.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleInitNeonTables() {
    if (busyMode) return;
    setBusyMode("neon_init");
    setBackupMessage("");
    setBackupError("");
    try {
      const res = await initializeNeonTables();
      await refreshDbStatus(true);
      const totalRows = Object.values(res.counts || {}).reduce((sum, n) => sum + Number(n || 0), 0);
      setBackupMessage(`Storage tables verified (${res.tables || 19} tables, ${totalRows} total records).`);
    } catch (err) {
      setBackupError(err?.message || "Failed to verify storage tables.");
    } finally {
      setBusyMode("");
    }
  }

  function handleMigrateToNeon() {
    if (busyMode) return;
    setBackupMessage("");
    setBackupError("");
    window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }));
  }

  async function handleSaveGoogleOAuth(event) {
    event.preventDefault();
    if (busyMode) return;
    setBusyMode("oauth_save");
    setBackupMessage("");
    setBackupError("");
    try {
      await updateAdminAuthConfig({ googleClientId: googleClientId.trim() });
      setBackupMessage(
        googleClientId.trim()
          ? "Saved Google OAuth Client ID for Google Sign-In."
          : "Cleared Google OAuth Client ID.",
      );
    } catch (err) {
      setBackupError(err?.message || "Failed to update Google OAuth Client ID.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleSwitchDatabase() {
    if (busyMode) return;
    setBusyMode("db_switch");
    setBackupMessage("");
    setBackupError("");
    try {
      await switchDatabaseEngine();
      await unifiedSignOut();
      window.location.reload();
    } catch (err) {
      setBackupError(err?.message || "Failed to open database switcher.");
      setConfirmDbSwitch(false);
    } finally {
      setBusyMode("");
    }
  }

  function handleSyncMirrorDatabases() {
    if (busyMode) return;
    setBackupMessage("");
    setBackupError("");
    window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }));
  }

  function handlePasteFsSnippet(rawText) {
    setFsSnippetText(rawText);
    const parsed = parseFirebaseConfigSnippet(rawText);
    if (!parsed) return;
    setFsSyncForm((prev) => ({
      apiKey: parsed.apiKey || prev.apiKey,
      authDomain: parsed.authDomain || prev.authDomain,
      projectId: parsed.projectId || prev.projectId,
      storageBucket: parsed.storageBucket || prev.storageBucket,
      messagingSenderId: parsed.messagingSenderId || prev.messagingSenderId,
      appId: parsed.appId || prev.appId,
    }));
  }

  async function handleSaveFirestoreSyncConfig(event) {
    event.preventDefault();
    if (busyMode) return;
    setBusyMode("fs_save");
    setBackupMessage("");
    setBackupError("");
    try {
      const cleanCfg = {
        apiKey: fsSyncForm.apiKey.trim(),
        authDomain: fsSyncForm.authDomain.trim(),
        projectId: fsSyncForm.projectId.trim(),
        storageBucket: fsSyncForm.storageBucket.trim(),
        messagingSenderId: fsSyncForm.messagingSenderId.trim(),
        appId: fsSyncForm.appId.trim(),
      };
      if (!cleanCfg.apiKey || !cleanCfg.authDomain || !cleanCfg.projectId || !cleanCfg.appId) {
        throw new Error("Enter apiKey, authDomain, projectId, and appId (or paste the firebaseConfig snippet above).");
      }
      await testInstallConnection({ provider: "firebase", firebaseConfig: cleanCfg });
      await updateAdminAuthConfig({ firebaseConfig: cleanCfg });
      await refreshDbStatus(true);
      setBackupMessage(
        `Verified and connected Cloud Firestore Sync (${cleanCfg.projectId}). Click "Review & Sync SQLite <-> Firestore" to inspect and approve sync without data loss.`,
      );
      window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }));
    } catch (err) {
      setBackupError(err?.message || "Failed to verify Cloud Firestore Sync configuration.");
    } finally {
      setBusyMode("");
    }
  }

  function handlePullAndSyncFirestore() {
    if (busyMode) return;
    setBackupMessage("");
    setBackupError("");
    window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }));
  }

  async function handleDownloadSqliteBackup() {
    if (busyMode) return;
    setBusyMode("mirror_download");
    setBackupMessage("");
    setBackupError("");
    try {
      const blob = await downloadSqliteBackupFile();
      triggerBlobDownload(blob, "school-fees-backup.sqlite");
      setBackupMessage(`Downloaded local SQLite backup (${formatByteSize(blob.size)}).`);
    } catch (err) {
      setBackupError(err?.message || "Failed to download SQLite backup file.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleGenerateMigrationSql() {
    if (busyMode) return;
    setBusyMode("migration_sql");
    setBackupMessage("");
    setBackupError("");
    setMigCopied(false);
    try {
      const res = await generateExternalMigrationSql({
        dialect: migDialect,
        defaultSchoolId: migSchoolId.trim() || "school_1",
        defaultYear: Number(migYear || activeYear || currentYear),
        tables: migTables,
      });
      setMigResult(res);
      setBackupMessage(
        `Generated ${res.dialect.toUpperCase()} extraction SQL (${res.collectionsIncluded?.length || 12} collections mapped cleanly to our backup schema).`,
      );
    } catch (err) {
      setBackupError(err?.message || "Failed to generate migration SQL.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleCopyMigrationSql() {
    if (!migResult?.sql || !navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(migResult.sql);
      setMigCopied(true);
      window.setTimeout(() => setMigCopied(false), 1800);
    } catch {
      setBackupError("Clipboard write is blocked by your browser. Use Download .sql instead.");
    }
  }

  function handleDownloadMigrationSql() {
    if (!migResult?.sql) return;
    const blob = new Blob([migResult.sql], { type: "application/sql;charset=utf-8" });
    triggerBlobDownload(blob, migResult.filename || `school-fees-pull-${migResult.dialect}.sql`);
  }

  const selectedExcelSchool = schools.find((s) => s.id === excelMigSchoolId) || currentSchool || schools[0] || null;
  const excelYearOptions = useMemo(() => {
    const schoolYears = Array.isArray(selectedExcelSchool?.academicYears) ? selectedExcelSchool.academicYears : [];
    const baseYears = [
      ...schoolYears,
      ...(Array.isArray(availableYears) ? availableYears : []),
      activeYear,
      currentYear - 2,
      currentYear - 1,
      currentYear,
      currentYear + 1,
    ]
      .map((y) => Number(y))
      .filter((y) => Number.isFinite(y) && y >= 2000 && y <= 2100);
    return Array.from(new Set(baseYears)).sort((a, b) => b - a);
  }, [selectedExcelSchool, availableYears, activeYear]);

  async function handleDownloadExcelTemplate(templateMode) {
    if (busyMode) return;
    if (!selectedExcelSchool?.id) {
      setExcelMigError("Select a target school before downloading an Excel template.");
      return;
    }
    const targetYr = Number(excelMigYear);
    if (!Number.isFinite(targetYr) || targetYr < 2000 || targetYr > 2100) {
      setExcelMigError("Enter a valid academic year (e.g., 2026).");
      return;
    }
    if (!excelMigIncludeFees && !excelMigIncludePayroll) {
      setExcelMigError("Select at least one migration scope (School Fees or Payroll).");
      return;
    }
    setBusyMode(templateMode === "existing" ? "excel_export" : "excel_template");
    setExcelMigError("");
    setExcelMigMessage("");
    try {
      const res = await downloadSchoolYearExcelTemplate({
        school: selectedExcelSchool,
        year: targetYr,
        mode: templateMode,
        includeFees: excelMigIncludeFees,
        includePayroll: excelMigIncludePayroll,
      });
      setExcelMigMessage(
        templateMode === "existing"
          ? `Downloaded prefilled Excel workbook "${res.filename}" for ${res.schoolName} (${res.year}).`
          : `Downloaded blank Excel migration template "${res.filename}" for ${res.schoolName} (${res.year}).`,
      );
    } catch (err) {
      setExcelMigError(err?.message || "Failed to generate Excel migration template.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleSelectExcelMigrationFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!selectedExcelSchool?.id) {
      setExcelMigError("Select a target school before uploading an Excel workbook.");
      return;
    }
    const targetYr = Number(excelMigYear);
    if (!Number.isFinite(targetYr) || targetYr < 2000 || targetYr > 2100) {
      setExcelMigError("Enter a valid target academic year before uploading.");
      return;
    }
    setBusyMode("excel_inspect");
    setExcelMigError("");
    setExcelMigMessage("");
    setExcelMigProgress(null);
    try {
      const inspected = await inspectSchoolYearExcelMigration(file, {
        targetSchoolId: selectedExcelSchool.id,
        targetYear: targetYr,
      });
      setExcelMigPreview(inspected);
      setExcelMigMode("merge");
    } catch (err) {
      setExcelMigPreview(null);
      setExcelMigError(err?.message || "Could not read Excel migration workbook.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleConfirmExcelMigrationImport() {
    if (!excelMigPreview || busyMode) return;
    if (!selectedExcelSchool?.id) {
      setExcelMigError("Select a target school first.");
      return;
    }
    const targetYr = Number(excelMigYear);
    if (!Number.isFinite(targetYr) || targetYr < 2000 || targetYr > 2100) {
      setExcelMigError("Enter a valid target academic year.");
      return;
    }
    setBusyMode("excel_import");
    setExcelMigError("");
    setExcelMigMessage("");
    setExcelMigProgress({ percent: 4, message: "Preparing Excel import..." });
    try {
      const res = await executeSchoolYearExcelMigration({
        preview: excelMigPreview,
        targetSchoolId: selectedExcelSchool.id,
        targetYear: targetYr,
        mode: excelMigMode,
        profile,
        onProgress: (prog) => setExcelMigProgress(prog),
      });
      const summaryMsg = `Excel migration completed for ${selectedExcelSchool.name} (${res.year}): ${res.totalCreated} created, ${res.totalUpdated} updated, ${res.totalSkipped} skipped.`;
      setExcelMigMessage(summaryMsg);
      setBackupMessage(summaryMsg);
      setExcelMigPreview(null);
    } catch (err) {
      setExcelMigError(err?.message || "Failed to import Excel migration workbook.");
    } finally {
      setBusyMode("");
      setExcelMigProgress(null);
    }
  }

  const isSqlLive = dbStatus.provider !== "firebase" && dbStatus.provider !== "none" && dbStatus.schemaReady;

  return (
    <Panel title="Backup, Restore & Sign-In Settings" className="full-span">
      <div className="backup-panel-body">
        <div className="backup-button-grid">
          <div className="backup-card">
            <div>
              <strong>Active Primary Database</strong>
              <small>
                <strong>Engine:</strong> {mirrorInfo?.primaryLabel || dbStatus.provider || <span className="loading-inline"><Loader small /> Checking...</span>}
                <br />
                <strong>Target:</strong> <code>{mirrorInfo?.primaryTarget || (dbStatus.loading ? <span className="loading-inline"><Loader small /> Checking...</span> : "Configured")}</code>
                <br />
                <strong>Mode:</strong>{" "}
                {mirrorInfo?.failoverActive
                  ? "Failover Active (Serving from SQLite Backup)"
                  : dbStatus.schemaReady
                    ? "Connected & Active"
                    : dbStatus.loading
                      ? <span className="loading-inline"><Loader small /> Verifying...</span>
                      : "Unavailable (Failover Ready)"}
              </small>
            </div>
          </div>
          <div className="backup-card">
            <div>
              <strong>Local SQLite Backup &amp; Failover Database</strong>
              <small>
                <strong>File:</strong> <code>{mirrorInfo?.backupRelativePath || "data/school-fees-backup.sqlite"}</code>
                <br />
                <strong>Synced Records:</strong> {mirrorInfo?.totalMirroredRecords ?? 0}
                {mirrorInfo?.fileSizeBytes ? ` (${formatByteSize(mirrorInfo.fileSizeBytes)})` : ""}
                {mirrorInfo?.pendingOutboxCount ? ` • ${mirrorInfo.pendingOutboxCount} pending sync` : ""}
                <br />
                <strong>Last Manual Sync:</strong>{" "}
                {mirrorInfo?.lastSyncAt ? new Date(mirrorInfo.lastSyncAt).toLocaleString() : "Ready (auto-mirror on writes)"}
              </small>
            </div>
          </div>
          <div className="backup-card">
            <div>
              <strong>Cloud Firestore Sync Partner</strong>
              <small>
                <strong>Project:</strong>{" "}
                <code>{mirrorInfo?.firestoreProjectId || fsSyncForm.projectId || "Not connected"}</code>
                <br />
                <strong>Role:</strong>{" "}
                {dbStatus.provider === "firebase"
                  ? "Active Primary + SQLite Mirror"
                  : mirrorInfo?.firestoreSyncConfigured || isFirebaseReady()
                    ? "Connected for Old Data Pull & Two-Way Cloud Sync"
                    : "Optional — Paste your firebaseConfig below to pull old data"}
              </small>
            </div>
          </div>
        </div>

        <p className="notice">
          Download compressed ZIP backups of school records and configuration, or restore an existing backup (.zip / .json)
          with exact record IDs preserved across all 19 collections.
        </p>
        <div className="backup-button-grid">
          <div className="backup-card">
            <div>
              <strong>Data backup</strong>
              <small>All 19 collections: schools, students, payments, payrolls, employees, loans, users, tokens, layouts, settings, and activity logs.</small>
            </div>
            <button
              type="button"
              className="primary"
              onClick={handleDatabaseBackup}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "database" ? <Loader small /> : <Database size={17} />}
              {busyMode === "database" ? "Backing up data..." : "Backup Data"}
            </button>
          </div>
          <div className="backup-card">
            <div>
              <strong>System backup</strong>
              <small>System settings, schools, user roles, class/fee/payroll setup templates, and PDF/Excel layouts.</small>
            </div>
            <button
              type="button"
              className="action-button backup-system-button"
              onClick={handleSystemBackup}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "system" ? <Loader small /> : <Server size={17} />}
              {busyMode === "system" ? "Backing up system..." : "Backup System"}
            </button>
          </div>
          <div className="backup-card">
            <div>
              <strong>Frontend ZIP (<code>dist/</code>)</strong>
              <small>Standalone built frontend (<code>school-fees-frontend.zip</code>) for Nginx, Apache, or static hosting.</small>
            </div>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadDeployZip("frontend")}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "frontend_zip" ? <Loader small /> : <FileDown size={17} />}
              {busyMode === "frontend_zip" ? "Downloading..." : "Download Frontend ZIP"}
            </button>
          </div>
          <div className="backup-card">
            <div>
              <strong>Backend ZIP (<code>backend/</code>)</strong>
              <small>Standalone Node.js API server (<code>school-fees-backend.zip</code>) ready to deploy on your server.</small>
            </div>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadDeployZip("backend")}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "backend_zip" ? <Loader small /> : <Server size={17} />}
              {busyMode === "backend_zip" ? "Downloading..." : "Download Backend ZIP"}
            </button>
          </div>
          <div className="backup-card">
            <div>
              <strong>Combined Server ZIP</strong>
              <small>All-in-one package (<code>school-fees-server.zip</code>) with separated <code>frontend/dist/</code> + <code>backend/</code>.</small>
            </div>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadDeployZip("server")}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "deploy_zip" ? <Loader small /> : <FileDown size={17} />}
              {busyMode === "deploy_zip" ? "Downloading ZIP..." : "Download Combined ZIP"}
            </button>
          </div>
        </div>

        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>Restore backup (.zip or .json)</strong>
              <small>
                Restores records from any previous backup archive or External Migration SQL JSON export while preserving
                every document ID, schoolId, classId, studentId, payment, payroll, and layout mapping.
              </small>
            </div>
            <label className="action-button secondary-button" style={{ cursor: busyMode ? "not-allowed" : "pointer" }}>
              {busyMode === "inspect_restore" ? <Loader small /> : <Upload size={16} />}
              {busyMode === "inspect_restore" ? "Reading backup..." : "Choose Backup File"}
              <input
                type="file"
                accept=".zip,.json,application/zip,application/json"
                onChange={handleSelectRestoreFile}
                disabled={Boolean(busyMode)}
                hidden
              />
            </label>
          </div>

          {restorePreview && (
            <div className="restore-preview-box">
              <div>
                <strong>{restorePreview.filename}</strong>{" "}
                <small>
                  ({restorePreview.backupType} backup
                  {restorePreview.createdAt ? ` • ${new Date(restorePreview.createdAt).toLocaleString()}` : ""} • {restorePreview.totalDocuments} total records)
                </small>
              </div>
              <div className="restore-collection-grid">
                {restorePreview.summary.map((item) => (
                  <div key={item.name} className="restore-collection-item">
                    <span>{item.name}</span>
                    <strong>{item.count}</strong>
                  </div>
                ))}
              </div>
              <div className="restore-actions-row">
                <div className="restore-mode-select">
                  <label>
                    <input
                      type="radio"
                      name="restoreMode"
                      value="merge"
                      checked={restoreMode === "merge"}
                      onChange={() => setRestoreMode("merge")}
                    />
                    Merge / Update by exact ID (Recommended)
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="restoreMode"
                      value="replace"
                      checked={restoreMode === "replace"}
                      onChange={() => setRestoreMode("replace")}
                    />
                    Replace target collections cleanly
                  </label>
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    className="action-button secondary-button"
                    onClick={() => setRestorePreview(null)}
                    disabled={Boolean(busyMode)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={handleConfirmRestore}
                    disabled={Boolean(busyMode)}
                  >
                    {busyMode === "restore" ? <Loader small /> : <Upload size={16} />}
                    {busyMode === "restore"
                      ? "Restoring..."
                      : `Restore ${restorePreview.totalDocuments} Records`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>School &amp; Academic Year Excel Migration (Download Template &amp; Upload Data)</strong>
              <small>
                Select a school and academic year to download a formatted Excel workbook (blank template or existing records),
                fill or update your School Fees &amp; Payroll sheets, and upload it back strictly scoped to that school and year.
              </small>
            </div>
          </div>

          <div className="row-actions" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
            <label>
              Target School
              <select
                value={selectedExcelSchool?.id || ""}
                onChange={(e) => setExcelMigSchoolId(e.target.value)}
                disabled={Boolean(busyMode)}
              >
                {schools.length === 0 && <option value="">No schools registered</option>}
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.id})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Target Academic Year
              <input
                type="number"
                min={2000}
                max={2100}
                list="excel-mig-year-options"
                value={excelMigYear}
                onChange={(e) => setExcelMigYear(e.target.value)}
                disabled={Boolean(busyMode)}
                placeholder={String(activeYear || currentYear)}
              />
              <datalist id="excel-mig-year-options">
                {excelYearOptions.map((yr) => (
                  <option key={yr} value={String(yr)} />
                ))}
              </datalist>
            </label>
          </div>

          <div className="restore-mode-select">
            <label>
              <input
                type="checkbox"
                checked={excelMigIncludeFees}
                onChange={(e) => setExcelMigIncludeFees(e.target.checked)}
                disabled={Boolean(busyMode)}
              />
              <span>Include School Fees (Classes, Fee Structure, Students, Payments)</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={excelMigIncludePayroll}
                onChange={(e) => setExcelMigIncludePayroll(e.target.checked)}
                disabled={Boolean(busyMode)}
              />
              <span>Include Payroll (Employees, Setup &amp; Banks, Loans, Payroll Runs)</span>
            </label>
          </div>

          <div className="row-actions" style={{ flexWrap: "wrap", gap: 10 }}>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadExcelTemplate("blank")}
              disabled={Boolean(busyMode) || !selectedExcelSchool?.id}
            >
              {busyMode === "excel_template" ? <Loader small /> : <FileDown size={16} />}
              {busyMode === "excel_template" ? "Preparing Template..." : "Download Blank Template (.xlsx)"}
            </button>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadExcelTemplate("existing")}
              disabled={Boolean(busyMode) || !selectedExcelSchool?.id}
            >
              {busyMode === "excel_export" ? <Loader small /> : <Download size={16} />}
              {busyMode === "excel_export" ? "Exporting Data..." : "Download Existing Data in Template (.xlsx)"}
            </button>
            <label
              className="primary"
              style={{
                cursor: busyMode || !selectedExcelSchool?.id ? "not-allowed" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "9px 14px",
                borderRadius: "var(--radius-sm)",
                fontWeight: 600,
                opacity: busyMode || !selectedExcelSchool?.id ? 0.65 : 1,
              }}
            >
              {busyMode === "excel_inspect" ? <Loader small /> : <Upload size={16} />}
              {busyMode === "excel_inspect" ? "Reading Excel File..." : "Upload Filled Excel (.xlsx / .xls)"}
              <input
                type="file"
                accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                onChange={handleSelectExcelMigrationFile}
                disabled={Boolean(busyMode) || !selectedExcelSchool?.id}
                hidden
              />
            </label>
          </div>

          {excelMigProgress && (
            <div className="restore-preview-box">
              <div className="restore-header-row">
                <strong>{excelMigProgress.message || "Importing records..."}</strong>
                <strong>{excelMigProgress.percent}%</strong>
              </div>
              <div style={{ width: "100%", height: 8, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
                <div
                  style={{
                    width: `${excelMigProgress.percent || 0}%`,
                    height: "100%",
                    background: "var(--primary, #2563eb)",
                    transition: "width 0.2s ease",
                  }}
                />
              </div>
            </div>
          )}

          {excelMigPreview && (
            <div className="restore-preview-box">
              <div>
                <strong>{excelMigPreview.filename}</strong>{" "}
                <small>
                  ({excelMigPreview.totalValidRows} valid rows ready for{" "}
                  <strong>{selectedExcelSchool?.name || excelMigSchoolId}</strong> — Academic Year{" "}
                  <strong>{excelMigYear}</strong>
                  {excelMigPreview.totalSkippedRows > 0 ? ` • ${excelMigPreview.totalSkippedRows} empty/incomplete row(s) skipped` : ""})
                </small>
              </div>
              {excelMigPreview.warnings?.length > 0 && (
                <div className="notice" style={{ margin: 0 }}>
                  {excelMigPreview.warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              )}
              <div className="restore-collection-grid">
                {excelMigPreview.sheetsSummary.map((item) => (
                  <div key={item.key} className="restore-collection-item">
                    <span>{item.label}</span>
                    <strong>{item.count}</strong>
                  </div>
                ))}
              </div>
              <div className="restore-actions-row">
                <div className="restore-mode-select">
                  <label>
                    <input
                      type="radio"
                      name="excelMigMode"
                      value="merge"
                      checked={excelMigMode === "merge"}
                      onChange={() => setExcelMigMode("merge")}
                    />
                    Merge / Update matching records (Recommended)
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="excelMigMode"
                      value="skip_existing"
                      checked={excelMigMode === "skip_existing"}
                      onChange={() => setExcelMigMode("skip_existing")}
                    />
                    Skip existing matches &amp; insert new rows only
                  </label>
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    className="action-button secondary-button"
                    onClick={() => setExcelMigPreview(null)}
                    disabled={Boolean(busyMode)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={handleConfirmExcelMigrationImport}
                    disabled={Boolean(busyMode)}
                  >
                    {busyMode === "excel_import" ? <Loader small /> : <Upload size={16} />}
                    {busyMode === "excel_import"
                      ? "Importing..."
                      : `Upload ${excelMigPreview.totalValidRows} Rows to ${selectedExcelSchool?.name || "School"} (${excelMigYear})`}
                  </button>
                </div>
              </div>
            </div>
          )}

          {excelMigError && <p className="error" style={{ margin: 0 }}>{excelMigError}</p>}
          {excelMigMessage && <p className="success" style={{ margin: 0 }}>{excelMigMessage}</p>}
        </div>

        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>External Database Migration SQL Generator (Zero-Mismatch Import)</strong>
              <small>
                Moving data from another SQL database? Generate an extraction query formatted to our exact JSON backup
                structure so exported records match 100% when uploaded into Restore Backup above.
              </small>
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="action-button secondary-button"
                onClick={() => setMigShowTableMap((prev) => !prev)}
              >
                <SlidersHorizontal size={15} />
                {migShowTableMap ? "Hide Source Tables" : "Customize Source Tables"}
              </button>
              <button
                type="button"
                className="primary"
                onClick={handleGenerateMigrationSql}
                disabled={Boolean(busyMode)}
              >
                {busyMode === "migration_sql" ? <Loader small /> : <Database size={15} />}
                {busyMode === "migration_sql" ? "Generating SQL..." : "Generate Migration SQL"}
              </button>
            </div>
          </div>

          <div className="row-actions" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
            <label>
              Source Database Engine
              <select value={migDialect} onChange={(e) => setMigDialect(e.target.value)}>
                <option value="postgres">PostgreSQL / Neon / Supabase</option>
                <option value="mysql">MySQL / MariaDB</option>
                <option value="sqlite">SQLite</option>
              </select>
            </label>
            <label>
              Default School ID
              <input
                list="mig-school-options"
                value={migSchoolId}
                onChange={(e) => setMigSchoolId(e.target.value)}
                placeholder="school_1"
              />
              <datalist id="mig-school-options">
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.id})
                  </option>
                ))}
              </datalist>
            </label>
            <label>
              Default Academic Year
              <input
                type="number"
                value={migYear}
                onChange={(e) => setMigYear(e.target.value)}
                placeholder={String(currentYear)}
              />
            </label>
          </div>

          {migShowTableMap && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8, paddingTop: 6 }}>
              {Object.entries(migTables).map(([key, val]) => (
                <label key={key} style={{ fontSize: "0.8rem" }}>
                  Source table for <code>{key}</code>
                  <input
                    value={val}
                    onChange={(e) => setMigTables((prev) => ({ ...prev, [key]: e.target.value }))}
                  />
                </label>
              ))}
            </div>
          )}

          {migResult?.sql && (
            <div className="restore-preview-box">
              <div className="restore-header-row">
                <div>
                  <strong>{migResult.filename}</strong>{" "}
                  <small>
                    Run this query in your external {migResult.dialect.toUpperCase()} database, export the output as{" "}
                    <code>migration-backup.json</code>, and upload it in <strong>Restore backup (.zip or .json)</strong>.
                  </small>
                </div>
                <div className="row-actions">
                  <button type="button" className="action-button secondary-button" onClick={handleCopyMigrationSql}>
                    {migCopied ? <Check size={15} /> : <Copy size={15} />}
                    {migCopied ? "Copied SQL" : "Copy SQL"}
                  </button>
                  <button type="button" className="action-button secondary-button" onClick={handleDownloadMigrationSql}>
                    <Download size={15} />
                    Download .sql
                  </button>
                </div>
              </div>
              <textarea
                readOnly
                rows={11}
                value={migResult.sql}
                style={{ fontFamily: "monospace", fontSize: "12px", width: "100%", resize: "vertical" }}
              />
            </div>
          )}
        </div>

        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>Local SQLite Backup Synchronization Controls</strong>
              <small>
                All data is continuously mirrored to local SQLite backup ({mirrorInfo?.totalMirroredRecords ?? 0} records
                {mirrorInfo?.fileSizeBytes ? `, ${formatByteSize(mirrorInfo.fileSizeBytes)}` : ""}). If the primary
                database fails, reads and writes continue seamlessly on SQLite and auto-sync back upon recovery
                {mirrorInfo?.pendingOutboxCount ? ` (${mirrorInfo.pendingOutboxCount} pending sync)` : ""}.
              </small>
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="action-button secondary-button"
                onClick={handleSyncMirrorDatabases}
                disabled={Boolean(busyMode)}
              >
                <RefreshCw size={15} />
                Review &amp; Sync Databases
              </button>
              <button
                type="button"
                className="action-button secondary-button"
                onClick={handleDownloadSqliteBackup}
                disabled={Boolean(busyMode)}
              >
                {busyMode === "mirror_download" ? <Loader small /> : <Download size={15} />}
                {busyMode === "mirror_download" ? "Preparing..." : "Download .sqlite"}
              </button>
            </div>
          </div>
          {panelSyncProgress && (panelSyncProgress.active || panelSyncProgress.phase === "done") && (
            <SyncProgressCard progress={panelSyncProgress} />
          )}
        </div>

        {dbStatus.provider !== "firebase" && (
          <form className="backup-restore-card" onSubmit={handleSaveFirestoreSyncConfig}>
            <div className="restore-header-row">
              <div>
                <strong>Cloud Firestore Sync &amp; Old Data Recovery (SQLite &lt;-&gt; Firestore)</strong>
                <small>
                  Attach your Firebase project alongside {mirrorInfo?.primaryLabel || "SQLite"} so old Firestore data
                  is inspected first and synced losslessly upon Super Admin approval.
                </small>
              </div>
              <div className="row-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={handlePullAndSyncFirestore}
                  disabled={Boolean(busyMode) || (!isFirebaseReady() && !mirrorInfo?.firestoreSyncConfigured)}
                >
                  <RefreshCw size={15} />
                  Review &amp; Sync SQLite &lt;-&gt; Firestore
                </button>
              </div>
            </div>
            <label>
              Quick Paste <code>firebaseConfig</code> snippet (from Firebase Console -&gt; Project Settings -&gt; General)
              <textarea
                rows={3}
                placeholder={'const firebaseConfig = {\n  apiKey: "...",\n  authDomain: "...",\n  projectId: "...",\n  appId: "..."\n};'}
                value={fsSnippetText}
                onChange={(e) => handlePasteFsSnippet(e.target.value)}
                style={{ fontFamily: "monospace", fontSize: "12px" }}
              />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 8 }}>
              <label>
                apiKey *
                <input
                  placeholder="AIzaSy..."
                  value={fsSyncForm.apiKey}
                  onChange={(e) => setFsSyncForm((prev) => ({ ...prev, apiKey: e.target.value }))}
                />
              </label>
              <label>
                authDomain *
                <input
                  placeholder="your-project.firebaseapp.com"
                  value={fsSyncForm.authDomain}
                  onChange={(e) => setFsSyncForm((prev) => ({ ...prev, authDomain: e.target.value }))}
                />
              </label>
              <label>
                projectId *
                <input
                  placeholder="your-project-id"
                  value={fsSyncForm.projectId}
                  onChange={(e) => setFsSyncForm((prev) => ({ ...prev, projectId: e.target.value }))}
                />
              </label>
              <label>
                appId *
                <input
                  placeholder="1:1234567890:web:..."
                  value={fsSyncForm.appId}
                  onChange={(e) => setFsSyncForm((prev) => ({ ...prev, appId: e.target.value }))}
                />
              </label>
            </div>
            <div className="row-actions">
              <button type="submit" className="action-button secondary-button" disabled={Boolean(busyMode)}>
                {busyMode === "fs_save" ? <Loader small /> : <Database size={15} />}
                {busyMode === "fs_save" ? "Verifying & Saving..." : "Save & Verify Firestore Sync"}
              </button>
            </div>
          </form>
        )}

        <form className="backup-restore-card" onSubmit={handleSaveGoogleOAuth}>
          <div className="restore-header-row">
            <div>
              <strong>Google OAuth Client ID</strong>
              <small>
                Enables Google Sign-In for authorized origins. Origin to authorize:{" "}
                <code>{typeof window !== "undefined" ? window.location.origin : ""}</code>
              </small>
            </div>
          </div>
          <div className="row-actions">
            <input
              style={{ flex: "1 1 320px" }}
              placeholder="123456789012-xxxxxxxxxxxxxxxx.apps.googleusercontent.com"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
            />
            <button type="submit" className="action-button secondary-button" disabled={Boolean(busyMode)}>
              {busyMode === "oauth_save" ? <Loader small /> : <KeyRound size={15} />}
              {busyMode === "oauth_save" ? "Saving..." : "Save Google Client ID"}
            </button>
          </div>
        </form>

        <div className="neon-tools-row">
          {isSqlLive && (
            <button
              type="button"
              className="action-button secondary-button"
              onClick={handleInitNeonTables}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "neon_init" ? <Loader small /> : <Database size={16} />}
              {busyMode === "neon_init" ? "Verifying tables..." : "Verify Storage Tables (19)"}
            </button>
          )}
          {isSqlLive && isFirebaseReady() && (
            <button
              type="button"
              className="action-button secondary-button"
              onClick={handleMigrateToNeon}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "neon_migrate" ? <Loader small /> : <Upload size={16} />}
              {busyMode === "neon_migrate" ? "Syncing..." : "Sync Cloud Backup Data"}
            </button>
          )}
          <button
            type="button"
            className="action-button secondary-button"
            onClick={() => handleDownloadNeonSql("postgres")}
            disabled={Boolean(busyMode)}
          >
            {busyMode === "neon_sql" ? <Loader small /> : <FileDown size={16} />}
            Download PostgreSQL Schema (.sql)
          </button>
          <button
            type="button"
            className="action-button secondary-button"
            onClick={() => handleDownloadNeonSql("mysql")}
            disabled={Boolean(busyMode)}
          >
            {busyMode === "neon_sql" ? <Loader small /> : <FileDown size={16} />}
            Download MySQL Schema (.sql)
          </button>
          <button
            type="button"
            className="action-button secondary-button"
            onClick={() => handleDownloadNeonSql("sqlite")}
            disabled={Boolean(busyMode)}
          >
            {busyMode === "neon_sql" ? <Loader small /> : <FileDown size={16} />}
            Download SQLite Schema (.sql)
          </button>
          {profile?.role === "super_admin" && !confirmDbSwitch && (
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => setConfirmDbSwitch(true)}
              disabled={Boolean(busyMode)}
            >
              <Server size={16} />
              Switch Database (Local / Cloud)
            </button>
          )}
          {profile?.role === "super_admin" && confirmDbSwitch && (
            <>
              <button
                type="button"
                className="primary"
                onClick={handleSwitchDatabase}
                disabled={Boolean(busyMode)}
              >
                {busyMode === "db_switch" ? <Loader small /> : <Server size={16} />}
                {busyMode === "db_switch" ? "Opening installer..." : "Confirm Switch Database"}
              </button>
              <button
                type="button"
                className="action-button secondary-button"
                onClick={() => setConfirmDbSwitch(false)}
                disabled={Boolean(busyMode)}
              >
                Cancel
              </button>
            </>
          )}
        </div>
        {confirmDbSwitch && (
          <p className="notice">
            Switching database re-opens the setup wizard on <code>backend/server.js</code> so you can pick a local
            database (SQLite, MySQL, PostgreSQL) or cloud API (Neon, Supabase, Firebase). Download a ZIP backup above
            first if you want to import existing data into the new database.
          </p>
        )}
        {backupError && <p className="error">{backupError}</p>}
        {backupMessage && <p className="success">{backupMessage}</p>}
      </div>
    </Panel>
  );
}

function Admin({ schools, schoolsLoading = false, schoolId = "", currentSchool = null, profile, isSuper, activeYear = currentAcademicYear(), availableYears = [] }) {
  const effectiveSchoolId = isSuper ? (schoolId || "") : (profile.schoolId || "");
  const [showAllSchoolsData, setShowAllSchoolsData] = useState(false);
  const scopeToSchool = Boolean(effectiveSchoolId) && (!isSuper || !showAllSchoolsData);
  const userFilters = isSuper && !scopeToSchool ? [] : isSuper ? [] : [["schoolId", "==", profile.schoolId || "__none__"]];
  const logFilters = scopeToSchool
    ? [["schoolId", "==", effectiveSchoolId]]
    : isSuper
      ? []
      : [["schoolId", "==", profile.schoolId || "__none__"]];
  const { items: users, loading: usersLoading, error: usersError } = useCollection("users", userFilters, "email");
  const { items: activityLogs, loading: logsLoading, error: activityLogsError } = useCollection("activityLogs", logFilters, "createdAt");
  const [whatsappSettings, setWhatsappSettings] = useState({
    enabled: true,
    countryCode: "255",
    template: DEFAULT_WHATSAPP_TEMPLATE,
  });
  const [whatsappSnapshotError, setWhatsappSnapshotError] = useState("");
  const [showRegisterSchool, setShowRegisterSchool] = useState(false);
  const [editingSchool, setEditingSchool] = useState(null);
  const [showActivityLogs, setShowActivityLogs] = useState(false);

  const schoolById = useMemo(
    () => new Map(schools.map((item) => [item.id, item])),
    [schools],
  );
  const visibleSchools = useMemo(() => {
    if (!isSuper) return schools.filter((item) => item.id === profile.schoolId);
    if (scopeToSchool) return schools.filter((item) => item.id === effectiveSchoolId);
    return schools;
  }, [isSuper, schools, profile.schoolId, scopeToSchool, effectiveSchoolId]);
  const visibleUsers = useMemo(
    () =>
      users.filter((item) => {
        if (!isSuper && item.role === "super_admin") return false;
        if (scopeToSchool) {
          return item.schoolId === effectiveSchoolId || !item.schoolId;
        }
        return true;
      }),
    [users, isSuper, scopeToSchool, effectiveSchoolId],
  );
  const reversedLogs = useMemo(
    () => [...activityLogs].reverse(),
    [activityLogs],
  );

  useEffect(() => {
    const whatsappRef = doc(db, "systemSettings", "whatsapp");
    return onSnapshot(
      whatsappRef,
      (snap) => {
        if (snap.exists()) {
          setWhatsappSettings({
            enabled: snap.data().enabled ?? true,
            countryCode: snap.data().countryCode || "255",
            template: snap.data().template || DEFAULT_WHATSAPP_TEMPLATE,
          });
        }
      },
      (err) => setWhatsappSnapshotError(err.message),
    );
  }, []);

  return (
    <section className="admin-grid">
      {isSuper && (
        <div className="admin-actions full-span" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div className="row-actions" style={{ flexWrap: "wrap", gap: 10 }}>
            <button className="primary" onClick={() => setShowRegisterSchool(true)}>
              <Building2 size={17} /> Register school
            </button>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => downloadDeploySystemZipFile().catch(() => {})}
              title="Download standalone system ZIP (school-fees-server.zip)"
            >
              <FileDown size={17} /> Download System ZIP (.zip)
            </button>
          </div>
          {effectiveSchoolId && (
            <label className="checkbox-line" style={{ margin: 0 }}>
              <input
                type="checkbox"
                checked={showAllSchoolsData}
                onChange={(e) => setShowAllSchoolsData(e.target.checked)}
              />
              <span>Show all schools&apos; tokens, users &amp; activity logs (Current: {currentSchool?.name || "Selected school"})</span>
            </label>
          )}
        </div>
      )}
      {showRegisterSchool && (
        <RegisterSchoolModal profile={profile} onClose={() => setShowRegisterSchool(false)} />
      )}
      <Panel title={scopeToSchool && currentSchool?.name ? `School details (${currentSchool.name})` : "School details"} className="full-span">
        <DataTable
          loading={schoolsLoading}
          loadingText="Loading schools..."
          columns={["School", "Address", "Phone", "Email", "Logo", "Action"]}
          rows={visibleSchools.map((schoolItem) => [
            schoolItem.name || "-",
            schoolItem.address || "-",
            schoolItem.phone || "-",
            schoolItem.email || "-",
            safeImageUrl(schoolItem.logoURL) ? <img className="table-logo" src={safeImageUrl(schoolItem.logoURL)} alt="" /> : "-",
            <button className="icon-button" onClick={() => setEditingSchool(schoolItem)} title="Edit school details">
              <Pencil size={17} />
            </button>,
          ])}
        />
      </Panel>
      {editingSchool && (
        <EditSchoolModal
          key={editingSchool.id}
          schoolItem={editingSchool}
          isSuper={isSuper}
          profile={profile}
          onClose={() => setEditingSchool(null)}
        />
      )}
      <Panel title="Staff approvals & roles" className="full-span">
        {usersError && <p className="error">{usersError}</p>}
        {usersLoading && visibleUsers.length === 0 ? (
          <div className="loading-state-box">
            <Loader />
            <span>Loading staff accounts...</span>
          </div>
        ) : (
          <div className="user-list">
            {visibleUsers.map((item) => (
              <UserApprovalRow key={item.id} user={item} schools={schools} profile={profile} isSuper={isSuper} />
            ))}
          </div>
        )}
      </Panel>
      <SchoolAccessTokensPanel
        schools={schools}
        schoolId={scopeToSchool ? effectiveSchoolId : ""}
        schoolById={schoolById}
        profile={profile}
        isSuper={isSuper}
        whatsappSettings={whatsappSettings}
      />
      {isSuper && (
        <WhatsappSettingsPanel
          profile={profile}
          settings={whatsappSettings}
          externalError={whatsappSnapshotError}
        />
      )}
      <Panel title="Activity logs" className="full-span">
        <div className="panel-toolbar">
          <button className="primary" onClick={() => setShowActivityLogs(true)}>Open activity logs</button>
          <span>{logsLoading && activityLogs.length === 0 ? <span className="loading-inline"><Loader small /> Loading logs...</span> : `${activityLogs.length} records`}</span>
        </div>
        {activityLogsError && <p className="error">{activityLogsError}</p>}
      </Panel>
      {isSuper && (
        <SuperAdminBackupPanel
          schools={schools}
          schoolId={effectiveSchoolId}
          currentSchool={currentSchool}
          users={users}
          activityLogs={activityLogs}
          profile={profile}
          activeYear={activeYear}
          availableYears={availableYears}
        />
      )}
      {showActivityLogs && (
        <Modal title="Activity logs" onClose={() => setShowActivityLogs(false)}>
          {activityLogsError && <p className="error">{activityLogsError}</p>}
          <DataTable
            loading={logsLoading}
            loadingText="Loading activity logs..."
            columns={["Time", "User", "Action", "School", "IP", "Device", "Location"]}
            items={reversedLogs}
            getSortValue={(item, colIndex) => {
              if (colIndex === 0) return item.createdAt?.toMillis?.() || item.clientTime || "";
              if (colIndex === 1) return item.actorEmail || item.actorName || item.actorUid || "";
              if (colIndex === 2) return item.action || "";
              if (colIndex === 3) return schoolById.get(item.schoolId)?.name || item.schoolId || "";
              if (colIndex === 4) return item.ipAddress || "";
              if (colIndex === 5) return item.device?.platform || item.device?.userAgent || "";
              if (colIndex === 6) return item.location ? `${Number(item.location.latitude).toFixed(5)}, ${Number(item.location.longitude).toFixed(5)}` : "";
              return "";
            }}
            renderRow={(item) => [
              item.createdAt?.toDate?.().toLocaleString() || item.clientTime || "-",
              item.actorEmail || item.actorName || item.actorUid || "-",
              item.action || "-",
              schoolById.get(item.schoolId)?.name || item.schoolId || "-",
              item.ipAddress || "-",
              item.device?.platform || item.device?.userAgent || "-",
              item.location ? `${Number(item.location.latitude).toFixed(5)}, ${Number(item.location.longitude).toFixed(5)}` : "-",
            ]}
          />
        </Modal>
      )}
    </section>
  );
}

function UserApprovalRow({ user, schools, profile, isSuper }) {
  const [role, setRole] = useState(user.role || "staff");
  const [schoolId, setSchoolId] = useState(user.schoolId || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const roleOptions = isSuper ? superRoleOptions : schoolRoleOptions;
  const canSave = isSuper
    ? role && (role === "super_admin" || schoolId)
    : user.status === "token_verified" && schoolId === profile.schoolId && schoolRoleOptions.includes(role);
  const schoolName = schools.find((school) => school.id === user.schoolId)?.name;

  useEffect(() => {
    setRole(isSuper ? user.role || "staff" : "staff");
    setSchoolId(isSuper ? user.schoolId || "" : profile.schoolId || "");
  }, [isSuper, profile.schoolId, user.id, user.role, user.schoolId]);

  async function approveUser() {
    setError("");
    setBusy(true);
    try {
      await updateDoc(doc(db, "users", user.id), {
        status: "approved",
        schoolId: role === "super_admin" ? null : schoolId,
        role,
        tokenDeadlineAt: null,
        approvedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: user.status === "approved" ? "users.role_updated" : "users.approved",
        actor: profile,
        schoolId: role === "super_admin" ? null : schoolId,
        entity: "users",
        entityId: user.id,
        details: { targetEmail: user.email, role, previousRole: user.role || "", previousStatus: user.status || "" },
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="user-row">
      <div className="user-summary">
        <div className="user-title-row">
          <strong>{user.name || user.email}</strong>
          <span className={`status-pill status-${user.status || "unknown"}`}>{user.status || "unknown"}</span>
        </div>
        <span>{user.email}</span>
        <div className="user-meta">
          <span>{roleLabel(user.role || "staff")}</span>
          {user.tokenCode && <span>Token: {user.tokenCode}</span>}
          {(user.status === "approved" && schoolName) && <span>{schoolName}</span>}
        </div>
        {user.status === "pending_token" && <p className="row-note">Waiting for this user to enter a token.</p>}
        {error && <p className="error">{error}</p>}
      </div>
      <div className="approval-controls">
        <label>Role
          <select value={role} onChange={(e) => setRole(e.target.value)} disabled={!isSuper && user.status === "approved"}>
            {roleOptions.map((option) => <option key={option} value={option}>{roleLabel(option)}</option>)}
          </select>
        </label>
        {isSuper ? (
          <label>School
            <select value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
              <option value="">Assign school</option>
              {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
            </select>
          </label>
        ) : (
          <label>School
            <input value={schools.find((school) => school.id === profile.schoolId)?.name || "Assigned school"} disabled />
          </label>
        )}
        <button className="primary" onClick={approveUser} disabled={!canSave || busy || (!isSuper && user.status === "approved")}>
          {busy ? <Loader small /> : user.status === "approved" ? "Save user" : "Approve user"}
        </button>
      </div>
    </article>
  );
}

function Modal({ title, children, onClose }) {
  useEffect(() => {
    if (!onClose) return undefined;
    function onKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <section className="modal-panel" role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="action-button secondary-button compact-button" onClick={onClose}>
            <X size={15} /> Close
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

function Panel({ title, children, className = "", actions = null }) {
  return (
    <section className={`panel ${className}`.trim()}>
      <div className="panel-heading">
        <h2>{title}</h2>
        {actions && <div className="panel-heading-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

function DataTable({ columns, rows = [], items = null, getSortValue = null, renderRow = null, emptyText = "No records yet", loading = false, loadingText = "Loading records..." }) {
  const [pageSize, setPageSize] = useState("10");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState({ index: null, direction: "asc" });
  const isVirtualItems = Array.isArray(items) && typeof renderRow === "function";

  const sortedData = useMemo(() => {
    if (isVirtualItems) {
      if (sort.index === null) return items;
      return [...items].sort((a, b) => {
        const av = getSortValue ? getSortValue(a, sort.index) : "";
        const bv = getSortValue ? getSortValue(b, sort.index) : "";
        const result = typeof av === "number" && typeof bv === "number"
          ? av - bv
          : compareTableCells(av, bv);
        return sort.direction === "asc" ? result : -result;
      });
    }
    if (sort.index === null) return rows;
    return [...rows].sort((a, b) => {
      const result = compareTableCells(a[sort.index], b[sort.index]);
      return sort.direction === "asc" ? result : -result;
    });
  }, [getSortValue, isVirtualItems, items, rows, sort.direction, sort.index]);

  const totalRows = sortedData.length;
  const numericPageSize = pageSize === "all" ? totalRows || 1 : Number(pageSize);
  const totalPages = pageSize === "all" ? 1 : Math.max(Math.ceil(totalRows / numericPageSize), 1);
  const currentPage = Math.min(page, totalPages);
  const startIndex = pageSize === "all" ? 0 : (currentPage - 1) * numericPageSize;
  const visibleSlice = pageSize === "all" ? sortedData : sortedData.slice(startIndex, startIndex + numericPageSize);
  const visibleRows = isVirtualItems
    ? visibleSlice.map((item, idx) => renderRow(item, startIndex + idx))
    : visibleSlice;
  const shownStart = totalRows === 0 ? 0 : startIndex + 1;
  const shownEnd = pageSize === "all" ? totalRows : Math.min(startIndex + numericPageSize, totalRows);

  useEffect(() => {
    setPage(1);
  }, [pageSize, totalRows, sort.index, sort.direction]);

  useEffect(() => {
    setSort({ index: null, direction: "asc" });
  }, [columns.join("|")]);

  function toggleSort(index) {
    setSort((current) => {
      if (current.index !== index) return { index, direction: "asc" };
      return { index, direction: current.direction === "asc" ? "desc" : "asc" };
    });
  }

  return (
    <>
      <div className="datatable-toolbar">
        <label>Show
          <select value={pageSize} onChange={(event) => setPageSize(event.target.value)}>
            <option value="10">10</option>
            <option value="25">25</option>
            <option value="50">50</option>
            <option value="100">100</option>
            <option value="all">All</option>
          </select>
        </label>
        <span>Showing {shownStart}-{shownEnd} of {totalRows}</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>SN</th>{columns.map((column, index) => (
              <th key={column}>
                <button type="button" className="sort-header" onClick={() => toggleSort(index)}>
                  <span>{column}</span>
                  {sort.index === index ? (sort.direction === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />) : <ArrowUpDown size={14} />}
                </button>
              </th>
            ))}</tr>
          </thead>
          <tbody>
            {loading && totalRows === 0 ? (
              <tr>
                <td colSpan={columns.length + 1}>
                  <div className="loading-state-box">
                    <Loader />
                    <span>{loadingText}</span>
                  </div>
                </td>
              </tr>
            ) : totalRows === 0 ? (
              <tr><td colSpan={columns.length + 1} className="empty">{emptyText}</td></tr>
            ) : visibleRows.map((row, index) => (
              <tr key={isVirtualItems && visibleSlice[index]?.id ? visibleSlice[index].id : `${startIndex}-${index}`}>
                <td>{startIndex + index + 1}</td>
                {row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="datatable-footer">
        <button className="action-button secondary-button compact-button" onClick={() => setPage((value) => Math.max(value - 1, 1))} disabled={currentPage <= 1 || pageSize === "all"}>Previous</button>
        <span>Page {currentPage} of {totalPages}</span>
        <button className="action-button secondary-button compact-button" onClick={() => setPage((value) => Math.min(value + 1, totalPages))} disabled={currentPage >= totalPages || pageSize === "all"}>Next</button>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);
