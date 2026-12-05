import type {
  AgeingRow,
  CreditApplication,
  DocumentDetail,
  DocumentLine,
  DocumentPayment,
  DocumentStatus,
  DocumentSummary,
  DocumentType,
  Party,
  PartyKind,
  PartyPayment,
  PartyPaymentAllocation,
  PaymentDirection,
  TaxCode,
  TaxCodeKind,
} from '@firmmanger/shared';
import type { QueryResultRow } from 'pg';

export interface PartyRow extends QueryResultRow {
  id: string;
  organization_id: string;
  kind: PartyKind;
  name: string;
  email: string | null;
  phone: string | null;
  tax_id: string | null;
  billing_address: string | null;
  is_active: boolean;
  created_at: string;
}

export interface TaxCodeRow extends QueryResultRow {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  kind: TaxCodeKind;
  rate: string;
  account_id: string;
  is_active: boolean;
  created_at: string;
}

export interface DocumentRow extends QueryResultRow {
  id: string;
  organization_id: string;
  doc_type: DocumentType;
  party_id: string;
  party_name?: string;
  status: DocumentStatus;
  number: string | null;
  fiscal_year_id: string | null;
  issue_date: string;
  due_date: string | null;
  subtotal: string;
  tax_total: string;
  total: string;
  amount_paid: string;
  amount_credited: string;
  amount_applied: string;
  outstanding_amount: string;
  journal_entry_id: string | null;
  notes: string | null;
  issued_at: string | null;
  voided_at: string | null;
  created_at: string;
}

export interface DocumentLineRow extends QueryResultRow {
  id: string;
  line_no: number;
  description: string;
  quantity: string;
  unit_price: string;
  net_amount: string;
  tax_code_id: string | null;
  tax_rate: string;
  tax_amount: string;
  account_id: string;
  total: string;
}

export interface DocumentPaymentRow extends QueryResultRow {
  payment_id: string;
  amount: string;
  paid_on: string;
  method: string;
  direction: PaymentDirection;
  payment_account_id: string;
  client_request_id: string;
  created_at: string;
}

export interface CreditApplicationRow extends QueryResultRow {
  id: string;
  source_document_id: string;
  target_document_id: string;
  amount: string;
  created_at: string;
}

export interface PartyPaymentRow extends QueryResultRow {
  id: string;
  organization_id: string;
  party_id: string;
  direction: PaymentDirection;
  amount: string;
  unallocated_amount: string;
  paid_on: string;
  method: string;
  payment_account_id: string;
  journal_entry_id: string;
  client_request_id: string;
  created_at: string;
}

export interface AllocationRow extends QueryResultRow {
  payment_id: string;
  document_id: string;
  amount: string;
}

export interface AgeingRowDb extends QueryResultRow {
  party_id: string;
  party_name: string;
  current_amount: string;
  days_1_30: string;
  days_31_60: string;
  days_61_90: string;
  days_over_90: string;
  credits: string;
  total: string;
}

export function toParty(row: PartyRow): Party {
  return {
    id: row.id,
    organizationId: row.organization_id,
    kind: row.kind,
    name: row.name,
    email: row.email,
    phone: row.phone,
    taxId: row.tax_id,
    billingAddress: row.billing_address,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

export function toTaxCode(row: TaxCodeRow): TaxCode {
  return {
    id: row.id,
    organizationId: row.organization_id,
    code: row.code,
    name: row.name,
    kind: row.kind,
    rate: row.rate,
    accountId: row.account_id,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

export function toDocumentSummary(row: DocumentRow): DocumentSummary {
  return {
    id: row.id,
    organizationId: row.organization_id,
    docType: row.doc_type,
    partyId: row.party_id,
    ...(row.party_name === undefined ? {} : { partyName: row.party_name }),
    status: row.status,
    number: row.number,
    fiscalYearId: row.fiscal_year_id,
    issueDate: row.issue_date,
    dueDate: row.due_date,
    subtotal: row.subtotal,
    taxTotal: row.tax_total,
    total: row.total,
    amountPaid: row.amount_paid,
    amountCredited: row.amount_credited,
    amountApplied: row.amount_applied,
    outstandingAmount: row.outstanding_amount,
    journalEntryId: row.journal_entry_id,
    notes: row.notes,
    issuedAt: row.issued_at,
    voidedAt: row.voided_at,
    createdAt: row.created_at,
  };
}

export function toDocumentDetail(
  row: DocumentRow,
  lines: DocumentLine[],
  payments: DocumentPayment[],
  credits: CreditApplication[],
): DocumentDetail {
  return {
    ...toDocumentSummary(row),
    lines,
    payments,
    credits,
  };
}

export function toAgeingRow(row: AgeingRowDb): AgeingRow {
  return {
    partyId: row.party_id,
    partyName: row.party_name,
    current: row.current_amount,
    days1To30: row.days_1_30,
    days31To60: row.days_31_60,
    days61To90: row.days_61_90,
    daysOver90: row.days_over_90,
    credits: row.credits,
    total: row.total,
  };
}

export function toAllocation(row: AllocationRow): PartyPaymentAllocation {
  return {
    documentId: row.document_id,
    amount: row.amount,
  };
}

export function toPartyPayment(
  row: PartyPaymentRow,
  allocations: PartyPaymentAllocation[],
): PartyPayment {
  return {
    id: row.id,
    organizationId: row.organization_id,
    partyId: row.party_id,
    direction: row.direction,
    amount: row.amount,
    unallocatedAmount: row.unallocated_amount,
    paidOn: row.paid_on,
    method: row.method,
    paymentAccountId: row.payment_account_id,
    journalEntryId: row.journal_entry_id,
    clientRequestId: row.client_request_id,
    createdAt: row.created_at,
    allocations,
  };
}
