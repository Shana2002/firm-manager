import { describe, expect, it } from 'vitest';
import { createDocumentSchema, recordPartyPaymentSchema } from '../src/billing.js';

const line = {
  description: 'Consulting',
  quantity: '2',
  unitPrice: '50.00',
  accountId: '50000000-0000-0000-0000-000000000001',
};

describe('billing schemas', () => {
  it('accepts an invoice with a due date', () => {
    expect(
      createDocumentSchema.parse({
        docType: 'sales_invoice',
        partyId: '50000000-0000-0000-0000-000000000002',
        issueDate: '2026-01-01',
        dueDate: '2026-01-31',
        lines: [line],
      }),
    ).toMatchObject({ docType: 'sales_invoice' });
  });

  it('requires a due date for invoices', () => {
    expect(() =>
      createDocumentSchema.parse({
        docType: 'sales_invoice',
        partyId: '50000000-0000-0000-0000-000000000002',
        issueDate: '2026-01-01',
        lines: [line],
      }),
    ).toThrow();
  });

  it('rejects a due date on a credit note', () => {
    expect(() =>
      createDocumentSchema.parse({
        docType: 'sales_credit_note',
        partyId: '50000000-0000-0000-0000-000000000002',
        issueDate: '2026-01-01',
        dueDate: '2026-01-31',
        lines: [line],
      }),
    ).toThrow();
  });

  it('rejects allocations above the payment amount', () => {
    expect(() =>
      recordPartyPaymentSchema.parse({
        partyId: '50000000-0000-0000-0000-000000000002',
        direction: 'receipt',
        amount: '10.00',
        paidOn: '2026-01-01',
        method: 'cash',
        paymentAccountId: '50000000-0000-0000-0000-000000000003',
        clientRequestId: '50000000-0000-0000-0000-000000000004',
        allocations: [
          {
            documentId: '50000000-0000-0000-0000-000000000005',
            amount: '11.00',
          },
        ],
      }),
    ).toThrow();
  });
});
