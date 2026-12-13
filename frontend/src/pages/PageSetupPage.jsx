import React, { useEffect, useMemo, useState } from "react";
import { Check, FileSpreadsheet, FileText, RotateCcw, Upload } from "lucide-react";
import { db, doc, serverTimestamp, updateDoc } from "../services/dbClient";
import { Loader, Panel } from "../components/UiPrimitives";
import {
  FEES_REPORT_LAYOUT_TYPE,
  PAYMENTS_DOWNLOAD_EXCEL_LAYOUT_TYPE,
  applyFeesReportTokens,
  clampNumber,
  defaultFeesReportLayout,
  defaultPaymentsExcelLayout,
  fontOptions,
  friendlyPdfLayoutError,
  layoutTokens,
  logoFileToDataUrl,
  logoFileToPngDataUrl,
  money,
  normalizeFeesReportLayout,
  normalizePaymentsExcelLayout,
  recordActivity,
  todayDate,
  tokenHelpText,
  useDocument,
  useScoped,
} from "../utils/appHelpers";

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

export function PageSetup({ schoolId, year, currentSchool, profile }) {
  const [activeTab, setActiveTab] = useState("pdf");
  const canEdit = Boolean(schoolId && (profile?.role === "super_admin" || profile?.role === "school_admin"));

  const pdfLayoutId = schoolId ? `${schoolId}_${FEES_REPORT_LAYOUT_TYPE}` : "";
  const { item: legacySavedPdfLayout } = useDocument("pdfLayouts", pdfLayoutId, Boolean(schoolId));
  const savedPdfLayout = currentSchool?.feesReportPdfLayout || legacySavedPdfLayout || null;
  const savedExcelLayout = currentSchool?.paymentsExcelLayout || null;

  const { items: classes } = useScoped("classes", schoolId, year, "name");
  const { items: students } = useScoped("students", schoolId, year, "fullName");
  const { items: feeNames } = useScoped("feeNames", schoolId, year, "name");

  const [pdfDraft, setPdfDraft] = useState(() => normalizeFeesReportLayout(savedPdfLayout, currentSchool));
  const [pdfSelectedBlock, setPdfSelectedBlock] = useState("header");
  const [pdfDirty, setPdfDirty] = useState(false);
  const [pdfSaving, setPdfSaving] = useState(false);

  const [excelDraft, setExcelDraft] = useState(() => normalizePaymentsExcelLayout(savedExcelLayout, schoolId, year));
  const [headerIndex, setHeaderIndex] = useState(0);
  const [excelDirty, setExcelDirty] = useState(false);
  const [excelSaving, setExcelSaving] = useState(false);

  const [statusMsg, setStatusMsg] = useState(null);

  useEffect(() => {
    setPdfDraft(normalizeFeesReportLayout(savedPdfLayout, currentSchool));
    setPdfDirty(false);
  }, [schoolId, savedPdfLayout, currentSchool]);

  useEffect(() => {
    setExcelDraft(normalizePaymentsExcelLayout(savedExcelLayout, schoolId, year));
    setHeaderIndex(0);
    setExcelDirty(false);
  }, [schoolId, year, savedExcelLayout]);

  useEffect(() => {
    if (!statusMsg) return undefined;
    const timer = window.setTimeout(() => setStatusMsg(null), 4500);
    return () => window.clearTimeout(timer);
  }, [statusMsg]);

  const sampleStudent = students[0] || null;
  const sampleClass = (sampleStudent && classes.find((c) => c.id === sampleStudent.classId)) || classes[0] || null;
  const sampleFeeName = feeNames[0] || null;

  const pdfPreviewData = useMemo(() => ({
    name: sampleStudent?.fullName || "Amina Hassan Mwamba",
    className: sampleClass?.name || "Form One",
    stream: sampleStudent?.stream || "A",
    expected: 1200000,
    paid: 850000,
    balance: 350000,
    status: "Partial",
    schoolName: currentSchool?.name || "School Name",
    schoolRegion: currentSchool?.region || "Region",
    schoolDistrict: currentSchool?.district || "District",
    schoolAddress: currentSchool?.address || "",
    schoolEmail: currentSchool?.email || "",
    schoolPhone: currentSchool?.phone || "",
    schoolLogoURL: currentSchool?.logoURL || "",
    studentPhone: sampleStudent?.phone || currentSchool?.phone || "",
    feeLabel: sampleFeeName?.name || "All fees",
    termLabel: "Term 1",
    feeRows: [
      {
        feeTypeId: "sample-fee",
        feeName: sampleFeeName?.name || "Tuition Fee",
        bankInfo: "School Collection\nNMB - 20810044192",
        expected: 1200000,
        paid: 850000,
        balance: 350000,
        status: "Partial",
      },
    ],
    paymentColumns: [{ key: "sample-fee", label: sampleFeeName?.name || "Tuition Fee" }],
    paymentRows: [
      {
        key: "sample-row",
        date: todayDate(),
        receiptNo: "RCPT-001",
        amounts: { "sample-fee": 850000 },
        total: 850000,
      },
    ],
    paymentColumnTotals: { "sample-fee": 850000 },
    paymentGrandTotal: 850000,
  }), [sampleStudent, sampleClass, sampleFeeName, currentSchool]);

  const excelPreviewContext = useMemo(() => ({
    schoolName: currentSchool?.name || "School Name",
    schoolRegion: currentSchool?.region || "Region",
    schoolDistrict: currentSchool?.district || "District",
    schoolAddress: currentSchool?.address || "",
    schoolEmail: currentSchool?.email || "",
    schoolPhone: currentSchool?.phone || "",
    name: sampleStudent?.fullName || "Sample Student",
    className: sampleClass?.name || "Class",
    stream: sampleStudent?.stream || "A",
    studentPhone: sampleStudent?.phone || currentSchool?.phone || "0712345678",
    termLabel: "Term 1",
    reportLabel: "Payments",
    studentsCount: students.length || 45,
    classesCount: classes.length || 6,
    feeLabel: "All fees",
    expected: 2000000,
    paid: 2000000,
    balance: 0,
    status: "Cleared",
    dateLabel: new Date().toLocaleDateString("en-GB"),
  }), [currentSchool, sampleStudent, sampleClass, students.length, classes.length]);

  const selectedPdfBlock = pdfDraft?.blocks?.[pdfSelectedBlock];

  function updatePdfDraft(field, value) {
    setStatusMsg(null);
    setPdfDirty(true);
    setPdfDraft((current) => ({ ...normalizeFeesReportLayout(current, currentSchool), [field]: value }));
  }

  function updatePdfBlock(blockId, patch) {
    setStatusMsg(null);
    setPdfDirty(true);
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
    if (!file || !canEdit) return;
    try {
      const dataUrl = await logoFileToDataUrl(file);
      setStatusMsg(null);
      setPdfDirty(true);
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
      setStatusMsg({ type: "error", text: friendlyPdfLayoutError(error) });
    }
  }

  async function handleWatermarkLogoUpload(file) {
    if (!file || !canEdit) return;
    try {
      const dataUrl = await logoFileToDataUrl(file);
      setStatusMsg(null);
      setPdfDirty(true);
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
      setStatusMsg({ type: "error", text: friendlyPdfLayoutError(error) });
    }
  }

  function removeUploadedPdfLogo(blockId, dataField) {
    setStatusMsg(null);
    setPdfDirty(true);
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

  function resetPdfDefaults() {
    setPdfDraft(defaultFeesReportLayout(currentSchool));
    setPdfDirty(true);
    setStatusMsg({ type: "info", text: "Restored default PDF page layout. Click Save PDF layout to apply." });
  }

  async function savePdfLayout(event) {
    event?.preventDefault();
    if (!canEdit || !schoolId || !pdfDraft || pdfSaving) return;
    setPdfSaving(true);
    setStatusMsg(null);
    const normalized = normalizeFeesReportLayout(pdfDraft, currentSchool);
    try {
      const layoutPayload = {
        ...normalized,
        schoolId,
        type: FEES_REPORT_LAYOUT_TYPE,
        updatedBy: profile?.uid || "",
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
      setPdfDraft(normalized);
      setPdfDirty(false);
      setStatusMsg({ type: "success", text: `Saved PDF page layout for ${currentSchool?.name || "selected school"}.` });
    } catch (error) {
      setStatusMsg({ type: "error", text: friendlyPdfLayoutError(error) });
    } finally {
      setPdfSaving(false);
    }
  }

  function insertHeaderToken(token) {
    setStatusMsg(null);
    setExcelDirty(true);
    setExcelDraft((current) => {
      if (!current) return current;
      const headerRows = [...current.headerRows];
      const index = Math.min(Math.max(Number(headerIndex || 0), 0), 4);
      const val = headerRows[index] || "";
      headerRows[index] = `${val}${val && !/\s$/.test(val) ? " " : ""}{${token}}`;
      return { ...current, headerRows };
    });
  }

  async function updateExcelLogo(side, file) {
    if (!file || !canEdit) return;
    try {
      const dataUrl = await logoFileToPngDataUrl(file);
      setStatusMsg(null);
      setExcelDirty(true);
      setExcelDraft((current) => ({
        ...current,
        [side === "left" ? "leftLogoDataUrl" : "rightLogoDataUrl"]: dataUrl,
      }));
    } catch (err) {
      setStatusMsg({ type: "error", text: err?.message || "Logo upload failed." });
    }
  }

  function updateExcelField(patch) {
    setStatusMsg(null);
    setExcelDirty(true);
    setExcelDraft((current) => ({ ...current, ...patch }));
  }

  function resetExcelDefaults() {
    setExcelDraft(defaultPaymentsExcelLayout(schoolId, year));
    setExcelDirty(true);
    setStatusMsg({ type: "info", text: "Restored default Excel page layout. Click Save Excel layout to apply." });
  }

  async function saveExcelLayout(event) {
    event?.preventDefault();
    if (!canEdit || !schoolId || !excelDraft || excelSaving) return;
    setExcelSaving(true);
    setStatusMsg(null);
    try {
      const normalized = normalizePaymentsExcelLayout(excelDraft, schoolId, year);
      const layoutPayload = {
        ...normalized,
        updatedAt: serverTimestamp(),
        updatedBy: profile?.uid || "",
        createdAt: savedExcelLayout?.createdAt || serverTimestamp(),
      };
      await updateDoc(doc(db, "schools", schoolId), {
        paymentsExcelLayout: layoutPayload,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "downloads.excel_layout_saved",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: { year, type: PAYMENTS_DOWNLOAD_EXCEL_LAYOUT_TYPE },
      });
      setExcelDraft(normalized);
      setExcelDirty(false);
      setStatusMsg({ type: "success", text: `Saved Excel page layout for ${currentSchool?.name || "selected school"}.` });
    } catch (err) {
      setStatusMsg({ type: "error", text: err?.message || "Excel layout save failed." });
    } finally {
      setExcelSaving(false);
    }
  }

  function pdfBlockText(blockId) {
    const block = pdfDraft?.blocks?.[blockId];
    if (!block) return "";
    return pdfSelectedBlock === blockId
      ? block.text || ""
      : applyFeesReportTokens(block.text, pdfPreviewData, year);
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

  const isBusy = activeTab === "pdf" ? pdfSaving : excelSaving;
  const isDirty = activeTab === "pdf" ? pdfDirty : excelDirty;

  return (
    <section className="page-setup-shell">
      <div className="payroll-print-setup-bar">
        <div>
          <h2>Excel &amp; PDF Page Setup</h2>
          <p className="payroll-print-meta">
            <span>{currentSchool?.name || "Select a school"}</span>
            <span aria-hidden="true">·</span>
            <span>Academic Year {year}</span>
            <span aria-hidden="true">·</span>
            <span>Configure export page headers, logos, colors, and A4 PDF blocks</span>
          </p>
        </div>

        <div className="payroll-print-actions">
          <div className="payroll-seg-tabs" role="tablist" aria-label="Page setup sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "pdf"}
              className={activeTab === "pdf" ? "active" : ""}
              onClick={() => setActiveTab("pdf")}
            >
              <FileText size={15} /> PDF Page Setup
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "excel"}
              className={activeTab === "excel" ? "active" : ""}
              onClick={() => setActiveTab("excel")}
            >
              <FileSpreadsheet size={15} /> Excel Page Setup
            </button>
          </div>

          {canEdit && (
            <>
              <button
                type="button"
                className="action-button secondary-button"
                onClick={activeTab === "pdf" ? resetPdfDefaults : resetExcelDefaults}
                disabled={isBusy}
              >
                <RotateCcw size={15} /> Reset
              </button>
              <button
                type="button"
                className="primary"
                onClick={activeTab === "pdf" ? savePdfLayout : saveExcelLayout}
                disabled={!schoolId || isBusy}
              >
                {isBusy ? <Loader small /> : <Check size={15} />}
                {activeTab === "pdf"
                  ? (isDirty ? " Save PDF layout*" : " Save PDF layout")
                  : (isDirty ? " Save Excel layout*" : " Save Excel layout")}
              </button>
            </>
          )}
        </div>
      </div>

      {statusMsg && (
        <div
          className={`payroll-banner ${
            statusMsg.type === "error"
              ? "payroll-banner-error"
              : statusMsg.type === "info"
                ? "payroll-banner-info"
                : "payroll-banner-success"
          }`}
          role="status"
        >
          <span>{statusMsg.text}</span>
        </div>
      )}

      {!schoolId ? (
        <Panel title="Select a school">
          <p className="empty-inline">Select a school from the top bar to configure Excel and PDF page layouts.</p>
        </Panel>
      ) : activeTab === "pdf" ? (
        <Panel title="Fee report PDF page layout">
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
                <span>System logo<small>Upload secondary logo for report header.</small></span>
                <input type="file" accept="image/*" onChange={(event) => handleExtraLogoUpload(event.target.files?.[0])} />
              </label>
              <label className="logo-upload-preview pdf-logo-upload">
                <Upload size={18} />
                <span>Watermark logo<small>Background logo behind the report.</small></span>
                <input type="file" accept="image/*" onChange={(event) => handleWatermarkLogoUpload(event.target.files?.[0])} />
              </label>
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
                  {pdfSelectedBlock === "systemLogo" && (selectedPdfBlock.dataUrl || pdfDraft.extraLogoDataUrl) && (
                    <button type="button" onClick={() => removeUploadedPdfLogo("systemLogo", "extraLogoDataUrl")}>Remove system logo</button>
                  )}
                  {pdfSelectedBlock === "watermarkLogo" && (selectedPdfBlock.dataUrl || pdfDraft.watermarkLogoDataUrl) && (
                    <button type="button" onClick={() => removeUploadedPdfLogo("watermarkLogo", "watermarkLogoDataUrl")}>Remove watermark</button>
                  )}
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
                {renderPdfEditorLogoBlock("schoolLogo", pdfPreviewData.schoolLogoURL)}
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
                        {pdfPreviewData.feeRows.map((feeRow, index) => (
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
                        <tr><td>Total</td><td>-</td><td>{money.format(pdfPreviewData.expected)}</td><td>{money.format(pdfPreviewData.paid)}</td><td>{balanceDisplayValue(pdfPreviewData.balance)}</td></tr>
                      </tfoot>
                    </table>
                  </button>
                )}
                {!pdfDraft.blocks.payments.hidden && (
                  <button
                    type="button"
                    className={`pdf-word-block pdf-word-table ${pdfSelectedBlock === "payments" ? "selected" : ""}`}
                    style={{ left: pdfDraft.blocks.payments.x, top: dynamicPaymentsTop(pdfDraft, pdfPreviewData), width: pdfDraft.blocks.payments.w }}
                    onClick={() => setPdfSelectedBlock("payments")}
                  >
                    <strong>Fee payment breakdown</strong>
                    <table>
                      <colgroup>
                        <col style={{ width: "18%" }} />
                        <col style={{ width: "17%" }} />
                        {(pdfPreviewData.paymentColumns || []).map((column) => <col key={column.key} />)}
                        <col style={{ width: "16%" }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th style={{ background: pdfDraft.tableHeaderColor }}>Payment date</th>
                          <th style={{ background: pdfDraft.tableHeaderColor }}>Receipt</th>
                          {(pdfPreviewData.paymentColumns || []).map((column) => (
                            <th key={column.key} style={{ background: pdfDraft.tableHeaderColor }}>{column.label}</th>
                          ))}
                          <th style={{ background: pdfDraft.tableHeaderColor }}>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(pdfPreviewData.paymentRows || []).map((payment) => (
                          <tr key={payment.key}>
                            <td>{payment.date || "-"}</td>
                            <td>{payment.receiptNo || "-"}</td>
                            {(pdfPreviewData.paymentColumns || []).map((column) => (
                              <td key={column.key} className="money-cell">{Number(payment.amounts?.[column.key] || 0) > 0 ? money.format(payment.amounts[column.key]) : "-"}</td>
                            ))}
                            <td className="money-cell total-cell">{money.format(payment.total || 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td colSpan="2">Total</td>
                          {(pdfPreviewData.paymentColumns || []).map((column) => (
                            <td key={column.key} className="money-cell total-cell">{money.format(pdfPreviewData.paymentColumnTotals?.[column.key] || 0)}</td>
                          ))}
                          <td className="money-cell total-cell">{money.format(pdfPreviewData.paymentGrandTotal || 0)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </button>
                )}
              </div>
            </div>
            <p className="empty-inline pdf-token-strip">Tokens: {tokenHelpText}</p>
          </form>
        </Panel>
      ) : (
        <Panel title="Payments & debt Excel page layout">
          <form className="excel-layout-form" onSubmit={saveExcelLayout}>
            <div className="excel-header-row-editor">
              {excelDraft.headerRows.map((text, index) => (
                <label key={`header-${index}`}>
                  Header {index + 1}
                  <input
                    value={text}
                    onFocus={() => setHeaderIndex(index)}
                    onChange={(event) => {
                      const headerRows = [...excelDraft.headerRows];
                      headerRows[index] = event.target.value;
                      updateExcelField({ headerRows });
                    }}
                    placeholder={`Header ${index + 1}`}
                  />
                </label>
              ))}
            </div>
            <div className="excel-token-panel">
              <div className="excel-token-target">
                <span>Insert token into</span>
                <select value={headerIndex} onChange={(event) => setHeaderIndex(Number(event.target.value))}>
                  {excelDraft.headerRows.map((_item, index) => <option key={`target-${index}`} value={index}>Header {index + 1}</option>)}
                </select>
              </div>
              <div className="excel-token-buttons">
                {layoutTokens.map((token) => (
                  <button type="button" key={token} onClick={() => insertHeaderToken(token)}>{`{${token}}`}</button>
                ))}
              </div>
              <p className="empty-inline pdf-token-strip">Tokens: {tokenHelpText}</p>
            </div>
            <div className="excel-logo-row">
              <label className="logo-upload-preview pdf-logo-upload">
                <Upload size={18} />
                <span>{excelDraft.leftLogoDataUrl ? "Change left logo" : "Left logo"}<small>Shows on the left side of Excel header.</small></span>
                <input type="file" accept="image/*" onChange={(event) => updateExcelLogo("left", event.target.files?.[0])} />
              </label>
              {excelDraft.leftLogoDataUrl && (
                <button type="button" className="action-button secondary-button compact-button" onClick={() => updateExcelField({ leftLogoDataUrl: "" })}>
                  Remove left logo
                </button>
              )}
              <label className="logo-upload-preview pdf-logo-upload">
                <Upload size={18} />
                <span>{excelDraft.rightLogoDataUrl ? "Change right logo" : "Right logo"}<small>Shows on the right side of Excel header.</small></span>
                <input type="file" accept="image/*" onChange={(event) => updateExcelLogo("right", event.target.files?.[0])} />
              </label>
              {excelDraft.rightLogoDataUrl && (
                <button type="button" className="action-button secondary-button compact-button" onClick={() => updateExcelField({ rightLogoDataUrl: "" })}>
                  Remove right logo
                </button>
              )}
            </div>
            <div className="excel-layout-grid">
              <label>
                Header font
                <select value={excelDraft.headerFontFamily} onChange={(event) => updateExcelField({ headerFontFamily: event.target.value })}>
                  {fontOptions.map((font) => <option key={font} value={font}>{font}</option>)}
                </select>
              </label>
              <label>
                Header size
                <input type="number" min="8" max="28" value={excelDraft.headerFontSize} onChange={(event) => updateExcelField({ headerFontSize: event.target.value })} />
              </label>
              <label>
                Header align
                <select value={excelDraft.headerAlign} onChange={(event) => updateExcelField({ headerAlign: event.target.value })}>
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </label>
              <label>
                Table font
                <select value={excelDraft.tableFontFamily} onChange={(event) => updateExcelField({ tableFontFamily: event.target.value })}>
                  {fontOptions.map((font) => <option key={font} value={font}>{font}</option>)}
                </select>
              </label>
              <label>
                Table size
                <input type="number" min="8" max="16" value={excelDraft.tableFontSize} onChange={(event) => updateExcelField({ tableFontSize: event.target.value })} />
              </label>
              <label>
                Header color
                <input type="color" value={excelDraft.headerFillColor} onChange={(event) => updateExcelField({ headerFillColor: event.target.value })} />
              </label>
              <label>
                Border color
                <input type="color" value={excelDraft.borderColor} onChange={(event) => updateExcelField({ borderColor: event.target.value })} />
              </label>
              <label>
                Money format
                <select value={excelDraft.moneyFormat} onChange={(event) => updateExcelField({ moneyFormat: event.target.value })}>
                  <option value="#,##0">2,000,000,000</option>
                  <option value="#,##0.00">2,000,000,000.00</option>
                </select>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={excelDraft.headerBold} onChange={(event) => updateExcelField({ headerBold: event.target.checked })} />
                Bold header
              </label>
              <label className="check-row">
                <input type="checkbox" checked={excelDraft.headerItalic} onChange={(event) => updateExcelField({ headerItalic: event.target.checked })} />
                Italic header
              </label>
              <label className="check-row">
                <input type="checkbox" checked={excelDraft.headerUnderline} onChange={(event) => updateExcelField({ headerUnderline: event.target.checked })} />
                Underline header
              </label>
              <label className="check-row">
                <input type="checkbox" checked={excelDraft.tableBold} onChange={(event) => updateExcelField({ tableBold: event.target.checked })} />
                Bold table data
              </label>
              <label className="check-row">
                <input type="checkbox" checked={excelDraft.tableItalic} onChange={(event) => updateExcelField({ tableItalic: event.target.checked })} />
                Italic table data
              </label>
              <label className="check-row">
                <input type="checkbox" checked={excelDraft.totalBold} onChange={(event) => updateExcelField({ totalBold: event.target.checked })} />
                Bold total
              </label>
            </div>
            <div className="excel-layout-preview">
              <div
                className="excel-preview-headers"
                style={{
                  fontFamily: excelDraft.headerFontFamily,
                  fontSize: `${excelDraft.headerFontSize}px`,
                  fontWeight: excelDraft.headerBold ? 800 : 500,
                  fontStyle: excelDraft.headerItalic ? "italic" : "normal",
                  textDecoration: excelDraft.headerUnderline ? "underline" : "none",
                  textAlign: excelDraft.headerAlign,
                }}
              >
                {excelDraft.leftLogoDataUrl ? <img src={excelDraft.leftLogoDataUrl} alt="" /> : <span />}
                <div>
                  {excelDraft.headerRows.map((item, index) => (
                    <p key={`preview-${index}`}>{applyFeesReportTokens(item, excelPreviewContext, year) || `Header ${index + 1}`}</p>
                  ))}
                </div>
                {excelDraft.rightLogoDataUrl ? <img src={excelDraft.rightLogoDataUrl} alt="" /> : <span />}
              </div>
              <table
                style={{
                  fontFamily: excelDraft.tableFontFamily,
                  fontSize: `${excelDraft.tableFontSize}px`,
                  fontWeight: excelDraft.tableBold ? 700 : 400,
                  fontStyle: excelDraft.tableItalic ? "italic" : "normal",
                }}
              >
                <thead>
                  <tr>
                    {["S/N", "Student name", "Phone", "Fees", "Total paid"].map((item) => (
                      <th
                        key={item}
                        style={{
                          background: excelDraft.headerFillColor,
                          borderColor: excelDraft.borderColor,
                          fontWeight: excelDraft.headerBold ? 800 : 500,
                        }}
                      >
                        {item}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={{ borderColor: excelDraft.borderColor }}>1</td>
                    <td style={{ borderColor: excelDraft.borderColor }}>{excelPreviewContext.name}</td>
                    <td style={{ borderColor: excelDraft.borderColor }}>{excelPreviewContext.studentPhone}</td>
                    <td style={{ borderColor: excelDraft.borderColor }}>2,000,000</td>
                    <td style={{ borderColor: excelDraft.borderColor }}>2,000,000</td>
                  </tr>
                  <tr>
                    <td style={{ borderColor: excelDraft.borderColor }} />
                    <td style={{ borderColor: excelDraft.borderColor, fontWeight: excelDraft.totalBold ? 800 : 500 }}>Total</td>
                    <td style={{ borderColor: excelDraft.borderColor }} />
                    <td style={{ borderColor: excelDraft.borderColor, fontWeight: excelDraft.totalBold ? 800 : 500 }}>2,000,000</td>
                    <td style={{ borderColor: excelDraft.borderColor, fontWeight: excelDraft.totalBold ? 800 : 500 }}>2,000,000</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </form>
        </Panel>
      )}
    </section>
  );
}
