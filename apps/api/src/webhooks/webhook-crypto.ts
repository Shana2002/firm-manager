import { Injectable, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  tag: string;
}

@Injectable()
export class WebhookCrypto {
  private readonly logger = new Logger('WebhookCrypto');
  private readonly key: Buffer | null;

  constructor() {
    const configured = process.env.WEBHOOK_ENCRYPTION_KEY;
    const decoded = configured ? Buffer.from(configured, 'base64') : Buffer.alloc(0);

    if (decoded.length === 32) {
      this.key = decoded;
      return;
    }

    if (process.env.NODE_ENV === 'production') {
      this.key = null;
      this.logger.error(
        'WEBHOOK_ENCRYPTION_KEY must be a base64-encoded 32-byte key; webhook secrets are unavailable',
      );
      return;
    }

    this.key = Buffer.alloc(32, 7);
    this.logger.warn('WEBHOOK_ENCRYPTION_KEY is not configured; using a local-only fallback key');
  }

  private keyOrThrow(): Buffer {
    if (!this.key) {
      throw new Error('WEBHOOK_ENCRYPTION_KEY is not configured');
    }

    return this.key;
  }

  generateSecret(): string {
    return `whsec_${randomBytes(32).toString('base64url')}`;
  }

  encrypt(secret: string): EncryptedSecret {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keyOrThrow(), iv);
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
      ciphertext: ciphertext.toString('base64'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
    };
  }

  decrypt(encrypted: EncryptedSecret): string {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.keyOrThrow(),
      Buffer.from(encrypted.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'));

    return Buffer.concat([
      decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }
}
