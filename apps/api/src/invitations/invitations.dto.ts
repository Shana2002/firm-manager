import { createInvitationSchema } from '@firmmanger/shared';
import { z } from 'zod';

export { createInvitationSchema };

export const invitationTokenSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'expected a 64-character hex invitation token');

export const uuidParamSchema = z.string().uuid();
