import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireSession } from '@/lib/supabase/server';
import { loadInvoice } from '@/lib/server/invoice-data';
import { InvoiceSheet } from '@/components/InvoiceSheet';
import { PrintButton } from '@/components/PrintButton';
import { Badge, Card, Field, LinkButton, Money, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { cancelInvoice } from '../actions';
import { formatDate } from '@/lib/domain/dates';

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const s = await requireSession();
  const v = await loadInvoice(s, id);
  if (!v) notFound();
  const { data: allocs } = await s.db.from('allocations').select('amount, receipts(receipt_date, method, reference)').eq('invoice_id', id);
  const i = v.invoice;
  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/clients/${i.client_id}`} className="text-sm text-brand hover:underline">← {v.client.name}</Link>
        <span className="flex-1" />
        {i.status === 'draft' && <Badge tone="amber">Draft — issue it from Generate invoices</Badge>}
        {i.status === 'cancelled' && <Badge tone="red">Cancelled: {i.cancel_reason}</Badge>}
        <PrintButton />
        <LinkButton href={`/api/invoices/${id}/pdf`} variant="primary">Download PDF</LinkButton>
      </div>
      <div className="rounded-lg border border-slate-200 shadow-sm print:border-0 print:shadow-none">
        <InvoiceSheet v={v} />
      </div>
      <div className="no-print mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="Payments applied">
          <Table head={['Date', 'Type', 'Reference', 'Amount']} empty="No payments yet">
            {(allocs ?? []).map((a, k) => {
              const r = (Array.isArray(a.receipts) ? a.receipts[0] : a.receipts) as { receipt_date: string; method: string; reference: string | null } | null;
              return (
                <tr key={k}>
                  <td className={td}>{formatDate(r?.receipt_date)}</td><td className={td}>{r?.method}</td>
                  <td className={td}>{r?.reference}</td><td className={tdNum}><Money value={a.amount} /></td>
                </tr>
              );
            })}
          </Table>
        </Card>
        {s.role === 'admin' && i.status !== 'cancelled' && !i.is_opening && (
          <Card title={i.status === 'draft' ? 'Delete draft' : 'Cancel invoice'}>
            <ActionForm action={cancelInvoice.bind(null, id)}>
              {i.status === 'issued' && (
                <Field label="Reason (kept on record)"><input name="reason" required className={`${input} w-full`} /></Field>
              )}
              <p className="my-2 text-xs text-slate-500">
                {i.status === 'issued' ? 'The number is kept and never reused. Payments already applied go back to the client as advance.' : 'Drafts have no number yet, so they are simply deleted.'}
              </p>
              <Submit variant="danger" confirm={i.status === 'issued' ? 'Cancel this invoice? This cannot be undone.' : 'Delete this draft?'}>
                {i.status === 'issued' ? 'Cancel invoice' : 'Delete draft'}
              </Submit>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
