import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Archive,
  ArrowRight,
  BadgeDollarSign,
  Banknote,
  BarChart3,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  ClipboardList,
  Clock,
  Database,
  Download,
  FileDown,
  FileSpreadsheet,
  KeyRound,
  Landmark,
  LogOut,
  Menu,
  MessageCircle,
  Plus,
  ReceiptText,
  RefreshCw,
  Route,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCheck,
  UserPlus,
  UserRound,
  UsersRound,
  UserX,
  X,
} from "lucide-react";
import {
  clearInstallCaches,
  db,
  doc,
  fetchGitUpdateStatus,
  fetchSchoolSummary,
  getInstallStatus,
  onSnapshot,
  serverTimestamp,
  subscribeActiveDbReads,
  subscribeActiveDbWrites,
  updateDoc,
} from "./services/dbClient";
import BrandMark from "./components/BrandMark";
import BackendConnectGate from "./components/BackendConnectGate";
import { GitUpdateModal } from "./components/GitUpdateManager";
import { FirstInstallWizard } from "./components/InstallWizard";
import { AuthLoadError, Loader, Modal, PageLoadingSkeleton, Splash } from "./components/UiPrimitives";
import {
  clearSessionEndedNotice,
  consumeManualSignOutFlag,
  getSavedLastRouteForUser,
  isPreAuthPath,
  parseRoute,
  pathForAdminTab,
  pathForPage,
  saveLastAuthenticatedRoute,
  useAppRouter,
} from "./router";
import {
  DEFAULT_SESSION_POLICY,
  canAccessModule,
  canAccessPayrollModule,
  clearLocalActiveModule,
  compareValues,
  copySchoolSetupBetweenYears,
  currentAcademicYear,
  currentYear,
  formatCountdown,
  getLocalActiveModule,
  getLocalSessionStartedAt,
  logoutUser,
  normalizeSessionPolicy,
  parseTimestampMs,
  prefetchSchoolWorkspace,
  recordActivity,
  roleLabel,
  safeImageUrl,
  setLocalActiveModule,
  todayDate,
  useAuthProfile,
  useCollection,
  yearOptions,
} from "./utils/appHelpers";
import "./styles.css";

const SuperAdminSyncAdvisor = lazy(() =>
  import("./pages/SuperAdminSyncAdvisor").then((m) => ({ default: m.SuperAdminSyncAdvisor })),
);
const ModuleChooser = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.ModuleChooser })),
);
const AuthScreen = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.AuthScreen })),
);
const TokenGate = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.TokenGate })),
);
const PendingApproval = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.PendingApproval })),
);
const Overview = lazy(() =>
  import("./pages/OverviewPage").then((m) => ({ default: m.Overview })),
);
const Students = lazy(() =>
  import("./pages/StudentsPage").then((m) => ({ default: m.Students })),
);
const RoutesManager = lazy(() =>
  import("./pages/RoutesPage").then((m) => ({ default: m.RoutesManager })),
);
const Payments = lazy(() =>
  import("./pages/PaymentsPage").then((m) => ({ default: m.Payments })),
);
const Payroll = lazy(() =>
  import("./pages/PayrollPage").then((m) => ({ default: m.Payroll })),
);
const Reports = lazy(() =>
  import("./pages/ReportsPage").then((m) => ({ default: m.Reports })),
);
const Downloads = lazy(() =>
  import("./pages/DownloadsPage").then((m) => ({ default: m.Downloads })),
);
const Setup = lazy(() =>
  import("./pages/SetupPage").then((m) => ({ default: m.Setup })),
);
const PageSetup = lazy(() =>
  import("./pages/PageSetupPage").then((m) => ({ default: m.PageSetup })),
);
const ProfilePage = lazy(() =>
  import("./pages/ProfileAndCleanupPages").then((m) => ({ default: m.ProfilePage })),
);
const DataCleanup = lazy(() =>
  import("./pages/ProfileAndCleanupPages").then((m) => ({ default: m.DataCleanup })),
);
const Admin = lazy(() =>
  import("./pages/AdminPage").then((m) => ({ default: m.Admin })),
);

function SectionLoadingFallback() {
  return <PageLoadingSkeleton />;
}

const SUPER_ONLY_ADMIN_TABS = new Set(["whatsapp", "bulksms", "session", "migration", "backup", "database"]);

function isRoutePermitted(parsedRoute, profile) {
  if (!parsedRoute || parsedRoute.section === "unknown") return false;
  if (!profile || profile.status !== "approved") return false;
  const isSuper = profile.role === "super_admin";
  if (parsedRoute.page === "cleanup") return isSuper;
  if (parsedRoute.page === "page_setup") return isSuper || profile.role === "school_admin";
  if (parsedRoute.page === "admin") {
    if (!isSuper && profile.role !== "school_admin") return false;
    if (SUPER_ONLY_ADMIN_TABS.has(parsedRoute.adminTab) && !isSuper) {
      return false;
    }
    return true;
  }
  if (parsedRoute.page?.startsWith("payroll_") || parsedRoute.module === "payroll") {
    return canAccessPayrollModule(profile);
  }
  return true;
}

function defaultApprovedPath(profile, preferredModule = "") {
  if (canAccessModule(preferredModule, profile)) {
    return preferredModule === "payroll" ? "/payroll/dashboard" : "/fees/overview";
  }
  return "/modules";
}

function App() {
  const { loading, user, profile, error: authProfileError } = useAuthProfile();
  const route = useAppRouter();
  const [activeModule, setActiveModule] = useState(() => getLocalActiveModule());
  const [installState, setInstallState] = useState({ loading: true, status: null });
  const [installNotice, setInstallNotice] = useState("");

  const [sessionPolicy, setSessionPolicy] = useState(() => ({ ...DEFAULT_SESSION_POLICY }));
  const [sessionWarningSeconds, setSessionWarningSeconds] = useState(0);
  const currentRoutePathRef = useRef("");
  const warningActiveRef = useRef(false);
  const sessionGuardRef = useRef({
    lastActivityAt: Date.now(),
    hiddenSinceAt: 0,
    lastTickAt: Date.now(),
    lastSeenSyncAt: 0,
    sessionStartedAt: Date.now(),
    triggered: false,
  });

  useEffect(() => {
    currentRoutePathRef.current = !isPreAuthPath(route.pathname) && route.section !== "unknown" ? route.fullPath : "";
    if (user && !warningActiveRef.current) {
      sessionGuardRef.current.lastActivityAt = Date.now();
    }
  }, [route.pathname, route.fullPath, route.section, user]);

  useEffect(() => {
    warningActiveRef.current = sessionWarningSeconds > 0;
  }, [sessionWarningSeconds]);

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

  const hasUser = Boolean(user);
  useEffect(() => {
    if (!hasUser) {
      setSessionPolicy({ ...DEFAULT_SESSION_POLICY });
      setSessionWarningSeconds(0);
      return undefined;
    }
    const policyRef = doc(db, "systemSettings", "sessionPolicy");
    return onSnapshot(
      policyRef,
      (snap) => {
        if (snap.exists()) {
          setSessionPolicy(normalizeSessionPolicy(snap.data()));
        } else {
          setSessionPolicy({ ...DEFAULT_SESSION_POLICY });
        }
      },
      () => {},
    );
  }, [hasUser]);

  useEffect(() => {
    if (!user) return undefined;
    const activeDocId = profile?.docId || profile?.uid || user.uid;
    const startedAt = parseTimestampMs(profile?.activeSessionStartedAt) || getLocalSessionStartedAt() || Date.now();
    const nowInit = Date.now();
    const guard = sessionGuardRef.current;
    guard.lastActivityAt = nowInit;
    guard.hiddenSinceAt = typeof document !== "undefined" && document.hidden ? nowInit : 0;
    guard.lastTickAt = nowInit;
    guard.sessionStartedAt = startedAt;
    guard.triggered = false;
    setSessionWarningSeconds(0);

    const idleLimitMs = Math.max(1, Number(sessionPolicy.idleTimeoutMinutes || 15)) * 60 * 1000;
    const rawCountdownMin =
      sessionPolicy.countdownMinutes !== undefined
        ? Number(sessionPolicy.countdownMinutes)
        : (sessionPolicy.warningSeconds ? Math.round(Number(sessionPolicy.warningSeconds) / 60) : 3);
    const countdownMs = Math.max(0, Number.isFinite(rawCountdownMin) ? rawCountdownMin : 3) * 60 * 1000;
    const totalIdleLogoutMs = idleLimitMs + countdownMs;
    const lockLimitMs =
      Number(sessionPolicy.lockTimeoutMinutes || 0) > 0
        ? Number(sessionPolicy.lockTimeoutMinutes) * 60 * 1000
        : 0;
    const sleepGraceMs = Math.max(10, Number(sessionPolicy.sleepLockGraceSeconds || 20)) * 1000;
    const maxSessionMs = Math.max(1, Number(sessionPolicy.maxSessionHours || 12)) * 3600 * 1000;
    const revokedBeforeMs = Number(sessionPolicy.sessionRevokedBeforeMs || 0);

    const triggerSessionTimeout = (reason) => {
      if (guard.triggered) return;
      guard.triggered = true;
      setSessionWarningSeconds(0);
      logoutUser(reason, activeDocId, {
        restoreLastPage: sessionPolicy.restoreLastPageOnTimeout !== false,
        returnPath: currentRoutePathRef.current,
      });
    };

    const evaluateSession = (now = Date.now()) => {
      if (guard.triggered) return true;

      if (profile?.role !== "super_admin" && revokedBeforeMs > startedAt + 2000) {
        triggerSessionTimeout("admin_revoked");
        return true;
      }

      if (startedAt > 0 && now - startedAt >= maxSessionMs) {
        triggerSessionTimeout("max_session_expired");
        return true;
      }

      const tickGapMs = now - guard.lastTickAt;
      guard.lastTickAt = now;
      if (sessionPolicy.logoutOnSleepDetect && tickGapMs > sleepGraceMs) {
        triggerSessionTimeout("pc_locked");
        return true;
      }

      if (lockLimitMs > 0 && guard.hiddenSinceAt > 0 && now - guard.hiddenSinceAt >= lockLimitMs) {
        triggerSessionTimeout("pc_locked");
        return true;
      }

      const idleElapsedMs = now - guard.lastActivityAt;
      if (idleElapsedMs >= totalIdleLogoutMs) {
        triggerSessionTimeout("idle_timeout");
        return true;
      }

      if (countdownMs > 0 && idleElapsedMs >= idleLimitMs) {
        const remSec = Math.max(1, Math.ceil((totalIdleLogoutMs - idleElapsedMs) / 1000));
        setSessionWarningSeconds((prev) => (prev === remSec ? prev : remSec));
      } else if (warningActiveRef.current) {
        setSessionWarningSeconds(0);
      }

      return false;
    };

    const handleUserActivity = () => {
      const now = Date.now();
      if (evaluateSession(now)) return;
      // Once idle expires and the countdown popup appears, wait for explicit confirmation via the modal button.
      if (warningActiveRef.current) {
        return;
      }
      guard.lastActivityAt = now;
      if (profile?.status === "approved" && now - guard.lastSeenSyncAt > 60 * 1000) {
        guard.lastSeenSyncAt = now;
        updateDoc(doc(db, "users", activeDocId), { lastSeenAt: serverTimestamp() }).catch(() => {});
      }
    };

    const handleVisibilityChange = () => {
      const now = Date.now();
      if (document.hidden) {
        if (!guard.hiddenSinceAt) {
          guard.hiddenSinceAt = now;
        }
      } else {
        if (!evaluateSession(now)) {
          guard.hiddenSinceAt = 0;
        }
      }
    };

    const handleWakeCheck = () => {
      const now = Date.now();
      if (!evaluateSession(now) && !document.hidden) {
        guard.hiddenSinceAt = 0;
      }
    };

    // Initial check immediately (catches admin revocation or already-expired max session)
    if (evaluateSession(nowInit)) return undefined;

    const activityEvents = ["mousemove", "mousedown", "click", "keydown", "input", "touchstart", "scroll", "focus"];
    activityEvents.forEach((eventName) => window.addEventListener(eventName, handleUserActivity, { passive: true }));
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pageshow", handleWakeCheck);
    document.addEventListener("resume", handleWakeCheck);

    const intervalId = setInterval(() => {
      evaluateSession(Date.now());
    }, 1000);

    return () => {
      clearInterval(intervalId);
      activityEvents.forEach((eventName) => window.removeEventListener(eventName, handleUserActivity));
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pageshow", handleWakeCheck);
      document.removeEventListener("resume", handleWakeCheck);
    };
  }, [
    user,
    profile?.docId,
    profile?.uid,
    profile?.role,
    profile?.status,
    profile?.activeSessionStartedAt,
    sessionPolicy,
  ]);

  useEffect(() => {
    if (!user && activeModule) {
      clearLocalActiveModule();
      setActiveModule("");
    }
  }, [activeModule, user]);

  // Synchronize browser URL path cleanly across auth stages, deep links, and modules
  useEffect(() => {
    if (loading || installState.loading || installState.status?.backendMissing || authProfileError) {
      return;
    }

    if (installState.status && !installState.status.installed && !user) {
      if (route.pathname !== "/setup") {
        route.navigate("/setup", { replace: true });
      }
      return;
    }

    if (!user) {
      const wasManualSignOut = consumeManualSignOutFlag();
      if (route.pathname === "/" || route.pathname === "/setup") {
        route.navigate("/login", { replace: true });
      } else if (!isPreAuthPath(route.pathname)) {
        const targetNext = !wasManualSignOut && route.section !== "unknown" ? route.fullPath : "";
        const loginUrl = targetNext ? `/login?next=${encodeURIComponent(targetNext)}` : "/login";
        route.navigate(loginUrl, { replace: true });
      }
      return;
    }

    if (profile?.status === "pending_token") {
      const target = `/verify-token${route.search || ""}`;
      if (route.pathname !== "/verify-token") {
        route.navigate(target, { replace: true });
      }
      return;
    }

    if (profile?.status === "token_verified" || !profile || profile.status !== "approved") {
      const target = `/pending-approval${route.search || ""}`;
      if (route.pathname !== "/pending-approval") {
        route.navigate(target, { replace: true });
      }
      return;
    }

    // Approved authenticated user
    const activeIdentity = {
      uid: profile.docId || profile.uid || user.uid,
      email: profile.email || user.email || "",
    };

    if (route.module === "payroll" && canAccessPayrollModule(profile) && activeModule !== "payroll") {
      setLocalActiveModule("payroll");
      setActiveModule("payroll");
    } else if (route.module === "fees" && activeModule !== "fees") {
      setLocalActiveModule("fees");
      setActiveModule("fees");
    }

    if (isPreAuthPath(route.pathname) || route.pathname === "/" || route.section === "unknown") {
      const savedLastPath = getSavedLastRouteForUser(activeIdentity);
      const candidateNext = route.nextPath || savedLastPath;
      if (candidateNext) {
        const nextParsed = parseRoute(
          candidateNext.split("?")[0],
          candidateNext.includes("?") ? `?${candidateNext.split("?")[1]}` : "",
        );
        if (isRoutePermitted(nextParsed, profile)) {
          if (nextParsed.module === "payroll" && canAccessPayrollModule(profile)) {
            setLocalActiveModule("payroll");
            setActiveModule("payroll");
          } else if (nextParsed.module === "fees") {
            setLocalActiveModule("fees");
            setActiveModule("fees");
          }
          clearSessionEndedNotice();
          route.navigate(candidateNext, { replace: true });
          return;
        }
      }
      clearSessionEndedNotice();
      route.navigate(defaultApprovedPath(profile, activeModule), { replace: true });
      return;
    }

    if (route.section !== "modules" && !isRoutePermitted(route, profile)) {
      if (route.page === "admin" && profile.role === "school_admin") {
        route.navigate("/users/manage", { replace: true });
      } else {
        route.navigate(defaultApprovedPath(profile, activeModule), { replace: true });
      }
      return;
    }

    clearSessionEndedNotice();
    saveLastAuthenticatedRoute(route.fullPath, activeIdentity);
  }, [
    loading,
    installState.loading,
    installState.status,
    authProfileError,
    user,
    profile,
    route,
    activeModule,
  ]);

  if (loading || installState.loading) {
    return <Splash label={user ? "Opening workspace..." : "Checking system status..."} />;
  }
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
          if (res?.keptExistingSuperAdmin) {
            setInstallNotice("Installation complete. Sign in with your existing Super Admin credentials.");
          } else {
            setInstallNotice("");
          }
          if (res?.installed) {
            const optimisticStatus = {
              ...(installState.status || {}),
              installed: true,
              provider: res.provider || installState.status?.provider || "none",
              googleClientId: res.googleClientId ?? installState.status?.googleClientId ?? "",
              firebaseConfig: res.firebaseConfig ?? installState.status?.firebaseConfig ?? null,
              schemaReady: true,
              hasUsers: true,
              backendMissing: false,
            };
            setInstallState({ loading: false, status: optimisticStatus });
            route.navigate("/login", { replace: true });
            getInstallStatus(true)
              .then((fresh) => {
                if (fresh && !fresh.backendMissing && fresh.installed) {
                  setInstallState({ loading: false, status: fresh });
                }
              })
              .catch(() => {});
            return;
          }
          const fresh = await getInstallStatus(true);
          setInstallState({ loading: false, status: fresh });
          route.navigate("/login", { replace: true });
        }}
      />
    );
  }
  if (!user) {
    return (
      <Suspense fallback={<Splash label="Loading sign in..." />}>
        <AuthScreen
          installStatus={installState.status}
          installNotice={installNotice}
          initialMode={route.section === "register" ? "signup" : "signin"}
          onModeChange={(nextMode) => {
            const targetPath = nextMode === "signup" ? "/register" : "/login";
            route.navigate(`${targetPath}${route.search || ""}`);
          }}
          onRefreshInstallStatus={async () => {
            clearInstallCaches();
            const fresh = await getInstallStatus(true);
            setInstallState({ loading: false, status: fresh });
            return fresh;
          }}
        />
      </Suspense>
    );
  }
  if (profile?.status === "pending_token") {
    return (
      <Suspense fallback={<Splash label="Opening token verification..." />}>
        <TokenGate user={user} profile={profile} />
      </Suspense>
    );
  }
  if (profile?.status === "token_verified") {
    return (
      <Suspense fallback={<Splash label="Checking account status..." />}>
        <PendingApproval profile={profile} tokenVerified />
      </Suspense>
    );
  }
  if (!profile || profile.status !== "approved") {
    return (
      <Suspense fallback={<Splash label="Checking account status..." />}>
        <PendingApproval profile={profile} />
      </Suspense>
    );
  }

  function chooseModule(moduleKey) {
    setLocalActiveModule(moduleKey);
    setActiveModule(moduleKey);
    route.navigate(moduleKey === "payroll" ? "/payroll/dashboard" : "/fees/overview");
  }

  function leaveModule() {
    clearLocalActiveModule();
    setActiveModule("");
    route.navigate("/modules");
  }

  const isApprovedSuperAdmin = profile?.role === "super_admin" && profile?.status === "approved";
  const effectiveModule =
    route.module === "payroll" && canAccessPayrollModule(profile)
      ? "payroll"
      : route.module === "fees"
        ? "fees"
        : canAccessModule(activeModule, profile)
          ? activeModule
          : "";
  const showModuleChooser = route.section === "modules" || (!route.page && !effectiveModule);

  return (
    <Suspense fallback={<Splash label="Opening dashboard..." />}>
      {isApprovedSuperAdmin && <SuperAdminSyncAdvisor profile={profile} />}
      {showModuleChooser ? (
        <ModuleChooser user={user} profile={profile} onChoose={chooseModule} />
      ) : (
        <Dashboard
          user={user}
          profile={profile}
          activeModule={effectiveModule || "fees"}
          route={route}
          onModuleBack={leaveModule}
        />
      )}
      {user && sessionWarningSeconds > 0 && (
        <Modal
          title="Muda wa kikao umeisha — Endelea au Uondoke"
          onClose={() => {
            const now = Date.now();
            sessionGuardRef.current.lastActivityAt = now;
            sessionGuardRef.current.lastTickAt = now;
            setSessionWarningSeconds(0);
          }}
        >
          <div className="form-stack">
            <div
              style={{
                display: "grid",
                placeItems: "center",
                padding: "16px 12px",
                borderRadius: 12,
                background: "var(--surface-soft)",
                border: "1px solid var(--primary-border)",
                gap: 6,
                textAlign: "center",
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "var(--muted)" }}>
                Muda uliobaki kabla ya kujilogout
              </span>
              <strong style={{ fontSize: 34, fontVariantNumeric: "tabular-nums", color: "var(--primary-strong)", lineHeight: 1.1 }}>
                {formatCountdown(sessionWarningSeconds * 1000)}
              </strong>
            </div>
            <p className="notice" style={{ marginBottom: 4 }}>
              Mfumo umekuwa kimya kwa dakika <strong>{sessionPolicy.idleTimeoutMinutes}</strong>.{" "}
              Usipobonyeza kuendelea ndani ya muda huu, mfumo utajifunga wenyewe.{" "}
              {sessionPolicy.restoreLastPageOnTimeout
                ? "Ukirudi kuingia tena utafunguliwa ukurasa uliokuwa unatumia."
                : ""}
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="action-button secondary-button"
                onClick={() => {
                  setSessionWarningSeconds(0);
                  logoutUser("manual", profile?.docId || profile?.uid || user.uid);
                }}
              >
                <LogOut size={16} /> Ondoka Sasa (Sign out)
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const now = Date.now();
                  sessionGuardRef.current.lastActivityAt = now;
                  sessionGuardRef.current.lastTickAt = now;
                  setSessionWarningSeconds(0);
                }}
              >
                <ShieldCheck size={16} /> Endelea Kutumia Mfumo
              </button>
            </div>
          </div>
        </Modal>
      )}
    </Suspense>
  );
}

function Dashboard({ user, profile, activeModule, route, onModuleBack }) {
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
  const [schoolSummary, setSchoolSummary] = useState({ schools: [], statsBySchool: {} });
  const [gitUpdateModalOpen, setGitUpdateModalOpen] = useState(false);
  const [gitUpdateStatus, setGitUpdateStatus] = useState(null);
  const [signingOut, setSigningOut] = useState(false);
  const [activeReads, setActiveReads] = useState(0);
  const [activeWrites, setActiveWrites] = useState(0);
  const [openNavDropdowns, setOpenNavDropdowns] = useState({
    school_users: true,
    data_system: false,
  });

  async function handleManualSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutUser("manual", profile.docId);
    } finally {
      setSigningOut(false);
    }
  }

  useEffect(() => subscribeActiveDbReads(setActiveReads), []);
  useEffect(() => subscribeActiveDbWrites(setActiveWrites), []);

  const isSuper = profile.role === "super_admin";
  const isApprovedSuper = isSuper && profile.status === "approved";
  const schoolFilter = isSuper ? selectedSchool : profile.schoolId;
  const schoolFilters = useMemo(() => (isSuper ? [] : [["__name__", "==", profile.schoolId]]), [isSuper, profile.schoolId]);
  const { items: rawSchools, loading: schoolsLoading, error: schoolsError } = useCollection(
    "schools",
    schoolFilters,
    "name",
    isSuper || Boolean(profile.schoolId),
  );

  // Fast server summary for Super Admin school discovery & record counts instead of loading every school's full tables
  const refreshSchoolSummary = useCallback(() => {
    if (!isSuper) return;
    fetchSchoolSummary()
      .then((res) => {
        if (res && Array.isArray(res.schools)) {
          setSchoolSummary({
            schools: res.schools,
            statsBySchool: res.statsBySchool || {},
          });
        }
      })
      .catch(() => {});
  }, [isSuper]);

  useEffect(() => {
    refreshSchoolSummary();
  }, [refreshSchoolSummary, rawSchools.length]);

  useEffect(() => {
    if (!isApprovedSuper) return;
    fetchGitUpdateStatus({ fetchRemote: false })
      .then((res) => {
        if (res && typeof res === "object") setGitUpdateStatus(res);
      })
      .catch(() => {});
  }, [isApprovedSuper]);

  const schools = useMemo(() => {
    if (!isSuper) return rawSchools;
    const byId = new Map(rawSchools.map((s) => [s.id, s]));
    (schoolSummary.schools || []).forEach((row) => {
      const sid = String(row?.id || "").trim();
      if (sid && !byId.has(sid)) {
        byId.set(sid, { id: sid, ...row });
      }
    });
    return Array.from(byId.values()).sort((a, b) => compareValues(a.name || a.id, b.name || b.id));
  }, [isSuper, rawSchools, schoolSummary.schools]);

  const schoolRecordCountById = useMemo(() => {
    const counts = new Map();
    if (!isSuper) return counts;
    Object.entries(schoolSummary.statsBySchool || {}).forEach(([sid, st]) => {
      const total = Number(st?.students || 0) + Number(st?.classes || 0) + Number(st?.payments || 0);
      if (sid) counts.set(sid, total);
    });
    return counts;
  }, [isSuper, schoolSummary.statsBySchool]);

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

  useEffect(() => {
    if (!schoolFilter) return;
    prefetchSchoolWorkspace(schoolFilter, profile.selectedYear || currentYear, isSuper);
  }, [schoolFilter, profile.selectedYear, isSuper]);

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
    const canManageSchoolUsers = isSuper || profile.role === "school_admin";
    const schoolUsersDropdown = canManageSchoolUsers
      ? {
          id: "school_users",
          label: "School & Users",
          icon: UserCheck,
          children: [
            { key: "admin:users", page: "admin", adminTab: "users", label: "Users & Roles", icon: UsersRound },
            { key: "admin:approvals", page: "admin", adminTab: "approvals", label: "Staff Approvals", icon: UserCheck },
            { key: "admin:register", page: "admin", adminTab: "register", label: "Register & Invite", icon: UserPlus },
            { key: "admin:tokens", page: "admin", adminTab: "tokens", label: "Access Tokens", icon: KeyRound },
            { key: "admin:schools", page: "admin", adminTab: "schools", label: "Schools", icon: Building2 },
            { key: "admin:logs", page: "admin", adminTab: "logs", label: "Activity Logs", icon: ClipboardList },
            ...(isSuper
              ? [
                  { key: "admin:whatsapp", page: "admin", adminTab: "whatsapp", label: "WhatsApp Setup", icon: MessageCircle },
                  { key: "admin:bulksms", page: "admin", adminTab: "bulksms", label: "Bulk SMS (Wadaiwa)", icon: Send },
                ]
              : []),
          ],
        }
      : null;

    const dataSystemDropdown = isSuper
      ? {
          id: "data_system",
          label: "Data & System",
          icon: Database,
          children: [
            { key: "admin:session", page: "admin", adminTab: "session", label: "Session Limits", icon: Clock },
            { key: "admin:migration", page: "admin", adminTab: "migration", label: "Excel & SQL Migration", icon: FileSpreadsheet },
            { key: "admin:backup", page: "admin", adminTab: "backup", label: "Backup & Restore", icon: Archive },
            { key: "admin:database", page: "admin", adminTab: "database", label: "Database & Updates", icon: Database },
            { key: "cleanup", page: "cleanup", label: "Data Cleanup", icon: Trash2 },
          ],
        }
      : null;

    if (activeModule === "payroll") {
      const adminItems = [
        ...(schoolUsersDropdown ? [schoolUsersDropdown] : []),
        ...(dataSystemDropdown ? [dataSystemDropdown] : []),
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
          ...(canManageSchoolUsers ? [["page_setup", "Page Setup", SlidersHorizontal]] : []),
          ...(schoolUsersDropdown ? [schoolUsersDropdown] : []),
          ...(dataSystemDropdown ? [dataSystemDropdown] : []),
        ],
      },
    ];
  }, [activeModule, isSuper, profile.role]);

  const pages = useMemo(
    () => [
      ...navGroups.flatMap((group) =>
        group.items.flatMap((entry) =>
          Array.isArray(entry)
            ? [entry]
            : (entry?.children || []).map((child) => [child.page, child.label, child.icon, child.adminTab || ""]),
        ),
      ),
      ["profile", "Profile & Security", UserRound],
    ],
    [navGroups],
  );

  const page = useMemo(() => {
    const requested = route.page || (activeModule === "payroll" ? "payroll_dashboard" : "overview");
    if (pages.some(([key]) => key === requested)) return requested;
    return pages[0]?.[0] || "overview";
  }, [route.page, activeModule, pages]);

  const activeAdminTab = useMemo(() => {
    if (page !== "admin") return "";
    const tab = route.adminTab || "users";
    return tab === "overview" ? "users" : tab;
  }, [page, route.adminTab]);

  useEffect(() => {
    navGroups.forEach((group) => {
      group.items.forEach((entry) => {
        if (!entry || Array.isArray(entry) || !entry.children) return;
        const hasActiveChild = entry.children.some((child) =>
          child.page === "admin"
            ? page === "admin" && activeAdminTab === child.adminTab
            : page === child.page,
        );
        if (hasActiveChild) {
          setOpenNavDropdowns((prev) => (prev[entry.id] ? prev : { ...prev, [entry.id]: true }));
        }
      });
    });
  }, [navGroups, page, activeAdminTab]);

  const toggleNavDropdown = useCallback((dropdownId) => {
    setOpenNavDropdowns((prev) => ({ ...prev, [dropdownId]: !prev[dropdownId] }));
  }, []);

  const navigateToPage = useCallback(
    (key, adminTab = "users") => {
      route.navigate(pathForPage(key, adminTab));
      setMobileNavOpen(false);
    },
    [route],
  );

  const currentPageLabel = useMemo(() => {
    if (page === "admin") {
      const adminMatch = pages.find(([key, , , tab]) => key === "admin" && tab === activeAdminTab);
      if (adminMatch) return adminMatch[1];
    }
    return pages.find(([key]) => key === page)?.[1] || moduleLabel;
  }, [page, activeAdminTab, pages, moduleLabel]);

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
              {group.items.map((entry) => {
                if (Array.isArray(entry)) {
                  const [key, label, Icon] = entry;
                  return (
                    <button
                      type="button"
                      key={key}
                      className={page === key ? "active" : ""}
                      onClick={() => navigateToPage(key)}
                    >
                      <Icon size={17} /> <span>{label}</span>
                    </button>
                  );
                }

                const DropdownIcon = entry.icon;
                const isExpanded = Boolean(openNavDropdowns[entry.id]);
                const hasActiveChild = entry.children.some((child) =>
                  child.page === "admin"
                    ? page === "admin" && activeAdminTab === child.adminTab
                    : page === child.page,
                );

                return (
                  <div className={`nav-dropdown ${isExpanded ? "is-open" : ""}`} key={entry.id}>
                    <button
                      type="button"
                      className={`nav-dropdown-trigger ${hasActiveChild ? "has-active" : ""}`}
                      aria-expanded={isExpanded}
                      onClick={() => toggleNavDropdown(entry.id)}
                    >
                      <DropdownIcon size={17} />
                      <span>{entry.label}</span>
                      <ChevronDown size={15} className="nav-dropdown-chevron" />
                    </button>
                    {isExpanded && (
                      <div className="nav-dropdown-menu">
                        {entry.children.map((child) => {
                          const ChildIcon = child.icon;
                          const isChildActive = child.page === "admin"
                            ? page === "admin" && activeAdminTab === child.adminTab
                            : page === child.page;
                          return (
                            <button
                              type="button"
                              key={child.key}
                              className={`nav-subitem ${isChildActive ? "active" : ""}`}
                              onClick={() => navigateToPage(child.page, child.adminTab)}
                            >
                              <ChildIcon size={15} />
                              <span>{child.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button
            type="button"
            className={`sidebar-account-btn ${page === "profile" ? "active" : ""}`}
            onClick={() => navigateToPage("profile")}
          >
            <UserRound size={18} />
            <div>
              <strong>{profile.name || profile.username || "Account Profile"}</strong>
              <small>{user.email}</small>
            </div>
          </button>
          <button type="button" className="sidebar-signout-btn" disabled={signingOut} onClick={handleManualSignOut}>
            {signingOut ? <Loader small /> : <LogOut size={16} />}
            {signingOut ? "Signing out..." : "Sign out"}
          </button>
        </div>
      </aside>

      <main className="content">
        {activeReads > 0 && (
          <div className="top-revalidating-track" role="status" aria-live="polite" aria-label="Refreshing records">
            <div className="top-revalidating-bar" />
          </div>
        )}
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
              {isApprovedSuper && (
                <button
                  type="button"
                  className={gitUpdateStatus?.hasUpdates ? "primary compact-button" : "year-add-button"}
                  onClick={() => setGitUpdateModalOpen(true)}
                  title="Check Git updates and pull new updates into the system"
                >
                  {gitUpdateStatus?.hasUpdates ? <Download size={15} /> : <RefreshCw size={15} />}
                  {gitUpdateStatus?.hasUpdates ? `Update (${gitUpdateStatus.behindCount})` : "Update"}
                </button>
              )}
            </div>
            <button className={`icon-button ${page === "profile" ? "active" : ""}`} onClick={() => navigateToPage("profile")} title="Profile & Security">
              <UserRound size={18} />
            </button>
            <button className="icon-button" disabled={signingOut} onClick={handleManualSignOut} title="Sign out">
              {signingOut ? <Loader small /> : <LogOut size={18} />}
            </button>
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

        <Suspense fallback={<SectionLoadingFallback />}>
          {page === "overview" && <Overview schoolId={schoolFilter} year={selectedYear} currentSchool={currentSchool} />}
          {page === "students" && <Students schoolId={schoolFilter} year={selectedYear} profile={profile} currentSchool={currentSchool} />}
          {page === "inactive_students" && <Students schoolId={schoolFilter} year={selectedYear} profile={profile} currentSchool={currentSchool} inactiveOnly />}
          {page === "routes" && <RoutesManager schoolId={schoolFilter} year={selectedYear} profile={profile} currentSchool={currentSchool} />}
          {page === "payments" && <Payments schoolId={schoolFilter} year={selectedYear} profile={profile} dateFilter={paymentDateFilter} onDateFilterChange={setPaymentDateFilter} />}
          {page.startsWith("payroll_") && canAccessPayrollModule(profile) && (
            <Payroll
              view={page}
              schoolId={schoolFilter}
              year={selectedYear}
              profile={profile}
              currentSchool={currentSchool}
              availableYears={availableYears}
              schools={schools}
              onNavigate={(nextView) => navigateToPage(nextView)}
            />
          )}
          {page === "reports" && <Reports schoolId={schoolFilter} year={selectedYear} profile={profile} availableYears={availableYears} currentSchool={currentSchool} />}
          {page === "downloads" && <Downloads schoolId={schoolFilter} year={selectedYear} currentSchool={currentSchool} profile={profile} isSuper={isSuper} />}
          {page === "setup" && <Setup schoolId={schoolFilter} year={selectedYear} profile={profile} isSuper={isSuper} availableYears={availableYears} schools={schools} currentSchool={currentSchool} />}
          {page === "page_setup" && (isSuper || profile.role === "school_admin") && <PageSetup schoolId={schoolFilter} year={selectedYear} currentSchool={currentSchool} profile={profile} />}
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
              adminTab={activeAdminTab || "users"}
              onNavigateTab={(tabKey) => route.navigate(pathForAdminTab(tabKey))}
            />
          )}
        </Suspense>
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
      {isApprovedSuper && (
        <GitUpdateModal
          isOpen={gitUpdateModalOpen}
          onClose={() => setGitUpdateModalOpen(false)}
          profile={profile}
          initialStatus={gitUpdateStatus}
          onStatusChange={setGitUpdateStatus}
        />
      )}
      {activeWrites > 0 && (
        <div className="global-action-loader" role="status" aria-live="polite" aria-label="Saving changes">
          <Loader />
          <span>Processing &amp; saving...</span>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
