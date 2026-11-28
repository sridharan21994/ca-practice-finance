import { requireAdmin } from '@/lib/supabase/server';
import { Card, FilterBar, PageHeader, Table, input, td } from '@/components/ui';

const TABLES = ['clients', 'engagements', 'engagement_fee_changes', 'invoices', 'receipts', 'payer_identities', 'firm_settings',
  'invoice_series', 'employees', 'bank_accounts', 'cash_expenses'];
const SKIP = new Set(['created_at', 'updated_at', 'issued_at']);

function changes(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string {
  if (!before) return Object.entries(after ?? {}).filter(([k, v]) => v != null && !SKIP.has(k) && k !== 'id').slice(0, 6).map(([k, v]) => `${k}: ${String(v)}`).join(', ');
  if (!after) return 'deleted';
  return Object.keys(after).filter((k) => !SKIP.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((k) => `${k}: ${String(before[k] ?? '—')} → ${String(after[k] ?? '—')}`).join(', ');
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ table?: string; row?: string }> }) {
  const sp = await searchParams;
  const s = await requireAdmin();
  let q = s.db.from('audit_log').select('*').order('at', { ascending: false }).limit(300);
  if (sp.table) q = q.eq('table_name', sp.table);
  if (sp.row) q = q.eq('row_id', sp.row);
  const [{ data }, { data: people }] = await Promise.all([q, s.db.from('profiles').select('id, full_name')]);
  const who = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every change to clients, fees, invoices, receipts, mappings, settings and salaries, newest first (last 300)." />
      <FilterBar>
        <select name="table" defaultValue={sp.table ?? ''} className={input}><option value="">All tables</option>{TABLES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
        <input name="row" defaultValue={sp.row ?? ''} placeholder="Row id" className={`${input} w-24`} />
      </FilterBar>
      <Card>
        <Table head={['When', 'Who', 'Table', 'Row', 'Action', 'Changes']} empty="Nothing logged yet">
          {(data ?? []).map((a) => (
            <tr key={a.id}>
              <td className={`${td} whitespace-nowrap`}>{new Date(a.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}</td>
              <td className={td}>{a.user_id ? who.get(a.user_id) ?? 'unknown' : 'system'}</td>
              <td className={td}>{a.table_name}</td><td className={td}>{a.row_id}</td><td className={td}>{a.action}</td>
              <td className={`${td} max-w-xl break-words text-xs text-slate-600`}>{changes(a.before, a.after)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
