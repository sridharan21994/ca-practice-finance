import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { renderInvoicePdf } from '@/lib/server/invoice-pdf';
import type { InvoiceView } from '@/lib/server/invoice-data';

const view = (over: Partial<InvoiceView['invoice']> = {}): InvoiceView => ({
  invoice: {
    id: 1, client_id: 1, engagement_id: 1, status: 'issued', is_opening: false, invoice_no: 'INV/26-27/176', fy: '2026-27',
    invoice_date: '2026-11-28', period_start: '2026-10-01', period_months: 3, description: 'Accounting and compliance for Oct 2026 – Dec 2026',
    sac: '998222', amount: 6000, gst_mode: 'exclusive', gst_rate: 18, taxable_value: 6000, cgst: 540, sgst: 540, igst: 0, total: 7080,
    place_of_supply: '37', cancel_reason: null, ...over,
  },
  client: {
    id: 1, code: 'CL-0001', name: 'Sample Traders', address: '1 Main Road, Kadapa', phone: '9999999999', email: null, gstin: '37AAAAA0000A1Z5',
    pan: null, tan: null, state_code: '37', state_name: 'Andhra Pradesh', tds_applicable: false, status: 'active', opening_outstanding: 0,
    opening_advance: 0, opening_as_of: null, opening_locked: false, notes: null, assigned_to: null,
  },
  firm: {
    firm_name: 'Sample & Co, Chartered Accountants', address: '10 Sample Street, Kadapa', phone: '0000000000', email: 'office@example.com',
    state_code: '37', state_name: 'Andhra Pradesh', gstin: '37BBBBB0000B1Z5', pan: null, gst_registered: true, gst_rate: 18,
    invoice_prefix: 'INV', invoice_number_pad: 3, default_sac: '998222', bank_name: 'Sample Bank', bank_account_no: '000011112222',
    bank_ifsc: 'SMPL0000001', bank_account_holder: 'Sample Holder', signature_path: null, signatory_label: 'Authorized Signatory', invoice_footer: null,
  },
  balance: null, received: 1000, signature: null, signatureUrl: null,
});

describe('invoice PDF', () => {
  it('renders an A4 PDF with GST lines', async () => {
    const buf = await renderInvoicePdf(view());
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
    fs.writeFileSync('/tmp/invoice-gst.pdf', buf);
  }, 30000);
  it('renders a non-GST invoice', async () => {
    const buf = await renderInvoicePdf(view({ gst_mode: 'none', gst_rate: 0, cgst: 0, sgst: 0, total: 6000 }));
    fs.writeFileSync('/tmp/invoice-plain.pdf', buf);
    expect(buf.length).toBeGreaterThan(5000);
  }, 30000);
});
