import type { DocumentStatus, DocumentType, PartyKind } from './types';

export const partyKindLabels: Record<PartyKind, string> = {
  customer: 'Customer',
  vendor: 'Vendor',
  both: 'Customer & vendor',
};

export const documentTypeLabels: Record<DocumentType, string> = {
  sales_invoice: 'Sales invoice',
  purchase_bill: 'Purchase bill',
  sales_credit_note: 'Credit note',
  purchase_debit_note: 'Debit note',
};

export const documentStatusLabels: Record<DocumentStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  partially_applied: 'Partially applied',
  applied: 'Applied',
  void: 'Void',
};

export function documentStatusClass(status: DocumentStatus): string {
  if (status === 'paid' || status === 'applied') {
    return 'status-chip status-approved';
  }

  if (status === 'partially_paid' || status === 'partially_applied') {
    return 'status-chip status-needs_info';
  }

  if (status === 'issued') {
    return 'status-chip status-submitted';
  }

  if (status === 'void') {
    return 'status-chip status-rejected';
  }

  return 'status-chip status-draft';
}

export function formatDocumentNumber(
  docType: DocumentType,
  number: string | null,
  issueDate: string,
): string {
  if (!number) {
    return 'Draft';
  }

  const prefix =
    docType === 'sales_invoice'
      ? 'INV'
      : docType === 'purchase_bill'
        ? 'BILL'
        : docType === 'sales_credit_note'
          ? 'CN'
          : 'DN';

  return `${prefix}-${issueDate.slice(0, 4)}-${number.padStart(4, '0')}`;
}
