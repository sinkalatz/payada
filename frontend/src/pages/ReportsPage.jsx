import React, { useDeferredValue, useEffect, useMemo, useState } from "react";
import { ArrowUp, CheckCircle2, Download, Pencil, Search, Upload, UsersRound, X } from "lucide-react";
import { Timestamp, collection, db, doc, getDoc, query, serverTimestamp, updateDoc, writeBatch } from "../services/dbClient";
import { Loader, Modal, Panel, DataTable } from "../components/UiPrimitives";
import {
  money,
  todayDate,
  makeSessionId,
  logoFileToDataUrl,
  friendlyUploadError,
  friendlyPdfLayoutError,
  recordActivity,
  dateFromValue,
  formatDate,
  compareDates,
  escapeHtml,
  safeImageUrl,
  safeCssHexColor,
  safeCssFontFamily,
  feeBankInfo,
  bankInfoHtml,
  FEES_REPORT_LAYOUT_TYPE,
  fontOptions,
  tokenHelpText,
  clampNumber,
  normalizeFeesReportLayout,
  applyFeesReportTokens,
  useDocument,
  classOrderValue,
  routeNumberLabel,
  schoolRoutesForYear,
  nextRouteNumberMeta,
  resolveStudentRoute,
  isActiveStudent,
  buildSchoolFeeIndexes,
  getStudentFeeTypesIndexed,
  buildPaymentBreakdown,
  feePeriodTarget,
  termName,
  currentTermIndex,
  studentPromotionPayload,
  normalizeCsvKey,
  reportStatusClassName,
  useScoped,
} from "../utils/appHelpers";

export function PromoteStudentModal({
  student,
  year,
  nextAcademicYear,
  promotableClasses,
  defaultClassId,
  canPromote,
  overpaidFees,
  nextClassFeeOptions,
  carryoverTargetFeeTypeId,
  onPromote,
  onClose,
}) {
  const [promoteClassId, setPromoteClassId] = useState(defaultClassId);
  const [carryoverTargets, setCarryoverTargets] = useState({});
  const [promoteError, setPromoteError] = useState("");
  const [saving, setSaving] = useState(false);
  const nextFeeOptions = nextClassFeeOptions(promoteClassId);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!promoteClassId || saving) return;
    setPromoteError("");
    setSaving(true);
    try {
      const errorMessage = await onPromote(student, promoteClassId, carryoverTargets);
      if (errorMessage) setPromoteError(errorMessage);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Promote ${student.fullName} to ${nextAcademicYear}`} onClose={onClose}>
      <form className="form-stack" onSubmit={handleSubmit}>
        <label>Next year class
          <select required value={promoteClassId} onChange={(event) => {
            setPromoteClassId(event.target.value);
            setCarryoverTargets({});
          }}>
            <option value="">Select class</option>
            {promotableClasses.map((classItem) => (
              <option value={classItem.id} key={classItem.id}>{classItem.name || "-"}</option>
            ))}
          </select>
        </label>
        {promotableClasses.length === 0 && <p className="error">No eligible classes found for {nextAcademicYear}. Register next year setup first.</p>}
        {!canPromote && <p className="error">This student has not completed all fees for {year}.</p>}
        {overpaidFees.length > 0 && (
          <div className="carryover-targets">
            <strong>Overpaid amount transfer</strong>
            <span>Select which {nextAcademicYear} fee should receive each overpaid amount.</span>
            {nextFeeOptions.length === 0 && <p className="error">The selected next year class has no fees. Add fees for this class first.</p>}
            {overpaidFees.map(({ fee, extraAmount }) => (
              <label key={fee.id}>
                {fee.name || "Fee"} overpaid {money.format(extraAmount)}
                <select
                  required
                  value={carryoverTargetFeeTypeId(fee, promoteClassId, carryoverTargets)}
                  onChange={(event) => setCarryoverTargets((current) => ({ ...current, [fee.id]: event.target.value }))}
                >
                  <option value="">Select next year fee</option>
                  {nextFeeOptions.map((feeType) => (
                    <option value={feeType.id} key={feeType.id}>
                      {feeType.feeName} - {money.format(Number(feeType.amount || 0))}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
        {promoteError && <p className="error">{promoteError}</p>}
        <button className="primary" disabled={!canPromote || !promoteClassId || promotableClasses.length === 0 || saving}>
          {saving ? <Loader small /> : <ArrowUp size={17} />} Promote student
        </button>
      </form>
    </Modal>
  );
}

export function BulkPromoteModal({
  className,
  nextAcademicYear,
  promotableClasses,
  defaultClassId,
  carryoverFees,
  nextClassFeeOptions,
  carryoverTargetFeeTypeId,
  busy,
  onPromoteClass,
  onClose,
}) {
  const [bulkPromoteClassId, setBulkPromoteClassId] = useState(defaultClassId);
  const [bulkCarryoverTargets, setBulkCarryoverTargets] = useState({});
  const [bulkPromoteError, setBulkPromoteError] = useState("");
  const nextFeeOptions = nextClassFeeOptions(bulkPromoteClassId);

  async function handleSubmit(event) {
    event.preventDefault();
    setBulkPromoteError("");
    const errorMessage = await onPromoteClass(bulkPromoteClassId, bulkCarryoverTargets);
    if (errorMessage) setBulkPromoteError(errorMessage);
  }

  return (
    <Modal title={`Promote ${className || "selected class"} to ${nextAcademicYear}`} onClose={onClose}>
      <form className="form-stack" onSubmit={handleSubmit}>
        <label>Next year class
          <select required value={bulkPromoteClassId} onChange={(event) => {
            setBulkPromoteClassId(event.target.value);
            setBulkCarryoverTargets({});
          }}>
            <option value="">Select class</option>
            {promotableClasses.map((classItem) => (
              <option value={classItem.id} key={classItem.id}>{classItem.name || "-"}</option>
            ))}
          </select>
        </label>
        {carryoverFees.length > 0 && (
          <div className="carryover-targets">
            <strong>Overpaid amount transfer</strong>
            <span>Select which {nextAcademicYear} fee should receive overpaid amounts for this class.</span>
            {nextFeeOptions.length === 0 && <p className="error">The selected next year class has no fees. Add fees for this class first.</p>}
            {carryoverFees.map(({ fee, extraAmount }) => (
              <label key={fee.id}>
                {fee.name || "Fee"} overpaid total {money.format(extraAmount)}
                <select
                  required
                  value={carryoverTargetFeeTypeId(fee, bulkPromoteClassId, bulkCarryoverTargets)}
                  onChange={(event) => setBulkCarryoverTargets((current) => ({ ...current, [fee.id]: event.target.value }))}
                >
                  <option value="">Select next year fee</option>
                  {nextFeeOptions.map((feeType) => (
                    <option value={feeType.id} key={feeType.id}>
                      {feeType.feeName} - {money.format(Number(feeType.amount || 0))}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
        {promotableClasses.length === 0 && <p className="error">No eligible classes found for {nextAcademicYear}. Register next year setup first.</p>}
        {bulkPromoteError && <p className="error">{bulkPromoteError}</p>}
        <button className="primary" disabled={!bulkPromoteClassId || busy || promotableClasses.length === 0}>
          {busy ? <Loader small /> : <UsersRound size={17} />} Promote class
        </button>
      </form>
    </Modal>
  );
}

const PDF_TEXT_BLOCKS = ["header", "title", "meta", "bodyNote", "footer"];
const PDF_BLOCK_LABELS = {
  schoolLogo: "School logo",
  systemLogo: "System logo",
  watermarkLogo: "Watermark logo",
  header: "Header",
  title: "Title",
  meta: "Report info",
  bodyNote: "Body note",
  summary: "Summary",
  payments: "Payments",
  footer: "Footer",
};

function renderBankInfoLines(bankInfo) {
  return String(bankInfo || "-").split("\n").map((line, index) => (
    <React.Fragment key={`${line}-${index}`}>
      {index > 0 && <br />}
      {line || "-"}
    </React.Fragment>
  ));
}

function estimatedFeeSummaryHeight(rowCount) {
  return 30 + Math.max(rowCount, 1) * 30 + 30;
}

function dynamicPaymentsTop(layoutData, previewData) {
  const summary = layoutData?.blocks?.summary;
  const paymentsBlock = layoutData?.blocks?.payments;
  if (!summary || !paymentsBlock || summary.hidden) return Number(paymentsBlock?.y || 0);
  const savedGap = Math.max(Number(paymentsBlock.y || 0) - (Number(summary.y || 0) + estimatedFeeSummaryHeight(1)), 8);
  const rowCount = Math.max(previewData?.feeRows?.length || 0, 1);
  return Number(summary.y || 0) + estimatedFeeSummaryHeight(rowCount) + savedGap;
}

function balanceDisplayValue(value) {
  const amount = Number(value || 0);
  return amount < 0 ? `(${money.format(Math.abs(amount))})` : money.format(amount);
}

export function PdfDesignerModal({
  initialLayout,
  currentSchool,
  designerPreview,
  year,
  isSuper,
  schoolId,
  savedPdfLayout,
  profile,
  onClose,
}) {
  const [pdfDraft, setPdfDraft] = useState(() => normalizeFeesReportLayout(initialLayout, currentSchool));
  const [pdfSelectedBlock, setPdfSelectedBlock] = useState("header");
  const [pdfLayoutSaving, setPdfLayoutSaving] = useState(false);
  const [pdfLayoutError, setPdfLayoutError] = useState("");
  const selectedPdfBlock = pdfDraft?.blocks?.[pdfSelectedBlock];

  function updatePdfDraft(field, value) {
    setPdfLayoutError("");
    setPdfDraft((current) => ({ ...normalizeFeesReportLayout(current, currentSchool), [field]: value }));
  }

  function updatePdfBlock(blockId, patch) {
    setPdfLayoutError("");
    setPdfDraft((current) => {
      const normalized = normalizeFeesReportLayout(current, currentSchool);
      return {
        ...normalized,
        blocks: {
          ...normalized.blocks,
          [blockId]: {
            ...normalized.blocks[blockId],
            ...patch,
          },
        },
      };
    });
  }

  function movePdfBlock(blockId, dx, dy) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block) return;
    updatePdfBlock(blockId, {
      x: clampNumber(Number(block.x || 0) + dx, 0, 560, block.x || 0),
      y: clampNumber(Number(block.y || 0) + dy, 0, 810, block.y || 0),
    });
  }

  async function handleExtraLogoUpload(file) {
    if (!file) return;
    try {
      const dataUrl = await logoFileToDataUrl(file);
      setPdfDraft((current) => {
        const normalized = normalizeFeesReportLayout(current, currentSchool);
        return {
          ...normalized,
          extraLogoDataUrl: dataUrl,
          blocks: {
            ...normalized.blocks,
            systemLogo: {
              ...normalized.blocks.systemLogo,
              dataUrl,
              hidden: false,
            },
          },
        };
      });
    } catch (error) {
      setPdfLayoutError(friendlyPdfLayoutError(error));
    }
  }

  async function handleWatermarkLogoUpload(file) {
    if (!file) return;
    try {
      const dataUrl = await logoFileToDataUrl(file);
      setPdfDraft((current) => {
        const normalized = normalizeFeesReportLayout(current, currentSchool);
        return {
          ...normalized,
          watermarkLogoDataUrl: dataUrl,
          blocks: {
            ...normalized.blocks,
            watermarkLogo: {
              ...normalized.blocks.watermarkLogo,
              dataUrl,
              hidden: false,
            },
          },
        };
      });
    } catch (error) {
      setPdfLayoutError(friendlyPdfLayoutError(error));
    }
  }

  function removeUploadedPdfLogo(blockId, dataField) {
    setPdfDraft((current) => {
      const normalized = normalizeFeesReportLayout(current, currentSchool);
      return {
        ...normalized,
        [dataField]: "",
        blocks: {
          ...normalized.blocks,
          [blockId]: {
            ...normalized.blocks[blockId],
            dataUrl: "",
            hidden: true,
          },
        },
      };
    });
  }

  async function savePdfLayout(event) {
    event.preventDefault();
    if (!isSuper || !schoolId || !pdfDraft) return;
    setPdfLayoutSaving(true);
    setPdfLayoutError("");
    const normalized = normalizeFeesReportLayout(pdfDraft, currentSchool);
    try {
      const layoutPayload = {
        ...normalized,
        schoolId,
        type: FEES_REPORT_LAYOUT_TYPE,
        updatedBy: profile.uid,
        updatedAt: serverTimestamp(),
        createdAt: savedPdfLayout?.createdAt || serverTimestamp(),
      };
      await updateDoc(doc(db, "schools", schoolId), {
        feesReportPdfLayout: layoutPayload,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "reports.pdf_layout_saved",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: {
          type: FEES_REPORT_LAYOUT_TYPE,
          fontFamily: normalized.fontFamily,
          systemLogo: !normalized.blocks.systemLogo.hidden,
          movedBlocks: Object.keys(normalized.blocks).length,
        },
      });
      onClose();
    } catch (error) {
      setPdfLayoutError(friendlyPdfLayoutError(error));
    } finally {
      setPdfLayoutSaving(false);
    }
  }

  function pdfBlockText(blockId) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block) return "";
    return pdfSelectedBlock === blockId
      ? block.text || ""
      : applyFeesReportTokens(block.text, designerPreview, year);
  }

  function renderPdfEditorTextBlock(blockId) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block || block.hidden) return null;
    const selected = pdfSelectedBlock === blockId;
    return (
      <button
        type="button"
        className={`pdf-word-block pdf-word-text ${selected ? "selected" : ""}`}
        style={{
          left: block.x,
          top: block.y,
          width: block.w,
          fontSize: `${block.size}px`,
          fontWeight: block.bold ? 800 : 400,
          textAlign: block.align,
        }}
        onClick={() => setPdfSelectedBlock(blockId)}
        key={blockId}
      >
        {selected ? (
          <textarea
            value={pdfBlockText(blockId)}
            onChange={(event) => updatePdfBlock(blockId, { text: event.target.value, hidden: false })}
            onClick={(event) => event.stopPropagation()}
          />
        ) : (
          <span>{pdfBlockText(blockId) || PDF_BLOCK_LABELS[blockId]}</span>
        )}
      </button>
    );
  }

  function renderPdfEditorLogoBlock(blockId, src) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block || block.hidden || !src) return null;
    const selected = pdfSelectedBlock === blockId;
    const watermark = block.type === "watermark";
    return (
      <button
        type="button"
        className={`pdf-word-block pdf-word-logo ${watermark ? "pdf-word-watermark" : ""} ${selected ? "selected" : ""}`}
        style={{ left: block.x, top: block.y, width: block.size, height: block.size, opacity: watermark ? block.opacity : 1 }}
        onClick={() => setPdfSelectedBlock(blockId)}
        key={blockId}
      >
        <img src={src} alt="" />
        {selected && <strong>{PDF_BLOCK_LABELS[blockId]}</strong>}
      </button>
    );
  }

  return (
    <Modal title="Fee report PDF layout" onClose={onClose}>
      <form className="pdf-designer word-mode" onSubmit={savePdfLayout}>
        <div className="pdf-word-toolbar">
          <select value={pdfDraft.fontFamily} onChange={(event) => updatePdfDraft("fontFamily", event.target.value)} aria-label="Font">
            {fontOptions.map((font) => <option value={font} key={font}>{font}</option>)}
          </select>
          <label>Margin<input type="number" min="4" max="24" value={pdfDraft.pageMargin} onChange={(event) => updatePdfDraft("pageMargin", event.target.value)} /></label>
          <label>Border<input type="color" value={pdfDraft.borderColor} onChange={(event) => updatePdfDraft("borderColor", event.target.value)} /></label>
          <label>Table<input type="color" value={pdfDraft.tableHeaderColor} onChange={(event) => updatePdfDraft("tableHeaderColor", event.target.value)} /></label>
          <label className="logo-upload-preview pdf-logo-upload">
            <Upload size={18} />
            <span>System logo<small>Upload using the same school logo control.</small></span>
            <input type="file" accept="image/*" onChange={(event) => handleExtraLogoUpload(event.target.files?.[0])} />
          </label>
          <label className="logo-upload-preview pdf-logo-upload">
            <Upload size={18} />
            <span>Watermark logo<small>Background logo behind the report.</small></span>
            <input type="file" accept="image/*" onChange={(event) => handleWatermarkLogoUpload(event.target.files?.[0])} />
          </label>
          <button className="primary" disabled={pdfLayoutSaving}>{pdfLayoutSaving ? <Loader small /> : <Pencil size={17} />} Save PDF layout</button>
        </div>
        <div className="pdf-word-tools">
          <div className="pdf-block-tabs">
            {Object.keys(pdfDraft.blocks).map((blockId) => (
              <button
                type="button"
                className={pdfSelectedBlock === blockId ? "active" : ""}
                onClick={() => setPdfSelectedBlock(blockId)}
                key={blockId}
              >
                {PDF_BLOCK_LABELS[blockId]}
              </button>
            ))}
          </div>
          {selectedPdfBlock && (
            <div className="pdf-selected-tools">
              <button type="button" onClick={() => movePdfBlock(pdfSelectedBlock, 0, -8)}>Up</button>
              <button type="button" onClick={() => movePdfBlock(pdfSelectedBlock, 0, 8)}>Down</button>
              <button type="button" onClick={() => movePdfBlock(pdfSelectedBlock, -8, 0)}>Left</button>
              <button type="button" onClick={() => movePdfBlock(pdfSelectedBlock, 8, 0)}>Right</button>
              <label>X<input type="number" value={selectedPdfBlock.x || 0} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { x: event.target.value })} /></label>
              <label>Y<input type="number" value={selectedPdfBlock.y || 0} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { y: event.target.value })} /></label>
              {selectedPdfBlock.type !== "logo" && selectedPdfBlock.type !== "watermark" && <label>Width<input type="number" min="90" max="560" value={selectedPdfBlock.w || 240} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { w: event.target.value })} /></label>}
              <label>Size<input type="number" min={selectedPdfBlock.type === "logo" || selectedPdfBlock.type === "watermark" ? 28 : 8} max={selectedPdfBlock.type === "watermark" ? 700 : selectedPdfBlock.type === "logo" ? 140 : 30} value={selectedPdfBlock.size || 12} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { size: event.target.value })} /></label>
              {selectedPdfBlock.type === "watermark" && <label>Opacity<input type="number" min="0.03" max="0.35" step="0.01" value={selectedPdfBlock.opacity || 0.1} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { opacity: event.target.value })} /></label>}
              {selectedPdfBlock.type === "text" && <button type="button" className={selectedPdfBlock.bold ? "active" : ""} onClick={() => updatePdfBlock(pdfSelectedBlock, { bold: !selectedPdfBlock.bold })}>Bold</button>}
              {selectedPdfBlock.type === "text" && (
                <select value={selectedPdfBlock.align || "left"} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { align: event.target.value })} aria-label="Align">
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              )}
              <label><input type="checkbox" checked={!selectedPdfBlock.hidden} onChange={(event) => updatePdfBlock(pdfSelectedBlock, { hidden: !event.target.checked })} /> Show</label>
              {pdfSelectedBlock === "watermarkLogo" && (
                <label className="logo-upload-preview pdf-logo-upload pdf-selected-upload">
                  <Upload size={16} />
                  <span>{selectedPdfBlock.dataUrl || pdfDraft.watermarkLogoDataUrl ? "Change watermark" : "Upload watermark"}</span>
                  <input type="file" accept="image/*" onChange={(event) => handleWatermarkLogoUpload(event.target.files?.[0])} />
                </label>
              )}
              {pdfSelectedBlock === "systemLogo" && (
                <label className="logo-upload-preview pdf-logo-upload pdf-selected-upload">
                  <Upload size={16} />
                  <span>{selectedPdfBlock.dataUrl || pdfDraft.extraLogoDataUrl ? "Change system logo" : "Upload system logo"}</span>
                  <input type="file" accept="image/*" onChange={(event) => handleExtraLogoUpload(event.target.files?.[0])} />
                </label>
              )}
              {pdfSelectedBlock === "systemLogo" && (selectedPdfBlock.dataUrl || pdfDraft.extraLogoDataUrl) && <button type="button" onClick={() => removeUploadedPdfLogo("systemLogo", "extraLogoDataUrl")}>Remove system logo</button>}
              {pdfSelectedBlock === "watermarkLogo" && (selectedPdfBlock.dataUrl || pdfDraft.watermarkLogoDataUrl) && <button type="button" onClick={() => removeUploadedPdfLogo("watermarkLogo", "watermarkLogoDataUrl")}>Remove watermark</button>}
            </div>
          )}
        </div>
        <div className="pdf-word-page-wrap">
          <div
            className="pdf-word-page"
            style={{
              fontFamily: `${pdfDraft.fontFamily}, Arial, sans-serif`,
              borderColor: pdfDraft.borderColor,
            }}
          >
            {renderPdfEditorLogoBlock("watermarkLogo", pdfDraft.blocks.watermarkLogo.dataUrl || pdfDraft.watermarkLogoDataUrl)}
            {renderPdfEditorLogoBlock("schoolLogo", designerPreview.schoolLogoURL)}
            {renderPdfEditorLogoBlock("systemLogo", pdfDraft.blocks.systemLogo.dataUrl || pdfDraft.extraLogoDataUrl)}
            {PDF_TEXT_BLOCKS.map((blockId) => renderPdfEditorTextBlock(blockId))}
            {!pdfDraft.blocks.summary.hidden && (
              <button
                type="button"
                className={`pdf-word-block pdf-word-table ${pdfSelectedBlock === "summary" ? "selected" : ""}`}
                style={{ left: pdfDraft.blocks.summary.x, top: pdfDraft.blocks.summary.y, width: pdfDraft.blocks.summary.w }}
                onClick={() => setPdfSelectedBlock("summary")}
              >
                <table>
                  <colgroup className="fee-summary-cols"><col /><col /><col /><col /><col /></colgroup>
                  <thead>
                    <tr><th style={{ background: pdfDraft.tableHeaderColor }}>Fee type</th><th style={{ background: pdfDraft.tableHeaderColor }}>Bank</th><th style={{ background: pdfDraft.tableHeaderColor }}>Expected</th><th style={{ background: pdfDraft.tableHeaderColor }}>Paid</th><th style={{ background: pdfDraft.tableHeaderColor }}>Debt</th></tr>
                  </thead>
                  <tbody>
                    {designerPreview.feeRows.map((feeRow, index) => (
                      <tr key={`${feeRow.feeName}-${index}`}>
                        <td>{feeRow.feeName}</td>
                        <td>{renderBankInfoLines(feeRow.bankInfo)}</td>
                        <td>{money.format(feeRow.expected)}</td>
                        <td>{money.format(feeRow.paid)}</td>
                        <td>{balanceDisplayValue(feeRow.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr><td>Total</td><td>-</td><td>{money.format(designerPreview.expected)}</td><td>{money.format(designerPreview.paid)}</td><td>{balanceDisplayValue(designerPreview.balance)}</td></tr>
                  </tfoot>
                </table>
              </button>
            )}
            {!pdfDraft.blocks.payments.hidden && (
              <button
                type="button"
                className={`pdf-word-block pdf-word-table ${pdfSelectedBlock === "payments" ? "selected" : ""}`}
                style={{ left: pdfDraft.blocks.payments.x, top: dynamicPaymentsTop(pdfDraft, designerPreview), width: pdfDraft.blocks.payments.w }}
                onClick={() => setPdfSelectedBlock("payments")}
              >
                <strong>Fee payment breakdown</strong>
                <table>
                  <colgroup>
                    <col style={{ width: "18%" }} />
                    <col style={{ width: "17%" }} />
                    {(designerPreview.paymentColumns || []).map((column) => <col key={column.key} />)}
                    <col style={{ width: "16%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th style={{ background: pdfDraft.tableHeaderColor }}>Payment date</th>
                      <th style={{ background: pdfDraft.tableHeaderColor }}>Receipt</th>
                      {(designerPreview.paymentColumns || []).map((column) => (
                        <th key={column.key} style={{ background: pdfDraft.tableHeaderColor }}>{column.label}</th>
                      ))}
                      <th style={{ background: pdfDraft.tableHeaderColor }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(designerPreview.paymentRows || []).map((payment) => (
                      <tr key={payment.key}>
                        <td>{payment.date || "-"}</td>
                        <td>{payment.receiptNo || "-"}</td>
                        {(designerPreview.paymentColumns || []).map((column) => (
                          <td key={column.key} className="money-cell">{Number(payment.amounts?.[column.key] || 0) > 0 ? money.format(payment.amounts[column.key]) : "-"}</td>
                        ))}
                        <td className="money-cell total-cell">{money.format(payment.total || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan="2">Total</td>
                      {(designerPreview.paymentColumns || []).map((column) => (
                        <td key={column.key} className="money-cell total-cell">{money.format(designerPreview.paymentColumnTotals?.[column.key] || 0)}</td>
                      ))}
                      <td className="money-cell total-cell">{money.format(designerPreview.paymentGrandTotal || 0)}</td>
                    </tr>
                  </tfoot>
                </table>
              </button>
            )}
          </div>
        </div>
        <p className="empty-inline pdf-token-strip">Tokens: {tokenHelpText}</p>
        {pdfLayoutError && <p className="error">{pdfLayoutError}</p>}
      </form>
    </Modal>
  );
}

export function ReportPreviewModal({ reportPreview, pdfLayout, currentSchool, year, onPrint, onClose }) {
  const layout = normalizeFeesReportLayout(pdfLayout, currentSchool);

  function renderPreviewTextBlock(blockId) {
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

  function renderPreviewLogoBlock(blockId, src) {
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
          {renderPreviewLogoBlock("watermarkLogo", layout.blocks.watermarkLogo.dataUrl || layout.watermarkLogoDataUrl)}
          {renderPreviewLogoBlock("schoolLogo", reportPreview.schoolLogoURL)}
          {renderPreviewLogoBlock("systemLogo", layout.blocks.systemLogo.dataUrl || layout.extraLogoDataUrl)}
          {PDF_TEXT_BLOCKS.map((blockId) => renderPreviewTextBlock(blockId))}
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
                    <td>{renderBankInfoLines(feeRow.bankInfo)}</td>
                    <td>{money.format(feeRow.expected)}</td>
                    <td>{money.format(feeRow.paid)}</td>
                    <td>{balanceDisplayValue(feeRow.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td>Total</td><td>-</td><td>{money.format(reportPreview.expected)}</td><td>{money.format(reportPreview.paid)}</td><td>{balanceDisplayValue(reportPreview.balance)}</td></tr>
              </tfoot>
            </table>
          )}
          {!layout.blocks.payments.hidden && (
            <div
              className="pdf-report-block pdf-report-payments"
              style={{ left: layout.blocks.payments.x, top: dynamicPaymentsTop(layout, reportPreview), width: layout.blocks.payments.w }}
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
      <button type="button" className="primary" onClick={onPrint}><Download size={17} /> Print / Save PDF</button>
    </Modal>
  );
}

export function Reports({ schoolId, year, profile, availableYears = [], currentSchool }) {
  const isSuper = profile.role === "super_admin";
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const reportsFetching = studentsLoading || classesLoading || feeNamesLoading || feeTypesLoading || paymentsLoading;
  const pdfLayoutId = schoolId ? `${schoolId}_${FEES_REPORT_LAYOUT_TYPE}` : "";
  const { item: savedPdfLayout } = useDocument("pdfLayouts", pdfLayoutId, Boolean(schoolId));
  const nextAcademicYear = Number(year) + 1;
  const nextYearIsAvailable = availableYears.includes(nextAcademicYear);
  const { items: nextYearClasses } = useScoped("classes", schoolId, nextAcademicYear, "name");
  const { items: nextYearFeeNames } = useScoped("feeNames", schoolId, nextAcademicYear, "name");
  const { items: nextYearFeeTypes } = useScoped("feeTypes", schoolId, nextAcademicYear, "name");
  const { items: nextYearStudents } = useScoped("students", schoolId, nextAcademicYear, "fullName");
  const [classFilter, setClassFilter] = useState("");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [feeNameFilter, setFeeNameFilter] = useState("");
  const [periodFilter, setPeriodFilter] = useState("");
  const [promotingStudent, setPromotingStudent] = useState(null);
  const [bulkPromoting, setBulkPromoting] = useState(false);
  const [bulkPromoteOpen, setBulkPromoteOpen] = useState(false);
  const [bulkPromoteMessage, setBulkPromoteMessage] = useState("");
  const [bulkPromoteError, setBulkPromoteError] = useState("");
  const [reportPreview, setReportPreview] = useState(null);
  const [showPdfDesigner, setShowPdfDesigner] = useState(false);
  const savedSchoolPdfLayout = currentSchool?.feesReportPdfLayout || null;
  const pdfLayout = useMemo(
    () => normalizeFeesReportLayout(savedSchoolPdfLayout || savedPdfLayout, currentSchool),
    [savedSchoolPdfLayout, savedPdfLayout, currentSchool],
  );

  const orderedClasses = useMemo(
    () => [...classes].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [classes],
  );
  const orderedNextYearClasses = useMemo(
    () => [...nextYearClasses].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [nextYearClasses],
  );
  const orderedFeeNames = useMemo(
    () => [...feeNames].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))),
    [feeNames],
  );
  const selectedFeeName = useMemo(
    () => feeNames.find((feeName) => feeName.id === feeNameFilter),
    [feeNames, feeNameFilter],
  );
  const selectedPeriods = Array.isArray(selectedFeeName?.paymentPeriods) ? selectedFeeName.paymentPeriods : [];

  const nextFeeNameByName = useMemo(
    () => new Map(nextYearFeeNames.map((item) => [normalizeCsvKey(item.name), item])),
    [nextYearFeeNames],
  );
  const nextFeeTypeByClassAndFeeName = useMemo(
    () => new Map(nextYearFeeTypes.map((item) => [`${item.classId}|${item.feeNameId}`, item])),
    [nextYearFeeTypes],
  );
  const nextFeeNameById = useMemo(
    () => new Map(nextYearFeeNames.map((item) => [item.id, item])),
    [nextYearFeeNames],
  );
  const currentYearRoutes = useMemo(
    () => schoolRoutesForYear(currentSchool, year),
    [currentSchool, year],
  );
  const nextYearRoutes = useMemo(
    () => schoolRoutesForYear(currentSchool, nextAcademicYear),
    [currentSchool, nextAcademicYear],
  );

  const indexes = useMemo(
    () => buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames),
    [classes, feeTypes, payments, feeNames],
  );
  const promotedStudentIdSet = useMemo(
    () => new Set(nextYearStudents.map((nextStudent) => nextStudent.promotedFromStudentId).filter(Boolean)),
    [nextYearStudents],
  );

  useEffect(() => {
    if (!feeNameFilter) {
      setPeriodFilter("");
      return;
    }
    if (selectedPeriods.length > 0) {
      setPeriodFilter(currentTermIndex(selectedPeriods));
    }
  }, [feeNameFilter, selectedFeeName?.paymentPeriods]);

  const studentPromotionMeta = useMemo(() => {
    const meta = new Map();
    for (const student of students) {
      if (!isActiveStudent(student)) continue;
      const studentFees = getStudentFeeTypesIndexed(indexes, student);
      const nonZeroFees = studentFees.filter((fee) => Number(fee.amount || 0) > 0);
      let overallBalance = 0;
      for (const fee of studentFees) {
        const expected = Number(fee.amount || 0);
        const paid = indexes.paidByStudentAndFee.get(`${student.id}|${fee.id}`) || 0;
        overallBalance += Math.max(expected - paid, 0);
      }
      const canPromote = nonZeroFees.length > 0 && overallBalance <= 0;
      const isPromoted = promotedStudentIdSet.has(student.id);
      const currentClass = indexes.classById.get(student.classId);
      const currentOrder = classOrderValue(currentClass);
      const promoteOptionsCount = currentOrder === Number.MAX_SAFE_INTEGER
        ? orderedNextYearClasses.length
        : orderedNextYearClasses.filter((item) => classOrderValue(item) >= currentOrder).length;
      meta.set(student.id, {
        studentClass: currentClass,
        studentFees,
        canPromote,
        isPromoted,
        promoteOptionsCount,
      });
    }
    return meta;
  }, [students, indexes, promotedStudentIdSet, orderedNextYearClasses]);

  const report = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const rows = [];
    for (const student of students) {
      if (!isActiveStudent(student)) continue;
      if (classFilter && student.classId !== classFilter) continue;
      if (q) {
        const query = `${student.fullName || ""} ${student.admissionNumber || ""}`.toLowerCase();
        if (!query.includes(q)) continue;
      }
      const meta = studentPromotionMeta.get(student.id);
      const studentClass = meta?.studentClass || indexes.classById.get(student.classId);
      const allFees = meta?.studentFees || getStudentFeeTypesIndexed(indexes, student);
      const selectedFees = feeNameFilter
        ? allFees.filter((fee) => fee.feeNameId === feeNameFilter)
        : allFees;
      let expected = 0;
      let paid = 0;
      let periodExpected = 0;
      for (const fee of selectedFees) {
        expected += Number(fee.amount || 0);
        paid += indexes.paidByStudentAndFee.get(`${student.id}|${fee.id}`) || 0;
        if (feeNameFilter && selectedFeeName) {
          periodExpected += feePeriodTarget(selectedFeeName, fee.amount, periodFilter);
        }
      }
      const resolvedPeriodExpected = feeNameFilter && selectedFeeName && selectedFees.length
        ? periodExpected
        : expected;
      const reportExpected = periodFilter !== "" ? resolvedPeriodExpected : expected;
      if (feeNameFilter && reportExpected <= 0) continue;
      const rawBalance = reportExpected - paid;
      const promotionReady = Boolean(meta?.canPromote);
      const promoted = promotionReady && Boolean(meta?.isPromoted);
      const status = !feeNameFilter && promoted
        ? "Paid & Promoted"
        : periodFilter !== ""
        ? (paid >= reportExpected && reportExpected > 0 ? "Completed" : "Not completed")
        : (paid >= reportExpected && reportExpected > 0 ? "Paid" : paid > 0 ? "Partial" : "Unpaid");
      rows.push({
        id: student.id,
        student,
        name: student.fullName,
        admission: student.admissionNumber,
        sex: student.sex || "-",
        className: studentClass?.name || "-",
        classOrder: classOrderValue(studentClass),
        stream: student.stream || "A",
        expected: reportExpected,
        paid,
        balance: rawBalance,
        status,
        promotionReady,
        promoted,
        promoteOptionsCount: meta?.promoteOptionsCount || 0,
      });
    }
    rows.sort((a, b) => a.classOrder - b.classOrder || String(a.name).localeCompare(String(b.name)));
    return rows;
  }, [students, classFilter, deferredSearch, feeNameFilter, periodFilter, selectedFeeName, indexes, studentPromotionMeta]);

  function isStudentPromoted(student) {
    return promotedStudentIdSet.has(student.id);
  }

  function promotableNextClasses(student) {
    const currentClass = indexes.classById.get(student.classId);
    const currentOrder = classOrderValue(currentClass);
    if (currentOrder === Number.MAX_SAFE_INTEGER) return orderedNextYearClasses;
    return orderedNextYearClasses.filter((item) => classOrderValue(item) >= currentOrder);
  }

  function defaultNextClassId(student) {
    const options = promotableNextClasses(student);
    const currentClass = indexes.classById.get(student.classId);
    return (
      options.find((item) => classOrderValue(item) === classOrderValue(currentClass))
      || options[0]
    )?.id || "";
  }

  function promotableNextClassesForSelectedClass() {
    const currentClass = indexes.classById.get(classFilter);
    const currentOrder = classOrderValue(currentClass);
    if (currentOrder === Number.MAX_SAFE_INTEGER) return orderedNextYearClasses;
    return orderedNextYearClasses.filter((item) => classOrderValue(item) >= currentOrder);
  }

  function canPromoteStudent(student) {
    return Boolean(studentPromotionMeta.get(student.id)?.canPromote);
  }

  function carryoverPaymentDate(payment) {
    const date = dateFromValue(payment.paidAt);
    return date ? Timestamp.fromDate(date) : Timestamp.fromDate(new Date(`${todayDate()}T12:00:00`));
  }

  function studentOverpaidCarryovers(student) {
    const studentPayments = indexes.paymentsByStudent.get(student.id) || [];
    return getStudentFeeTypesIndexed(indexes, student).flatMap((fee) => {
      const expected = Number(fee.amount || 0);
      if (expected <= 0) return [];
      let covered = 0;
      return studentPayments
        .filter((payment) => payment.feeTypeId === fee.id)
        .sort((a, b) => compareDates(a.paidAt, b.paidAt))
        .flatMap((payment) => {
          const amount = Number(payment.amount || 0);
          if (amount <= 0) return [];
          const amountUsedForExpected = Math.max(Math.min(expected - covered, amount), 0);
          const carryoverAmount = amount - amountUsedForExpected;
          covered += amount;
          if (carryoverAmount <= 0) return [];
          return [{
            fee,
            amount: carryoverAmount,
            paidAt: carryoverPaymentDate(payment),
            receiptNo: payment.receiptNo || `Carryover ${year}`,
            method: payment.method || "Bank",
          }];
        });
    });
  }

  function studentOverpaidFees(student) {
    const totals = new Map();
    studentOverpaidCarryovers(student).forEach(({ fee, amount }) => {
      const current = totals.get(fee.id) || { fee, extraAmount: 0 };
      current.extraAmount += amount;
      totals.set(fee.id, current);
    });
    return [...totals.values()];
  }

  function nextClassFeeOptions(classId) {
    return nextYearFeeTypes
      .filter((feeType) => feeType.classId === classId)
      .map((feeType) => ({
        ...feeType,
        feeName: nextFeeNameById.get(feeType.feeNameId)?.name || feeType.name || "Fee",
      }))
      .sort((a, b) => String(a.feeName || "").localeCompare(String(b.feeName || "")));
  }

  function suggestedCarryoverFeeTypeId(fee, classId) {
    const currentFeeName = indexes.feeNameById.get(fee.feeNameId);
    const nextFeeName = nextFeeNameByName.get(normalizeCsvKey(currentFeeName?.name));
    const nextFeeType = nextFeeName ? nextFeeTypeByClassAndFeeName.get(`${classId}|${nextFeeName.id}`) : null;
    return nextFeeType?.id || "";
  }

  function carryoverTargetFeeTypeId(fee, classId, targets) {
    return targets[fee.id] || suggestedCarryoverFeeTypeId(fee, classId);
  }

  function carryoverFeesForStudents(selectedStudents) {
    const totals = new Map();
    selectedStudents.forEach((student) => {
      studentOverpaidFees(student).forEach(({ fee, extraAmount }) => {
        const current = totals.get(fee.id) || { fee, extraAmount: 0 };
        current.extraAmount += extraAmount;
        totals.set(fee.id, current);
      });
    });
    return [...totals.values()].sort((a, b) => String(a.fee.name || "").localeCompare(String(b.fee.name || "")));
  }

  function missingCarryoverTargets(selectedStudents, classId, targets) {
    if (!classId) return [];
    const options = nextClassFeeOptions(classId);
    const optionIds = new Set(options.map((option) => option.id));
    return carryoverFeesForStudents(selectedStudents).filter(({ fee }) => {
      const targetId = carryoverTargetFeeTypeId(fee, classId, targets);
      return !targetId || !optionIds.has(targetId);
    });
  }

  async function ensureNextYearRoutesForPromotion(targetStudents) {
    const canEditSchool = profile.role === "super_admin" || profile.role === "school_admin";
    let baseSchool = currentSchool;
    if (schoolId) {
      try {
        const snap = await getDoc(doc(db, "schools", schoolId));
        if (snap.exists()) baseSchool = { id: snap.id, ...snap.data() };
      } catch {
        baseSchool = currentSchool;
      }
    }
    const sourceRoutes = schoolRoutesForYear(baseSchool, year);
    const workingNextRoutes = [...schoolRoutesForYear(baseSchool, nextAcademicYear)];
    if (!canEditSchool || !schoolId) {
      return { sourceRoutes, nextRoutes: workingNextRoutes };
    }
    let nextIndex = nextRouteNumberMeta(workingNextRoutes).routeIndex;
    let added = false;
    targetStudents.forEach((student) => {
      if (!student?.routeId && !student?.routeName) return;
      const sourceRoute = student.routeId ? sourceRoutes.find((r) => r.id === student.routeId) : null;
      const routeName = sourceRoute?.name || student.routeName || "";
      if (!routeName) return;
      const existing = resolveStudentRoute(student, workingNextRoutes, sourceRoutes);
      if (existing) return;
      workingNextRoutes.push({
        id: makeSessionId(),
        routeIndex: nextIndex,
        routeCode: routeNumberLabel(nextIndex),
        name: routeName,
        year: Number(nextAcademicYear),
        copiedFromYear: Number(year),
        copiedFromRouteId: sourceRoute?.id || student.routeId || "",
        createdAt: Date.now(),
      });
      nextIndex += 1;
      added = true;
    });
    if (added) {
      const nextRoutesByYear = {
        ...(baseSchool?.routesByYear || {}),
        [String(nextAcademicYear)]: workingNextRoutes,
      };
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
    }
    return { sourceRoutes, nextRoutes: workingNextRoutes };
  }

  function addStudentPromotionToBatch(batch, student, classId, targets = {}, targetNextRoutes = nextYearRoutes, sourceRoutes = currentYearRoutes) {
    const studentRef = doc(collection(db, "students"));
    const carriedPayments = [];
    const matchedNextRoute = resolveStudentRoute(student, targetNextRoutes, sourceRoutes)
      || sourceRoutes.find((item) => item.id === student.routeId)
      || null;
    batch.set(studentRef, studentPromotionPayload(student, classId, nextAcademicYear, matchedNextRoute));
    studentOverpaidCarryovers(student).forEach(({ fee, amount, paidAt, receiptNo, method }) => {
      const nextFeeTypeId = carryoverTargetFeeTypeId(fee, classId, targets);
      const nextFeeType = nextYearFeeTypes.find((item) => item.id === nextFeeTypeId && item.classId === classId);
      if (!nextFeeType) return;
      const nextFeeName = nextFeeNameById.get(nextFeeType.feeNameId);
      const paymentRef = doc(collection(db, "payments"));
      batch.set(paymentRef, {
        studentId: studentRef.id,
        studentName: student.fullName || "",
        feeTypeId: nextFeeType.id,
        amount,
        method: method || "Bank",
        receiptNo,
        schoolId,
        year: nextAcademicYear,
        feeTypeName: nextFeeName?.name || nextFeeType.name || fee.name || "",
        stream: student.stream || "A",
        recordedBy: profile.uid,
        paidAt,
        carryoverFromYear: Number(year),
        carryoverFromStudentId: student.id,
        carryoverFromFeeTypeId: fee.id,
        createdAt: serverTimestamp(),
      });
      carriedPayments.push({ feeTypeId: nextFeeType.id, amount, feeTypeName: nextFeeName?.name || nextFeeType.name || fee.name || "", paidAt });
    });
    return { studentRef, carriedPayments, writeCount: 1 + carriedPayments.length };
  }

  async function promoteStudent(student, promoteClassId, carryoverTargets) {
    if (!student || !promoteClassId) return "";
    if (!canPromoteStudent(student)) {
      return `${student.fullName} has not completed all fees for ${year}.`;
    }
    const missingTargets = missingCarryoverTargets([student], promoteClassId, carryoverTargets);
    if (missingTargets.length > 0) {
      return "Select a next year fee for every overpaid fee before promoting.";
    }
    if (isStudentPromoted(student)) {
      return `${student.fullName} is already registered in ${nextAcademicYear}.`;
    }
    const { sourceRoutes, nextRoutes } = await ensureNextYearRoutesForPromotion([student]);
    const batch = writeBatch(db);
    const { studentRef, carriedPayments } = addStudentPromotionToBatch(batch, student, promoteClassId, carryoverTargets, nextRoutes, sourceRoutes);
    await batch.commit();
    recordActivity({
      action: "students.promoted",
      actor: profile,
      schoolId,
      entity: "students",
      entityId: studentRef.id,
      details: {
        fullName: student.fullName,
        admissionNumber: student.admissionNumber,
        fromYear: Number(year),
        toYear: nextAcademicYear,
        classId: promoteClassId,
        carriedPayments,
      },
    });
    setPromotingStudent(null);
    return "";
  }

  async function promoteSelectedClass(bulkPromoteClassId, bulkCarryoverTargets) {
    setBulkPromoteMessage("");
    setBulkPromoteError("");
    if (!classFilter) return "Select one class before promoting a whole class.";
    if (feeNameFilter) return "Bulk promote is available on All fees only.";
    if (!bulkPromoteClassId) return "Select next year class.";
    const className = indexes.classById.get(classFilter)?.name || "selected class";
    const classStudents = students.filter((student) => student.classId === classFilter && student.status !== "inactive");
    const promotableStudents = classStudents.filter((student) => canPromoteStudent(student) && !isStudentPromoted(student));
    const skipped = classStudents.length - promotableStudents.length;

    if (promotableStudents.length === 0) {
      return `No eligible students found in ${className}.`;
    }
    const missingTargets = missingCarryoverTargets(promotableStudents, bulkPromoteClassId, bulkCarryoverTargets);
    if (missingTargets.length > 0) {
      return "Select a next year fee for every overpaid fee before promoting this class.";
    }
    setBulkPromoting(true);
    try {
      const { sourceRoutes, nextRoutes } = await ensureNextYearRoutesForPromotion(promotableStudents);
      let batch = writeBatch(db);
      let batchWrites = 0;
      let promoted = 0;
      let carriedPayments = [];
      for (const student of promotableStudents) {
        const promotion = addStudentPromotionToBatch(batch, student, bulkPromoteClassId, bulkCarryoverTargets, nextRoutes, sourceRoutes);
        batchWrites += promotion.writeCount;
        promoted += 1;
        carriedPayments = carriedPayments.concat(promotion.carriedPayments);
        if (batchWrites >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          batchWrites = 0;
        }
      }
      if (batchWrites > 0) await batch.commit();
      recordActivity({
        action: "students.bulk_promoted",
        actor: profile,
        schoolId,
        entity: "students",
        details: {
          classId: classFilter,
          className,
          fromYear: Number(year),
          toYear: nextAcademicYear,
          promoted,
          skipped,
          carriedPaymentCount: carriedPayments.length,
          carriedAmount: carriedPayments.reduce((sum, item) => sum + Number(item.amount || 0), 0),
        },
      });
      setBulkPromoteMessage(`Promoted ${promoted} students from ${className}. ${skipped > 0 ? `Skipped ${skipped}.` : ""}`);
      setBulkPromoteOpen(false);
      return "";
    } catch (error) {
      return friendlyUploadError(error);
    } finally {
      setBulkPromoting(false);
    }
  }

  function buildPaymentBreakdown(feeRows) {
    const paymentColumns = feeRows.map((feeRow, index) => ({
      key: feeRow.feeTypeId || `fee-${index}`,
      label: feeRow.feeName || `Fee ${index + 1}`,
    }));
    const columnTotals = Object.fromEntries(paymentColumns.map((column) => [column.key, 0]));
    const rowMap = new Map();
    feeRows.forEach((feeRow, feeIndex) => {
      const feeKey = feeRow.feeTypeId || `fee-${feeIndex}`;
      feeRow.payments.forEach((payment) => {
        const date = payment.date || "-";
        const receiptNo = payment.receiptNo || "-";
        const groupKey = `${date}__${receiptNo}`;
        if (!rowMap.has(groupKey)) {
          rowMap.set(groupKey, {
            key: groupKey,
            rawDate: payment.rawDate,
            date,
            receiptNo,
            amounts: {},
            total: 0,
          });
        }
        const row = rowMap.get(groupKey);
        row.amounts[feeKey] = Number(row.amounts[feeKey] || 0) + Number(payment.amount || 0);
        row.total += Number(payment.amount || 0);
        columnTotals[feeKey] = Number(columnTotals[feeKey] || 0) + Number(payment.amount || 0);
      });
    });
    const paymentRows = Array.from(rowMap.values()).sort((a, b) => compareDates(b.rawDate, a.rawDate));
    return {
      paymentColumns,
      paymentRows,
      paymentColumnTotals: columnTotals,
      paymentGrandTotal: paymentRows.reduce((sum, row) => sum + Number(row.total || 0), 0),
    };
  }

  function openStudentReport(item) {
    const studentPayments = indexes.paymentsByStudent.get(item.student.id) || [];
    const feeRows = getStudentFeeTypesIndexed(indexes, item.student)
      .filter((fee) => Number(fee.amount || 0) > 0)
      .map((fee) => {
        const feeName = indexes.feeNameById.get(fee.feeNameId);
        const expected = Number(fee.amount || 0);
        const feePayments = studentPayments
          .filter((payment) => payment.feeTypeId === fee.id)
          .sort((a, b) => compareDates(b.paidAt, a.paidAt));
        const paid = feePayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
        const balance = expected - paid;
        return {
          feeTypeId: fee.id,
          feeName: feeName?.name || fee.name || "Fee",
          bankInfo: feeBankInfo(fee),
          expected,
          paid,
          balance,
          status: paid >= expected ? "Paid" : paid > 0 ? "Partial" : "Unpaid",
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
    const paymentBreakdown = buildPaymentBreakdown(feeRows);
    setReportPreview({
      ...item,
      schoolName: currentSchool?.name || "",
      schoolRegion: currentSchool?.region || "",
      schoolDistrict: currentSchool?.district || "",
      schoolPhone: currentSchool?.phone || "",
      schoolLogoURL: currentSchool?.logoURL || "",
      studentPhone: item.student?.phone || "",
      feeLabel: selectedFeeName?.name || "All fees",
      termLabel: selectedPeriods.length && periodFilter !== "" ? termName(selectedPeriods[Number(periodFilter)], Number(periodFilter)) : "",
      feeRows,
      ...paymentBreakdown,
    });
  }

  function printReportPreview() {
    if (!reportPreview) return;
    const layout = normalizeFeesReportLayout(pdfLayout, currentSchool);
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
          <td>${escapeHtml(balanceDisplayValue(feeRow.balance))}</td>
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
      ? `left:${Number(paymentsBlock.x || 0)}px;top:${dynamicPaymentsTop(layout, reportPreview)}px;${paymentsBlock.w ? `width:${Number(paymentsBlock.w)}px;` : ""}`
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
                    <tr><td>Total</td><td>-</td><td>${escapeHtml(money.format(reportPreview.expected))}</td><td>${escapeHtml(money.format(reportPreview.paid))}</td><td>${escapeHtml(balanceDisplayValue(reportPreview.balance))}</td></tr>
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

  const designerPreview = useMemo(() => reportPreview || {
    name: report[0]?.name || "Student Name",
    className: report[0]?.className || "Class",
    stream: report[0]?.stream || "A",
    expected: report[0]?.expected || 0,
    paid: report[0]?.paid || 0,
    balance: report[0]?.balance || 0,
    status: report[0]?.status || "Status",
    schoolName: currentSchool?.name || "School",
    schoolRegion: currentSchool?.region || "",
    schoolDistrict: currentSchool?.district || "",
    schoolPhone: currentSchool?.phone || "",
    schoolLogoURL: currentSchool?.logoURL || "",
    studentPhone: "",
    feeLabel: selectedFeeName?.name || "All fees",
    termLabel: selectedPeriods.length && periodFilter !== "" ? termName(selectedPeriods[Number(periodFilter)], Number(periodFilter)) : "",
    feeRows: [
      {
        feeTypeId: "sample-fee",
        feeName: selectedFeeName?.name || "Registered fee",
        bankInfo: "Account name\nBank name - Account number",
        expected: report[0]?.expected || 0,
        paid: report[0]?.paid || 0,
        balance: report[0]?.balance || 0,
        status: report[0]?.status || "Status",
      },
    ],
    paymentColumns: [{ key: "sample-fee", label: selectedFeeName?.name || "Registered fee" }],
    paymentRows: [{
      key: "sample-row",
      date: todayDate(),
      receiptNo: "Receipt",
      amounts: { "sample-fee": report[0]?.paid || 0 },
      total: report[0]?.paid || 0,
    }],
    paymentColumnTotals: { "sample-fee": report[0]?.paid || 0 },
    paymentGrandTotal: report[0]?.paid || 0,
  }, [reportPreview, report, currentSchool, selectedFeeName, selectedPeriods, periodFilter]);

  const reportColumns = feeNameFilter
    ? ["Student", "Class", "Stream", "Expected", "Paid", "Debt", "Status"]
    : ["Student", "Class", "Stream", "Expected", "Paid", "Debt", "Status", "Actions"];

  const bulkPromotableOptions = useMemo(() => {
    if (!bulkPromoteOpen) return [];
    return promotableNextClassesForSelectedClass();
  }, [bulkPromoteOpen, classFilter, indexes, orderedNextYearClasses]);

  const bulkDefaultClassId = useMemo(() => {
    if (!bulkPromoteOpen) return "";
    const selectedOrder = classOrderValue(indexes.classById.get(classFilter));
    return (bulkPromotableOptions.find((item) => classOrderValue(item) === selectedOrder) || bulkPromotableOptions[0])?.id || "";
  }, [bulkPromoteOpen, bulkPromotableOptions, classFilter, indexes]);

  const bulkCarryoverFees = useMemo(() => {
    if (!bulkPromoteOpen || !classFilter) return [];
    const eligibleStudents = students.filter(
      (student) => student.classId === classFilter && student.status !== "inactive" && canPromoteStudent(student) && !isStudentPromoted(student),
    );
    return carryoverFeesForStudents(eligibleStudents);
  }, [bulkPromoteOpen, classFilter, students, studentPromotionMeta, promotedStudentIdSet]);

  return (
    <Panel title={`Collection report by student - ${year}`}>
      <div className="report-toolbar">
        <div className="fee-filter-buttons report-fee-filter-buttons">
          <button type="button" className={`action-button compact-button ${feeNameFilter ? "secondary-button" : "filter-active-button"}`} onClick={() => setFeeNameFilter("")}>All fees</button>
          {orderedFeeNames.map((feeName) => (
            <button
              type="button"
              className={`action-button compact-button ${feeNameFilter === feeName.id ? "filter-active-button" : "secondary-button"}`}
              onClick={() => setFeeNameFilter(feeName.id)}
              key={feeName.id}
            >
              {feeName.name}
            </button>
          ))}
        </div>
        <div className="report-filter-bar">
          {isSuper && (
            <button
              type="button"
              className="action-button secondary-button report-promote-class-button"
              onClick={() => setShowPdfDesigner(true)}
              title="Set fee report PDF layout"
            >
              <Pencil size={17} /> PDF layout
            </button>
          )}
          {!feeNameFilter && (
            <button
              type="button"
              className="primary action-button report-promote-class-button"
              onClick={() => {
                setBulkPromoteMessage("");
                setBulkPromoteError("");
                setBulkPromoteOpen(true);
              }}
              disabled={!classFilter || bulkPromoting || !nextYearIsAvailable}
              title={!classFilter ? "Select one class first" : `Promote selected class to ${nextAcademicYear}`}
            >
              {bulkPromoting ? <Loader small /> : <UsersRound size={17} />} Promote class
            </button>
          )}
          <div className="search report-search"><Search size={16} /><input placeholder="Search student or Prem" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <select aria-label="Class" value={classFilter} onChange={(event) => setClassFilter(event.target.value)}>
            <option value="">All classes</option>
            {orderedClasses.map((classItem) => <option key={classItem.id} value={classItem.id}>{classItem.name || "-"}</option>)}
          </select>
        </div>
      </div>
      {bulkPromoteMessage && <p className="success">{bulkPromoteMessage}</p>}
      {bulkPromoteError && <p className="error">{bulkPromoteError}</p>}
      {feeNameFilter && selectedPeriods.length > 0 && (
        <div className="term-filter-row">
          <select aria-label="Term" value={periodFilter} onChange={(event) => setPeriodFilter(Number(event.target.value))}>
            {selectedPeriods.map((period, index) => (
              <option value={index} key={period.id || `${selectedFeeName.id}-${index}`}>
                {termName(period, index)}
              </option>
            ))}
          </select>
        </div>
      )}
      <DataTable
        loading={reportsFetching}
        loadingText="Loading fee reports..."
        columns={reportColumns}
        items={report}
        getSortValue={(item, colIndex) => {
          if (colIndex === 0) return item.name;
          if (colIndex === 1) return item.classOrder;
          if (colIndex === 2) return item.stream;
          if (colIndex === 3) return item.expected;
          if (colIndex === 4) return item.paid;
          if (colIndex === 5) return item.balance;
          if (colIndex === 6) return item.status;
          return "";
        }}
        renderRow={(item) => {
          const baseRow = [
            item.name,
            item.className,
            item.stream,
            <span className="money-cell">{money.format(item.expected)}</span>,
            <span className="money-cell">{money.format(item.paid)}</span>,
            <span className="money-cell">{balanceDisplayValue(item.balance)}</span>,
            <span className={`status-pill ${reportStatusClassName(item.status)}`}>{item.status}</span>,
          ];
          if (feeNameFilter) return baseRow;
          return [
            ...baseRow,
            <div className="table-actions">
              {item.promoted ? (
                <button type="button" className="icon-button promoted-action-button" disabled title={`Promoted to ${nextAcademicYear}`}>
                  <CheckCircle2 size={17} />
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setPromotingStudent(item.student)}
                  disabled={!item.promotionReady || !nextYearIsAvailable || item.promoteOptionsCount === 0}
                  title={!item.promotionReady ? "Student has not completed all fees" : nextYearIsAvailable && item.promoteOptionsCount ? `Promote to ${nextAcademicYear}` : `No eligible ${nextAcademicYear} classes`}
                >
                  <ArrowUp size={17} />
                </button>
              )}
              <button type="button" className="icon-button" onClick={() => openStudentReport(item)} title="Download PDF">
                <Download size={17} />
              </button>
            </div>,
          ];
        }}
      />
      {promotingStudent && (
        <PromoteStudentModal
          key={promotingStudent.id}
          student={promotingStudent}
          year={year}
          nextAcademicYear={nextAcademicYear}
          promotableClasses={promotableNextClasses(promotingStudent)}
          defaultClassId={defaultNextClassId(promotingStudent)}
          canPromote={canPromoteStudent(promotingStudent)}
          overpaidFees={studentOverpaidFees(promotingStudent)}
          nextClassFeeOptions={nextClassFeeOptions}
          carryoverTargetFeeTypeId={carryoverTargetFeeTypeId}
          onPromote={promoteStudent}
          onClose={() => setPromotingStudent(null)}
        />
      )}
      {bulkPromoteOpen && (
        <BulkPromoteModal
          className={indexes.classById.get(classFilter)?.name || "selected class"}
          nextAcademicYear={nextAcademicYear}
          promotableClasses={bulkPromotableOptions}
          defaultClassId={bulkDefaultClassId}
          carryoverFees={bulkCarryoverFees}
          nextClassFeeOptions={nextClassFeeOptions}
          carryoverTargetFeeTypeId={carryoverTargetFeeTypeId}
          busy={bulkPromoting}
          onPromoteClass={promoteSelectedClass}
          onClose={() => setBulkPromoteOpen(false)}
        />
      )}
      {showPdfDesigner && (
        <PdfDesignerModal
          initialLayout={savedSchoolPdfLayout || savedPdfLayout}
          currentSchool={currentSchool}
          designerPreview={designerPreview}
          year={year}
          isSuper={isSuper}
          schoolId={schoolId}
          savedPdfLayout={savedPdfLayout}
          profile={profile}
          onClose={() => setShowPdfDesigner(false)}
        />
      )}
      {reportPreview && (
        <ReportPreviewModal
          reportPreview={reportPreview}
          pdfLayout={pdfLayout}
          currentSchool={currentSchool}
          year={year}
          onPrint={printReportPreview}
          onClose={() => setReportPreview(null)}
        />
      )}
    </Panel>
  );
}

