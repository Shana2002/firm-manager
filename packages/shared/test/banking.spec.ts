import { describe, expect, it } from 'vitest';
import {
  bankColumnMappingSchema,
  createBankLineEntrySchema,
  importBankStatementSchema,
  matchBankLineSchema,
  reconcileBankStatementSchema,
} from '../src/banking.js';

describe('banking schemas', () => {
  it('requires amount or both debit and credit columns', () => {
    expect(
      bankColumnMappingSchema.safeParse({
        date: 'Date',
        description: 'Description',
        amount: 'Amount',
      }).success,
    ).toBe(true);
    expect(
      bankColumnMappingSchema.safeParse({
        date: 'Date',
        description: 'Description',
        debit: 'Debit',
        credit: 'Credit',
      }).success,
    ).toBe(true);
    expect(
      bankColumnMappingSchema.safeParse({
        date: 'Date',
        description: 'Description',
      }).success,
    ).toBe(false);
  });

  it('accepts signed opening/closing balances and validates dates', () => {
    const input = {
      paymentAccountId: '00000000-0000-4000-8000-000000000001',
      filename: 'january.csv',
      csvText: 'Date,Description,Amount\n2026-01-01,Deposit,10.00\n',
      mapping: {
        date: 'Date',
        description: 'Description',
        amount: 'Amount',
      },
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      openingBalance: '-100.00',
      closingBalance: '-90.00',
    };

    expect(importBankStatementSchema.safeParse(input).success).toBe(true);
    expect(
      importBankStatementSchema.safeParse({ ...input, periodStart: '01/01/2026' }).success,
    ).toBe(false);
  });

  it('rejects zero match and counter-line amounts', () => {
    expect(
      matchBankLineSchema.safeParse({
        journalLineId: '00000000-0000-4000-8000-000000000001',
        amount: '0.00',
      }).success,
    ).toBe(false);
    expect(
      createBankLineEntrySchema.safeParse({
        counterLines: [
          {
            accountId: '00000000-0000-4000-8000-000000000002',
            amount: '0.00',
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('validates reconcile acknowledgement options', () => {
    expect(reconcileBankStatementSchema.safeParse({}).success).toBe(true);
    expect(
      reconcileBankStatementSchema.safeParse({
        note: 'Outstanding cheque',
        acknowledgeDifference: true,
      }).success,
    ).toBe(true);
  });
});
