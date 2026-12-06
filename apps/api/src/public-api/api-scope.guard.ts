import {
  ForbiddenException,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiScope } from '@firmmanger/shared';
import type { AuthenticatedApiRequest } from './public-api.types.js';

export const API_SCOPES = 'api:scopes';

export function RequireScopes(...scopes: ApiScope[]): MethodDecorator {
  return SetMetadata(API_SCOPES, scopes);
}

@Injectable()
export class ApiScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<ApiScope[] | undefined>(API_SCOPES, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<AuthenticatedApiRequest>();
    const key = request.apiKey;

    if (!key) {
      throw new ForbiddenException('API key context is missing');
    }

    if (!required || required.length === 0) {
      throw new ForbiddenException('This endpoint does not declare an API scope');
    }

    if (!required.every((scope) => key.scopes.includes(scope))) {
      throw new ForbiddenException('API key is missing a required scope');
    }

    return true;
  }
}
