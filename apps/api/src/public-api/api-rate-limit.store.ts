import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

export interface RateLimitStore {
  increment(key: string, ttlSeconds: number): Promise<number | null>;
}

export const RATE_LIMIT_STORE = Symbol('RATE_LIMIT_STORE');

@Injectable()
export class RedisRateLimitStore implements RateLimitStore, OnModuleDestroy {
  private readonly logger = new Logger('ApiRateLimit');
  private client: Redis | null = null;
  private readonly url = process.env.REDIS_URL;

  private getClient(): Redis | null {
    if (!this.url) {
      return null;
    }

    if (!this.client) {
      this.client = new Redis(this.url, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 2000,
      });
      this.client.on('error', (error) => {
        this.logger.warn(`Redis rate limiter unavailable: ${error.message}`);
      });
    }

    return this.client;
  }

  async increment(key: string, ttlSeconds: number): Promise<number | null> {
    const client = this.getClient();

    if (!client) {
      return null;
    }

    try {
      const count = await client.incr(key);

      if (count === 1) {
        await client.expire(key, ttlSeconds);
      }

      return count;
    } catch (error) {
      this.logger.warn(
        `Rate limiter failed open: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit().catch(() => undefined);
    }
  }
}
