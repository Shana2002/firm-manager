import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { BillingService } from '../../src/billing/billing.service.js';
import { DeveloperService } from '../../src/developer/developer.service.js';
import { WebhookCrypto } from '../../src/webhooks/webhook-crypto.js';
import { WebhookDispatcher } from '../../src/webhooks/webhook-dispatcher.service.js';
import { closeFixture, createFixture, type TestFixture } from '../posting/helpers.js';

interface JsonResponse {
  status: number;
  body: unknown;
}

describe('public API HTTP surface', () => {
  let fixture: TestFixture;
  let app: NestExpressApplication;
  let baseUrl: string;
  let key: { id: string; key: string };
  let readOnlyKey: { id: string; key: string };
  let customerId: string;

  beforeAll(async () => {
    process.env.WEBHOOK_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64');
    fixture = await createFixture();
    const billing = new BillingService(fixture.appPool);
    const crypto = new WebhookCrypto();
    const dispatcher = new WebhookDispatcher(fixture.appPool, crypto);
    const developer = new DeveloperService(fixture.appPool, crypto, dispatcher);

    customerId = await billing.createParty(fixture.owner, fixture.orgId, {
      kind: 'customer',
      name: 'HTTP API Customer',
    });
    key = await developer.createApiKey(fixture.owner, fixture.orgId, {
      name: 'HTTP write key',
      scopes: ['invoices:read', 'invoices:write'],
    });
    readOnlyKey = await developer.createApiKey(fixture.owner, fixture.orgId, {
      name: 'HTTP read key',
      scopes: ['invoices:read'],
    });

    app = await NestFactory.create<NestExpressApplication>(AppModule, {
      bodyParser: false,
      logger: false,
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();

    if (!address || typeof address === 'string') {
      throw new Error('API did not start');
    }

    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app?.close();
    await closeFixture(fixture);
  });

  async function postInvoice(
    apiKey: string,
    idempotencyKey: string,
    amount = '25.00',
  ): Promise<JsonResponse> {
    const response = await fetch(`${baseUrl}/api/v1/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        partyId: customerId,
        issueDate: '2026-01-20',
        dueDate: '2026-02-20',
        lines: [
          {
            description: 'HTTP sale',
            quantity: '1',
            unitPrice: amount,
            accountId: fixture.accounts.income!.id,
          },
        ],
      }),
    });

    return { status: response.status, body: await response.json() };
  }

  it('rejects a missing API key with the v1 error envelope', async () => {
    const response = await fetch(`${baseUrl}/api/v1/invoices`);
    const body = (await response.json()) as {
      error?: { code?: string; requestId?: string };
    };

    expect(response.status).toBe(401);
    expect(body.error?.code).toBe('unauthenticated');
    expect(body.error?.requestId).toBeTruthy();
  });

  it('creates an invoice twice with one idempotency key over HTTP', async () => {
    const idempotencyKey = `http-${randomUUID()}`;
    const first = await postInvoice(key.key, idempotencyKey);
    const second = await postInvoice(key.key, idempotencyKey);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect((second.body as { id: string }).id).toBe((first.body as { id: string }).id);
  });

  it('enforces scopes on POST', async () => {
    const response = await postInvoice(readOnlyKey.key, `scope-${randomUUID()}`);

    expect(response.status).toBe(403);
    expect((response.body as { error?: { code?: string } }).error?.code).toBe('forbidden');
  });

  it('returns pagination metadata and invoice details over HTTP', async () => {
    await postInvoice(key.key, `page-${randomUUID()}`, '31.00');

    const listResponse = await fetch(`${baseUrl}/api/v1/invoices?limit=1`, {
      headers: { 'X-API-Key': key.key },
    });
    const list = (await listResponse.json()) as {
      data: Array<{ id: string }>;
      nextCursor: string | null;
      hasMore: boolean;
    };

    expect(listResponse.status).toBe(200);
    expect(list.data.length).toBe(1);
    expect(list.hasMore).toBe(true);
    expect(list.nextCursor).toBeTruthy();

    const detailResponse = await fetch(`${baseUrl}/api/v1/invoices/${list.data[0]!.id}`, {
      headers: { 'X-API-Key': key.key },
    });
    const detail = (await detailResponse.json()) as {
      id: string;
      lines: unknown[];
    };

    expect(detailResponse.status).toBe(200);
    expect(detail.id).toBe(list.data[0]!.id);
    expect(detail.lines.length).toBeGreaterThan(0);
  });
});
