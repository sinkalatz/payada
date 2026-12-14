import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Download, FileCode2, GitBranch, Link2, RefreshCw, Server } from "lucide-react";
import { fetchGitUpdateStatus, pullGitSystemUpdates, saveGitUpdateConfig } from "../services/dbClient";
import { recordActivity } from "../utils/appHelpers";
import { Loader, LoadingOverlay, Modal } from "./UiPrimitives";

function formatShortDate(iso) {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString();
}

function areaLabel(area) {
  if (area === "frontend") return "Frontend / Dist";
  if (area === "backend") return "Backend";
  return "Root / Config";
}

function statusLetterLabel(code) {
  const c = String(code || "M").toUpperCase();
  if (c === "A") return "Added";
  if (c === "D") return "Deleted";
  if (c === "R") return "Renamed";
  return "Modified";
}

export function GitUpdatePanelContent({
  profile,
  initialStatus = null,
  onStatusChange,
  autoCheckOnMount = false,
}) {
  const isSuper = profile?.role === "super_admin" && profile?.status === "approved";
  const [status, setStatus] = useState(initialStatus);
  const [repoUrlInput, setRepoUrlInput] = useState(
    () => initialStatus?.configuredRepoUrl || initialStatus?.remoteUrlMasked || "",
  );
  const [branchInput, setBranchInput] = useState(
    () => initialStatus?.configuredBranch || initialStatus?.branch || "",
  );
  const [savingConfig, setSavingConfig] = useState(false);
  const [checking, setChecking] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [pullResult, setPullResult] = useState(null);
  const [error, setError] = useState("");
  const [configNotice, setConfigNotice] = useState("");

  useEffect(() => {
    if (initialStatus && !status) {
      setStatus(initialStatus);
    }
  }, [initialStatus, status]);

  useEffect(() => {
    const nextUrl = status?.configuredRepoUrl || status?.remoteUrlMasked || "";
    const nextBranch = status?.configuredBranch || status?.branch || "";
    if (nextUrl && !repoUrlInput) {
      setRepoUrlInput(nextUrl);
    }
    if (nextBranch && !branchInput) {
      setBranchInput(nextBranch);
    }
  }, [status?.configuredRepoUrl, status?.remoteUrlMasked, status?.configuredBranch, status?.branch]);

  const handleCheckUpdates = useCallback(async () => {
    if (!isSuper || savingConfig || checking || pulling) return;
    setChecking(true);
    setError("");
    setConfigNotice("");
    try {
      const next = await fetchGitUpdateStatus({ fetchRemote: true });
      setStatus(next);
      onStatusChange?.(next);
    } catch (err) {
      setError(err?.message || "Failed to check Git updates.");
    } finally {
      setChecking(false);
    }
  }, [isSuper, savingConfig, checking, pulling, onStatusChange]);

  useEffect(() => {
    if (isSuper && autoCheckOnMount) {
      handleCheckUpdates();
    } else if (isSuper && !initialStatus) {
      fetchGitUpdateStatus({ fetchRemote: false })
        .then((next) => {
          if (next && typeof next === "object") {
            setStatus(next);
            onStatusChange?.(next);
          }
        })
        .catch(() => {});
    }
  }, [isSuper, autoCheckOnMount]);

  async function handleSaveGitLink(event) {
    event.preventDefault();
    if (!isSuper || savingConfig || checking || pulling) return;
    setSavingConfig(true);
    setError("");
    setConfigNotice("");
    setPullResult(null);
    try {
      const next = await saveGitUpdateConfig({
        repoUrl: repoUrlInput.trim(),
        branch: branchInput.trim(),
      });
      setStatus(next);
      if (next?.configuredRepoUrl) setRepoUrlInput(next.configuredRepoUrl);
      if (next?.configuredBranch || next?.branch) setBranchInput(next.configuredBranch || next.branch);
      onStatusChange?.(next);
      setConfigNotice("Git link saved and fetched successfully.");
      recordActivity({
        action: "system.git_link_saved",
        actor: profile,
        schoolId: "",
        entity: "system",
        entityId: "git",
        details: {
          remoteUrlMasked: next?.remoteUrlMasked || "",
          branch: next?.branch || "",
        },
      });
    } catch (err) {
      setError(err?.message || "Failed to save Git link.");
    } finally {
      setSavingConfig(false);
    }
  }

  async function handlePullUpdates() {
    if (!isSuper || savingConfig || checking || pulling) return;
    setPulling(true);
    setError("");
    setConfigNotice("");
    setPullResult(null);
    try {
      const res = await pullGitSystemUpdates();
      setPullResult(res);
      if (res?.updated) {
        recordActivity({
          action: "system.git_updated",
          actor: profile,
          schoolId: "",
          entity: "system",
          entityId: res.currentCommit?.shortHash || "git",
          details: {
            branch: res.branch,
            previousCommit: res.previousCommit?.shortHash || "",
            currentCommit: res.currentCommit?.shortHash || "",
            changedFilesCount: res.changedFilesCount || 0,
            rebuiltFrontend: Boolean(res.rebuiltFrontend),
            backendUpdated: Boolean(res.backendUpdated),
          },
        });
      }
      const refreshed = await fetchGitUpdateStatus({ fetchRemote: false }).catch(() => null);
      if (refreshed) {
        setStatus(refreshed);
        onStatusChange?.(refreshed);
      }
    } catch (err) {
      setError(err?.message || "Failed to pull updates from Git.");
    } finally {
      setPulling(false);
    }
  }

  const changedFiles = useMemo(
    () => (Array.isArray(status?.changedFiles) ? status.changedFiles : []),
    [status?.changedFiles],
  );

  if (!isSuper) return null;

  const busy = savingConfig || checking || pulling;
  const overlayLabel = savingConfig
    ? "Connecting & checking Git repository..."
    : pulling
      ? "Pulling updated files & rebuilding dist/..."
      : "Fetching changes from Git...";
  const overlaySublabel = pulling
    ? "Applying backend & frontend updates while keeping runtime config safe"
    : "Comparing local files with the remote Git branch";

  return (
    <div style={{ display: "grid", gap: 12, position: "relative" }}>
      <LoadingOverlay active={busy} label={overlayLabel} sublabel={overlaySublabel} />

      <div className="restore-header-row">
        <div>
          <strong>System Updates via Git (Super Admin Only)</strong>
          <small>
            Add your Git repository link, fetch changed files (frontend/dist &amp; backend), and apply updates cleanly.
          </small>
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="action-button secondary-button"
            onClick={handleCheckUpdates}
            disabled={busy}
          >
            {checking ? <Loader small /> : <RefreshCw size={15} />}
            {checking ? "Checking Git..." : "Check Updates"}
          </button>
          <button
            type="button"
            className="primary"
            onClick={handlePullUpdates}
            disabled={busy || !status?.gitAvailable}
          >
            {pulling ? <Loader small /> : <Download size={15} />}
            {pulling
              ? "Updating System..."
              : status?.hasUpdates
                ? `Apply Updates (${changedFiles.length || status.behindCount})`
                : "Apply / Sync Updates"}
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSaveGitLink}
        className="restore-preview-box"
        style={{ background: "#f8fafc", display: "grid", gap: 10 }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Link2 size={15} />
          <strong style={{ fontSize: 13 }}>Git Repository Link</strong>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(220px, 1fr) minmax(130px, 180px) auto",
            gap: 8,
            alignItems: "end",
          }}
        >
          <label style={{ margin: 0 }}>
            Repository URL
            <input
              type="url"
              required
              placeholder="https://github.com/sinkalatz/payada.git"
              value={repoUrlInput}
              onChange={(e) => setRepoUrlInput(e.target.value)}
              disabled={busy}
            />
          </label>
          <label style={{ margin: 0 }}>
            Branch (optional)
            <input
              type="text"
              placeholder="main"
              value={branchInput}
              onChange={(e) => setBranchInput(e.target.value)}
              disabled={busy}
            />
          </label>
          <button type="submit" className="primary" disabled={busy || !repoUrlInput.trim()}>
            {savingConfig ? <Loader small /> : <Link2 size={15} />}
            {savingConfig ? "Saving..." : "Save & Fetch"}
          </button>
        </div>
        {configNotice && (
          <p className="success" style={{ margin: 0 }}>
            {configNotice}
          </p>
        )}
      </form>

      {status && !status.gitAvailable && (
        <div className="notice" style={{ margin: 0 }}>
          {status.reason || "Git repository is not available on this server."}
        </div>
      )}

      {status && status.gitAvailable && (
        <div className="restore-preview-box" style={{ background: "#f8fafc" }}>
          <div className="restore-header-row">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <GitBranch size={16} />
              <strong>
                {status.branch} ({status.remote})
              </strong>
              {status.remoteUrlMasked ? <code style={{ fontSize: 12 }}>{status.remoteUrlMasked}</code> : null}
            </div>
            <span className={`status-pill ${status.hasUpdates ? "partial" : "paid"}`}>
              {status.hasUpdates
                ? `${changedFiles.length ? `${changedFiles.length} File(s)` : `${status.behindCount} Commit(s)`} Updated`
                : "Up to Date"}
            </span>
          </div>

          <div style={{ fontSize: 13, display: "grid", gap: 4 }}>
            {status.currentCommit && (
              <div>
                <strong>Current Version:</strong>{" "}
                <code>{status.currentCommit.shortHash}</code> — {status.currentCommit.subject}
                {status.currentCommit.date ? ` (${formatShortDate(status.currentCommit.date)})` : ""}
              </div>
            )}
            {status.latestRemoteCommit && status.hasUpdates && (
              <div>
                <strong>Latest on Git:</strong>{" "}
                <code>{status.latestRemoteCommit.shortHash}</code> — {status.latestRemoteCommit.subject}
              </div>
            )}
            {status.checkedAt && (
              <div className="muted" style={{ fontSize: 12 }}>
                Last checked: {formatShortDate(status.checkedAt)}
                {status.hasLocalChanges ? ` • ${status.dirtyFilesCount} uncommitted local file(s)` : ""}
              </div>
            )}
          </div>

          {status.fetchError && (
            <p className="error" style={{ margin: 0 }}>
              Remote check error: {status.fetchError}
            </p>
          )}

          {changedFiles.length > 0 && (
            <div style={{ display: "grid", gap: 8, marginTop: 4 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <strong style={{ fontSize: 12 }}>Files Updated on Git ({changedFiles.length}):</strong>
                {status.frontendFilesCount > 0 && (
                  <span className="status-pill partial">
                    Frontend / Dist: {status.frontendFilesCount}
                  </span>
                )}
                {status.backendFilesCount > 0 && (
                  <span className="status-pill partial">
                    Backend: {status.backendFilesCount}
                  </span>
                )}
                {status.otherFilesCount > 0 && (
                  <span className="status-pill">
                    Config: {status.otherFilesCount}
                  </span>
                )}
              </div>
              <div
                style={{
                  maxHeight: 190,
                  overflowY: "auto",
                  display: "grid",
                  gap: 4,
                  padding: "8px 10px",
                  background: "#ffffff",
                  borderRadius: 8,
                  border: "1px solid #e2e8f0",
                  fontSize: 12,
                }}
              >
                {changedFiles.map((file) => (
                  <div
                    key={file.path}
                    style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between" }}
                  >
                    <div style={{ display: "flex", gap: 6, alignItems: "center", minWidth: 0 }}>
                      <FileCode2 size={13} />
                      <code style={{ fontWeight: 700 }}>{file.status}</code>
                      <span style={{ overflowWrap: "anywhere" }}>{file.path}</span>
                    </div>
                    <span className="muted" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                      {areaLabel(file.area)} · {statusLetterLabel(file.status)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {Array.isArray(status.incomingCommits) && status.incomingCommits.length > 0 && (
            <div style={{ display: "grid", gap: 6, marginTop: 4 }}>
              <strong style={{ fontSize: 12 }}>Incoming Commits ({status.incomingCommits.length}):</strong>
              <div
                style={{
                  maxHeight: 150,
                  overflowY: "auto",
                  display: "grid",
                  gap: 4,
                  padding: "8px 10px",
                  background: "#ffffff",
                  borderRadius: 8,
                  border: "1px solid #e2e8f0",
                  fontSize: 12,
                }}
              >
                {status.incomingCommits.map((c) => (
                  <div key={c.hash} style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                    <code>{c.shortHash}</code>
                    <span style={{ flex: 1 }}>{c.subject}</span>
                    {c.author ? <span className="muted">{c.author}</span> : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {pullResult && (
        <div className="restore-preview-box" style={{ borderColor: "#86efac", background: "#f0fdf4" }}>
          <div className="restore-header-row">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <CheckCircle2 size={17} color="#16a34a" />
              <strong>{pullResult.summary}</strong>
            </div>
            {(pullResult.rebuiltFrontend || pullResult.distUpdated) && (
              <button
                type="button"
                className="primary compact-button"
                onClick={() => window.location.reload()}
              >
                <RefreshCw size={14} />
                Reload App Now
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {pullResult.distUpdated && (
              <span className="status-pill paid">Frontend dist/ Updated</span>
            )}
            {pullResult.backendUpdated && (
              <span className="status-pill partial">
                <Server size={12} /> Backend Updated {pullResult.restartRequired ? "(Restart Recommended)" : ""}
              </span>
            )}
          </div>
          {Array.isArray(pullResult.steps) && pullResult.steps.length > 0 && (
            <ul style={{ margin: "4px 0 0 18px", padding: 0, fontSize: 12 }}>
              {pullResult.steps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && (
        <p className="error" style={{ margin: 0 }}>
          {error}
        </p>
      )}
    </div>
  );
}

export function GitUpdateCard(props) {
  if (props?.profile?.role !== "super_admin" || props?.profile?.status !== "approved") {
    return null;
  }
  return (
    <div className="backup-restore-card">
      <GitUpdatePanelContent {...props} />
    </div>
  );
}

export function GitUpdateModal({ isOpen, onClose, profile, initialStatus, onStatusChange }) {
  if (!isOpen || profile?.role !== "super_admin" || profile?.status !== "approved") {
    return null;
  }
  return (
    <Modal title="System Updates (Git)" onClose={onClose}>
      <GitUpdatePanelContent
        profile={profile}
        initialStatus={initialStatus}
        onStatusChange={onStatusChange}
        autoCheckOnMount
      />
    </Modal>
  );
}
