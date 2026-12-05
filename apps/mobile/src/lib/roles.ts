import type { MembershipRole } from './types';

const labels: Record<MembershipRole, string> = {
  firm_owner: 'Firm owner',
  firm_accountant: 'Firm accountant',
  org_admin: 'Organization admin',
  org_user: 'Organization user',
};

export function roleLabel(role: MembershipRole): string {
  return labels[role];
}
