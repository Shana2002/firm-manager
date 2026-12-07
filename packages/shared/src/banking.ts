import { z } from 'zod';
import { moneyStringSchema } from './journal.js';

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const signedMoney = z
  .string()
  .regex(/^-?(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/, 'expected a signed decimal string');

export const bankStatementStatusSchema = z.enum(['imported', 'reconciled']);
export const bankLineStatusSchema = z.enum([
  'unmatched',
  'partially_matched',
  'matched',
  'ignored',
]);
export const bankMatchSourceSchema = z.enum(['auto', 'manual', 'created']);

export const bankAccountSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  name: z.string(),
  kind: z.literal('bank'),
  ledgerAccountId: z.string().uuid(),
  ledgerCode: z.string(),
  ledgerName: z.string(),
  isActive: z.boolean(),
});
export type BankAccount = z.infer<typeof bankAccountSchema>;

export const createBankAccountSchema = z.object({
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().min(1).max(32),
});

export const bankColumnMappingSchema = z
  .object({
    date: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(200),
    reference: z.string().trim().min(1).max(200).nullable().optional(),
    balance: z.string().trim().min(1).max(200).nullable().optional(),
    amount: z.string().trim().min(1).max(200).nullable().optional(),
    debit: z.string().trim().min(1).max(200).nullable().optional(),
    credit: z.string().trim().min(1).max(200).nullable().optional(),
    dateFormat: z.enum(['iso', 'dmy', 'mdy']).optional(),
    decimalSeparator: z.enum(['.', ',']).optional(),
  })
  .superRefine((value, context) => {
    const hasAmount = Boolean(value.amount);
    const hasDebitCredit = Boolean(value.debit && value.credit);

    if (!hasAmount && !hasDebitCredit) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'map either amount or both debit and credit',
      });
    }
  });
export type BankColumnMapping = z.infer<typeof bankColumnMappingSchema>;

export const previewBankStatementSchema = z.object({
  paymentAccountId: z.string().uuid().optional(),
  csvText: z.string().min(1).max(1_000_000),
  mapping: bankColumnMappingSchema.optional(),
});
export type PreviewBankStatementInput = z.infer<typeof previewBankStatementSchema>;

export const importBankStatementSchema = z.object({
  paymentAccountId: z.string().uuid(),
  filename: z.string().trim().min(1).max(255),
  csvText: z.string().min(1).max(1_000_000),
  mapping: bankColumnMappingSchema,
  periodStart: dateString,
  periodEnd: dateString,
  openingBalance: signedMoney,
  closingBalance: signedMoney,
});
export type ImportBankStatementInput = z.infer<typeof importBankStatementSchema>;

export const bankStatementLinePreviewSchema = z.object({
  lineNo: z.number().int().positive(),
  date: dateString,
  description: z.string(),
  reference: z.string().nullable(),
  amount: signedMoney,
  balance: signedMoney.nullable(),
});
export type BankStatementLinePreview = z.infer<typeof bankStatementLinePreviewSchema>;

export const bankPreviewErrorSchema = z.object({
  row: z.number().int().positive().nullable(),
  field: z.string().optional(),
  message: z.string(),
});
export type BankPreviewError = z.infer<typeof bankPreviewErrorSchema>;

export const bankPreviewTotalsSchema = z.object({
  count: z.number().int().nonnegative(),
  inflow: moneyStringSchema,
  outflow: moneyStringSchema,
  net: signedMoney,
});
export type BankPreviewTotals = z.infer<typeof bankPreviewTotalsSchema>;

export const bankStatementPreviewSchema = z.object({
  headers: z.array(z.string()),
  detectedMapping: bankColumnMappingSchema,
  rows: z.array(bankStatementLinePreviewSchema),
  errors: z.array(bankPreviewErrorSchema),
  totals: bankPreviewTotalsSchema,
  suggestedOpening: signedMoney.nullable(),
  suggestedClosing: signedMoney.nullable(),
  suggestedPeriodStart: dateString.nullable(),
  suggestedPeriodEnd: dateString.nullable(),
  duplicateHints: z.number().int().nonnegative(),
});
export type BankStatementPreview = z.infer<typeof bankStatementPreviewSchema>;

export const bankStatementSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  paymentAccountId: z.string().uuid(),
  ledgerAccountId: z.string().uuid(),
  periodStart: dateString,
  periodEnd: dateString,
  openingBalance: signedMoney,
  closingBalance: signedMoney,
  filename: z.string(),
  lineCount: z.number().int(),
  skippedCount: z.number().int(),
  status: bankStatementStatusSchema,
  bookOpeningBalance: signedMoney.nullable(),
  bookClosingBalance: signedMoney.nullable(),
  clearedBalance: signedMoney.nullable(),
  difference: signedMoney.nullable(),
  differenceAcknowledged: z.boolean(),
  reconciliationNote: z.string().nullable(),
  importedAt: z.string(),
  reconciledAt: z.string().nullable(),
});
export type BankStatement = z.infer<typeof bankStatementSchema>;

export const bankStatementLineSchema = z.object({
  id: z.string().uuid(),
  statementId: z.string().uuid(),
  lineNo: z.number().int(),
  transactionDate: dateString,
  description: z.string(),
  reference: z.string().nullable(),
  amount: signedMoney,
  balance: signedMoney.nullable(),
  status: bankLineStatusSchema,
  ignoredReason: z.string().nullable(),
});
export type BankStatementLine = z.infer<typeof bankStatementLineSchema>;

export const bankMatchSchema = z.object({
  id: z.string().uuid(),
  statementLineId: z.string().uuid(),
  journalLineId: z.string().uuid(),
  amount: moneyStringSchema,
  source: bankMatchSourceSchema,
  createdAt: z.string(),
});
export type BankMatch = z.infer<typeof bankMatchSchema>;

export const bankStatementDetailSchema = bankStatementSchema.extend({
  lines: z.array(bankStatementLineSchema),
  matches: z.array(bankMatchSchema),
});
export type BankStatementDetail = z.infer<typeof bankStatementDetailSchema>;

export const bankMatchCandidateSchema = z.object({
  journalLineId: z.string().uuid(),
  entryId: z.string().uuid(),
  entryDate: dateString,
  voucherType: z.string(),
  voucherNumber: z.string(),
  description: z.string(),
  reference: z.string().nullable(),
  amount: moneyStringSchema,
  remainingAmount: moneyStringSchema,
});
export type BankMatchCandidate = z.infer<typeof bankMatchCandidateSchema>;

export const matchBankLineSchema = z.object({
  journalLineId: z.string().uuid(),
  amount: moneyStringSchema.refine(
    (value) => !/^0(\.0{1,2})?$/.test(value),
    'amount must be greater than zero',
  ),
});
export type MatchBankLineInput = z.infer<typeof matchBankLineSchema>;

export const ignoreBankLineSchema = z.object({
  ignored: z.boolean(),
  reason: z.string().trim().max(500).nullable().optional(),
});

export const unmatchBankLineSchema = z.object({
  matchId: z.string().uuid(),
});

export const counterLineSchema = z.object({
  accountId: z.string().uuid(),
  amount: moneyStringSchema.refine(
    (value) => !/^0(\.0{1,2})?$/.test(value),
    'amount must be greater than zero',
  ),
  description: z.string().trim().max(500).optional(),
});

export const createBankLineEntrySchema = z.object({
  counterLines: z.array(counterLineSchema).min(1).max(50),
  description: z.string().trim().max(500).optional(),
});
export type CreateBankLineEntryInput = z.infer<typeof createBankLineEntrySchema>;

export const reconcileBankStatementSchema = z.object({
  note: z.string().trim().max(2000).nullable().optional(),
  acknowledgeDifference: z.boolean().optional(),
});
export type ReconcileBankStatementInput = z.infer<typeof reconcileBankStatementSchema>;

export const bankUnmatchedBookLineSchema = z.object({
  count: z.number().int().nonnegative(),
  amount: moneyStringSchema,
});

export const bankReconciliationReportSchema = z.object({
  statement: bankStatementSchema,
  counts: z.object({
    matched: z.number().int().nonnegative(),
    ignored: z.number().int().nonnegative(),
    unmatched: z.number().int().nonnegative(),
    partiallyMatched: z.number().int().nonnegative(),
  }),
  liveBookOpeningBalance: signedMoney,
  liveBookClosingBalance: signedMoney,
  clearedBalance: signedMoney,
  difference: signedMoney,
  unmatchedBook: bankUnmatchedBookLineSchema,
  lines: z.array(
    bankStatementLineSchema.extend({
      matches: z.array(bankMatchSchema),
    }),
  ),
});
export type BankReconciliationReport = z.infer<typeof bankReconciliationReportSchema>;

export const bankStatementListSchema = z.array(bankStatementSchema);
