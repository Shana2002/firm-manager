import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type { Pool } from 'pg';
import type {
  BankAccount,
  BankMatch,
  BankMatchCandidate,
  BankReconciliationReport,
  BankStatement,
  BankStatementDetail,
  BankStatementLine,
  BankStatementPreview,
  CreateBankLineEntryInput,
  ImportBankStatementInput,
  MatchBankLineInput,
  PreviewBankStatementInput,
  ReconcileBankStatementInput,
} from '@firmmanger/shared';
import type { ActorContext } from '../auth/actor.js';
import { withActor } from '../common/with-actor.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import { parseBankCsv, CsvParseError, bankSourceHash } from './csv.js';
import type {
  BankAccountRow,
  BankCandidateRow,
  BankMatchRow,
  BankStatementLineRow,
  BankStatementRow,
  CountRow,
  ImportStatementRow,
} from './banking.types.js';

function toBankAccount(row: BankAccountRow): BankAccount {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    kind: 'bank',
    ledgerAccountId: row.ledger_account_id,
    ledgerCode: row.ledger_code,
    ledgerName: row.ledger_name,
    isActive: row.is_active,
  };
}

function toStatement(row: BankStatementRow): BankStatement {
  return {
    id: row.id,
    organizationId: row.organization_id,
    paymentAccountId: row.payment_account_id,
    ledgerAccountId: row.ledger_account_id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    openingBalance: row.opening_balance,
    closingBalance: row.closing_balance,
    filename: row.filename,
    lineCount: row.line_count,
    skippedCount: row.skipped_count,
    status: row.status,
    bookOpeningBalance: row.book_opening_balance,
    bookClosingBalance: row.book_closing_balance,
    clearedBalance: row.cleared_balance,
    difference: row.difference,
    differenceAcknowledged: row.difference_acknowledged,
    reconciliationNote: row.reconciliation_note,
    importedAt: row.imported_at,
    reconciledAt: row.reconciled_at,
  };
}

function toLine(row: BankStatementLineRow): BankStatementLine {
  return {
    id: row.id,
    statementId: row.statement_id,
    lineNo: row.line_no,
    transactionDate: row.transaction_date,
    description: row.description,
    reference: row.reference,
    amount: row.amount,
    balance: row.balance,
    status: row.status,
    ignoredReason: row.ignored_reason,
  };
}

function toMatch(row: BankMatchRow): BankMatch {
  return {
    id: row.id,
    statementLineId: row.statement_line_id,
    journalLineId: row.journal_line_id,
    amount: row.amount,
    source: row.source,
    createdAt: row.created_at,
  };
}

const statementColumns = `id, organization_id, payment_account_id, ledger_account_id,
  period_start::text as period_start, period_end::text as period_end,
  opening_balance::text as opening_balance, closing_balance::text as closing_balance,
  filename, line_count, skipped_count, status,
  book_opening_balance::text as book_opening_balance,
  book_closing_balance::text as book_closing_balance,
  cleared_balance::text as cleared_balance, difference::text as difference,
  difference_acknowledged, reconciliation_note,
  imported_at::text as imported_at, reconciled_at::text as reconciled_at`;

@Injectable()
export class BankingService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async listBankAccounts(actor: ActorContext, organizationId: string): Promise<BankAccount[]> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<BankAccountRow>(
        `select pa.id, pa.organization_id, pa.name, pa.kind,
                pa.ledger_account_id, a.code as ledger_code, a.name as ledger_name,
                pa.is_active
         from public.payment_accounts pa
         join public.accounts a
           on a.id = pa.ledger_account_id and a.organization_id = pa.organization_id
         where pa.organization_id = $1
           and pa.kind = 'bank'
           and pa.is_active
         order by pa.name`,
        [organizationId],
      ),
    );

    return result.rows.map(toBankAccount);
  }

  async createBankAccount(
    actor: ActorContext,
    organizationId: string,
    input: { name: string; code: string },
  ): Promise<{ id: string }> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<{ id: string }>(`select public.create_bank_account($1, $2, $3) as id`, [
        organizationId,
        input.name,
        input.code,
      ]),
    );

    return { id: result.rows[0]!.id };
  }

  async preview(
    actor: ActorContext,
    organizationId: string,
    input: PreviewBankStatementInput,
  ): Promise<BankStatementPreview> {
    let parsed;

    try {
      parsed = parseBankCsv(input.csvText, input.mapping);
    } catch (error) {
      if (error instanceof CsvParseError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    let duplicateHints = 0;

    if (input.paymentAccountId && parsed.rows.length > 0) {
      const fingerprints = [...new Set(parsed.rows.map((row) => row.fingerprint))];
      const result = await withActor(this.pool, actor, (client) =>
        client.query<CountRow>(
          `select count(*)::text as count
           from public.bank_statement_lines
           where organization_id = $1
             and payment_account_id = $2
             and fingerprint = any($3::text[])`,
          [organizationId, input.paymentAccountId, fingerprints],
        ),
      );
      duplicateHints = Number(result.rows[0]?.count ?? 0);
    }

    return {
      headers: parsed.headers,
      detectedMapping: parsed.detectedMapping,
      rows: parsed.rows.slice(0, 100).map((row) => ({
        lineNo: row.lineNo,
        date: row.date,
        description: row.description,
        reference: row.reference,
        amount: row.amount,
        balance: row.balance,
      })),
      errors: parsed.errors,
      totals: parsed.totals,
      suggestedOpening: parsed.suggestedOpening,
      suggestedClosing: parsed.suggestedClosing,
      suggestedPeriodStart: parsed.suggestedPeriodStart,
      suggestedPeriodEnd: parsed.suggestedPeriodEnd,
      duplicateHints,
    };
  }

  async importStatement(
    actor: ActorContext,
    organizationId: string,
    input: ImportBankStatementInput,
  ): Promise<{
    statementId: string;
    insertedCount: number;
    skippedCount: number;
    duplicateHints: number;
  }> {
    let parsed;

    try {
      parsed = parseBankCsv(input.csvText, input.mapping);
    } catch (error) {
      if (error instanceof CsvParseError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    if (parsed.errors.length > 0) {
      const first = parsed.errors[0]!;
      throw new BadRequestException(`CSV row ${first.row ?? '?'}: ${first.message}`);
    }

    if (parsed.rows.length === 0) {
      throw new BadRequestException('statement has no data rows');
    }

    const lines = parsed.rows.map((row) => ({
      lineNo: row.lineNo,
      date: row.date,
      description: row.description,
      reference: row.reference,
      amount: row.amount,
      balance: row.balance,
      fingerprint: row.fingerprint,
    }));

    const result = await withActor(this.pool, actor, (client) =>
      client.query<ImportStatementRow>(
        `select statement_id, inserted_count, skipped_count, duplicate_hints
         from public.import_bank_statement(
           $1, $2, $3::date, $4::date, $5::numeric, $6::numeric,
           $7, $8, $9::jsonb, $10::jsonb
         )`,
        [
          organizationId,
          input.paymentAccountId,
          input.periodStart,
          input.periodEnd,
          input.openingBalance,
          input.closingBalance,
          input.filename,
          bankSourceHash(input.csvText),
          JSON.stringify(input.mapping),
          JSON.stringify(lines),
        ],
      ),
    );
    const row = result.rows[0];

    if (!row) {
      throw new BadRequestException('could not import statement');
    }

    return {
      statementId: row.statement_id,
      insertedCount: row.inserted_count,
      skippedCount: row.skipped_count,
      duplicateHints: row.duplicate_hints,
    };
  }

  async listStatements(
    actor: ActorContext,
    organizationId: string,
    paymentAccountId?: string,
  ): Promise<BankStatement[]> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<BankStatementRow>(
        `select ${statementColumns}
         from public.bank_statements
         where organization_id = $1
           and ($2::uuid is null or payment_account_id = $2)
         order by period_end desc, created_at desc
         limit 100`,
        [organizationId, paymentAccountId ?? null],
      ),
    );

    return result.rows.map(toStatement);
  }

  async getStatement(
    actor: ActorContext,
    organizationId: string,
    statementId: string,
  ): Promise<BankStatementDetail> {
    return withActor(this.pool, actor, async (client) => {
      const header = await client.query<BankStatementRow>(
        `select ${statementColumns}
         from public.bank_statements
         where id = $1 and organization_id = $2`,
        [statementId, organizationId],
      );
      const row = header.rows[0];

      if (!row) {
        throw new NotFoundException('Bank statement not found');
      }

      const lines = await client.query<BankStatementLineRow>(
        `select id, statement_id, line_no, transaction_date::text as transaction_date,
                description, reference, amount::text as amount, balance::text as balance,
                status, ignored_reason
         from public.bank_statement_lines
         where statement_id = $1
         order by line_no`,
        [statementId],
      );

      const matches = await client.query<BankMatchRow>(
        `select m.id, m.statement_line_id, m.journal_line_id, m.amount::text as amount,
                m.source, m.created_at::text as created_at
         from public.bank_matches m
         join public.bank_statement_lines l on l.id = m.statement_line_id
         where l.statement_id = $1
         order by m.created_at`,
        [statementId],
      );

      return {
        ...toStatement(row),
        lines: lines.rows.map(toLine),
        matches: matches.rows.map(toMatch),
      };
    });
  }

  async discardStatement(actor: ActorContext, statementId: string): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.discard_bank_statement($1)`, [statementId]),
    );
  }

  async autoMatch(actor: ActorContext, statementId: string) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<{ matched_count: number; ambiguous_count: number }>(
        `select matched_count, ambiguous_count
         from public.auto_match_bank_statement($1)`,
        [statementId],
      ),
    );

    return {
      matchedCount: result.rows[0]?.matched_count ?? 0,
      ambiguousCount: result.rows[0]?.ambiguous_count ?? 0,
    };
  }

  async candidates(actor: ActorContext, lineId: string): Promise<BankMatchCandidate[]> {
    const line = await withActor(this.pool, actor, (client) =>
      client.query<{
        id: string;
        organization_id: string;
        ledger_account_id: string;
        amount: string;
        transaction_date: string;
        status: string;
      }>(
        `select l.id, s.organization_id, s.ledger_account_id,
                l.amount::text as amount, l.transaction_date::text as transaction_date,
                l.status
         from public.bank_statement_lines l
         join public.bank_statements s on s.id = l.statement_id
         where l.id = $1`,
        [lineId],
      ),
    );
    const row = line.rows[0];

    if (!row) {
      throw new NotFoundException('Statement line not found');
    }

    if (row.status === 'ignored' || row.status === 'matched') {
      return [];
    }

    const direction = new Decimal(row.amount).gt(0) ? 'in' : 'out';
    const candidates = await withActor(this.pool, actor, (client) =>
      client.query<BankCandidateRow>(
        `select jl.id as journal_line_id,
                je.id as entry_id,
                je.entry_date::text as entry_date,
                je.voucher_type,
                je.voucher_number::text as voucher_number,
                coalesce(jl.description, je.description) as description,
                je.reference,
                (
                  case when $3 = 'in' then jl.debit else jl.credit end
                  - coalesce(m.matched, 0)
                )::text as remaining_amount
         from public.journal_lines jl
         join public.journal_entries je
           on je.id = jl.entry_id and je.organization_id = jl.organization_id
         left join (
           select journal_line_id, sum(amount) as matched
           from public.bank_matches
           where organization_id = $1
           group by journal_line_id
         ) m on m.journal_line_id = jl.id
         where jl.organization_id = $1
           and jl.account_id = $2
           and je.reversal_of_entry_id is null
           and not exists (
             select 1 from public.journal_entries r
             where r.reversal_of_entry_id = je.id
           )
           and je.entry_date between $4::date - 30 and $4::date + 30
           and (
             case when $3 = 'in' then jl.debit else jl.credit end
             - coalesce(m.matched, 0)
           ) > 0
         order by abs(je.entry_date - $4::date), je.entry_date desc
         limit 100`,
        [row.organization_id, row.ledger_account_id, direction, row.transaction_date],
      ),
    );

    return candidates.rows.map((candidate) => ({
      journalLineId: candidate.journal_line_id,
      entryId: candidate.entry_id,
      entryDate: candidate.entry_date,
      voucherType: candidate.voucher_type,
      voucherNumber: candidate.voucher_number,
      description: candidate.description,
      reference: candidate.reference,
      amount: candidate.remaining_amount,
      remainingAmount: candidate.remaining_amount,
    }));
  }

  async matchLine(actor: ActorContext, lineId: string, input: MatchBankLineInput): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.match_bank_statement_line($1, $2, $3::numeric)`, [
        lineId,
        input.journalLineId,
        input.amount,
      ]),
    );
  }

  async unmatch(actor: ActorContext, matchId: string): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.unmatch_bank_statement_match($1)`, [matchId]),
    );
  }

  async ignoreLine(
    actor: ActorContext,
    lineId: string,
    input: { ignored: boolean; reason?: string | null | undefined },
  ): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.set_bank_statement_line_ignored($1, $2, $3)`, [
        lineId,
        input.ignored,
        input.reason ?? null,
      ]),
    );
  }

  async createLineEntry(
    actor: ActorContext,
    lineId: string,
    input: CreateBankLineEntryInput,
  ): Promise<{ journalEntryId: string }> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<{ id: string }>(
        `select public.create_bank_statement_line_entry($1, $2::jsonb) as id`,
        [lineId, JSON.stringify(input.counterLines)],
      ),
    );

    return { journalEntryId: result.rows[0]!.id };
  }

  async reconcile(
    actor: ActorContext,
    statementId: string,
    input: ReconcileBankStatementInput,
  ): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.reconcile_bank_statement($1, $2, $3)`, [
        statementId,
        input.note ?? null,
        input.acknowledgeDifference ?? false,
      ]),
    );
  }

  async report(
    actor: ActorContext,
    organizationId: string,
    statementId: string,
  ): Promise<BankReconciliationReport> {
    const detail = await this.getStatement(actor, organizationId, statementId);
    const { lines: detailLines, matches: detailMatches, ...statement } = detail;
    const matchesByLine = new Map<string, BankMatch[]>();

    for (const match of detailMatches) {
      const list = matchesByLine.get(match.statementLineId) ?? [];
      list.push(match);
      matchesByLine.set(match.statementLineId, list);
    }

    const balances = await withActor(this.pool, actor, async (client) => {
      const opening = await client.query<{ balance: string }>(
        `select public.bank_book_balance($1, $2, $3::date - 1)::text as balance`,
        [organizationId, detail.paymentAccountId, detail.periodStart],
      );
      const closing = await client.query<{ balance: string }>(
        `select public.bank_book_balance($1, $2, $3::date)::text as balance`,
        [organizationId, detail.paymentAccountId, detail.periodEnd],
      );
      const unmatched = await client.query<CountRow>(
        `select count(*)::text as count,
                coalesce(sum(case when jl.debit > 0 then jl.debit else jl.credit end), 0)::numeric(14, 2)::text as amount
         from public.journal_lines jl
         join public.journal_entries je
           on je.id = jl.entry_id and je.organization_id = jl.organization_id
         where jl.organization_id = $1
           and jl.account_id = $2
           and je.entry_date <= $3::date
           and not exists (
             select 1 from public.bank_matches m where m.journal_line_id = jl.id
           )`,
        [organizationId, detail.ledgerAccountId, detail.periodEnd],
      );

      return {
        opening: opening.rows[0]?.balance ?? '0.00',
        closing: closing.rows[0]?.balance ?? '0.00',
        unmatchedCount: Number(unmatched.rows[0]?.count ?? 0),
        unmatchedAmount: unmatched.rows[0]?.amount ?? '0.00',
      };
    });

    const cleared = detail.matches.reduce(
      (sum, match) => sum.plus(match.amount),
      new Decimal(detail.openingBalance),
    );
    const difference = new Decimal(detail.closingBalance).minus(balances.closing);

    return {
      statement,
      counts: {
        matched: detailLines.filter((line) => line.status === 'matched').length,
        ignored: detailLines.filter((line) => line.status === 'ignored').length,
        unmatched: detailLines.filter((line) => line.status === 'unmatched').length,
        partiallyMatched: detailLines.filter((line) => line.status === 'partially_matched').length,
      },
      liveBookOpeningBalance: balances.opening,
      liveBookClosingBalance: balances.closing,
      clearedBalance: cleared.toFixed(2),
      difference: difference.toFixed(2),
      unmatchedBook: {
        count: balances.unmatchedCount,
        amount: balances.unmatchedAmount,
      },
      lines: detailLines.map((line) => ({
        ...line,
        matches: matchesByLine.get(line.id) ?? [],
      })),
    };
  }
}
