/** Rounds to paise, avoiding binary drift (1.005 -> 1.01). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function formatINR(n: number | string | null | undefined, opts: { symbol?: boolean; decimals?: boolean } = {}): string {
  const v = Number(n ?? 0);
  const s = v.toLocaleString('en-IN', {
    minimumFractionDigits: opts.decimals === false ? 0 : 2,
    maximumFractionDigits: opts.decimals === false ? 0 : 2,
  });
  return opts.symbol === false ? s : `₹${s}`;
}

/** Parses "1,20,000.00", "₹ 500", "(250.00)", "250.00 Dr" into numbers. Empty -> 0. */
export function parseAmount(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  let s = String(raw ?? '').trim();
  if (!s) return 0;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (/\bdr\.?$/i.test(s)) { sign = -1; s = s.replace(/\bdr\.?$/i, ''); }
  s = s.replace(/\bcr\.?$/i, '').replace(/[₹,\s]|rs\.?|inr/gi, '');
  if (s.startsWith('-')) { sign = -sign; s = s.slice(1); }
  const v = Number(s);
  return Number.isFinite(v) ? sign * v : NaN;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
  'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return (TENS[Math.floor(n / 10)] + ' ' + ONES[n % 10]).trim();
  for (const [v, label] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [100, 'Hundred']] as const) {
    if (n >= v) return `${words(Math.floor(n / v))} ${label} ${words(n % v)}`.trim();
  }
  return '';
}

/** Indian-system amount in words, as on the sample invoice: "One Lakh Twenty Thousand Rupees only". */
export function amountInWords(amount: number): string {
  const rupees = Math.floor(round2(amount));
  const paise = Math.round(round2(amount - rupees) * 100);
  const r = rupees === 0 ? 'Zero' : words(rupees);
  return `${r} Rupees${paise ? ` and ${words(paise)} Paise` : ''} only`.replace(/\s+/g, ' ');
}
