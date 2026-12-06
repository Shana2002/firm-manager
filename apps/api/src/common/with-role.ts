import type { Pool, PoolClient } from 'pg';
import { throwDatabaseHttpError } from './database-error.js';

export type ServiceRole = 'firmmanger_api_gateway' | 'firmmanger_webhook_worker';

/**
 * Runs a narrowly-scoped infrastructure operation as a dedicated NOLOGIN
 * database role. These roles are only for API-key resolution and webhook
 * delivery; tenant requests must use withActor().
 */
export async function withServiceRole<T>(
  pool: Pool,
  role: ServiceRole,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query('begin');
    await client.query(`set local role ${role}`);
    const current = await client.query<{ current_user: string; session_user: string }>(
      'select current_user, session_user',
    );

    if (
      current.rows[0]?.current_user !== role ||
      current.rows[0]?.session_user !== 'authenticator'
    ) {
      throw new Error(`database operations must run as authenticator -> ${role}`);
    }

    const result = await operation(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throwDatabaseHttpError(error);
    throw error;
  } finally {
    client.release();
  }
}
