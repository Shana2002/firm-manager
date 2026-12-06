import type { QueryResultRow } from 'pg';

export interface ProfitAndLossRowDb extends QueryResultRow {
  section: 'income' | 'expense';
  account_id: string;
  code: string;
  name: string;
  type: string;
  current_amount: string;
  compare_amount: string;
}

export interface BalanceSheetRowDb extends QueryResultRow {
  section: 'asset' | 'liability' | 'equity';
  account_id: string | null;
  code: string;
  name: string;
  type: string;
  amount: string;
}

export interface CashFlowRowDb extends QueryResultRow {
  category: 'operating' | 'investing' | 'financing' | 'transfer' | 'other';
  inflow: string;
  outflow: string;
  net: string;
}

export interface CashBalanceRowDb extends QueryResultRow {
  opening: string;
  closing: string;
}

export interface PartyStatementRowDb extends QueryResultRow {
  entry_date: string;
  kind: string;
  reference: string | null;
  description: string;
  debit: string;
  credit: string;
  running_balance: string;
}

export interface LedgerStatementRowDb extends QueryResultRow {
  entry_date: string;
  voucher_type: string;
  voucher_number: string;
  description: string;
  line_no: number;
  debit: string;
  credit: string;
  running_balance: string;
}

export interface DashboardRowDb extends QueryResultRow {
  income: string;
  expenses: string;
  net: string;
  cash: string;
  ar: string;
  ap: string;
  pending_reviews: string;
  unpaid_bills: string;
}

export interface FirmDashboardRowDb extends DashboardRowDb {
  organization_id: string;
  organization_name: string;
}

export interface OrganizationNameRowDb extends QueryResultRow {
  name: string;
}
