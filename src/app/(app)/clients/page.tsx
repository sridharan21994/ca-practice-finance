import Link from 'next/link';
import { requireSession } from '@/lib/supabase/server';
import { Badge, Card, FilterBar, LinkButton, Money, PageHeader, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { ClientFields, EngagementFields } from './ClientFields';
import { createClient } from './actions';
import type { ClientBalance, Engagement } from '@/lib/types';
import { cycleMonths } from '@/lib/domain/billing';
import { round2 } from '@/lib/domain/money';

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; mine?: string }> }) {
  const { q = '', status = 'active', mine = '' } = await searchParams;
  const s = await requireSession();
  let query = s.db.from('client_balances').select('*').order('name');
  if (status !== 'all') query = query.eq('status', status);
  if (q) query = query.or(`name.ilike.%${q.replace(/[%,()]/g, '')}%,code.ilike.%${q.replace(/[%,()]/g, '')}%`);
  if (mine) {
    const { data: ids } = await s.db.from('clients').select('id').eq('assigned_to', s.userId);
    query = query.in('client_id', (ids ?? []).map((x) => x.id).concat(-1));
  }
  const [{ data: clients }, { data: engs }] = await Promise.all([
    query,
    s.db.from('engagements').select('client_id, frequency, fee_per_cycle, active').eq('active', true),
  ]);
  const monthly = new Map<number, number>();
  (engs as Pick<Engagement, 'client_id' | 'frequency' | 'fee_per_cycle'>[] ?? []).forEach((e) => {
    if (e.frequency === 'one_time') return;
    monthly.set(e.client_id, round2((monthly.get(e.client_id) ?? 0) + e.fee_per_cycle / cycleMonths(e.frequency)));
  });
  const rows = (clients ?? []) as ClientBalance[];
  const totalMonthly = rows.reduce((a, c) => a + (monthly.get(c.client_id) ?? 0), 0);

  return (
    <>
      <PageHeader
        actions={<>
          <LinkButton href="/api/export/clients">Export to Excel</LinkButton>
          {s.role === 'admin' && <LinkButton href="/clients/import">Import from Excel</LinkButton>}
        </>}
        title="Clients"
        subtitle={<>{rows.length} clients · recurring fees <Money value={totalMonthly} /> a month (<Money value={totalMonthly * 12} /> a year)</>}
      />
      <FilterBar>
        <input name="q" defaultValue={q} placeholder="Search name or code" className={input} />
        <select name="status" defaultValue={status} className={input}>
          <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option>
        </select>
        <label className="flex items-center gap-1 pb-1.5 text-sm"><input type="checkbox" name="mine" value="1" defaultChecked={!!mine} /> Only clients I handle</label>
      </FilterBar>
      <Card>
        <Table head={['Code', 'Client', 'Recurring / month', 'Billed', 'Received', 'TDS', 'Advance', 'Outstanding']} empty="No clients match">
          {rows.map((c) => (
            <tr key={c.client_id} className="hover:bg-slate-50">
              <td className={td}>{c.code}</td>
              <td className={td}>
                <Link href={`/clients/${c.client_id}`} className="font-medium text-brand hover:underline">{c.name}</Link>
                {c.tds_applicable && <span className="ml-2"><Badge tone="blue">TDS</Badge></span>}
                {c.status === 'inactive' && <span className="ml-2"><Badge>Inactive</Badge></span>}
              </td>
              <td className={tdNum}><Money value={monthly.get(c.client_id) ?? 0} muted /></td>
              <td className={tdNum}><Money value={c.billed} muted /></td>
              <td className={tdNum}><Money value={c.received} muted /></td>
              <td className={tdNum}><Money value={c.tds} muted /></td>
              <td className={tdNum}><Money value={c.advance} muted /></td>
              <td className={`${tdNum} font-medium ${c.outstanding > 0 ? 'text-red-700' : ''}`}><Money value={c.outstanding} muted /></td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Add a client">
        <ActionForm action={createClient}>
          <ClientFields />
          {s.role === 'admin' && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <p className="mb-2 text-xs text-slate-500">Main service (optional; you can add more services on the client page)</p>
              <EngagementFields />
            </div>
          )}
          <div className="mt-3"><Submit>Add client</Submit></div>
        </ActionForm>
      </Card>
    </>
  );
}
