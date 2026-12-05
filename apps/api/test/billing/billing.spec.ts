import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BillingService } from '../../src/billing/billing.service.js';
import { closeFixture, createFixture, withActor, type TestFixture } from '../posting/helpers.js';

describe('billing flow', () => {
  let fixture: TestFixture;
  let billing: BillingService;
  let customerId: string;
  let vendorId: string;
  let salesTaxId: string;
  let purchaseTaxId: string;

  beforeAll(async () => {
    fixture = await createFixture();
    billing = new BillingService(fixture.appPool);
    customerId = await billing.createParty(fixture.owner, fixture.orgId, {
      kind: 'customer',
      name: 'Customer One',
    });
    vendorId = await billing.createParty(fixture.owner, fixture.orgId, {
      kind: 'vendor',
      name: 'Vendor One',
    });
    salesTaxId = await billing.createTaxCode(fixture.owner, fixture.orgId, {
      code: 'VAT10',
      name: 'VAT 10%',
      kind: 'sales',
      rate: '10.00',
      accountId: await accountId('2100'),
    });
    purchaseTaxId = await billing.createTaxCode(fixture.owner, fixture.orgId, {
      code: 'PVAT10',
      name: 'Purchase VAT 10%',
      kind: 'purchase',
      rate: '10.00',
      accountId: await accountId('1300'),
    });
  });

  afterAll(async () => {
    await closeFixture(fixture);
  });

  async function accountId(code: string): Promise<string> {
    const result = await fixture.pool.query<{ id: string }>(
      `select id from public.accounts where organization_id = $1 and code = $2`,
      [fixture.orgId, code],
    );
    const id = result.rows[0]?.id;
    if (!id) throw new Error(`missing account ${code}`);
    return id;
  }

  async function paymentAccountId(): Promise<string> {
    const result = await fixture.pool.query<{ id: string }>(
      `select id from public.payment_accounts
       where organization_id = $1 and is_active
       order by name limit 1`,
      [fixture.orgId],
    );
    const id = result.rows[0]?.id;
    if (!id) throw new Error('missing payment account');
    return id;
  }

  async function entryLines(entryId: string) {
    const result = await fixture.pool.query<{
      code: string;
      debit: string;
      credit: string;
    }>(
      `select a.code, jl.debit::text as debit, jl.credit::text as credit
       from public.journal_lines jl
       join public.accounts a on a.id = jl.account_id
       where jl.entry_id = $1
       order by a.code`,
      [entryId],
    );

    return result.rows;
  }

  it('creates and issues an invoice and a bill with tax', async () => {
    const customer = customerId;
    const vendor = vendorId;
    const salesTax = salesTaxId;
    const purchaseTax = purchaseTaxId;
    const income = await accountId('4000');
    const expense = await accountId('5000');

    const invoiceId = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
      partyId: customer,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [
        {
          description: 'Consulting',
          quantity: '2',
          unitPrice: '50.00',
          accountId: income,
          taxCodeId: salesTax,
        },
      ],
    });
    await billing.issueDocument(fixture.owner, invoiceId);
    const invoice = await billing.getDocument(fixture.owner, invoiceId);
    expect(invoice.status).toBe('issued');
    expect(invoice.total).toBe('110.00');
    expect(invoice.number).toBe('1');
    expect(await entryLines(invoice.journalEntryId!)).toEqual([
      { code: '1100', debit: '110.00', credit: '0.00' },
      { code: '2100', debit: '0.00', credit: '10.00' },
      { code: '4000', debit: '0.00', credit: '100.00' },
    ]);

    const billId = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'purchase_bill',
      partyId: vendor,
      issueDate: '2026-01-16',
      dueDate: '2026-02-16',
      lines: [
        {
          description: 'Supplies',
          quantity: '1',
          unitPrice: '200.00',
          accountId: expense,
          taxCodeId: purchaseTax,
        },
      ],
    });
    await billing.issueDocument(fixture.owner, billId);
    const bill = await billing.getDocument(fixture.owner, billId);
    expect(bill.status).toBe('issued');
    expect(bill.total).toBe('220.00');
    expect(await entryLines(bill.journalEntryId!)).toEqual([
      { code: '1300', debit: '20.00', credit: '0.00' },
      { code: '2010', debit: '0.00', credit: '220.00' },
      { code: '5000', debit: '200.00', credit: '0.00' },
    ]);
  });

  it('allocates partial and multi-invoice receipts with unallocated credit', async () => {
    const customer = customerId;
    const income = await accountId('4000');
    const bank = await paymentAccountId();

    const first = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
      partyId: customer,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [{ description: 'First', quantity: '1', unitPrice: '100.00', accountId: income }],
    });
    const second = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
      partyId: customer,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [{ description: 'Second', quantity: '1', unitPrice: '200.00', accountId: income }],
    });
    await billing.issueDocument(fixture.owner, first);
    await billing.issueDocument(fixture.owner, second);

    const requestId = randomUUID();
    const paymentId = await billing.recordPartyPayment(fixture.owner, fixture.orgId, {
      partyId: customer,
      direction: 'receipt',
      amount: '250.00',
      paidOn: '2026-01-20',
      method: 'bank transfer',
      paymentAccountId: bank,
      allocations: [
        { documentId: first, amount: '100.00' },
        { documentId: second, amount: '100.00' },
      ],
      clientRequestId: requestId,
    });

    await expect(
      billing.recordPartyPayment(fixture.owner, fixture.orgId, {
        partyId: customer,
        direction: 'receipt',
        amount: '250.00',
        paidOn: '2026-01-20',
        method: 'bank transfer',
        paymentAccountId: bank,
        allocations: [
          { documentId: first, amount: '100.00' },
          { documentId: second, amount: '100.00' },
        ],
        clientRequestId: requestId,
      }),
    ).resolves.toBe(paymentId);

    expect((await billing.getDocument(fixture.owner, first)).status).toBe('paid');
    const secondDetail = await billing.getDocument(fixture.owner, second);
    expect(secondDetail.status).toBe('partially_paid');
    expect(secondDetail.outstandingAmount).toBe('100.00');

    await billing.allocatePayment(fixture.owner, paymentId, [
      { documentId: second, amount: '50.00' },
    ]);
    expect((await billing.getDocument(fixture.owner, second)).outstandingAmount).toBe('50.00');

    await expect(
      billing.allocatePayment(fixture.owner, paymentId, [{ documentId: second, amount: '51.00' }]),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('posts and applies a sales credit note', async () => {
    const customer = customerId;
    const salesTax = salesTaxId;
    const income = await accountId('4000');

    const invoice = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
      partyId: customer,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [{ description: 'Invoice', quantity: '1', unitPrice: '100.00', accountId: income }],
    });
    await billing.issueDocument(fixture.owner, invoice);

    const creditId = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_credit_note',
      partyId: customer,
      issueDate: '2026-01-18',
      lines: [
        {
          description: 'Return',
          quantity: '1',
          unitPrice: '50.00',
          accountId: income,
          taxCodeId: salesTax,
        },
      ],
    });
    await billing.issueDocument(fixture.owner, creditId);

    const credit = await billing.getDocument(fixture.owner, creditId);
    expect(credit.total).toBe('55.00');
    expect(await entryLines(credit.journalEntryId!)).toEqual([
      { code: '1100', debit: '0.00', credit: '55.00' },
      { code: '2100', debit: '5.00', credit: '0.00' },
      { code: '4000', debit: '50.00', credit: '0.00' },
    ]);

    await billing.applyCredit(fixture.owner, creditId, invoice, '55.00');
    const invoiceAfter = await billing.getDocument(fixture.owner, invoice);
    const creditAfter = await billing.getDocument(fixture.owner, creditId);
    expect(invoiceAfter.amountCredited).toBe('55.00');
    expect(invoiceAfter.status).toBe('partially_paid');
    expect(creditAfter.amountApplied).toBe('55.00');
    expect(creditAfter.status).toBe('applied');
  });

  it('rejects client writes and supports ageing/control reconciliation', async () => {
    const customer = customerId;
    const income = await accountId('4000');

    const invoice = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
      partyId: customer,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [
        { description: 'Ageing invoice', quantity: '1', unitPrice: '100.00', accountId: income },
      ],
    });
    await billing.issueDocument(fixture.owner, invoice);

    await expect(
      billing.createParty(fixture.orgUser, fixture.orgId, { kind: 'customer', name: 'Nope' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const outsider = await withActor(fixture.pool, fixture.outsider, (client) =>
      client.query<{ count: string }>(
        `select count(*)::text as count from public.documents where organization_id = $1`,
        [fixture.orgId],
      ),
    );
    expect(outsider.rows[0]?.count).toBe('0');

    const ageing = await billing.ageing(fixture.owner, fixture.orgId, 'receivables');
    expect(Number(ageing.subledgerTotal)).toBeGreaterThan(0);
    expect(Number(ageing.subledgerTotal) + Number(ageing.unreconciled)).toBeCloseTo(
      Number(ageing.controlBalance),
      2,
    );
  });

  it('records vendor payments and reconciles AP ageing', async () => {
    const expense = await accountId('5000');
    const bank = await paymentAccountId();

    const bill = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'purchase_bill',
      partyId: vendorId,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [
        { description: 'Vendor bill', quantity: '1', unitPrice: '120.00', accountId: expense },
      ],
    });
    await billing.issueDocument(fixture.owner, bill);

    const paymentId = await billing.recordPartyPayment(fixture.owner, fixture.orgId, {
      partyId: vendorId,
      direction: 'payment',
      amount: '20.00',
      paidOn: '2026-01-20',
      method: 'bank transfer',
      paymentAccountId: bank,
      allocations: [{ documentId: bill, amount: '20.00' }],
      clientRequestId: randomUUID(),
    });

    const billDetail = await billing.getDocument(fixture.owner, bill);
    expect(billDetail.status).toBe('partially_paid');
    expect(billDetail.outstandingAmount).toBe('100.00');

    const paymentEntry = await fixture.pool.query<{ journal_entry_id: string }>(
      `select journal_entry_id from public.party_payments where id = $1`,
      [paymentId],
    );
    expect(await entryLines(paymentEntry.rows[0]!.journal_entry_id)).toEqual([
      { code: '1010', debit: '0.00', credit: '20.00' },
      { code: '2010', debit: '20.00', credit: '0.00' },
    ]);

    const ageing = await billing.ageing(fixture.owner, fixture.orgId, 'payables');
    expect(Number(ageing.subledgerTotal)).toBeGreaterThan(0);
    expect(Number(ageing.subledgerTotal) + Number(ageing.unreconciled)).toBeCloseTo(
      Number(ageing.controlBalance),
      2,
    );
  });

  it('posts a purchase debit note and applies it to a bill', async () => {
    const expense = await accountId('5000');
    const purchaseTax = purchaseTaxId;

    const bill = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'purchase_bill',
      partyId: vendorId,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [
        {
          description: 'Bill for debit note',
          quantity: '1',
          unitPrice: '80.00',
          accountId: expense,
        },
      ],
    });
    await billing.issueDocument(fixture.owner, bill);

    const debitNote = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'purchase_debit_note',
      partyId: vendorId,
      issueDate: '2026-01-18',
      lines: [
        {
          description: 'Debit note',
          quantity: '1',
          unitPrice: '40.00',
          accountId: expense,
          taxCodeId: purchaseTax,
        },
      ],
    });
    await billing.issueDocument(fixture.owner, debitNote);

    const note = await billing.getDocument(fixture.owner, debitNote);
    expect(note.total).toBe('44.00');
    expect(await entryLines(note.journalEntryId!)).toEqual([
      { code: '1300', debit: '0.00', credit: '4.00' },
      { code: '2010', debit: '44.00', credit: '0.00' },
      { code: '5000', debit: '0.00', credit: '40.00' },
    ]);

    await billing.applyCredit(fixture.owner, debitNote, bill, '44.00');
    expect((await billing.getDocument(fixture.owner, bill)).status).toBe('partially_paid');
  });

  it('keeps overpayments as unallocated credit', async () => {
    const income = await accountId('4000');
    const bank = await paymentAccountId();

    const invoice = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
      partyId: customerId,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [
        { description: 'Overpaid invoice', quantity: '1', unitPrice: '100.00', accountId: income },
      ],
    });
    await billing.issueDocument(fixture.owner, invoice);

    const paymentId = await billing.recordPartyPayment(fixture.owner, fixture.orgId, {
      partyId: customerId,
      direction: 'receipt',
      amount: '150.00',
      paidOn: '2026-01-20',
      method: 'bank transfer',
      paymentAccountId: bank,
      allocations: [{ documentId: invoice, amount: '100.00' }],
      clientRequestId: randomUUID(),
    });

    const payments = await billing.listPartyPayments(fixture.owner, fixture.orgId);
    const payment = payments.find((item) => item.id === paymentId);
    expect(payment?.unallocatedAmount).toBe('50.00');
    expect((await billing.getDocument(fixture.owner, invoice)).status).toBe('paid');
  });

  it('issues documents with unique gapless numbers under concurrency', async () => {
    const income = await accountId('4000');
    const existing = await billing.listDocuments(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
    });
    const start = Math.max(0, ...existing.map((document) => Number(document.number ?? 0)));

    const ids = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        billing.createDocument(fixture.owner, fixture.orgId, {
          docType: 'sales_invoice',
          partyId: customerId,
          issueDate: '2026-01-15',
          dueDate: '2026-02-15',
          lines: [
            {
              description: `Concurrent ${index}`,
              quantity: '1',
              unitPrice: '1.00',
              accountId: income,
            },
          ],
        }),
      ),
    );

    await Promise.all(ids.map((id) => billing.issueDocument(fixture.owner, id)));
    const documents = await billing.listDocuments(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
    });
    const numbers = documents
      .filter((document) => ids.includes(document.id))
      .map((document) => Number(document.number))
      .sort((a, b) => a - b);

    expect(numbers).toEqual([start + 1, start + 2, start + 3, start + 4]);
  });

  it('rolls back issue after a closed-period failure', async () => {
    const income = await accountId('4000');
    const february = fixture.periods.find(
      (period) => period.startDate <= '2026-02-15' && period.endDate >= '2026-02-15',
    )?.id;

    if (!february) throw new Error('February period missing');
    await fixture.service.closePeriod(fixture.owner, february);

    const invoice = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
      partyId: customerId,
      issueDate: '2026-02-15',
      dueDate: '2026-03-15',
      lines: [
        { description: 'Closed period', quantity: '1', unitPrice: '10.00', accountId: income },
      ],
    });

    await expect(billing.issueDocument(fixture.owner, invoice)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const detail = await billing.getDocument(fixture.owner, invoice);
    expect(detail.status).toBe('draft');
    expect(detail.number).toBeNull();

    await fixture.service.reopenPeriod(fixture.owner, february);
  });

  it('denies cross-org and direct writes on every billing table', async () => {
    const tables = [
      'parties',
      'tax_codes',
      'documents',
      'document_lines',
      'party_payments',
      'payment_allocations',
      'credit_applications',
    ] as const;

    for (const table of tables) {
      const outsider = await withActor(fixture.pool, fixture.outsider, (client) =>
        client.query<{ count: string }>(
          `select count(*)::text as count from public.${table} where organization_id = $1`,
          [fixture.orgId],
        ),
      );
      expect(outsider.rows[0]?.count).toBe('0');

      await expect(
        withActor(fixture.pool, fixture.orgUser, (client) =>
          client.query(`insert into public.${table} default values`),
        ),
      ).rejects.toMatchObject({ code: '42501' });

      await expect(
        withActor(fixture.pool, fixture.orgUser, (client) =>
          client.query(`update public.${table} set organization_id = organization_id`),
        ),
      ).rejects.toMatchObject({ code: '42501' });

      await expect(
        withActor(fixture.pool, fixture.orgUser, (client) =>
          client.query(`delete from public.${table}`),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    }

    await expect(
      withActor(fixture.pool, fixture.orgUser, (client) =>
        client.query(`select * from public.document_sequences`),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
