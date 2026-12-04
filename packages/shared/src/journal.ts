import { z } from 'zod';

export const voucherTypeSchema = z.enum(['payment', 'receipt', 'journal', 'contra']);

export type VoucherType = z.infer<typeof voucherTypeSchema>;

/** Non-negative decimal string: up to 12 integer digits and at most 2 decimals. */
export const moneyStringSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/, 'expected a non-negative decimal string');

const zeroMoneyPattern = /^0(\.0{1,2})?$/;

export const journalLineDraftSchema = z
  .object({
    accountId: z.string().uuid(),
    debit: moneyStringSchema,
    credit: moneyStringSchema,
    description: z.string().max(500).optional(),
  })
  .refine((line) => zeroMoneyPattern.test(line.debit) !== zeroMoneyPattern.test(line.credit), {
    message: 'exactly one of debit or credit must be positive',
    path: ['debit'],
  });

export type JournalLineDraft = z.infer<typeof journalLineDraftSchema>;

export const voucherDraftSchema = z.object({
  organizationId: z.string().uuid(),
  voucherType: voucherTypeSchema,
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD'),
  description: z.string().min(1).max(500),
  reference: z.string().max(100).optional(),
  lines: z.array(journalLineDraftSchema).min(2).max(200),
});

export type VoucherDraft = z.infer<typeof voucherDraftSchema>;

export const openingBalancesDraftSchema = z.object({
  organizationId: z.string().uuid(),
  fiscalYearId: z.string().uuid(),
  description: z.string().min(1).max(500).optional(),
  lines: z.array(journalLineDraftSchema).min(2).max(200),
});

export type OpeningBalancesDraft = z.infer<typeof openingBalancesDraftSchema>;

export interface PostedVoucher {
  entryId: string;
  voucherNumber: string;
  totalDebit: string;
  totalCredit: string;
}

export type ReversalResult = PostedVoucher;
