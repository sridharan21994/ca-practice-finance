// Form 26AS / AIS TDS credits: parsing TRACES text files and spreadsheets, and
// reconciling them with the TDS the office has recorded against clients.
import { parseAmount, round2 } from './money';
import { fyOf, parseStatementDate } from './dates';
import { normalizeName, similarity } from './matching';

export interface TdsCredit {
  deductor_name: string;
  tan: string | null;
  section: string | null;
  transaction_date: string | null;
  amount_paid: number | null;
  tds_amount: number;
  status: string | null;
  fy: string;
}

const TAN = /^[A-Z]{4}\d{5}[A-Z]$/;

/**
 * TRACES 26AS text export: '^'-separated. Deductor summary lines carry the name and TAN;
 * the transaction lines under them carry section, date, amount paid and TDS. Lines with
 * no tax deducted (15G/15H declarations) are skipped.
 */
export function parse26asText(text: string, fallbackFy: string): TdsCredit[] {
  const out: TdsCredit[] = [];
  let current: { name: string; tan: string } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const f = line.split('^').map((s) => s.trim());
    if (f.length < 5) continue;
    const tanIdx = f.findIndex((x) => TAN.test(x));
    if (tanIdx > 0 && /^\d+$/.test(f[0])) {
      current = { name: f[tanIdx - 1], tan: f[tanIdx] };
      continue;
    }
    const sectionIdx = f.findIndex((x) => /^19[2-6][A-Z]{0,3}$/i.test(x));
    if (current && sectionIdx >= 0) {
      const date = f.slice(sectionIdx + 1).map((x) => parseStatementDate(x)).find(Boolean) ?? null;
      const amounts = f.slice(sectionIdx + 1).filter((x) => /^-?[\d,]+\.\d{2}$/.test(x)).map(parseAmount);
      if (amounts.length < 2 || amounts[1] <= 0) continue;
      out.push({
        deductor_name: current.name, tan: current.tan, section: f[sectionIdx].toUpperCase(),
        transaction_date: date, amount_paid: amounts[0], tds_amount: amounts[1],
        status: f.find((x) => /^[FOPU]$/.test(x)) ?? null,
        fy: date ? fyOf(date) : fallbackFy,
      });
    }
  }
  return out;
}

/** AIS / 26AS spreadsheet or CSV export with headers. */
export function parse26asTable(rows: unknown[][], fallbackFy: string): TdsCredit[] {
  const n = (x: unknown) => String(x ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const h = rows.findIndex((r) => r.some((x) => /deductor|nameof/.test(n(x))) && r.some((x) => /tax|tds/.test(n(x))));
  if (h < 0) throw new Error('Could not find a header row with deductor name and TDS columns');
  const heads = rows[h].map(n);
  const col = (re: RegExp) => heads.findIndex((x) => re.test(x));
  const ni = col(/deductor(name)?|nameofdeductor/);
  const ti = col(/^tan|tanofdeductor/);
  const si = col(/section/);
  const di = col(/transactiondate|dateofpayment|paymentdate|date/);
  const pi = col(/amountpaid|amountcredited|paidcredited|amount$/);
  const xi = col(/taxdeducted|tdsdeducted|tdsamount|deducted/);
  const bi = col(/status|bookingstatus/);
  if (ni < 0 || xi < 0) throw new Error('Deductor name and tax deducted columns are required');
  return rows.slice(h + 1).flatMap((r) => {
    const tds = parseAmount(r[xi]);
    const name = String(r[ni] ?? '').trim();
    if (!name || !Number.isFinite(tds) || tds <= 0) return [];
    const date = di >= 0 ? parseStatementDate(r[di]) : null;
    return [{
      deductor_name: name, tan: ti >= 0 ? String(r[ti] ?? '').trim().toUpperCase() || null : null,
      section: si >= 0 ? String(r[si] ?? '').trim() || null : null, transaction_date: date,
      amount_paid: pi >= 0 ? parseAmount(r[pi]) || null : null, tds_amount: round2(tds),
      status: bi >= 0 ? String(r[bi] ?? '').trim() || null : null, fy: date ? fyOf(date) : fallbackFy,
    }];
  });
}

export function tdsDedupeKey(c: TdsCredit): string {
  return [c.fy, c.tan ?? normalizeName(c.deductor_name), c.section ?? '', c.transaction_date ?? '', c.amount_paid ?? '', c.tds_amount].join('|');
}

export interface ClientForTds { id: number; name: string; tan: string | null }

/** Finds the client a deductor belongs to: TAN first, then a strong name match. */
export function matchDeductor(c: TdsCredit, clients: ClientForTds[]): number | null {
  if (c.tan) {
    const byTan = clients.filter((x) => x.tan && x.tan.toUpperCase() === c.tan);
    if (byTan.length === 1) return byTan[0].id;
  }
  const d = normalizeName(c.deductor_name.replace(/\b(M\/S|PVT|PRIVATE|LIMITED|LTD|LLP)\b/gi, ' '));
  const ranked = clients
    .map((x) => ({ id: x.id, s: similarity(d, normalizeName(x.name.replace(/\b(M\/S|PVT|PRIVATE|LIMITED|LTD|LLP)\b/gi, ' '))) }))
    .sort((a, b) => b.s - a.s);
  if (ranked[0] && ranked[0].s >= 0.6 && (!ranked[1] || ranked[0].s - ranked[1].s >= 0.15)) return ranked[0].id;
  return null;
}

export interface TdsReconRow {
  clientId: number;
  fy: string;
  as26: number;
  recorded: number;
  difference: number; // as26 - recorded
  status: 'matched' | 'missing_in_books' | 'not_in_26as' | 'mismatch';
}

/** Per client and FY: TDS shown in 26AS/AIS vs TDS recorded in the books. */
export function reconcileTds(
  credits: { client_id: number | null; fy: string; tds_amount: number }[],
  recorded: { client_id: number; tds_fy: string | null; amount: number }[],
): TdsReconRow[] {
  const key = (c: number, fy: string) => `${c}|${fy}`;
  const map = new Map<string, TdsReconRow>();
  const get = (c: number, fy: string) => {
    const k = key(c, fy);
    if (!map.has(k)) map.set(k, { clientId: c, fy, as26: 0, recorded: 0, difference: 0, status: 'matched' });
    return map.get(k)!;
  };
  credits.forEach((c) => { if (c.client_id) get(c.client_id, c.fy).as26 += Number(c.tds_amount); });
  recorded.forEach((r) => { if (r.tds_fy) get(r.client_id, r.tds_fy).recorded += Number(r.amount); });
  return [...map.values()].map((r) => {
    const as26 = round2(r.as26);
    const rec = round2(r.recorded);
    const difference = round2(as26 - rec);
    const status: TdsReconRow['status'] = Math.abs(difference) < 1 ? 'matched'
      : rec === 0 ? 'missing_in_books' : as26 === 0 ? 'not_in_26as' : 'mismatch';
    return { ...r, as26, recorded: rec, difference, status };
  }).sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
}
