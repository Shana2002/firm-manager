import { z } from 'zod';

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const templateGroup = z.enum(['general', 'retail', 'salon', 'tours', 'services']);

export const createFirmAndOrgSchema = z.object({
  firmName: z.string().min(1).max(200),
  organizationName: z.string().min(1).max(200),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('USD'),
  fiscalYearStart: z.number().int().min(1).max(12).default(1),
});

export const createFiscalYearSchema = z.object({
  name: z.string().min(1).max(100),
  startDate: dateString,
});

export const reverseEntrySchema = z.object({
  reversalDate: dateString.optional(),
});

export const seedAccountsSchema = z.object({
  templateGroup: templateGroup.default('general'),
});

export const reportRangeSchema = z.object({
  from: dateString.optional(),
  to: dateString.optional(),
});

export const generalLedgerQuerySchema = reportRangeSchema.extend({
  accountId: z.string().uuid(),
});
