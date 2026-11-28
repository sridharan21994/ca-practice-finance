import { requireAdmin } from '@/lib/supabase/server';
import { Card, Field, FilterBar, Money, Notice, PageHeader, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { BillingPreview, type PreviewRow } from './BillingPreview';
import { draftBulk, updateDraft } from './actions';
import { billingRows, FREQUENCY_LABEL, GST_MODE_LABEL, type FeeChange, type GstMode } from '@/lib/domain/billing';
import { formatDate, monthLabel, todayIST } from '@/lib/domain/dates';
import type { Engagement, FirmSettings, Invoice } from '@/lib/types';

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ month?: string; gst?: string; date?: string }> }) {
  const sp = await searchParams;
  const s = await requireAdmin();
  const { data: settings } = await s.db.from('firm_settings').select('*').single();
  const f = settings as FirmSettings;
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? '') ? sp.month! : todayIST().slice(0, 7);
  const gstMode = (['none', 'exclusive', 'inclusive'].includes(sp.gst ?? '') ? sp.gst : f.gst_registered ? 'exclusive' : 'none') as GstMode;
  const invoiceDate = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? '') ? sp.date! : todayIST();

  const [{ data: engs }, { data: invs }, { data: clients }, { data: drafts }, { data: changes }] = await Promise.all([
    s.db.from('engagements').select('*').eq('active', true),
    s.db.from('invoices').select('id, engagement_id, period_start, period_months, status').neq('status', 'cancelled').not('engagement_id', 'is', null),
    s.db.from('clients').select('id, code, name, state_code, status'),
    s.db.from('invoices').select('*').eq('status', 'draft').order('invoice_date').order('id'),
    s.db.from('engagement_fee_changes').select('engagement_id, effective_month, fee'),
  ]);
  const cById = new Map((clients ?? []).map((c) => [c.id as number, c]));
  const activeEngs = ((engs ?? []) as Engagement[]).filter((e) => cById.get(e.client_id)?.status === 'active');
  const rows: PreviewRow[] = billingRows(activeEngs, (invs ?? []) as Invoice[], month, (changes ?? []) as FeeChange[])
    .filter((r) => r.status !== 'not_due')
    .map((r) => {
      const c = cById.get(r.engagement.client_id)!;
      return {
        engagementId: r.engagement.id, clientName: c.name, clientCode: c.code, label: r.label,
        frequency: FREQUENCY_LABEL[r.engagement.frequency], amount: r.amount,
        status: r.status as PreviewRow['status'], reason: r.reason, intra: !c.state_code || c.state_code === f.state_code,
      };
    })
    .sort((a, b) => a.clientName.localeCompare(b.clientName));
  const draftList = (drafts ?? []) as Invoice[];

  return (
    <>
      <PageHeader title="Generate invoices" subtitle="Pick a month: monthly, quarterly (Apr/Jul/Oct/Jan), yearly (April) and one-time services due in it are listed. Edit fees, create drafts, then issue." />
      {gstMode !== 'none' && !f.gstin && (
        <Notice tone="amber">GST is selected but no GSTIN is saved in Settings. Tax invoices need the firm’s GSTIN.</Notice>
      )}
      <FilterBar>
        <Field label="Billing month"><input type="month" name="month" defaultValue={month} className={input} /></Field>
        <Field label="GST treatment">
          <select name="gst" defaultValue={gstMode} className={input}>
            {(Object.keys(GST_MODE_LABEL) as GstMode[]).map((m) => <option key={m} value={m}>{GST_MODE_LABEL[m]}</option>)}
          </select>
        </Field>
        <Field label="Invoice date"><input type="date" name="date" defaultValue={invoiceDate} className={input} /></Field>
      </FilterBar>

      <Card title={`Due in ${monthLabel(month)} — ${rows.length} services`}>
        {rows.length ? (
          <BillingPreview key={`${month}-${gstMode}-${invoiceDate}`} rows={rows} month={month} gstMode={gstMode} invoiceDate={invoiceDate} gstRate={Number(f.gst_rate)} />
        ) : <p className="text-sm text-slate-500">Nothing falls due this month.</p>}
      </Card>

      <Card title={`Drafts waiting to be issued — ${draftList.length}`}>
        <p className="mb-3 text-sm text-slate-600">
          Issuing assigns the next number in the financial-year series ({f.invoice_prefix}/YY-YY/NNN) in invoice-date order. Issued invoices are locked; to change one, cancel it and raise a new one.
        </p>
        <ActionForm action={draftBulk}>
          <Table head={['', 'Client', 'Description', 'Date', 'Fee', 'GST', 'Total', '']} empty="No drafts">
            {draftList.map((d) => (
              <tr key={d.id}>
                <td className={td}><input type="checkbox" name="ids" value={d.id} defaultChecked aria-label="Select draft" /></td>
                <td className={td}>{cById.get(d.client_id)?.name}</td>
                <td className={td}>{d.description}</td>
                <td className={td}>{formatDate(d.invoice_date)}</td>
                <td className={tdNum}><Money value={d.amount} /></td>
                <td className={td}>{d.gst_mode === 'none' ? '—' : `${d.gst_mode} ${d.gst_rate}%`}</td>
                <td className={tdNum}><Money value={d.total} /></td>
                <td className={td}>
                  <a href={`/invoices/${d.id}`} className="text-brand hover:underline">Preview</a>
                </td>
              </tr>
            ))}
          </Table>
          {!!draftList.length && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button name="op" value="issue" className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white">Issue selected</button>
              <select name="bulk_gst_mode" className={input} defaultValue="none">
                {(Object.keys(GST_MODE_LABEL) as GstMode[]).map((m) => <option key={m} value={m}>{GST_MODE_LABEL[m]}</option>)}
              </select>
              <button name="op" value="regst" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm">Apply GST option to selected</button>
              <button name="op" value="delete" className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm text-red-700">Delete selected</button>
            </div>
          )}
        </ActionForm>
        {!!draftList.length && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-brand">Edit a single draft</summary>
            <div className="mt-2 space-y-3">
              {draftList.map((d) => (
                <ActionForm key={d.id} action={updateDraft.bind(null, d.id)} className="grid grid-cols-2 items-end gap-2 rounded border border-slate-200 p-2 md:grid-cols-6">
                  <div className="text-sm font-medium md:col-span-6">{cById.get(d.client_id)?.name}</div>
                  <Field label="Description" className="col-span-2"><input name="description" defaultValue={d.description} className={`${input} w-full`} /></Field>
                  <Field label="Fee (₹)"><input name="amount" defaultValue={d.amount} inputMode="decimal" className={`${input} w-full`} /></Field>
                  <Field label="GST">
                    <select name="gst_mode" defaultValue={d.gst_mode} className={`${input} w-full`}>
                      {(Object.keys(GST_MODE_LABEL) as GstMode[]).map((m) => <option key={m} value={m}>{GST_MODE_LABEL[m]}</option>)}
                    </select>
                  </Field>
                  <Field label="Invoice date"><input type="date" name="invoice_date" defaultValue={d.invoice_date} className={`${input} w-full`} /></Field>
                  <Submit variant="secondary">Save</Submit>
                </ActionForm>
              ))}
            </div>
          </details>
        )}
      </Card>
    </>
  );
}
