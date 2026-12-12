export type MigrationSqlDialect = "postgres" | "mysql" | "sqlite";

export interface MigrationTableMapping {
  schools: string;
  classes: string;
  feeNames: string;
  bankAccounts: string;
  feeTypes: string;
  students: string;
  payments: string;
  payrollEmployees: string;
  payrollSettings: string;
  payrollContributions: string;
  payrollLoans: string;
  payrolls: string;
}

export interface MigrationSqlOptions {
  dialect: MigrationSqlDialect;
  defaultSchoolId?: string;
  defaultYear?: number;
  tables?: Partial<MigrationTableMapping>;
}

export const DEFAULT_SOURCE_TABLES: MigrationTableMapping = {
  schools: "schools",
  classes: "classes",
  feeNames: "fee_names",
  bankAccounts: "bank_accounts",
  feeTypes: "fee_types",
  students: "students",
  payments: "payments",
  payrollEmployees: "payroll_employees",
  payrollSettings: "payroll_settings",
  payrollContributions: "payroll_contributions",
  payrollLoans: "payroll_loans",
  payrolls: "payrolls",
};

function sanitizeSqlIdentifier(raw: unknown, fallback: string): string {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return fallback;
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)?$/.test(cleaned)) {
    throw new Error(
      `Invalid SQL table identifier '${cleaned}'. Use only letters, numbers, underscores, and an optional schema prefix (e.g. public.students).`,
    );
  }
  return cleaned;
}

function quoteSqlString(val: string): string {
  return `'${val.replace(/'/g, "''")}'`;
}

export function normalizeMigrationOptions(input: Partial<MigrationSqlOptions>): {
  dialect: MigrationSqlDialect;
  defaultSchoolId: string;
  defaultYear: number;
  tables: MigrationTableMapping;
} {
  const rawDialect = String(input.dialect || "postgres").trim().toLowerCase();
  const dialect: MigrationSqlDialect =
    rawDialect === "mysql" ? "mysql" : rawDialect === "sqlite" ? "sqlite" : "postgres";

  const rawSchoolId = String(input.defaultSchoolId || "school_1").trim();
  const defaultSchoolId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawSchoolId) ? rawSchoolId : "school_1";

  const yearNum = Number(input.defaultYear || new Date().getFullYear());
  const defaultYear =
    Number.isFinite(yearNum) && yearNum >= 2000 && yearNum <= 2100
      ? Math.trunc(yearNum)
      : new Date().getFullYear();

  const tables: MigrationTableMapping = {
    schools: sanitizeSqlIdentifier(input.tables?.schools, DEFAULT_SOURCE_TABLES.schools),
    classes: sanitizeSqlIdentifier(input.tables?.classes, DEFAULT_SOURCE_TABLES.classes),
    feeNames: sanitizeSqlIdentifier(input.tables?.feeNames, DEFAULT_SOURCE_TABLES.feeNames),
    bankAccounts: sanitizeSqlIdentifier(input.tables?.bankAccounts, DEFAULT_SOURCE_TABLES.bankAccounts),
    feeTypes: sanitizeSqlIdentifier(input.tables?.feeTypes, DEFAULT_SOURCE_TABLES.feeTypes),
    students: sanitizeSqlIdentifier(input.tables?.students, DEFAULT_SOURCE_TABLES.students),
    payments: sanitizeSqlIdentifier(input.tables?.payments, DEFAULT_SOURCE_TABLES.payments),
    payrollEmployees: sanitizeSqlIdentifier(
      input.tables?.payrollEmployees,
      DEFAULT_SOURCE_TABLES.payrollEmployees,
    ),
    payrollSettings: sanitizeSqlIdentifier(
      input.tables?.payrollSettings,
      DEFAULT_SOURCE_TABLES.payrollSettings,
    ),
    payrollContributions: sanitizeSqlIdentifier(
      input.tables?.payrollContributions,
      DEFAULT_SOURCE_TABLES.payrollContributions,
    ),
    payrollLoans: sanitizeSqlIdentifier(input.tables?.payrollLoans, DEFAULT_SOURCE_TABLES.payrollLoans),
    payrolls: sanitizeSqlIdentifier(input.tables?.payrolls, DEFAULT_SOURCE_TABLES.payrolls),
  };

  return { dialect, defaultSchoolId, defaultYear, tables };
}

function tsExpr(dialect: MigrationSqlDialect, colExpr: string, aliasFallbackNow = true): string {
  if (dialect === "postgres") {
    const base = aliasFallbackNow ? `COALESCE(${colExpr}, NOW())` : colExpr;
    return `jsonb_build_object('__type', 'timestamp', 'iso', to_char((${base}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))`;
  }
  if (dialect === "mysql") {
    const base = aliasFallbackNow ? `COALESCE(${colExpr}, UTC_TIMESTAMP())` : colExpr;
    return `JSON_OBJECT('__type', 'timestamp', 'iso', DATE_FORMAT(${base}, '%Y-%m-%dT%H:%i:%sZ'))`;
  }
  const base = aliasFallbackNow ? `COALESCE(${colExpr}, CURRENT_TIMESTAMP)` : colExpr;
  return `json_object('__type', 'timestamp', 'iso', strftime('%Y-%m-%dT%H:%M:%SZ', ${base}))`;
}

function txtExpr(dialect: MigrationSqlDialect, colExpr: string, fallbackSql = "''"): string {
  if (dialect === "mysql") {
    return `CAST(COALESCE(${colExpr}, ${fallbackSql}) AS CHAR)`;
  }
  return `CAST(COALESCE(${colExpr}, ${fallbackSql}) AS TEXT)`;
}

function numExpr(dialect: MigrationSqlDialect, colExpr: string, fallback = "0"): string {
  if (dialect === "postgres") {
    return `CAST(COALESCE(${colExpr}, ${fallback}) AS DOUBLE PRECISION)`;
  }
  if (dialect === "mysql") {
    return `CAST(COALESCE(${colExpr}, ${fallback}) AS DECIMAL(18,2))`;
  }
  return `CAST(COALESCE(${colExpr}, ${fallback}) AS REAL)`;
}

function intExpr(dialect: MigrationSqlDialect, colExpr: string, fallback: number): string {
  if (dialect === "postgres") {
    return `CAST(COALESCE(${colExpr}, ${fallback}) AS INTEGER)`;
  }
  if (dialect === "mysql") {
    return `CAST(COALESCE(${colExpr}, ${fallback}) AS SIGNED)`;
  }
  return `CAST(COALESCE(${colExpr}, ${fallback}) AS INTEGER)`;
}

function boolExpr(dialect: MigrationSqlDialect, colExpr: string): string {
  if (dialect === "mysql") {
    return `(COALESCE(${colExpr}, 0) <> 0)`;
  }
  if (dialect === "sqlite") {
    return `json(CASE WHEN COALESCE(${colExpr}, 0) <> 0 THEN 'true' ELSE 'false' END)`;
  }
  return `COALESCE(${colExpr}, false)`;
}

function objFn(dialect: MigrationSqlDialect): string {
  if (dialect === "postgres") return "jsonb_build_object";
  if (dialect === "mysql") return "JSON_OBJECT";
  return "json_object";
}

function aggArray(dialect: MigrationSqlDialect, innerSelect: string): string {
  if (dialect === "postgres") {
    return `COALESCE((SELECT jsonb_agg(row_json) FROM (${innerSelect}) AS t), '[]'::jsonb)`;
  }
  if (dialect === "mysql") {
    return `CAST(COALESCE((SELECT JSON_ARRAYAGG(row_json) FROM (${innerSelect}) AS t), JSON_ARRAY()) AS JSON)`;
  }
  return `json(COALESCE((SELECT json_group_array(json(row_json)) FROM (${innerSelect}) AS t), '[]'))`;
}

function emptyArrayExpr(dialect: MigrationSqlDialect): string {
  if (dialect === "postgres") return `'[]'::jsonb`;
  if (dialect === "mysql") return `JSON_ARRAY()`;
  return `json('[]')`;
}

function emptyObjectExpr(dialect: MigrationSqlDialect): string {
  if (dialect === "postgres") return `'{}'::jsonb`;
  if (dialect === "mysql") return `JSON_OBJECT()`;
  return `json('{}')`;
}

function jsonArrayAggExpr(dialect: MigrationSqlDialect, expr: string): string {
  if (dialect === "postgres") return `COALESCE(jsonb_agg(${expr}), '[]'::jsonb)`;
  if (dialect === "mysql") return `CAST(COALESCE(JSON_ARRAYAGG(${expr}), JSON_ARRAY()) AS JSON)`;
  return `json(COALESCE(json_group_array(${expr}), '[]'))`;
}

export function generateMigrationSql(rawInput: Partial<MigrationSqlOptions> = {}) {
  const { dialect, defaultSchoolId, defaultYear, tables } = normalizeMigrationOptions(rawInput);
  const fn = objFn(dialect);
  const schoolFallback = quoteSqlString(defaultSchoolId);
  const headerComment = [
    `-- ============================================================================`,
    `-- School Fees & Payroll — External Database Migration SQL (${dialect.toUpperCase()})`,
    `-- ============================================================================`,
    `-- Purpose:`,
    `--   Extracts data from your external SQL tables into our exact 19-collection`,
    `--   JSON backup schema (matching IDs, foreign keys, amounts, and timestamps).`,
    `--`,
    `-- How to use (zero data mismatch):`,
    `--   1. Adjust any source column names below if your external tables differ.`,
    `--   2. Run this query against your external ${dialect.toUpperCase()} database.`,
    `--   3. Export/save the result as migration-backup.json.`,
    `--   4. Open Super Admin -> Backup & Restore -> Choose Backup File and upload`,
    `--      migration-backup.json (or upload during Step 2 of Server Installation).`,
    `-- ============================================================================`,
    ``,
  ].join("\n");

  const schoolsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "s.id")},
      'name', ${txtExpr(dialect, "s.name", "'Main School'")},
      'address', ${txtExpr(dialect, "s.address", "''")},
      'region', ${txtExpr(dialect, "s.region", "''")},
      'district', ${txtExpr(dialect, "s.district", "''")},
      'phone', ${txtExpr(dialect, "s.phone", "''")},
      'email', ${txtExpr(dialect, "s.email", "''")},
      'academicYears', ${
        dialect === "postgres"
          ? `jsonb_build_array(${defaultYear})`
          : dialect === "mysql"
            ? `JSON_ARRAY(${defaultYear})`
            : `json_array(${defaultYear})`
      },
      'createdAt', ${tsExpr(dialect, "s.created_at")}
    ) AS row_json
    FROM ${tables.schools} s
  `.trim();

  const classesSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "c.id")},
      'schoolId', ${txtExpr(dialect, "c.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "c.year", defaultYear)},
      'name', ${txtExpr(dialect, "c.name", "'Class'")},
      'createdAt', ${tsExpr(dialect, "c.created_at")}
    ) AS row_json
    FROM ${tables.classes} c
  `.trim();

  const feeNamesSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "fnm.id")},
      'schoolId', ${txtExpr(dialect, "fnm.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "fnm.year", defaultYear)},
      'name', ${txtExpr(dialect, "fnm.name", "'Tuition Fee'")},
      'hasRoute', ${boolExpr(dialect, "fnm.has_route")},
      'createdAt', ${tsExpr(dialect, "fnm.created_at")}
    ) AS row_json
    FROM ${tables.feeNames} fnm
  `.trim();

  const bankAccountsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "b.id")},
      'schoolId', ${txtExpr(dialect, "b.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "b.year", defaultYear)},
      'feeNameId', ${txtExpr(dialect, "b.fee_name_id", "''")},
      'feeName', ${txtExpr(dialect, "b.fee_name", "''")},
      'bankName', ${txtExpr(dialect, "b.bank_name", "''")},
      'accountNo', ${txtExpr(dialect, "b.account_no", "''")},
      'accountName', ${txtExpr(dialect, "b.account_name", "''")},
      'createdAt', ${tsExpr(dialect, "b.created_at")}
    ) AS row_json
    FROM ${tables.bankAccounts} b
  `.trim();

  const feeTypesSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "ft.id")},
      'schoolId', ${txtExpr(dialect, "ft.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "ft.year", defaultYear)},
      'name', ${txtExpr(dialect, "ft.name", "'Fee Item'")},
      'feeNameId', ${txtExpr(dialect, "ft.fee_name_id", "''")},
      'feeName', ${txtExpr(dialect, "ft.fee_name", "''")},
      'classId', ${txtExpr(dialect, "ft.class_id", "''")},
      'className', ${txtExpr(dialect, "ft.class_name", "''")},
      'amount', ${numExpr(dialect, "ft.amount", "0")},
      'bankAccountId', ${txtExpr(dialect, "ft.bank_account_id", "''")},
      'bankName', ${txtExpr(dialect, "ft.bank_name", "''")},
      'bankAccountNo', ${txtExpr(dialect, "ft.bank_account_no", "''")},
      'bankAccountName', ${txtExpr(dialect, "ft.bank_account_name", "''")},
      'createdAt', ${tsExpr(dialect, "ft.created_at")}
    ) AS row_json
    FROM ${tables.feeTypes} ft
  `.trim();

  const studentsFeeIdsRaw = `
    COALESCE(
      (
        SELECT ${jsonArrayAggExpr(dialect, txtExpr(dialect, "ft_sub.id"))}
        FROM ${tables.feeTypes} ft_sub
        WHERE ${txtExpr(dialect, "ft_sub.school_id", schoolFallback)} = ${txtExpr(dialect, "st.school_id", schoolFallback)}
          AND ${intExpr(dialect, "ft_sub.year", defaultYear)} = ${intExpr(dialect, "st.year", defaultYear)}
          AND ${txtExpr(dialect, "ft_sub.class_id", "''")} = ${txtExpr(dialect, "st.class_id", "''")}
      ),
      ${emptyArrayExpr(dialect)}
    )
  `.trim();
  const studentsFeeIdsSubquery =
    dialect === "sqlite"
      ? `json(${studentsFeeIdsRaw})`
      : dialect === "mysql"
        ? `CAST(${studentsFeeIdsRaw} AS JSON)`
        : studentsFeeIdsRaw;

  const studentsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "st.id")},
      'schoolId', ${txtExpr(dialect, "st.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "st.year", defaultYear)},
      'fullName', ${txtExpr(dialect, "st.full_name", "'Student'")},
      'admissionNumber', ${txtExpr(dialect, "st.admission_number", "''")},
      'sex', ${txtExpr(dialect, "st.sex", "''")},
      'prem', ${txtExpr(dialect, "st.prem", "''")},
      'guardianName', ${txtExpr(dialect, "st.guardian_name", "''")},
      'phone', ${txtExpr(dialect, "st.phone", "''")},
      'classId', ${txtExpr(dialect, "st.class_id", "''")},
      'className', ${txtExpr(dialect, "st.class_name", "''")},
      'stream', ${txtExpr(dialect, "st.stream", "'A'")},
      'assignedFeeTypeIds', ${studentsFeeIdsSubquery},
      'customFeeAmounts', ${emptyObjectExpr(dialect)},
      'routeId', ${txtExpr(dialect, "st.route_id", "''")},
      'routeName', ${txtExpr(dialect, "st.route_name", "''")},
      'status', ${txtExpr(dialect, "st.status", "'active'")},
      'importedFrom', 'external_sql_migration',
      'createdAt', ${tsExpr(dialect, "st.created_at")}
    ) AS row_json
    FROM ${tables.students} st
  `.trim();

  const paymentsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "p.id")},
      'schoolId', ${txtExpr(dialect, "p.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "p.year", defaultYear)},
      'studentId', ${txtExpr(dialect, "p.student_id")},
      'studentName', ${txtExpr(dialect, "p.student_name", "''")},
      'classId', ${txtExpr(dialect, "p.class_id", "''")},
      'feeTypeId', ${txtExpr(dialect, "p.fee_type_id", "''")},
      'feeTypeName', ${txtExpr(dialect, "p.fee_type_name", "''")},
      'feeNameId', ${txtExpr(dialect, "p.fee_name_id", "''")},
      'feeName', ${txtExpr(dialect, "p.fee_name", "''")},
      'amount', ${numExpr(dialect, "p.amount", "0")},
      'method', ${txtExpr(dialect, "p.method", "'Bank'")},
      'receiptNo', ${txtExpr(dialect, "p.receipt_no", "''")},
      'notes', ${txtExpr(dialect, "p.notes", "''")},
      'paidAt', ${tsExpr(dialect, "p.paid_at")},
      'createdAt', ${tsExpr(dialect, "p.created_at")}
    ) AS row_json
    FROM ${tables.payments} p
  `.trim();

  const payrollEmployeesSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "emp.id")},
      'schoolId', ${txtExpr(dialect, "emp.school_id", schoolFallback)},
      'firstName', ${txtExpr(dialect, "emp.first_name", "''")},
      'secondName', ${txtExpr(dialect, "emp.second_name", "''")},
      'lastName', ${txtExpr(dialect, "emp.last_name", "''")},
      'fullName', ${txtExpr(dialect, "emp.full_name", "'Staff Member'")},
      'staffId', ${txtExpr(dialect, "emp.staff_id", "''")},
      'employeeNo', ${txtExpr(dialect, "emp.employee_no", "''")},
      'role', ${txtExpr(dialect, "emp.role_title", "''")},
      'department', ${txtExpr(dialect, "emp.department", "''")},
      'phone', ${txtExpr(dialect, "emp.phone", "''")},
      'email', ${txtExpr(dialect, "emp.email", "''")},
      'bankName', ${txtExpr(dialect, "emp.bank_name", "''")},
      'bankAccount', ${txtExpr(dialect, "emp.bank_account_no", "''")},
      'bankAccountNo', ${txtExpr(dialect, "emp.bank_account_no", "''")},
      'basicSalary', ${numExpr(dialect, "emp.basic_salary", "0")},
      'status', ${txtExpr(dialect, "emp.status", "'active'")},
      'createdAt', ${tsExpr(dialect, "emp.created_at")}
    ) AS row_json
    FROM ${tables.payrollEmployees} emp
  `.trim();

  const payrollSettingsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "ps.id")},
      'schoolId', ${txtExpr(dialect, "ps.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "ps.year", defaultYear)},
      'itemType', ${txtExpr(dialect, "ps.category", "'allowance'")},
      'category', ${txtExpr(dialect, "ps.category", "'allowance'")},
      'name', ${txtExpr(dialect, "ps.name", "'Setting'")},
      'amount', ${numExpr(dialect, "ps.amount", "0")},
      'percent', ${numExpr(dialect, "ps.percent", "0")},
      'bankName', ${txtExpr(dialect, "ps.bank_name", "''")},
      'accountNo', ${txtExpr(dialect, "ps.account_no", "''")},
      'accountName', ${txtExpr(dialect, "ps.account_name", "''")},
      'createdAt', ${tsExpr(dialect, "ps.created_at")}
    ) AS row_json
    FROM ${tables.payrollSettings} ps
  `.trim();

  const payrollContributionsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "pc.id")},
      'schoolId', ${txtExpr(dialect, "pc.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "pc.year", defaultYear)},
      'employeeId', ${txtExpr(dialect, "pc.employee_id")},
      'employeeName', ${txtExpr(dialect, "pc.employee_name", "''")},
      'name', ${txtExpr(dialect, "pc.name", "''")},
      'amount', ${numExpr(dialect, "pc.amount", "0")},
      'percent', ${numExpr(dialect, "pc.percent", "0")},
      'createdAt', ${tsExpr(dialect, "pc.created_at")}
    ) AS row_json
    FROM ${tables.payrollContributions} pc
  `.trim();

  const payrollLoansSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "pl.id")},
      'schoolId', ${txtExpr(dialect, "pl.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "pl.year", defaultYear)},
      'employeeId', ${txtExpr(dialect, "pl.employee_id")},
      'employeeName', ${txtExpr(dialect, "pl.employee_name", "''")},
      'lender', ${txtExpr(dialect, "pl.lender", "''")},
      'principal', ${numExpr(dialect, "pl.principal", "0")},
      'monthlyDeduction', ${numExpr(dialect, "pl.monthly_deduction", "0")},
      'paidAmount', ${numExpr(dialect, "pl.paid_amount", "0")},
      'balance', ${numExpr(dialect, "pl.balance", "0")},
      'status', ${txtExpr(dialect, "pl.status", "'active'")},
      'createdAt', ${tsExpr(dialect, "pl.created_at")}
    ) AS row_json
    FROM ${tables.payrollLoans} pl
  `.trim();

  const payrollsSelect = `
    SELECT ${fn}(
      'id', ${txtExpr(dialect, "pr.id")},
      'schoolId', ${txtExpr(dialect, "pr.school_id", schoolFallback)},
      'year', ${intExpr(dialect, "pr.year", defaultYear)},
      'month', ${txtExpr(dialect, "pr.month", "'January'")},
      'employeeId', ${txtExpr(dialect, "pr.employee_id")},
      'staffName', ${txtExpr(dialect, "pr.staff_name", "''")},
      'basicSalary', ${numExpr(dialect, "pr.basic_salary", "0")},
      'grossSalary', ${numExpr(dialect, "pr.gross_salary", "0")},
      'totalDeductions', ${numExpr(dialect, "pr.total_deductions", "0")},
      'netSalary', ${numExpr(dialect, "pr.net_salary", "0")},
      'status', ${txtExpr(dialect, "pr.status", "'pending'")},
      'paidAt', ${tsExpr(dialect, "pr.paid_at")},
      'createdAt', ${tsExpr(dialect, "pr.created_at")}
    ) AS row_json
    FROM ${tables.payrolls} pr
  `.trim();

  const fullBackupSql = [
    headerComment,
    `SELECT ${fn}(`,
    `  'version', 2,`,
    `  'backupType', 'database',`,
    `  'manifest', ${fn}(`,
    `    'backupType', 'database',`,
    `    'databaseProvider', 'external_${dialect}',`,
    `    'exportedAt', ${tsExpr(dialect, dialect === "postgres" ? "NOW()" : dialect === "mysql" ? "UTC_TIMESTAMP()" : "CURRENT_TIMESTAMP", false)}`,
    `  ),`,
    `  'collections', ${fn}(`,
    `    'schools', ${aggArray(dialect, schoolsSelect)},`,
    `    'classes', ${aggArray(dialect, classesSelect)},`,
    `    'feeNames', ${aggArray(dialect, feeNamesSelect)},`,
    `    'bankAccounts', ${aggArray(dialect, bankAccountsSelect)},`,
    `    'feeTypes', ${aggArray(dialect, feeTypesSelect)},`,
    `    'students', ${aggArray(dialect, studentsSelect)},`,
    `    'payments', ${aggArray(dialect, paymentsSelect)},`,
    `    'payrollEmployees', ${aggArray(dialect, payrollEmployeesSelect)},`,
    `    'payrollSettings', ${aggArray(dialect, payrollSettingsSelect)},`,
    `    'payrollContributions', ${aggArray(dialect, payrollContributionsSelect)},`,
    `    'payrollLoans', ${aggArray(dialect, payrollLoansSelect)},`,
    `    'payrolls', ${aggArray(dialect, payrollsSelect)}`,
    `  )`,
    `) AS school_fees_backup_json;`,
  ].join("\n");

  return {
    dialect,
    defaultSchoolId,
    defaultYear,
    tables,
    sql: fullBackupSql,
    filename: `school-fees-pull-${dialect}.sql`,
    collectionsIncluded: Object.keys(tables),
  };
}
