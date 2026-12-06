import type { ApiScope } from '@firmmanger/shared';
import type { QueryResultRow } from 'pg';

export interface ApiKeyRow extends QueryResultRow {
  id: string;
  organization_id: string;
  name: string;
  key_prefix: string;
  scopes: ApiScope[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface WebhookEndpointRow extends QueryResultRow {
  id: string;
  organization_id: string;
  url: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface WebhookDeliveryRow extends QueryResultRow {
  id: string;
  event_id: string;
  endpoint_id: string;
  event_type: string;
  status: 'pending' | 'delivering' | 'delivered' | 'failed';
  attempts: number;
  response_status: number | null;
  last_error: string | null;
  created_at: string;
  delivered_at: string | null;
}

export interface IdRow extends QueryResultRow {
  id: string;
}
