'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import TopBar from '@/components/TopBar';
import { useAuth } from '@/components/AuthProvider';
import { api } from '@/lib/api';

function safeNext(value) {
  // Only allow same-site relative paths (no open redirects).
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/match/?id=demo';
}

function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { signIn } = useAuth();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get('next'));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = mode === 'signup' ? form : { email: form.email, password: form.password };
      const res = await api(`/api/auth/${mode}`, { method: 'POST', body });
      signIn(res);
      router.push(next);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <main id="main" className="container narrow">
      <div className="card">
        <h1>{mode === 'login' ? 'Welcome back' : 'Join the match'}</h1>
        <div className="segmented" role="group" aria-label="Choose login or sign up">
          <button type="button" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>
            Log in
          </button>
          <button type="button" aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>
            Sign up
          </button>
        </div>
        <form onSubmit={submit} className="form" noValidate={false}>
          {mode === 'signup' && (
            <label>
              Display name
              <input value={form.name} onChange={set('name')} required maxLength={40} autoComplete="nickname" />
            </label>
          )}
          <label>
            Email
            <input type="email" value={form.email} onChange={set('email')} required autoComplete="email" />
          </label>
          <label>
            Password
            <input
              type="password"
              value={form.password}
              onChange={set('password')}
              required
              minLength={6}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              aria-describedby={mode === 'signup' ? 'pw-help' : undefined}
            />
          </label>
          {mode === 'signup' && (
            <p id="pw-help" className="small muted">
              At least 6 characters.
            </p>
          )}
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
        </form>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <>
      <TopBar />
      <Suspense fallback={<main id="main" className="container narrow card">Loading…</main>}>
        <LoginForm />
      </Suspense>
    </>
  );
}
