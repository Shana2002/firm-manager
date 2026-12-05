import { describe, expect, it } from 'vitest';
import {
  collectionTransactionDraftSchema,
  recordCollectionPaymentSchema,
  reviewCollectionTransactionSchema,
} from '../src/collections.js';

describe('collection schemas', () => {
  const draft = {
    kind: 'expense' as const,
    billingDate: '2026-01-15',
    description: 'Taxi',
    amount: '12.50',
    settlement: 'unpaid' as const,
    suggestedLedgerId: null,
    paymentAccountId: null,
    partyName: null,
  };

  it('accepts a balanced expense draft', () => {
    expect(collectionTransactionDraftSchema.parse(draft)).toMatchObject({
      kind: 'expense',
      amount: '12.50',
      settlement: 'unpaid',
    });
  });

  it('rejects a settlement that does not match the kind', () => {
    expect(() =>
      collectionTransactionDraftSchema.parse({
        ...draft,
        settlement: 'received',
      }),
    ).toThrow();
  });

  it('requires a payment account for a paid company expense', () => {
    expect(() =>
      collectionTransactionDraftSchema.parse({
        ...draft,
        settlement: 'paid_company',
        paymentAccountId: null,
      }),
    ).toThrow();
  });

  it('requires a ledger to approve', () => {
    expect(() => reviewCollectionTransactionSchema.parse({ action: 'approve' })).toThrow();
  });

  it('requires a comment to request info', () => {
    expect(() => reviewCollectionTransactionSchema.parse({ action: 'request_info' })).toThrow();
  });

  it('requires an idempotency key for payments', () => {
    expect(() =>
      recordCollectionPaymentSchema.parse({
        amount: '10.00',
        paidOn: '2026-01-20',
        method: 'cash',
        paymentAccountId: '50000000-0000-0000-0000-000000000001',
      }),
    ).toThrow();
  });
});
