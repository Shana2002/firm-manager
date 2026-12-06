import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  apiErrorSchema,
  createPublicInvoiceSchema,
  publicInvoiceDetailSchema,
  publicInvoiceListQuerySchema,
  publicInvoiceListSchema,
  publicProfitAndLossSchema,
  profitAndLossQuerySchema,
} from '@firmmanger/shared';
import { z } from 'zod';
import { parseOrApiError, ApiValidationException } from './api-errors.js';
import { ApiKeyGuard } from './api-key.guard.js';
import { ApiRateLimitGuard } from './api-rate-limit.guard.js';
import { ApiRequestInterceptor } from './api-request.interceptor.js';
import { RequireScopes, ApiScopeGuard } from './api-scope.guard.js';
import { PublicInvoicesService } from './public-invoices.service.js';
import type { AuthenticatedApiRequest } from './public-api.types.js';
import { ReportsService } from '../reports/reports.service.js';
import { schemaFor } from '../openapi/schemas.js';

const uuidSchema = z.string().uuid();

function requireKey(request: AuthenticatedApiRequest) {
  if (!request.actor || !request.apiKey) {
    throw new Error('API key guard did not populate the request');
  }

  return { actor: request.actor, key: request.apiKey };
}

@ApiTags('Public API')
@ApiSecurity('apiKey')
@Controller('api/v1')
@UseGuards(ApiKeyGuard, ApiScopeGuard, ApiRateLimitGuard)
@UseInterceptors(ApiRequestInterceptor)
@ApiResponse({
  status: 401,
  description: 'Invalid or missing API key',
  schema: schemaFor(apiErrorSchema),
})
export class PublicApiController {
  constructor(
    private readonly invoices: PublicInvoicesService,
    private readonly reports: ReportsService,
  ) {}

  @Get('invoices')
  @RequireScopes('invoices:read')
  @ApiOperation({
    operationId: 'listInvoices',
    summary: 'List issued sales invoices',
  })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'partyId', required: false, type: String, format: 'uuid' })
  @ApiOkResponse({ schema: schemaFor(publicInvoiceListSchema) })
  @ApiResponse({
    status: 400,
    description: 'Invalid request',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 403,
    description: 'The API key lacks a required scope',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 429,
    description: 'Rate limit exceeded',
    schema: schemaFor(apiErrorSchema),
  })
  listInvoices(@Req() request: AuthenticatedApiRequest, @Query() query: unknown) {
    const { actor, key } = requireKey(request);
    const input = parseOrApiError(publicInvoiceListQuerySchema, query);

    return this.invoices.listInvoices(actor, key.organizationId, input);
  }

  @Get('invoices/:invoiceId')
  @RequireScopes('invoices:read')
  @ApiOperation({
    operationId: 'getInvoice',
    summary: 'Get one sales invoice with its lines',
  })
  @ApiParam({ name: 'invoiceId', format: 'uuid' })
  @ApiOkResponse({ schema: schemaFor(publicInvoiceDetailSchema) })
  @ApiResponse({
    status: 400,
    description: 'Invalid request',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 403,
    description: 'The API key lacks a required scope',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 404,
    description: 'Invoice not found in this organization',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 429,
    description: 'Rate limit exceeded',
    schema: schemaFor(apiErrorSchema),
  })
  getInvoice(@Req() request: AuthenticatedApiRequest, @Param('invoiceId') invoiceId: string) {
    const { actor, key } = requireKey(request);
    const id = parseOrApiError(uuidSchema, invoiceId);

    return this.invoices.getInvoice(actor, key.organizationId, id);
  }

  @Post('invoices')
  @RequireScopes('invoices:write')
  @ApiOperation({
    operationId: 'createInvoice',
    summary: 'Create and issue a sales invoice',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key scoped to this API key. Replays return the original invoice.',
  })
  @ApiBody({ schema: schemaFor(createPublicInvoiceSchema) })
  @ApiCreatedResponse({ schema: schemaFor(publicInvoiceDetailSchema) })
  @ApiResponse({
    status: 400,
    description: 'Invalid request or missing Idempotency-Key',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 403,
    description: 'The API key lacks a required scope',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 409,
    description: 'Idempotency-Key was reused with a different request',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 429,
    description: 'Rate limit exceeded',
    schema: schemaFor(apiErrorSchema),
  })
  createInvoice(
    @Req() request: AuthenticatedApiRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ) {
    const { actor, key } = requireKey(request);

    if (!idempotencyKey || idempotencyKey.length > 255) {
      throw new ApiValidationException([
        { field: 'Idempotency-Key', message: 'a 1-255 character key is required' },
      ]);
    }

    const input = parseOrApiError(createPublicInvoiceSchema, body);

    return this.invoices.createInvoice(actor, key.organizationId, key.keyId, idempotencyKey, input);
  }

  @Get('reports/profit-and-loss')
  @RequireScopes('reports:read')
  @ApiOperation({
    operationId: 'getProfitAndLoss',
    summary: 'Profit and loss for the key organization',
  })
  @ApiQuery({ name: 'from', required: false, type: String, example: '2026-01-01' })
  @ApiQuery({ name: 'to', required: false, type: String, example: '2026-01-31' })
  @ApiQuery({ name: 'compareFrom', required: false, type: String })
  @ApiQuery({ name: 'compareTo', required: false, type: String })
  @ApiOkResponse({ schema: schemaFor(publicProfitAndLossSchema) })
  @ApiResponse({
    status: 400,
    description: 'Invalid request',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 403,
    description: 'The API key lacks a required scope',
    schema: schemaFor(apiErrorSchema),
  })
  @ApiResponse({
    status: 429,
    description: 'Rate limit exceeded',
    schema: schemaFor(apiErrorSchema),
  })
  profitAndLoss(@Req() request: AuthenticatedApiRequest, @Query() query: unknown) {
    const { actor, key } = requireKey(request);
    const input = parseOrApiError(profitAndLossQuerySchema, query);

    return this.reports.profitAndLoss(
      actor,
      key.organizationId,
      input.from,
      input.to,
      input.compareFrom,
      input.compareTo,
    );
  }
}
