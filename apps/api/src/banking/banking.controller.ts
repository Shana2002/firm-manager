import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import type { ActorContext } from '../auth/actor.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { parseOrBadRequest } from '../common/parse.js';
import { BankingService } from './banking.service.js';
import {
  createBankAccountSchema,
  createBankLineEntrySchema,
  ignoreBankLineSchema,
  importBankStatementSchema,
  matchBankLineSchema,
  previewBankStatementSchema,
  reconcileBankStatementSchema,
  unmatchBankLineSchema,
  uuidParamSchema,
} from './banking.dto.js';

@Controller('api')
@UseGuards(AuthGuard)
export class BankingController {
  constructor(private readonly banking: BankingService) {}

  @Get('organizations/:organizationId/bank-accounts')
  listBankAccounts(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);

    return this.banking.listBankAccounts(actor, orgId);
  }

  @Post('organizations/:organizationId/bank-accounts')
  createBankAccount(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(createBankAccountSchema, body);

    return this.banking.createBankAccount(actor, orgId, input);
  }

  @Post('organizations/:organizationId/bank-statements/preview')
  preview(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(previewBankStatementSchema, body);

    return this.banking.preview(actor, orgId, input);
  }

  @Post('organizations/:organizationId/bank-statements')
  importStatement(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(importBankStatementSchema, body);

    return this.banking.importStatement(actor, orgId, input);
  }

  @Get('organizations/:organizationId/bank-statements')
  listStatements(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query('paymentAccountId') paymentAccountId?: string,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const accountId = paymentAccountId
      ? parseOrBadRequest(uuidParamSchema, paymentAccountId)
      : undefined;

    return this.banking.listStatements(actor, orgId, accountId);
  }

  @Get('organizations/:organizationId/bank-statements/:statementId')
  getStatement(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Param('statementId') statementId: string,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const id = parseOrBadRequest(uuidParamSchema, statementId);

    return this.banking.getStatement(actor, orgId, id);
  }

  @Post('organizations/:organizationId/bank-statements/:statementId/auto-match')
  autoMatch(
    @Param('organizationId') organizationId: string,
    @Param('statementId') statementId: string,
    @CurrentActor() actor: ActorContext,
  ) {
    parseOrBadRequest(uuidParamSchema, organizationId);
    const id = parseOrBadRequest(uuidParamSchema, statementId);

    return this.banking.autoMatch(actor, id);
  }

  @Post('organizations/:organizationId/bank-statements/:statementId/discard')
  async discard(
    @Param('organizationId') organizationId: string,
    @Param('statementId') statementId: string,
    @CurrentActor() actor: ActorContext,
  ) {
    parseOrBadRequest(uuidParamSchema, organizationId);
    const id = parseOrBadRequest(uuidParamSchema, statementId);
    await this.banking.discardStatement(actor, id);

    return { discarded: true };
  }

  @Post('organizations/:organizationId/bank-statements/:statementId/reconcile')
  async reconcile(
    @Param('organizationId') organizationId: string,
    @Param('statementId') statementId: string,
    @CurrentActor() actor: ActorContext,
    @Body() body: unknown,
  ) {
    parseOrBadRequest(uuidParamSchema, organizationId);
    const id = parseOrBadRequest(uuidParamSchema, statementId);
    const input = parseOrBadRequest(reconcileBankStatementSchema, body);
    await this.banking.reconcile(actor, id, input);

    return { reconciled: true };
  }

  @Get('organizations/:organizationId/bank-statements/:statementId/report')
  report(
    @Param('organizationId') organizationId: string,
    @Param('statementId') statementId: string,
    @CurrentActor() actor: ActorContext,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const id = parseOrBadRequest(uuidParamSchema, statementId);

    return this.banking.report(actor, orgId, id);
  }

  @Get('bank-statement-lines/:lineId/candidates')
  candidates(@Param('lineId') lineId: string, @CurrentActor() actor: ActorContext) {
    const id = parseOrBadRequest(uuidParamSchema, lineId);

    return this.banking.candidates(actor, id);
  }

  @Post('bank-statement-lines/:lineId/match')
  async match(
    @Param('lineId') lineId: string,
    @CurrentActor() actor: ActorContext,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, lineId);
    const input = parseOrBadRequest(matchBankLineSchema, body);
    await this.banking.matchLine(actor, id, input);

    return { matched: true };
  }

  @Post('bank-statement-lines/:lineId/unmatch')
  async unmatch(
    @Param('lineId') lineId: string,
    @CurrentActor() actor: ActorContext,
    @Body() body: unknown,
  ) {
    parseOrBadRequest(uuidParamSchema, lineId);
    const input = parseOrBadRequest(unmatchBankLineSchema, body);
    await this.banking.unmatch(actor, input.matchId);

    return { unmatched: true };
  }

  @Post('bank-statement-lines/:lineId/ignore')
  async ignore(
    @Param('lineId') lineId: string,
    @CurrentActor() actor: ActorContext,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, lineId);
    const input = parseOrBadRequest(ignoreBankLineSchema, body);
    await this.banking.ignoreLine(actor, id, input);

    return { updated: true };
  }

  @Post('bank-statement-lines/:lineId/create-entry')
  createEntry(
    @Param('lineId') lineId: string,
    @CurrentActor() actor: ActorContext,
    @Body() body: unknown,
  ) {
    const id = parseOrBadRequest(uuidParamSchema, lineId);
    const input = parseOrBadRequest(createBankLineEntrySchema, body);

    return this.banking.createLineEntry(actor, id, input);
  }
}
