import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { PostingService } from '../../src/posting/posting.service.js';
import type { ActorContext } from '../../src/posting/posting.types.js';

export const DEFAULT_APP_DATABASE_URL =
  'postgresql://authenticator:postgres@127.0.0.1:54332/postgres';
export const DEFAULT_ADMIN_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

export interface TestAccount {
  code: string;
  id: string;
}

export interface TestFixture {
  pool: Pool;
  appPool: Pool;
  service: PostingService;
  firmId: string;
  orgId: string;
  owner: ActorContext;
  accountant: ActorContext;
  admin: ActorContext;
  orgUser: ActorContext;
  outsider: ActorContext;
  accounts: Record<string, TestAccount>;
  fiscalYearId: string;
  periods: Array<{ id: string; periodNo: number; startDate: string; endDate: string }>;
}

export function createPool(
  max = 4,
  connectionString = process.env.SUPABASE_ADMIN_DATABASE_URL ?? DEFAULT_ADMIN_DATABASE_URL,
): Pool {
  return new Pool({ connectionString, max });
}

export async function withActor<T>(
  pool: Pool,
  actor: ActorContext,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query('begin');
    await client.query('set local role authenticated');
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({
        sub: actor.userId,
        email: actor.email,
        role: 'authenticated',
      }),
    ]);
    const result = await operation(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function waitForDatabase(pool: Pool): Promise<void> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      await pool.query('select 1');
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  throw lastError instanceof Error ? lastError : new Error('database did not become ready');
}

export async function createUser(pool: Pool, label: string): Promise<ActorContext> {
  const userId = randomUUID();
  const email = `${label}-${userId}@test.local`;

  await pool.query(
    `insert into auth.users (
       id, email, email_confirmed_at, aud, role,
       raw_app_meta_data, raw_user_meta_data
     ) values ($1, $2, now(), 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb)`,
    [userId, email],
  );

  return { userId, email };
}

const accountDefinitions = [
  ['cash', '1000', 'Cash', 'asset'],
  ['bank', '1010', 'Bank', 'asset'],
  ['receivable', '1100', 'Accounts Receivable', 'asset'],
  ['payable', '2000', 'Accounts Payable', 'liability'],
  ['equity', '3000', 'Owner Equity', 'equity'],
  ['income', '4000', 'Income', 'income'],
  ['expense', '5000', 'Operating Expense', 'expense'],
  ['expense2', '5100', 'Other Expense', 'expense'],
] as const;

export async function createFixture(): Promise<TestFixture> {
  const pool = createPool();
  const appPool = createPool(4, process.env.SUPABASE_DATABASE_URL ?? DEFAULT_APP_DATABASE_URL);
  const owner = await createUser(pool, 'owner');
  const accountant = await createUser(pool, 'accountant');
  const admin = await createUser(pool, 'admin');
  const orgUser = await createUser(pool, 'org-user');
  const outsider = await createUser(pool, 'outsider');

  await waitForDatabase(pool);
  await waitForDatabase(appPool);

  const firmId = randomUUID();
  const orgId = randomUUID();

  await pool.query(
    `insert into public.firms (id, name, created_by)
     values ($1, 'Posting Test Firm', $2)`,
    [firmId, owner.userId],
  );

  await pool.query(
    `insert into public.organizations (
       id, firm_id, name, currency, fiscal_year_start, created_by
     ) values ($1, $2, 'Posting Test Org', 'USD', 1, $3)`,
    [orgId, firmId, owner.userId],
  );

  const memberships: Array<[ActorContext, string]> = [
    [owner, 'firm_owner'],
    [accountant, 'firm_accountant'],
    [admin, 'org_admin'],
    [orgUser, 'org_user'],
  ];

  for (const [actor, role] of memberships) {
    await pool.query(
      `insert into public.memberships (
         user_id, organization_id, role, created_by
       ) values ($1, $2, $3, $4)`,
      [actor.userId, orgId, role, owner.userId],
    );
  }

  const accounts: Record<string, TestAccount> = {};
  let fiscalYearId = '';

  await withActor(pool, owner, async (client) => {
    for (const [key, code, name, type] of accountDefinitions) {
      const result = await client.query<{ id: string }>(
        'select public.create_account($1, $2, $3, $4) as id',
        [orgId, code, name, type],
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error(`failed to create account ${code}`);
      }
      accounts[key] = { code, id: row.id };
    }

    const fiscalYear = await client.query<{ id: string }>(
      'select public.create_fiscal_year($1, $2, $3::date) as id',
      [orgId, 'FY2026', '2026-01-01'],
    );
    const row = fiscalYear.rows[0];
    if (!row) {
      throw new Error('failed to create fiscal year');
    }
    fiscalYearId = row.id;
  });

  const periodsResult = await pool.query<{
    id: string;
    period_no: number;
    start_date: string;
    end_date: string;
  }>(
    `select id, period_no, start_date::text, end_date::text
     from public.periods
     where organization_id = $1
     order by period_no`,
    [orgId],
  );

  return {
    pool,
    appPool,
    service: new PostingService(appPool),
    firmId,
    orgId,
    owner,
    accountant,
    admin,
    orgUser,
    outsider,
    accounts,
    fiscalYearId,
    periods: periodsResult.rows.map((period) => ({
      id: period.id,
      periodNo: period.period_no,
      startDate: period.start_date,
      endDate: period.end_date,
    })),
  };
}

export async function closeFixture(fixture: TestFixture | undefined): Promise<void> {
  await fixture?.appPool.end();
  await fixture?.pool.end();
}

export function periodFor(fixture: TestFixture, date: string): string {
  const period = fixture.periods.find(
    (candidate) => candidate.startDate <= date && candidate.endDate >= date,
  );

  if (!period) {
    throw new Error(`no fixture period covers ${date}`);
  }

  return period.id;
}

export function buildBalancedDraft(
  fixture: TestFixture,
  overrides: {
    amount?: string;
    date?: string;
    voucherType?: 'payment' | 'receipt' | 'journal' | 'contra';
    description?: string;
  } = {},
) {
  const amount = overrides.amount ?? '100.00';

  return {
    organizationId: fixture.orgId,
    voucherType: overrides.voucherType ?? 'journal',
    entryDate: overrides.date ?? '2026-01-15',
    description: overrides.description ?? 'Test voucher',
    lines: [
      {
        accountId: fixture.accounts.cash?.id ?? '',
        debit: amount,
        credit: '0',
      },
      {
        accountId: fixture.accounts.income?.id ?? '',
        debit: '0',
        credit: amount,
      },
    ],
  };
}
