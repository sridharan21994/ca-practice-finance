// Monthly cash flow, recurring-expense tracking and a simple cash forecast.
import { round2 } from './money';
import { addMonths, monthIndex, toMonth } from './dates';
import { periodContaining, type Frequency } from './billing';

export type CashFlowGroup =
  | 'fee_receipts' | 'other_operating_receipts' | 'operating_payments' | 'staff_costs'
  | 'taxes' | 'capital' | 'financing' | 'owner' | 'internal' | 'unclassified';

export const GROUP_LABEL: Record<CashFlowGroup, string> = {
  fee_receipts: 'Professional fee collections',
  other_operating_receipts: 'Other operating receipts',
  staff_costs: 'Salaries and staff costs',
  operating_payments: 'Office and operating expenses',
  taxes: 'Taxes paid (GST, TDS, income tax)',
  capital: 'Capital purchases',
  financing: 'Loans received / repaid (net)',
  owner: 'Personal drawings / receipts (net)',
  internal: 'Transfers between own accounts (net)',
  unclassified: 'Not yet classified (net)',
};

export interface CashEntry { date: string; amount: number; group: CashFlowGroup; source: 'bank' | 'cash' }

export interface CashFlowMonth {
  month: string;
  byGroup: Record<CashFlowGroup, number>;
  operatingReceipts: number;
  operatingPayments: number;
  operatingSurplus: number;
  netMovement: number;
  bankOpening: number | null;
  bankClosing: number | null;
  cashInHandMovement: number;
}

const emptyGroups = (): Record<CashFlowGroup, number> => ({
  fee_receipts: 0, other_operating_receipts: 0, operating_payments: 0, staff_costs: 0, taxes: 0,
  capital: 0, financing: 0, owner: 0, internal: 0, unclassified: 0,
});

/**
 * Builds the monthly statement. Payments carry negative amounts, so "operating payments"
 * is reported as a positive figure. Bank opening/closing come from statement balances
 * when every account has one; otherwise they are left blank rather than guessed.
 */
export function buildCashFlow(
  months: string[],
  entries: CashEntry[],
  bankOpeningForMonth: (month: string) => number | null,
): CashFlowMonth[] {
  return months.map((month) => {
    const g = emptyGroups();
    let bankNet = 0;
    let cashNet = 0;
    for (const e of entries) {
      if (toMonth(e.date) !== month) continue;
      g[e.group] = round2(g[e.group] + e.amount);
      if (e.source === 'bank') bankNet += e.amount; else cashNet += e.amount;
    }
    const operatingReceipts = round2(g.fee_receipts + g.other_operating_receipts);
    const operatingPayments = round2(-(g.staff_costs + g.operating_payments + g.taxes));
    const netMovement = round2(Object.values(g).reduce((a, b) => a + b, 0));
    const bankOpening = bankOpeningForMonth(month);
    return {
      month, byGroup: g, operatingReceipts, operatingPayments,
      operatingSurplus: round2(operatingReceipts - operatingPayments), netMovement,
      bankOpening, bankClosing: bankOpening == null ? null : round2(bankOpening + bankNet),
      cashInHandMovement: round2(cashNet),
    };
  });
}

/** Opening balance of an account for a month, from the nearest statement balance. */
export function accountOpening(txns: { date: string; amount: number; balance: number | null; seq: number }[], month: string): number | null {
  const start = `${month}-01`;
  const withBal = txns.filter((t) => t.balance != null).sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  const before = withBal.filter((t) => t.date < start).at(-1);
  if (before) return before.balance!;
  const first = withBal.find((t) => t.date >= start);
  return first ? round2(first.balance! - first.amount) : null;
}

// ---------------------------------------------------------------- recurring

export interface RecurringExpense {
  id: number; name: string; category_id: number; employee_id: number | null; vendor_id: number | null;
  expected_amount: number; frequency: 'monthly' | 'quarterly' | 'yearly'; start_month: string; due_day: number; active: boolean;
}

export interface Spend { date: string; amount: number; category_id: number | null; employee_id: number | null; vendor_id: number | null }

export interface RecurringStatus {
  item: RecurringExpense; expected: number; actual: number; variance: number;
  status: 'paid' | 'partial' | 'missing' | 'over' | 'not_due';
}

export function isDue(item: RecurringExpense, month: string): boolean {
  const diff = monthIndex(month) - monthIndex(toMonth(item.start_month));
  if (diff < 0 || !item.active) return false;
  const step = item.frequency === 'monthly' ? 1 : item.frequency === 'quarterly' ? 3 : 12;
  return diff % step === 0;
}

/** Expected vs actual for each recurring expense in a month (spend amounts are positive). */
export function recurringStatus(items: RecurringExpense[], spends: Spend[], month: string): RecurringStatus[] {
  return items.map((item) => {
    if (!isDue(item, month)) return { item, expected: 0, actual: 0, variance: 0, status: 'not_due' as const };
    const actual = round2(spends
      .filter((s) => toMonth(s.date) === month && s.category_id === item.category_id
        && (item.employee_id == null || s.employee_id === item.employee_id)
        && (item.vendor_id == null || s.vendor_id === item.vendor_id))
      .reduce((a, s) => a + s.amount, 0));
    const expected = round2(item.expected_amount);
    const status = actual === 0 ? 'missing' : actual < expected * 0.99 ? 'partial' : actual > expected * 1.1 ? 'over' : 'paid';
    return { item, expected, actual, variance: round2(expected - actual), status };
  });
}

// ---------------------------------------------------------------- forecast

export interface ForecastEngagement { frequency: Frequency; fee_per_cycle: number; start_month: string; end_month: string | null; active: boolean }

export interface ForecastMonth {
  month: string; billing: number; collections: number; payments: number; net: number; balance: number | null;
}

/** Fees that fall due for billing in a month (quarterly in Apr/Jul/Oct/Jan, yearly in April). */
export function billingDueInMonth(engagements: ForecastEngagement[], month: string): number {
  return round2(engagements.reduce((sum, e) => {
    if (!e.active || e.fee_per_cycle <= 0) return sum;
    const start = toMonth(e.start_month);
    if (monthIndex(month) < monthIndex(start)) return sum;
    if (e.end_month && monthIndex(month) > monthIndex(toMonth(e.end_month))) return sum;
    if (e.frequency === 'one_time') return start === month ? sum + e.fee_per_cycle : sum;
    if (e.frequency !== 'monthly' && periodContaining(e.frequency, month) !== month) return sum;
    return sum + e.fee_per_cycle;
  }, 0));
}

/**
 * Projects the next months: billing from active engagements, collected at the historical
 * collection rate; payments = recurring expenses due + the recent average of other spending.
 */
export function forecast(opts: {
  fromMonth: string; months: number; engagements: ForecastEngagement[]; collectionRate: number;
  recurring: RecurringExpense[]; otherMonthlyPayments: number; openingBalance: number | null;
}): ForecastMonth[] {
  const out: ForecastMonth[] = [];
  let bal = opts.openingBalance;
  for (let i = 0; i < opts.months; i++) {
    const month = addMonths(opts.fromMonth, i);
    const billing = billingDueInMonth(opts.engagements, month);
    const collections = round2(billing * opts.collectionRate);
    const recurring = opts.recurring.filter((r) => isDue(r, month)).reduce((a, r) => a + r.expected_amount, 0);
    const payments = round2(recurring + opts.otherMonthlyPayments);
    const net = round2(collections - payments);
    bal = bal == null ? null : round2(bal + net);
    out.push({ month, billing, collections, payments, net, balance: bal });
  }
  return out;
}

// ---------------------------------------------------------------- profit and loss

export interface PnlMonth { month: string; income: number; staff: number; office: number; profit: number }

/**
 * Accrual view: fees billed (taxable value, excluding GST) against salaries and office
 * expenses paid in the month. Taxes, capital purchases, loans and drawings are excluded;
 * depreciation is not computed.
 */
export function profitAndLoss(
  months: string[],
  invoices: { date: string; taxable: number }[],
  spends: { date: string; amount: number; group: CashFlowGroup | null }[],
): PnlMonth[] {
  return months.map((month) => {
    const income = round2(invoices.filter((i) => toMonth(i.date) === month).reduce((a, i) => a + i.taxable, 0));
    const inMonth = spends.filter((x) => toMonth(x.date) === month);
    const staff = round2(inMonth.filter((x) => x.group === 'staff_costs').reduce((a, x) => a + x.amount, 0));
    const office = round2(inMonth.filter((x) => x.group === 'operating_payments').reduce((a, x) => a + x.amount, 0));
    return { month, income, staff, office, profit: round2(income - staff - office) };
  });
}
