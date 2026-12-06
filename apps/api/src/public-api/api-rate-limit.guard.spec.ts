import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ApiRateLimitGuard } from './api-rate-limit.guard.js';
import type { RateLimitStore } from './api-rate-limit.store.js';

function context(): {
  context: ExecutionContext;
  headers: Map<string, string>;
} {
  const headers = new Map<string, string>();
  const request = { apiKey: { keyId: 'key-1' } };
  const response = {
    setHeader: (name: string, value: string) => {
      headers.set(name, value);
    },
  };

  return {
    context: {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext,
    headers,
  };
}

describe('API rate limit guard', () => {
  it('allows requests under the limit and publishes headers', async () => {
    const store: RateLimitStore = { increment: vi.fn(async () => 3) };
    const guard = new ApiRateLimitGuard(store);
    const { context: execution, headers } = context();

    await expect(guard.canActivate(execution)).resolves.toBe(true);
    expect(headers.get('X-RateLimit-Limit')).toBe('120');
    expect(headers.get('X-RateLimit-Remaining')).toBe('117');
  });

  it('returns 429 and Retry-After when the window is exhausted', async () => {
    const store: RateLimitStore = { increment: vi.fn(async () => 121) };
    const guard = new ApiRateLimitGuard(store);
    const { context: execution, headers } = context();

    await expect(guard.canActivate(execution)).rejects.toMatchObject({ status: 429 });
    expect(headers.get('Retry-After')).toBeTruthy();
  });

  it('fails open when Redis is unavailable', async () => {
    const store: RateLimitStore = { increment: vi.fn(async () => null) };
    const guard = new ApiRateLimitGuard(store);
    const { context: execution } = context();

    await expect(guard.canActivate(execution)).resolves.toBe(true);
  });
});
