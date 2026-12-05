import { describe, expect, it } from 'vitest';
import { ledgerStatementQuerySchema, profitAndLossQuerySchema } from '../src/reports.js';

describe('report schemas', () => {
  it('accepts P&L date ranges and comparison dates', () => {
    expect(
      profitAndLossQuerySchema.parse({
        from: '2026-01-01',
        to: '2026-01-31',
        compareFrom: '2025-01-01',
        compareTo: '2025-01-31',
      }),
    ).toMatchObject({ from: '2026-01-01', compareTo: '2025-01-31' });
  });

  it('rejects malformed report dates', () => {
    expect(() => profitAndLossQuerySchema.parse({ from: '01/01/2026' })).toThrow();
  });

  it('requires an account for the ledger statement', () => {
    expect(() => ledgerStatementQuerySchema.parse({ from: '2026-01-01' })).toThrow();
  });
});
