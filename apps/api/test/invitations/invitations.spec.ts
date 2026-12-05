import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InvitationsService } from '../../src/invitations/invitations.service.js';
import { closeFixture, createFixture, createUser, type TestFixture } from '../posting/helpers.js';

describe('invitation service', () => {
  let fixture: TestFixture;
  let invitations: InvitationsService;

  beforeAll(async () => {
    fixture = await createFixture();
    invitations = new InvitationsService(fixture.appPool);
  });

  afterAll(async () => {
    await closeFixture(fixture);
  });

  it('owner invites an org admin who can read and accept', async () => {
    const invited = await createUser(fixture.pool, 'invited-admin');
    const created = await invitations.create(
      fixture.owner,
      fixture.orgId,
      invited.email,
      'org_admin',
    );

    expect(created.token).toMatch(/^[0-9a-f]{64}$/);

    const details = await invitations.get(invited, created.token);
    expect(details.firmName).toBe('Posting Test Firm');
    expect(details.organizationName).toBe('Posting Test Org');
    expect(details.role).toBe('org_admin');
    expect(details.emailMasked).toMatch(/^i\*\*\*@/);
    expect(details.emailMasked).not.toBe(invited.email);

    await expect(invitations.accept(invited, created.token)).resolves.toBe(fixture.orgId);

    const invitedOrgs = await fixture.service.listOrganizations(invited);
    expect(invitedOrgs.find((organization) => organization.id === fixture.orgId)?.role).toBe(
      'org_admin',
    );

    const ownerOrgs = await fixture.service.listOrganizations(fixture.owner);
    expect(ownerOrgs.find((organization) => organization.id === fixture.orgId)?.role).toBe(
      'firm_owner',
    );
  });

  it('rejects an invitation read and acceptance from a different email', async () => {
    const invited = await createUser(fixture.pool, 'invited-wrong-email');
    const created = await invitations.create(
      fixture.owner,
      fixture.orgId,
      invited.email,
      'org_user',
    );

    await expect(invitations.get(fixture.outsider, created.token)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(invitations.accept(fixture.outsider, created.token)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('does not let an org user create invitations', async () => {
    await expect(
      invitations.create(fixture.orgUser, fixture.orgId, 'someone@test.local', 'org_user'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets an org admin invite only org users', async () => {
    const invited = await createUser(fixture.pool, 'admin-invited-admin');

    await expect(
      invitations.create(fixture.admin, fixture.orgId, invited.email, 'org_admin'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      invitations.create(fixture.admin, fixture.orgId, invited.email, 'org_user'),
    ).resolves.toMatchObject({ invitationId: expect.any(String) });
  });

  it('revoked invitations cannot be read or accepted', async () => {
    const invited = await createUser(fixture.pool, 'invited-revoked');
    const created = await invitations.create(
      fixture.owner,
      fixture.orgId,
      invited.email,
      'org_user',
    );

    await invitations.revoke(fixture.owner, created.invitationId);

    await expect(invitations.get(invited, created.token)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(invitations.accept(invited, created.token)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('does not allow an accepted invitation to be replayed', async () => {
    const invited = await createUser(fixture.pool, 'invited-replay');
    const created = await invitations.create(
      fixture.owner,
      fixture.orgId,
      invited.email,
      'org_user',
    );

    await invitations.accept(invited, created.token);

    await expect(invitations.accept(invited, created.token)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('lists pending invitations only for staff and never exposes the token', async () => {
    const invited = await createUser(fixture.pool, 'invited-list');
    const created = await invitations.create(
      fixture.owner,
      fixture.orgId,
      invited.email,
      'org_user',
    );

    const ownerList = await invitations.listPending(fixture.owner, fixture.orgId);
    const row = ownerList.find((invitation) => invitation.id === created.invitationId);

    expect(row).toMatchObject({ email: invited.email, role: 'org_user' });
    expect(JSON.stringify(ownerList)).not.toContain(created.token);

    const accountantList = await invitations.listPending(fixture.accountant, fixture.orgId);
    expect(Array.isArray(accountantList)).toBe(true);
    await expect(
      invitations.create(fixture.accountant, fixture.orgId, 'x@test.local', 'org_user'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(invitations.listPending(fixture.orgUser, fixture.orgId)).resolves.toEqual([]);
  });
});
