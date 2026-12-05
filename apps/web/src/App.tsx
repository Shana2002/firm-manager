import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AcceptInvitation } from './components/AcceptInvitation';
import { AccountantDashboard } from './components/AccountantDashboard';
import { LoginScreen } from './components/LoginScreen';
import { supabase } from './lib/supabase';

function initialInviteToken(): string | null {
  const token = new URLSearchParams(window.location.search).get('invite');

  return token && /^[0-9a-f]{64}$/.test(token) ? token : null;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);
  const [inviteToken, setInviteToken] = useState(initialInviteToken);

  useEffect(() => {
    if (!supabase) {
      return;
    }

    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (active) {
        setSession(data.session);
        setAuthReady(true);
      }
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  if (!authReady) {
    return (
      <main className="login-shell">
        <div className="loading-card">Loading workspace…</div>
      </main>
    );
  }

  function clearInvitation() {
    setInviteToken(null);
    window.history.replaceState({}, '', window.location.pathname);
  }

  if (!session) {
    return <LoginScreen configured={Boolean(supabase)} invited={Boolean(inviteToken)} />;
  }

  if (inviteToken) {
    return (
      <AcceptInvitation
        token={inviteToken}
        session={session}
        onAccepted={clearInvitation}
        onCancel={clearInvitation}
        onSignOut={() => {
          void supabase?.auth.signOut();
        }}
      />
    );
  }

  return (
    <AccountantDashboard
      session={session}
      onSignOut={() => {
        void supabase?.auth.signOut();
      }}
    />
  );
}
