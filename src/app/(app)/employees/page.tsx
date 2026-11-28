import { requireAdmin, must } from '@/lib/supabase/server';
import { Badge, Card, Field, FilterBar, Money, PageHeader, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { run, str, num, optStr, bool, type ActionResult } from '@/lib/actions';
import { loadLedger } from '@/lib/server/ledger';
import { addMonths, fyOf, fyRange, monthIndex, monthLabel, todayIST, toMonth } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';
import type { Employee } from '@/lib/types';

async function saveEmployee(id: number | null, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  'use server';
  const s = await requireAdmin();
  return run(['/employees'], async () => {
    const row = {
      name: str(fd, 'name'), phone: optStr(fd, 'phone'), monthly_salary: num(fd, 'monthly_salary'),
      joined_on: optStr(fd, 'joined_on'), left_on: optStr(fd, 'left_on'), active: id ? bool(fd, 'active') : true,
    };
    if (!row.name) throw new Error('Name is required');
    if (id) must(await s.db.from('employees').update(row).eq('id', id));
    else must(await s.db.from('employees').insert(row));
    return 'Employee saved';
  });
}

function Fields({ e }: { e?: Employee }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <Field label="Name"><input name="name" required defaultValue={e?.name} className={`${input} w-full`} /></Field>
      <Field label="Phone"><input name="phone" defaultValue={e?.phone ?? ''} className={`${input} w-full`} /></Field>
      <Field label="Monthly salary (₹)"><input name="monthly_salary" required inputMode="decimal" defaultValue={e?.monthly_salary ?? ''} className={`${input} w-full`} /></Field>
      <Field label="Joined on"><input type="date" name="joined_on" defaultValue={e?.joined_on ?? ''} className={`${input} w-full`} /></Field>
      <Field label="Left on"><input type="date" name="left_on" defaultValue={e?.left_on ?? ''} className={`${input} w-full`} /></Field>
    </div>
  );
}

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ fy?: string }> }) {
  const fy = (await searchParams).fy ?? fyOf(todayIST());
  const s = await requireAdmin();
  const { from, to } = fyRange(fy);
  const [{ data }, ledger] = await Promise.all([s.db.from('employees').select('*').order('name'), loadLedger(s, from, to)]);
  const emps = (data ?? []) as Employee[];
  const cat = (n: string) => ledger.categories.find((c) => c.name === n)?.id;
  const salaryId = cat('Salary');
  const advanceId = cat('Salary advance');
  const bonusId = cat('Bonus / incentive');
  const lastMonth = monthIndex(todayIST().slice(0, 7)) < monthIndex(to.slice(0, 7)) ? todayIST().slice(0, 7) : to.slice(0, 7);
  const months: string[] = [];
  for (let m = from.slice(0, 7); monthIndex(m) <= monthIndex(lastMonth); m = addMonths(m, 1)) months.push(m);

  const ledgerRows = emps.map((e) => {
    const mine = ledger.spends.filter((x) => x.employee_id === e.id);
    const paidIn = (m: string, id?: number) => round2(mine.filter((x) => toMonth(x.date) === m && x.category_id === id).reduce((a, x) => a + x.amount, 0));
    const due = months.filter((m) => (!e.joined_on || e.joined_on.slice(0, 7) <= m) && (!e.left_on || e.left_on.slice(0, 7) >= m)).length * e.monthly_salary;
    const paid = round2(months.reduce((a, m) => a + paidIn(m, salaryId), 0));
    const advance = round2(months.reduce((a, m) => a + paidIn(m, advanceId), 0));
    const bonus = round2(months.reduce((a, m) => a + paidIn(m, bonusId), 0));
    return { e, due: round2(due), paid, advance, bonus, balance: round2(due - paid - advance), byMonth: months.map((m) => paidIn(m, salaryId) + paidIn(m, advanceId)) };
  });

  return (
    <>
      <PageHeader title="Employees and salary" subtitle="Salary paid is taken from bank debits (and cash expenses) categorised as Salary or Salary advance for each employee." />
      <FilterBar><Field label="Financial year"><input name="fy" defaultValue={fy} className={`${input} w-28`} /></Field></FilterBar>
      <Card title={`Salary ledger — FY ${fy} (to ${monthLabel(lastMonth)})`}>
        <Table head={['Employee', 'Monthly', 'Due', 'Paid', 'Advances', 'Bonus', 'Payable / (overpaid)']} empty="Add employees below">
          {ledgerRows.map((r) => (
            <tr key={r.e.id}>
              <td className={td}>{r.e.name} <span className="text-xs text-slate-400">{r.e.code}</span> {!r.e.active && <Badge>Left</Badge>}</td>
              <td className={tdNum}><Money value={r.e.monthly_salary} /></td><td className={tdNum}><Money value={r.due} /></td>
              <td className={tdNum}><Money value={r.paid} /></td><td className={tdNum}><Money value={r.advance} muted /></td>
              <td className={tdNum}><Money value={r.bonus} muted /></td>
              <td className={`${tdNum} font-medium ${r.balance > 0 ? 'text-red-700' : ''}`}><Money value={r.balance} /></td>
            </tr>
          ))}
        </Table>
        {!!ledgerRows.length && (
          <div className="mt-4 overflow-x-auto">
            <Table head={['Paid per month', ...months.map(monthLabel)]}>
              {ledgerRows.map((r) => (
                <tr key={r.e.id}>
                  <td className={td}>{r.e.name}</td>
                  {r.byMonth.map((v, k) => <td key={k} className={`${tdNum} ${v === 0 ? 'text-red-600' : ''}`}><Money value={v} muted /></td>)}
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Card>
      <Card title="Employees">
        <Table head={['Code', 'Name', 'Monthly salary', 'Joined', '']}>
          {emps.map((e) => (
            <tr key={e.id}>
              <td className={td}>{e.code}</td><td className={td}>{e.name}</td><td className={tdNum}><Money value={e.monthly_salary} /></td>
              <td className={td}>{e.joined_on ?? ''}</td>
              <td className={td}>
                <details>
                  <summary className="cursor-pointer text-brand">Edit</summary>
                  <ActionForm action={saveEmployee.bind(null, e.id)} className="mt-2 w-[48rem] rounded border border-slate-200 bg-slate-50 p-3">
                    <Fields e={e} />
                    <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={e.active} /> Active</label>
                    <div className="mt-2"><Submit>Save</Submit></div>
                  </ActionForm>
                </details>
              </td>
            </tr>
          ))}
        </Table>
        <ActionForm action={saveEmployee.bind(null, null)} resetOnSuccess className="mt-4 border-t border-slate-100 pt-3">
          <Fields />
          <div className="mt-2"><Submit>Add employee</Submit></div>
        </ActionForm>
      </Card>
    </>
  );
}
