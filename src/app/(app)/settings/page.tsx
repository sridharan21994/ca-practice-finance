/* eslint-disable @next/next/no-img-element */
import { requireAdmin } from '@/lib/supabase/server';
import { Card, Field, LinkButton, PageHeader, Table, input, td, tdNum } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { saveSettings, setSeries, uploadSignature } from './actions';
import type { FirmSettings } from '@/lib/types';
import { fyOf, todayIST } from '@/lib/domain/dates';

export default async function SettingsPage() {
  const s = await requireAdmin();
  const [{ data }, { data: series }] = await Promise.all([
    s.db.from('firm_settings').select('*').single(),
    s.db.from('invoice_series').select('*').order('fy', { ascending: false }),
  ]);
  const f = data as FirmSettings;
  const sig = f.signature_path ? (await s.db.storage.from('branding').createSignedUrl(f.signature_path, 600)).data?.signedUrl : null;
  const T = ({ name, label, v, cls = '' }: { name: keyof FirmSettings; label: string; v?: string | number | null; cls?: string }) => (
    <Field label={label} className={cls}><input name={name} defaultValue={v ?? (f[name] as string | number | null) ?? ''} className={`${input} w-full`} /></Field>
  );
  return (
    <>
      <PageHeader title="Settings" subtitle="These details print on every invoice. Changes apply to invoices shown or downloaded from now on."
        actions={<LinkButton href="/api/export/backup">Download full backup (Excel)</LinkButton>} />
      <ActionForm action={saveSettings}>
        <Card title="Firm">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <T name="firm_name" label="Firm name" cls="md:col-span-2" />
            <T name="phone" label="Phone" />
            <T name="address" label="Address" cls="md:col-span-2" />
            <T name="email" label="Email" />
            <T name="state_code" label="State code" />
            <T name="state_name" label="State" />
            <T name="pan" label="PAN" />
          </div>
        </Card>
        <Card title="GST">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="gst_registered" defaultChecked={f.gst_registered} /> GST registered</label>
            <T name="gstin" label="GSTIN" />
            <T name="gst_rate" label="GST rate (%)" />
            <T name="default_sac" label="Default SAC" />
          </div>
          <p className="mt-2 text-xs text-slate-500">The GST option is still chosen each time invoices are generated; this sets the default and the rate.</p>
        </Card>
        <Card title="Invoice numbering and layout">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <T name="invoice_prefix" label="Prefix" />
            <Field label="Digits">
              <select name="invoice_number_pad" defaultValue={f.invoice_number_pad} className={`${input} w-full`}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} ({'1'.padStart(n, '0')})</option>)}
              </select>
            </Field>
            <T name="signatory_label" label="Signatory caption" />
            <div className="self-end pb-2 text-sm text-slate-600">Example: {f.invoice_prefix}/{fyOf(todayIST()).slice(2, 4)}-{fyOf(todayIST()).slice(5)}/{'176'.padStart(f.invoice_number_pad, '0')}</div>
            <T name="invoice_footer" label="Footer note (optional)" cls="md:col-span-4" />
          </div>
        </Card>
        <Card title="Bank details printed on invoices">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <T name="bank_name" label="Bank" />
            <T name="bank_account_no" label="Account no." />
            <T name="bank_ifsc" label="IFSC" />
            <T name="bank_account_holder" label="Account holder" />
          </div>
        </Card>
        <Submit>Save settings</Submit>
      </ActionForm>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card title="Authorised signature">
          {sig && <img src={sig} alt="Current signature" className="mb-3 max-h-16 rounded border border-slate-200 bg-white p-1" />}
          <ActionForm action={uploadSignature}>
            <input type="file" name="signature" accept="image/png,image/jpeg" className="text-sm" />
            <div className="mt-2"><Submit>Upload signature</Submit></div>
          </ActionForm>
        </Card>
        <Card title="Invoice series by financial year">
          <Table head={['FY', 'Last number used']} empty="No invoices issued yet">
            {(series ?? []).map((r) => <tr key={r.fy}><td className={td}>{r.fy}</td><td className={tdNum}>{r.last_number}</td></tr>)}
          </Table>
          <ActionForm action={setSeries} className="mt-3">
            <p className="mb-2 text-xs text-slate-500">To continue an existing series (e.g. the last paper invoice was 175), set the last number used. Numbers can only move forward.</p>
            <div className="flex items-end gap-2">
              <Field label="FY"><input name="fy" defaultValue={fyOf(todayIST())} className={`${input} w-28`} /></Field>
              <Field label="Last number used"><input name="last_number" inputMode="numeric" className={`${input} w-32`} /></Field>
              <Submit variant="secondary">Set</Submit>
            </div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
