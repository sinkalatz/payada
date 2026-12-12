-- SQLite Schema (19 tables mirroring collections)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  uid TEXT,
  email TEXT,
  name TEXT,
  username TEXT,
  photo_url TEXT,
  role TEXT NOT NULL DEFAULT 'staff',
  status TEXT NOT NULL DEFAULT 'pending_token',
  school_id TEXT,
  selected_year INTEGER,
  token_code TEXT,
  active_session_id TEXT,
  bootstrapped_super_admin INTEGER DEFAULT 0,
  token_deadline_at TEXT,
  token_verified_at TEXT,
  approved_at TEXT,
  last_login_at TEXT,
  last_seen_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_users_school_id ON users (school_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);

CREATE TABLE IF NOT EXISTS access_tokens (
  id TEXT PRIMARY KEY,
  code TEXT,
  school_id TEXT,
  school_name TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TEXT,
  recipient_phone TEXT,
  whatsapp_status TEXT,
  whatsapp_error TEXT,
  whatsapp_queued_at TEXT,
  used_by TEXT,
  used_by_email TEXT,
  used_at TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_access_tokens_school_status ON access_tokens (school_id, status);

CREATE TABLE IF NOT EXISTS schools (
  id TEXT PRIMARY KEY,
  name TEXT,
  address TEXT,
  region TEXT,
  district TEXT,
  phone TEXT,
  email TEXT,
  logo_url TEXT,
  academic_years TEXT DEFAULT '[]',
  routes_by_year TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_schools_name ON schools (name);

CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  name TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_classes_school_year ON classes (school_id, year, name);

CREATE TABLE IF NOT EXISTS fee_names (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  name TEXT,
  has_route INTEGER DEFAULT 0,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_fee_names_school_year ON fee_names (school_id, year, name);

CREATE TABLE IF NOT EXISTS fee_types (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  name TEXT,
  fee_name_id TEXT,
  fee_name TEXT,
  class_id TEXT,
  class_name TEXT,
  amount REAL DEFAULT 0,
  bank_account_id TEXT,
  bank_name TEXT,
  bank_account_no TEXT,
  bank_account_name TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_fee_types_school_year ON fee_types (school_id, year, name);
CREATE INDEX IF NOT EXISTS idx_fee_types_class_id ON fee_types (class_id);

CREATE TABLE IF NOT EXISTS bank_accounts (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  fee_name_id TEXT,
  fee_name TEXT,
  bank_name TEXT,
  account_no TEXT,
  account_name TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_bank_accounts_school ON bank_accounts (school_id, year);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  full_name TEXT,
  sex TEXT,
  prem TEXT,
  guardian_name TEXT,
  phone TEXT,
  class_id TEXT,
  class_name TEXT,
  stream TEXT,
  route_id TEXT,
  route_name TEXT,
  status TEXT DEFAULT 'active',
  fee_routes TEXT DEFAULT '{}',
  imported_from TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_students_school_year_name ON students (school_id, year, full_name);
CREATE INDEX IF NOT EXISTS idx_students_class_id ON students (school_id, year, class_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  student_id TEXT,
  student_name TEXT,
  class_id TEXT,
  fee_type_id TEXT,
  fee_type_name TEXT,
  fee_name_id TEXT,
  fee_name TEXT,
  amount REAL DEFAULT 0,
  receipt_no TEXT,
  paid_at TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_payments_school_year_paid ON payments (school_id, year, paid_at);
CREATE INDEX IF NOT EXISTS idx_payments_student_id ON payments (school_id, year, student_id);

CREATE TABLE IF NOT EXISTS payroll_employees (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  full_name TEXT,
  role_title TEXT,
  phone TEXT,
  email TEXT,
  bank_name TEXT,
  bank_account_no TEXT,
  basic_salary REAL DEFAULT 0,
  status TEXT DEFAULT 'active',
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_payroll_employees_school ON payroll_employees (school_id, full_name);

CREATE TABLE IF NOT EXISTS payroll_settings (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  category TEXT,
  name TEXT,
  amount REAL DEFAULT 0,
  percent REAL,
  bank_name TEXT,
  account_no TEXT,
  account_name TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_payroll_settings_school_year ON payroll_settings (school_id, year);

CREATE TABLE IF NOT EXISTS payroll_contributions (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  employee_id TEXT,
  employee_name TEXT,
  name TEXT,
  amount REAL DEFAULT 0,
  percent REAL,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_payroll_contributions_school_year ON payroll_contributions (school_id, year);
CREATE INDEX IF NOT EXISTS idx_payroll_contributions_emp ON payroll_contributions (employee_id);

CREATE TABLE IF NOT EXISTS payroll_loans (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  employee_id TEXT,
  employee_name TEXT,
  lender TEXT,
  principal REAL DEFAULT 0,
  monthly_deduction REAL DEFAULT 0,
  balance REAL DEFAULT 0,
  paid_amount REAL DEFAULT 0,
  status TEXT DEFAULT 'active',
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_payroll_loans_school_year ON payroll_loans (school_id, year);
CREATE INDEX IF NOT EXISTS idx_payroll_loans_emp ON payroll_loans (employee_id);

CREATE TABLE IF NOT EXISTS payrolls (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  month TEXT,
  employee_id TEXT,
  staff_name TEXT,
  basic_salary REAL DEFAULT 0,
  gross_salary REAL DEFAULT 0,
  total_deductions REAL DEFAULT 0,
  net_salary REAL DEFAULT 0,
  status TEXT DEFAULT 'pending',
  paid_at TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_payrolls_school_year_month ON payrolls (school_id, year, month);
CREATE INDEX IF NOT EXISTS idx_payrolls_employee ON payrolls (employee_id);

CREATE TABLE IF NOT EXISTS pdf_layouts (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  type TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_pdf_layouts_school ON pdf_layouts (school_id);

CREATE TABLE IF NOT EXISTS excel_layouts (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year TEXT,
  type TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_excel_layouts_school ON excel_layouts (school_id, year);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  actor_uid TEXT,
  actor_email TEXT,
  actor_name TEXT,
  school_id TEXT,
  action TEXT,
  entity TEXT,
  entity_id TEXT,
  ip_address TEXT,
  client_time TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_activity_logs_school_created ON activity_logs (school_id, created_at);
CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_created ON activity_logs (actor_uid, created_at);

CREATE TABLE IF NOT EXISTS system_settings (
  id TEXT PRIMARY KEY,
  updated_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS setup_registrations (
  id TEXT PRIMARY KEY,
  school_id TEXT,
  year INTEGER,
  fees_registered INTEGER DEFAULT 0,
  payroll_registered INTEGER DEFAULT 0,
  registered_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_setup_registrations_school_year ON setup_registrations (school_id, year);
