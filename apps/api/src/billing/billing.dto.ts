import {
  allocatePaymentSchema,
  applyCreditSchema,
  createDocumentSchema,
  documentListQuerySchema,
  partySchema,
  recordPartyPaymentSchema,
  taxCodeSchema,
  updateDocumentSchema,
} from '@firmmanger/shared';
import { z } from 'zod';

export {
  allocatePaymentSchema,
  applyCreditSchema,
  createDocumentSchema,
  documentListQuerySchema,
  partySchema,
  recordPartyPaymentSchema,
  taxCodeSchema,
  updateDocumentSchema,
};

export const uuidParamSchema = z.string().uuid();

export const ageingKindSchema = z.enum(['receivables', 'payables']);
