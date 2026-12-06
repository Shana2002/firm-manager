import type { Pool, PoolClient } from 'pg';
import type { ActorContext } from '../auth/actor.js';
import { throwDatabaseHttpError } from './database-error.js';

/**
 * Runs a database operation as the authenticated Supabase actor. The login role
 * must be the non-superuser `authenticator`; RLS sees `authenticated` and the
 * JWT claims below.
 */
export async function withActor<T>(
  pool: Pool,
  actor: ActorContext,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (!actor.userId || !actor.email) {
    throw new Error('actor userId and email are required');
  }

  const client = await pool.connect();

  try {
    await client.query('begin');
    await client.query('set local role authenticated');
    const role = await client.query<{ current_user: string; session_user: string }>(
      'select current_user, session_user',
    );
    if (
      role.rows[0]?.current_user !== 'authenticated' ||
      role.rows[0]?.session_user !== 'authenticator'
    ) {
      throw new Error('database operations must run as authenticator -> authenticated');
    }
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({
        sub: actor.userId,
        email: actor.email,
        role: 'authenticated',
        ...(actor.apiOrganizationId ? { api_organization_id: actor.apiOrganizationId } : {}),
      }),
    ]);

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
