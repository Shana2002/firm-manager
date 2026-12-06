import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ApiKeyService } from './api-key.service.js';
import type { AuthenticatedApiRequest } from './public-api.types.js';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly apiKeys: ApiKeyService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedApiRequest>();
    const header = request.headers['x-api-key'];
    const rawKey = Array.isArray(header) ? header[0] : header;

    if (!rawKey) {
      throw new UnauthorizedException('Missing X-API-Key header');
    }

    const key = await this.apiKeys.resolve(rawKey);

    if (!key) {
      throw new UnauthorizedException('Invalid, expired, or revoked API key');
    }

    request.apiKey = key;
    request.actor = {
      userId: key.userId,
      email: key.email,
      apiOrganizationId: key.organizationId,
    };

    return true;
  }
}
