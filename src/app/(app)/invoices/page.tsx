import Link from 'next/link';
import { requireSession } from '@/lib/supabase/server';
import { Badge, Card, FilterBar, LinkButton, Money, PageHeader, Table, input, td, tdNum } from '@/components/ui';
import type { Invoice, InvoiceBalance } from '@/lib/types';
import { formatDate, fyOf, todayIST } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ fy?: string; status?: string; q?: string }> }) {
  const sp = await searchParams;
  const fy = sp.fy ?? fyOf(todayIST());
  const status = sp.status ?? 'issued';
  const q = sp.q ?? '';
  const s = await requireSession();
  let query = s.db.from('invoices').select('*').eq('is_opening', false).order('invoice_no', { ascending: false, nullsFirst: true });
  if (status !== 'all') query = query.eq('status', status);
  if (fy !== 'all' && status !== 'draft') query = query.eq('fy', fy);
  const [{ data: invs }, { data: bals }, { data: clients }, { data: series }] = await Promise.all([
    query, s.db.from('invoice_balances').select('id, balance'), s.db.from('clients').select('id, name'),
    s.db.from('invoice_series').select('fy').order('fy', { ascending: false }),
  ]);
  const name = new Map((clients ?? []).map((c) => [c.id as number, c.name as string]));
  const bal = new Map(((bals ?? []) as Pick<InvoiceBalance, 'id' | 'balance'>[]).map((b) => [b.id, b.balance]));
  const rows = ((invs ?? []) as Invoice[]).filter((i) => !q || `${name.get(i.client_id)} ${i.invoice_no}`.toLowerCase().includes(q.toLowerCase()));
  const fys = Array.from(new Set([fy, ...(series ?? []).map((x) => x.fy as string)]));
  const total = round2(rows.filter((r) => r.status === 'issued').reduce((a, r) => a + r.total, 0));

  return (
    <>
      <PageHeader title="Invoice register" subtitle={<>{rows.length} invoices · issued value <Money value={total} /></>}
        actions={fy !== 'all' && <LinkButton href={`/api/export/invoices?fy=${fy}`}>GST register / GSTR-1 (Excel)</LinkButton>} />
      <FilterBar>
        <select name="fy" defaultValue={fy} className={input}>
          {fys.map((f) => <option key={f} value={f}>FY {f}</option>)}<option value="all">All years</option>
        </select>
        <select name="status" defaultValue={status} className={input}>
          <option value="issued">Issued</option><option value="draft">Drafts</option><option value="cancelled">Cancelled</option><option value="all">All</option>
        </select>
        <input name="q" defaultValue={q} placeholder="Client or number" className={input} />
      </FilterBar>
      <Card>
        <Table head={['Invoice no.', 'Date', 'Client', 'Description', 'Taxable', 'GST', 'Total', 'Balance', 'Status']} empty="No invoices">
          {rows.map((i) => (
            <tr key={i.id}>
              <td className={td}><Link href={`/invoices/${i.id}`} className="font-medium text-brand hover:underline">{i.invoice_no ?? 'Draft'}</Link></td>
              <td className={td}>{formatDate(i.invoice_date)}</td>
              <td className={td}><Link href={`/clients/${i.client_id}`} className="hover:underline">{name.get(i.client_id)}</Link></td>
              <td className={`${td} max-w-xs truncate`} title={i.description}>{i.description}</td>
              <td className={tdNum}><Money value={i.taxable_value} /></td>
              <td className={tdNum}><Money value={i.cgst + i.sgst + i.igst} muted /></td>
              <td className={tdNum}><Money value={i.total} /></td>
              <td className={tdNum}>{i.status === 'issued' ? <Money value={bal.get(i.id)} muted /> : ''}</td>
              <td className={td}>
                {i.status === 'issued' ? (bal.get(i.id)! <= 0 ? <Badge tone="green">Paid</Badge> : <Badge tone="amber">Due</Badge>)
                  : i.status === 'draft' ? <Badge>Draft</Badge> : <Badge tone="red">Cancelled</Badge>}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
