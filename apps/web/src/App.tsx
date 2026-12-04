import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AccountantDashboard } from './components/AccountantDashboard';
import { LoginScreen } from './components/LoginScreen';
import { supabase } from './lib/supabase';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);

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

  if (!session) {
    return <LoginScreen configured={Boolean(supabase)} />;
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
