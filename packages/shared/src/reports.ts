import { z } from 'zod';

export const reportDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

export const reportRangeQuerySchema = z.object({
  from: reportDateSchema.optional(),
  to: reportDateSchema.optional(),
});

export const profitAndLossQuerySchema = reportRangeQuerySchema.extend({
  compareFrom: reportDateSchema.optional(),
  compareTo: reportDateSchema.optional(),
});

export const balanceSheetQuerySchema = z.object({
  asOf: reportDateSchema.optional(),
});

export const partyStatementQuerySchema = reportRangeQuerySchema;

export const ledgerStatementQuerySchema = reportRangeQuerySchema.extend({
  accountId: z.string().uuid(),
});

export const dashboardQuerySchema = reportRangeQuerySchema;

export type ProfitAndLossQuery = z.infer<typeof profitAndLossQuerySchema>;
export type LedgerStatementQuery = z.infer<typeof ledgerStatementQuerySchema>;

export interface ProfitAndLossRow {
  section: 'income' | 'expense';
  accountId: string;
  code: string;
  name: string;
  type: string;
  currentAmount: string;
  compareAmount: string;
}

export interface ProfitAndLossReport {
  rows: ProfitAndLossRow[];
  incomeTotal: string;
  expenseTotal: string;
  netIncome: string;
  compareIncomeTotal: string;
  compareExpenseTotal: string;
  compareNetIncome: string;
}

export interface BalanceSheetRow {
  section: 'asset' | 'liability' | 'equity';
  accountId: string | null;
  code: string;
  name: string;
  type: string;
  amount: string;
}

export interface BalanceSheetReport {
  rows: BalanceSheetRow[];
  assetsTotal: string;
  liabilitiesTotal: string;
  equityTotal: string;
  balanced: boolean;
}

export interface CashFlowRow {
  category: 'operating' | 'investing' | 'financing' | 'transfer' | 'other';
  inflow: string;
  outflow: string;
  net: string;
}

export interface CashFlowReport {
  rows: CashFlowRow[];
  operatingNet: string;
  investingNet: string;
  financingNet: string;
  openingCash: string;
  closingCash: string;
  netChange: string;
  reconciled: boolean;
}

export interface PartyStatementRow {
  entryDate: string;
  kind: string;
  reference: string | null;
  description: string;
  debit: string;
  credit: string;
  runningBalance: string;
}

export interface LedgerStatementRow {
  entryDate: string;
  voucherType: string;
  voucherNumber: string;
  description: string;
  lineNo: number;
  debit: string;
  credit: string;
  runningBalance: string;
}

export interface ExpenseCategoryRow {
  accountId: string;
  code: string;
  name: string;
  amount: string;
}

export interface OrganizationDashboard {
  organizationId: string;
  organizationName?: string;
  income: string;
  expenses: string;
  net: string;
  cash: string;
  ar: string;
  ap: string;
  pendingReviews: string;
  unpaidBills: string;
}

export interface FirmDashboardRow extends OrganizationDashboard {
  organizationId: string;
  organizationName: string;
}

export interface FirmDashboardReport {
  rows: FirmDashboardRow[];
}
