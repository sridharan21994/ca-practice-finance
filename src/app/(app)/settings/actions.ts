'use server';
import { requireAdmin, must } from '@/lib/supabase/server';
import { run, str, optStr, num, bool, type ActionResult } from '@/lib/actions';

export async function saveSettings(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/settings', '/billing', '/invoices'], async () => {
    const gstin = optStr(fd, 'gstin')?.toUpperCase() ?? null;
    if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gstin)) throw new Error('GSTIN format looks wrong');
    const prefix = str(fd, 'invoice_prefix');
    if (!/^[A-Za-z0-9-]{1,12}$/.test(prefix)) throw new Error('Invoice prefix: letters, digits or hyphen, up to 12');
    const rate = num(fd, 'gst_rate');
    if (rate < 0 || rate > 28) throw new Error('GST rate looks wrong');
    must(await s.db.from('firm_settings').update({
      firm_name: str(fd, 'firm_name'), address: str(fd, 'address'), phone: str(fd, 'phone'), email: str(fd, 'email'),
      state_code: str(fd, 'state_code'), state_name: str(fd, 'state_name'), gstin, pan: optStr(fd, 'pan')?.toUpperCase() ?? null,
      gst_registered: bool(fd, 'gst_registered'), gst_rate: rate, invoice_prefix: prefix.toUpperCase(),
      invoice_number_pad: num(fd, 'invoice_number_pad'), default_sac: str(fd, 'default_sac'),
      bank_name: optStr(fd, 'bank_name'), bank_account_no: optStr(fd, 'bank_account_no'), bank_ifsc: optStr(fd, 'bank_ifsc')?.toUpperCase() ?? null,
      bank_account_holder: optStr(fd, 'bank_account_holder'), signatory_label: str(fd, 'signatory_label') || 'Authorized Signatory',
      invoice_footer: optStr(fd, 'invoice_footer'), updated_at: new Date().toISOString(),
    }).eq('id', 1));
    return 'Settings saved';
  });
}

export async function uploadSignature(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/settings'], async () => {
    const file = fd.get('signature');
    if (!(file instanceof File) || !file.size) throw new Error('Choose a PNG or JPG image');
    if (!['image/png', 'image/jpeg'].includes(file.type)) throw new Error('Use a PNG or JPG image');
    if (file.size > 500_000) throw new Error('Keep the signature image under 500 KB');
    const path = `signature-${Date.now()}.${file.type === 'image/png' ? 'png' : 'jpg'}`;
    must(await s.db.storage.from('branding').upload(path, file, { contentType: file.type, upsert: true }));
    must(await s.db.from('firm_settings').update({ signature_path: path }).eq('id', 1));
    return 'Signature uploaded';
  });
}

export async function setSeries(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/settings'], async () => {
    const fy = str(fd, 'fy');
    if (!/^\d{4}-\d{2}$/.test(fy) || (Number(fy.slice(0, 4)) + 1) % 100 !== Number(fy.slice(5))) throw new Error('Financial year like 2026-27');
    const last = num(fd, 'last_number');
    if (!Number.isInteger(last) || last < 0) throw new Error('Last number must be a whole number');
    const { data: cur } = await s.db.from('invoice_series').select('last_number').eq('fy', fy).maybeSingle();
    if (cur && last < cur.last_number) throw new Error(`FY ${fy} has already used up to ${cur.last_number}; numbers can only move forward`);
    must(await s.db.from('invoice_series').upsert({ fy, last_number: last }));
    return `The next invoice in FY ${fy} will be number ${last + 1}`;
  });
}
