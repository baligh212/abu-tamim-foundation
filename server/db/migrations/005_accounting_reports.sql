-- Migration 005: Unified Historical-FX Accounting Ledger (SAR), Expenses, Debts, Payroll, Branch Reconciliations & Smart Dashboard

CREATE TABLE IF NOT EXISTS accounts (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('asset','liability','equity','revenue','expense')),
  normal_side TEXT NOT NULL CHECK (normal_side IN ('debit','credit')),
  is_system INTEGER NOT NULL DEFAULT 1 CHECK (is_system IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  entry_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  entry_date TEXT NOT NULL,
  source_ref TEXT NOT NULL DEFAULT '',
  reference_type TEXT NOT NULL DEFAULT 'manual',
  reference_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','voided')),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  total_debit_base NUMERIC NOT NULL CHECK (total_debit_base > 0),
  total_credit_base NUMERIC NOT NULL CHECK (total_credit_base > 0),
  description TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (total_debit_base = total_credit_base)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_source_ref ON journal_entries(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_journal_branch_dt ON journal_entries(branch_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_journal_ref ON journal_entries(reference_type, reference_id);

CREATE TABLE IF NOT EXISTS journal_lines (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL REFERENCES accounts(code) ON DELETE RESTRICT,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  debit_base NUMERIC NOT NULL DEFAULT 0 CHECK (debit_base >= 0),
  credit_base NUMERIC NOT NULL DEFAULT 0 CHECK (credit_base >= 0),
  orig_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (orig_currency IN ('SAR','YER','USD')),
  orig_amount NUMERIC NOT NULL DEFAULT 0 CHECK (orig_amount >= 0),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  CHECK ((debit_base > 0 AND credit_base = 0) OR (credit_base > 0 AND debit_base = 0))
);
CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_acc ON journal_lines(account_code, branch_id);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  expense_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  shift_id TEXT REFERENCES pos_shifts(id) ON DELETE SET NULL,
  source_ref TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN (
    'rent','electricity_gen','internet','maintenance_shop','transport',
    'hospitality','marketing','supplies','government_fees','other'
  )),
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','kuraimi','bank_transfer','card','wallet')),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  amount NUMERIC NOT NULL CHECK (amount > 0),
  fx_rate_at_txn NUMERIC NOT NULL CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  base_amount NUMERIC NOT NULL CHECK (base_amount > 0),
  expense_date TEXT NOT NULL,
  vendor_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending_approval','approved','rejected')),
  journal_entry_id TEXT REFERENCES journal_entries(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '',
  approved_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_source_ref ON expenses(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_expenses_branch_dt ON expenses(branch_id, expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_shift ON expenses(shift_id);

CREATE TABLE IF NOT EXISTS debt_accounts (
  id TEXT PRIMARY KEY,
  debt_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  debt_type TEXT NOT NULL CHECK (debt_type IN ('receivable','payable')),
  party_type TEXT NOT NULL DEFAULT 'external' CHECK (party_type IN ('customer','supplier','staff','external')),
  party_id TEXT NOT NULL DEFAULT '',
  party_name TEXT NOT NULL,
  party_phone TEXT NOT NULL DEFAULT '',
  source_ref TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  original_amount NUMERIC NOT NULL CHECK (original_amount > 0),
  fx_rate_at_txn NUMERIC NOT NULL CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  original_base NUMERIC NOT NULL CHECK (original_base > 0),
  paid_base NUMERIC NOT NULL DEFAULT 0 CHECK (paid_base >= 0),
  remaining_base NUMERIC NOT NULL CHECK (remaining_base >= 0),
  due_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','partial','settled','written_off')),
  notes TEXT NOT NULL DEFAULT '',
  journal_entry_id TEXT REFERENCES journal_entries(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_debts_source_ref ON debt_accounts(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_debts_branch_type ON debt_accounts(branch_id, debt_type, status);

CREATE TABLE IF NOT EXISTS debt_payments (
  id TEXT PRIMARY KEY,
  debt_id TEXT NOT NULL REFERENCES debt_accounts(id) ON DELETE RESTRICT,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  shift_id TEXT REFERENCES pos_shifts(id) ON DELETE SET NULL,
  source_ref TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','kuraimi','bank_transfer','card','wallet')),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  amount NUMERIC NOT NULL CHECK (amount > 0),
  fx_rate_at_txn NUMERIC NOT NULL CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  base_amount NUMERIC NOT NULL CHECK (base_amount > 0),
  reference_no TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  journal_entry_id TEXT REFERENCES journal_entries(id) ON DELETE SET NULL,
  received_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_debt_pay_source_ref ON debt_payments(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_debt_pay_debt ON debt_payments(debt_id, created_at);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id TEXT PRIMARY KEY,
  run_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  period_month TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','paid')),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  total_gross_base NUMERIC NOT NULL DEFAULT 0 CHECK (total_gross_base >= 0),
  total_allowances_base NUMERIC NOT NULL DEFAULT 0 CHECK (total_allowances_base >= 0),
  total_bonuses_base NUMERIC NOT NULL DEFAULT 0 CHECK (total_bonuses_base >= 0),
  total_deductions_base NUMERIC NOT NULL DEFAULT 0 CHECK (total_deductions_base >= 0),
  total_net_base NUMERIC NOT NULL DEFAULT 0 CHECK (total_net_base >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '',
  approved_at TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL DEFAULT '',
  journal_entry_id TEXT REFERENCES journal_entries(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(branch_id, period_month)
);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_branch ON payroll_runs(branch_id, status);

CREATE TABLE IF NOT EXISTS payroll_items (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  staff_name TEXT NOT NULL DEFAULT '',
  staff_role TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  base_salary NUMERIC NOT NULL DEFAULT 0 CHECK (base_salary >= 0),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  base_salary_base NUMERIC NOT NULL DEFAULT 0 CHECK (base_salary_base >= 0),
  allowances_base NUMERIC NOT NULL DEFAULT 0 CHECK (allowances_base >= 0),
  commission_base NUMERIC NOT NULL DEFAULT 0 CHECK (commission_base >= 0),
  bonuses_base NUMERIC NOT NULL DEFAULT 0 CHECK (bonuses_base >= 0),
  deductions_base NUMERIC NOT NULL DEFAULT 0 CHECK (deductions_base >= 0),
  advances_deducted_base NUMERIC NOT NULL DEFAULT 0 CHECK (advances_deducted_base >= 0),
  net_salary_base NUMERIC NOT NULL DEFAULT 0 CHECK (net_salary_base >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','kuraimi','bank_transfer','wallet')),
  paid_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (paid_status IN ('unpaid','paid')),
  paid_at TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(run_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_payroll_items_run ON payroll_items(run_id);

CREATE TABLE IF NOT EXISTS branch_reconciliations (
  id TEXT PRIMARY KEY,
  recon_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  sales_revenue_base NUMERIC NOT NULL DEFAULT 0,
  repairs_revenue_base NUMERIC NOT NULL DEFAULT 0,
  returns_base NUMERIC NOT NULL DEFAULT 0,
  cogs_base NUMERIC NOT NULL DEFAULT 0,
  expenses_base NUMERIC NOT NULL DEFAULT 0,
  payroll_base NUMERIC NOT NULL DEFAULT 0,
  net_profit_base NUMERIC NOT NULL DEFAULT 0,
  inventory_value_base NUMERIC NOT NULL DEFAULT 0,
  shift_variance_base NUMERIC NOT NULL DEFAULT 0,
  transfers_in_transit_count INTEGER NOT NULL DEFAULT 0,
  receivables_base NUMERIC NOT NULL DEFAULT 0,
  payables_base NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'reconciled' CHECK (status IN ('open','reconciled','discrepancy')),
  notes TEXT NOT NULL DEFAULT '',
  reconciled_by TEXT NOT NULL DEFAULT '',
  reconciled_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reconciliations_branch ON branch_reconciliations(branch_id, period_to);
