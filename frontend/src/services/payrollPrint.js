export const PAYROLL_PRINT_SETTING_SUFFIX = "_print_layout";

export const PAYROLL_THEME_PRESETS = [
  { id: "emerald", name: "Emerald Teal", accent: "#0f766e", soft: "#f0fdfa", border: "#99f6e4", dark: "#115e59" },
  { id: "slate", name: "Executive Slate", accent: "#0f172a", soft: "#f8fafc", border: "#cbd5e1", dark: "#020617" },
  { id: "indigo", name: "Royal Indigo", accent: "#1d4ed8", soft: "#eff6ff", border: "#bfdbfe", dark: "#1e3a8a" },
  { id: "forest", name: "Deep Forest", accent: "#047857", soft: "#ecfdf5", border: "#a7f3d0", dark: "#065f46" },
  { id: "burgundy", name: "Bursar Burgundy", accent: "#9f1239", soft: "#fff1f2", border: "#fecdd3", dark: "#881337" },
];

export const PAYROLL_FONT_OPTIONS = [
  "Plus Jakarta Sans",
  "Arial",
  "Times New Roman",
  "Georgia",
  "Calibri",
  "Verdana",
];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeImageUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(raw)) {
    return raw;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    // Reject non-URL/malformed values
  }
  return "";
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(num, min), max);
}

function hexToRgba(hex, alpha = 0.08) {
  const clean = String(hex || "").replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(15, 118, 110, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function resolveThemeColors(accentColor = "#0f766e") {
  const matched = PAYROLL_THEME_PRESETS.find((preset) => preset.accent.toLowerCase() === String(accentColor || "").toLowerCase());
  if (matched) return matched;
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(String(accentColor || "").trim()) ? String(accentColor).trim() : "#0f766e";
  return {
    id: "custom",
    name: "Custom",
    accent: safeHex,
    soft: hexToRgba(safeHex, 0.08),
    border: hexToRgba(safeHex, 0.28),
    dark: safeHex,
  };
}

export function defaultPayrollPrintSetup(school = {}) {
  return {
    // Branding & Page
    themePreset: "emerald",
    accentColor: "#0f766e",
    fontFamily: "Plus Jakarta Sans",
    paperSize: "A4",
    pageMarginMm: 10,
    currencyCode: "TZS",
    currencyWords: "Tanzanian Shillings",
    headerNotice: "CONFIDENTIAL — PAYROLL & ACCOUNTS OFFICE",
    headerDetailsText: "{address}\n{phone} · {email}",
    showSchoolLogo: Boolean(school?.logoURL),
    secondaryLogoDataUrl: "",
    watermarkMode: "none", // none | text | logo
    watermarkText: "CONFIDENTIAL",
    watermarkLogoDataUrl: "",
    watermarkOpacity: 0.07,

    // Salary Slip Setup
    slipTitle: "OFFICIAL SALARY SLIP",
    slipTemplate: "executive", // executive | classic | compact
    slipLayoutMode: "single", // single | two_per_page
    slipShowStaffId: true,
    slipShowRoleDept: true,
    slipShowTin: true,
    slipShowBank: true,
    slipShowEmploymentMeta: true,
    slipShowLoanBalance: true,
    slipShowAmountInWords: true,
    slipShowSignatures: true,
    slipShowStampBox: true,
    slipPreparerLabel: "Prepared By (Accountant / Bursar)",
    slipApproverLabel: "Approved By (Head of School)",
    slipEmployeeLabel: "Received By (Employee Signature & Date)",
    slipFooterNote: "This salary slip is an official payroll record. Report any discrepancy to the Accounts Office within 7 days.",

    // Payroll Register Setup
    registerTitle: "MONTHLY PAYROLL REGISTER",
    registerSubtitle: "Staff Compensation, Statutory Deductions & Net Disbursement Schedule",
    registerOrientation: "landscape", // landscape | portrait
    registerShowSummary: true,
    registerShowBankSummary: true,
    registerColStaffId: true,
    registerColRoleDept: true,
    registerColBank: true,
    registerColSplitDeductions: true,
    registerColStatus: true,
    registerPreparedBy: "Prepared By (Accountant)",
    registerCheckedBy: "Checked By (Bursar / HR Admin)",
    registerApprovedBy: "Approved By (Head of School / Director)",
    registerFooterNote: "Authorized payroll disbursement schedule generated from school accounts.",
  };
}

export function normalizePayrollPrintSetup(saved = {}, school = {}) {
  const defaults = defaultPayrollPrintSetup(school);
  const src = saved && typeof saved === "object" ? saved : {};
  return {
    ...defaults,
    ...src,
    accentColor: /^#[0-9a-fA-F]{6}$/.test(String(src.accentColor || "").trim()) ? String(src.accentColor).trim() : defaults.accentColor,
    fontFamily: PAYROLL_FONT_OPTIONS.includes(src.fontFamily) ? src.fontFamily : defaults.fontFamily,
    paperSize: src.paperSize === "Letter" ? "Letter" : "A4",
    pageMarginMm: clampNumber(src.pageMarginMm, 6, 20, defaults.pageMarginMm),
    currencyCode: String(src.currencyCode ?? defaults.currencyCode).trim() || "TZS",
    currencyWords: String(src.currencyWords ?? defaults.currencyWords).trim() || "Tanzanian Shillings",
    headerNotice: String(src.headerNotice ?? defaults.headerNotice),
    headerDetailsText: String(src.headerDetailsText ?? defaults.headerDetailsText),
    showSchoolLogo: src.showSchoolLogo !== undefined ? Boolean(src.showSchoolLogo) : defaults.showSchoolLogo,
    secondaryLogoDataUrl: String(src.secondaryLogoDataUrl || ""),
    watermarkMode: ["none", "text", "logo"].includes(src.watermarkMode) ? src.watermarkMode : "none",
    watermarkText: String(src.watermarkText ?? defaults.watermarkText),
    watermarkLogoDataUrl: String(src.watermarkLogoDataUrl || ""),
    watermarkOpacity: clampNumber(src.watermarkOpacity, 0.03, 0.22, defaults.watermarkOpacity),

    slipTitle: String(src.slipTitle ?? defaults.slipTitle).trim() || defaults.slipTitle,
    slipTemplate: ["executive", "classic", "compact"].includes(src.slipTemplate) ? src.slipTemplate : "executive",
    slipLayoutMode: src.slipLayoutMode === "two_per_page" ? "two_per_page" : "single",
    slipShowStaffId: src.slipShowStaffId !== false,
    slipShowRoleDept: src.slipShowRoleDept !== false,
    slipShowTin: src.slipShowTin !== false,
    slipShowBank: src.slipShowBank !== false,
    slipShowEmploymentMeta: src.slipShowEmploymentMeta !== false,
    slipShowLoanBalance: src.slipShowLoanBalance !== false,
    slipShowAmountInWords: src.slipShowAmountInWords !== false,
    slipShowSignatures: src.slipShowSignatures !== false,
    slipShowStampBox: src.slipShowStampBox !== false,
    slipPreparerLabel: String(src.slipPreparerLabel ?? defaults.slipPreparerLabel),
    slipApproverLabel: String(src.slipApproverLabel ?? defaults.slipApproverLabel),
    slipEmployeeLabel: String(src.slipEmployeeLabel ?? defaults.slipEmployeeLabel),
    slipFooterNote: String(src.slipFooterNote ?? defaults.slipFooterNote),

    registerTitle: String(src.registerTitle ?? defaults.registerTitle).trim() || defaults.registerTitle,
    registerSubtitle: String(src.registerSubtitle ?? defaults.registerSubtitle),
    registerOrientation: src.registerOrientation === "portrait" ? "portrait" : "landscape",
    registerShowSummary: src.registerShowSummary !== false,
    registerShowBankSummary: src.registerShowBankSummary !== false,
    registerColStaffId: src.registerColStaffId !== false,
    registerColRoleDept: src.registerColRoleDept !== false,
    registerColBank: src.registerColBank !== false,
    registerColSplitDeductions: src.registerColSplitDeductions !== false,
    registerColStatus: src.registerColStatus !== false,
    registerPreparedBy: String(src.registerPreparedBy ?? defaults.registerPreparedBy),
    registerCheckedBy: String(src.registerCheckedBy ?? defaults.registerCheckedBy),
    registerApprovedBy: String(src.registerApprovedBy ?? defaults.registerApprovedBy),
    registerFooterNote: String(src.registerFooterNote ?? defaults.registerFooterNote),
  };
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const SCALES = ["", "Thousand", "Million", "Billion", "Trillion"];

function threeDigitsToWords(num) {
  let n = Number(num) || 0;
  const parts = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    const t = TENS[Math.floor(n / 10)];
    const o = ONES[n % 10];
    parts.push(o ? `${t} ${o}` : t);
  } else if (n > 0) {
    parts.push(ONES[n]);
  }
  return parts.join(" ");
}

export function amountToWords(value, currencyWords = "Tanzanian Shillings") {
  const num = Math.max(Number(value) || 0, 0);
  const whole = Math.floor(num);
  const cents = Math.round((num - whole) * 100);
  let wholeWords = "Zero";
  if (whole > 0) {
    const groups = [];
    let rem = whole;
    let scaleIdx = 0;
    while (rem > 0 && scaleIdx < SCALES.length) {
      const chunk = rem % 1000;
      if (chunk > 0) {
        const chunkText = threeDigitsToWords(chunk);
        groups.unshift(SCALES[scaleIdx] ? `${chunkText} ${SCALES[scaleIdx]}` : chunkText);
      }
      rem = Math.floor(rem / 1000);
      scaleIdx += 1;
    }
    wholeWords = groups.join(" ");
  }
  const unit = String(currencyWords || "Tanzanian Shillings").trim();
  if (cents > 0) {
    return `${wholeWords} ${unit} and ${threeDigitsToWords(cents)} Cents Only`;
  }
  return `${wholeWords} ${unit} Only`;
}

export function buildSlipReference(slip, year) {
  const monthPrefix = String(slip?.month || "MON").slice(0, 3).toUpperCase();
  const staffCode = String(slip?.employeeNo || slip?.id || "001")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(-6)
    .toUpperCase();
  return `PAY-${year}-${monthPrefix}-${staffCode || "001"}`;
}

export function applyPayrollTokens(templateText, school = {}, year = "", month = "") {
  const tokens = {
    school: school?.name || "School",
    region: school?.region || "",
    district: school?.district || "",
    address: school?.address || "",
    email: school?.email || "",
    phone: school?.phone || "",
    year: String(year || ""),
    month: String(month || ""),
    date: new Date().toLocaleDateString("en-GB"),
  };
  return String(templateText || "")
    .replace(/\{([a-z]+)\}/gi, (match, key) => tokens[key.toLowerCase()] ?? match)
    .split("\n")
    .map((line) => line.replace(/^\s*·\s*|\s*·\s*$/g, "").replace(/\s*·\s*·\s*/g, " · ").trim())
    .filter(Boolean)
    .join(" · ");
}

function watermarkMarkup(setup) {
  const opacity = Number(setup.watermarkOpacity || 0.07);
  const safeWmLogo = safeImageUrl(setup.watermarkLogoDataUrl);
  if (setup.watermarkMode === "logo" && safeWmLogo) {
    return `<img class="wm-logo" style="opacity:${opacity};" src="${escapeHtml(safeWmLogo)}" alt="" />`;
  }
  if (setup.watermarkMode === "text" && String(setup.watermarkText || "").trim()) {
    return `<div class="wm-text" style="opacity:${opacity};">${escapeHtml(setup.watermarkText.trim())}</div>`;
  }
  return "";
}

export function buildSalarySlipsPrintHtml({
  slips,
  employees = [],
  school = {},
  year,
  setup,
  layoutModeOverride,
  previewMode = false,
  formatMoney,
  formatDate,
  payrollStatusLabels = {},
  payrollDisplayStatus,
  reconcileBreakdown,
  payrollGross,
  payrollNet,
  payrollMonthIndex,
}) {
  const cfg = normalizePayrollPrintSetup(setup, school);
  const theme = resolveThemeColors(cfg.accentColor);
  const layoutMode = layoutModeOverride || cfg.slipLayoutMode || "single";
  const compact = layoutMode === "two_per_page" || cfg.slipTemplate === "compact";
  const twoPerPage = layoutMode === "two_per_page";
  const sorted = [...(slips || [])].sort((a, b) => (
    payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
    || String(a.staffName || "").localeCompare(String(b.staffName || ""))
  ));

  const renderSingleSlip = (slip, index) => {
    const emp = employees.find((item) => item.id === slip.employeeId) || {};
    const displayStatus = slip.generated === false ? "not_generated" : payrollDisplayStatus({ ...slip, generated: true });
    const statusLabel = slip.generated === false
      ? "Preview Draft"
      : (payrollStatusLabels[displayStatus] || displayStatus);
    const reconciled = reconcileBreakdown(slip);
    const gross = payrollGross(slip);
    const net = payrollNet(slip);
    const staffName = slip.staffName || emp.fullName || "-";
    const staffId = slip.employeeNo || emp.staffId || emp.employeeNo || "-";
    const tin = slip.tin || emp.tin || "-";
    const roleDept = [slip.role || emp.role, slip.department || emp.department].filter(Boolean).join(" · ") || "-";
    const bank = [slip.bankName || emp.bankName, slip.bankAccount || emp.bankAccount].filter(Boolean).join(" · ") || "-";
    const employmentMeta = [emp.employmentType || "Permanent", emp.hiredAt ? `Hired ${formatDate(emp.hiredAt)}` : ""].filter(Boolean).join(" · ");
    const paidDateText = slip.generated === false ? "-" : formatDate(slip.paidAt);
    const headerSubline = applyPayrollTokens(cfg.headerDetailsText, school, year, slip.month || "")
      || [school?.address, school?.phone, school?.email].filter(Boolean).join(" · ");
    const slipRef = buildSlipReference(slip, year);

    const metaCells = [
      `<div><span>Employee Name</span><strong>${escapeHtml(staffName)}</strong></div>`,
      cfg.slipShowStaffId ? `<div><span>Staff ID</span><strong>${escapeHtml(staffId)}</strong></div>` : "",
      cfg.slipShowRoleDept ? `<div><span>Role &amp; Department</span><strong>${escapeHtml(roleDept)}</strong></div>` : "",
      cfg.slipShowTin ? `<div><span>TIN Number</span><strong>${escapeHtml(tin)}</strong></div>` : "",
      cfg.slipShowBank ? `<div><span>Bank Account</span><strong>${escapeHtml(bank)}</strong></div>` : "",
      cfg.slipShowEmploymentMeta ? `<div><span>Employment</span><strong>${escapeHtml(employmentMeta)}</strong></div>` : "",
      `<div><span>Pay Period</span><strong>${escapeHtml(`${slip.month || "-"} ${year}`)}</strong></div>`,
      `<div><span>Payment Date</span><strong>${escapeHtml(paidDateText)}</strong></div>`,
    ].filter(Boolean).join("");

    const earningsRows = [
      `<tr><td>Basic Salary</td><td class="num">${escapeHtml(formatMoney(slip.basicSalary || 0))}</td></tr>`,
      ...reconciled.allowanceItems.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td class="num">${escapeHtml(formatMoney(item.amount || 0))}</td></tr>`),
    ].join("");

    const deductionRows = reconciled.deductionItems.length
      ? reconciled.deductionItems.map((item) => {
          const balHint = cfg.slipShowLoanBalance && item.remainingAfter !== undefined
            ? ` <small class="sub-note">(Bal: ${escapeHtml(formatMoney(item.remainingAfter))})</small>`
            : "";
          return `<tr><td>${escapeHtml(item.label)}${balHint}</td><td class="num">${escapeHtml(formatMoney(item.amount || 0))}</td></tr>`;
        }).join("")
      : `<tr><td>No deductions</td><td class="num">${escapeHtml(formatMoney(0))}</td></tr>`;

    const signatories = [
      cfg.slipPreparerLabel ? `<div class="sig-col"><div class="sig-line"></div><span>${escapeHtml(cfg.slipPreparerLabel)}</span></div>` : "",
      cfg.slipApproverLabel ? `<div class="sig-col"><div class="sig-line"></div><span>${escapeHtml(cfg.slipApproverLabel)}</span></div>` : "",
      cfg.slipEmployeeLabel ? `<div class="sig-col"><div class="sig-line"></div><span>${escapeHtml(cfg.slipEmployeeLabel)}</span></div>` : "",
    ].filter(Boolean).join("");

    const cutGuide = twoPerPage && index % 2 === 0 && index < sorted.length - 1
      ? `<div class="cut-guide"><span>Official Copy Cut Line</span></div>`
      : "";

    return `
      <div class="slip-wrap ${twoPerPage ? "is-two-up" : "is-single"} template-${escapeHtml(cfg.slipTemplate)}">
        <article class="slip-sheet">
          ${watermarkMarkup(cfg)}
          <div class="slip-content">
            ${cfg.headerNotice ? `<div class="top-notice">${escapeHtml(cfg.headerNotice)}</div>` : ""}
            <header class="slip-header">
              <div class="brand-wrap">
                ${cfg.showSchoolLogo && safeImageUrl(school?.logoURL) ? `<img class="school-logo" src="${escapeHtml(safeImageUrl(school.logoURL))}" alt="School Logo" />` : ""}
                <div class="brand">
                  <h1>${escapeHtml(school?.name || "School")}</h1>
                  ${headerSubline ? `<p>${escapeHtml(headerSubline)}</p>` : ""}
                </div>
              </div>
              <div class="header-right">
                ${safeImageUrl(cfg.secondaryLogoDataUrl) ? `<img class="secondary-logo" src="${escapeHtml(safeImageUrl(cfg.secondaryLogoDataUrl))}" alt="Secondary Logo" />` : ""}
                <div class="slip-title">
                  <h2>${escapeHtml(cfg.slipTitle)}</h2>
                  <p>${escapeHtml(slip.month || "")} ${escapeHtml(String(year))} · <strong>${escapeHtml(statusLabel)}</strong></p>
                  <p class="slip-ref">Ref: ${escapeHtml(slipRef)}</p>
                </div>
              </div>
            </header>

            <section class="meta-grid">${metaCells}</section>

            <section class="cols">
              <table>
                <thead><tr><th>Earnings</th><th class="num">Amount</th></tr></thead>
                <tbody>${earningsRows}</tbody>
                <tfoot><tr><th>Gross Earnings</th><th class="num">${escapeHtml(formatMoney(gross))}</th></tr></tfoot>
              </table>
              <table>
                <thead><tr><th>Deductions</th><th class="num">Amount</th></tr></thead>
                <tbody>${deductionRows}</tbody>
                <tfoot><tr><th>Total Deductions</th><th class="num">${escapeHtml(formatMoney(slip.deductions || 0))}</th></tr></tfoot>
              </table>
            </section>

            <section class="net-callout">
              <div class="net-left">
                ${cfg.slipShowAmountInWords ? `<div class="net-words"><span>Amount in words:</span> <strong>${escapeHtml(amountToWords(net, cfg.currencyWords))}</strong></div>` : ""}
                ${slip.notes ? `<div class="slip-note">Note: ${escapeHtml(slip.notes)}</div>` : ""}
              </div>
              <div class="net-amount-box">
                <span>NET PAY (${escapeHtml(cfg.currencyCode)})</span>
                <strong>${escapeHtml(formatMoney(net))}</strong>
              </div>
            </section>

            ${(cfg.slipShowSignatures || cfg.slipShowStampBox) ? `
              <section class="auth-row">
                ${cfg.slipShowSignatures ? `<div class="sig-grid">${signatories}</div>` : "<div></div>"}
                ${cfg.slipShowStampBox ? `<div class="stamp-box"><span>Official School<br/>Stamp / Seal</span></div>` : ""}
              </section>
            ` : ""}

            ${cfg.slipFooterNote ? `<footer class="slip-footer">${escapeHtml(cfg.slipFooterNote)}</footer>` : ""}
          </div>
        </article>
        ${cutGuide}
      </div>
    `;
  };

  const marginMm = twoPerPage ? Math.min(cfg.pageMarginMm, 9) : cfg.pageMarginMm;
  const pageSizeCss = `${cfg.paperSize} portrait`;
  const fontStack = `"${cfg.fontFamily}", "Plus Jakarta Sans", Arial, sans-serif`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(cfg.slipTitle)} - ${escapeHtml(String(year))}</title><style>
    @page { size: ${pageSizeCss}; margin: ${marginMm}mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: ${previewMode ? "#e2e8f0" : "#ffffff"}; color: #0f172a; font-family: ${fontStack}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { ${previewMode ? "padding: 16px;" : ""} }
    h1, h2, p { margin: 0; }
    .sheets-stage { ${previewMode ? "max-width: 794px; margin: 0 auto;" : ""} }
    .slip-wrap { position: relative; }
    .slip-wrap.is-single { page-break-after: always; ${previewMode ? "margin-bottom: 18px;" : ""} }
    .slip-wrap.is-single:last-child { page-break-after: auto; margin-bottom: 0; }
    .slip-wrap.is-two-up { page-break-inside: avoid; break-inside: avoid; margin-bottom: ${compact ? "8px" : "10px"}; }
    .slip-wrap.is-two-up:nth-child(2n) { page-break-after: always; margin-bottom: 0; }
    .slip-wrap.is-two-up:last-child { page-break-after: auto; }
    .slip-sheet {
      position: relative;
      overflow: hidden;
      background: #ffffff;
      border: ${cfg.slipTemplate === "classic" ? "1.5px solid #334155" : `1px solid ${theme.border}`};
      border-top: 4px solid ${theme.accent};
      border-radius: ${cfg.slipTemplate === "classic" ? "2px" : "8px"};
      padding: ${compact ? "10px 13px" : "16px 20px"};
      ${previewMode ? "box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08);" : ""}
    }
    .slip-content { position: relative; z-index: 1; }
    .wm-text {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      font-size: ${compact ? "38px" : "56px"}; font-weight: 800; letter-spacing: 0.14em;
      color: ${theme.accent}; transform: rotate(-28deg); pointer-events: none; z-index: 0; text-transform: uppercase;
      white-space: nowrap;
    }
    .wm-logo {
      position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
      width: ${compact ? "180px" : "260px"}; height: ${compact ? "180px" : "260px"};
      object-fit: contain; pointer-events: none; z-index: 0;
    }
    .top-notice {
      font-size: 9px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
      color: ${theme.dark}; background: ${theme.soft}; border: 1px solid ${theme.border};
      padding: 3px 8px; border-radius: 4px; text-align: center; margin-bottom: ${compact ? "7px" : "10px"};
    }
    .slip-header {
      display: flex; justify-content: space-between; align-items: center; gap: 12px;
      padding-bottom: ${compact ? "7px" : "11px"}; margin-bottom: ${compact ? "8px" : "12px"};
      border-bottom: 1.5px solid ${theme.accent};
    }
    .brand-wrap { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .school-logo { width: ${compact ? "36px" : "50px"}; height: ${compact ? "36px" : "50px"}; object-fit: contain; border-radius: 6px; border: 1px solid #e2e8f0; background: #fff; padding: 2px; }
    .secondary-logo { width: ${compact ? "32px" : "42px"}; height: ${compact ? "32px" : "42px"}; object-fit: contain; border-radius: 4px; }
    .brand h1 { font-size: ${compact ? "14px" : "17px"}; font-weight: 800; color: #0f172a; line-height: 1.2; }
    .brand p { font-size: ${compact ? "9.5px" : "10.5px"}; color: #475569; margin-top: 2px; }
    .header-right { display: flex; align-items: center; gap: 10px; text-align: right; flex-shrink: 0; }
    .slip-title h2 { font-size: ${compact ? "12.5px" : "15px"}; font-weight: 800; color: ${theme.accent}; letter-spacing: 0.03em; }
    .slip-title p { font-size: ${compact ? "9.5px" : "10.5px"}; color: #334155; margin-top: 2px; }
    .slip-ref { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 9.5px; color: #64748b; }
    .meta-grid {
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: ${compact ? "5px 10px" : "8px 14px"};
      background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px;
      padding: ${compact ? "6px 9px" : "10px 12px"}; margin-bottom: ${compact ? "8px" : "12px"};
    }
    .meta-grid span { display: block; font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; }
    .meta-grid strong { display: block; font-size: ${compact ? "10px" : "11px"}; font-weight: 700; color: #0f172a; margin-top: 1px; overflow-wrap: anywhere; }
    .cols { display: grid; grid-template-columns: 1fr 1fr; gap: ${compact ? "8px" : "12px"}; align-items: stretch; }
    table { width: 100%; border-collapse: collapse; font-size: ${compact ? "10px" : "11px"}; }
    th, td { border: 1px solid #cbd5e1; padding: ${compact ? "4px 6px" : "6px 9px"}; text-align: left; }
    thead th { background: ${theme.soft}; color: ${theme.dark}; font-weight: 800; font-size: ${compact ? "9.5px" : "10.5px"}; text-transform: uppercase; letter-spacing: 0.03em; }
    tbody tr:nth-child(even) td { background: #fbfdff; }
    tfoot th { background: #f8fafc; font-weight: 800; color: #0f172a; }
    .sub-note { color: #64748b; font-size: 9px; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .net-callout {
      display: flex; justify-content: space-between; align-items: center; gap: 12px;
      margin-top: ${compact ? "8px" : "12px"};
      padding: ${compact ? "7px 10px" : "10px 14px"};
      background: ${theme.soft}; border: 1px solid ${theme.border}; border-radius: 6px;
    }
    .net-left { display: grid; gap: 3px; min-width: 0; }
    .net-words { font-size: ${compact ? "9.5px" : "10.5px"}; color: #334155; }
    .net-words span { color: #64748b; }
    .slip-note { font-size: ${compact ? "9.5px" : "10px"}; color: #475569; }
    .net-amount-box { text-align: right; flex-shrink: 0; }
    .net-amount-box span { display: block; font-size: 8.5px; font-weight: 800; letter-spacing: 0.06em; color: ${theme.dark}; }
    .net-amount-box strong { display: block; font-size: ${compact ? "15px" : "19px"}; font-weight: 800; color: ${theme.accent}; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .auth-row {
      display: flex; align-items: flex-end; justify-content: space-between; gap: 14px;
      margin-top: ${compact ? "10px" : "18px"};
    }
    .sig-grid { flex: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 16px; }
    .sig-col { display: grid; gap: 4px; font-size: ${compact ? "9px" : "10px"}; color: #475569; }
    .sig-line { border-bottom: 1px solid #94a3b8; height: ${compact ? "16px" : "24px"}; }
    .stamp-box {
      width: ${compact ? "86px" : "106px"}; height: ${compact ? "42px" : "52px"};
      border: 1px dashed #94a3b8; border-radius: 6px; display: flex; align-items: center; justify-content: center;
      text-align: center; font-size: 8.5px; font-weight: 700; color: #64748b; text-transform: uppercase; flex-shrink: 0;
    }
    .slip-footer {
      margin-top: ${compact ? "6px" : "10px"}; padding-top: 6px; border-top: 1px solid #e2e8f0;
      font-size: 9px; color: #64748b; text-align: center;
    }
    .cut-guide {
      display: flex; align-items: center; justify-content: center; margin: 7px 0;
      border-top: 1px dashed #94a3b8; height: 1px; position: relative;
    }
    .cut-guide span {
      background: ${previewMode ? "#e2e8f0" : "#ffffff"}; padding: 0 8px;
      font-size: 8.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.08em;
    }
  </style></head><body><div class="sheets-stage">${sorted.map(renderSingleSlip).join("")}</div></body></html>`;
}

export function buildFullPayrollPrintHtml({
  records = [],
  employees = [],
  school = {},
  year,
  titleLabel = "",
  setup,
  previewMode = false,
  formatMoney,
  formatDate,
  payrollStatusLabels = {},
  payrollDisplayStatus,
  payrollNet,
  payrollMonthIndex,
}) {
  const cfg = normalizePayrollPrintSetup(setup, school);
  const theme = resolveThemeColors(cfg.accentColor);
  const sorted = [...(records || [])].sort((a, b) => (
    payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
    || String(a.staffName || "").localeCompare(String(b.staffName || ""))
  ));

  let sumBasic = 0;
  let sumAllow = 0;
  let sumGross = 0;
  let sumContrib = 0;
  let sumLoanOther = 0;
  let sumDed = 0;
  let sumNet = 0;
  let sumPaidNet = 0;

  const bankSummaryMap = new Map();

  const rowsHtml = sorted.map((item, idx) => {
    const emp = employees.find((e) => e.id === item.employeeId) || {};
    const basic = Number(item.basicSalary || 0);
    const allow = Number(item.allowances || 0);
    const gross = basic + allow;
    const contribSum = Array.isArray(item.contributionItems)
      ? item.contributionItems.reduce((s, c) => s + Number(c.amount || 0), 0)
      : 0;
    const ded = Number(item.deductions || 0);
    const loanOther = Math.max(ded - contribSum, 0);
    const net = payrollNet(item);
    const st = item.generated === false ? "not_generated" : payrollDisplayStatus({ ...item, generated: true });
    const stLabel = st === "not_generated" ? "Draft" : (payrollStatusLabels[st] || st);
    const bankCode = (item.bankName || emp.bankName || "UNASSIGNED").toUpperCase();
    const bankStr = [item.bankName || emp.bankName, item.bankAccount || emp.bankAccount].filter(Boolean).join(" · ") || "-";
    const roleStr = [item.role || emp.role, item.department || emp.department].filter(Boolean).join(" / ") || "-";

    sumBasic += basic;
    sumAllow += allow;
    sumGross += gross;
    sumContrib += contribSum;
    sumLoanOther += loanOther;
    sumDed += ded;
    sumNet += net;
    if (st === "paid") sumPaidNet += net;

    if (!bankSummaryMap.has(bankCode)) {
      bankSummaryMap.set(bankCode, { bank: bankCode, count: 0, net: 0, paidNet: 0 });
    }
    const bankRow = bankSummaryMap.get(bankCode);
    bankRow.count += 1;
    bankRow.net += net;
    if (st === "paid") bankRow.paidNet += net;

    return `
      <tr>
        <td>${idx + 1}</td>
        ${cfg.registerColStaffId ? `<td class="mono">${escapeHtml(item.employeeNo || emp.staffId || "-")}</td>` : ""}
        <td>
          <strong>${escapeHtml(item.staffName || emp.fullName || "-")}</strong>
          ${cfg.registerColRoleDept && roleStr !== "-" ? `<br><small>${escapeHtml(roleStr)}</small>` : ""}
        </td>
        <td>${escapeHtml(item.month || "-")}</td>
        ${cfg.registerColBank ? `<td>${escapeHtml(bankStr)}</td>` : ""}
        <td class="num">${escapeHtml(formatMoney(basic))}</td>
        <td class="num">${escapeHtml(formatMoney(allow))}</td>
        <td class="num">${escapeHtml(formatMoney(gross))}</td>
        ${cfg.registerColSplitDeductions ? `<td class="num">${escapeHtml(formatMoney(contribSum))}</td><td class="num">${escapeHtml(formatMoney(loanOther))}</td>` : ""}
        <td class="num">${escapeHtml(formatMoney(ded))}</td>
        <td class="num"><strong>${escapeHtml(formatMoney(net))}</strong></td>
        ${cfg.registerColStatus ? `<td>${escapeHtml(stLabel)}${item.paidAt ? `<br><small>${escapeHtml(formatDate(item.paidAt))}</small>` : ""}</td>` : ""}
      </tr>
    `;
  }).join("");

  const labelColSpan = 2 + (cfg.registerColStaffId ? 1 : 0) + 1 + (cfg.registerColBank ? 1 : 0);
  const bankSummaryRows = [...bankSummaryMap.values()].sort((a, b) => b.net - a.net);
  const heading = titleLabel || `${cfg.registerTitle} · ${year}`;
  const headerSubline = applyPayrollTokens(cfg.headerDetailsText, school, year, "")
    || [school?.address, school?.phone, school?.email].filter(Boolean).join(" · ");
  const isPortrait = cfg.registerOrientation === "portrait";
  const fontStack = `"${cfg.fontFamily}", "Plus Jakarta Sans", Arial, sans-serif`;

  const signatories = [
    cfg.registerPreparedBy,
    cfg.registerCheckedBy,
    cfg.registerApprovedBy,
  ].filter((label) => String(label || "").trim());

  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(heading)}</title><style>
    @page { size: ${cfg.paperSize} ${cfg.registerOrientation}; margin: ${cfg.pageMarginMm}mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: ${previewMode ? "#e2e8f0" : "#ffffff"}; color: #0f172a; font-family: ${fontStack}; font-size: ${isPortrait ? "9.5px" : "10.5px"}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { ${previewMode ? "padding: 16px;" : ""} }
    h1, h2, h3, p { margin: 0; }
    .reg-page {
      position: relative;
      background: #ffffff;
      ${previewMode ? `max-width: ${isPortrait ? "794px" : "1122px"}; margin: 0 auto; padding: 18px 20px; border: 1px solid #cbd5e1; border-radius: 8px; box-shadow: 0 4px 18px rgba(15, 23, 42, 0.08);` : ""}
    }
    .reg-content { position: relative; z-index: 1; }
    .wm-text {
      position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%) rotate(-26deg);
      font-size: 64px; font-weight: 800; letter-spacing: 0.16em; color: ${theme.accent};
      pointer-events: none; z-index: 0; text-transform: uppercase; white-space: nowrap;
    }
    .wm-logo {
      position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
      width: 300px; height: 300px; object-fit: contain; pointer-events: none; z-index: 0;
    }
    .top-notice {
      font-size: 9px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
      color: ${theme.dark}; background: ${theme.soft}; border: 1px solid ${theme.border};
      padding: 3px 8px; border-radius: 4px; text-align: center; margin-bottom: 10px;
    }
    header {
      display: flex; justify-content: space-between; align-items: center; gap: 14px;
      border-bottom: 2px solid ${theme.accent}; padding-bottom: 9px; margin-bottom: 10px;
    }
    .brand-wrap { display: flex; align-items: center; gap: 10px; }
    .school-logo { width: 46px; height: 46px; object-fit: contain; border-radius: 6px; border: 1px solid #e2e8f0; padding: 2px; background: #fff; }
    .secondary-logo { width: 38px; height: 38px; object-fit: contain; }
    .brand h1 { font-size: 17px; font-weight: 800; }
    .brand p { color: #475569; font-size: 10.5px; margin-top: 2px; }
    .header-right { display: flex; align-items: center; gap: 10px; text-align: right; }
    .doc-title h2 { font-size: 15px; font-weight: 800; color: ${theme.accent}; }
    .doc-title .sub { font-size: 10px; color: #334155; margin-top: 2px; }
    .doc-title .meta { font-size: 9.5px; color: #64748b; margin-top: 2px; }
    .summary { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; margin-bottom: 10px; }
    .summary div { border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 6px; padding: 6px 8px; }
    .summary span { display: block; font-size: 8.5px; text-transform: uppercase; color: #64748b; font-weight: 700; letter-spacing: 0.04em; }
    .summary strong { display: block; font-size: 11.5px; color: #0f172a; margin-top: 2px; font-variant-numeric: tabular-nums; }
    table { width: 100%; border-collapse: collapse; }
    thead { display: table-header-group; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; }
    thead th { background: ${theme.soft}; color: ${theme.dark}; font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.03em; }
    tbody tr:nth-child(even) td { background: #fbfdff; }
    tfoot th { background: ${theme.soft}; color: ${theme.dark}; font-size: 10px; font-weight: 800; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    small { color: #64748b; font-size: 8.5px; }
    .mono { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 9.5px; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .bank-summary-wrap { margin-top: 12px; page-break-inside: avoid; break-inside: avoid; }
    .bank-summary-wrap h3 { font-size: 10.5px; font-weight: 800; color: ${theme.dark}; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 6px; }
    .bank-summary-table { max-width: 560px; }
    .sign-row {
      display: grid; grid-template-columns: repeat(${Math.max(signatories.length, 1)}, minmax(0, 1fr));
      gap: 24px; margin-top: 18px; font-size: 10px; color: #475569; page-break-inside: avoid; break-inside: avoid;
    }
    .sign-row .line { border-bottom: 1px solid #94a3b8; height: 22px; margin-bottom: 4px; }
    .reg-footer { margin-top: 12px; padding-top: 6px; border-top: 1px solid #e2e8f0; font-size: 9px; color: #64748b; text-align: center; }
  </style></head><body>
    <div class="reg-page">
      ${watermarkMarkup(cfg)}
      <div class="reg-content">
        ${cfg.headerNotice ? `<div class="top-notice">${escapeHtml(cfg.headerNotice)}</div>` : ""}
        <header>
          <div class="brand-wrap">
            ${cfg.showSchoolLogo && safeImageUrl(school?.logoURL) ? `<img class="school-logo" src="${escapeHtml(safeImageUrl(school.logoURL))}" alt="Logo" />` : ""}
            <div class="brand">
              <h1>${escapeHtml(school?.name || "School")}</h1>
              ${headerSubline ? `<p>${escapeHtml(headerSubline)}</p>` : ""}
            </div>
          </div>
          <div class="header-right">
            ${safeImageUrl(cfg.secondaryLogoDataUrl) ? `<img class="secondary-logo" src="${escapeHtml(safeImageUrl(cfg.secondaryLogoDataUrl))}" alt="Logo" />` : ""}
            <div class="doc-title">
              <h2>${escapeHtml(heading)}</h2>
              ${cfg.registerSubtitle ? `<p class="sub">${escapeHtml(cfg.registerSubtitle)}</p>` : ""}
              <p class="meta">Printed: ${escapeHtml(new Date().toLocaleDateString("en-GB"))} · Employees: ${sorted.length}</p>
            </div>
          </div>
        </header>

        ${cfg.registerShowSummary ? `
          <div class="summary">
            <div><span>Records</span><strong>${sorted.length}</strong></div>
            <div><span>Basic Total</span><strong>${escapeHtml(formatMoney(sumBasic))}</strong></div>
            <div><span>Allowances</span><strong>${escapeHtml(formatMoney(sumAllow))}</strong></div>
            <div><span>Gross Pay</span><strong>${escapeHtml(formatMoney(sumGross))}</strong></div>
            <div><span>Deductions</span><strong>${escapeHtml(formatMoney(sumDed))}</strong></div>
            <div><span>Net Pay (Paid: ${escapeHtml(formatMoney(sumPaidNet))})</span><strong>${escapeHtml(formatMoney(sumNet))}</strong></div>
          </div>
        ` : ""}

        <table>
          <thead>
            <tr>
              <th>#</th>
              ${cfg.registerColStaffId ? "<th>Staff ID</th>" : ""}
              <th>Employee${cfg.registerColRoleDept ? " &amp; Role" : ""}</th>
              <th>Month</th>
              ${cfg.registerColBank ? "<th>Bank &amp; Account</th>" : ""}
              <th class="num">Basic</th>
              <th class="num">Allowances</th>
              <th class="num">Gross Pay</th>
              ${cfg.registerColSplitDeductions ? '<th class="num">Contrib.</th><th class="num">Loans/Other</th>' : ""}
              <th class="num">Total Ded.</th>
              <th class="num">Net Pay</th>
              ${cfg.registerColStatus ? "<th>Status</th>" : ""}
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr>
              <th colspan="${labelColSpan}">GRAND TOTALS (${sorted.length} record(s))</th>
              <th class="num">${escapeHtml(formatMoney(sumBasic))}</th>
              <th class="num">${escapeHtml(formatMoney(sumAllow))}</th>
              <th class="num">${escapeHtml(formatMoney(sumGross))}</th>
              ${cfg.registerColSplitDeductions ? `<th class="num">${escapeHtml(formatMoney(sumContrib))}</th><th class="num">${escapeHtml(formatMoney(sumLoanOther))}</th>` : ""}
              <th class="num">${escapeHtml(formatMoney(sumDed))}</th>
              <th class="num">${escapeHtml(formatMoney(sumNet))}</th>
              ${cfg.registerColStatus ? `<th>Paid: ${escapeHtml(formatMoney(sumPaidNet))}</th>` : ""}
            </tr>
          </tfoot>
        </table>

        ${cfg.registerShowBankSummary && bankSummaryRows.length > 0 ? `
          <div class="bank-summary-wrap">
            <h3>Bank Disbursement Summary</h3>
            <table class="bank-summary-table">
              <thead><tr><th>Bank</th><th class="num">Staff Count</th><th class="num">Total Net</th><th class="num">Paid Net</th></tr></thead>
              <tbody>
                ${bankSummaryRows.map((b) => `<tr><td><strong>${escapeHtml(b.bank)}</strong></td><td class="num">${b.count}</td><td class="num">${escapeHtml(formatMoney(b.net))}</td><td class="num">${escapeHtml(formatMoney(b.paidNet))}</td></tr>`).join("")}
              </tbody>
            </table>
          </div>
        ` : ""}

        ${signatories.length > 0 ? `
          <div class="sign-row">
            ${signatories.map((label) => `<div><div class="line"></div><span>${escapeHtml(label)}</span></div>`).join("")}
          </div>
        ` : ""}

        ${cfg.registerFooterNote ? `<div class="reg-footer">${escapeHtml(cfg.registerFooterNote)}</div>` : ""}
      </div>
    </div>
  </body></html>`;
}
