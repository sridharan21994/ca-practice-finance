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
