import { HttpAdapterHost } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json } from 'express';
import { ApiErrorFilter } from './public-api/api-error.filter.js';
import { buildOpenApiDocument } from './openapi/document.js';

export function configureApp(app: NestExpressApplication): void {
  app.use(json({ limit: '2mb' }));

  app.enableCors({
    origin: [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:8081',
      'http://127.0.0.1:8081',
    ],
  });

  SwaggerModule.setup('api/v1/docs', app, buildOpenApiDocument(app));
  app.useGlobalFilters(new ApiErrorFilter(app.get(HttpAdapterHost)));
}
