import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { MembershipRole } from '@firmmanger/shared';
import { api } from '../lib/api';
import { roleLabel } from '../lib/roles';
import type { Invitation } from '../lib/types';

interface TeamPanelProps {
  organizationId: string;
  role: MembershipRole;
}

interface CreatedInvitation {
  invitationId: string;
  token: string;
}

function inviteLinkFor(token: string): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('invite', token);

  return url.toString();
}

function formatDate(value: string): string {
  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function TeamPanel({ organizationId, role }: TeamPanelProps) {
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [now, setNow] = useState(0);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MembershipRole>('org_user');
  const [inviteLink, setInviteLink] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isFirmOwner = role === 'firm_owner';
  const assignableRoles: MembershipRole[] = isFirmOwner
    ? ['firm_owner', 'firm_accountant', 'org_admin', 'org_user']
    : ['org_user'];

  const loadInvitations = useCallback(async () => {
    try {
      const rows = await api.get<Invitation[]>(`/organizations/${organizationId}/invitations`);
      setInvitations(rows);
      setNow(Date.now());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load invitations');
    }
  }, [organizationId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadInvitations();
  }, [loadInvitations]);

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setBusy('invite');
    setError(null);
    setNotice(null);
    setInviteLink('');

    try {
      const created = await api.post<CreatedInvitation>(
        `/organizations/${organizationId}/invitations`,
        { email: email.trim(), role: inviteRole },
      );
      setInviteLink(inviteLinkFor(created.token));
      setEmail('');
      setNotice('Invitation created. Copy the link now — it will not be shown again.');
      await loadInvitations();
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : 'Could not create invitation');
    } finally {
      setBusy(null);
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setNotice('Invitation link copied.');
    } catch {
      setNotice('Copy the link manually from the field above.');
    }
  }

  async function handleRevoke(invitation: Invitation) {
    if (!window.confirm(`Revoke the invitation for ${invitation.email}?`)) {
      return;
    }

    setBusy(invitation.id);
    setError(null);
    setNotice(null);

    try {
      await api.post(`/invitations/${invitation.id}/revoke`);
      setNotice('Invitation revoked.');
      await loadInvitations();
    } catch (revokeError) {
      setError(revokeError instanceof Error ? revokeError.message : 'Could not revoke invitation');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      {error ? <div className="notice notice-error">{error}</div> : null}
      {notice ? <div className="notice notice-ok">{notice}</div> : null}

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Team</p>
            <h2>Invite someone</h2>
          </div>
          <span className="badge">{roleLabel(role)}</span>
        </div>
        <p className="muted">
          The invitation link works only for the invited email address. Send it yourself; email
          delivery is not wired up yet.
        </p>
        <form className="form-grid three" onSubmit={(event) => void handleInvite(event)}>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="person@example.com"
              required
              disabled={busy !== null}
            />
          </label>
          <label className="field">
            <span>Role</span>
            <select
              value={inviteRole}
              onChange={(event) => setInviteRole(event.target.value as MembershipRole)}
              disabled={busy !== null}
            >
              {assignableRoles.map((assignable) => (
                <option key={assignable} value={assignable}>
                  {roleLabel(assignable)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="button-primary" disabled={busy !== null}>
            {busy === 'invite' ? 'Creating…' : 'Create invitation'}
          </button>
        </form>

        {inviteLink ? (
          <div className="invite-link">
            <label className="field">
              <span>One-time invitation link</span>
              <input
                className="mono"
                value={inviteLink}
                readOnly
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            <button type="button" className="button-ghost" onClick={() => void handleCopy()}>
              Copy link
            </button>
          </div>
        ) : null}
      </section>

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Pending</p>
            <h2>Invitations</h2>
          </div>
          <span className="badge">{invitations.length}</span>
        </div>
        <div className="table-wrap tight">
          <table>
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Expires</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {invitations.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-cell">
                    No pending invitations.
                  </td>
                </tr>
              ) : (
                invitations.map((invitation) => {
                  const expired = new Date(invitation.expiresAt).getTime() <= now;
                  const canRevoke = isFirmOwner || invitation.role === 'org_user';

                  return (
                    <tr key={invitation.id}>
                      <td>{invitation.email}</td>
                      <td>{roleLabel(invitation.role)}</td>
                      <td className="mono">{formatDate(invitation.expiresAt)}</td>
                      <td>
                        <span className={expired ? 'status-closed' : 'status-open'}>
                          {expired ? 'Expired' : 'Pending'}
                        </span>
                      </td>
                      <td>
                        {canRevoke ? (
                          <button
                            type="button"
                            className="button-small"
                            onClick={() => void handleRevoke(invitation)}
                            disabled={busy !== null}
                          >
                            {busy === invitation.id ? 'Revoking…' : 'Revoke'}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
