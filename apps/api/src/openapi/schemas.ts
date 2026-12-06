import type { SchemaObject } from '@nestjs/swagger';
import type { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

/**
 * Converts a shared zod schema into an OpenAPI 3 schema object. Refinements
 * still run in the controllers; this is only the published contract.
 */
export function schemaFor(schema: z.ZodTypeAny): SchemaObject {
  const json = zodToJsonSchema(schema, {
    target: 'openApi3',
    $refStrategy: 'none',
  }) as Record<string, unknown>;
  delete json.$schema;

  return json as SchemaObject;
}
