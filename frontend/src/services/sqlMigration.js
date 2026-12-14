import {
  collection,
  db,
  getDocs,
  query,
  where,
} from "./dbClient";
import {
  feeIsOptional,
  schoolRoutesForYear,
} from "../utils/appHelpers";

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
  const text = cleanStr(value);
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const dt = new Date(`${text.slice(0, 10)}T12:00:00`);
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

function sqlVal(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "0";
  if (typeof value === "boolean") return value ? "1" : "0";
  const str = String(value);
  return `'${str.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
}

function sqlInsertBlock(tableName, columns, rows) {
  if (!rows.length) return `-- No sample rows for ${tableName}\n`;
  const colList = columns.join(", ");
  const valueLines = rows.map(
    (row) => `  (${columns.map((c) => sqlVal(row[c] ?? "")).join(", ")})`,
  );
  return `INSERT INTO ${tableName} (${colList}) VALUES\n${valueLines.join(",\n")};\n`;
}

function triggerSqlDownload(sqlText, filename) {
  const blob = new Blob([sqlText], { type: "application/sql;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadSchoolYearSqlTemplate({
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
      `Cannot generate SQL migration for academic year ${targetYear}. The system accepts up to one year ahead of ${currentCalYear} (maximum ${maxAllowedYear}).`,
    );
  }
  if (!includeFees && !includePayroll) {
    throw new Error("Select at least one scope (School Fees or Payroll).");
  }

  const schoolName = cleanStr(school?.name) || targetSchoolId;
  const schoolSafeName = schoolName.replace(/[\r\n]+/g, " ");

  let existingData = {
    classes: [],
    feeNames: [],
    bankAccounts: [],
    feeTypes: [],
    students: [],
    payments: [],
    routes: schoolRoutesForYear(school, targetYear),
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
      routes: schoolRoutesForYear(school, targetYear),
      payrollEmployees: readDocs(employeesSnap),
      payrollSettings: readDocs(payrollSettingsSnap).filter((item) => item.itemType !== "print_layout"),
      payrollLoans: readDocs(payrollLoansSnap),
      payrolls: readDocs(payrollsSnap),
    };
  }

  const lines = [];
  lines.push("-- ============================================================================");
  lines.push("-- School Fees & Payroll Management System - SQL Migration File");
  lines.push(`-- Target School: ${schoolSafeName} (${targetSchoolId})`);
  lines.push(`-- Target Academic Year: ${targetYear}`);
  lines.push(`-- Mode: ${mode === "existing" ? "Existing School Data Export" : "Sample Schema + Sample Data"}`);
  lines.push(`-- Generated At: ${new Date().toISOString()}`);
  lines.push("-- ============================================================================");
  lines.push("-- USAGE INSTRUCTIONS:");
  lines.push("-- 1. This .sql file contains CREATE TABLE definitions and INSERT INTO data rows.");
  lines.push("-- 2. You can replace the sample INSERT rows below with data exported from your old system,");
  lines.push("--    or upload a standard .sql dump (MySQL, PostgreSQL, or SQLite) using matching table/column names.");
  lines.push("-- 3. Fee Requirement accepts 'Mandatory' or 'Optional'. Optional fees auto-remove if paid = 0 once Mandatory fees are cleared.");
  lines.push("-- 4. Single-Year Rule: Each migration import targets ONE Academic Year (up to 1 year ahead of current year).");
  lines.push("-- ============================================================================");
  lines.push("");

  if (includeFees) {
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 1. CLASSES TABLE");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS classes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  class_name VARCHAR(120) NOT NULL,
  class_code VARCHAR(40),
  order_index INT DEFAULT 0,
  academic_year INT DEFAULT ${targetYear}
);`);
    lines.push("");

    const classRows =
      mode === "existing"
        ? [...existingData.classes]
            .sort((a, b) => Number(a.classIndex ?? 999) - Number(b.classIndex ?? 999))
            .map((c) => ({
              class_name: c.name || "",
              class_code: c.classCode || "",
              order_index: Number(c.classIndex ?? 0),
              academic_year: targetYear,
            }))
        : [
            { class_name: "Form I", class_code: "class0", order_index: 0, academic_year: targetYear },
            { class_name: "Form II", class_code: "class1", order_index: 1, academic_year: targetYear },
          ];
    lines.push(sqlInsertBlock("classes", ["class_name", "class_code", "order_index", "academic_year"], classRows));

    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 2. TRANSPORT ROUTES TABLE (Optional)");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS routes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  route_name VARCHAR(120) NOT NULL,
  route_code VARCHAR(40),
  route_index INT DEFAULT 1,
  academic_year INT DEFAULT ${targetYear}
);`);
    lines.push("");

    const routeRows =
      mode === "existing"
        ? existingData.routes.map((r, i) => ({
            route_name: r.name || "",
            route_code: r.routeCode || `Route ${i + 1}`,
            route_index: Number(r.routeIndex ?? i + 1),
            academic_year: targetYear,
          }))
        : [
            { route_name: "Town Center", route_code: "Route One", route_index: 1, academic_year: targetYear },
            { route_name: "Mbezi Beach", route_code: "Route Two", route_index: 2, academic_year: targetYear },
          ];
    lines.push(sqlInsertBlock("routes", ["route_name", "route_code", "route_index", "academic_year"], routeRows));

    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 3. FEE STRUCTURE & BANK ACCOUNTS TABLE");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS fee_structure (
  id INT AUTO_INCREMENT PRIMARY KEY,
  fee_name VARCHAR(120) NOT NULL,
  class_name VARCHAR(120) NOT NULL,
  amount DECIMAL(14, 2) NOT NULL DEFAULT 0,
  fee_requirement VARCHAR(20) NOT NULL DEFAULT 'Mandatory',
  payment_periods VARCHAR(255),
  assign_routes VARCHAR(10) DEFAULT 'No',
  bank_name VARCHAR(80),
  account_name VARCHAR(160),
  account_number VARCHAR(80),
  academic_year INT DEFAULT ${targetYear}
);`);
    lines.push("");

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
              fee_name: fn?.name || ft.name || "",
              class_name: ft.className || cls?.name || "",
              amount: Number(ft.amount || fn?.amount || 0),
              fee_requirement: feeIsOptional(ft, feeNameById) ? "Optional" : "Mandatory",
              payment_periods: periodsText,
              assign_routes: ft.assignRoutes || fn?.assignRoutes ? "Yes" : "No",
              bank_name: ft.bankName || bank?.bankName || "",
              account_name: ft.bankAccountName || bank?.accountName || "",
              account_number: ft.bankAccountNo || bank?.accountNo || "",
              academic_year: targetYear,
            };
          })
        : [
            {
              fee_name: "Tuition Fee",
              class_name: "Form I",
              amount: 600000,
              fee_requirement: "Mandatory",
              payment_periods: "Term 1:300000; Term 2:300000",
              assign_routes: "No",
              bank_name: "CRDB",
              account_name: `${schoolSafeName} Tuition`,
              account_number: "0150000000000",
              academic_year: targetYear,
            },
            {
              fee_name: "Transport Fee",
              class_name: "Form I",
              amount: 200000,
              fee_requirement: "Optional",
              payment_periods: "Term 1:100000; Term 2:100000",
              assign_routes: "Yes",
              bank_name: "NMB",
              account_name: `${schoolSafeName} Transport`,
              account_number: "2011000000001",
              academic_year: targetYear,
            },
            {
              fee_name: "Tuition Fee",
              class_name: "Form II",
              amount: 650000,
              fee_requirement: "Mandatory",
              payment_periods: "Term 1:325000; Term 2:325000",
              assign_routes: "No",
              bank_name: "CRDB",
              account_name: `${schoolSafeName} Tuition`,
              account_number: "0150000000000",
              academic_year: targetYear,
            },
          ];
    lines.push(
      sqlInsertBlock(
        "fee_structure",
        [
          "fee_name",
          "class_name",
          "amount",
          "fee_requirement",
          "payment_periods",
          "assign_routes",
          "bank_name",
          "account_name",
          "account_number",
          "academic_year",
        ],
        feeRows,
      ),
    );

    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 4. STUDENTS TABLE");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS students (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(160) NOT NULL,
  sex VARCHAR(20),
  admission_no VARCHAR(60),
  class_name VARCHAR(120) NOT NULL,
  stream VARCHAR(20) DEFAULT 'A',
  route_name VARCHAR(120),
  guardian_name VARCHAR(160),
  phone VARCHAR(40),
  status VARCHAR(20) DEFAULT 'active',
  academic_year INT DEFAULT ${targetYear}
);`);
    lines.push("");

    const studentRows =
      mode === "existing"
        ? existingData.students.map((st) => {
            const cls = classById.get(st.classId);
            return {
              full_name: st.fullName || "",
              sex: st.sex || "",
              admission_no: st.admissionNumber || "",
              class_name: cls?.name || st.className || "",
              stream: st.stream || "A",
              route_name: st.routeName || "",
              guardian_name: st.guardianName || "",
              phone: st.phone || "",
              status: st.status === "inactive" ? "inactive" : "active",
              academic_year: targetYear,
            };
          })
        : [
            {
              full_name: "Amina Juma",
              sex: "Female",
              admission_no: "ADM-001",
              class_name: "Form I",
              stream: "A",
              route_name: "Town Center",
              guardian_name: "Juma Hassan",
              phone: "0712000001",
              status: "active",
              academic_year: targetYear,
            },
            {
              full_name: "Brian Joseph",
              sex: "Male",
              admission_no: "ADM-002",
              class_name: "Form I",
              stream: "A",
              route_name: "",
              guardian_name: "Joseph Mwita",
              phone: "0754000002",
              status: "active",
              academic_year: targetYear,
            },
          ];
    lines.push(
      sqlInsertBlock(
        "students",
        [
          "full_name",
          "sex",
          "admission_no",
          "class_name",
          "stream",
          "route_name",
          "guardian_name",
          "phone",
          "status",
          "academic_year",
        ],
        studentRows,
      ),
    );

    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 5. FEE PAYMENTS TABLE");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  admission_no VARCHAR(60),
  student_name VARCHAR(160) NOT NULL,
  class_name VARCHAR(120),
  fee_name VARCHAR(120) NOT NULL,
  amount DECIMAL(14, 2) NOT NULL,
  payment_date DATE NOT NULL,
  method VARCHAR(60) DEFAULT 'Bank',
  receipt_no VARCHAR(80),
  stream VARCHAR(20) DEFAULT 'A',
  notes VARCHAR(255),
  academic_year INT DEFAULT ${targetYear}
);`);
    lines.push("");

    const studentById = new Map(existingData.students.map((s) => [s.id, s]));
    const feeTypeById = new Map(existingData.feeTypes.map((f) => [f.id, f]));
    const paymentRows =
      mode === "existing"
        ? existingData.payments.map((p) => {
            const st = studentById.get(p.studentId);
            const ft = feeTypeById.get(p.feeTypeId);
            return {
              admission_no: st?.admissionNumber || "",
              student_name: p.studentName || st?.fullName || "",
              class_name: classById.get(st?.classId)?.name || ft?.className || "",
              fee_name: p.feeTypeName || ft?.name || "",
              amount: Number(p.amount || 0),
              payment_date: formatDateYmd(p.paidAt || p.createdAt) || `${targetYear}-01-15`,
              method: p.method || "Bank",
              receipt_no: p.receiptNo || "",
              stream: p.stream || st?.stream || "A",
              notes: p.notes || "",
              academic_year: targetYear,
            };
          })
        : [
            {
              admission_no: "ADM-001",
              student_name: "Amina Juma",
              class_name: "Form I",
              fee_name: "Tuition Fee",
              amount: 600000,
              payment_date: `${targetYear}-01-15`,
              method: "Bank",
              receipt_no: "RCP-1001",
              stream: "A",
              notes: "Full tuition payment",
              academic_year: targetYear,
            },
            {
              admission_no: "ADM-001",
              student_name: "Amina Juma",
              class_name: "Form I",
              fee_name: "Transport Fee",
              amount: 100000,
              payment_date: `${targetYear}-01-20`,
              method: "Bank",
              receipt_no: "RCP-1002",
              stream: "A",
              notes: "Term 1 transport",
              academic_year: targetYear,
            },
            {
              admission_no: "ADM-002",
              student_name: "Brian Joseph",
              class_name: "Form I",
              fee_name: "Tuition Fee",
              amount: 300000,
              payment_date: `${targetYear}-02-05`,
              method: "Mobile Money",
              receipt_no: "RCP-1003",
              stream: "A",
              notes: "Term 1 partial payment",
              academic_year: targetYear,
            },
          ];
    lines.push(
      sqlInsertBlock(
        "payments",
        [
          "admission_no",
          "student_name",
          "class_name",
          "fee_name",
          "amount",
          "payment_date",
          "method",
          "receipt_no",
          "stream",
          "notes",
          "academic_year",
        ],
        paymentRows,
      ),
    );
  }

  if (includePayroll) {
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 6. PAYROLL EMPLOYEES TABLE");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS payroll_employees (
  id INT AUTO_INCREMENT PRIMARY KEY,
  staff_id VARCHAR(60),
  first_name VARCHAR(80),
  middle_name VARCHAR(80),
  last_name VARCHAR(80),
  sex VARCHAR(20),
  role VARCHAR(100),
  department VARCHAR(100),
  employment_type VARCHAR(60) DEFAULT 'Permanent',
  hire_date DATE,
  birth_date DATE,
  employment_end_date DATE,
  phone VARCHAR(40),
  tin VARCHAR(30),
  bank_acronym VARCHAR(30),
  bank_full_name VARCHAR(120),
  bank_account_no VARCHAR(60),
  basic_salary DECIMAL(14, 2) DEFAULT 0,
  status VARCHAR(20) DEFAULT 'active'
);`);
    lines.push("");

    const empRows =
      mode === "existing"
        ? existingData.payrollEmployees.map((emp) => {
            const parts = cleanStr(emp.fullName).split(/\s+/);
            return {
              staff_id: emp.staffId || emp.employeeNo || "",
              first_name: emp.firstName || parts[0] || "",
              middle_name: emp.secondName || (parts.length > 2 ? parts.slice(1, -1).join(" ") : ""),
              last_name: emp.lastName || (parts.length > 1 ? parts[parts.length - 1] : ""),
              sex: emp.sex || "",
              role: emp.role || "",
              department: emp.department || "",
              employment_type: emp.employmentType || "Permanent",
              hire_date: formatDateYmd(emp.hiredAt),
              birth_date: formatDateYmd(emp.birthAt),
              employment_end_date: formatDateYmd(emp.employmentEndAt),
              phone: emp.phone || "",
              tin: emp.tin || "",
              bank_acronym: emp.bankName || "",
              bank_full_name: emp.bankFullName || "",
              bank_account_no: emp.bankAccount || "",
              basic_salary: Number(emp.basicSalary || 0),
              status: emp.status === "inactive" ? "inactive" : "active",
            };
          })
        : [
            {
              staff_id: "EMP-001",
              first_name: "John",
              middle_name: "Peter",
              last_name: "Mwamba",
              sex: "Male",
              role: "Senior Teacher",
              department: "Academics",
              employment_type: "Permanent",
              hire_date: `${targetYear}-01-05`,
              birth_date: "1990-06-15",
              employment_end_date: "",
              phone: "0754000001",
              tin: "100-200-300",
              bank_acronym: "CRDB",
              bank_full_name: "CRDB Bank Plc",
              bank_account_no: "0152000000001",
              basic_salary: 950000,
              status: "active",
            },
          ];
    lines.push(
      sqlInsertBlock(
        "payroll_employees",
        [
          "staff_id",
          "first_name",
          "middle_name",
          "last_name",
          "sex",
          "role",
          "department",
          "employment_type",
          "hire_date",
          "birth_date",
          "employment_end_date",
          "phone",
          "tin",
          "bank_acronym",
          "bank_full_name",
          "bank_account_no",
          "basic_salary",
          "status",
        ],
        empRows,
      ),
    );

    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 7. PAYROLL SETUP & BANKS TABLE");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS payroll_setup_banks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  item_type VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  acronym VARCHAR(30),
  calculation VARCHAR(20) DEFAULT 'fixed',
  percent_base VARCHAR(20) DEFAULT 'basic',
  amount_rate DECIMAL(14, 2) DEFAULT 0,
  contribution_kind VARCHAR(30),
  auto_apply VARCHAR(10) DEFAULT 'No',
  academic_year INT DEFAULT ${targetYear}
);`);
    lines.push("");

    const setupRows =
      mode === "existing"
        ? existingData.payrollSettings.map((item) => ({
            item_type: item.itemType || "allowance",
            name: item.name || item.bankFullName || "",
            acronym: item.acronym || item.bankCode || "",
            calculation: item.calculation || "fixed",
            percent_base: item.calcBase || "basic",
            amount_rate: Number(item.amount || 0),
            contribution_kind: item.contributionKind || (item.itemType === "contribution" ? "mandatory" : ""),
            auto_apply: item.required ? "Yes" : "No",
            academic_year: targetYear,
          }))
        : [
            {
              item_type: "bank",
              name: "CRDB Bank Plc",
              acronym: "CRDB",
              calculation: "fixed",
              percent_base: "basic",
              amount_rate: 0,
              contribution_kind: "",
              auto_apply: "No",
              academic_year: targetYear,
            },
            {
              item_type: "allowance",
              name: "Housing Allowance",
              acronym: "",
              calculation: "fixed",
              percent_base: "basic",
              amount_rate: 150000,
              contribution_kind: "",
              auto_apply: "Yes",
              academic_year: targetYear,
            },
            {
              item_type: "contribution",
              name: "National Social Security Fund",
              acronym: "NSSF",
              calculation: "percent",
              percent_base: "gross",
              amount_rate: 10,
              contribution_kind: "mandatory",
              auto_apply: "Yes",
              academic_year: targetYear,
            },
          ];
    lines.push(
      sqlInsertBlock(
        "payroll_setup_banks",
        [
          "item_type",
          "name",
          "acronym",
          "calculation",
          "percent_base",
          "amount_rate",
          "contribution_kind",
          "auto_apply",
          "academic_year",
        ],
        setupRows,
      ),
    );

    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 8. PAYROLL LOANS TABLE");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS payroll_loans (
  id INT AUTO_INCREMENT PRIMARY KEY,
  staff_id VARCHAR(60),
  employee_name VARCHAR(160) NOT NULL,
  lender VARCHAR(120) NOT NULL,
  principal_amount DECIMAL(14, 2) NOT NULL,
  monthly_deduction DECIMAL(14, 2) DEFAULT 0,
  paid_amount DECIMAL(14, 2) DEFAULT 0,
  start_date DATE,
  status VARCHAR(20) DEFAULT 'active',
  notes VARCHAR(255),
  academic_year INT DEFAULT ${targetYear}
);`);
    lines.push("");

    const empById = new Map(existingData.payrollEmployees.map((e) => [e.id, e]));
    const loanRows =
      mode === "existing"
        ? existingData.payrollLoans.map((loan) => {
            const emp = empById.get(loan.employeeId);
            return {
              staff_id: emp?.staffId || emp?.employeeNo || "",
              employee_name: loan.employeeName || emp?.fullName || "",
              lender: loan.lender || "",
              principal_amount: Number(loan.principal || 0),
              monthly_deduction: Number(loan.monthlyDeduction || 0),
              paid_amount: Number(loan.paidAmount || 0),
              start_date: formatDateYmd(loan.startAt) || `${targetYear}-01-01`,
              status: loan.status || "active",
              notes: loan.notes || "",
              academic_year: targetYear,
            };
          })
        : [
            {
              staff_id: "EMP-001",
              employee_name: "John Peter Mwamba",
              lender: "School Staff SACCO",
              principal_amount: 500000,
              monthly_deduction: 100000,
              paid_amount: 100000,
              start_date: `${targetYear}-01-01`,
              status: "active",
              notes: "Staff advance",
              academic_year: targetYear,
            },
          ];
    lines.push(
      sqlInsertBlock(
        "payroll_loans",
        [
          "staff_id",
          "employee_name",
          "lender",
          "principal_amount",
          "monthly_deduction",
          "paid_amount",
          "start_date",
          "status",
          "notes",
          "academic_year",
        ],
        loanRows,
      ),
    );

    lines.push("-- ----------------------------------------------------------------------------");
    lines.push("-- 9. PAYROLL RUNS TABLE");
    lines.push("-- ----------------------------------------------------------------------------");
    lines.push(`CREATE TABLE IF NOT EXISTS payroll_runs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  staff_id VARCHAR(60),
  employee_name VARCHAR(160) NOT NULL,
  month VARCHAR(30) NOT NULL,
  basic_salary DECIMAL(14, 2) NOT NULL,
  allowances DECIMAL(14, 2) DEFAULT 0,
  deductions DECIMAL(14, 2) DEFAULT 0,
  net_pay DECIMAL(14, 2) DEFAULT 0,
  status VARCHAR(20) DEFAULT 'paid',
  paid_date DATE,
  notes VARCHAR(255),
  academic_year INT DEFAULT ${targetYear}
);`);
    lines.push("");

    const payrollRows =
      mode === "existing"
        ? existingData.payrolls.map((pr) => {
            const emp = empById.get(pr.employeeId);
            return {
              staff_id: pr.employeeNo || emp?.staffId || emp?.employeeNo || "",
              employee_name: pr.staffName || emp?.fullName || "",
              month: pr.month || "",
              basic_salary: Number(pr.basicSalary || 0),
              allowances: Number(pr.allowances || 0),
              deductions: Number(pr.deductions || 0),
              net_pay: Number(pr.netPay ?? Number(pr.basicSalary || 0) + Number(pr.allowances || 0) - Number(pr.deductions || 0)),
              status: pr.status || "paid",
              paid_date: formatDateYmd(pr.paidAt || pr.paidDate) || `${targetYear}-01-30`,
              notes: pr.notes || "",
              academic_year: targetYear,
            };
          })
        : [
            {
              staff_id: "EMP-001",
              employee_name: "John Peter Mwamba",
              month: "January",
              basic_salary: 950000,
              allowances: 150000,
              deductions: 110000,
              net_pay: 990000,
              status: "paid",
              paid_date: `${targetYear}-01-30`,
              notes: "January salary",
              academic_year: targetYear,
            },
          ];
    lines.push(
      sqlInsertBlock(
        "payroll_runs",
        [
          "staff_id",
          "employee_name",
          "month",
          "basic_salary",
          "allowances",
          "deductions",
          "net_pay",
          "status",
          "paid_date",
          "notes",
          "academic_year",
        ],
        payrollRows,
      ),
    );
  }

  const sqlText = lines.join("\n");
  const safeSlug = schoolName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || targetSchoolId;
  const suffix = mode === "existing" ? "data" : "sample";
  const filename = `${safeSlug}-${targetYear}-migration-${suffix}.sql`;
  triggerSqlDownload(sqlText, filename);
  return { filename, schoolName, year: targetYear };
}

// ============================================================================
// Pure-JS Safe SQL Dump Lexer & Parser
// ============================================================================

function splitSqlStatements(rawSql) {
  const text = String(rawSql || "").replace(/^\uFEFF/, "");
  const statements = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1] || "";

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        current += " ";
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
        current += " ";
      }
      continue;
    }

    if (inSingle) {
      current += ch;
      if (ch === "\\" && i + 1 < text.length) {
        current += next;
        i += 1;
        continue;
      }
      if (ch === "'" && next === "'") {
        current += next;
        i += 1;
        continue;
      }
      if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (inDouble) {
      current += ch;
      if (ch === "\\" && i + 1 < text.length) {
        current += next;
        i += 1;
        continue;
      }
      if (ch === '"' && next === '"') {
        current += next;
        i += 1;
        continue;
      }
      if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (inBacktick) {
      current += ch;
      if (ch === "`") {
        inBacktick = false;
      }
      continue;
    }

    // Comments outside strings
    if (ch === "-" && next === "-") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "#") {
      inLineComment = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      current += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      current += ch;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      current += ch;
      continue;
    }

    if (ch === ";") {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = "";
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

function unquoteIdent(raw) {
  let s = cleanStr(raw);
  if (s.includes(".")) {
    const parts = [];
    let buf = "";
    let q = "";
    for (let i = 0; i < s.length; i += 1) {
      const ch = s[i];
      if (q) {
        if (ch === q || (q === "[" && ch === "]")) q = "";
        else buf += ch;
      } else if (ch === "`" || ch === '"' || ch === "[") {
        q = ch;
      } else if (ch === ".") {
        parts.push(buf.trim());
        buf = "";
      } else {
        buf += ch;
      }
    }
    if (buf.trim()) parts.push(buf.trim());
    s = parts[parts.length - 1] || s;
  }
  return s.replace(/^[`"\[]|[`"\]]$/g, "").trim();
}

function splitTopLevelComma(body) {
  const parts = [];
  let buf = "";
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const next = body[i + 1] || "";

    if (inSingle) {
      buf += ch;
      if (ch === "\\" && i + 1 < body.length) {
        buf += next;
        i += 1;
      } else if (ch === "'" && next === "'") {
        buf += next;
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      buf += ch;
      if (ch === "\\" && i + 1 < body.length) {
        buf += next;
        i += 1;
      } else if (ch === '"' && next === '"') {
        buf += next;
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inBacktick) {
      buf += ch;
      if (ch === "`") inBacktick = false;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      buf += ch;
    } else if (ch === '"') {
      inDouble = true;
      buf += ch;
    } else if (ch === "`") {
      inBacktick = true;
      buf += ch;
    } else if (ch === "(") {
      depth += 1;
      buf += ch;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
      buf += ch;
    } else if (ch === "," && depth === 0) {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function decodeSqlValueToken(rawToken) {
  const token = cleanStr(rawToken);
  if (!token || /^null$/i.test(token)) return "";
  if (/^true$/i.test(token)) return "true";
  if (/^false$/i.test(token)) return "false";
  if (/^(current_timestamp|now\(\)|current_date)$/i.test(token)) {
    return new Date().toISOString().slice(0, 10);
  }
  if (/^'.*'$/.test(token)) {
    const inner = token.slice(1, -1);
    return inner
      .replace(/''/g, "'")
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\\\/g, "\\");
  }
  if (/^".*"$/.test(token)) {
    return token.slice(1, -1).replace(/""/g, '"');
  }
  // Function wrapper like DATE('2026-01-15') or STR_TO_DATE('2026-01-15', ...)
  const fnMatch = /^[a-zA-Z_][a-zA-Z0-9_]*\s*\(([\s\S]*)\)$/.exec(token);
  if (fnMatch) {
    const args = splitTopLevelComma(fnMatch[1]);
    if (args.length > 0) return decodeSqlValueToken(args[0]);
  }
  // Numeric literal
  if (/^-?\d+(\.\d+)?$/.test(token)) {
    return Number(token);
  }
  return token;
}

function findMatchingParen(str, openIdx) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  for (let i = openIdx; i < str.length; i += 1) {
    const ch = str[i];
    const next = str[i + 1] || "";
    if (inSingle) {
      if (ch === "\\" && i + 1 < str.length) i += 1;
      else if (ch === "'" && next === "'") i += 1;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && i + 1 < str.length) i += 1;
      else if (ch === '"' && next === '"') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inBacktick) {
      if (ch === "`") inBacktick = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inBacktick = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseCreateTableStatement(stmt, schemaColsByTable) {
  const match = /^CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)\s*\(/i.exec(stmt);
  if (!match) return;
  const tableName = normHeaderKey(unquoteIdent(match[1]));
  const openIdx = stmt.indexOf("(");
  const closeIdx = openIdx >= 0 ? findMatchingParen(stmt, openIdx) : -1;
  if (!tableName || openIdx < 0 || closeIdx < 0) return;

  const body = stmt.slice(openIdx + 1, closeIdx);
  const defs = splitTopLevelComma(body);
  const cols = [];
  defs.forEach((def) => {
    const trimmed = def.trim();
    if (!trimmed) return;
    if (/^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CONSTRAINT|KEY|INDEX|FULLTEXT|SPATIAL|CHECK)\b/i.test(trimmed)) {
      return;
    }
    const colMatch = /^([`"\[]?[^`"\[\]\s]+[`"\]]?)\s+/.exec(trimmed);
    if (colMatch) {
      const colName = unquoteIdent(colMatch[1]);
      if (colName) cols.push(colName);
    }
  });
  if (cols.length > 0) {
    schemaColsByTable.set(tableName, cols);
  }
}

function parseInsertStatement(stmt, schemaColsByTable, rowsByTable) {
  const headerMatch = /^INSERT\s+(?:IGNORE\s+|OR\s+(?:IGNORE|REPLACE)\s+)?INTO\s+([^\s(]+)\s*/i.exec(stmt);
  if (!headerMatch) return;
  const rawTableName = unquoteIdent(headerMatch[1]);
  const tableKey = normHeaderKey(rawTableName);
  if (!tableKey) return;

  let cursor = headerMatch[0].length;
  while (cursor < stmt.length && /\s/.test(stmt[cursor])) cursor += 1;

  let columns = null;
  if (stmt[cursor] === "(") {
    const closeColIdx = findMatchingParen(stmt, cursor);
    if (closeColIdx < 0) return;
    const colText = stmt.slice(cursor + 1, closeColIdx);
    columns = splitTopLevelComma(colText).map((c) => unquoteIdent(c));
    cursor = closeColIdx + 1;
  } else {
    columns = schemaColsByTable.get(tableKey) || null;
  }

  const rest = stmt.slice(cursor);
  const valuesMatch = /^\s*VALUES\s*/i.exec(rest);
  if (!valuesMatch) return;

  let pos = valuesMatch[0].length;
  const tuples = [];
  while (pos < rest.length) {
    while (pos < rest.length && /[\s,]/.test(rest[pos])) pos += 1;
    if (pos >= rest.length) break;
    if (rest[pos] !== "(") break;
    const closeTupleIdx = findMatchingParen(rest, pos);
    if (closeTupleIdx < 0) break;
    const tupleBody = rest.slice(pos + 1, closeTupleIdx);
    const values = splitTopLevelComma(tupleBody).map(decodeSqlValueToken);
    tuples.push(values);
    pos = closeTupleIdx + 1;
  }

  if (!tuples.length) return;
  if (!rowsByTable.has(tableKey)) rowsByTable.set(tableKey, []);
  const targetList = rowsByTable.get(tableKey);

  tuples.forEach((vals) => {
    const rowObj = {};
    if (columns && columns.length > 0) {
      columns.forEach((col, i) => {
        const key = normHeaderKey(col);
        if (key) rowObj[key] = vals[i] ?? "";
      });
    } else {
      vals.forEach((v, i) => {
        rowObj[`col${i}`] = v;
      });
    }
    targetList.push(rowObj);
  });
}

const SQL_TABLE_ALIASES = {
  classes: ["classes", "class", "schoolclasses", "tblclasses", "gradelevels", "grades"],
  routes: ["routes", "transportroutes", "busroutes", "tblroutes", "schoolroutes"],
  feeStructure: ["feestructure", "feetypes", "fees", "feessetup", "tblfeestructure", "tblfeetypes", "tblfees"],
  students: ["students", "student", "pupils", "learners", "tblstudents", "studentrecords"],
  payments: ["payments", "payment", "feepayments", "receipts", "transactions", "tblpayments", "tblfeepayments"],
  payrollEmployees: ["payrollemployees", "employees", "staff", "teachers", "tblpayrollemployees", "tblemployees", "tblstaff"],
  payrollSetup: ["payrollsetupbanks", "payrollsetup", "payrollsettings", "banks", "allowancesdeductions"],
  payrollLoans: ["payrollloans", "loans", "staffloans", "tblloans"],
  payrollRuns: ["payrollruns", "payrolls", "payroll", "salaryruns", "tblpayrolls"],
};

function findRowsForSqlEntity(rowsByTable, aliases) {
  const matched = [];
  const usedKeys = [];
  rowsByTable.forEach((rows, tableKey) => {
    if (aliases.includes(tableKey)) {
      matched.push(...rows);
      usedKeys.push(tableKey);
    }
  });
  return { rows: matched, usedKeys };
}

function valByAliases(rowObj, aliases) {
  for (const alias of aliases) {
    const key = normHeaderKey(alias);
    if (Object.prototype.hasOwnProperty.call(rowObj, key)) {
      const val = rowObj[key];
      if (val !== undefined && val !== null && cleanStr(val) !== "") {
        return val;
      }
    }
  }
  return "";
}

export function parseSqlDumpToMigrationSheets(sqlText, { targetYear }) {
  const text = String(sqlText || "");
  if (!text.trim()) {
    throw new Error("The uploaded .sql file is empty.");
  }

  const statements = splitSqlStatements(text);
  const schemaColsByTable = new Map();
  const rowsByTable = new Map();

  statements.forEach((stmt) => {
    if (/^CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\b/i.test(stmt)) {
      parseCreateTableStatement(stmt, schemaColsByTable);
    } else if (/^INSERT\b/i.test(stmt)) {
      parseInsertStatement(stmt, schemaColsByTable, rowsByTable);
    }
  });

  if (rowsByTable.size === 0) {
    throw new Error(
      "No INSERT INTO data rows found in the uploaded .sql file. Export INSERT statements or download our Sample SQL (.sql) template to format your records.",
    );
  }

  const parsedSheets = {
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
  const warnings = [];
  let totalSkippedRows = 0;
  const recognizedTables = new Set();
  const seenRowYears = new Set();

  const collectRowYear = (rowObj) => {
    const yr = Number(valByAliases(rowObj, ["academic_year", "year", "school_year"]));
    if (Number.isFinite(yr) && yr >= 2000 && yr <= 2100) seenRowYears.add(yr);
  };

  // 1. Classes
  const classRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.classes);
  classRes.usedKeys.forEach((k) => recognizedTables.add(k));
  classRes.rows.forEach((row) => {
    collectRowYear(row);
    const name = cleanStr(valByAliases(row, ["class_name", "name", "class", "grade_name"]));
    if (!name) {
      totalSkippedRows += 1;
      return;
    }
    const classCode = cleanStr(valByAliases(row, ["class_code", "code"]));
    const rawIdx = valByAliases(row, ["order_index", "class_index", "sort_order", "order"]);
    const classIndex = rawIdx !== "" ? Number(rawIdx) : null;
    parsedSheets.classes.push({
      name,
      classCode,
      classIndex: Number.isFinite(classIndex) ? classIndex : null,
    });
  });

  // 2. Routes
  const routeRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.routes);
  routeRes.usedKeys.forEach((k) => recognizedTables.add(k));
  routeRes.rows.forEach((row) => {
    collectRowYear(row);
    const name = capitalizeWords(valByAliases(row, ["route_name", "name", "route"]));
    if (!name) {
      totalSkippedRows += 1;
      return;
    }
    const routeCode = cleanStr(valByAliases(row, ["route_code", "code"]));
    const rawIdx = valByAliases(row, ["route_index", "order_index", "sort_order"]);
    const routeIndex = rawIdx !== "" ? Number(rawIdx) : null;
    parsedSheets.routes.push({
      name,
      routeCode,
      routeIndex: Number.isFinite(routeIndex) ? routeIndex : null,
    });
  });

  // 3. Fee Structure
  const feeRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.feeStructure);
  feeRes.usedKeys.forEach((k) => recognizedTables.add(k));
  let invalidFeeRows = 0;
  feeRes.rows.forEach((row) => {
    collectRowYear(row);
    const feeName = cleanStr(valByAliases(row, ["fee_name", "fee", "fee_type", "name"]));
    const className = cleanStr(valByAliases(row, ["class_name", "class", "grade_name"]));
    const amount = parseMoney(valByAliases(row, ["amount", "fee_amount", "total_amount"]));
    if (!feeName || !className) {
      invalidFeeRows += 1;
      totalSkippedRows += 1;
      return;
    }
    const reqText = cleanStr(
      valByAliases(row, ["fee_requirement", "requirement", "is_optional", "optional"]),
    ).toLowerCase();
    const isOptional = reqText === "optional" || reqText === "yes" || reqText === "true" || reqText === "1";
    parsedSheets.feeStructure.push({
      feeName,
      className,
      amount,
      isOptional,
      periodsText: cleanStr(valByAliases(row, ["payment_periods", "periods", "terms"])),
      assignRoutes: parseBool(valByAliases(row, ["assign_routes", "requires_route", "routes"]), false),
      bankName: cleanStr(valByAliases(row, ["bank_name", "bank"])).toUpperCase(),
      accountName: cleanStr(valByAliases(row, ["account_name", "bank_account_name"])),
      accountNo: cleanStr(valByAliases(row, ["account_number", "account_no", "bank_account_no", "acc_no"])),
    });
  });
  if (invalidFeeRows > 0) {
    warnings.push(`SQL fee_structure: ${invalidFeeRows} row(s) missing fee_name or class_name will be skipped.`);
  }

  // 4. Students
  const studentRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.students);
  studentRes.usedKeys.forEach((k) => recognizedTables.add(k));
  let invalidStudentRows = 0;
  studentRes.rows.forEach((row, idx) => {
    collectRowYear(row);
    const explicitFull = cleanStr(valByAliases(row, ["full_name", "student_name", "name", "student"]));
    const first = cleanStr(valByAliases(row, ["first_name", "fname"]));
    const middle = cleanStr(valByAliases(row, ["middle_name", "second_name", "mname"]));
    const last = cleanStr(valByAliases(row, ["last_name", "surname", "lname"]));
    const fullName = explicitFull || [first, middle, last].filter(Boolean).join(" ");
    const className = cleanStr(valByAliases(row, ["class_name", "class", "grade_name", "grade"])) || "Unassigned";
    if (!fullName) {
      invalidStudentRows += 1;
      totalSkippedRows += 1;
      return;
    }
    const admissionNumber = cleanStr(valByAliases(row, ["admission_no", "admission_number", "prem", "reg_no", "registration_no", "student_id", "student_code"]));
    const rowKey = `st_${idx}_${normHeaderKey(admissionNumber || fullName) || idx}`;
    parsedSheets.students.push({
      rowKey,
      fullName: capitalizeWords(fullName),
      sex: capitalizeWords(valByAliases(row, ["sex", "gender"])),
      admissionNumber,
      className,
      stream: cleanStr(valByAliases(row, ["stream", "section"]) || "A").toUpperCase(),
      routeName: capitalizeWords(valByAliases(row, ["route_name", "route", "transport_route"])),
      guardianName: capitalizeWords(valByAliases(row, ["guardian_name", "guardian", "parent_name", "parent"])),
      phone: cleanStr(valByAliases(row, ["phone", "guardian_phone", "contact", "mobile"])),
      status: normKey(valByAliases(row, ["status"])) === "inactive" ? "inactive" : "active",
    });
  });
  if (invalidStudentRows > 0) {
    warnings.push(`SQL students: ${invalidStudentRows} row(s) missing student name will be skipped.`);
  }

  // 5. Payments
  const paymentRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.payments);
  paymentRes.usedKeys.forEach((k) => recognizedTables.add(k));
  let invalidPayRows = 0;
  paymentRes.rows.forEach((row) => {
    collectRowYear(row);
    const admissionNumber = cleanStr(valByAliases(row, ["admission_no", "admission_number", "prem", "student_id", "reg_no"]));
    const studentName = capitalizeWords(valByAliases(row, ["student_name", "full_name", "student"]));
    const feeTypeName = cleanStr(valByAliases(row, ["fee_name", "fee_type", "fee"]));
    const amount = parseMoney(valByAliases(row, ["amount", "paid_amount", "amount_paid"]));
    if ((!admissionNumber && !studentName) || !feeTypeName || amount <= 0) {
      invalidPayRows += 1;
      totalSkippedRows += 1;
      return;
    }
    const paidDateObj = parseDateValue(valByAliases(row, ["payment_date", "paid_date", "paid_at", "date_paid", "date"]));
    parsedSheets.payments.push({
      admissionNumber,
      studentName,
      className: cleanStr(valByAliases(row, ["class_name", "class", "grade_name"])),
      feeTypeName,
      amount,
      paidDate: paidDateObj ? formatDateYmd(paidDateObj) : `${targetYear}-01-15`,
      method: cleanStr(valByAliases(row, ["method", "payment_method", "channel"])) || "Bank",
      receiptNo: cleanStr(valByAliases(row, ["receipt_no", "receipt_number", "receipt", "reference", "ref_no"])),
      stream: cleanStr(valByAliases(row, ["stream"])).toUpperCase(),
      notes: cleanStr(valByAliases(row, ["notes", "note", "remarks", "description"])),
    });
  });
  if (invalidPayRows > 0) {
    warnings.push(`SQL payments: ${invalidPayRows} row(s) missing student, fee_name, or amount > 0 will be skipped.`);
  }

  // 6. Payroll Employees
  const empRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.payrollEmployees);
  empRes.usedKeys.forEach((k) => recognizedTables.add(k));
  let invalidEmpRows = 0;
  empRes.rows.forEach((row) => {
    collectRowYear(row);
    const firstName = capitalizeWords(valByAliases(row, ["first_name", "firstname", "fname"]));
    const secondName = capitalizeWords(valByAliases(row, ["middle_name", "second_name", "middlename"]));
    const lastName = capitalizeWords(valByAliases(row, ["last_name", "lastname", "surname", "lname"]));
    const rawFullName = capitalizeWords(valByAliases(row, ["full_name", "employee_name", "staff_name", "name"]));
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
      staffId: cleanStr(valByAliases(row, ["staff_id", "employee_no", "employee_id"])).toUpperCase(),
      firstName: resolvedFirst,
      secondName: resolvedSecond,
      lastName: resolvedLast,
      fullName,
      sex: capitalizeWords(valByAliases(row, ["sex", "gender"])),
      role: capitalizeWords(valByAliases(row, ["role", "position", "job_title"])),
      department: capitalizeWords(valByAliases(row, ["department", "dept"])),
      employmentType: capitalizeWords(valByAliases(row, ["employment_type", "contract_type"])) || "Permanent",
      hireDate: formatDateYmd(valByAliases(row, ["hire_date", "hired_date", "hired_at"])),
      birthDate: formatDateYmd(valByAliases(row, ["birth_date", "date_of_birth", "dob"])),
      employmentEndDate: formatDateYmd(valByAliases(row, ["employment_end_date", "end_date"])),
      phone: cleanStr(valByAliases(row, ["phone", "contact"])),
      tin: formatTin(valByAliases(row, ["tin", "tax_id"])),
      bankName: cleanStr(valByAliases(row, ["bank_acronym", "bank_code", "bank"])).toUpperCase(),
      bankFullName: capitalizeWords(valByAliases(row, ["bank_full_name", "bank_name"])),
      bankAccount: cleanStr(valByAliases(row, ["bank_account_no", "bank_account", "account_no"])),
      basicSalary: parseMoney(valByAliases(row, ["basic_salary", "salary"])),
      status: normKey(valByAliases(row, ["status"])) === "inactive" ? "inactive" : "active",
    });
  });
  if (invalidEmpRows > 0) {
    warnings.push(`SQL payroll_employees: ${invalidEmpRows} row(s) missing employee name will be skipped.`);
  }

  // 7. Payroll Setup & Banks
  const setupRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.payrollSetup);
  setupRes.usedKeys.forEach((k) => recognizedTables.add(k));
  setupRes.rows.forEach((row) => {
    collectRowYear(row);
    const name = cleanStr(valByAliases(row, ["name", "item_name", "bank_full_name"]));
    const acronym = cleanStr(valByAliases(row, ["acronym", "code", "short_name"])).toUpperCase();
    if (!name && !acronym) {
      totalSkippedRows += 1;
      return;
    }
    const rawType = normKey(valByAliases(row, ["item_type", "type"]));
    const itemType = ["allowance", "deduction", "bank", "contribution"].includes(rawType) ? rawType : "allowance";
    const calculation = normKey(valByAliases(row, ["calculation", "calc"])) === "percent" ? "percent" : "fixed";
    const calcBase = normKey(valByAliases(row, ["percent_base", "calc_base", "base"])) === "gross" ? "gross" : "basic";
    const amount = parseMoney(valByAliases(row, ["amount_rate", "amount", "rate"]));
    const rawKind = normKey(valByAliases(row, ["contribution_kind", "kind"]));
    const contributionKind = rawKind === "optional" ? "optional" : "mandatory";
    const required = parseBool(
      valByAliases(row, ["auto_apply", "required", "mandatory"]),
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

  // 8. Payroll Loans
  const loanRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.payrollLoans);
  loanRes.usedKeys.forEach((k) => recognizedTables.add(k));
  let invalidLoanRows = 0;
  loanRes.rows.forEach((row) => {
    collectRowYear(row);
    const staffId = cleanStr(valByAliases(row, ["staff_id", "employee_no", "employee_id"])).toUpperCase();
    const employeeName = capitalizeWords(valByAliases(row, ["employee_name", "staff_name", "full_name"]));
    const lender = capitalizeWords(valByAliases(row, ["lender", "loan_lender"]));
    const principal = parseMoney(valByAliases(row, ["principal_amount", "principal", "loan_amount"]));
    if ((!staffId && !employeeName) || !lender || principal <= 0) {
      invalidLoanRows += 1;
      totalSkippedRows += 1;
      return;
    }
    const paidAmount = Math.min(parseMoney(valByAliases(row, ["paid_amount", "paid"])), principal);
    const statusRaw = normKey(valByAliases(row, ["status"]));
    parsedSheets.payrollLoans.push({
      staffId,
      employeeName,
      lender,
      principal,
      monthlyDeduction: parseMoney(valByAliases(row, ["monthly_deduction", "monthly"])),
      paidAmount,
      startDate: formatDateYmd(valByAliases(row, ["start_date", "date"])) || `${targetYear}-01-01`,
      status: statusRaw === "closed" || (paidAmount >= principal && principal > 0) ? "closed" : "active",
      notes: cleanStr(valByAliases(row, ["notes", "note"])),
    });
  });
  if (invalidLoanRows > 0) {
    warnings.push(`SQL payroll_loans: ${invalidLoanRows} row(s) missing employee, lender, or principal > 0 will be skipped.`);
  }

  // 9. Payroll Runs
  const payrollRes = findRowsForSqlEntity(rowsByTable, SQL_TABLE_ALIASES.payrollRuns);
  payrollRes.usedKeys.forEach((k) => recognizedTables.add(k));
  let invalidPayrollRows = 0;
  payrollRes.rows.forEach((row) => {
    collectRowYear(row);
    const employeeNo = cleanStr(valByAliases(row, ["staff_id", "employee_no", "employee_id"])).toUpperCase();
    const staffName = capitalizeWords(valByAliases(row, ["employee_name", "staff_name", "full_name"]));
    const month = normalizeMonthName(valByAliases(row, ["month", "payroll_month"]));
    const basicSalary = parseMoney(valByAliases(row, ["basic_salary", "basic"]));
    if ((!employeeNo && !staffName) || !month || basicSalary <= 0) {
      invalidPayrollRows += 1;
      totalSkippedRows += 1;
      return;
    }
    const allowances = parseMoney(valByAliases(row, ["allowances", "total_allowances"]));
    const deductions = parseMoney(valByAliases(row, ["deductions", "total_deductions"]));
    const rawNet = valByAliases(row, ["net_pay", "net_salary"]);
    const netPay = rawNet !== "" ? parseMoney(rawNet) : Math.max(basicSalary + allowances - deductions, 0);
    const paidDate = formatDateYmd(valByAliases(row, ["paid_date", "payment_date", "date"]));
    const rawStatus = normKey(valByAliases(row, ["status"]));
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
      notes: cleanStr(valByAliases(row, ["notes", "note"])),
    });
  });
  if (invalidPayrollRows > 0) {
    warnings.push(`SQL payroll_runs: ${invalidPayrollRows} row(s) missing employee, month, or basic_salary will be skipped.`);
  }

  const unrecognizedTables = Array.from(rowsByTable.keys()).filter((t) => !recognizedTables.has(t));
  if (unrecognizedTables.length > 0) {
    warnings.push(
      `Skipped unrecognized SQL table(s): ${unrecognizedTables.join(", ")}. Expected tables: classes, routes, fee_structure, students, payments, payroll_employees, payroll_setup_banks, payroll_loans, payroll_runs.`,
    );
  }

  const otherYears = Array.from(seenRowYears).filter((yr) => yr !== Number(targetYear));
  if (otherYears.length > 0) {
    warnings.push(
      `The SQL file references academic year(s) ${otherYears.sort((a, b) => a - b).join(", ")}; all imported rows in this batch will be stamped with selected Academic Year ${targetYear}.`,
    );
  }

  return {
    meta: {
      sourceFormat: "sql",
      tablesFound: Array.from(rowsByTable.keys()),
    },
    parsedSheets,
    warnings,
    totalSkippedRows,
  };
}
