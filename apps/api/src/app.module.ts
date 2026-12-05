import { Module } from '@nestjs/common';
import { BillingModule } from './billing/billing.module.js';
import { CollectionsModule } from './collections/collections.module.js';
import { HealthController } from './health.controller.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { PostingModule } from './posting/posting.module.js';
import { ReportsModule } from './reports/reports.module.js';

@Module({
  imports: [PostingModule, InvitationsModule, CollectionsModule, BillingModule, ReportsModule],
  controllers: [HealthController],
})
export class AppModule {}
