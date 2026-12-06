import { createHash, randomBytes } from 'node:crypto';

export interface GeneratedApiKey {
  key: string;
  prefix: string;
  hash: string;
}

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function generateApiKey(): GeneratedApiKey {
  const prefix = `fmk_${randomBytes(6).toString('hex')}`;
  const secret = randomBytes(32).toString('base64url');
  const key = `${prefix}_${secret}`;

  return { key, prefix, hash: hashApiKey(key) };
}
