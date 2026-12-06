import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

process.env.WEBHOOK_WORKER_ENABLED = 'false';

async function main(): Promise<void> {
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module.js');
  const { buildOpenApiDocument } = await import('./document.js');

  const app = await NestFactory.create(AppModule, { logger: false });
  const document = buildOpenApiDocument(app);
  await app.close();

  const target = resolve(process.cwd(), 'openapi/public-v1.json');
  const serialized = `${JSON.stringify(document, null, 2)}\n`;
  const write = process.argv.includes('--write');

  if (write) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, serialized, 'utf8');
    process.stdout.write(`Wrote ${target}\n`);
    return;
  }

  let existing: string;

  try {
    existing = readFileSync(target, 'utf8');
  } catch {
    process.stderr.write(`Missing committed OpenAPI spec: ${target}\n`);
    process.exitCode = 1;
    return;
  }

  const matches = JSON.stringify(JSON.parse(existing)) === JSON.stringify(document);

  if (!matches) {
    process.stderr.write(
      'OpenAPI spec is out of date. Run `pnpm --filter @firmmanger/api openapi:generate` and commit the change.\n',
    );
    process.exitCode = 1;
    return;
  }

  process.stdout.write('OpenAPI spec is in sync.\n');
}

void main();
