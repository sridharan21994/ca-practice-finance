import Link from 'next/link';
import { requireSession } from '@/lib/supabase/server';
import { Card, Money, Notice, PageHeader, Stat, Table, td, tdNum } from '@/components/ui';
import type { ClientBalance } from '@/lib/types';
import { addMonths, fyOf, fyRange, monthLabel, todayIST, toMonth } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const { denied } = await searchParams;
  const s = await requireSession();
  const fy = fyOf(todayIST());
  const { from, to } = fyRange(fy);
  const [{ data: inv }, { data: rec }, { data: bal }, { count: drafts }, { count: unreviewed }] = await Promise.all([
    s.db.from('invoices').select('total, invoice_date').eq('status', 'issued').eq('is_opening', false).gte('invoice_date', from).lte('invoice_date', to),
    s.db.from('receipts').select('amount, receipt_date, method').gte('receipt_date', from).lte('receipt_date', to),
    s.db.from('client_balances').select('*').order('outstanding', { ascending: false }),
    s.db.from('invoices').select('id', { count: 'exact', head: true }).eq('status', 'draft'),
    s.db.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('status', 'unreviewed'),
  ]);
  const billed = round2((inv ?? []).reduce((a, r) => a + Number(r.total), 0));
  const cash = (rec ?? []).filter((r) => !['tds', 'opening_advance'].includes(r.method));
  const collected = round2(cash.reduce((a, r) => a + Number(r.amount), 0));
  const tds = round2((rec ?? []).filter((r) => r.method === 'tds').reduce((a, r) => a + Number(r.amount), 0));
  const balances = (bal ?? []) as ClientBalance[];
  const outstanding = round2(balances.reduce((a, c) => a + Number(c.outstanding), 0));
  const advances = round2(balances.reduce((a, c) => a + Number(c.advance), 0));

  // Last 6 months of billing vs collections.
  const months = Array.from({ length: 6 }, (_, k) => addMonths(toMonth(todayIST()), k - 5));
  const series = months.map((m) => ({
    m,
    billed: round2((inv ?? []).filter((r) => toMonth(r.invoice_date) === m).reduce((a, r) => a + Number(r.total), 0)),
    collected: round2(cash.filter((r) => toMonth(r.receipt_date) === m).reduce((a, r) => a + Number(r.amount), 0)),
  }));
  const peak = Math.max(1, ...series.flatMap((x) => [x.billed, x.collected]));

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Financial year ${fy}`} />
      {denied && <Notice tone="amber">That page is for the admin only.</Notice>}
      {(!!drafts || !!unreviewed) && (
        <Notice>
          {!!drafts && <><Link className="underline" href="/billing">{drafts} draft invoices</Link> are waiting to be issued. </>}
          {!!unreviewed && <><Link className="underline" href="/bank">{unreviewed} bank transactions</Link> need review.</>}
        </Notice>
      )}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Billed this FY" value={<Money value={billed} />} />
        <Stat label="Collected this FY" value={<Money value={collected} />} hint="Bank, cash and cheque" />
        <Stat label="TDS credited" value={<Money value={tds} />} />
        <Stat label="Outstanding now" value={<Money value={outstanding} />} tone="bad" />
        <Stat label="Advances held" value={<Money value={advances} />} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Billed vs collected, last 6 months">
          <div className="space-y-2">
            {series.map((x) => (
              <div key={x.m} className="grid grid-cols-[5rem_1fr] items-center gap-2 text-xs">
                <span className="text-slate-600">{monthLabel(x.m)}</span>
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2"><div className="h-2.5 rounded bg-slate-400" style={{ width: `${(x.billed / peak) * 100}%` }} /><Money value={x.billed} muted /></div>
                  <div className="flex items-center gap-2"><div className="h-2.5 rounded bg-brand" style={{ width: `${(x.collected / peak) * 100}%` }} /><Money value={x.collected} muted /></div>
                </div>
              </div>
            ))}
            <div className="flex gap-4 pt-1 text-xs text-slate-500">
              <span><span className="mr-1 inline-block h-2 w-3 rounded bg-slate-400" />Billed</span>
              <span><span className="mr-1 inline-block h-2 w-3 rounded bg-brand" />Collected</span>
            </div>
          </div>
        </Card>
        <Card title="Largest outstanding balances" actions={<Link href="/due" className="text-sm text-brand hover:underline">All dues →</Link>}>
          <Table head={['Client', 'Since', 'Outstanding']} empty="Nothing outstanding">
            {balances.filter((c) => c.outstanding > 0).slice(0, 10).map((c) => (
              <tr key={c.client_id}>
                <td className={td}><Link href={`/clients/${c.client_id}`} className="hover:underline">{c.name}</Link></td>
                <td className={td}>{c.oldest_due ? monthLabel(c.oldest_due.slice(0, 7)) : ''}</td>
                <td className={tdNum}><Money value={c.outstanding} /></td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
