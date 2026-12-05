import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type {
  CollectionAttachment,
  CollectionComment,
  CollectionPayment,
  CreateCollectionTransactionInput,
  RecordCollectionPaymentInput,
  ReviewCollectionTransactionInput,
  UpdateCollectionTransactionInput,
} from '@firmmanger/shared';
import type { Pool, QueryResultRow } from 'pg';
import type { ActorContext } from '../auth/actor.js';
import { withActor } from '../common/with-actor.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import type {
  CollectionAttachmentRow,
  CollectionCommentRow,
  CollectionLedgerRow,
  CollectionOptions,
  CollectionPaymentAccountRow,
  CollectionPaymentRow,
  CollectionTransactionRow,
} from './collections.types.js';
import { toDetail, toSummary } from './collections.types.js';

interface IdRow extends QueryResultRow {
  id: string;
}

const transactionColumns = `
  t.id,
  t.organization_id,
  t.kind,
  t.status,
  t.billing_date::text as billing_date,
  t.description,
  t.amount::text as amount,
  t.currency,
  t.party_name,
  t.suggested_ledger_id,
  t.ledger_id,
  t.settlement,
  t.payment_account_id,
  t.journal_entry_id,
  t.submitted_at::text as submitted_at,
  t.reviewed_at::text as reviewed_at,
  t.created_at::text as created_at,
  t.created_by`;

const paidJoin = `
  left join (
    select p.transaction_id, sum(p.amount) as paid
    from public.payments p
    group by p.transaction_id
  ) paid on paid.transaction_id = t.id`;

@Injectable()
export class CollectionsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async options(actor: ActorContext, organizationId: string): Promise<CollectionOptions> {
    return withActor(this.pool, actor, async (client) => {
      const ledgers = await client.query<CollectionLedgerRow>(
        `select id, code, name, type
         from public.collection_ledger_options($1)`,
        [organizationId],
      );
      const accounts = await client.query<CollectionPaymentAccountRow>(
        `select id, name, kind, ledger_account_id
         from public.payment_accounts
         where organization_id = $1
           and is_active
         order by name`,
        [organizationId],
      );

      return {
        ledgers: ledgers.rows.map((row) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          type: row.type,
        })),
        paymentAccounts: accounts.rows.map((row) => ({
          id: row.id,
          name: row.name,
          kind: row.kind,
          ledgerAccountId: row.ledger_account_id,
        })),
      };
    });
  }

  async create(
    actor: ActorContext,
    organizationId: string,
    input: CreateCollectionTransactionInput,
  ): Promise<string> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(
        `select public.create_collection_transaction(
           $1, $2, $3::date, $4, $5::numeric, $6, $7, $8, $9, $10
         ) as id`,
        [
          organizationId,
          input.kind,
          input.billingDate,
          input.description,
          input.amount,
          input.suggestedLedgerId ?? null,
          input.settlement,
          input.paymentAccountId ?? null,
          input.partyName ?? null,
          input.submit ?? true,
        ],
      ),
    );

    return this.requireId(result.rows[0], 'transaction creation');
  }

  async list(actor: ActorContext, organizationId: string, status?: string, kind?: string) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<CollectionTransactionRow>(
        `select ${transactionColumns},
                coalesce(paid.paid, 0)::text as paid_amount,
                (t.amount - coalesce(paid.paid, 0))::text as outstanding_amount
         from public.transactions t
         ${paidJoin}
         where t.organization_id = $1
           and ($2::text is null or t.status = $2)
           and ($3::text is null or t.kind = $3)
         order by t.created_at desc
         limit 100`,
        [organizationId, status ?? null, kind ?? null],
      ),
    );

    return result.rows.map(toSummary);
  }

  async inbox(actor: ActorContext, status?: string, organizationId?: string, kind?: string) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<CollectionTransactionRow>(
        `select ${transactionColumns},
                o.name as organization_name,
                f.name as firm_name,
                coalesce(paid.paid, 0)::text as paid_amount,
                (t.amount - coalesce(paid.paid, 0))::text as outstanding_amount
         from public.transactions t
         join public.organizations o on o.id = t.organization_id
         join public.firms f on f.id = o.firm_id
         ${paidJoin}
         where app_private.can_post_journal(t.organization_id)
           and (
             ($1::text is null and t.status in ('submitted', 'needs_info'))
             or t.status = $1
           )
           and ($2::uuid is null or t.organization_id = $2)
           and ($3::text is null or t.kind = $3)
         order by t.submitted_at nulls last, t.created_at desc
         limit 100`,
        [status ?? null, organizationId ?? null, kind ?? null],
      ),
    );

    return result.rows.map(toSummary);
  }

  async get(actor: ActorContext, transactionId: string) {
    return withActor(this.pool, actor, async (client) => {
      const transaction = await client.query<CollectionTransactionRow>(
        `select ${transactionColumns},
                o.name as organization_name,
                f.name as firm_name,
                coalesce(paid.paid, 0)::text as paid_amount,
                (t.amount - coalesce(paid.paid, 0))::text as outstanding_amount
         from public.transactions t
         join public.organizations o on o.id = t.organization_id
         join public.firms f on f.id = o.firm_id
         ${paidJoin}
         where t.id = $1`,
        [transactionId],
      );
      const row = transaction.rows[0];

      if (!row) {
        throw new NotFoundException('Transaction not found');
      }

      const attachments = await client.query<CollectionAttachmentRow>(
        `select id, storage_path, mime_type, size_bytes::text as size_bytes,
                created_at::text as created_at
         from public.attachments
         where transaction_id = $1
         order by created_at`,
        [transactionId],
      );
      const comments = await client.query<CollectionCommentRow>(
        `select id, author_id, kind, body, created_at::text as created_at
         from public.comments
         where transaction_id = $1
         order by created_at`,
        [transactionId],
      );
      const payments = await client.query<CollectionPaymentRow>(
        `select id, amount::text as amount, paid_on::text as paid_on, method,
                payment_account_id, journal_entry_id, client_request_id,
                created_at::text as created_at
         from public.payments
         where transaction_id = $1
         order by created_at`,
        [transactionId],
      );

      return toDetail(
        row,
        attachments.rows.map((attachment): CollectionAttachment => ({
          id: attachment.id,
          storagePath: attachment.storage_path,
          mimeType: attachment.mime_type,
          sizeBytes: attachment.size_bytes,
          createdAt: attachment.created_at,
        })),
        comments.rows.map((comment): CollectionComment => ({
          id: comment.id,
          authorId: comment.author_id,
          kind: comment.kind,
          body: comment.body,
          createdAt: comment.created_at,
        })),
        payments.rows.map((payment): CollectionPayment => ({
          id: payment.id,
          amount: payment.amount,
          paidOn: payment.paid_on,
          method: payment.method,
          paymentAccountId: payment.payment_account_id,
          journalEntryId: payment.journal_entry_id,
          clientRequestId: payment.client_request_id,
          createdAt: payment.created_at,
        })),
      );
    });
  }

  async update(
    actor: ActorContext,
    transactionId: string,
    input: UpdateCollectionTransactionInput,
  ): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(
        `select public.update_collection_transaction(
           $1, $2::date, $3, $4::numeric, $5, $6, $7, $8
         )`,
        [
          transactionId,
          input.billingDate,
          input.description,
          input.amount,
          input.suggestedLedgerId ?? null,
          input.settlement,
          input.paymentAccountId ?? null,
          input.partyName ?? null,
        ],
      ),
    );
  }

  async submit(actor: ActorContext, transactionId: string): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.submit_collection_transaction($1)`, [transactionId]),
    );
  }

  async addAttachment(
    actor: ActorContext,
    transactionId: string,
    input: { storagePath: string; mimeType: string; sizeBytes: number },
  ): Promise<string> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(`select public.register_collection_attachment($1, $2, $3, $4) as id`, [
        transactionId,
        input.storagePath,
        input.mimeType,
        input.sizeBytes,
      ]),
    );

    return this.requireId(result.rows[0], 'attachment registration');
  }

  async addComment(actor: ActorContext, transactionId: string, body: string): Promise<string> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(`select public.add_collection_comment($1, $2) as id`, [
        transactionId,
        body,
      ]),
    );

    return this.requireId(result.rows[0], 'comment creation');
  }

  async review(
    actor: ActorContext,
    transactionId: string,
    input: ReviewCollectionTransactionInput,
  ): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.review_collection_transaction($1, $2, $3, $4)`, [
        transactionId,
        input.action,
        input.ledgerId ?? null,
        input.comment ?? null,
      ]),
    );
  }

  async recordPayment(
    actor: ActorContext,
    transactionId: string,
    input: RecordCollectionPaymentInput,
  ): Promise<string> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(
        `select public.record_collection_payment(
           $1, $2::numeric, $3::date, $4, $5, $6
         ) as id`,
        [
          transactionId,
          input.amount,
          input.paidOn,
          input.method,
          input.paymentAccountId,
          input.clientRequestId,
        ],
      ),
    );

    return this.requireId(result.rows[0], 'payment creation');
  }

  private requireId(row: IdRow | undefined, operation: string): string {
    if (!row) {
      throw new Error(`${operation} returned no id`);
    }

    return row.id;
  }
}
