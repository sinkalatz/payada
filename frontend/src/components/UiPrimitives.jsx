import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, ShieldCheck, X } from "lucide-react";
import BrandMark from "./BrandMark";
import { compareTableCells, logoutUser } from "../utils/appHelpers";

export function Loader({ small = false, large = false, className = "" }) {
  const classes = [
    "loader",
    large ? "loader-lg" : "",
    small ? "loader-small" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return <div className={classes} role="status" aria-label="Loading" />;
}

export function LoadingOverlay({ active = false, label = "Processing...", sublabel = "" }) {
  if (!active) return null;
  return (
    <div className="action-loading-overlay" role="status" aria-live="polite" aria-busy="true">
      <div className="loader-stage">
        <Loader large />
      </div>
      <strong>{label}</strong>
      {sublabel ? <span>{sublabel}</span> : null}
    </div>
  );
}

export function Splash({ label = "Preparing workspace..." }) {
  return (
    <main className="splash" aria-busy="true" aria-live="polite">
      <div className="splash-card" style={{ textAlign: "center" }}>
        <div className="splash-brand-row" style={{ justifyContent: "center" }}>
          <BrandMark size={44} />
          <div className="splash-brand-copy" style={{ textAlign: "left" }}>
            <strong>School Operations</strong>
            <span>Fees, Receipts &amp; Payroll</span>
          </div>
        </div>
        <div className="loader-stage">
          <Loader large />
        </div>
        <p className="splash-status-text">{label}</p>
      </div>
    </main>
  );
}

export function StatSkeletonGrid({ count = 4 }) {
  return (
    <div className="stats-grid" aria-hidden="true">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="stat sk-stat-card">
          <div className="sk-box sk-icon" />
          <div className="sk-box sk-line sk-w-45" />
          <div className="sk-box sk-line sk-line-lg sk-w-65" />
        </div>
      ))}
    </div>
  );
}

export function ListSkeleton({ rows = 4, label = "Loading items..." }) {
  return (
    <div className="sk-list" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="sk-list-row">
          <div className="sk-list-main">
            <div className="sk-box sk-line sk-w-35" />
            <div className="sk-box sk-line sk-w-55" />
          </div>
          <div className="sk-list-actions">
            <div className="sk-box sk-input" />
            <div className="sk-box sk-btn" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PageLoadingSkeleton({ label = "Loading page..." }) {
  return (
    <div className="sk-page" role="status" aria-label={label}>
      <section className="panel" style={{ padding: "24px 18px" }}>
        <div className="loading-state-box" style={{ padding: "12px 8px" }}>
          <div className="loader-stage loader-stage-sm">
            <Loader />
          </div>
          <span>{label}</span>
        </div>
      </section>
      <StatSkeletonGrid count={4} />
      <section className="panel sk-panel" aria-hidden="true">
        <div className="panel-heading">
          <div className="sk-box sk-line sk-line-md sk-w-30" />
          <div className="sk-box sk-btn" />
        </div>
        <div className="sk-table-skeleton">
          {Array.from({ length: 4 }).map((_, rIdx) => (
            <div key={rIdx} className="sk-table-line-row">
              <div className="sk-box sk-line sk-w-10" />
              <div className="sk-box sk-line sk-w-30" />
              <div className="sk-box sk-line sk-w-25" />
              <div className="sk-box sk-line sk-w-20" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function AuthLoadError({ message }) {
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

export function Stat({ title, value, icon: Icon, hint = "", variant = "" }) {
  return (
    <article className={`stat ${variant === "amount" ? "stat-amount" : ""}`}>
      <Icon />
      <span>{title}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </article>
  );
}

export function Modal({ title, children, onClose }) {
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

export function Panel({ title, children, className = "", actions = null }) {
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

export function DataTable({
  columns,
  rows = [],
  items = null,
  getSortValue = null,
  renderRow = null,
  emptyText = "No records yet",
  loading = false,
  loadingText = "Loading records...",
}) {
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
        <span>{loading && totalRows === 0 ? loadingText : `Showing ${shownStart}-${shownEnd} of ${totalRows}`}</span>
      </div>
      <div className="table-wrap" aria-busy={loading && totalRows === 0}>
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
                    <div className="loader-stage loader-stage-sm">
                      <Loader />
                    </div>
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

export function ConfirmActionModal({ title, message, confirmLabel = "Confirm", danger = false, busy = false, onConfirm, onClose }) {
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

export function SyncProgressCard({ progress, compact = false }) {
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
