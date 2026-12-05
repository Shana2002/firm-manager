import { z } from 'zod';
import { moneyStringSchema } from './journal.js';

export const collectionKindSchema = z.enum(['income', 'expense']);
export type CollectionKind = z.infer<typeof collectionKindSchema>;

export const collectionStatusSchema = z.enum([
  'draft',
  'submitted',
  'needs_info',
  'approved',
  'rejected',
]);
export type CollectionStatus = z.infer<typeof collectionStatusSchema>;

export const collectionSettlementSchema = z.enum([
  'paid_company',
  'paid_owner',
  'received',
  'unpaid',
]);
export type CollectionSettlement = z.infer<typeof collectionSettlementSchema>;

export const collectionReviewActionSchema = z.enum(['approve', 'reject', 'request_info']);
export type CollectionReviewAction = z.infer<typeof collectionReviewActionSchema>;

export const collectionAmountSchema = moneyStringSchema.refine(
  (value) => !/^0(\.0{1,2})?$/.test(value),
  'amount must be greater than zero',
);

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

const collectionDraftShape = {
  kind: collectionKindSchema,
  billingDate: dateString,
  description: z.string().trim().min(1).max(500),
  amount: collectionAmountSchema,
  suggestedLedgerId: z.string().uuid().nullable().optional(),
  settlement: collectionSettlementSchema,
  paymentAccountId: z.string().uuid().nullable().optional(),
  partyName: z.string().trim().max(200).nullable().optional(),
};

function validateSettlement(
  value: {
    kind: CollectionKind;
    settlement: CollectionSettlement;
    paymentAccountId?: string | null | undefined;
  },
  context: z.RefinementCtx,
): void {
  const valid =
    (value.kind === 'expense' &&
      ['paid_company', 'paid_owner', 'unpaid'].includes(value.settlement)) ||
    (value.kind === 'income' && ['received', 'unpaid'].includes(value.settlement));

  if (!valid) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['settlement'],
      message: 'settlement does not match the transaction kind',
    });
  }

  const needsAccount = value.settlement === 'paid_company' || value.settlement === 'received';

  if (needsAccount && !value.paymentAccountId) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['paymentAccountId'],
      message: 'a payment account is required',
    });
  }

  if (!needsAccount && value.paymentAccountId) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['paymentAccountId'],
      message: 'a payment account is only allowed for paid/received settlements',
    });
  }
}

export const collectionTransactionDraftSchema = z
  .object(collectionDraftShape)
  .superRefine(validateSettlement);

export const createCollectionTransactionSchema = z
  .object({
    ...collectionDraftShape,
    submit: z.boolean().optional(),
  })
  .superRefine(validateSettlement);

export const updateCollectionTransactionSchema = z
  .object(collectionDraftShape)
  .superRefine(validateSettlement);

export const reviewCollectionTransactionSchema = z
  .object({
    action: collectionReviewActionSchema,
    ledgerId: z.string().uuid().nullable().optional(),
    comment: z.string().trim().max(2000).nullable().optional(),
  })
  .superRefine((value, context) => {
    if (value.action === 'approve' && !value.ledgerId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ledgerId'],
        message: 'a final ledger is required to approve',
      });
    }

    if (value.action === 'request_info' && !value.comment) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comment'],
        message: 'a comment is required to request information',
      });
    }
  });

export const recordCollectionPaymentSchema = z.object({
  amount: collectionAmountSchema,
  paidOn: dateString,
  method: z.string().trim().min(1).max(50),
  paymentAccountId: z.string().uuid(),
  clientRequestId: z.string().uuid(),
});

export const collectionAttachmentSchema = z.object({
  storagePath: z.string().trim().min(1).max(500),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(10 * 1024 * 1024),
});
export type CollectionAttachmentInput = z.infer<typeof collectionAttachmentSchema>;

export const collectionCommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const collectionListQuerySchema = z.object({
  status: collectionStatusSchema.optional(),
  kind: collectionKindSchema.optional(),
});

export type CollectionTransactionDraft = z.infer<typeof collectionTransactionDraftSchema>;
export type CreateCollectionTransactionInput = z.infer<typeof createCollectionTransactionSchema>;
export type UpdateCollectionTransactionInput = z.infer<typeof updateCollectionTransactionSchema>;
export type ReviewCollectionTransactionInput = z.infer<typeof reviewCollectionTransactionSchema>;
export type RecordCollectionPaymentInput = z.infer<typeof recordCollectionPaymentSchema>;

export interface CollectionLedgerOption {
  id: string;
  code: string;
  name: string;
  type: string;
}

export interface CollectionPaymentAccount {
  id: string;
  name: string;
  kind: 'bank' | 'cash';
  ledgerAccountId: string;
}

export interface CollectionTransactionSummary {
  id: string;
  organizationId: string;
  organizationName?: string;
  firmName?: string;
  kind: CollectionKind;
  status: CollectionStatus;
  billingDate: string;
  description: string;
  amount: string;
  currency: string;
  partyName: string | null;
  suggestedLedgerId: string | null;
  ledgerId: string | null;
  settlement: CollectionSettlement;
  paymentAccountId: string | null;
  journalEntryId: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface CollectionAttachment {
  id: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: string;
  createdAt: string;
}

export interface CollectionComment {
  id: string;
  authorId: string | null;
  kind: 'comment' | 'request_info' | 'rejection';
  body: string;
  createdAt: string;
}

export interface CollectionPayment {
  id: string;
  amount: string;
  paidOn: string;
  method: string;
  paymentAccountId: string;
  journalEntryId: string;
  clientRequestId: string;
  createdAt: string;
}

export interface CollectionTransactionDetail extends CollectionTransactionSummary {
  paidAmount: string;
  outstandingAmount: string;
  attachments: CollectionAttachment[];
  comments: CollectionComment[];
  payments: CollectionPayment[];
}
