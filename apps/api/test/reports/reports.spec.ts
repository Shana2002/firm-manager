import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BillingService } from '../../src/billing/billing.service.js';
import { ReportsService } from '../../src/reports/reports.service.js';
import { closeFixture, createFixture, type TestFixture } from '../posting/helpers.js';

describe('financial reports', () => {
  let fixture: TestFixture;
  let billing: BillingService;
  let reports: ReportsService;
  let customerId: string;
  let vendorId: string;
  let invoiceId: string;
  let billId: string;

  beforeAll(async () => {
    fixture = await createFixture();
    billing = new BillingService(fixture.appPool);
    reports = new ReportsService(fixture.appPool);

    const account = async (code: string): Promise<string> => {
      const result = await fixture.pool.query<{ id: string }>(
        `select id from public.accounts where organization_id = $1 and code = $2`,
        [fixture.orgId, code],
      );
      const id = result.rows[0]?.id;
      if (!id) throw new Error(`missing account ${code}`);
      return id;
    };

    const cash = await account('1000');
    const equity = await account('3000');
    const income = await account('4000');
    const expense = await account('5000');

    await fixture.service.post(fixture.owner, {
      organizationId: fixture.orgId,
      voucherType: 'journal',
      entryDate: '2026-01-01',
      description: 'Opening capital',
      lines: [
        { accountId: cash, debit: '1000.00', credit: '0' },
        { accountId: equity, debit: '0', credit: '1000.00' },
      ],
    });

    customerId = await billing.createParty(fixture.owner, fixture.orgId, {
      kind: 'customer',
      name: 'Report Customer',
    });
    vendorId = await billing.createParty(fixture.owner, fixture.orgId, {
      kind: 'vendor',
      name: 'Report Vendor',
    });

    const salesTax = await billing.createTaxCode(fixture.owner, fixture.orgId, {
      code: 'R-VAT10',
      name: 'Report VAT 10%',
      kind: 'sales',
      rate: '10.00',
      accountId: await account('2100'),
    });
    const purchaseTax = await billing.createTaxCode(fixture.owner, fixture.orgId, {
      code: 'R-PVAT10',
      name: 'Report Purchase VAT 10%',
      kind: 'purchase',
      rate: '10.00',
      accountId: await account('1300'),
    });

    const paymentAccount = await fixture.pool.query<{ id: string }>(
      `select id from public.payment_accounts
       where organization_id = $1 and is_active
       order by name limit 1`,
      [fixture.orgId],
    );
    const bank = paymentAccount.rows[0]?.id;
    if (!bank) throw new Error('missing payment account');

    invoiceId = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_invoice',
      partyId: customerId,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [
        {
          description: 'Consulting',
          quantity: '1',
          unitPrice: '100.00',
          accountId: income,
          taxCodeId: salesTax,
        },
      ],
    });
    await billing.issueDocument(fixture.owner, invoiceId);

    billId = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'purchase_bill',
      partyId: vendorId,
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

    await billing.recordPartyPayment(fixture.owner, fixture.orgId, {
      partyId: customerId,
      direction: 'receipt',
      amount: '60.00',
      paidOn: '2026-01-20',
      method: 'bank transfer',
      paymentAccountId: bank,
      allocations: [{ documentId: invoiceId, amount: '60.00' }],
      clientRequestId: randomUUID(),
    });

    await billing.recordPartyPayment(fixture.owner, fixture.orgId, {
      partyId: vendorId,
      direction: 'payment',
      amount: '50.00',
      paidOn: '2026-01-20',
      method: 'bank transfer',
      paymentAccountId: bank,
      allocations: [{ documentId: billId, amount: '50.00' }],
      clientRequestId: randomUUID(),
    });

    const credit = await billing.createDocument(fixture.owner, fixture.orgId, {
      docType: 'sales_credit_note',
      partyId: customerId,
      issueDate: '2026-01-18',
      lines: [
        {
          description: 'Discount',
          quantity: '1',
          unitPrice: '20.00',
          accountId: income,
          taxCodeId: salesTax,
        },
      ],
    });
    await billing.issueDocument(fixture.owner, credit);
    await billing.applyCredit(fixture.owner, credit, invoiceId, '22.00');
  });

  afterAll(async () => {
    await closeFixture(fixture);
  });

  it('produces a hand-calculated P&L with a comparison column', async () => {
    const report = await reports.profitAndLoss(
      fixture.owner,
      fixture.orgId,
      '2026-01-01',
      '2026-01-31',
      '2026-02-01',
      '2026-02-28',
    );

    expect(report.incomeTotal).toBe('80.00');
    expect(report.expenseTotal).toBe('200.00');
    expect(report.netIncome).toBe('-120.00');
    expect(report.compareIncomeTotal).toBe('0.00');
    expect(report.compareExpenseTotal).toBe('0.00');
    expect(report.rows.find((row) => row.code === '4000')?.currentAmount).toBe('80.00');
    expect(report.rows.find((row) => row.code === '5000')?.currentAmount).toBe('200.00');
  });

  it('balances the balance sheet including derived earnings', async () => {
    const report = await reports.balanceSheet(fixture.owner, fixture.orgId, '2026-01-31');

    expect(report.assetsTotal).toBe('1058.00');
    expect(report.liabilitiesTotal).toBe('178.00');
    expect(report.equityTotal).toBe('880.00');
    expect(report.balanced).toBe(true);
    expect(report.rows.find((row) => row.code === 'CURRENT')?.amount).toBe('-120.00');
  });

  it('reconciles opening, net change, and closing cash', async () => {
    const report = await reports.cashFlow(fixture.owner, fixture.orgId, '2026-01-01', '2026-01-31');

    expect(report.openingCash).toBe('0.00');
    expect(report.closingCash).toBe('1010.00');
    expect(report.netChange).toBe('1010.00');
    expect(report.operatingNet).toBe('10.00');
    expect(report.financingNet).toBe('1000.00');
    expect(report.reconciled).toBe(true);
    expect(report.rows.some((row) => row.category === 'transfer')).toBe(false);
  });

  it('reports expenses by account and a party/ledger statements', async () => {
    const expenses = await reports.expenseCategories(
      fixture.owner,
      fixture.orgId,
      '2026-01-01',
      '2026-01-31',
    );
    expect(expenses).toEqual([
      { accountId: expect.any(String), code: '5000', name: 'Operating Expense', amount: '200.00' },
    ]);

    const customerStatement = await reports.partyStatement(
      fixture.owner,
      fixture.orgId,
      customerId,
      '2026-01-01',
      '2026-01-31',
    );
    expect(customerStatement[0]?.kind).toBe('opening');
    expect(customerStatement.at(-1)?.runningBalance).toBe('28.00');

    const vendorStatement = await reports.partyStatement(
      fixture.owner,
      fixture.orgId,
      vendorId,
      '2026-01-01',
      '2026-01-31',
    );
    expect(vendorStatement.at(-1)?.runningBalance).toBe('-170.00');

    const ledger = await reports.ledgerStatement(
      fixture.owner,
      fixture.orgId,
      (
        await fixture.pool.query<{ id: string }>(
          `select id from public.accounts where organization_id = $1 and code = '1100'`,
          [fixture.orgId],
        )
      ).rows[0]!.id,
      '2026-01-01',
      '2026-01-31',
    );
    expect(ledger[0]?.voucherType).toBe('opening');
    expect(ledger.at(-1)?.runningBalance).toBe('28.00');
  });

  it('returns dashboard cards and a firm overview', async () => {
    const dashboard = await reports.organizationDashboard(
      fixture.owner,
      fixture.orgId,
      '2026-01-01',
      '2026-01-31',
    );
    expect(dashboard.income).toBe('80.00');
    expect(dashboard.expenses).toBe('200.00');
    expect(dashboard.net).toBe('-120.00');
    expect(dashboard.cash).toBe('1010.00');
    expect(dashboard.ar).toBe('28.00');
    expect(dashboard.ap).toBe('170.00');

    const firm = await reports.firmDashboard(fixture.owner, '2026-01-01', '2026-01-31');
    expect(firm.rows.some((row) => row.organizationId === fixture.orgId)).toBe(true);
  });

  it('handles empty ranges and denies org users', async () => {
    const empty = await reports.profitAndLoss(
      fixture.owner,
      fixture.orgId,
      '2030-01-01',
      '2030-01-31',
    );
    expect(empty.incomeTotal).toBe('0.00');
    expect(empty.expenseTotal).toBe('0.00');
    expect(empty.netIncome).toBe('0.00');

    await expect(
      reports.profitAndLoss(fixture.orgUser, fixture.orgId, '2026-01-01', '2026-01-31'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      reports.profitAndLoss(fixture.outsider, fixture.orgId, '2026-01-01', '2026-01-31'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      reports.profitAndLoss(fixture.admin, fixture.orgId, '2026-01-01', '2026-01-31'),
    ).resolves.toMatchObject({ incomeTotal: '80.00' });
  });
});
