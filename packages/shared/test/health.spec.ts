import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from '../src/health.js';

describe('healthResponseSchema', () => {
  it('accepts the API health response', () => {
    expect(healthResponseSchema.parse({ status: 'ok', app: 'Firm Manager' })).toEqual({
      status: 'ok',
      app: 'Firm Manager',
    });
  });

  it('rejects an unhealthy status', () => {
    expect(() => healthResponseSchema.parse({ status: 'down', app: 'Firm Manager' })).toThrow();
  });
});
