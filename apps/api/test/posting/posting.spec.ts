import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ActorContext } from '../../src/posting/posting.types.js';
import {
  buildBalancedDraft,
  createFixture,
  periodFor,
  withActor,
  type TestFixture,
} from './helpers.js';

const readableTables = [
  'accounts',
  'fiscal_years',
  'periods',
  'journal_entries',
  'journal_lines',
  'period_balances',
] as const;

function centsToMoney(cents: number): string {
  const padded = String(cents).padStart(3, '0');
  return `${padded.slice(0, -2)}.${padded.slice(-2)}`;
}

describe('posting engine', () => {
  let fixture: TestFixture;
  let otherOrgId: string;

  beforeAll(async () => {
    fixture = await createFixture();
    otherOrgId = randomUUID();

    await fixture.pool.query(
      `insert into public.organizations (
         id, firm_id, name, currency, fiscal_year_start, created_by
       ) values ($1, $2, 'Other Org', 'USD', 1, $3)`,
      [otherOrgId, fixture.firmId, fixture.owner.userId],
    );

    await fixture.pool.query(
      `insert into public.accounts (
         organization_id, code, name, type, normal_balance, created_by
       ) values ($1, '1000', 'Other Cash', 'asset', 'debit', $2)`,
      [otherOrgId, fixture.owner.userId],
    );

    await fixture.service.post(
      fixture.owner,
      buildBalancedDraft(fixture, { description: 'rls seed' }),
    );
  });

  afterAll(async () => {
    await fixture.service.onModuleDestroy();
    await fixture.pool.end();
  });

  async function nextVoucherNumber(): Promise<string> {
    const result = await fixture.pool.query<{ number: string }>(
      `select (coalesce(max(voucher_number), 0) + 1)::text as number
       from public.journal_entries
       where organization_id = $1
         and voucher_type = 'journal'
         and fiscal_year_id = $2`,
      [fixture.orgId, fixture.fiscalYearId],
    );

    return result.rows[0]?.number ?? '1';
  }

  async function countAs(actor: ActorContext, table: string, orgId: string): Promise<string> {
    const result = await withActor(fixture.pool, actor, (client) =>
      client.query<{ count: string }>(
        `select count(*)::text as count from public.${table} where organization_id = $1`,
        [orgId],
      ),
    );

    return result.rows[0]!.count;
  }

  it('rejects an unbalanced voucher before writing', async () => {
    const draft = buildBalancedDraft(fixture);
    draft.lines[0]!.debit = '100.00';
    draft.lines[1]!.credit = '90.00';

    await expect(fixture.service.post(fixture.owner, draft)).rejects.toThrow(/balanced/i);
  });

  it('rejects an unbalanced entry at commit through the deferred trigger', async () => {
    const client = await fixture.pool.connect();
    const periodId = periodFor(fixture, '2026-01-15');
    const voucherNumber = await nextVoucherNumber();

    try {
      await client.query('begin');
      const entry = await client.query<{ id: string }>(
        `insert into public.journal_entries (
           organization_id, fiscal_year_id, period_id, voucher_type,
           voucher_number, entry_date, description, total_debit, total_credit
         ) values ($1, $2, $3, 'journal', $4, '2026-01-15', 'Direct unbalanced', 100, 100)
         returning id`,
        [fixture.orgId, fixture.fiscalYearId, periodId, voucherNumber],
      );
      const entryId = entry.rows[0]!.id;

      await client.query(
        `insert into public.journal_lines (
           entry_id, organization_id, line_no, account_id, debit, credit
         ) values ($1, $2, 1, $3, 100, 0)`,
        [entryId, fixture.orgId, fixture.accounts.cash!.id],
      );
      await client.query(
        `insert into public.journal_lines (
           entry_id, organization_id, line_no, account_id, debit, credit
         ) values ($1, $2, 2, $3, 0, 90)`,
        [entryId, fixture.orgId, fixture.accounts.income!.id],
      );

      await expect(client.query('commit')).rejects.toMatchObject({ code: 'P0001' });
    } finally {
      await client.query('rollback').catch(() => undefined);
      client.release();
    }
  });

  it('rejects posting into a closed period at the RPC and trigger layers', async () => {
    const december = periodFor(fixture, '2026-12-15');
    await fixture.service.closePeriod(fixture.owner, december);

    await expect(
      fixture.service.post(
        fixture.owner,
        buildBalancedDraft(fixture, { date: '2026-12-15', description: 'closed' }),
      ),
    ).rejects.toThrow(/closed/i);

    const client = await fixture.pool.connect();
    const voucherNumber = await nextVoucherNumber();

    try {
      await client.query('begin');
      await expect(
        client.query(
          `insert into public.journal_entries (
             organization_id, fiscal_year_id, period_id, voucher_type,
             voucher_number, entry_date, description, total_debit, total_credit
           ) values ($1, $2, $3, 'journal', $4, '2026-12-15', 'Direct closed', 100, 100)`,
          [fixture.orgId, fixture.fiscalYearId, december, voucherNumber],
        ),
      ).rejects.toMatchObject({ code: 'P0001' });
    } finally {
      await client.query('rollback').catch(() => undefined);
      client.release();
    }
  });

  it('makes posted entries and lines immutable', async () => {
    const posted = await fixture.service.post(
      fixture.owner,
      buildBalancedDraft(fixture, { description: 'immutable test' }),
    );

    await expect(
      fixture.pool.query('update public.journal_entries set description = $1 where id = $2', [
        'changed',
        posted.entryId,
      ]),
    ).rejects.toMatchObject({ code: 'P0001' });

    await expect(
      withActor(fixture.pool, fixture.owner, (client) =>
        client.query('update public.journal_entries set description = $1 where id = $2', [
          'changed',
          posted.entryId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    const line = await fixture.pool.query<{ id: string }>(
      'select id from public.journal_lines where entry_id = $1 limit 1',
      [posted.entryId],
    );
    const lineId = line.rows[0]!.id;

    await expect(
      fixture.pool.query('update public.journal_lines set debit = debit where id = $1', [lineId]),
    ).rejects.toMatchObject({ code: 'P0001' });

    await expect(
      withActor(fixture.pool, fixture.owner, (client) =>
        client.query('update public.journal_lines set debit = debit where id = $1', [lineId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('allows deleting a poster after the auth FK nulls journal_entries.created_by', async () => {
    const posterId = randomUUID();
    const posterEmail = `poster-${posterId}@test.local`;

    await fixture.pool.query(
      `insert into auth.users (
         id, email, email_confirmed_at, aud, role,
         raw_app_meta_data, raw_user_meta_data
       ) values ($1, $2, now(), 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb)`,
      [posterId, posterEmail],
    );
    await fixture.pool.query(
      `insert into public.memberships (
         user_id, organization_id, role, created_by
       ) values ($1, $2, 'firm_accountant', $3)`,
      [posterId, fixture.orgId, fixture.owner.userId],
    );

    const posted = await fixture.service.post(
      { userId: posterId, email: posterEmail },
      buildBalancedDraft(fixture, { date: '2026-05-15', description: 'creator null test' }),
    );

    await fixture.pool.query(
      'delete from public.memberships where user_id = $1 and organization_id = $2',
      [posterId, fixture.orgId],
    );
    await fixture.pool.query('delete from auth.users where id = $1', [posterId]);

    const row = await fixture.pool.query<{ created_by: string | null }>(
      'select created_by from public.journal_entries where id = $1',
      [posted.entryId],
    );
    expect(row.rows[0]!.created_by).toBeNull();
  });

  it('reverses once and allows reversing a reversal', async () => {
    const posted = await fixture.service.post(
      fixture.owner,
      buildBalancedDraft(fixture, { description: 'reversal test' }),
    );

    const reversal = await fixture.service.reverse(fixture.owner, posted.entryId, '2026-01-20');

    await expect(
      fixture.service.reverse(fixture.owner, posted.entryId, '2026-01-20'),
    ).rejects.toBeInstanceOf(ConflictException);

    const reversalOfReversal = await fixture.service.reverse(
      fixture.owner,
      reversal.entryId,
      '2026-01-21',
    );

    expect(reversalOfReversal.entryId).not.toBe(posted.entryId);

    const balances = await fixture.service.trialBalance(fixture.owner, fixture.orgId);
    const total = balances.reduce((sum, row) => sum.plus(new Decimal(row.balance)), new Decimal(0));
    expect(total.isZero()).toBe(true);
  });

  it('rejects a reversal dated before the original entry', async () => {
    const posted = await fixture.service.post(
      fixture.owner,
      buildBalancedDraft(fixture, { date: '2026-06-15', description: 'reversal date test' }),
    );

    await expect(
      fixture.service.reverse(fixture.owner, posted.entryId, '2026-06-14'),
    ).rejects.toThrow(/precedes/i);

    await expect(
      fixture.service.reverse(fixture.owner, posted.entryId, '2026-06-20'),
    ).resolves.toBeDefined();
  });

  it('allows close by accountant but not reopen; firm owner can reopen', async () => {
    const february = periodFor(fixture, '2026-02-15');

    await fixture.service.closePeriod(fixture.accountant, february);
    await expect(fixture.service.reopenPeriod(fixture.accountant, february)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    await fixture.service.reopenPeriod(fixture.owner, february);
  });

  it('allows owner, accountant, and org_admin to read journal tables', async () => {
    for (const actor of [fixture.owner, fixture.accountant, fixture.admin]) {
      for (const table of readableTables) {
        expect(await countAs(actor, table, fixture.orgId)).not.toBe('0');
      }
    }
  });

  it('denies org_user and outsiders read access', async () => {
    for (const actor of [fixture.orgUser, fixture.outsider]) {
      for (const table of readableTables) {
        expect(await countAs(actor, table, fixture.orgId)).toBe('0');
      }
    }
  });

  it('scopes firm_accountant and org_admin to their org while firm_owner sees the firm', async () => {
    expect(await countAs(fixture.accountant, 'accounts', otherOrgId)).toBe('0');
    expect(await countAs(fixture.admin, 'accounts', otherOrgId)).toBe('0');
    expect(await countAs(fixture.orgUser, 'accounts', otherOrgId)).toBe('0');
    expect(await countAs(fixture.owner, 'accounts', otherOrgId)).toBe('1');
  });

  it('denies direct writes and number_sequences access', async () => {
    await expect(
      withActor(fixture.pool, fixture.owner, (client) =>
        client.query(
          `insert into public.accounts (
             organization_id, code, name, type, normal_balance
           ) values ($1, '9999', 'Direct', 'asset', 'debit')`,
          [fixture.orgId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      withActor(fixture.pool, fixture.owner, (client) =>
        client.query(
          'update public.journal_entries set description = description where organization_id = $1',
          [fixture.orgId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      withActor(fixture.pool, fixture.owner, (client) =>
        client.query('select count(*) from public.number_sequences'),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    const serviceRole = await fixture.pool.query<{
      journal_write: boolean;
      journal_truncate: boolean;
      audit_truncate: boolean;
    }>(
      `select
         has_table_privilege('service_role', 'public.journal_entries', 'INSERT') as journal_write,
         has_table_privilege('service_role', 'public.journal_entries', 'TRUNCATE') as journal_truncate,
         has_table_privilege('service_role', 'public.audit_log', 'TRUNCATE') as audit_truncate`,
    );
    expect(serviceRole.rows[0]!.journal_write).toBe(false);
    expect(serviceRole.rows[0]!.journal_truncate).toBe(false);
    expect(serviceRole.rows[0]!.audit_truncate).toBe(false);

    await expect(
      fixture.pool.query(
        'update public.period_balances set debit_total = debit_total + 1 where organization_id = $1',
        [fixture.orgId],
      ),
    ).rejects.toMatchObject({ code: 'P0001' });
  });

  it('exposes journal audit rows only to the scoped roles', async () => {
    const ownerAudit = await withActor(fixture.pool, fixture.owner, (client) =>
      client.query<{ count: string }>(
        `select count(*)::text as count
         from public.audit_log
         where organization_id = $1`,
        [fixture.orgId],
      ),
    );
    expect(ownerAudit.rows[0]!.count).not.toBe('0');

    const userAudit = await withActor(fixture.pool, fixture.orgUser, (client) =>
      client.query<{ count: string }>(
        `select count(*)::text as count
         from public.audit_log
         where organization_id = $1`,
        [fixture.orgId],
      ),
    );
    expect(userAudit.rows[0]!.count).toBe('0');
  });

  it('audits journal line inserts', async () => {
    const lineAudit = await withActor(fixture.pool, fixture.owner, (client) =>
      client.query<{ count: string }>(
        `select count(*)::text as count
         from public.audit_log
         where organization_id = $1
           and table_name = 'journal_lines'`,
        [fixture.orgId],
      ),
    );
    expect(lineAudit.rows[0]!.count).not.toBe('0');
  });

  it('posts each of the four voucher types', async () => {
    const types = ['payment', 'receipt', 'journal', 'contra'] as const;

    for (const voucherType of types) {
      const posted = await fixture.service.post(
        fixture.owner,
        buildBalancedDraft(fixture, {
          voucherType,
          date: '2026-08-15',
          description: `voucher-${voucherType}`,
        }),
      );

      const row = await fixture.pool.query<{ voucher_type: string }>(
        'select voucher_type from public.journal_entries where id = $1',
        [posted.entryId],
      );
      expect(row.rows[0]!.voucher_type).toBe(voucherType);
    }
  });

  it('posts opening balances once and then rejects a second opening batch', async () => {
    const fiscalYear = await withActor(fixture.pool, fixture.owner, (client) =>
      client.query<{ id: string }>('select public.create_fiscal_year($1, $2, $3::date) as id', [
        fixture.orgId,
        'FY2027',
        '2027-01-01',
      ]),
    );
    const fiscalYearId = fiscalYear.rows[0]!.id;

    const opening = await fixture.service.postOpeningBalances(fixture.owner, {
      organizationId: fixture.orgId,
      fiscalYearId,
      description: 'Opening balances',
      lines: [
        { accountId: fixture.accounts.cash!.id, debit: '500.00', credit: '0' },
        { accountId: fixture.accounts.equity!.id, debit: '0', credit: '500.00' },
      ],
    });

    expect(opening.voucherNumber).toBe('1');

    const balances = await fixture.service.trialBalance(
      fixture.owner,
      fixture.orgId,
      '2027-01-01',
      '2027-12-31',
    );
    const net = balances.reduce((sum, row) => sum.plus(new Decimal(row.balance)), new Decimal(0));
    expect(net.isZero()).toBe(true);
    expect(balances.find((row) => row.accountId === fixture.accounts.cash!.id)?.balance).toBe(
      '500.00',
    );

    await expect(
      fixture.service.postOpeningBalances(fixture.owner, {
        organizationId: fixture.orgId,
        fiscalYearId,
        lines: [
          { accountId: fixture.accounts.cash!.id, debit: '1.00', credit: '0' },
          { accountId: fixture.accounts.equity!.id, debit: '0', credit: '1.00' },
        ],
      }),
    ).rejects.toThrow(/before other entries/i);
  });

  it('seeds a chart of accounts into an empty organization', async () => {
    const newOrgId = randomUUID();

    await fixture.pool.query(
      `insert into public.organizations (
         id, firm_id, name, currency, fiscal_year_start, created_by
       ) values ($1, $2, 'Template Org', 'USD', 1, $3)`,
      [newOrgId, fixture.firmId, fixture.owner.userId],
    );

    const created = await fixture.service.seedChartOfAccounts(fixture.owner, newOrgId, 'general');
    expect(created).toBeGreaterThan(0);

    const accounts = await fixture.pool.query<{
      id: string;
      code: string;
      parent_id: string | null;
    }>('select id, code, parent_id from public.accounts where organization_id = $1', [newOrgId]);
    expect(accounts.rows).toHaveLength(created);

    const cash = accounts.rows.find((account) => account.code === '1010');
    expect(cash?.parent_id).not.toBeNull();
  });

  it('reads the general ledger and day book only for journal readers', async () => {
    const ledger = await fixture.service.generalLedger(
      fixture.owner,
      fixture.orgId,
      fixture.accounts.cash!.id,
      '2026-01-01',
      '2026-12-31',
    );
    expect(ledger.length).toBeGreaterThan(0);

    const dayBook = await fixture.service.dayBook(
      fixture.owner,
      fixture.orgId,
      '2026-01-01',
      '2026-12-31',
    );
    expect(dayBook.length).toBeGreaterThan(0);

    await expect(
      fixture.service.generalLedger(
        fixture.orgUser,
        fixture.orgId,
        fixture.accounts.cash!.id,
        '2026-01-01',
        '2026-12-31',
      ),
    ).resolves.toEqual([]);
    await expect(
      fixture.service.dayBook(fixture.orgUser, fixture.orgId, '2026-01-01', '2026-12-31'),
    ).resolves.toEqual([]);
  });

  it('does not gap 50 concurrently submitted posts with a 4-connection local pool', async () => {
    // The Windows Docker port proxy resets at high simultaneous DB connection
    // counts. All 50 post calls are submitted concurrently, but the pool admits
    // at most 4 transactions at once: this proves 4-way lock contention plus
    // queueing, not 50 simultaneous database transactions.
    const fiscalYear = await withActor(fixture.pool, fixture.owner, (client) =>
      client.query<{ id: string }>('select public.create_fiscal_year($1, $2, $3::date) as id', [
        fixture.orgId,
        'FY2028',
        '2028-01-01',
      ]),
    );
    expect(fiscalYear.rows[0]!.id).toBeDefined();

    const drafts = Array.from({ length: 50 }, (_, index) =>
      buildBalancedDraft(fixture, {
        amount: '1.00',
        date: '2028-03-15',
        voucherType: 'payment',
        description: `concurrent-${index}`,
      }),
    );

    const results = await Promise.all(
      drafts.map((draft) => fixture.service.post(fixture.owner, draft)),
    );

    const numbers = results
      .map((result) => result.voucherNumber)
      .sort((left, right) => {
        const a = BigInt(left);
        const b = BigInt(right);
        return a < b ? -1 : a > b ? 1 : 0;
      });

    expect(new Set(numbers).size).toBe(50);
    expect(numbers).toEqual(Array.from({ length: 50 }, (_, index) => String(index + 1)));
  });

  it('does not leave a voucher-number gap when a post fails after allocation', async () => {
    const fiscalYear = await withActor(fixture.pool, fixture.owner, (client) =>
      client.query<{ id: string }>('select public.create_fiscal_year($1, $2, $3::date) as id', [
        fixture.orgId,
        'FY2029',
        '2029-01-01',
      ]),
    );
    expect(fiscalYear.rows[0]!.id).toBeDefined();

    const longDescription = 'x'.repeat(501);
    const directLines = [
      {
        account_id: fixture.accounts.cash!.id,
        debit: '1.00',
        credit: '0',
        description: longDescription,
      },
      {
        account_id: fixture.accounts.income!.id,
        debit: '0',
        credit: '1.00',
      },
    ];

    await expect(
      withActor(fixture.pool, fixture.owner, (client) =>
        client.query(
          `select * from public.post_voucher(
             $1, 'contra', '2029-04-15', 'rollback probe', null, $2::jsonb
           )`,
          [fixture.orgId, JSON.stringify(directLines)],
        ),
      ),
    ).rejects.toBeDefined();

    const posted = await fixture.service.post(
      fixture.owner,
      buildBalancedDraft(fixture, {
        date: '2029-04-15',
        voucherType: 'contra',
        description: 'after rollback',
      }),
    );

    expect(posted.voucherNumber).toBe('1');
  });

  it('keeps the trial balance at zero and period_balances exact for random posts and reversals', async () => {
    const accountKeys = Object.keys(fixture.accounts) as Array<keyof TestFixture['accounts']>;
    const operationArbitrary = fc.record({
      debitAccount: fc.constantFrom(...accountKeys),
      creditAccount: fc.constantFrom(...accountKeys),
      cents: fc.integer({ min: 1, max: 100_000 }),
      reverse: fc.boolean(),
    });
    const operationsArbitrary = fc.array(operationArbitrary, {
      minLength: 1,
      maxLength: 4,
    });

    await fc.assert(
      fc.asyncProperty(operationsArbitrary, fc.boolean(), async (operations, reverseAReversal) => {
        const reversals: string[] = [];

        for (const operation of operations) {
          const amount = centsToMoney(operation.cents);
          const debitAccount = fixture.accounts[operation.debitAccount]!;
          const creditAccount = fixture.accounts[operation.creditAccount]!;

          const posted = await fixture.service.post(fixture.owner, {
            organizationId: fixture.orgId,
            voucherType: 'journal',
            entryDate: '2026-01-15',
            description: 'property voucher',
            lines: [
              { accountId: debitAccount.id, debit: amount, credit: '0' },
              { accountId: creditAccount.id, debit: '0', credit: amount },
            ],
          });

          if (operation.reverse) {
            const reversal = await fixture.service.reverse(
              fixture.owner,
              posted.entryId,
              '2026-01-20',
            );
            reversals.push(reversal.entryId);
          }
        }

        if (reverseAReversal && reversals.length > 0) {
          await fixture.service.reverse(fixture.owner, reversals[0]!, '2026-01-21');
        }

        const balanceResult = await fixture.pool.query<{ balance: string }>(
          `select coalesce(sum(debit) - sum(credit), 0)::text as balance
           from public.journal_lines
           where organization_id = $1`,
          [fixture.orgId],
        );
        expect(new Decimal(balanceResult.rows[0]!.balance).isZero()).toBe(true);

        const mismatchResult = await fixture.pool.query<{ mismatches: string }>(
          `with recomputed as (
             select
               je.organization_id,
               je.period_id,
               jl.account_id,
               sum(jl.debit) as debit_total,
               sum(jl.credit) as credit_total
             from public.journal_lines jl
             join public.journal_entries je on je.id = jl.entry_id
             where jl.organization_id = $1
             group by je.organization_id, je.period_id, jl.account_id
           ),
           actual as (
             select organization_id, period_id, account_id, debit_total, credit_total
             from public.period_balances
             where organization_id = $1
           )
           select count(*)::text as mismatches
           from actual a
           full join recomputed r
             on a.period_id = r.period_id
            and a.account_id = r.account_id
           where a.debit_total is distinct from coalesce(r.debit_total, 0)
              or a.credit_total is distinct from coalesce(r.credit_total, 0)
              or a.period_id is null
              or r.period_id is null`,
          [fixture.orgId],
        );
        expect(mismatchResult.rows[0]!.mismatches).toBe('0');

        const duplicateResult = await fixture.pool.query<{ duplicates: string }>(
          `select count(*)::text as duplicates
           from (
             select reversal_of_entry_id
             from public.journal_entries
             where organization_id = $1
               and reversal_of_entry_id is not null
             group by reversal_of_entry_id
             having count(*) > 1
           ) duplicates`,
          [fixture.orgId],
        );
        expect(duplicateResult.rows[0]!.duplicates).toBe('0');

        const numberResult = await fixture.pool.query<{
          total: string;
          distinct_numbers: string;
        }>(
          `select
             count(*)::text as total,
             count(distinct (voucher_type, fiscal_year_id, voucher_number))::text as distinct_numbers
           from public.journal_entries
           where organization_id = $1`,
          [fixture.orgId],
        );
        expect(numberResult.rows[0]!.total).toBe(numberResult.rows[0]!.distinct_numbers);
      }),
      { numRuns: 25 },
    );
  });

  it('rejects posting after the organization is archived', async () => {
    await withActor(fixture.pool, fixture.owner, (client) =>
      client.query('select public.archive_organization($1)', [fixture.orgId]),
    );

    await expect(
      fixture.service.post(
        fixture.owner,
        buildBalancedDraft(fixture, { date: '2026-07-15', description: 'archived org' }),
      ),
    ).rejects.toThrow(/not active/i);
  });
});
