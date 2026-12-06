import {
  balanceSheetQuerySchema,
  dashboardQuerySchema,
  ledgerStatementQuerySchema,
  partyStatementQuerySchema,
  profitAndLossQuerySchema,
  reportRangeQuerySchema,
} from '@firmmanger/shared';
import { z } from 'zod';

export {
  balanceSheetQuerySchema,
  dashboardQuerySchema,
  ledgerStatementQuerySchema,
  partyStatementQuerySchema,
  profitAndLossQuerySchema,
  reportRangeQuerySchema,
};

export const uuidParamSchema = z.string().uuid();
