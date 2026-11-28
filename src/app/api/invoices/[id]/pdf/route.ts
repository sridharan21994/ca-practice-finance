import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/supabase/server';
import { loadInvoice } from '@/lib/server/invoice-data';
import { renderInvoicePdf } from '@/lib/server/invoice-pdf';

export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  const v = await loadInvoice(s, Number((await params).id), true);
  if (!v) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  const pdf = await renderInvoicePdf(v);
  const name = (v.invoice.invoice_no ?? `draft-${v.invoice.id}`).replace(/[^\w-]+/g, '_');
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="Invoice_${name}.pdf"`,
      'cache-control': 'private, no-store',
    },
  });
}
