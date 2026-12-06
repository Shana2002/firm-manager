import { describe, expect, it } from 'vitest';
import { generateApiKey, hashApiKey } from './api-key.js';

describe('API key generation', () => {
  it('creates a prefixed key and matching SHA-256 hash', () => {
    const generated = generateApiKey();

    expect(generated.key).toMatch(/^fmk_[a-f0-9]{12}_[A-Za-z0-9_-]+$/);
    expect(generated.prefix).toMatch(/^fmk_[a-f0-9]{12}$/);
    expect(generated.key.startsWith(`${generated.prefix}_`)).toBe(true);
    expect(generated.hash).toBe(hashApiKey(generated.key));
    expect(generated.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('generates different keys each time', () => {
    expect(generateApiKey().key).not.toBe(generateApiKey().key);
  });
});
