/* eslint-disable @next/next/no-img-element */
import type { InvoiceView } from '@/lib/server/invoice-data';
import { amountInWords, formatINR } from '@/lib/domain/money';
import { formatDate, periodLabel } from '@/lib/domain/dates';
import { invoiceTitle } from '@/lib/domain/billing';

const cell = 'border border-slate-500 px-2 py-1 align-top';

/** On-screen / print version of the invoice, laid out like the CA's sample (BVN/25-26/175). */
export function InvoiceSheet({ v }: { v: InvoiceView }) {
  const { invoice: i, client: c, firm: f } = v;
  const tax = i.cgst + i.sgst + i.igst;
  const rupee = (n: number) => formatINR(n).replace('₹', '₹ ');
  const period = i.period_start ? periodLabel(i.period_start.slice(0, 7), i.period_months ?? 1) : null;
  const pos = c.state_code ? `${c.state_code}-${c.state_name ?? ''}` : `${f.state_code}-${f.state_name}`;
  return (
    <div className="mx-auto w-full max-w-[794px] bg-white p-6 text-[12px] leading-snug text-black">
      <h2 className="mb-1 text-center text-sm font-bold">
        {i.status === 'draft' ? `${invoiceTitle(i.gst_mode)} — DRAFT` : i.status === 'cancelled' ? `${invoiceTitle(i.gst_mode)} — CANCELLED` : invoiceTitle(i.gst_mode)}
      </h2>
      <table className="w-full border-collapse">
        <tbody>
          <tr>
            <td className={cell} rowSpan={3} style={{ width: '50%' }}>
              <div className="text-base font-bold">{f.firm_name}</div>
              <div>{f.address}</div>
              {f.phone && <div>Phone no.: {f.phone}</div>}
              {f.email && <div>Email: {f.email}</div>}
              {f.gstin && <div>GSTIN: {f.gstin}</div>}
              <div>State: {f.state_code}-{f.state_name}</div>
            </td>
            <td className={cell}>Invoice No.<div className="font-bold">{i.invoice_no ?? 'Draft'}</div></td>
            <td className={cell}>Date<div className="font-bold">{formatDate(i.invoice_date)}</div></td>
          </tr>
          <tr><td className={cell} colSpan={2}>Place of supply<div className="font-bold">{pos}</div></td></tr>
          <tr><td className={cell} colSpan={2}>&nbsp;</td></tr>
          <tr>
            <td className={cell} colSpan={3}>
              Bill To
              <div className="font-bold">{c.name}</div>
              {c.address && <div>{c.address}</div>}
              {c.phone && <div>Contact No. : {c.phone}</div>}
              {c.gstin && <div>GSTIN : {c.gstin}</div>}
              {c.state_name && <div>State: {c.state_code ? `${c.state_code}-` : ''}{c.state_name}</div>}
            </td>
          </tr>
        </tbody>
      </table>
      <table className="w-full border-collapse">
        <thead>
          <tr className="font-bold">
            <td className={cell}>#</td><td className={cell}>Item name</td><td className={cell}>HSN/ SAC</td>
            <td className={`${cell} text-right`}>Quantity</td><td className={`${cell} text-right`}>Price/ Unit</td><td className={`${cell} text-right`}>Amount</td>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className={cell}>1</td>
            <td className={cell}><b>{i.description}</b>{period && !i.description.includes(period) && <div>{period}</div>}</td>
            <td className={cell}>{i.sac ?? ''}</td>
            <td className={`${cell} text-right`}>1</td>
            <td className={`${cell} text-right`}>{rupee(i.taxable_value)}</td>
            <td className={`${cell} text-right`}>{rupee(i.taxable_value)}</td>
          </tr>
          <tr className="font-bold">
            <td className={cell}></td><td className={cell}>Total</td><td className={cell}></td>
            <td className={`${cell} text-right`}>1</td><td className={cell}></td><td className={`${cell} text-right`}>{rupee(i.taxable_value)}</td>
          </tr>
        </tbody>
      </table>
      <table className="w-full border-collapse">
        <tbody>
          <tr>
            <td className={cell} style={{ width: '50%' }} rowSpan={2}>Invoice Amount in Words<div className="font-bold">{amountInWords(i.total)}</div></td>
            <td className={cell} colSpan={2}>
              <div className="font-bold">Amounts</div>
              <Row l="Sub Total" r={rupee(i.taxable_value)} />
              {i.cgst > 0 && <Row l={`CGST @ ${i.gst_rate / 2}%`} r={rupee(i.cgst)} />}
              {i.sgst > 0 && <Row l={`SGST @ ${i.gst_rate / 2}%`} r={rupee(i.sgst)} />}
              {i.igst > 0 && <Row l={`IGST @ ${i.gst_rate}%`} r={rupee(i.igst)} />}
              <Row l="Total" r={rupee(i.total)} bold />
              {tax > 0 && i.gst_mode === 'inclusive' && <div className="text-[10px] text-slate-600">Fee is inclusive of GST</div>}
              <Row l="Received" r={rupee(i.status === 'issued' ? v.received : 0)} />
              <Row l="Balance" r={rupee(i.status === 'issued' ? Number(v.balance?.balance ?? i.total) : i.total)} />
            </td>
          </tr>
          <tr><td className={cell} colSpan={2}></td></tr>
          <tr>
            <td className={cell}>
              <div className="font-bold">Bank Details</div>
              {f.bank_name && <div>Name : {f.bank_name}</div>}
              {f.bank_account_no && <div>Account No. : {f.bank_account_no}</div>}
              {f.bank_ifsc && <div>IFSC code : {f.bank_ifsc}</div>}
              {f.bank_account_holder && <div>Account holder&apos;s name : {f.bank_account_holder}</div>}
            </td>
            <td className={`${cell} text-center`} colSpan={2}>
              For : {f.firm_name}
              <div className="flex h-16 items-center justify-center">
                {v.signatureUrl && <img src={v.signatureUrl} alt="Signature" className="max-h-14" />}
              </div>
              <div className="font-bold">{f.signatory_label}</div>
            </td>
          </tr>
        </tbody>
      </table>
      {f.invoice_footer && <p className="mt-2 text-[10px]">{f.invoice_footer}</p>}
    </div>
  );
}

function Row({ l, r, bold }: { l: string; r: string; bold?: boolean }) {
  return <div className={`flex justify-between ${bold ? 'font-bold' : ''}`}><span>{l}</span><span>{r}</span></div>;
}
