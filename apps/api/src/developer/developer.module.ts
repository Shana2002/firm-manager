import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { DatabaseModule } from '../database/database.module.js';
import { WebhooksModule } from '../webhooks/webhooks.module.js';
import { DeveloperController } from './developer.controller.js';
import { DeveloperService } from './developer.service.js';

@Module({
  imports: [DatabaseModule, WebhooksModule],
  controllers: [DeveloperController],
  providers: [DeveloperService, AuthGuard],
})
export class DeveloperModule {}
