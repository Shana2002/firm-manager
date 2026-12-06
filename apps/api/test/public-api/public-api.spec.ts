import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { BillingService } from '../../src/billing/billing.service.js';
import { DeveloperService } from '../../src/developer/developer.service.js';
import { ApiKeyService } from '../../src/public-api/api-key.service.js';
import { PublicInvoicesService } from '../../src/public-api/public-invoices.service.js';
import { WebhookCrypto } from '../../src/webhooks/webhook-crypto.js';
import { WebhookDispatcher } from '../../src/webhooks/webhook-dispatcher.service.js';
import { verifyWebhookSignature } from '../../src/webhooks/webhook-signer.js';
import { closeFixture, createFixture, withActor, type TestFixture } from '../posting/helpers.js';

interface ReceiverRequest {
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

interface InvoiceInput {
  partyId: string;
  issueDate: string;
  dueDate: string;
  lines: Array<{
    description: string;
    quantity: string;
    unitPrice: string;
    accountId: string;
  }>;
}

describe('public API v1', () => {
  let fixture: TestFixture;
  let billing: BillingService;
  let developer: DeveloperService;
  let apiKeys: ApiKeyService;
  let invoices: PublicInvoicesService;
  let crypto: WebhookCrypto;
  let dispatcher: WebhookDispatcher;
  let orgB: string;
  let incomeAccountB: string;
  let partyA: string;
  let partyB: string;
  let keyA: { id: string; key: string };
  let keyB: { id: string; key: string };
  let receiver: Server;
  let receiverUrl: string;
  let receiverRequests: ReceiverRequest[] = [];
  let receiverFailures = 0;

  beforeAll(async () => {
    process.env.WEBHOOK_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
    fixture = await createFixture();
    billing = new BillingService(fixture.appPool);
    crypto = new WebhookCrypto();
    dispatcher = new WebhookDispatcher(fixture.appPool, crypto);
    developer = new DeveloperService(fixture.appPool, crypto, dispatcher);
    apiKeys = new ApiKeyService(fixture.appPool);
    invoices = new PublicInvoicesService(fixture.appPool);

    receiver = createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => {
        body += chunk;
      });
      request.on('end', () => {
        receiverRequests.push({ body, headers: request.headers });

        if (receiverFailures > 0) {
          receiverFailures -= 1;
          response.statusCode = 500;
          response.end('try again');
          return;
        }

        response.statusCode = 200;
        response.end('ok');
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    const address = receiver.address();

    if (!address || typeof address === 'string') {
      throw new Error('receiver did not start');
    }

    receiverUrl = `http://127.0.0.1:${address.port}/hook`;

    const createdOrgB = await createSecondOrg(fixture);
    orgB = createdOrgB.orgId;
    incomeAccountB = createdOrgB.incomeAccountId;

    partyA = await billing.createParty(fixture.owner, fixture.orgId, {
      kind: 'customer',
      name: 'Public API Customer',
    });
    partyB = await billing.createParty(fixture.owner, orgB, {
      kind: 'customer',
      name: 'Second Org Customer',
    });

    keyA = await developer.createApiKey(fixture.owner, fixture.orgId, {
      name: 'Org A key',
      scopes: ['invoices:read', 'invoices:write', 'reports:read'],
    });
    keyB = await developer.createApiKey(fixture.owner, orgB, {
      name: 'Org B key',
      scopes: ['invoices:read', 'invoices:write'],
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => receiver.close(() => resolve()));
    await closeFixture(fixture);
  });

  async function actorFor(rawKey: string) {
    const key = await apiKeys.resolve(rawKey);

    if (!key) {
      throw new Error('key did not resolve');
    }

    return {
      userId: key.userId,
      email: key.email,
      apiOrganizationId: key.organizationId,
    };
  }

  function invoiceInput(partyId: string, accountId: string, amount = '125.00'): InvoiceInput {
    return {
      partyId,
      issueDate: '2026-01-15',
      dueDate: '2026-02-15',
      lines: [
        {
          description: 'Public API sale',
          quantity: '1',
          unitPrice: amount,
          accountId,
        },
      ],
    };
  }

  it('resolves a key to its org and hides another org invoice even for a firm owner', async () => {
    const actorA = await actorFor(keyA.key);
    const actorB = await actorFor(keyB.key);
    const invoiceB = await invoices.createInvoice(
      actorB,
      orgB,
      keyB.id,
      `cross-org-${randomUUID()}`,
      invoiceInput(partyB, incomeAccountB),
    );

    await expect(invoices.getInvoice(actorA, fixture.orgId, invoiceB.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(invoices.getInvoice(actorA, orgB, invoiceB.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const list = await invoices.listInvoices(actorA, fixture.orgId, { limit: 100 });
    expect(list.data.some((invoice) => invoice.id === invoiceB.id)).toBe(false);
  });

  it('creates an invoice twice with one idempotency key and one journal entry', async () => {
    const actor = await actorFor(keyA.key);
    const input = invoiceInput(partyA, fixture.accounts.income!.id);
    const idempotencyKey = `idem-${randomUUID()}`;
    const first = await invoices.createInvoice(
      actor,
      fixture.orgId,
      keyA.id,
      idempotencyKey,
      input,
    );
    const second = await invoices.createInvoice(
      actor,
      fixture.orgId,
      keyA.id,
      idempotencyKey,
      input,
    );

    expect(second.id).toBe(first.id);

    const documents = await fixture.pool.query<{ count: string }>(
      `select count(*)::text as count from public.documents
       where organization_id = $1 and id = $2`,
      [fixture.orgId, first.id],
    );
    expect(documents.rows[0]?.count).toBe('1');

    const entries = await fixture.pool.query<{ count: string }>(
      `select count(*)::text as count from public.journal_entries
       where organization_id = $1 and reference = $2`,
      [fixture.orgId, `document:${first.id}`],
    );
    expect(entries.rows[0]?.count).toBe('1');
  });

  it('rejects the same idempotency key with a different body', async () => {
    const actor = await actorFor(keyA.key);
    const idempotencyKey = `idem-conflict-${randomUUID()}`;

    await invoices.createInvoice(
      actor,
      fixture.orgId,
      keyA.id,
      idempotencyKey,
      invoiceInput(partyA, fixture.accounts.income!.id, '10.00'),
    );

    await expect(
      invoices.createInvoice(
        actor,
        fixture.orgId,
        keyA.id,
        idempotencyKey,
        invoiceInput(partyA, fixture.accounts.income!.id, '11.00'),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('is concurrency-safe for the same idempotency key', async () => {
    const actor = await actorFor(keyA.key);
    const input = invoiceInput(partyA, fixture.accounts.income!.id, '77.00');
    const idempotencyKey = `idem-concurrent-${randomUUID()}`;

    const [first, second] = await Promise.all([
      invoices.createInvoice(actor, fixture.orgId, keyA.id, idempotencyKey, input),
      invoices.createInvoice(actor, fixture.orgId, keyA.id, idempotencyKey, input),
    ]);

    expect(second.id).toBe(first.id);
  });

  it('rejects invoices:write scopes for an org admin key', async () => {
    await expect(
      developer.createApiKey(fixture.admin, fixture.orgId, {
        name: 'Admin write key',
        scopes: ['invoices:write'],
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('revokes a key immediately', async () => {
    const created = await developer.createApiKey(fixture.owner, fixture.orgId, {
      name: 'Temporary key',
      scopes: ['invoices:read'],
    });

    expect(await apiKeys.resolve(created.key)).not.toBeNull();
    await developer.revokeApiKey(fixture.owner, created.id);
    expect(await apiKeys.resolve(created.key)).toBeNull();
  });

  it('creates exactly one webhook event and delivery for an issued invoice', async () => {
    const endpoint = await developer.createWebhookEndpoint(fixture.owner, fixture.orgId, {
      url: receiverUrl,
      description: 'test receiver',
    });
    const actor = await actorFor(keyA.key);
    const invoice = await invoices.createInvoice(
      actor,
      fixture.orgId,
      keyA.id,
      `webhook-${randomUUID()}`,
      invoiceInput(partyA, fixture.accounts.income!.id, '45.00'),
    );

    const events = await fixture.pool.query<{ id: string; status: string }>(
      `select id, status from public.webhook_events
       where organization_id = $1 and aggregate_id = $2`,
      [fixture.orgId, invoice.id],
    );
    expect(events.rows).toHaveLength(1);

    const deliveries = await fixture.pool.query<{ id: string; endpoint_id: string }>(
      `select id, endpoint_id from public.webhook_deliveries
       where event_id = $1`,
      [events.rows[0]!.id],
    );
    expect(deliveries.rows).toHaveLength(1);

    receiverRequests = [];
    const result = await dispatcher.deliver(deliveries.rows[0]!.id, 1, 6);
    expect(result.status).toBe('delivered');
    expect(receiverRequests).toHaveLength(1);

    const request = receiverRequests[0]!;
    const timestamp = String(request.headers['x-webhook-timestamp']);
    const signature = String(request.headers['x-webhook-signature']).replace('sha256=', '');
    const secret = endpoint.secret;

    expect(request.headers['x-webhook-id']).toBe(events.rows[0]!.id);
    expect(verifyWebhookSignature(secret, timestamp, request.body, signature)).toBe(true);
    expect(JSON.parse(request.body)).toMatchObject({
      id: events.rows[0]!.id,
      type: 'invoice.created',
      data: { invoiceId: invoice.id, total: '45.00' },
    });
  });

  it('retries a failed delivery and records the attempt', async () => {
    const endpoint = await developer.createWebhookEndpoint(fixture.owner, fixture.orgId, {
      url: receiverUrl,
      description: 'retry receiver',
    });
    const queued = await withActor(fixture.pool, fixture.owner, (client) =>
      client.query<{ id: string }>(`select public.enqueue_test_webhook($1) as id`, [endpoint.id]),
    );
    const deliveryId = queued.rows[0]?.id;
    expect(deliveryId).toBeTruthy();

    receiverRequests = [];
    receiverFailures = 1;
    await expect(dispatcher.deliver(deliveryId!, 1, 6)).rejects.toThrow();

    const pending = await fixture.pool.query<{ attempts: number; status: string }>(
      `select attempts, status from public.webhook_deliveries where id = $1`,
      [deliveryId],
    );
    expect(pending.rows[0]?.attempts).toBe(1);
    expect(pending.rows[0]?.status).toBe('pending');

    const second = await dispatcher.deliver(deliveryId!, 2, 6);
    expect(second.status).toBe('delivered');

    const delivered = await fixture.pool.query<{ attempts: number; status: string }>(
      `select attempts, status from public.webhook_deliveries where id = $1`,
      [deliveryId],
    );
    expect(delivered.rows[0]?.attempts).toBe(2);
    expect(delivered.rows[0]?.status).toBe('delivered');
    expect(receiverRequests).toHaveLength(2);
  });
});

async function createSecondOrg(fixture: TestFixture): Promise<{
  orgId: string;
  incomeAccountId: string;
}> {
  const orgId = randomUUID();
  await fixture.pool.query(
    `insert into public.organizations (id, firm_id, name, currency, fiscal_year_start, created_by)
     values ($1, $2, 'Second Public API Org', 'USD', 1, $3)`,
    [orgId, fixture.firmId, fixture.owner.userId],
  );

  let incomeAccountId = '';

  await withActor(fixture.pool, fixture.owner, async (client) => {
    const definitions = [
      ['1000', 'Cash', 'asset'],
      ['1010', 'Bank', 'asset'],
      ['1100', 'Accounts Receivable', 'asset'],
      ['2000', 'Accounts Payable', 'liability'],
      ['3000', 'Owner Equity', 'equity'],
      ['4000', 'Income', 'income'],
      ['5000', 'Operating Expense', 'expense'],
    ] as const;

    for (const [code, name, type] of definitions) {
      const result = await client.query<{ id: string }>(
        `select public.create_account($1, $2, $3, $4) as id`,
        [orgId, code, name, type],
      );

      if (code === '4000') {
        incomeAccountId = result.rows[0]!.id;
      }
    }

    await client.query(`select public.create_fiscal_year($1, 'FY2026', '2026-01-01')`, [orgId]);
  });

  return { orgId, incomeAccountId };
}
