'use client';
import { useRef, useState, useTransition } from 'react';
import { commitStatement, previewStatement, type PreviewData } from '../actions';
import { formatINR } from '@/lib/domain/money';
import { formatDate } from '@/lib/domain/dates';

const PARSER: Record<string, string> = {
  spreadsheet: 'Spreadsheet', 'icici-pdf': 'ICICI PDF layout', 'generic-pdf': 'PDF (column reader)', 'ai-pdf': 'PDF (AI extraction)',
};

export function ImportStatement({ accounts }: { accounts: { id: number; label: string; bank_name: string }[] }) {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const read = () => start(async () => {
    setMsg(null); setPreview(null);
    const r = await previewStatement(null, new FormData(form.current!));
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) setPreview(r.data as PreviewData);
  });
  const commit = () => start(async () => {
    const r = await commitStatement(null, new FormData(form.current!));
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setPreview(null); form.current?.reset(); }
  });

  const cls = 'rounded-md border border-slate-300 px-2 py-1.5 text-sm';
  return (
    <div>
      <form ref={form} onSubmit={(e) => { e.preventDefault(); read(); }} onChange={() => setPreview(null)} className="flex flex-wrap items-end gap-3">
        <label className="text-sm"><span className="mb-1 block text-xs text-slate-600">Account</span>
          <select name="account_id" required className={cls} defaultValue="">
            <option value="" disabled>Choose…</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label} ({a.bank_name})</option>)}
          </select>
        </label>
        <label className="text-sm"><span className="mb-1 block text-xs text-slate-600">Statement (PDF, .xlsx or .csv)</span>
          <input type="file" name="file" required accept=".pdf,.xlsx,.csv" className="text-sm" />
        </label>
        <label className="text-sm"><span className="mb-1 block text-xs text-slate-600">PDF password (if any)</span>
          <input type="password" name="password" autoComplete="off" className={cls} />
        </label>
        <button disabled={pending} className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {pending && !preview ? 'Reading…' : 'Read file'}
        </button>
      </form>
      {msg && <p className={`mt-3 text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
      {preview && (
        <div className="mt-4">
          <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 rounded-md bg-slate-50 p-3 text-sm">
            <span>Read with: <b>{PARSER[preview.parser] ?? preview.parser}</b></span>
            <span>Credits <b>{formatINR(preview.credits)}</b></span>
            <span>Debits <b>{formatINR(preview.debits)}</b></span>
            {preview.opening != null && <span>Opening <b>{formatINR(preview.opening)}</b></span>}
            {preview.closing != null && <span>Closing <b>{formatINR(preview.closing)}</b></span>}
            <span className={preview.balanceVerified ? 'text-emerald-700' : 'text-amber-700'}>
              {preview.balanceVerified ? '✓ Running balance reconciles' : 'Running balance not verified'}
            </span>
          </div>
          {preview.warnings.map((w) => <p key={w} className="mb-2 text-sm text-amber-700">{w}</p>)}
          <div className="max-h-[28rem] overflow-auto rounded border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="text-left text-xs uppercase text-slate-500">
                  <th className="px-2 py-2">Date</th><th className="px-2 py-2">Narration</th><th className="px-2 py-2 text-right">Amount</th>
                  <th className="px-2 py-2 text-right">Balance</th><th className="px-2 py-2">Will match</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map((r, i) => (
                  <tr key={i} className={r.duplicate ? 'text-slate-400 line-through' : ''}>
                    <td className="whitespace-nowrap px-2 py-1">{formatDate(r.date)}</td>
                    <td className="px-2 py-1">{r.narration}</td>
                    <td className={`whitespace-nowrap px-2 py-1 text-right tabular-nums ${r.amount > 0 ? 'text-emerald-700' : ''}`}>{formatINR(r.amount)}</td>
                    <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums">{r.balance == null ? '' : formatINR(r.balance)}</td>
                    <td className="px-2 py-1 text-xs">{r.duplicate ? 'Already imported' : r.autoMatch ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button onClick={commit} disabled={pending || !preview.newRows} className="mt-3 rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
            {pending ? 'Importing…' : `Import ${preview.newRows} new transactions`}
          </button>
        </div>
      )}
    </div>
  );
}
