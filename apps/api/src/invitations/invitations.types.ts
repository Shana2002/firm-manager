import type { MembershipRole } from '@firmmanger/shared';

export interface CreatedInvitation {
  invitationId: string;
  token: string;
}

export interface InvitationSummary {
  id: string;
  email: string;
  role: MembershipRole;
  expiresAt: string;
  createdAt: string;
}

export interface InvitationDetails {
  firmName: string;
  organizationName: string;
  role: MembershipRole;
  emailMasked: string;
  expiresAt: string;
}
