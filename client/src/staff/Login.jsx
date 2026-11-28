import { useState } from 'react';
import { api } from '../api.js';
import { Field } from '../components/ui.jsx';

export default function Login({ onSignedIn }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.post('/auth/login', form);
      onSignedIn(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="container page-pad">
      <form className="card login" onSubmit={submit}>
        <p className="eyebrow">Staff workspace</p>
        <h1 className="section-title">Sign in</h1>
        <p className="muted">Staff only. Players can book from the Player view without an account.</p>
        <Field label="Email">{(p) => <input {...p} className="input" type="email" autoComplete="username" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
        <Field label="Password">{(p) => <input {...p} className="input" type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}</Field>
        {error && <p className="alert alert--error" role="alert">{error}</p>}
        <button className="btn btn--primary btn--block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
