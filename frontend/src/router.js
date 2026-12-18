import { useCallback, useEffect, useMemo, useState } from "react";

export const PAGE_TO_PATH = {
  overview: "/fees/overview",
  students: "/fees/students",
  inactive_students: "/fees/students/inactive",
  routes: "/fees/routes",
  payments: "/fees/payments",
  reports: "/fees/reports",
  downloads: "/fees/downloads",
  setup: "/fees/setup",
  page_setup: "/fees/page-setup",
  cleanup: "/fees/cleanup",
  payroll_dashboard: "/payroll/dashboard",
  payroll_employees: "/payroll/employees",
  payroll_records: "/payroll/records",
  payroll_slips: "/payroll/slips",
  payroll_setup: "/payroll/setup",
  payroll_contributions: "/payroll/contributions",
  payroll_loans: "/payroll/loans",
  payroll_banks: "/payroll/banks",
  payroll_print_setup: "/payroll/print-setup",
  payroll_downloads: "/payroll/downloads",
  admin: "/users/manage",
  profile: "/profile",
};

export const ADMIN_TAB_TO_PATH = {
  users: "/users/manage",
  overview: "/users/manage",
  register: "/users/manage/register",
  approvals: "/users/manage/approvals",
  tokens: "/users/manage/tokens",
  schools: "/users/manage/schools",
  logs: "/users/manage/logs",
  whatsapp: "/users/manage/whatsapp",
  bulksms: "/users/manage/bulksms",
  migration: "/users/manage/migration",
  backup: "/users/manage/backup",
  database: "/users/manage/database",
  session: "/users/manage/session",
};

const PATH_TO_PAGE = Object.fromEntries(
  Object.entries(PAGE_TO_PATH).map(([pageKey, routePath]) => [routePath, pageKey]),
);

const PATH_TO_ADMIN_TAB = {
  "/users/manage": "users",
  "/users/manage/register": "register",
  "/users/manage/approvals": "approvals",
  "/users/manage/tokens": "tokens",
  "/users/manage/schools": "schools",
  "/users/manage/logs": "logs",
  "/users/manage/whatsapp": "whatsapp",
  "/users/manage/bulksms": "bulksms",
  "/users/manage/migration": "migration",
  "/users/manage/backup": "backup",
  "/users/manage/database": "database",
  "/users/manage/session": "session",
};

const PRE_AUTH_PATHS = new Set([
  "/login",
  "/register",
  "/setup",
  "/verify-token",
  "/pending-approval",
]);

export function normalizePathname(rawPath = "/") {
  let clean = String(rawPath || "/").trim();
  if (!clean.startsWith("/")) clean = `/${clean}`;
  clean = clean.replace(/\/{2,}/g, "/");
  if (clean.length > 1 && clean.endsWith("/")) {
    clean = clean.slice(0, -1);
  }
  return clean || "/";
}

export function sanitizeNextPath(rawNext = "") {
  const val = String(rawNext || "").trim();
  if (!val || !val.startsWith("/") || val.startsWith("//") || val.includes("\\")) {
    return "";
  }
  try {
    const parsed = new URL(val, "https://app.local");
    const norm = normalizePathname(parsed.pathname);
    if (PRE_AUTH_PATHS.has(norm) || norm === "/") return "";
    return `${norm}${parsed.search || ""}`;
  } catch {
    return "";
  }
}

export function isPreAuthPath(pathname) {
  return PRE_AUTH_PATHS.has(normalizePathname(pathname));
}

export function pathForPage(pageKey, adminTab = "overview") {
  if (pageKey === "admin") {
    return ADMIN_TAB_TO_PATH[adminTab] || "/users/manage";
  }
  return PAGE_TO_PATH[pageKey] || "/fees/overview";
}

export function pathForAdminTab(tabKey = "overview") {
  return ADMIN_TAB_TO_PATH[tabKey] || "/users/manage";
}

export function parseRoute(rawPathname = "/", rawSearch = "") {
  const pathname = normalizePathname(rawPathname);
  const search = String(rawSearch || "");
  const params = new URLSearchParams(search);
  const nextPath = sanitizeNextPath(params.get("next") || "");

  if (pathname === "/") {
    return { pathname, search, nextPath, section: "root", page: "", adminTab: "overview", module: "" };
  }
  if (pathname === "/setup") {
    return { pathname, search, nextPath, section: "setup", page: "", adminTab: "overview", module: "" };
  }
  if (pathname === "/login") {
    return { pathname, search, nextPath, section: "login", page: "", adminTab: "overview", module: "" };
  }
  if (pathname === "/register") {
    return { pathname, search, nextPath, section: "register", page: "", adminTab: "overview", module: "" };
  }
  if (pathname === "/verify-token") {
    return { pathname, search, nextPath, section: "verify_token", page: "", adminTab: "overview", module: "" };
  }
  if (pathname === "/pending-approval") {
    return { pathname, search, nextPath, section: "pending_approval", page: "", adminTab: "overview", module: "" };
  }
  if (pathname === "/modules") {
    return { pathname, search, nextPath, section: "modules", page: "", adminTab: "overview", module: "" };
  }
  if (pathname === "/profile") {
    return { pathname, search, nextPath, section: "profile", page: "profile", adminTab: "overview", module: "" };
  }
  if (pathname === "/fees") {
    return { pathname, search, nextPath, section: "fees", page: "overview", adminTab: "overview", module: "fees" };
  }
  if (pathname === "/payroll") {
    return { pathname, search, nextPath, section: "payroll", page: "payroll_dashboard", adminTab: "overview", module: "payroll" };
  }
  if (pathname === "/fees/admin" || pathname === "/payroll/admin") {
    return {
      pathname,
      search,
      nextPath,
      section: "users_manage",
      page: "admin",
      adminTab: "overview",
      module: pathname.startsWith("/payroll") ? "payroll" : "fees",
    };
  }
  if (PATH_TO_ADMIN_TAB[pathname]) {
    return {
      pathname,
      search,
      nextPath,
      section: "users_manage",
      page: "admin",
      adminTab: PATH_TO_ADMIN_TAB[pathname],
      module: "",
    };
  }
  if (PATH_TO_PAGE[pathname]) {
    const page = PATH_TO_PAGE[pathname];
    const isPayroll = page.startsWith("payroll_");
    return {
      pathname,
      search,
      nextPath,
      section: isPayroll ? "payroll" : "fees",
      page,
      adminTab: "overview",
      module: isPayroll ? "payroll" : "fees",
    };
  }

  return { pathname, search, nextPath, section: "unknown", page: "", adminTab: "overview", module: "" };
}

const NAVIGATE_EVENT = "sfm-route-change";

export function navigate(to, { replace = false } = {}) {
  if (typeof window === "undefined") return;
  const raw = String(to || "/").trim() || "/";
  const parsed = new URL(raw, window.location.origin);
  const nextUrl = `${normalizePathname(parsed.pathname)}${parsed.search || ""}`;
  const currentUrl = `${normalizePathname(window.location.pathname)}${window.location.search || ""}`;
  if (nextUrl === currentUrl) return;
  if (replace) {
    window.history.replaceState(null, "", nextUrl);
  } else {
    window.history.pushState(null, "", nextUrl);
  }
  window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT));
}

export function useAppRouter() {
  const [locationState, setLocationState] = useState(() => ({
    pathname: typeof window !== "undefined" ? normalizePathname(window.location.pathname) : "/",
    search: typeof window !== "undefined" ? String(window.location.search || "") : "",
  }));

  useEffect(() => {
    const sync = () => {
      setLocationState({
        pathname: normalizePathname(window.location.pathname),
        search: String(window.location.search || ""),
      });
    };
    window.addEventListener("popstate", sync);
    window.addEventListener(NAVIGATE_EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(NAVIGATE_EVENT, sync);
    };
  }, []);

  const route = useMemo(
    () => parseRoute(locationState.pathname, locationState.search),
    [locationState.pathname, locationState.search],
  );

  const go = useCallback((to, options) => navigate(to, options), []);

  return {
    ...route,
    fullPath: `${route.pathname}${route.search}`,
    navigate: go,
  };
}

const LAST_ROUTE_STORAGE_KEY = "sfm_last_route_v1";
const SESSION_ENDED_NOTICE_KEY = "sfm_session_ended_notice_v1";
const LAST_ROUTE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
let manualSignOutInProgress = false;

export function saveLastAuthenticatedRoute(rawFullPath, identity = {}) {
  if (manualSignOutInProgress) return;
  if (typeof window === "undefined" || !window.localStorage) return;
  const clean = sanitizeNextPath(rawFullPath);
  if (!clean) return;
  const parsed = parseRoute(clean.split("?")[0], clean.includes("?") ? `?${clean.split("?")[1]}` : "");
  if (parsed.section === "unknown" || isPreAuthPath(parsed.pathname) || parsed.pathname === "/") {
    return;
  }
  try {
    const prevRaw = window.localStorage.getItem(LAST_ROUTE_STORAGE_KEY);
    const prev = prevRaw ? JSON.parse(prevRaw) : null;
    const uid = String(identity.uid || prev?.uid || "").trim();
    const email = String(identity.email || prev?.email || "").trim().toLowerCase();
    if (!uid && !email) return;
    window.localStorage.setItem(
      LAST_ROUTE_STORAGE_KEY,
      JSON.stringify({
        path: clean,
        uid,
        email,
        endedBySession: Boolean(identity.endedBySession),
        reason: String(identity.reason || "active"),
        updatedAt: Date.now(),
      }),
    );
  } catch {
    // ignore storage errors
  }
}

export function markLastRouteEndedBySession(reason = "session_ended", fallbackPath = "") {
  if (typeof window === "undefined" || !window.localStorage) return;
  manualSignOutInProgress = false;
  try {
    const raw = window.localStorage.getItem(LAST_ROUTE_STORAGE_KEY);
    let record = raw ? JSON.parse(raw) : null;
    const candidatePath = sanitizeNextPath(
      fallbackPath || `${window.location.pathname || "/"}${window.location.search || ""}`,
    );
    if (candidatePath) {
      record = {
        ...(record || {}),
        path: candidatePath,
      };
    }
    if (record?.path && (record?.uid || record?.email)) {
      window.localStorage.setItem(
        LAST_ROUTE_STORAGE_KEY,
        JSON.stringify({
          ...record,
          endedBySession: true,
          reason: String(reason || "session_ended"),
          updatedAt: Date.now(),
        }),
      );
    }
    window.localStorage.setItem(
      SESSION_ENDED_NOTICE_KEY,
      JSON.stringify({ reason: String(reason || "session_ended"), at: Date.now() }),
    );
  } catch {
    // ignore storage errors
  }
}

export function clearLastAuthenticatedRoute() {
  manualSignOutInProgress = true;
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.removeItem(LAST_ROUTE_STORAGE_KEY);
    window.localStorage.removeItem(SESSION_ENDED_NOTICE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function resetManualSignOutLock() {
  manualSignOutInProgress = false;
}

export function consumeManualSignOutFlag() {
  const wasManual = manualSignOutInProgress;
  manualSignOutInProgress = false;
  return wasManual;
}

export function getSavedLastRouteForUser(identity = {}) {
  if (typeof window === "undefined" || !window.localStorage) return "";
  try {
    const raw = window.localStorage.getItem(LAST_ROUTE_STORAGE_KEY);
    if (!raw) return "";
    const record = JSON.parse(raw);
    if (!record || !record.path) return "";
    if (Date.now() - Number(record.updatedAt || 0) > LAST_ROUTE_MAX_AGE_MS) {
      window.localStorage.removeItem(LAST_ROUTE_STORAGE_KEY);
      return "";
    }
    const uid = String(identity.uid || "").trim();
    const email = String(identity.email || "").trim().toLowerCase();
    const uidMatches = Boolean(uid && record.uid && uid === String(record.uid).trim());
    const emailMatches = Boolean(email && record.email && email === String(record.email).trim().toLowerCase());
    if (!uidMatches && !emailMatches) return "";
    return sanitizeNextPath(record.path);
  } catch {
    return "";
  }
}

export function readSessionEndedNotice() {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(SESSION_ENDED_NOTICE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - Number(parsed.at || 0) > 24 * 60 * 60 * 1000) {
      window.localStorage.removeItem(SESSION_ENDED_NOTICE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearSessionEndedNotice() {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.removeItem(SESSION_ENDED_NOTICE_KEY);
  } catch {
    // ignore storage errors
  }
}
