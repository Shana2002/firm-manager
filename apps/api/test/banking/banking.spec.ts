import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BankingService } from '../../src/banking/banking.service.js';
import { closeFixture, createFixture, periodFor, type TestFixture } from '../posting/helpers.js';

describe('banking reconciliation', () => {
  let fixture: TestFixture;
  let banking: BankingService;
  let paymentAccountId: string;
  let ledgerAccountId: string;

  const januaryCsv = [
    'Date,Description,Amount,Balance',
    '2026-01-05,Receipt,100.00,100.00',
    '2026-01-10,Supplies,-40.00,60.00',
    '2026-01-20,Transfer,-100.00,-40.00',
    '2026-01-25,Bank fee,-10.00,-50.00',
  ].join('\n');

  beforeAll(async () => {
    fixture = await createFixture();
    banking = new BankingService(fixture.appPool);

    const created = await banking.createBankAccount(fixture.owner, fixture.orgId, {
      name: 'Test Bank',
      code: '1020',
    });
    const account = await fixture.pool.query<{
      id: string;
      ledger_account_id: string;
    }>(
      `select id, ledger_account_id
       from public.payment_accounts
       where id = $1`,
      [created.id],
    );
    paymentAccountId = account.rows[0]!.id;
    ledgerAccountId = account.rows[0]!.ledger_account_id;
  });

  afterAll(async () => {
    await closeFixture(fixture);
  });

  async function post(
    voucherType: 'receipt' | 'payment' | 'journal',
    entryDate: string,
    description: string,
    bankDebit: string,
    bankCredit: string,
    counterAccountId: string,
    counterDebit: string,
    counterCredit: string,
  ) {
    return fixture.service.post(fixture.owner, {
      organizationId: fixture.orgId,
      voucherType,
      entryDate,
      description,
      lines: [
        {
          accountId: ledgerAccountId,
          debit: bankDebit,
          credit: bankCredit,
        },
        {
          accountId: counterAccountId,
          debit: counterDebit,
          credit: counterCredit,
        },
      ],
    });
  }

  it('lists the new bank account and rejects a duplicate ledger code', async () => {
    const accounts = await banking.listBankAccounts(fixture.owner, fixture.orgId);

    expect(accounts.some((account) => account.id === paymentAccountId)).toBe(true);
    await expect(
      banking.createBankAccount(fixture.owner, fixture.orgId, {
        name: 'Duplicate Bank',
        code: '1020',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('previews and imports a CSV, rejects re-import, and reports duplicate hints', async () => {
    const preview = await banking.preview(fixture.owner, fixture.orgId, {
      paymentAccountId,
      csvText: januaryCsv,
    });

    expect(preview.errors).toEqual([]);
    expect(preview.rows).toHaveLength(4);
    expect(preview.totals).toEqual({
      count: 4,
      inflow: '100.00',
      outflow: '150.00',
      net: '-50.00',
    });
    expect(preview.suggestedOpening).toBe('0.00');
    expect(preview.suggestedClosing).toBe('-50.00');

    const imported = await banking.importStatement(fixture.owner, fixture.orgId, {
      paymentAccountId,
      filename: 'january.csv',
      csvText: januaryCsv,
      mapping: preview.detectedMapping,
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      openingBalance: '0.00',
      closingBalance: '-50.00',
    });

    expect(imported.insertedCount).toBe(4);
    expect(imported.skippedCount).toBe(0);

    await expect(
      banking.importStatement(fixture.owner, fixture.orgId, {
        paymentAccountId,
        filename: 'january.csv',
        csvText: januaryCsv,
        mapping: preview.detectedMapping,
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
        openingBalance: '0.00',
        closingBalance: '-50.00',
      }),
    ).rejects.toMatchObject({ status: 409 });

    const overlapping = await banking.importStatement(fixture.owner, fixture.orgId, {
      paymentAccountId,
      filename: 'overlap.csv',
      csvText: 'Date,Description,Amount\n2026-01-05,Receipt,100.00\n',
      mapping: {
        date: 'Date',
        description: 'Description',
        amount: 'Amount',
      },
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      openingBalance: '0.00',
      closingBalance: '100.00',
    });
    expect(overlapping.duplicateHints).toBeGreaterThan(0);
  });

  it('auto-matches exact lines, splits a line, ignores a fee, and reconciles', async () => {
    const receipt = await post(
      'receipt',
      '2026-01-05',
      'Receipt',
      '100.00',
      '0',
      fixture.accounts.income!.id,
      '0',
      '100.00',
    );
    await post(
      'payment',
      '2026-01-10',
      'Supplies',
      '0',
      '40.00',
      fixture.accounts.expense!.id,
      '40.00',
      '0',
    );
    await post(
      'payment',
      '2026-01-20',
      'Transfer 40',
      '0',
      '40.00',
      fixture.accounts.expense!.id,
      '40.00',
      '0',
    );
    await post(
      'payment',
      '2026-01-20',
      'Transfer 60',
      '0',
      '60.00',
      fixture.accounts.expense!.id,
      '60.00',
      '0',
    );

    const statementId = (
      await fixture.pool.query<{ id: string }>(
        `select id from public.bank_statements
         where organization_id = $1 and payment_account_id = $2
           and filename = 'january.csv'
         limit 1`,
        [fixture.orgId, paymentAccountId],
      )
    ).rows[0]!.id;

    const auto = await banking.autoMatch(fixture.owner, statementId);
    expect(auto.matchedCount).toBe(2);
    expect(auto.ambiguousCount).toBe(0);

    let detail = await banking.getStatement(fixture.owner, fixture.orgId, statementId);
    const transferLine = detail.lines.find((line) => line.amount === '-100.00')!;
    const feeLine = detail.lines.find((line) => line.amount === '-10.00')!;
    const candidates = await banking.candidates(fixture.owner, transferLine.id);

    expect(candidates).toHaveLength(2);
    expect(candidates.map((candidate) => candidate.entryDate)).toEqual([
      '2026-01-20',
      '2026-01-20',
    ]);

    for (const candidate of candidates) {
      await banking.matchLine(fixture.owner, transferLine.id, {
        journalLineId: candidate.journalLineId,
        amount: candidate.amount,
      });
    }

    await banking.ignoreLine(fixture.owner, feeLine.id, {
      ignored: true,
      reason: 'Bank charge',
    });

    await expect(banking.reconcile(fixture.owner, statementId, {})).rejects.toMatchObject({
      status: 400,
    });

    await banking.reconcile(fixture.owner, statementId, {
      acknowledgeDifference: true,
      note: 'Unposted bank fee',
    });

    detail = await banking.getStatement(fixture.owner, fixture.orgId, statementId);
    expect(detail.status).toBe('reconciled');

    const report = await banking.report(fixture.owner, fixture.orgId, statementId);
    expect(report.difference).toBe('-10.00');
    expect(report.counts).toMatchObject({ matched: 3, ignored: 1, unmatched: 0 });
    expect(report.liveBookClosingBalance).toBe('-40.00');
    expect(report.unmatchedBook).toEqual({ count: 0, amount: '0.00' });

    await expect(
      banking.matchLine(fixture.owner, detail.lines[0]!.id, {
        journalLineId: randomUUID(),
        amount: '1.00',
      }),
    ).rejects.toMatchObject({ status: 409 });

    await expect(fixture.service.reverse(fixture.owner, receipt.entryId)).rejects.toMatchObject({
      status: 400,
    });
  });

  it('creates a voucher from an unmatched line, blocks discard until it is reversed, then discards', async () => {
    const preview = await banking.preview(fixture.owner, fixture.orgId, {
      paymentAccountId,
      csvText: 'Date,Description,Amount\n2026-01-26,Office expense,-25.00\n',
    });
    const imported = await banking.importStatement(fixture.owner, fixture.orgId, {
      paymentAccountId,
      filename: 'created-entry.csv',
      csvText: 'Date,Description,Amount\n2026-01-26,Office expense,-25.00\n',
      mapping: preview.detectedMapping,
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      openingBalance: '0.00',
      closingBalance: '-25.00',
    });
    const detail = await banking.getStatement(fixture.owner, fixture.orgId, imported.statementId);
    const line = detail.lines[0]!;

    const created = await banking.createLineEntry(fixture.owner, line.id, {
      counterLines: [
        {
          accountId: fixture.accounts.expense!.id,
          amount: '25.00',
        },
      ],
    });

    await expect(
      banking.discardStatement(fixture.owner, imported.statementId),
    ).rejects.toMatchObject({ status: 409 });

    const withMatch = await banking.getStatement(
      fixture.owner,
      fixture.orgId,
      imported.statementId,
    );
    await banking.unmatch(fixture.owner, withMatch.matches[0]!.id);
    await fixture.service.reverse(fixture.owner, created.journalEntryId);
    await banking.discardStatement(fixture.owner, imported.statementId);

    await expect(
      banking.getStatement(fixture.owner, fixture.orgId, imported.statementId),
    ).rejects.toMatchObject({ status: 404 });

    const reimported = await banking.importStatement(fixture.owner, fixture.orgId, {
      paymentAccountId,
      filename: 'created-entry.csv',
      csvText: 'Date,Description,Amount\n2026-01-26,Office expense,-25.00\n',
      mapping: preview.detectedMapping,
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      openingBalance: '0.00',
      closingBalance: '-25.00',
    });
    expect(reimported.insertedCount).toBe(1);
  });

  it('rejects an org user read and an outsider import', async () => {
    expect(await banking.listStatements(fixture.orgUser, fixture.orgId)).toEqual([]);

    await expect(
      banking.importStatement(fixture.outsider, fixture.orgId, {
        paymentAccountId,
        filename: 'outsider.csv',
        csvText: 'Date,Description,Amount\n2026-01-01,Deposit,10.00\n',
        mapping: {
          date: 'Date',
          description: 'Description',
          amount: 'Amount',
        },
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
        openingBalance: '0.00',
        closingBalance: '10.00',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('rejects create-from-line after the period is closed', async () => {
    await fixture.service.closePeriod(fixture.owner, periodFor(fixture, '2026-01-15'));

    const preview = await banking.preview(fixture.owner, fixture.orgId, {
      paymentAccountId,
      csvText: 'Date,Description,Amount\n2026-01-27,Closed period expense,-5.00\n',
    });
    const imported = await banking.importStatement(fixture.owner, fixture.orgId, {
      paymentAccountId,
      filename: 'closed.csv',
      csvText: 'Date,Description,Amount\n2026-01-27,Closed period expense,-5.00\n',
      mapping: preview.detectedMapping,
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      openingBalance: '0.00',
      closingBalance: '-5.00',
    });
    const detail = await banking.getStatement(fixture.owner, fixture.orgId, imported.statementId);

    await expect(
      banking.createLineEntry(fixture.owner, detail.lines[0]!.id, {
        counterLines: [
          {
            accountId: fixture.accounts.expense!.id,
            amount: '5.00',
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
