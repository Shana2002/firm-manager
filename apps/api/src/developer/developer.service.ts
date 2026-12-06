import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type {
  ApiKeyMetadata,
  WebhookDeliveryLog,
  WebhookEndpointMetadata,
} from '@firmmanger/shared';
import type { Pool } from 'pg';
import type { ActorContext } from '../auth/actor.js';
import { withActor } from '../common/with-actor.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import { generateApiKey } from '../public-api/api-key.js';
import { WebhookCrypto } from '../webhooks/webhook-crypto.js';
import { WebhookDispatcher } from '../webhooks/webhook-dispatcher.service.js';
import type {
  ApiKeyRow,
  IdRow,
  WebhookDeliveryRow,
  WebhookEndpointRow,
} from './developer.types.js';

function validateWebhookUrl(raw: string): void {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('url: invalid URL');
  }

  const local =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '::1' ||
    url.hostname === '[::1]';

  if (url.username || url.password) {
    throw new BadRequestException('url: credentials are not allowed');
  }

  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new BadRequestException('url: https is required');
  }

  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new BadRequestException('url: https is required');
  }

  if (url.hostname === '169.254.169.254' || url.hostname === 'metadata.google.internal') {
    throw new BadRequestException('url: internal addresses are not allowed');
  }
}

function toApiKey(row: ApiKeyRow): ApiKeyMetadata {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: row.scopes,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

function toEndpoint(row: WebhookEndpointRow): WebhookEndpointMetadata {
  return {
    id: row.id,
    organizationId: row.organization_id,
    url: row.url,
    description: row.description,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toDelivery(row: WebhookDeliveryRow): WebhookDeliveryLog {
  return {
    id: row.id,
    eventId: row.event_id,
    endpointId: row.endpoint_id,
    eventType: row.event_type,
    status: row.status,
    attempts: row.attempts,
    responseStatus: row.response_status,
    lastError: row.last_error,
    createdAt: row.created_at,
    deliveredAt: row.delivered_at,
  };
}

@Injectable()
export class DeveloperService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly crypto: WebhookCrypto,
    private readonly dispatcher: WebhookDispatcher,
  ) {}

  async listApiKeys(actor: ActorContext, organizationId: string): Promise<ApiKeyMetadata[]> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<ApiKeyRow>(
        `select id, organization_id, name, key_prefix, scopes,
                last_used_at::text as last_used_at,
                expires_at::text as expires_at,
                revoked_at::text as revoked_at,
                created_at::text as created_at
         from public.api_keys
         where organization_id = $1
         order by created_at desc`,
        [organizationId],
      ),
    );

    return result.rows.map(toApiKey);
  }

  async createApiKey(
    actor: ActorContext,
    organizationId: string,
    input: { name: string; scopes: string[]; expiresAt?: string | null | undefined },
  ): Promise<{ id: string; key: string }> {
    const generated = generateApiKey();
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(
        `select public.create_api_key(
           $1, $2, $3::text[], $4, $5, $6::timestamptz
         ) as id`,
        [
          organizationId,
          input.name,
          input.scopes,
          generated.hash,
          generated.prefix,
          input.expiresAt ?? null,
        ],
      ),
    );
    const id = result.rows[0]?.id;

    if (!id) {
      throw new BadRequestException('Could not create API key');
    }

    return { id, key: generated.key };
  }

  async revokeApiKey(actor: ActorContext, apiKeyId: string): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.revoke_api_key($1)`, [apiKeyId]),
    );
  }

  async listWebhookEndpoints(
    actor: ActorContext,
    organizationId: string,
  ): Promise<WebhookEndpointMetadata[]> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<WebhookEndpointRow>(
        `select id, organization_id, url, description, is_active,
                created_at::text as created_at,
                updated_at::text as updated_at
         from public.webhook_endpoints
         where organization_id = $1
         order by created_at desc`,
        [organizationId],
      ),
    );

    return result.rows.map(toEndpoint);
  }

  async createWebhookEndpoint(
    actor: ActorContext,
    organizationId: string,
    input: { url: string; description?: string | null | undefined },
  ): Promise<{ id: string; secret: string }> {
    validateWebhookUrl(input.url);
    const secret = this.crypto.generateSecret();
    const encrypted = this.crypto.encrypt(secret);
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(
        `select public.create_webhook_endpoint(
           $1, $2, $3, $4, $5, $6
         ) as id`,
        [
          organizationId,
          input.url,
          input.description ?? null,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.tag,
        ],
      ),
    );
    const id = result.rows[0]?.id;

    if (!id) {
      throw new BadRequestException('Could not create webhook endpoint');
    }

    return { id, secret };
  }

  async setWebhookEndpointActive(
    actor: ActorContext,
    endpointId: string,
    isActive: boolean,
  ): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.set_webhook_endpoint_active($1, $2)`, [endpointId, isActive]),
    );
  }

  async testWebhookEndpoint(actor: ActorContext, endpointId: string) {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<IdRow>(`select public.enqueue_test_webhook($1) as id`, [endpointId]),
    );
    const deliveryId = result.rows[0]?.id;

    if (!deliveryId) {
      throw new BadRequestException('Could not queue test webhook');
    }

    return this.dispatcher.deliver(deliveryId, 1, 1);
  }

  async listDeliveries(actor: ActorContext, organizationId: string): Promise<WebhookDeliveryLog[]> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<WebhookDeliveryRow>(
        `select d.id, d.event_id, d.endpoint_id, e.event_type, d.status,
                d.attempts, d.response_status, d.last_error,
                d.created_at::text as created_at,
                d.delivered_at::text as delivered_at
         from public.webhook_deliveries d
         join public.webhook_events e
           on e.id = d.event_id and e.organization_id = d.organization_id
         where d.organization_id = $1
         order by d.created_at desc
         limit 50`,
        [organizationId],
      ),
    );

    return result.rows.map(toDelivery);
  }
}
