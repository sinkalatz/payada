import {
  Timestamp,
  addDoc,
  collection,
  db,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from "./dbClient";
import {
  classOrderValue,
  feeAmountForStudent,
  feeIsOptional,
  makeSessionId,
  nextRouteNumberMeta,
  resolveStudentRoute,
  routeNumberLabel,
  schoolRoutesForYear,
  studentFeeSuspension,
  studentPromotionPayload,
} from "../utils/appHelpers";
import { parseSqlDumpToMigrationSheets } from "./sqlMigration";

const TEMPLATE_VERSION = 3;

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
    const utcDt = new Date(Math.round((value - 25569) * 86400 * 1000));
    if (Number.isNaN(utcDt.getTime())) return null;
    return new Date(utcDt.getUTCFullYear(), utcDt.getUTCMonth(), utcDt.getUTCDate(), 12, 0, 0);
  }
  const text = cleanStr(value);
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const dt = new Date(`${text}T12:00:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const slashMatch = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(text);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const rawYear = slashMatch[3];
    const yyyy = rawYear.length === 2 ? (Number(rawYear) < 70 ? 2000 + Number(rawYear) : 1900 + Number(rawYear)) : Number(rawYear);
    let month = p2;
    let day = p1;
    if (p1 <= 12 && p2 > 12) {
      month = p1;
      day = p2;
    } else if (p1 > 12 && p2 <= 12) {
      day = p1;
      month = p2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const dt = new Date(yyyy, month - 1, day, 12, 0, 0);
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12, 0, 0);
}

function formatDateYmd(value) {
  if (!value) return "";
  let dt = null;
  if (typeof value === "object" && typeof value.toDate === "function") {
    dt = value.toDate();
  } else if (typeof value === "object" && typeof value.seconds === "number") {
    dt = new Date(value.seconds * 1000);
  } else {
    dt = parseDateValue(value);
  }
  if (!dt || Number.isNaN(dt.getTime())) return "";
  const yyyy = String(dt.getFullYear()).padStart(4, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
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
  const currentCalYear = new Date().getFullYear();
  const maxAllowedYear = currentCalYear + 1;
  if (!Number.isFinite(targetYear) || targetYear < 2000 || targetYear > 2100) {
    throw new Error("Enter a valid academic year.");
  }
  if (targetYear > maxAllowedYear) {
    throw new Error(
      `Cannot generate Excel migration for academic year ${targetYear}. The system supports up to one year ahead of ${currentCalYear} (maximum ${maxAllowedYear}).`,
    );
  }
  if (!includeFees && !includePayroll) {
    throw new Error("Select at least one scope (School Fees or Payroll).");
  }

  const schoolName = cleanStr(school?.name) || targetSchoolId;
  const excelJsModule = await import("exceljs");
  const ExcelJS = excelJsModule.default || excelJsModule;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = schoolName;
  workbook.created = new Date();

  const nextYear = targetYear + 1;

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
    { header: "Value / Migration Guidelines", key: "value", width: 92 },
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
    { field: "Template Mode", value: mode === "existing" ? "Existing School & Year Data Export (Editable & Re-importable)" : "Blank Migration Template (Includes Sample Rows Per Sheet)" },
    { field: "Included Scope", value: [includeFees ? "School Fees" : "", includePayroll ? "Payroll" : ""].filter(Boolean).join(" + ") },
    { field: "Generated At", value: new Date().toLocaleString() },
    { field: "Rule 1 - Sheet Names", value: "Keep the exact worksheet tab names (Classes, Fee_Structure, Students, Payments, Payroll_Employees, Payroll_Setup_Banks, Payroll_Loans, Payroll_Runs)." },
    { field: "Rule 2 - Replace Samples", value: mode === "blank" ? "Sample rows are provided as examples only. Replace or delete the sample rows before uploading real school data." : "Modify existing rows or append new rows while keeping headers intact." },
    { field: "Rule 3 - Blank Sheets", value: "Leave any worksheet empty (header row only) if you do not want to import records for that section." },
    { field: "Rule 4 - Automatic Linking", value: "Classes, Fee Names, Fee Structures, Students, and Employees are automatically linked by name/ID and stamped with your selected School ID & Academic Year on upload." },
    { field: "Rule 5 - Date Format", value: "Enter dates using YYYY-MM-DD (for example: 2026-02-15)." },
    { field: "Rule 6 - Single-Year Workbook & Auto Fee Status", value: `Each Excel workbook holds data for ONE academic year only (${targetYear}). You may migrate previous years, the current year, or up to one upcoming year (${maxAllowedYear}). Always start migrating from the earliest year first and move forward—on upload, the system automatically computes each student's Fee Status by comparing Payments against Fee_Structure for ${targetYear} and offers to promote fee-cleared students to ${nextYear}.` },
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
      { header: "Fee Requirement", key: "feeRequirement", width: 20 },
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
              feeRequirement: feeIsOptional(ft, feeNameById) ? "Optional" : "Mandatory",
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
              feeRequirement: "Mandatory",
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
        ? existingData.students.map((st) => {
            const cls = classById.get(st.classId);
            const clsName = cls?.name || st.className || "";
            return {
              fullName: st.fullName || "",
              sex: st.sex || "",
              admissionNumber: st.admissionNumber || "",
              className: clsName,
              stream: st.stream || "A",
              routeName: st.routeName || "",
              guardianName: st.guardianName || "",
              phone: st.phone || "",
              status: st.status === "inactive" ? "inactive" : "active",
            };
          })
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
  routes: ["routes", "transport_routes", "transportroutes"],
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

let loadedXlsx = null;

function sheetToAoa(workbook, sheetName) {
  if (!sheetName || !workbook.Sheets[sheetName] || !loadedXlsx) return [];
  const raw = loadedXlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "" });
  return raw.filter((row) => Array.isArray(row) && row.some((cell) => cleanStr(cell) !== ""));
}

export async function inspectSchoolYearExcelMigration(file, { targetSchoolId, targetYear }) {
  if (!file) throw new Error("Choose an Excel (.xlsx, .xls) or SQL (.sql) migration file first.");
  const resolvedTargetYear = Number(targetYear);
  const currentCalYear = new Date().getFullYear();
  const maxAllowedYear = currentCalYear + 1;
  if (!Number.isFinite(resolvedTargetYear) || resolvedTargetYear < 2000 || resolvedTargetYear > 2100) {
    throw new Error("Enter a valid target academic year before uploading.");
  }
  if (resolvedTargetYear > maxAllowedYear) {
    throw new Error(
      `Cannot migrate academic year ${resolvedTargetYear}. The system supports up to one year ahead of ${currentCalYear} (maximum ${maxAllowedYear}).`,
    );
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("Migration file exceeds the 15MB size limit.");
  }
  const ext = cleanStr(file.name).split(".").pop().toLowerCase();
  if (!["xlsx", "xls", "sql"].includes(ext)) {
    throw new Error("Please upload a valid .xlsx, .xls Excel workbook or .sql migration file.");
  }

  const sourceFormat = ext === "sql" ? "sql" : "excel";
  let meta = {};
  let parsedSheets = {
    classes: [],
    routes: [],
    feeStructure: [],
    students: [],
    payments: [],
    payrollEmployees: [],
    payrollSetup: [],
    payrollLoans: [],
    payrollRuns: [],
  };
  let warnings = [];
  let totalSkippedRows = 0;

  if (sourceFormat === "sql") {
    const sqlText = await file.text();
    const sqlRes = parseSqlDumpToMigrationSheets(sqlText, { targetYear: resolvedTargetYear });
    meta = sqlRes.meta || {};
    parsedSheets = sqlRes.parsedSheets;
    warnings = sqlRes.warnings || [];
    totalSkippedRows = sqlRes.totalSkippedRows || 0;
  } else {
    const xlsxModule = await import("xlsx-js-style");
    const XLSX = xlsxModule.default || xlsxModule;
    loadedXlsx = XLSX;
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
    if (!Array.isArray(workbook.SheetNames) || workbook.SheetNames.length === 0) {
      throw new Error("The uploaded Excel workbook contains no worksheets.");
    }

    // Read optional hidden metadata
    const metaSheetName = findMatchingSheetName(workbook.SheetNames, ["_Migration_Meta", "Migration_Meta"]);
    if (metaSheetName) {
      const metaRows = sheetToAoa(workbook, metaSheetName);
      metaRows.slice(1).forEach((r) => {
        const k = cleanStr(r[0]);
        if (k) meta[k] = cleanStr(r[1]);
      });
    }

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

    // 1b. Optional Routes sheet
    const routesSheet = findMatchingSheetName(workbook.SheetNames, SHEET_ALIASES.routes);
    if (routesSheet) {
      const rows = sheetToAoa(workbook, routesSheet);
      if (rows.length > 1) {
        const hm = buildHeaderLookup(rows[0]);
        rows.slice(1).forEach((row) => {
          const name = capitalizeWords(cellByAliases(row, hm, ["Route Name", "Name", "Route"]));
          if (!name) {
            totalSkippedRows += 1;
            return;
          }
          const routeCode = cleanStr(cellByAliases(row, hm, ["Route Code", "Code"]));
          const rawIdx = cellByAliases(row, hm, ["Route Index", "Order Index", "Order"]);
          const routeIndex = rawIdx !== "" ? Number(rawIdx) : null;
          parsedSheets.routes.push({
            name,
            routeCode,
            routeIndex: Number.isFinite(routeIndex) ? routeIndex : null,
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
        const reqText = cleanStr(
          cellByAliases(row, hm, ["Fee Requirement", "Fee Requirement (Mandatory/Optional)", "Requirement", "Optional (Yes/No)", "Optional"]),
        ).toLowerCase();
        const isOptional = reqText === "optional" || reqText === "yes" || reqText === "true" || reqText === "1";
        parsedSheets.feeStructure.push({
          feeName,
          className,
          amount,
          isOptional,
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
      rows.slice(1).forEach((row, idx) => {
        const fullName = cleanStr(cellByAliases(row, hm, ["Full Name", "Student Name", "Name", "Student"]));
        const className = cleanStr(cellByAliases(row, hm, ["Class Name", "Class"])) || "Unassigned";
        if (!fullName) {
          invalidStudentRows += 1;
          totalSkippedRows += 1;
          return;
        }
        const admissionNumber = cleanStr(cellByAliases(row, hm, ["Admission No", "Prem", "ID", "Admission Number"]));
        const rowKey = `st_${idx}_${normHeaderKey(admissionNumber || fullName) || idx}`;

        parsedSheets.students.push({
          rowKey,
          fullName: capitalizeWords(fullName),
          sex: capitalizeWords(cellByAliases(row, hm, ["Sex", "Gender"])),
          admissionNumber,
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
          paidDate: paidDateObj ? formatDateYmd(paidDateObj) : `${targetYear}-01-15`,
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
  }

  const sheetsSummary = [
    { key: "classes", label: "Classes", count: parsedSheets.classes.length },
    { key: "routes", label: "Transport Routes", count: (parsedSheets.routes || []).length },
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
      sourceFormat === "sql"
        ? "No valid migration records found in the .sql file. Check that INSERT INTO statements match supported tables (classes, fee_structure, students, payments, etc.)."
        : "No valid migration records found. Ensure you used the School & Year Excel template and replaced/added rows under the header.",
    );
  }

  const canPromoteNextYear = resolvedTargetYear + 1 <= maxAllowedYear;

  // Evaluate required fees (Fee_Structure + DB feeTypes) vs paid amounts (Payments + DB payments)
  let feeAndPromotionAnalysis = null;
  const resolvedYearNum = Number(targetYear || meta.year || new Date().getFullYear());
  if (targetSchoolId && Number.isFinite(resolvedYearNum) && (parsedSheets.students.length > 0 || parsedSheets.payments.length > 0)) {
    try {
      const prevYearNum = resolvedYearNum - 1;
      const nextYearNum = resolvedYearNum + 1;
      const [
        classesSnap,
        feeNamesSnap,
        feeTypesSnap,
        studentsSnap,
        paymentsSnap,
        prevClassesSnap,
        prevStudentsSnap,
        nextClassesSnap,
        nextStudentsSnap,
        schoolDocSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, "classes"), where("schoolId", "==", targetSchoolId), where("year", "==", resolvedYearNum))),
        getDocs(query(collection(db, "feeNames"), where("schoolId", "==", targetSchoolId), where("year", "==", resolvedYearNum))),
        getDocs(query(collection(db, "feeTypes"), where("schoolId", "==", targetSchoolId), where("year", "==", resolvedYearNum))),
        getDocs(query(collection(db, "students"), where("schoolId", "==", targetSchoolId), where("year", "==", resolvedYearNum))),
        getDocs(query(collection(db, "payments"), where("schoolId", "==", targetSchoolId), where("year", "==", resolvedYearNum))),
        getDocs(query(collection(db, "classes"), where("schoolId", "==", targetSchoolId), where("year", "==", prevYearNum))),
        getDocs(query(collection(db, "students"), where("schoolId", "==", targetSchoolId), where("year", "==", prevYearNum))),
        getDocs(query(collection(db, "classes"), where("schoolId", "==", targetSchoolId), where("year", "==", nextYearNum))),
        getDocs(query(collection(db, "students"), where("schoolId", "==", targetSchoolId), where("year", "==", nextYearNum))),
        getDoc(doc(db, "schools", targetSchoolId)).catch(() => null),
      ]);
      const toList = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const dbClasses = toList(classesSnap);
      const dbFeeNames = toList(feeNamesSnap);
      const dbFeeTypes = toList(feeTypesSnap);
      const dbStudents = toList(studentsSnap);
      const dbPayments = toList(paymentsSnap);
      const prevClasses = toList(prevClassesSnap);
      const prevStudents = toList(prevStudentsSnap);
      const nextClasses = toList(nextClassesSnap);
      const nextStudents = toList(nextStudentsSnap);
      const schoolYears = Array.isArray(schoolDocSnap?.data?.()?.academicYears)
        ? schoolDocSnap.data().academicYears.map(Number).filter((y) => Number.isFinite(y) && y > resolvedYearNum)
        : [];
      if (nextStudents.length > 0 && !schoolYears.includes(nextYearNum)) {
        schoolYears.push(nextYearNum);
      }
      if (schoolYears.length > 0) {
        const sortedLater = Array.from(new Set(schoolYears)).sort((a, b) => a - b);
        warnings.push(
          `Chronological Order Notice: This school already has records in later academic year(s) (${sortedLater.join(", ")}). Start migrating from the earliest/previous year first and move forward so promotions link cleanly.`,
        );
      }

      // Build simulated classes (DB + incoming)
      const simClassByKey = new Map();
      let simMaxIdx = -1;
      dbClasses.forEach((c) => {
        const k = normKey(c.name);
        if (k) simClassByKey.set(k, { ...c });
        const idx = Number(c.classIndex);
        if (Number.isFinite(idx) && idx > simMaxIdx) simMaxIdx = idx;
      });
      const ensureSimClass = (name, preferredIndex = null) => {
        const k = normKey(name || "Unassigned");
        if (simClassByKey.has(k)) {
          const existing = simClassByKey.get(k);
          if (Number.isFinite(preferredIndex)) existing.classIndex = preferredIndex;
          return existing;
        }
        const idx = Number.isFinite(preferredIndex) ? preferredIndex : (simMaxIdx += 1);
        if (idx > simMaxIdx) simMaxIdx = idx;
        const created = { id: `sim_cls_${k}`, name: cleanStr(name) || "Unassigned", classIndex: idx, classCode: `class${idx}` };
        simClassByKey.set(k, created);
        return created;
      };
      parsedSheets.classes.forEach((c) => ensureSimClass(c.name, c.classIndex));
      parsedSheets.feeStructure.forEach((f) => ensureSimClass(f.className));
      parsedSheets.students.forEach((s) => ensureSimClass(s.className));

      const simOrderedClasses = Array.from(simClassByKey.values()).sort(
        (a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || "")),
      );
      const dbClassById = new Map(dbClasses.map((c) => [c.id, c]));
      const dbFeeNameById = new Map(dbFeeNames.map((f) => [f.id, f]));

      // Build simulated feeTypes strictly from Fee_Structure + existing DB feeTypes for this year
      const simFeesByClassAndName = new Map();
      const simFeesByClassKey = new Map();
      const setSimFee = (className, feeName, amount, extra = {}) => {
        const clsKey = normKey(className);
        const feeKey = normKey(feeName);
        if (!clsKey || !feeKey) return null;
        const mapKey = `${clsKey}|${feeKey}`;
        const prev = simFeesByClassAndName.get(mapKey);
        const item = {
          ...(prev || {}),
          ...extra,
          classKey: clsKey,
          name: cleanStr(feeName),
          amount: Number(amount || 0),
        };
        simFeesByClassAndName.set(mapKey, item);
        return item;
      };
      dbFeeTypes.forEach((ft) => {
        const clsName = dbClassById.get(ft.classId)?.name || ft.className || "";
        const fnName = dbFeeNameById.get(ft.feeNameId)?.name || ft.name || "";
        setSimFee(clsName, fnName, ft.amount, {
          id: ft.id,
          assignRoutes: Boolean(ft.assignRoutes),
          isOptional: feeIsOptional(ft, dbFeeNameById),
        });
      });
      parsedSheets.feeStructure.forEach((row) => {
        setSimFee(row.className, row.feeName, row.amount, {
          assignRoutes: Boolean(row.assignRoutes),
          isOptional: Boolean(row.isOptional),
        });
      });
      simFeesByClassAndName.forEach((item) => {
        if (!simFeesByClassKey.has(item.classKey)) simFeesByClassKey.set(item.classKey, []);
        simFeesByClassKey.get(item.classKey).push(item);
      });

      // Indexes for existing targetYear and nextYear students
      const dbStudentByAdm = new Map();
      const dbStudentByNameClass = new Map();
      const dbStudentByName = new Map();
      dbStudents.forEach((s) => {
        const adm = cleanStr(s.admissionNumber);
        if (adm && adm !== "0") dbStudentByAdm.set(normKey(adm), s);
        const clsName = dbClassById.get(s.classId)?.name || s.className || "";
        dbStudentByNameClass.set(`${normKey(s.fullName)}|${normKey(clsName)}`, s);
        if (!dbStudentByName.has(normKey(s.fullName))) dbStudentByName.set(normKey(s.fullName), s);
      });

      const prevClassById = new Map(prevClasses.map((c) => [c.id, c]));
      const prevStudentById = new Map();
      const prevStudentByAdm = new Map();
      const prevStudentByName = new Map();
      prevStudents.forEach((s) => {
        prevStudentById.set(s.id, s);
        const adm = cleanStr(s.admissionNumber);
        if (adm && adm !== "0") prevStudentByAdm.set(normKey(adm), s);
        const nk = normKey(s.fullName);
        if (nk && !prevStudentByName.has(nk)) prevStudentByName.set(nk, s);
      });

      const nextPromotedFromIdSet = new Set();
      const nextStudentByAdm = new Map();
      const nextStudentByName = new Map();
      const nextClassById = new Map(nextClasses.map((c) => [c.id, c]));
      nextStudents.forEach((ns) => {
        if (ns.promotedFromStudentId) nextPromotedFromIdSet.add(ns.promotedFromStudentId);
        const adm = cleanStr(ns.admissionNumber);
        if (adm && adm !== "0") nextStudentByAdm.set(normKey(adm), ns);
        const nk = normKey(ns.fullName);
        if (nk && !nextStudentByName.has(nk)) nextStudentByName.set(nk, ns);
      });
      const orderedNextClasses = [...nextClasses].sort(
        (a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || "")),
      );
      const matchAdmOrName = (admKey, fullName, byAdm, byName) => {
        if (admKey && byAdm.has(admKey)) return byAdm.get(admKey);
        const candidate = byName.get(normKey(fullName));
        if (!candidate) return null;
        const candAdm = cleanStr(candidate.admissionNumber);
        const normCandAdm = candAdm && candAdm !== "0" ? normKey(candAdm) : "";
        if (admKey && normCandAdm && admKey !== normCandAdm) return null;
        return candidate;
      };

      // Build student evaluation list: uploaded Students sheet, or DB students referenced in Payments sheet
      const evalStudents = [...parsedSheets.students];
      if (evalStudents.length === 0 && parsedSheets.payments.length > 0) {
        const seenDbIds = new Set();
        parsedSheets.payments.forEach((p) => {
          const adm = p.admissionNumber && p.admissionNumber !== "0" ? normKey(p.admissionNumber) : "";
          const matchedDb =
            (adm && dbStudentByAdm.get(adm))
            || (p.studentName && p.className && dbStudentByNameClass.get(`${normKey(p.studentName)}|${normKey(p.className)}`))
            || (p.studentName && dbStudentByName.get(normKey(p.studentName)))
            || null;
          if (matchedDb && !seenDbIds.has(matchedDb.id)) {
            seenDbIds.add(matchedDb.id);
            const clsName = dbClassById.get(matchedDb.classId)?.name || matchedDb.className || p.className || "Unassigned";
            ensureSimClass(clsName);
            evalStudents.push({
              rowKey: `db_${matchedDb.id}`,
              fullName: matchedDb.fullName || p.studentName,
              sex: matchedDb.sex || "",
              admissionNumber: matchedDb.admissionNumber || "",
              className: clsName,
              stream: matchedDb.stream || "A",
              routeName: matchedDb.routeName || "",
              guardianName: matchedDb.guardianName || "",
              phone: matchedDb.phone || "",
              status: matchedDb.status === "inactive" ? "inactive" : "active",
            });
          }
        });
      }

      if (evalStudents.length > 0) {
        // Match each incoming payment deterministically to its student (same order as executeSchoolYearExcelMigration)
        const evalByAdm = new Map();
        const evalByNameClass = new Map();
        const evalByName = new Map();
        evalStudents.forEach((row) => {
          const adm = row.admissionNumber && row.admissionNumber !== "0" ? normKey(row.admissionNumber) : "";
          if (adm && !evalByAdm.has(adm)) evalByAdm.set(adm, row.rowKey);
          const nc = `${normKey(row.fullName)}|${normKey(row.className)}`;
          if (!evalByNameClass.has(nc)) evalByNameClass.set(nc, row.rowKey);
          const n = normKey(row.fullName);
          if (n && !evalByName.has(n)) evalByName.set(n, row.rowKey);
        });

        const incomingPaymentsByRowKey = new Map();
        parsedSheets.payments.forEach((p) => {
          const adm = p.admissionNumber && p.admissionNumber !== "0" ? normKey(p.admissionNumber) : "";
          let matchedRowKey = (adm && evalByAdm.get(adm)) || "";
          if (!matchedRowKey && p.studentName && p.className) {
            matchedRowKey = evalByNameClass.get(`${normKey(p.studentName)}|${normKey(p.className)}`) || "";
          }
          if (!matchedRowKey && p.studentName) {
            matchedRowKey = evalByName.get(normKey(p.studentName)) || "";
          }
          if (!matchedRowKey) return;
          if (!incomingPaymentsByRowKey.has(matchedRowKey)) incomingPaymentsByRowKey.set(matchedRowKey, []);
          incomingPaymentsByRowKey.get(matchedRowKey).push(p);
        });

        const dbFeeTypeById = new Map(dbFeeTypes.map((ft) => [ft.id, ft]));
        const dbPaymentsByStudentId = new Map();
        dbPayments.forEach((p) => {
          if (!p.studentId) return;
          if (!dbPaymentsByStudentId.has(p.studentId)) dbPaymentsByStudentId.set(p.studentId, []);
          dbPaymentsByStudentId.get(p.studentId).push(p);
        });

        const studentAssessments = [];
        let clearedCount = 0;
        let partialOrUnpaidCount = 0;
        let noFeeConfigCount = 0;
        let promotedFromPriorCount = 0;
        let alreadyPromotedCount = 0;
        let eligibleToPromoteCount = 0;

        evalStudents.forEach((row) => {
          const admKey = row.admissionNumber && row.admissionNumber !== "0" ? normKey(row.admissionNumber) : "";
          const clsKey = normKey(row.className);
          const nameClsKey = `${normKey(row.fullName)}|${clsKey}`;
          const existingStudent =
            (admKey && dbStudentByAdm.get(admKey))
            || dbStudentByNameClass.get(nameClsKey)
            || null;

          const simCls = simClassByKey.get(clsKey);
          const rawClassFees = [...(simFeesByClassKey.get(clsKey) || [])];

          const assignedSet = Array.isArray(existingStudent?.assignedFeeTypeIds)
            ? new Set(existingStudent.assignedFeeTypeIds)
            : null;
          const applicableFees = rawClassFees
            .filter((ft) => {
              if (existingStudent && ft.id && studentFeeSuspension(existingStudent, ft.id)) return false;
              if (!ft.isOptional) return true;
              return Boolean(assignedSet && ft.id && assignedSet.has(ft.id));
            })
            .map((ft) => ({
              ...ft,
              amount: existingStudent && ft.id ? feeAmountForStudent(ft, existingStudent) : Number(ft.amount || 0),
            }))
            .filter((ft) => Number(ft.amount || 0) > 0);

          const mandatoryRequiredFee = applicableFees
            .filter((ft) => !ft.isOptional)
            .reduce((sum, ft) => sum + Number(ft.amount || 0), 0);
          const requiredFee = applicableFees.reduce((sum, ft) => sum + Number(ft.amount || 0), 0);

          const matchedIncoming = incomingPaymentsByRowKey.get(row.rowKey) || [];
          const dbPayQueues = new Map();
          const remainingDbPays = [];
          const existingPays = existingStudent ? (dbPaymentsByStudentId.get(existingStudent.id) || []) : [];
          existingPays.forEach((p) => {
            const ft = dbFeeTypeById.get(p.feeTypeId);
            const fnKey = normKey(p.feeTypeName || dbFeeNameById.get(ft?.feeNameId)?.name || ft?.name || "");
            const ymd = formatDateYmd(p.paidAt || p.createdAt);
            const receipt = normKey(p.receiptNo);
            const sig = receipt
              ? `rcp:${fnKey}|${receipt}|${Number(p.amount || 0)}`
              : `dt:${fnKey}|${ymd}|${Number(p.amount || 0)}`;
            const entry = { sig, amount: Number(p.amount || 0), consumed: false };
            remainingDbPays.push(entry);
            if (!dbPayQueues.has(sig)) dbPayQueues.set(sig, []);
            dbPayQueues.get(sig).push(entry);
          });
          let totalPaid = 0;
          matchedIncoming.forEach((p) => {
            const fnKey = normKey(p.feeTypeName);
            const receipt = normKey(p.receiptNo);
            const sig = receipt
              ? `rcp:${fnKey}|${receipt}|${Number(p.amount || 0)}`
              : `dt:${fnKey}|${p.paidDate}|${Number(p.amount || 0)}`;
            const queue = dbPayQueues.get(sig);
            const matchedDb = queue && queue.length > 0 ? queue.shift() : null;
            if (matchedDb) {
              matchedDb.consumed = true;
            }
            totalPaid += Number(p.amount || 0);
          });
          remainingDbPays.forEach((entry) => {
            if (!entry.consumed) totalPaid += entry.amount;
          });
          const effectiveRequiredFee = mandatoryRequiredFee > 0 && totalPaid >= mandatoryRequiredFee && requiredFee > totalPaid
            ? applicableFees.reduce((sum, ft) => sum + (!ft.isOptional ? Number(ft.amount || 0) : 0), 0)
            : requiredFee;
          const balance = Math.max(effectiveRequiredFee - totalPaid, 0);
          const hasConfiguredFees = applicableFees.length > 0 && effectiveRequiredFee > 0;
          const feeCompleted = hasConfiguredFees && balance <= 0;

          // Auto-detect if this student existed in previous year (by ID link, Admission No, or same Full Name)
          const matchedPrevStudent =
            (existingStudent?.promotedFromStudentId && prevStudentById.get(existingStudent.promotedFromStudentId))
            || matchAdmOrName(admKey, row.fullName, prevStudentByAdm, prevStudentByName)
            || null;
          const promotedFromPrior = Boolean(
            existingStudent?.promotedFromStudentId
            || Number(existingStudent?.promotedFromYear || 0) > 0
            || matchedPrevStudent,
          );
          const resolvedPriorYear = Number(existingStudent?.promotedFromYear || 0)
            || (matchedPrevStudent ? Number(matchedPrevStudent.year || prevYearNum) : (promotedFromPrior ? prevYearNum : 0));
          const resolvedPriorClassName = cleanStr(existingStudent?.promotedFromClassName)
            || (matchedPrevStudent ? (prevClassById.get(matchedPrevStudent.classId)?.name || matchedPrevStudent.className || "") : "");

          // Next year already-promoted check (by ID link, Admission No, or same Full Name)
          const matchedNextStudent =
            (existingStudent && nextStudents.find((ns) => ns.promotedFromStudentId === existingStudent.id))
            || matchAdmOrName(admKey, row.fullName, nextStudentByAdm, nextStudentByName)
            || null;
          const alreadyPromotedToNext = Boolean(
            (existingStudent && nextPromotedFromIdSet.has(existingStudent.id))
            || matchedNextStudent,
          );
          const actualNextClassName = matchedNextStudent ? (nextClassById.get(matchedNextStudent.classId)?.name || "") : "";

          // Suggest next class name automatically from class order
          const currentOrder = simCls ? classOrderValue(simCls) : Number.MAX_SAFE_INTEGER;
          const curSimIdx = simOrderedClasses.findIndex((c) => normKey(c.name) === clsKey);
          const nextFromNextYear = currentOrder !== Number.MAX_SAFE_INTEGER
            ? orderedNextClasses.find((c) => classOrderValue(c) > currentOrder)
            : null;
          const nextFromSim = curSimIdx >= 0 && curSimIdx + 1 < simOrderedClasses.length
            ? simOrderedClasses[curSimIdx + 1]
            : null;
          const suggestedNextClassName =
            actualNextClassName
            || nextFromNextYear?.name
            || nextFromSim?.name
            || "";

          const feeStatus = !hasConfiguredFees
            ? "No Fees Configured"
            : feeCompleted && alreadyPromotedToNext
              ? "Paid & Promoted"
              : feeCompleted
                ? "Paid (Cleared)"
                : totalPaid > 0
                  ? "Partial"
                  : "Unpaid";

          const isActive = row.status !== "inactive";
          const eligibleForPromotion = canPromoteNextYear && isActive && feeCompleted && !alreadyPromotedToNext;

          if (!hasConfiguredFees) noFeeConfigCount += 1;
          else if (feeCompleted) clearedCount += 1;
          else partialOrUnpaidCount += 1;

          if (promotedFromPrior) promotedFromPriorCount += 1;
          if (alreadyPromotedToNext) alreadyPromotedCount += 1;
          if (eligibleForPromotion) eligibleToPromoteCount += 1;

          studentAssessments.push({
            rowKey: row.rowKey,
            fullName: row.fullName,
            admissionNumber: row.admissionNumber,
            className: row.className,
            stream: row.stream,
            status: row.status,
            requiredFee,
            totalPaid,
            balance,
            feeStatus,
            feeCompleted,
            promotedFromPrior,
            promotedFromYear: resolvedPriorYear || null,
            promotedFromClassName: resolvedPriorClassName,
            alreadyPromotedToNext,
            actualNextClassName,
            eligibleForPromotion,
            suggestedNextClassName,
          });
        });

        const classNameChoices = Array.from(
          new Set([
            ...orderedNextClasses.map((c) => c.name).filter(Boolean),
            ...simOrderedClasses.map((c) => c.name).filter(Boolean),
          ]),
        );

        feeAndPromotionAnalysis = {
          targetYear: resolvedYearNum,
          prevYear: prevYearNum,
          nextYear: nextYearNum,
          canPromoteNextYear,
          maxAllowedYear,
          totalStudentsEvaluated: studentAssessments.length,
          clearedCount,
          partialOrUnpaidCount,
          noFeeConfigCount,
          promotedFromPriorCount,
          alreadyPromotedCount,
          eligibleToPromoteCount,
          classNameChoices,
          studentAssessments,
        };
      }
    } catch {
      feeAndPromotionAnalysis = null;
    }
  }

  return {
    filename: file.name,
    sourceFormat,
    meta,
    sheetsSummary,
    parsedSheets,
    warnings,
    totalValidRows,
    totalSkippedRows,
    feeAndPromotionAnalysis,
  };
}

export const inspectSchoolYearMigration = inspectSchoolYearExcelMigration;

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
  promotionOptions = null,
  onProgress,
}) {
  if (!preview?.parsedSheets) throw new Error("Inspect an Excel or SQL migration file before importing.");
  const schoolId = cleanStr(targetSchoolId);
  const year = Number(targetYear);
  const currentCalYear = new Date().getFullYear();
  const maxAllowedYear = currentCalYear + 1;
  const sourceTag = preview.sourceFormat === "sql" ? "sql_migration" : "excel_migration";
  if (!schoolId) throw new Error("Select a target school first.");
  if (!Number.isFinite(year) || year < 2000 || year > 2100) {
    throw new Error("Enter a valid target academic year.");
  }
  if (year > maxAllowedYear) {
    throw new Error(
      `Cannot import migration for academic year ${year}. The system supports up to one year ahead of ${currentCalYear} (maximum ${maxAllowedYear}).`,
    );
  }

  const prevYear = year - 1;
  const nextYear = year + 1;
  const canPromoteNextYear = nextYear <= maxAllowedYear;
  const shouldPromoteCleared = Boolean(
    canPromoteNextYear && promotionOptions?.enabled && Array.isArray(promotionOptions?.selectedKeys) && promotionOptions.selectedKeys.length > 0,
  );
  const selectedPromoteKeySet = new Set(promotionOptions?.selectedKeys || []);
  const promotionClassByKey = promotionOptions?.targetClassesByKey || {};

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
    prevClassesSnap,
    prevStudentsSnap,
    nextClassesSnap,
    nextStudentsSnap,
    schoolDocSnap,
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
    getDocs(query(collection(db, "classes"), where("schoolId", "==", schoolId), where("year", "==", prevYear))),
    getDocs(query(collection(db, "students"), where("schoolId", "==", schoolId), where("year", "==", prevYear))),
    shouldPromoteCleared ? getDocs(query(collection(db, "classes"), where("schoolId", "==", schoolId), where("year", "==", nextYear))) : Promise.resolve({ docs: [] }),
    shouldPromoteCleared ? getDocs(query(collection(db, "students"), where("schoolId", "==", schoolId), where("year", "==", nextYear))) : Promise.resolve({ docs: [] }),
    getDoc(doc(db, "schools", schoolId)).catch(() => null),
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
  const prevClasses = toList(prevClassesSnap);
  const prevStudents = toList(prevStudentsSnap);
  const existingNextClasses = toList(nextClassesSnap);
  const existingNextStudents = toList(nextStudentsSnap);
  const existingEmployees = toList(employeesSnap);
  const existingPayrollSettings = toList(payrollSettingsSnap);
  const existingLoans = toList(payrollLoansSnap);
  const existingPayrolls = toList(payrollsSnap);

  const prevClassById = new Map(prevClasses.map((c) => [c.id, c]));
  const prevStudentByAdm = new Map();
  const prevStudentByName = new Map();
  prevStudents.forEach((s) => {
    const adm = cleanStr(s.admissionNumber);
    if (adm && adm !== "0") prevStudentByAdm.set(normKey(adm), s);
    const nk = normKey(s.fullName);
    if (nk && !prevStudentByName.has(nk)) prevStudentByName.set(nk, s);
  });
  const matchPrevStudent = (admKey, fullName) => {
    if (admKey && prevStudentByAdm.has(admKey)) return prevStudentByAdm.get(admKey);
    const candidate = prevStudentByName.get(normKey(fullName));
    if (!candidate) return null;
    const candAdm = cleanStr(candidate.admissionNumber);
    const normCandAdm = candAdm && candAdm !== "0" ? normKey(candAdm) : "";
    if (admKey && normCandAdm && admKey !== normCandAdm) return null;
    return candidate;
  };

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

  const existingPayQueues = new Map();
  const unconsumedExistingPayments = new Map(existingPayments.map((p) => [p.id, p]));
  const finalPaymentsList = [];
  existingPayments.forEach((p) => {
    const ymd = formatDateYmd(p.paidAt || p.createdAt);
    const receipt = normKey(p.receiptNo);
    const key = receipt
      ? `rcp:${p.studentId}|${p.feeTypeId}|${receipt}|${Number(p.amount || 0)}`
      : `dt:${p.studentId}|${p.feeTypeId}|${ymd}|${Number(p.amount || 0)}`;
    if (!existingPayQueues.has(key)) existingPayQueues.set(key, []);
    existingPayQueues.get(key).push(p);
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
    promotedStudents: { created: 0, updated: 0, skipped: 0 },
    payrollEmployees: { created: 0, updated: 0, skipped: 0 },
    payrollSettings: { created: 0, updated: 0, skipped: 0 },
    payrollLoans: { created: 0, updated: 0, skipped: 0 },
    payrolls: { created: 0, updated: 0, skipped: 0 },
  };
  const importedStudentsByRowKey = new Map();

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
        importedVia: sourceTag,
        createdAt: serverTimestamp(),
      });
    });
    counts.classes.created += 1;
    return created;
  }

  function ensureFeeName(name, amount, assignRoutes = false, periodsText = "", isOptional = false) {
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
            isOptional: Boolean(isOptional || existing.isOptional),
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
      isOptional: Boolean(isOptional),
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
        importedVia: sourceTag,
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
        importedVia: sourceTag,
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
    const fn = ensureFeeName(row.feeName, row.amount, row.assignRoutes, row.periodsText, row.isOptional);
    const bank = ensureFeeBank(fn, row.bankName, row.accountName, row.accountNo);
    const ftKey = `${fn.id}|${cls.id}`;
    const existingFt = feeTypeByFeeAndClass.get(ftKey);
    const payload = {
      feeNameId: fn.id,
      name: fn.name,
      assignRoutes: Boolean(row.assignRoutes || fn.assignRoutes),
      isOptional: Boolean(row.isOptional || fn.isOptional),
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
          importedVia: sourceTag,
          createdAt: serverTimestamp(),
        });
      });
      counts.feeTypes.created += 1;
    }
  });

  // 2b. Routes for target year (from SQL/Excel routes + student routeName)
  const schoolDataBase = schoolDocSnap?.exists?.() ? { id: schoolDocSnap.id, ...schoolDocSnap.data() } : null;
  const workingYearRoutes = [...schoolRoutesForYear(schoolDataBase, year)];
  const yearRouteByName = new Map(workingYearRoutes.map((r) => [normKey(r.name), r]));
  let nextYearRouteMeta = nextRouteNumberMeta(workingYearRoutes);
  let yearRoutesChanged = false;
  const ensureYearRoute = (routeName, preferredCode = "", preferredIndex = null) => {
    const cleanName = capitalizeWords(routeName);
    const k = normKey(cleanName);
    if (!k) return null;
    if (yearRouteByName.has(k)) return yearRouteByName.get(k);
    const routeIndex = Number.isFinite(preferredIndex) ? preferredIndex : nextYearRouteMeta.routeIndex;
    const routeCode = cleanStr(preferredCode) || routeNumberLabel(routeIndex);
    const createdRoute = {
      id: makeSessionId(),
      routeIndex,
      routeCode,
      name: cleanName,
      year,
      createdAt: Date.now(),
    };
    workingYearRoutes.push(createdRoute);
    yearRouteByName.set(k, createdRoute);
    if (!Number.isFinite(preferredIndex) || preferredIndex >= nextYearRouteMeta.routeIndex) {
      nextYearRouteMeta = nextRouteNumberMeta(workingYearRoutes);
    }
    yearRoutesChanged = true;
    return createdRoute;
  };
  (preview.parsedSheets.routes || []).forEach((r) => {
    ensureYearRoute(r.name, r.routeCode, r.routeIndex);
  });

  // 3. Students
  reportProgress(42, "Preparing students...");
  const importedStudentIdsSet = new Set();
  preview.parsedSheets.students.forEach((row, idx) => {
    const cls = ensureClass(row.className);
    const matchedYearRoute = row.routeName ? ensureYearRoute(row.routeName) : null;
    const premKey = row.admissionNumber && row.admissionNumber !== "0" ? normKey(row.admissionNumber) : "";
    const nameClassKey = `${normKey(row.fullName)}|${cls.id}`;
    const existingStudent = (premKey && studentByPrem.get(premKey)) || studentByNameClass.get(nameClassKey);

    // Auto-recognize if this student existed in previous year (by Admission No or same Full Name)
    const matchedPrevStudent = matchPrevStudent(premKey, row.fullName);
    const isPromotedFromPrior = Boolean(
      existingStudent?.promotedFromStudentId
      || Number(existingStudent?.promotedFromYear || 0) > 0
      || matchedPrevStudent,
    );
    const promotionMeta = isPromotedFromPrior
      ? {
          promotedFromStudentId: existingStudent?.promotedFromStudentId || matchedPrevStudent?.id || "",
          promotedFromYear: Number(existingStudent?.promotedFromYear || 0) || Number(matchedPrevStudent?.year || prevYear),
          promotedFromClassName:
            cleanStr(existingStudent?.promotedFromClassName)
            || (matchedPrevStudent ? (prevClassById.get(matchedPrevStudent.classId)?.name || matchedPrevStudent.className || "") : ""),
        }
      : {};

    const payload = {
      fullName: row.fullName,
      admissionNumber: row.admissionNumber,
      oldSystemId: row.admissionNumber,
      sex: row.sex,
      classId: cls.id,
      stream: row.stream || "A",
      guardianName: row.guardianName,
      phone: row.phone,
      routeName: matchedYearRoute?.name || row.routeName,
      ...(matchedYearRoute ? { routeId: matchedYearRoute.id, routeCode: matchedYearRoute.routeCode } : {}),
      status: row.status || "active",
      schoolId,
      year,
      ...promotionMeta,
    };

    const rowKey = row.rowKey || `st_${idx}_${normHeaderKey(row.admissionNumber || row.fullName) || idx}`;
    if (existingStudent) {
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "students", existingStudent.id), {
            ...payload,
            ...(isPromotedFromPrior && !existingStudent.promotedAt ? { promotedAt: serverTimestamp() } : {}),
            updatedAt: serverTimestamp(),
          });
        });
        Object.assign(existingStudent, payload);
        counts.students.updated += 1;
      } else {
        counts.students.skipped += 1;
      }
      importedStudentIdsSet.add(existingStudent.id);
      importedStudentsByRowKey.set(rowKey, { student: existingStudent, classObj: cls, row });
    } else {
      const ref = doc(collection(db, "students"));
      const createdStudent = { id: ref.id, ...payload };
      if (premKey) studentByPrem.set(premKey, createdStudent);
      studentByNameClass.set(nameClassKey, createdStudent);
      if (!studentByName.has(normKey(row.fullName))) studentByName.set(normKey(row.fullName), createdStudent);
      ops.push((batch) => {
        batch.set(ref, {
          ...payload,
          ...(isPromotedFromPrior ? { promotedAt: serverTimestamp() } : {}),
          routeId: matchedYearRoute?.id || "",
          routeCode: matchedYearRoute?.routeCode || "",
          importedFrom: preview.filename,
          importedVia: sourceTag,
          createdAt: serverTimestamp(),
        });
      });
      counts.students.created += 1;
      importedStudentIdsSet.add(createdStudent.id);
      importedStudentsByRowKey.set(rowKey, { student: createdStudent, classObj: cls, row });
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
          importedVia: sourceTag,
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

    if (!importedStudentIdsSet.has(student.id)) {
      importedStudentIdsSet.add(student.id);
      importedStudentsByRowKey.set(`db_${student.id}`, {
        student,
        classObj: targetClass,
        row: { rowKey: `db_${student.id}`, fullName: student.fullName, className: targetClass.name },
      });
    }

    let feeType = feeTypeByClassAndName.get(`${targetClass.id}|${normKey(row.feeTypeName)}`);
    if (!feeType) {
      const fn = ensureFeeName(row.feeTypeName, row.amount);
      const ftRef = doc(collection(db, "feeTypes"));
      feeType = {
        id: ftRef.id,
        feeNameId: fn.id,
        name: fn.name,
        assignRoutes: Boolean(fn.assignRoutes),
        isOptional: Boolean(fn.isOptional),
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
          importedVia: sourceTag,
          createdAt: serverTimestamp(),
        });
      });
      counts.feeTypes.created += 1;
    }

    const receiptNorm = normKey(row.receiptNo);
    const dedupKey = receiptNorm
      ? `rcp:${student.id}|${feeType.id}|${receiptNorm}|${row.amount}`
      : `dt:${student.id}|${feeType.id}|${row.paidDate}|${row.amount}`;
    const existingQueue = existingPayQueues.get(dedupKey);
    const existingPay = existingQueue && existingQueue.length > 0 ? existingQueue.shift() : null;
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
      unconsumedExistingPayments.delete(existingPay.id);
      if (mode === "merge") {
        ops.push((batch) => {
          batch.update(doc(db, "payments", existingPay.id), {
            ...payPayload,
            updatedAt: serverTimestamp(),
          });
        });
        finalPaymentsList.push({ id: existingPay.id, ...payPayload });
        counts.payments.updated += 1;
      } else {
        finalPaymentsList.push(existingPay);
        counts.payments.skipped += 1;
      }
    } else {
      const ref = doc(collection(db, "payments"));
      finalPaymentsList.push({ id: ref.id, ...payPayload });
      ops.push((batch) => {
        batch.set(ref, {
          ...payPayload,
          importedFrom: preview.filename,
          importedVia: sourceTag,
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
          importedVia: sourceTag,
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
          importedVia: sourceTag,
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
        importedVia: sourceTag,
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
          importedVia: sourceTag,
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
          importedVia: sourceTag,
          createdAt: serverTimestamp(),
          createdBy: profile?.uid || "",
        });
      });
      counts.payrolls.created += 1;
    }
  });

  // 9. Optional Promotion of Fee-Cleared Students to Next Academic Year
  let promotedCount = 0;
  if (shouldPromoteCleared && importedStudentsByRowKey.size > 0) {
    reportProgress(87, `Evaluating fee-cleared students for promotion to ${nextYear}...`);

    const finalFeeTypesByClassId = new Map();
    feeTypeByFeeAndClass.forEach((ft) => {
      if (!ft.classId) return;
      if (!finalFeeTypesByClassId.has(ft.classId)) finalFeeTypesByClassId.set(ft.classId, []);
      finalFeeTypesByClassId.get(ft.classId).push(ft);
    });

    const finalPaidByStudentId = new Map();
    [...unconsumedExistingPayments.values(), ...finalPaymentsList].forEach((p) => {
      if (!p.studentId) return;
      finalPaidByStudentId.set(p.studentId, (finalPaidByStudentId.get(p.studentId) || 0) + Number(p.amount || 0));
    });

    const nextClassByName = new Map();
    let nextMaxClassIndex = -1;
    existingNextClasses.forEach((c) => {
      const k = normKey(c.name);
      if (k) nextClassByName.set(k, c);
      const idx = Number(c.classIndex);
      if (Number.isFinite(idx) && idx > nextMaxClassIndex) nextMaxClassIndex = idx;
    });
    const nextPromotedFromIdSet = new Set(existingNextStudents.map((ns) => ns.promotedFromStudentId).filter(Boolean));
    const nextStudentByAdm = new Map();
    const nextStudentByName = new Map();
    existingNextStudents.forEach((ns) => {
      const adm = cleanStr(ns.admissionNumber);
      if (adm && adm !== "0") nextStudentByAdm.set(normKey(adm), ns);
      const nk = normKey(ns.fullName);
      if (nk && !nextStudentByName.has(nk)) nextStudentByName.set(nk, ns);
    });

    const schoolData = schoolDocSnap?.exists?.() ? { id: schoolDocSnap.id, ...schoolDocSnap.data() } : null;
    const currentYearRoutes = schoolRoutesForYear(schoolData, year);
    const workingNextRoutes = [...schoolRoutesForYear(schoolData, nextYear)];
    let nextRouteIdx = nextRouteNumberMeta(workingNextRoutes).routeIndex;
    let schoolRoutesChanged = false;

    const ensureNextYearClass = (className, fallbackOrder = null) => {
      const cleanName = cleanStr(className);
      if (!cleanName) return null;
      const k = normKey(cleanName);
      if (nextClassByName.has(k)) return nextClassByName.get(k);
      const assignedIndex = Number.isFinite(fallbackOrder) ? fallbackOrder : (nextMaxClassIndex += 1);
      if (assignedIndex > nextMaxClassIndex) nextMaxClassIndex = assignedIndex;
      const ref = doc(collection(db, "classes"));
      const created = {
        id: ref.id,
        name: cleanName,
        classCode: `class${assignedIndex}`,
        classIndex: assignedIndex,
        schoolId,
        year: nextYear,
      };
      nextClassByName.set(k, created);
      ops.push((batch) => {
        batch.set(ref, {
          name: created.name,
          classCode: created.classCode,
          classIndex: created.classIndex,
          schoolId,
          year: nextYear,
          academicYear: nextYear,
          importedVia: "excel_migration_promotion",
          createdAt: serverTimestamp(),
        });
      });
      return created;
    };

    const resolveNextYearRoute = (student) => {
      if (!student?.routeId && !student?.routeName) return null;
      const existing = resolveStudentRoute(student, workingNextRoutes, currentYearRoutes);
      if (existing) return existing;
      const sourceRoute = student.routeId ? currentYearRoutes.find((r) => r.id === student.routeId) : null;
      const routeName = cleanStr(sourceRoute?.name || student.routeName);
      if (!routeName) return null;
      const createdRoute = {
        id: makeSessionId(),
        routeIndex: nextRouteIdx,
        routeCode: routeNumberLabel(nextRouteIdx),
        name: routeName,
        year: nextYear,
        copiedFromYear: year,
        copiedFromRouteId: sourceRoute?.id || student.routeId || "",
        createdAt: Date.now(),
      };
      workingNextRoutes.push(createdRoute);
      nextRouteIdx += 1;
      schoolRoutesChanged = true;
      return createdRoute;
    };

    importedStudentsByRowKey.forEach(({ student, classObj, row }, rowKey) => {
      if (!selectedPromoteKeySet.has(rowKey)) return;
      if (!student || student.status === "inactive") return;

      const premKey = student.admissionNumber && student.admissionNumber !== "0" ? normKey(student.admissionNumber) : "";
      const nameCandidate = nextStudentByName.get(normKey(student.fullName));
      const candAdm = cleanStr(nameCandidate?.admissionNumber);
      const normCandAdm = candAdm && candAdm !== "0" ? normKey(candAdm) : "";
      const matchedNextByName = Boolean(nameCandidate && (!premKey || !normCandAdm || premKey === normCandAdm));
      if (nextPromotedFromIdSet.has(student.id) || (premKey && nextStudentByAdm.has(premKey)) || matchedNextByName) {
        counts.promotedStudents.skipped += 1;
        return;
      }

      // Strict server/import-time fee completion verification
      const classFees = finalFeeTypesByClassId.get(student.classId || classObj.id) || [];
      const assignedSet = Array.isArray(student.assignedFeeTypeIds) ? new Set(student.assignedFeeTypeIds) : null;
      const applicableFees = classFees
        .filter((ft) => {
          if (studentFeeSuspension(student, ft.id)) return false;
          const opt = feeIsOptional(ft, feeNameById);
          if (!opt) return true;
          return Boolean(assignedSet && assignedSet.has(ft.id));
        })
        .map((ft) => ({ ...ft, amount: feeAmountForStudent(ft, student), isOptional: feeIsOptional(ft, feeNameById) }))
        .filter((ft) => Number(ft.amount || 0) > 0);
      const requiredMandatory = applicableFees
        .filter((ft) => !ft.isOptional)
        .reduce((sum, ft) => sum + Number(ft.amount || 0), 0);
      const requiredTotal = applicableFees.reduce((sum, ft) => sum + Number(ft.amount || 0), 0);
      const paidTotal = finalPaidByStudentId.get(student.id) || 0;
      const effectiveRequired = requiredMandatory > 0 && paidTotal >= requiredMandatory && requiredTotal > paidTotal
        ? requiredMandatory
        : requiredTotal;
      if (effectiveRequired <= 0 || paidTotal < effectiveRequired) {
        counts.promotedStudents.skipped += 1;
        return;
      }

      const targetClassName = cleanStr(promotionClassByKey[rowKey]);
      if (!targetClassName) {
        counts.promotedStudents.skipped += 1;
        return;
      }
      const nextCls = ensureNextYearClass(targetClassName);
      if (!nextCls) {
        counts.promotedStudents.skipped += 1;
        return;
      }

      const matchedNextRoute = resolveNextYearRoute(student);
      const promoRef = doc(collection(db, "students"));
      const promoPayload = {
        ...studentPromotionPayload(student, nextCls.id, nextYear, matchedNextRoute),
        promotedFromClassName: classObj?.name || "",
        importedVia: "excel_migration_promotion",
      };
      ops.push((batch) => {
        batch.set(promoRef, promoPayload);
      });
      nextPromotedFromIdSet.add(student.id);
      if (premKey) nextStudentByAdm.set(premKey, { id: promoRef.id, ...promoPayload });
      if (normKey(student.fullName)) nextStudentByName.set(normKey(student.fullName), { id: promoRef.id, ...promoPayload });
      counts.promotedStudents.created += 1;
      promotedCount += 1;
    });

    if (promotedCount > 0 && schoolData) {
      const currentAcademicYears = Array.isArray(schoolData.academicYears) ? schoolData.academicYears.map(Number) : [];
      const needYearUpdate = !currentAcademicYears.includes(nextYear);
      if (needYearUpdate || schoolRoutesChanged) {
        const nextSchoolPatch = { updatedAt: serverTimestamp() };
        if (needYearUpdate) {
          nextSchoolPatch.academicYears = Array.from(new Set([...currentAcademicYears, year, nextYear])).sort((a, b) => a - b);
        }
        if (schoolRoutesChanged) {
          nextSchoolPatch.routesByYear = {
            ...(schoolData.routesByYear || {}),
            ...(yearRoutesChanged ? { [String(year)]: workingYearRoutes } : {}),
            [String(nextYear)]: workingNextRoutes,
          };
        }
        await updateDoc(doc(db, "schools", schoolId), nextSchoolPatch).catch(() => {});
      }
    }
  }

  // Ensure imported year & routes are registered on the school document so year +1 or prior years appear immediately
  if (schoolDataBase) {
    const existingAcademicYears = Array.isArray(schoolDataBase.academicYears)
      ? schoolDataBase.academicYears.map(Number).filter(Number.isFinite)
      : [];
    const needBaseYearUpdate = !existingAcademicYears.includes(year);
    const needRoutesUpdate = yearRoutesChanged && !(promotedCount > 0 && shouldPromoteCleared);
    if (needBaseYearUpdate || needRoutesUpdate) {
      const schoolPatch = { updatedAt: serverTimestamp() };
      if (needBaseYearUpdate) {
        schoolPatch.academicYears = Array.from(new Set([...existingAcademicYears, year])).sort((a, b) => a - b);
      }
      if (needRoutesUpdate) {
        schoolPatch.routesByYear = {
          ...(schoolDataBase.routesByYear || {}),
          [String(year)]: workingYearRoutes,
        };
      }
      await updateDoc(doc(db, "schools", schoolId), schoolPatch).catch(() => {});
    }
  }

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
      action: preview.sourceFormat === "sql" ? "migration.sql_imported" : "migration.excel_imported",
      actorUid: profile.uid,
      actorEmail: profile.email || "",
      actorName: profile.name || profile.email || "",
      actorRole: profile.role || "super_admin",
      schoolId,
      entity: "schoolMigration",
      details: {
        filename: preview.filename,
        sourceFormat: preview.sourceFormat || "excel",
        year,
        mode,
        totalCreated,
        totalUpdated,
        totalSkipped,
        promotedCount,
        promotedToYear: promotedCount > 0 ? nextYear : null,
      },
      createdAt: serverTimestamp(),
    }).catch(() => {});
  }

  reportProgress(100, preview.sourceFormat === "sql" ? "SQL migration completed." : "Excel migration completed.");
  return {
    schoolId,
    year,
    sourceFormat: preview.sourceFormat || "excel",
    totalCreated,
    totalUpdated,
    totalSkipped,
    promotedCount,
    promotedYear: nextYear,
    counts,
  };
}
