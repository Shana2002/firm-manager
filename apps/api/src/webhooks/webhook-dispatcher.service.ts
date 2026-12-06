import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { withServiceRole } from '../common/with-role.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import { WebhookCrypto } from './webhook-crypto.js';
import { signWebhook } from './webhook-signer.js';
import type { DeliveryContextRow, DeliveryResult } from './webhook.types.js';

const RESPONSE_BODY_LIMIT = 2000;

function envelope(context: DeliveryContextRow): string {
  return JSON.stringify({
    id: context.event_id,
    type: context.event_type,
    createdAt: context.event_created_at,
    data: context.payload,
  });
}

@Injectable()
export class WebhookDispatcher {
  private readonly logger = new Logger('WebhookDispatcher');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly crypto: WebhookCrypto,
  ) {}

  async deliver(deliveryId: string, attempt: number, maxAttempts: number): Promise<DeliveryResult> {
    const context = await this.load(deliveryId);

    if (!context) {
      return { deliveryId, status: 'failed', responseStatus: null, error: 'Delivery not found' };
    }

    if (context.delivery_status === 'delivered' || context.delivery_status === 'failed') {
      return {
        deliveryId,
        status: context.delivery_status,
        responseStatus: null,
        error: null,
      };
    }

    if (!context.is_active) {
      const error = 'Webhook endpoint is disabled';
      await this.recordAttempt(context, attempt, null, null, error, true);
      return { deliveryId, status: 'failed', responseStatus: null, error };
    }

    const body = envelope(context);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    let secret: string;

    try {
      secret = this.crypto.decrypt({
        ciphertext: context.secret_ciphertext,
        iv: context.secret_iv,
        tag: context.secret_tag,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not decrypt secret';
      await this.recordAttempt(context, attempt, null, null, message, true);
      return { deliveryId, status: 'failed', responseStatus: null, error: message };
    }

    const signature = signWebhook(secret, timestamp, body);
    let response: Response;
    let responseText = '';

    try {
      response = await fetch(context.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'FirmManager-Webhooks/1.0',
          'X-Webhook-Id': context.event_id,
          'X-Webhook-Delivery': context.delivery_id,
          'X-Webhook-Timestamp': timestamp,
          'X-Webhook-Signature': `sha256=${signature}`,
        },
        body,
      });
      responseText = (await response.text()).slice(0, RESPONSE_BODY_LIMIT);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Webhook request failed';
      const terminal = attempt >= maxAttempts;
      await this.recordAttempt(context, attempt, null, null, message, terminal);
      this.logger.warn(
        `Webhook delivery ${deliveryId} attempt ${attempt}/${maxAttempts} failed: ${message}`,
      );

      if (terminal) {
        return { deliveryId, status: 'failed', responseStatus: null, error: message };
      }

      throw error;
    }

    const success = response.status >= 200 && response.status < 300;

    if (success) {
      await this.recordAttempt(context, attempt, response.status, responseText, null, false);
      return {
        deliveryId,
        status: 'delivered',
        responseStatus: response.status,
        error: null,
      };
    }

    const error = `Webhook returned HTTP ${response.status}`;
    const terminal = attempt >= maxAttempts;
    await this.recordAttempt(context, attempt, response.status, responseText, error, terminal);
    this.logger.warn(
      `Webhook delivery ${deliveryId} attempt ${attempt}/${maxAttempts} failed: ${error}`,
    );

    if (terminal) {
      return {
        deliveryId,
        status: 'failed',
        responseStatus: response.status,
        error,
      };
    }

    throw new Error(error);
  }

  private async load(deliveryId: string): Promise<DeliveryContextRow | null> {
    const result = await withServiceRole(this.pool, 'firmmanger_webhook_worker', (client) =>
      client.query<DeliveryContextRow>(
        `select d.id as delivery_id,
                  d.status as delivery_status,
                  d.attempts,
                  d.organization_id,
                  e.id as event_id,
                  e.event_type,
                  e.created_at::text as event_created_at,
                  e.payload,
                  ep.id as endpoint_id,
                  ep.url,
                  ep.is_active,
                  ep.secret_ciphertext,
                  ep.secret_iv,
                  ep.secret_tag
           from public.webhook_deliveries d
           join public.webhook_events e
             on e.id = d.event_id and e.organization_id = d.organization_id
           join public.webhook_endpoints ep
             on ep.id = d.endpoint_id and ep.organization_id = d.organization_id
           where d.id = $1`,
        [deliveryId],
      ),
    );

    return result.rows[0] ?? null;
  }

  private async recordAttempt(
    context: DeliveryContextRow,
    attempt: number,
    responseStatus: number | null,
    responseBody: string | null,
    error: string | null,
    terminal: boolean,
  ): Promise<void> {
    await withServiceRole(this.pool, 'firmmanger_webhook_worker', async (client) => {
      const delivered =
        error === null && responseStatus !== null && responseStatus >= 200 && responseStatus < 300;
      const status = delivered ? 'delivered' : terminal ? 'failed' : 'pending';

      await client.query(
        `update public.webhook_deliveries
           set status = $2,
               attempts = attempts + 1,
               last_attempt_at = now(),
               response_status = $3,
               response_body = $4,
               last_error = $5,
               delivered_at = case when $2 = 'delivered' then now() else delivered_at end
           where id = $1`,
        [context.delivery_id, status, responseStatus, responseBody, error],
      );

      await this.refreshEventStatus(client, context.event_id);
    });
  }

  private async refreshEventStatus(client: PoolClient, eventId: string): Promise<void> {
    await client.query(
      `update public.webhook_events e
       set status = case
             when exists (
               select 1 from public.webhook_deliveries d
               where d.event_id = e.id and d.status in ('pending', 'delivering')
             ) then 'pending'
             when exists (
               select 1 from public.webhook_deliveries d
               where d.event_id = e.id and d.status = 'failed'
             ) then 'failed'
             else 'completed'
           end,
           completed_at = case
             when exists (
               select 1 from public.webhook_deliveries d
               where d.event_id = e.id and d.status in ('pending', 'delivering')
             ) then null
             else now()
           end
       where e.id = $1`,
      [eventId],
    );
  }
}
