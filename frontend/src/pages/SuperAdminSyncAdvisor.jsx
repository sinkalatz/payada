import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Database, KeyRound, RefreshCw } from "lucide-react";
import { collection, executeApprovedDatabaseSync, getCurrentSyncProgress, scanAllDatabasesForSuperAdmin, subscribeSyncProgress } from "../services/dbClient";
import { Loader, Modal, SyncProgressCard } from "../components/UiPrimitives";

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

export function SuperAdminSyncAdvisor({ profile }) {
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

