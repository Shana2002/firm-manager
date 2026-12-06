import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { PublicApiModule } from '../public-api/public-api.module.js';

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Firm Manager Public API')
    .setDescription('Organization-scoped accounting API for external applications.')
    .setVersion('1.0.0')
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'X-API-Key',
        description: 'Organization-scoped API key created in Developer settings.',
      },
      'apiKey',
    )
    .build();

  return SwaggerModule.createDocument(app, config, {
    include: [PublicApiModule],
  });
}
