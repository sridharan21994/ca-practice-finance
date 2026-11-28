import { describe, expect, it } from 'vitest';
import { amountInWords, parseAmount, round2 } from '@/lib/domain/money';
import { fyOf, parseStatementDate, periodLabel } from '@/lib/domain/dates';
import { billingRows, computeGst, periodContaining, type EngagementLike } from '@/lib/domain/billing';
import { matchByRules, parseNarration, suggestClients, validateIdentity, type Identity } from '@/lib/domain/matching';
import { dedupeKeys, parseGenericPdf, parseTabular, verifyBalanceChain, type PdfItem } from '@/lib/domain/statements';
import { matchDeductor, parse26asTable, parse26asText, reconcileTds } from '@/lib/domain/tds';
import { accountOpening, buildCashFlow, forecast, recurringStatus, type RecurringExpense } from '@/lib/domain/reports';
import { planPracticeFlowImport } from '@/lib/domain/practiceflow';

describe('money', () => {
  it('formats amounts in words like the sample invoice', () => {
    expect(amountInWords(120000)).toBe('One Lakh Twenty Thousand Rupees only');
    expect(amountInWords(7080.5)).toBe('Seven Thousand Eighty Rupees and Fifty Paise only');
    expect(amountInWords(0)).toBe('Zero Rupees only');
  });
  it('parses bank amount formats', () => {
    expect(parseAmount('1,20,000.00')).toBe(120000);
    expect(parseAmount('₹ 500')).toBe(500);
    expect(parseAmount('250.00 Dr')).toBe(-250);
    expect(parseAmount('(10.50)')).toBe(-10.5);
    expect(parseAmount('')).toBe(0);
    expect(round2(1.005)).toBe(1.01);
  });
});

describe('dates', () => {
  it('derives Indian financial years', () => {
    expect(fyOf('2026-11-23')).toBe('2026-27');
    expect(fyOf('2027-03-31')).toBe('2026-27');
    expect(fyOf('2027-04-01')).toBe('2027-28');
  });
  it('parses statement dates day-first', () => {
    expect(parseStatementDate('23-11-2026')).toBe('2026-11-23');
    expect(parseStatementDate('05/01/26')).toBe('2026-01-05');
    expect(parseStatementDate('23.11.2026')).toBe('2026-11-23');
    expect(parseStatementDate('23-Nov-2026')).toBe('2026-11-23');
    expect(parseStatementDate('23 Nov 2026')).toBe('2026-11-23');
    expect(parseStatementDate(46349)).toBe('2026-11-23');
    expect(parseStatementDate('31-02-2026')).toBeNull();
    expect(parseStatementDate('Total')).toBeNull();
    expect(periodLabel('2026-10', 3)).toBe('Oct 2026 – Dec 2026');
  });
});

describe('billing', () => {
  it('anchors quarters and years to the financial year', () => {
    expect(periodContaining('quarterly', '2026-11')).toBe('2026-10');
    expect(periodContaining('quarterly', '2027-02')).toBe('2027-01');
    expect(periodContaining('yearly', '2027-02')).toBe('2026-04');
    expect(periodContaining('monthly', '2026-11')).toBe('2026-11');
  });

  it('computes all three GST modes', () => {
    expect(computeGst(6000, 'none', 18, true)).toMatchObject({ taxable: 6000, total: 6000, cgst: 0 });
    expect(computeGst(6000, 'exclusive', 18, true)).toMatchObject({ taxable: 6000, cgst: 540, sgst: 540, total: 7080 });
    expect(computeGst(6000, 'exclusive', 18, false)).toMatchObject({ igst: 1080, total: 7080 });
    const inc = computeGst(1500, 'inclusive', 18, true);
    expect(inc.total).toBe(1500);
    expect(round2(inc.taxable + inc.cgst + inc.sgst)).toBe(1500);
    expect(inc.taxable).toBe(1271.19);
  });

  const eng = (over: Partial<EngagementLike>): EngagementLike => ({
    id: 1, client_id: 1, service: 'Accounting', sac: null, frequency: 'quarterly', fee_per_cycle: 6000,
    start_month: '2026-10-01', end_month: null, active: true, ...over,
  });

  it('lists due engagements and spots existing or overlapping invoices', () => {
    const rows = billingRows(
      [eng({ id: 1 }), eng({ id: 2, frequency: 'yearly', fee_per_cycle: 20000, start_month: '2026-04-01' }),
        eng({ id: 3, frequency: 'one_time', start_month: '2026-12-01' }), eng({ id: 4, start_month: '2027-01-01' }),
        eng({ id: 5, frequency: 'monthly', fee_per_cycle: 0 })],
      [{ id: 9, engagement_id: 2, period_start: '2026-04-01', period_months: 12, status: 'issued' }],
      '2026-11',
    );
    expect(rows.map((r) => [r.engagement.id, r.status])).toEqual([[1, 'new'], [2, 'issued'], [3, 'not_due'], [4, 'not_due']]);
    expect(rows[0].label).toBe('Accounting for Oct 2026 – Dec 2026');
    const overlap = billingRows([eng({ id: 1, frequency: 'monthly' })],
      [{ id: 3, engagement_id: 1, period_start: '2026-10-01', period_months: 3, status: 'draft' }], '2026-11');
    expect(overlap[0].status).toBe('overlap');
  });
});

describe('matching', () => {
  it('parses UPI, NEFT and IMPS narrations', () => {
    expect(parseNarration('UPI/628745123456/GOPAVARAM NARASAIAH/narasaiah@ybl/Payment')).toMatchObject({
      channel: 'UPI', vpa: 'narasaiah@ybl', name: 'GOPAVARAM NARASAIAH', reference: '628745123456',
    });
    expect(parseNarration('NEFT-CNRB0013206-SAI KRISHNA SOCIETY-QTR FEE').name).toBe('SAI KRISHNA SOCIETY');
    expect(parseNarration('IMPS/P2A/612345678901/SUDEER/SBIN').name).toBe('SUDEER');
  });

  const id = (over: Partial<Identity>): Identity => ({
    id: 1, kind: 'vpa', value: 'narasaiah@ybl', direction: 'credit', client_id: 1, category_id: null,
    employee_id: null, vendor_id: null, active: true, ...over,
  });
  const txn = (narration: string, amount = 6000) => ({ narration, amount, ...(() => { const p = parseNarration(narration); return { parsed_vpa: p.vpa, parsed_name: p.name }; })() });

  it('matches by priority and refuses ambiguity', () => {
    const ids = [id({}), id({ id: 2, kind: 'keyword', value: 'narasaiah', client_id: 2 })];
    const m = matchByRules(txn('UPI/6287451/NARASAIAH/narasaiah@ybl'), ids);
    expect(m).toMatchObject({ kind: 'match', level: 'vpa', target: { type: 'client', id: 1 } });
    const amb = matchByRules(txn('NEFT JOINT FROM SUDEER TRADERS'), [
      id({ id: 3, kind: 'keyword', value: 'sudeer traders', client_id: 4 }),
      id({ id: 4, kind: 'keyword', value: 'joint from sudeer', client_id: 5 }),
    ]);
    expect(amb.kind).toBe('ambiguous');
    expect(matchByRules(txn('UPI/1/X/other@ybl'), ids).kind).toBe('none');
    // Debit rules never match credits.
    expect(matchByRules(txn('APSPDCL BILL', 2000), [id({ kind: 'keyword', value: 'apspdcl', direction: 'debit', client_id: null, category_id: 7 })]).kind).toBe('none');
    expect(matchByRules(txn('APSPDCL BILL', -2000), [id({ kind: 'keyword', value: 'apspdcl', direction: 'debit', client_id: null, category_id: 7 })]))
      .toMatchObject({ kind: 'match', target: { type: 'category', id: 7 } });
  });

  it('validates identities before saving them', () => {
    const t = txn('UPI/628745123/NARASAIAH/narasaiah@ybl');
    expect(validateIdentity('vpa', 'narasaiah@ybl', t)).toBeNull();
    expect(validateIdentity('vpa', 'other@ybl', t)).toMatch(/not in the narration/);
    expect(validateIdentity('keyword', 'nara', t)).toMatch(/at least 6/);
  });

  it('suggests clients by name and amount but never certainty', () => {
    const s = suggestClients(txn('UPI/1234/GOPAVARAM N/gn@ybl', 6000), [
      { id: 1, name: 'Gopavaram Narasaiah', outstanding: 6000, openBalances: [6000] },
      { id: 2, name: 'Gopavaram Venkateswarlu', outstanding: 900, openBalances: [900] },
      { id: 3, name: 'THULASI TRADERS', outstanding: 3000, openBalances: [3000] },
    ]);
    expect(s[0].clientId).toBe(1);
    expect(s.find((x) => x.clientId === 3)).toBeUndefined();
  });
});

describe('statements', () => {
  it('reads a spreadsheet with separate debit and credit columns, newest first', () => {
    const r = parseTabular([
      ['Account statement'],
      ['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Debit', 'Credit', 'Balance'],
      ['12-11-2026', '12-11-2026', 'APSPDCL', '', '2,000.00', '', '14,000.00'],
      ['10-11-2026', '10-11-2026', 'UPI/628745/NARASAIAH/narasaiah@ybl', '628745', '', '6,000.00', '16,000.00'],
      ['', '', 'Total', '', '2,000.00', '6,000.00', ''],
    ]);
    expect(r.txns.map((t) => [t.date, t.amount])).toEqual([['2026-11-10', 6000], ['2026-11-12', -2000]]);
    expect(r.balanceVerified).toBe(true);
    expect(r.txns[0].reference).toBe('628745');
  });

  it('reads a spreadsheet with an amount and a Dr/Cr column', () => {
    const r = parseTabular([
      ['Date', 'Particulars', 'Amount', 'Dr/Cr', 'Balance'],
      ['01/12/2026', 'NEFT SAI KRISHNA SOCIETY', '7500', 'CR', '17500'],
      ['02/12/2026', 'RENT', '5000', 'DR', '12500'],
    ]);
    expect(r.txns.map((t) => t.amount)).toEqual([7500, -5000]);
  });

  it('reads a generic PDF using headers and the running balance', () => {
    const line = (y: number, parts: [string, number][]): PdfItem[] => parts.map(([str, x]) => ({ str, x, y }));
    const page = [
      ...line(700, [['Date', 40], ['Particulars', 120], ['Withdrawals', 360], ['Deposits', 440], ['Balance', 520]]),
      ...line(680, [['01-12-2026', 40], ['UPI/1234/NARASAIAH', 120], ['6,000.00', 440], ['16,000.00', 515]]),
      ...line(670, [['narasaiah@ybl', 120]]),
      ...line(660, [['02-12-2026', 40], ['RENT DEC', 120], ['5,000.00', 360], ['11,000.00', 515]]),
      ...line(40, [['Page 1 of 1', 250]]),
    ];
    const r = parseGenericPdf([page]);
    expect(r.txns).toHaveLength(2);
    expect(r.txns[0]).toMatchObject({ amount: 6000, narration: 'UPI/1234/NARASAIAH narasaiah@ybl', balance: 16000 });
    expect(r.txns[1].amount).toBe(-5000);
  });

  it('rejects PDFs whose balance does not reconcile', () => {
    const p: PdfItem[] = [
      { str: 'Date', x: 40, y: 700 }, { str: 'Narration', x: 120, y: 700 }, { str: 'Debit', x: 360, y: 700 }, { str: 'Credit', x: 440, y: 700 }, { str: 'Balance', x: 520, y: 700 },
      { str: '01-12-2026', x: 40, y: 680 }, { str: 'A', x: 120, y: 680 }, { str: '100.00', x: 440, y: 680 }, { str: '1,100.00', x: 515, y: 680 },
      { str: '02-12-2026', x: 40, y: 660 }, { str: 'B', x: 120, y: 660 }, { str: '100.00', x: 440, y: 660 }, { str: '9,999.00', x: 515, y: 660 },
    ];
    expect(() => parseGenericPdf([p])).toThrow(/does not reconcile/);
  });

  it('gives identical rows distinct but stable dedupe keys', async () => {
    const t = { date: '2026-12-01', narration: 'UPI X', amount: 500, balance: null, reference: null };
    const a = await dedupeKeys(1, [t, t]);
    const b = await dedupeKeys(1, [t, t]);
    expect(a[0]).not.toBe(a[1]);
    expect(a).toEqual(b);
    expect((await dedupeKeys(2, [t]))[0]).not.toBe(a[0]);
    expect(verifyBalanceChain([{ ...t, balance: 100 }, { ...t, balance: 600 }]).ok).toBe(true);
  });
});

describe('tds', () => {
  it('parses a TRACES 26AS text export', () => {
    const text = [
      'Sr. No.^Name of Deductor^TAN of Deductor^^^Total Amount Paid / Credited^Total Tax Deducted^Total TDS Deposited',
      '1^C MART BAZAAR PRIVATE LIMITED^HYDC12345E^^^12000.00^1200.00^1200.00',
      '^1^194J^30-Jun-2026^F^15-Jul-2026^^3000.00^300.00^300.00',
      '^2^194J^30-Sep-2026^F^15-Oct-2026^^3000.00^300.00^300.00',
    ].join('\n');
    const rows = parse26asText(text, '2026-27');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ tan: 'HYDC12345E', section: '194J', transaction_date: '2026-06-30', amount_paid: 3000, tds_amount: 300, fy: '2026-27' });
  });

  it('parses an AIS-style table and reconciles against books', () => {
    const rows = parse26asTable([
      ['Name of Deductor', 'TAN of Deductor', 'Section', 'Transaction Date', 'Amount Paid/Credited', 'Tax Deducted'],
      ['C MART BAZAAR PVT LTD', 'HYDC12345E', '194J', '30/06/2026', '3000', '300'],
    ], '2026-27');
    expect(rows[0].tds_amount).toBe(300);
    expect(matchDeductor(rows[0], [{ id: 7, name: 'C MART BAZAAR PRIVATE LIMITED', tan: null }])).toBe(7);
    expect(matchDeductor({ ...rows[0], tan: 'HYDC12345E' }, [{ id: 8, name: 'Other', tan: 'HYDC12345E' }])).toBe(8);
    const rec = reconcileTds([{ client_id: 7, fy: '2026-27', tds_amount: 600 }], [{ client_id: 7, tds_fy: '2026-27', amount: 300 }]);
    expect(rec[0]).toMatchObject({ as26: 600, recorded: 300, difference: 300, status: 'mismatch' });
  });
});

describe('reports', () => {
  it('builds a monthly cash flow', () => {
    const cf = buildCashFlow(['2026-12'], [
      { date: '2026-12-01', amount: 6000, group: 'fee_receipts', source: 'bank' },
      { date: '2026-12-02', amount: 500, group: 'fee_receipts', source: 'cash' },
      { date: '2026-12-05', amount: -25000, group: 'staff_costs', source: 'bank' },
      { date: '2026-12-06', amount: -5000, group: 'owner', source: 'bank' },
    ], () => 100000);
    expect(cf[0]).toMatchObject({ operatingReceipts: 6500, operatingPayments: 25000, operatingSurplus: -18500, netMovement: -23500, bankClosing: 76000, cashInHandMovement: 500 });
  });

  it('finds account opening balances', () => {
    const t = [{ date: '2026-11-30', amount: 10, balance: 1000, seq: 1 }, { date: '2026-12-02', amount: 50, balance: 1050, seq: 2 }];
    expect(accountOpening(t, '2026-12')).toBe(1000);
    expect(accountOpening(t, '2026-11')).toBe(990);
  });

  const rent: RecurringExpense = { id: 1, name: 'Rent', category_id: 30, employee_id: null, vendor_id: null, expected_amount: 5000, frequency: 'monthly', start_month: '2026-04-01', due_day: 5, active: true };
  it('tracks recurring expenses', () => {
    const s = recurringStatus([rent], [{ date: '2026-12-04', amount: 5000, category_id: 30, employee_id: null, vendor_id: null }], '2026-12');
    expect(s[0].status).toBe('paid');
    expect(recurringStatus([rent], [], '2026-12')[0].status).toBe('missing');
  });

  it('forecasts collections and balance', () => {
    const f = forecast({
      fromMonth: '2026-12', months: 2, collectionRate: 0.8, otherMonthlyPayments: 1000, openingBalance: 10000, recurring: [rent],
      engagements: [{ frequency: 'quarterly', fee_per_cycle: 10000, start_month: '2026-04-01', end_month: null, active: true }],
    });
    expect(f.map((m) => [m.month, m.billing, m.collections, m.payments, m.balance])).toEqual([
      ['2026-12', 0, 0, 6000, 4000], ['2027-01', 10000, 8000, 6000, 6000],
    ]);
  });
});

describe('PracticeFlow import', () => {
  it('maps a backup into clients, engagements, draft invoices and receipts', () => {
    const plan = planPracticeFlowImport({
      clients: [{ id: 1, name: 'SUDEER', fee: 1500, cycle: 3, service: 'Accounting' }],
      engagements: [{ id: 1, client: 1, service: 'Tax audit', cycle: 12, amount: 20000, start: '2026-04', active: true }],
      invoices: [{ id: '2026-10-CL1', client: 1, period: '2026-10', months: 3, base: 4500, mode: 'none', total: 4500 }],
      payments: [
        { invoice: '2026-10-CL1', amount: 1000, date: '2026-11-01', method: 'Cash' },
        { invoice: '2026-10-CL1', amount: 3000, date: '2026-11-02', ref: '["ICICI","2026-11-02","UPI SUDEER",3000,""]#1' },
      ],
      rules: [{ key: 'SUDEER@ybl', client: 1 }],
      bank: [{ date: '2026-11-02', narr: 'UPI SUDEER', amount: 3000, ref: '["ICICI","2026-11-02","UPI SUDEER",3000,""]#1', done: true, client: 1 }],
    });
    expect(plan.engagements.map((e) => [e.frequency, e.fee_per_cycle, e.start_month])).toEqual([['quarterly', 4500, '2026-10-01'], ['yearly', 20000, '2026-04-01']]);
    expect(plan.invoices[0]).toMatchObject({ engagement: 'pf-c1', amount: 4500 });
    expect(plan.receipts).toHaveLength(1);
    expect(plan.bank[0]).toMatchObject({ account: 'ICICI', client: 'pf-c1' });
    expect(plan.rules[0].value).toBe('sudeer@ybl');
    expect(() => planPracticeFlowImport({ foo: 1 })).toThrow(/Not a PracticeFlow backup/);
  });
});

describe('fee history', () => {
  it('uses the fee in force for each period', async () => {
    const { feeFor, billingRows } = await import('@/lib/domain/billing');
    const e = { id: 1, client_id: 1, service: 'Acc', sac: null, frequency: 'quarterly' as const, fee_per_cycle: 4500, start_month: '2026-04-01', end_month: null, active: true };
    const changes = [{ engagement_id: 1, effective_month: '2026-04-01', fee: 3000 }, { engagement_id: 1, effective_month: '2027-01-01', fee: 4500 }];
    expect(feeFor(e, '2026-10', changes)).toBe(3000);
    expect(feeFor(e, '2027-01', changes)).toBe(4500);
    expect(feeFor(e, '2026-10')).toBe(4500);
    expect(billingRows([e], [], '2026-11', changes)[0].amount).toBe(3000);
  });
});

describe('client import', () => {
  it('validates template rows and skips existing names', async () => {
    const { parseClientImport } = await import('@/lib/domain/client-import');
    const rows = parseClientImport([
      ['Client Name', 'Phone', 'GSTIN', 'TDS Applicable', 'Service', 'Billing', 'Fee per Cycle', 'First Billing Month'],
      ['New Traders', '9999999999', '', 'Yes', 'Accounting', 'Quarterly', '3,000', '2026-10'],
      ['SUDEER', '', '', '', '', '', '', ''],
      ['Bad Billing', '', '', '', 'Audit', 'Weekly', '100', '2026-10'],
      ['Yearly Co', '', '', 'no', 'Tax audit', 'Annual', '25000', 'Apr 2026'],
      ['', '', '', '', '', '', '', ''],
    ], ['Sudeer']);
    expect(rows.map((r) => r.error)).toEqual([null, 'Already exists — skipped', 'Billing must be Monthly, Quarterly, Yearly or One-time', null]);
    expect(rows[0]).toMatchObject({ tds_applicable: true, service: { frequency: 'quarterly', fee_per_cycle: 3000, start_month: '2026-10-01' } });
    expect(rows[3].service).toMatchObject({ frequency: 'yearly', start_month: '2026-04-01' });
  });
});

describe('profit and loss', () => {
  it('nets billed fees against staff and office costs only', async () => {
    const { profitAndLoss } = await import('@/lib/domain/reports');
    const p = profitAndLoss(['2026-10'], [{ date: '2026-10-05', taxable: 100000 }], [
      { date: '2026-10-07', amount: 47000, group: 'staff_costs' },
      { date: '2026-10-08', amount: 8000, group: 'operating_payments' },
      { date: '2026-10-09', amount: 18000, group: 'taxes' },
      { date: '2026-10-10', amount: 50000, group: 'capital' },
    ]);
    expect(p[0]).toMatchObject({ income: 100000, staff: 47000, office: 8000, profit: 45000 });
  });
});
