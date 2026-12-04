import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { jwtVerify } from 'jose';
import type { Request } from 'express';
import type { ActorContext } from '../posting/posting.types.js';

export interface AuthenticatedRequest extends Request {
  actor?: ActorContext;
}

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;

    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer token');
    }

    const secret = process.env.SUPABASE_JWT_SECRET;

    if (!secret) {
      throw new UnauthorizedException('Auth is not configured');
    }

    try {
      const { payload } = await jwtVerify(
        header.slice('Bearer '.length),
        new TextEncoder().encode(secret),
        { audience: 'authenticated' },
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
