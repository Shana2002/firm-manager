import type {
  CollectionAttachment,
  CollectionComment,
  CollectionLedgerOption,
  CollectionPayment,
  CollectionPaymentAccount,
  CollectionSettlement,
  CollectionStatus,
  CollectionTransactionDetail,
  CollectionTransactionSummary,
  CollectionKind,
} from '@firmmanger/shared';
import type { QueryResultRow } from 'pg';

export interface CollectionOptions {
  ledgers: CollectionLedgerOption[];
  paymentAccounts: CollectionPaymentAccount[];
}

export interface CollectionTransactionRow extends QueryResultRow {
  id: string;
  organization_id: string;
  organization_name?: string;
  firm_name?: string;
  kind: CollectionKind;
  status: CollectionStatus;
  billing_date: string;
  description: string;
  amount: string;
  currency: string;
  party_name: string | null;
  suggested_ledger_id: string | null;
  ledger_id: string | null;
  settlement: CollectionSettlement;
  payment_account_id: string | null;
  journal_entry_id: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  created_at: string;
  created_by: string | null;
  paid_amount?: string;
  outstanding_amount?: string;
}

export interface CollectionAttachmentRow extends QueryResultRow {
  id: string;
  storage_path: string;
  mime_type: string;
  size_bytes: string;
  created_at: string;
}

export interface CollectionCommentRow extends QueryResultRow {
  id: string;
  author_id: string | null;
  kind: CollectionComment['kind'];
  body: string;
  created_at: string;
}

export interface CollectionPaymentRow extends QueryResultRow {
  id: string;
  amount: string;
  paid_on: string;
  method: string;
  payment_account_id: string;
  journal_entry_id: string;
  client_request_id: string;
  created_at: string;
}

export interface CollectionLedgerRow extends QueryResultRow {
  id: string;
  code: string;
  name: string;
  type: string;
}

export interface CollectionPaymentAccountRow extends QueryResultRow {
  id: string;
  name: string;
  kind: 'bank' | 'cash';
  ledger_account_id: string;
}

export function toSummary(row: CollectionTransactionRow): CollectionTransactionSummary {
  return {
    id: row.id,
    organizationId: row.organization_id,
    ...(row.organization_name === undefined ? {} : { organizationName: row.organization_name }),
    ...(row.firm_name === undefined ? {} : { firmName: row.firm_name }),
    kind: row.kind,
    status: row.status,
    billingDate: row.billing_date,
    description: row.description,
    amount: row.amount,
    currency: row.currency,
    partyName: row.party_name,
    suggestedLedgerId: row.suggested_ledger_id,
    ledgerId: row.ledger_id,
    settlement: row.settlement,
    paymentAccountId: row.payment_account_id,
    journalEntryId: row.journal_entry_id,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    createdBy: row.created_by,
  };
}

export function toDetail(
  row: CollectionTransactionRow,
  attachments: CollectionAttachment[],
  comments: CollectionComment[],
  payments: CollectionPayment[],
): CollectionTransactionDetail {
  return {
    ...toSummary(row),
    paidAmount: row.paid_amount ?? '0',
    outstandingAmount: row.outstanding_amount ?? row.amount,
    attachments,
    comments,
    payments,
  };
}
