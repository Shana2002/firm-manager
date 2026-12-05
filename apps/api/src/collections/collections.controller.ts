import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import type { ActorContext } from '../auth/actor.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { parseOrBadRequest } from '../common/parse.js';
import {
  collectionAttachmentSchema,
  collectionCommentSchema,
  collectionListSchema,
  createCollectionTransactionSchema,
  inboxQuerySchema,
  recordCollectionPaymentSchema,
  reviewCollectionTransactionSchema,
  updateCollectionTransactionSchema,
  uuidParamSchema,
} from './collections.dto.js';
import { CollectionsService } from './collections.service.js';

@Controller('api')
@UseGuards(AuthGuard)
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get('organizations/:organizationId/collection-options')
  options(@CurrentActor() actor: ActorContext, @Param('organizationId') organizationId: string) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);

    return this.collections.options(actor, orgId);
  }

  @Post('organizations/:organizationId/transactions')
  async create(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(createCollectionTransactionSchema, body);
    const id = await this.collections.create(actor, orgId, input);

    return { id };
  }

  @Get('organizations/:organizationId/transactions')
  list(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(collectionListSchema, query);

    return this.collections.list(actor, orgId, input.status, input.kind);
  }

  @Get('inbox')
  inbox(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const input = parseOrBadRequest(inboxQuerySchema, query);

    return this.collections.inbox(actor, input.status, input.organizationId, input.kind);
  }

  @Get('transactions/:transactionId')
  get(@CurrentActor() actor: ActorContext, @Param('transactionId') transactionId: string) {
    const id = parseOrBadRequest(uuidParamSchema, transactionId);

    return this.collections.get(actor, id);
  }

  @Post('transactions/:transactionId')
  async update(
    @CurrentActor() actor: ActorContext,
    @Param('transactionId') transactionId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, transactionId);
    const input = parseOrBadRequest(updateCollectionTransactionSchema, body);
    await this.collections.update(actor, id, input);

    return { updated: true };
  }

  @Post('transactions/:transactionId/submit')
  async submit(@CurrentActor() actor: ActorContext, @Param('transactionId') transactionId: string) {
    const id = parseOrBadRequest(uuidParamSchema, transactionId);
    await this.collections.submit(actor, id);

    return { submitted: true };
  }

  @Post('transactions/:transactionId/attachments')
  async addAttachment(
    @CurrentActor() actor: ActorContext,
    @Param('transactionId') transactionId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, transactionId);
    const input = parseOrBadRequest(collectionAttachmentSchema, body);
    const attachmentId = await this.collections.addAttachment(actor, id, input);

    return { id: attachmentId };
  }

  @Post('transactions/:transactionId/comments')
  async addComment(
    @CurrentActor() actor: ActorContext,
    @Param('transactionId') transactionId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, transactionId);
    const input = parseOrBadRequest(collectionCommentSchema, body);
    const commentId = await this.collections.addComment(actor, id, input.body);

    return { id: commentId };
  }

  @Post('transactions/:transactionId/review')
  async review(
    @CurrentActor() actor: ActorContext,
    @Param('transactionId') transactionId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, transactionId);
    const input = parseOrBadRequest(reviewCollectionTransactionSchema, body);
    await this.collections.review(actor, id, input);

    return { reviewed: true };
  }

  @Post('transactions/:transactionId/payments')
  async recordPayment(
    @CurrentActor() actor: ActorContext,
    @Param('transactionId') transactionId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, transactionId);
    const input = parseOrBadRequest(recordCollectionPaymentSchema, body);
    const paymentId = await this.collections.recordPayment(actor, id, input);

    return { id: paymentId };
  }
}
