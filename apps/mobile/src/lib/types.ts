import type { MembershipRole } from '@firmmanger/shared';

export type { MembershipRole };

export interface Organization {
  id: string;
  firmId: string;
  firmName: string;
  name: string;
  currency: string;
  status: string;
  role: MembershipRole;
}
