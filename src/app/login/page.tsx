'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiJson } from '@/components/format';

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('ops');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await apiJson<{ ok?: boolean }>('/api/auth/session', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Invalid username or password');
      return;
    }
    router.push('/ops');
    router.refresh();
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="row">
          <span className="logo-mark" style={{ background: 'linear-gradient(135deg,#0b6b5e,#2dd4bf)' }}>
            DN
          </span>
          <strong>Dellivery NDR Rescue</strong>
        </div>
        <h1>Ops console sign in</h1>
        <p className="muted small">
          For the rescue desk team. Customer chat links don&apos;t need a login.
        </p>
        <div className="field">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            className="input"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus
          />
        </div>
        {error && (
          <div className="alert alert-error" style={{ marginTop: 12 }} role="alert">
            {error}
          </div>
        )}
        <button className="btn btn-primary btn-block" style={{ marginTop: 18 }} disabled={busy} type="submit">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="demo-creds">
          <strong>Demo login:</strong> <span className="mono">ops</span> /{' '}
          <span className="mono">dellivery-demo</span>
          <br />
          Override with <span className="mono">OPS_USERNAME</span> and <span className="mono">OPS_PASSWORD</span>.
        </div>
        <div className="row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
          <Link href="/" className="small">
            ← Home
          </Link>
          <Link href="/chat" className="small">
            Customer chat
          </Link>
        </div>
      </form>
    </div>
  );
}
