import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { openingBalancesDraftSchema, voucherDraftSchema } from '@firmmanger/shared';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { parseOrBadRequest } from '../common/parse.js';
import {
  createFirmAndOrgSchema,
  createFiscalYearSchema,
  generalLedgerQuerySchema,
  reportRangeSchema,
  reverseEntrySchema,
  seedAccountsSchema,
} from './posting.dto.js';
import { PostingService } from './posting.service.js';
import type { ActorContext } from './posting.types.js';

@Controller('api')
@UseGuards(AuthGuard)
export class PostingController {
  constructor(private readonly posting: PostingService) {}

  @Get('me')
  me(@CurrentActor() actor: ActorContext): ActorContext {
    return actor;
  }

  @Get('organizations')
  listOrganizations(@CurrentActor() actor: ActorContext) {
    return this.posting.listOrganizations(actor);
  }

  @Post('organizations')
  createOrganization(@CurrentActor() actor: ActorContext, @Body() body: unknown) {
    const input = parseOrBadRequest(createFirmAndOrgSchema, body);

    return this.posting.createFirmAndOrg(
      actor,
      input.firmName,
      input.organizationName,
      input.currency,
      input.fiscalYearStart,
    );
  }

  @Get('organizations/:organizationId/accounts')
  listAccounts(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    return this.posting.listAccounts(actor, organizationId);
  }

  @Post('organizations/:organizationId/seed-accounts')
  seedAccounts(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const input = parseOrBadRequest(seedAccountsSchema, body ?? {});

    return this.posting
      .seedChartOfAccounts(actor, organizationId, input.templateGroup)
      .then((created) => ({ created }));
  }

  @Get('organizations/:organizationId/fiscal-years')
  listFiscalYears(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    return this.posting.listFiscalYears(actor, organizationId);
  }

  @Post('organizations/:organizationId/fiscal-years')
  createFiscalYear(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Body() body: unknown,
  ) {
    const input = parseOrBadRequest(createFiscalYearSchema, body);

    return this.posting
      .createFiscalYear(actor, organizationId, input.name, input.startDate)
      .then((id) => ({ id }));
  }

  @Get('organizations/:organizationId/periods')
  listPeriods(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
  ) {
    return this.posting.listPeriods(actor, organizationId);
  }

  @Get('organizations/:organizationId/trial-balance')
  trialBalance(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const range = parseOrBadRequest(reportRangeSchema, query);

    return this.posting.trialBalance(actor, organizationId, range.from, range.to);
  }

  @Get('organizations/:organizationId/general-ledger')
  generalLedger(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const input = parseOrBadRequest(generalLedgerQuerySchema, query);

    return this.posting.generalLedger(actor, organizationId, input.accountId, input.from, input.to);
  }

  @Get('organizations/:organizationId/day-book')
  dayBook(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const range = parseOrBadRequest(reportRangeSchema, query);

    return this.posting.dayBook(actor, organizationId, range.from, range.to);
  }

  @Post('postings/vouchers')
  postVoucher(@CurrentActor() actor: ActorContext, @Body() body: unknown) {
    const draft = parseOrBadRequest(voucherDraftSchema, body);

    return this.posting.post(actor, draft);
  }

  @Post('postings/opening-balances')
  postOpeningBalances(@CurrentActor() actor: ActorContext, @Body() body: unknown) {
    const draft = parseOrBadRequest(openingBalancesDraftSchema, body);

    return this.posting.postOpeningBalances(actor, draft);
  }

  @Post('postings/entries/:entryId/reverse')
  reverseEntry(
    @CurrentActor() actor: ActorContext,
    @Param('entryId') entryId: string,
    @Body() body: unknown,
  ) {
    const input = parseOrBadRequest(reverseEntrySchema, body ?? {});

    return this.posting.reverse(actor, entryId, input.reversalDate);
  }

  @Post('postings/periods/:periodId/close')
  async closePeriod(@CurrentActor() actor: ActorContext, @Param('periodId') periodId: string) {
    await this.posting.closePeriod(actor, periodId);
    return { closed: true };
  }

  @Post('postings/periods/:periodId/reopen')
  async reopenPeriod(@CurrentActor() actor: ActorContext, @Param('periodId') periodId: string) {
    await this.posting.reopenPeriod(actor, periodId);
    return { reopened: true };
  }
}
