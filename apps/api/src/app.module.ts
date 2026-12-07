import { Module } from '@nestjs/common';
import { BankingModule } from './banking/banking.module.js';
import { BillingModule } from './billing/billing.module.js';
import { CollectionsModule } from './collections/collections.module.js';
import { DeveloperModule } from './developer/developer.module.js';
import { HealthController } from './health.controller.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { PostingModule } from './posting/posting.module.js';
import { PublicApiModule } from './public-api/public-api.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';

@Module({
  imports: [
    PostingModule,
    InvitationsModule,
    CollectionsModule,
    BillingModule,
    BankingModule,
    ReportsModule,
    PublicApiModule,
    WebhooksModule,
    DeveloperModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
