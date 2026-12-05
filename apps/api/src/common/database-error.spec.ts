import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { throwDatabaseHttpError } from './database-error.js';

describe('throwDatabaseHttpError', () => {
  it('maps a raised business rule to a 400 with the database message', () => {
    expect(() => throwDatabaseHttpError({ code: 'P0001', message: 'period is closed' })).toThrow(
      BadRequestException,
    );
    expect(() => throwDatabaseHttpError({ code: 'P0001', message: 'period is closed' })).toThrow(
      'period is closed',
    );
  });

  it('maps an invalid parameter raised by an RPC to a 400', () => {
    expect(() =>
      throwDatabaseHttpError({ code: '22023', message: 'period or fiscal year is closed' }),
    ).toThrow(BadRequestException);
  });

  it('maps an RLS permission denial to a 403 without leaking details', () => {
    expect(() =>
      throwDatabaseHttpError({ code: '42501', message: 'permission denied for table accounts' }),
    ).toThrow(ForbiddenException);
  });

  it('maps duplicate and exclusion conflicts to a 409', () => {
    expect(() => throwDatabaseHttpError({ code: '23505', message: 'duplicate key' })).toThrow(
      ConflictException,
    );
    expect(() =>
      throwDatabaseHttpError({ code: '23P01', message: 'fiscal years overlap' }),
    ).toThrow(ConflictException);
  });

  it('maps unusable connections to a 503', () => {
    expect(() => throwDatabaseHttpError({ code: '57P01', message: 'shutdown' })).toThrow(
      ServiceUnavailableException,
    );
    expect(() => throwDatabaseHttpError({ code: 'ECONNRESET', message: 'reset' })).toThrow(
      ServiceUnavailableException,
    );
  });

  it('leaves unknown errors for the default 500 path', () => {
    expect(() => throwDatabaseHttpError(new Error('bug'))).not.toThrow();
    expect(() => throwDatabaseHttpError({ code: 'XX000', message: 'internal' })).not.toThrow();
  });
});
