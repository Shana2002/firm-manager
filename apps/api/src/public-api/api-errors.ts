import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';
import type { ApiErrorDetail } from './public-api.types.js';

export class ApiValidationException extends BadRequestException {
  readonly details: ApiErrorDetail[];

  constructor(details: ApiErrorDetail[]) {
    super(details[0]?.message ?? 'Invalid request');
    this.details = details;
  }
}

export function parseOrApiError<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);

  if (!result.success) {
    throw new ApiValidationException(
      result.error.issues.map((issue) => ({
        ...(issue.path.length > 0 ? { field: issue.path.join('.') } : {}),
        message: issue.message,
      })),
    );
  }

  return result.data;
}

export function apiErrorCode(status: number): string {
  switch (status) {
    case 400:
      return 'invalid_request';
    case 401:
      return 'unauthenticated';
    case 403:
      return 'forbidden';
    case 404:
      return 'not_found';
    case 409:
      return 'conflict';
    case 429:
      return 'rate_limited';
    case 503:
      return 'unavailable';
    default:
      return status >= 500 ? 'internal_error' : 'request_failed';
  }
}
