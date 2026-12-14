import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
} from "lucide-react";
import BrandMark from "./BrandMark";
import { GoogleAuthProvider, signInWithCredential, signInWithPopup } from "firebase/auth";
import { applyCustomFirebaseConfig, auth, parseFirebaseConfigSnippet } from "../services/firebase";
import {
  completeSystemInstall,
  doc,
  getConfiguredBackendUrl,
  getDoc,
  serverTimestamp,
  setDoc,
  testBackendConnection,
  testInstallConnection,
  verifyGoogleInstallToken,
  writeBatch,
} from "../services/dbClient";
import { inspectBackupFile, restoreBackupBundle } from "../services/backup";

const DB_PROVIDERS = [
  {
    id: "sqlite",
    name: "SQLite (Default)",
    badge: "Default Local DB + Backup",
    desc: "Fast built-in SQLite database + failover backup (pair with Cloud Firestore Sync below).",
    defaultPort: "",
    defaultSsl: false,
    uriPlaceholder: "data/school-fees.sqlite",
  },
  {
    id: "firebase",
    name: "Firebase",
    badge: "Cloud Firestore",
    desc: "Use your Google Firebase Firestore project as the primary cloud database + SQLite backup.",
    defaultPort: "",
    defaultSsl: true,
    uriPlaceholder: "",
  },
  {
    id: "neon",
    name: "Neon",
    badge: "Serverless PostgreSQL",
    desc: "Auto-scaling cloud Postgres with SSL and pooled connections.",
    defaultPort: "5432",
    defaultSsl: true,
    uriPlaceholder: "postgresql://neondb_owner:password@ep-xxx-pooler.aws.neon.tech/neondb?sslmode=require",
  },
  {
    id: "supabase",
    name: "Supabase",
    badge: "Managed PostgreSQL",
    desc: "Supabase Postgres database via Session or Transaction Pooler.",
    defaultPort: "6543",
    defaultSsl: true,
    uriPlaceholder: "postgresql://postgres.[ref]:password@aws-0-region.pooler.supabase.com:6543/postgres",
  },
  {
    id: "postgres",
    name: "PostgreSQL",
    badge: "Standard Postgres",
    desc: "Self-hosted, VPS, RDS, or local PostgreSQL server.",
    defaultPort: "5432",
    defaultSsl: false,
    uriPlaceholder: "postgresql://postgres:password@db.example.com:5432/school_fees",
  },
  {
    id: "mysql",
    name: "MySQL",
    badge: "MySQL 8+ / MariaDB",
    desc: "cPanel, VPS, Cloud SQL, or local MySQL / MariaDB server.",
    defaultPort: "3306",
    defaultSsl: false,
    uriPlaceholder: "mysql://root:password@db.example.com:3306/school_fees",
  },
];

const DB_INSTRUCTIONS_EN = {
  neon: {
    title: "Where to get each field — Neon PostgreSQL",
    steps: [
      "Sign in to console.neon.tech and open your Project (or create a new project).",
      "On Project Overview, click Connect (or Connection Details).",
      "Turn Pooled connection ON so the hostname includes -pooler (for reliable server pooling).",
      "Connection URI: Copy the full postgresql://... string shown under Connection string (or copy Host, Database name, Username, and Password into the Host & Credentials tab).",
      "Keep Require SSL enabled — Neon requires TLS encryption.",
    ],
    note: "Do not paste a Neon Auth JWKS URL (.well-known/jwks.json). Always use the postgresql:// connection string or individual database credentials.",
  },
  supabase: {
    title: "Where to get each field — Supabase PostgreSQL",
    steps: [
      "Open app.supabase.com -> select your project -> click Connect (top bar) or Project Settings -> Database.",
      "Under Connection String (URI), select Session Pooler (port 5432) or Transaction Pooler (port 6543) for full IPv4 server compatibility.",
      "Replace [YOUR-PASSWORD] with your Supabase database password (reset it under Project Settings -> Database -> Database password if forgotten).",
      "Project URL & Anon Key (optional): Open Project Settings -> Data API (or API) -> copy Project URL (https://xxx.supabase.co) and anon public key.",
      "Keep Require SSL enabled.",
    ],
    note: "Always use the Pooler URI (pooler.supabase.com) instead of the direct db.*.supabase.co host so Node.js connects reliably across all cloud servers.",
  },
  postgres: {
    title: "Where to get each field — PostgreSQL",
    steps: [
      "Connection URI: Formatted as postgresql://USERNAME:PASSWORD@HOST:PORT/DATABASE (or enter each field separately under Host & Credentials).",
      "Host & Port: Your database server IP/domain and TCP port (standard PostgreSQL port is 5432).",
      "Database Name: An existing empty PostgreSQL 14+ database created in pgAdmin, psql, or your hosting panel.",
      "Username & Password: A PostgreSQL role granted CREATE, SELECT, INSERT, UPDATE, and DELETE on the public schema.",
      "SSL Toggle: Enable for cloud Postgres (AWS RDS, DigitalOcean, Azure, Render, Railway); disable only for local/private network Postgres without TLS.",
    ],
    note: "Ensure pg_hba.conf and server firewall rules permit TCP access from this application server IP.",
  },
  mysql: {
    title: "Where to get each field — MySQL / MariaDB",
    steps: [
      "Connection URI: Formatted as mysql://USERNAME:PASSWORD@HOST:PORT/DATABASE (or switch to Host & Credentials).",
      "Host & Port: Your MySQL host domain/IP and port (default 3306; check your cPanel/VPS/Cloud SQL instance details).",
      "Database Name: Create an empty MySQL 8.0+ or MariaDB 10.4+ database (recommended charset utf8mb4_unicode_ci) in cPanel -> MySQL Databases or phpMyAdmin.",
      "Username & Password: Your MySQL user assigned ALL PRIVILEGES on that database.",
      "SSL Toggle: Enable if your managed MySQL provider requires TLS (Aiven, AWS RDS, Azure, Cloud SQL).",
    ],
    note: "The installer verifies CREATE TEMPORARY TABLE and SELECT permissions during Test Connection before creating all 19 InnoDB tables.",
  },
  sqlite: {
    title: "Where data is stored — Local SQLite (backend/server.js)",
    steps: [
      "SQLite runs inside the standalone backend/server.js Node server with zero external database host, port, or password required.",
      "File Path: Keep the default data/school-fees.sqlite (stored inside backend/data/) or enter a custom writable path on your server.",
      "Clicking Test Database Connection checks write access and prepares the SQLite file automatically.",
      "Completing installation initializes all 19 tables and locks your initial Super Admin inside that SQLite file.",
      "Use Admin -> Backup Data (ZIP) regularly so you can restore or migrate cleanly to MySQL, PostgreSQL, Neon, Supabase, or Firebase anytime.",
    ],
    note: "Recommended for fast localhost testing, self-hosted VPS, or offline-friendly school server deployments.",
  },
  firebase: {
    title: "Where to get each field — Firebase Firestore",
    steps: [
      "Open console.firebase.google.com and open your project (or create a new Firebase project).",
      "Click the gear icon -> Project Settings -> General -> scroll down to 'Your apps'. If no Web app exists, click Add app -> Web (</>).",
      "From the firebaseConfig snippet shown there, copy every required field: apiKey, authDomain, projectId, storageBucket, messagingSenderId, and appId.",
      "Go to Build -> Firestore Database -> Create database (choose Production mode -> select region).",
      "Go to Build -> Authentication -> Sign-in method -> enable Google and Email/Password providers, then add this server's domain under Authentication -> Settings -> Authorized domains.",
    ],
    note: "Before testing, make sure Firestore Database is created and this server's hostname is added to Firebase Authorized domains so Google Sign-In works.",
  },
};

function FieldHint({ children }) {
  return (
    <small style={{ display: "block", marginTop: 4, color: "var(--muted)", fontWeight: 400, fontSize: "0.78rem", lineHeight: 1.35 }}>
      {children}
    </small>
  );
}

function CopySnippet({ label, value }) {
  const [copied, setCopied] = useState(false);

  async function copyValue() {
    if (!value || !navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be restricted by browser policy.
    }
  }

  return (
    <div>
      {label && <small style={{ display: "block", marginBottom: 4, color: "var(--muted)", fontWeight: 600 }}>{label}</small>}
      <div className="copy-line">
        <code title={value}>{value}</code>
        <button type="button" className="secondary compact-button" onClick={copyValue}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

let gsiScriptPromise = null;
function loadGoogleGsiScript() {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser required."));
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (!gsiScriptPromise) {
    gsiScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (existing) {
        existing.addEventListener("load", () => resolve(window.google?.accounts?.id));
        existing.addEventListener("error", () => reject(new Error("Failed to load Google Sign-In script.")));
        return;
      }
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (window.google?.accounts?.id) resolve(window.google.accounts.id);
        else reject(new Error("Google Identity Services did not initialize."));
      };
      script.onerror = () => reject(new Error("Could not load Google Identity Services (check network)."));
      document.head.appendChild(script);
    });
  }
  return gsiScriptPromise;
}

export function GoogleGsiButton({
  googleClientId,
  onCredential,
  onError,
  text = "continue_with",
  disabled = false,
}) {
  const containerRef = useRef(null);
  const onCredRef = useRef(onCredential);
  const onErrRef = useRef(onError);
  const [loadErr, setLoadErr] = useState("");
  const [loadingGsi, setLoadingGsi] = useState(true);

  useEffect(() => {
    onCredRef.current = onCredential;
    onErrRef.current = onError;
  }, [onCredential, onError]);

  useEffect(() => {
    const clientId = String(googleClientId || "").trim();
    if (!clientId || disabled) {
      setLoadingGsi(false);
      return undefined;
    }
    let active = true;
    setLoadErr("");
    setLoadingGsi(true);

    loadGoogleGsiScript()
      .then((gsi) => {
        if (!active || !gsi || !containerRef.current) return;
        containerRef.current.innerHTML = "";
        gsi.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response?.credential) {
              onCredRef.current?.(response.credential);
            } else {
              onErrRef.current?.("Google Sign-In did not return a credential.");
            }
          },
          ux_mode: "popup",
        });
        gsi.renderButton(containerRef.current, {
          theme: "outline",
          size: "large",
          type: "standard",
          shape: "rectangular",
          text,
          width: Math.min(340, containerRef.current.clientWidth || 320),
        });
        setLoadingGsi(false);
      })
      .catch((err) => {
        if (!active) return;
        const msg = err?.message || "Failed to render Google Sign-In button.";
        setLoadErr(msg);
        setLoadingGsi(false);
        onErrRef.current?.(msg);
      });

    return () => {
      active = false;
    };
  }, [googleClientId, text, disabled]);

  if (!googleClientId) return null;

  return (
    <div className="gsi-button-slot">
      {loadingGsi && !loadErr && (
        <div className="loading-inline">
          <div className="loader loader-small" role="status" aria-label="Loading" />
          <small style={{ color: "var(--muted)" }}>Loading Google Sign-In...</small>
        </div>
      )}
      <div ref={containerRef} className="gsi-render-target" />
      {loadErr && <small className="error">{loadErr}</small>}
    </div>
  );
}

function createInitialDbConfig(providerId, installStatus, isBackup = false) {
  const meta = DB_PROVIDERS.find((p) => p.id === providerId) || DB_PROVIDERS[0];
  return {
    inputMode: "uri",
    connectionUrl:
      providerId === "sqlite"
        ? isBackup
          ? "data/school-fees-secondary.sqlite"
          : "data/school-fees.sqlite"
        : "",
    host: "",
    port: meta.defaultPort || "5432",
    database: "",
    username: "",
    password: "",
    ssl: Boolean(meta.defaultSsl),
    supabaseUrl: "",
    supabaseAnonKey: "",
    firebaseSnippet: "",
    firebaseConfig: {
      apiKey: installStatus?.firebaseConfig?.apiKey || "",
      authDomain: installStatus?.firebaseConfig?.authDomain || "",
      projectId: installStatus?.firebaseConfig?.projectId || "",
      storageBucket: installStatus?.firebaseConfig?.storageBucket || "",
      messagingSenderId: installStatus?.firebaseConfig?.messagingSenderId || "",
      appId: installStatus?.firebaseConfig?.appId || "",
    },
  };
}

export function FirstInstallWizard({ installStatus, onInstalled, onRefreshInstallStatus }) {
  const currentOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const currentHost = typeof window !== "undefined" ? window.location.hostname : "localhost";

  const initialProvider =
    installStatus?.provider && installStatus.provider !== "none" ? installStatus.provider : "sqlite";

  const [step, setStep] = useState(1);
  const [selectedProviders, setSelectedProviders] = useState([initialProvider]);
  const [defaultProvider, setDefaultProvider] = useState(initialProvider);
  const [focusedGuideProvider, setFocusedGuideProvider] = useState(initialProvider);
  const [dbConfigs, setDbConfigs] = useState(() => ({
    [initialProvider]: createInitialDbConfig(initialProvider, installStatus, false),
  }));
  const [pairFirestoreSync, setPairFirestoreSync] = useState(
    () => Boolean(installStatus?.firebaseConfig?.projectId),
  );

  const backupProviders = useMemo(
    () => (defaultProvider ? selectedProviders.filter((id) => id !== defaultProvider) : []),
    [selectedProviders, defaultProvider],
  );
  const provider = defaultProvider || selectedProviders[0] || "sqlite";

  const [googleClientId, setGoogleClientId] = useState(installStatus?.googleClientId || "");
  const [testResult, setTestResult] = useState(null);
  const [testBusy, setTestBusy] = useState(false);
  const [testError, setTestError] = useState("");
  const [googleTestInfo, setGoogleTestInfo] = useState(null);
  const [backendUrlInput, setBackendUrlInput] = useState(() => {
    const saved = getConfiguredBackendUrl();
    if (saved) return saved;
    if (typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)) {
      return `http://${window.location.hostname}:4003`;
    }
    return "";
  });
  const [backendConnectBusy, setBackendConnectBusy] = useState(false);
  const [backendConnectError, setBackendConnectError] = useState("");
  const [backendConnectOk, setBackendConnectOk] = useState("");
  const [backendConnectedOverride, setBackendConnectedOverride] = useState(false);
  const [backendBannerOpen, setBackendBannerOpen] = useState(() => Boolean(installStatus?.backendMissing));

  const [backupPreview, setBackupPreview] = useState(null);
  const [backupMode, setBackupMode] = useState("merge");
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState("");

  const [superAdmin, setSuperAdmin] = useState({
    name: "",
    username: "",
    email: "",
    password: "",
    confirmPassword: "",
  });
  const [verifiedGoogleAdmin, setVerifiedGoogleAdmin] = useState(null);
  const [existingAdminChoice, setExistingAdminChoice] = useState("create_new");
  const [resetForgottenPassword, setResetForgottenPassword] = useState(true);
  const [confirmDeleteUnknownAdmins, setConfirmDeleteUnknownAdmins] = useState(false);
  const [installBusy, setInstallBusy] = useState(false);
  const [installError, setInstallError] = useState("");

  function maskClientEmailHint(rawEmail) {
    const email = String(rawEmail || "").trim().toLowerCase();
    const atIdx = email.indexOf("@");
    if (atIdx <= 0) return "";
    const local = email.slice(0, atIdx);
    const domain = email.slice(atIdx + 1);
    if (!domain) return "";
    const maskedLocal =
      local.length <= 2
        ? `${local[0] || "*"}*`
        : `${local.slice(0, 2)}${"*".repeat(Math.min(Math.max(local.length - 3, 2), 6))}${local.slice(-1)}`;
    return `${maskedLocal}@${domain}`;
  }

  const detectedExistingAdmins = useMemo(() => {
    const backupUsers = Array.isArray(backupPreview?.collections?.users) ? backupPreview.collections.users : [];
    const backupSuperAdmins = backupUsers.filter(
      (u) => String(u?.role || "").trim().toLowerCase() === "super_admin",
    );
    const backupHints = backupSuperAdmins.map((u) => maskClientEmailHint(u?.email)).filter(Boolean);

    if (backupPreview && backupMode === "replace") {
      return {
        count: backupSuperAdmins.length,
        hints: [...new Set(backupHints)].slice(0, 5),
        fromBackup: backupSuperAdmins.length > 0,
        fromLiveDb: false,
      };
    }

    const dbCount = Number(testResult?.existingSuperAdminCount || 0);
    const dbHints = Array.isArray(testResult?.existingSuperAdminHints) ? testResult.existingSuperAdminHints : [];
    const combinedHints = [...new Set([...dbHints, ...backupHints])].slice(0, 5);
    const count = Math.max(dbCount, backupSuperAdmins.length);

    return {
      count,
      hints: combinedHints,
      fromBackup: backupSuperAdmins.length > 0,
      fromLiveDb: dbCount > 0,
    };
  }, [testResult, backupPreview, backupMode]);

  const hasExistingSuperAdmin = detectedExistingAdmins.count > 0;

  useEffect(() => {
    if (hasExistingSuperAdmin) {
      setExistingAdminChoice((prev) => (prev === "create_new" ? "keep_existing" : prev));
    } else {
      setExistingAdminChoice("create_new");
    }
    setConfirmDeleteUnknownAdmins(false);
    setInstallError("");
  }, [hasExistingSuperAdmin]);

  function getProviderForm(provId) {
    return dbConfigs[provId] || createInitialDbConfig(provId, installStatus, defaultProvider !== provId);
  }

  function toggleProvider(targetId) {
    setTestResult(null);
    setTestError("");

    const isSelected = selectedProviders.includes(targetId);
    if (isSelected) {
      if (selectedProviders.length <= 1) {
        setFocusedGuideProvider(targetId);
        return;
      }
      const next = selectedProviders.filter((id) => id !== targetId);
      setSelectedProviders(next);
      if (next.length === 1) {
        const lone = next[0];
        setDefaultProvider(lone);
        setFocusedGuideProvider(lone);
        if (lone === "sqlite") {
          setDbConfigs((prev) => {
            const cur = prev.sqlite || createInitialDbConfig("sqlite", installStatus, false);
            if (cur.connectionUrl === "data/school-fees-secondary.sqlite") {
              return { ...prev, sqlite: { ...cur, connectionUrl: "data/school-fees.sqlite" } };
            }
            return prev;
          });
        }
      } else {
        if (defaultProvider === targetId) {
          setDefaultProvider("");
        }
        if (focusedGuideProvider === targetId) {
          setFocusedGuideProvider(next[0]);
        }
      }
      return;
    }

    const next = [...selectedProviders, targetId];
    setSelectedProviders(next);
    setFocusedGuideProvider(targetId);
    setDbConfigs((prev) => ({
      ...prev,
      [targetId]: prev[targetId] || createInitialDbConfig(targetId, installStatus, next.length > 1),
    }));
    // Whenever > 1 DB is selected, force the user to explicitly pick which one is Default
    if (next.length > 1) {
      setDefaultProvider("");
    }
    if (targetId === "firebase") {
      setPairFirestoreSync(false);
    }
  }

  function chooseDefaultProvider(targetId) {
    if (!selectedProviders.includes(targetId)) return;
    setTestResult(null);
    setTestError("");
    setDefaultProvider(targetId);
    setFocusedGuideProvider(targetId);
    setDbConfigs((prev) => {
      if (!prev.sqlite) return prev;
      const curUrl = prev.sqlite.connectionUrl;
      if (targetId === "sqlite" && curUrl === "data/school-fees-secondary.sqlite") {
        return { ...prev, sqlite: { ...prev.sqlite, connectionUrl: "data/school-fees.sqlite" } };
      }
      if (targetId !== "sqlite" && curUrl === "data/school-fees.sqlite") {
        return { ...prev, sqlite: { ...prev.sqlite, connectionUrl: "data/school-fees-secondary.sqlite" } };
      }
      return prev;
    });
  }

  function updateProviderField(provId, patch) {
    setTestResult(null);
    setTestError("");
    setFocusedGuideProvider(provId);
    setDbConfigs((prev) => {
      const current = prev[provId] || createInitialDbConfig(provId, installStatus, defaultProvider !== provId);
      const next = { ...current, ...patch };
      if (!("ssl" in patch)) {
        const target = `${next.connectionUrl || ""} ${next.host || ""}`.toLowerCase();
        const looksLocal =
          target.includes("localhost") ||
          target.includes("127.0.0.1") ||
          target.includes("[::1]") ||
          target.includes("0.0.0.0");
        const explicitRequire = target.includes("sslmode=require") || target.includes("ssl=true");
        if (looksLocal && !explicitRequire) {
          next.ssl = false;
        }
      }
      return { ...prev, [provId]: next };
    });
  }

  function updateProviderFirebaseField(provId, field, value) {
    setTestResult(null);
    setTestError("");
    setFocusedGuideProvider(provId);
    setDbConfigs((prev) => {
      const current = prev[provId] || createInitialDbConfig(provId, installStatus, defaultProvider !== provId);
      return {
        ...prev,
        [provId]: {
          ...current,
          firebaseConfig: { ...current.firebaseConfig, [field]: value },
        },
      };
    });
  }

  function applyProviderFirebaseSnippet(provId, rawText) {
    const parsed = parseFirebaseConfigSnippet(rawText);
    setTestResult(null);
    setTestError("");
    setFocusedGuideProvider(provId);
    setDbConfigs((prev) => {
      const current = prev[provId] || createInitialDbConfig(provId, installStatus, defaultProvider !== provId);
      return {
        ...prev,
        [provId]: {
          ...current,
          firebaseSnippet: rawText,
          firebaseConfig: parsed
            ? {
                apiKey: parsed.apiKey || current.firebaseConfig.apiKey,
                authDomain: parsed.authDomain || current.firebaseConfig.authDomain,
                projectId: parsed.projectId || current.firebaseConfig.projectId,
                storageBucket: parsed.storageBucket || current.firebaseConfig.storageBucket,
                messagingSenderId: parsed.messagingSenderId || current.firebaseConfig.messagingSenderId,
                appId: parsed.appId || current.firebaseConfig.appId,
              }
            : current.firebaseConfig,
        },
      };
    });
  }

  function getCleanFirebaseConfig(provId = "firebase") {
    const fb = getProviderForm(provId).firebaseConfig;
    return {
      apiKey: String(fb.apiKey || "").trim(),
      authDomain: String(fb.authDomain || "").trim(),
      projectId: String(fb.projectId || "").trim(),
      storageBucket: String(fb.storageBucket || "").trim(),
      messagingSenderId: String(fb.messagingSenderId || "").trim(),
      appId: String(fb.appId || "").trim(),
    };
  }

  function hasAnyFirebaseSyncInput(provId = "firebase") {
    const fb = getCleanFirebaseConfig(provId);
    return Boolean(fb.apiKey || fb.authDomain || fb.projectId || fb.appId);
  }

  function hasCompleteFirebaseSyncInput(provId = "firebase") {
    const fb = getCleanFirebaseConfig(provId);
    return Boolean(fb.apiKey && fb.authDomain && fb.projectId && fb.appId);
  }

  function buildProviderPayload(provId, isPrimary = false) {
    const form = getProviderForm(provId);
    const hasExplicitFbBackup = selectedProviders.includes("firebase");
    const optionalPairedFb =
      isPrimary &&
      provId !== "firebase" &&
      !hasExplicitFbBackup &&
      pairFirestoreSync &&
      hasCompleteFirebaseSyncInput("firebase")
        ? { firebaseConfig: getCleanFirebaseConfig("firebase") }
        : {};

    if (provId === "firebase") {
      return {
        provider: "firebase",
        firebaseConfig: getCleanFirebaseConfig("firebase"),
      };
    }
    if (provId === "sqlite") {
      const fallbackPath = isPrimary ? "data/school-fees.sqlite" : "data/school-fees-secondary.sqlite";
      const sqlitePath = String(form.connectionUrl || "").trim() || fallbackPath;
      return {
        provider: "sqlite",
        sqlitePath,
        connectionUrl: sqlitePath,
        ssl: false,
        ...optionalPairedFb,
      };
    }
    const testedMeta = isPrimary
      ? testResult
      : testResult?.backupResults?.find((r) => r.provider === provId);
    return {
      provider: provId,
      connectionUrl: form.inputMode === "uri" ? String(form.connectionUrl || "").trim() : "",
      host: form.inputMode === "fields" ? String(form.host || "").trim() : "",
      port: form.inputMode === "fields" ? String(form.port || "").trim() : "",
      database: form.inputMode === "fields" ? String(form.database || "").trim() : "",
      username: form.inputMode === "fields" ? String(form.username || "").trim() : "",
      password: form.inputMode === "fields" ? form.password || "" : "",
      ssl: testedMeta?.effectiveSsl !== undefined ? Boolean(testedMeta.effectiveSsl) : Boolean(form.ssl),
      supabaseUrl: provId === "supabase" ? String(form.supabaseUrl || "").trim() : "",
      supabaseAnonKey: provId === "supabase" ? String(form.supabaseAnonKey || "").trim() : "",
      ...optionalPairedFb,
    };
  }

  function buildConnectionPayload() {
    const primaryPayload = buildProviderPayload(provider, true);
    const backupDatabases = backupProviders.map((bp) => buildProviderPayload(bp, false));
    return {
      ...primaryPayload,
      defaultProvider: provider,
      backupDatabases,
    };
  }

  function hasRequiredInputsFor(provId) {
    const form = getProviderForm(provId);
    if (provId === "sqlite") return true;
    if (provId === "firebase") return hasCompleteFirebaseSyncInput("firebase");
    if (form.inputMode === "uri") return Boolean(String(form.connectionUrl || "").trim());
    return Boolean(
      String(form.host || "").trim() && String(form.database || "").trim() && String(form.username || "").trim(),
    );
  }

  function hasRequiredInputs() {
    if (!defaultProvider) return false;
    return [defaultProvider, ...backupProviders].every((id) => hasRequiredInputsFor(id));
  }

  useEffect(() => {
    if (installStatus?.backendMissing && !backendConnectedOverride) {
      setBackendBannerOpen(true);
    }
  }, [installStatus?.backendMissing, backendConnectedOverride]);

  async function handleConnectBackendServer(customUrl = backendUrlInput) {
    setBackendConnectError("");
    setBackendConnectOk("");
    setBackendConnectBusy(true);
    try {
      const targetUrl = String(customUrl || "").trim();
      const res = await testBackendConnection(targetUrl, { persist: true });
      setBackendConnectedOverride(true);
      setBackendBannerOpen(false);
      setTestError("");
      setBackendConnectOk(
        `Connected to Backend API (${res.baseUrl || currentOrigin}) in ${res.latencyMs}ms. You can now test your database connection.`,
      );
      await onRefreshInstallStatus?.();
    } catch (err) {
      setBackendConnectedOverride(false);
      setBackendConnectError(err?.message || "Failed to connect to Backend API server.");
    } finally {
      setBackendConnectBusy(false);
    }
  }

  async function handleTestConnection() {
    setTestError("");
    setTestResult(null);
    if (selectedProviders.length > 1 && !defaultProvider) {
      setTestError(
        "More than one database is selected. Choose which database is the Default (Primary) database before testing.",
      );
      return;
    }
    const missingProv = [defaultProvider, ...backupProviders].find((id) => !hasRequiredInputsFor(id));
    if (missingProv) {
      const meta = DB_PROVIDERS.find((p) => p.id === missingProv);
      setTestError(`Fill in all required connection/API fields for ${meta?.name || missingProv} before testing.`);
      return;
    }
    if (
      !selectedProviders.includes("firebase") &&
      defaultProvider !== "firebase" &&
      pairFirestoreSync &&
      hasAnyFirebaseSyncInput("firebase") &&
      !hasCompleteFirebaseSyncInput("firebase")
    ) {
      setTestError("To pair Cloud Firestore Sync, fill in apiKey, authDomain, projectId, and appId (or leave them all empty).");
      return;
    }
    setTestBusy(true);
    try {
      const primaryPayload = buildProviderPayload(defaultProvider, true);
      const res = await testInstallConnection(primaryPayload);
      if (!res || res.ok !== true) {
        throw new Error(
          res?.error ||
            "Database connection test did not return confirmation from the Backend API. Verify backend/ is running and connected.",
        );
      }
      let firestoreSyncVerified = false;
      if (defaultProvider === "firebase") {
        applyCustomFirebaseConfig(primaryPayload.firebaseConfig);
      } else if (!selectedProviders.includes("firebase") && pairFirestoreSync && hasCompleteFirebaseSyncInput("firebase")) {
        const fbCfg = getCleanFirebaseConfig("firebase");
        const fbRes = await testInstallConnection({ provider: "firebase", firebaseConfig: fbCfg });
        if (!fbRes || fbRes.ok !== true) {
          throw new Error(fbRes?.error || "Cloud Firestore sync check failed.");
        }
        applyCustomFirebaseConfig(fbCfg);
        firestoreSyncVerified = true;
      }

      const backupResults = [];
      for (const bId of backupProviders) {
        const bMeta = DB_PROVIDERS.find((p) => p.id === bId);
        const bPayload = buildProviderPayload(bId, false);
        const bRes = await testInstallConnection(bPayload);
        if (!bRes || bRes.ok !== true) {
          throw new Error(
            bRes?.error || `Backup database connection check failed for ${bMeta?.name || bId}.`,
          );
        }
        if (bId === "firebase") {
          applyCustomFirebaseConfig(bPayload.firebaseConfig);
          firestoreSyncVerified = true;
        }
        backupResults.push({
          ...bRes,
          provider: bId,
          label: bMeta?.name || bId,
        });
      }

      setBackendConnectedOverride(true);
      setBackendBannerOpen(false);
      setTestResult({ ...res, firestoreSyncVerified, backupResults });
    } catch (err) {
      setTestResult(null);
      if (err?.backendUnreachable) {
        setBackendConnectedOverride(false);
        setBackendBannerOpen(true);
      }
      setTestError(err?.message || "Connection test failed. Please verify your database details.");
    } finally {
      setTestBusy(false);
    }
  }

  function handleGoToStep(targetStep) {
    if (targetStep >= 2 && (selectedProviders.length > 1 && !defaultProvider)) {
      setTestError("Choose your Default (Primary) database and test all selected database connections first.");
      setStep(1);
      return;
    }
    if (targetStep >= 2 && !testResult?.ok) {
      setTestError("Verify your database connection with 'Test Database Connection' before proceeding.");
      setStep(1);
      return;
    }
    setStep(targetStep);
  }

  async function handleSelectBackupFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBackupBusy(true);
    setBackupError("");
    try {
      const parsed = await inspectBackupFile(file);
      setBackupPreview(parsed);
      setBackupMode("merge");
    } catch (err) {
      setBackupPreview(null);
      setBackupError(err?.message || "Failed to read backup archive.");
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleTestGoogleCredential(credential) {
    setTestError("");
    setGoogleTestInfo(null);
    try {
      const res = await verifyGoogleInstallToken({
        credential,
        googleClientId: googleClientId.trim(),
      });
      setGoogleTestInfo(res);
      setVerifiedGoogleAdmin({
        credential,
        email: res.email,
        name: res.name,
        picture: res.picture,
      });
      setSuperAdmin((prev) => ({
        ...prev,
        email: prev.email || res.email,
        name: prev.name || res.name,
        username: prev.username || res.email.split("@")[0],
      }));
    } catch (err) {
      setTestError(err?.message || "Google OAuth token verification failed.");
    }
  }

  async function handleFinishSqlInstall({
    actionOverride = "",
    useGoogleAdmin = false,
    googleCredentialOverride = "",
  } = {}) {
    setInstallError("");
    if (!testResult?.ok) {
      setInstallError("Go back to Step 1 and verify your database connection first.");
      return;
    }

    const effectiveAction =
      actionOverride || (hasExistingSuperAdmin ? existingAdminChoice : "create_new");
    const adminName = superAdmin.name.trim() || verifiedGoogleAdmin?.name || "";
    const adminEmail = (superAdmin.email || verifiedGoogleAdmin?.email || "").trim().toLowerCase();

    if ((effectiveAction === "create_new" || effectiveAction === "replace_unknown") && !useGoogleAdmin) {
      if (!adminEmail || !adminEmail.includes("@")) {
        setInstallError("Enter a valid Super Admin email address.");
        return;
      }
      if (superAdmin.password.length < 8) {
        setInstallError("Super Admin password must be at least 8 characters.");
        return;
      }
      if (superAdmin.password !== superAdmin.confirmPassword) {
        setInstallError("Super Admin password and confirmation do not match.");
        return;
      }
    }

    if (effectiveAction === "replace_unknown" && !confirmDeleteUnknownAdmins) {
      setInstallError("Please confirm deletion of the unknown existing Super Admin account(s) first.");
      return;
    }

    if (effectiveAction === "update_existing" && !useGoogleAdmin) {
      if (!adminEmail || !adminEmail.includes("@")) {
        setInstallError("Enter the existing Super Admin email address to update or reset password.");
        return;
      }
      if (resetForgottenPassword || superAdmin.password) {
        if (superAdmin.password.length < 8) {
          setInstallError("New Super Admin password must be at least 8 characters.");
          return;
        }
        if (superAdmin.password !== superAdmin.confirmPassword) {
          setInstallError("New password and confirmation do not match.");
          return;
        }
      }
    }

    setInstallBusy(true);
    try {
      const connPayload = buildConnectionPayload();
      const backupPayload = backupPreview
        ? {
            mode: backupMode,
            collections: backupPreview.collections,
          }
        : null;

      let superAdminPayload;
      if (effectiveAction === "keep_existing") {
        superAdminPayload = { action: "keep_existing" };
      } else if (useGoogleAdmin) {
        superAdminPayload = {
          action: effectiveAction,
          name: adminName || (effectiveAction === "create_new" || effectiveAction === "replace_unknown" ? "Super Admin" : ""),
          username: superAdmin.username.trim(),
          email: adminEmail,
          googleCredential: googleCredentialOverride || verifiedGoogleAdmin?.credential,
          ...(effectiveAction === "replace_unknown" ? { confirmDeleteUnknownSuperAdmins: true } : {}),
          ...(effectiveAction === "update_existing" && resetForgottenPassword && superAdmin.password
            ? { password: superAdmin.password }
            : {}),
        };
      } else {
        superAdminPayload = {
          action: effectiveAction,
          name: adminName || (effectiveAction === "create_new" || effectiveAction === "replace_unknown" ? "Super Admin" : ""),
          username: superAdmin.username.trim(),
          email: adminEmail,
          ...(effectiveAction === "replace_unknown" ? { confirmDeleteUnknownSuperAdmins: true } : {}),
          ...(effectiveAction === "create_new" ||
          effectiveAction === "replace_unknown" ||
          (resetForgottenPassword && superAdmin.password)
            ? { password: superAdmin.password }
            : {}),
        };
      }

      const res = await completeSystemInstall({
        ...connPayload,
        googleClientId: googleClientId.trim(),
        backup: backupPayload,
        superAdmin: superAdminPayload,
      });
      await onInstalled?.(res);
    } catch (err) {
      setInstallError(err?.message || "Installation failed. Please verify your settings.");
    } finally {
      setInstallBusy(false);
    }
  }

  async function handleKeepExistingFirebaseInstall() {
    setInstallError("");
    if (!testResult?.ok) {
      setInstallError("Go back to Step 1 and verify your Firebase project connection first.");
      return;
    }
    setInstallBusy(true);
    try {
      const connPayload = buildConnectionPayload();
      applyCustomFirebaseConfig(connPayload.firebaseConfig);
      const res = await completeSystemInstall({
        provider: "firebase",
        defaultProvider: "firebase",
        firebaseConfig: connPayload.firebaseConfig,
        backupDatabases: connPayload.backupDatabases,
        googleClientId: googleClientId.trim(),
        backup: backupPreview
          ? {
              mode: backupMode,
              collections: backupPreview.collections,
            }
          : null,
        superAdmin: { action: "keep_existing" },
      });
      await onInstalled?.(res);
    } catch (err) {
      setInstallError(err?.message || "Could not keep existing Super Admin on Firebase.");
    } finally {
      setInstallBusy(false);
    }
  }

  async function handleFinishFirebaseWithGoogle(googleIdToken = "") {
    setInstallError("");
    if (!testResult?.ok) {
      setInstallError("Go back to Step 1 and verify your Firebase project connection first.");
      return;
    }

    setInstallBusy(true);
    try {
      const connPayload = buildConnectionPayload();
      const { auth: fbAuth } = applyCustomFirebaseConfig(connPayload.firebaseConfig);
      if (!fbAuth) {
        throw new Error("Invalid Firebase configuration. Re-check apiKey, authDomain, projectId, and appId.");
      }

      let userCred;
      if (googleIdToken) {
        const cred = GoogleAuthProvider.credential(googleIdToken);
        userCred = await signInWithCredential(fbAuth, cred);
      } else {
        const fbProvider = new GoogleAuthProvider();
        fbProvider.addScope("email");
        fbProvider.addScope("profile");
        userCred = await signInWithPopup(fbAuth, fbProvider);
      }
      const fbUser = userCred.user;
      const firebaseIdToken = await fbUser.getIdToken();

      if (existingAdminChoice === "replace_unknown" && !confirmDeleteUnknownAdmins) {
        throw new Error("Please confirm deletion of the unknown existing Super Admin account(s) first.");
      }

      if (backupPreview) {
        const sanitizedCollections =
          existingAdminChoice === "replace_unknown" && Array.isArray(backupPreview.collections?.users)
            ? {
                ...backupPreview.collections,
                users: backupPreview.collections.users.filter(
                  (u) => String(u?.role || "").trim().toLowerCase() !== "super_admin",
                ),
              }
            : backupPreview.collections;
        await restoreBackupBundle({
          collections: sanitizedCollections,
          mode: backupMode,
        });
      }

      const yearNow = new Date().getFullYear();
      const userRef = doc(null, "users", fbUser.uid);
      const bootstrapRef = doc(null, "systemSettings", "bootstrap");
      const existingBootstrapSnap = await getDoc(bootstrapRef).catch(() => null);
      const existingUserSnap = await getDoc(userRef).catch(() => null);

      if (existingBootstrapSnap?.exists()) {
        if (!existingUserSnap?.exists()) {
          const ownerEmail = existingBootstrapSnap.data()?.firstSuperAdminEmail || "";
          throw new Error(
            ownerEmail
              ? `This Firebase project already has an initialized Super Admin (${ownerEmail}). Sign in with that original Super Admin Google account so all existing records remain accessible.`
              : "This Firebase project already has an initialized Super Admin. Sign in with the original Super Admin Google account.",
          );
        }
        const existingUser = existingUserSnap.data() || {};
        if (existingUser.role !== "super_admin" || existingUser.status !== "approved") {
          throw new Error(
            `Google account ${fbUser.email || ""} exists in this Firebase project with role '${existingUser.role || "staff"}' (${existingUser.status || "pending"}). Please sign in with the approved Super Admin Google account.`,
          );
        }
        // Existing Super Admin: only refresh lastLoginAt & photoURL so historical timestamps and selectedYear remain untouched.
        await setDoc(
          userRef,
          {
            lastLoginAt: serverTimestamp(),
            ...(fbUser.photoURL ? { photoURL: fbUser.photoURL } : {}),
          },
          { merge: true },
        );
      } else {
        const batch = writeBatch(null);
        const existingUser = existingUserSnap?.exists() ? existingUserSnap.data() || {} : null;
        batch.set(
          userRef,
          {
            uid: fbUser.uid,
            name: existingUser?.name || superAdmin.name.trim() || fbUser.displayName || fbUser.email?.split("@")[0] || "Super Admin",
            username: existingUser?.username || superAdmin.username.trim() || fbUser.email?.split("@")[0] || "superadmin",
            email: String(fbUser.email || existingUser?.email || "").toLowerCase(),
            photoURL: fbUser.photoURL || existingUser?.photoURL || "",
            role: "super_admin",
            status: "approved",
            schoolId: null,
            selectedYear: existingUser?.selectedYear || yearNow,
            bootstrappedSuperAdmin: true,
            createdAt: existingUser?.createdAt || serverTimestamp(),
            approvedAt: existingUser?.approvedAt || serverTimestamp(),
            lastLoginAt: serverTimestamp(),
          },
          { merge: true },
        );
        batch.set(bootstrapRef, {
          installed: true,
          provider: "firebase",
          firstSuperAdminUid: fbUser.uid,
          firstSuperAdminEmail: String(fbUser.email || "").toLowerCase(),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      }

      const res = await completeSystemInstall({
        provider: "firebase",
        defaultProvider: "firebase",
        firebaseConfig: connPayload.firebaseConfig,
        backupDatabases: connPayload.backupDatabases,
        googleClientId: googleClientId.trim(),
        superAdmin: {
          name: superAdmin.name.trim() || fbUser.displayName || "Super Admin",
          email: fbUser.email,
          firebaseIdToken,
        },
      });
      await onInstalled?.(res);
    } catch (err) {
      setInstallError(err?.message || "Firebase installation failed.");
    } finally {
      setInstallBusy(false);
    }
  }

  const activeProviderMeta = DB_PROVIDERS.find((p) => p.id === provider) || DB_PROVIDERS[0];
  const guideProvider = selectedProviders.includes(focusedGuideProvider)
    ? focusedGuideProvider
    : provider;
  const guide = DB_INSTRUCTIONS_EN[guideProvider] || DB_INSTRUCTIONS_EN.neon;
  const firebaseDomainMissing =
    selectedProviders.includes("firebase") &&
    testResult?.ok &&
    Array.isArray(testResult.authorizedDomains) &&
    !testResult.authorizedDomains.includes(currentHost);

  function renderDbConfigSection(provId, { isDefault = false } = {}) {
    const meta = DB_PROVIDERS.find((p) => p.id === provId) || DB_PROVIDERS[0];
    const form = getProviderForm(provId);
    const defaultSqlitePlaceholder = isDefault ? "data/school-fees.sqlite" : "data/school-fees-secondary.sqlite";

    return (
      <div key={provId} className={`install-db-section ${isDefault ? "is-default" : ""}`}>
        <div className="install-db-section-head">
          <div>
            <strong>{meta.name}</strong>{" "}
            <small style={{ color: "var(--muted)" }}>({meta.badge})</small>
          </div>
          <span className={`db-role-pill ${isDefault ? "is-default" : "is-backup"}`}>
            {isDefault ? "Default (Primary)" : "Backup Database"}
          </span>
        </div>

        {provId === "sqlite" ? (
          <div style={{ display: "grid", gap: 10 }}>
            <label>
              Local SQLite File Path on Backend Server
              <input
                placeholder={defaultSqlitePlaceholder}
                value={form.connectionUrl}
                onChange={(e) => updateProviderField(provId, { connectionUrl: e.target.value })}
              />
              <FieldHint>
                Managed directly by <code>backend/server.ts</code>. Leave as{" "}
                <code>{defaultSqlitePlaceholder}</code> or specify an absolute/relative{" "}
                <code>.sqlite</code> path inside your backend folder.
              </FieldHint>
            </label>
          </div>
        ) : provId !== "firebase" ? (
          <>
            <div className="tabs" style={{ marginTop: 2 }}>
              <button
                type="button"
                className={form.inputMode === "uri" ? "active" : ""}
                onClick={() => updateProviderField(provId, { inputMode: "uri" })}
              >
                Connection URI
              </button>
              <button
                type="button"
                className={form.inputMode === "fields" ? "active" : ""}
                onClick={() => updateProviderField(provId, { inputMode: "fields" })}
              >
                Host &amp; Credentials
              </button>
            </div>

            {form.inputMode === "uri" ? (
              <label>
                {meta.name} Connection String (URI) *
                <input
                  type="password"
                  required
                  placeholder={meta.uriPlaceholder}
                  value={form.connectionUrl}
                  onChange={(e) => updateProviderField(provId, { connectionUrl: e.target.value })}
                />
                <FieldHint>
                  {provId === "neon" &&
                    "Where to find: console.neon.tech -> Project Overview -> Connect -> turn Pooled connection ON -> copy postgresql://... string."}
                  {provId === "supabase" &&
                    "Where to find: app.supabase.com -> Project -> Connect -> URI -> select Session Pooler (5432) or Transaction Pooler (6543) & enter your DB password."}
                  {provId === "postgres" &&
                    "Where to find: From your PostgreSQL provider or local Postgres (format: postgresql://user:password@localhost:5432/school_fees)."}
                  {provId === "mysql" &&
                    "Where to find: From cPanel / Cloud SQL / local MySQL (format: mysql://user:password@localhost:3306/school_fees)."}
                </FieldHint>
              </label>
            ) : (
              <div className="install-two-col">
                <label>
                  Database Host *
                  <input
                    required
                    placeholder={provId === "mysql" ? "localhost or db.example.com" : "ep-xxx-pooler.aws.neon.tech"}
                    value={form.host}
                    onChange={(e) => updateProviderField(provId, { host: e.target.value })}
                  />
                  <FieldHint>
                    {provId === "neon"
                      ? "Neon Connect -> Parameters -> PGHOST (use the -pooler hostname)."
                      : provId === "supabase"
                        ? "Supabase Settings -> Database -> Connection parameters -> Host (pooler.supabase.com)."
                        : "Use localhost / 127.0.0.1 for local DB or your remote server IP/hostname."}
                  </FieldHint>
                </label>
                <label>
                  Port *
                  <input
                    required
                    placeholder={meta.defaultPort}
                    value={form.port}
                    onChange={(e) => updateProviderField(provId, { port: e.target.value })}
                  />
                  <FieldHint>
                    Default port: {meta.defaultPort}. For Supabase pooler use 6543 or 5432.
                  </FieldHint>
                </label>
                <label>
                  Database Name *
                  <input
                    required
                    placeholder={provId === "mysql" ? "school_fees" : "neondb"}
                    value={form.database}
                    onChange={(e) => updateProviderField(provId, { database: e.target.value })}
                  />
                  <FieldHint>
                    {provId === "neon"
                      ? "Neon Dashboard -> Databases tab (default is neondb)."
                      : provId === "supabase"
                        ? "Supabase default database name is postgres."
                        : "Name of your database (local databases are created automatically if missing)."}
                  </FieldHint>
                </label>
                <label>
                  Username *
                  <input
                    required
                    placeholder={provId === "mysql" ? "root" : "postgres"}
                    value={form.username}
                    onChange={(e) => updateProviderField(provId, { username: e.target.value })}
                  />
                  <FieldHint>
                    {provId === "supabase"
                      ? "Look in Connection parameters -> User (usually postgres.[project-ref])."
                      : "Database role/user with CREATE TABLE and read/write rights."}
                  </FieldHint>
                </label>
                <label style={{ gridColumn: "1 / -1" }}>
                  Password *
                  <input
                    type="password"
                    placeholder="Database password"
                    value={form.password}
                    onChange={(e) => updateProviderField(provId, { password: e.target.value })}
                  />
                  <FieldHint>
                    Password created for this database role (never stored in browser storage).
                  </FieldHint>
                </label>
              </div>
            )}

            <label className="checkbox" style={{ display: "flex", alignItems: "center", gap: 8, flexDirection: "row" }}>
              <input
                type="checkbox"
                checked={form.ssl}
                onChange={(e) => updateProviderField(provId, { ssl: e.target.checked })}
              />
              <span>Require SSL / TLS connection (recommended for cloud Neon/Supabase; disable for localhost)</span>
            </label>

            {provId === "supabase" && (
              <div className="install-two-col">
                <label>
                  Supabase Project URL (optional)
                  <input
                    placeholder="https://xxxxx.supabase.co"
                    value={form.supabaseUrl}
                    onChange={(e) => updateProviderField(provId, { supabaseUrl: e.target.value })}
                  />
                  <FieldHint>
                    Where to find: Project Settings -&gt; Data API (or API) -&gt; Project URL.
                  </FieldHint>
                </label>
                <label>
                  Supabase Anon Public Key (optional)
                  <input
                    type="password"
                    placeholder="eyJhbGci..."
                    value={form.supabaseAnonKey}
                    onChange={(e) => updateProviderField(provId, { supabaseAnonKey: e.target.value })}
                  />
                  <FieldHint>
                    Where to find: Project Settings -&gt; API Keys -&gt; anon / public key.
                  </FieldHint>
                </label>
              </div>
            )}
          </>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            <p className="notice">
              Paste your Firebase Web App snippet from{" "}
              <strong>console.firebase.google.com -&gt; Project Settings -&gt; General -&gt; Your apps</strong> to
              fill every field automatically.
            </p>
            <label>
              Quick Paste <code>firebaseConfig</code> snippet (optional)
              <textarea
                rows={4}
                placeholder={'const firebaseConfig = {\n  apiKey: "...",\n  authDomain: "...",\n  projectId: "...",\n  appId: "..."\n};'}
                value={form.firebaseSnippet}
                onChange={(e) => applyProviderFirebaseSnippet("firebase", e.target.value)}
                style={{ fontFamily: "monospace", fontSize: "12px" }}
              />
            </label>
            <div className="install-two-col">
              <label>
                Firebase API Key (apiKey) *
                <input
                  required
                  placeholder="AIzaSy..."
                  value={form.firebaseConfig.apiKey}
                  onChange={(e) => updateProviderFirebaseField("firebase", "apiKey", e.target.value)}
                />
                <FieldHint>Project Settings -&gt; General -&gt; Web app -&gt; apiKey</FieldHint>
              </label>
              <label>
                Auth Domain (authDomain) *
                <input
                  required
                  placeholder="your-project.firebaseapp.com"
                  value={form.firebaseConfig.authDomain}
                  onChange={(e) => updateProviderFirebaseField("firebase", "authDomain", e.target.value)}
                />
                <FieldHint>Project Settings -&gt; General -&gt; Web app -&gt; authDomain</FieldHint>
              </label>
              <label>
                Project ID (projectId) *
                <input
                  required
                  placeholder="your-project-id"
                  value={form.firebaseConfig.projectId}
                  onChange={(e) => updateProviderFirebaseField("firebase", "projectId", e.target.value)}
                />
                <FieldHint>Project Settings -&gt; General -&gt; Project ID</FieldHint>
              </label>
              <label>
                App ID (appId) *
                <input
                  required
                  placeholder="1:1234567890:web:..."
                  value={form.firebaseConfig.appId}
                  onChange={(e) => updateProviderFirebaseField("firebase", "appId", e.target.value)}
                />
                <FieldHint>Project Settings -&gt; General -&gt; Web app -&gt; appId</FieldHint>
              </label>
              <label>
                Storage Bucket (storageBucket)
                <input
                  placeholder="your-project.firebasestorage.app"
                  value={form.firebaseConfig.storageBucket}
                  onChange={(e) => updateProviderFirebaseField("firebase", "storageBucket", e.target.value)}
                />
                <FieldHint>Project Settings -&gt; General -&gt; Web app -&gt; storageBucket</FieldHint>
              </label>
              <label>
                Messaging Sender ID (messagingSenderId)
                <input
                  placeholder="1234567890"
                  value={form.firebaseConfig.messagingSenderId}
                  onChange={(e) => updateProviderFirebaseField("firebase", "messagingSenderId", e.target.value)}
                />
                <FieldHint>Project Settings -&gt; Cloud Messaging / Web app -&gt; messagingSenderId</FieldHint>
              </label>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <main className="install-page">
      <div className="install-shell">
        <header className="install-header" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
          <div style={{ flex: "1 1 520px" }}>
            <div className="brand-mark" style={{ display: "inline-flex", marginBottom: 10 }}>
              <BrandMark size={48} />
            </div>
            <h1>First-Time Server Installation</h1>
            <p>
              Select one or more databases (SQLite, MySQL, PostgreSQL, Neon, Supabase, or Firebase). When multiple
              databases are chosen, pick one as your Default (Primary) database and the rest automatically serve as
              Backup databases.
            </p>
          </div>
        </header>

        <nav className="install-steps" aria-label="Installation steps">
          <button
            type="button"
            className={`install-step-btn ${step === 1 ? "active" : testResult?.ok ? "done" : ""}`}
            onClick={() => setStep(1)}
          >
            <span className="install-step-num">{testResult?.ok && step > 1 ? "✓" : "1"}</span>
            <span>Database &amp; Google Cloud</span>
          </button>
          <button
            type="button"
            className={`install-step-btn ${step === 2 ? "active" : step > 2 ? "done" : ""}`}
            onClick={() => handleGoToStep(2)}
            disabled={!testResult?.ok}
          >
            <span className="install-step-num">{step > 2 ? "✓" : "2"}</span>
            <span>Backup Restore (Optional)</span>
          </button>
          <button
            type="button"
            className={`install-step-btn ${step === 3 ? "active" : ""}`}
            onClick={() => handleGoToStep(3)}
            disabled={!testResult?.ok}
          >
            <span className="install-step-num">3</span>
            <span>Create Super Admin</span>
          </button>
        </nav>

        {step === 1 && (
          <section className="install-grid">
            <div className="install-card">
              <h2>1. Select &amp; Connect Database Engine</h2>

              {((installStatus?.backendMissing && !backendConnectedOverride) || backendBannerOpen) && (
                <div className="install-sa-danger" style={{ marginBottom: 12 }}>
                  <div className="install-sa-danger-head">
                    <AlertTriangle size={18} />
                    <strong>Connect Your Standalone Backend API Server</strong>
                  </div>
                  <p style={{ margin: 0, fontSize: "0.9rem", lineHeight: 1.5 }}>
                    This frontend web page (<code>dist/</code>) needs your running <code>backend/</code> API server.
                    Deploy the standalone <code>backend/</code> folder on your Node.js server (<code>npm start</code> or{" "}
                    <code>./start-forever.sh</code>), then enter its API URL below (e.g.{" "}
                    <code>https://api.yourschool.com</code> or <code>http://YOUR_SERVER_IP:4003</code>):
                  </p>
                  <div style={{ display: "grid", gap: 8 }}>
                    <input
                      type="url"
                      placeholder="http://localhost:4003 or https://api.yourschool.com"
                      value={backendUrlInput}
                      onChange={(e) => {
                        setBackendConnectError("");
                        setBackendConnectOk("");
                        setBackendUrlInput(e.target.value);
                      }}
                    />
                    <div className="row-actions">
                      <button
                        type="button"
                        className="primary"
                        onClick={() => handleConnectBackendServer(backendUrlInput)}
                        disabled={backendConnectBusy || !backendUrlInput.trim()}
                      >
                        {backendConnectBusy && <div className="loader loader-small" role="status" aria-label="Loading" />}
                        {backendConnectBusy ? "Connecting..." : "Connect Backend Server"}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => handleConnectBackendServer("")}
                        disabled={backendConnectBusy}
                      >
                        {backendConnectBusy ? (
                          <div className="loader loader-small" role="status" aria-label="Loading" />
                        ) : (
                          <RefreshCw size={14} />
                        )}
                        Retry Same Origin ({currentOrigin})
                      </button>
                    </div>
                    {backendConnectError && <p className="error" style={{ margin: 0 }}>{backendConnectError}</p>}
                  </div>
                </div>
              )}

              {backendConnectOk && !backendBannerOpen && (
                <p className="success" style={{ marginBottom: 12 }}>{backendConnectOk}</p>
              )}

              <div style={{ display: "grid", gap: 6 }}>
                <small style={{ color: "var(--muted)", lineHeight: 1.4 }}>
                  Click one or more databases below. If you select more than one database, you must pick one{" "}
                  <strong>Default (Primary)</strong> database and all other selected databases will automatically be used
                  for <strong>Backup</strong>.
                </small>
                <div className="db-choice-grid">
                  {DB_PROVIDERS.map((item) => {
                    const isSelected = selectedProviders.includes(item.id);
                    const isDefault = defaultProvider === item.id;
                    const isBackup = isSelected && defaultProvider && defaultProvider !== item.id;
                    const needsChoice = isSelected && !defaultProvider && selectedProviders.length > 1;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`db-choice-card ${isSelected ? "selected" : ""}`}
                        onClick={() => toggleProvider(item.id)}
                      >
                        <div className="db-choice-card-head">
                          <strong>{item.name}</strong>
                          {isDefault && <span className="db-role-pill is-default">Default</span>}
                          {isBackup && <span className="db-role-pill is-backup">Backup</span>}
                          {needsChoice && <span className="db-role-pill is-pending">Pick Role</span>}
                        </div>
                        <small style={{ color: isSelected ? "var(--primary-strong)" : "var(--muted-strong)", fontWeight: 600 }}>
                          {item.badge}
                        </small>
                        <small>{item.desc}</small>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedProviders.length > 1 && (
                <div className={`install-default-picker ${!defaultProvider ? "needs-choice" : ""}`}>
                  <div style={{ display: "grid", gap: 3 }}>
                    <strong style={{ fontSize: "0.95rem" }}>
                      {defaultProvider
                        ? "Default (Primary) Database Assigned"
                        : "Choose Default (Primary) Database *"}
                    </strong>
                    <small style={{ color: "var(--muted)", lineHeight: 1.4 }}>
                      {defaultProvider
                        ? `${activeProviderMeta.name} is your Default (Primary) database. ${backupProviders.map((id) => DB_PROVIDERS.find((p) => p.id === id)?.name || id).join(", ")} will automatically receive Backup data.`
                        : "You selected multiple databases. Choose which one should be the Default (Primary) database — the remaining selected database(s) will automatically be used for Backup."}
                    </small>
                  </div>
                  <div className="install-default-options" role="radiogroup" aria-label="Choose Default Primary Database">
                    {selectedProviders.map((id) => {
                      const meta = DB_PROVIDERS.find((p) => p.id === id) || { id, name: id };
                      const isDef = defaultProvider === id;
                      return (
                        <label
                          key={id}
                          className={`install-default-option ${isDef ? "selected" : ""}`}
                        >
                          <input
                            type="radio"
                            name="defaultDbProvider"
                            value={id}
                            checked={isDef}
                            onChange={() => chooseDefaultProvider(id)}
                          />
                          <span>{meta.name}</span>
                          {isDef ? (
                            <span className="db-role-pill is-default">Default</span>
                          ) : defaultProvider ? (
                            <span className="db-role-pill is-backup">Backup</span>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {defaultProvider ? (
                <div style={{ display: "grid", gap: 14 }}>
                  {renderDbConfigSection(defaultProvider, { isDefault: true })}
                  {backupProviders.map((backupId) =>
                    renderDbConfigSection(backupId, { isDefault: false }),
                  )}
                </div>
              ) : (
                <div style={{ display: "grid", gap: 14 }}>
                  {selectedProviders.map((selId) =>
                    renderDbConfigSection(selId, { isDefault: false }),
                  )}
                </div>
              )}

              {defaultProvider && !selectedProviders.includes("firebase") && defaultProvider !== "firebase" && (
                <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, display: "grid", gap: 10 }}>
                  <label className="checkbox" style={{ display: "flex", alignItems: "center", gap: 8, flexDirection: "row", fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={pairFirestoreSync}
                      onChange={(e) => {
                        setTestResult(null);
                        setTestError("");
                        setPairFirestoreSync(e.target.checked);
                      }}
                    />
                    <span>Pair Cloud Firestore Sync with {activeProviderMeta.name} (Pull Old Firebase Data &amp; Keep Synced)</span>
                  </label>
                  {pairFirestoreSync && (() => {
                    const fbForm = getProviderForm("firebase");
                    return (
                      <div style={{ display: "grid", gap: 10, padding: 12, borderRadius: 10, border: "1px solid var(--line)", background: "rgba(15, 23, 42, 0.02)" }}>
                        <FieldHint>
                          Optional: Paste your existing Firebase project config below so {activeProviderMeta.name} + SQLite Backup sync with your old Cloud Firestore data cleanly. You can also connect or pull from Firestore later in Super Admin Settings.
                        </FieldHint>
                        <label>
                          Paste <code>firebaseConfig</code> snippet (auto-fills fields below)
                          <textarea
                            rows={3}
                            placeholder={'const firebaseConfig = {\n  apiKey: "...",\n  authDomain: "...",\n  projectId: "...",\n  appId: "..."\n};'}
                            value={fbForm.firebaseSnippet}
                            onChange={(e) => applyProviderFirebaseSnippet("firebase", e.target.value)}
                            style={{ fontFamily: "monospace", fontSize: "12px" }}
                          />
                        </label>
                        <div className="install-two-col">
                          <label>
                            Firebase API Key (apiKey)
                            <input
                              placeholder="AIzaSy..."
                              value={fbForm.firebaseConfig.apiKey}
                              onChange={(e) => updateProviderFirebaseField("firebase", "apiKey", e.target.value)}
                            />
                          </label>
                          <label>
                            Auth Domain (authDomain)
                            <input
                              placeholder="your-project.firebaseapp.com"
                              value={fbForm.firebaseConfig.authDomain}
                              onChange={(e) => updateProviderFirebaseField("firebase", "authDomain", e.target.value)}
                            />
                          </label>
                          <label>
                            Project ID (projectId)
                            <input
                              placeholder="your-project-id"
                              value={fbForm.firebaseConfig.projectId}
                              onChange={(e) => updateProviderFirebaseField("firebase", "projectId", e.target.value)}
                            />
                          </label>
                          <label>
                            App ID (appId)
                            <input
                              placeholder="1:1234567890:web:..."
                              value={fbForm.firebaseConfig.appId}
                              onChange={(e) => updateProviderFirebaseField("firebase", "appId", e.target.value)}
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, display: "grid", gap: 10 }}>
                <h2 style={{ fontSize: "1.02rem" }}>Google Cloud Console OAuth (for Google Sign-In)</h2>
                <label>
                  Google Cloud OAuth 2.0 Web Client ID (recommended)
                  <input
                    placeholder="123456789012-xxxxxxxxxxxxxxxx.apps.googleusercontent.com"
                    value={googleClientId}
                    onChange={(e) => {
                      setGoogleTestInfo(null);
                      setGoogleClientId(e.target.value);
                    }}
                  />
                  <FieldHint>
                    Where to find: console.cloud.google.com -&gt; APIs &amp; Services -&gt; Credentials -&gt; OAuth 2.0
                    Client IDs (Web application) -&gt; Client ID.
                  </FieldHint>
                </label>
                {googleClientId.trim() && (
                  <div style={{ display: "grid", gap: 8 }}>
                    <small style={{ color: "var(--muted)" }}>
                      Verify your Google Cloud OAuth Client ID before finishing installation:
                    </small>
                    <GoogleGsiButton
                      googleClientId={googleClientId.trim()}
                      onCredential={handleTestGoogleCredential}
                      onError={(msg) => setTestError(msg)}
                      text="continue_with"
                    />
                    {googleTestInfo && (
                      <p className="success">
                        Verified Google account: {googleTestInfo.email} ({googleTestInfo.name})
                      </p>
                    )}
                  </div>
                )}
              </div>

              {testError && <p className="error">{testError}</p>}
              {testResult?.ok && (
                <div style={{ display: "grid", gap: 8 }}>
                  <p className="success">
                    Connected cleanly to Default DB ({activeProviderMeta.name}) in {testResult.latencyMs}ms (
                    {defaultProvider === "firebase"
                      ? `Firebase Auth API verified • Firestore ${testResult.firestoreReachable ? "ready" : "checked"}`
                      : `permissions verified • ${testResult.existingTables || 0}/19 existing tables${testResult.databaseCreated ? " • local database created automatically" : ""}`}
                    {testResult.hasExistingUsers ? " • existing users detected" : ""}
                    {testResult.existingSuperAdminCount > 0
                      ? ` • ${testResult.existingSuperAdminCount} existing Super Admin(s) found`
                      : ""}
                    {Array.isArray(testResult.backupResults) && testResult.backupResults.length > 0
                      ? ` • Backup DB(s) verified: ${testResult.backupResults.map((b) => `${b.label} (${b.latencyMs}ms)`).join(", ")}`
                      : ""}
                    {testResult.firestoreSyncVerified && !selectedProviders.includes("firebase")
                      ? " • Cloud Firestore Sync verified"
                      : ""}).
                  </p>
                  {firebaseDomainMissing && (
                    <p className="notice" style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                      <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                      <span>
                        Domain <code>{currentHost}</code> is not listed yet under your Firebase Authentication{" "}
                        <strong>Authorized domains</strong>. Add it in Firebase Console -&gt; Authentication -&gt;
                        Settings -&gt; Authorized domains before testing Google Sign-In.
                      </span>
                    </p>
                  )}
                </div>
              )}

              <div className="install-footer-bar">
                <span />
                <div className="row-actions">
                  <button
                    type="button"
                    className={testResult?.ok ? "secondary" : "primary"}
                    onClick={handleTestConnection}
                    disabled={testBusy || (selectedProviders.length > 1 && !defaultProvider)}
                  >
                    {testBusy ? (
                      <div className="loader loader-small" role="status" aria-label="Loading" />
                    ) : (
                      <Database size={16} />
                    )}
                    {testBusy
                      ? "Testing connection(s)..."
                      : backupProviders.length > 0
                        ? `Test Default & ${backupProviders.length} Backup DB Connection(s)`
                        : "Test Database Connection (Required)"}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => handleGoToStep(2)}
                    disabled={!testResult?.ok || testBusy || !defaultProvider}
                  >
                    Next: Backup &amp; Restore
                  </button>
                </div>
              </div>
            </div>

            <aside style={{ display: "grid", gap: 16 }}>
              <div className="install-guide-box">
                <h3>{guide.title}</h3>
                <ol className="install-guide-list">
                  {guide.steps.map((text, idx) => (
                    <li key={idx}>{text}</li>
                  ))}
                </ol>
                <div className="install-guide-note">{guide.note}</div>
              </div>

              <div className="install-guide-box">
                <h3>Where to get Google Cloud Console OAuth (console.cloud.google.com)</h3>
                <ol className="install-guide-list">
                  <li>
                    Sign in to <strong>console.cloud.google.com</strong> and select or create your Cloud Project.
                  </li>
                  <li>
                    Go to <strong>APIs &amp; Services -&gt; OAuth consent screen</strong>, choose <strong>External</strong>,
                    fill in App Name and Support Email, and add scopes <code>email</code>, <code>profile</code>, and{" "}
                    <code>openid</code>.
                  </li>
                  <li>
                    Go to <strong>APIs &amp; Services -&gt; Credentials -&gt; Create Credentials -&gt; OAuth client ID</strong>{" "}
                    and pick Application type: <strong>Web application</strong>.
                  </li>
                  <li>
                    Under <strong>Authorized JavaScript origins</strong>, paste the exact URL(s) below:
                  </li>
                </ol>
                <CopySnippet label="Authorized JavaScript origin (Current Server URL)" value={currentOrigin} />
                {currentOrigin !== "http://localhost:3000" && (
                  <CopySnippet label="Authorized JavaScript origin (Localhost)" value="http://localhost:3000" />
                )}
                <CopySnippet label="Authorized Domain (for Firebase Auth / OAuth Branding)" value={currentHost} />
                <div className="install-guide-note">
                  Save the Web Client, copy the Client ID ending in <code>.apps.googleusercontent.com</code>, and paste
                  it on the left. Do not expose Client Secret in frontend forms.
                </div>
              </div>
            </aside>
          </section>
        )}

        {step === 2 && (
          <section className="install-grid">
            <div className="install-card">
              <h2>2. Restore Backup (Optional — Cross-Database Compatible)</h2>
              <p className="notice">
                Have a backup (.zip or .json) exported from Firebase, Neon, Supabase, PostgreSQL, MySQL, or SQLite?
                Upload it here so all 19 tables, exact record IDs, schools, classes, students, fee payments, payrolls,
                and PDF/Excel layouts are imported cleanly into {activeProviderMeta.name} during installation.
              </p>

              <div className="restore-header-row">
                <div>
                  <strong>Upload System or Database Backup (.zip / .json)</strong>
                  <small style={{ display: "block", color: "var(--muted)" }}>
                    Leave empty to initialize a clean empty database with 19 tables.
                  </small>
                </div>
                <label className="action-button secondary-button" style={{ cursor: backupBusy ? "not-allowed" : "pointer" }}>
                  {backupBusy ? (
                    <div className="loader loader-small" role="status" aria-label="Loading" />
                  ) : (
                    <Upload size={16} />
                  )}
                  {backupBusy ? "Inspecting archive..." : "Choose Backup File"}
                  <input
                    type="file"
                    accept=".zip,.json,application/zip,application/json"
                    onChange={handleSelectBackupFile}
                    disabled={backupBusy}
                    hidden
                  />
                </label>
              </div>

              {backupError && <p className="error">{backupError}</p>}

              {backupPreview && (
                <div className="restore-preview-box">
                  <div>
                    <strong>{backupPreview.filename}</strong>{" "}
                    <small>
                      ({backupPreview.backupType} backup • source: {backupPreview.sourceProvider} •{" "}
                      {backupPreview.totalDocuments} records)
                    </small>
                  </div>
                  <div className="restore-collection-grid">
                    {backupPreview.summary.map((item) => (
                      <div key={item.name} className="restore-collection-item">
                        <span>{item.name}</span>
                        <strong>{item.count}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="restore-mode-select">
                    <label>
                      <input
                        type="radio"
                        name="installRestoreMode"
                        value="merge"
                        checked={backupMode === "merge"}
                        onChange={() => setBackupMode("merge")}
                      />
                      Merge / Update by exact ID (Recommended)
                    </label>
                    <label>
                      <input
                        type="radio"
                        name="installRestoreMode"
                        value="replace"
                        checked={backupMode === "replace"}
                        onChange={() => setBackupMode("replace")}
                      />
                      Replace target tables cleanly
                    </label>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="secondary compact-button"
                      onClick={() => setBackupPreview(null)}
                    >
                      Clear Selected Backup
                    </button>
                  </div>
                </div>
              )}

              <div className="install-footer-bar">
                <button type="button" className="secondary" onClick={() => setStep(1)}>
                  Back to Database Setup
                </button>
                <button type="button" className="primary" onClick={() => handleGoToStep(3)}>
                  {hasExistingSuperAdmin ? "Next: Existing Super Admin" : "Next: Create Super Admin"}
                </button>
              </div>
            </div>

            <aside className="install-guide-box">
              <h3>Cross-Database ID Consistency</h3>
              <ol className="install-guide-list">
                <li>
                  Every document ID across all 19 tables (<code>schools</code>, <code>classes</code>,{" "}
                  <code>feeNames</code>, <code>feeTypes</code>, <code>bankAccounts</code>, <code>students</code>,{" "}
                  <code>payments</code>, <code>payrollEmployees</code>, <code>payrolls</code>, <code>users</code>,{" "}
                  <code>accessTokens</code>, layouts, and logs) is preserved identically.
                </li>
                <li>
                  Foreign relationships (<code>schoolId</code>, <code>classId</code>, <code>studentId</code>,{" "}
                  <code>feeTypeId</code>, <code>bankAccountId</code>) remain 100% consistent across Firebase, Neon,
                  Supabase, PostgreSQL, MySQL, and SQLite.
                </li>
                <li>
                  On Step 3, your Super Admin credentials are securely linked to your restored profile so you can log in
                  immediately after installation completes.
                </li>
              </ol>
            </aside>
          </section>
        )}

        {step === 3 && (
          <section className="install-grid">
            <div className="install-card">
              <h2>
                {hasExistingSuperAdmin
                  ? "3. Existing Super Admin Account Detected"
                  : "3. Create Initial Super Admin & Lock Installation"}
              </h2>

              {hasExistingSuperAdmin && (
                <div className="install-sa-alert">
                  <div className="install-sa-alert-head">
                    <ShieldCheck size={18} />
                    <span>
                      {detectedExistingAdmins.count} existing Super Admin account
                      {detectedExistingAdmins.count === 1 ? "" : "s"} found
                      {detectedExistingAdmins.fromLiveDb && detectedExistingAdmins.fromBackup
                        ? " (database & backup)"
                        : detectedExistingAdmins.fromBackup
                          ? " (in uploaded backup)"
                          : " (in database)"}
                    </span>
                  </div>
                  {detectedExistingAdmins.hints.length > 0 && (
                    <div className="install-sa-hints">
                      {detectedExistingAdmins.hints.map((hint) => (
                        <span key={hint} className="install-sa-hint-chip">
                          {hint}
                        </span>
                      ))}
                    </div>
                  )}
                  <small style={{ color: "var(--text-secondary)", lineHeight: 1.45 }}>
                    Do you know this existing Super Admin? Choose whether to keep their existing credentials untouched,
                    update/reset their account using their email, or add a separate Super Admin account.
                  </small>

                  <div className="install-sa-choice-list" role="radiogroup" aria-label="Existing Super Admin options">
                    <label className={`install-sa-choice ${existingAdminChoice === "keep_existing" ? "selected" : ""}`}>
                      <input
                        type="radio"
                        name="existingAdminChoice"
                        value="keep_existing"
                        checked={existingAdminChoice === "keep_existing"}
                        onChange={() => {
                          setExistingAdminChoice("keep_existing");
                          setInstallError("");
                        }}
                      />
                      <div className="install-sa-choice-body">
                        <strong>
                          <UserCheck size={15} />
                          Yes, I remember their credentials — keep account as-is
                        </strong>
                        <span>
                          Leave the existing Super Admin email, password, and Google link unchanged. Setup will finish
                          and redirect straight to the Sign-In page.
                        </span>
                      </div>
                    </label>

                    <label
                      className={`install-sa-choice ${existingAdminChoice === "update_existing" ? "selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="existingAdminChoice"
                        value="update_existing"
                        checked={existingAdminChoice === "update_existing"}
                        onChange={() => {
                          setExistingAdminChoice("update_existing");
                          setInstallError("");
                        }}
                      />
                      <div className="install-sa-choice-body">
                        <strong>
                          <RefreshCw size={15} />
                          Yes, I know their email — update account or reset forgotten password
                        </strong>
                        <span>
                          Verify ownership by entering their Super Admin email (or Google account), update profile
                          details, link Google, or set a brand-new password if you forgot the old one.
                        </span>
                      </div>
                    </label>

                    <label className={`install-sa-choice ${existingAdminChoice === "create_new" ? "selected" : ""}`}>
                      <input
                        type="radio"
                        name="existingAdminChoice"
                        value="create_new"
                        checked={existingAdminChoice === "create_new"}
                        onChange={() => {
                          setExistingAdminChoice("create_new");
                          setConfirmDeleteUnknownAdmins(false);
                          setInstallError("");
                        }}
                      />
                      <div className="install-sa-choice-body">
                        <strong>
                          <UserPlus size={15} />
                          Register my new Super Admin &amp; keep existing ones too
                        </strong>
                        <span>
                          Create an additional Super Admin account alongside the existing Super Admin(s), schools, and
                          database records.
                        </span>
                      </div>
                    </label>

                    <label className={`install-sa-choice ${existingAdminChoice === "replace_unknown" ? "selected" : ""}`}>
                      <input
                        type="radio"
                        name="existingAdminChoice"
                        value="replace_unknown"
                        checked={existingAdminChoice === "replace_unknown"}
                        onChange={() => {
                          setExistingAdminChoice("replace_unknown");
                          setConfirmDeleteUnknownAdmins(false);
                          setInstallError("");
                        }}
                      />
                      <div className="install-sa-choice-body">
                        <strong>
                          <Trash2 size={15} />
                          I don&apos;t know them — delete unknown existing Super Admin(s) &amp; create mine
                        </strong>
                        <span>
                          Remove the unknown Super Admin account(s) detected above and register your own new Super Admin
                          account instead (schools, students, payments, payrolls, and staff accounts stay intact).
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              )}

              {provider === "firebase" ? (
                existingAdminChoice === "keep_existing" ? (
                  <div style={{ display: "grid", gap: 14 }}>
                    {backupPreview ? (
                      <p className="notice">
                        Because you uploaded a backup to import into Firebase Firestore, sign in with your Firebase
                        Google Super Admin account below so Firestore permissions allow writing the restored data.
                      </p>
                    ) : (
                      <p className="notice">
                        Your existing Firebase Super Admin account will remain untouched. Complete installation below and
                        sign in with your remembered credentials on the login page.
                      </p>
                    )}

                    {backupPreview && (
                      <button
                        type="button"
                        className="primary"
                        onClick={() => handleFinishFirebaseWithGoogle("")}
                        disabled={installBusy}
                      >
                        {installBusy ? (
                          <div className="loader loader-small" role="status" aria-label="Loading" />
                        ) : (
                          <ShieldCheck size={17} />
                        )}
                        {installBusy ? "Restoring Backup & Completing..." : "Sign In with Existing Google & Restore"}
                      </button>
                    )}

                    {installError && <p className="error">{installError}</p>}

                    <div className="install-footer-bar">
                      <button type="button" className="secondary" onClick={() => setStep(2)} disabled={installBusy}>
                        Back to Backup
                      </button>
                      {!backupPreview && (
                        <button
                          type="button"
                          className="primary"
                          onClick={handleKeepExistingFirebaseInstall}
                          disabled={installBusy}
                        >
                          {installBusy ? (
                            <div className="loader loader-small" role="status" aria-label="Loading" />
                          ) : (
                            <UserCheck size={17} />
                          )}
                          {installBusy ? "Completing Install..." : "Keep Existing Super Admin & Go to Sign In"}
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div style={{ display: "grid", gap: 12 }}>
                    <div className="install-two-col">
                      <label>
                        {existingAdminChoice === "update_existing" ? "Updated Full Name (Optional)" : "Full Name *"}
                        <input
                          placeholder="School Director / Super Admin"
                          value={superAdmin.name}
                          onChange={(e) => setSuperAdmin({ ...superAdmin, name: e.target.value })}
                        />
                      </label>
                      <label>
                        Username
                        <input
                          placeholder="superadmin"
                          value={superAdmin.username}
                          onChange={(e) => setSuperAdmin({ ...superAdmin, username: e.target.value })}
                        />
                      </label>
                    </div>
                    {existingAdminChoice === "replace_unknown" && (
                      <div className="install-sa-danger">
                        <div className="install-sa-danger-head">
                          <Trash2 size={16} />
                          <span>Replace Unknown Super Admin(s)</span>
                        </div>
                        <small style={{ color: "var(--text-secondary)", lineHeight: 1.45 }}>
                          {detectedExistingAdmins.fromBackup && !detectedExistingAdmins.fromLiveDb
                            ? "Unknown Super Admin accounts from your uploaded backup will be excluded before import, leaving your new Google Super Admin as the sole Super Admin."
                            : "Live Firebase projects enforce Firestore ownership in Firebase Console. Remove unknown Super Admin accounts under Firebase Console -> Authentication & Firestore 'users' (and delete systemSettings/bootstrap) before claiming ownership below, or uncheck unknown backup admins during restore."}
                        </small>
                        <label className="install-checkbox-row">
                          <input
                            type="checkbox"
                            checked={confirmDeleteUnknownAdmins}
                            onChange={(e) => setConfirmDeleteUnknownAdmins(e.target.checked)}
                          />
                          <span>
                            I confirm removing the unknown existing Super Admin account(s) and replacing with my new account
                          </span>
                        </label>
                      </div>
                    )}
                    <p className="notice">
                      {existingAdminChoice === "update_existing"
                        ? "Sign in with the original Firebase Super Admin Google account to update its profile and lock installation. If you forgot an Email/Password password on Firebase Auth, use Sign In -> Forgot Password after connecting."
                        : "Firebase Firestore requires authenticating the Super Admin with Google so Firebase Security Rules can verify ownership of the initial bootstrap record."}
                    </p>
                    {googleClientId.trim() && (
                      <div style={{ display: "grid", gap: 6 }}>
                        <small style={{ color: "var(--muted)", fontWeight: 600 }}>
                          Option A: Google Cloud Console Sign-In (iframe-safe)
                        </small>
                        <GoogleGsiButton
                          googleClientId={googleClientId.trim()}
                          onCredential={(cred) => handleFinishFirebaseWithGoogle(cred)}
                          onError={(msg) => setInstallError(msg)}
                          text={existingAdminChoice === "update_existing" ? "continue_with" : "signup_with"}
                          disabled={installBusy}
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      className="primary"
                      onClick={() => handleFinishFirebaseWithGoogle("")}
                      disabled={installBusy}
                    >
                      {installBusy ? (
                        <div className="loader loader-small" role="status" aria-label="Loading" />
                      ) : (
                        <ShieldCheck size={17} />
                      )}
                      {installBusy
                        ? "Installing Firebase & Super Admin..."
                        : existingAdminChoice === "update_existing"
                          ? "Sign In & Update Super Admin with Google"
                          : "Create Super Admin with Google Popup"}
                    </button>
                    {installError && <p className="error">{installError}</p>}
                    <div className="install-footer-bar">
                      <button type="button" className="secondary" onClick={() => setStep(2)} disabled={installBusy}>
                        Back to Backup
                      </button>
                    </div>
                  </div>
                )
              ) : existingAdminChoice === "keep_existing" ? (
                <div style={{ display: "grid", gap: 14 }}>
                  <p className="notice">
                    Your existing Super Admin credentials remain unchanged. Clicking below saves the connection
                    {backupPreview ? " (and restores any non-conflicting backup records)" : ""}, locks this setup wizard,
                    and takes you straight to the Sign-In screen.
                  </p>

                  {installError && <p className="error">{installError}</p>}

                  <div className="install-footer-bar">
                    <button type="button" className="secondary" onClick={() => setStep(2)} disabled={installBusy}>
                      Back to Backup
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => handleFinishSqlInstall({ actionOverride: "keep_existing" })}
                      disabled={installBusy}
                    >
                      {installBusy ? (
                        <div className="loader loader-small" role="status" aria-label="Loading" />
                      ) : (
                        <UserCheck size={17} />
                      )}
                      {installBusy ? "Finalizing installation..." : "Keep Existing Super Admin & Go to Sign In"}
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: "grid", gap: 14 }}>
                  <div className="install-two-col">
                    <label>
                      {existingAdminChoice === "update_existing" ? "Updated Full Name (Optional)" : "Full Name *"}
                      <input
                        placeholder="School Director / Super Admin"
                        value={superAdmin.name}
                        onChange={(e) => setSuperAdmin({ ...superAdmin, name: e.target.value })}
                      />
                    </label>
                    <label>
                      {existingAdminChoice === "update_existing" ? "Updated Username (Optional)" : "Username"}
                      <input
                        placeholder="superadmin"
                        value={superAdmin.username}
                        onChange={(e) => setSuperAdmin({ ...superAdmin, username: e.target.value })}
                      />
                    </label>
                  </div>

                  <div className="install-two-col">
                    <label style={{ gridColumn: "1 / -1" }}>
                      {existingAdminChoice === "update_existing"
                        ? "Existing Super Admin Email Address *"
                        : "Super Admin Email *"}
                      <input
                        type="email"
                        placeholder="admin@yourschool.ac.tz"
                        value={superAdmin.email}
                        onChange={(e) => setSuperAdmin({ ...superAdmin, email: e.target.value })}
                      />
                      {existingAdminChoice === "update_existing" && (
                        <FieldHint>
                          Must match an existing Super Admin account email in your database or backup.
                        </FieldHint>
                      )}
                    </label>

                    {existingAdminChoice === "update_existing" && (
                      <label className="install-checkbox-row" style={{ gridColumn: "1 / -1" }}>
                        <input
                          type="checkbox"
                          checked={resetForgottenPassword}
                          onChange={(e) => setResetForgottenPassword(e.target.checked)}
                        />
                        <span>Set a new password (forgot old password or want to change password)</span>
                      </label>
                    )}

                    {existingAdminChoice === "replace_unknown" && (
                      <div className="install-sa-danger" style={{ gridColumn: "1 / -1" }}>
                        <div className="install-sa-danger-head">
                          <Trash2 size={16} />
                          <span>
                            Warning: {detectedExistingAdmins.count} existing Super Admin account
                            {detectedExistingAdmins.count === 1 ? "" : "s"} will be permanently deleted
                          </span>
                        </div>
                        <small style={{ color: "var(--text-secondary)", lineHeight: 1.45 }}>
                          Only unknown <code>super_admin</code> user records are deleted. All schools, classes, students,
                          fee payments, payrolls, and school staff accounts remain intact.
                        </small>
                        <label className="install-checkbox-row">
                          <input
                            type="checkbox"
                            checked={confirmDeleteUnknownAdmins}
                            onChange={(e) => setConfirmDeleteUnknownAdmins(e.target.checked)}
                          />
                          <span>
                            I do not recognize the existing Super Admin(s) — permanently delete them and replace with my
                            new Super Admin account
                          </span>
                        </label>
                      </div>
                    )}

                    {(existingAdminChoice === "create_new" ||
                      existingAdminChoice === "replace_unknown" ||
                      resetForgottenPassword) && (
                      <>
                        <label>
                          {existingAdminChoice === "update_existing"
                            ? "New Password (min. 8 characters) *"
                            : "Password (min. 8 characters) *"}
                          <input
                            type="password"
                            minLength={8}
                            placeholder="Strong password"
                            value={superAdmin.password}
                            onChange={(e) => setSuperAdmin({ ...superAdmin, password: e.target.value })}
                          />
                        </label>
                        <label>
                          {existingAdminChoice === "update_existing"
                            ? "Confirm New Password *"
                            : "Confirm Password *"}
                          <input
                            type="password"
                            minLength={8}
                            placeholder="Repeat password"
                            value={superAdmin.confirmPassword}
                            onChange={(e) => setSuperAdmin({ ...superAdmin, confirmPassword: e.target.value })}
                          />
                        </label>
                      </>
                    )}
                  </div>

                  {googleClientId.trim() && (
                    <div style={{ borderTop: "1px solid var(--line)", paddingTop: 12, display: "grid", gap: 8 }}>
                      <small style={{ color: "var(--muted)", fontWeight: 600 }}>
                        {existingAdminChoice === "update_existing"
                          ? "Or verify & link the matching Google Cloud OAuth account directly:"
                          : "Or link & install directly using your Google Cloud OAuth account:"}
                      </small>
                      {verifiedGoogleAdmin ? (
                        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                          <span className="success" style={{ margin: 0 }}>
                            <CheckCircle2 size={14} style={{ verticalAlign: "middle", marginRight: 6 }} />
                            Google ready: {verifiedGoogleAdmin.email}
                          </span>
                          <button
                            type="button"
                            className="action-button primary"
                            onClick={() =>
                              handleFinishSqlInstall({
                                actionOverride: existingAdminChoice,
                                useGoogleAdmin: true,
                              })
                            }
                            disabled={installBusy}
                          >
                            {installBusy ? (
                              <div className="loader loader-small" role="status" aria-label="Loading" />
                            ) : (
                              <KeyRound size={15} />
                            )}
                            {installBusy
                              ? "Completing Install..."
                              : existingAdminChoice === "update_existing"
                                ? "Update Existing Account with Google"
                                : "Finish Install with Verified Google"}
                          </button>
                        </div>
                      ) : (
                        <GoogleGsiButton
                          googleClientId={googleClientId.trim()}
                          onCredential={async (cred) => {
                            await handleTestGoogleCredential(cred);
                          }}
                          onError={(msg) => setInstallError(msg)}
                          text={existingAdminChoice === "update_existing" ? "continue_with" : "signup_with"}
                          disabled={installBusy}
                        />
                      )}
                    </div>
                  )}

                  {installError && <p className="error">{installError}</p>}

                  <div className="install-footer-bar">
                    <button type="button" className="secondary" onClick={() => setStep(2)} disabled={installBusy}>
                      Back to Backup
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        handleFinishSqlInstall({
                          actionOverride: existingAdminChoice,
                          useGoogleAdmin: false,
                        })
                      }
                      disabled={installBusy}
                    >
                      {installBusy ? (
                        <div className="loader loader-small" role="status" aria-label="Loading" />
                      ) : (
                        <ShieldCheck size={17} />
                      )}
                      {installBusy
                        ? "Saving configuration & locking setup..."
                        : existingAdminChoice === "update_existing"
                          ? `Update Super Admin & Finish ${activeProviderMeta.name} Setup`
                          : existingAdminChoice === "replace_unknown"
                            ? `Delete Unknown Super Admin(s) & Create Mine`
                            : `Install ${activeProviderMeta.name} & Create Super Admin`}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <aside className="install-guide-box">
              <h3>Installation Summary</h3>
              <ul className="install-guide-list" style={{ listStyle: "none", paddingLeft: 0 }}>
                <li>
                  <strong>Server Origin:</strong> {currentOrigin}
                </li>
                <li>
                  <strong>Default (Primary) Database:</strong> {activeProviderMeta.name} ({activeProviderMeta.badge})
                </li>
                <li>
                  <strong>Backup Database(s):</strong>{" "}
                  {backupProviders.length > 0
                    ? `${backupProviders.map((id) => DB_PROVIDERS.find((p) => p.id === id)?.name || id).join(", ")} + Local SQLite Backup`
                    : "Local SQLite Backup & Failover"}
                </li>
                <li>
                  <strong>Connection Status:</strong> Verified live
                </li>
                <li>
                  <strong>Google Cloud OAuth:</strong>{" "}
                  {googleClientId.trim() ? "Configured for Google Sign-In" : "Not set (can be added later by Super Admin)"}
                </li>
                <li>
                  <strong>Backup Restore:</strong>{" "}
                  {backupPreview
                    ? `${backupPreview.filename} (${backupPreview.totalDocuments} records, mode: ${backupMode})`
                    : "Fresh installation (no backup selected)"}
                </li>
                <li>
                  <strong>Security &amp; Lock:</strong> Credentials are encrypted with AES-256-GCM on this server, Super
                  Admin passwords use salted scrypt hashing, and this installer locks permanently after completion.
                </li>
              </ul>
            </aside>
          </section>
        )}
      </div>
    </main>
  );
}
