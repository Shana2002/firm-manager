import type { Request } from 'express';
import type { ActorContext } from '../auth/actor.js';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';

export interface ApiKeyContext {
  keyId: string;
  organizationId: string;
  firmId: string;
  userId: string;
  email: string;
  scopes: string[];
}

export interface AuthenticatedApiRequest extends AuthenticatedRequest {
  apiKey?: ApiKeyContext;
  requestId?: string;
}

export interface ApiRequest extends Request {
  actor?: ActorContext;
  apiKey?: ApiKeyContext;
  requestId?: string;
}

export interface ResolvedApiKeyRow {
  key_id: string;
  organization_id: string;
  firm_id: string;
  scopes: string[];
  user_id: string;
  email: string;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: ApiErrorDetail[];
  };
}
