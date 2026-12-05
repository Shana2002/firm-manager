import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { PostingModule } from './posting/posting.module.js';

@Module({
  imports: [PostingModule, InvitationsModule],
  controllers: [HealthController],
})
export class AppModule {}
