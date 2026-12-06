import {
  HttpException,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Response } from 'express';
import { RATE_LIMIT_STORE, type RateLimitStore } from './api-rate-limit.store.js';
import type { AuthenticatedApiRequest } from './public-api.types.js';

const WINDOW_SECONDS = 60;

function limitPerMinute(): number {
  const parsed = Number(process.env.API_RATE_LIMIT_PER_MINUTE ?? 120);

  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 120;
}

@Injectable()
export class ApiRateLimitGuard implements CanActivate {
  constructor(@Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedApiRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    const key = request.apiKey;

    if (!key) {
      return true;
    }

    const limit = limitPerMinute();
    const window = Math.floor(Date.now() / (WINDOW_SECONDS * 1000));
    const count = await this.store.increment(`api-rate:${key.keyId}:${window}`, WINDOW_SECONDS + 5);

    if (count === null) {
      return true;
    }

    response.setHeader('X-RateLimit-Limit', String(limit));
    response.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - count)));

    if (count > limit) {
      const retryAfter = WINDOW_SECONDS - Math.floor((Date.now() % (WINDOW_SECONDS * 1000)) / 1000);
      response.setHeader('Retry-After', String(retryAfter));
      throw new HttpException('Rate limit exceeded', 429);
    }

    return true;
  }
}
