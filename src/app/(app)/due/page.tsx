import Link from 'next/link';
import { requireSession } from '@/lib/supabase/server';
import { Badge, Card, FilterBar, Money, Notice, PageHeader, Stat, Table, input, td, tdNum } from '@/components/ui';
import { RecordReceiptForm } from './RecordReceiptForm';
import type { InvoiceBalance } from '@/lib/types';
import { formatDate, todayIST } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

function ageDays(date: string) {
  return Math.floor((Date.parse(todayIST()) - Date.parse(date)) / 86400_000);
}

export default async function DuePage({ searchParams }: { searchParams: Promise<{ q?: string; age?: string; show?: string }> }) {
  const { q = '', age = 'all', show = 'open' } = await searchParams;
  const s = await requireSession();
  let query = s.db.from('invoice_balances').select('*').eq('status', 'issued').order('invoice_date');
  if (show === 'open') query = query.gt('balance', 0);
  const [{ data: rows }, { data: clients }, { count: unreviewed }] = await Promise.all([
    query,
    s.db.from('clients').select('id, name, tds_applicable, phone'),
    s.db.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('status', 'unreviewed').gt('amount', 0),
  ]);
  const byId = new Map((clients ?? []).map((c) => [c.id as number, c]));
  let list = ((rows ?? []) as InvoiceBalance[]).filter((r) => {
    const name = byId.get(r.client_id)?.name ?? '';
    if (q && !`${name} ${r.invoice_no ?? ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    const d = ageDays(r.invoice_date);
    return age === 'all' || (age === '90' && d <= 90) || (age === '180' && d > 90 && d <= 180) || (age === 'old' && d > 180);
  });
  list = list.sort((a, b) => (byId.get(a.client_id)?.name ?? '').localeCompare(byId.get(b.client_id)?.name ?? '') || a.invoice_date.localeCompare(b.invoice_date));
  const sum = (k: keyof InvoiceBalance) => round2(list.reduce((a, r) => a + Number(r[k]), 0));
  const ageing = [0, 0, 0];
  list.forEach((r) => { const d = ageDays(r.invoice_date); ageing[d <= 90 ? 0 : d <= 180 ? 1 : 2] += Number(r.balance); });

  return (
    <>
      <PageHeader title="Due invoices" subtitle="Outstanding = invoice total − bank receipts − cash receipts − confirmed TDS. Record cash and TDS here." />
      {!!unreviewed && (
        <Notice tone="amber">
          {unreviewed} bank credits are not reconciled yet. <Link className="underline" href="/bank">Reconcile them first</Link> so you don’t chase clients who have already paid.
        </Notice>
      )}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Outstanding" value={<Money value={sum('balance')} />} tone="bad" hint={`${list.filter((r) => r.balance > 0).length} invoices`} />
        <Stat label="0–90 days" value={<Money value={ageing[0]} />} />
        <Stat label="91–180 days" value={<Money value={ageing[1]} />} tone="warn" />
        <Stat label="Over 180 days" value={<Money value={ageing[2]} />} tone="bad" />
      </div>
      <FilterBar>
        <input name="q" defaultValue={q} placeholder="Client or invoice no." className={input} />
        <select name="age" defaultValue={age} className={input}>
          <option value="all">Any age</option><option value="90">0–90 days</option><option value="180">91–180 days</option><option value="old">Over 180 days</option>
        </select>
        <select name="show" defaultValue={show} className={input}>
          <option value="open">Outstanding only</option><option value="all">Include settled</option>
        </select>
      </FilterBar>
      <Card>
        <Table head={['Invoice', 'Client', 'Date', 'Total', 'Bank', 'Cash', 'TDS', 'Adjusted', 'Outstanding', '']} empty="Nothing outstanding">
          {list.map((r) => {
            const c = byId.get(r.client_id);
            const status = r.balance <= 0 ? <Badge tone="green">Settled</Badge>
              : r.balance < r.total ? <Badge tone="amber">Part paid</Badge> : <Badge tone="red">Unpaid</Badge>;
            return (
              <tr key={r.id} className="align-top">
                <td className={td}>{r.is_opening ? 'Opening balance' : <Link className="text-brand hover:underline" href={`/invoices/${r.id}`}>{r.invoice_no}</Link>}</td>
                <td className={td}><Link className="hover:underline" href={`/clients/${r.client_id}`}>{c?.name}</Link><div>{status}</div></td>
                <td className={td}>{formatDate(r.invoice_date)}<div className="text-xs text-slate-500">{ageDays(r.invoice_date)} days</div></td>
                <td className={tdNum}><Money value={r.total} /></td>
                <td className={tdNum}><Money value={r.received_bank} muted /></td>
                <td className={tdNum}><Money value={r.received_cash} muted /></td>
                <td className={tdNum}><Money value={r.tds} muted /></td>
                <td className={tdNum}><Money value={r.adjusted} muted /></td>
                <td className={`${tdNum} font-semibold`}><Money value={r.balance} /></td>
                <td className={td}>
                  {r.balance > 0 && (
                    <details>
                      <summary className="cursor-pointer whitespace-nowrap text-brand">Record payment</summary>
                      <div className="mt-2 w-[46rem] rounded border border-slate-200 bg-slate-50 p-3">
                        <RecordReceiptForm clientId={r.client_id} invoiceId={r.id} balance={r.balance} tdsApplicable={c?.tds_applicable} compact />
                      </div>
                    </details>
                  )}
                  {r.balance > 0 && c?.phone && (
                    <a
                      className="mt-1 block text-xs text-emerald-700 hover:underline"
                      target="_blank" rel="noreferrer"
                      href={`https://wa.me/91${String(c.phone).replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(
                        `Dear ${c.name}, a friendly reminder that ₹${Number(r.balance).toLocaleString('en-IN')} is due against invoice ${r.invoice_no ?? '(opening balance)'} dated ${formatDate(r.invoice_date)}. Please ignore if already paid. Thank you.`)}`}
                    >
                      WhatsApp reminder
                    </a>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
