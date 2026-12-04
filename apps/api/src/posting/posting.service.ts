import { BadRequestException, Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  openingBalancesDraftSchema,
  voucherDraftSchema,
  type OpeningBalancesDraft,
  type VoucherDraft,
} from '@firmmanger/shared';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { ZodError } from 'zod';
import { throwDatabaseHttpError } from '../common/database-error.js';
import { assertBalanced } from './money.js';
import { PG_POOL } from './pg-pool.provider.js';
import type {
  AccountRow,
  ActorContext,
  CreatedFirmAndOrg,
  DayBookRow,
  FiscalYearRow,
  OrganizationRow,
  PeriodRow,
  GeneralLedgerRow,
  PostedVoucher,
  ReversalResult,
  TrialBalanceRow,
} from './posting.types.js';

interface PostingRow extends QueryResultRow {
  entry_id: string;
  voucher_number: string;
  total_debit: string;
  total_credit: string;
}

interface TrialBalanceRowDb extends QueryResultRow {
  account_id: string;
  account_code: string;
  account_name: string;
  debit_total: string;
  credit_total: string;
  balance: string;
}

interface GeneralLedgerRowDb extends QueryResultRow {
  entry_id: string;
  entry_date: string;
  voucher_type: string;
  voucher_number: string;
  description: string;
  line_no: number;
  debit: string;
  credit: string;
  running_balance: string;
}

interface DayBookRowDb extends QueryResultRow {
  entry_id: string;
  entry_date: string;
  voucher_type: string;
  voucher_number: string;
  description: string;
  reference: string | null;
  total_debit: string;
  total_credit: string;
  line_count: string;
}

interface CountRow extends QueryResultRow {
  count: string;
}

interface OrganizationRowDb extends QueryResultRow {
  id: string;
  firm_id: string;
  firm_name: string;
  name: string;
  currency: string;
  status: string;
}

interface AccountRowDb extends QueryResultRow {
  id: string;
  code: string;
  name: string;
  type: string;
  is_postable: boolean;
  is_active: boolean;
}

interface FiscalYearRowDb extends QueryResultRow {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
}

interface PeriodRowDb extends QueryResultRow {
  id: string;
  period_no: number;
  start_date: string;
  end_date: string;
  status: string;
}

interface CreatedFirmAndOrgDb extends QueryResultRow {
  created_firm_id: string;
  created_organization_id: string;
}

@Injectable()
export class PostingService implements OnModuleDestroy {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async post(actor: ActorContext, draft: VoucherDraft): Promise<PostedVoucher> {
    const parsed = this.parseOrThrow(voucherDraftSchema, draft);
    this.assertBalancedOrThrow(parsed.lines);

    const dbLines = this.toDbLines(parsed.lines);

    const result = await this.withActor(actor, (client) =>
      client.query<PostingRow>(
        `select
           entry_id,
           voucher_number::text as voucher_number,
           total_debit::text as total_debit,
           total_credit::text as total_credit
         from public.post_voucher($1, $2, $3::date, $4, $5, $6::jsonb)`,
        [
          parsed.organizationId,
          parsed.voucherType,
          parsed.entryDate,
          parsed.description,
          parsed.reference ?? null,
          JSON.stringify(dbLines),
        ],
      ),
    );

    return this.toPostedVoucher(result.rows[0]);
  }

  async reverse(
    actor: ActorContext,
    entryId: string,
    reversalDate?: string,
  ): Promise<ReversalResult> {
    const result = await this.withActor(actor, (client) =>
      client.query<PostingRow>(
        `select
           entry_id,
           voucher_number::text as voucher_number,
           total_debit::text as total_debit,
           total_credit::text as total_credit
         from public.reverse_entry($1, $2::date)`,
        [entryId, reversalDate ?? null],
      ),
    );

    return this.toPostedVoucher(result.rows[0]);
  }

  async postOpeningBalances(
    actor: ActorContext,
    draft: OpeningBalancesDraft,
  ): Promise<PostedVoucher> {
    const parsed = this.parseOrThrow(openingBalancesDraftSchema, draft);
    this.assertBalancedOrThrow(parsed.lines);

    const result = await this.withActor(actor, (client) =>
      client.query<PostingRow>(
        `select
           entry_id,
           voucher_number::text as voucher_number,
           total_debit::text as total_debit,
           total_credit::text as total_credit
         from public.post_opening_balances($1, $2, $3, $4::jsonb)`,
        [
          parsed.organizationId,
          parsed.fiscalYearId,
          parsed.description ?? null,
          JSON.stringify(this.toDbLines(parsed.lines)),
        ],
      ),
    );

    return this.toPostedVoucher(result.rows[0]);
  }

  async seedChartOfAccounts(
    actor: ActorContext,
    organizationId: string,
    templateGroup = 'general',
  ): Promise<number> {
    const result = await this.withActor(actor, (client) =>
      client.query<CountRow>(`select public.seed_chart_of_accounts($1, $2)::text as count`, [
        organizationId,
        templateGroup,
      ]),
    );

    return Number(result.rows[0]?.count ?? 0);
  }

  async generalLedger(
    actor: ActorContext,
    organizationId: string,
    accountId: string,
    from?: string,
    to?: string,
  ): Promise<GeneralLedgerRow[]> {
    const result = await this.withActor(actor, (client) =>
      client.query<GeneralLedgerRowDb>(
        `select
           entry_id,
           entry_date::text as entry_date,
           voucher_type,
           voucher_number::text as voucher_number,
           description,
           line_no,
           debit::text as debit,
           credit::text as credit,
           running_balance::text as running_balance
         from public.general_ledger($1, $2, $3::date, $4::date)`,
        [organizationId, accountId, from ?? null, to ?? null],
      ),
    );

    return result.rows.map((row) => ({
      entryId: row.entry_id,
      entryDate: row.entry_date,
      voucherType: row.voucher_type,
      voucherNumber: row.voucher_number,
      description: row.description,
      lineNo: row.line_no,
      debit: row.debit,
      credit: row.credit,
      runningBalance: row.running_balance,
    }));
  }

  async dayBook(
    actor: ActorContext,
    organizationId: string,
    from?: string,
    to?: string,
  ): Promise<DayBookRow[]> {
    const result = await this.withActor(actor, (client) =>
      client.query<DayBookRowDb>(
        `select
           entry_id,
           entry_date::text as entry_date,
           voucher_type,
           voucher_number::text as voucher_number,
           description,
           reference,
           total_debit::text as total_debit,
           total_credit::text as total_credit,
           line_count::text as line_count
         from public.day_book($1, $2::date, $3::date)`,
        [organizationId, from ?? null, to ?? null],
      ),
    );

    return result.rows.map((row) => ({
      entryId: row.entry_id,
      entryDate: row.entry_date,
      voucherType: row.voucher_type,
      voucherNumber: row.voucher_number,
      description: row.description,
      reference: row.reference,
      totalDebit: row.total_debit,
      totalCredit: row.total_credit,
      lineCount: row.line_count,
    }));
  }

  async listOrganizations(actor: ActorContext): Promise<OrganizationRow[]> {
    const result = await this.withActor(actor, (client) =>
      client.query<OrganizationRowDb>(
        `select
           o.id,
           o.firm_id,
           f.name as firm_name,
           o.name,
           o.currency,
           o.status
         from public.organizations o
         join public.firms f on f.id = o.firm_id
         order by o.name`,
      ),
    );

    return result.rows.map((row) => ({
      id: row.id,
      firmId: row.firm_id,
      firmName: row.firm_name,
      name: row.name,
      currency: row.currency,
      status: row.status,
    }));
  }

  async listAccounts(actor: ActorContext, organizationId: string): Promise<AccountRow[]> {
    const result = await this.withActor(actor, (client) =>
      client.query<AccountRowDb>(
        `select id, code, name, type, is_postable, is_active
         from public.accounts
         where organization_id = $1
         order by code`,
        [organizationId],
      ),
    );

    return result.rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      type: row.type,
      isPostable: row.is_postable,
      isActive: row.is_active,
    }));
  }

  async listFiscalYears(actor: ActorContext, organizationId: string): Promise<FiscalYearRow[]> {
    const result = await this.withActor(actor, (client) =>
      client.query<FiscalYearRowDb>(
        `select id, name, start_date::text as start_date, end_date::text as end_date, status
         from public.fiscal_years
         where organization_id = $1
         order by start_date desc`,
        [organizationId],
      ),
    );

    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      startDate: row.start_date,
      endDate: row.end_date,
      status: row.status,
    }));
  }

  async listPeriods(actor: ActorContext, organizationId: string): Promise<PeriodRow[]> {
    const result = await this.withActor(actor, (client) =>
      client.query<PeriodRowDb>(
        `select id, period_no, start_date::text as start_date, end_date::text as end_date, status
         from public.periods
         where organization_id = $1
         order by start_date`,
        [organizationId],
      ),
    );

    return result.rows.map((row) => ({
      id: row.id,
      periodNo: row.period_no,
      startDate: row.start_date,
      endDate: row.end_date,
      status: row.status,
    }));
  }

  async createFirmAndOrg(
    actor: ActorContext,
    firmName: string,
    organizationName: string,
    currency = 'USD',
    fiscalYearStart = 1,
  ): Promise<CreatedFirmAndOrg> {
    const result = await this.withActor(actor, (client) =>
      client.query<CreatedFirmAndOrgDb>(
        `select created_firm_id, created_organization_id
         from public.create_firm_with_org($1, $2, $3, $4)`,
        [firmName, organizationName, currency, fiscalYearStart],
      ),
    );
    const row = result.rows[0];

    if (!row) {
      throw new Error('onboarding returned no organization');
    }

    return {
      firmId: row.created_firm_id,
      organizationId: row.created_organization_id,
    };
  }

  async createFiscalYear(
    actor: ActorContext,
    organizationId: string,
    name: string,
    startDate: string,
  ): Promise<string> {
    const result = await this.withActor(actor, (client) =>
      client.query<{ id: string }>(`select public.create_fiscal_year($1, $2, $3::date) as id`, [
        organizationId,
        name,
        startDate,
      ]),
    );
    const id = result.rows[0]?.id;

    if (!id) {
      throw new Error('fiscal year creation returned no id');
    }

    return id;
  }

  async closePeriod(actor: ActorContext, periodId: string): Promise<void> {
    await this.withActor(actor, (client) =>
      client.query('select public.close_period($1)', [periodId]),
    );
  }

  async reopenPeriod(actor: ActorContext, periodId: string): Promise<void> {
    await this.withActor(actor, (client) =>
      client.query('select public.reopen_period($1)', [periodId]),
    );
  }

  async trialBalance(
    actor: ActorContext,
    organizationId: string,
    from?: string,
    to?: string,
  ): Promise<TrialBalanceRow[]> {
    const result = await this.withActor(actor, (client) =>
      client.query<TrialBalanceRowDb>(
        `select
           account_id,
           account_code,
           account_name,
           debit_total::text as debit_total,
           credit_total::text as credit_total,
           balance::text as balance
         from public.trial_balance($1, $2::date, $3::date)`,
        [organizationId, from ?? null, to ?? null],
      ),
    );

    return result.rows.map((row) => ({
      accountId: row.account_id,
      accountCode: row.account_code,
      accountName: row.account_name,
      debitTotal: row.debit_total,
      creditTotal: row.credit_total,
      balance: row.balance,
    }));
  }

  private parseOrThrow<T>(schema: { parse: (value: unknown) => T }, value: unknown): T {
    try {
      return schema.parse(value);
    } catch (error) {
      if (error instanceof ZodError) {
        throw new BadRequestException(error.issues.map((issue) => issue.message).join('; '));
      }
      throw error;
    }
  }

  private assertBalancedOrThrow(lines: ReadonlyArray<{ debit: string; credit: string }>): void {
    try {
      assertBalanced(lines);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'voucher is not balanced',
      );
    }
  }

  private toDbLines(
    lines: ReadonlyArray<{
      accountId: string;
      debit: string;
      credit: string;
      description?: string | undefined;
    }>,
  ): Array<Record<string, string>> {
    return lines.map((line) => ({
      account_id: line.accountId,
      debit: line.debit,
      credit: line.credit,
      ...(line.description === undefined ? {} : { description: line.description }),
    }));
  }

  private async withActor<T>(
    actor: ActorContext,
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    if (!actor.userId || !actor.email) {
      throw new Error('actor userId and email are required');
    }

    const client = await this.pool.connect();

    try {
      await client.query('begin');
      await client.query('set local role authenticated');
      const role = await client.query<{ current_user: string; session_user: string }>(
        'select current_user, session_user',
      );
      if (
        role.rows[0]?.current_user !== 'authenticated' ||
        role.rows[0]?.session_user !== 'authenticator'
      ) {
        throw new Error('posting engine must run as authenticator -> authenticated');
      }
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
      throwDatabaseHttpError(error);
      throw error;
    } finally {
      client.release();
    }
  }

  private toPostedVoucher(row: PostingRow | undefined): PostedVoucher {
    if (!row) {
      throw new Error('posting engine returned no voucher');
    }

    return {
      entryId: row.entry_id,
      voucherNumber: row.voucher_number,
      totalDebit: row.total_debit,
      totalCredit: row.total_credit,
    };
  }
}
