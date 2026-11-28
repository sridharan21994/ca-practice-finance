import { requireSession } from '@/lib/supabase/server';
import { Card, LinkButton, Notice, PageHeader, Table, td } from '@/components/ui';
import { ImportStatement } from './ImportStatement';
import { formatDate } from '@/lib/domain/dates';
import { ActionForm, Submit } from '@/components/ActionForm';
import { deleteImport } from '../actions';

export default async function ImportPage() {
  const s = await requireSession();
  const [{ data: accounts }, { data: imports }] = await Promise.all([
    s.db.from('bank_accounts').select('id, label, bank_name').eq('active', true).order('label'),
    s.db.from('statement_imports').select('*, bank_accounts(label)').order('created_at', { ascending: false }).limit(30),
  ]);
  return (
    <>
      <PageHeader actions={<LinkButton href="/api/export/bank">All transactions this FY (Excel)</LinkButton>} title="Import bank statement" subtitle="Rows already imported from an overlapping statement are skipped automatically. Saved mappings are applied as soon as the import finishes." />
      {!accounts?.length ? (
        <Notice tone="amber">Add a bank account first. <LinkButton href="/bank/accounts">Bank accounts</LinkButton></Notice>
      ) : (
        <Card><ImportStatement accounts={accounts} /></Card>
      )}
      <Card title="Recent imports">
        <Table head={['When', 'Account', 'File', 'Period', 'Rows', 'New', 'Balance check', '']} empty="No imports yet">
          {(imports ?? []).map((i) => (
            <tr key={i.id}>
              <td className={td}>{formatDate(String(i.created_at).slice(0, 10))}</td>
              <td className={td}>{(i.bank_accounts as { label: string } | null)?.label}</td>
              <td className={td}>{i.file_path ? <a className="text-brand hover:underline" href={`/api/statements/${i.id}`}>{i.file_name}</a> : i.file_name}</td>
              <td className={td}>{formatDate(i.period_from)} – {formatDate(i.period_to)}</td>
              <td className={td}>{i.row_count}</td><td className={td}>{i.new_rows}</td>
              <td className={td}>{i.balance_verified ? '✓ reconciles' : 'not verified'}</td>
              <td className={td}>
                {s.role === 'admin' && (
                  <details>
                    <summary className="cursor-pointer text-red-700">Undo import</summary>
                    <ActionForm action={deleteImport.bind(null, i.id)} className="mt-2 w-72 rounded border border-red-200 bg-red-50 p-2 text-sm">
                      <p className="mb-2">Removes this import and all its rows. Use it when a statement went into the wrong account or was the wrong file.</p>
                      <label className="mb-2 flex items-center gap-2"><input type="checkbox" name="force" /> Also undo rows already reconciled</label>
                      <Submit variant="danger" confirm="Remove this import and its rows?">Remove import</Submit>
                    </ActionForm>
                  </details>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
