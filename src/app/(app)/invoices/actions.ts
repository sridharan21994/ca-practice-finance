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
