-- MySQL / MariaDB Schema (19 tables mirroring Firebase Firestore collections)

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(191) PRIMARY KEY,
  uid VARCHAR(191),
  email VARCHAR(255),
  name VARCHAR(255),
  username VARCHAR(191),
  photo_url TEXT,
  role VARCHAR(64) NOT NULL DEFAULT 'staff',
  status VARCHAR(64) NOT NULL DEFAULT 'pending_token',
  school_id VARCHAR(191),
  selected_year INT,
  token_code VARCHAR(191),
  active_session_id VARCHAR(191),
  bootstrapped_super_admin TINYINT(1) DEFAULT 0,
  token_deadline_at DATETIME(3) NULL,
  token_verified_at DATETIME(3) NULL,
  approved_at DATETIME(3) NULL,
  last_login_at DATETIME(3) NULL,
  last_seen_at DATETIME(3) NULL,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_users_school_id (school_id),
  INDEX idx_users_email (email),
  INDEX idx_users_role_status (role, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS access_tokens (
  id VARCHAR(191) PRIMARY KEY,
  code VARCHAR(191),
  school_id VARCHAR(191),
  school_name VARCHAR(255),
  status VARCHAR(64) NOT NULL DEFAULT 'active',
  expires_at DATETIME(3) NULL,
  recipient_phone VARCHAR(64),
  whatsapp_status VARCHAR(64),
  whatsapp_error TEXT,
  whatsapp_queued_at DATETIME(3) NULL,
  used_by VARCHAR(191),
  used_by_email VARCHAR(255),
  used_at DATETIME(3) NULL,
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_access_tokens_school_status (school_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schools (
  id VARCHAR(191) PRIMARY KEY,
  name VARCHAR(255),
  address TEXT,
  region VARCHAR(191),
  district VARCHAR(191),
  phone VARCHAR(64),
  email VARCHAR(255),
  logo_url TEXT,
  academic_years LONGTEXT,
  routes_by_year LONGTEXT,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_schools_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS classes (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  name VARCHAR(191),
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_classes_school_year (school_id, year, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fee_names (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  name VARCHAR(191),
  has_route TINYINT(1) DEFAULT 0,
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_fee_names_school_year (school_id, year, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fee_types (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  name VARCHAR(191),
  fee_name_id VARCHAR(191),
  fee_name VARCHAR(191),
  class_id VARCHAR(191),
  class_name VARCHAR(191),
  amount DECIMAL(14, 2) DEFAULT 0,
  bank_account_id VARCHAR(191),
  bank_name VARCHAR(191),
  bank_account_no VARCHAR(191),
  bank_account_name VARCHAR(255),
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_fee_types_school_year (school_id, year, name),
  INDEX idx_fee_types_class_id (class_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bank_accounts (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  fee_name_id VARCHAR(191),
  fee_name VARCHAR(191),
  bank_name VARCHAR(191),
  account_no VARCHAR(191),
  account_name VARCHAR(255),
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_bank_accounts_school (school_id, year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS students (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  full_name VARCHAR(255),
  sex VARCHAR(32),
  prem VARCHAR(191),
  guardian_name VARCHAR(255),
  phone VARCHAR(64),
  class_id VARCHAR(191),
  class_name VARCHAR(191),
  stream VARCHAR(64),
  route_id VARCHAR(191),
  route_name VARCHAR(191),
  status VARCHAR(64) DEFAULT 'active',
  fee_routes LONGTEXT,
  imported_from VARCHAR(191),
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_students_school_year_name (school_id, year, full_name(120)),
  INDEX idx_students_class_id (school_id, year, class_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  student_id VARCHAR(191),
  student_name VARCHAR(255),
  class_id VARCHAR(191),
  fee_type_id VARCHAR(191),
  fee_type_name VARCHAR(191),
  fee_name_id VARCHAR(191),
  fee_name VARCHAR(191),
  amount DECIMAL(14, 2) DEFAULT 0,
  receipt_no VARCHAR(191),
  paid_at DATETIME(3) NULL,
  notes TEXT,
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_payments_school_year_paid (school_id, year, paid_at),
  INDEX idx_payments_student_id (school_id, year, student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payroll_employees (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  full_name VARCHAR(255),
  role_title VARCHAR(191),
  phone VARCHAR(64),
  email VARCHAR(255),
  bank_name VARCHAR(191),
  bank_account_no VARCHAR(191),
  basic_salary DECIMAL(14, 2) DEFAULT 0,
  status VARCHAR(64) DEFAULT 'active',
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_payroll_employees_school (school_id, full_name(120))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payroll_settings (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  category VARCHAR(64),
  name VARCHAR(191),
  amount DECIMAL(14, 2) DEFAULT 0,
  percent DECIMAL(8, 4),
  bank_name VARCHAR(191),
  account_no VARCHAR(191),
  account_name VARCHAR(255),
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_payroll_settings_school_year (school_id, year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payroll_contributions (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  employee_id VARCHAR(191),
  employee_name VARCHAR(255),
  name VARCHAR(191),
  amount DECIMAL(14, 2) DEFAULT 0,
  percent DECIMAL(8, 4),
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_payroll_contributions_school_year (school_id, year),
  INDEX idx_payroll_contributions_emp (employee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payroll_loans (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  employee_id VARCHAR(191),
  employee_name VARCHAR(255),
  lender VARCHAR(191),
  principal DECIMAL(14, 2) DEFAULT 0,
  monthly_deduction DECIMAL(14, 2) DEFAULT 0,
  balance DECIMAL(14, 2) DEFAULT 0,
  paid_amount DECIMAL(14, 2) DEFAULT 0,
  status VARCHAR(64) DEFAULT 'active',
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_payroll_loans_school_year (school_id, year),
  INDEX idx_payroll_loans_emp (employee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payrolls (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  month VARCHAR(64),
  employee_id VARCHAR(191),
  staff_name VARCHAR(255),
  basic_salary DECIMAL(14, 2) DEFAULT 0,
  gross_salary DECIMAL(14, 2) DEFAULT 0,
  total_deductions DECIMAL(14, 2) DEFAULT 0,
  net_salary DECIMAL(14, 2) DEFAULT 0,
  status VARCHAR(64) DEFAULT 'pending',
  paid_at DATETIME(3) NULL,
  created_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_payrolls_school_year_month (school_id, year, month),
  INDEX idx_payrolls_employee (employee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdf_layouts (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  type VARCHAR(64),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_pdf_layouts_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS excel_layouts (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year VARCHAR(32),
  type VARCHAR(64),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_excel_layouts_school (school_id, year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activity_logs (
  id VARCHAR(191) PRIMARY KEY,
  actor_uid VARCHAR(191),
  actor_email VARCHAR(255),
  actor_name VARCHAR(255),
  school_id VARCHAR(191),
  action VARCHAR(191),
  entity VARCHAR(191),
  entity_id VARCHAR(191),
  ip_address VARCHAR(64),
  client_time VARCHAR(64),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_activity_logs_school_created (school_id, created_at),
  INDEX idx_activity_logs_actor_created (actor_uid, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_settings (
  id VARCHAR(191) PRIMARY KEY,
  updated_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS setup_registrations (
  id VARCHAR(191) PRIMARY KEY,
  school_id VARCHAR(191),
  year INT,
  fees_registered TINYINT(1) DEFAULT 0,
  payroll_registered TINYINT(1) DEFAULT 0,
  registered_by VARCHAR(191),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  data LONGTEXT NOT NULL,
  INDEX idx_setup_registrations_school_year (school_id, year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
