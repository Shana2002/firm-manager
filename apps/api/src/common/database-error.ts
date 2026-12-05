import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';

const UNAVAILABLE_CODES = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '57P01',
  '57P02',
  '57P03',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
]);

const BAD_REQUEST_CODES = new Set(['22P02', '22003', '22007', '22008', '22023', '23503', '23514']);

function databaseCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const code = (error as { code?: unknown }).code;

  return typeof code === 'string' ? code : null;
}

/**
 * Converts known Postgres/node-postgres failures into HTTP errors instead of
 * letting Nest turn them into an opaque 500. Unknown errors are left alone so
 * genuine bugs still surface as 500s.
 */
export function throwDatabaseHttpError(error: unknown): void {
  const code = databaseCode(error);

  if (!code) {
    return;
  }

  const message =
    typeof (error as { message?: unknown }).message === 'string' &&
    (error as { message: string }).message
      ? (error as { message: string }).message
      : 'Database request failed';

  if (code === '42501') {
    throw new ForbiddenException('You do not have permission to perform this action');
  }

  if (code === 'P0001') {
    throw new BadRequestException(message);
  }

  if (code === '23505' || code === '23P01' || code === '55000') {
    throw new ConflictException(message);
  }

  if (BAD_REQUEST_CODES.has(code)) {
    throw new BadRequestException(message);
  }

  if (UNAVAILABLE_CODES.has(code)) {
    throw new ServiceUnavailableException('The accounting database is unavailable');
  }
}
