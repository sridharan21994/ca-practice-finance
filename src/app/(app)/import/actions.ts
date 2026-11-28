'use server';
import { requireAdmin, must } from '@/lib/supabase/server';
import { run, type ActionResult } from '@/lib/actions';
import { planPracticeFlowImport } from '@/lib/domain/practiceflow';
import { computeGst } from '@/lib/domain/billing';
import { parseNarration } from '@/lib/domain/matching';
import { sha256 } from '@/lib/domain/statements';
import { addMonths, lastDayOfMonth, toMonth } from '@/lib/domain/dates';
import type { FirmSettings } from '@/lib/types';

async function readPlan(fd: FormData) {
  const file = fd.get('backup');
  if (!(file instanceof File) || !file.size) throw new Error('Choose the PracticeFlow backup (.json) file');
  let json: unknown;
  try { json = JSON.parse(await file.text()); } catch { throw new Error('That file is not valid JSON'); }
  return planPracticeFlowImport(json);
}

export async function previewImport(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireAdmin();
  return run([], async () => {
    const p = await readPlan(fd);
    const fees = p.engagements.filter((e) => e.active && e.frequency !== 'one_time')
      .reduce((a, e) => a + e.fee_per_cycle / (e.frequency === 'monthly' ? 1 : e.frequency === 'quarterly' ? 3 : 12), 0);
    return [
      `Ready to import: ${p.clients.length} clients (recurring ₹${Math.round(fees).toLocaleString('en-IN')} a month), ${p.engagements.length} services,`,
      `${p.invoices.length} invoices (as drafts), ${p.receipts.length} cash/TDS receipts, ${p.bank.length} bank rows across`,
      `${new Set(p.bank.map((b) => b.account)).size} account(s), ${p.rules.length} mappings.`,
      p.warnings.length ? `Warnings: ${p.warnings.slice(0, 5).join('; ')}${p.warnings.length > 5 ? '…' : ''}` : '',
    ].join(' ');
  });
}

export async function runImport(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/'], async () => {
    const p = await readPlan(fd);
    const { count } = await s.db.from('clients').select('id', { count: 'exact', head: true }).like('legacy_id', 'pf-%');
    if (count) throw new Error('A PracticeFlow backup has already been imported. Importing again would duplicate receipts.');
    const settings = must(await s.db.from('firm_settings').select('*').single()) as FirmSettings;
    const notes: string[] = [...p.warnings];

    // Clients and services
    const clients = must(await s.db.from('clients').insert(p.clients).select('id, legacy_id, state_code'));
    const cid = new Map(clients.map((c) => [c.legacy_id as string, c.id as number]));
    const engs = must(await s.db.from('engagements').insert(
      p.engagements.filter((e) => cid.has(e.client)).map(({ client, ...e }) => ({ ...e, client_id: cid.get(client)! })),
    ).select('id, legacy_ref'));
    const eid = new Map(engs.map((e) => [e.legacy_ref as string, e.id as number]));

    // Invoices as drafts (issue them from Generate invoices to give them legal numbers)
    let drafts = 0;
    for (const i of p.invoices) {
      const g = computeGst(i.amount, i.gst_mode, Number(settings.gst_rate), true);
      const res = await s.db.from('invoices').insert({
        client_id: cid.get(i.client), engagement_id: eid.get(i.engagement) ?? null, status: 'draft',
        invoice_date: lastDayOfMonth(addMonths(toMonth(i.period_start), i.months - 1)),
        period_start: i.period_start, period_months: i.months, description: i.description, sac: settings.default_sac,
        amount: i.amount, gst_mode: i.gst_mode, gst_rate: g.rate, taxable_value: g.taxable, cgst: g.cgst, sgst: g.sgst,
        igst: g.igst, total: g.total, legacy_id: i.legacy_id, created_by: s.userId,
      });
      if (res.error) notes.push(`Invoice ${i.legacy_id}: ${res.error.message}`); else drafts++;
    }

    // Bank accounts and transactions
    const cats = must(await s.db.from('categories').select('id, name, direction'));
    const catId = new Map(cats.map((c) => [c.name.toLowerCase(), c]));
    const accId = new Map<string, number>();
    for (const label of new Set(p.bank.map((b) => b.account))) {
      const bank = /icici/i.test(label) ? 'ICICI Bank' : /canara/i.test(label) ? 'Canara Bank' : label;
      const existing = await s.db.from('bank_accounts').select('id').eq('label', label).maybeSingle();
      const id = existing.data?.id ?? must(await s.db.from('bank_accounts').insert({ bank_name: bank, label }).select('id').single()).id;
      accId.set(label, id);
    }
    let matched = 0;
    let classified = 0;
    for (const b of p.bank) {
      const parsed = parseNarration(b.narration);
      const ins = await s.db.from('bank_transactions').insert({
        bank_account_id: accId.get(b.account), txn_date: b.date, narration: b.narration, amount: b.amount, balance: b.balance,
        dedupe_key: await sha256(`pf|${b.account}|${b.ref}|${b.date}|${b.amount}|${b.narration}`),
        parsed_vpa: parsed.vpa, parsed_name: parsed.name, reference: parsed.reference,
      }).select('id').single();
      if (ins.error) { notes.push(`Bank row ${b.date} ${b.amount}: ${ins.error.message}`); continue; }
      if (b.client && cid.has(b.client)) {
        const r = await s.db.rpc('record_bank_receipt', { p_txn: ins.data.id, p_client: cid.get(b.client), p_source: 'manual' });
        if (r.error) notes.push(r.error.message); else matched++;
      } else if (b.category && catId.has(b.category.toLowerCase())) {
        const r = await s.db.rpc('classify_bank_transaction', { p_txn: ins.data.id, p_category: catId.get(b.category.toLowerCase())!.id, p_source: 'manual' });
        if (r.error) notes.push(r.error.message); else classified++;
      }
    }

    // Cash and TDS receipts
    let receipts = 0;
    for (const r of p.receipts) {
      const res = await s.db.rpc('record_receipt', {
        p_client: cid.get(r.client), p_date: r.date, p_amount: r.amount, p_method: r.method,
        p_reference: r.reference, p_note: r.note, p_invoice: null, p_tds_section: r.method === 'tds' ? '194J' : null,
      });
      if (res.error) notes.push(`Receipt ${r.legacy_id}: ${res.error.message}`); else receipts++;
    }

    // Mappings
    let rules = 0;
    for (const r of p.rules) {
      if (r.value.length < 3) continue;
      const cat = r.category ? catId.get(r.category.toLowerCase()) : null;
      if (!r.client && !cat) continue;
      const res = await s.db.from('payer_identities').insert({
        kind: r.value.includes('@') ? 'vpa' : 'keyword', value: r.value, direction: 'credit',
        client_id: r.client ? cid.get(r.client) ?? null : null, category_id: cat?.id ?? null, created_by: s.userId,
      });
      if (!res.error) rules++;
    }

    return `Imported ${clients.length} clients, ${engs.length} services, ${drafts} draft invoices, ${matched + classified} reconciled bank rows (of ${p.bank.length}), ${receipts} cash/TDS receipts and ${rules} mappings. Next: set the invoice series in Settings, then issue the drafts.${notes.length ? ` Notes: ${notes.slice(0, 6).join('; ')}` : ''}`;
  });
}
