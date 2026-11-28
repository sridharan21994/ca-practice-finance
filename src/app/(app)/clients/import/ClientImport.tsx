'use client';
import { useRef, useState, useTransition } from 'react';
import { importClients, previewClients } from './actions';
import type { ClientImportRow } from '@/lib/domain/client-import';

export function ClientImport() {
  const form = useRef<HTMLFormElement>(null);
  const [rows, setRows] = useState<ClientImportRow[] | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const preview = () => start(async () => {
    const r = await previewClients(null, new FormData(form.current!));
    setMsg({ ok: r.ok, text: r.message });
    setRows(r.ok ? (r.data as ClientImportRow[]) : null);
  });
  const commit = () => start(async () => {
    const r = await importClients(null, new FormData(form.current!));
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setRows(null); form.current?.reset(); }
  });
  return (
    <div>
      <form ref={form} onSubmit={(e) => { e.preventDefault(); preview(); }} onChange={() => setRows(null)} className="flex flex-wrap items-end gap-3">
        <input type="file" name="file" accept=".xlsx,.csv" required className="text-sm" />
        <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm">Check file</button>
      </form>
      {msg && <p className={`mt-3 text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
      {rows && (
        <>
          <div className="mt-3 max-h-96 overflow-auto rounded border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white text-left text-xs uppercase text-slate-500">
                <tr><th className="px-2 py-2">Row</th><th className="px-2 py-2">Client</th><th className="px-2 py-2">TDS</th><th className="px-2 py-2">Service</th><th className="px-2 py-2">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.row} className={r.error ? 'text-slate-400' : ''}>
                    <td className="px-2 py-1">{r.row}</td><td className="px-2 py-1">{r.name}</td><td className="px-2 py-1">{r.tds_applicable ? 'Yes' : ''}</td>
                    <td className="px-2 py-1">{r.service ? `${r.service.service} · ${r.service.frequency} · ₹${r.service.fee_per_cycle} from ${r.service.start_month.slice(0, 7)}` : '—'}</td>
                    <td className={`px-2 py-1 ${r.error ? 'text-red-700' : 'text-emerald-700'}`}>{r.error ?? 'Ready'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button onClick={commit} disabled={pending || !rows.some((r) => !r.error)} className="mt-3 rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
            {pending ? 'Importing…' : `Import ${rows.filter((r) => !r.error).length} clients`}
          </button>
        </>
      )}
    </div>
  );
}
