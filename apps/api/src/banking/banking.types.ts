import type { QueryResultRow } from 'pg';

export interface BankAccountRow extends QueryResultRow {
  id: string;
  organization_id: string;
  name: string;
  kind: 'bank' | 'cash';
  ledger_account_id: string;
  ledger_code: string;
  ledger_name: string;
  is_active: boolean;
}

export interface BankStatementRow extends QueryResultRow {
  id: string;
  organization_id: string;
  payment_account_id: string;
  ledger_account_id: string;
  period_start: string;
  period_end: string;
  opening_balance: string;
  closing_balance: string;
  filename: string;
  line_count: number;
  skipped_count: number;
  status: 'imported' | 'reconciled';
  book_opening_balance: string | null;
  book_closing_balance: string | null;
  cleared_balance: string | null;
  difference: string | null;
  difference_acknowledged: boolean;
  reconciliation_note: string | null;
  imported_at: string;
  reconciled_at: string | null;
}

export interface BankStatementLineRow extends QueryResultRow {
  id: string;
  statement_id: string;
  line_no: number;
  transaction_date: string;
  description: string;
  reference: string | null;
  amount: string;
  balance: string | null;
  status: 'unmatched' | 'partially_matched' | 'matched' | 'ignored';
  ignored_reason: string | null;
}

export interface BankMatchRow extends QueryResultRow {
  id: string;
  statement_line_id: string;
  journal_line_id: string;
  amount: string;
  source: 'auto' | 'manual' | 'created';
  created_at: string;
}

export interface BankCandidateRow extends QueryResultRow {
  journal_line_id: string;
  entry_id: string;
  entry_date: string;
  voucher_type: string;
  voucher_number: string;
  description: string;
  reference: string | null;
  remaining_amount: string;
}

export interface ImportStatementRow extends QueryResultRow {
  statement_id: string;
  inserted_count: number;
  skipped_count: number;
  duplicate_hints: number;
}

export interface CountRow extends QueryResultRow {
  count: string;
  amount?: string;
}
