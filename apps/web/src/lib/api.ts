import { supabase } from './supabase';

const apiBase = import.meta.env.VITE_API_URL ?? '';

export class ApiError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

function errorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object' && 'message' in payload) {
    const message = (payload as { message: unknown }).message;

    if (typeof message === 'string' && message) {
      return message;
    }

    if (Array.isArray(message) && message.every((item) => typeof item === 'string')) {
      return message.join('; ');
    }

    if (message && typeof message === 'object') {
      const flattened = message as {
        formErrors?: unknown;
        fieldErrors?: Record<string, unknown>;
      };
      const parts = [
        ...(Array.isArray(flattened.formErrors) ? flattened.formErrors : []),
        ...Object.values(flattened.fieldErrors ?? {}).flat(),
      ].filter((item): item is string => typeof item === 'string');

      if (parts.length > 0) {
        return parts.join('; ');
      }
    }
  }

  return typeof payload === 'string' && payload ? payload : `Request failed (${status})`;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabase) {
    throw new Error('Supabase is not configured');
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    throw new Error('You are not signed in');
  }

  const response = await fetch(`${apiBase}/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
  });

  const text = await response.text();
  let payload: unknown = null;

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    throw new ApiError(errorMessage(payload, response.status), response.status, payload);
  }

  return payload as T;
}

export const api = {
  get<T>(path: string): Promise<T> {
    return request<T>(path);
  },

  post<T>(path: string, body?: unknown): Promise<T> {
    const init: RequestInit = { method: 'POST' };

    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }

    return request<T>(path, init);
  },
};
