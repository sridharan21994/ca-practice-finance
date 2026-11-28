import { requireAdmin } from '@/lib/supabase/server';
import { Card, Field, FilterBar, LinkButton, Money, Notice, PageHeader, input } from '@/components/ui';
import { loadLedger } from '@/lib/server/ledger';
import { buildCashFlow, GROUP_LABEL, type CashFlowGroup } from '@/lib/domain/reports';
import { addMonths, firstOfMonth, lastDayOfMonth, monthIndex, monthLabel, todayIST } from '@/lib/domain/dates';

const num = 'px-2 py-1.5 text-right tabular-nums whitespace-nowrap';

export default async function CashFlowPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await searchParams;
  const to = /^\d{4}-\d{2}$/.test(sp.to ?? '') ? sp.to! : todayIST().slice(0, 7);
  let from = /^\d{4}-\d{2}$/.test(sp.from ?? '') ? sp.from! : addMonths(to, -5);
  if (monthIndex(to) - monthIndex(from) > 23) from = addMonths(to, -23);
  const s = await requireAdmin();
  const ledger = await loadLedger(s, firstOfMonth(from), lastDayOfMonth(to));
  const months: string[] = [];
  for (let m = from; monthIndex(m) <= monthIndex(to); m = addMonths(m, 1)) months.push(m);
  const cf = buildCashFlow(months, ledger.entries, ledger.bankOpening);
  const total = (f: (m: (typeof cf)[number]) => number) => cf.reduce((a, m) => a + f(m), 0);
  const unclassified = cf.some((m) => m.byGroup.unclassified !== 0);

  const Row = ({ label, get, bold, neg, indent }: { label: string; get: (m: (typeof cf)[number]) => number | null; bold?: boolean; neg?: boolean; indent?: boolean }) => (
    <tr className={bold ? 'font-semibold' : ''}>
      <td className={`px-2 py-1.5 ${indent ? 'pl-6' : ''}`}>{label}</td>
      {cf.map((m) => { const v = get(m); return <td key={m.month} className={num}>{v == null ? '—' : <Money value={neg ? -v : v} muted />}</td>; })}
      <td className={`${num} bg-slate-50`}>{cf.every((m) => get(m) != null) ? <Money value={neg ? -total((m) => get(m)!) : total((m) => get(m)!)} muted /> : '—'}</td>
    </tr>
  );
  const g = (k: CashFlowGroup) => (m: (typeof cf)[number]) => m.byGroup[k];

  return (
    <>
      <PageHeader actions={<LinkButton href={`/api/export/cashflow?from=${from}&to=${to}`}>Export to Excel</LinkButton>} title="Monthly cash flow" subtitle="Built from reconciled bank transactions plus cash receipts and cash expenses. Cash surplus is not the same as profit: dues, accruals, depreciation and loan principal are treated separately." />
      {unclassified && <Notice tone="amber">Some bank transactions are not reconciled yet; they appear under “Not yet classified”.</Notice>}
      <FilterBar>
        <Field label="From"><input type="month" name="from" defaultValue={from} className={input} /></Field>
        <Field label="To"><input type="month" name="to" defaultValue={to} className={input} /></Field>
      </FilterBar>
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="px-2 py-2 text-left">₹</th>{months.map((m) => <th key={m} className="px-2 py-2 text-right">{monthLabel(m)}</th>)}<th className="bg-slate-50 px-2 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <Row label="Opening bank balance" get={(m) => m.bankOpening} bold />
              <tr><td className="px-2 pt-3 text-xs font-semibold uppercase text-slate-500" colSpan={months.length + 2}>A. Operating receipts</td></tr>
              <Row label={GROUP_LABEL.fee_receipts} get={g('fee_receipts')} indent />
              <Row label={GROUP_LABEL.other_operating_receipts} get={g('other_operating_receipts')} indent />
              <Row label="Total operating receipts" get={(m) => m.operatingReceipts} bold />
              <tr><td className="px-2 pt-3 text-xs font-semibold uppercase text-slate-500" colSpan={months.length + 2}>B. Operating payments</td></tr>
              <Row label={GROUP_LABEL.staff_costs} get={g('staff_costs')} indent neg />
              <Row label={GROUP_LABEL.operating_payments} get={g('operating_payments')} indent neg />
              <Row label={GROUP_LABEL.taxes} get={g('taxes')} indent neg />
              <Row label="Total operating payments" get={(m) => m.operatingPayments} bold />
              <Row label="Operating cash surplus (A − B)" get={(m) => m.operatingSurplus} bold />
              <tr><td className="px-2 pt-3 text-xs font-semibold uppercase text-slate-500" colSpan={months.length + 2}>C. Other cash movements (net)</td></tr>
              <Row label={GROUP_LABEL.capital} get={g('capital')} indent />
              <Row label={GROUP_LABEL.financing} get={g('financing')} indent />
              <Row label={GROUP_LABEL.owner} get={g('owner')} indent />
              <Row label={GROUP_LABEL.internal} get={g('internal')} indent />
              <Row label={GROUP_LABEL.unclassified} get={g('unclassified')} indent />
              <Row label="Net cash movement" get={(m) => m.netMovement} bold />
              <Row label="  of which cash in hand (outside bank)" get={(m) => m.cashInHandMovement} indent />
              <Row label="Closing bank balance" get={(m) => m.bankClosing} bold />
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">Opening and closing balances come from the running balance on imported statements and show “—” until every account has a statement for that month.</p>
      </Card>
    </>
  );
}
