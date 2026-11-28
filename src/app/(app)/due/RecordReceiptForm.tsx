import { ActionForm, Submit } from '@/components/ActionForm';
import { Field, input } from '@/components/ui';
import { recordReceipt } from './actions';
import { todayIST } from '@/lib/domain/dates';

/** Cash, cheque or TDS against a client, optionally against one invoice first. */
export function RecordReceiptForm({ clientId, invoiceId, balance, tdsApplicable, compact }: {
  clientId: number; invoiceId?: number; balance?: number; tdsApplicable?: boolean; compact?: boolean;
}) {
  return (
    <ActionForm action={recordReceipt} resetOnSuccess>
      <input type="hidden" name="client_id" value={clientId} />
      {invoiceId && <input type="hidden" name="invoice_id" value={invoiceId} />}
      <div className={`grid gap-2 ${compact ? 'grid-cols-2 md:grid-cols-5' : 'grid-cols-2'}`}>
        <Field label="Type">
          <select name="method" defaultValue="cash" className={`${input} w-full`}>
            <option value="cash">Cash</option>
            <option value="cheque">Cheque</option>
            <option value="tds">TDS deducted{tdsApplicable === false ? ' (client not marked TDS)' : ''}</option>
          </select>
        </Field>
        <Field label="Amount (₹)"><input name="amount" required inputMode="decimal" defaultValue={balance ?? ''} className={`${input} w-full`} /></Field>
        <Field label="Date"><input name="date" type="date" required defaultValue={todayIST()} className={`${input} w-full`} /></Field>
        <Field label="Receipt no. / TDS evidence"><input name="reference" className={`${input} w-full`} /></Field>
        <Field label="Note"><input name="note" className={`${input} w-full`} /></Field>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {invoiceId ? 'Settles this invoice first; any extra goes to older dues, then stays as advance.' : 'Settles the oldest dues first; any extra stays as advance.'}
      </p>
      <div className="mt-2"><Submit>Record</Submit></div>
    </ActionForm>
  );
}
