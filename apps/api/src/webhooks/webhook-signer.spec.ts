import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhookSignature } from './webhook-signer.js';

describe('webhook signer', () => {
  const secret = 'whsec_test_secret';
  const body = JSON.stringify({ id: 'evt_1', type: 'invoice.created' });

  it('signs the timestamp and exact body', () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signWebhook(secret, timestamp, body);

    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(secret, timestamp, body, signature)).toBe(true);
  });

  it('rejects a modified body or signature', () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signWebhook(secret, timestamp, body);

    expect(verifyWebhookSignature(secret, timestamp, `${body} `, signature)).toBe(false);
    expect(verifyWebhookSignature(secret, timestamp, body, signature.replace(/^./, '0'))).toBe(
      false,
    );
  });

  it('rejects timestamps outside the tolerance', () => {
    const oldTimestamp = String(Math.floor(Date.now() / 1000) - 600);
    const signature = signWebhook(secret, oldTimestamp, body);

    expect(verifyWebhookSignature(secret, oldTimestamp, body, signature)).toBe(false);
  });
});
