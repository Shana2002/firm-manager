import { Logger } from '@nestjs/common';
import { Pool } from 'pg';

export const PG_POOL = Symbol('PG_POOL');

export const pgPoolProvider = {
  provide: PG_POOL,
  useFactory: (): Pool => {
    const connectionString =
      process.env.SUPABASE_DATABASE_URL ??
      'postgresql://authenticator:postgres@127.0.0.1:54332/postgres';
    const loginRole = new URL(connectionString).username;

    if (loginRole === 'postgres' || loginRole === 'service_role') {
      throw new Error(
        'SUPABASE_DATABASE_URL must use the non-superuser authenticator role, not postgres/service_role',
      );
    }

    const pool = new Pool({
      connectionString,
      max: 50,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      lock_timeout: 10_000,
      idle_in_transaction_session_timeout: 30_000,
    });

    // An idle client error must not take down the API process.
    pool.on('error', (error) => {
      new Logger('PgPool').error('Unexpected idle PostgreSQL client error', error.stack);
    });

    return pool;
  },
};
