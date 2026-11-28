'use server';
import { z } from 'zod';
import { requireAdmin, must } from '@/lib/supabase/server';
import { run, str, num, type ActionResult } from '@/lib/actions';
import { billingRows, computeGst, type GstMode } from '@/lib/domain/billing';
import type { Engagement, FirmSettings, Invoice } from '@/lib/types';
import { recordFeeChange } from '@/lib/server/fees';
import type { FeeChange } from '@/lib/domain/billing';
import { firstOfMonth } from '@/lib/domain/dates';

const MODES = ['none', 'exclusive', 'inclusive'] as const;

const DraftInput = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  gstMode: z.enum(MODES),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rows: z.array(z.object({ engagementId: z.number().int(), amount: z.number().min(0), saveFee: z.boolean() })).min(1),
});

async function context(db: Awaited<ReturnType<typeof requireAdmin>>['db']) {
  const settings = must(await db.from('firm_settings').select('*').single()) as FirmSettings;
  return settings;
}

function intra(settings: FirmSettings, clientState: string | null) {
  return !clientState || clientState === settings.state_code;
}

export async function createDrafts(input: z.infer<typeof DraftInput>): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/billing', '/invoices'], async () => {
    const p = DraftInput.parse(input);
    const settings = await context(s.db);
    const ids = p.rows.map((r) => r.engagementId);
    const engs = must(await s.db.from('engagements').select('*').in('id', ids)) as Engagement[];
    const invs = must(await s.db.from('invoices').select('id, engagement_id, period_start, period_months, status').in('engagement_id', ids)) as Invoice[];
    const clients = must(await s.db.from('clients').select('id, state_code').in('id', engs.map((e) => e.client_id)));
    const state = new Map(clients.map((c) => [c.id as number, c.state_code as string | null]));
    const changes = must(await s.db.from('engagement_fee_changes').select('engagement_id, effective_month, fee').in('engagement_id', ids)) as FeeChange[];
    const due = new Map(billingRows(engs, invs, p.month, changes).map((r) => [r.engagement.id, r]));
    let created = 0;
    const skipped: string[] = [];
    for (const r of p.rows) {
      const row = due.get(r.engagementId);
      if (!row || row.status !== 'new') { skipped.push(String(r.engagementId)); continue; }
      const e = row.engagement;
      const g = computeGst(r.amount, p.gstMode, Number(settings.gst_rate), intra(settings, state.get(e.client_id) ?? null));
      must(await s.db.from('invoices').insert({
        client_id: e.client_id, engagement_id: e.id, status: 'draft', invoice_date: p.invoiceDate,
        period_start: firstOfMonth(row.periodStart), period_months: e.frequency === 'one_time' ? null : row.months,
        description: row.label, sac: e.sac || settings.default_sac, amount: r.amount, gst_mode: p.gstMode,
        gst_rate: g.rate, taxable_value: g.taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: g.total,
        place_of_supply: state.get(e.client_id) ?? settings.state_code, created_by: s.userId,
      }));
      if (r.saveFee && r.amount !== row.amount) {
        await recordFeeChange(s, e.id, r.amount, row.periodStart, 'Changed while generating invoices');
      }
      created++;
    }
    return `${created} draft invoice${created === 1 ? '' : 's'} created${skipped.length ? `; ${skipped.length} skipped because an invoice already covers the period` : ''}. Review them below, then issue.`;
  });
}

export async function updateDraft(id: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/billing', '/invoices'], async () => {
    const settings = await context(s.db);
    const inv = must(await s.db.from('invoices').select('status, client_id').eq('id', id).single());
    if (inv.status !== 'draft') throw new Error('Only drafts can be edited');
    const client = must(await s.db.from('clients').select('state_code').eq('id', inv.client_id).single());
    const mode = str(fd, 'gst_mode') as GstMode;
    if (!MODES.includes(mode)) throw new Error('Choose a GST option');
    const amount = num(fd, 'amount');
    const g = computeGst(amount, mode, Number(settings.gst_rate), intra(settings, client.state_code));
    must(await s.db.from('invoices').update({
      amount, gst_mode: mode, gst_rate: g.rate, taxable_value: g.taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: g.total,
      invoice_date: str(fd, 'invoice_date'), description: str(fd, 'description') || 'Professional services',
    }).eq('id', id));
    return 'Draft updated';
  });
}

export async function draftBulk(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/billing', '/invoices', '/due', '/'], async () => {
    const ids = fd.getAll('ids').map(Number).filter(Boolean);
    if (!ids.length) throw new Error('Select at least one draft');
    const op = str(fd, 'op');
    if (op === 'delete') {
      must(await s.db.from('invoices').delete().in('id', ids).eq('status', 'draft'));
      return `${ids.length} draft${ids.length === 1 ? '' : 's'} deleted`;
    }
    if (op === 'regst') {
      const mode = str(fd, 'bulk_gst_mode') as GstMode;
      if (!MODES.includes(mode)) throw new Error('Choose a GST option');
      const settings = await context(s.db);
      const drafts = must(await s.db.from('invoices').select('id, amount, client_id').in('id', ids).eq('status', 'draft'));
      const clients = must(await s.db.from('clients').select('id, state_code').in('id', drafts.map((d) => d.client_id)));
      const st = new Map(clients.map((c) => [c.id, c.state_code]));
      for (const d of drafts) {
        const g = computeGst(Number(d.amount), mode, Number(settings.gst_rate), intra(settings, st.get(d.client_id) ?? null));
        must(await s.db.from('invoices').update({ gst_mode: mode, gst_rate: g.rate, taxable_value: g.taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: g.total }).eq('id', d.id));
      }
      return `GST recalculated on ${drafts.length} drafts`;
    }
    const issued = must(await s.db.rpc('issue_invoices', { p_ids: ids })) as Invoice[];
    const nos = issued.map((i) => i.invoice_no).filter(Boolean);
    return `${nos.length} invoice${nos.length === 1 ? '' : 's'} issued (${nos[0]}${nos.length > 1 ? ` to ${nos.at(-1)}` : ''})`;
  });
}

/** UC-08: an invoice for work outside any recurring service (ITR filing, a certificate…). */
export async function createOneOff(clientId: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/billing', '/invoices', `/clients/${clientId}`, '/due', '/'], async () => {
    const settings = await context(s.db);
    const client = must(await s.db.from('clients').select('state_code').eq('id', clientId).single());
    const description = str(fd, 'description');
    if (!description) throw new Error('Describe the service');
    const mode = str(fd, 'gst_mode') as GstMode;
    if (!MODES.includes(mode)) throw new Error('Choose a GST option');
    const amount = num(fd, 'amount');
    if (amount <= 0) throw new Error('Amount must be positive');
    const date = str(fd, 'invoice_date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Choose the invoice date');
    const g = computeGst(amount, mode, Number(settings.gst_rate), intra(settings, client.state_code));
    const inv = must(await s.db.from('invoices').insert({
      client_id: clientId, engagement_id: null, status: 'draft', invoice_date: date, description,
      sac: str(fd, 'sac') || settings.default_sac, amount, gst_mode: mode, gst_rate: g.rate, taxable_value: g.taxable,
      cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: g.total, place_of_supply: client.state_code ?? settings.state_code, created_by: s.userId,
    }).select('id').single());
    if (fd.get('issue_now') === 'on') {
      const issued = must(await s.db.rpc('issue_invoices', { p_ids: [inv.id] })) as Invoice[];
      return `Invoice ${issued[0]?.invoice_no} issued`;
    }
    return 'Draft created; issue it from Generate invoices';
  });
}
