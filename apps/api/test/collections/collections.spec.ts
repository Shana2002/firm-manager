import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CollectionsService } from '../../src/collections/collections.service.js';
import {
  closeFixture,
  createFixture,
  periodFor,
  withActor,
  type TestFixture,
} from '../posting/helpers.js';

describe('collection flow', () => {
  let fixture: TestFixture;
  let collections: CollectionsService;

  beforeAll(async () => {
    fixture = await createFixture();
    collections = new CollectionsService(fixture.appPool);
  });

  afterAll(async () => {
    await closeFixture(fixture);
  });

  async function paymentAccountId(): Promise<string> {
    const result = await fixture.pool.query<{ id: string }>(
      `select id from public.payment_accounts
       where organization_id = $1 and is_active
       order by name limit 1`,
      [fixture.orgId],
    );

    const id = result.rows[0]?.id;

    if (!id) {
      throw new Error('fixture has no payment account');
    }

    return id;
  }

  function expenseLedger(): string {
    const id = fixture.accounts.expense?.id;

    if (!id) {
      throw new Error('fixture has no expense account');
    }

    return id;
  }

  function incomeLedger(): string {
    const id = fixture.accounts.income?.id;

    if (!id) {
      throw new Error('fixture has no income account');
    }

    return id;
  }

  async function journalCount(): Promise<number> {
    const result = await fixture.pool.query<{ count: string }>(
      `select count(*)::text as count
       from public.journal_entries
       where organization_id = $1`,
      [fixture.orgId],
    );

    return Number(result.rows[0]?.count ?? 0);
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

  async function createTransaction(
    overrides: Partial<{
      kind: 'income' | 'expense';
      settlement: 'paid_company' | 'paid_owner' | 'received' | 'unpaid';
      amount: string;
      billingDate: string;
      paymentAccountId: string | null;
      submit: boolean;
    }> = {},
  ): Promise<string> {
    const kind = overrides.kind ?? 'expense';

    return collections.create(fixture.orgUser, fixture.orgId, {
      kind,
      billingDate: overrides.billingDate ?? '2026-01-15',
      description: `${kind} submission`,
      amount: overrides.amount ?? '100.00',
      settlement: overrides.settlement ?? 'unpaid',
      ...(overrides.paymentAccountId === undefined
        ? {}
        : { paymentAccountId: overrides.paymentAccountId }),
      submit: overrides.submit ?? true,
    });
  }

  it('creates a submission and exposes safe ledger options to a client', async () => {
    const options = await collections.options(fixture.orgUser, fixture.orgId);

    expect(options.ledgers.some((ledger) => ledger.id === expenseLedger())).toBe(true);
    expect(options.ledgers.every((ledger) => ['income', 'expense'].includes(ledger.type))).toBe(
      true,
    );

    await createTransaction();

    const accounts = await fixture.pool.query<{ code: string }>(
      `select code from public.accounts
       where organization_id = $1 and code in ('2010', '2150', '9998', '9999')
       order by code`,
      [fixture.orgId],
    );
    expect(accounts.rows.map((row) => row.code)).toEqual(['2010', '2150', '9998', '9999']);
  });

  it('approves an unpaid expense into AP and blocks a duplicate approval', async () => {
    const id = await createTransaction();
    const before = await journalCount();

    await collections.review(fixture.accountant, id, {
      action: 'approve',
      ledgerId: expenseLedger(),
    });

    const detail = await collections.get(fixture.orgUser, id);
    expect(detail.status).toBe('approved');
    expect(detail.journalEntryId).toBeTruthy();
    expect(detail.paidAmount).toBe('0');
    expect(detail.outstandingAmount).toBe('100.00');
    expect(await journalCount()).toBe(before + 1);
    expect(await entryLines(detail.journalEntryId!)).toEqual([
      { code: '2010', debit: '0.00', credit: '100.00' },
      { code: '5000', debit: '100.00', credit: '0.00' },
    ]);

    await expect(
      collections.review(fixture.accountant, id, {
        action: 'approve',
        ledgerId: expenseLedger(),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps paid-company, owner-paid, and income approvals correctly', async () => {
    const bank = await paymentAccountId();

    const paidCompany = await createTransaction({
      settlement: 'paid_company',
      paymentAccountId: bank,
    });
    await collections.review(fixture.owner, paidCompany, {
      action: 'approve',
      ledgerId: expenseLedger(),
    });
    expect(
      await entryLines((await collections.get(fixture.owner, paidCompany)).journalEntryId!),
    ).toEqual([
      { code: '1010', debit: '0.00', credit: '100.00' },
      { code: '5000', debit: '100.00', credit: '0.00' },
    ]);

    const paidOwner = await createTransaction({ settlement: 'paid_owner' });
    await collections.review(fixture.owner, paidOwner, {
      action: 'approve',
      ledgerId: expenseLedger(),
    });
    expect(
      await entryLines((await collections.get(fixture.owner, paidOwner)).journalEntryId!),
    ).toEqual([
      { code: '2150', debit: '0.00', credit: '100.00' },
      { code: '5000', debit: '100.00', credit: '0.00' },
    ]);

    const received = await createTransaction({
      kind: 'income',
      settlement: 'received',
      paymentAccountId: bank,
    });
    await collections.review(fixture.owner, received, {
      action: 'approve',
      ledgerId: incomeLedger(),
    });
    expect(
      await entryLines((await collections.get(fixture.owner, received)).journalEntryId!),
    ).toEqual([
      { code: '1010', debit: '100.00', credit: '0.00' },
      { code: '4000', debit: '0.00', credit: '100.00' },
    ]);

    const unpaidIncome = await createTransaction({
      kind: 'income',
      settlement: 'unpaid',
    });
    await collections.review(fixture.owner, unpaidIncome, {
      action: 'approve',
      ledgerId: incomeLedger(),
    });
    expect(
      await entryLines((await collections.get(fixture.owner, unpaidIncome)).journalEntryId!),
    ).toEqual([
      { code: '1100', debit: '100.00', credit: '0.00' },
      { code: '4000', debit: '0.00', credit: '100.00' },
    ]);
  });

  it('keeps rejected and needs-info submissions out of the journal', async () => {
    const rejected = await createTransaction();
    const before = await journalCount();
    await collections.review(fixture.accountant, rejected, {
      action: 'reject',
      comment: 'Not a business expense',
    });
    expect((await collections.get(fixture.owner, rejected)).status).toBe('rejected');
    expect(await journalCount()).toBe(before);

    const needsInfo = await createTransaction();
    await collections.review(fixture.accountant, needsInfo, {
      action: 'request_info',
      comment: 'Attach the receipt',
    });
    expect((await collections.get(fixture.owner, needsInfo)).status).toBe('needs_info');
    expect(await journalCount()).toBe(before);

    await collections.update(fixture.orgUser, needsInfo, {
      kind: 'expense',
      billingDate: '2026-01-16',
      description: 'Updated expense',
      amount: '100.00',
      settlement: 'unpaid',
    });
    await collections.submit(fixture.orgUser, needsInfo);
    await collections.review(fixture.accountant, needsInfo, {
      action: 'approve',
      ledgerId: expenseLedger(),
    });
    expect((await collections.get(fixture.owner, needsInfo)).status).toBe('approved');
    expect(await journalCount()).toBe(before + 1);
  });

  it('records partial and full payments idempotently and rejects overpayment', async () => {
    const id = await createTransaction();
    const bank = await paymentAccountId();
    await collections.review(fixture.accountant, id, {
      action: 'approve',
      ledgerId: expenseLedger(),
    });

    const requestId = randomUUID();
    const first = await collections.recordPayment(fixture.accountant, id, {
      amount: '40.00',
      paidOn: '2026-01-20',
      method: 'bank transfer',
      paymentAccountId: bank,
      clientRequestId: requestId,
    });

    await expect(
      collections.recordPayment(fixture.accountant, id, {
        amount: '40.00',
        paidOn: '2026-01-20',
        method: 'bank transfer',
        paymentAccountId: bank,
        clientRequestId: requestId,
      }),
    ).resolves.toBe(first);

    const partial = await collections.get(fixture.owner, id);
    expect(await entryLines(partial.payments[0]!.journalEntryId)).toEqual([
      { code: '1010', debit: '0.00', credit: '40.00' },
      { code: '2010', debit: '40.00', credit: '0.00' },
    ]);

    await collections.recordPayment(fixture.accountant, id, {
      amount: '60.00',
      paidOn: '2026-01-21',
      method: 'bank transfer',
      paymentAccountId: bank,
      clientRequestId: randomUUID(),
    });

    const full = await collections.get(fixture.owner, id);
    expect(await entryLines(full.payments[1]!.journalEntryId)).toEqual([
      { code: '1010', debit: '0.00', credit: '60.00' },
      { code: '2010', debit: '60.00', credit: '0.00' },
    ]);

    await expect(
      collections.recordPayment(fixture.accountant, id, {
        amount: '1.00',
        paidOn: '2026-01-22',
        method: 'bank transfer',
        paymentAccountId: bank,
        clientRequestId: randomUUID(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const detail = await collections.get(fixture.owner, id);
    expect(detail.payments).toHaveLength(2);
    expect(detail.outstandingAmount).toBe('0.00');
  });

  it('reimburses an owner-paid expense through the same settlement path', async () => {
    const id = await createTransaction({ settlement: 'paid_owner' });
    const bank = await paymentAccountId();
    await collections.review(fixture.owner, id, {
      action: 'approve',
      ledgerId: expenseLedger(),
    });

    const approved = await collections.get(fixture.owner, id);
    expect(await entryLines(approved.journalEntryId!)).toEqual([
      { code: '2150', debit: '0.00', credit: '100.00' },
      { code: '5000', debit: '100.00', credit: '0.00' },
    ]);

    await collections.recordPayment(fixture.owner, id, {
      amount: '100.00',
      paidOn: '2026-01-22',
      method: 'owner reimbursement',
      paymentAccountId: bank,
      clientRequestId: randomUUID(),
    });

    const reimbursed = await collections.get(fixture.owner, id);
    expect(await entryLines(reimbursed.payments[0]!.journalEntryId)).toEqual([
      { code: '1010', debit: '0.00', credit: '100.00' },
      { code: '2150', debit: '100.00', credit: '0.00' },
    ]);
  });

  it('enforces reviewer roles, RLS, attachment paths, and inbox visibility', async () => {
    const id = await createTransaction({ submit: false });

    await expect(
      collections.review(fixture.orgUser, id, {
        action: 'approve',
        ledgerId: expenseLedger(),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const invalidPath = await collections
      .addAttachment(fixture.orgUser, id, {
        storagePath: `${fixture.firmId}/${fixture.orgId}/not-a-transaction/file.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 100,
      })
      .catch((error: unknown) => error);
    expect(invalidPath).toBeInstanceOf(BadRequestException);

    const attachmentId = await collections.addAttachment(fixture.orgUser, id, {
      storagePath: `${fixture.firmId}/${fixture.orgId}/${id}/${randomUUID()}.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 100,
    });
    expect(attachmentId).toBeTruthy();

    await collections.submit(fixture.orgUser, id);
    const inbox = await collections.inbox(fixture.accountant);
    expect(inbox.some((transaction) => transaction.id === id)).toBe(true);
    await expect(collections.inbox(fixture.orgUser)).resolves.toEqual([]);

    const outsiderRows = await withActor(fixture.pool, fixture.outsider, (client) =>
      client.query<{ count: string }>(
        `select count(*)::text as count from public.transactions where id = $1`,
        [id],
      ),
    );
    expect(outsiderRows.rows[0]?.count).toBe('0');

    await expect(
      withActor(fixture.pool, fixture.orgUser, (client) =>
        client.query(
          `insert into public.transactions (
             organization_id, kind, status, billing_date, description, amount, currency, settlement
           ) values ($1, 'expense', 'draft', '2026-01-15', 'direct', 1, 'USD', 'unpaid')`,
          [fixture.orgId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('rolls back approval when the billing period is closed', async () => {
    const periodId = periodFor(fixture, '2026-02-15');
    await fixture.service.closePeriod(fixture.owner, periodId);

    const id = await createTransaction({ billingDate: '2026-02-15' });
    const before = await journalCount();

    await expect(
      collections.review(fixture.accountant, id, {
        action: 'approve',
        ledgerId: expenseLedger(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect((await collections.get(fixture.owner, id)).status).toBe('submitted');
    expect(await journalCount()).toBe(before);

    await fixture.service.reopenPeriod(fixture.owner, periodId);
  });

  it('denies cross-org reads and direct writes on every collection table', async () => {
    const tables = [
      'transactions',
      'attachments',
      'comments',
      'payments',
      'payment_accounts',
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
  });
});
