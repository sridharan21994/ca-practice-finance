'use server';
import { requireAdmin, must } from '@/lib/supabase/server';
import { run, str, type ActionResult } from '@/lib/actions';

export async function cancelInvoice(id: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/invoices', '/due', '/billing', '/'], async () => {
    must(await s.db.rpc('cancel_invoice', { p_id: id, p_reason: str(fd, 'reason') }));
    return 'Invoice cancelled. Any money applied to it is back as advance and has been re-applied to other dues.';
  });
}

export async function emailInvoice(id: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const { requireSession } = await import('@/lib/supabase/server');
  const { loadInvoice } = await import('@/lib/server/invoice-data');
  const { renderInvoicePdf } = await import('@/lib/server/invoice-pdf');
  const { sendMail } = await import('@/lib/server/mail');
  const s = await requireSession();
  return run([], async () => {
    const to = str(fd, 'to');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new Error('Enter a valid email address');
    const v = await loadInvoice(s, id, true);
    if (!v) throw new Error('Invoice not found');
    if (v.invoice.status !== 'issued') throw new Error('Only issued invoices can be emailed');
    const pdf = await renderInvoicePdf(v);
    await sendMail({
      to, subject: str(fd, 'subject') || `Invoice ${v.invoice.invoice_no} from ${v.firm.firm_name}`,
      text: str(fd, 'message'), replyTo: v.firm.email || undefined,
      attachments: [{ filename: `Invoice_${(v.invoice.invoice_no ?? '').replace(/[^\w-]+/g, '_')}.pdf`, content: pdf }],
    });
    if (!v.client.email) await s.db.from('clients').update({ email: to }).eq('id', v.client.id);
    return `Emailed to ${to}`;
  });
}
