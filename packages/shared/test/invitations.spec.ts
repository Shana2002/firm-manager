import { describe, expect, it } from 'vitest';
import { createInvitationSchema } from '../src/invitations.js';

describe('createInvitationSchema', () => {
  it('normalizes the invitee email and accepts a valid role', () => {
    expect(
      createInvitationSchema.parse({ email: '  Admin@Example.COM ', role: 'org_admin' }),
    ).toEqual({ email: 'admin@example.com', role: 'org_admin' });
  });

  it('rejects an unknown role', () => {
    expect(() =>
      createInvitationSchema.parse({ email: 'admin@example.com', role: 'owner' }),
    ).toThrow();
  });

  it('rejects an invalid email', () => {
    expect(() =>
      createInvitationSchema.parse({ email: 'not-an-email', role: 'org_user' }),
    ).toThrow();
  });
});
