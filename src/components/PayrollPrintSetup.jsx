import React, { useEffect, useMemo, useState } from "react";
import { Check, Printer, RotateCcw, Upload } from "lucide-react";
import {
  PAYROLL_FONT_OPTIONS,
  PAYROLL_THEME_PRESETS,
  buildFullPayrollPrintHtml,
  buildSalarySlipsPrintHtml,
  defaultPayrollPrintSetup,
  normalizePayrollPrintSetup,
} from "../services/payrollPrint";

const SAMPLE_PREVIEW_EMPLOYEES = [
  {
    id: "__sample_emp_1",
    fullName: "Amina Hassan Mwamba",
    staffId: "EMP-001",
    tin: "104-228-910",
    role: "Senior Teacher",
    department: "Academics",
    employmentType: "Permanent",
    bankName: "CRDB",
    bankAccount: "0152400192800",
  },
  {
    id: "__sample_emp_2",
    fullName: "Joseph Peter Kilonzo",
    staffId: "EMP-002",
    tin: "109-884-312",
    role: "School Bursar",
    department: "Finance",
    employmentType: "Permanent",
    bankName: "NMB",
    bankAccount: "20810044192",
  },
];

function buildSampleRecords(month) {
  return [
    {
      id: "__sample_pay_1",
      employeeId: "__sample_emp_1",
      staffName: "Amina Hassan Mwamba",
      employeeNo: "EMP-001",
      tin: "104-228-910",
      role: "Senior Teacher",
      department: "Academics",
      bankName: "CRDB",
      bankAccount: "0152400192800",
      month,
      basicSalary: 1200000,
      allowances: 250000,
      deductions: 265000,
      allowanceItems: [
        { name: "Housing Allowance", amount: 150000 },
        { name: "Transport Allowance", amount: 100000 },
      ],
      deductionItems: [
        { name: "PAYE Income Tax", amount: 115000 },
      ],
      contributionItems: [
        { acronym: "NSSF", name: "Social Security Fund", amount: 100000 },
      ],
      loanItems: [
        { lender: "Staff SACCO", amount: 50000, remainingAfter: 450000 },
      ],
      status: "paid",
      paidAt: new Date(),
      notes: "Disbursed via CRDB payroll batch",
      generated: true,
    },
    {
      id: "__sample_pay_2",
      employeeId: "__sample_emp_2",
      staffName: "Joseph Peter Kilonzo",
      employeeNo: "EMP-002",
      tin: "109-884-312",
      role: "School Bursar",
      department: "Finance",
      employmentType: "Permanent",
      bankName: "NMB",
      bankAccount: "20810044192",
      month,
      basicSalary: 1450000,
      allowances: 300000,
      deductions: 290000,
      allowanceItems: [
        { name: "Responsibility Allowance", amount: 200000 },
        { name: "Transport Allowance", amount: 100000 },
      ],
      deductionItems: [
        { name: "PAYE Income Tax", amount: 145000 },
      ],
      contributionItems: [
        { acronym: "PSSSF", name: "Public Service Pension", amount: 145000 },
      ],
      loanItems: [],
      status: "paid",
      paidAt: new Date(),
      notes: "",
      generated: true,
    },
  ];
}

export function PayrollPrintSetup({
  schoolId,
  currentSchool,
  year,
  monthOptions = [],
  payrolls = [],
  employees = [],
  savedSetup,
  canWrite = false,
  onSaveSetup,
  onPrintHtml,
  encodeLogoFile,
  formatMoney,
  formatDate,
  payrollStatusLabels,
  payrollDisplayStatus,
  reconcileBreakdown,
  payrollGross,
  payrollNet,
  payrollMonthIndex,
}) {
  const [activeTab, setActiveTab] = useState("slip");
  const [previewDoc, setPreviewDoc] = useState("slip");
  const [previewMonth, setPreviewMonth] = useState(monthOptions[new Date().getMonth()] || "January");
  const [previewSlipId, setPreviewSlipId] = useState("");
  const [draft, setDraft] = useState(() => normalizePayrollPrintSetup(savedSetup, currentSchool));
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);

  useEffect(() => {
    setDraft(normalizePayrollPrintSetup(savedSetup, currentSchool));
    setDirty(false);
  }, [savedSetup, schoolId]);

  useEffect(() => {
    if (!statusMsg) return undefined;
    const timer = window.setTimeout(() => setStatusMsg(null), 4000);
    return () => window.clearTimeout(timer);
  }, [statusMsg]);

  function updateField(field, value) {
    setDirty(true);
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function applyThemePreset(preset) {
    setDirty(true);
    setDraft((current) => ({
      ...current,
      themePreset: preset.id,
      accentColor: preset.accent,
    }));
  }

  function handleTabChange(nextTab) {
    setActiveTab(nextTab);
    if (nextTab === "slip" || nextTab === "register") {
      setPreviewDoc(nextTab);
    }
  }

  async function handleLogoUpload(field, file) {
    if (!file || !encodeLogoFile) return;
    try {
      const dataUrl = await encodeLogoFile(file);
      setDirty(true);
      setDraft((current) => {
        const next = { ...current, [field]: dataUrl };
        if (field === "watermarkLogoDataUrl") {
          next.watermarkMode = "logo";
        }
        return next;
      });
    } catch (error) {
      setStatusMsg({ type: "error", text: error?.message || "Unable to read logo image." });
    }
  }

  function resetToDefaults() {
    setDraft(defaultPayrollPrintSetup(currentSchool));
    setDirty(true);
    setStatusMsg({ type: "info", text: "Restored default layout values. Click Save Print Setup to apply." });
  }

  async function handleSave(event) {
    event?.preventDefault();
    if (!canWrite || !schoolId || saving) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const normalized = normalizePayrollPrintSetup(draft, currentSchool);
      await onSaveSetup(normalized);
      setDraft(normalized);
      setDirty(false);
      setStatusMsg({ type: "success", text: `Saved Payroll & Salary Slip print setup for ${currentSchool?.name || "this school"}.` });
    } catch (error) {
      setStatusMsg({ type: "error", text: error?.message || "Failed to save print setup." });
    } finally {
      setSaving(false);
    }
  }

  const monthRecords = useMemo(() => (
    payrolls.filter((item) => item.month === previewMonth)
  ), [payrolls, previewMonth]);

  const usingSampleData = monthRecords.length === 0;
  const activeRecords = useMemo(() => (
    usingSampleData ? buildSampleRecords(previewMonth) : monthRecords
  ), [usingSampleData, monthRecords, previewMonth]);

  const activeEmployeesPool = usingSampleData ? SAMPLE_PREVIEW_EMPLOYEES : employees;

  const targetSlip = useMemo(() => (
    activeRecords.find((item) => item.id === previewSlipId) || activeRecords[0] || null
  ), [activeRecords, previewSlipId]);

  const slipPreviewSlice = useMemo(() => {
    if (!targetSlip) return [];
    if (draft.slipLayoutMode === "two_per_page" && activeRecords.length > 1) {
      return activeRecords.slice(0, 2);
    }
    return [targetSlip];
  }, [targetSlip, activeRecords, draft.slipLayoutMode]);

  const livePreviewHtml = useMemo(() => {
    if (previewDoc === "register") {
      return buildFullPayrollPrintHtml({
        records: activeRecords,
        employees: activeEmployeesPool,
        school: currentSchool,
        year,
        titleLabel: `${draft.registerTitle || "MONTHLY PAYROLL REGISTER"} · ${previewMonth} ${year}`,
        setup: draft,
        previewMode: true,
        formatMoney,
        formatDate,
        payrollStatusLabels,
        payrollDisplayStatus,
        payrollNet,
        payrollMonthIndex,
      });
    }
    return buildSalarySlipsPrintHtml({
      slips: slipPreviewSlice,
      employees: activeEmployeesPool,
      school: currentSchool,
      year,
      setup: draft,
      layoutModeOverride: draft.slipLayoutMode,
      previewMode: true,
      formatMoney,
      formatDate,
      payrollStatusLabels,
      payrollDisplayStatus,
      reconcileBreakdown,
      payrollGross,
      payrollNet,
      payrollMonthIndex,
    });
  }, [
    previewDoc,
    activeRecords,
    activeEmployeesPool,
    currentSchool,
    year,
    previewMonth,
    draft,
    slipPreviewSlice,
    formatMoney,
    formatDate,
    payrollStatusLabels,
    payrollDisplayStatus,
    reconcileBreakdown,
    payrollGross,
    payrollNet,
    payrollMonthIndex,
  ]);

  function handleTestPrint() {
    if (previewDoc === "register") {
      const html = buildFullPayrollPrintHtml({
        records: activeRecords,
        employees: activeEmployeesPool,
        school: currentSchool,
        year,
        titleLabel: `${draft.registerTitle || "MONTHLY PAYROLL REGISTER"} · ${previewMonth} ${year}`,
        setup: draft,
        previewMode: false,
        formatMoney,
        formatDate,
        payrollStatusLabels,
        payrollDisplayStatus,
        payrollNet,
        payrollMonthIndex,
      });
      onPrintHtml(html, "Unable to initialize payroll register print preview.");
      return;
    }
    const html = buildSalarySlipsPrintHtml({
      slips: slipPreviewSlice,
      employees: activeEmployeesPool,
      school: currentSchool,
      year,
      setup: draft,
      layoutModeOverride: draft.slipLayoutMode,
      previewMode: false,
      formatMoney,
      formatDate,
      payrollStatusLabels,
      payrollDisplayStatus,
      reconcileBreakdown,
      payrollGross,
      payrollNet,
      payrollMonthIndex,
    });
    onPrintHtml(html, "Unable to initialize salary slip print preview.");
  }

  return (
    <div className="payroll-print-setup">
      <div className="payroll-print-setup-bar">
        <div>
          <h2>Payroll &amp; Salary Slip Print Setup</h2>
          <p className="payroll-print-meta">
            <span>{currentSchool?.name || "Select a school"}</span>
            <span aria-hidden="true">·</span>
            <span>Academic Year {year}</span>
            <span aria-hidden="true">·</span>
            <span>Applies to all Payroll &amp; Salary Slip PDF printouts</span>
          </p>
        </div>
        <div className="payroll-print-actions">
          <div className="payroll-seg-tabs" role="tablist" aria-label="Setup sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "slip"}
              className={activeTab === "slip" ? "active" : ""}
              onClick={() => handleTabChange("slip")}
            >
              Salary Slip Layout
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "register"}
              className={activeTab === "register" ? "active" : ""}
              onClick={() => handleTabChange("register")}
            >
              Payroll Register Layout
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "branding"}
              className={activeTab === "branding" ? "active" : ""}
              onClick={() => handleTabChange("branding")}
            >
              Branding &amp; Watermark
            </button>
          </div>
          {canWrite && (
            <>
              <button
                type="button"
                className="action-button secondary-button"
                onClick={resetToDefaults}
                disabled={saving}
              >
                <RotateCcw size={15} /> Reset
              </button>
              <button
                type="button"
                className="primary"
                onClick={handleSave}
                disabled={!schoolId || saving}
              >
                {saving ? <div className="loader loader-small" role="status" aria-label="Loading" /> : <Check size={15} />}
                {dirty ? " Save Print Setup*" : " Save Print Setup"}
              </button>
            </>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className={`payroll-banner ${statusMsg.type === "error" ? "payroll-banner-error" : statusMsg.type === "info" ? "payroll-banner-info" : "payroll-banner-success"}`} role="status">
          <span>{statusMsg.text}</span>
        </div>
      )}

      {!canWrite && (
        <div className="payroll-banner payroll-banner-info" role="status">
          <span>Read-only preview. Only Accountants, School Admins, or Super Admins can modify print templates.</span>
        </div>
      )}

      <div className="payroll-print-workspace">
        <form className="payroll-print-controls" onSubmit={handleSave}>
          {activeTab === "slip" && (
            <div className="payroll-print-section">
              <h3>Salary Slip Configuration</h3>
              <div className="form-grid">
                <label className="full-span">
                  Slip Document Title
                  <input
                    disabled={!canWrite}
                    value={draft.slipTitle}
                    onChange={(e) => updateField("slipTitle", e.target.value)}
                    placeholder="OFFICIAL SALARY SLIP"
                  />
                </label>
                <label>
                  Template Style
                  <select
                    disabled={!canWrite}
                    value={draft.slipTemplate}
                    onChange={(e) => updateField("slipTemplate", e.target.value)}
                  >
                    <option value="executive">Executive Ledger</option>
                    <option value="classic">Classic Institutional</option>
                    <option value="compact">Compact Modern</option>
                  </select>
                </label>
                <label>
                  Default Slips / Page
                  <select
                    disabled={!canWrite}
                    value={draft.slipLayoutMode}
                    onChange={(e) => updateField("slipLayoutMode", e.target.value)}
                  >
                    <option value="single">1 Slip / Page (Detailed)</option>
                    <option value="two_per_page">2 Slips / Page (Cut Guide)</option>
                  </select>
                </label>
              </div>

              <h4>Visible Slip Details &amp; Sections</h4>
              <div className="payroll-check-grid">
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowStaffId} onChange={(e) => updateField("slipShowStaffId", e.target.checked)} /> Staff ID Number</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowRoleDept} onChange={(e) => updateField("slipShowRoleDept", e.target.checked)} /> Role &amp; Department</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowTin} onChange={(e) => updateField("slipShowTin", e.target.checked)} /> Tax ID (TIN)</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowBank} onChange={(e) => updateField("slipShowBank", e.target.checked)} /> Bank &amp; Account #</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowEmploymentMeta} onChange={(e) => updateField("slipShowEmploymentMeta", e.target.checked)} /> Employment Type &amp; Hire Date</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowLoanBalance} onChange={(e) => updateField("slipShowLoanBalance", e.target.checked)} /> Remaining Loan Balance</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowAmountInWords} onChange={(e) => updateField("slipShowAmountInWords", e.target.checked)} /> Net Pay in Words</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowSignatures} onChange={(e) => updateField("slipShowSignatures", e.target.checked)} /> Signature Lines</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.slipShowStampBox} onChange={(e) => updateField("slipShowStampBox", e.target.checked)} /> Official Stamp / Seal Box</label>
              </div>

              <h4>Signatory Titles &amp; Footer</h4>
              <div className="form-grid">
                <label>
                  Prepared By Label
                  <input disabled={!canWrite} value={draft.slipPreparerLabel} onChange={(e) => updateField("slipPreparerLabel", e.target.value)} />
                </label>
                <label>
                  Approver Label (Optional)
                  <input disabled={!canWrite} value={draft.slipApproverLabel} onChange={(e) => updateField("slipApproverLabel", e.target.value)} />
                </label>
                <label className="full-span">
                  Employee Sign-Off Label
                  <input disabled={!canWrite} value={draft.slipEmployeeLabel} onChange={(e) => updateField("slipEmployeeLabel", e.target.value)} />
                </label>
                <label className="full-span">
                  Slip Footer Note
                  <textarea rows={2} disabled={!canWrite} value={draft.slipFooterNote} onChange={(e) => updateField("slipFooterNote", e.target.value)} />
                </label>
              </div>
            </div>
          )}

          {activeTab === "register" && (
            <div className="payroll-print-section">
              <h3>Payroll Register PDF Configuration</h3>
              <div className="form-grid">
                <label className="full-span">
                  Register Document Title
                  <input
                    disabled={!canWrite}
                    value={draft.registerTitle}
                    onChange={(e) => updateField("registerTitle", e.target.value)}
                    placeholder="MONTHLY PAYROLL REGISTER"
                  />
                </label>
                <label className="full-span">
                  Subtitle / Description Line
                  <input
                    disabled={!canWrite}
                    value={draft.registerSubtitle}
                    onChange={(e) => updateField("registerSubtitle", e.target.value)}
                  />
                </label>
                <label>
                  Page Orientation
                  <select
                    disabled={!canWrite}
                    value={draft.registerOrientation}
                    onChange={(e) => updateField("registerOrientation", e.target.value)}
                  >
                    <option value="landscape">Landscape (Recommended)</option>
                    <option value="portrait">Portrait (Compact)</option>
                  </select>
                </label>
              </div>

              <h4>Register Sections &amp; Columns</h4>
              <div className="payroll-check-grid">
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.registerShowSummary} onChange={(e) => updateField("registerShowSummary", e.target.checked)} /> Top KPI Totals Strip</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.registerShowBankSummary} onChange={(e) => updateField("registerShowBankSummary", e.target.checked)} /> Bank Disbursement Summary Table</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.registerColStaffId} onChange={(e) => updateField("registerColStaffId", e.target.checked)} /> Staff ID Column</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.registerColRoleDept} onChange={(e) => updateField("registerColRoleDept", e.target.checked)} /> Role &amp; Department Subtext</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.registerColBank} onChange={(e) => updateField("registerColBank", e.target.checked)} /> Bank &amp; Account Column</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.registerColSplitDeductions} onChange={(e) => updateField("registerColSplitDeductions", e.target.checked)} /> Split Contrib. vs. Loans Columns</label>
                <label className="checkbox-row"><input disabled={!canWrite} type="checkbox" checked={draft.registerColStatus} onChange={(e) => updateField("registerColStatus", e.target.checked)} /> Status &amp; Paid Date Column</label>
              </div>

              <h4>Approval Signatories &amp; Audit Note</h4>
              <div className="form-grid">
                <label>
                  Signatory 1 (Prepared By)
                  <input disabled={!canWrite} value={draft.registerPreparedBy} onChange={(e) => updateField("registerPreparedBy", e.target.value)} />
                </label>
                <label>
                  Signatory 2 (Checked By)
                  <input disabled={!canWrite} value={draft.registerCheckedBy} onChange={(e) => updateField("registerCheckedBy", e.target.value)} />
                </label>
                <label className="full-span">
                  Signatory 3 (Approved By)
                  <input disabled={!canWrite} value={draft.registerApprovedBy} onChange={(e) => updateField("registerApprovedBy", e.target.value)} />
                </label>
                <label className="full-span">
                  Register Footer Note
                  <textarea rows={2} disabled={!canWrite} value={draft.registerFooterNote} onChange={(e) => updateField("registerFooterNote", e.target.value)} />
                </label>
              </div>
            </div>
          )}

          {activeTab === "branding" && (
            <div className="payroll-print-section">
              <h3>Branding, Typography &amp; Watermark</h3>
              <div className="payroll-theme-swatches">
                <span>Theme Accent Color</span>
                <div className="swatch-row">
                  {PAYROLL_THEME_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={!canWrite}
                      className={`swatch-btn ${draft.accentColor?.toLowerCase() === preset.accent.toLowerCase() ? "active" : ""}`}
                      onClick={() => applyThemePreset(preset)}
                      title={preset.name}
                    >
                      <span className="swatch-dot" style={{ background: preset.accent }} />
                      {preset.name}
                    </button>
                  ))}
                  <label className="swatch-custom">
                    Custom
                    <input
                      disabled={!canWrite}
                      type="color"
                      value={draft.accentColor}
                      onChange={(e) => updateField("accentColor", e.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="form-grid">
                <label>
                  Font Family
                  <select disabled={!canWrite} value={draft.fontFamily} onChange={(e) => updateField("fontFamily", e.target.value)}>
                    {PAYROLL_FONT_OPTIONS.map((font) => <option key={font} value={font}>{font}</option>)}
                  </select>
                </label>
                <label>
                  Paper Size
                  <select disabled={!canWrite} value={draft.paperSize} onChange={(e) => updateField("paperSize", e.target.value)}>
                    <option value="A4">A4 (210 × 297 mm)</option>
                    <option value="Letter">Letter (8.5 × 11 in)</option>
                  </select>
                </label>
                <label>
                  Page Margin (mm)
                  <input disabled={!canWrite} type="number" min="6" max="20" value={draft.pageMarginMm} onChange={(e) => updateField("pageMarginMm", Number(e.target.value || 10))} />
                </label>
                <label>
                  Currency Code
                  <input disabled={!canWrite} value={draft.currencyCode} onChange={(e) => updateField("currencyCode", e.target.value)} />
                </label>
                <label className="full-span">
                  Currency Name (Amount in Words)
                  <input disabled={!canWrite} value={draft.currencyWords} onChange={(e) => updateField("currencyWords", e.target.value)} placeholder="Tanzanian Shillings" />
                </label>
                <label className="full-span">
                  Top Confidentiality / Office Banner
                  <input disabled={!canWrite} value={draft.headerNotice} onChange={(e) => updateField("headerNotice", e.target.value)} placeholder="CONFIDENTIAL — PAYROLL & ACCOUNTS OFFICE" />
                </label>
                <label className="full-span">
                  School Contact Header Line (Tokens: {"{address} {phone} {email} {region} {district}"})
                  <textarea rows={2} disabled={!canWrite} value={draft.headerDetailsText} onChange={(e) => updateField("headerDetailsText", e.target.value)} />
                </label>
              </div>

              <h4>Logos &amp; Security Watermark</h4>
              <div className="payroll-check-grid">
                <label className="checkbox-row">
                  <input disabled={!canWrite} type="checkbox" checked={draft.showSchoolLogo} onChange={(e) => updateField("showSchoolLogo", e.target.checked)} />
                  Show School Logo
                </label>
              </div>
              <div className="form-grid" style={{ marginTop: "8px" }}>
                <label className="logo-upload-preview">
                  <Upload size={16} />
                  <span>{draft.secondaryLogoDataUrl ? "Change Secondary / Seal Logo" : "Upload Secondary / Seal Logo"}</span>
                  <input disabled={!canWrite} type="file" accept="image/*" onChange={(e) => handleLogoUpload("secondaryLogoDataUrl", e.target.files?.[0])} />
                </label>
                {draft.secondaryLogoDataUrl && canWrite && (
                  <button type="button" className="action-button secondary-button" onClick={() => updateField("secondaryLogoDataUrl", "")}>
                    Remove Secondary Logo
                  </button>
                )}

                <label>
                  Watermark Mode
                  <select disabled={!canWrite} value={draft.watermarkMode} onChange={(e) => updateField("watermarkMode", e.target.value)}>
                    <option value="none">No Watermark</option>
                    <option value="text">Diagonal Text Watermark</option>
                    <option value="logo">Center Logo Watermark</option>
                  </select>
                </label>
                <label>
                  Watermark Opacity ({Math.round(Number(draft.watermarkOpacity || 0.07) * 100)}%)
                  <input
                    disabled={!canWrite}
                    type="range"
                    min="0.03"
                    max="0.22"
                    step="0.01"
                    value={draft.watermarkOpacity}
                    onChange={(e) => updateField("watermarkOpacity", Number(e.target.value))}
                  />
                </label>
                {draft.watermarkMode === "text" && (
                  <label className="full-span">
                    Watermark Text
                    <input disabled={!canWrite} value={draft.watermarkText} onChange={(e) => updateField("watermarkText", e.target.value)} />
                  </label>
                )}
                {draft.watermarkMode === "logo" && (
                  <div className="full-span row-actions">
                    <label className="logo-upload-preview">
                      <Upload size={16} />
                      <span>{draft.watermarkLogoDataUrl ? "Change Watermark Image" : "Upload Watermark Image"}</span>
                      <input disabled={!canWrite} type="file" accept="image/*" onChange={(e) => handleLogoUpload("watermarkLogoDataUrl", e.target.files?.[0])} />
                    </label>
                    {draft.watermarkLogoDataUrl && canWrite && (
                      <button type="button" className="action-button secondary-button" onClick={() => updateField("watermarkLogoDataUrl", "")}>
                        Clear Watermark Image
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </form>

        <div className="payroll-print-preview-pane">
          <div className="preview-toolbar">
            <div className="payroll-seg-tabs" role="tablist" aria-label="Preview document type">
              <button
                type="button"
                className={previewDoc === "slip" ? "active" : ""}
                onClick={() => setPreviewDoc("slip")}
              >
                Preview Salary Slip
              </button>
              <button
                type="button"
                className={previewDoc === "register" ? "active" : ""}
                onClick={() => setPreviewDoc("register")}
              >
                Preview Payroll Register
              </button>
            </div>
            <div className="preview-selectors">
              <select value={previewMonth} onChange={(e) => { setPreviewMonth(e.target.value); setPreviewSlipId(""); }} aria-label="Preview month">
                {monthOptions.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              {previewDoc === "slip" && (
                <select value={targetSlip?.id || ""} onChange={(e) => setPreviewSlipId(e.target.value)} aria-label="Preview employee">
                  {activeRecords.map((item) => (
                    <option key={item.id} value={item.id}>{item.staffName}</option>
                  ))}
                </select>
              )}
              <button type="button" className="primary" onClick={handleTestPrint}>
                <Printer size={15} /> Test Print / Save PDF
              </button>
            </div>
          </div>

          {usingSampleData && (
            <div className="preview-sample-note">
              Showing sample preview data for {previewMonth} {year}. Generated payroll entries will appear here automatically.
            </div>
          )}

          <div className="payroll-iframe-stage">
            <iframe
              title="Live Payroll Print Preview"
              sandbox="allow-same-origin"
              srcDoc={livePreviewHtml}
              className="payroll-preview-iframe"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
