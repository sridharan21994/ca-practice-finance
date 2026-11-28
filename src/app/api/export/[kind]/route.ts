import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, type Session } from '@/lib/supabase/server';
import { buildWorkbook, xDate, type SheetSpec } from '@/lib/server/xlsx';
import { loadLedger } from '@/lib/server/ledger';
import { CLIENT_TEMPLATE_HEADERS } from '@/lib/domain/client-import';
import { buildCashFlow, GROUP_LABEL, type CashFlowGroup } from '@/lib/domain/reports';
import { addMonths, firstOfMonth, fyOf, fyRange, lastDayOfMonth, monthIndex, todayIST } from '@/lib/domain/dates';

export const runtime = 'nodejs';

const ADMIN_ONLY = new Set(['cashflow', 'backup']);

/** Supabase returns at most 1000 rows per request; page through everything. */
async function all<T = Record<string, unknown>>(s: Session, table: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await s.db.from(table).select('*').order(table === 'invoice_series' ? 'fy' : table === 'client_balances' ? 'client_id' : 'id').range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

type Row = Record<string, unknown>;

async function sheets(s: Session, kind: string, sp: URLSearchParams): Promise<{ file: string; sheets: SheetSpec[] }> {
  const fy = sp.get('fy') || fyOf(todayIST());
  const { from, to } = fyRange(fy);
  const clients = await all<Row>(s, 'clients');
  const cName = new Map(clients.map((c) => [c.id, c.name]));
  const cGstin = new Map(clients.map((c) => [c.id, c.gstin]));

  if (kind === 'client-template') {
    return {
      file: 'Client_import_template',
      sheets: [{
        name: 'Clients', columns: CLIENT_TEMPLATE_HEADERS.map((h) => ({ header: h, key: h, width: Math.max(14, h.length + 4) })),
        rows: [{ 'Client Name': 'Sample Traders', Phone: '9876543210', 'State Code': '37', State: 'Andhra Pradesh', 'TDS Applicable': 'No', Service: 'Accounting and compliance', Billing: 'Quarterly', 'Fee per Cycle': 3000, 'First Billing Month': '2026-10' }],
      }],
    };
  }
  if (kind === 'clients') {
    const bal = await all<Row>(s, 'client_balances');
    const b = new Map(bal.map((x) => [x.client_id, x]));
    return {
      file: 'Clients', sheets: [{
        name: 'Clients',
        columns: [
          { header: 'Code', key: 'code' }, { header: 'Client', key: 'name', width: 40 }, { header: 'Status', key: 'status' },
          { header: 'Phone', key: 'phone' }, { header: 'Email', key: 'email', width: 28 }, { header: 'GSTIN', key: 'gstin', width: 18 },
          { header: 'PAN', key: 'pan' }, { header: 'TAN', key: 'tan' }, { header: 'TDS applicable', key: 'tds' },
          { header: 'Billed', key: 'billed', money: true }, { header: 'Received', key: 'received', money: true },
          { header: 'TDS', key: 'tdsamt', money: true }, { header: 'Advance', key: 'advance', money: true }, { header: 'Outstanding', key: 'outstanding', money: true },
        ],
        rows: clients.map((c) => ({ ...c, tds: c.tds_applicable ? 'Yes' : 'No', billed: b.get(c.id)?.billed, received: b.get(c.id)?.received, tdsamt: b.get(c.id)?.tds, advance: b.get(c.id)?.advance, outstanding: b.get(c.id)?.outstanding })),
      }],
    };
  }
  if (kind === 'invoices') {
    const invs = await all<Row>(s, 'invoices');
    const rows = invs.filter((i) => !i.is_opening && (i.fy === fy || (i.status === 'draft' && String(i.invoice_date) >= from && String(i.invoice_date) <= to))).sort((a, b) => String(a.invoice_no).localeCompare(String(b.invoice_no)));
    const gstRows = rows.filter((i) => i.status === 'issued');
    return {
      file: `GST_invoice_register_${fy}`,
      sheets: [
        {
          name: 'Invoice register',
          columns: [
            { header: 'Invoice no.', key: 'invoice_no', width: 18 }, { header: 'Date', key: 'date', date: true }, { header: 'Status', key: 'status' },
            { header: 'Client', key: 'client', width: 36 }, { header: 'Client GSTIN', key: 'gstin', width: 18 }, { header: 'Place of supply', key: 'place_of_supply' },
            { header: 'Description', key: 'description', width: 40 }, { header: 'SAC', key: 'sac' }, { header: 'GST mode', key: 'gst_mode' },
            { header: 'Rate %', key: 'gst_rate' }, { header: 'Taxable value', key: 'taxable_value', money: true }, { header: 'CGST', key: 'cgst', money: true },
            { header: 'SGST', key: 'sgst', money: true }, { header: 'IGST', key: 'igst', money: true }, { header: 'Total', key: 'total', money: true },
            { header: 'Cancel reason', key: 'cancel_reason', width: 24 },
          ],
          rows: rows.map((i) => ({ ...i, date: xDate(i.invoice_date as string), client: cName.get(i.client_id), gstin: cGstin.get(i.client_id) })),
        },
        {
          // Grouped the way GSTR-1 asks: B2B per invoice (client has GSTIN), B2C summarised by place of supply and rate.
          name: 'GSTR-1 B2B',
          columns: [
            { header: 'GSTIN of recipient', key: 'gstin', width: 18 }, { header: 'Receiver name', key: 'client', width: 36 },
            { header: 'Invoice number', key: 'invoice_no', width: 18 }, { header: 'Invoice date', key: 'date', date: true },
            { header: 'Invoice value', key: 'total', money: true }, { header: 'Place of supply', key: 'place_of_supply' },
            { header: 'Rate', key: 'gst_rate' }, { header: 'Taxable value', key: 'taxable_value', money: true },
            { header: 'Integrated tax', key: 'igst', money: true }, { header: 'Central tax', key: 'cgst', money: true }, { header: 'State/UT tax', key: 'sgst', money: true },
          ],
          rows: gstRows.filter((i) => Number(i.gst_rate) > 0 && cGstin.get(i.client_id)).map((i) => ({ ...i, date: xDate(i.invoice_date as string), client: cName.get(i.client_id), gstin: cGstin.get(i.client_id) })),
        },
        {
          name: 'GSTR-1 B2C',
          columns: [
            { header: 'Place of supply', key: 'pos' }, { header: 'Rate', key: 'rate' }, { header: 'Taxable value', key: 'taxable', money: true },
            { header: 'Integrated tax', key: 'igst', money: true }, { header: 'Central tax', key: 'cgst', money: true }, { header: 'State/UT tax', key: 'sgst', money: true },
          ],
          rows: Object.values(gstRows.filter((i) => Number(i.gst_rate) > 0 && !cGstin.get(i.client_id)).reduce<Record<string, Row>>((acc, i) => {
            const k = `${i.place_of_supply}|${i.gst_rate}`;
            const r = (acc[k] ??= { pos: i.place_of_supply, rate: i.gst_rate, taxable: 0, igst: 0, cgst: 0, sgst: 0 });
            r.taxable = Number(r.taxable) + Number(i.taxable_value); r.igst = Number(r.igst) + Number(i.igst);
            r.cgst = Number(r.cgst) + Number(i.cgst); r.sgst = Number(r.sgst) + Number(i.sgst);
            return acc;
          }, {})),
        },
      ],
    };
  }
  if (kind === 'receipts') {
    const recs = (await all<Row>(s, 'receipts')).filter((r) => String(r.receipt_date) >= from && String(r.receipt_date) <= to);
    return {
      file: `Receipts_${fy}`, sheets: [{
        name: 'Receipts',
        columns: [
          { header: 'Date', key: 'date', date: true }, { header: 'Client', key: 'client', width: 36 }, { header: 'Mode', key: 'method' },
          { header: 'Amount', key: 'amount', money: true }, { header: 'Reference', key: 'reference', width: 24 }, { header: 'TDS section', key: 'tds_section' }, { header: 'Note', key: 'note', width: 36 },
        ],
        rows: recs.sort((a, b) => String(a.receipt_date).localeCompare(String(b.receipt_date))).map((r) => ({ ...r, date: xDate(r.receipt_date as string), client: cName.get(r.client_id) })),
      }],
    };
  }
  if (kind === 'dues') {
    const dues = (await all<Row>(s, 'invoice_balances')).filter((d) => d.status === 'issued' && Number(d.balance) > 0);
    const today = Date.parse(todayIST());
    return {
      file: `Due_invoices_${todayIST()}`, sheets: [{
        name: 'Dues',
        columns: [
          { header: 'Client', key: 'client', width: 36 }, { header: 'Invoice', key: 'inv', width: 18 }, { header: 'Date', key: 'date', date: true },
          { header: 'Days', key: 'days' }, { header: 'Total', key: 'total', money: true }, { header: 'Bank', key: 'received_bank', money: true },
          { header: 'Cash', key: 'received_cash', money: true }, { header: 'TDS', key: 'tds', money: true }, { header: 'Outstanding', key: 'balance', money: true },
        ],
        rows: dues.map((d) => ({ ...d, client: cName.get(d.client_id), inv: d.is_opening ? 'Opening balance' : d.invoice_no, date: xDate(d.invoice_date as string), days: Math.floor((today - Date.parse(String(d.invoice_date))) / 864e5) }))
          .sort((a, b) => String(a.client).localeCompare(String(b.client))),
      }],
    };
  }
  if (kind === 'bank') {
    const f = sp.get('from') || from;
    const t = sp.get('to') || to;
    const [txns, accounts, cats] = await Promise.all([all<Row>(s, 'bank_transactions'), all<Row>(s, 'bank_accounts'), all<Row>(s, 'categories')]);
    const acc = new Map(accounts.map((a) => [a.id, a.label]));
    const cat = new Map(cats.map((c) => [c.id, c.name]));
    return {
      file: `Bank_${f}_to_${t}`, sheets: [{
        name: 'Bank',
        columns: [
          { header: 'Date', key: 'date', date: true }, { header: 'Account', key: 'account' }, { header: 'Narration', key: 'narration', width: 60 },
          { header: 'Credit', key: 'credit', money: true }, { header: 'Debit', key: 'debit', money: true }, { header: 'Balance', key: 'balance', money: true },
          { header: 'Status', key: 'status' }, { header: 'Client', key: 'client', width: 30 }, { header: 'Category', key: 'category', width: 24 },
        ],
        rows: txns.filter((x) => String(x.txn_date) >= f && String(x.txn_date) <= t).sort((a, b) => String(a.txn_date).localeCompare(String(b.txn_date)))
          .map((x) => ({ ...x, date: xDate(x.txn_date as string), account: acc.get(x.bank_account_id), credit: Number(x.amount) > 0 ? x.amount : null, debit: Number(x.amount) < 0 ? -Number(x.amount) : null, client: cName.get(x.client_id), category: cat.get(x.category_id) })),
      }],
    };
  }
  if (kind === 'cashflow') {
    const t = sp.get('to') || todayIST().slice(0, 7);
    let f = sp.get('from') || addMonths(t, -11);
    if (monthIndex(t) - monthIndex(f) > 35) f = addMonths(t, -35);
    const ledger = await loadLedger(s, firstOfMonth(f), lastDayOfMonth(t));
    const months: string[] = [];
    for (let m = f; monthIndex(m) <= monthIndex(t); m = addMonths(m, 1)) months.push(m);
    const cf = buildCashFlow(months, ledger.entries, ledger.bankOpening);
    const line = (label: string, get: (m: (typeof cf)[number]) => number | null) => ({ label, ...Object.fromEntries(cf.map((m) => [m.month, get(m)])) });
    return {
      file: `Cash_flow_${f}_to_${t}`, sheets: [{
        name: 'Cash flow',
        columns: [{ header: '', key: 'label', width: 42 }, ...months.map((m) => ({ header: m, key: m, money: true, width: 14 }))],
        rows: [
          line('Opening bank balance', (m) => m.bankOpening),
          ...(['fee_receipts', 'other_operating_receipts'] as CashFlowGroup[]).map((g) => line(GROUP_LABEL[g], (m) => m.byGroup[g])),
          line('Total operating receipts', (m) => m.operatingReceipts),
          ...(['staff_costs', 'operating_payments', 'taxes'] as CashFlowGroup[]).map((g) => line(GROUP_LABEL[g], (m) => -m.byGroup[g])),
          line('Total operating payments', (m) => m.operatingPayments),
          line('Operating cash surplus', (m) => m.operatingSurplus),
          ...(['capital', 'financing', 'owner', 'internal', 'unclassified'] as CashFlowGroup[]).map((g) => line(GROUP_LABEL[g], (m) => m.byGroup[g])),
          line('Net cash movement', (m) => m.netMovement),
          line('Closing bank balance', (m) => m.bankClosing),
        ],
      }],
    };
  }
  if (kind === 'backup') {
    const tables = ['firm_settings', 'invoice_series', 'clients', 'engagements', 'engagement_fee_changes', 'invoices', 'receipts', 'allocations',
      'bank_accounts', 'statement_imports', 'bank_transactions', 'payer_identities', 'categories', 'employees', 'vendors',
      'cash_expenses', 'recurring_expenses', 'tds_credits', 'profiles'];
    const out: SheetSpec[] = [];
    for (const t of tables) {
      const rows = await all<Row>(s, t);
      const keys = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
      out.push({ name: t, columns: keys.map((k) => ({ header: k, key: k })), rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v !== null && typeof v === 'object' ? JSON.stringify(v) : v]))) });
    }
    return { file: `Practice_Finance_backup_${todayIST()}`, sheets: out };
  }
  throw new Error('Unknown export');
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const s = await requireSession();
  if (ADMIN_ONLY.has(kind) && s.role !== 'admin') return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  try {
    const spec = await sheets(s, kind, req.nextUrl.searchParams);
    const buf = await buildWorkbook(spec.sheets);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${spec.file}.xlsx"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
