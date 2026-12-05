import { z } from 'zod';

export const membershipRoleSchema = z.enum([
  'firm_owner',
  'firm_accountant',
  'org_admin',
  'org_user',
]);

export type MembershipRole = z.infer<typeof membershipRoleSchema>;

export const createInvitationSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: membershipRoleSchema,
});

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
