'use client';
import { useMemo, useState, useTransition } from 'react';
import { computeGst, type GstMode } from '@/lib/domain/billing';
import { formatINR, round2 } from '@/lib/domain/money';
import { createDrafts } from './actions';

export interface PreviewRow {
  engagementId: number; clientName: string; clientCode: string; label: string; frequency: string;
  amount: number; status: 'new' | 'draft_exists' | 'issued' | 'overlap'; reason?: string; intra: boolean;
}

const STATUS: Record<PreviewRow['status'], string> = {
  new: 'Ready', draft_exists: 'Draft exists', issued: 'Already issued', overlap: 'Overlap – review',
};

/**
 * Live billing preview: fees are editable before drafts are created, and the GST option
 * recalculates every total immediately. Nothing is saved until "Create drafts".
 */
export function BillingPreview({ rows, month, gstMode, invoiceDate, gstRate }: {
  rows: PreviewRow[]; month: string; gstMode: GstMode; invoiceDate: string; gstRate: number;
}) {
  const [amounts, setAmounts] = useState(() => Object.fromEntries(rows.map((r) => [r.engagementId, String(r.amount)])));
  const [selected, setSelected] = useState(() => new Set(rows.filter((r) => r.status === 'new').map((r) => r.engagementId)));
  const [saveFee, setSaveFee] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const calc = useMemo(() => rows.map((r) => {
    const a = Number(amounts[r.engagementId]);
    return { r, a, g: computeGst(Number.isFinite(a) ? a : 0, gstMode, gstRate, r.intra) };
  }), [rows, amounts, gstMode, gstRate]);
  const chosen = calc.filter((c) => selected.has(c.r.engagementId));
  const totals = chosen.reduce((t, c) => ({ taxable: t.taxable + c.g.taxable, tax: t.tax + c.g.cgst + c.g.sgst + c.g.igst, total: t.total + c.g.total }), { taxable: 0, tax: 0, total: 0 });

  const toggle = (set: Set<number>, id: number) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };

  function submit() {
    const bad = chosen.find((c) => !Number.isFinite(c.a) || c.a < 0);
    if (bad) return setMsg({ ok: false, text: `Check the amount for ${bad.r.clientName}` });
    setMsg(null);
    start(async () => {
      const res = await createDrafts({
        month, gstMode, invoiceDate,
        rows: chosen.map((c) => ({ engagementId: c.r.engagementId, amount: round2(c.a), saveFee: saveFee.has(c.r.engagementId) })),
      });
      setMsg({ ok: res.ok, text: res.message });
      if (res.ok) setSelected(new Set());
    });
  }

  const readyIds = rows.filter((r) => r.status === 'new').map((r) => r.engagementId);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className="text-brand underline" onClick={() => setSelected(new Set(readyIds))}>Select all ready</button>
        <button type="button" className="text-brand underline" onClick={() => setSelected(new Set())}>Clear</button>
        <span className="text-slate-600">
          {chosen.length} selected · taxable {formatINR(totals.taxable)} · GST {formatINR(totals.tax)} · <b>total {formatINR(totals.total)}</b>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
              <th className="px-2 py-2"></th><th className="px-2 py-2">Client</th><th className="px-2 py-2">Service / period</th>
              <th className="px-2 py-2 text-right">Fee (editable)</th><th className="px-2 py-2">Save as new fee</th>
              <th className="px-2 py-2 text-right">GST</th><th className="px-2 py-2 text-right">Total</th><th className="px-2 py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {calc.map(({ r, a, g }) => {
              const ready = r.status === 'new';
              const changed = Number.isFinite(a) && a !== r.amount;
              return (
                <tr key={r.engagementId} className={ready ? '' : 'text-slate-400'}>
                  <td className="px-2 py-1.5">
                    <input type="checkbox" disabled={!ready} checked={selected.has(r.engagementId)} onChange={() => setSelected(toggle(selected, r.engagementId))} aria-label={`Select ${r.clientName}`} />
                  </td>
                  <td className="px-2 py-1.5">{r.clientName}<div className="text-xs text-slate-400">{r.clientCode} · {r.frequency}</div></td>
                  <td className="px-2 py-1.5">{r.label}</td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      value={amounts[r.engagementId]} disabled={!ready} inputMode="decimal"
                      onChange={(e) => setAmounts({ ...amounts, [r.engagementId]: e.target.value })}
                      className={`w-28 rounded border px-2 py-1 text-right tabular-nums ${changed ? 'border-amber-400 bg-amber-50' : 'border-slate-300'}`}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    {ready && changed && (
                      <label className="flex items-center gap-1 text-xs text-slate-600">
                        <input type="checkbox" checked={saveFee.has(r.engagementId)} onChange={() => setSaveFee(toggle(saveFee, r.engagementId))} />
                        future invoices too
                      </label>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{formatINR(g.cgst + g.sgst + g.igst)}</td>
                  <td className="px-2 py-1.5 text-right font-medium tabular-nums">{formatINR(g.total)}</td>
                  <td className="px-2 py-1.5 text-xs">{STATUS[r.status]}{r.reason ? ` · ${r.reason}` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button type="button" disabled={pending || !chosen.length} onClick={submit} className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {pending ? 'Creating…' : `Create ${chosen.length} draft${chosen.length === 1 ? '' : 's'}`}
        </button>
        {msg && <span className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
