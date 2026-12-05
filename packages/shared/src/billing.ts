import { z } from 'zod';
import { moneyStringSchema } from './journal.js';

export const partyKindSchema = z.enum(['customer', 'vendor', 'both']);
export type PartyKind = z.infer<typeof partyKindSchema>;

export const taxCodeKindSchema = z.enum(['sales', 'purchase']);
export type TaxCodeKind = z.infer<typeof taxCodeKindSchema>;

export const documentTypeSchema = z.enum([
  'sales_invoice',
  'purchase_bill',
  'sales_credit_note',
  'purchase_debit_note',
]);
export type DocumentType = z.infer<typeof documentTypeSchema>;

export const documentStatusSchema = z.enum([
  'draft',
  'issued',
  'partially_paid',
  'paid',
  'partially_applied',
  'applied',
  'void',
]);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

export const paymentDirectionSchema = z.enum(['receipt', 'payment']);
export type PaymentDirection = z.infer<typeof paymentDirectionSchema>;

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

const quantitySchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?$/, 'expected a positive decimal quantity')
  .refine((value) => !/^0(\.0{1,4})?$/.test(value), 'quantity must be greater than zero');

const rateSchema = z
  .string()
  .regex(/^(100(\.0{1,2})?|([0-9]{1,2})(\.[0-9]{1,2})?)$/, 'expected a rate from 0 to 100');

export const partySchema = z.object({
  kind: partyKindSchema,
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(254).nullable().optional(),
  phone: z.string().trim().min(1).max(50).nullable().optional(),
  taxId: z.string().trim().min(1).max(64).nullable().optional(),
  billingAddress: z.string().trim().min(1).max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
});

export const taxCodeSchema = z.object({
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(100),
  kind: taxCodeKindSchema,
  rate: rateSchema,
  accountId: z.string().uuid(),
  isActive: z.boolean().optional(),
});

export const documentLineSchema = z.object({
  description: z.string().trim().min(1).max(500),
  quantity: quantitySchema,
  unitPrice: moneyStringSchema,
  accountId: z.string().uuid(),
  taxCodeId: z.string().uuid().nullable().optional(),
});

const documentDraftBase = {
  partyId: z.string().uuid(),
  issueDate: dateString,
  dueDate: dateString.nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  lines: z.array(documentLineSchema).min(1).max(100),
};

function validateDueDate(
  value: { docType?: DocumentType; issueDate: string; dueDate?: string | null | undefined },
  context: z.RefinementCtx,
): void {
  const needsDueDate =
    value.docType === 'sales_invoice' ||
    value.docType === 'purchase_bill' ||
    value.docType === undefined;

  if (needsDueDate) {
    if (!value.dueDate) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dueDate'],
        message: 'invoices and bills require a due date',
      });
    } else if (value.dueDate < value.issueDate) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dueDate'],
        message: 'due date must be on or after the issue date',
      });
    }
  } else if (value.dueDate) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['dueDate'],
      message: 'credit/debit notes do not have a due date',
    });
  }
}

export const createDocumentSchema = z
  .object({
    docType: documentTypeSchema,
    ...documentDraftBase,
  })
  .superRefine(validateDueDate);

// The RPC validates due-date rules against the stored document type.
export const updateDocumentSchema = z.object(documentDraftBase);

export const documentListQuerySchema = z.object({
  docType: documentTypeSchema.optional(),
  status: z.union([documentStatusSchema, z.literal('open')]).optional(),
  partyId: z.string().uuid().optional(),
  openOnly: z.enum(['true', 'false']).optional(),
});

function cents(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export const paymentAllocationSchema = z.object({
  documentId: z.string().uuid(),
  amount: moneyStringSchema.refine(
    (value) => !/^0(\.0{1,2})?$/.test(value),
    'allocation must be greater than zero',
  ),
});

export const recordPartyPaymentSchema = z
  .object({
    partyId: z.string().uuid(),
    direction: paymentDirectionSchema,
    amount: moneyStringSchema.refine(
      (value) => !/^0(\.0{1,2})?$/.test(value),
      'amount must be greater than zero',
    ),
    paidOn: dateString,
    method: z.string().trim().min(1).max(50),
    paymentAccountId: z.string().uuid(),
    allocations: z.array(paymentAllocationSchema).max(100),
    clientRequestId: z.string().uuid(),
  })
  .superRefine((value, context) => {
    const total = value.allocations.reduce((sum, allocation) => sum + cents(allocation.amount), 0n);

    if (total > cents(value.amount)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allocations'],
        message: 'allocations cannot exceed the payment amount',
      });
    }
  });

export const allocatePaymentSchema = z.object({
  allocations: z.array(paymentAllocationSchema).min(1).max(100),
});

export const applyCreditSchema = z.object({
  targetDocumentId: z.string().uuid(),
  amount: moneyStringSchema.refine(
    (value) => !/^0(\.0{1,2})?$/.test(value),
    'credit amount must be greater than zero',
  ),
});

export type PartyInput = z.infer<typeof partySchema>;
export type TaxCodeInput = z.infer<typeof taxCodeSchema>;
export type DocumentLineInput = z.infer<typeof documentLineSchema>;
export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
export type RecordPartyPaymentInput = z.infer<typeof recordPartyPaymentSchema>;
export type AllocatePaymentInput = z.infer<typeof allocatePaymentSchema>;
export type ApplyCreditInput = z.infer<typeof applyCreditSchema>;

export interface Party {
  id: string;
  organizationId: string;
  kind: PartyKind;
  name: string;
  email: string | null;
  phone: string | null;
  taxId: string | null;
  billingAddress: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface TaxCode {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  kind: TaxCodeKind;
  rate: string;
  accountId: string;
  isActive: boolean;
  createdAt: string;
}

export interface DocumentLine {
  id: string;
  lineNo: number;
  description: string;
  quantity: string;
  unitPrice: string;
  netAmount: string;
  taxCodeId: string | null;
  taxRate: string;
  taxAmount: string;
  accountId: string;
  total: string;
}

export interface DocumentSummary {
  id: string;
  organizationId: string;
  docType: DocumentType;
  partyId: string;
  partyName?: string;
  status: DocumentStatus;
  number: string | null;
  fiscalYearId: string | null;
  issueDate: string;
  dueDate: string | null;
  subtotal: string;
  taxTotal: string;
  total: string;
  amountPaid: string;
  amountCredited: string;
  amountApplied: string;
  outstandingAmount: string;
  journalEntryId: string | null;
  notes: string | null;
  issuedAt: string | null;
  voidedAt: string | null;
  createdAt: string;
}

export interface DocumentPayment {
  paymentId: string;
  amount: string;
  paidOn: string;
  method: string;
  direction: PaymentDirection;
  paymentAccountId: string;
  clientRequestId: string;
  createdAt: string;
}

export interface CreditApplication {
  id: string;
  sourceDocumentId: string;
  targetDocumentId: string;
  amount: string;
  createdAt: string;
}

export interface DocumentDetail extends DocumentSummary {
  lines: DocumentLine[];
  payments: DocumentPayment[];
  credits: CreditApplication[];
}

export interface PartyPaymentAllocation {
  documentId: string;
  amount: string;
}

export interface PartyPayment {
  id: string;
  organizationId: string;
  partyId: string;
  direction: PaymentDirection;
  amount: string;
  unallocatedAmount: string;
  paidOn: string;
  method: string;
  paymentAccountId: string;
  journalEntryId: string;
  clientRequestId: string;
  createdAt: string;
  allocations: PartyPaymentAllocation[];
}

export interface AgeingRow {
  partyId: string;
  partyName: string;
  current: string;
  days1To30: string;
  days31To60: string;
  days61To90: string;
  daysOver90: string;
  credits: string;
  total: string;
}

export interface AgeingReport {
  rows: AgeingRow[];
  subledgerTotal: string;
  controlBalance: string;
  unreconciled: string;
}
