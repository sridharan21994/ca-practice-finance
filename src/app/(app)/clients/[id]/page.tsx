import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireSession } from '@/lib/supabase/server';
import { Badge, Card, Field, Money, PageHeader, Stat, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { ClientFields, EngagementFields } from '../ClientFields';
import { saveEngagement, saveOpening, unlockOpening, updateClient } from '../actions';
import { RecordReceiptForm } from '../../due/RecordReceiptForm';
import { OneOffInvoiceForm } from '@/components/OneOffInvoiceForm';
import type { Client, ClientBalance, Engagement, Invoice, InvoiceBalance, Receipt } from '@/lib/types';
import { FREQUENCY_LABEL } from '@/lib/domain/billing';
import { formatDate, periodLabel, todayIST } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

const METHOD: Record<Receipt['method'], string> = {
  bank: 'Bank', cash: 'Cash', cheque: 'Cheque', tds: 'TDS', opening_advance: 'Opening advance', adjustment: 'Adjustment',
};

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const s = await requireSession();
  const [{ data: client }, { data: bal }, { data: engs }, { data: invs }, { data: ibal }, { data: recs }, { data: ids }] = await Promise.all([
    s.db.from('clients').select('*').eq('id', id).maybeSingle(),
    s.db.from('client_balances').select('*').eq('client_id', id).maybeSingle(),
    s.db.from('engagements').select('*').eq('client_id', id).order('id'),
    s.db.from('invoices').select('*').eq('client_id', id).neq('status', 'draft').order('invoice_date').order('id'),
    s.db.from('invoice_balances').select('*').eq('client_id', id),
    s.db.from('receipts').select('*').eq('client_id', id).order('receipt_date').order('id'),
    s.db.from('payer_identities').select('id, kind, value, match_count').eq('client_id', id),
  ]);
  const engIds = ((engs ?? []) as Engagement[]).map((e) => e.id);
  const [{ data: feeChanges }, { data: staff }] = await Promise.all([
    s.db.from('engagement_fee_changes').select('*').in('engagement_id', engIds.length ? engIds : [-1]).order('effective_month'),
    s.db.from('profiles').select('id, full_name, role').in('role', ['admin', 'staff']).order('full_name'),
  ]);
  if (!client) notFound();
  const c = client as Client;
  const b = bal as ClientBalance;
  const balById = new Map(((ibal ?? []) as InvoiceBalance[]).map((x) => [x.id, x]));
  const admin = s.role === 'admin';

  // Ledger: issued invoices are debits, receipts are credits; cancelled invoices are shown but not counted.
  type Line = { date: string; kind: string; ref: string; debit: number; credit: number; note?: string; href?: string; pdf?: string };
  const lines: Line[] = [
    ...((invs ?? []) as Invoice[]).map((i) => ({
      date: i.invoice_date, kind: i.is_opening ? 'Opening balance' : i.status === 'cancelled' ? 'Invoice (cancelled)' : 'Invoice',
      ref: i.invoice_no ?? '', debit: i.status === 'cancelled' ? 0 : i.total, credit: 0,
      note: i.is_opening ? '' : i.period_start ? periodLabel(i.period_start.slice(0, 7), i.period_months ?? 1) : i.description,
      href: i.is_opening ? undefined : `/invoices/${i.id}`,
    })),
    ...((recs ?? []) as Receipt[]).map((r) => ({
      date: r.receipt_date, kind: METHOD[r.method], ref: r.reference ?? '', debit: 0, credit: r.amount, note: r.note ?? '',
      pdf: r.method === 'opening_advance' ? undefined : `/api/receipts/${r.id}/pdf`,
    })),
  ].sort((a, z) => a.date.localeCompare(z.date) || (a.debit ? -1 : 1));
  let running = 0;

  return (
    <>
      <PageHeader
        title={c.name}
        subtitle={<>{c.code}{c.tds_applicable && <> · <Badge tone="blue">TDS applicable</Badge></>}{c.status === 'inactive' && <> · <Badge>Inactive</Badge></>}</>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Billed" value={<Money value={b?.billed} />} />
        <Stat label="Received" value={<Money value={b?.received} />} />
        <Stat label="TDS" value={<Money value={b?.tds} />} />
        <Stat label="Advance" value={<Money value={b?.advance} />} />
        <Stat label="Outstanding" value={<Money value={b?.outstanding} />} tone={b?.outstanding > 0 ? 'bad' : 'good'} />
      </div>

      <Card title="Services and fees" actions={!admin && <span className="text-xs text-slate-500">Only the admin can change fees</span>}>
        <Table head={['Service', 'Billing', 'Fee per cycle', 'From', 'Until', 'Status', '']} empty="No services yet">
          {((engs ?? []) as Engagement[]).map((e) => (
            <tr key={e.id}>
              <td className={td}>{e.service}</td>
              <td className={td}>{FREQUENCY_LABEL[e.frequency]}</td>
              <td className={tdNum}><Money value={e.fee_per_cycle} /></td>
              <td className={td}>{e.start_month.slice(0, 7)}</td>
              <td className={td}>{e.end_month?.slice(0, 7) ?? '—'}</td>
              <td className={td}>{e.active ? <Badge tone="green">Active</Badge> : <Badge>Stopped</Badge>}</td>
              <td className={td}>
                {admin && (
                  <details>
                    <summary className="cursor-pointer text-brand">Edit</summary>
                    <ActionForm action={saveEngagement.bind(null, id, e.id)} className="mt-2 w-[44rem] rounded border border-slate-200 bg-slate-50 p-3">
                      <EngagementFields e={e} />
                      <div className="mt-2 flex flex-wrap items-end gap-3">
                        <Field label="New fee applies from (optional)"><input type="month" name="fee_from" className={input} /></Field>
                        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" name="active" defaultChecked={e.active} /> Active</label>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">To raise or lower the fee from a given month, change the fee and pick that month: earlier periods keep the old fee. Leave the month blank only to correct a mistake. Issued invoices never change.</p>
                      {(feeChanges ?? []).some((c) => c.engagement_id === e.id) && (
                        <p className="mt-2 text-xs text-slate-600">Fee history: {(feeChanges ?? []).filter((c) => c.engagement_id === e.id).map((c) => `${String(c.effective_month).slice(0, 7)} ₹${Number(c.fee).toLocaleString('en-IN')}`).join(' → ')}</p>
                      )}
                      <div className="mt-2"><Submit>Save service</Submit></div>
                    </ActionForm>
                  </details>
                )}
              </td>
            </tr>
          ))}
        </Table>
        {admin && (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-brand">Add a service (e.g. tax audit, GST audit)</summary>
            <ActionForm action={saveEngagement.bind(null, id, null)} className="mt-2" resetOnSuccess>
              <EngagementFields />
              <div className="mt-2"><Submit>Add service</Submit></div>
            </ActionForm>
          </details>
        )}
      </Card>

      {admin && (
        <Card title="Raise a one-off invoice">
          <OneOffInvoiceForm clientId={id} defaultMode="none" />
        </Card>
      )}

      <Card title="Ledger">
        <Table head={['Date', 'Entry', 'Reference', 'Details', 'Debit', 'Credit', 'Balance', 'Open']} empty="No invoices or receipts yet">
          {lines.map((l, i) => {
            running = round2(running + l.debit - l.credit);
            return (
              <tr key={i}>
                <td className={td}>{formatDate(l.date)}</td>
                <td className={td}>{l.kind}{l.pdf && <a href={l.pdf} className="ml-2 text-xs text-brand hover:underline">receipt PDF</a>}</td>
                <td className={td}>{l.href ? <Link href={l.href} className="text-brand hover:underline">{l.ref}</Link> : l.ref}</td>
                <td className={`${td} max-w-xs truncate text-slate-600`} title={l.note}>{l.note}</td>
                <td className={tdNum}>{l.debit ? <Money value={l.debit} /> : ''}</td>
                <td className={tdNum}>{l.credit ? <Money value={l.credit} /> : ''}</td>
                <td className={tdNum}><Money value={running} /></td>
                <td className={tdNum}>{l.href && l.debit ? <Money value={balById.get(Number(l.href.split('/').pop()))?.balance} muted /> : ''}</td>
              </tr>
            );
          })}
        </Table>
        <p className="mt-2 text-xs text-slate-500">A negative balance is an advance held for the client.</p>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Record cash, cheque or TDS">
          <RecordReceiptForm clientId={id} tdsApplicable={c.tds_applicable} />
        </Card>

        <Card title="Opening balances">
          {c.opening_locked ? (
            <div className="text-sm">
              <p>Outstanding <Money value={c.opening_outstanding} /> · advance <Money value={c.opening_advance} /> as of {formatDate(c.opening_as_of)}. <Badge tone="green">Verified and locked</Badge></p>
              {admin && <ActionForm action={unlockOpening.bind(null, id)} className="mt-2"><Submit variant="secondary">Unlock to correct</Submit></ActionForm>}
            </div>
          ) : admin ? (
            <ActionForm action={saveOpening.bind(null, id)}>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Outstanding (₹)"><input name="outstanding" inputMode="decimal" defaultValue={c.opening_outstanding || ''} className={`${input} w-full`} /></Field>
                <Field label="Advance held (₹)"><input name="advance" inputMode="decimal" defaultValue={c.opening_advance || ''} className={`${input} w-full`} /></Field>
                <Field label="As of"><input name="as_of" type="date" defaultValue={c.opening_as_of ?? todayIST()} className={`${input} w-full`} /></Field>
              </div>
              <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" name="lock" /> Verified — lock these figures</label>
              <div className="mt-2"><Submit>Save opening balances</Submit></div>
            </ActionForm>
          ) : <p className="text-sm text-slate-500">Not verified yet. The admin enters these.</p>}
        </Card>
      </div>

      <Card title="Payer identities learned for this client">
        {(ids ?? []).length ? (
          <div className="flex flex-wrap gap-2 text-sm">
            {(ids ?? []).map((i) => <Badge key={i.id} tone="blue">{i.kind}: {i.value} ({i.match_count} matches)</Badge>)}
          </div>
        ) : <p className="text-sm text-slate-500">None yet. They are saved when you confirm a bank receipt for this client.</p>}
      </Card>

      <Card title="Client details">
        <ActionForm action={updateClient.bind(null, id)}>
          <ClientFields c={c} />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <select name="status" defaultValue={c.status} className={input}><option value="active">Active</option><option value="inactive">Inactive</option></select>
            {admin ? (
              <select name="assigned_to" defaultValue={c.assigned_to ?? ''} className={input} aria-label="Handled by">
                <option value="">Handled by: anyone</option>
                {(staff ?? []).map((u) => <option key={u.id} value={u.id}>Handled by: {u.full_name}</option>)}
              </select>
            ) : <input type="hidden" name="assigned_to" value={c.assigned_to ?? ''} />}
            <Submit>Save details</Submit>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
