import { requireSession } from '@/lib/supabase/server';
import { Card, LinkButton, Notice, PageHeader, Table, td } from '@/components/ui';
import { ImportStatement } from './ImportStatement';
import { formatDate } from '@/lib/domain/dates';

export default async function ImportPage() {
  const s = await requireSession();
  const [{ data: accounts }, { data: imports }] = await Promise.all([
    s.db.from('bank_accounts').select('id, label, bank_name').eq('active', true).order('label'),
    s.db.from('statement_imports').select('*, bank_accounts(label)').order('created_at', { ascending: false }).limit(15),
  ]);
  return (
    <>
      <PageHeader title="Import bank statement" subtitle="Rows already imported from an overlapping statement are skipped automatically. Saved mappings are applied as soon as the import finishes." />
      {!accounts?.length ? (
        <Notice tone="amber">Add a bank account first. <LinkButton href="/bank/accounts">Bank accounts</LinkButton></Notice>
      ) : (
        <Card><ImportStatement accounts={accounts} /></Card>
      )}
      <Card title="Recent imports">
        <Table head={['When', 'Account', 'File', 'Period', 'Rows', 'New', 'Balance check']} empty="No imports yet">
          {(imports ?? []).map((i) => (
            <tr key={i.id}>
              <td className={td}>{formatDate(String(i.created_at).slice(0, 10))}</td>
              <td className={td}>{(i.bank_accounts as { label: string } | null)?.label}</td>
              <td className={td}>{i.file_name}</td>
              <td className={td}>{formatDate(i.period_from)} – {formatDate(i.period_to)}</td>
              <td className={td}>{i.row_count}</td><td className={td}>{i.new_rows}</td>
              <td className={td}>{i.balance_verified ? '✓ reconciles' : 'not verified'}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
