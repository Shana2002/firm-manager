import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { withServiceRole } from '../common/with-role.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import { hashApiKey } from './api-key.js';
import type { ApiKeyContext, ResolvedApiKeyRow } from './public-api.types.js';

@Injectable()
export class ApiKeyService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async resolve(rawKey: string): Promise<ApiKeyContext | null> {
    const result = await withServiceRole(this.pool, 'firmmanger_api_gateway', (client) =>
      client.query<ResolvedApiKeyRow>(
        `select key_id, organization_id, firm_id, scopes, user_id, email
         from app_private.resolve_api_key($1)`,
        [hashApiKey(rawKey)],
      ),
    );
    const row = result.rows[0];

    if (!row) {
      return null;
    }

    return {
      keyId: row.key_id,
      organizationId: row.organization_id,
      firmId: row.firm_id,
      userId: row.user_id,
      email: row.email,
      scopes: row.scopes,
    };
  }
}
