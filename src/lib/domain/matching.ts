// Turning a bank narration into a payer identity, and that identity into a client.

export interface ParsedNarration {
  channel: 'UPI' | 'NEFT' | 'IMPS' | 'RTGS' | 'CASH' | 'CHEQUE' | 'OTHER';
  vpa: string | null;
  name: string | null;
  reference: string | null;
}

const STOP = new Set([
  'UPI', 'NEFT', 'IMPS', 'RTGS', 'CR', 'DR', 'P2A', 'P2M', 'P2P', 'MOB', 'INB', 'BIL', 'ONL', 'TRF', 'TO', 'FROM',
  'BY', 'TRANSFER', 'PAYMENT', 'PAY', 'REF', 'SBIN', 'HDFC', 'ICIC', 'UTIB', 'CNRB', 'KKBK', 'YESB', 'BARB',
  'PUNB', 'IDIB', 'UBIN', 'IOBA', 'BANK', 'OF', 'INDIA', 'LTD', 'LIMITED', 'NA', 'SENT', 'USING', 'PAYTM',
  'PHONEPE', 'GPAY', 'GOOGLE', 'YBL', 'OKSBI', 'OKAXIS', 'OKHDFCBANK', 'OKICICI', 'IBL', 'AXL', 'APL',
  'CANARA', 'ICICI', 'SBI', 'AXIS', 'KOTAK', 'FEDERAL', 'REQ', 'NOTE', 'NO', 'REMARKS', 'CREDIT', 'DEBIT',
  'CASH', 'DEP', 'DEPOSIT', 'CHQ', 'CLG', 'INWARD', 'OUTWARD', 'MMT', 'BRN', 'ATM', 'POS', 'FEE', 'FEES',
]);

export const normalizeName = (s: string) =>
  s.toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();

const normalizeText = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9@.]+/g, ' ').trim()} `;

export function parseNarration(narration: string): ParsedNarration {
  const n = narration.replace(/\s+/g, ' ').trim();
  const upper = n.toUpperCase();
  const channel: ParsedNarration['channel'] =
    /\bUPI\b/.test(upper) ? 'UPI' : /\bNEFT\b/.test(upper) ? 'NEFT' : /\bIMPS\b/.test(upper) ? 'IMPS'
      : /\bRTGS\b/.test(upper) ? 'RTGS' : /\bCASH\b/.test(upper) ? 'CASH' : /\b(CHQ|CHEQUE|CLG)\b/.test(upper) ? 'CHEQUE' : 'OTHER';
  const vpaMatch = n.match(/[a-z0-9][a-z0-9._-]{1,}@[a-z][a-z0-9]{1,}/i);
  const vpa = vpaMatch ? vpaMatch[0].toLowerCase() : null;
  const refMatch = n.match(/\b\d{10,22}\b/) ?? n.match(/\b[A-Z]{4}[A-Z0-9]{8,18}\b/);
  // Name: the longest run of alphabetic tokens between separators that isn't bank boilerplate.
  const segments = n.split(/[\/|\-:*,]+/).map((s) => normalizeName(s));
  let name: string | null = null;
  for (const seg of segments) {
    if (vpa && seg.replace(/ /g, '') === vpa.split('@')[0].toUpperCase().replace(/[^A-Z]/g, '')) continue;
    const words = seg.split(' ').filter((w) => w.length > 1 && !STOP.has(w));
    const candidate = words.join(' ');
    if (candidate.length >= 3 && (!name || candidate.length > name.length)) name = candidate;
  }
  return { channel, vpa, name, reference: refMatch ? refMatch[0] : null };
}

export type IdentityKind = 'vpa' | 'account' | 'name' | 'keyword';

export interface Identity {
  id: number;
  kind: IdentityKind;
  value: string;
  direction: 'credit' | 'debit';
  client_id: number | null;
  category_id: number | null;
  employee_id: number | null;
  vendor_id: number | null;
  active: boolean;
}

export interface TxnForMatch {
  narration: string;
  amount: number;
  parsed_vpa: string | null;
  parsed_name: string | null;
}

export const normalizeIdentity = (kind: IdentityKind, value: string) => {
  const v = value.trim();
  if (kind === 'vpa') return v.toLowerCase();
  if (kind === 'account') return v.replace(/\D/g, '');
  if (kind === 'name') return normalizeName(v);
  return v.toLowerCase().replace(/\s+/g, ' ');
};

export function validateIdentity(kind: IdentityKind, value: string, txn: TxnForMatch): string | null {
  const v = normalizeIdentity(kind, value);
  if (kind === 'vpa') {
    if (!/^[a-z0-9._-]+@[a-z0-9]+$/.test(v)) return 'Not a valid UPI ID';
    if (txn.parsed_vpa !== v && !txn.narration.toLowerCase().includes(v)) return 'This UPI ID is not in the narration';
  } else if (kind === 'account') {
    if (v.length < 6) return 'Account identifiers need at least 6 digits';
    if (!txn.narration.replace(/\D/g, ' ').includes(v)) return 'These digits are not in the narration';
  } else if (kind === 'name') {
    if (v.length < 5) return 'Names need at least 5 letters';
    if (!normalizeName(txn.narration).includes(v)) return 'This name is not in the narration';
  } else {
    if (v.length < 6) return 'Keywords need at least 6 characters, so they do not match other payers';
    if (!normalizeText(txn.narration).includes(` ${v} `) && !txn.narration.toLowerCase().includes(v)) {
      return 'This keyword is not in the narration';
    }
  }
  return null;
}

export type Target = { type: 'client'; id: number } | { type: 'category'; id: number; employeeId: number | null; vendorId: number | null };

export type RuleMatch =
  | { kind: 'match'; identity: Identity; target: Target; level: IdentityKind }
  | { kind: 'ambiguous'; level: IdentityKind; identities: Identity[] }
  | { kind: 'none' };

const targetKey = (i: Identity) =>
  i.client_id ? `c${i.client_id}` : `k${i.category_id}:${i.employee_id ?? ''}:${i.vendor_id ?? ''}`;

/**
 * Applies saved identities in priority order: exact UPI ID, then account digits, then exact
 * payer name, then keyword. The first level with hits decides; if it points at more than one
 * target the transaction is left for a person. Amount is never used to auto-match.
 */
export function matchByRules(txn: TxnForMatch, identities: Identity[]): RuleMatch {
  const direction = txn.amount > 0 ? 'credit' : 'debit';
  const pool = identities.filter((i) => i.active && i.direction === direction);
  const digits = ` ${txn.narration.replace(/\D+/g, ' ')} `;
  const text = normalizeText(txn.narration);
  const nameNorm = txn.parsed_name ? normalizeName(txn.parsed_name) : null;
  const levels: [IdentityKind, (i: Identity) => boolean][] = [
    ['vpa', (i) => txn.parsed_vpa === i.value || text.includes(` ${i.value} `)],
    ['account', (i) => digits.includes(i.value)],
    ['name', (i) => nameNorm === i.value],
    ['keyword', (i) => text.includes(` ${i.value} `)],
  ];
  for (const [level, test] of levels) {
    const hits = pool.filter((i) => i.kind === level && test(i));
    if (!hits.length) continue;
    const targets = new Set(hits.map(targetKey));
    if (targets.size > 1) return { kind: 'ambiguous', level, identities: hits };
    const h = hits[0];
    const target: Target = h.client_id
      ? { type: 'client', id: h.client_id }
      : { type: 'category', id: h.category_id!, employeeId: h.employee_id, vendorId: h.vendor_id };
    return { kind: 'match', identity: h, target, level };
  }
  return { kind: 'none' };
}

// ---------------------------------------------------------------- suggestions

function trigrams(s: string): Set<string> {
  const t = `  ${s.toLowerCase()} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

export function similarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  let inter = 0;
  A.forEach((x) => { if (B.has(x)) inter++; });
  return inter / (A.size + B.size - inter || 1);
}

export interface ClientForSuggest { id: number; name: string; outstanding: number; openBalances: number[] }

export interface Suggestion { clientId: number; score: number; reasons: string[] }

/**
 * Ranks likely clients for an unmatched credit: name similarity to the payer name, plus a
 * smaller boost when the amount equals an open invoice or the total outstanding.
 * Suggestions are only ever shown for confirmation.
 */
export function suggestClients(txn: TxnForMatch, clients: ClientForSuggest[], limit = 3): Suggestion[] {
  const payer = txn.parsed_name ?? normalizeName(txn.narration);
  const narr = normalizeName(txn.narration);
  const out: Suggestion[] = [];
  for (const c of clients) {
    const cname = normalizeName(c.name.replace(/\b(M\/S|SRI|SREE|SHRI|PVT|PRIVATE|LIMITED|LTD|LLP)\b/gi, ' '));
    if (cname.length < 3) continue;
    const reasons: string[] = [];
    let score = Math.max(similarity(payer, cname), similarity(narr, cname) * 0.8);
    const longest = cname.split(' ').filter((w) => w.length >= 5);
    if (longest.some((w) => narr.split(' ').includes(w))) { score += 0.25; reasons.push('Name appears in narration'); }
    if (score >= 0.3) reasons.unshift(`Name match ${Math.round(Math.min(score, 1) * 100)}%`);
    const amt = Math.abs(txn.amount);
    if (c.openBalances.some((b) => Math.abs(b - amt) < 0.5) || Math.abs(c.outstanding - amt) < 0.5) {
      score += 0.15;
      reasons.push('Amount equals an open balance');
    }
    if (score >= 0.35) out.push({ clientId: c.id, score: Math.min(score, 1), reasons });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
