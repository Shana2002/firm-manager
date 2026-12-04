import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { ActorContext } from '../posting/posting.types.js';
import type { AuthenticatedRequest } from './auth.guard.js';

export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ActorContext => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const actor = request.actor;

    if (!actor) {
      throw new Error('CurrentActor used without AuthGuard');
    }

    return actor;
  },
);
