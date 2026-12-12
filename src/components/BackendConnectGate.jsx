import React, { useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, RefreshCw, Server, Terminal } from "lucide-react";
import {
  buildSameServerBackendCandidates,
  getConfiguredBackendUrl,
  testBackendConnection,
} from "../services/dbClient";

export default function BackendConnectGate({ installStatus, onConnected }) {
  const currentOrigin = typeof window !== "undefined" ? window.location.origin : "";
  const isHttpsPage = typeof window !== "undefined" && window.location?.protocol === "https:";
  const hostname = typeof window !== "undefined" ? String(window.location.hostname || "").trim() : "";

  const sameServerSuggestions = useMemo(() => {
    const list = buildSameServerBackendCandidates();
    if (list.length > 0) return list.slice(0, 3);
    if (hostname) return [`http://${hostname}:4000`];
    return ["http://localhost:4000"];
  }, [hostname]);

  const [apiUrl, setApiUrl] = useState(() => {
    const saved = getConfiguredBackendUrl();
    if (saved) return saved;
    if (!isHttpsPage && hostname) return `http://${hostname}:4000`;
    return "";
  });
  const [busyMode, setBusyMode] = useState("");
  const busy = Boolean(busyMode);
  const [error, setError] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  const checkedList = Array.isArray(installStatus?.checkedCandidates)
    ? installStatus.checkedCandidates
    : [];

  const trimmedInput = apiUrl.trim();
  const isMixedContentWarning =
    isHttpsPage &&
    /^http:\/\//i.test(trimmedInput) &&
    !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(trimmedInput);

  async function handleConnect(targetUrl) {
    setError("");
    setInfoMsg("");
    setBusyMode("connect");
    try {
      const res = await testBackendConnection(String(targetUrl || "").trim(), { persist: true });
      setInfoMsg(`Connected to ${res.baseUrl || currentOrigin} (${res.latencyMs}ms). Loading system...`);
      await onConnected?.();
    } catch (err) {
      setError(
        err?.message ||
          "Could not reach Backend API server. Make sure backend/ is running and verify its API link.",
      );
    } finally {
      setBusyMode("");
    }
  }

  async function handleRetryAutoDetect() {
    setError("");
    setInfoMsg("");
    setBusyMode("detect");
    try {
      const fresh = await onConnected?.({ autoDetect: true });
      if (fresh?.backendMissing) {
        setError("Auto-detect did not find a running backend/ server yet. Start backend/ or paste its API link above.");
      }
    } catch (err) {
      setError(err?.message || "Auto-detect failed. Enter the Backend API URL manually.");
    } finally {
      setBusyMode("");
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (!trimmedInput) {
      setError("Enter the Backend API URL printed by your backend/ server before continuing.");
      return;
    }
    handleConnect(trimmedInput);
  }

  return (
    <main className="install-page">
      <div className="install-shell" style={{ maxWidth: 660 }}>
        <header className="install-header" style={{ marginBottom: 18 }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 10, marginBottom: 10, color: "var(--primary-strong)", fontWeight: 700, fontSize: "0.85rem", letterSpacing: "0.04em", textTransform: "uppercase" }}>
            <Server size={18} />
            <span>Backend API Required</span>
          </div>
          <h1 style={{ margin: "0 0 8px" }}>Connect Your Backend API Server</h1>
          <p style={{ margin: 0 }}>
            This frontend could not automatically reach a running <code>backend/</code> server. Before opening login or
            setup, enter the <strong>Backend API Link</strong> printed in your backend terminal.
          </p>
        </header>

        <section className="install-card" style={{ display: "grid", gap: 16 }}>
          <div className="install-sa-danger" style={{ margin: 0 }}>
            <div className="install-sa-danger-head">
              <Terminal size={17} />
              <strong>1. Start your standalone backend/ folder</strong>
            </div>
            <p style={{ margin: 0, fontSize: "0.9rem", lineHeight: 1.55 }}>
              Run <code>cd backend &amp;&amp; npm install &amp;&amp; npm start</code> (or <code>./start-forever.sh</code>).
              When running, the terminal prints your <strong>Local Backend API Link</strong> (for example{" "}
              <code>http://localhost:4000</code> or <code>http://YOUR_SERVER_IP:4000</code>).
            </p>
          </div>

          <form onSubmit={handleSubmit} className="form-stack" style={{ display: "grid", gap: 12 }}>
            <label style={{ display: "grid", gap: 6 }}>
              <span>
                <strong>2. Backend API URL *</strong>
              </span>
              <input
                type="text"
                required
                placeholder={isHttpsPage ? "https://api.yourschool.com" : "http://localhost:4000 or http://YOUR_SERVER_IP:4000"}
                value={apiUrl}
                onChange={(e) => {
                  setError("");
                  setInfoMsg("");
                  setApiUrl(e.target.value);
                }}
              />
            </label>

            {sameServerSuggestions.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <small style={{ color: "var(--muted)" }}>Quick fill (same server):</small>
                {sameServerSuggestions.map((candidate) => (
                  <button
                    key={candidate}
                    type="button"
                    className="secondary compact-button"
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      setApiUrl(candidate);
                    }}
                  >
                    {candidate}
                  </button>
                ))}
              </div>
            )}

            {isMixedContentWarning && (
              <div className="notice" style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: 0 }}>
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  This frontend is loaded over <strong>HTTPS</strong>. Browsers block plain <code>http://</code> API
                  calls from HTTPS domains — use an <strong>https://</strong> backend URL (or Nginx <code>/api</code>{" "}
                  reverse proxy).
                </span>
              </div>
            )}

            {error && <p className="error" style={{ margin: 0 }}>{error}</p>}
            {infoMsg && <p className="success" style={{ margin: 0 }}>{infoMsg}</p>}

            <div className="row-actions" style={{ flexWrap: "wrap", gap: 10, marginTop: 4 }}>
              <button type="submit" className="primary" disabled={busy}>
                {busyMode === "connect" && <div className="loader loader-small" role="status" aria-label="Loading" />}
                <span>{busyMode === "connect" ? "Connecting..." : "Test & Connect Backend API"}</span>
                {busyMode !== "connect" && <ArrowRight size={16} />}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={handleRetryAutoDetect}
              >
                {busyMode === "detect" ? (
                  <div className="loader loader-small" role="status" aria-label="Loading" />
                ) : (
                  <RefreshCw size={15} />
                )}
                <span>{busyMode === "detect" ? "Detecting Backend..." : "Retry Auto-Detect (Same Server)"}</span>
              </button>
            </div>
          </form>

          {checkedList.length > 0 && (
            <div style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
              <small style={{ color: "var(--muted)", display: "block", lineHeight: 1.5 }}>
                Auto-checked endpoints: {checkedList.join(" · ")}
              </small>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
