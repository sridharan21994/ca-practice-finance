import { revalidatePath } from 'next/cache';
import { requireAdmin, must } from '@/lib/supabase/server';
import { Badge, Card, PageHeader, Table, input, td } from '@/components/ui';
import { formatDate } from '@/lib/domain/dates';

async function setRole(fd: FormData) {
  'use server';
  const s = await requireAdmin();
  const id = String(fd.get('id'));
  const role = String(fd.get('role'));
  if (!['admin', 'staff', 'pending'].includes(role)) return;
  if (id === s.userId && role !== 'admin') return; // the admin can't lock themselves out
  must(await s.db.from('profiles').update({ role }).eq('id', id));
  revalidatePath('/users');
}

export default async function UsersPage() {
  const s = await requireAdmin();
  const { data } = await s.db.from('profiles').select('*').order('created_at');
  return (
    <>
      <PageHeader title="Users" subtitle="New sign-ups wait as pending until you approve them. Staff can record collections and reconcile the bank; only admins change fees, issue invoices, see salaries or edit settings." />
      <Card>
        <Table head={['Name', 'Joined', 'Role', '']}>
          {(data ?? []).map((p) => (
            <tr key={p.id}>
              <td className={td}>{p.full_name}{p.id === s.userId && <span className="ml-2"><Badge>you</Badge></span>}</td>
              <td className={td}>{formatDate(String(p.created_at).slice(0, 10))}</td>
              <td className={td}>{p.role === 'pending' ? <Badge tone="amber">pending</Badge> : <Badge tone={p.role === 'admin' ? 'blue' : 'green'}>{p.role}</Badge>}</td>
              <td className={td}>
                {p.id !== s.userId && (
                  <form action={setRole} className="flex gap-2">
                    <input type="hidden" name="id" value={p.id} />
                    <select name="role" defaultValue={p.role} className={input}>
                      <option value="pending">Pending (no access)</option><option value="staff">Staff</option><option value="admin">Admin</option>
                    </select>
                    <button className="rounded-md bg-brand px-3 py-1.5 text-sm text-white">Save</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
