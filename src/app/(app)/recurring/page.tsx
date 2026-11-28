import { requireAdmin, must } from '@/lib/supabase/server';
import { Badge, Card, Field, FilterBar, Money, PageHeader, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { run, str, num, optId, bool, type ActionResult } from '@/lib/actions';
import { loadLedger } from '@/lib/server/ledger';
import { recurringStatus, type RecurringExpense } from '@/lib/domain/reports';
import { addMonths, firstOfMonth, lastDayOfMonth, monthLabel, todayIST, toMonth } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

async function saveRecurring(id: number | null, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  'use server';
  const s = await requireAdmin();
  return run(['/recurring', '/forecast'], async () => {
    const row = {
      name: str(fd, 'name'), category_id: Number(str(fd, 'category_id')), employee_id: optId(fd, 'employee_id'),
      expected_amount: num(fd, 'expected_amount'), frequency: str(fd, 'frequency') || 'monthly',
      start_month: `${str(fd, 'start_month') || todayIST().slice(0, 7)}-01`, due_day: Number(str(fd, 'due_day') || 5),
      active: id ? bool(fd, 'active') : true,
    };
    if (!row.name || !row.category_id) throw new Error('Name and category are required');
    if (id) must(await s.db.from('recurring_expenses').update(row).eq('id', id));
    else must(await s.db.from('recurring_expenses').insert(row));
    return 'Saved';
  });
}

const STATUS = {
  paid: <Badge tone="green">Paid</Badge>, partial: <Badge tone="amber">Part paid</Badge>, missing: <Badge tone="red">Not paid</Badge>,
  over: <Badge tone="amber">More than expected</Badge>, not_due: <Badge>Not due</Badge>,
};

export default async function RecurringPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? '') ? sp.month! : todayIST().slice(0, 7);
  const s = await requireAdmin();
  const [{ data: items }, { data: emps }, ledger] = await Promise.all([
    s.db.from('recurring_expenses').select('*').order('name'),
    s.db.from('employees').select('id, name').eq('active', true),
    loadLedger(s, firstOfMonth(addMonths(month, -4)), lastDayOfMonth(month)),
  ]);
  const list = (items ?? []) as RecurringExpense[];
  const status = recurringStatus(list, ledger.spends, month).filter((r) => r.status !== 'not_due');
  const debitCats = ledger.categories.filter((c) => c.direction !== 'credit').sort((a, b) => a.sort_order - b.sort_order);
  const cName = new Map(ledger.categories.map((c) => [c.id, c.name]));
  const eName = new Map((emps ?? []).map((e) => [e.id, e.name]));

  // Suggestions: the same category (and employee) paid in at least 3 of the last 4 months, not yet listed.
  const last4 = [1, 2, 3, 4].map((k) => addMonths(month, -k));
  const groups = new Map<string, { category_id: number; employee_id: number | null; months: Set<string>; total: number }>();
  for (const x of ledger.spends) {
    const m = toMonth(x.date);
    if (!x.category_id || !last4.includes(m)) continue;
    const k = `${x.category_id}|${x.employee_id ?? ''}`;
    const g = groups.get(k) ?? { category_id: x.category_id, employee_id: x.employee_id, months: new Set(), total: 0 };
    g.months.add(m); g.total += x.amount;
    groups.set(k, g);
  }
  const listed = new Set(list.map((r) => `${r.category_id}|${r.employee_id ?? ''}`));
  const suggestions = [...groups.entries()].filter(([k, g]) => g.months.size >= 3 && !listed.has(k)).map(([, g]) => ({ ...g, avg: round2(g.total / g.months.size) }));

  const Fields = ({ r }: { r?: RecurringExpense }) => (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-7">
      <Field label="Name" className="col-span-2"><input name="name" required defaultValue={r?.name} className={`${input} w-full`} /></Field>
      <Field label="Category"><select name="category_id" defaultValue={r?.category_id} className={`${input} w-full`}>{debitCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Employee"><select name="employee_id" defaultValue={r?.employee_id ?? ''} className={`${input} w-full`}><option value="">—</option>{(emps ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
      <Field label="Expected (₹)"><input name="expected_amount" required inputMode="decimal" defaultValue={r?.expected_amount} className={`${input} w-full`} /></Field>
      <Field label="Every"><select name="frequency" defaultValue={r?.frequency ?? 'monthly'} className={`${input} w-full`}><option value="monthly">Month</option><option value="quarterly">Quarter</option><option value="yearly">Year</option></select></Field>
      <Field label="From"><input type="month" name="start_month" defaultValue={r?.start_month?.slice(0, 7) ?? month} className={`${input} w-full`} /></Field>
    </div>
  );

  return (
    <>
      <PageHeader title="Recurring expenses" subtitle="Expected monthly costs (salaries, rent, electricity, subscriptions) checked against what the bank and cash records show." />
      <FilterBar><Field label="Month"><input type="month" name="month" defaultValue={month} className={input} /></Field></FilterBar>
      <Card title={`Expected vs actual — ${monthLabel(month)}`}>
        <Table head={['Expense', 'Category', 'Expected', 'Actual', 'Variance', 'Status']} empty="Add recurring expenses below">
          {status.map((r) => (
            <tr key={r.item.id}>
              <td className={td}>{r.item.name}</td><td className={td}>{cName.get(r.item.category_id)}{r.item.employee_id ? ` · ${eName.get(r.item.employee_id)}` : ''}</td>
              <td className={tdNum}><Money value={r.expected} /></td><td className={tdNum}><Money value={r.actual} /></td>
              <td className={tdNum}><Money value={r.variance} muted /></td><td className={td}>{STATUS[r.status]}</td>
            </tr>
          ))}
        </Table>
        {!!status.length && (
          <p className="mt-2 text-sm text-slate-600">
            Expected <Money value={status.reduce((a, r) => a + r.expected, 0)} />, actual <Money value={status.reduce((a, r) => a + r.actual, 0)} />.
          </p>
        )}
      </Card>
      {!!suggestions.length && (
        <Card title="Spotted in your history">
          <p className="mb-2 text-sm text-slate-600">These were paid in at least 3 of the last 4 months but aren’t on the list yet.</p>
          {suggestions.map((g) => (
            <ActionForm key={`${g.category_id}-${g.employee_id}`} action={saveRecurring.bind(null, null)} inline className="mb-1 text-sm">
              <input type="hidden" name="name" value={`${cName.get(g.category_id)}${g.employee_id ? ` – ${eName.get(g.employee_id)}` : ''}`} />
              <input type="hidden" name="category_id" value={g.category_id} />
              <input type="hidden" name="employee_id" value={g.employee_id ?? ''} />
              <input type="hidden" name="expected_amount" value={g.avg} />
              <input type="hidden" name="start_month" value={month} />
              {cName.get(g.category_id)}{g.employee_id ? ` · ${eName.get(g.employee_id)}` : ''} — about <Money value={g.avg} /> a month{' '}
              <Submit variant="secondary">Add</Submit>
            </ActionForm>
          ))}
        </Card>
      )}
      <Card title="All recurring expenses">
        <Table head={['Name', 'Category', 'Expected', 'Every', 'Status', '']}>
          {list.map((r) => (
            <tr key={r.id}>
              <td className={td}>{r.name}</td><td className={td}>{cName.get(r.category_id)}</td><td className={tdNum}><Money value={r.expected_amount} /></td>
              <td className={td}>{r.frequency}</td><td className={td}>{r.active ? <Badge tone="green">Active</Badge> : <Badge>Stopped</Badge>}</td>
              <td className={td}>
                <details><summary className="cursor-pointer text-brand">Edit</summary>
                  <ActionForm action={saveRecurring.bind(null, r.id)} className="mt-2 w-[56rem] rounded border border-slate-200 bg-slate-50 p-3">
                    <Fields r={r} />
                    <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={r.active} /> Active</label>
                    <div className="mt-2"><Submit>Save</Submit></div>
                  </ActionForm>
                </details>
              </td>
            </tr>
          ))}
        </Table>
        <ActionForm action={saveRecurring.bind(null, null)} resetOnSuccess className="mt-4 border-t border-slate-100 pt-3">
          <Fields />
          <div className="mt-2"><Submit>Add recurring expense</Submit></div>
        </ActionForm>
      </Card>
    </>
  );
}
