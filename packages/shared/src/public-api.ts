import { z } from 'zod';
import { documentLineSchema, documentStatusSchema, type DocumentStatus } from './billing.js';

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const moneyString = z.string().regex(/^-?\d+(\.\d{1,2})?$/, 'expected a decimal string');
const quantityString = z.string().regex(/^-?\d+(\.\d{1,4})?$/, 'expected a decimal quantity');

export const apiScopeValues = ['invoices:read', 'invoices:write', 'reports:read'] as const;

export const apiScopeSchema = z.enum(apiScopeValues);
export type ApiScope = z.infer<typeof apiScopeSchema>;

export const apiScopesSchema = z.array(apiScopeSchema).min(1).max(apiScopeValues.length);

export const createPublicInvoiceSchema = z
  .object({
    partyId: z.string().uuid(),
    issueDate: dateString,
    dueDate: dateString,
    notes: z.string().trim().max(2000).nullable().optional(),
    lines: z.array(documentLineSchema).min(1).max(100),
  })
  .superRefine((value, context) => {
    if (value.dueDate < value.issueDate) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dueDate'],
        message: 'due date must be on or after the issue date',
      });
    }
  });

export type CreatePublicInvoiceInput = z.infer<typeof createPublicInvoiceSchema>;

export const publicInvoiceLineSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number().int(),
  description: z.string(),
  quantity: quantityString,
  unitPrice: moneyString,
  netAmount: moneyString,
  taxCodeId: z.string().uuid().nullable(),
  taxRate: moneyString,
  taxAmount: moneyString,
  accountId: z.string().uuid(),
  total: moneyString,
});

export const publicInvoiceSummarySchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  number: z.string().nullable(),
  status: documentStatusSchema,
  partyId: z.string().uuid(),
  partyName: z.string().optional(),
  issueDate: dateString,
  dueDate: dateString.nullable(),
  subtotal: moneyString,
  taxTotal: moneyString,
  total: moneyString,
  amountPaid: moneyString,
  amountCredited: moneyString,
  outstandingAmount: moneyString,
  createdAt: z.string(),
});

export const publicInvoiceDetailSchema = publicInvoiceSummarySchema.extend({
  lines: z.array(publicInvoiceLineSchema),
});

export const publicInvoiceListSchema = z.object({
  data: z.array(publicInvoiceSummarySchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

export const publicInvoiceListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).max(512).optional(),
  status: documentStatusSchema.optional(),
  partyId: z.string().uuid().optional(),
});

export const publicProfitAndLossSchema = z.object({
  rows: z.array(
    z.object({
      section: z.enum(['income', 'expense']),
      accountId: z.string().uuid(),
      code: z.string(),
      name: z.string(),
      type: z.string(),
      currentAmount: moneyString,
      compareAmount: moneyString,
    }),
  ),
  incomeTotal: moneyString,
  expenseTotal: moneyString,
  netIncome: moneyString,
  compareIncomeTotal: moneyString,
  compareExpenseTotal: moneyString,
  compareNetIncome: moneyString,
});

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z
      .array(
        z.object({
          field: z.string().optional(),
          message: z.string(),
        }),
      )
      .optional(),
  }),
});

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: apiScopesSchema,
  expiresAt: z.string().datetime().nullable().optional(),
});

export const apiKeyMetadataSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  name: z.string(),
  keyPrefix: z.string(),
  scopes: z.array(apiScopeSchema),
  lastUsedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});

export const createdApiKeySchema = z.object({
  id: z.string().uuid(),
  key: z.string(),
});

export const createWebhookEndpointSchema = z.object({
  url: z.string().url().max(2048),
  description: z.string().trim().max(500).nullable().optional(),
});

export const webhookEndpointMetadataSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  url: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const createdWebhookEndpointSchema = z.object({
  id: z.string().uuid(),
  secret: z.string(),
});

export const setWebhookEndpointActiveSchema = z.object({
  isActive: z.boolean(),
});

export const webhookDeliveryLogSchema = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  endpointId: z.string().uuid(),
  eventType: z.string(),
  status: z.enum(['pending', 'delivering', 'delivered', 'failed']),
  attempts: z.number().int(),
  responseStatus: z.number().int().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  deliveredAt: z.string().nullable(),
});

export type PublicInvoiceSummary = z.infer<typeof publicInvoiceSummarySchema>;
export type PublicInvoiceDetail = z.infer<typeof publicInvoiceDetailSchema>;
export type PublicInvoiceList = z.infer<typeof publicInvoiceListSchema>;
export type ApiKeyMetadata = z.infer<typeof apiKeyMetadataSchema>;
export type WebhookEndpointMetadata = z.infer<typeof webhookEndpointMetadataSchema>;
export type WebhookDeliveryLog = z.infer<typeof webhookDeliveryLogSchema>;
export type PublicInvoiceStatus = DocumentStatus;
