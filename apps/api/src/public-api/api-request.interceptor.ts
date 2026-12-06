import {
  Injectable,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { finalize, type Observable } from 'rxjs';
import type { ApiRequest } from './public-api.types.js';

@Injectable()
export class ApiRequestInterceptor implements NestInterceptor {
  private readonly logger = new Logger('PublicApi');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<ApiRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    const header = request.headers['x-request-id'];
    const provided = Array.isArray(header) ? header[0] : header;
    const requestId = provided && provided.length <= 128 ? provided : randomUUID();
    const startedAt = Date.now();

    request.requestId = requestId;
    response.setHeader('X-Request-Id', requestId);

    return next.handle().pipe(
      finalize(() => {
        const duration = Date.now() - startedAt;
        this.logger.log(
          JSON.stringify({
            requestId,
            keyId: request.apiKey?.keyId ?? null,
            method: request.method,
            path: request.originalUrl,
            status: response.statusCode,
            durationMs: duration,
          }),
        );
      }),
    );
  }
}
