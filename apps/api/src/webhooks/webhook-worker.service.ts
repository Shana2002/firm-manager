import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { withServiceRole } from '../common/with-role.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import { WebhookDispatcher } from './webhook-dispatcher.service.js';
import type { PendingDeliveryRow } from './webhook.types.js';

const QUEUE_NAME = 'webhooks';
const RELAY_INTERVAL_MS = 2000;

function enabled(): boolean {
  if (process.env.NODE_ENV === 'test') {
    return false;
  }

  return process.env.WEBHOOK_WORKER_ENABLED !== 'false';
}

function retryAttempts(): number {
  const parsed = Number(process.env.WEBHOOK_RETRY_ATTEMPTS ?? 6);

  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 6;
}

function workerConcurrency(): number {
  const parsed = Number(process.env.WEBHOOK_WORKER_CONCURRENCY ?? 5);

  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 5;
}

@Injectable()
export class WebhookWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('WebhookWorker');
  private queue: Queue | null = null;
  private worker: Worker | null = null;
  private queueConnection: Redis | null = null;
  private workerConnection: Redis | null = null;
  private timer: NodeJS.Timeout | null = null;
  private relaying = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly dispatcher: WebhookDispatcher,
  ) {}

  onModuleInit(): void {
    if (!enabled()) {
      return;
    }

    const redisUrl = process.env.REDIS_URL;

    if (!redisUrl) {
      this.logger.warn('REDIS_URL is not configured; webhook delivery worker is disabled');
      return;
    }

    this.queueConnection = this.createRedis(redisUrl);
    this.workerConnection = this.createRedis(redisUrl);
    this.queue = new Queue(QUEUE_NAME, { connection: this.queueConnection });
    this.worker = new Worker(
      QUEUE_NAME,
      async (job) => {
        const deliveryId = (job.data as { deliveryId?: unknown }).deliveryId;

        if (typeof deliveryId !== 'string') {
          return;
        }

        const maxAttempts = job.opts.attempts ?? retryAttempts();
        await this.dispatcher.deliver(deliveryId, job.attemptsMade + 1, maxAttempts);
      },
      {
        connection: this.workerConnection,
        concurrency: workerConcurrency(),
      },
    );

    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Webhook job ${job?.id ?? 'unknown'} failed: ${error.message}`);
    });
    this.worker.on('error', (error) => {
      this.logger.warn(`Webhook worker connection error: ${error.message}`);
    });

    this.timer = setInterval(() => {
      void this.relay();
    }, RELAY_INTERVAL_MS);
    this.logger.log('Webhook delivery worker started');
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    await this.worker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
    await this.workerConnection?.quit().catch(() => undefined);
    await this.queueConnection?.quit().catch(() => undefined);
  }

  private createRedis(url: string): Redis {
    const connection = new Redis(url, {
      maxRetriesPerRequest: null,
    });
    connection.on('error', (error) => {
      this.logger.warn(`Webhook Redis connection error: ${error.message}`);
    });

    return connection;
  }

  private async relay(): Promise<void> {
    if (this.relaying || !this.queue) {
      return;
    }

    this.relaying = true;

    try {
      const result = await withServiceRole(this.pool, 'firmmanger_webhook_worker', (client) =>
        client.query<PendingDeliveryRow>(
          `select id
             from public.webhook_deliveries
             where status = 'pending'
                or (status = 'delivering' and updated_at < now() - interval '5 minutes')
             order by created_at
             limit 50`,
        ),
      );
      const attempts = retryAttempts();

      for (const row of result.rows) {
        await this.queue.add(
          'deliver',
          { deliveryId: row.id },
          {
            jobId: row.id,
            attempts,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: true,
            removeOnFail: { age: 86_400, count: 1000 },
          },
        );
      }
    } catch (error) {
      this.logger.warn(
        `Webhook relay failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      this.relaying = false;
    }
  }
}
