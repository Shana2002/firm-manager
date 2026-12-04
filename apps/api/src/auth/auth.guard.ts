import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Request } from 'express';
import type { ActorContext } from '../posting/posting.types.js';

export interface AuthenticatedRequest extends Request {
  actor?: ActorContext;
}

let cachedKeySet: JWTVerifyGetKey | Uint8Array | null = null;
let cachedKeySetSource: string | null = null;

function keySet(): JWTVerifyGetKey | Uint8Array {
  const staticJwks = process.env.SUPABASE_JWKS;
  const jwksUrl = process.env.SUPABASE_JWKS_URL;
  const source = staticJwks ? `static:${staticJwks}` : jwksUrl ? `url:${jwksUrl}` : 'secret';

  if (cachedKeySet && cachedKeySetSource === source) {
    return cachedKeySet;
  }

  if (staticJwks) {
    cachedKeySet = createLocalJWKSet(
      JSON.parse(staticJwks) as Parameters<typeof createLocalJWKSet>[0],
    );
  } else if (jwksUrl) {
    cachedKeySet = createRemoteJWKSet(new URL(jwksUrl));
  } else {
    const secret = process.env.SUPABASE_JWT_SECRET;

    if (!secret) {
      throw new UnauthorizedException('Auth is not configured');
    }

    cachedKeySet = new TextEncoder().encode(secret);
  }

  cachedKeySetSource = source;
  return cachedKeySet;
}

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;

    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer token');
    }

    try {
      const issuer = process.env.SUPABASE_JWT_ISSUER;
      const { payload } = await jwtVerify(
        header.slice('Bearer '.length),
        keySet(),
        issuer ? { audience: 'authenticated', issuer } : { audience: 'authenticated' },
      );

      if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
        throw new Error('token is missing sub or email');
      }

      request.actor = {
        userId: payload.sub,
        email: payload.email,
      };

      return true;
    } catch {
      throw new UnauthorizedException('Invalid access token');
    }
  }
}
