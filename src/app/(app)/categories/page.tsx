import { requireAdmin, must } from '@/lib/supabase/server';
import { Badge, Card, Field, PageHeader, Table, input, td } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { run, str, optId, type ActionResult } from '@/lib/actions';
import { GROUP_LABEL, type CashFlowGroup } from '@/lib/domain/reports';
import type { Category } from '@/lib/types';

const GROUPS = Object.keys(GROUP_LABEL) as CashFlowGroup[];

async function saveCategory(id: number | null, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  'use server';
  const s = await requireAdmin();
  return run(['/categories', '/bank', '/expenses', '/cashflow'], async () => {
    const row = { name: str(fd, 'name'), direction: str(fd, 'direction'), cash_flow_group: str(fd, 'cash_flow_group') };
    if (!row.name) throw new Error('Name is required');
    if (id) must(await s.db.from('categories').update(row).eq('id', id));
    else must(await s.db.from('categories').insert({ ...row, sort_order: 90 }));
    return 'Category saved';
  });
}

async function deleteCategory(id: number, _: ActionResult | null, __: FormData): Promise<ActionResult> {
  'use server';
  const s = await requireAdmin();
  return run(['/categories'], async () => {
    const { error } = await s.db.from('categories').delete().eq('id', id);
    if (error) throw new Error(error.code === '23503' ? 'This category is in use; rename it instead' : error.message);
    return 'Deleted';
  });
}

async function saveVendor(id: number | null, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  'use server';
  const s = await requireAdmin();
  return run(['/categories', '/bank'], async () => {
    const row = { name: str(fd, 'name'), default_category_id: optId(fd, 'default_category_id') };
    if (!row.name) throw new Error('Name is required');
    if (id) must(await s.db.from('vendors').update(row).eq('id', id));
    else must(await s.db.from('vendors').insert(row));
    return 'Vendor saved';
  });
}

export default async function CategoriesPage() {
  const s = await requireAdmin();
  const [{ data: cats }, { data: vendors }] = await Promise.all([
    s.db.from('categories').select('*').order('sort_order').order('name'),
    s.db.from('vendors').select('*').order('name'),
  ]);
  const list = (cats ?? []) as Category[];
  const debit = list.filter((c) => c.direction !== 'credit');
  const CatFields = ({ c }: { c?: Category }) => (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Name"><input name="name" required defaultValue={c?.name} className={`${input} w-56`} /></Field>
      <Field label="Applies to">
        <select name="direction" defaultValue={c?.direction ?? 'debit'} className={input}>
          <option value="debit">Money out</option><option value="credit">Money in</option><option value="any">Both</option>
        </select>
      </Field>
      <Field label="Cash flow line">
        <select name="cash_flow_group" defaultValue={c?.cash_flow_group ?? 'operating_payments'} className={input}>
          {GROUPS.map((g) => <option key={g} value={g}>{GROUP_LABEL[g]}</option>)}
        </select>
      </Field>
      <Submit variant={c ? 'secondary' : 'primary'}>{c ? 'Save' : 'Add category'}</Submit>
    </div>
  );
  return (
    <>
      <PageHeader title="Categories and vendors" subtitle="Categories decide where money appears in Expenses, Cash flow and Profit & loss. Built-in categories can be renamed but not deleted; “Client fees” is fixed." />
      <Card title="Categories">
        <Table head={['Name', 'Applies to', 'Cash flow line', '', '']}>
          {list.map((c) => (
            <tr key={c.id}>
              <td className={td}>{c.name} {c.is_system && <Badge>built-in</Badge>}</td>
              <td className={td}>{c.direction === 'debit' ? 'Money out' : c.direction === 'credit' ? 'Money in' : 'Both'}</td>
              <td className={td}>{GROUP_LABEL[c.cash_flow_group as CashFlowGroup]}</td>
              <td className={td}>
                {c.name !== 'Client fees' && (
                  <details><summary className="cursor-pointer text-brand">Edit</summary>
                    <ActionForm action={saveCategory.bind(null, c.id)} className="mt-2 w-[44rem] rounded border border-slate-200 bg-slate-50 p-2"><CatFields c={c} /></ActionForm>
                  </details>
                )}
              </td>
              <td className={td}>
                {!c.is_system && <ActionForm action={deleteCategory.bind(null, c.id)} inline><Submit variant="secondary" confirm="Delete this category?">Delete</Submit></ActionForm>}
              </td>
            </tr>
          ))}
        </Table>
        <ActionForm action={saveCategory.bind(null, null)} resetOnSuccess className="mt-4 border-t border-slate-100 pt-3"><CatFields /></ActionForm>
      </Card>
      <Card title="Vendors">
        <p className="mb-2 text-sm text-slate-600">Optional: name the people and companies you pay (landlord, APSPDCL, software sellers) to see spending by vendor and pick them while reconciling debits.</p>
        <Table head={['Vendor', 'Usual category', '']} empty="No vendors yet">
          {(vendors ?? []).map((v) => (
            <tr key={v.id}>
              <td className={td}>{v.name}</td>
              <td className={td}>{list.find((c) => c.id === v.default_category_id)?.name ?? '—'}</td>
              <td className={td}>
                <details><summary className="cursor-pointer text-brand">Edit</summary>
                  <ActionForm action={saveVendor.bind(null, v.id)} className="mt-2 flex items-end gap-2">
                    <input name="name" defaultValue={v.name} className={input} />
                    <select name="default_category_id" defaultValue={v.default_category_id ?? ''} className={input}><option value="">—</option>{debit.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                    <Submit variant="secondary">Save</Submit>
                  </ActionForm>
                </details>
              </td>
            </tr>
          ))}
        </Table>
        <ActionForm action={saveVendor.bind(null, null)} resetOnSuccess className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Vendor name"><input name="name" required className={`${input} w-56`} /></Field>
          <Field label="Usual category"><select name="default_category_id" className={input}><option value="">—</option>{debit.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Submit>Add vendor</Submit>
        </ActionForm>
      </Card>
    </>
  );
}
