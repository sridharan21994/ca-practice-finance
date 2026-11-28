import { round2 } from './money';
import { addMonths, monthIndex, periodLabel, toMonth } from './dates';

export type Frequency = 'monthly' | 'quarterly' | 'yearly' | 'one_time';
export type GstMode = 'none' | 'exclusive' | 'inclusive';

export const FREQUENCY_LABEL: Record<Frequency, string> = {
  monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly', one_time: 'One-time',
};
export const GST_MODE_LABEL: Record<GstMode, string> = {
  none: 'Without GST', exclusive: 'GST exclusive (added on top)', inclusive: 'GST inclusive (included in fee)',
};

export const cycleMonths = (f: Frequency) => (f === 'monthly' ? 1 : f === 'quarterly' ? 3 : f === 'yearly' ? 12 : 1);

/**
 * The billing period that contains `month` for a frequency. Quarters follow the Indian
 * financial year (Apr, Jul, Oct, Jan) and years start in April, matching how the office bills.
 */
export function periodContaining(frequency: Frequency, month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  if (frequency === 'quarterly') {
    const qStart = [1, 4, 7, 10].filter((q) => q <= m).at(-1)!;
    return `${y}-${String(qStart).padStart(2, '0')}`;
  }
  if (frequency === 'yearly') return m >= 4 ? `${y}-04` : `${y - 1}-04`;
  return month;
}

export interface GstBreakup {
  taxable: number; cgst: number; sgst: number; igst: number; total: number; rate: number;
}

/**
 * Splits a fee into taxable value and GST. Same-state supply -> CGST + SGST (half each);
 * other state -> IGST. "inclusive" treats the fee as the final total.
 */
export function computeGst(amount: number, mode: GstMode, rate: number, intraState: boolean): GstBreakup {
  const a = round2(amount);
  if (mode === 'none' || rate <= 0) return { taxable: a, cgst: 0, sgst: 0, igst: 0, total: a, rate: 0 };
  const taxable = mode === 'exclusive' ? a : round2((a * 100) / (100 + rate));
  const tax = mode === 'exclusive' ? round2((a * rate) / 100) : round2(a - taxable);
  if (!intraState) return { taxable, cgst: 0, sgst: 0, igst: tax, total: round2(taxable + tax), rate };
  const cgst = round2(tax / 2);
  const sgst = round2(tax - cgst);
  return { taxable, cgst, sgst, igst: 0, total: round2(taxable + cgst + sgst), rate };
}

export interface EngagementLike {
  id: number;
  client_id: number;
  service: string;
  sac: string | null;
  frequency: Frequency;
  fee_per_cycle: number;
  start_month: string; // YYYY-MM-01
  end_month: string | null;
  active: boolean;
}

export interface InvoiceLike {
  id: number;
  engagement_id: number | null;
  period_start: string | null;
  period_months: number | null;
  status: 'draft' | 'issued' | 'cancelled';
}

export interface FeeChange { engagement_id: number; effective_month: string; fee: number }

/** Fee in force for a billing period: the latest change effective on or before it, else the base fee. */
export function feeFor(e: Pick<EngagementLike, 'id' | 'fee_per_cycle'>, periodStart: string, changes: FeeChange[] = []): number {
  const applicable = changes
    .filter((c) => c.engagement_id === e.id && toMonth(c.effective_month) <= periodStart)
    .sort((a, b) => a.effective_month.localeCompare(b.effective_month));
  return round2(applicable.length ? applicable.at(-1)!.fee : e.fee_per_cycle);
}

export type BillingStatus = 'new' | 'draft_exists' | 'issued' | 'overlap' | 'not_due';

export interface BillingRow {
  engagement: EngagementLike;
  periodStart: string; // YYYY-MM
  months: number;
  label: string;
  amount: number;
  status: BillingStatus;
  existingInvoiceId?: number;
  reason?: string;
}

/**
 * Works out, for a chosen month, which engagements fall due and whether an invoice
 * already covers that period. Nothing is written; the screen shows this as a preview.
 */
export function billingRows(engagements: EngagementLike[], invoices: InvoiceLike[], month: string, feeChanges: FeeChange[] = []): BillingRow[] {
  const live = invoices.filter((i) => i.status !== 'cancelled' && i.engagement_id != null && i.period_start);
  return engagements
    .filter((e) => e.active && (e.fee_per_cycle > 0 || feeChanges.some((c) => c.engagement_id === e.id && c.fee > 0)))
    .map((e): BillingRow => {
      const months = e.frequency === 'one_time' ? 1 : cycleMonths(e.frequency);
      const start = toMonth(e.start_month);
      const periodStart = e.frequency === 'one_time' ? start : periodContaining(e.frequency, month);
      const base: BillingRow = {
        engagement: e, periodStart, months, amount: feeFor(e, periodStart, feeChanges),
        label: e.frequency === 'one_time' ? e.service : `${e.service} for ${periodLabel(periodStart, months)}`,
        status: 'new',
      };
      if (e.frequency === 'one_time' && start !== month) return { ...base, status: 'not_due', reason: `Bills in ${start}` };
      if (monthIndex(month) < monthIndex(start)) return { ...base, status: 'not_due', reason: `Starts ${start}` };
      if (e.end_month && monthIndex(periodStart) > monthIndex(toMonth(e.end_month))) {
        return { ...base, status: 'not_due', reason: 'Engagement ended' };
      }
      const mine = live.filter((i) => i.engagement_id === e.id);
      const exact = mine.find((i) => toMonth(i.period_start!) === periodStart);
      if (exact) return { ...base, status: exact.status === 'issued' ? 'issued' : 'draft_exists', existingInvoiceId: exact.id };
      const a0 = monthIndex(periodStart);
      const clash = mine.find((i) => {
        const b0 = monthIndex(toMonth(i.period_start!));
        return a0 < b0 + (i.period_months ?? 1) && b0 < a0 + months;
      });
      if (clash) return { ...base, status: 'overlap', existingInvoiceId: clash.id, reason: 'Another invoice covers part of this period' };
      return base;
    })
    .filter((r) => r.amount > 0 || r.status !== 'new')
    .sort((a, b) => a.engagement.client_id - b.engagement.client_id || a.engagement.id - b.engagement.id);
}

export const periodEnd = (startYm: string, months: number) => addMonths(startYm, months - 1);

/** "Tax Invoice" only when GST is charged; otherwise a plain invoice (see plan: confirm wording with the CA). */
export function invoiceTitle(mode: GstMode): string {
  return mode === 'none' ? 'Invoice' : 'Tax Invoice';
}
