import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/supabase/server';
import { loadReceipt } from '@/lib/server/invoice-data';
import { renderReceiptPdf } from '@/lib/server/invoice-pdf';

export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  const v = await loadReceipt(s, Number((await params).id));
  if (!v) return NextResponse.json({ error: 'Receipt not found' }, { status: 404 });
  if (v.receipt.method === 'opening_advance') return NextResponse.json({ error: 'Opening balances have no receipt' }, { status: 400 });
  const pdf = await renderReceiptPdf(v);
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="Receipt_${v.number.replace(/[^\w-]+/g, '_')}.pdf"`,
      'cache-control': 'private, no-store',
    },
  });
}
