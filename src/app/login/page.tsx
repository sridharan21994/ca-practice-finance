'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get('email'));
    const password = String(fd.get('password'));
    setBusy(true);
    setMsg(null);
    const sb = supabaseBrowser();
    const res = mode === 'in'
      ? await sb.auth.signInWithPassword({ email, password })
      : await sb.auth.signUp({ email, password, options: { data: { full_name: String(fd.get('name') || '') } } });
    setBusy(false);
    if (res.error) return setMsg(res.error.message);
    if (mode === 'up' && !res.data.session) return setMsg('Check your email to confirm the account, then sign in.');
    router.replace('/');
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold text-brand">Practice Finance</h1>
        <p className="text-sm text-slate-600">{mode === 'in' ? 'Sign in to continue.' : 'The first account becomes the admin. Later accounts need the admin’s approval.'}</p>
        {mode === 'up' && <input name="name" placeholder="Full name" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />}
        <input name="email" type="email" required placeholder="Email" autoComplete="email" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
        <input name="password" type="password" required minLength={8} placeholder="Password (8+ characters)" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
        <button disabled={busy} className="w-full rounded-md bg-brand py-2 text-sm font-medium text-white disabled:opacity-50">
          {busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </button>
        {msg && <p className="text-sm text-red-700">{msg}</p>}
        <button type="button" onClick={() => setMode(mode === 'in' ? 'up' : 'in')} className="text-sm text-brand underline">
          {mode === 'in' ? 'Create an account' : 'I already have an account'}
        </button>
      </form>
    </main>
  );
}
