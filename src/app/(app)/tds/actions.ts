'use server';
import { requireSession, must } from '@/lib/supabase/server';
import { run, str, optId, type ActionResult } from '@/lib/actions';
import { readSheet } from '@/lib/server/files';
import { matchDeductor, parse26asTable, parse26asText, tdsDedupeKey } from '@/lib/domain/tds';
import { fyOf, todayIST } from '@/lib/domain/dates';

export async function importTds(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireSession();
  return run(['/tds'], async () => {
    const file = fd.get('file');
    if (!(file instanceof File) || !file.size) throw new Error('Choose the 26AS text file or the AIS/26AS spreadsheet');
    const fy = str(fd, 'fy') || fyOf(todayIST());
    const isText = /\.txt$/i.test(file.name) || (await file.slice(0, 2000).text()).includes('^');
    const credits = isText ? parse26asText(await file.text(), fy) : parse26asTable(await readSheet(file), fy);
    if (!credits.length) throw new Error('No TDS lines were found in the file');
    const clients = must(await s.db.from('clients').select('id, name, tan'));
    let added = 0;
    let linked = 0;
    for (const c of credits) {
      const client_id = matchDeductor(c, clients);
      const res = await s.db.from('tds_credits').insert({ ...c, client_id, dedupe_key: tdsDedupeKey(c) });
      if (!res.error) { added++; if (client_id) linked++; }
    }
    return `${added} new TDS lines imported (${credits.length - added} already present); ${linked} linked to clients automatically. Link the rest below.`;
  });
}

export async function linkCredit(id: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireSession();
  return run(['/tds'], async () => {
    const clientId = optId(fd, 'client_id');
    must(await s.db.from('tds_credits').update({ client_id: clientId }).eq('id', id));
    if (clientId && fd.get('save_tan') === 'on') {
      const c = must(await s.db.from('tds_credits').select('tan').eq('id', id).single());
      if (c.tan) must(await s.db.from('clients').update({ tan: c.tan }).eq('id', clientId).is('tan', null));
    }
    return 'Linked';
  });
}

/** Books a 26AS line as a TDS receipt against the client's oldest dues. */
export async function bookCredit(id: number, _?: ActionResult | null, __?: FormData): Promise<ActionResult> {
  const s = await requireSession();
  return run(['/tds', '/due', '/'], async () => {
    const c = must(await s.db.from('tds_credits').select('*').eq('id', id).single());
    if (!c.client_id) throw new Error('Link the line to a client first');
    if (c.receipt_id) throw new Error('Already recorded in the books');
    const receipt = must(await s.db.rpc('record_receipt', {
      p_client: c.client_id, p_date: c.transaction_date ?? todayIST(), p_amount: c.tds_amount, p_method: 'tds',
      p_reference: `26AS ${c.tan ?? c.deductor_name} ${c.section ?? ''}`.trim(), p_note: `TDS credit FY ${c.fy}`,
      p_invoice: null, p_tds_section: c.section,
    }));
    must(await s.db.from('tds_credits').update({ receipt_id: receipt }).eq('id', id));
    return `TDS of ₹${Number(c.tds_amount).toLocaleString('en-IN')} recorded against the client's dues`;
  });
}
