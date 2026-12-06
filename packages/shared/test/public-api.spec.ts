import { describe, expect, it } from 'vitest';
import {
  apiScopesSchema,
  createApiKeySchema,
  createPublicInvoiceSchema,
  createWebhookEndpointSchema,
  publicInvoiceListSchema,
} from '../src/public-api.js';

describe('public API schemas', () => {
  it('accepts supported scopes and rejects unknown ones', () => {
    expect(apiScopesSchema.safeParse(['invoices:read', 'reports:read']).success).toBe(true);
    expect(apiScopesSchema.safeParse(['invoices:delete']).success).toBe(false);
    expect(apiScopesSchema.safeParse([]).success).toBe(false);
  });

  it('validates a public invoice request and due date order', () => {
    const valid = {
      partyId: '00000000-0000-4000-8000-000000000001',
      issueDate: '2026-01-01',
      dueDate: '2026-01-31',
      lines: [
        {
          description: 'Consulting',
          quantity: '1',
          unitPrice: '100.00',
          accountId: '00000000-0000-4000-8000-000000000002',
        },
      ],
    };

    expect(createPublicInvoiceSchema.safeParse(valid).success).toBe(true);
    expect(createPublicInvoiceSchema.safeParse({ ...valid, dueDate: '2025-12-31' }).success).toBe(
      false,
    );
  });

  it('validates developer key and webhook inputs', () => {
    expect(
      createApiKeySchema.safeParse({ name: 'Reporting', scopes: ['reports:read'] }).success,
    ).toBe(true);
    expect(
      createWebhookEndpointSchema.safeParse({ url: 'https://example.test/hook' }).success,
    ).toBe(true);
    expect(createWebhookEndpointSchema.safeParse({ url: 'not-a-url' }).success).toBe(false);
  });

  it('validates the paginated invoice response shape', () => {
    expect(
      publicInvoiceListSchema.safeParse({
        data: [],
        nextCursor: null,
        hasMore: false,
      }).success,
    ).toBe(true);
  });
});
