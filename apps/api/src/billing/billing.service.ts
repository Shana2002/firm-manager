import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type {
  CreateDocumentInput,
  PartyInput,
  RecordPartyPaymentInput,
  TaxCodeInput,
  UpdateDocumentInput,
} from '@firmmanger/shared';
import type { Pool, QueryResultRow } from 'pg';
import type { ActorContext } from '../auth/actor.js';
import { withActor } from '../common/with-actor.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import type {
  AgeingRowDb,
  AllocationRow,
  CreditApplicationRow,
  DocumentLineRow,
  DocumentPaymentRow,
  DocumentRow,
  PartyPaymentRow,
  PartyRow,
  TaxCodeRow,
} from './billing.types.js';
import {
  toAgeingRow,
  toAllocation,
  toDocumentDetail,
  toDocumentSummary,
  toParty,
  toPartyPayment,
  toTaxCode,
} from './billing.types.js';

interface IdRow extends QueryResultRow {
  id: string;
}

interface ControlRow extends QueryResultRow {
  control_balance: string;
}

const documentColumns = `
  d.id,
  d.organization_id,
  d.doc_type,
  d.party_id,
  d.status,
  d.number::text as number,
  d.fiscal_year_id,
  d.issue_date::text as issue_date,
  d.due_date::text as due_date,
  d.subtotal::text as subtotal,
  d.tax_total::text as tax_total,
  d.total::text as total,
  d.amount_paid::text as amount_paid,
  d.amount_credited::text as amount_credited,
  d.amount_applied::text as amount_applied,
  (case
     when d.doc_type in ('sales_credit_note', 'purchase_debit_note')
       then d.total - d.amount_applied
     else d.total - d.amount_paid - d.amount_credited
   end)::text as outstanding_amount,
  d.journal_entry_id,
  d.notes,
  d.issued_at::text as issued_at,
  d.voided_at::text as voided_at,
  d.created_at::text as created_at`;

function linesJson(input: CreateDocumentInput['lines']): string {
  return JSON.stringify(
    input.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unit_price: line.unitPrice,
      account_id: line.accountId,
      tax_code_id: line.taxCodeId ?? null,
    })),
  );
}

@Injectable()
export class BillingService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async listParties(actor: ActorContext, organizationId: string) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<PartyRow>(
        `select id, organization_id, kind, name, email, phone, tax_id,
                billing_address, is_active, created_at::text as created_at
         from public.parties
         where organization_id = $1
         order by kind, name`,
        [organizationId],
      ),
    );

    return result.rows.map(toParty);
  }

  async getParty(actor: ActorContext, partyId: string) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<PartyRow>(
        `select id, organization_id, kind, name, email, phone, tax_id,
                billing_address, is_active, created_at::text as created_at
         from public.parties
         where id = $1`,
        [partyId],
      ),
    );
    const row = result.rows[0];

    if (!row) {
      throw new NotFoundException('Party not found');
    }

    return toParty(row);
  }

  async createParty(actor: ActorContext, organizationId: string, input: PartyInput) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(`select public.create_party($1, $2, $3, $4, $5, $6, $7) as id`, [
        organizationId,
        input.kind,
        input.name,
        input.email ?? null,
        input.phone ?? null,
        input.taxId ?? null,
        input.billingAddress ?? null,
      ]),
    );

    return this.requireId(result.rows[0], 'party creation');
  }

  async updateParty(actor: ActorContext, partyId: string, input: PartyInput): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.update_party($1, $2, $3, $4, $5, $6, $7, $8)`, [
        partyId,
        input.kind,
        input.name,
        input.email ?? null,
        input.phone ?? null,
        input.taxId ?? null,
        input.billingAddress ?? null,
        input.isActive ?? true,
      ]),
    );
  }

  async archiveParty(actor: ActorContext, partyId: string): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.archive_party($1)`, [partyId]),
    );
  }

  async listTaxCodes(actor: ActorContext, organizationId: string) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<TaxCodeRow>(
        `select id, organization_id, code, name, kind, rate::text as rate,
                account_id, is_active, created_at::text as created_at
         from public.tax_codes
         where organization_id = $1
         order by kind, code`,
        [organizationId],
      ),
    );

    return result.rows.map(toTaxCode);
  }

  async createTaxCode(actor: ActorContext, organizationId: string, input: TaxCodeInput) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(`select public.create_tax_code($1, $2, $3, $4, $5::numeric, $6) as id`, [
        organizationId,
        input.code,
        input.name,
        input.kind,
        input.rate,
        input.accountId,
      ]),
    );

    return this.requireId(result.rows[0], 'tax code creation');
  }

  async updateTaxCode(actor: ActorContext, taxCodeId: string, input: TaxCodeInput): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.update_tax_code($1, $2, $3, $4::numeric, $5, $6)`, [
        taxCodeId,
        input.code,
        input.name,
        input.rate,
        input.accountId,
        input.isActive ?? true,
      ]),
    );
  }

  async archiveTaxCode(actor: ActorContext, taxCodeId: string): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.archive_tax_code($1)`, [taxCodeId]),
    );
  }

  async listDocuments(
    actor: ActorContext,
    organizationId: string,
    filters: {
      docType?: string | undefined;
      status?: string | undefined;
      partyId?: string | undefined;
      openOnly?: string | undefined;
    },
  ) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<DocumentRow>(
        `select ${documentColumns}, p.name as party_name
         from public.documents d
         join public.parties p on p.id = d.party_id
         where d.organization_id = $1
           and ($2::text is null or d.doc_type = $2)
           and (
             $3::text is null
             or ($3 = 'open' and d.status in ('issued', 'partially_paid')
               and d.total - d.amount_paid - d.amount_credited > 0)
             or d.status = $3
           )
           and ($4::uuid is null or d.party_id = $4)
           and (
             $5::boolean is not true
             or (d.status in ('issued', 'partially_paid')
               and d.total - d.amount_paid - d.amount_credited > 0)
           )
         order by d.issue_date desc, d.created_at desc
         limit 200`,
        [
          organizationId,
          filters.docType ?? null,
          filters.status ?? null,
          filters.partyId ?? null,
          filters.openOnly === 'true',
        ],
      ),
    );

    return result.rows.map(toDocumentSummary);
  }

  async getDocument(actor: ActorContext, documentId: string) {
    return withActor(this.pool, actor, async (client) => {
      const document = await client.query<DocumentRow>(
        `select ${documentColumns}, p.name as party_name
         from public.documents d
         join public.parties p on p.id = d.party_id
         where d.id = $1`,
        [documentId],
      );
      const row = document.rows[0];

      if (!row) {
        throw new NotFoundException('Document not found');
      }

      const lines = await client.query<DocumentLineRow>(
        `select id, line_no, description, quantity::text as quantity,
                unit_price::text as unit_price, net_amount::text as net_amount,
                tax_code_id, tax_rate::text as tax_rate, tax_amount::text as tax_amount,
                account_id, total::text as total
         from public.document_lines
         where document_id = $1
         order by line_no`,
        [documentId],
      );
      const payments = await client.query<DocumentPaymentRow>(
        `select pp.id as payment_id, pa.amount::text as amount,
                pp.paid_on::text as paid_on, pp.method, pp.direction,
                pp.payment_account_id, pp.client_request_id,
                pa.created_at::text as created_at
         from public.payment_allocations pa
         join public.party_payments pp on pp.id = pa.payment_id
         where pa.document_id = $1
         order by pa.created_at`,
        [documentId],
      );
      const credits = await client.query<CreditApplicationRow>(
        `select id, source_document_id, target_document_id, amount::text as amount,
                created_at::text as created_at
         from public.credit_applications
         where source_document_id = $1 or target_document_id = $1
         order by created_at`,
        [documentId],
      );

      return toDocumentDetail(
        row,
        lines.rows.map((line) => ({
          id: line.id,
          lineNo: line.line_no,
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unit_price,
          netAmount: line.net_amount,
          taxCodeId: line.tax_code_id,
          taxRate: line.tax_rate,
          taxAmount: line.tax_amount,
          accountId: line.account_id,
          total: line.total,
        })),
        payments.rows.map((payment) => ({
          paymentId: payment.payment_id,
          amount: payment.amount,
          paidOn: payment.paid_on,
          method: payment.method,
          direction: payment.direction,
          paymentAccountId: payment.payment_account_id,
          clientRequestId: payment.client_request_id,
          createdAt: payment.created_at,
        })),
        credits.rows.map((credit) => ({
          id: credit.id,
          sourceDocumentId: credit.source_document_id,
          targetDocumentId: credit.target_document_id,
          amount: credit.amount,
          createdAt: credit.created_at,
        })),
      );
    });
  }

  async createDocument(
    actor: ActorContext,
    organizationId: string,
    input: CreateDocumentInput,
  ): Promise<string> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(
        `select public.create_document($1, $2, $3, $4::date, $5::date, $6, $7::jsonb) as id`,
        [
          organizationId,
          input.docType,
          input.partyId,
          input.issueDate,
          input.dueDate ?? null,
          input.notes ?? null,
          linesJson(input.lines),
        ],
      ),
    );

    return this.requireId(result.rows[0], 'document creation');
  }

  async updateDocument(
    actor: ActorContext,
    documentId: string,
    input: UpdateDocumentInput,
  ): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.update_document($1, $2, $3::date, $4::date, $5, $6::jsonb)`, [
        documentId,
        input.partyId,
        input.issueDate,
        input.dueDate ?? null,
        input.notes ?? null,
        linesJson(input.lines),
      ]),
    );
  }

  async issueDocument(actor: ActorContext, documentId: string): Promise<string> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(`select public.issue_document($1) as id`, [documentId]),
    );

    return this.requireId(result.rows[0], 'document issue');
  }

  async voidDocument(actor: ActorContext, documentId: string): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.void_document($1)`, [documentId]),
    );
  }

  async applyCredit(
    actor: ActorContext,
    sourceDocumentId: string,
    targetDocumentId: string,
    amount: string,
  ): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.apply_credit($1, $2, $3::numeric)`, [
        sourceDocumentId,
        targetDocumentId,
        amount,
      ]),
    );
  }

  async listPartyPayments(actor: ActorContext, organizationId: string) {
    const result = await withActor(this.pool, actor, async (client) => {
      const payments = await client.query<PartyPaymentRow>(
        `select id, organization_id, party_id, direction, amount::text as amount,
                unallocated_amount::text as unallocated_amount, paid_on::text as paid_on,
                method, payment_account_id, journal_entry_id, client_request_id,
                created_at::text as created_at
         from public.party_payments
         where organization_id = $1
         order by paid_on desc, created_at desc
         limit 100`,
        [organizationId],
      );
      const allocations = await client.query<AllocationRow>(
        `select payment_id, document_id, amount::text as amount
         from public.payment_allocations
         where organization_id = $1
         order by created_at`,
        [organizationId],
      );

      return { payments: payments.rows, allocations: allocations.rows };
    });

    const byPayment = new Map<string, ReturnType<typeof toAllocation>[]>();

    for (const allocation of result.allocations) {
      const list = byPayment.get(allocation.payment_id) ?? [];
      list.push(toAllocation(allocation));
      byPayment.set(allocation.payment_id, list);
    }

    return result.payments.map((payment) =>
      toPartyPayment(payment, byPayment.get(payment.id) ?? []),
    );
  }

  async recordPartyPayment(
    actor: ActorContext,
    organizationId: string,
    input: RecordPartyPaymentInput,
  ): Promise<string> {
    const allocations = JSON.stringify(
      input.allocations.map((allocation) => ({
        document_id: allocation.documentId,
        amount: allocation.amount,
      })),
    );

    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(
        `select public.record_party_payment(
           $1, $2, $3, $4::numeric, $5::date, $6, $7, $8::jsonb, $9
         ) as id`,
        [
          organizationId,
          input.partyId,
          input.direction,
          input.amount,
          input.paidOn,
          input.method,
          input.paymentAccountId,
          allocations,
          input.clientRequestId,
        ],
      ),
    );

    return this.requireId(result.rows[0], 'payment creation');
  }

  async allocatePayment(
    actor: ActorContext,
    paymentId: string,
    allocations: Array<{ documentId: string; amount: string }>,
  ): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.allocate_party_payment($1, $2::jsonb)`, [
        paymentId,
        JSON.stringify(
          allocations.map((allocation) => ({
            document_id: allocation.documentId,
            amount: allocation.amount,
          })),
        ),
      ]),
    );
  }

  async ageing(actor: ActorContext, organizationId: string, kind: 'receivables' | 'payables') {
    return withActor(this.pool, actor, async (client) => {
      const rows = await client.query<AgeingRowDb>(
        kind === 'receivables'
          ? `select * from public.aged_receivables($1)`
          : `select * from public.aged_payables($1)`,
        [organizationId],
      );
      const control = await client.query<ControlRow>(
        `select public.billing_control_balance($1, $2)::text as control_balance`,
        [organizationId, kind === 'receivables' ? 'receivable' : 'payable'],
      );

      const mapped = rows.rows.map(toAgeingRow);
      const subledger = mapped.reduce(
        (sum, row) => sum.plus(new Decimal(row.total)),
        new Decimal(0),
      );
      const rawControl = new Decimal(control.rows[0]?.control_balance ?? '0');
      const controlBalance = kind === 'payables' ? rawControl.negated() : rawControl;

      return {
        rows: mapped,
        subledgerTotal: subledger.toFixed(2),
        controlBalance: controlBalance.toFixed(2),
        unreconciled: controlBalance.minus(subledger).toFixed(2),
      };
    });
  }

  private requireId(row: IdRow | undefined, operation: string): string {
    if (!row) {
      throw new Error(`${operation} returned no id`);
    }

    return row.id;
  }
}
