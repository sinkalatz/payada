import ExcelJS from "exceljs";
import XLSX from "xlsx-js-style";
import {
  Timestamp,
  addDoc,
  collection,
  db,
  doc,
  getDocs,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from "./dbClient";

const TEMPLATE_VERSION = 1;

const MONTH_OPTIONS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function cleanStr(value) {
  return String(value ?? "").trim();
}

function normKey(value) {
  return cleanStr(value).toLowerCase().replace(/\s+/g, " ");
}

function normHeaderKey(value) {
  return cleanStr(value).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function capitalizeWords(value) {
  return cleanStr(value)
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function parseMoney(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const cleaned = cleanStr(value).replace(/[^0-9.-]/g, "");
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function parseBool(value, defaultVal = false) {
  if (typeof value === "boolean") return value;
  const key = normKey(value);
  if (!key) return defaultVal;
  if (["yes", "true", "1", "y", "mandatory", "required", "active"].includes(key)) return true;
  if (["no", "false", "0", "n", "optional", "inactive"].includes(key)) return false;
  return defaultVal;
}

function parseDateValue(value) {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const dt = new Date(Math.round((value - 25569) * 86400 * 1000));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const text = cleanStr(value);
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const dt = new Date(`${text}T12:00:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const dmyMatch = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(text);
  if (dmyMatch) {
    const [, dd, mm, yyyy] = dmyMatch;
    const dt = new Date(`${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}T12:00:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDateYmd(value) {
  if (!value) return "";
  if (typeof value === "object" && typeof value.toDate === "function") {
    const dt = value.toDate();
    return Number.isNaN(dt?.getTime?.()) ? "" : dt.toISOString().slice(0, 10);
  }
  if (typeof value === "object" && typeof value.seconds === "number") {
    const dt = new Date(value.seconds * 1000);
    return Number.isNaN(dt.getTime()) ? "" : dt.toISOString().slice(0, 10);
  }
  const dt = parseDateValue(value);
  return dt ? dt.toISOString().slice(0, 10) : "";
}

function digitsOnly(value, maxLen = 12) {
  return cleanStr(value).replace(/\D/g, "").slice(0, maxLen);
}

function formatTin(value) {
  const digits = digitsOnly(value, 9);
  if (digits.length === 9) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}`;
  }
  return cleanStr(value);
}

function normalizeMonthName(value) {
  const text = cleanStr(value);
  if (!text) return "";
  const lower = text.toLowerCase();
  const matched = MONTH_OPTIONS.find(
    (m) => m.toLowerCase() === lower || m.toLowerCase().startsWith(lower.slice(0, 3)),
  );
  if (matched) return matched;
  const num = Number(text);
  if (Number.isInteger(num) && num >= 1 && num <= 12) {
    return MONTH_OPTIONS[num - 1];
  }
  return capitalizeWords(text);
}

function buildHeaderLookup(headers) {
  const map = new Map();
  headers.forEach((header, idx) => {
    const key = normHeaderKey(header);
    if (key && !map.has(key)) map.set(key, idx);
  });
  return map;
}

function cellByAliases(row, headerMap, aliases) {
  for (const alias of aliases) {
    const idx = headerMap.get(normHeaderKey(alias));
    if (idx !== undefined) {
      const val = row[idx];
      if (val !== undefined && val !== null && cleanStr(val) !== "") {
        return val;
      }
    }
  }
  return "";
}

function styleWorksheetHeader(sheet, columns) {
  sheet.columns = columns.map((col) => ({
    header: col.header,
    key: col.key,
    width: col.width || Math.max(String(col.header).length + 5, 16),
  }));
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const headerRow = sheet.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: "FF93C5FD" } },
      bottom: { style: "thin", color: { argb: "FF1E40AF" } },
      left: { style: "thin", color: { argb: "FF3B82F6" } },
      right: { style: "thin", color: { argb: "FF3B82F6" } },
    };
  });
  columns.forEach((col, index) => {
    if (col.numFmt) {
      sheet.getColumn(index + 1).numFmt = col.numFmt;
    }
  });
}

function safeExcelCellValue(val) {
  if (typeof val !== "string") return val;
  const trimmedStart = val.replace(/^[\u0000-\u0020]+/, "");
  if (/^[=+\-@\t\r]/.test(trimmedStart)) {
    return `'${val}`;
  }
  return val;
}

function addStyledRows(sheet, rows, columns) {
  rows.forEach((rowObj) => {
    const safeRow = {};
    for (const [key, val] of Object.entries(rowObj || {})) {
      safeRow[key] = safeExcelCellValue(val);
    }
    const row = sheet.addRow(safeRow);
    row.eachCell((cell, colNumber) => {
      const colDef = columns[colNumber - 1];
      cell.alignment = {
        vertical: "middle",
        horizontal: colDef?.align || (colDef?.numFmt ? "right" : "left"),
      };
      cell.border = {
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
      };
    });
  });
}

function triggerExcelDownload(buffer, filename) {
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadSchoolYearExcelTemplate({
  school,
  year,
  mode = "blank",
  includeFees = true,
  includePayroll = true,
}) {
  const targetSchoolId = cleanStr(school?.id);
  if (!targetSchoolId) throw new Error("Select a target school first.");
  const targetYear = Number(year);
  if (!Number.isFinite(targetYear) || targetYear < 2000 || targetYear > 2100) {
    throw new Error("Enter a valid academic year.");
  }
  if (!includeFees && !includePayroll) {
    throw new Error("Select at least one scope (School Fees or Payroll).");
  }

  const schoolName = cleanStr(school?.name) || targetSchoolId;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = schoolName;
  workbook.created = new Date();

  let existingData = {
    classes: [],
    feeNames: [],
    bankAccounts: [],
    feeTypes: [],
    students: [],
    payments: [],
    payrollEmployees: [],
    payrollSettings: [],
    payrollLoans: [],
    payrolls: [],
  };

  if (mode === "existing") {
    const emptySnap = { docs: [] };
    const [
      classesSnap,
      feeNamesSnap,
      bankAccountsSnap,
      feeTypesSnap,
      studentsSnap,
      paymentsSnap,
      employeesSnap,
      payrollSettingsSnap,
      payrollLoansSnap,
      payrollsSnap,
    ] = await Promise.all([
      includeFees ? getDocs(query(collection(db, "classes"), where("schoolId", "==", targetSchoolId), where("year", "==", targetYear))) : Promise.resolve(emptySnap),
      includeFees ? getDocs(query(collection(db, "feeNames"), where("schoolId", "==", targetSchoolId), where("year", "==", targetYear))) : Promise.resolve(emptySnap),
      includeFees ? getDocs(query(collection(db, "bankAccounts"), where("schoolId", "==", targetSchoolId))) : Promise.resolve(emptySnap),
      includeFees ? getDocs(query(collection(db, "feeTypes"), where("schoolId", "==", targetSchoolId), where("year", "==", targetYear))) : Promise.resolve(emptySnap),
      includeFees ? getDocs(query(collection(db, "students"), where("schoolId", "==", targetSchoolId), where("year", "==", targetYear))) : Promise.resolve(emptySnap),
      includeFees ? getDocs(query(collection(db, "payments"), where("schoolId", "==", targetSchoolId), where("year", "==", targetYear))) : Promise.resolve(emptySnap),
      includePayroll ? getDocs(query(collection(db, "payrollEmployees"), where("schoolId", "==", targetSchoolId))) : Promise.resolve(emptySnap),
      includePayroll ? getDocs(query(collection(db, "payrollSettings"), where("schoolId", "==", targetSchoolId), where("year", "==", targetYear))) : Promise.resolve(emptySnap),
      includePayroll ? getDocs(query(collection(db, "payrollLoans"), where("schoolId", "==", targetSchoolId), where("year", "==", targetYear))) : Promise.resolve(emptySnap),
      includePayroll ? getDocs(query(collection(db, "payrolls"), where("schoolId", "==", targetSchoolId), where("year", "==", targetYear))) : Promise.resolve(emptySnap),
    ]);
    const readDocs = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    existingData = {
      classes: readDocs(classesSnap),
      feeNames: readDocs(feeNamesSnap),
      bankAccounts: readDocs(bankAccountsSnap).filter((item) => !item.year || Number(item.year) === targetYear),
      feeTypes: readDocs(feeTypesSnap),
      students: readDocs(studentsSnap),
      payments: readDocs(paymentsSnap),
      payrollEmployees: readDocs(employeesSnap),
      payrollSettings: readDocs(payrollSettingsSnap).filter((item) => item.itemType !== "print_layout"),
      payrollLoans: readDocs(payrollLoansSnap),
      payrolls: readDocs(payrollsSnap),
    };
  }

  // Sheet 1: Instructions
  const infoSheet = workbook.addWorksheet("Instructions");
  infoSheet.columns = [
    { header: "Field", key: "field", width: 28 },
    { header: "Value / Migration Guidelines", key: "value", width: 88 },
  ];
  const infoHeader = infoSheet.getRow(1);
  infoHeader.height = 24;
  infoHeader.eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
  });
  const instructionRows = [
    { field: "Target School", value: `${schoolName} (${targetSchoolId})` },
    { field: "Target Academic Year", value: String(targetYear) },
    { field: "Template Mode", value: mode === "existing" ? "Existing School & Year Data Export (Editable & Re-importable)" : "Blank Migration Template (Includes 1 Sample Row Per Sheet)" },
    { field: "Included Scope", value: [includeFees ? "School Fees" : "", includePayroll ? "Payroll" : ""].filter(Boolean).join(" + ") },
    { field: "Generated At", value: new Date().toLocaleString() },
    { field: "Rule 1 - Sheet Names", value: "Keep the exact worksheet tab names (Classes, Fee_Structure, Students, Payments, Payroll_Employees, Payroll_Setup_Banks, Payroll_Loans, Payroll_Runs)." },
    { field: "Rule 2 - Replace Samples", value: mode === "blank" ? "Sample rows are provided as examples only. Replace or delete the sample rows before uploading real school data." : "Modify existing rows or append new rows while keeping headers intact." },
    { field: "Rule 3 - Blank Sheets", value: "Leave any worksheet empty (header row only) if you do not want to import records for that section." },
    { field: "Rule 4 - Automatic Linking", value: "Classes, Fee Names, Fee Structures, Students, and Employees are automatically linked by name/ID and stamped with your selected School ID & Academic Year on upload." },
    { field: "Rule 5 - Date Format", value: "Enter dates using YYYY-MM-DD (for example: 2026-02-15)." },
  ];
  instructionRows.forEach((item) => infoSheet.addRow(item));

  if (includeFees) {
    // Classes Sheet
    const classCols = [
      { header: "Class Name", key: "name", width: 24 },
      { header: "Class Code", key: "classCode", width: 16 },
      { header: "Order Index", key: "classIndex", width: 14, numFmt: "0" },
    ];
    const classSheet = workbook.addWorksheet("Classes");
    styleWorksheetHeader(classSheet, classCols);
    const classRows =
      mode === "existing"
        ? [...existingData.classes]
            .sort((a, b) => Number(a.classIndex ?? 999) - Number(b.classIndex ?? 999))
            .map((c) => ({
              name: c.name || "",
              classCode: c.classCode || "",
              classIndex: Number(c.classIndex ?? 0),
            }))
        : [{ name: "Form I", classCode: "class0", classIndex: 0 }];
    addStyledRows(classSheet, classRows, classCols);

    // Fee_Structure Sheet
    const feeCols = [
      { header: "Fee Name", key: "feeName", width: 24 },
      { header: "Class Name", key: "className", width: 20 },
      { header: "Amount", key: "amount", width: 16, numFmt: "#,##0" },
      { header: "Payment Periods", key: "periods", width: 28 },
      { header: "Assign Routes (Yes/No)", key: "assignRoutes", width: 22 },
      { header: "Bank Name", key: "bankName", width: 18 },
      { header: "Account Name", key: "accountName", width: 26 },
      { header: "Account Number", key: "accountNo", width: 22 },
    ];
    const feeSheet = workbook.addWorksheet("Fee_Structure");
    styleWorksheetHeader(feeSheet, feeCols);
    const classById = new Map(existingData.classes.map((c) => [c.id, c]));
    const feeNameById = new Map(existingData.feeNames.map((f) => [f.id, f]));
    const bankById = new Map(existingData.bankAccounts.map((b) => [b.id, b]));
    const bankByFeeNameId = new Map();
    existingData.bankAccounts.forEach((b) => {
      if (b.feeNameId && !bankByFeeNameId.has(b.feeNameId)) bankByFeeNameId.set(b.feeNameId, b);
    });
    const feeRows =
      mode === "existing"
        ? existingData.feeTypes.map((ft) => {
            const cls = classById.get(ft.classId);
            const fn = feeNameById.get(ft.feeNameId);
            const bank = (ft.bankAccountId && bankById.get(ft.bankAccountId)) || bankByFeeNameId.get(ft.feeNameId);
            const periodsText = Array.isArray(fn?.paymentPeriods) && fn.paymentPeriods.length
              ? fn.paymentPeriods.map((p) => `${p.name || "Term"}:${Number(p.amount || 0)}`).join("; ")
              : "";
            return {
              feeName: fn?.name || ft.name || "",
              className: ft.className || cls?.name || "",
              amount: Number(ft.amount || fn?.amount || 0),
              periods: periodsText,
              assignRoutes: ft.assignRoutes || fn?.assignRoutes ? "Yes" : "No",
              bankName: ft.bankName || bank?.bankName || "",
              accountName: ft.bankAccountName || bank?.accountName || "",
              accountNo: ft.bankAccountNo || bank?.accountNo || "",
            };
          })
        : [
            {
              feeName: "Tuition Fee",
              className: "Form I",
              amount: 600000,
              periods: "Term 1:300000; Term 2:300000",
              assignRoutes: "No",
              bankName: "CRDB",
              accountName: `${schoolName} Tuition`,
              accountNo: "0150000000000",
            },
          ];
    addStyledRows(feeSheet, feeRows, feeCols);

    // Students Sheet
    const studentCols = [
      { header: "Full Name", key: "fullName", width: 28 },
      { header: "Sex", key: "sex", width: 12 },
      { header: "Admission No", key: "admissionNumber", width: 18 },
      { header: "Class Name", key: "className", width: 18 },
      { header: "Stream", key: "stream", width: 12 },
      { header: "Route Name", key: "routeName", width: 20 },
      { header: "Guardian Name", key: "guardianName", width: 24 },
      { header: "Phone", key: "phone", width: 18 },
      { header: "Status", key: "status", width: 14 },
    ];
    const studentSheet = workbook.addWorksheet("Students");
    styleWorksheetHeader(studentSheet, studentCols);
    const studentRows =
      mode === "existing"
        ? existingData.students.map((st) => ({
            fullName: st.fullName || "",
            sex: st.sex || "",
            admissionNumber: st.admissionNumber || "",
            className: classById.get(st.classId)?.name || st.className || "",
            stream: st.stream || "A",
            routeName: st.routeName || "",
            guardianName: st.guardianName || "",
            phone: st.phone || "",
            status: st.status === "inactive" ? "inactive" : "active",
          }))
        : [
            {
              fullName: "Amina Juma",
              sex: "Female",
              admissionNumber: "ADM-001",
              className: "Form I",
              stream: "A",
              routeName: "",
              guardianName: "Juma Hassan",
              phone: "0712000000",
              status: "active",
            },
          ];
    addStyledRows(studentSheet, studentRows, studentCols);

    // Payments Sheet
    const paymentCols = [
      { header: "Admission No", key: "admissionNumber", width: 18 },
      { header: "Student Name", key: "studentName", width: 26 },
      { header: "Class Name", key: "className", width: 18 },
      { header: "Fee Name", key: "feeTypeName", width: 22 },
      { header: "Amount", key: "amount", width: 16, numFmt: "#,##0" },
      { header: "Payment Date", key: "paidDate", width: 16 },
      { header: "Method", key: "method", width: 14 },
      { header: "Receipt No", key: "receiptNo", width: 18 },
      { header: "Stream", key: "stream", width: 12 },
      { header: "Notes", key: "notes", width: 26 },
    ];
    const paymentSheet = workbook.addWorksheet("Payments");
    styleWorksheetHeader(paymentSheet, paymentCols);
    const studentById = new Map(existingData.students.map((s) => [s.id, s]));
    const feeTypeById = new Map(existingData.feeTypes.map((f) => [f.id, f]));
    const paymentRows =
      mode === "existing"
        ? existingData.payments.map((p) => {
            const st = studentById.get(p.studentId);
            const ft = feeTypeById.get(p.feeTypeId);
            return {
              admissionNumber: st?.admissionNumber || "",
              studentName: p.studentName || st?.fullName || "",
              className: classById.get(st?.classId)?.name || ft?.className || "",
              feeTypeName: p.feeTypeName || ft?.name || "",
              amount: Number(p.amount || 0),
              paidDate: formatDateYmd(p.paidAt || p.createdAt),
              method: p.method || "Bank",
              receiptNo: p.receiptNo || "",
              stream: p.stream || st?.stream || "A",
              notes: p.notes || "",
            };
          })
        : [
            {
              admissionNumber: "ADM-001",
              studentName: "Amina Juma",
              className: "Form I",
              feeTypeName: "Tuition Fee",
              amount: 300000,
              paidDate: `${targetYear}-01-15`,
              method: "Bank",
              receiptNo: "RCP-1001",
              stream: "A",
              notes: "First term payment",
            },
          ];
    addStyledRows(paymentSheet, paymentRows, paymentCols);
  }

  if (includePayroll) {
    // Payroll_Employees Sheet
    const empCols = [
      { header: "Staff ID", key: "staffId", width: 16 },
      { header: "First Name", key: "firstName", width: 18 },
      { header: "Middle Name", key: "secondName", width: 18 },
      { header: "Last Name", key: "lastName", width: 18 },
      { header: "Sex", key: "sex", width: 12 },
      { header: "Role", key: "role", width: 20 },
      { header: "Department", key: "department", width: 20 },
      { header: "Employment Type", key: "employmentType", width: 18 },
      { header: "Hire Date", key: "hireDate", width: 15 },
      { header: "Date of Birth", key: "birthDate", width: 15 },
      { header: "Employment End Date", key: "employmentEndDate", width: 18 },
      { header: "Phone", key: "phone", width: 18 },
      { header: "TIN", key: "tin", width: 16 },
      { header: "Bank Acronym", key: "bankName", width: 15 },
      { header: "Bank Full Name", key: "bankFullName", width: 24 },
      { header: "Bank Account No", key: "bankAccount", width: 20 },
      { header: "Basic Salary", key: "basicSalary", width: 16, numFmt: "#,##0" },
      { header: "Status", key: "status", width: 13 },
    ];
    const empSheet = workbook.addWorksheet("Payroll_Employees");
    styleWorksheetHeader(empSheet, empCols);
    const empRows =
      mode === "existing"
        ? existingData.payrollEmployees.map((emp) => {
            const parts = cleanStr(emp.fullName).split(/\s+/);
            return {
              staffId: emp.staffId || emp.employeeNo || "",
              firstName: emp.firstName || parts[0] || "",
              secondName: emp.secondName || (parts.length > 2 ? parts.slice(1, -1).join(" ") : ""),
              lastName: emp.lastName || (parts.length > 1 ? parts[parts.length - 1] : ""),
              sex: emp.sex || "",
              role: emp.role || "",
              department: emp.department || "",
              employmentType: emp.employmentType || "Permanent",
              hireDate: formatDateYmd(emp.hiredAt),
              birthDate: formatDateYmd(emp.birthAt),
              employmentEndDate: formatDateYmd(emp.employmentEndAt),
              phone: emp.phone || "",
              tin: emp.tin || "",
              bankName: emp.bankName || "",
              bankFullName: emp.bankFullName || "",
              bankAccount: emp.bankAccount || "",
              basicSalary: Number(emp.basicSalary || 0),
              status: emp.status === "inactive" ? "inactive" : "active",
            };
          })
        : [
            {
              staffId: "EMP-001",
              firstName: "John",
              secondName: "Peter",
              lastName: "Mwamba",
              sex: "Male",
              role: "Senior Teacher",
              department: "Academics",
              employmentType: "Permanent",
              hireDate: `${targetYear}-01-05`,
              birthDate: "1990-06-15",
              employmentEndDate: "",
              phone: "0754000001",
              tin: "100-200-300",
              bankName: "CRDB",
              bankFullName: "CRDB Bank Plc",
              bankAccount: "0152000000001",
              basicSalary: 950000,
              status: "active",
            },
          ];
    addStyledRows(empSheet, empRows, empCols);

    // Payroll_Setup_Banks Sheet
    const setupCols = [
      { header: "Item Type", key: "itemType", width: 18 },
      { header: "Name", key: "name", width: 26 },
      { header: "Acronym", key: "acronym", width: 14 },
      { header: "Calculation", key: "calculation", width: 14 },
      { header: "Percent Base", key: "calcBase", width: 15 },
      { header: "Amount / Rate", key: "amount", width: 16, numFmt: "#,##0.##" },
      { header: "Contribution Kind", key: "contributionKind", width: 18 },
      { header: "Auto Apply (Yes/No)", key: "required", width: 18 },
    ];
    const setupSheet = workbook.addWorksheet("Payroll_Setup_Banks");
    styleWorksheetHeader(setupSheet, setupCols);
    const setupRows =
      mode === "existing"
        ? existingData.payrollSettings.map((item) => ({
            itemType: item.itemType || "allowance",
            name: item.name || item.bankFullName || "",
            acronym: item.acronym || item.bankCode || "",
            calculation: item.calculation || "fixed",
            calcBase: item.calcBase || "basic",
            amount: Number(item.amount || 0),
            contributionKind: item.contributionKind || (item.itemType === "contribution" ? "mandatory" : ""),
            required: item.required ? "Yes" : "No",
          }))
        : [
            {
              itemType: "bank",
              name: "CRDB Bank Plc",
              acronym: "CRDB",
              calculation: "fixed",
              calcBase: "basic",
              amount: 0,
              contributionKind: "",
              required: "No",
            },
            {
              itemType: "allowance",
              name: "Housing Allowance",
              acronym: "",
              calculation: "fixed",
              calcBase: "basic",
              amount: 150000,
              contributionKind: "",
              required: "Yes",
            },
            {
              itemType: "contribution",
              name: "National Social Security Fund",
              acronym: "NSSF",
              calculation: "percent",
              calcBase: "gross",
              amount: 10,
              contributionKind: "mandatory",
              required: "Yes",
            },
          ];
    addStyledRows(setupSheet, setupRows, setupCols);

    // Payroll_Loans Sheet
    const loanCols = [
      { header: "Staff ID", key: "staffId", width: 16 },
      { header: "Employee Name", key: "employeeName", width: 26 },
      { header: "Lender", key: "lender", width: 22 },
      { header: "Principal Amount", key: "principal", width: 18, numFmt: "#,##0" },
      { header: "Monthly Deduction", key: "monthlyDeduction", width: 18, numFmt: "#,##0" },
      { header: "Paid Amount", key: "paidAmount", width: 16, numFmt: "#,##0" },
      { header: "Start Date", key: "startDate", width: 15 },
      { header: "Status", key: "status", width: 14 },
      { header: "Notes", key: "notes", width: 26 },
    ];
    const loanSheet = workbook.addWorksheet("Payroll_Loans");
    styleWorksheetHeader(loanSheet, loanCols);
    const empById = new Map(existingData.payrollEmployees.map((e) => [e.id, e]));
    const loanRows =
      mode === "existing"
        ? existingData.payrollLoans.map((loan) => {
            const emp = empById.get(loan.employeeId);
            return {
              staffId: emp?.staffId || emp?.employeeNo || "",
              employeeName: loan.employeeName || emp?.fullName || "",
              lender: loan.lender || "",
              principal: Number(loan.principal || 0),
              monthlyDeduction: Number(loan.monthlyDeduction || 0),
              paidAmount: Number(loan.paidAmount || 0),
              startDate: formatDateYmd(loan.startAt),
              status: loan.status || "active",
              notes: loan.notes || "",
            };
          })
        : [
            {
              staffId: "EMP-001",
              employeeName: "John Peter Mwamba",
              lender: "School Staff SACCO",
              principal: 500000,
              monthlyDeduction: 100000,
              paidAmount: 100000,
              startDate: `${targetYear}-01-01`,
              status: "active",
              notes: "Staff advance",
            },
          ];
    addStyledRows(loanSheet, loanRows, loanCols);

    // Payroll_Runs Sheet
    const payrollCols = [
      { header: "Staff ID", key: "employeeNo", width: 16 },
      { header: "Employee Name", key: "staffName", width: 26 },
      { header: "Month", key: "month", width: 14 },
      { header: "Basic Salary", key: "basicSalary", width: 16, numFmt: "#,##0" },
      { header: "Allowances", key: "allowances", width: 15, numFmt: "#,##0" },
      { header: "Deductions", key: "deductions", width: 15, numFmt: "#,##0" },
      { header: "Net Pay", key: "netPay", width: 16, numFmt: "#,##0" },
      { header: "Status", key: "status", width: 13 },
      { header: "Paid Date", key: "paidDate", width: 15 },
      { header: "Notes", key: "notes", width: 26 },
    ];
    const payrollSheet = workbook.addWorksheet("Payroll_Runs");
    styleWorksheetHeader(payrollSheet, payrollCols);
    const payrollRows =
      mode === "existing"
        ? existingData.payrolls.map((pr) => {
            const emp = empById.get(pr.employeeId);
            return {
              employeeNo: pr.employeeNo || emp?.staffId || emp?.employeeNo || "",
              staffName: pr.staffName || emp?.fullName || "",
              month: pr.month || "",
              basicSalary: Number(pr.basicSalary || 0),
              allowances: Number(pr.allowances || 0),
              deductions: Number(pr.deductions || 0),
              netPay: Number(pr.netPay ?? Number(pr.basicSalary || 0) + Number(pr.allowances || 0) - Number(pr.deductions || 0)),
              status: pr.status || "paid",
              paidDate: formatDateYmd(pr.paidAt || pr.paidDate),
              notes: pr.notes || "",
            };
          })
        : [
            {
              employeeNo: "EMP-001",
              staffName: "John Peter Mwamba",
              month: "January",
              basicSalary: 950000,
              allowances: 150000,
              deductions: 110000,
              netPay: 990000,
              status: "paid",
              paidDate: `${targetYear}-01-30`,
              notes: "January salary",
            },
          ];
    addStyledRows(payrollSheet, payrollRows, payrollCols);
  }

  // Hidden Metadata Sheet
  const metaSheet = workbook.addWorksheet("_Migration_Meta", { state: "hidden" });
  metaSheet.addRow(["key", "value"]);
  metaSheet.addRow(["schoolId", targetSchoolId]);
  metaSheet.addRow(["schoolName", schoolName]);
  metaSheet.addRow(["year", String(targetYear)]);
  metaSheet.addRow(["mode", mode]);
  metaSheet.addRow(["templateVersion", String(TEMPLATE_VERSION)]);
  metaSheet.addRow(["exportedAt", new Date().toISOString()]);

  const buffer = await workbook.xlsx.writeBuffer();
  const safeSlug = schoolName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || targetSchoolId;
  const suffix = mode === "existing" ? "data" : "template";
  const filename = `${safeSlug}-${targetYear}-migration-${suffix}.xlsx`;
  triggerExcelDownload(buffer, filename);
  return { filename, schoolName, year: targetYear };
}

const SHEET_ALIASES = {
  classes: ["classes", "class"],
  feeStructure: ["fee_structure", "feestructure", "fees", "feetypes", "fee_types"],
  students: ["students", "student"],
  payments: ["payments", "payment", "feepayments", "fee_payments"],
  payrollEmployees: ["payroll_employees", "payrollemployees", "employees", "staff"],
  payrollSetup: ["payroll_setup_banks", "payrollsetupbanks", "payroll_setup", "payrollsetup", "payroll_settings", "banks"],
  payrollLoans: ["payroll_loans", "payrollloans", "loans"],
  payrollRuns: ["payroll_runs", "payrollruns", "payrolls", "payroll"],
};

function findMatchingSheetName(sheetNames, aliases) {
  const normalizedMap = new Map(sheetNames.map((n) => [normHeaderKey(n), n]));
  for (const alias of aliases) {
    const matched = normalizedMap.get(normHeaderKey(alias));
    if (matched) return matched;
  }
  return "";
}

function sheetToAoa(workbook, sheetName) {
  if (!sheetName || !workbook.Sheets[sheetName]) return [];
  const raw = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "" });
  return raw.filter((row) => Array.isArray(row) && row.some((cell) => cleanStr(cell) !== ""));
}

export async function inspectSchoolYearExcelMigration(file, { targetSchoolId, targetYear }) {
  if (!file) throw new Error("Choose an Excel (.xlsx or .xls) file first.");
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("Excel migration workbook exceeds the 15MB size limit.");
  }
  const ext = cleanStr(file.name).split(".").pop().toLowerCase();
  if (!["xlsx", "xls"].includes(ext)) {
    throw new Error("Please upload a valid .xlsx or .xls Excel migration workbook.");
  }
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
  if (!Array.isArray(workbook.SheetNames) || workbook.SheetNames.length === 0) {
    throw new Error("The uploaded Excel workbook contains no worksheets.");
  }

  // Read optional hidden metadata
  const meta = {};
  const metaSheetName = findMatchingSheetName(workbook.SheetNames, ["_Migration_Meta", "Migration_Meta"]);
  if (metaSheetName) {
    const metaRows = sheetToAoa(workbook, metaSheetName);
    metaRows.slice(1).forEach((r) => {
      const k = cleanStr(r[0]);
      if (k) meta[k] = cleanStr(r[1]);
    });
  }

  const parsedSheets = {
    classes: [],
    feeStructure: [],
    students: [],
    payments: [],
    payrollEmployees: [],
    payrollSetup: [],
    payrollLoans: [],
    payrollRuns: [],
  };
  const warnings = [];
  let totalSkippedRows = 0;

  if (meta.schoolId && targetSchoolId && meta.schoolId !== targetSchoolId) {
    warnings.push(
      `This workbook was downloaded for "${meta.schoolName || meta.schoolId}", and will be imported into your selected school (${targetSchoolId}).`,
    );
  }
  if (meta.year && targetYear && Number(meta.year) !== Number(targetYear)) {
    warnings.push(
      `This workbook was prepared for academic year ${meta.year}, and will be stamped with selected year ${targetYear}.`,
    );
  }

  // 1. Classes
  const classesSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.classes);
  if (classesSheet) {
    const rows = sheetToAoa(workbook, classesSheet);
    if (rows.length > 1) {
      const hm = buildHeaderLookup(rows[0]);
      rows.slice(1).forEach((row) => {
        const name = cleanStr(cellByAliases(row, hm, ["Class Name", "Name", "Class"]));
        if (!name) {
          totalSkippedRows += 1;
          return;
        }
        const classCode = cleanStr(cellByAliases(row, hm, ["Class Code", "Code"]));
        const rawIdx = cellByAliases(row, hm, ["Order Index", "Class Index", "Order"]);
        const classIndex = rawIdx !== "" ? Number(rawIdx) : null;
        parsedSheets.classes.push({
          name,
          classCode,
          classIndex: Number.isFinite(classIndex) ? classIndex : null,
        });
      });
    }
  }

  // 2. Fee_Structure
  const feeSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.feeStructure);
  if (feeSheet) {
    const rows = sheetToAoa(workbook, feeSheet);
    if (rows.length > 1) {
      const hm = buildHeaderLookup(rows[0]);
      let invalidFeeRows = 0;
      rows.slice(1).forEach((row) => {
        const feeName = cleanStr(cellByAliases(row, hm, ["Fee Name", "Fee", "Name"]));
        const className = cleanStr(cellByAliases(row, hm, ["Class Name", "Class"]));
        const amount = parseMoney(cellByAliases(row, hm, ["Amount", "Fee Amount"]));
        if (!feeName || !className) {
          invalidFeeRows += 1;
          totalSkippedRows += 1;
          return;
        }
        parsedSheets.feeStructure.push({
          feeName,
          className,
          amount,
          periodsText: cleanStr(cellByAliases(row, hm, ["Payment Periods", "Periods", "Terms"])),
          assignRoutes: parseBool(cellByAliases(row, hm, ["Assign Routes (Yes/No)", "Assign Routes", "Routes"]), false),
          bankName: cleanStr(cellByAliases(row, hm, ["Bank Name", "Bank"])).toUpperCase(),
          accountName: cleanStr(cellByAliases(row, hm, ["Account Name", "Bank Account Name"])),
          accountNo: cleanStr(cellByAliases(row, hm, ["Account Number", "Account No", "Bank Account No"])),
        });
      });
      if (invalidFeeRows > 0) {
        warnings.push(`Fee_Structure: ${invalidFeeRows} row(s) missing Fee Name or Class Name will be skipped.`);
      }
    }
  }

  // 3. Students
  const studentSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.students);
  if (studentSheet) {
    const rows = sheetToAoa(workbook, studentSheet);
    if (rows.length > 1) {
      const hm = buildHeaderLookup(rows[0]);
      let invalidStudentRows = 0;
      rows.slice(1).forEach((row) => {
        const fullName = cleanStr(cellByAliases(row, hm, ["Full Name", "Student Name", "Name", "Student"]));
        const className = cleanStr(cellByAliases(row, hm, ["Class Name", "Class"])) || "Unassigned";
        if (!fullName) {
          invalidStudentRows += 1;
          totalSkippedRows += 1;
          return;
        }
        parsedSheets.students.push({
          fullName: capitalizeWords(fullName),
          sex: capitalizeWords(cellByAliases(row, hm, ["Sex", "Gender"])),
          admissionNumber: cleanStr(cellByAliases(row, hm, ["Admission No", "Prem", "ID", "Admission Number"])),
          className,
          stream: cleanStr(cellByAliases(row, hm, ["Stream"]) || "A").toUpperCase(),
          routeName: capitalizeWords(cellByAliases(row, hm, ["Route Name", "Route"])),
          guardianName: capitalizeWords(cellByAliases(row, hm, ["Guardian Name", "Guardian"])),
          phone: cleanStr(cellByAliases(row, hm, ["Phone", "Contact"])),
          status: normKey(cellByAliases(row, hm, ["Status"])) === "inactive" ? "inactive" : "active",
        });
      });
      if (invalidStudentRows > 0) {
        warnings.push(`Students: ${invalidStudentRows} row(s) missing Full Name will be skipped.`);
      }
    }
  }

  // 4. Payments
  const paymentSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.payments);
  if (paymentSheet) {
    const rows = sheetToAoa(workbook, paymentSheet);
    if (rows.length > 1) {
      const hm = buildHeaderLookup(rows[0]);
      let invalidPayRows = 0;
      rows.slice(1).forEach((row) => {
        const admissionNumber = cleanStr(cellByAliases(row, hm, ["Admission No", "Prem", "Student ID"]));
        const studentName = capitalizeWords(cellByAliases(row, hm, ["Student Name", "Full Name", "Student"]));
        const feeTypeName = cleanStr(cellByAliases(row, hm, ["Fee Name", "Fee Type", "Fee"]));
        const amount = parseMoney(cellByAliases(row, hm, ["Amount", "Paid Amount"]));
        if ((!admissionNumber && !studentName) || !feeTypeName || amount <= 0) {
          invalidPayRows += 1;
          totalSkippedRows += 1;
          return;
        }
        const paidDateObj = parseDateValue(cellByAliases(row, hm, ["Payment Date", "Paid Date", "Date"]));
        parsedSheets.payments.push({
          admissionNumber,
          studentName,
          className: cleanStr(cellByAliases(row, hm, ["Class Name", "Class"])),
          feeTypeName,
          amount,
          paidDate: paidDateObj ? paidDateObj.toISOString().slice(0, 10) : `${targetYear}-01-15`,
          method: cleanStr(cellByAliases(row, hm, ["Method", "Payment Method"])) || "Bank",
          receiptNo: cleanStr(cellByAliases(row, hm, ["Receipt No", "Receipt", "Reference"])),
          stream: cleanStr(cellByAliases(row, hm, ["Stream"])).toUpperCase(),
          notes: cleanStr(cellByAliases(row, hm, ["Notes", "Note"])),
        });
      });
      if (invalidPayRows > 0) {
        warnings.push(`Payments: ${invalidPayRows} row(s) missing Student, Fee Name, or valid Amount (> 0) will be skipped.`);
      }
    }
  }

  // 5. Payroll_Employees
  const empSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.payrollEmployees);
  if (empSheet) {
    const rows = sheetToAoa(workbook, empSheet);
    if (rows.length > 1) {
      const hm = buildHeaderLookup(rows[0]);
      let invalidEmpRows = 0;
      rows.slice(1).forEach((row) => {
        const firstName = capitalizeWords(cellByAliases(row, hm, ["First Name", "FirstName"]));
        const secondName = capitalizeWords(cellByAliases(row, hm, ["Middle Name", "Second Name", "MiddleName"]));
        const lastName = capitalizeWords(cellByAliases(row, hm, ["Last Name", "LastName", "Surname"]));
        const rawFullName = capitalizeWords(cellByAliases(row, hm, ["Full Name", "Employee Name", "Name"]));
        const fullName = [firstName, secondName, lastName].filter(Boolean).join(" ") || rawFullName;
        if (!fullName) {
          invalidEmpRows += 1;
          totalSkippedRows += 1;
          return;
        }
        const nameParts = fullName.split(/\s+/);
        const resolvedFirst = firstName || nameParts[0] || "";
        const resolvedLast = lastName || (nameParts.length > 1 ? nameParts[nameParts.length - 1] : "");
        const resolvedSecond = secondName || (nameParts.length > 2 ? nameParts.slice(1, -1).join(" ") : "");
        parsedSheets.payrollEmployees.push({
          staffId: cleanStr(cellByAliases(row, hm, ["Staff ID", "Employee No", "Employee ID"])).toUpperCase(),
          firstName: resolvedFirst,
          secondName: resolvedSecond,
          lastName: resolvedLast,
          fullName,
          sex: capitalizeWords(cellByAliases(row, hm, ["Sex", "Gender"])),
          role: capitalizeWords(cellByAliases(row, hm, ["Role", "Position", "Job Title"])),
          department: capitalizeWords(cellByAliases(row, hm, ["Department", "Dept"])),
          employmentType: capitalizeWords(cellByAliases(row, hm, ["Employment Type", "Contract Type"])) || "Permanent",
          hireDate: formatDateYmd(cellByAliases(row, hm, ["Hire Date", "Hired Date"])),
          birthDate: formatDateYmd(cellByAliases(row, hm, ["Date of Birth", "Birth Date", "DOB"])),
          employmentEndDate: formatDateYmd(cellByAliases(row, hm, ["Employment End Date", "End Date"])),
          phone: cleanStr(cellByAliases(row, hm, ["Phone", "Contact"])),
          tin: formatTin(cellByAliases(row, hm, ["TIN", "Tax ID"])),
          bankName: cleanStr(cellByAliases(row, hm, ["Bank Acronym", "Bank Code", "Bank"])).toUpperCase(),
          bankFullName: capitalizeWords(cellByAliases(row, hm, ["Bank Full Name", "Bank Name"])),
          bankAccount: cleanStr(cellByAliases(row, hm, ["Bank Account No", "Bank Account", "Account No"])),
          basicSalary: parseMoney(cellByAliases(row, hm, ["Basic Salary", "Salary"])),
          status: normKey(cellByAliases(row, hm, ["Status"])) === "inactive" ? "inactive" : "active",
        });
      });
      if (invalidEmpRows > 0) {
        warnings.push(`Payroll_Employees: ${invalidEmpRows} row(s) missing employee name will be skipped.`);
      }
    }
  }

  // 6. Payroll_Setup_Banks
  const setupSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.payrollSetup);
  if (setupSheet) {
    const rows = sheetToAoa(workbook, setupSheet);
    if (rows.length > 1) {
      const hm = buildHeaderLookup(rows[0]);
      rows.slice(1).forEach((row) => {
        const name = cleanStr(cellByAliases(row, hm, ["Name", "Item Name", "Bank Full Name"]));
        const acronym = cleanStr(cellByAliases(row, hm, ["Acronym", "Code", "Short Name"])).toUpperCase();
        if (!name && !acronym) {
          totalSkippedRows += 1;
          return;
        }
        const rawType = normKey(cellByAliases(row, hm, ["Item Type", "Type"]));
        const itemType = ["allowance", "deduction", "bank", "contribution"].includes(rawType)
          ? rawType
          : "allowance";
        const calculation = normKey(cellByAliases(row, hm, ["Calculation", "Calc"])) === "percent" ? "percent" : "fixed";
        const calcBase = normKey(cellByAliases(row, hm, ["Percent Base", "Base"])) === "gross" ? "gross" : "basic";
        const amount = parseMoney(cellByAliases(row, hm, ["Amount / Rate", "Amount", "Rate"]));
        const rawKind = normKey(cellByAliases(row, hm, ["Contribution Kind", "Kind"]));
        const contributionKind = rawKind === "optional" ? "optional" : "mandatory";
        const required = parseBool(
          cellByAliases(row, hm, ["Auto Apply (Yes/No)", "Auto Apply", "Required", "Mandatory"]),
          itemType === "contribution" && contributionKind === "mandatory",
        );
        parsedSheets.payrollSetup.push({
          itemType,
          name: capitalizeWords(name || acronym),
          acronym,
          calculation,
          calcBase,
          amount,
          contributionKind: itemType === "contribution" ? contributionKind : "",
          required,
        });
      });
    }
  }

  // 7. Payroll_Loans
  const loanSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.payrollLoans);
  if (loanSheet) {
    const rows = sheetToAoa(workbook, loanSheet);
    if (rows.length > 1) {
      const hm = buildHeaderLookup(rows[0]);
      let invalidLoanRows = 0;
      rows.slice(1).forEach((row) => {
        const staffId = cleanStr(cellByAliases(row, hm, ["Staff ID", "Employee No", "Employee ID"])).toUpperCase();
        const employeeName = capitalizeWords(cellByAliases(row, hm, ["Employee Name", "Staff Name", "Full Name"]));
        const lender = capitalizeWords(cellByAliases(row, hm, ["Lender", "Loan Lender"]));
        const principal = parseMoney(cellByAliases(row, hm, ["Principal Amount", "Principal", "Loan Amount"]));
        if ((!staffId && !employeeName) || !lender || principal <= 0) {
          invalidLoanRows += 1;
          totalSkippedRows += 1;
          return;
        }
        const paidAmount = Math.min(parseMoney(cellByAliases(row, hm, ["Paid Amount", "Paid"])), principal);
        const statusRaw = normKey(cellByAliases(row, hm, ["Status"]));
        parsedSheets.payrollLoans.push({
          staffId,
          employeeName,
          lender,
          principal,
          monthlyDeduction: parseMoney(cellByAliases(row, hm, ["Monthly Deduction", "Monthly"])),
          paidAmount,
          startDate: formatDateYmd(cellByAliases(row, hm, ["Start Date", "Date"])) || `${targetYear}-01-01`,
          status: statusRaw === "closed" || (paidAmount >= principal && principal > 0) ? "closed" : "active",
          notes: cleanStr(cellByAliases(row, hm, ["Notes", "Note"])),
        });
      });
      if (invalidLoanRows > 0) {
        warnings.push(`Payroll_Loans: ${invalidLoanRows} row(s) missing employee, lender, or valid principal will be skipped.`);
      }
    }
  }

  // 8. Payroll_Runs
  const payrollSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.payrollRuns);
  if (payrollSheet) {
    const rows = sheetToAoa(workbook, payrollSheet);
    if (rows.length > 1) {
      const hm = buildHeaderLookup(rows[0]);
      let invalidPayrollRows = 0;
      rows.slice(1).forEach((row) => {
        const employeeNo = cleanStr(cellByAliases(row, hm, ["Staff ID", "Employee No", "Employee ID"])).toUpperCase();
        const staffName = capitalizeWords(cellByAliases(row, hm, ["Employee Name", "Staff Name", "Full Name"]));
        const month = normalizeMonthName(cellByAliases(row, hm, ["Month", "Payroll Month"]));
        const basicSalary = parseMoney(cellByAliases(row, hm, ["Basic Salary", "Basic"]));
        if ((!employeeNo && !staffName) || !month || basicSalary <= 0) {
          invalidPayrollRows += 1;
          totalSkippedRows += 1;
          return;
        }
        const allowances = parseMoney(cellByAliases(row, hm, ["Allowances", "Total Allowances"]));
        const deductions = parseMoney(cellByAliases(row, hm, ["Deductions", "Total Deductions"]));
        const rawNet = cellByAliases(row, hm, ["Net Pay", "Net Salary"]);
        const netPay = rawNet !== "" ? parseMoney(rawNet) : Math.max(basicSalary + allowances - deductions, 0);
        const paidDate = formatDateYmd(cellByAliases(row, hm, ["Paid Date", "Payment Date", "Date"]));
        const rawStatus = normKey(cellByAliases(row, hm, ["Status"]));
        parsedSheets.payrollRuns.push({
          employeeNo,
          staffName,
          month,
          basicSalary,
          allowances,
          deductions,
          netPay,
          status: rawStatus === "pending" ? "pending" : "paid",
          paidDate: paidDate || `${targetYear}-01-30`,
          notes: cleanStr(cellByAliases(row, hm, ["Notes", "Note"])),
        });
      });
      if (invalidPayrollRows > 0) {
        warnings.push(`Payroll_Runs: ${invalidPayrollRows} row(s) missing Employee, Month, or Basic Salary will be skipped.`);
      }
    }
  }

  const sheetsSummary = [
    { key: "classes", label: "Classes", count: parsedSheets.classes.length },
    { key: "feeStructure", label: "Fee Structure & Banks", count: parsedSheets.feeStructure.length },
    { key: "students", label: "Students", count: parsedSheets.students.length },
    { key: "payments", label: "Fee Payments", count: parsedSheets.payments.length },
    { key: "payrollEmployees", label: "Payroll Employees", count: parsedSheets.payrollEmployees.length },
    { key: "payrollSetup", label: "Payroll Setup & Banks", count: parsedSheets.payrollSetup.length },
    { key: "payrollLoans", label: "Payroll Loans", count: parsedSheets.payrollLoans.length },
    { key: "payrollRuns", label: "Payroll Runs", count: parsedSheets.payrollRuns.length },
  ].filter((item) => item.count > 0);

  const totalValidRows = sheetsSummary.reduce((sum, item) => sum + item.count, 0);
  if (totalValidRows === 0) {
    throw new Error(
      "No valid migration records found. Ensure you used the School & Year Excel template and replaced/added rows under the header.",
    );
  }

  return {
    filename: file.name,
    meta,
    sheetsSummary,
    parsedSheets,
    warnings,
    totalValidRows,
    totalSkippedRows,
  };
}

function parsePeriodsText(periodsText, fallbackAmount) {
  const clean = cleanStr(periodsText);
  if (!clean) {
    return [
      {
        id: "period-1",
        name: "Term 1",
        months: [...MONTH_OPTIONS],
        amount: Number(fallbackAmount || 0),
      },
    ];
  }
  const parts = clean.split(/[;|,]+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    return [
      {
        id: "period-1",
        name: "Term 1",
        months: [...MONTH_OPTIONS],
        amount: Number(fallbackAmount || 0),
      },
    ];
  }
  const chunkSize = Math.max(1, Math.floor(MONTH_OPTIONS.length / parts.length));
  return parts.map((part, index) => {
    const [rawName, rawAmt] = part.split(":");
    const start = Math.min(index * chunkSize, MONTH_OPTIONS.length - 1);
    const end = index === parts.length - 1 ? MONTH_OPTIONS.length : Math.min((index + 1) * chunkSize, MONTH_OPTIONS.length);
    return {
      id: `period-${index + 1}`,
      name: cleanStr(rawName) || `Term ${index + 1}`,
      months: MONTH_OPTIONS.slice(start, end),
      amount: rawAmt !== undefined ? parseMoney(rawAmt) : Math.round(Number(fallbackAmount || 0) / parts.length),
    };
  });
}

export async function executeSchoolYearExcelMigration({
  preview,
  targetSchoolId,
  targetYear,
  mode = "merge",
  profile,
  onProgress,
}) {
  if (!preview?.parsedSheets) throw new Error("Inspect an Excel workbook before importing.");
  const schoolId = cleanStr(targetSchoolId);
  const year = Number(targetYear);
  if (!schoolId) throw new Error("Select a target school first.");
  if (!Number.isFinite(year) || year < 2000 || year > 2100) {
    throw new Error("Enter a valid target academic year.");
  }

  const reportProgress = (percent, message) => {
    if (typeof onProgress === "function") {
      onProgress({ percent: Math.min(100, Math.max(0, Math.round(percent))), message });
    }
  };

  reportProgress(5, `Loading existing records for ${schoolId} (${year})...`);

  const [
    classesSnap,
    feeNamesSnap,
    bankAccountsSnap,
    feeTypesSnap,
    studentsSnap,
    paymentsSnap,
    employeesSnap,
    payrollSettingsSnap,
    payrollLoansSnap,
    payrollsSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, "classes"), where("schoolId", "==", schoolId), where("year", "==", year))),
    getDocs(query(collection(db, "feeNames"), where("schoolId", "==", schoolId), where("year", "==", year))),
    getDocs(query(collection(db, "bankAccounts"), where("schoolId", "==", schoolId))),
    getDocs(query(collection(db, "feeTypes"), where("schoolId", "==", schoolId), where("year", "==", year))),
    getDocs(query(collection(db, "students"), where("schoolId", "==", schoolId), where("year", "==", year))),
    getDocs(query(collection(db, "payments"), where("schoolId", "==", schoolId), where("year", "==", year))),
    getDocs(query(collection(db, "payrollEmployees"), where("schoolId", "==", schoolId))),
    getDocs(query(collection(db, "payrollSettings"), where("schoolId", "==", schoolId), where("year", "==", year))),
    getDocs(query(collection(db, "payrollLoans"), where("schoolId", "==", schoolId), where("year", "==", year))),
    getDocs(query(collection(db, "payrolls"), where("schoolId", "==", schoolId), where("year", "==", year))),
  ]);

  const toList = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const existingClasses = toList(classesSnap);
  const existingFeeNames = toList(feeNamesSnap);
  const existingBanks = toList(bankAccountsSnap).filter((b) => !b.year || Number(b.year) === year);
  const existingFeeTypes = toList(feeTypesSnap);
  const existingStudents = toList(studentsSnap);
  const existingPayments = toList(paymentsSnap);
  const existingEmployees = toList(employeesSnap);
  const existingPayrollSettings = toList(payrollSettingsSnap);
  const existingLoans = toList(payrollLoansSnap);
  const existingPayrolls = toList(payrollsSnap);

  const classByName = new Map();
  let maxClassIndex = -1;
  existingClasses.forEach((c) => {
    const k = normKey(c.name);
    if (k) classByName.set(k, c);
    const idx = Number(c.classIndex);
    if (Number.isFinite(idx) && idx > maxClassIndex) maxClassIndex = idx;
  });

  const feeNameByName = new Map();
  existingFeeNames.forEach((f) => {
    const k = normKey(f.name);
    if (k) feeNameByName.set(k, f);
  });

  const bankByFeeAndNo = new Map();
  const bankByFeeNameId = new Map();
  existingBanks.forEach((b) => {
    if (b.feeNameId) {
      if (!bankByFeeNameId.has(b.feeNameId)) bankByFeeNameId.set(b.feeNameId, b);
      bankByFeeAndNo.set(`${b.feeNameId}|${normKey(b.bankName)}|${cleanStr(b.accountNo)}`, b);
    }
  });

  const feeTypeByFeeAndClass = new Map();
  const feeTypeByClassAndName = new Map();
  existingFeeTypes.forEach((ft) => {
    feeTypeByFeeAndClass.set(`${ft.feeNameId}|${ft.classId}`, ft);
    feeTypeByClassAndName.set(`${ft.classId}|${normKey(ft.name)}`, ft);
  });

  const studentByPrem = new Map();
  const studentByNameClass = new Map();
  const studentByName = new Map();
  existingStudents.forEach((s) => {
    const adm = cleanStr(s.admissionNumber);
    if (adm && adm !== "0") studentByPrem.set(normKey(adm), s);
    studentByNameClass.set(`${normKey(s.fullName)}|${s.classId}`, s);
    if (!studentByName.has(normKey(s.fullName))) studentByName.set(normKey(s.fullName), s);
  });

  const paymentKeys = new Map();
  existingPayments.forEach((p) => {
    const ymd = formatDateYmd(p.paidAt || p.createdAt);
    const receipt = normKey(p.receiptNo);
    const key = receipt
      ? `rcp:${p.studentId}|${p.feeTypeId}|${receipt}|${Number(p.amount || 0)}`
      : `dt:${p.studentId}|${p.feeTypeId}|${ymd}|${Number(p.amount || 0)}`;
    paymentKeys.set(key, p);
  });

  const empByStaffId = new Map();
  const empByTin = new Map();
  const empByName = new Map();
  let nextEmpSeq = existingEmployees.length + 1;
  existingEmployees.forEach((e) => {
    const sid = cleanStr(e.staffId || e.employeeNo).toUpperCase();
    if (sid) empByStaffId.set(sid, e);
    const tin = digitsOnly(e.tin, 9);
    if (tin) empByTin.set(tin, e);
    empByName.set(normKey(e.fullName), e);
  });

  const setupByTypeKey = new Map();
  existingPayrollSettings.forEach((ps) => {
    const key = `${ps.itemType}::${normKey(ps.acronym || ps.name)}`;
    setupByTypeKey.set(key, ps);
  });

  const loanByKey = new Map();
  existingLoans.forEach((l) => {
    const key = `${l.employeeId}|${normKey(l.lender)}|${formatDateYmd(l.startAt)}|${Number(l.principal || 0)}`;
    loanByKey.set(key, l);
  });

  const payrollByEmpMonth = new Map();
  existingPayrolls.forEach((pr) => {
    payrollByEmpMonth.set(`${pr.employeeId}|${normKey(pr.month)}`, pr);
  });

  const ops = [];
  const counts = {
    classes: { created: 0, updated: 0, skipped: 0 },
    feeNames: { created: 0, updated: 0, skipped: 0 },
    bankAccounts: { created: 0, updated: 0, skipped: 0 },
    feeTypes: { created: 0, updated: 0, skipped: 0 },
    students: { created: 0, updated: 0, skipped: 0 },
    payments: { created: 0, updated: 0, skipped: 0 },
    payrollEmployees: { created: 0, updated: 0, skipped: 0 },
    payrollSettings: { created: 0, updated: 0, skipped: 0 },
    payrollLoans: { created: 0, updated: 0, skipped: 0 },
    payrolls: { created: 0, updated: 0, skipped: 0 },
  };

  function ensureClass(name, preferredCode = "", preferredIndex = null) {
    const k = normKey(name);
    const existing = classByName.get(k);
    if (existing) {
      if (mode === "merge" && (preferredCode || Number.isFinite(preferredIndex))) {
        const nextIdx = Number.isFinite(preferredIndex) ? preferredIndex : existing.classIndex;
        const nextCode = preferredCode || existing.classCode || `class${nextIdx ?? 0}`;
        ops.push((batch) => {
          batch.update(doc(db, "classes", existing.id), {
            name: cleanStr(name),
            classCode: nextCode,
            classIndex: nextIdx,
            updatedAt: serverTimestamp(),
          });
        });
        existing.classCode = nextCode;
        existing.classIndex = nextIdx;
        counts.classes.updated += 1;
      } else {
        counts.classes.skipped += 1;
      }
      return existing;
    }
    const assignedIndex = Number.isFinite(preferredIndex) ? preferredIndex : (maxClassIndex += 1);
    if (assignedIndex > maxClassIndex) maxClassIndex = assignedIndex;
    const assignedCode = preferredCode || `class${assignedIndex}`;
    const ref = doc(collection(db, "classes"));
    const created = {
      id: ref.id,
      name: cleanStr(name),
      classCode: assignedCode,
      classIndex: assignedIndex,
      schoolId,
      year,
    };
    classByName.set(k, created);
    ops.push((batch) => {
      batch.set(ref, {
        name: created.name,
        classCode: created.classCode,
        classIndex: created.classIndex,
        schoolId,
        year,
        academicYear: year,
        importedVia: "excel_migration",
        createdAt: serverTimestamp(),
      });
    });
    counts.classes.created += 1;
    return created;
  }

  function ensureFeeName(name, amount, assignRoutes = false, periodsText = "") {
    const k = normKey(name);
    const existing = feeNameByName.get(k);
    if (existing) {
      if (mode === "merge" && (amount > 0 || periodsText)) {
        const paymentPeriods = periodsText
          ? parsePeriodsText(periodsText, amount || existing.amount)
          : existing.paymentPeriods || [];
        ops.push((batch) => {
          batch.update(doc(db, "feeNames", existing.id), {
            amount: amount > 0 ? amount : Number(existing.amount || 0),
            assignRoutes: Boolean(assignRoutes || existing.assignRoutes),
            periodCount: paymentPeriods.length || existing.periodCount || 1,
            paymentPeriods,
            updatedAt: serverTimestamp(),
          });
        });
        counts.feeNames.updated += 1;
      }
      return existing;
    }
    const paymentPeriods = parsePeriodsText(periodsText, amount);
    const ref = doc(collection(db, "feeNames"));
    const created = {
      id: ref.id,
      name: cleanStr(name),
      amount: Number(amount || 0),
      assignRoutes: Boolean(assignRoutes),
      periodCount: paymentPeriods.length,
      paymentPeriods,
      schoolId,
      year,
    };
    feeNameByName.set(k, created);
    ops.push((batch) => {
      batch.set(ref, {
        ...created,
        id: undefined,
        academicYear: year,
        importedVia: "excel_migration",
        createdAt: serverTimestamp(),
      });
    });
    counts.feeNames.created += 1;
    return created;
  }

  function ensureFeeBank(feeNameDoc, bankName, accountName, accountNo) {
    if (!bankName && !accountNo && !accountName) {
      return bankByFeeNameId.get(feeNameDoc.id) || null;
    }
    const sig = `${feeNameDoc.id}|${normKey(bankName)}|${cleanStr(accountNo)}`;
    const existing = bankByFeeAndNo.get(sig);
    if (existing) {
      if (mode === "merge" && accountName && accountName !== existing.accountName) {
        ops.push((batch) => {
          batch.update(doc(db, "bankAccounts", existing.id), {
            accountName,
            updatedAt: serverTimestamp(),
          });
        });
        counts.bankAccounts.updated += 1;
      }
      return existing;
    }
    const ref = doc(collection(db, "bankAccounts"));
    const created = {
      id: ref.id,
      bankName: cleanStr(bankName).toUpperCase(),
      accountName: cleanStr(accountName) || `${feeNameDoc.name} Account`,
      accountNo: cleanStr(accountNo),
      feeNameId: feeNameDoc.id,
      feeName: feeNameDoc.name,
      schoolId,
      year,
    };
    bankByFeeAndNo.set(sig, created);
    if (!bankByFeeNameId.has(feeNameDoc.id)) bankByFeeNameId.set(feeNameDoc.id, created);
    ops.push((batch) => {
      batch.set(ref, {
        accountNo: created.accountNo,
        accountName: created.accountName,
        bankName: created.bankName,
        feeNameId: created.feeNameId,
        feeName: created.feeName,
        schoolId,
        year,
        academicYear: year,
        createdBy: profile?.uid || "",
        importedVia: "excel_migration",
        createdAt: serverTimestamp(),
      });
    });
    counts.bankAccounts.created += 1;
    return created;
  }

  // 1. Classes
  reportProgress(15, "Preparing classes...");
  preview.parsedSheets.classes.forEach((row) => {
    ensureClass(row.name, row.classCode, row.classIndex);
  });

  // 2. Fee Structure
  reportProgress(28, "Preparing fee structure & bank accounts...");
  preview.parsedSheets.feeStructure.forEach((row) => {
    const cls = ensureClass(row.className);
    const fn = ensureFeeName(row.feeName, row.amount, row.assignRoutes, row.periodsText);
    const bank = ensureFeeBank(fn, row.bankName, row.accountName, row.accountNo);
    const ftKey = `${fn.id}|${cls.id}`;
    const existingFt = feeTypeByFeeAndClass.get(ftKey);
    const payload = {
      feeNameId: fn.id,
      name: fn.name,
      assignRoutes: Boolean(row.assignRoutes || fn.assignRoutes),
      classId: cls.id,
      className: cls.name,
      classCode: cls.classCode || `class${cls.classIndex ?? 0}`,
      classIndex: cls.classIndex ?? 0,
      amount: Number(row.amount || fn.amount || 0),
      schoolId,
      bankAccountId: bank?.id || existingFt?.bankAccountId || "",
      bankAccountName: bank?.accountName || row.accountName || existingFt?.bankAccountName || "",
      bankAccountNo: bank?.accountNo || row.accountNo || existingFt?.bankAccountNo || "",
      bankName: bank?.bankName || row.bankName || existingFt?.bankName || "",
      year,
      academicYear: year,
    };
    if (existingFt) {
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "feeTypes", existingFt.id), {
            ...payload,
            updatedAt: serverTimestamp(),
          });
        });
        Object.assign(existingFt, payload);
        counts.feeTypes.updated += 1;
      } else {
        counts.feeTypes.skipped += 1;
      }
    } else {
      const ref = doc(collection(db, "feeTypes"));
      const createdFt = { id: ref.id, ...payload };
      feeTypeByFeeAndClass.set(ftKey, createdFt);
      feeTypeByClassAndName.set(`${cls.id}|${normKey(fn.name)}`, createdFt);
      ops.push((batch) => {
        batch.set(ref, {
          ...payload,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
        });
      });
      counts.feeTypes.created += 1;
    }
  });

  // 3. Students
  reportProgress(42, "Preparing students...");
  preview.parsedSheets.students.forEach((row) => {
    const cls = ensureClass(row.className);
    const premKey = row.admissionNumber && row.admissionNumber !== "0" ? normKey(row.admissionNumber) : "";
    const nameClassKey = `${normKey(row.fullName)}|${cls.id}`;
    const existingStudent = (premKey && studentByPrem.get(premKey)) || studentByNameClass.get(nameClassKey);

    const payload = {
      fullName: row.fullName,
      admissionNumber: row.admissionNumber,
      oldSystemId: row.admissionNumber,
      sex: row.sex,
      classId: cls.id,
      stream: row.stream || "A",
      guardianName: row.guardianName,
      phone: row.phone,
      routeName: row.routeName,
      status: row.status || "active",
      schoolId,
      year,
    };

    if (existingStudent) {
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "students", existingStudent.id), {
            ...payload,
            updatedAt: serverTimestamp(),
          });
        });
        Object.assign(existingStudent, payload);
        counts.students.updated += 1;
      } else {
        counts.students.skipped += 1;
      }
    } else {
      const ref = doc(collection(db, "students"));
      const createdStudent = { id: ref.id, ...payload };
      if (premKey) studentByPrem.set(premKey, createdStudent);
      studentByNameClass.set(nameClassKey, createdStudent);
      if (!studentByName.has(normKey(row.fullName))) studentByName.set(normKey(row.fullName), createdStudent);
      ops.push((batch) => {
        batch.set(ref, {
          ...payload,
          routeId: "",
          routeCode: "",
          importedFrom: preview.filename,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
        });
      });
      counts.students.created += 1;
    }
  });

  // 4. Payments
  reportProgress(56, "Preparing student payments...");
  preview.parsedSheets.payments.forEach((row) => {
    const premKey = row.admissionNumber && row.admissionNumber !== "0" ? normKey(row.admissionNumber) : "";
    let cls = row.className ? ensureClass(row.className) : null;
    let student = premKey ? studentByPrem.get(premKey) : null;
    if (!student && cls) {
      student = studentByNameClass.get(`${normKey(row.studentName)}|${cls.id}`);
    }
    if (!student && row.studentName) {
      student = studentByName.get(normKey(row.studentName));
    }
    if (!student) {
      cls = cls || ensureClass(row.className || "Unassigned");
      const stRef = doc(collection(db, "students"));
      student = {
        id: stRef.id,
        fullName: row.studentName || `Student ${row.admissionNumber}`,
        admissionNumber: row.admissionNumber,
        oldSystemId: row.admissionNumber,
        sex: "",
        classId: cls.id,
        stream: row.stream || "A",
        guardianName: "",
        phone: "",
        routeName: "",
        status: "active",
        schoolId,
        year,
      };
      if (premKey) studentByPrem.set(premKey, student);
      studentByNameClass.set(`${normKey(student.fullName)}|${cls.id}`, student);
      studentByName.set(normKey(student.fullName), student);
      ops.push((batch) => {
        batch.set(stRef, {
          ...student,
          id: undefined,
          importedFrom: preview.filename,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
        });
      });
      counts.students.created += 1;
    }

    const targetClassId = student.classId || cls?.id || "";
    const targetClass =
      existingClasses.find((c) => c.id === targetClassId)
      || Array.from(classByName.values()).find((c) => c.id === targetClassId)
      || ensureClass(row.className || "Unassigned");

    let feeType = feeTypeByClassAndName.get(`${targetClass.id}|${normKey(row.feeTypeName)}`);
    if (!feeType) {
      const fn = ensureFeeName(row.feeTypeName, row.amount);
      const ftRef = doc(collection(db, "feeTypes"));
      feeType = {
        id: ftRef.id,
        feeNameId: fn.id,
        name: fn.name,
        assignRoutes: Boolean(fn.assignRoutes),
        classId: targetClass.id,
        className: targetClass.name,
        classCode: targetClass.classCode || "class0",
        classIndex: targetClass.classIndex ?? 0,
        amount: Number(fn.amount || row.amount || 0),
        schoolId,
        bankAccountId: "",
        bankAccountName: "",
        bankAccountNo: "",
        bankName: "",
        year,
      };
      feeTypeByFeeAndClass.set(`${fn.id}|${targetClass.id}`, feeType);
      feeTypeByClassAndName.set(`${targetClass.id}|${normKey(fn.name)}`, feeType);
      ops.push((batch) => {
        batch.set(ftRef, {
          ...feeType,
          id: undefined,
          academicYear: year,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
        });
      });
      counts.feeTypes.created += 1;
    }

    const receiptNorm = normKey(row.receiptNo);
    const dedupKey = receiptNorm
      ? `rcp:${student.id}|${feeType.id}|${receiptNorm}|${row.amount}`
      : `dt:${student.id}|${feeType.id}|${row.paidDate}|${row.amount}`;
    const existingPay = paymentKeys.get(dedupKey);
    const paidDt = parseDateValue(row.paidDate) || new Date(`${year}-01-15T12:00:00`);
    const payPayload = {
      studentId: student.id,
      studentName: student.fullName || row.studentName,
      feeTypeId: feeType.id,
      feeTypeName: feeType.name || row.feeTypeName,
      amount: Number(row.amount || 0),
      method: row.method || "Bank",
      receiptNo: row.receiptNo || "",
      stream: row.stream || student.stream || "A",
      notes: row.notes || "",
      schoolId,
      year,
      recordedBy: profile?.uid || "",
      paidAt: Timestamp.fromDate(paidDt),
    };

    if (existingPay) {
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "payments", existingPay.id), {
            ...payPayload,
            updatedAt: serverTimestamp(),
          });
        });
        counts.payments.updated += 1;
      } else {
        counts.payments.skipped += 1;
      }
    } else {
      const ref = doc(collection(db, "payments"));
      paymentKeys.set(dedupKey, { id: ref.id, ...payPayload });
      ops.push((batch) => {
        batch.set(ref, {
          ...payPayload,
          importedFrom: preview.filename,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
        });
      });
      counts.payments.created += 1;
    }
  });

  // 5. Payroll Setup & Banks
  reportProgress(68, "Preparing payroll setup & banks...");
  preview.parsedSheets.payrollSetup.forEach((row) => {
    const key = `${row.itemType}::${normKey(row.acronym || row.name)}`;
    const existing = setupByTypeKey.get(key);
    const payload =
      row.itemType === "bank"
        ? {
            name: row.name,
            bankFullName: row.name,
            acronym: row.acronym || row.name.slice(0, 6).toUpperCase(),
            bankCode: row.acronym || row.name.slice(0, 6).toUpperCase(),
            shortName: row.acronym || row.name.slice(0, 6).toUpperCase(),
            bankShortName: row.acronym || row.name.slice(0, 6).toUpperCase(),
            itemType: "bank",
            calculation: "fixed",
            amount: 0,
            required: false,
            schoolId,
            year,
          }
        : row.itemType === "contribution"
          ? {
              name: row.name,
              acronym: row.acronym || row.name.slice(0, 6).toUpperCase(),
              itemType: "contribution",
              contributionKind: row.contributionKind || "mandatory",
              calculation: row.calculation || "percent",
              calcBase: row.calculation === "percent" ? row.calcBase || "basic" : "basic",
              amount: Number(row.amount || 0),
              required: Boolean(row.required),
              schoolId,
              year,
            }
          : {
              name: row.name,
              itemType: row.itemType,
              calculation: row.calculation || "fixed",
              calcBase: row.calculation === "percent" && row.itemType === "deduction" ? row.calcBase || "basic" : "basic",
              amount: Number(row.amount || 0),
              required: Boolean(row.required),
              schoolId,
              year,
            };

    if (existing) {
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "payrollSettings", existing.id), {
            ...payload,
            updatedAt: serverTimestamp(),
            updatedBy: profile?.uid || "",
          });
        });
        counts.payrollSettings.updated += 1;
      } else {
        counts.payrollSettings.skipped += 1;
      }
    } else {
      const ref = doc(collection(db, "payrollSettings"));
      setupByTypeKey.set(key, { id: ref.id, ...payload });
      ops.push((batch) => {
        batch.set(ref, {
          ...payload,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
          createdBy: profile?.uid || "",
        });
      });
      counts.payrollSettings.created += 1;
    }
  });

  // 6. Payroll Employees
  reportProgress(76, "Preparing payroll employees...");
  preview.parsedSheets.payrollEmployees.forEach((row) => {
    const tinDigits = digitsOnly(row.tin, 9);
    const staffIdUpper = cleanStr(row.staffId).toUpperCase();
    const existingEmp =
      (staffIdUpper && empByStaffId.get(staffIdUpper))
      || (tinDigits && empByTin.get(tinDigits))
      || empByName.get(normKey(row.fullName));

    let resolvedStaffId = staffIdUpper || existingEmp?.staffId || existingEmp?.employeeNo || "";
    while (!resolvedStaffId) {
      const candidate = `EMP-${String(nextEmpSeq).padStart(3, "0")}`;
      nextEmpSeq += 1;
      if (!empByStaffId.has(candidate)) resolvedStaffId = candidate;
    }

    const hireDt = parseDateValue(row.hireDate);
    const birthDt = parseDateValue(row.birthDate);
    const endDt = parseDateValue(row.employmentEndDate);
    const payload = {
      firstName: row.firstName,
      secondName: row.secondName,
      lastName: row.lastName,
      fullName: row.fullName,
      sex: row.sex,
      birthAt: birthDt ? Timestamp.fromDate(birthDt) : null,
      staffId: resolvedStaffId,
      employeeNo: resolvedStaffId,
      role: row.role,
      department: row.department,
      hiredAt: hireDt ? Timestamp.fromDate(hireDt) : null,
      employmentType: row.employmentType || "Permanent",
      employmentEndAt: endDt ? Timestamp.fromDate(endDt) : null,
      phone: row.phone,
      bankName: row.bankName,
      bankFullName: row.bankFullName,
      bankAccount: row.bankAccount,
      tin: row.tin,
      basicSalary: Number(row.basicSalary || 0),
      status: row.status || "active",
      schoolId,
    };

    if (existingEmp) {
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "payrollEmployees", existingEmp.id), {
            ...payload,
            updatedAt: serverTimestamp(),
            updatedBy: profile?.uid || "",
          });
        });
        Object.assign(existingEmp, payload);
        counts.payrollEmployees.updated += 1;
      } else {
        counts.payrollEmployees.skipped += 1;
      }
    } else {
      const ref = doc(collection(db, "payrollEmployees"));
      const createdEmp = { id: ref.id, ...payload };
      empByStaffId.set(resolvedStaffId, createdEmp);
      if (tinDigits) empByTin.set(tinDigits, createdEmp);
      empByName.set(normKey(createdEmp.fullName), createdEmp);
      ops.push((batch) => {
        batch.set(ref, {
          ...payload,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
          createdBy: profile?.uid || "",
        });
      });
      counts.payrollEmployees.created += 1;
    }
  });

  function ensureEmployeeForChild(staffId, name, basicSalary = 0) {
    const sid = cleanStr(staffId).toUpperCase();
    let emp = (sid && empByStaffId.get(sid)) || empByName.get(normKey(name));
    if (emp) return emp;

    let assignedSid = sid;
    while (!assignedSid) {
      const candidate = `EMP-${String(nextEmpSeq).padStart(3, "0")}`;
      nextEmpSeq += 1;
      if (!empByStaffId.has(candidate)) assignedSid = candidate;
    }
    const parts = capitalizeWords(name || assignedSid).split(/\s+/);
    const ref = doc(collection(db, "payrollEmployees"));
    emp = {
      id: ref.id,
      firstName: parts[0] || "",
      secondName: parts.length > 2 ? parts.slice(1, -1).join(" ") : "",
      lastName: parts.length > 1 ? parts[parts.length - 1] : "",
      fullName: parts.join(" "),
      sex: "",
      birthAt: null,
      staffId: assignedSid,
      employeeNo: assignedSid,
      role: "",
      department: "",
      hiredAt: null,
      employmentType: "Permanent",
      employmentEndAt: null,
      phone: "",
      bankName: "",
      bankFullName: "",
      bankAccount: "",
      tin: "",
      basicSalary: Number(basicSalary || 0),
      status: "active",
      schoolId,
    };
    empByStaffId.set(assignedSid, emp);
    empByName.set(normKey(emp.fullName), emp);
    ops.push((batch) => {
      batch.set(ref, {
        ...emp,
        id: undefined,
        importedVia: "excel_migration",
        createdAt: serverTimestamp(),
        createdBy: profile?.uid || "",
      });
    });
    counts.payrollEmployees.created += 1;
    return emp;
  }

  // 7. Payroll Loans
  reportProgress(82, "Preparing payroll loans...");
  preview.parsedSheets.payrollLoans.forEach((row) => {
    const emp = ensureEmployeeForChild(row.staffId, row.employeeName);
    const key = `${emp.id}|${normKey(row.lender)}|${row.startDate}|${row.principal}`;
    const existingLoan = loanByKey.get(key);
    const startDt = parseDateValue(row.startDate) || new Date(`${year}-01-01T12:00:00`);
    const payload = {
      employeeId: emp.id,
      employeeName: emp.fullName || row.employeeName,
      lender: row.lender,
      principal: Number(row.principal || 0),
      monthlyDeduction: Number(row.monthlyDeduction || 0),
      paidAmount: Number(row.paidAmount || 0),
      startAt: Timestamp.fromDate(startDt),
      status: row.status || "active",
      notes: row.notes || "",
      schoolId,
      year,
    };

    if (existingLoan) {
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "payrollLoans", existingLoan.id), {
            ...payload,
            updatedAt: serverTimestamp(),
            updatedBy: profile?.uid || "",
          });
        });
        counts.payrollLoans.updated += 1;
      } else {
        counts.payrollLoans.skipped += 1;
      }
    } else {
      const ref = doc(collection(db, "payrollLoans"));
      loanByKey.set(key, { id: ref.id, ...payload });
      ops.push((batch) => {
        batch.set(ref, {
          ...payload,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
          createdBy: profile?.uid || "",
        });
      });
      counts.payrollLoans.created += 1;
    }
  });

  // 8. Payroll Runs
  reportProgress(86, "Preparing payroll runs...");
  preview.parsedSheets.payrollRuns.forEach((row) => {
    const emp = ensureEmployeeForChild(row.employeeNo, row.staffName, row.basicSalary);
    const key = `${emp.id}|${normKey(row.month)}`;
    const existingPr = payrollByEmpMonth.get(key);
    const paidDt = parseDateValue(row.paidDate) || new Date(`${year}-01-30T12:00:00`);
    const payload = {
      employeeId: emp.id,
      staffName: emp.fullName || row.staffName,
      employeeNo: emp.staffId || emp.employeeNo || row.employeeNo || "",
      tin: emp.tin || "",
      role: emp.role || "",
      department: emp.department || "",
      bankName: emp.bankName || "",
      bankAccount: emp.bankAccount || "",
      month: row.month,
      basicSalary: Number(row.basicSalary || 0),
      allowances: Number(row.allowances || 0),
      deductions: Number(row.deductions || 0),
      allowanceItems: row.allowances > 0 ? [{ name: "Allowances", amount: row.allowances }] : [],
      deductionItems: row.deductions > 0 ? [{ name: "Deductions", amount: row.deductions }] : [],
      contributionItems: [],
      loanItems: [],
      netPay: Number(row.netPay || 0),
      status: row.status || "paid",
      paidAt: Timestamp.fromDate(paidDt),
      notes: row.notes || "",
      schoolId,
      year,
    };

    if (existingPr) {
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "payrolls", existingPr.id), {
            ...payload,
            updatedAt: serverTimestamp(),
            updatedBy: profile?.uid || "",
          });
        });
        counts.payrolls.updated += 1;
      } else {
        counts.payrolls.skipped += 1;
      }
    } else {
      const ref = doc(collection(db, "payrolls"));
      payrollByEmpMonth.set(key, { id: ref.id, ...payload });
      ops.push((batch) => {
        batch.set(ref, {
          ...payload,
          importedVia: "excel_migration",
          createdAt: serverTimestamp(),
          createdBy: profile?.uid || "",
        });
      });
      counts.payrolls.created += 1;
    }
  });

  // Commit in chunked batches
  const CHUNK_SIZE = 280;
  const totalOps = ops.length;
  for (let i = 0; i < totalOps; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((fn) => fn(batch));
    await batch.commit();
    const pct = 88 + Math.round(((i + chunk.length) / Math.max(1, totalOps)) * 11);
    reportProgress(pct, `Saving records (${Math.min(i + chunk.length, totalOps)} of ${totalOps})...`);
  }

  const totalCreated = Object.values(counts).reduce((sum, c) => sum + c.created, 0);
  const totalUpdated = Object.values(counts).reduce((sum, c) => sum + c.updated, 0);
  const totalSkipped = Object.values(counts).reduce((sum, c) => sum + c.skipped, 0);

  if (profile?.uid) {
    await addDoc(collection(db, "activityLogs"), {
      action: "migration.excel_imported",
      actorUid: profile.uid,
      actorEmail: profile.email || "",
      actorName: profile.name || profile.email || "",
      actorRole: profile.role || "super_admin",
      schoolId,
      entity: "excelMigration",
      details: {
        filename: preview.filename,
        year,
        mode,
        totalCreated,
        totalUpdated,
        totalSkipped,
      },
      createdAt: serverTimestamp(),
    }).catch(() => {});
  }

  reportProgress(100, "Excel migration completed.");
  return {
    schoolId,
    year,
    totalCreated,
    totalUpdated,
    totalSkipped,
    counts,
  };
}
