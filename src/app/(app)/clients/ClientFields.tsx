import { Field, input } from '@/components/ui';
import type { Client, Engagement } from '@/lib/types';
import { FREQUENCY_LABEL, type Frequency } from '@/lib/domain/billing';
import { todayIST } from '@/lib/domain/dates';

export function ClientFields({ c }: { c?: Partial<Client> }) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Client name *" className="md:col-span-2"><input name="name" required defaultValue={c?.name} className={`${input} w-full`} /></Field>
      <Field label="Phone"><input name="phone" defaultValue={c?.phone ?? ''} className={`${input} w-full`} /></Field>
      <Field label="Address" className="md:col-span-2"><input name="address" defaultValue={c?.address ?? ''} className={`${input} w-full`} /></Field>
      <Field label="Email"><input name="email" type="email" defaultValue={c?.email ?? ''} className={`${input} w-full`} /></Field>
      <Field label="GSTIN"><input name="gstin" defaultValue={c?.gstin ?? ''} className={`${input} w-full uppercase`} /></Field>
      <Field label="PAN"><input name="pan" defaultValue={c?.pan ?? ''} className={`${input} w-full uppercase`} /></Field>
      <Field label="TAN (for 26AS matching)"><input name="tan" defaultValue={c?.tan ?? ''} className={`${input} w-full uppercase`} /></Field>
      <Field label="State code (place of supply)"><input name="state_code" defaultValue={c?.state_code ?? ''} placeholder="37" className={`${input} w-full`} /></Field>
      <Field label="State"><input name="state_name" defaultValue={c?.state_name ?? ''} placeholder="Andhra Pradesh" className={`${input} w-full`} /></Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" name="tds_applicable" defaultChecked={c?.tds_applicable ?? false} /> TDS applicable
      </label>
      <Field label="Notes" className="md:col-span-3"><input name="notes" defaultValue={c?.notes ?? ''} className={`${input} w-full`} /></Field>
    </div>
  );
}

export function EngagementFields({ e }: { e?: Partial<Engagement> }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
      <Field label="Service" className="col-span-2"><input name="service" defaultValue={e?.service ?? 'Accounting and compliance'} className={`${input} w-full`} /></Field>
      <Field label="Billing">
        <select name="frequency" defaultValue={e?.frequency ?? 'quarterly'} className={`${input} w-full`}>
          {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((f) => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}
        </select>
      </Field>
      <Field label="Fee per cycle (₹)"><input name="fee_per_cycle" inputMode="decimal" defaultValue={e?.fee_per_cycle ?? ''} className={`${input} w-full`} /></Field>
      <Field label="First billing month"><input name="start_month" type="month" defaultValue={e?.start_month?.slice(0, 7) ?? todayIST().slice(0, 7)} className={`${input} w-full`} /></Field>
      <Field label="Last month (optional)"><input name="end_month" type="month" defaultValue={e?.end_month?.slice(0, 7) ?? ''} className={`${input} w-full`} /></Field>
      <Field label="SAC (optional)"><input name="sac" defaultValue={e?.sac ?? ''} className={`${input} w-full`} /></Field>
    </div>
  );
}
