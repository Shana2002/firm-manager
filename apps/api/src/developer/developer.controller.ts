import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
  createApiKeySchema,
  createWebhookEndpointSchema,
  setWebhookEndpointActiveSchema,
} from '@firmmanger/shared';
import { z } from 'zod';
import { AuthGuard } from '../auth/auth.guard.js';
import type { ActorContext } from '../auth/actor.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { parseOrBadRequest } from '../common/parse.js';
import { DeveloperService } from './developer.service.js';

const uuidSchema = z.string().uuid();

@Controller('api')
@UseGuards(AuthGuard)
export class DeveloperController {
  constructor(private readonly developer: DeveloperService) {}

  @Get('organizations/:organizationId/api-keys')
  listApiKeys(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidSchema, organizationId);

    return this.developer.listApiKeys(actor, orgId);
  }

  @Post('organizations/:organizationId/api-keys')
  createApiKey(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidSchema, organizationId);
    const input = parseOrBadRequest(createApiKeySchema, body);

    return this.developer.createApiKey(actor, orgId, input);
  }

  @Post('api-keys/:apiKeyId/revoke')
  async revokeApiKey(@CurrentActor() actor: ActorContext, @Param('apiKeyId') apiKeyId: string) {
    const id = parseOrBadRequest(uuidSchema, apiKeyId);
    await this.developer.revokeApiKey(actor, id);

    return { revoked: true };
  }

  @Get('organizations/:organizationId/webhooks')
  listWebhookEndpoints(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidSchema, organizationId);

    return this.developer.listWebhookEndpoints(actor, orgId);
  }

  @Post('organizations/:organizationId/webhooks')
  createWebhookEndpoint(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidSchema, organizationId);
    const input = parseOrBadRequest(createWebhookEndpointSchema, body);

    return this.developer.createWebhookEndpoint(actor, orgId, input);
  }

  @Post('webhooks/:endpointId/toggle')
  async setWebhookEndpointActive(
    @CurrentActor() actor: ActorContext,
    @Param('endpointId') endpointId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidSchema, endpointId);
    const input = parseOrBadRequest(setWebhookEndpointActiveSchema, body);
    await this.developer.setWebhookEndpointActive(actor, id, input.isActive);

    return { updated: true };
  }

  @Post('webhooks/:endpointId/test')
  testWebhookEndpoint(
    @CurrentActor() actor: ActorContext,
    @Param('endpointId') endpointId: string,
  ) {
    const id = parseOrBadRequest(uuidSchema, endpointId);

    return this.developer.testWebhookEndpoint(actor, id);
  }

  @Get('organizations/:organizationId/webhooks/deliveries')
  listDeliveries(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidSchema, organizationId);

    return this.developer.listDeliveries(actor, orgId);
  }
}
