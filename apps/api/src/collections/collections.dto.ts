import {
  collectionAttachmentSchema,
  collectionCommentSchema,
  collectionKindSchema,
  collectionListQuerySchema,
  collectionStatusSchema,
  createCollectionTransactionSchema,
  recordCollectionPaymentSchema,
  reviewCollectionTransactionSchema,
  updateCollectionTransactionSchema,
} from '@firmmanger/shared';
import { z } from 'zod';

export {
  collectionAttachmentSchema,
  collectionCommentSchema,
  createCollectionTransactionSchema,
  recordCollectionPaymentSchema,
  reviewCollectionTransactionSchema,
  updateCollectionTransactionSchema,
};

export const uuidParamSchema = z.string().uuid();

export const collectionListSchema = collectionListQuerySchema;

export const inboxQuerySchema = z.object({
  status: collectionStatusSchema.optional(),
  organizationId: z.string().uuid().optional(),
  kind: collectionKindSchema.optional(),
});
