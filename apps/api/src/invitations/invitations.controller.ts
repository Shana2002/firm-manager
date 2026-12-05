import { Body, Controller, Get, Header, Param, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import type { ActorContext } from '../auth/actor.js';
import { parseOrBadRequest } from '../common/parse.js';
import {
  createInvitationSchema,
  invitationTokenSchema,
  uuidParamSchema,
} from './invitations.dto.js';
import { InvitationsService } from './invitations.service.js';

@Controller('api')
@UseGuards(AuthGuard)
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post('organizations/:organizationId/invitations')
  @Header('Cache-Control', 'no-store')
  async createInvitation(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(createInvitationSchema, body);

    return this.invitations.create(actor, orgId, input.email, input.role);
  }

  @Get('organizations/:organizationId/invitations')
  @Header('Cache-Control', 'no-store')
  listInvitations(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);

    return this.invitations.listPending(actor, orgId);
  }

  @Get('invitations/:token')
  @Header('Cache-Control', 'no-store')
  getInvitation(@CurrentActor() actor: ActorContext, @Param('token') token: string) {
    const inviteToken = parseOrBadRequest(invitationTokenSchema, token);

    return this.invitations.get(actor, inviteToken);
  }

  @Post('invitations/:token/accept')
  @Header('Cache-Control', 'no-store')
  async acceptInvitation(@CurrentActor() actor: ActorContext, @Param('token') token: string) {
    const inviteToken = parseOrBadRequest(invitationTokenSchema, token);
    const organizationId = await this.invitations.accept(actor, inviteToken);

    return { organizationId };
  }

  @Post('invitations/:invitationId/revoke')
  @Header('Cache-Control', 'no-store')
  async revokeInvitation(
    @CurrentActor() actor: ActorContext,
    @Param('invitationId') invitationId: string,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, invitationId);
    await this.invitations.revoke(actor, id);

    return { revoked: true };
  }
}
