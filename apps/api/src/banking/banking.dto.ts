import {
  createBankAccountSchema,
  createBankLineEntrySchema,
  ignoreBankLineSchema,
  importBankStatementSchema,
  matchBankLineSchema,
  previewBankStatementSchema,
  reconcileBankStatementSchema,
  unmatchBankLineSchema,
} from '@firmmanger/shared';
import { z } from 'zod';

export {
  createBankAccountSchema,
  createBankLineEntrySchema,
  ignoreBankLineSchema,
  importBankStatementSchema,
  matchBankLineSchema,
  previewBankStatementSchema,
  reconcileBankStatementSchema,
  unmatchBankLineSchema,
};

export const uuidParamSchema = z.string().uuid();
