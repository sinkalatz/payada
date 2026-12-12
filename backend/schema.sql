-- Neon PostgreSQL Schema (19 tables mirroring Firebase Firestore collections)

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
  bootstrapped_super_admin BOOLEAN DEFAULT FALSE,
  token_deadline_at TIMESTAMPTZ,
  token_verified_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_users_school_id ON users (school_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);

CREATE TABLE IF NOT EXISTS access_tokens (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  school_id TEXT NOT NULL,
  school_name TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TIMESTAMPTZ,
  recipient_phone TEXT,
  whatsapp_status TEXT,
  whatsapp_error TEXT,
  whatsapp_queued_at TIMESTAMPTZ,
  used_by TEXT,
  used_by_email TEXT,
  used_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_access_tokens_school_status ON access_tokens (school_id, status);

CREATE TABLE IF NOT EXISTS schools (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT,
  region TEXT,
  district TEXT,
  phone TEXT,
  email TEXT,
  logo_url TEXT,
  academic_years JSONB DEFAULT '[]'::jsonb,
  routes_by_year JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_schools_name ON schools (name);

CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_classes_school_year ON classes (school_id, year, name);

CREATE TABLE IF NOT EXISTS fee_names (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  name TEXT NOT NULL,
  has_route BOOLEAN DEFAULT FALSE,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_fee_names_school_year ON fee_names (school_id, year, name);

CREATE TABLE IF NOT EXISTS fee_types (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  name TEXT NOT NULL,
  fee_name_id TEXT,
  fee_name TEXT,
  class_id TEXT,
  class_name TEXT,
  amount NUMERIC(14, 2) DEFAULT 0,
  bank_account_id TEXT,
  bank_name TEXT,
  bank_account_no TEXT,
  bank_account_name TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_fee_types_school_year ON fee_types (school_id, year, name);
CREATE INDEX IF NOT EXISTS idx_fee_types_class_id ON fee_types (class_id);

CREATE TABLE IF NOT EXISTS bank_accounts (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER,
  fee_name_id TEXT,
  fee_name TEXT,
  bank_name TEXT,
  account_no TEXT,
  account_name TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_bank_accounts_school ON bank_accounts (school_id, year);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  full_name TEXT NOT NULL,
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
  fee_routes JSONB DEFAULT '{}'::jsonb,
  imported_from TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_students_school_year_name ON students (school_id, year, full_name);
CREATE INDEX IF NOT EXISTS idx_students_class_id ON students (school_id, year, class_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  student_id TEXT,
  student_name TEXT,
  class_id TEXT,
  fee_type_id TEXT,
  fee_type_name TEXT,
  fee_name_id TEXT,
  fee_name TEXT,
  amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  receipt_no TEXT,
  paid_at TIMESTAMPTZ,
  notes TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_payments_school_year_paid ON payments (school_id, year, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_student_id ON payments (school_id, year, student_id);

CREATE TABLE IF NOT EXISTS payroll_employees (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role_title TEXT,
  phone TEXT,
  email TEXT,
  bank_name TEXT,
  bank_account_no TEXT,
  basic_salary NUMERIC(14, 2) NOT NULL DEFAULT 0,
  status TEXT DEFAULT 'active',
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_payroll_employees_school ON payroll_employees (school_id, full_name);

CREATE TABLE IF NOT EXISTS payroll_settings (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  category TEXT,
  name TEXT NOT NULL,
  amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  percent NUMERIC(8, 4),
  bank_name TEXT,
  account_no TEXT,
  account_name TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_payroll_settings_school_year ON payroll_settings (school_id, year);

CREATE TABLE IF NOT EXISTS payroll_contributions (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  employee_id TEXT NOT NULL,
  employee_name TEXT,
  name TEXT NOT NULL,
  amount NUMERIC(14, 2) DEFAULT 0,
  percent NUMERIC(8, 4),
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_payroll_contributions_school_year ON payroll_contributions (school_id, year);
CREATE INDEX IF NOT EXISTS idx_payroll_contributions_emp ON payroll_contributions (employee_id);

CREATE TABLE IF NOT EXISTS payroll_loans (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  employee_id TEXT NOT NULL,
  employee_name TEXT,
  lender TEXT,
  principal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  monthly_deduction NUMERIC(14, 2) DEFAULT 0,
  balance NUMERIC(14, 2) DEFAULT 0,
  paid_amount NUMERIC(14, 2) DEFAULT 0,
  status TEXT DEFAULT 'active',
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_payroll_loans_school_year ON payroll_loans (school_id, year);
CREATE INDEX IF NOT EXISTS idx_payroll_loans_emp ON payroll_loans (employee_id);

CREATE TABLE IF NOT EXISTS payrolls (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  month TEXT NOT NULL,
  employee_id TEXT,
  staff_name TEXT NOT NULL,
  basic_salary NUMERIC(14, 2) DEFAULT 0,
  gross_salary NUMERIC(14, 2) DEFAULT 0,
  total_deductions NUMERIC(14, 2) DEFAULT 0,
  net_salary NUMERIC(14, 2) DEFAULT 0,
  status TEXT DEFAULT 'pending',
  paid_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_payrolls_school_year_month ON payrolls (school_id, year, month);
CREATE INDEX IF NOT EXISTS idx_payrolls_employee ON payrolls (employee_id);

CREATE TABLE IF NOT EXISTS pdf_layouts (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  type TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_pdf_layouts_school ON pdf_layouts (school_id);

CREATE TABLE IF NOT EXISTS excel_layouts (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year TEXT NOT NULL,
  type TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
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
  created_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_activity_logs_school_created ON activity_logs (school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_created ON activity_logs (actor_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS system_settings (
  id TEXT PRIMARY KEY,
  updated_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS setup_registrations (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  fees_registered BOOLEAN DEFAULT FALSE,
  payroll_registered BOOLEAN DEFAULT FALSE,
  registered_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_setup_registrations_school_year ON setup_registrations (school_id, year);

-- Ensure legacy/partial Firestore documents restore cleanly without NOT NULL constraint failures
ALTER TABLE access_tokens ALTER COLUMN code DROP NOT NULL;
ALTER TABLE access_tokens ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE schools ALTER COLUMN name DROP NOT NULL;
ALTER TABLE classes ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE classes ALTER COLUMN year DROP NOT NULL;
ALTER TABLE classes ALTER COLUMN name DROP NOT NULL;
ALTER TABLE fee_names ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE fee_names ALTER COLUMN year DROP NOT NULL;
ALTER TABLE fee_names ALTER COLUMN name DROP NOT NULL;
ALTER TABLE fee_types ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE fee_types ALTER COLUMN year DROP NOT NULL;
ALTER TABLE fee_types ALTER COLUMN name DROP NOT NULL;
ALTER TABLE bank_accounts ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE students ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE students ALTER COLUMN year DROP NOT NULL;
ALTER TABLE students ALTER COLUMN full_name DROP NOT NULL;
ALTER TABLE payments ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE payments ALTER COLUMN year DROP NOT NULL;
ALTER TABLE payments ALTER COLUMN amount DROP NOT NULL;
ALTER TABLE payroll_employees ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE payroll_employees ALTER COLUMN full_name DROP NOT NULL;
ALTER TABLE payroll_employees ALTER COLUMN basic_salary DROP NOT NULL;
ALTER TABLE payroll_settings ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE payroll_settings ALTER COLUMN year DROP NOT NULL;
ALTER TABLE payroll_settings ALTER COLUMN name DROP NOT NULL;
ALTER TABLE payroll_settings ALTER COLUMN amount DROP NOT NULL;
ALTER TABLE payroll_contributions ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE payroll_contributions ALTER COLUMN year DROP NOT NULL;
ALTER TABLE payroll_contributions ALTER COLUMN employee_id DROP NOT NULL;
ALTER TABLE payroll_contributions ALTER COLUMN name DROP NOT NULL;
ALTER TABLE payroll_loans ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE payroll_loans ALTER COLUMN year DROP NOT NULL;
ALTER TABLE payroll_loans ALTER COLUMN employee_id DROP NOT NULL;
ALTER TABLE payroll_loans ALTER COLUMN principal DROP NOT NULL;
ALTER TABLE payrolls ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE payrolls ALTER COLUMN year DROP NOT NULL;
ALTER TABLE payrolls ALTER COLUMN month DROP NOT NULL;
ALTER TABLE payrolls ALTER COLUMN staff_name DROP NOT NULL;
ALTER TABLE pdf_layouts ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE pdf_layouts ALTER COLUMN type DROP NOT NULL;
ALTER TABLE excel_layouts ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE excel_layouts ALTER COLUMN year DROP NOT NULL;
ALTER TABLE excel_layouts ALTER COLUMN type DROP NOT NULL;
ALTER TABLE setup_registrations ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE setup_registrations ALTER COLUMN year DROP NOT NULL;
