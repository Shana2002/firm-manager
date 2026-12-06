import { BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import { HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { ApiValidationException, apiErrorCode } from './api-errors.js';
import type { ApiErrorDetail, ApiErrorPayload, ApiRequest } from './public-api.types.js';

function responseMessage(exception: unknown): string {
  if (exception instanceof HttpException) {
    const response = exception.getResponse();

    if (typeof response === 'string') {
      return response;
    }

    if (response && typeof response === 'object') {
      const message = (response as { message?: unknown }).message;

      if (typeof message === 'string') {
        return message;
      }

      if (Array.isArray(message)) {
        return message.filter((item): item is string => typeof item === 'string').join('; ');
      }
    }
  }

  if (exception instanceof Error && exception.message) {
    return exception.message;
  }

  return 'Internal server error';
}

function responseDetails(exception: unknown): ApiErrorDetail[] | undefined {
  if (exception instanceof ApiValidationException) {
    return exception.details;
  }

  if (exception instanceof HttpException) {
    const response = exception.getResponse();

    if (response && typeof response === 'object') {
      const details = (response as { details?: unknown }).details;

      if (Array.isArray(details)) {
        return details.filter(
          (item): item is ApiErrorDetail =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as { message?: unknown }).message === 'string',
        );
      }
    }
  }

  return undefined;
}

export class ApiErrorFilter extends BaseExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('PublicApi');

  constructor(applicationRef: HttpAdapterHost) {
    super(applicationRef.httpAdapter);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<ApiRequest>();
    const response = context.getResponse<Response>();

    if (!request.path.startsWith('/api/v1')) {
      super.catch(exception, host);
      return;
    }

    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const requestId = request.requestId ?? randomUUID();
    const details = responseDetails(exception);
    const payload: ApiErrorPayload = {
      error: {
        code: apiErrorCode(status),
        message:
          status >= 500 && !(exception instanceof HttpException)
            ? 'Internal server error'
            : responseMessage(exception),
        requestId,
        ...(details && details.length > 0 ? { details } : {}),
      },
    };

    if (status >= 500) {
      this.logger.error(
        JSON.stringify({ requestId, message: responseMessage(exception) }),
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    response.setHeader('X-Request-Id', requestId);
    response.status(status).json(payload);
  }
}
