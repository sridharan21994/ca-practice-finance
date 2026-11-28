'use server';
import { requireAdmin, requireSession, must } from '@/lib/supabase/server';
import { run, str, num, optStr, optId, type ActionResult } from '@/lib/actions';

export async function recordReceipt(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireSession();
  const clientId = Number(str(fd, 'client_id'));
  return run(['/due', `/clients/${clientId}`, '/'], async () => {
    const method = str(fd, 'method');
    const amount = num(fd, 'amount');
    const date = str(fd, 'date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Choose the receipt date');
    if (method === 'tds' && !optStr(fd, 'reference')) throw new Error('For TDS, give the evidence (e.g. "Form 26AS Q2" or the challan/certificate number)');
    must(await s.db.rpc('record_receipt', {
      p_client: clientId, p_date: date, p_amount: amount, p_method: method,
      p_reference: optStr(fd, 'reference'), p_note: optStr(fd, 'note'), p_invoice: optId(fd, 'invoice_id'),
      p_tds_section: method === 'tds' ? optStr(fd, 'tds_section') ?? '194J' : null,
    }));
    return `${method === 'tds' ? 'TDS' : 'Receipt'} of ₹${amount.toLocaleString('en-IN')} recorded`;
  });
}

export async function deleteReceipt(id: number, _?: ActionResult | null, __?: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/due', '/clients', '/'], async () => {
    must(await s.db.rpc('delete_receipt', { p_id: id }));
    return 'Receipt deleted';
  });
}
