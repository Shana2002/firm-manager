import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { DatabaseModule } from '../database/database.module.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [BillingController],
  providers: [BillingService, AuthGuard],
})
export class BillingModule {}
