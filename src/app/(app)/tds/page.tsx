import Link from 'next/link';
import { requireSession } from '@/lib/supabase/server';
import { Badge, Card, Field, FilterBar, Money, PageHeader, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { bookCredit, importTds, linkCredit } from './actions';
import { reconcileTds } from '@/lib/domain/tds';
import { formatDate, fyOf, todayIST } from '@/lib/domain/dates';

const STATUS = {
  matched: <Badge tone="green">Matches</Badge>, missing_in_books: <Badge tone="amber">Not recorded in books</Badge>,
  not_in_26as: <Badge tone="red">Not in 26AS yet</Badge>, mismatch: <Badge tone="amber">Amounts differ</Badge>,
};

export default async function TdsPage({ searchParams }: { searchParams: Promise<{ fy?: string }> }) {
  const fy = (await searchParams).fy ?? fyOf(todayIST());
  const s = await requireSession();
  const [{ data: credits }, { data: recorded }, { data: clients }] = await Promise.all([
    s.db.from('tds_credits').select('*').eq('fy', fy).order('deductor_name'),
    s.db.from('receipts').select('client_id, tds_fy, amount').eq('method', 'tds').eq('tds_fy', fy),
    s.db.from('clients').select('id, name, tds_applicable').order('name'),
  ]);
  const cName = new Map((clients ?? []).map((c) => [c.id, c.name]));
  const recon = reconcileTds(credits ?? [], recorded ?? []);
  const unlinked = (credits ?? []).filter((c) => !c.client_id);

  return (
    <>
      <PageHeader title="TDS and Form 26AS / AIS" subtitle="Import the 26AS text file from TRACES or the AIS/26AS spreadsheet, link deductors to clients, and compare with the TDS recorded in the books." />
      <div className="grid gap-5 lg:grid-cols-[1fr_auto]">
        <FilterBar><Field label="Financial year"><input name="fy" defaultValue={fy} className={`${input} w-28`} /></Field></FilterBar>
        <Card title="Import 26AS / AIS">
          <ActionForm action={importTds} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="fy" value={fy} />
            <input type="file" name="file" accept=".txt,.csv,.xlsx" required className="text-sm" />
            <Submit>Import</Submit>
          </ActionForm>
        </Card>
      </div>

      <Card title={`Reconciliation — FY ${fy}`}>
        <Table head={['Client', 'TDS in 26AS', 'TDS in books', 'Difference', 'Status']} empty="Import 26AS or record TDS to see the comparison">
          {recon.map((r) => (
            <tr key={`${r.clientId}-${r.fy}`}>
              <td className={td}><Link className="hover:underline" href={`/clients/${r.clientId}`}>{cName.get(r.clientId)}</Link></td>
              <td className={tdNum}><Money value={r.as26} /></td><td className={tdNum}><Money value={r.recorded} /></td>
              <td className={tdNum}><Money value={r.difference} muted /></td><td className={td}>{STATUS[r.status]}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={`26AS lines — ${(credits ?? []).length}${unlinked.length ? ` (${unlinked.length} not linked)` : ''}`}>
        <Table head={['Deductor', 'TAN', 'Section', 'Date', 'Paid', 'TDS', 'Client', 'Books']} empty="No 26AS lines for this year">
          {(credits ?? []).map((c) => (
            <tr key={c.id}>
              <td className={td}>{c.deductor_name}</td><td className={td}>{c.tan}</td><td className={td}>{c.section}</td>
              <td className={td}>{formatDate(c.transaction_date)}</td>
              <td className={tdNum}><Money value={c.amount_paid} muted /></td><td className={tdNum}><Money value={c.tds_amount} /></td>
              <td className={td}>
                <ActionForm action={linkCredit.bind(null, c.id)} inline>
                  <select name="client_id" defaultValue={c.client_id ?? ''} className={`${input} max-w-[14rem]`}>
                    <option value="">Not linked</option>
                    {(clients ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                  {c.tan && <label className="ml-1 text-xs"><input type="checkbox" name="save_tan" defaultChecked /> save TAN</label>}
                  <button className="ml-1 text-sm text-brand underline">Link</button>
                </ActionForm>
              </td>
              <td className={td}>
                {c.receipt_id ? <Badge tone="green">Recorded</Badge> : c.client_id ? (
                  <ActionForm action={bookCredit.bind(null, c.id)} inline><Submit variant="secondary">Record TDS</Submit></ActionForm>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
