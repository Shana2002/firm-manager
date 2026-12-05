import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ApiError, api } from '../lib/api';
import { roleLabel } from '../lib/roles';
import type { InvitationDetails } from '../lib/types';

interface AcceptInvitationProps {
  token: string;
  session: Session;
  onAccepted: () => void;
  onCancel: () => void;
  onSignOut: () => void;
}

function invitationError(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return 'This invitation is invalid, expired, or was sent to a different email address. Sign out and sign in with the invited account.';
  }

  return error instanceof Error ? error.message : 'Could not load the invitation';
}

export function AcceptInvitation({
  token,
  session,
  onAccepted,
  onCancel,
  onSignOut,
}: AcceptInvitationProps) {
  const [details, setDetails] = useState<InvitationDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    api
      .get<InvitationDetails>(`/invitations/${token}`)
      .then((result) => {
        if (!cancelled) {
          setDetails(result);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(invitationError(loadError));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleAccept() {
    setBusy(true);
    setError(null);

    try {
      await api.post(`/invitations/${token}/accept`);
      onAccepted();
    } catch (acceptError) {
      setError(invitationError(acceptError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-card">
        <p className="eyebrow">Invitation</p>

        {loading ? <div className="loading-card">Checking invitation…</div> : null}

        {!loading && details ? (
          <>
            <h1>Join {details.organizationName}</h1>
            <p className="lede">
              {details.firmName} invited <strong>{details.emailMasked}</strong> to join as{' '}
              {roleLabel(details.role)}.
            </p>
            <div className="notice notice-warn">
              Signed in as {session.user.email}. This invitation expires{' '}
              {new Date(details.expiresAt).toLocaleString()}.
            </div>
          </>
        ) : null}

        {!loading && !details ? <h1>Invitation unavailable</h1> : null}
        {error ? <div className="notice notice-error">{error}</div> : null}

        {!loading && details ? (
          <div className="inline-actions">
            <button
              type="button"
              className="button-primary"
              onClick={() => void handleAccept()}
              disabled={busy}
            >
              {busy ? 'Accepting…' : 'Accept invitation'}
            </button>
            <button type="button" className="button-ghost" onClick={onCancel} disabled={busy}>
              Not now
            </button>
          </div>
        ) : null}

        <button type="button" className="button-link" onClick={onSignOut} disabled={busy}>
          Sign in with a different account
        </button>
      </section>
    </main>
  );
}
