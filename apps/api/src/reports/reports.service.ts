import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type {
  BalanceSheetReport,
  CashFlowReport,
  ExpenseCategoryRow,
  FirmDashboardReport,
  OrganizationDashboard,
  PartyStatementRow,
  ProfitAndLossReport,
  LedgerStatementRow,
} from '@firmmanger/shared';
import type { Pool } from 'pg';
import type { ActorContext } from '../auth/actor.js';
import { withActor } from '../common/with-actor.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import type {
  BalanceSheetRowDb,
  CashBalanceRowDb,
  CashFlowRowDb,
  DashboardRowDb,
  FirmDashboardRowDb,
  LedgerStatementRowDb,
  OrganizationNameRowDb,
  PartyStatementRowDb,
  ProfitAndLossRowDb,
} from './reports.types.js';

interface DateRange {
  from: string;
  to: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultRange(from?: string, to?: string): DateRange {
  const end = to ?? today();
  const start = from ?? `${end.slice(0, 7)}-01`;

  if (start > end) {
    throw new BadRequestException('from must be on or before to');
  }

  return { from: start, to: end };
}

function money(value: Decimal): string {
  return value.toFixed(2);
}

@Injectable()
export class ReportsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async profitAndLoss(
    actor: ActorContext,
    organizationId: string,
    from?: string,
    to?: string,
    compareFrom?: string,
    compareTo?: string,
  ): Promise<ProfitAndLossReport> {
    const range = defaultRange(from, to);

    if ((compareFrom === undefined) !== (compareTo === undefined)) {
      throw new BadRequestException('compareFrom and compareTo must be supplied together');
    }

    if (compareFrom && compareTo && compareFrom > compareTo) {
      throw new BadRequestException('compareFrom must be on or before compareTo');
    }

    const rows = await withActor(this.pool, actor, (client) =>
      client.query<ProfitAndLossRowDb>(
        `select *
         from public.profit_and_loss($1, $2::date, $3::date, $4::date, $5::date)`,
        [organizationId, range.from, range.to, compareFrom ?? null, compareTo ?? null],
      ),
    );

    let income = new Decimal(0);
    let expenses = new Decimal(0);
    let compareIncome = new Decimal(0);
    let compareExpenses = new Decimal(0);

    const mapped = rows.rows.map((row) => {
      const current = new Decimal(row.current_amount);
      const compare = new Decimal(row.compare_amount);

      if (row.section === 'income') {
        income = income.plus(current);
        compareIncome = compareIncome.plus(compare);
      } else {
        expenses = expenses.plus(current);
        compareExpenses = compareExpenses.plus(compare);
      }

      return {
        section: row.section,
        accountId: row.account_id,
        code: row.code,
        name: row.name,
        type: row.type,
        currentAmount: row.current_amount,
        compareAmount: row.compare_amount,
      };
    });

    return {
      rows: mapped,
      incomeTotal: money(income),
      expenseTotal: money(expenses),
      netIncome: money(income.minus(expenses)),
      compareIncomeTotal: money(compareIncome),
      compareExpenseTotal: money(compareExpenses),
      compareNetIncome: money(compareIncome.minus(compareExpenses)),
    };
  }

  async balanceSheet(
    actor: ActorContext,
    organizationId: string,
    asOf?: string,
  ): Promise<BalanceSheetReport> {
    const date = asOf ?? today();
    const result = await withActor(this.pool, actor, (client) =>
      client.query<BalanceSheetRowDb>(`select * from public.balance_sheet($1, $2::date)`, [
        organizationId,
        date,
      ]),
    );

    let assets = new Decimal(0);
    let liabilities = new Decimal(0);
    let equity = new Decimal(0);

    const rows = result.rows.map((row) => {
      const amount = new Decimal(row.amount);

      if (row.section === 'asset') {
        assets = assets.plus(amount);
      } else if (row.section === 'liability') {
        liabilities = liabilities.plus(amount);
      } else {
        equity = equity.plus(amount);
      }

      return {
        section: row.section,
        accountId: row.account_id,
        code: row.code,
        name: row.name,
        type: row.type,
        amount: row.amount,
      };
    });

    return {
      rows,
      assetsTotal: money(assets),
      liabilitiesTotal: money(liabilities),
      equityTotal: money(equity),
      balanced: assets.eq(liabilities.plus(equity)),
    };
  }

  async cashFlow(
    actor: ActorContext,
    organizationId: string,
    from?: string,
    to?: string,
  ): Promise<CashFlowReport> {
    const range = defaultRange(from, to);

    return withActor(this.pool, actor, async (client) => {
      const rows = await client.query<CashFlowRowDb>(
        `select * from public.cash_flow($1, $2::date, $3::date)`,
        [organizationId, range.from, range.to],
      );
      const balances = await client.query<CashBalanceRowDb>(
        `select
           (select public.cash_balances($1, $2::date - 1))::text as opening,
           (select public.cash_balances($1, $3::date))::text as closing`,
        [organizationId, range.from, range.to],
      );

      const netByCategory = new Map<string, Decimal>();
      let netChange = new Decimal(0);

      const mapped = rows.rows.map((row) => {
        const net = new Decimal(row.net);
        netChange = netChange.plus(net);
        netByCategory.set(
          row.category,
          (netByCategory.get(row.category) ?? new Decimal(0)).plus(net),
        );

        return {
          category: row.category,
          inflow: row.inflow,
          outflow: row.outflow,
          net: row.net,
        };
      });

      const opening = new Decimal(balances.rows[0]?.opening ?? '0');
      const closing = new Decimal(balances.rows[0]?.closing ?? '0');

      return {
        rows: mapped,
        operatingNet: money(netByCategory.get('operating') ?? new Decimal(0)),
        investingNet: money(netByCategory.get('investing') ?? new Decimal(0)),
        financingNet: money(netByCategory.get('financing') ?? new Decimal(0)),
        openingCash: money(opening),
        closingCash: money(closing),
        netChange: money(netChange),
        reconciled: opening.plus(netChange).eq(closing),
      };
    });
  }

  async expenseCategories(
    actor: ActorContext,
    organizationId: string,
    from?: string,
    to?: string,
  ): Promise<ExpenseCategoryRow[]> {
    const report = await this.profitAndLoss(actor, organizationId, from, to);

    return report.rows
      .filter((row) => row.section === 'expense')
      .map((row) => ({
        accountId: row.accountId,
        code: row.code,
        name: row.name,
        amount: row.currentAmount,
      }));
  }

  async partyStatement(
    actor: ActorContext,
    organizationId: string,
    partyId: string,
    from?: string,
    to?: string,
  ): Promise<PartyStatementRow[]> {
    const range = defaultRange(from, to);
    const result = await withActor(this.pool, actor, (client) =>
      client.query<PartyStatementRowDb>(
        `select * from public.party_statement($1, $2, $3::date, $4::date)`,
        [organizationId, partyId, range.from, range.to],
      ),
    );

    return result.rows.map((row) => ({
      entryDate: row.entry_date,
      kind: row.kind,
      reference: row.reference,
      description: row.description,
      debit: row.debit,
      credit: row.credit,
      runningBalance: row.running_balance,
    }));
  }

  async ledgerStatement(
    actor: ActorContext,
    organizationId: string,
    accountId: string,
    from?: string,
    to?: string,
  ): Promise<LedgerStatementRow[]> {
    const range = defaultRange(from, to);
    const result = await withActor(this.pool, actor, (client) =>
      client.query<LedgerStatementRowDb>(
        `select * from public.ledger_statement($1, $2, $3::date, $4::date)`,
        [organizationId, accountId, range.from, range.to],
      ),
    );

    return result.rows.map((row) => ({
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

  async organizationDashboard(
    actor: ActorContext,
    organizationId: string,
    from?: string,
    to?: string,
  ): Promise<OrganizationDashboard> {
    const range = defaultRange(from, to);

    return withActor(this.pool, actor, async (client) => {
      const result = await client.query<DashboardRowDb & OrganizationNameRowDb>(
        `select d.*, o.name
         from public.org_dashboard($1, $2::date, $3::date) d
         join public.organizations o on o.id = $1`,
        [organizationId, range.from, range.to],
      );
      const row = result.rows[0];

      if (!row) {
        throw new BadRequestException('dashboard returned no row');
      }

      return {
        organizationId,
        organizationName: row.name,
        income: row.income,
        expenses: row.expenses,
        net: row.net,
        cash: row.cash,
        ar: row.ar,
        ap: row.ap,
        pendingReviews: row.pending_reviews,
        unpaidBills: row.unpaid_bills,
      };
    });
  }

  async firmDashboard(
    actor: ActorContext,
    from?: string,
    to?: string,
  ): Promise<FirmDashboardReport> {
    const range = defaultRange(from, to);
    const result = await withActor(this.pool, actor, (client) =>
      client.query<FirmDashboardRowDb>(`select * from public.firm_dashboard($1::date, $2::date)`, [
        range.from,
        range.to,
      ]),
    );

    return {
      rows: result.rows.map((row) => ({
        organizationId: row.organization_id,
        organizationName: row.organization_name,
        income: row.income,
        expenses: row.expenses,
        net: row.net,
        cash: row.cash,
        ar: row.ar,
        ap: row.ap,
        pendingReviews: row.pending_reviews,
        unpaidBills: row.unpaid_bills,
      })),
    };
  }
}
