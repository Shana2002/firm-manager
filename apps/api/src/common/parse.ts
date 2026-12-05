import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

export function parseOrBadRequest<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);

  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join('.');
    const message = issue?.message ?? 'Invalid request';

    throw new BadRequestException(field ? `${field}: ${message}` : message);
  }

  return result.data;
}
