import { useState, type FormEvent } from 'react';
import { APP_NAME } from '@firmmanger/shared';
import { supabase } from '../lib/supabase';

interface LoginScreenProps {
  configured: boolean;
  invited?: boolean;
}

export function LoginScreen({ configured, invited = false }: LoginScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setInfo(null);

    if (!supabase) {
      setError('Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to enable login.');
      return;
    }

    setBusy(true);

    try {
      const result =
        mode === 'signin'
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({ email, password });

      if (result.error) {
        setError(result.error.message);
        return;
      }

      if (mode === 'signup' && !result.data.session) {
        setInfo('Account created. Check your email to confirm, then sign in.');
        setMode('signin');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-card">
        <p className="eyebrow">Accountant workspace</p>
        <h1>{APP_NAME}</h1>
        <p className="lede">
          Sign in to manage organizations, opening balances, vouchers, and the books.
        </p>

        {invited ? (
          <div className="notice notice-warn">
            You have been invited to an organization. Sign in or create an account with the email
            address that received the invitation.
          </div>
        ) : null}

        {!configured ? (
          <div className="notice notice-warn">
            Supabase auth is not configured. Set <code>VITE_SUPABASE_URL</code> and{' '}
            <code>VITE_SUPABASE_ANON_KEY</code> in the root <code>.env</code>.
          </div>
        ) : null}

        {error ? <div className="notice notice-error">{error}</div> : null}
        {info ? <div className="notice notice-ok">{info}</div> : null}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
              disabled={!configured || busy}
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              minLength={6}
              required
              disabled={!configured || busy}
            />
          </label>
          <button type="submit" className="button-primary" disabled={!configured || busy}>
            {busy ? 'Working…' : mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <button
          type="button"
          className="button-link"
          onClick={() => {
            setMode(mode === 'signin' ? 'signup' : 'signin');
            setError(null);
            setInfo(null);
          }}
          disabled={!configured || busy}
        >
          {mode === 'signin' ? 'Need an account? Create one' : 'Already have an account? Sign in'}
        </button>
      </section>
    </main>
  );
}
