import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { WebhookCrypto } from './webhook-crypto.js';
import { WebhookDispatcher } from './webhook-dispatcher.service.js';
import { WebhookWorkerService } from './webhook-worker.service.js';

@Module({
  imports: [DatabaseModule],
  providers: [WebhookCrypto, WebhookDispatcher, WebhookWorkerService],
  exports: [WebhookCrypto, WebhookDispatcher],
})
export class WebhooksModule {}
