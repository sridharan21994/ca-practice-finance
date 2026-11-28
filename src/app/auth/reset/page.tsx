'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

export default function ResetPasswordPage() {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const password = String(fd.get('password'));
    if (password !== String(fd.get('confirm'))) return setMsg('The two passwords do not match');
    setBusy(true);
    const { error } = await supabaseBrowser().auth.updateUser({ password });
    setBusy(false);
    if (error) return setMsg(error.message.includes('session') ? 'This reset link has expired. Request a new one from the login page.' : error.message);
    router.replace('/');
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold text-brand">Set a new password</h1>
        <input name="password" type="password" required minLength={8} placeholder="New password (8+ characters)" autoComplete="new-password" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
        <input name="confirm" type="password" required minLength={8} placeholder="Repeat new password" autoComplete="new-password" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
        <button disabled={busy} className="w-full rounded-md bg-brand py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save password'}</button>
        {msg && <p className="text-sm text-red-700">{msg}</p>}
      </form>
    </main>
  );
}
