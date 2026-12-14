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
  migration: "/users/manage/migration",
  backup: "/users/manage/backup",
  database: "/users/manage/database",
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
  "/users/manage/migration": "migration",
  "/users/manage/backup": "backup",
  "/users/manage/database": "database",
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
