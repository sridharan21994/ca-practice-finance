// Bank statement parsing: spreadsheets (any bank), ICICI PDFs, and a generic PDF reader
// that uses column headers plus the running balance to tell debits from credits.
import { parseAmount, round2 } from './money';
import { parseStatementDate } from './dates';

export interface ParsedTxn {
  date: string; // YYYY-MM-DD
  narration: string;
  amount: number; // credit > 0, debit < 0
  balance: number | null;
  reference: string | null;
}

export interface ParseResult {
  parser: string;
  txns: ParsedTxn[];
  balanceVerified: boolean;
  warnings: string[];
}

// ---------------------------------------------------------------- balance check

/** Confirms each row's balance = previous balance + amount (to the paisa). */
export function verifyBalanceChain(txns: ParsedTxn[]): { ok: boolean; checked: number; badIndex: number | null } {
  let checked = 0;
  for (let i = 1; i < txns.length; i++) {
    const prev = txns[i - 1].balance;
    const cur = txns[i].balance;
    if (prev == null || cur == null) continue;
    checked++;
    if (Math.abs(round2(prev + txns[i].amount) - cur) > 0.011) return { ok: false, checked, badIndex: i };
  }
  return { ok: checked > 0, checked, badIndex: null };
}

/** Statements sometimes list newest first; the chain check needs oldest first. */
export function orderOldestFirst(txns: ParsedTxn[]): ParsedTxn[] {
  if (txns.length < 2) return txns;
  const forward = verifyBalanceChain(txns);
  if (forward.ok) return txns;
  const reversed = [...txns].reverse();
  if (verifyBalanceChain(reversed).ok) return reversed;
  return txns[0].date > txns[txns.length - 1].date ? reversed : txns;
}

// ---------------------------------------------------------------- spreadsheets

const norm = (x: unknown) => String(x ?? '').toLowerCase().replace(/[^a-z/]/g, '');

export function parseTabular(rows: unknown[][]): ParseResult {
  const isNarr = (h: string) => /narration|description|particulars|transactiondetails|remarks|details/.test(h);
  const headerIdx = rows.findIndex((r) => r.some((x) => /date/.test(norm(x))) && r.some((x) => isNarr(norm(x))));
  if (headerIdx < 0) throw new Error('Could not find a header row with a date and a narration/description column');
  const heads = rows[headerIdx].map(norm);
  const find = (re: RegExp, not?: RegExp) => heads.findIndex((h) => re.test(h) && !(not && not.test(h)));
  let di = find(/^(txn|tran|transaction)?(posting)?date$/);
  if (di < 0) di = find(/date/, /value/);
  if (di < 0) di = find(/date/);
  const ni = heads.findIndex(isNarr);
  const ci = find(/credit|deposit/, /dr\/cr|cr\/dr/);
  const wi = find(/debit|withdraw/, /dr\/cr|cr\/dr/);
  const ai = find(/^(transaction)?amount(inr|rs)?$/);
  const ti = find(/^(dr\/cr|cr\/dr|type|drcr|crdr)$/);
  const bi = find(/balance/);
  const ri = find(/reference|refno|chq|cheque|utr|transactionid/);
  if (ci < 0 && wi < 0 && ai < 0) throw new Error('No credit/debit or amount column found');

  const txns: ParsedTxn[] = [];
  const warnings: string[] = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const date = parseStatementDate(r[di]);
    if (!date) continue; // totals, page footers, blank lines
    const narration = String(r[ni] ?? '').replace(/\s+/g, ' ').trim();
    let amount: number;
    if (ci >= 0 || wi >= 0) {
      amount = (ci >= 0 ? parseAmount(r[ci]) : 0) - (wi >= 0 ? Math.abs(parseAmount(r[wi])) : 0);
    } else {
      amount = parseAmount(r[ai]);
      const t = ti >= 0 ? norm(r[ti]) : '';
      if (t.startsWith('dr') || t === 'd' || t === 'debit') amount = -Math.abs(amount);
      else if (t.startsWith('cr') || t === 'c' || t === 'credit') amount = Math.abs(amount);
    }
    if (!Number.isFinite(amount) || amount === 0) continue;
    const balRaw = bi >= 0 ? parseAmount(r[bi]) : NaN;
    txns.push({
      date, narration: narration || '(no narration)', amount: round2(amount),
      balance: Number.isFinite(balRaw) && String(r[bi] ?? '').trim() !== '' ? round2(balRaw) : null,
      reference: ri >= 0 ? String(r[ri] ?? '').trim() || null : null,
    });
  }
  const ordered = orderOldestFirst(txns);
  const chain = verifyBalanceChain(ordered);
  if (!chain.ok && chain.checked > 0) warnings.push(`Running balance does not reconcile at row ${(chain.badIndex ?? 0) + 1}; check the file`);
  return { parser: 'spreadsheet', txns: ordered, balanceVerified: chain.ok, warnings };
}

// ---------------------------------------------------------------- PDF

export interface PdfItem { str: string; x: number; y: number }

const MONEY = /^-?[\d,]+\.\d{2}(\s*(cr|dr)\.?)?$/i;

/** ICICI Bank statement layout (ported from the PracticeFlow prototype), verified by running balance. */
export function parseIciciPdf(pages: PdfItem[][]): ParseResult {
  const tx: (ParsedTxn & { serial: number })[] = [];
  for (const items of pages) {
    const dates = items
      .filter((x) => x.x > 48 && x.x < 120 && /^\d{2}\.\d{2}\.\d{4}$/.test(x.str.trim()))
      .sort((a, b) => b.y - a.y);
    dates.forEach((t, i) => {
      const y = t.y;
      const next = dates[i + 1]?.y ?? -Infinity;
      const at = items.filter((x) => Math.abs(x.y - y) < 2);
      const serial = at.find((x) => x.x < 48 && /^\d+$/.test(x.str.trim()));
      if (!serial) throw new Error('ICICI layout: missing serial number');
      const num = (lo: number, hi: number) => {
        const a = at.filter((x) => x.x >= lo && x.x < hi && /^[\d,]+\.\d{2}$/.test(x.str.trim()));
        return a.length ? Number(a[0].str.replace(/,/g, '')) : 0;
      };
      const debit = num(390, 460);
      const credit = num(460, 525);
      const balance = num(525, 590);
      const narration = items
        .filter((x) => x.x >= 185 && x.x < 390 && x.y <= y + 7 && x.y > next + 7 && x.y > Math.max(70, y - 100))
        .sort((a, b) => b.y - a.y || a.x - b.x)
        .map((x) => x.str.trim())
        .join(' ');
      if (!narration || (!debit && !credit) || (debit && credit)) throw new Error(`ICICI layout: unreadable row ${serial.str}`);
      const [dd, mm, yy] = t.str.trim().split('.');
      tx.push({ date: `${yy}-${mm}-${dd}`, narration, amount: round2(credit - debit), balance, reference: null, serial: +serial.str });
    });
  }
  for (let i = 1; i < tx.length; i++) {
    if (tx[i].serial !== tx[i - 1].serial + 1) throw new Error(`ICICI layout: sequence gap at row ${tx[i].serial}`);
  }
  const txns = tx.map(({ serial: _s, ...t }) => t);
  const chain = verifyBalanceChain(txns);
  if (!chain.ok) throw new Error('ICICI layout: running balance does not reconcile');
  return { parser: 'icici-pdf', txns, balanceVerified: true, warnings: [] };
}

interface Line { y: number; items: PdfItem[] }

function toLines(items: PdfItem[]): Line[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const it of sorted) {
    const l = lines.find((ln) => Math.abs(ln.y - it.y) < 2.5);
    if (l) l.items.push(it); else lines.push({ y: it.y, items: [it] });
  }
  lines.forEach((l) => l.items.sort((a, b) => a.x - b.x));
  return lines;
}

/**
 * Generic PDF reader. Finds the Debit/Credit/Balance header to learn column positions, treats
 * every line that starts with a date as a new transaction (following lines are narration
 * continuations), and then requires the running balance to reconcile. Without headers it
 * infers debit or credit from how the balance moves.
 */
export function parseGenericPdf(pages: PdfItem[][]): ParseResult {
  const raw: { date: string; narr: string[]; nums: { v: number; x: number }[]; ref: string | null }[] = [];
  let cols: { debit?: number; credit?: number; balance?: number; narrFrom?: number; narrTo?: number } = {};
  for (const items of pages) {
    const lines = toLines(items.filter((i) => i.str.trim()));
    for (const line of lines) {
      const words = line.items.map((i) => norm(i.str));
      const hd = line.items.findIndex((_, k) => /withdraw|debit/.test(words[k]));
      const hc = line.items.findIndex((_, k) => /deposit|credit/.test(words[k]));
      const hb = line.items.findIndex((_, k) => /balance/.test(words[k]));
      if (hb >= 0 && (hd >= 0 || hc >= 0)) {
        const centre = (k: number) => line.items[k].x + line.items[k].str.length * 2.5;
        const hn = line.items.findIndex((_, k) => /narration|description|particulars|details|remarks/.test(words[k]));
        cols = {
          debit: hd >= 0 ? centre(hd) : undefined,
          credit: hc >= 0 ? centre(hc) : undefined,
          balance: centre(hb),
          narrFrom: hn >= 0 ? line.items[hn].x - 4 : undefined,
          narrTo: Math.min(...[hd, hc].filter((k) => k >= 0).map((k) => line.items[k].x)) - 4,
        };
        continue;
      }
      const first = line.items[0];
      const firstTwo = line.items.slice(0, 2).map((i) => i.str).join(' ');
      const date = parseStatementDate(first.str) ?? parseStatementDate(firstTwo);
      const nums = line.items.filter((i) => MONEY.test(i.str.trim())).map((i) => ({ v: parseAmount(i.str), x: i.x + i.str.length * 2.5 }));
      const text = line.items
        .filter((i, k) => !MONEY.test(i.str.trim()) && !(k < 3 && parseStatementDate(i.str)))
        .filter((i) => cols.narrTo == null || i.x < cols.narrTo)
        .map((i) => i.str.trim())
        .join(' ');
      if (date && nums.length) {
        const refItem = line.items.find((i) => /^\d{6,}$/.test(i.str.trim()) && !MONEY.test(i.str));
        raw.push({ date, narr: text ? [text] : [], nums, ref: refItem?.str.trim() ?? null });
      } else if (raw.length && !date && !nums.length && text && !/page\s*\d|statement|opening balance|closing balance/i.test(text)) {
        raw.at(-1)!.narr.push(text);
      }
    }
  }
  if (!raw.length) throw new Error('No transaction lines found in the PDF');

  const nearest = (x: number) => {
    const c = Object.entries({ debit: cols.debit, credit: cols.credit, balance: cols.balance })
      .filter(([, v]) => v != null) as [string, number][];
    return c.sort((a, b) => Math.abs(a[1] - x) - Math.abs(b[1] - x))[0]?.[0];
  };

  const txns: ParsedTxn[] = [];
  let prevBal: number | null = null;
  for (const r of raw) {
    let amount = 0;
    let balance: number | null = null;
    if (cols.balance != null) {
      for (const n of r.nums) {
        const col = nearest(n.x);
        if (col === 'balance') balance = n.v;
        else if (col === 'debit') amount -= Math.abs(n.v);
        else if (col === 'credit') amount += Math.abs(n.v);
      }
    } else {
      balance = r.nums.at(-1)!.v;
      const mag = r.nums.length >= 2 ? Math.abs(r.nums.at(-2)!.v) : 0;
      amount = prevBal != null && round2(prevBal - mag) === balance ? -mag : mag;
    }
    prevBal = balance;
    if (!amount) continue;
    txns.push({ date: r.date, narration: r.narr.join(' ').replace(/\s+/g, ' ').trim() || '(no narration)', amount: round2(amount), balance, reference: r.ref });
  }
  const ordered = orderOldestFirst(txns);
  const chain = verifyBalanceChain(ordered);
  if (!chain.ok) throw new Error('PDF read, but the running balance does not reconcile, so the rows cannot be trusted');
  return { parser: 'generic-pdf', txns: ordered, balanceVerified: true, warnings: [] };
}

// ---------------------------------------------------------------- dedupe

export async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Stable keys so the same row in overlapping statements is imported once. Identical rows
 * inside one file (two equal UPI payments on one day) get an occurrence suffix.
 */
export async function dedupeKeys(accountId: number, txns: ParsedTxn[]): Promise<string[]> {
  const seen = new Map<string, number>();
  const keys: string[] = [];
  for (const t of txns) {
    const base = [accountId, t.date, t.amount.toFixed(2), t.balance?.toFixed(2) ?? '',
      t.narration.toLowerCase().replace(/\s+/g, ' '), t.reference ?? ''].join('|');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    keys.push(await sha256(`${base}#${n}`));
  }
  return keys;
}
