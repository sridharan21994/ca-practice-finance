import { ActionForm, Submit } from '@/components/ActionForm';
import { Field, input } from '@/components/ui';
import { createOneOff } from '@/app/(app)/billing/actions';
import { GST_MODE_LABEL, type GstMode } from '@/lib/domain/billing';
import { todayIST } from '@/lib/domain/dates';

export function OneOffInvoiceForm({ clientId, defaultMode }: { clientId: number; defaultMode: GstMode }) {
  return (
    <ActionForm action={createOneOff.bind(null, clientId)} resetOnSuccess>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <Field label="Service" className="col-span-2"><input name="description" required placeholder="e.g. ITR filing AY 2026-27" className={`${input} w-full`} /></Field>
        <Field label="Amount (₹)"><input name="amount" required inputMode="decimal" className={`${input} w-full`} /></Field>
        <Field label="GST">
          <select name="gst_mode" defaultValue={defaultMode} className={`${input} w-full`}>
            {(Object.keys(GST_MODE_LABEL) as GstMode[]).map((m) => <option key={m} value={m}>{GST_MODE_LABEL[m]}</option>)}
          </select>
        </Field>
        <Field label="Date"><input type="date" name="invoice_date" required defaultValue={todayIST()} className={`${input} w-full`} /></Field>
        <Field label="SAC"><input name="sac" placeholder="default" className={`${input} w-full`} /></Field>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="issue_now" /> Issue now (assigns the next number)</label>
        <Submit>Create invoice</Submit>
      </div>
    </ActionForm>
  );
}
