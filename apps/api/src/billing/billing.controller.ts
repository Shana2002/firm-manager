import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import type { ActorContext } from '../auth/actor.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { parseOrBadRequest } from '../common/parse.js';
import {
  allocatePaymentSchema,
  applyCreditSchema,
  createDocumentSchema,
  documentListQuerySchema,
  partySchema,
  recordPartyPaymentSchema,
  taxCodeSchema,
  updateDocumentSchema,
  uuidParamSchema,
} from './billing.dto.js';
import { BillingService } from './billing.service.js';

@Controller('api')
@UseGuards(AuthGuard)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('organizations/:organizationId/parties')
  listParties(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);

    return this.billing.listParties(actor, orgId);
  }

  @Post('organizations/:organizationId/parties')
  async createParty(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(partySchema, body);
    const id = await this.billing.createParty(actor, orgId, input);

    return { id };
  }

  @Get('parties/:partyId')
  getParty(@CurrentActor() actor: ActorContext, @Param('partyId') partyId: string) {
    const id = parseOrBadRequest(uuidParamSchema, partyId);

    return this.billing.getParty(actor, id);
  }

  @Post('parties/:partyId')
  async updateParty(
    @CurrentActor() actor: ActorContext,
    @Param('partyId') partyId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, partyId);
    const input = parseOrBadRequest(partySchema, body);
    await this.billing.updateParty(actor, id, input);

    return { updated: true };
  }

  @Post('parties/:partyId/archive')
  async archiveParty(@CurrentActor() actor: ActorContext, @Param('partyId') partyId: string) {
    const id = parseOrBadRequest(uuidParamSchema, partyId);
    await this.billing.archiveParty(actor, id);

    return { archived: true };
  }

  @Get('organizations/:organizationId/tax-codes')
  listTaxCodes(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);

    return this.billing.listTaxCodes(actor, orgId);
  }

  @Post('organizations/:organizationId/tax-codes')
  async createTaxCode(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(taxCodeSchema, body);
    const id = await this.billing.createTaxCode(actor, orgId, input);

    return { id };
  }

  @Post('tax-codes/:taxCodeId')
  async updateTaxCode(
    @CurrentActor() actor: ActorContext,
    @Param('taxCodeId') taxCodeId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, taxCodeId);
    const input = parseOrBadRequest(taxCodeSchema, body);
    await this.billing.updateTaxCode(actor, id, input);

    return { updated: true };
  }

  @Post('tax-codes/:taxCodeId/archive')
  async archiveTaxCode(@CurrentActor() actor: ActorContext, @Param('taxCodeId') taxCodeId: string) {
    const id = parseOrBadRequest(uuidParamSchema, taxCodeId);
    await this.billing.archiveTaxCode(actor, id);

    return { archived: true };
  }

  @Get('organizations/:organizationId/documents')
  listDocuments(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const filters = parseOrBadRequest(documentListQuerySchema, query);

    return this.billing.listDocuments(actor, orgId, filters);
  }

  @Post('organizations/:organizationId/documents')
  async createDocument(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(createDocumentSchema, body);
    const id = await this.billing.createDocument(actor, orgId, input);

    return { id };
  }

  @Get('documents/:documentId')
  getDocument(@CurrentActor() actor: ActorContext, @Param('documentId') documentId: string) {
    const id = parseOrBadRequest(uuidParamSchema, documentId);

    return this.billing.getDocument(actor, id);
  }

  @Post('documents/:documentId')
  async updateDocument(
    @CurrentActor() actor: ActorContext,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, documentId);
    const input = parseOrBadRequest(updateDocumentSchema, body);
    await this.billing.updateDocument(actor, id, input);

    return { updated: true };
  }

  @Post('documents/:documentId/issue')
  async issueDocument(
    @CurrentActor() actor: ActorContext,
    @Param('documentId') documentId: string,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, documentId);
    await this.billing.issueDocument(actor, id);

    return { issued: true };
  }

  @Post('documents/:documentId/void')
  async voidDocument(@CurrentActor() actor: ActorContext, @Param('documentId') documentId: string) {
    const id = parseOrBadRequest(uuidParamSchema, documentId);
    await this.billing.voidDocument(actor, id);

    return { voided: true };
  }

  @Post('documents/:sourceDocumentId/credit-applications')
  async applyCredit(
    @CurrentActor() actor: ActorContext,
    @Param('sourceDocumentId') sourceDocumentId: string,
    @Body() body: unknown,
  ) {
    const sourceId = parseOrBadRequest(uuidParamSchema, sourceDocumentId);
    const input = parseOrBadRequest(applyCreditSchema, body);
    await this.billing.applyCredit(actor, sourceId, input.targetDocumentId, input.amount);

    return { applied: true };
  }

  @Get('organizations/:organizationId/party-payments')
  listPartyPayments(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);

    return this.billing.listPartyPayments(actor, orgId);
  }

  @Post('organizations/:organizationId/party-payments')
  async recordPartyPayment(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(recordPartyPaymentSchema, body);
    const id = await this.billing.recordPartyPayment(actor, orgId, input);

    return { id };
  }

  @Post('party-payments/:paymentId/allocations')
  async allocatePayment(
    @CurrentActor() actor: ActorContext,
    @Param('paymentId') paymentId: string,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, paymentId);
    const input = parseOrBadRequest(allocatePaymentSchema, body);
    await this.billing.allocatePayment(actor, id, input.allocations);

    return { allocated: true };
  }

  @Get('organizations/:organizationId/ageing/receivables')
  receivables(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);

    return this.billing.ageing(actor, orgId, 'receivables');
  }

  @Get('organizations/:organizationId/ageing/payables')
  payables(@CurrentActor() actor: ActorContext, @Param('organizationId') organizationId: string) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);

    return this.billing.ageing(actor, orgId, 'payables');
  }
}
