import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import type { ActorContext } from '../auth/actor.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { parseOrBadRequest } from '../common/parse.js';
import {
  balanceSheetQuerySchema,
  dashboardQuerySchema,
  ledgerStatementQuerySchema,
  partyStatementQuerySchema,
  profitAndLossQuerySchema,
  reportRangeQuerySchema,
  uuidParamSchema,
} from './reports.dto.js';
import { ReportsService } from './reports.service.js';

@Controller('api')
@UseGuards(AuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('organizations/:organizationId/reports/profit-and-loss')
  profitAndLoss(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(profitAndLossQuerySchema, query);

    return this.reports.profitAndLoss(
      actor,
      orgId,
      input.from,
      input.to,
      input.compareFrom,
      input.compareTo,
    );
  }

  @Get('organizations/:organizationId/reports/balance-sheet')
  balanceSheet(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(balanceSheetQuerySchema, query);

    return this.reports.balanceSheet(actor, orgId, input.asOf);
  }

  @Get('organizations/:organizationId/reports/cash-flow')
  cashFlow(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(reportRangeQuerySchema, query);

    return this.reports.cashFlow(actor, orgId, input.from, input.to);
  }

  @Get('organizations/:organizationId/reports/expenses')
  expenses(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(reportRangeQuerySchema, query);

    return this.reports.expenseCategories(actor, orgId, input.from, input.to);
  }

  @Get('organizations/:organizationId/reports/ledger')
  ledger(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(ledgerStatementQuerySchema, query);

    return this.reports.ledgerStatement(actor, orgId, input.accountId, input.from, input.to);
  }

  @Get('organizations/:organizationId/parties/:partyId/statement')
  partyStatement(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Param('partyId') partyId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const party = parseOrBadRequest(uuidParamSchema, partyId);
    const input = parseOrBadRequest(partyStatementQuerySchema, query);

    return this.reports.partyStatement(actor, orgId, party, input.from, input.to);
  }

  @Get('organizations/:organizationId/dashboard')
  organizationDashboard(
    @CurrentActor() actor: ActorContext,
    @Param('organizationId') organizationId: string,
    @Query() query: unknown,
  ) {
    const orgId = parseOrBadRequest(uuidParamSchema, organizationId);
    const input = parseOrBadRequest(dashboardQuerySchema, query);

    return this.reports.organizationDashboard(actor, orgId, input.from, input.to);
  }

  @Get('dashboard/firm')
  firmDashboard(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const input = parseOrBadRequest(dashboardQuerySchema, query);

    return this.reports.firmDashboard(actor, input.from, input.to);
  }
}
