import { Inject, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL, pgPoolProvider } from './pg-pool.provider.js';

@Injectable()
class DatabaseLifecycle implements OnModuleDestroy {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}

@Module({
  providers: [pgPoolProvider, DatabaseLifecycle],
  exports: [pgPoolProvider],
})
export class DatabaseModule {}
