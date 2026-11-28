import 'server-only';
import type { Session } from '@/lib/supabase/server';
import type { CashEntry, CashFlowGroup, Spend } from '@/lib/domain/reports';
import { accountOpening } from '@/lib/domain/reports';
import type { Category } from '@/lib/types';

export interface LedgerData {
  categories: Category[];
  entries: CashEntry[];
  spends: Spend[]; // debits and cash expenses as positive amounts, with category
  bankOpening: (month: string) => number | null;
  latestBankBalance: number | null;
}

/** Loads everything the expense, cash-flow and forecast screens need for a date range. */
export async function loadLedger(s: Session, from: string, to: string): Promise<LedgerData> {
  const [{ data: cats }, { data: txns }, { data: cashRec }, { data: cashExp }, { data: accounts }, { data: allBal }] = await Promise.all([
    s.db.from('categories').select('*'),
    s.db.from('bank_transactions').select('id, bank_account_id, txn_date, amount, balance, category_id, employee_id, vendor_id, status')
      .gte('txn_date', from).lte('txn_date', to).order('txn_date').order('id').limit(20000),
    s.db.from('receipts').select('receipt_date, amount, method').in('method', ['cash', 'cheque']).gte('receipt_date', from).lte('receipt_date', to),
    s.db.from('cash_expenses').select('expense_date, amount, category_id, employee_id, vendor_id').gte('expense_date', from).lte('expense_date', to),
    s.db.from('bank_accounts').select('id'),
    // Balances around the range let us find each account's opening balance.
    s.db.from('bank_transactions').select('id, bank_account_id, txn_date, amount, balance').not('balance', 'is', null).order('txn_date').order('id').limit(50000),
  ]);
  const categories = (cats ?? []) as Category[];
  const group = new Map(categories.map((c) => [c.id, c.cash_flow_group as CashFlowGroup]));
  const entries: CashEntry[] = [];
  const spends: Spend[] = [];
  for (const t of txns ?? []) {
    const g: CashFlowGroup = t.status === 'unreviewed' || !t.category_id ? 'unclassified' : group.get(t.category_id) ?? 'unclassified';
    entries.push({ date: t.txn_date, amount: Number(t.amount), group: g, source: 'bank' });
    if (t.amount < 0) spends.push({ date: t.txn_date, amount: -Number(t.amount), category_id: t.category_id, employee_id: t.employee_id, vendor_id: t.vendor_id });
  }
  for (const r of cashRec ?? []) entries.push({ date: r.receipt_date, amount: Number(r.amount), group: 'fee_receipts', source: 'cash' });
  for (const e of cashExp ?? []) {
    entries.push({ date: e.expense_date, amount: -Number(e.amount), group: group.get(e.category_id) ?? 'operating_payments', source: 'cash' });
    spends.push({ date: e.expense_date, amount: Number(e.amount), category_id: e.category_id, employee_id: e.employee_id, vendor_id: e.vendor_id });
  }
  const byAccount = new Map<number, { date: string; amount: number; balance: number | null; seq: number }[]>();
  for (const t of allBal ?? []) {
    const list = byAccount.get(t.bank_account_id) ?? [];
    list.push({ date: t.txn_date, amount: Number(t.amount), balance: Number(t.balance), seq: t.id });
    byAccount.set(t.bank_account_id, list);
  }
  const accIds = (accounts ?? []).map((a) => a.id as number).filter((id) => byAccount.has(id));
  const bankOpening = (month: string) => {
    if (!accIds.length) return null;
    let sum = 0;
    for (const id of accIds) {
      const o = accountOpening(byAccount.get(id)!, month);
      if (o == null) return null;
      sum += o;
    }
    return Math.round(sum * 100) / 100;
  };
  const latestBankBalance = accIds.length
    ? accIds.reduce((a, id) => a + (byAccount.get(id)!.at(-1)?.balance ?? 0), 0)
    : null;
  return { categories, entries, spends, bankOpening, latestBankBalance };
}
