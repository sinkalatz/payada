import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, GitBranch, RefreshCw } from "lucide-react";
import { fetchGitUpdateStatus, pullGitSystemUpdates } from "../services/dbClient";
import { recordActivity } from "../utils/appHelpers";
import { Loader, Modal } from "./UiPrimitives";

function formatShortDate(iso) {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString();
}

export function GitUpdatePanelContent({
  profile,
  initialStatus = null,
  onStatusChange,
  autoCheckOnMount = false,
}) {
  const isSuper = profile?.role === "super_admin" && profile?.status === "approved";
  const [status, setStatus] = useState(initialStatus);
  const [checking, setChecking] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [pullResult, setPullResult] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialStatus && !status) {
      setStatus(initialStatus);
    }
  }, [initialStatus, status]);

  const handleCheckUpdates = useCallback(async () => {
    if (!isSuper || checking || pulling) return;
    setChecking(true);
    setError("");
    try {
      const next = await fetchGitUpdateStatus({ fetchRemote: true });
      setStatus(next);
      onStatusChange?.(next);
    } catch (err) {
      setError(err?.message || "Failed to check Git updates.");
    } finally {
      setChecking(false);
    }
  }, [isSuper, checking, pulling, onStatusChange]);

  useEffect(() => {
    if (isSuper && autoCheckOnMount) {
      handleCheckUpdates();
    }
  }, [isSuper, autoCheckOnMount]);

  async function handlePullUpdates() {
    if (!isSuper || checking || pulling) return;
    setPulling(true);
    setError("");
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

  if (!isSuper) return null;

  const busy = checking || pulling;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="restore-header-row">
        <div>
          <strong>System Updates via Git (Super Admin Only)</strong>
          <small>
            Check the linked Git repository for new commits and pull updates directly into the system.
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
              ? "Updating from Git..."
              : status?.hasUpdates
                ? `Update System (${status.behindCount})`
                : "Pull Updates"}
          </button>
        </div>
      </div>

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
              {status.hasUpdates ? `${status.behindCount} Update(s) Available` : "Up to Date"}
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

          {Array.isArray(status.incomingCommits) && status.incomingCommits.length > 0 && (
            <div style={{ display: "grid", gap: 6, marginTop: 4 }}>
              <strong style={{ fontSize: 12 }}>Incoming Updates ({status.behindCount}):</strong>
              <div
                style={{
                  maxHeight: 160,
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
            {pullResult.rebuiltFrontend && (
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
