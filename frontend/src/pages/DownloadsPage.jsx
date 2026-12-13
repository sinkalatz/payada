import React, { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Download, Pencil, Search, Upload } from "lucide-react";
import { collection, db, doc, serverTimestamp, updateDoc } from "../services/dbClient";
import { Loader, Modal, Panel } from "../components/UiPrimitives";
import {
  money,
  logoFileToPngDataUrl,
  recordActivity,
  PAYMENTS_DOWNLOAD_EXCEL_LAYOUT_TYPE,
  fontOptions,
  layoutTokens,
  tokenHelpText,
  normalizePaymentsExcelLayout,
  applyFeesReportTokens,
  classOrderValue,
  classDisplayId,
  sameClassByIdOrName,
  isActiveStudent,
  buildSchoolFeeIndexes,
  getStudentFeeTypesIndexed,
  feePeriodTarget,
  termName,
  currentTermIndex,
  normalizeCsvKey,
  useScoped,
} from "../utils/appHelpers";

export function ExcelLayoutModal({ open, initialLayout, schoolId, year, savedExcelLayout, profile, previewContext, onClose }) {
  const [draft, setDraft] = useState(null);
  const [headerIndex, setHeaderIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setDraft(normalizePaymentsExcelLayout(initialLayout, schoolId, year));
      setHeaderIndex(0);
      setError("");
    } else {
      setDraft(null);
    }
  }, [open, initialLayout, schoolId, year]);

  if (!open || !draft) return null;

  function insertHeaderToken(token) {
    setDraft((current) => {
      if (!current) return current;
      const headerRows = [...current.headerRows];
      const index = Math.min(Math.max(Number(headerIndex || 0), 0), 4);
      const val = headerRows[index] || "";
      headerRows[index] = `${val}${val && !/\s$/.test(val) ? " " : ""}{${token}}`;
      return { ...current, headerRows };
    });
  }

  async function updateLogo(side, file) {
    if (!file) return;
    try {
      const dataUrl = await logoFileToPngDataUrl(file);
      setDraft((current) => ({
        ...current,
        [side === "left" ? "leftLogoDataUrl" : "rightLogoDataUrl"]: dataUrl,
      }));
      setError("");
    } catch (err) {
      setError(err.message || "Logo upload failed.");
    }
  }

  async function handleSave(event) {
    event.preventDefault();
    if (!schoolId || !draft) return;
    setSaving(true);
    setError("");
    try {
      const normalized = normalizePaymentsExcelLayout(draft, schoolId, year);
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
      onClose();
    } catch (err) {
      setError(err.message || "Excel layout save failed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Payments Excel layout" onClose={onClose}>
      <form className="excel-layout-form" onSubmit={handleSave}>
        <div className="excel-header-row-editor">
          {draft.headerRows.map((text, index) => (
            <label key={`header-${index}`}>
              Header {index + 1}
              <input
                value={text}
                onFocus={() => setHeaderIndex(index)}
                onChange={(event) => {
                  const headerRows = [...draft.headerRows];
                  headerRows[index] = event.target.value;
                  setDraft({ ...draft, headerRows });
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
              {draft.headerRows.map((item, index) => <option key={`target-${index}`} value={index}>Header {index + 1}</option>)}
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
            <span>{draft.leftLogoDataUrl ? "Change left logo" : "Left logo"}<small>Shows on the left side of Excel header.</small></span>
            <input type="file" accept="image/*" onChange={(event) => updateLogo("left", event.target.files?.[0])} />
          </label>
          {draft.leftLogoDataUrl && <button type="button" className="action-button secondary-button compact-button" onClick={() => setDraft({ ...draft, leftLogoDataUrl: "" })}>Remove left logo</button>}
          <label className="logo-upload-preview pdf-logo-upload">
            <Upload size={18} />
            <span>{draft.rightLogoDataUrl ? "Change right logo" : "Right logo"}<small>Shows on the right side of Excel header.</small></span>
            <input type="file" accept="image/*" onChange={(event) => updateLogo("right", event.target.files?.[0])} />
          </label>
          {draft.rightLogoDataUrl && <button type="button" className="action-button secondary-button compact-button" onClick={() => setDraft({ ...draft, rightLogoDataUrl: "" })}>Remove right logo</button>}
        </div>
        <div className="excel-layout-grid">
          <label>
            Header font
            <select value={draft.headerFontFamily} onChange={(event) => setDraft({ ...draft, headerFontFamily: event.target.value })}>
              {fontOptions.map((font) => <option key={font} value={font}>{font}</option>)}
            </select>
          </label>
          <label>
            Header size
            <input type="number" min="8" max="28" value={draft.headerFontSize} onChange={(event) => setDraft({ ...draft, headerFontSize: event.target.value })} />
          </label>
          <label>
            Header align
            <select value={draft.headerAlign} onChange={(event) => setDraft({ ...draft, headerAlign: event.target.value })}>
              <option value="left">Left</option>
              <option value="center">Center</option>
              <option value="right">Right</option>
            </select>
          </label>
          <label>
            Table font
            <select value={draft.tableFontFamily} onChange={(event) => setDraft({ ...draft, tableFontFamily: event.target.value })}>
              {fontOptions.map((font) => <option key={font} value={font}>{font}</option>)}
            </select>
          </label>
          <label>
            Table size
            <input type="number" min="8" max="16" value={draft.tableFontSize} onChange={(event) => setDraft({ ...draft, tableFontSize: event.target.value })} />
          </label>
          <label>
            Header color
            <input type="color" value={draft.headerFillColor} onChange={(event) => setDraft({ ...draft, headerFillColor: event.target.value })} />
          </label>
          <label>
            Border color
            <input type="color" value={draft.borderColor} onChange={(event) => setDraft({ ...draft, borderColor: event.target.value })} />
          </label>
          <label>
            Money format
            <select value={draft.moneyFormat} onChange={(event) => setDraft({ ...draft, moneyFormat: event.target.value })}>
              <option value="#,##0">2,000,000,000</option>
              <option value="#,##0.00">2,000,000,000.00</option>
            </select>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.headerBold} onChange={(event) => setDraft({ ...draft, headerBold: event.target.checked })} />
            Bold header
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.headerItalic} onChange={(event) => setDraft({ ...draft, headerItalic: event.target.checked })} />
            Italic header
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.headerUnderline} onChange={(event) => setDraft({ ...draft, headerUnderline: event.target.checked })} />
            Underline header
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.tableBold} onChange={(event) => setDraft({ ...draft, tableBold: event.target.checked })} />
            Bold table data
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.tableItalic} onChange={(event) => setDraft({ ...draft, tableItalic: event.target.checked })} />
            Italic table data
          </label>
          <label className="check-row">
            <input type="checkbox" checked={draft.totalBold} onChange={(event) => setDraft({ ...draft, totalBold: event.target.checked })} />
            Bold total
          </label>
        </div>
        <div className="excel-layout-preview">
          <div className="excel-preview-headers" style={{ fontFamily: draft.headerFontFamily, fontSize: `${draft.headerFontSize}px`, fontWeight: draft.headerBold ? 800 : 500, fontStyle: draft.headerItalic ? "italic" : "normal", textDecoration: draft.headerUnderline ? "underline" : "none", textAlign: draft.headerAlign }}>
            {draft.leftLogoDataUrl && <img src={draft.leftLogoDataUrl} alt="" />}
            <div>
              {draft.headerRows.map((item, index) => <p key={`preview-${index}`}>{applyFeesReportTokens(item, previewContext, year) || `Header ${index + 1}`}</p>)}
            </div>
            {draft.rightLogoDataUrl && <img src={draft.rightLogoDataUrl} alt="" />}
          </div>
          <table style={{ fontFamily: draft.tableFontFamily, fontSize: `${draft.tableFontSize}px`, fontWeight: draft.tableBold ? 700 : 400, fontStyle: draft.tableItalic ? "italic" : "normal" }}>
            <thead>
              <tr>
                {["S/N", "Student name", "Phone", "Fees", "Total paid"].map((item) => (
                  <th key={item} style={{ background: draft.headerFillColor, borderColor: draft.borderColor, fontWeight: draft.headerBold ? 800 : 500 }}>{item}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={{ borderColor: draft.borderColor }}>1</td>
                <td style={{ borderColor: draft.borderColor }}>Sample Student</td>
                <td style={{ borderColor: draft.borderColor }}>0712345678</td>
                <td style={{ borderColor: draft.borderColor }}>2,000,000</td>
                <td style={{ borderColor: draft.borderColor }}>2,000,000</td>
              </tr>
              <tr>
                <td style={{ borderColor: draft.borderColor }} />
                <td style={{ borderColor: draft.borderColor, fontWeight: draft.totalBold ? 800 : 500 }}>Total</td>
                <td style={{ borderColor: draft.borderColor }} />
                <td style={{ borderColor: draft.borderColor, fontWeight: draft.totalBold ? 800 : 500 }}>2,000,000</td>
                <td style={{ borderColor: draft.borderColor, fontWeight: draft.totalBold ? 800 : 500 }}>2,000,000</td>
              </tr>
            </tbody>
          </table>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="action-button secondary-button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={saving}>{saving ? <Loader small /> : <Pencil size={17} />} Save Excel layout</button>
        </div>
      </form>
    </Modal>
  );
}

export function Downloads({ schoolId, year, currentSchool, profile, isSuper = false }) {
  const [downloadFeeNameFilter, setDownloadFeeNameFilter] = useState("");
  const [downloadMode, setDownloadMode] = useState("payments");
  const [downloadSearch, setDownloadSearch] = useState("");
  const deferredSearch = useDeferredValue(downloadSearch);
  const [excelLayoutOpen, setExcelLayoutOpen] = useState(false);
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const downloadsLoading = classesLoading || studentsLoading || paymentsLoading || feeTypesLoading || feeNamesLoading;
  const savedExcelLayout = currentSchool?.paymentsExcelLayout || null;
  const excelLayout = useMemo(() => normalizePaymentsExcelLayout(savedExcelLayout, schoolId, year), [savedExcelLayout, schoolId, year]);
  const singleFeeDownloadView = Boolean(downloadFeeNameFilter);

  const {
    visibleFeeNames,
    displayFeeNames,
    mappedRows,
  } = useMemo(() => {
    const indexes = buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames);
    const activeStudents = students.filter(isActiveStudent);
    const activeStudentIds = new Set(activeStudents.map((s) => s.id));
    const activePayments = payments.filter((p) => activeStudentIds.has(p.studentId));
    const studentAssignedFeeNameIds = new Map();
    const registeredFeeNameIds = new Set();

    activeStudents.forEach((student) => {
      const ids = new Set(
        getStudentFeeTypesIndexed(indexes, student).map((fee) => fee.feeNameId).filter(Boolean),
      );
      studentAssignedFeeNameIds.set(student.id, ids);
      ids.forEach((id) => registeredFeeNameIds.add(id));
    });

    const visibleFeeNames = [...feeNames]
      .filter((feeName) => registeredFeeNameIds.has(feeName.id))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true, sensitivity: "base" }));
    const displayFeeNames = downloadFeeNameFilter
      ? visibleFeeNames.filter((feeName) => feeName.id === downloadFeeNameFilter)
      : visibleFeeNames;

    const studentPaymentKeys = (student) => [
      `id:${student?.id || ""}`,
      `name:${normalizeCsvKey(student?.fullName || "")}`,
      `name:${normalizeCsvKey(student?.studentName || "")}`,
    ].filter((item) => !item.endsWith(":"));
    const paymentStudentKeys = (payment) => [
      `id:${payment?.studentId || ""}`,
      `name:${normalizeCsvKey(payment?.studentName || "")}`,
    ].filter((item) => !item.endsWith(":"));

    const paymentTotalsByStudentFeeName = new Map();
    const paymentTotalsByStudentFeeType = new Map();
    activePayments.forEach((payment) => {
      const amount = Number(payment.amount || 0);
      const sKeys = paymentStudentKeys(payment);
      const feeNameId = indexes.feeTypeById.get(payment.feeTypeId)?.feeNameId;
      if (feeNameId) {
        sKeys.forEach((sk) => {
          const k = `${sk}|${feeNameId}`;
          paymentTotalsByStudentFeeName.set(k, (paymentTotalsByStudentFeeName.get(k) || 0) + amount);
        });
      }
      if (payment.feeTypeId) {
        sKeys.forEach((sk) => {
          const k = `${sk}|${payment.feeTypeId}`;
          paymentTotalsByStudentFeeType.set(k, (paymentTotalsByStudentFeeType.get(k) || 0) + amount);
        });
      }
    });

    const displayFeeNameIds = new Set(displayFeeNames.map((fn) => fn.id));

    const mappedRows = activeStudents
      .filter((student) => !singleFeeDownloadView || studentAssignedFeeNameIds.get(student.id)?.has(downloadFeeNameFilter))
      .map((student) => {
        const assignedFees = getStudentFeeTypesIndexed(indexes, student);
        const assignedFeeNameIds = studentAssignedFeeNameIds.get(student.id) || new Set();
        const sKeys = studentPaymentKeys(student);
        const paidByFeeName = (feeNameId) => Math.max(...sKeys.map((sk) => paymentTotalsByStudentFeeName.get(`${sk}|${feeNameId}`) || 0), 0);
        const paidByFeeType = (feeTypeId) => Math.max(...sKeys.map((sk) => paymentTotalsByStudentFeeType.get(`${sk}|${feeTypeId}`) || 0), 0);

        const feeNameAmounts = displayFeeNames.map((feeName) => {
          if (!assignedFeeNameIds.has(feeName.id)) return 0;
          const exactFeeTypePaid = assignedFees
            .filter((fee) => fee.feeNameId === feeName.id)
            .reduce((sum, fee) => sum + paidByFeeType(fee.id), 0);
          return Math.max(exactFeeTypePaid, paidByFeeName(feeName.id));
        });
        const feeNameExpectedAmounts = displayFeeNames.map((feeName) => assignedFees
          .filter((fee) => fee.feeNameId === feeName.id)
          .reduce((sum, fee) => sum + Number(fee.amount || 0), 0));
        const feeNameTermExpectedAmounts = displayFeeNames.map((feeName) => {
          const periods = Array.isArray(feeName?.paymentPeriods) ? feeName.paymentPeriods : [];
          const termIndex = periods.length ? currentTermIndex(periods) : "";
          return assignedFees
            .filter((fee) => fee.feeNameId === feeName.id)
            .reduce((sum, fee) => sum + feePeriodTarget(feeName, Number(fee.amount || 0), termIndex), 0);
        });
        const expectedTerm = assignedFees
          .filter((fee) => displayFeeNameIds.has(fee.feeNameId))
          .reduce((sum, fee) => {
            const feeName = indexes.feeNameById.get(fee.feeNameId);
            const periods = Array.isArray(feeName?.paymentPeriods) ? feeName.paymentPeriods : [];
            const termIndex = periods.length ? currentTermIndex(periods) : "";
            return sum + feePeriodTarget(feeName, Number(fee.amount || 0), termIndex);
          }, 0);
        const paidTerm = feeNameAmounts.reduce((sum, amount) => sum + amount, 0);
        const debtTerm = Math.max(expectedTerm - paidTerm, 0);
        const feeNameDebtAmounts = feeNameTermExpectedAmounts.map((exp, idx) => Math.max(Number(exp || 0) - Number(feeNameAmounts[idx] || 0), 0));
        const feeNameFullDebtAmounts = feeNameExpectedAmounts.map((exp, idx) => Math.max(Number(exp || 0) - Number(feeNameAmounts[idx] || 0), 0));
        const totalExpected = feeNameExpectedAmounts.reduce((sum, amount) => sum + Number(amount || 0), 0);
        const totalDebt = feeNameDebtAmounts.reduce((sum, amount) => sum + Number(amount || 0), 0);
        const totalFullDebt = feeNameFullDebtAmounts.reduce((sum, amount) => sum + Number(amount || 0), 0);
        const totalPaidBasedDebt = Math.max(totalExpected - paidTerm, 0);
        const className = indexes.classById.get(student.classId)?.name || "";
        return {
          student,
          className,
          searchText: `${student.fullName || ""} ${student.phone || ""} ${student.stream || ""} ${className}`.toLowerCase(),
          feeNameAmounts,
          feeNameExpectedAmounts,
          feeNameTermExpectedAmounts,
          feeNameDebtAmounts,
          feeNameFullDebtAmounts,
          totalExpected,
          totalPaid: paidTerm,
          totalDebt,
          totalFullDebt,
          totalPaidBasedDebt,
          expectedTerm,
          paidTerm,
          debtTerm,
        };
      })
      .sort((a, b) => {
        const aDebtSortValue = downloadMode === "debt"
          ? (singleFeeDownloadView ? a.totalFullDebt : a.totalPaidBasedDebt)
          : a.debtTerm;
        const bDebtSortValue = downloadMode === "debt"
          ? (singleFeeDownloadView ? b.totalFullDebt : b.totalPaidBasedDebt)
          : b.debtTerm;
        const debtDiff = downloadMode === "debt"
          ? Number(bDebtSortValue || 0) - Number(aDebtSortValue || 0)
          : Number(a.debtTerm || 0) - Number(b.debtTerm || 0);
        if (debtDiff !== 0) return debtDiff;
        return String(a.student.fullName || "").localeCompare(String(b.student.fullName || ""), undefined, { numeric: true, sensitivity: "base" });
      });

    return { visibleFeeNames, displayFeeNames, mappedRows };
  }, [classes, feeTypes, payments, feeNames, students, downloadFeeNameFilter, downloadMode, singleFeeDownloadView]);

  const rows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return mappedRows.filter((row) => {
      if (downloadMode === "debt") {
        const hasDebt = singleFeeDownloadView
          ? Number(row.totalFullDebt || 0) > 0
          : Number(row.totalPaidBasedDebt || 0) > 0;
        if (!hasDebt) return false;
      }
      return !q || row.searchText.includes(q);
    });
  }, [mappedRows, downloadMode, singleFeeDownloadView, deferredSearch]);

  const {
    feeNameTotals,
    feeNameExpectedTotals,
    feeNamePaidTotals,
    expectedTermGrandTotal,
    paidTermGrandTotal,
    debtTermGrandTotal,
    totalFullDebtGrandTotal,
    totalPaidBasedDebtGrandTotal,
  } = useMemo(() => {
    const totals = {};
    const expectedTotals = {};
    const paidTotals = {};
    displayFeeNames.forEach((fn, feeIndex) => {
      let tSum = 0;
      let eSum = 0;
      let pSum = 0;
      rows.forEach((row) => {
        tSum += Number((downloadMode === "debt" ? row.feeNameFullDebtAmounts : row.feeNameAmounts)[feeIndex] || 0);
        eSum += Number(row.feeNameExpectedAmounts[feeIndex] || 0);
        pSum += Number(row.feeNameAmounts[feeIndex] || 0);
      });
      totals[fn.id] = tSum;
      expectedTotals[fn.id] = eSum;
      paidTotals[fn.id] = pSum;
    });
    let expTerm = 0;
    let paidTerm = 0;
    let debtTerm = 0;
    let fullDebt = 0;
    let paidBasedDebt = 0;
    rows.forEach((row) => {
      expTerm += Number(row.expectedTerm || 0);
      paidTerm += Number(row.paidTerm || 0);
      debtTerm += Number(row.debtTerm || 0);
      fullDebt += Number(row.totalFullDebt || 0);
      paidBasedDebt += Number(row.totalPaidBasedDebt || 0);
    });
    return {
      feeNameTotals: totals,
      feeNameExpectedTotals: expectedTotals,
      feeNamePaidTotals: paidTotals,
      expectedTermGrandTotal: expTerm,
      paidTermGrandTotal: paidTerm,
      debtTermGrandTotal: debtTerm,
      totalFullDebtGrandTotal: fullDebt,
      totalPaidBasedDebtGrandTotal: paidBasedDebt,
    };
  }, [displayFeeNames, rows, downloadMode]);

  const tableFeeColumnCount = singleFeeDownloadView
    ? displayFeeNames.length * (downloadMode === "debt" ? 3 : 2)
    : displayFeeNames.length;
  const tableColumnCount = tableFeeColumnCount + (singleFeeDownloadView ? 6 : 4);
  const visibleDebtGrandTotal = downloadMode === "debt" ? (singleFeeDownloadView ? totalFullDebtGrandTotal : totalPaidBasedDebtGrandTotal) : debtTermGrandTotal;
  const excelPreviewContext = {
    schoolName: currentSchool?.name || "School",
    schoolRegion: currentSchool?.region || "",
    schoolDistrict: currentSchool?.district || "",
    schoolAddress: currentSchool?.address || "",
    schoolEmail: currentSchool?.email || "",
    schoolPhone: currentSchool?.phone || "",
    name: rows[0]?.student?.fullName || "",
    className: rows[0]?.className || "",
    stream: rows[0]?.student?.stream || "",
    studentPhone: rows[0]?.student?.phone || currentSchool?.phone || "",
    termLabel: downloadsCurrentTermLabel(),
    reportLabel: downloadMode === "debt" ? "Debt" : "Payments",
    studentsCount: rows.length,
    classesCount: classes.length,
    feeLabel: downloadFeeNameFilter ? displayFeeNames[0]?.name || "Fee" : "All fees",
    expected: expectedTermGrandTotal,
    paid: paidTermGrandTotal,
    balance: downloadMode === "debt" ? visibleDebtGrandTotal : debtTermGrandTotal,
    status: (downloadMode === "debt" ? visibleDebtGrandTotal : debtTermGrandTotal) > 0 ? "Has debt" : "Cleared",
    dateLabel: new Date().toLocaleDateString("en-GB"),
  };

  function excelHeaderText(text, context = excelPreviewContext) {
    return applyFeesReportTokens(text, context, year);
  }

  function downloadsCurrentTermLabel() {
    const feeName = downloadFeeNameFilter
      ? displayFeeNames[0]
      : displayFeeNames.find((item) => Array.isArray(item.paymentPeriods) && item.paymentPeriods.length);
    const periods = Array.isArray(feeName?.paymentPeriods) ? feeName.paymentPeriods : [];
    if (!periods.length) return "";
    const index = currentTermIndex(periods);
    return termName(periods[index], index);
  }

  function openExcelLayout() {
    setExcelLayoutOpen(true);
  }

  async function downloadPaymentsMatrix() {
    const header = singleFeeDownloadView
      ? [
        "S/N",
        "Student name",
        "Phone",
        ...displayFeeNames.flatMap((feeName) => (downloadMode === "debt" ? [`${feeName.name || "Fee"} Expected`, `${feeName.name || "Fee"} Paid`, `${feeName.name || "Fee"} Debt`] : [`${feeName.name || "Fee"} Expected`, `${feeName.name || "Fee"} Paid`])),
        "Expected this term",
        "Paid this term",
        "Debt this term",
      ]
      : ["S/N", "Student name", "Phone", ...displayFeeNames.map((feeName) => `${feeName.name || "Fee"} ${downloadMode === "debt" ? "Debt" : "Paid"}`), downloadMode === "debt" ? "Total Debt" : "Total Paid"];
    const excelJsMod = await import("exceljs");
    const ExcelJS = excelJsMod.default || excelJsMod;
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "School Fees Manager";
    workbook.created = new Date();
    const excelMoneyText = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
    const excelColor = (value, fallback = "94A3B8") => String(value || fallback).replace("#", "").toUpperCase().slice(0, 6) || fallback;
    const tableBorder = {
      top: { style: "thin", color: { argb: `FF${excelColor(excelLayout.borderColor)}` } },
      right: { style: "thin", color: { argb: `FF${excelColor(excelLayout.borderColor)}` } },
      bottom: { style: "thin", color: { argb: `FF${excelColor(excelLayout.borderColor)}` } },
      left: { style: "thin", color: { argb: `FF${excelColor(excelLayout.borderColor)}` } },
    };
    const logoExtension = (dataUrl) => String(dataUrl || "").includes("image/jpeg") ? "jpeg" : "png";
    const addSheetLogo = (worksheet, dataUrl, position) => {
      if (!dataUrl) return;
      const imageId = workbook.addImage({ base64: dataUrl, extension: logoExtension(dataUrl) });
      const columnIndex = position === "right" ? Math.max(header.length - 1, 1) : 0;
      worksheet.addImage(imageId, {
        tl: { col: columnIndex, row: 0.5 },
        ext: { width: 120, height: 120 },
        editAs: "oneCell",
      });
    };
    const sheetCellText = (value, columnIndex) => {
      if (value === null || value === undefined) return "";
      if (columnIndex >= 3 && typeof value === "number" && Number.isFinite(value)) {
        return excelMoneyText.format(value);
      }
      return String(value);
    };
    const usedSheetNames = new Set();
    const sheetName = (value) => {
      const base = String(value || "Class")
        .replace(/[\[\]\:\*\?\/\\]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 31) || "Class";
      let name = base;
      let suffix = 2;
      while (usedSheetNames.has(name)) {
        const label = ` ${suffix}`;
        name = `${base.slice(0, 31 - label.length)}${label}`;
        suffix += 1;
      }
      usedSheetNames.add(name);
      return name;
    };
    const classGroups = [];
    const groupedStudentIds = new Set();
    [...classes]
      .sort((a, b) => {
        const orderDiff = classOrderValue(a) - classOrderValue(b);
        if (orderDiff !== 0) return orderDiff;
        return String(a.name || classDisplayId(a)).localeCompare(String(b.name || classDisplayId(b)), undefined, { numeric: true, sensitivity: "base" });
      })
      .forEach((classItem) => {
        const classRows = rows.filter((row) => sameClassByIdOrName(row.student.classId, classItem.id, classes));
        if (!classRows.length) return;
        classRows.forEach((row) => groupedStudentIds.add(row.student.id));
        classGroups.push({
          label: classItem.name || classDisplayId(classItem),
          rows: classRows,
        });
      });
    const ungroupedRows = rows.filter((row) => !groupedStudentIds.has(row.student.id));
    if (ungroupedRows.length) {
      classGroups.push({ label: "Unassigned", rows: ungroupedRows });
    }
    if (!classGroups.length) {
      classGroups.push({ label: "Students", rows: [] });
    }
    classGroups.forEach((group) => {
      const body = group.rows.map((row, index) => [
        index + 1,
        row.student.fullName || "",
        row.student.phone || "",
        ...(singleFeeDownloadView
          ? displayFeeNames.flatMap((feeName, feeIndex) => (downloadMode === "debt" ? [row.feeNameExpectedAmounts[feeIndex], row.feeNameAmounts[feeIndex], row.feeNameFullDebtAmounts[feeIndex]] : [row.feeNameExpectedAmounts[feeIndex], row.feeNameAmounts[feeIndex]]))
          : downloadMode === "debt" ? row.feeNameFullDebtAmounts : row.feeNameAmounts),
        ...(singleFeeDownloadView ? [row.expectedTerm, row.paidTerm, row.debtTerm] : [downloadMode === "debt" ? row.totalPaidBasedDebt : row.totalPaid]),
      ]);
      const classFeeNameTotals = displayFeeNames.map((feeName, feeIndex) => (
        group.rows.reduce((sum, row) => sum + Number((downloadMode === "debt" ? row.feeNameFullDebtAmounts : row.feeNameAmounts)[feeIndex] || 0), 0)
      ));
      const classFeeNameExpectedTotals = displayFeeNames.map((feeName, feeIndex) => (
        group.rows.reduce((sum, row) => sum + Number(row.feeNameExpectedAmounts[feeIndex] || 0), 0)
      ));
      const classExpectedTermTotal = group.rows.reduce((sum, row) => sum + Number(row.expectedTerm || 0), 0);
      const classPaidTermTotal = group.rows.reduce((sum, row) => sum + Number(row.paidTerm || 0), 0);
      const classDebtTermTotal = group.rows.reduce((sum, row) => sum + Number(row.debtTerm || 0), 0);
      const classTotalFullDebt = group.rows.reduce((sum, row) => sum + Number(row.totalFullDebt || 0), 0);
      const classTotalPaidBasedDebt = group.rows.reduce((sum, row) => sum + Number(row.totalPaidBasedDebt || 0), 0);
      const totals = singleFeeDownloadView
        ? ["", "Total", "", ...displayFeeNames.flatMap((feeName, feeIndex) => (downloadMode === "debt" ? [classFeeNameExpectedTotals[feeIndex], group.rows.reduce((sum, row) => sum + Number(row.feeNameAmounts[feeIndex] || 0), 0), classFeeNameTotals[feeIndex]] : [classFeeNameExpectedTotals[feeIndex], classFeeNameTotals[feeIndex]])), classExpectedTermTotal, classPaidTermTotal, classDebtTermTotal]
        : ["", "Total", "", ...classFeeNameTotals, downloadMode === "debt" ? classTotalPaidBasedDebt : classPaidTermTotal];
      const sheetRows = [header, ...body, totals];
      const firstStudent = group.rows[0]?.student;
      const sheetHeaderContext = {
        schoolName: currentSchool?.name || "School",
        schoolRegion: currentSchool?.region || "",
        schoolDistrict: currentSchool?.district || "",
        schoolAddress: currentSchool?.address || "",
        schoolEmail: currentSchool?.email || "",
        schoolPhone: currentSchool?.phone || "",
        name: firstStudent?.fullName || "",
        className: group.label,
        stream: firstStudent?.stream || "",
        studentPhone: firstStudent?.phone || currentSchool?.phone || "",
        termLabel: downloadsCurrentTermLabel(),
        reportLabel: downloadMode === "debt" ? "Debt" : "Payments",
        studentsCount: group.rows.length,
        classesCount: classes.length,
        feeLabel: downloadFeeNameFilter ? displayFeeNames[0]?.name || "Fee" : "All fees",
        expected: classExpectedTermTotal,
        paid: classPaidTermTotal,
        balance: downloadMode === "debt" ? (singleFeeDownloadView ? classTotalFullDebt : classTotalPaidBasedDebt) : classDebtTermTotal,
        status: (downloadMode === "debt" ? (singleFeeDownloadView ? classTotalFullDebt : classTotalPaidBasedDebt) : classDebtTermTotal) > 0 ? "Has debt" : "Cleared",
        dateLabel: new Date().toLocaleDateString("en-GB"),
      };
      const worksheet = workbook.addWorksheet(sheetName(group.label), {
        views: [{ state: "frozen", ySplit: 6 }],
      });
      addSheetLogo(worksheet, excelLayout.leftLogoDataUrl, "left");
      addSheetLogo(worksheet, excelLayout.rightLogoDataUrl, "right");
      const columnCount = header.length;
      Array.from({ length: 5 }, (_, index) => excelLayout.headerRows[index] || "").forEach((headerText, index) => {
        const rowNumber = index + 1;
        worksheet.mergeCells(rowNumber, 1, rowNumber, columnCount);
        const cell = worksheet.getCell(rowNumber, 1);
        cell.value = excelHeaderText(headerText, sheetHeaderContext);
        cell.font = {
          name: excelLayout.headerFontFamily,
          size: excelLayout.headerFontSize,
          bold: excelLayout.headerBold,
          italic: excelLayout.headerItalic,
          underline: excelLayout.headerUnderline,
        };
        cell.alignment = { horizontal: excelLayout.headerAlign, vertical: "middle", wrapText: true };
        worksheet.getRow(rowNumber).height = 30;
      });
      sheetRows.forEach((row, rowIndex) => {
        const excelRowNumber = rowIndex + 6;
        row.forEach((value, columnIndex) => {
          const cell = worksheet.getCell(excelRowNumber, columnIndex + 1);
          cell.value = value;
          const isHeaderRow = rowIndex === 0;
          const isTotalRow = rowIndex === sheetRows.length - 1;
          const isMoneyColumn = columnIndex >= 3 && typeof value === "number" && Number.isFinite(value);
          cell.font = {
            name: excelLayout.tableFontFamily,
            size: excelLayout.tableFontSize,
            bold: Boolean(excelLayout.tableBold || (isHeaderRow && excelLayout.headerBold) || (isTotalRow && excelLayout.totalBold)),
            italic: Boolean(excelLayout.tableItalic),
          };
          cell.border = tableBorder;
          cell.alignment = { vertical: "middle", horizontal: isMoneyColumn ? "right" : "left" };
          if (isHeaderRow) {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${excelColor(excelLayout.headerFillColor, "EEF8F7")}` } };
            cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
          }
          if (isMoneyColumn) {
            cell.numFmt = excelLayout.moneyFormat;
          }
        });
      });
      worksheet.columns = header.map((item, index) => {
        const maxLength = sheetRows.reduce((max, row) => {
          const text = sheetCellText(row[index], index);
          return Math.max(max, text.length);
        }, sheetCellText(item, index).length);
        const minWidth = index === 0 ? 6 : index === 1 ? 18 : index === 2 ? 14 : 13;
        return { width: Math.max(maxLength + 2, minWidth) };
      });
    });
    const schoolName = normalizeCsvKey(currentSchool?.name || "school").replace(/[^a-z0-9]+/g, "-") || "school";
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${schoolName}-${year}-${downloadMode === "debt" ? "debt" : "payments"}-summary.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <Panel
      title={(
        <span className="downloads-title-row">
          <span>{downloadMode === "debt" ? "Debit" : "Payments"} - {year}</span>
          <span className="downloads-mode-buttons">
            <button type="button" className={`action-button compact-button ${downloadMode === "payments" ? "filter-active-button" : "secondary-button"}`} onClick={() => setDownloadMode("payments")}>Payments</button>
            <button type="button" className={`action-button compact-button ${downloadMode === "debt" ? "filter-active-button" : "secondary-button"}`} onClick={() => setDownloadMode("debt")}>Debt</button>
          </span>
        </span>
      )}
      className="downloads-panel"
    >
      <div className="downloads-actions">
        <div className="fee-filter-buttons downloads-fee-filter-buttons">
          <button type="button" className={`action-button compact-button ${downloadFeeNameFilter ? "secondary-button" : "filter-active-button"}`} onClick={() => setDownloadFeeNameFilter("")}>All fees</button>
          {visibleFeeNames.map((feeName) => (
            <button
              type="button"
              className={`action-button compact-button ${downloadFeeNameFilter === feeName.id ? "filter-active-button" : "secondary-button"}`}
              onClick={() => setDownloadFeeNameFilter(feeName.id)}
              key={feeName.id}
            >
              {feeName.name || "Fee"}
            </button>
          ))}
        </div>
        <div className="downloads-action-buttons">
          <div className="search downloads-search">
            <Search size={16} />
            <input placeholder="Search student, phone, class" value={downloadSearch} onChange={(event) => setDownloadSearch(event.target.value)} />
          </div>
          {isSuper && (
            <button className="button-link" type="button" onClick={openExcelLayout} disabled={!schoolId}>
              <Pencil size={17} /> Excel layout
            </button>
          )}
          <button className="button-link downloads-excel-button" type="button" onClick={downloadPaymentsMatrix} disabled={!schoolId || rows.length === 0}>
            <Download size={17} /> Download Excel
          </button>
        </div>
      </div>
      {!schoolId ? (
        <p className="empty-inline">Select school first.</p>
      ) : downloadsLoading && visibleFeeNames.length === 0 ? (
        <div className="loading-state-box">
          <Loader />
          <span>Loading fee collection matrix...</span>
        </div>
      ) : visibleFeeNames.length === 0 ? (
        <p className="empty-inline">No fee names found for this year.</p>
      ) : (
        <div className="downloads-table-wrap">
          <table className="downloads-table downloads-student-table">
            <thead>
              <tr>
                <th>S/N</th>
                <th>Student name</th>
                <th>Phone</th>
                {singleFeeDownloadView
                  ? displayFeeNames.flatMap((feeName) => [
                    <th key={`${feeName.id}-expected`}>{feeName.name || "Fee"} Expected</th>,
                    <th key={`${feeName.id}-paid`}>{feeName.name || "Fee"} Paid</th>,
                    ...(downloadMode === "debt" ? [<th key={`${feeName.id}-debt`}>{feeName.name || "Fee"} Debt</th>] : []),
                  ])
                  : displayFeeNames.map((feeName) => <th key={feeName.id}>{feeName.name || "Fee"} {downloadMode === "debt" ? "Debt" : "Paid"}</th>)}
                {singleFeeDownloadView ? (
                  <>
                    <th>Expected this term</th>
                    <th>Paid this term</th>
                    <th>Debt this term</th>
                  </>
                ) : (
                  <th>{downloadMode === "debt" ? "Total Debt" : "Total Paid"}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={tableColumnCount} className="empty">No students found.</td></tr>
              ) : rows.map((row, index) => (
                <tr key={row.student.id}>
                  <td>{index + 1}</td>
                  <td>{row.student.fullName || "-"}</td>
                  <td>{row.student.phone || "-"}</td>
                  {singleFeeDownloadView ? displayFeeNames.flatMap((feeName, feeIndex) => [
                    <td key={`${feeName.id}-expected`} className="money-cell">{row.feeNameExpectedAmounts[feeIndex] > 0 ? money.format(row.feeNameExpectedAmounts[feeIndex]) : "-"}</td>,
                    <td key={`${feeName.id}-paid`} className="money-cell">{row.feeNameAmounts[feeIndex] > 0 ? money.format(row.feeNameAmounts[feeIndex]) : "-"}</td>,
                    ...(downloadMode === "debt" ? [<td key={`${feeName.id}-debt`} className="money-cell">{row.feeNameFullDebtAmounts[feeIndex] > 0 ? money.format(row.feeNameFullDebtAmounts[feeIndex]) : "-"}</td>] : []),
                  ]) : displayFeeNames.map((feeName, feeIndex) => (
                    <td key={feeName.id} className="money-cell">{(downloadMode === "debt" ? row.feeNameFullDebtAmounts[feeIndex] : row.feeNameAmounts[feeIndex]) > 0 ? money.format((downloadMode === "debt" ? row.feeNameFullDebtAmounts[feeIndex] : row.feeNameAmounts[feeIndex])) : "-"}</td>
                  ))}
                  {singleFeeDownloadView ? (
                    <>
                      <td className="money-cell total-cell">{money.format(row.expectedTerm)}</td>
                      <td className="money-cell total-cell">{money.format(row.paidTerm)}</td>
                      <td className="money-cell total-cell">{money.format(row.debtTerm)}</td>
                    </>
                  ) : (
                    <td className="money-cell total-cell">{money.format(downloadMode === "debt" ? row.totalPaidBasedDebt : row.totalPaid)}</td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td />
                <td>Total</td>
                <td />
                {singleFeeDownloadView ? displayFeeNames.flatMap((feeName) => [
                  <td key={`${feeName.id}-expected`} className="money-cell total-cell">{money.format(feeNameExpectedTotals[feeName.id] || 0)}</td>,
                  <td key={`${feeName.id}-paid`} className="money-cell total-cell">{money.format(feeNamePaidTotals[feeName.id] || 0)}</td>,
                  ...(downloadMode === "debt" ? [<td key={`${feeName.id}-debt`} className="money-cell total-cell">{money.format(feeNameTotals[feeName.id] || 0)}</td>] : []),
                ]) : displayFeeNames.map((feeName) => (
                  <td key={feeName.id} className="money-cell total-cell">{money.format(feeNameTotals[feeName.id] || 0)}</td>
                ))}
                {singleFeeDownloadView ? (
                  <>
                    <td className="money-cell total-cell">{money.format(expectedTermGrandTotal)}</td>
                    <td className="money-cell total-cell">{money.format(paidTermGrandTotal)}</td>
                    <td className="money-cell total-cell">{money.format(debtTermGrandTotal)}</td>
                  </>
                ) : (
                  <td className="money-cell total-cell">{money.format(downloadMode === "debt" ? totalPaidBasedDebtGrandTotal : paidTermGrandTotal)}</td>
                )}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <ExcelLayoutModal
        open={excelLayoutOpen}
        initialLayout={savedExcelLayout}
        schoolId={schoolId}
        year={year}
        savedExcelLayout={savedExcelLayout}
        profile={profile}
        previewContext={excelPreviewContext}
        onClose={() => setExcelLayoutOpen(false)}
      />
    </Panel>
  );
}

