import type {
  MembershipRole,
  OpeningBalancesDraft,
  PostedVoucher,
  ReversalResult,
  VoucherDraft,
} from '@firmmanger/shared';
import type { ActorContext } from '../auth/actor.js';

export type { ActorContext };

export interface TrialBalanceRow {
  accountId: string;
  accountCode: string;
  accountName: string;
  debitTotal: string;
  creditTotal: string;
  balance: string;
}

export interface GeneralLedgerRow {
  entryId: string;
  entryDate: string;
  voucherType: string;
  voucherNumber: string;
  description: string;
  lineNo: number;
  debit: string;
  credit: string;
  runningBalance: string;
}

export interface DayBookRow {
  entryId: string;
  entryDate: string;
  voucherType: string;
  voucherNumber: string;
  description: string;
  reference: string | null;
  totalDebit: string;
  totalCredit: string;
  lineCount: string;
}

export interface OrganizationRow {
  id: string;
  firmId: string;
  firmName: string;
  name: string;
  currency: string;
  status: string;
  role: MembershipRole;
}

export interface AccountRow {
  id: string;
  code: string;
  name: string;
  type: string;
  isPostable: boolean;
  isActive: boolean;
}

export interface FiscalYearRow {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
}

export interface PeriodRow {
  id: string;
  periodNo: number;
  startDate: string;
  endDate: string;
  status: string;
}

export interface CreatedFirmAndOrg {
  firmId: string;
  organizationId: string;
}

export type { OpeningBalancesDraft, PostedVoucher, ReversalResult, VoucherDraft };
