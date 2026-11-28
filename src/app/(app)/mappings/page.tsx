import { revalidatePath } from 'next/cache';
import { requireSession, requireAdmin, must } from '@/lib/supabase/server';
import { Badge, Card, Field, FilterBar, PageHeader, Table, input, td } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { run, str, type ActionResult } from '@/lib/actions';
import { normalizeIdentity, type IdentityKind } from '@/lib/domain/matching';
import { autoMatch, summary } from '@/lib/server/reconcile';
import { formatDate } from '@/lib/domain/dates';

async function toggle(fd: FormData) {
  'use server';
  const s = await requireSession();
  must(await s.db.from('payer_identities').update({ active: fd.get('active') === 'true' }).eq('id', Number(fd.get('id'))));
  revalidatePath('/mappings');
}

async function remove(fd: FormData) {
  'use server';
  const s = await requireAdmin();
  must(await s.db.from('payer_identities').delete().eq('id', Number(fd.get('id'))));
  revalidatePath('/mappings');
}

async function addMapping(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  'use server';
  const s = await requireSession();
  return run(['/mappings', '/bank'], async () => {
    const kind = str(fd, 'kind') as IdentityKind;
    const value = normalizeIdentity(kind, str(fd, 'value'));
    const min = kind === 'keyword' ? 6 : kind === 'account' ? 6 : kind === 'name' ? 5 : 5;
    if (value.length < min) throw new Error(`Too short to be safe; use at least ${min} characters`);
    const [type, id] = str(fd, 'target').split(':');
    if (!id) throw new Error('Choose what this payer maps to');
    must(await s.db.from('payer_identities').insert({
      kind, value, direction: type === 'c' ? 'credit' : str(fd, 'direction') === 'credit' ? 'credit' : 'debit',
      client_id: type === 'c' ? Number(id) : null, category_id: type === 'k' ? Number(id) : null, created_by: s.userId,
    }));
    return `Mapping added. ${summary(await autoMatch(s))}`;
  });
}

export default async function MappingsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = '' } = await searchParams;
  const s = await requireSession();
  const [{ data: ids }, { data: clients }, { data: cats }, { data: emps }] = await Promise.all([
    s.db.from('payer_identities').select('*').order('created_at', { ascending: false }),
    s.db.from('clients').select('id, name').order('name'),
    s.db.from('categories').select('id, name, direction').order('sort_order'),
    s.role === 'admin' ? s.db.from('employees').select('id, name') : Promise.resolve({ data: [] as { id: number; name: string }[] }),
  ]);
  const cName = new Map((clients ?? []).map((c) => [c.id, c.name]));
  const kName = new Map((cats ?? []).map((c) => [c.id, c.name]));
  const eName = new Map((emps ?? []).map((e) => [e.id, e.name]));
  const rows = (ids ?? []).filter((i) => {
    const t = `${i.value} ${cName.get(i.client_id) ?? ''} ${kName.get(i.category_id) ?? ''}`.toLowerCase();
    return !q || t.includes(q.toLowerCase());
  });
  return (
    <>
      <PageHeader title="Mappings" subtitle="Payer identities the system has learned. An exact UPI ID wins over account digits, then an exact name, then a keyword. If two mappings point to different places, the transaction waits for a person." />
      <FilterBar><input name="q" defaultValue={q} placeholder="Search value, client or category" className={input} /></FilterBar>
      <Card>
        <Table head={['Type', 'Value', 'Direction', 'Maps to', 'Used', 'Last used', 'Status', '']} empty="No mappings yet. They are created when you confirm transactions on the Reconcile page.">
          {rows.map((i) => (
            <tr key={i.id}>
              <td className={td}>{i.kind}</td>
              <td className={`${td} font-mono text-xs`}>{i.value}</td>
              <td className={td}>{i.direction}</td>
              <td className={td}>{i.client_id ? cName.get(i.client_id) : `${kName.get(i.category_id)}${i.employee_id ? ` · ${eName.get(i.employee_id) ?? 'employee'}` : ''}`}</td>
              <td className={td}>{i.match_count}</td>
              <td className={td}>{i.last_matched_at ? formatDate(String(i.last_matched_at).slice(0, 10)) : '—'}</td>
              <td className={td}>{i.active ? <Badge tone="green">Active</Badge> : <Badge>Off</Badge>}</td>
              <td className={`${td} flex gap-2`}>
                <form action={toggle}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="active" value={String(!i.active)} /><button className="text-brand underline">{i.active ? 'Turn off' : 'Turn on'}</button></form>
                {s.role === 'admin' && <form action={remove}><input type="hidden" name="id" value={i.id} /><button className="text-red-700 underline">Delete</button></form>}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Add a mapping by hand">
        <ActionForm action={addMapping} resetOnSuccess className="flex flex-wrap items-end gap-2">
          <Field label="Type">
            <select name="kind" className={input}><option value="vpa">UPI ID</option><option value="name">Payer name</option><option value="keyword">Keyword</option><option value="account">Account digits</option></select>
          </Field>
          <Field label="Value"><input name="value" required className={`${input} w-56`} /></Field>
          <Field label="Direction (for categories)">
            <select name="direction" className={input}><option value="debit">Money out</option><option value="credit">Money in</option></select>
          </Field>
          <Field label="Maps to">
            <select name="target" required className={`${input} max-w-xs`} defaultValue="">
              <option value="">Choose…</option>
              <optgroup label="Clients (money in)">{(clients ?? []).map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>
              <optgroup label="Categories">{(cats ?? []).filter((c) => c.name !== 'Client fees').map((c) => <option key={c.id} value={`k:${c.id}`}>{c.name}</option>)}</optgroup>
            </select>
          </Field>
          <Submit>Add</Submit>
        </ActionForm>
      </Card>
    </>
  );
}
