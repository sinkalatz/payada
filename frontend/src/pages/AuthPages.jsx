import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, BadgeDollarSign, Check, CircleDollarSign, Download, GraduationCap, KeyRound, LogOut, Server, ShieldCheck, TrendingUp, UsersRound } from "lucide-react";
import { GoogleAuthProvider, createUserWithEmailAndPassword, deleteUser, signInWithCredential, signInWithEmailAndPassword, signInWithPopup, updateProfile } from "firebase/auth";
import {
  collection,
  db,
  deleteDoc,
  doc,
  getConfiguredBackendUrl,
  getDoc,
  isBackendApiFailed,
  loginWithFirebaseIdToken,
  loginWithGoogleCredential,
  loginWithSqlPassword,
  registerWithSqlPassword,
  serverTimestamp,
  setDoc,
  subscribeBackendApiFailure,
  testBackendConnection,
  unifiedSignOut,
  updateDoc,
  verifySchoolAccessToken,
} from "../services/dbClient";
import { auth, isFirebaseReady } from "../services/firebase";
import { readSessionEndedNotice } from "../router";
import BrandMark from "../components/BrandMark";
import { GoogleGsiButton } from "../components/InstallWizard";
import { Loader, LoadingOverlay } from "../components/UiPrimitives";
import {
  TOKEN_WINDOW_MS,
  BOOTSTRAP_SETTINGS_ID,
  currentYear,
  canAccessPayrollModule,
  tokenDeadline,
  parseTimestampMs,
  formatCountdown,
  roleLabel,
  recordActivity,
  logoutUser,
} from "../utils/appHelpers";

export function ModuleChooser({ user, profile, onChoose }) {
  const [signingOut, setSigningOut] = useState(false);
  const canUsePayroll = canAccessPayrollModule(profile);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutUser("manual", profile?.docId || profile?.uid || user?.uid || "");
    } finally {
      setSigningOut(false);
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
            <button className="action-button secondary-button" disabled={signingOut} onClick={handleSignOut}>
              {signingOut ? <Loader small /> : <LogOut size={17} />}
              {signingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </header>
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


export function AuthScreen({ installStatus, installNotice = "", onRefreshInstallStatus, initialMode = "signin", onModeChange }) {
  const [mode, setMode] = useState(() => (initialMode === "signup" ? "signup" : "signin"));
  const [form, setForm] = useState({ name: "", username: "", email: "", password: "", tokenCode: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sessionEndedNotice = readSessionEndedNotice();
  const [bootstrapReady, setBootstrapReady] = useState(null);
  const [showApiConfig, setShowApiConfig] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState(() => getConfiguredBackendUrl());
  const [apiBusy, setApiBusy] = useState(false);
  const [apiMsg, setApiMsg] = useState({ type: "", text: "" });
  const [apiFailed, setApiFailed] = useState(() => Boolean(installStatus?.backendMissing || isBackendApiFailed()));

  useEffect(() => {
    setMode(initialMode === "signup" ? "signup" : "signin");
  }, [initialMode]);

  useEffect(() => {
    if (!busy) return undefined;
    const timer = setTimeout(() => {
      setBusy(false);
    }, 12000);
    return () => clearTimeout(timer);
  }, [busy]);

  useEffect(() => {
    if (installStatus?.backendMissing) {
      setApiFailed(true);
    }
    return subscribeBackendApiFailure((state) => {
      setApiFailed(Boolean(state?.failed || installStatus?.backendMissing));
    });
  }, [installStatus?.backendMissing]);

  const activeProvider = installStatus?.provider || "none";
  const isSqlProvider = activeProvider !== "firebase" && activeProvider !== "none";
  const googleClientId = installStatus?.googleClientId || "";

  useEffect(() => {
    let active = true;
    getDoc(doc(db, "systemSettings", BOOTSTRAP_SETTINGS_ID))
      .then((snap) => {
        if (active) setBootstrapReady(snap.exists());
      })
      .catch((err) => {
        if (active) {
          setBootstrapReady(true);
          if (err?.backendUnreachable || Number(err?.status) >= 502) {
            setApiFailed(true);
          }
        }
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
    let succeeded = false;
    try {
      if (isSqlProvider) {
        if (mode === "signup") {
          await registerWithSqlPassword({
            name: form.name,
            username: form.username,
            email,
            password: form.password,
            tokenCode: form.tokenCode.trim().toUpperCase(),
          });
          succeeded = true;
        } else {
          try {
            await loginWithSqlPassword({ email, password: form.password });
            succeeded = true;
          } catch (sqlErr) {
            if (sqlErr?.status === 401 && hasFirebaseAuth) {
              try {
                const fbCred = await signInWithEmailAndPassword(auth, email, form.password);
                const fbIdToken = await fbCred.user.getIdToken();
                await loginWithFirebaseIdToken({ idToken: fbIdToken, password: form.password });
                succeeded = true;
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
        const normalizedToken = form.tokenCode.trim().toUpperCase();
        const credential = await createUserWithEmailAndPassword(auth, email, form.password);
        try {
          if (normalizedToken) {
            const tokenSnap = await getDoc(doc(db, "accessTokens", normalizedToken));
            if (!tokenSnap.exists() || tokenSnap.data()?.status !== "active") {
              throw new Error("Invalid or already used access token.");
            }
            const expMs = parseTimestampMs(tokenSnap.data()?.expiresAt);
            if (expMs > 0 && expMs <= Date.now()) {
              throw new Error("Access token has expired. Ask your admin to generate a new one.");
            }
          }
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
          if (normalizedToken) {
            const verifyRes = await verifySchoolAccessToken({
              code: normalizedToken,
              user: credential.user,
              profile: { uid: credential.user.uid, email },
            });
            recordActivity({
              action: "auth.token_verified",
              actor: { uid: credential.user.uid, email },
              schoolId: verifyRes.schoolId || null,
              entity: "accessTokens",
              entityId: normalizedToken,
              details: { tokenCode: normalizedToken, duringRegistration: true },
            });
          }
          succeeded = true;
        } catch (regErr) {
          await deleteUser(credential.user).catch(() => {});
          throw regErr;
        }
      } else {
        if (!auth) throw new Error("Firebase is not configured.");
        await signInWithEmailAndPassword(auth, email, form.password);
        succeeded = true;
      }
    } catch (err) {
      console.error("Email sign-in failed", err);
      if (err?.backendUnreachable || Number(err?.status) >= 502) {
        setApiFailed(true);
      }
      setError(formatAuthError(err));
    } finally {
      if (!succeeded) {
        setBusy(false);
      }
    }
  }

  async function handleGoogleCredential(credential) {
    setError("");
    setBusy(true);
    let succeeded = false;
    try {
      if (isSqlProvider) {
        await loginWithGoogleCredential(credential);
        succeeded = true;
      } else {
        if (!auth) throw new Error("Firebase is not configured.");
        await signInWithCredential(auth, GoogleAuthProvider.credential(credential));
        succeeded = true;
      }
    } catch (err) {
      console.error("Google OAuth sign-in failed", err);
      if (err?.backendUnreachable || Number(err?.status) >= 502) {
        setApiFailed(true);
      }
      setError(formatAuthError(err));
    } finally {
      if (!succeeded) {
        setBusy(false);
      }
    }
  }

  async function googleSignin() {
    setError("");
    setBusy(true);
    let succeeded = false;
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
      succeeded = true;
    } catch (err) {
      console.error("Google sign-in failed", err);
      setError(formatAuthError(err));
    } finally {
      if (!succeeded) {
        setBusy(false);
      }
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

      <section className="auth-panel" style={{ position: "relative" }}>
        <LoadingOverlay
          active={busy || apiBusy}
          label={
            apiBusy
              ? "Connecting to Backend API..."
              : mode === "signup"
                ? "Creating your account..."
                : "Signing in & opening workspace..."
          }
          sublabel="Please wait while we verify your session"
        />
        <div className="tabs">
          <button
            type="button"
            className={mode === "signin" ? "active" : ""}
            onClick={() => {
              setMode("signin");
              setError("");
              onModeChange?.("signin");
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            className={mode === "signup" ? "active" : ""}
            onClick={() => {
              setMode("signup");
              setError("");
              onModeChange?.("signup");
            }}
            disabled={firstInstall}
          >
            Register
          </button>
        </div>

        {installNotice && !error && <p className="success">{installNotice}</p>}
        {!installNotice && !error && mode === "signin" && sessionEndedNotice && (
          <p className="notice">
            {sessionEndedNotice.reason === "idle_timeout"
              ? "Your session ended due to inactivity. Sign in again to return to your last page."
              : sessionEndedNotice.reason === "pc_locked"
                ? "Your session ended automatically because your PC/screen was locked or asleep. Sign in again to return to your last page."
                : sessionEndedNotice.reason === "max_session_expired"
                  ? "Your maximum session duration expired. Sign in again to return to your last page."
                  : sessionEndedNotice.reason === "admin_revoked"
                    ? "Your session was ended by an administrator. Sign in again to continue."
                    : sessionEndedNotice.reason === "browser_closed"
                      ? "Your session ended because the browser window was closed. Sign in again to return to your last page."
                      : sessionEndedNotice.reason === "session_revoked"
                        ? "Your session ended because this account signed in on another device."
                        : "Your session ended. Sign in again to return to your last page."}
          </p>
        )}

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
          {mode === "signup" && (
            <label>
              Access token (from admin — optional to verify now)
              <input
                maxLength={12}
                placeholder="e.g. A7K9M2PQ"
                value={form.tokenCode}
                onChange={(e) => setForm({ ...form, tokenCode: e.target.value.toUpperCase() })}
              />
            </label>
          )}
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

        {(apiFailed || showApiConfig) && (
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
                  placeholder="https://api.yourschool.com or http://YOUR_SERVER:4003"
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
                        setApiFailed(false);
                        setApiMsg({
                          type: "success",
                          text: `Connected to ${res.baseUrl || "Same Origin"} (${res.latencyMs}ms).`,
                        });
                        await onRefreshInstallStatus?.();
                      } catch (err) {
                        setApiFailed(true);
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
                          setApiFailed(false);
                          setApiMsg({ type: "success", text: `Reset to Same Origin (${res.latencyMs}ms).` });
                          await onRefreshInstallStatus?.();
                        } catch (err) {
                          setApiFailed(true);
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
        )}
      </section>
    </main>
  );
}

export function formatAuthError(error) {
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

export function TokenGate({ user, profile }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(TOKEN_WINDOW_MS);
  const deletingRef = useRef(false);
  const fallbackDeadlineRef = useRef(Date.now() + TOKEN_WINDOW_MS);
  const targetUserDocId = profile?.docId || profile?.uid || user.uid;

  useEffect(() => {
    if (profile?.status !== "pending_token") return undefined;

    const explicitEnd = parseTimestampMs(profile.tokenDeadlineAt);
    if (!explicitEnd && !deletingRef.current) {
      fallbackDeadlineRef.current = Date.now() + TOKEN_WINDOW_MS;
      updateDoc(doc(db, "users", targetUserDocId), {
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
        await removeUnverifiedAccount(targetUserDocId);
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [profile?.status, profile?.tokenDeadlineAt, targetUserDocId]);

  async function removeUnverifiedAccount(uid) {
    try {
      await deleteDoc(doc(db, "users", uid));
      if (user.isCustomSession) {
        await unifiedSignOut();
      } else {
        await deleteUser(user);
      }
    } catch {
      deletingRef.current = false;
      setError("Your token time has expired. Please sign out and contact the administrator if the account remains visible.");
    }
  }

  async function verifyToken(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await verifySchoolAccessToken({ code, user, profile });
      recordActivity({
        action: "auth.token_verified",
        actor: { ...profile, uid: targetUserDocId, email: user.email },
        schoolId: result.schoolId || null,
        entity: "accessTokens",
        entityId: result.code,
        details: { tokenCode: result.code },
      });
    } catch (err) {
      setError(err?.message || "Failed to verify access token.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="pending">
      <div className="pending-card" style={{ position: "relative" }}>
        <LoadingOverlay
          active={busy}
          label="Verifying access token..."
          sublabel="Confirming your school access"
        />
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
        <button className="action-button secondary-button" disabled={busy} onClick={() => logoutUser("manual", targetUserDocId)}>Sign out</button>
      </div>
    </main>
  );
}

export function PendingApproval({ profile, tokenVerified = false }) {
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutUser("manual", profile?.docId || profile?.uid || "");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <main className="pending">
      <div className="pending-card">
        <div className="pending-icon"><ShieldCheck size={32} /></div>
        <h1>{tokenVerified ? "Token accepted" : "Account pending approval"}</h1>
        <p>{tokenVerified ? "An administrator must now assign your role before you can use the system." : "An administrator must approve this account and assign it to a school before you can use the system."}</p>
        <p className="muted">{profile?.email}</p>
        <button className="action-button secondary-button" disabled={signingOut} onClick={handleSignOut}>
          {signingOut ? <Loader small /> : <LogOut size={16} />}
          {signingOut ? "Signing out..." : "Sign out"}
        </button>
      </div>
    </main>
  );
}

