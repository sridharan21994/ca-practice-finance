import { requireSession } from '@/lib/supabase/server';
import { Badge, Card, Field, PageHeader, Table, input, td } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { saveBankAccount } from '../actions';
import type { BankAccount } from '@/lib/types';

function Fields({ a }: { a?: BankAccount }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <Field label="Bank"><input name="bank_name" required defaultValue={a?.bank_name ?? ''} placeholder="ICICI Bank" className={`${input} w-full`} /></Field>
      <Field label="Label (unique)"><input name="label" required defaultValue={a?.label ?? ''} placeholder="ICICI current" className={`${input} w-full`} /></Field>
      <Field label="Last 4 digits"><input name="account_last4" defaultValue={a?.account_last4 ?? ''} maxLength={4} className={`${input} w-full`} /></Field>
      <Field label="IFSC"><input name="ifsc" defaultValue={a?.ifsc ?? ''} className={`${input} w-full uppercase`} /></Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="is_fee_account" defaultChecked={a?.is_fee_account ?? true} /> Receives fees</label>
    </div>
  );
}

export default async function AccountsPage() {
  const s = await requireSession();
  const { data } = await s.db.from('bank_accounts').select('*').order('label');
  const admin = s.role === 'admin';
  return (
    <>
      <PageHeader title="Bank accounts" subtitle="Only the last 4 digits are stored; full account numbers stay off the system." />
      <Card>
        <Table head={['Label', 'Bank', 'A/c', 'IFSC', 'Fees', 'Status', '']} empty="No accounts yet">
          {((data ?? []) as BankAccount[]).map((a) => (
            <tr key={a.id}>
              <td className={td}>{a.label}</td><td className={td}>{a.bank_name}</td><td className={td}>{a.account_last4 ? `••••${a.account_last4}` : ''}</td>
              <td className={td}>{a.ifsc}</td><td className={td}>{a.is_fee_account ? 'Yes' : 'No'}</td>
              <td className={td}>{a.active ? <Badge tone="green">Active</Badge> : <Badge>Closed</Badge>}</td>
              <td className={td}>
                {admin && (
                  <details>
                    <summary className="cursor-pointer text-brand">Edit</summary>
                    <ActionForm action={saveBankAccount.bind(null, a.id)} className="mt-2 w-[48rem] rounded border border-slate-200 bg-slate-50 p-3">
                      <Fields a={a} />
                      <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={a.active} /> Active</label>
                      <div className="mt-2"><Submit>Save</Submit></div>
                    </ActionForm>
                  </details>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
      {admin && (
        <Card title="Add a bank account">
          <ActionForm action={saveBankAccount.bind(null, null)} resetOnSuccess>
            <Fields />
            <div className="mt-3"><Submit>Add account</Submit></div>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
