import type { MembershipRole } from '@firmmanger/shared';

export const roleLabels: Record<MembershipRole, string> = {
  firm_owner: 'Firm owner',
  firm_accountant: 'Firm accountant',
  org_admin: 'Organization admin',
  org_user: 'Organization user',
};

export function roleLabel(role: MembershipRole): string {
  return roleLabels[role];
}
