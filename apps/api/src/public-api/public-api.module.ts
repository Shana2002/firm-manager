import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { ApiKeyGuard } from './api-key.guard.js';
import { ApiKeyService } from './api-key.service.js';
import { ApiRateLimitGuard } from './api-rate-limit.guard.js';
import { RATE_LIMIT_STORE, RedisRateLimitStore } from './api-rate-limit.store.js';
import { ApiRequestInterceptor } from './api-request.interceptor.js';
import { ApiScopeGuard } from './api-scope.guard.js';
import { PublicApiController } from './public-api.controller.js';
import { PublicInvoicesService } from './public-invoices.service.js';

@Module({
  imports: [DatabaseModule, ReportsModule],
  controllers: [PublicApiController],
  providers: [
    PublicInvoicesService,
    ApiKeyService,
    ApiKeyGuard,
    ApiScopeGuard,
    ApiRateLimitGuard,
    ApiRequestInterceptor,
    {
      provide: RATE_LIMIT_STORE,
      useClass: RedisRateLimitStore,
    },
  ],
})
export class PublicApiModule {}
