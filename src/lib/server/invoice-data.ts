import 'server-only';
import type { Session } from '@/lib/supabase/server';
import type { Client, FirmSettings, Invoice, InvoiceBalance } from '@/lib/types';

export interface InvoiceView {
  invoice: Invoice; client: Client; firm: FirmSettings; balance: InvoiceBalance | null;
  received: number; signature: Uint8Array | null; signatureUrl: string | null;
}

export async function loadInvoice(s: Session, id: number, withSignatureBytes = false): Promise<InvoiceView | null> {
  const { data: invoice } = await s.db.from('invoices').select('*').eq('id', id).maybeSingle();
  if (!invoice) return null;
  const [{ data: client }, { data: firm }, { data: balance }] = await Promise.all([
    s.db.from('clients').select('*').eq('id', invoice.client_id).single(),
    s.db.from('firm_settings').select('*').single(),
    s.db.from('invoice_balances').select('*').eq('id', id).maybeSingle(),
  ]);
  const f = firm as FirmSettings;
  let signature: Uint8Array | null = null;
  let signatureUrl: string | null = null;
  if (f.signature_path) {
    if (withSignatureBytes) {
      const { data } = await s.db.storage.from('branding').download(f.signature_path);
      if (data) signature = new Uint8Array(await data.arrayBuffer());
    } else {
      const { data } = await s.db.storage.from('branding').createSignedUrl(f.signature_path, 600);
      signatureUrl = data?.signedUrl ?? null;
    }
  }
  const b = balance as InvoiceBalance | null;
  return {
    invoice: invoice as Invoice, client: client as Client, firm: f, balance: b,
    received: b ? Number(b.total) - Number(b.balance) : 0, signature, signatureUrl,
  };
}

export interface ReceiptView {
  receipt: { id: number; receipt_date: string; amount: number; method: string; reference: string | null; note: string | null };
  client: Client; firm: FirmSettings; applied: { invoice_no: string | null; amount: number; is_opening: boolean }[];
  unallocated: number; signature: Uint8Array | null; number: string;
}

export async function loadReceipt(s: Session, id: number): Promise<ReceiptView | null> {
  const { data: r } = await s.db.from('receipts').select('*').eq('id', id).maybeSingle();
  if (!r) return null;
  const [{ data: client }, { data: firm }, { data: allocs }, { data: bal }] = await Promise.all([
    s.db.from('clients').select('*').eq('id', r.client_id).single(),
    s.db.from('firm_settings').select('*').single(),
    s.db.from('allocations').select('amount, invoices(invoice_no, is_opening)').eq('receipt_id', id),
    s.db.from('receipt_balances').select('unallocated').eq('id', id).maybeSingle(),
  ]);
  const f = firm as FirmSettings;
  let signature: Uint8Array | null = null;
  if (f.signature_path) {
    const { data } = await s.db.storage.from('branding').download(f.signature_path);
    if (data) signature = new Uint8Array(await data.arrayBuffer());
  }
  const fy = (await import('@/lib/domain/dates')).fyOf(r.receipt_date);
  return {
    receipt: r, client: client as Client, firm: f, signature, unallocated: Number(bal?.unallocated ?? 0),
    number: `RCPT/${fy.slice(2, 4)}-${fy.slice(5)}/${String(r.id).padStart(5, '0')}`,
    applied: (allocs ?? []).map((a) => {
      const inv = (Array.isArray(a.invoices) ? a.invoices[0] : a.invoices) as { invoice_no: string | null; is_opening: boolean } | null;
      return { invoice_no: inv?.invoice_no ?? null, is_opening: !!inv?.is_opening, amount: Number(a.amount) };
    }),
  };
}
