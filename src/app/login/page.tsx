'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

type Mode = 'in' | 'up' | 'forgot';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>('in');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(params.get('error') ? { ok: false, text: params.get('error')! } : null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get('email'));
    const password = String(fd.get('password') ?? '');
    setBusy(true);
    setMsg(null);
    const sb = supabaseBrowser();
    const callback = `${window.location.origin}/auth/callback`;
    if (mode === 'forgot') {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${callback}?next=/auth/reset` });
      setBusy(false);
      return setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'If that email has an account, a reset link is on its way. Open it on this device.' });
    }
    const res = mode === 'in'
      ? await sb.auth.signInWithPassword({ email, password })
      : await sb.auth.signUp({ email, password, options: { emailRedirectTo: callback, data: { full_name: String(fd.get('name') || '') } } });
    setBusy(false);
    if (res.error) return setMsg({ ok: false, text: res.error.message });
    if (mode === 'up' && !res.data.session) return setMsg({ ok: true, text: 'Check your email to confirm the account, then sign in.' });
    router.replace('/');
    router.refresh();
  }

  const go = (m: Mode) => { setMode(m); setMsg(null); };
  const field = 'w-full rounded-md border border-slate-300 px-3 py-2 text-sm';
  return (
    <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <h1 className="text-lg font-semibold text-brand">Practice Finance</h1>
      <p className="text-sm text-slate-600">
        {mode === 'in' ? 'Sign in to continue.' : mode === 'up' ? 'The first account becomes the admin. Later accounts need the admin’s approval.' : 'Enter your email and we’ll send a link to set a new password.'}
      </p>
      {mode === 'up' && <input name="name" placeholder="Full name" className={field} />}
      <input name="email" type="email" required placeholder="Email" autoComplete="email" className={field} />
      {mode !== 'forgot' && (
        <input name="password" type="password" required minLength={8} placeholder="Password (8+ characters)" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} className={field} />
      )}
      <button disabled={busy} className="w-full rounded-md bg-brand py-2 text-sm font-medium text-white disabled:opacity-50">
        {busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send reset link'}
      </button>
      {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
      <div className="flex justify-between text-sm">
        <button type="button" onClick={() => go(mode === 'up' ? 'in' : 'up')} className="text-brand underline">
          {mode === 'up' ? 'I already have an account' : 'Create an account'}
        </button>
        <button type="button" onClick={() => go(mode === 'forgot' ? 'in' : 'forgot')} className="text-brand underline">
          {mode === 'forgot' ? 'Back to sign in' : 'Forgot password?'}
        </button>
      </div>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Suspense><LoginForm /></Suspense>
    </main>
  );
}
