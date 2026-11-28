// Excel/CSV client import: validates rows from the template before anything is written.
import { parseAmount } from './money';
import { parseStatementDate } from './dates';
import type { Frequency } from './billing';

export const CLIENT_TEMPLATE_HEADERS = [
  'Client Name', 'Phone', 'Email', 'Address', 'GSTIN', 'PAN', 'TAN', 'State Code', 'State',
  'TDS Applicable', 'Service', 'Billing', 'Fee per Cycle', 'First Billing Month',
] as const;

export interface ClientImportRow {
  row: number; name: string; phone: string | null; email: string | null; address: string | null; gstin: string | null;
  pan: string | null; tan: string | null; state_code: string | null; state_name: string | null; tds_applicable: boolean;
  service: { service: string; frequency: Frequency; fee_per_cycle: number; start_month: string } | null;
  error: string | null;
}

const FREQ: Record<string, Frequency> = {
  monthly: 'monthly', month: 'monthly', quarterly: 'quarterly', quarter: 'quarterly', yearly: 'yearly', annual: 'yearly',
  annually: 'yearly', year: 'yearly', onetime: 'one_time', once: 'one_time', 'one-time': 'one_time', 'one time': 'one_time',
};

const norm = (x: unknown) => String(x ?? '').trim();
const key = (x: unknown) => norm(x).toLowerCase().replace(/[^a-z]/g, '');

function month(raw: unknown): string | null {
  if (raw instanceof Date || typeof raw === 'number') return parseStatementDate(raw)?.slice(0, 7) ?? null;
  const s = norm(raw);
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
  return parseStatementDate(`01-${s}`)?.slice(0, 7) ?? parseStatementDate(s)?.slice(0, 7) ?? null;
}

/** Reads template rows. `existing` holds current client names so duplicates are skipped. */
export function parseClientImport(rows: unknown[][], existing: string[]): ClientImportRow[] {
  const h = rows.findIndex((r) => r.some((x) => key(x) === 'clientname'));
  if (h < 0) throw new Error('The header row must include "Client Name". Download the template to see the columns.');
  const heads = rows[h].map(key);
  const col = (name: string) => heads.indexOf(key(name));
  const get = (r: unknown[], name: string) => (col(name) >= 0 ? r[col(name)] : '');
  const seen = new Set(existing.map((n) => n.trim().toLowerCase()));
  const out: ClientImportRow[] = [];
  rows.slice(h + 1).forEach((r, k) => {
    if (!r.some((x) => norm(x))) return;
    const name = norm(get(r, 'Client Name'));
    const gstin = norm(get(r, 'GSTIN')).toUpperCase() || null;
    const tan = norm(get(r, 'TAN')).toUpperCase() || null;
    let error: string | null = null;
    if (!name) error = 'Missing client name';
    else if (seen.has(name.toLowerCase())) error = 'Already exists — skipped';
    else if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gstin)) error = 'GSTIN format looks wrong';
    else if (tan && !/^[A-Z]{4}\d{5}[A-Z]$/.test(tan)) error = 'TAN format looks wrong';
    let service: ClientImportRow['service'] = null;
    const feeRaw = norm(get(r, 'Fee per Cycle'));
    if (!error && feeRaw) {
      const fee = parseAmount(feeRaw);
      const frequency = FREQ[norm(get(r, 'Billing')).toLowerCase()] ?? FREQ[key(get(r, 'Billing'))];
      const start = month(get(r, 'First Billing Month'));
      if (!Number.isFinite(fee) || fee < 0) error = 'Fee is not a number';
      else if (!frequency) error = 'Billing must be Monthly, Quarterly, Yearly or One-time';
      else if (!start) error = 'First Billing Month must look like 2026-10';
      else service = { service: norm(get(r, 'Service')) || 'Accounting and compliance', frequency, fee_per_cycle: fee, start_month: `${start}-01` };
    }
    if (!error) seen.add(name.toLowerCase());
    const yes = key(get(r, 'TDS Applicable'));
    out.push({
      row: h + k + 2, name, phone: norm(get(r, 'Phone')) || null, email: norm(get(r, 'Email')) || null,
      address: norm(get(r, 'Address')) || null, gstin, pan: norm(get(r, 'PAN')).toUpperCase() || null, tan,
      state_code: norm(get(r, 'State Code')) || (gstin ? gstin.slice(0, 2) : null), state_name: norm(get(r, 'State')) || null,
      tds_applicable: ['yes', 'y', 'true', '1'].includes(yes), service, error,
    });
  });
  return out;
}
