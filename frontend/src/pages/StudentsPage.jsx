import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CircleDollarSign, Download, Pencil, Plus, Route, Search, Upload, UserCheck, UserX } from "lucide-react";
import { Timestamp, addDoc, collection, db, doc, serverTimestamp, updateDoc, writeBatch } from "../services/dbClient";
import { Loader, Modal, Panel, DataTable } from "../components/UiPrimitives";
import {
  money,
  todayDate,
  streams,
  studentTemplateBaseHeaders,
  capitalizeEach,
  friendlyUploadError,
  recordActivity,
  formatDate,
  compareDates,
  escapeHtml,
  safeImageUrl,
  safeCssHexColor,
  safeCssFontFamily,
  feeBankInfo,
  bankInfoHtml,
  FEES_REPORT_LAYOUT_TYPE,
  normalizeFeesReportLayout,
  applyFeesReportTokens,
  useDocument,
  classOrderValue,
  schoolRoutesForYear,
  feeRequiresRoute,
  feeIsOptional,
  feeHasExplicitRequirement,
  resolveStudentRoute,
  isActiveStudent,
  buildSchoolFeeIndexes,
  getAssignableFeeTypesIndexed,
  resolveStudentFeeBreakdown,
  getStudentFeeTypesIndexed,
  buildStudentOptionalAutoRemovalPatch,
  syncAutoRemovedOptionalFeesForStudents,
  buildPaymentBreakdown,
  reportBalanceDisplay,
  reportPaymentsTop,
  renderBankInfo,
  normalizeCsvKey,
  csvValue,
  parseImportAmount,
  parseImportDate,
  downloadStudentTemplate,
  downloadSingleFeePaymentTemplate,
  rowsFromStudentFile,
  useScoped,
} from "../utils/appHelpers";

export function StudentCollectionReportModal({ reportPreview, pdfLayout, currentSchool, year, onClose }) {
  if (!reportPreview) return null;
  const layout = normalizeFeesReportLayout(pdfLayout, currentSchool);
  const pdfTextBlocks = ["header", "title", "meta", "bodyNote", "footer"];

  function renderReportPreviewTextBlock(blockId) {
    const block = layout.blocks?.[blockId];
    if (!block || block.hidden) return null;
    const renderedText = applyFeesReportTokens(block.text, reportPreview, year).trim();
    if (!renderedText) return null;
    return (
      <div
        className="pdf-report-block pdf-report-text"
        style={{
          left: block.x,
          top: block.y,
          width: block.w,
          fontSize: `${block.size}px`,
          fontWeight: block.bold ? 800 : 400,
          textAlign: block.align,
        }}
        key={blockId}
      >
        {renderedText}
      </div>
    );
  }

  function renderReportPreviewLogoBlock(blockId, src) {
    const block = layout.blocks?.[blockId];
    if (!block || block.hidden || !src) return null;
    const watermark = block.type === "watermark";
    return (
      <img
        className={`pdf-report-block pdf-report-logo ${watermark ? "pdf-report-watermark" : ""}`}
        style={{ left: block.x, top: block.y, width: block.size, height: block.size, opacity: watermark ? block.opacity : 1 }}
        src={src}
        alt=""
        key={blockId}
      />
    );
  }

  function printReportPreview() {
    const paymentColumns = reportPreview.paymentColumns || [];
    const paymentColgroup = [
      `<col style="width:18%">`,
      `<col style="width:17%">`,
      ...paymentColumns.map(() => `<col>`),
      `<col style="width:16%">`,
    ].join("");
    const paymentHeaderCells = paymentColumns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("");
    const paymentRows = reportPreview.paymentRows.length
      ? reportPreview.paymentRows.map((payment) => `
        <tr>
          <td>${escapeHtml(payment.date || "-")}</td>
          <td>${escapeHtml(payment.receiptNo)}</td>
          ${paymentColumns.map((column) => `<td class="money-cell">${Number(payment.amounts?.[column.key] || 0) > 0 ? escapeHtml(money.format(payment.amounts[column.key])) : "-"}</td>`).join("")}
          <td class="money-cell total-cell">${escapeHtml(money.format(payment.total || 0))}</td>
        </tr>
      `).join("")
      : `<tr><td colspan="${3 + paymentColumns.length}">No payments recorded for this student.</td></tr>`;
    const paymentTotalsRow = reportPreview.paymentRows.length
      ? `<tr>
          <td colspan="2"><strong>Total</strong></td>
          ${paymentColumns.map((column) => `<td class="money-cell total-cell">${escapeHtml(money.format(reportPreview.paymentColumnTotals?.[column.key] || 0))}</td>`).join("")}
          <td class="money-cell total-cell">${escapeHtml(money.format(reportPreview.paymentGrandTotal || 0))}</td>
        </tr>`
      : "";
    const feeSummaryRows = reportPreview.feeRows.length
      ? reportPreview.feeRows.map((feeRow) => `
        <tr>
          <td>${escapeHtml(feeRow.feeName)}</td>
          <td>${bankInfoHtml(feeRow.bankInfo)}</td>
          <td>${escapeHtml(money.format(feeRow.expected))}</td>
          <td>${escapeHtml(money.format(feeRow.paid))}</td>
          <td>${escapeHtml(reportBalanceDisplay(feeRow.balance))}</td>
        </tr>
      `).join("")
      : `<tr><td colspan="5">No registered fees found for this student.</td></tr>`;
    const { blocks } = layout;
    const blockStyle = (block) => `left:${Number(block.x || 0)}px;top:${Number(block.y || 0)}px;${block.w ? `width:${Number(block.w)}px;` : ""}`;
    const textBlockHtml = (blockId) => {
      const block = blocks[blockId];
      if (!block || block.hidden) return "";
      const renderedText = applyFeesReportTokens(block.text, reportPreview, year).trim();
      if (!renderedText) return "";
      const safeAlign = ["left", "center", "right"].includes(block.align) ? block.align : "left";
      return `<div class="pdf-item text-block" style="${blockStyle(block)}font-size:${Number(block.size) || 11}px;font-weight:${block.bold ? 800 : 400};text-align:${safeAlign};">${escapeHtml(renderedText).replaceAll("\n", "<br>")}</div>`;
    };
    const logoBlockHtml = (blockId, src, label) => {
      const block = blocks[blockId];
      const safeSrc = safeImageUrl(src);
      if (!block || block.hidden || !safeSrc) return "";
      const logoSize = Number(block.size) || 72;
      return `<img class="pdf-item logo-block" style="${blockStyle(block)}width:${logoSize}px;height:${logoSize}px;" src="${escapeHtml(safeSrc)}" alt="${escapeHtml(label)}" />`;
    };
    const watermarkBlockHtml = () => {
      const block = blocks.watermarkLogo;
      const safeSrc = safeImageUrl(block?.dataUrl || layout.watermarkLogoDataUrl);
      if (!block || block.hidden || !safeSrc) return "";
      const wmSize = Number(block.size) || 260;
      return `<img class="pdf-item watermark-block" style="${blockStyle(block)}width:${wmSize}px;height:${wmSize}px;opacity:${Number(block.opacity || 0.1)};" src="${escapeHtml(safeSrc)}" alt="Watermark logo" />`;
    };
    const summaryBlock = blocks.summary;
    const paymentsBlock = blocks.payments;
    const paymentsPrintStyle = paymentsBlock
      ? `left:${Number(paymentsBlock.x || 0)}px;top:${reportPaymentsTop(layout, reportPreview)}px;${paymentsBlock.w ? `width:${Number(paymentsBlock.w)}px;` : ""}`
      : "";
    const printMarginMm = Number(layout.pageMargin || 0);
    const mmToPx = 96 / 25.4;
    const printScale = Math.min(((210 - (printMarginMm * 2)) * mmToPx) / 595, ((297 - (printMarginMm * 2)) * mmToPx) / 842);
    const safeFont = safeCssFontFamily(layout.fontFamily);
    const safeFontSize = Number(layout.fontSize) || 11;
    const safeHeaderColor = safeCssHexColor(layout.tableHeaderColor, "#e6f2f4");
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>${escapeHtml(reportPreview.name)} fee report</title>
          <style>
            @page { size: A4 portrait; margin: 0; }
            * { box-sizing: border-box; }
            html, body { width: 210mm; min-height: 297mm; margin: 0; background: white; }
            body { color: #0f172a; font-family: "${safeFont}", Arial, sans-serif; font-size: ${safeFontSize}px; }
            .print-page { width: 210mm; height: 297mm; overflow: hidden; padding: ${printMarginMm}mm; background: white; }
            .print-scale { width: ${595 * printScale}px; height: ${842 * printScale}px; overflow: visible; transform-origin: top left; transform: scale(${printScale}); }
            .report { position: relative; width: 595px; height: 842px; border: 0; padding: 0; overflow: hidden; }
            .pdf-item { position: absolute; }
            .text-block { line-height: 1.25; white-space: normal; overflow-wrap: anywhere; }
            .logo-block { object-fit: contain; border: 1px solid #cbd5e1; padding: 4px; background: white; }
            .watermark-block { object-fit: contain; pointer-events: none; z-index: 0; }
            .text-block, .logo-block, .summary, .payments-wrap { z-index: 1; }
            table { width: 100%; border-collapse: collapse; table-layout: fixed; page-break-inside: auto; }
            th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; word-break: break-word; overflow-wrap: anywhere; }
            th { background: ${safeHeaderColor}; color: #254451; font-weight: 700; }
            .summary { position: absolute; }
            .summary col:nth-child(1) { width: 17%; }
            .summary col:nth-child(2) { width: 29%; }
            .summary col:nth-child(3),
            .summary col:nth-child(4),
            .summary col:nth-child(5) { width: 18%; }
            .summary th:nth-child(3),
            .summary th:nth-child(4),
            .summary th:nth-child(5),
            .summary td:nth-child(3),
            .summary td:nth-child(4),
            .summary td:nth-child(5) { white-space: nowrap; word-break: normal; overflow-wrap: normal; text-align: right; }
            .summary tfoot td { font-weight: 800; background: #f8fbfc; }
            .payments-wrap { position: absolute; }
            .payments-title { margin: 0 0 6px; font-size: 13px; font-weight: 800; }
            .payments .money-cell { white-space: nowrap; word-break: normal; overflow-wrap: normal; text-align: right; }
            .payments .total-cell { font-weight: 800; background: #f8fbfc; }
            tr { page-break-inside: avoid; }
          </style>
        </head>
        <body>
          <div class="print-page">
            <div class="print-scale">
              <section class="report">
                ${watermarkBlockHtml()}
                ${logoBlockHtml("schoolLogo", reportPreview.schoolLogoURL, "School logo")}
                ${logoBlockHtml("systemLogo", blocks.systemLogo.dataUrl || layout.extraLogoDataUrl, "System logo")}
                ${textBlockHtml("header")}
                ${textBlockHtml("title")}
                ${textBlockHtml("meta")}
                ${textBlockHtml("bodyNote")}
                ${summaryBlock && !summaryBlock.hidden ? `<table class="summary" style="${blockStyle(summaryBlock)}">
                  <colgroup><col><col><col><col><col></colgroup>
                  <thead>
                    <tr><th>Fee type</th><th>Bank</th><th>Expected</th><th>Paid</th><th>Debt</th></tr>
                  </thead>
                  <tbody>${feeSummaryRows}</tbody>
                  <tfoot>
                    <tr><td>Total</td><td>-</td><td>${escapeHtml(money.format(reportPreview.expected))}</td><td>${escapeHtml(money.format(reportPreview.paid))}</td><td>${escapeHtml(reportBalanceDisplay(reportPreview.balance))}</td></tr>
                  </tfoot>
                </table>` : ""}
                ${paymentsBlock && !paymentsBlock.hidden ? `<div class="payments-wrap" style="${paymentsPrintStyle}">
                  <div class="payments-title">Fee payment breakdown</div>
                  <table class="payments">
                    <colgroup>${paymentColgroup}</colgroup>
                    <thead>
                      <tr><th>Payment date</th><th>Receipt</th>${paymentHeaderCells}<th>Total</th></tr>
                    </thead>
                    <tbody>${paymentRows}</tbody>
                    ${paymentTotalsRow ? `<tfoot>${paymentTotalsRow}</tfoot>` : ""}
                  </table>
                </div>` : ""}
                ${textBlockHtml("footer")}
              </section>
            </div>
          </div>
        </body>
      </html>
    `;
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    const frameWindow = frame.contentWindow;
    const frameDocument = frameWindow?.document;
    if (!frameWindow || !frameDocument) {
      frame.remove();
      return;
    }
    frameDocument.open();
    frameDocument.write(html);
    frameDocument.close();
    setTimeout(() => {
      frameWindow.focus();
      frameWindow.print();
      setTimeout(() => frame.remove(), 1000);
    }, 250);
  }

  return (
    <Modal title="Student collection report" onClose={onClose}>
      <div className="report-a4-preview-wrap">
        <div
          className="pdf-report-page"
          style={{
            fontFamily: `${layout.fontFamily}, Arial, sans-serif`,
            borderColor: layout.borderColor,
          }}
        >
          {renderReportPreviewLogoBlock("watermarkLogo", layout.blocks.watermarkLogo.dataUrl || layout.watermarkLogoDataUrl)}
          {renderReportPreviewLogoBlock("schoolLogo", reportPreview.schoolLogoURL)}
          {renderReportPreviewLogoBlock("systemLogo", layout.blocks.systemLogo.dataUrl || layout.extraLogoDataUrl)}
          {pdfTextBlocks.map((blockId) => renderReportPreviewTextBlock(blockId))}
          {!layout.blocks.summary.hidden && (
            <table
              className="pdf-report-block pdf-report-table"
              style={{ left: layout.blocks.summary.x, top: layout.blocks.summary.y, width: layout.blocks.summary.w }}
            >
              <colgroup className="fee-summary-cols"><col /><col /><col /><col /><col /></colgroup>
              <thead>
                <tr><th style={{ background: layout.tableHeaderColor }}>Fee type</th><th style={{ background: layout.tableHeaderColor }}>Bank</th><th style={{ background: layout.tableHeaderColor }}>Expected</th><th style={{ background: layout.tableHeaderColor }}>Paid</th><th style={{ background: layout.tableHeaderColor }}>Debt</th></tr>
              </thead>
              <tbody>
                {reportPreview.feeRows.length === 0 ? (
                  <tr><td colSpan="5">No registered fees found for this student.</td></tr>
                ) : reportPreview.feeRows.map((feeRow, index) => (
                  <tr key={`${feeRow.feeName}-${index}`}>
                    <td>{feeRow.feeName}</td>
                    <td>{renderBankInfo(feeRow.bankInfo)}</td>
                    <td>{money.format(feeRow.expected)}</td>
                    <td>{money.format(feeRow.paid)}</td>
                    <td>{reportBalanceDisplay(feeRow.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td>Total</td><td>-</td><td>{money.format(reportPreview.expected)}</td><td>{money.format(reportPreview.paid)}</td><td>{reportBalanceDisplay(reportPreview.balance)}</td></tr>
              </tfoot>
            </table>
          )}
          {!layout.blocks.payments.hidden && (
            <div
              className="pdf-report-block pdf-report-payments"
              style={{ left: layout.blocks.payments.x, top: reportPaymentsTop(layout, reportPreview), width: layout.blocks.payments.w }}
            >
              <strong>Fee payment breakdown</strong>
              <table>
                <colgroup>
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "17%" }} />
                  {(reportPreview.paymentColumns || []).map((column) => <col key={column.key} />)}
                  <col style={{ width: "16%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={{ background: layout.tableHeaderColor }}>Payment date</th>
                    <th style={{ background: layout.tableHeaderColor }}>Receipt</th>
                    {(reportPreview.paymentColumns || []).map((column) => (
                      <th key={column.key} style={{ background: layout.tableHeaderColor }}>{column.label}</th>
                    ))}
                    <th style={{ background: layout.tableHeaderColor }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {reportPreview.paymentRows.length === 0 ? (
                    <tr><td colSpan={3 + (reportPreview.paymentColumns || []).length}>No payments recorded for this student.</td></tr>
                  ) : reportPreview.paymentRows.map((payment, index) => (
                    <tr key={`${payment.key || "payment"}-${index}`}>
                      <td>{payment.date || "-"}</td>
                      <td>{payment.receiptNo || "-"}</td>
                      {(reportPreview.paymentColumns || []).map((column) => (
                        <td key={column.key} className="money-cell">{Number(payment.amounts?.[column.key] || 0) > 0 ? money.format(payment.amounts[column.key]) : "-"}</td>
                      ))}
                      <td className="money-cell total-cell">{money.format(payment.total || 0)}</td>
                    </tr>
                  ))}
                </tbody>
                {reportPreview.paymentRows.length > 0 && (
                  <tfoot>
                    <tr>
                      <td colSpan="2">Total</td>
                      {(reportPreview.paymentColumns || []).map((column) => (
                        <td key={column.key} className="money-cell total-cell">{money.format(reportPreview.paymentColumnTotals?.[column.key] || 0)}</td>
                      ))}
                      <td className="money-cell total-cell">{money.format(reportPreview.paymentGrandTotal || 0)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      </div>
      <button type="button" className="primary" onClick={printReportPreview}><Download size={17} /> Print / Save PDF</button>
    </Modal>
  );
}

const EMPTY_STUDENT_FORM = {
  fullName: "",
  admissionNumber: "",
  sex: "",
  classId: "",
  stream: "A",
  guardianName: "",
  phone: "",
  routeId: "",
  assignedFeeTypeIds: [],
  customFeeAmounts: {},
  suspendedFees: {},
  pinnedOptionalFeeTypeIds: [],
};

export function RegisterStudentModal({ year, schoolId, orderedClasses, indexes, routes = [], onSave, onClose }) {
  const [form, setForm] = useState(EMPTY_STUDENT_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const classFees = useMemo(
    () => getAssignableFeeTypesIndexed(indexes, form.classId),
    [indexes, form.classId],
  );
  const selectedFeeIds = Array.isArray(form.assignedFeeTypeIds)
    ? form.assignedFeeTypeIds
    : classFees.filter((f) => !feeIsOptional(f, indexes.feeNameById)).map((f) => f.id);
  const requiresRoute = useMemo(
    () => classFees.some((fee) => selectedFeeIds.includes(fee.id) && feeRequiresRoute(fee, indexes.feeNameById)),
    [classFees, selectedFeeIds, indexes.feeNameById],
  );

  function handleClassChange(classId) {
    const nextFees = getAssignableFeeTypesIndexed(indexes, classId);
    const customFeeAmounts = { ...(form.customFeeAmounts || {}) };
    const mandatoryIds = [];
    nextFees.forEach((fee) => {
      const isOptional = feeIsOptional(fee, indexes.feeNameById);
      if (!isOptional) {
        mandatoryIds.push(fee.id);
        if (customFeeAmounts[fee.id] === undefined || customFeeAmounts[fee.id] === "") {
          customFeeAmounts[fee.id] = Number(fee.amount || 0);
        }
      }
    });
    setError("");
    setForm({
      ...form,
      classId,
      assignedFeeTypeIds: mandatoryIds,
      customFeeAmounts,
    });
  }

  function toggleFee(feeTypeId) {
    const fee = indexes.feeTypeById.get(feeTypeId);
    if (!feeIsOptional(fee, indexes.feeNameById)) {
      setError("Mandatory fees are required for all students in this class.");
      return;
    }
    const current = new Set(selectedFeeIds);
    const customFeeAmounts = { ...(form.customFeeAmounts || {}) };
    if (current.has(feeTypeId)) {
      current.delete(feeTypeId);
      delete customFeeAmounts[feeTypeId];
    } else {
      current.add(feeTypeId);
      customFeeAmounts[feeTypeId] = customFeeAmounts[feeTypeId] ?? Number(fee?.amount || 0);
    }
    setError("");
    setForm({ ...form, assignedFeeTypeIds: [...current], customFeeAmounts });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (requiresRoute && !form.routeId) {
      setError("Select a route for this student because one of the selected fees requires a route.");
      return;
    }
    setSaving(true);
    try {
      await onSave(form);
    } catch (err) {
      setError(err?.message || "Failed to save student.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Register student - ${year}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form-grid student-form">
        <label>Full name<input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: capitalizeEach(e.target.value) })} /></label>
        <label>Sex<select required value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}><option value="">Select sex</option><option value="Male">Male</option><option value="Female">Female</option></select></label>
        <label className="prem-field">Prem<input required value={form.admissionNumber} onChange={(e) => setForm({ ...form, admissionNumber: e.target.value })} /></label>
        <label className="class-field">Class<select required value={form.classId} onChange={(e) => handleClassChange(e.target.value)}><option value="">Select class</option>{orderedClasses.map((item) => <option key={item.id} value={item.id}>{item.name || "-"}</option>)}</select></label>
        <label className="stream-field">Stream<select required value={form.stream} onChange={(e) => setForm({ ...form, stream: e.target.value })}>{streams.map((stream) => <option key={stream} value={stream}>{stream}</option>)}</select></label>
        <label>Guardian name<input value={form.guardianName} onChange={(e) => setForm({ ...form, guardianName: capitalizeEach(e.target.value) })} /></label>
        <label>Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <div className="checkbox-group student-fees-stack full-span">
          <span>Student fees (Mandatory fees apply automatically; check Optional fees only if assigned to this student)</span>
          {classFees.length === 0 ? <p className="empty-inline">Select class first.</p> : classFees.map((fee) => {
            const isOptional = feeIsOptional(fee, indexes.feeNameById);
            const checked = isOptional ? selectedFeeIds.includes(fee.id) : true;
            const hasRoute = feeRequiresRoute(fee, indexes.feeNameById);
            return (
              <div className="student-fee-card" key={fee.id}>
                <div className="student-fee-card-top">
                  <label className="student-fee-check">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!isOptional}
                      onChange={() => toggleFee(fee.id)}
                    />
                    <span>
                      {fee.name} - {money.format(fee.amount || 0)}{" "}
                      <span className={`fee-req-badge ${isOptional ? "optional" : "mandatory"}`}>
                        {isOptional ? "Optional" : "Mandatory"}
                      </span>
                      {hasRoute ? <> <span className="route-badge">Route</span></> : null}
                    </span>
                  </label>
                  {checked && (
                    <div className="student-fee-controls">
                      <input
                        type="number"
                        min="0"
                        value={form.customFeeAmounts?.[fee.id] ?? fee.amount ?? ""}
                        onChange={(e) => setForm({
                          ...form,
                          customFeeAmounts: { ...(form.customFeeAmounts || {}), [fee.id]: e.target.value },
                        })}
                        aria-label={`${fee.name} student amount`}
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {requiresRoute && (
          <label className="full-span">
            Route name *
            <select required value={form.routeId || ""} onChange={(e) => {
              setError("");
              setForm({ ...form, routeId: e.target.value });
            }}>
              <option value="">Select route name</option>
              {routes.map((route) => (
                <option key={route.id} value={route.id}>{route.name} ({route.routeCode})</option>
              ))}
            </select>
            {routes.length === 0 && <span className="row-note">No routes found yet. Add routes in Setup -&gt; Add route first.</span>}
          </label>
        )}
        {error && <p className="error full-span">{error}</p>}
        <button className="primary full-span" disabled={!schoolId || saving}>{saving ? <Loader small /> : <Plus size={17} />} Save student</button>
      </form>
    </Modal>
  );
}

export function EditStudentModal({ student, year, orderedClasses, indexes, routes = [], onSaveEdit, onClose }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!student) {
      setDraft(null);
      setError("");
      return;
    }
    const baseFees = getAssignableFeeTypesIndexed(indexes, student.classId);
    const hasExplicitList = Array.isArray(student.assignedFeeTypeIds);
    const initialSet = new Set(
      hasExplicitList
        ? student.assignedFeeTypeIds
        : baseFees.filter((fee) => !feeIsOptional(fee, indexes.feeNameById)).map((fee) => fee.id),
    );
    const suspendedFees = student.suspendedFees && typeof student.suspendedFees === "object"
      ? Object.fromEntries(
        Object.entries(student.suspendedFees)
          .filter(([, entry]) => entry && typeof entry === "object" && String(entry.reason || "").trim())
          .map(([k, entry]) => [k, { ...entry }]),
      )
      : {};
    const customFeeAmounts = { ...(student.customFeeAmounts || {}) };
    baseFees.forEach((fee) => {
      const isOptional = feeIsOptional(fee, indexes.feeNameById);
      const explicitReq = feeHasExplicitRequirement(fee, indexes.feeNameById);
      const paid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
      if ((!isOptional && explicitReq) || suspendedFees[fee.id] || paid > 0) {
        initialSet.add(fee.id);
      }
      if (customFeeAmounts[fee.id] === undefined || customFeeAmounts[fee.id] === "") {
        customFeeAmounts[fee.id] = Number(fee.amount || 0);
      }
    });
    const matchedRoute = resolveStudentRoute(student, routes);
    setDraft({
      ...student,
      routeId: matchedRoute ? matchedRoute.id : (student.routeId || ""),
      assignedFeeTypeIds: [...initialSet],
      customFeeAmounts,
      suspendedFees,
      pinnedOptionalFeeTypeIds: Array.isArray(student.pinnedOptionalFeeTypeIds) ? [...student.pinnedOptionalFeeTypeIds] : [],
    });
    setError("");
  }, [student, indexes, routes]);

  const classFees = useMemo(
    () => (draft ? getAssignableFeeTypesIndexed(indexes, draft.classId) : []),
    [indexes, draft?.classId],
  );
  const selectedFeeIds = useMemo(
    () => (draft ? (Array.isArray(draft.assignedFeeTypeIds) ? draft.assignedFeeTypeIds : classFees.map((fee) => fee.id)) : []),
    [draft, classFees],
  );
  const requiresRoute = useMemo(
    () => classFees.some((fee) => (
      selectedFeeIds.includes(fee.id)
      && !draft?.suspendedFees?.[fee.id]
      && feeRequiresRoute(fee, indexes.feeNameById)
    )),
    [classFees, selectedFeeIds, draft?.suspendedFees, indexes.feeNameById],
  );
  const mandatoryAlreadyCleared = useMemo(
    () => (draft ? resolveStudentFeeBreakdown(indexes, draft).mandatoryCleared : false),
    [indexes, draft],
  );

  if (!student || !draft) return null;

  function handleClassChange(classId) {
    const nextFees = getAssignableFeeTypesIndexed(indexes, classId);
    const customFeeAmounts = { ...(draft.customFeeAmounts || {}) };
    const mandatoryIds = [];
    nextFees.forEach((fee) => {
      if (!feeIsOptional(fee, indexes.feeNameById)) {
        mandatoryIds.push(fee.id);
        if (customFeeAmounts[fee.id] === undefined || customFeeAmounts[fee.id] === "") {
          customFeeAmounts[fee.id] = Number(fee.amount || 0);
        }
      }
    });
    setError("");
    setDraft({
      ...draft,
      classId,
      assignedFeeTypeIds: mandatoryIds,
      customFeeAmounts,
      suspendedFees: {},
      pinnedOptionalFeeTypeIds: [],
    });
  }

  function toggleFee(feeTypeId) {
    const fee = indexes.feeTypeById.get(feeTypeId);
    const isOptional = feeIsOptional(fee, indexes.feeNameById);
    const current = new Set(selectedFeeIds);
    const customFeeAmounts = { ...(draft.customFeeAmounts || {}) };
    const isSuspended = Boolean(draft.suspendedFees?.[feeTypeId]);
    if (isSuspended) {
      setError("Resume this fee first before changing its assignment.");
      return;
    }
    const isCurrentlyAssigned = current.has(feeTypeId);
    const paid = indexes.paidByStudentFeeKey.get(`${draft.id}|${feeTypeId}`) || 0;
    if (!isOptional && (feeHasExplicitRequirement(fee, indexes.feeNameById) || isCurrentlyAssigned)) {
      setError("Mandatory fees apply to every student in this class. Click 'Suspend fee' if this student has a valid reason.");
      return;
    }
    const pinned = new Set(draft.pinnedOptionalFeeTypeIds || []);
    if (isCurrentlyAssigned) {
      if (paid > 0) {
        setError(`${fee?.name || "This fee"} already has recorded payments (${money.format(paid)}). Click 'Suspend fee' with a reason instead.`);
        return;
      }
      current.delete(feeTypeId);
      delete customFeeAmounts[feeTypeId];
      pinned.delete(feeTypeId);
    } else {
      current.add(feeTypeId);
      customFeeAmounts[feeTypeId] = customFeeAmounts[feeTypeId] ?? Number(fee?.amount || 0);
      if (isOptional && mandatoryAlreadyCleared) {
        pinned.add(feeTypeId);
      }
    }
    setError("");
    setDraft({
      ...draft,
      assignedFeeTypeIds: [...current],
      customFeeAmounts,
      pinnedOptionalFeeTypeIds: [...pinned],
    });
  }

  function toggleSuspendFee(fee) {
    const nextSuspended = { ...(draft.suspendedFees || {}) };
    const nextAssigned = new Set(selectedFeeIds);
    const nextPinned = new Set(draft.pinnedOptionalFeeTypeIds || []);
    const nextCustom = { ...(draft.customFeeAmounts || {}) };
    if (nextSuspended[fee.id]) {
      delete nextSuspended[fee.id];
      nextAssigned.add(fee.id);
      if (nextCustom[fee.id] === undefined || nextCustom[fee.id] === "") {
        nextCustom[fee.id] = Number(fee.amount || 0);
      }
    } else {
      nextSuspended[fee.id] = {
        reason: "",
        feeName: fee.name || "",
      };
      nextAssigned.add(fee.id);
      nextPinned.delete(fee.id);
      if (nextCustom[fee.id] === undefined || nextCustom[fee.id] === "") {
        nextCustom[fee.id] = Number(fee.amount || 0);
      }
    }
    setError("");
    setDraft({
      ...draft,
      assignedFeeTypeIds: [...nextAssigned],
      customFeeAmounts: nextCustom,
      suspendedFees: nextSuspended,
      pinnedOptionalFeeTypeIds: [...nextPinned],
    });
  }

  function setSuspensionReason(feeTypeId, reason) {
    setError("");
    setDraft((current) => ({
      ...current,
      suspendedFees: {
        ...(current.suspendedFees || {}),
        [feeTypeId]: {
          ...(current.suspendedFees?.[feeTypeId] || {}),
          reason,
        },
      },
    }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    const missingReasonEntry = Object.entries(draft.suspendedFees || {}).find(
      ([, entry]) => entry && !String(entry.reason || "").trim(),
    );
    if (missingReasonEntry) {
      const feeObj = indexes.feeTypeById.get(missingReasonEntry[0]);
      setError(`Please enter a suspension reason for ${feeObj?.name || missingReasonEntry[1]?.feeName || "the suspended fee"}.`);
      return;
    }
    if (requiresRoute && !draft.routeId) {
      setError("Select a route for this student because one of the selected fees requires a route.");
      return;
    }
    setSaving(true);
    try {
      const errMessage = await onSaveEdit(draft);
      if (errMessage) setError(errMessage);
    } catch (err) {
      setError(err?.message || "Failed to update student.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Edit student - ${year}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form-grid student-form">
        <label>Full name<input required value={draft.fullName || ""} onChange={(e) => setDraft({ ...draft, fullName: capitalizeEach(e.target.value) })} /></label>
        <label>Sex<select required value={draft.sex || ""} onChange={(e) => setDraft({ ...draft, sex: e.target.value })}><option value="">Select sex</option><option value="Male">Male</option><option value="Female">Female</option></select></label>
        <label className="prem-field">Prem<input required value={draft.admissionNumber || ""} onChange={(e) => setDraft({ ...draft, admissionNumber: e.target.value })} /></label>
        <label className="class-field">Class<select required value={draft.classId || ""} onChange={(e) => handleClassChange(e.target.value)}><option value="">Select class</option>{orderedClasses.map((item) => <option key={item.id} value={item.id}>{item.name || "-"}</option>)}</select></label>
        <label className="stream-field">Stream<select required value={draft.stream || "A"} onChange={(e) => setDraft({ ...draft, stream: e.target.value })}>{streams.map((stream) => <option key={stream} value={stream}>{stream}</option>)}</select></label>
        <label>Guardian name<input value={draft.guardianName || ""} onChange={(e) => setDraft({ ...draft, guardianName: capitalizeEach(e.target.value) })} /></label>
        <label>Phone<input value={draft.phone || ""} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></label>
        <div className="checkbox-group student-fees-stack full-span">
          <span>Student fees (You can suspend any fee for this student with a required reason)</span>
          {classFees.length === 0 ? <p className="empty-inline">Select class first.</p> : classFees.map((fee) => {
            const isOptional = feeIsOptional(fee, indexes.feeNameById);
            const suspension = draft.suspendedFees?.[fee.id] || null;
            const isSuspended = Boolean(suspension);
            const checked = selectedFeeIds.includes(fee.id);
            const paid = indexes.paidByStudentFeeKey.get(`${draft.id}|${fee.id}`) || 0;
            const hasRoute = feeRequiresRoute(fee, indexes.feeNameById);
            const mandatoryLocked = !isOptional && (feeHasExplicitRequirement(fee, indexes.feeNameById) || checked);
            const canToggleSuspend = isSuspended || checked || mandatoryLocked;
            return (
              <div className={`student-fee-card ${isSuspended ? "is-suspended" : ""}`} key={fee.id}>
                <div className="student-fee-card-top">
                  <label className="student-fee-check">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isSuspended || mandatoryLocked}
                      onChange={() => toggleFee(fee.id)}
                    />
                    <span>
                      {fee.name} - {money.format(fee.amount || 0)}{" "}
                      <span className={`fee-req-badge ${isOptional ? "optional" : "mandatory"}`}>
                        {isOptional ? "Optional" : "Mandatory"}
                      </span>
                      {hasRoute ? <> <span className="route-badge">Route</span></> : null}
                      {isSuspended ? <> <span className="fee-req-badge suspended">Suspended</span></> : null}
                    </span>
                  </label>
                  <div className="student-fee-controls">
                    {checked && !isSuspended && (
                      <input
                        type="number"
                        min={paid}
                        value={draft.customFeeAmounts?.[fee.id] ?? fee.amount ?? ""}
                        onChange={(e) => {
                          setError("");
                          setDraft({
                            ...draft,
                            customFeeAmounts: { ...(draft.customFeeAmounts || {}), [fee.id]: e.target.value },
                          });
                        }}
                        aria-label={`${fee.name} student amount`}
                      />
                    )}
                    {canToggleSuspend && (
                      <button
                        type="button"
                        className={`action-button compact-button ${isSuspended ? "secondary-button" : "danger-button"}`}
                        onClick={() => toggleSuspendFee(fee)}
                      >
                        {isSuspended ? "Resume fee" : "Suspend fee"}
                      </button>
                    )}
                  </div>
                </div>
                {isOptional && checked && !isSuspended && mandatoryAlreadyCleared && paid <= 0 && (
                  <span className="fee-suspend-note">
                    Note: Mandatory fees are already cleared; this optional fee is retained for billing until paid or removed.
                  </span>
                )}
                {isSuspended && (
                  <div className="fee-suspend-reason-box">
                    <label>
                      <span>Suspension reason *</span>
                      <input
                        type="text"
                        required
                        placeholder={`Enter reason for suspending ${fee.name}`}
                        value={suspension.reason || ""}
                        onChange={(e) => setSuspensionReason(fee.id, e.target.value)}
                      />
                    </label>
                    <span className="fee-suspend-note">
                      {paid > 0
                        ? `Already paid (${money.format(paid)}) remains recorded; remaining balance is waived.`
                        : `Expected amount for ${fee.name} is waived to ${money.format(0)} while suspended.`}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {(requiresRoute || Boolean(draft.routeId)) && (
          <label className="full-span">
            Route name {requiresRoute ? "*" : ""}
            <select required={requiresRoute} value={draft.routeId || ""} onChange={(e) => {
              setError("");
              setDraft({ ...draft, routeId: e.target.value });
            }}>
              <option value="">{requiresRoute ? "Select route name" : "-- No route --"}</option>
              {draft.routeId && !routes.some((route) => route.id === draft.routeId) && student.routeName && (
                <option value={draft.routeId}>{student.routeName} ({student.routeCode || "Route"})</option>
              )}
              {routes.map((route) => (
                <option key={route.id} value={route.id}>{route.name} ({route.routeCode})</option>
              ))}
            </select>
            {routes.length === 0 && <span className="row-note">No routes found yet. Add routes in Setup -&gt; Add route first.</span>}
          </label>
        )}
        {error && <p className="error full-span">{error}</p>}
        <button className="primary full-span" disabled={saving}>{saving ? <Loader small /> : <Pencil size={17} />} Save changes</button>
      </form>
    </Modal>
  );
}

export function PayFeesModal({ student, indexes, onSavePayment, onClose }) {
  const [studentPayment, setStudentPayment] = useState({
    amounts: {},
    paidDate: todayDate(),
    receiptNo: "",
    method: "Bank",
  });
  const [error, setError] = useState("");
  const [warning, setWarning] = useState(null);
  const [saving, setSaving] = useState(false);

  const studentFees = useMemo(
    () => (student ? getStudentFeeTypesIndexed(indexes, student) : []),
    [indexes, student],
  );

  useEffect(() => {
    if (!student) return;
    const hasBalance = studentFees.some(
      (fee) => Math.max(Number(fee.amount || 0) - (indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0), 0) > 0,
    );
    setStudentPayment({
      amounts: {},
      paidDate: todayDate(),
      receiptNo: "",
      method: "Bank",
    });
    setError(!hasBalance ? "This student has no remaining balance." : "");
    setWarning(null);
  }, [student, studentFees, indexes]);

  if (!student) return null;

  const totalEntered = Object.values(studentPayment.amounts || {}).reduce(
    (sum, value) => sum + Number(value || 0),
    0,
  );

  async function handleSubmit(event, allowOverpay = false) {
    event?.preventDefault?.();
    const paymentsToSave = studentFees
      .map((fee) => {
        const paid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
        const balance = Math.max(Number(fee.amount || 0) - paid, 0);
        return {
          fee,
          amount: Number(studentPayment.amounts?.[fee.id] || 0),
          balance,
        };
      })
      .filter((item) => item.amount > 0);

    if (paymentsToSave.length === 0) {
      setError("Enter payment amount for at least one fee.");
      return;
    }

    const overpaidFees = paymentsToSave.filter((item) => item.amount > item.balance);
    if (overpaidFees.length && !allowOverpay) {
      setWarning({
        title: "Payment exceeds the expected balance",
        message: "The amount entered is higher than the expected balance. Are you sure this payment amount is correct?",
        items: overpaidFees.map((item) => ({
          feeName: item.fee.name,
          extraAmount: item.amount - item.balance,
        })),
      });
      return;
    }

    setWarning(null);
    setSaving(true);
    try {
      await onSavePayment(student, paymentsToSave, studentPayment);
    } catch (err) {
      setError(err?.message || "Failed to save payment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Pay fees - ${student.fullName}`} onClose={onClose}>
      <form onSubmit={(event) => handleSubmit(event, false)} className="form-grid payment-form" style={{ position: "relative" }}>
        {saving && (
          <div style={{
            position: "absolute",
            inset: 0,
            backgroundColor: "rgba(255, 255, 255, 0.88)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 10,
            borderRadius: "8px",
          }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "12px" }}>
              <Loader />
              <span style={{ fontWeight: 600, color: "#475569" }}>Saving payment...</span>
            </div>
          </div>
        )}
        <div className="payment-summary-strip full-span">
          <div>
            <span>Total entered</span>
            <strong>{money.format(totalEntered)}</strong>
          </div>
          <div>
            <span>Payment mode</span>
            <strong>Bank</strong>
          </div>
        </div>
        <div className="payment-fees-table full-span">
          <table>
            <thead><tr><th>Fee</th><th>Expected</th><th>Paid</th><th>Debt</th><th>Pay</th></tr></thead>
            <tbody>
              {studentFees.map((fee) => {
                const paid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
                const balance = Math.max(Number(fee.amount || 0) - paid, 0);
                const entered = Number(studentPayment.amounts?.[fee.id] || 0);
                const remaining = balance - entered;
                const overpaid = remaining < 0;
                return (
                  <tr className={entered > 0 ? "payment-active-row" : ""} key={fee.id}>
                    <td>
                      <strong>{fee.name}</strong>{" "}
                      <span className={`fee-req-badge ${fee.isSuspended ? "suspended" : fee.isOptional ? "optional" : "mandatory"}`}>
                        {fee.isSuspended ? "Suspended" : fee.isOptional ? "Optional" : "Mandatory"}
                      </span>
                    </td>
                    <td className="money-cell">{money.format(fee.amount)}</td>
                    <td className="money-cell">{money.format(paid)}</td>
                    <td>
                      <span className={overpaid ? "balance-overpaid-pill" : remaining === 0 && balance > 0 ? "balance-clear-pill" : "balance-live-pill"}>
                        {overpaid ? `(${money.format(Math.abs(remaining))})` : money.format(remaining)}
                      </span>
                    </td>
                    <td>{balance > 0 ? (
                      <input
                        type="number"
                        min="1"
                        placeholder={`Should pay ${money.format(balance)}`}
                        value={studentPayment.amounts?.[fee.id] || ""}
                        onChange={(event) => {
                          setError("");
                          setWarning(null);
                          setStudentPayment({
                            ...studentPayment,
                            amounts: { ...(studentPayment.amounts || {}), [fee.id]: event.target.value },
                          });
                        }}
                        disabled={saving}
                      />
                    ) : fee.isSuspended ? "Suspended" : "Paid"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <label>Payment date<input required type="date" value={studentPayment.paidDate} onChange={(e) => setStudentPayment({ ...studentPayment, paidDate: e.target.value })} disabled={saving} /></label>
        <label>Payment method<input value="Bank" disabled /></label>
        <label>Receipt number<input value={studentPayment.receiptNo} onChange={(e) => setStudentPayment({ ...studentPayment, receiptNo: capitalizeEach(e.target.value) })} disabled={saving} /></label>
        {warning && (
          <div className="payment-warning-box full-span">
            <strong>{warning.title}</strong>
            <p>{warning.message}</p>
            <div className="payment-warning-list">
              {warning.items.map((item) => (
                <span key={item.feeName}>{item.feeName}: ({money.format(item.extraAmount)})</span>
              ))}
            </div>
            <div className="row-actions payment-warning-actions">
              <button type="button" className="primary action-button" onClick={() => handleSubmit(null, true)} disabled={saving}>Yes, save payment</button>
              <button type="button" className="action-button secondary-button" onClick={() => setWarning(null)} disabled={saving}>No, let me correct it</button>
            </div>
          </div>
        )}
        {error && <p className="error full-span">{error}</p>}
        <button className="primary full-span" disabled={Boolean(error || warning || saving)}>
          {saving ? <Loader small /> : <CircleDollarSign size={17} />} {saving ? "Saving payment..." : "Save payment"}
        </button>
      </form>
    </Modal>
  );
}

export function Students({ schoolId, year, profile, currentSchool, inactiveOnly = false }) {
  const prevYear = Number(year) > 2000 ? Number(year) - 1 : 0;
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const { items: prevClasses } = useScoped("classes", schoolId, prevYear, "name");
  const { items: prevStudents } = useScoped("students", schoolId, prevYear, "fullName");
  const studentsFetching = classesLoading || studentsLoading || feeNamesLoading || feeTypesLoading || paymentsLoading;
  const pdfLayoutId = schoolId ? `${schoolId}_${FEES_REPORT_LAYOUT_TYPE}` : "";
  const { item: savedPdfLayout } = useDocument("pdfLayouts", pdfLayoutId, Boolean(schoolId));
  const pdfLayout = useMemo(
    () => normalizeFeesReportLayout(currentSchool?.feesReportPdfLayout || savedPdfLayout, currentSchool),
    [currentSchool, savedPdfLayout],
  );
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [classFilter, setClassFilter] = useState("");
  const [showRegisterStudent, setShowRegisterStudent] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [paymentStudent, setPaymentStudent] = useState(null);
  const [confirmToggleStudent, setConfirmToggleStudent] = useState(null);
  const [confirmToggleBusy, setConfirmToggleBusy] = useState(false);
  const [importingStudents, setImportingStudents] = useState(false);
  const [studentImportMessage, setStudentImportMessage] = useState("");
  const [studentImportError, setStudentImportError] = useState("");
  const canUploadStudents = profile.role === "super_admin" || profile.role === "school_admin";
  const canUseSingleFeePaymentImport = profile.role === "super_admin";
  const canPayFeesFromStudents = profile.role !== "school_admin";
  const [showInactiveStudents, setShowInactiveStudents] = useState(Boolean(inactiveOnly));
  const [reportPreview, setReportPreview] = useState(null);
  const [singleFeeImportOpen, setSingleFeeImportOpen] = useState(false);
  const [singleFeeNameId, setSingleFeeNameId] = useState("");
  const selectedSingleFeeName = useMemo(
    () => feeNames.find((item) => item.id === singleFeeNameId),
    [feeNames, singleFeeNameId],
  );
  const indexes = useMemo(
    () => buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames),
    [classes, feeTypes, payments, feeNames],
  );
  const orderedClasses = useMemo(
    () => [...classes].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [classes],
  );
  const routes = useMemo(
    () => schoolRoutesForYear(currentSchool, year),
    [currentSchool, year],
  );
  const routeById = useMemo(
    () => new Map(routes.map((route) => [route.id, route])),
    [routes],
  );
  const prevStudentLookup = useMemo(() => {
    const classById = new Map(prevClasses.map((c) => [c.id, c]));
    const byId = new Map();
    const byAdm = new Map();
    const byName = new Map();
    const normName = (v) => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
    prevStudents.forEach((s) => {
      byId.set(s.id, s);
      const adm = String(s.admissionNumber || "").trim().toLowerCase();
      if (adm && adm !== "0") byAdm.set(adm, s);
      const nk = normName(s.fullName);
      if (nk && !byName.has(nk)) byName.set(nk, s);
    });
    const findMatch = (studentLike) => {
      if (!studentLike) return null;
      if (studentLike.promotedFromStudentId && byId.has(studentLike.promotedFromStudentId)) {
        const matched = byId.get(studentLike.promotedFromStudentId);
        return {
          student: matched,
          year: Number(studentLike.promotedFromYear || matched?.year || prevYear),
          className: studentLike.promotedFromClassName || classById.get(matched?.classId)?.name || matched?.className || "",
        };
      }
      const adm = String(studentLike.admissionNumber || "").trim().toLowerCase();
      const hasAdm = Boolean(adm && adm !== "0");
      let matched = hasAdm ? byAdm.get(adm) : null;
      if (!matched) {
        const cand = byName.get(normName(studentLike.fullName));
        if (cand) {
          const candAdm = String(cand.admissionNumber || "").trim().toLowerCase();
          const hasCandAdm = Boolean(candAdm && candAdm !== "0");
          if (!hasAdm || !hasCandAdm || adm === candAdm) matched = cand;
        }
      }
      if (!matched) {
        if (studentLike.promotedFromStudentId || Number(studentLike.promotedFromYear || 0) > 0) {
          return {
            student: null,
            year: Number(studentLike.promotedFromYear || prevYear),
            className: studentLike.promotedFromClassName || "",
          };
        }
        return null;
      }
      return {
        student: matched,
        year: Number(matched.year || prevYear),
        className: classById.get(matched.classId)?.name || matched.className || "",
      };
    };
    return { findMatch };
  }, [prevClasses, prevStudents, prevYear]);

  useEffect(() => {
    setClassFilter("");
    setSingleFeeNameId("");
  }, [schoolId, year]);

  useEffect(() => {
    setShowInactiveStudents(Boolean(inactiveOnly));
  }, [inactiveOnly]);

  const syncedOptionalRemovalRef = useRef(new Set());

  useEffect(() => {
    if (studentsFetching || !schoolId || !students.length) return;
    const pendingStudents = [];
    const newKeys = [];
    for (const student of students) {
      const patchItem = buildStudentOptionalAutoRemovalPatch(indexes, student);
      if (!patchItem) continue;
      const syncKey = `${student.id}|${[...patchItem.removedFeeIds].sort().join(",")}|${indexes.paidByStudentId.get(student.id) || 0}`;
      if (syncedOptionalRemovalRef.current.has(syncKey)) continue;
      pendingStudents.push(student);
      newKeys.push(syncKey);
    }
    if (!pendingStudents.length) return;
    newKeys.forEach((key) => syncedOptionalRemovalRef.current.add(key));
    syncAutoRemovedOptionalFeesForStudents({
      students: pendingStudents,
      indexes,
      schoolId,
      year,
      profile,
    }).catch(() => {
      newKeys.forEach((key) => syncedOptionalRemovalRef.current.delete(key));
    });
  }, [studentsFetching, schoolId, year, students, indexes, profile]);

  function cleanStudentPayload(payload) {
    const selectedFeeIds = Array.isArray(payload.assignedFeeTypeIds) ? payload.assignedFeeTypeIds : [];
    const cleanSuspendedFees = {};
    if (payload.suspendedFees && typeof payload.suspendedFees === "object") {
      Object.entries(payload.suspendedFees).forEach(([feeTypeId, entry]) => {
        if (!entry || typeof entry !== "object") return;
        const reason = String(entry.reason || "").trim();
        if (!reason) return;
        const fee = indexes.feeTypeById.get(feeTypeId);
        cleanSuspendedFees[feeTypeId] = {
          reason,
          feeName: entry.feeName || fee?.name || "",
          suspendedAt: entry.suspendedAt || todayDate(),
          suspendedBy: entry.suspendedBy || profile?.uid || "",
          suspendedByName: entry.suspendedByName || profile?.fullName || profile?.email || "",
        };
      });
    }
    const feeIdsForAmounts = new Set([...selectedFeeIds, ...Object.keys(cleanSuspendedFees)]);
    const customFeeAmounts = [...feeIdsForAmounts].reduce((amounts, feeTypeId) => {
      const fee = feeTypes.find((item) => item.id === feeTypeId);
      const rawAmount = payload.customFeeAmounts?.[feeTypeId];
      amounts[feeTypeId] = Number(rawAmount !== undefined && rawAmount !== "" ? rawAmount : fee?.amount || 0);
      return amounts;
    }, {});
    const pinnedOptionalFeeTypeIds = Array.isArray(payload.pinnedOptionalFeeTypeIds)
      ? payload.pinnedOptionalFeeTypeIds.filter((feeTypeId) => selectedFeeIds.includes(feeTypeId) && !cleanSuspendedFees[feeTypeId])
      : [];
    const needsRoute = selectedFeeIds.some(
      (feeTypeId) => !cleanSuspendedFees[feeTypeId] && feeRequiresRoute(indexes.feeTypeById.get(feeTypeId), indexes.feeNameById),
    );
    const chosenRoute = needsRoute && payload.routeId
      ? (routeById.get(payload.routeId) || resolveStudentRoute(payload, routes))
      : null;
    const keepCarriedRoute = needsRoute && !chosenRoute && payload.routeId && payload.routeName;
    return {
      fullName: capitalizeEach(payload.fullName),
      admissionNumber: String(payload.admissionNumber || "").trim(),
      sex: payload.sex,
      classId: payload.classId,
      stream: payload.stream || "A",
      guardianName: capitalizeEach(payload.guardianName),
      phone: String(payload.phone || "").trim(),
      assignedFeeTypeIds: [...new Set([...selectedFeeIds, ...Object.keys(cleanSuspendedFees)])],
      customFeeAmounts,
      suspendedFees: cleanSuspendedFees,
      pinnedOptionalFeeTypeIds,
      routeId: chosenRoute ? chosenRoute.id : (keepCarriedRoute ? payload.routeId : ""),
      routeCode: chosenRoute ? chosenRoute.routeCode : (keepCarriedRoute ? (payload.routeCode || "") : ""),
      routeName: chosenRoute ? chosenRoute.name : (keepCarriedRoute ? payload.routeName : ""),
    };
  }

  function feePaidAmount(studentId, feeTypeId) {
    return indexes.paidByStudentFeeKey.get(`${studentId}|${feeTypeId}`) || 0;
  }

  function openInactiveStudentReport(student) {
    const studentClass = indexes.classById.get(student.classId);
    const feeRows = getStudentFeeTypesIndexed(indexes, student)
      .map((fee) => {
        const feeName = indexes.feeNameById.get(fee.feeNameId);
        const baseName = feeName?.name || fee.name || "Fee";
        const expected = Number(fee.amount || 0);
        const feePayments = [...(indexes.paymentsByStudentFeeKey.get(`${student.id}|${fee.id}`) || [])]
          .sort((a, b) => compareDates(a.paidAt, b.paidAt));
        const paid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
        return {
          feeTypeId: fee.id,
          feeName: fee.isSuspended ? `${baseName} (Suspended)` : baseName,
          bankInfo: feeBankInfo(fee),
          expected,
          paid,
          balance: expected - paid,
          status: fee.isSuspended ? "Suspended" : paid >= expected ? "Paid" : paid > 0 ? "Partial" : "Unpaid",
          payments: feePayments.map((payment) => ({
            id: payment.id,
            rawDate: payment.paidAt,
            date: formatDate(payment.paidAt),
            amount: Number(payment.amount || 0),
            receiptNo: payment.receiptNo || "-",
            method: payment.method || "Bank",
          })),
        };
      });
    const expected = feeRows.reduce((sum, row) => sum + row.expected, 0);
    const paid = feeRows.reduce((sum, row) => sum + row.paid, 0);
    setReportPreview({
      student,
      name: student.fullName,
      admission: student.admissionNumber,
      sex: student.sex || "-",
      className: studentClass?.name || "-",
      stream: student.stream || "A",
      expected,
      paid,
      balance: expected - paid,
      status: "Inactive",
      schoolName: currentSchool?.name || "",
      schoolRegion: currentSchool?.region || "",
      schoolDistrict: currentSchool?.district || "",
      schoolAddress: currentSchool?.address || "",
      schoolEmail: currentSchool?.email || "",
      schoolPhone: currentSchool?.phone || "",
      schoolLogoURL: currentSchool?.logoURL || "",
      studentPhone: student.phone || "",
      feeLabel: "All fees",
      termLabel: "",
      reportLabel: "Inactive student",
      dateLabel: new Date().toLocaleDateString("en-GB"),
      feeRows,
      ...buildPaymentBreakdown(feeRows),
    });
  }

  async function commitImportBatch(batchState) {
    if (batchState.count === 0) return batchState;
    await batchState.batch.commit();
    return { batch: writeBatch(db), count: 0 };
  }

  async function importStudentsFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!schoolId) {
      setStudentImportError("Select a school first.");
      return;
    }
    if (!canUploadStudents) {
      setStudentImportError("Student upload is allowed for admins only.");
      return;
    }

    setImportingStudents(true);
    setStudentImportMessage("");
    setStudentImportError("");

    try {
      const rows = await rowsFromStudentFile(file);
      if (rows.length < 2) throw new Error("The uploaded file has no records to import.");

      const headers = rows[0];
      const headerMap = new Map(headers.map((header, index) => [normalizeCsvKey(header), index]));
      const requiredGroups = [
        { label: "Full name", names: ["Full name", "NAME", "fullName", "Student"] },
        { label: "Prem", names: ["Prem", "ID", "admissionNumber"] },
        { label: "CLASS", names: ["CLASS", "class"] },
      ];
      const missingHeaders = requiredGroups.filter((group) => group.names.every((name) => !headerMap.has(normalizeCsvKey(name))));
      if (missingHeaders.length) throw new Error(`The file is missing required column(s): ${missingHeaders.map((group) => group.label).join(", ")}.`);

      const classIdByKey = new Map(classes.map((item) => [
        String(item.name || "").trim().toLowerCase(),
        item.id,
      ]));
      const classNameById = new Map(classes.map((item) => [item.id, String(item.name || "").trim().toLowerCase()]));
      const feeNameByHeaderKey = new Map(feeNames.map((item) => [normalizeCsvKey(item.name), item]));
      const feeColumns = headers
        .map((header, index) => ({ header, index, feeName: feeNameByHeaderKey.get(normalizeCsvKey(header)) }))
        .filter((item) => item.index >= studentTemplateBaseHeaders.length && item.feeName);
      const feeTypeByClassAndFeeName = new Map(feeTypes.map((item) => [`${item.classId}|${item.feeNameId}`, item]));
      const existingStudentKeys = new Set(students.flatMap((student) => {
        const admission = String(student.admissionNumber || "").trim();
        const className = classNameById.get(student.classId) || "";
        const classKey = `${student.fullName || ""}|${className}|${student.stream || "A"}|${student.phone || ""}`.toLowerCase();
        return [
          admission && admission !== "0" ? `prem:${admission}` : "",
          `student:${classKey}`,
        ].filter(Boolean);
      }));

      let batchState = { batch: writeBatch(db), count: 0 };
      let imported = 0;
      let skipped = 0;
      let createdClasses = 0;
      let nextImportClassIndex = (() => {
        const indexes = classes.map(classOrderValue).filter((value) => value !== Number.MAX_SAFE_INTEGER);
        return indexes.length ? Math.max(...indexes) + 1 : classes.length;
      })();

      for (const row of rows.slice(1)) {
        const admissionNumber = csvValue(row, headerMap, ["Prem", "ID", "admissionNumber"]);
        const fullName = csvValue(row, headerMap, ["Full name", "NAME", "fullName", "Student"]);
        if (!fullName) {
          skipped += 1;
          continue;
        }

        const className = csvValue(row, headerMap, ["CLASS", "class"]) || "Unassigned";
        const stream = (csvValue(row, headerMap, "stream") || "A").toUpperCase();
        const phone = csvValue(row, headerMap, ["Phone", "contact", "phone"]);
        const duplicateKey = admissionNumber && admissionNumber !== "0"
          ? `prem:${admissionNumber}`
          : `student:${`${capitalizeEach(fullName)}|${className.trim().toLowerCase()}|${stream}|${phone}`.toLowerCase()}`;
        if (existingStudentKeys.has(duplicateKey)) {
          skipped += 1;
          continue;
        }

        const classKey = className.trim().toLowerCase();
        let classId = classIdByKey.get(classKey);

        if (!classId) {
          const classRef = doc(collection(db, "classes"));
          const classIndex = nextImportClassIndex;
          const classCode = `class${classIndex}`;
          nextImportClassIndex += 1;
          classId = classRef.id;
          classIdByKey.set(classKey, classId);
          batchState.batch.set(classRef, {
            name: className,
            classCode,
            classIndex,
            schoolId,
            year: Number(year),
            createdAt: serverTimestamp(),
          });
          batchState.count += 1;
          createdClasses += 1;
        }

        const assignedFeeTypeIds = [];
        const customFeeAmounts = {};
        feeColumns.forEach(({ index, feeName }) => {
          const amount = parseImportAmount(row[index]);
          if (!Number.isFinite(amount) || amount <= 0) return;
          const feeType = feeTypeByClassAndFeeName.get(`${classId}|${feeName.id}`);
          if (!feeType) return;
          assignedFeeTypeIds.push(feeType.id);
          customFeeAmounts[feeType.id] = amount;
        });
        const classMandatoryFees = getAssignableFeeTypesIndexed(indexes, classId)
          .filter((ft) => !feeIsOptional(ft, indexes.feeNameById));
        classMandatoryFees.forEach((ft) => {
          if (!assignedFeeTypeIds.includes(ft.id)) {
            assignedFeeTypeIds.push(ft.id);
            customFeeAmounts[ft.id] = Number(ft.amount || 0);
          }
        });
        const explicitFeeSelection = feeColumns.length > 0 || classMandatoryFees.length > 0;
        const rawRouteValue = csvValue(row, headerMap, ["Route name", "Route", "routeName", "route", "routeCode"]);
        const matchedImportRoute = rawRouteValue
          ? (resolveStudentRoute({ routeName: rawRouteValue, routeCode: rawRouteValue }, routes)
            || routes.find((r) => normalizeCsvKey(r.routeCode) === normalizeCsvKey(rawRouteValue)))
          : null;
        const studentRef = doc(collection(db, "students"));
        const prevMatch = prevStudentLookup.findMatch({ admissionNumber, fullName: capitalizeEach(fullName) });
        const studentPayload = {
          fullName: capitalizeEach(fullName),
          admissionNumber,
          oldSystemId: admissionNumber,
          sex: capitalizeEach(csvValue(row, headerMap, ["sex", "SEX", "gender"])),
          classId,
          stream,
          guardianName: capitalizeEach(csvValue(row, headerMap, ["Guardian name", "guardianName", "guardian"])),
          phone,
          routeId: matchedImportRoute ? matchedImportRoute.id : "",
          routeCode: matchedImportRoute ? matchedImportRoute.routeCode : "",
          routeName: matchedImportRoute ? matchedImportRoute.name : "",
          importedFrom: file.name,
          status: csvValue(row, headerMap, "delete_status") === "1" ? "inactive" : "active",
          schoolId,
          year: Number(year),
          ...(prevMatch
            ? {
                promotedFromStudentId: prevMatch.student?.id || "",
                promotedFromYear: prevMatch.year,
                promotedFromClassName: prevMatch.className || "",
                promotedAt: serverTimestamp(),
              }
            : {}),
          createdAt: serverTimestamp(),
        };
        if (explicitFeeSelection) {
          studentPayload.assignedFeeTypeIds = assignedFeeTypeIds;
          studentPayload.customFeeAmounts = customFeeAmounts;
        }
        batchState.batch.set(studentRef, studentPayload);
        batchState.count += 1;
        imported += 1;
        existingStudentKeys.add(duplicateKey);

        if (batchState.count >= 450) {
          batchState = await commitImportBatch(batchState);
        }
      }

      await commitImportBatch(batchState);
      setStudentImportMessage(`Imported ${imported} students. Skipped ${skipped} duplicates/invalid rows. Created ${createdClasses} classes.`);
      recordActivity({
        action: "students.imported",
        actor: profile,
        schoolId,
        entity: "students",
        details: { fileName: file.name, imported, skipped, createdClasses, year: Number(year) },
      });
    } catch (error) {
      setStudentImportError(friendlyUploadError(error));
    } finally {
      setImportingStudents(false);
    }
  }

  async function importSingleFeePaymentFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!schoolId) {
      setStudentImportError("Select a school first.");
      return;
    }
    if (!canUseSingleFeePaymentImport) {
      setStudentImportError("This upload is allowed for Super Admin only.");
      return;
    }
    if (!selectedSingleFeeName) {
      setStudentImportError("Select a fee type first.");
      return;
    }

    setImportingStudents(true);
    setStudentImportMessage("");
    setStudentImportError("");

    try {
      const rows = await rowsFromStudentFile(file);
      if (rows.length < 2) throw new Error("The uploaded file has no records to import.");

      const headers = rows[0];
      const headerMap = new Map(headers.map((header, index) => [normalizeCsvKey(header), index]));
      const requiredGroups = [
        { label: "Full name", names: ["Full name", "NAME", "fullName", "Student"] },
        { label: "Prem", names: ["Prem", "ID", "admissionNumber"] },
        { label: "CLASS", names: ["CLASS", "class"] },
      ];
      const missingHeaders = requiredGroups.filter((group) => group.names.every((name) => !headerMap.has(normalizeCsvKey(name))));
      if (missingHeaders.length) throw new Error(`The file is missing required column(s): ${missingHeaders.map((group) => group.label).join(", ")}.`);

      const classIdByKey = new Map(classes.map((item) => [String(item.name || "").trim().toLowerCase(), item.id]));
      const classNameById = new Map(classes.map((item) => [item.id, String(item.name || "").trim().toLowerCase()]));
      const feeTypeByClassAndFeeName = new Map(feeTypes.map((item) => [`${item.classId}|${item.feeNameId}`, item]));
      const studentsByPrem = new Map();
      const studentsByComposite = new Map();
      students.forEach((student) => {
        const admission = String(student.admissionNumber || "").trim();
        if (admission && admission !== "0") studentsByPrem.set(admission, student);
        const className = classNameById.get(student.classId) || "";
        const key = `${student.fullName || ""}|${className}|${student.stream || "A"}|${student.phone || ""}`.toLowerCase();
        studentsByComposite.set(key, student);
      });

      const feeAmountColumnIndex = headerMap.get(normalizeCsvKey(selectedSingleFeeName.name));
      if (feeAmountColumnIndex === undefined) throw new Error(`The file is missing the fee column: ${selectedSingleFeeName.name}.`);

      let batchState = { batch: writeBatch(db), count: 0 };
      let importedStudents = 0;
      let updatedStudents = 0;
      let paymentsImported = 0;
      let skipped = 0;
      let createdClasses = 0;
      let missingFeeTypes = 0;
      let nextImportClassIndex = (() => {
        const indexes = classes.map(classOrderValue).filter((value) => value !== Number.MAX_SAFE_INTEGER);
        return indexes.length ? Math.max(...indexes) + 1 : classes.length;
      })();

      for (const row of rows.slice(1)) {
        const admissionNumber = csvValue(row, headerMap, ["Prem", "ID", "admissionNumber"]);
        const fullName = csvValue(row, headerMap, ["Full name", "NAME", "fullName", "Student"]);
        if (!fullName) {
          skipped += 1;
          continue;
        }

        const className = csvValue(row, headerMap, ["CLASS", "class"]) || "Unassigned";
        const classKey = className.trim().toLowerCase();
        const stream = (csvValue(row, headerMap, "stream") || "A").toUpperCase();
        const phone = csvValue(row, headerMap, ["Phone", "contact", "phone"]);
        let classId = classIdByKey.get(classKey);
        if (!classId) {
          const classRef = doc(collection(db, "classes"));
          const classIndex = nextImportClassIndex;
          const classCode = `class${classIndex}`;
          nextImportClassIndex += 1;
          classId = classRef.id;
          classIdByKey.set(classKey, classId);
          batchState.batch.set(classRef, {
            name: className,
            classCode,
            classIndex,
            schoolId,
            year: Number(year),
            createdAt: serverTimestamp(),
          });
          batchState.count += 1;
          createdClasses += 1;
        }

        const duplicateKey = admissionNumber && admissionNumber !== "0"
          ? `prem:${admissionNumber}`
          : `student:${`${capitalizeEach(fullName)}|${className.trim().toLowerCase()}|${stream}|${phone}`.toLowerCase()}`;
        const compositeKey = `${capitalizeEach(fullName)}|${className.trim().toLowerCase()}|${stream}|${phone}`.toLowerCase();
        const existingStudent = (admissionNumber && admissionNumber !== "0" ? studentsByPrem.get(admissionNumber) : null) || studentsByComposite.get(compositeKey);
        const studentRef = existingStudent ? doc(db, "students", existingStudent.id) : doc(collection(db, "students"));
        const feeType = feeTypeByClassAndFeeName.get(`${classId}|${selectedSingleFeeName.id}`);
        const feeExpectedAmount = parseImportAmount(row[feeAmountColumnIndex]);
        const shouldAssignFee = feeExpectedAmount > 0 && feeType;

        const paymentEntries = Array.from({ length: 10 }, (_, index) => {
          const amount = parseImportAmount(csvValue(row, headerMap, [`Paid amount ${index + 1}`, `paid amount ${index + 1}`, `Paid Amount ${index + 1}`]));
          const dateColumnIndex = headerMap.get(normalizeCsvKey(`Date ${index + 1}`));
          const paidDate = dateColumnIndex === undefined ? null : parseImportDate(row[dateColumnIndex]);
          return { amount, paidDate };
        }).filter((entry) => entry.amount > 0);

        if (feeExpectedAmount > 0 && !feeType) {
          missingFeeTypes += 1;
          skipped += 1;
          continue;
        }

        const existingAssignedFees = new Set(existingStudent?.assignedFeeTypeIds || []);
        const customFeeAmounts = { ...(existingStudent?.customFeeAmounts || {}) };
        if (shouldAssignFee) {
          existingAssignedFees.add(feeType.id);
          customFeeAmounts[feeType.id] = feeExpectedAmount;
        }

        if (existingStudent) {
          const studentUpdate = {
            fullName: capitalizeEach(fullName),
            admissionNumber,
            oldSystemId: admissionNumber,
            sex: capitalizeEach(csvValue(row, headerMap, ["sex", "SEX", "gender"])) || existingStudent.sex || "",
            classId,
            stream,
            guardianName: capitalizeEach(csvValue(row, headerMap, ["Guardian name", "guardianName", "guardian"])) || existingStudent.guardianName || "",
            phone: phone || existingStudent.phone || "",
            updatedAt: serverTimestamp(),
          };
          if (shouldAssignFee || Array.isArray(existingStudent.assignedFeeTypeIds)) {
            studentUpdate.assignedFeeTypeIds = [...existingAssignedFees];
            studentUpdate.customFeeAmounts = customFeeAmounts;
          }
          batchState.batch.update(studentRef, studentUpdate);
          updatedStudents += 1;
        } else {
          const prevMatch = prevStudentLookup.findMatch({ admissionNumber, fullName: capitalizeEach(fullName) });
          batchState.batch.set(studentRef, {
            fullName: capitalizeEach(fullName),
            admissionNumber,
            oldSystemId: admissionNumber,
            sex: capitalizeEach(csvValue(row, headerMap, ["sex", "SEX", "gender"])),
            classId,
            stream,
            guardianName: capitalizeEach(csvValue(row, headerMap, ["Guardian name", "guardianName", "guardian"])),
            phone,
            assignedFeeTypeIds: shouldAssignFee ? [feeType.id] : [],
            customFeeAmounts: shouldAssignFee ? customFeeAmounts : {},
            importedFrom: file.name,
            status: csvValue(row, headerMap, "delete_status") === "1" ? "inactive" : "active",
            schoolId,
            year: Number(year),
            ...(prevMatch
              ? {
                  promotedFromStudentId: prevMatch.student?.id || "",
                  promotedFromYear: prevMatch.year,
                  promotedFromClassName: prevMatch.className || "",
                  promotedAt: serverTimestamp(),
                }
              : {}),
            createdAt: serverTimestamp(),
          });
          importedStudents += 1;
          if (admissionNumber && admissionNumber !== "0") studentsByPrem.set(admissionNumber, { id: studentRef.id });
          studentsByComposite.set(compositeKey, { id: studentRef.id });
        }
        batchState.count += 1;

        if (shouldAssignFee) {
          paymentEntries.forEach(({ amount, paidDate }) => {
            const paymentRef = doc(collection(db, "payments"));
            const validDate = paidDate && !Number.isNaN(paidDate.getTime()) ? paidDate : new Date(`${todayDate()}T12:00:00`);
            batchState.batch.set(paymentRef, {
              studentId: studentRef.id,
              studentName: capitalizeEach(fullName),
              feeTypeId: feeType.id,
              amount,
              method: "Bank",
              receiptNo: "",
              schoolId,
              year: Number(year),
              feeTypeName: feeType.name || selectedSingleFeeName.name || "",
              stream,
              recordedBy: profile.uid,
              paidAt: Timestamp.fromDate(validDate),
              importedFrom: file.name,
              createdAt: serverTimestamp(),
            });
            batchState.count += 1;
            paymentsImported += 1;
          });
        }

        if (batchState.count >= 430) {
          batchState = await commitImportBatch(batchState);
        }
      }

      await commitImportBatch(batchState);
      setStudentImportMessage(`Imported ${importedStudents} students, updated ${updatedStudents}, payments ${paymentsImported}. Skipped ${skipped}${missingFeeTypes ? `, missing fee setup ${missingFeeTypes}` : ""}. Created ${createdClasses} classes.`);
      setSingleFeeImportOpen(false);
      recordActivity({
        action: "students.single_fee_payments_imported",
        actor: profile,
        schoolId,
        entity: "students",
        details: { fileName: file.name, feeNameId: selectedSingleFeeName.id, feeName: selectedSingleFeeName.name, importedStudents, updatedStudents, paymentsImported, skipped, missingFeeTypes, year: Number(year) },
      });
    } catch (error) {
      setStudentImportError(friendlyUploadError(error));
    } finally {
      setImportingStudents(false);
    }
  }

  async function saveNewStudent(formPayload) {
    const studentData = cleanStudentPayload(formPayload);
    const prevMatch = prevStudentLookup.findMatch(studentData);
    const docRef = await addDoc(collection(db, "students"), {
      ...studentData,
      status: "active",
      schoolId,
      year: Number(year),
      ...(prevMatch
        ? {
            promotedFromStudentId: prevMatch.student?.id || "",
            promotedFromYear: prevMatch.year,
            promotedFromClassName: prevMatch.className || "",
            promotedAt: serverTimestamp(),
          }
        : {}),
      createdAt: serverTimestamp(),
    });
    recordActivity({
      action: "students.created",
      actor: profile,
      schoolId,
      entity: "students",
      entityId: docRef.id,
      details: { admissionNumber: studentData.admissionNumber, fullName: studentData.fullName, year: Number(year) },
    });
    setShowRegisterStudent(false);
  }

  async function saveStudentEdit(draftPayload) {
    const invalidSuspension = Object.entries(draftPayload.suspendedFees || {}).find(
      ([, entry]) => entry && !String(entry.reason || "").trim(),
    );
    if (invalidSuspension) {
      const feeObj = indexes.feeTypeById.get(invalidSuspension[0]);
      return `Please enter a suspension reason for ${feeObj?.name || invalidSuspension[1]?.feeName || "the suspended fee"}.`;
    }
    const studentData = cleanStudentPayload(draftPayload);
    const assignedFeeIds = new Set(studentData.assignedFeeTypeIds || []);
    const paidRemovedFee = payments.find((payment) => (
      payment.studentId === draftPayload.id
      && Number(payment.amount || 0) > 0
      && !assignedFeeIds.has(payment.feeTypeId)
      && !studentData.suspendedFees?.[payment.feeTypeId]
    ));
    if (paidRemovedFee) {
      return `${paidRemovedFee.feeTypeName || "Paid fee"} already has payments, so it can't be removed from this student.`;
    }
    const assignable = getAssignableFeeTypesIndexed(indexes, studentData.classId);
    const underpaidFee = assignable.find((fee) => (
      assignedFeeIds.has(fee.id)
      && !studentData.suspendedFees?.[fee.id]
      && Number(studentData.customFeeAmounts?.[fee.id] || 0) < feePaidAmount(draftPayload.id, fee.id)
    ));
    if (underpaidFee) {
      return `${underpaidFee.name} amount cannot be less than paid amount ${money.format(feePaidAmount(draftPayload.id, underpaidFee.id))}.`;
    }
    const batch = writeBatch(db);
    batch.update(doc(db, "students", draftPayload.id), {
      ...studentData,
      updatedAt: serverTimestamp(),
    });
    payments.filter((payment) => payment.studentId === draftPayload.id).forEach((payment) => {
      batch.update(doc(db, "payments", payment.id), {
        studentName: studentData.fullName,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
    recordActivity({
      action: "students.updated",
      actor: profile,
      schoolId,
      entity: "students",
      entityId: draftPayload.id,
      details: {
        admissionNumber: studentData.admissionNumber,
        fullName: studentData.fullName,
        suspendedFeesCount: Object.keys(studentData.suspendedFees || {}).length,
        year: Number(year),
      },
    });
    setEditingStudent(null);
    return "";
  }

  async function confirmDeactivateStudent() {
    if (!confirmToggleStudent) return;
    const student = confirmToggleStudent;
    const isInactive = student.status === "inactive";
    setConfirmToggleBusy(true);
    try {
      await updateDoc(doc(db, "students", student.id), {
        status: isInactive ? "active" : "inactive",
        deactivatedAt: isInactive ? null : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: isInactive ? "students.activated" : "students.deactivated",
        actor: profile,
        schoolId,
        entity: "students",
        entityId: student.id,
        details: { fullName: student.fullName, admissionNumber: student.admissionNumber },
      });
      setConfirmToggleStudent(null);
    } finally {
      setConfirmToggleBusy(false);
    }
  }

  async function saveStudentPayment(student, paymentsToSave, studentPayment) {
    const batch = writeBatch(db);
    const paymentRefs = paymentsToSave.map((item) => ({ ...item, ref: doc(collection(db, "payments")) }));
    const extraPaidByFeeTypeId = {};
    paymentRefs.forEach(({ fee, amount, ref }) => {
      extraPaidByFeeTypeId[fee.id] = (extraPaidByFeeTypeId[fee.id] || 0) + Number(amount || 0);
      batch.set(ref, {
        studentId: student.id,
        feeTypeId: fee.id,
        amount,
        method: "Bank",
        receiptNo: capitalizeEach(studentPayment.receiptNo),
        schoolId,
        year: Number(year),
        feeTypeName: fee?.name || "",
        stream: student.stream || fee?.stream || "A",
        recordedBy: profile.uid,
        paidAt: Timestamp.fromDate(new Date(`${studentPayment.paidDate}T12:00:00`)),
        createdAt: serverTimestamp(),
      });
    });

    const paidFeeIdSet = new Set(Object.keys(extraPaidByFeeTypeId).filter((id) => extraPaidByFeeTypeId[id] > 0));
    const currentPinned = Array.isArray(student.pinnedOptionalFeeTypeIds) ? student.pinnedOptionalFeeTypeIds : [];
    const nextPinnedAfterPay = currentPinned.filter((id) => !paidFeeIdSet.has(id));
    const studentForCheck = nextPinnedAfterPay.length !== currentPinned.length
      ? { ...student, pinnedOptionalFeeTypeIds: nextPinnedAfterPay }
      : student;
    const autoRemoval = buildStudentOptionalAutoRemovalPatch(indexes, studentForCheck, extraPaidByFeeTypeId);
    if (autoRemoval) {
      batch.update(doc(db, "students", student.id), autoRemoval.patch);
    } else if (nextPinnedAfterPay.length !== currentPinned.length) {
      batch.update(doc(db, "students", student.id), {
        pinnedOptionalFeeTypeIds: nextPinnedAfterPay,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    recordActivity({
      action: "payments.recorded",
      actor: profile,
      schoolId,
      entity: "payments",
      entityId: paymentRefs.map((item) => item.ref.id).join(","),
      details: {
        studentId: student.id,
        studentName: student.fullName || "",
        payments: paymentsToSave.map(({ fee, amount }) => ({ feeTypeId: fee.id, feeTypeName: fee.name, amount })),
        amount: paymentsToSave.reduce((sum, item) => sum + item.amount, 0),
        method: "Bank",
        autoRemovedOptionalFeeIds: autoRemoval?.removedFeeIds || [],
        year: Number(year),
      },
    });
    if (autoRemoval) {
      recordActivity({
        action: "students.optional_fees_auto_removed",
        actor: profile,
        schoolId,
        entity: "students",
        entityId: student.id,
        details: {
          year: Number(year),
          count: 1,
          students: [{
            studentId: student.id,
            studentName: student.fullName || "",
            removedFeeIds: autoRemoval.removedFeeIds,
          }],
        },
      });
    }
    setPaymentStudent(null);
  }

  const { activeStudents, inactiveStudents, studentSummaryById } = useMemo(() => {
    const active = [];
    const inactive = [];
    const summaryMap = new Map();
    students.forEach((student) => {
      if (isActiveStudent(student)) active.push(student);
      else inactive.push(student);
      const breakdown = resolveStudentFeeBreakdown(indexes, student);
      const fees = breakdown.fees.filter((fee) => Number(fee.amount || 0) > 0);
      let expected = 0;
      let hasBalance = false;
      fees.forEach((fee) => {
        const feeAmt = Number(fee.amount || 0);
        expected += feeAmt;
        const feePaid = indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
        if (feeAmt - feePaid > 0) hasBalance = true;
      });
      const suspendedList = breakdown.fees
        .filter((fee) => fee.isSuspended)
        .map((fee) => ({
          name: indexes.feeNameById.get(fee.feeNameId)?.name || fee.name || "Fee",
          reason: fee.suspensionReason,
        }));
      const paid = indexes.paidByStudentId.get(student.id) || 0;
      const classLabelText = `${indexes.classById.get(student.classId)?.name || "-"}-${student.stream || "A"}`;
      const needsRoute = fees.some((fee) => !fee.isSuspended && feeRequiresRoute(fee, indexes.feeNameById));
      const matchedRoute = resolveStudentRoute(student, routes);
      const routeDisplay = matchedRoute
        ? `${matchedRoute.name} (${matchedRoute.routeCode})`
        : (student.routeId && student.routeName ? `${student.routeName} (${student.routeCode || "Route"})` : "");
      const prevMatch = prevStudentLookup.findMatch(student);
      const promotedFromLabel = prevMatch
        ? `Promoted from ${prevMatch.year}${prevMatch.className ? ` (${prevMatch.className})` : ""}`
        : "";
      summaryMap.set(student.id, {
        expected,
        paid,
        hasBalance,
        classLabel: classLabelText,
        needsRoute,
        routeDisplay,
        promotedFromLabel,
        suspendedList,
      });
    });
    return { activeStudents: active, inactiveStudents: inactive, studentSummaryById: summaryMap };
  }, [students, indexes, routes, prevStudentLookup]);

  const visibleStudents = showInactiveStudents ? inactiveStudents : activeStudents;
  const shown = useMemo(() => {
    const term = deferredSearch.trim().toLowerCase();
    return visibleStudents.filter((student) => (
      (!classFilter || student.classId === classFilter)
      && (!term || `${student.fullName || ""} ${student.admissionNumber || ""}`.toLowerCase().includes(term))
    ));
  }, [visibleStudents, classFilter, deferredSearch]);

  const getStudentSortValue = useMemo(() => (student, colIndex) => {
    const meta = studentSummaryById.get(student.id);
    if (colIndex === 0) return student.fullName || "";
    if (colIndex === 1) return student.sex || "-";
    if (colIndex === 2) return meta?.classLabel || "-";
    if (colIndex === 3) return meta?.expected || 0;
    if (colIndex === 4) return meta?.paid || 0;
    return "";
  }, [studentSummaryById]);

  const renderStudentRow = (student) => {
    const meta = studentSummaryById.get(student.id) || { expected: 0, paid: 0, hasBalance: false, classLabel: "-", needsRoute: false, routeDisplay: "", suspendedList: [] };
    return [
      <div>
        <strong>{student.fullName}</strong>
        {meta.promotedFromLabel ? (
          <div className="muted" style={{ fontSize: "12px", color: "#047857" }}>{meta.promotedFromLabel}</div>
        ) : null}
        {meta.suspendedList?.length > 0 ? (
          <div className="muted" style={{ fontSize: "12px", color: "var(--danger)" }}>
            Suspended: {meta.suspendedList.map((item) => `${item.name} (${item.reason})`).join(", ")}
          </div>
        ) : null}
        {meta.routeDisplay ? (
          <div className="muted" style={{ fontSize: "12px" }}>Route: {meta.routeDisplay}</div>
        ) : meta.needsRoute ? (
          <div className="row-note" style={{ color: "var(--warning)" }}>Route required (Edit student or open Routes)</div>
        ) : null}
      </div>,
      student.sex || "-",
      meta.classLabel,
      <span className="money-cell">{money.format(meta.expected)}</span>,
      <span className="money-cell">{money.format(meta.paid)}</span>,
      showInactiveStudents ? (
        <div className="table-actions">
          <button className="icon-button promoted-action-button" onClick={() => setConfirmToggleStudent(student)} title="Restore student"><UserCheck size={17} /></button>
          <button className="icon-button" onClick={() => openInactiveStudentReport(student)} title="View PDF report"><Download size={17} /></button>
        </div>
      ) : (
        <div className="table-actions">
          <button className="icon-button" onClick={() => setEditingStudent(student)} title="Edit student"><Pencil size={17} /></button>
          {canPayFeesFromStudents && (
            <button
              className={`icon-button ${meta.hasBalance ? "" : "muted-action-button"}`}
              onClick={() => setPaymentStudent(student)}
              disabled={!meta.hasBalance}
              title={meta.hasBalance ? "Pay fees" : "Fees fully paid"}
            ><CircleDollarSign size={17} /></button>
          )}
          <button className="icon-button danger-button" onClick={() => setConfirmToggleStudent(student)} title="Deactivate student"><UserX size={17} /></button>
        </div>
      ),
    ];
  };

  return (
    <section>
      <div className="student-filter-bar">
        <label>School
          <input value={currentSchool?.name || "Assigned school"} disabled />
        </label>
        <label>Academic Year
          <input value={year} disabled />
        </label>
        <label>Class
          <select value={classFilter} onChange={(e) => setClassFilter(e.target.value)} disabled={!schoolId}>
            <option value="">All classes</option>
            {orderedClasses.map((classItem) => <option key={classItem.id} value={classItem.id}>{classItem.name || "-"}</option>)}
          </select>
        </label>
      </div>
      <div className="page-actions">
        <button className="primary" onClick={() => setShowRegisterStudent(true)} disabled={!schoolId}><Plus size={17} /> Register student</button>
        <button className="button-link" type="button" onClick={() => downloadStudentTemplate(feeNames)}><Download size={17} /> Download template</button>
        {canUseSingleFeePaymentImport && (
          <button
            className="button-link"
            type="button"
            onClick={() => {
              setStudentImportError("");
              setStudentImportMessage("");
              setSingleFeeNameId((current) => current || feeNames[0]?.id || "");
              setSingleFeeImportOpen(true);
            }}
            disabled={!schoolId || feeNames.length === 0}
          >
            <Download size={17} /> Single fee payments
          </button>
        )}
        {canUploadStudents && (
          <label className={`file-button ${importingStudents ? "disabled" : ""}`}>
            {importingStudents ? <Loader small /> : <Upload size={17} />}
            Upload students file
            <input type="file" accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importStudentsFile} disabled={importingStudents || !schoolId} />
          </label>
        )}
        {!inactiveOnly && (
          <button
            className={`button-link page-actions-right ${showInactiveStudents ? "filter-active-button" : ""}`}
            type="button"
            onClick={() => setShowInactiveStudents((value) => !value)}
            disabled={!schoolId}
          >
            <UserX size={17} /> Inactive students ({inactiveStudents.length})
          </button>
        )}
      </div>
      {studentImportMessage && <p className="success">{studentImportMessage}</p>}
      {studentImportError && <p className="error">{studentImportError}</p>}
      {singleFeeImportOpen && (
        <Modal title="Single fee payments template" onClose={() => setSingleFeeImportOpen(false)}>
          <div className="form-stack">
            <label>Fee type
              <select required value={singleFeeNameId} onChange={(event) => setSingleFeeNameId(event.target.value)}>
                <option value="">Select fee type</option>
                {feeNames.map((feeName) => (
                  <option value={feeName.id} key={feeName.id}>{feeName.name} - {money.format(feeName.amount || 0)}</option>
                ))}
              </select>
            </label>
            <div className="page-actions">
              <button type="button" className="button-link" disabled={!selectedSingleFeeName} onClick={() => downloadSingleFeePaymentTemplate(selectedSingleFeeName)}>
                <Download size={17} /> Download selected fee template
              </button>
              <label className={`file-button ${importingStudents || !selectedSingleFeeName ? "disabled" : ""}`}>
                {importingStudents ? <Loader small /> : <Upload size={17} />}
                Upload selected fee payments
                <input type="file" accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importSingleFeePaymentFile} disabled={importingStudents || !selectedSingleFeeName || !schoolId} />
              </label>
            </div>
            <p className="empty-inline">This template contains one fee type, Paid amount 1-10, and Date 1-10. Blank amount cells are skipped.</p>
          </div>
        </Modal>
      )}
      {showRegisterStudent && (
        <RegisterStudentModal
          year={year}
          schoolId={schoolId}
          orderedClasses={orderedClasses}
          indexes={indexes}
          routes={routes}
          onSave={saveNewStudent}
          onClose={() => setShowRegisterStudent(false)}
        />
      )}
      {editingStudent && (
        <EditStudentModal
          student={editingStudent}
          year={year}
          orderedClasses={orderedClasses}
          indexes={indexes}
          routes={routes}
          onSaveEdit={saveStudentEdit}
          onClose={() => setEditingStudent(null)}
        />
      )}
      {paymentStudent && (
        <PayFeesModal
          student={paymentStudent}
          indexes={indexes}
          onSavePayment={saveStudentPayment}
          onClose={() => setPaymentStudent(null)}
        />
      )}
      {confirmToggleStudent && (
        <Modal
          title={`${confirmToggleStudent.status === "inactive" ? "Restore" : "Deactivate"} student`}
          onClose={() => !confirmToggleBusy && setConfirmToggleStudent(null)}
        >
          <div className="form-stack">
            <p className="notice">
              {confirmToggleStudent.status === "inactive" ? "Activate" : "Deactivate"} <strong>{confirmToggleStudent.fullName}</strong>?
            </p>
            <div className="modal-actions">
              <button type="button" className="action-button secondary-button" onClick={() => setConfirmToggleStudent(null)} disabled={confirmToggleBusy}>Cancel</button>
              <button type="button" className="primary" onClick={confirmDeactivateStudent} disabled={confirmToggleBusy}>
                {confirmToggleBusy ? <Loader small /> : confirmToggleStudent.status === "inactive" ? "Activate student" : "Deactivate student"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      <StudentCollectionReportModal
        reportPreview={reportPreview}
        pdfLayout={pdfLayout}
        currentSchool={currentSchool}
        year={year}
        onClose={() => setReportPreview(null)}
      />
      <Panel title={showInactiveStudents ? "Inactive students" : "Students"}>
        <div className="search"><Search size={16} /><input placeholder="Search students" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <DataTable
          columns={["Name", "Sex", "Class", "Expected", "Paid", "Actions"]}
          items={shown}
          getSortValue={getStudentSortValue}
          renderRow={renderStudentRow}
          loading={studentsFetching}
          loadingText="Loading students..."
        />
      </Panel>
    </section>
  );
}

