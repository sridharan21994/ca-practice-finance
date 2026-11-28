// Reads a PracticeFlow (the CA's browser prototype) JSON backup and turns it into rows for
// this app. Invoices come across as drafts, because PracticeFlow never assigned legal
// invoice numbers; issuing them here gives them proper FY-wise numbers.
import { round2 } from './money';
import type { Frequency, GstMode } from './billing';

interface PfClient { id: number; name: string; fee: number; cycle?: number; service?: string; gstin?: string; address?: string; state?: string; sac?: string }
interface PfInvoice { id: string; client: number; period: string; months?: number; base: number; mode?: string; service?: string; eng?: number | null }
interface PfPayment { invoice: string; amount: number; date: string; ref?: string; method?: string; note?: string }
interface PfRule { key: string; client?: number; category?: string }
interface PfBank { date: string; narr: string; amount: number; ref: string; balance?: number; done?: boolean; client?: number; category?: string }
interface PfEngagement { id: number; client: number; service: string; cycle: number; amount: number; start: string; active: boolean }

export interface ImportPlan {
  clients: { legacy_id: string; name: string; gstin: string | null; address: string | null; state_name: string | null }[];
  engagements: { legacy_ref: string; client: string; service: string; sac: string | null; frequency: Frequency; fee_per_cycle: number; start_month: string; active: boolean }[];
  invoices: { legacy_id: string; client: string; engagement: string; period_start: string; months: number; amount: number; gst_mode: GstMode; description: string }[];
  receipts: { legacy_id: string; client: string; date: string; amount: number; method: 'cash' | 'tds'; reference: string | null; note: string }[];
  bank: { account: string; date: string; narration: string; amount: number; balance: number | null; ref: string; client: string | null; category: string | null }[];
  rules: { value: string; client: string | null; category: string | null }[];
  warnings: string[];
}

const FREQ: Record<number, Frequency> = { 0: 'one_time', 1: 'monthly', 3: 'quarterly', 12: 'yearly' };
const MODE: Record<string, GstMode> = { none: 'none', extra: 'exclusive', inclusive: 'inclusive' };

function accountOf(ref: string): string {
  try {
    const head = JSON.parse(ref.split('#')[0]);
    if (Array.isArray(head) && typeof head[0] === 'string' && head[0].trim()) return head[0].trim();
  } catch { /* pasted rows use a plain reference */ }
  return 'PracticeFlow import';
}

export function planPracticeFlowImport(json: unknown): ImportPlan {
  const d = json as Record<string, unknown>;
  for (const k of ['clients', 'invoices', 'payments', 'rules', 'bank']) {
    if (!Array.isArray(d?.[k])) throw new Error(`Not a PracticeFlow backup: "${k}" list missing`);
  }
  const clients = d.clients as PfClient[];
  const invoices = d.invoices as PfInvoice[];
  const payments = d.payments as PfPayment[];
  const rules = d.rules as PfRule[];
  const bank = d.bank as PfBank[];
  const engagements = (Array.isArray(d.engagements) ? d.engagements : []) as PfEngagement[];
  const warnings: string[] = [];
  const cKey = (id: number) => `pf-c${id}`;
  const firstPeriod = (clientId: number) =>
    invoices.filter((i) => i.client === clientId && !i.eng).map((i) => i.period).sort()[0] ?? '2026-10';

  const plan: ImportPlan = { clients: [], engagements: [], invoices: [], receipts: [], bank: [], rules: [], warnings };

  for (const c of clients) {
    if (!c?.name?.trim()) { warnings.push(`Skipped a client with no name (id ${c?.id})`); continue; }
    const cycle = c.cycle ?? 3;
    plan.clients.push({ legacy_id: cKey(c.id), name: c.name.trim(), gstin: c.gstin || null, address: c.address || null, state_name: c.state || null });
    plan.engagements.push({
      legacy_ref: cKey(c.id), client: cKey(c.id), service: c.service || 'Professional services', sac: c.sac || null,
      frequency: FREQ[cycle] ?? 'quarterly', fee_per_cycle: round2((Number(c.fee) || 0) * cycle),
      start_month: `${firstPeriod(c.id)}-01`, active: Number(c.fee) > 0,
    });
  }
  for (const e of engagements) {
    plan.engagements.push({
      legacy_ref: `pf-e${e.id}`, client: cKey(e.client), service: e.service, sac: null,
      frequency: FREQ[e.cycle] ?? 'yearly', fee_per_cycle: round2(e.amount), start_month: `${e.start}-01`, active: !!e.active,
    });
  }
  const known = new Set(plan.clients.map((c) => c.legacy_id));
  for (const i of invoices) {
    if (!known.has(cKey(i.client))) { warnings.push(`Invoice ${i.id} skipped: unknown client`); continue; }
    plan.invoices.push({
      legacy_id: `pf-i${i.id}`, client: cKey(i.client), engagement: i.eng ? `pf-e${i.eng}` : cKey(i.client),
      period_start: `${i.period}-01`, months: i.months ?? 3, amount: round2(i.base), gst_mode: MODE[i.mode ?? 'none'] ?? 'none',
      description: i.service || 'Professional services',
    });
  }
  const invClient = new Map(invoices.map((i) => [i.id, i.client]));
  payments.forEach((p, n) => {
    const client = invClient.get(p.invoice);
    if (client == null) { warnings.push(`Payment ${n + 1} skipped: its invoice is missing`); return; }
    if (p.ref) return; // bank payments are rebuilt from the bank rows below
    const method = p.method === 'TDS' ? 'tds' : 'cash';
    plan.receipts.push({
      legacy_id: `pf-p${n}`, client: cKey(client), date: p.date, amount: round2(p.amount), method,
      reference: method === 'tds' ? (p.note || 'Imported from PracticeFlow') : null,
      note: p.method ? `Imported from PracticeFlow${p.note ? `: ${p.note}` : ''}` : 'Imported from PracticeFlow (method not recorded)',
    });
  });
  for (const b of bank) {
    if (!b?.date || !b?.narr || !Number(b.amount)) continue;
    const isFee = b.done && b.client != null && b.amount > 0;
    plan.bank.push({
      account: accountOf(b.ref || ''), date: b.date, narration: b.narr, amount: round2(b.amount),
      balance: b.balance == null ? null : round2(b.balance), ref: b.ref || '',
      client: isFee ? cKey(b.client!) : null,
      category: b.done && !isFee && b.category && b.category !== 'Client fees' ? b.category : null,
    });
  }
  for (const r of rules) {
    if (!r?.key?.trim()) continue;
    plan.rules.push({ value: r.key.trim().toLowerCase(), client: r.client != null ? cKey(r.client) : null, category: r.category ?? null });
  }
  return plan;
}
