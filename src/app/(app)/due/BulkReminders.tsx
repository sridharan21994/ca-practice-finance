'use client';
import { useState } from 'react';

export interface Reminder { clientId: number; name: string; phone: string | null; amount: string; message: string }

/**
 * Walks through overdue clients one at a time: each click opens WhatsApp for the next
 * client (browsers block opening many tabs at once). Clients without a phone are listed
 * so the message can be copied.
 */
export function BulkReminders({ items }: { items: Reminder[] }) {
  const [done, setDone] = useState<Set<number>>(new Set());
  const withPhone = items.filter((i) => i.phone);
  const next = withPhone.find((i) => !done.has(i.clientId));
  const link = (i: Reminder) => `https://wa.me/91${i.phone!.replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(i.message)}`;
  const open = (i: Reminder) => { window.open(link(i), '_blank', 'noopener'); setDone(new Set(done).add(i.clientId)); };
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <button type="button" disabled={!next} onClick={() => next && open(next)} className="rounded-md bg-emerald-600 px-3 py-1.5 font-medium text-white disabled:opacity-50">
          {next ? `Send next: ${next.name}` : 'All sent'}
        </button>
        <span className="text-slate-600">{done.size} of {withPhone.length} sent this session</span>
        <button type="button" className="text-brand underline" onClick={() => navigator.clipboard.writeText(items.map((i) => `${i.name}: ${i.message}`).join('\n\n'))}>Copy all messages</button>
      </div>
      <ul className="divide-y divide-slate-100 text-sm">
        {items.map((i) => (
          <li key={i.clientId} className="flex items-center gap-3 py-1.5">
            <span className={`flex-1 ${done.has(i.clientId) ? 'text-slate-400 line-through' : ''}`}>{i.name}</span>
            <span className="tabular-nums">{i.amount}</span>
            {i.phone ? <button type="button" onClick={() => open(i)} className="text-emerald-700 underline">WhatsApp</button>
              : <span className="text-xs text-amber-700">no phone</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
