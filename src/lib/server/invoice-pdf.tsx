import 'server-only';
import path from 'node:path';
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import type { InvoiceView } from './invoice-data';
import { amountInWords, formatINR } from '@/lib/domain/money';
import { formatDate, periodLabel } from '@/lib/domain/dates';
import { invoiceTitle } from '@/lib/domain/billing';

const fontDir = path.join(process.cwd(), 'public', 'fonts');
Font.register({
  family: 'Noto',
  fonts: [
    { src: path.join(fontDir, 'noto-sans-latin-400-normal.woff') },
    { src: path.join(fontDir, 'noto-sans-latin-700-normal.woff'), fontWeight: 700 },
  ],
});
// The rupee sign lives in the latin-ext subset.
Font.register({
  family: 'NotoExt',
  fonts: [
    { src: path.join(fontDir, 'noto-sans-latin-ext-400-normal.woff') },
    { src: path.join(fontDir, 'noto-sans-latin-ext-700-normal.woff'), fontWeight: 700 },
  ],
});
Font.registerHyphenationCallback((w) => [w]);

const b = '0.75pt solid #777';
const st = StyleSheet.create({
  page: { fontFamily: 'Noto', fontSize: 8.5, padding: 28, color: '#111' },
  title: { textAlign: 'center', fontWeight: 700, fontSize: 11, marginBottom: 4 },
  row: { flexDirection: 'row' },
  box: { border: b, padding: 4 },
  bold: { fontWeight: 700 },
  firm: { fontWeight: 700, fontSize: 12 },
  right: { textAlign: 'right' },
  line: { flexDirection: 'row', justifyContent: 'space-between' },
});

function Rs({ n, bold }: { n: number; bold?: boolean }) {
  return (
    <Text style={bold ? st.bold : undefined}>
      <Text style={{ fontFamily: 'NotoExt', fontWeight: bold ? 700 : 400 }}>₹</Text> {formatINR(n, { symbol: false })}
    </Text>
  );
}

function InvoiceDoc({ v }: { v: InvoiceView }) {
  const { invoice: i, client: c, firm: f } = v;
  const period = i.period_start ? periodLabel(i.period_start.slice(0, 7), i.period_months ?? 1) : null;
  const status = i.status === 'draft' ? ' — DRAFT' : i.status === 'cancelled' ? ' — CANCELLED' : '';
  const balance = i.status === 'issued' ? Number(v.balance?.balance ?? i.total) : i.total;
  const cols = [0.05, 0.4, 0.13, 0.1, 0.16, 0.16];
  const cellW = (k: number) => ({ width: `${cols[k] * 100}%`, borderRight: k < 5 ? b : undefined, padding: 4 });
  return (
    <Document title={i.invoice_no ?? 'Draft invoice'} author={f.firm_name}>
      <Page size="A4" style={st.page}>
        <Text style={st.title}>{invoiceTitle(i.gst_mode)}{status}</Text>
        <View style={[st.row, { border: b }]}>
          <View style={{ width: '50%', padding: 4, borderRight: b }}>
            <Text style={st.firm}>{f.firm_name}</Text>
            <Text>{f.address}</Text>
            {f.phone ? <Text>Phone no.: {f.phone}</Text> : null}
            {f.email ? <Text>Email: {f.email}</Text> : null}
            {f.gstin ? <Text>GSTIN: {f.gstin}</Text> : null}
            <Text>State: {f.state_code}-{f.state_name}</Text>
          </View>
          <View style={{ width: '50%' }}>
            <View style={[st.row, { borderBottom: b }]}>
              <View style={{ width: '50%', padding: 4, borderRight: b }}><Text>Invoice No.</Text><Text style={st.bold}>{i.invoice_no ?? 'Draft'}</Text></View>
              <View style={{ width: '50%', padding: 4 }}><Text>Date</Text><Text style={st.bold}>{formatDate(i.invoice_date)}</Text></View>
            </View>
            <View style={{ padding: 4 }}>
              <Text>Place of supply</Text>
              <Text style={st.bold}>{c.state_code ? `${c.state_code}-${c.state_name ?? ''}` : `${f.state_code}-${f.state_name}`}</Text>
            </View>
          </View>
        </View>
        <View style={[st.box, { borderTop: 0 }]}>
          <Text>Bill To</Text>
          <Text style={st.bold}>{c.name}</Text>
          {c.address ? <Text>{c.address}</Text> : null}
          {c.phone ? <Text>Contact No. : {c.phone}</Text> : null}
          {c.gstin ? <Text>GSTIN : {c.gstin}</Text> : null}
          {c.state_name ? <Text>State: {c.state_code ? `${c.state_code}-` : ''}{c.state_name}</Text> : null}
        </View>
        <View style={[st.row, st.bold, { borderLeft: b, borderRight: b, borderBottom: b }]}>
          {['#', 'Item name', 'HSN/ SAC', 'Quantity', 'Price/ Unit', 'Amount'].map((h, k) => (
            <Text key={h} style={[cellW(k), k >= 3 ? st.right : {}]}>{h}</Text>
          ))}
        </View>
        <View style={[st.row, { borderLeft: b, borderRight: b, borderBottom: b }]}>
          <Text style={cellW(0)}>1</Text>
          <View style={cellW(1)}>
            <Text style={st.bold}>{i.description}</Text>
            {period && !i.description.includes(period) ? <Text>{period}</Text> : null}
          </View>
          <Text style={cellW(2)}>{i.sac ?? ''}</Text>
          <Text style={[cellW(3), st.right]}>1</Text>
          <View style={[cellW(4), { alignItems: 'flex-end' }]}><Rs n={i.taxable_value} /></View>
          <View style={[cellW(5), { alignItems: 'flex-end' }]}><Rs n={i.taxable_value} /></View>
        </View>
        <View style={[st.row, { borderLeft: b, borderRight: b, borderBottom: b }]}>
          <Text style={cellW(0)} /><Text style={[cellW(1), st.bold]}>Total</Text><Text style={cellW(2)} />
          <Text style={[cellW(3), st.right, st.bold]}>1</Text><Text style={cellW(4)} />
          <View style={[cellW(5), { alignItems: 'flex-end' }]}><Rs n={i.taxable_value} bold /></View>
        </View>
        <View style={[st.row, { borderLeft: b, borderRight: b, borderBottom: b }]}>
          <View style={{ width: '50%', padding: 4, borderRight: b }}>
            <Text>Invoice Amount in Words</Text>
            <Text style={st.bold}>{amountInWords(i.total)}</Text>
          </View>
          <View style={{ width: '50%', padding: 4 }}>
            <Text style={st.bold}>Amounts</Text>
            <View style={st.line}><Text>Sub Total</Text><Rs n={i.taxable_value} /></View>
            {i.cgst > 0 ? <View style={st.line}><Text>CGST @ {i.gst_rate / 2}%</Text><Rs n={i.cgst} /></View> : null}
            {i.sgst > 0 ? <View style={st.line}><Text>SGST @ {i.gst_rate / 2}%</Text><Rs n={i.sgst} /></View> : null}
            {i.igst > 0 ? <View style={st.line}><Text>IGST @ {i.gst_rate}%</Text><Rs n={i.igst} /></View> : null}
            <View style={st.line}><Text style={st.bold}>Total</Text><Rs n={i.total} bold /></View>
            <View style={st.line}><Text>Received</Text><Rs n={i.status === 'issued' ? v.received : 0} /></View>
            <View style={st.line}><Text>Balance</Text><Rs n={balance} /></View>
          </View>
        </View>
        <View style={[st.row, { borderLeft: b, borderRight: b, borderBottom: b }]}>
          <View style={{ width: '50%', padding: 4, borderRight: b }}>
            <Text style={st.bold}>Bank Details</Text>
            {f.bank_name ? <Text>Name : {f.bank_name}</Text> : null}
            {f.bank_account_no ? <Text>Account No. : {f.bank_account_no}</Text> : null}
            {f.bank_ifsc ? <Text>IFSC code : {f.bank_ifsc}</Text> : null}
            {f.bank_account_holder ? <Text>Account holder&apos;s name : {f.bank_account_holder}</Text> : null}
          </View>
          <View style={{ width: '50%', padding: 4, alignItems: 'center' }}>
            <Text>For : {f.firm_name}</Text>
            <View style={{ height: 50, justifyContent: 'center' }}>
              {/* eslint-disable-next-line jsx-a11y/alt-text */}
              {v.signature ? <Image src={Buffer.from(v.signature)} style={{ maxHeight: 44, maxWidth: 160 }} /> : null}
            </View>
            <Text style={st.bold}>{f.signatory_label}</Text>
          </View>
        </View>
        {f.invoice_footer ? <Text style={{ marginTop: 6, fontSize: 7.5 }}>{f.invoice_footer}</Text> : null}
      </Page>
    </Document>
  );
}

export async function renderInvoicePdf(v: InvoiceView): Promise<Buffer> {
  return renderToBuffer(<InvoiceDoc v={v} />);
}
