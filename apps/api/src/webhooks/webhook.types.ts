import type { QueryResultRow } from 'pg';

export interface DeliveryContextRow extends QueryResultRow {
  delivery_id: string;
  delivery_status: 'pending' | 'delivering' | 'delivered' | 'failed';
  attempts: number;
  organization_id: string;
  event_id: string;
  event_type: string;
  event_created_at: string;
  payload: unknown;
  endpoint_id: string;
  url: string;
  is_active: boolean;
  secret_ciphertext: string;
  secret_iv: string;
  secret_tag: string;
}

export interface PendingDeliveryRow extends QueryResultRow {
  id: string;
}

export interface DeliveryResult {
  deliveryId: string;
  status: 'delivered' | 'failed' | 'pending';
  responseStatus: number | null;
  error: string | null;
}
