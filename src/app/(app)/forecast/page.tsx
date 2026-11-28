import { requireAdmin } from '@/lib/supabase/server';
import { Card, Field, FilterBar, Money, PageHeader, Stat, Table, input, td, tdNum } from '@/components/ui';
import { loadLedger } from '@/lib/server/ledger';
import { billingDueInMonth, forecast, isDue, type ForecastEngagement, type RecurringExpense } from '@/lib/domain/reports';
import { addMonths, firstOfMonth, lastDayOfMonth, monthLabel, todayIST, toMonth } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

export default async function ForecastPage({ searchParams }: { searchParams: Promise<{ months?: string; rate?: string }> }) {
  const sp = await searchParams;
  const months = [3, 6, 12].includes(Number(sp.months)) ? Number(sp.months) : 6;
  const s = await requireAdmin();
  const now = todayIST().slice(0, 7);
  const histFrom = addMonths(now, -12);
  const [{ data: engs }, { data: rec }, { data: invs }, { data: cash }, ledger] = await Promise.all([
    s.db.from('engagements').select('frequency, fee_per_cycle, start_month, end_month, active, clients!inner(status)').eq('active', true).eq('clients.status', 'active'),
    s.db.from('recurring_expenses').select('*').eq('active', true),
    s.db.from('invoices').select('total').eq('status', 'issued').eq('is_opening', false).gte('invoice_date', firstOfMonth(histFrom)).lt('invoice_date', firstOfMonth(now)),
    s.db.from('receipts').select('amount, method').in('method', ['bank', 'cash', 'cheque', 'tds']).gte('receipt_date', firstOfMonth(histFrom)).lt('receipt_date', firstOfMonth(now)),
    loadLedger(s, firstOfMonth(addMonths(now, -3)), lastDayOfMonth(addMonths(now, -1))),
  ]);
  const billed = (invs ?? []).reduce((a, r) => a + Number(r.total), 0);
  const collected = (cash ?? []).reduce((a, r) => a + Number(r.amount), 0);
  const historical = billed > 0 ? Math.min(1, collected / billed) : null;
  const rate = sp.rate ? Math.min(1, Math.max(0, Number(sp.rate) / 100)) : historical ?? 0.9;
  const recurring = (rec ?? []) as RecurringExpense[];
  // Other spending = average operating payments over the last 3 months, less what the recurring list already covers.
  const last3 = [1, 2, 3].map((k) => addMonths(now, -k));
  const opPaid = ledger.entries.filter((e) => last3.includes(toMonth(e.date)) && ['staff_costs', 'operating_payments', 'taxes'].includes(e.group))
    .reduce((a, e) => a - e.amount, 0) / 3;
  const recurringAvg = last3.reduce((a, m) => a + recurring.filter((r) => isDue(r, m)).reduce((b, r) => b + r.expected_amount, 0), 0) / 3;
  const other = round2(Math.max(0, opPaid - recurringAvg));
  const f = forecast({
    fromMonth: now, months, engagements: (engs ?? []) as unknown as ForecastEngagement[], collectionRate: rate,
    recurring, otherMonthlyPayments: other, openingBalance: ledger.latestBankBalance,
  });
  const annual = Array.from({ length: 12 }, (_, k) => billingDueInMonth((engs ?? []) as unknown as ForecastEngagement[], addMonths(now, k))).reduce((a, b) => a + b, 0);
  const low = f.find((m) => m.balance != null && m.balance < 0);

  return (
    <>
      <PageHeader title="Cash forecast" subtitle="An estimate, not a promise: billing from active services, collected at your collection rate, minus recurring expenses and your recent average of other spending." />
      <FilterBar>
        <Field label="Months ahead"><select name="months" defaultValue={months} className={input}><option value="3">3</option><option value="6">6</option><option value="12">12</option></select></Field>
        <Field label="Collection rate % (blank = from history)"><input name="rate" defaultValue={sp.rate ?? ''} placeholder={historical != null ? String(Math.round(historical * 100)) : '90'} className={`${input} w-24`} /></Field>
      </FilterBar>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Collection rate used" value={`${Math.round(rate * 100)}%`} hint={historical != null ? `Last 12 months: ${Math.round(historical * 100)}%` : 'No history yet; assumed'} />
        <Stat label="Billing next 12 months" value={<Money value={annual} />} hint="From active services" />
        <Stat label="Other monthly spending" value={<Money value={other} />} hint="Recent average beyond the recurring list" />
        <Stat label="Lowest projected balance" value={f.some((m) => m.balance != null) ? <Money value={Math.min(...f.map((m) => m.balance ?? Infinity))} /> : '—'} tone={low ? 'bad' : 'good'} hint={low ? `Goes below zero in ${monthLabel(low.month)}` : undefined} />
      </div>
      <Card>
        <Table head={['Month', 'Billing due', 'Expected collections', 'Expected payments', 'Net', 'Projected bank balance']}>
          {f.map((m) => (
            <tr key={m.month}>
              <td className={td}>{monthLabel(m.month)}</td>
              <td className={tdNum}><Money value={m.billing} muted /></td><td className={tdNum}><Money value={m.collections} muted /></td>
              <td className={tdNum}><Money value={m.payments} muted /></td>
              <td className={`${tdNum} ${m.net < 0 ? 'text-red-700' : 'text-emerald-700'}`}><Money value={m.net} /></td>
              <td className={tdNum}>{m.balance == null ? '—' : <Money value={m.balance} />}</td>
            </tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-slate-500">Quarterly fees are billed in April, July, October and January, so collections bunch in those months. The projected balance starts from the latest imported statement balance.</p>
      </Card>
    </>
  );
}
