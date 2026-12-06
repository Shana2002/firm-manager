import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type {
  CreatePublicInvoiceInput,
  DocumentStatus,
  PublicInvoiceDetail,
  PublicInvoiceList,
  PublicInvoiceSummary,
} from '@firmmanger/shared';
import type { ActorContext } from '../auth/actor.js';
import { withActor } from '../common/with-actor.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import { ApiValidationException } from './api-errors.js';

interface PublicInvoiceRow extends QueryResultRow {
  id: string;
  organization_id: string;
  number: string | null;
  status: DocumentStatus;
  party_id: string;
  party_name: string;
  issue_date: string;
  due_date: string | null;
  subtotal: string;
  tax_total: string;
  total: string;
  amount_paid: string;
  amount_credited: string;
  outstanding_amount: string;
  created_at: string;
}

interface PublicInvoiceLineRow extends QueryResultRow {
  id: string;
  line_no: number;
  description: string;
  quantity: string;
  unit_price: string;
  net_amount: string;
  tax_code_id: string | null;
  tax_rate: string;
  tax_amount: string;
  account_id: string;
  total: string;
}

interface IdRow extends QueryResultRow {
  id: string;
}

interface ClaimRow extends QueryResultRow {
  state: 'new' | 'replay';
  claim_id: string;
  resource_id: string | null;
  response_status: number | null;
  response_body: PublicInvoiceDetail | null;
}

interface Cursor {
  createdAt: string;
  id: string;
}

const invoiceColumns = `d.id,
  d.organization_id,
  d.number::text as number,
  d.status,
  d.party_id,
  p.name as party_name,
  d.issue_date::text as issue_date,
  d.due_date::text as due_date,
  d.subtotal::text as subtotal,
  d.tax_total::text as tax_total,
  d.total::text as total,
  d.amount_paid::text as amount_paid,
  d.amount_credited::text as amount_credited,
  (d.total - d.amount_paid - d.amount_credited)::text as outstanding_amount,
  d.created_at::text as created_at`;

function toSummary(row: PublicInvoiceRow): PublicInvoiceSummary {
  return {
    id: row.id,
    organizationId: row.organization_id,
    number: row.number,
    status: row.status,
    partyId: row.party_id,
    partyName: row.party_name,
    issueDate: row.issue_date,
    dueDate: row.due_date,
    subtotal: row.subtotal,
    taxTotal: row.tax_total,
    total: row.total,
    amountPaid: row.amount_paid,
    amountCredited: row.amount_credited,
    outstandingAmount: row.outstanding_amount,
    createdAt: row.created_at,
  };
}

function encodeCursor(row: PublicInvoiceRow): string {
  return Buffer.from(JSON.stringify({ createdAt: row.created_at, id: row.id }), 'utf8').toString(
    'base64url',
  );
}

function decodeCursor(value: string): Cursor {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;

    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as Cursor).createdAt === 'string' &&
      typeof (parsed as Cursor).id === 'string' &&
      (parsed as Cursor).createdAt.length > 0 &&
      (parsed as Cursor).id.length > 0
    ) {
      return parsed as Cursor;
    }
  } catch {
    // Fall through to the validation error.
  }

  throw new ApiValidationException([{ field: 'cursor', message: 'invalid cursor' }]);
}

function linesJson(input: CreatePublicInvoiceInput['lines']): string {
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
export class PublicInvoicesService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async listInvoices(
    actor: ActorContext,
    organizationId: string,
    query: {
      limit?: number | undefined;
      cursor?: string | undefined;
      status?: DocumentStatus | undefined;
      partyId?: string | undefined;
    },
  ): Promise<PublicInvoiceList> {
    const limit = query.limit ?? 50;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    const result = await withActor(this.pool, actor, (client) =>
      client.query<PublicInvoiceRow>(
        `select ${invoiceColumns}
         from public.documents d
         join public.parties p
           on p.id = d.party_id and p.organization_id = d.organization_id
         where d.organization_id = $1
           and d.doc_type = 'sales_invoice'
           and d.status <> 'draft'
           and ($2::text is null or d.status = $2)
           and ($3::uuid is null or d.party_id = $3)
           and (
             $4::timestamptz is null
             or (d.created_at, d.id) < ($4::timestamptz, $5::uuid)
           )
         order by d.created_at desc, d.id desc
         limit $6`,
        [
          organizationId,
          query.status ?? null,
          query.partyId ?? null,
          cursor?.createdAt ?? null,
          cursor?.id ?? null,
          limit + 1,
        ],
      ),
    );

    const hasMore = result.rows.length > limit;
    const rows = hasMore ? result.rows.slice(0, limit) : result.rows;

    return {
      data: rows.map(toSummary),
      nextCursor: hasMore && rows.length > 0 ? encodeCursor(rows[rows.length - 1]!) : null,
      hasMore,
    };
  }

  async getInvoice(
    actor: ActorContext,
    organizationId: string,
    invoiceId: string,
  ): Promise<PublicInvoiceDetail> {
    return withActor(this.pool, actor, (client) =>
      this.getInvoiceWithClient(client, organizationId, invoiceId),
    );
  }

  async createInvoice(
    actor: ActorContext,
    organizationId: string,
    apiKeyId: string,
    idempotencyKey: string,
    input: CreatePublicInvoiceInput,
  ): Promise<PublicInvoiceDetail> {
    const requestHash = createHash('sha256').update(JSON.stringify(input), 'utf8').digest('hex');

    return withActor(this.pool, actor, async (client) => {
      const claim = await client.query<ClaimRow>(
        `select state, claim_id, resource_id, response_status, response_body
         from public.claim_api_idempotency($1, $2, $3, $4)`,
        [apiKeyId, organizationId, idempotencyKey, requestHash],
      );
      const claimRow = claim.rows[0];

      if (!claimRow) {
        throw new ConflictException('Could not claim idempotency key');
      }

      if (claimRow.state === 'replay') {
        if (!claimRow.response_body) {
          throw new ConflictException('Idempotent request is still in progress');
        }

        return claimRow.response_body;
      }

      const created = await client.query<IdRow>(
        `select public.create_document(
           $1, 'sales_invoice', $2, $3::date, $4::date, $5, $6::jsonb
         ) as id`,
        [
          organizationId,
          input.partyId,
          input.issueDate,
          input.dueDate,
          input.notes ?? null,
          linesJson(input.lines),
        ],
      );
      const documentId = created.rows[0]?.id;

      if (!documentId) {
        throw new ConflictException('Could not create invoice');
      }

      await client.query(`select public.issue_document($1)`, [documentId]);

      const detail = await this.getInvoiceWithClient(client, organizationId, documentId);

      await client.query(`select public.complete_api_idempotency($1, $2, $3, $4::jsonb)`, [
        claimRow.claim_id,
        documentId,
        201,
        JSON.stringify(detail),
      ]);

      return detail;
    });
  }

  private async getInvoiceWithClient(
    client: PoolClient,
    organizationId: string,
    invoiceId: string,
  ): Promise<PublicInvoiceDetail> {
    const document = await client.query<PublicInvoiceRow>(
      `select ${invoiceColumns}
       from public.documents d
       join public.parties p
         on p.id = d.party_id and p.organization_id = d.organization_id
       where d.id = $1
         and d.organization_id = $2
         and d.doc_type = 'sales_invoice'`,
      [invoiceId, organizationId],
    );
    const row = document.rows[0];

    if (!row) {
      throw new NotFoundException('Invoice not found');
    }

    const lines = await client.query<PublicInvoiceLineRow>(
      `select id, line_no, description, quantity::text as quantity,
              unit_price::text as unit_price, net_amount::text as net_amount,
              tax_code_id, tax_rate::text as tax_rate, tax_amount::text as tax_amount,
              account_id, total::text as total
       from public.document_lines
       where document_id = $1
         and organization_id = $2
       order by line_no`,
      [invoiceId, organizationId],
    );

    return {
      ...toSummary(row),
      lines: lines.rows.map((line) => ({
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
    };
  }
}
