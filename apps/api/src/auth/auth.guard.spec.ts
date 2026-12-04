import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthGuard, type AuthenticatedRequest } from './auth.guard.js';

const secret = 'test-supabase-jwt-secret-with-at-least-32-chars';

function contextFor(request: AuthenticatedRequest): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

async function tokenFor(userId: string, email: string): Promise<string> {
  return new SignJWT({ email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
}

describe('AuthGuard', () => {
  beforeEach(() => {
    process.env.SUPABASE_JWT_SECRET = secret;
  });

  afterEach(() => {
    delete process.env.SUPABASE_JWT_SECRET;
  });

  it('accepts a signed Supabase-style access token and sets the actor', async () => {
    const request = {
      headers: { authorization: `Bearer ${await tokenFor('user-1', 'a@test.local')}` },
    } as unknown as AuthenticatedRequest;

    await expect(new AuthGuard().canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.actor).toEqual({ userId: 'user-1', email: 'a@test.local' });
  });

  it('rejects a missing token', async () => {
    const request = { headers: {} } as unknown as AuthenticatedRequest;

    await expect(new AuthGuard().canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects an invalid token', async () => {
    const request = {
      headers: { authorization: 'Bearer not-a-jwt' },
    } as unknown as AuthenticatedRequest;

    await expect(new AuthGuard().canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
