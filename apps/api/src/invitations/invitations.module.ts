import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { DatabaseModule } from '../database/database.module.js';
import { InvitationsController } from './invitations.controller.js';
import { InvitationsService } from './invitations.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [InvitationsController],
  providers: [InvitationsService, AuthGuard],
})
export class InvitationsModule {}
