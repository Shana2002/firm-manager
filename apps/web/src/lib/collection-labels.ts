import type { CollectionKind, CollectionSettlement, CollectionStatus } from './types';

export const kindLabels: Record<CollectionKind, string> = {
  expense: 'Expense',
  income: 'Income',
};

export const statusLabels: Record<CollectionStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  needs_info: 'Needs info',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const settlementLabels: Record<CollectionSettlement, string> = {
  paid_company: 'Paid from company account',
  paid_owner: 'Paid by owner',
  received: 'Received',
  unpaid: 'Not paid yet',
};

export function statusClass(status: CollectionStatus): string {
  return `status-chip status-${status}`;
}
