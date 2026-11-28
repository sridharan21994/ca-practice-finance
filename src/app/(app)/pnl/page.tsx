import { requireAdmin } from '@/lib/supabase/server';
import { Card, Field, FilterBar, Money, PageHeader, Stat, input } from '@/components/ui';
import { loadLedger } from '@/lib/server/ledger';
import { profitAndLoss, type CashFlowGroup } from '@/lib/domain/reports';
import { addMonths, fyOf, fyRange, monthIndex, monthLabel, todayIST } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

const num = 'px-2 py-1.5 text-right tabular-nums whitespace-nowrap';

export default async function PnlPage({ searchParams }: { searchParams: Promise<{ fy?: string }> }) {
  const fy = (await searchParams).fy ?? fyOf(todayIST());
  const s = await requireAdmin();
  const { from, to } = fyRange(fy);
  const [ledger, { data: invs }] = await Promise.all([
    loadLedger(s, from, to),
    s.db.from('invoices').select('invoice_date, taxable_value').eq('status', 'issued').eq('is_opening', false).gte('invoice_date', from).lte('invoice_date', to),
  ]);
  const last = monthIndex(todayIST().slice(0, 7)) < monthIndex(to.slice(0, 7)) ? todayIST().slice(0, 7) : to.slice(0, 7);
  const months: string[] = [];
  for (let m = from.slice(0, 7); monthIndex(m) <= monthIndex(last); m = addMonths(m, 1)) months.push(m);
  const group = new Map(ledger.categories.map((c) => [c.id, c.cash_flow_group as CashFlowGroup]));
  const pnl = profitAndLoss(
    months,
    (invs ?? []).map((i) => ({ date: i.invoice_date, taxable: Number(i.taxable_value) })),
    ledger.spends.map((x) => ({ date: x.date, amount: x.amount, group: x.category_id ? group.get(x.category_id) ?? null : null })),
  );
  const sum = (k: 'income' | 'staff' | 'office' | 'profit') => round2(pnl.reduce((a, m) => a + m[k], 0));
  const margin = sum('income') ? Math.round((sum('profit') / sum('income')) * 100) : 0;
  const Row = ({ label, k, bold, neg }: { label: string; k: 'income' | 'staff' | 'office' | 'profit'; bold?: boolean; neg?: boolean }) => (
    <tr className={bold ? 'font-semibold' : ''}>
      <td className="px-2 py-1.5">{label}</td>
      {pnl.map((m) => <td key={m.month} className={num}><Money value={neg ? -m[k] : m[k]} muted /></td>)}
      <td className={`${num} bg-slate-50`}><Money value={neg ? -sum(k) : sum(k)} /></td>
    </tr>
  );
  return (
    <>
      <PageHeader title="Profit and loss" subtitle="Fees are counted when invoiced (excluding GST), expenses when paid. GST, TDS and income tax payments, capital purchases, loans and drawings are left out, and depreciation is not calculated." />
      <FilterBar><Field label="Financial year"><input name="fy" defaultValue={fy} className={`${input} w-28`} /></Field></FilterBar>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Fees billed" value={<Money value={sum('income')} />} />
        <Stat label="Salaries and staff" value={<Money value={sum('staff')} />} hint={sum('income') ? `${Math.round((sum('staff') / sum('income')) * 100)}% of fees` : undefined} />
        <Stat label="Office expenses" value={<Money value={sum('office')} />} />
        <Stat label="Profit" value={<Money value={sum('profit')} />} tone={sum('profit') >= 0 ? 'good' : 'bad'} hint={`${margin}% margin`} />
      </div>
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-xs uppercase text-slate-500"><th className="px-2 py-2 text-left">₹</th>{months.map((m) => <th key={m} className="px-2 py-2 text-right">{monthLabel(m)}</th>)}<th className="bg-slate-50 px-2 py-2 text-right">FY {fy}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              <Row label="Professional fees billed" k="income" bold />
              <Row label="Salaries and staff costs" k="staff" neg />
              <Row label="Office and operating expenses" k="office" neg />
              <Row label="Profit before tax" k="profit" bold />
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500">Quarterly billing makes profit jump in invoicing months; compare whole quarters rather than single months.</p>
      </Card>
    </>
  );
}
