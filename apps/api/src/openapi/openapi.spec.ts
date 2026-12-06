import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module.js';
import { buildOpenApiDocument } from './document.js';

describe('public API OpenAPI contract', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, { logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  it('matches the committed public-v1 spec', () => {
    const fixture = JSON.parse(
      readFileSync(resolve(process.cwd(), 'openapi/public-v1.json'), 'utf8'),
    ) as unknown;

    expect(buildOpenApiDocument(app)).toEqual(fixture);
  });

  it('only publishes the intended v1 paths', () => {
    const paths = Object.keys(buildOpenApiDocument(app).paths);

    expect(paths.every((path) => path.startsWith('/api/v1'))).toBe(true);
    expect(paths).toContain('/api/v1/invoices');
    expect(paths).toContain('/api/v1/invoices/{invoiceId}');
    expect(paths).toContain('/api/v1/reports/profit-and-loss');
  });
});
