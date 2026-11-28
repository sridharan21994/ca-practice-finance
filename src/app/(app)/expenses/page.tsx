import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { requireAdmin, must } from '@/lib/supabase/server';
import { Badge, Card, Field, FilterBar, Money, Notice, PageHeader, Stat, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { run, str, num, optId, optStr, type ActionResult } from '@/lib/actions';
import { loadLedger } from '@/lib/server/ledger';
import { addMonths, firstOfMonth, formatDate, lastDayOfMonth, monthLabel, todayIST, toMonth } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

async function addCashExpense(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  'use server';
  const s = await requireAdmin();
  return run(['/expenses', '/cashflow'], async () => {
    const amount = num(fd, 'amount');
    if (amount <= 0) throw new Error('Amount must be positive');
    must(await s.db.from('cash_expenses').insert({
      expense_date: str(fd, 'date'), amount, category_id: Number(str(fd, 'category_id')),
      employee_id: optId(fd, 'employee_id'), note: optStr(fd, 'note'), created_by: s.userId,
    }));
    return 'Cash expense recorded';
  });
}

async function deleteCashExpense(fd: FormData) {
  'use server';
  const s = await requireAdmin();
  must(await s.db.from('cash_expenses').delete().eq('id', Number(fd.get('id'))));
  revalidatePath('/expenses');
}

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? '') ? sp.month! : todayIST().slice(0, 7);
  const s = await requireAdmin();
  const from = firstOfMonth(addMonths(month, -3));
  const ledger = await loadLedger(s, from, lastDayOfMonth(month));
  const [{ data: emps }, { data: cash }, { count: unclassified }] = await Promise.all([
    s.db.from('employees').select('id, name').eq('active', true),
    s.db.from('cash_expenses').select('*').gte('expense_date', firstOfMonth(month)).lte('expense_date', lastDayOfMonth(month)).order('expense_date'),
    s.db.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('status', 'unreviewed').lt('amount', 0),
  ]);
  const debitCats = ledger.categories.filter((c) => c.direction !== 'credit').sort((a, b) => a.sort_order - b.sort_order);
  const cName = new Map(ledger.categories.map((c) => [c.id, c.name]));
  const eName = new Map((emps ?? []).map((e) => [e.id, e.name]));
  const prior = [1, 2, 3].map((k) => addMonths(month, -k));
  const byCat = new Map<number | null, { now: number; prior: number }>();
  for (const sp2 of ledger.spends) {
    const m = toMonth(sp2.date);
    const row = byCat.get(sp2.category_id) ?? { now: 0, prior: 0 };
    if (m === month) row.now += sp2.amount; else if (prior.includes(m)) row.prior += sp2.amount;
    byCat.set(sp2.category_id, row);
  }
  const rows = [...byCat.entries()].map(([id, v]) => ({ id, name: id ? cName.get(id) ?? '?' : 'Not yet classified', now: round2(v.now), avg: round2(v.prior / 3) }))
    .filter((r) => r.now || r.avg).sort((a, b) => b.now - a.now);
  const total = round2(rows.reduce((a, r) => a + r.now, 0));
  const totalAvg = round2(rows.reduce((a, r) => a + r.avg, 0));

  return (
    <>
      <PageHeader title="Expenses" subtitle="Bank debits are categorised on the Reconcile page (and automatically once a payee is remembered). Record cash spending here." />
      {!!unclassified && <Notice tone="amber"><Link className="underline" href="/bank?dir=debit">{unclassified} bank debits</Link> are not categorised yet, so they show as “Not yet classified”.</Notice>}
      <FilterBar><Field label="Month"><input type="month" name="month" defaultValue={month} className={input} /></Field></FilterBar>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label={`Spent in ${monthLabel(month)}`} value={<Money value={total} />} />
        <Stat label="Average of previous 3 months" value={<Money value={totalAvg} />} />
        <Stat label="Difference" value={<Money value={round2(total - totalAvg)} />} tone={total > totalAvg * 1.15 ? 'bad' : 'good'} />
      </div>
      <Card title="By category">
        <Table head={['Category', monthLabel(month), '3-month average', '']} empty="No spending recorded for this month">
          {rows.map((r) => (
            <tr key={String(r.id)}>
              <td className={td}>{r.name}</td><td className={tdNum}><Money value={r.now} /></td><td className={tdNum}><Money value={r.avg} muted /></td>
              <td className={td}>{r.avg > 0 && r.now > r.avg * 1.5 && r.now - r.avg > 1000 ? <Badge tone="amber">Higher than usual</Badge> : r.avg === 0 && r.now > 0 ? <Badge tone="blue">New this month</Badge> : null}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title={`Cash expenses — ${monthLabel(month)}`}>
        <Table head={['Date', 'Category', 'Employee', 'Note', 'Amount', '']} empty="No cash expenses this month">
          {(cash ?? []).map((c) => (
            <tr key={c.id}>
              <td className={td}>{formatDate(c.expense_date)}</td><td className={td}>{cName.get(c.category_id)}</td>
              <td className={td}>{c.employee_id ? eName.get(c.employee_id) : ''}</td><td className={td}>{c.note}</td>
              <td className={tdNum}><Money value={c.amount} /></td>
              <td className={td}><form action={deleteCashExpense}><input type="hidden" name="id" value={c.id} /><button className="text-sm text-red-700 underline">Delete</button></form></td>
            </tr>
          ))}
        </Table>
        <ActionForm action={addCashExpense} resetOnSuccess className="mt-4 flex flex-wrap items-end gap-2">
          <Field label="Date"><input type="date" name="date" required defaultValue={todayIST()} className={input} /></Field>
          <Field label="Category">
            <select name="category_id" required className={input}>{debitCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </Field>
          <Field label="Employee (optional)">
            <select name="employee_id" className={input} defaultValue=""><option value="">—</option>{(emps ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          </Field>
          <Field label="Amount (₹)"><input name="amount" required inputMode="decimal" className={`${input} w-28`} /></Field>
          <Field label="Note"><input name="note" className={`${input} w-56`} /></Field>
          <Submit>Add</Submit>
        </ActionForm>
      </Card>
    </>
  );
}
