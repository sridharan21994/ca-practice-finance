'use server';
import { redirect } from 'next/navigation';
import { requireAdmin, requireSession, must } from '@/lib/supabase/server';
import { run, str, optStr, num, bool, optNum, type ActionResult } from '@/lib/actions';
import type { Frequency } from '@/lib/domain/billing';
import { recordFeeChange } from '@/lib/server/fees';

const FREQS: Frequency[] = ['monthly', 'quarterly', 'yearly', 'one_time'];

function clientFields(fd: FormData) {
  const gstin = optStr(fd, 'gstin')?.toUpperCase() ?? null;
  if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gstin)) throw new Error('GSTIN format looks wrong');
  const tan = optStr(fd, 'tan')?.toUpperCase() ?? null;
  if (tan && !/^[A-Z]{4}\d{5}[A-Z]$/.test(tan)) throw new Error('TAN format looks wrong (e.g. HYDC12345E)');
  const name = str(fd, 'name');
  if (!name) throw new Error('Client name is required');
  return {
    name, address: optStr(fd, 'address'), phone: optStr(fd, 'phone'), email: optStr(fd, 'email'), gstin,
    pan: optStr(fd, 'pan')?.toUpperCase() ?? null, tan,
    state_code: optStr(fd, 'state_code') ?? (gstin ? gstin.slice(0, 2) : null),
    state_name: optStr(fd, 'state_name'), tds_applicable: bool(fd, 'tds_applicable'),
    notes: optStr(fd, 'notes'),
  };
}

function engagementFields(fd: FormData) {
  const frequency = str(fd, 'frequency') as Frequency;
  if (!FREQS.includes(frequency)) throw new Error('Choose a billing frequency');
  const start = str(fd, 'start_month');
  if (!/^\d{4}-\d{2}$/.test(start)) throw new Error('Choose the first billing month');
  const end = str(fd, 'end_month');
  const fee = num(fd, 'fee_per_cycle');
  if (fee < 0) throw new Error('Fee cannot be negative');
  return {
    service: str(fd, 'service') || 'Professional services', sac: optStr(fd, 'sac'), frequency,
    fee_per_cycle: fee, start_month: `${start}-01`, end_month: end ? `${end}-01` : null,
  };
}

export async function createClient(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireSession();
  let id = 0;
  const res = await run(['/clients'], async () => {
    const c = must(await s.db.from('clients').insert(clientFields(fd)).select('id').single());
    id = c.id;
    if (s.role === 'admin' && str(fd, 'fee_per_cycle')) {
      must(await s.db.from('engagements').insert({ client_id: id, ...engagementFields(fd) }));
    }
  });
  if (res.ok) redirect(`/clients/${id}`);
  return res;
}

export async function updateClient(id: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireSession();
  return run([`/clients/${id}`, '/clients'], async () => {
    const fields: Record<string, unknown> = { ...clientFields(fd), status: str(fd, 'status') === 'inactive' ? 'inactive' : 'active' };
    if (s.role === 'admin') fields.assigned_to = optStr(fd, 'assigned_to');
    must(await s.db.from('clients').update(fields).eq('id', id));
    return 'Client saved';
  });
}

export async function saveEngagement(clientId: number, engagementId: number | null, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run([`/clients/${clientId}`, '/billing'], async () => {
    const f = { ...engagementFields(fd), active: engagementId ? bool(fd, 'active') : true };
    const from = str(fd, 'fee_from');
    if (engagementId && from) {
      if (!/^\d{4}-\d{2}$/.test(from)) throw new Error('Choose the month the new fee starts');
      const { fee_per_cycle, ...rest } = f;
      must(await s.db.from('engagements').update(rest).eq('id', engagementId));
      await recordFeeChange(s, engagementId, fee_per_cycle, from);
      return `New fee recorded from ${from}; earlier periods keep the old fee`;
    }
    if (engagementId) must(await s.db.from('engagements').update(f).eq('id', engagementId));
    else must(await s.db.from('engagements').insert({ client_id: clientId, ...f }));
    return engagementId ? 'Service updated' : 'Service added';
  });
}

export async function saveOpening(clientId: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run([`/clients/${clientId}`, '/due'], async () => {
    const asOf = str(fd, 'as_of');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error('Choose the opening date');
    must(await s.db.rpc('set_opening_balances', {
      p_client: clientId, p_outstanding: optNum(fd, 'outstanding') ?? 0, p_advance: optNum(fd, 'advance') ?? 0, p_as_of: asOf,
    }));
    if (bool(fd, 'lock')) must(await s.db.from('clients').update({ opening_locked: true }).eq('id', clientId));
    return 'Opening balances saved';
  });
}

export async function unlockOpening(clientId: number, _prev?: ActionResult | null, _fd?: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run([`/clients/${clientId}`], async () => {
    must(await s.db.from('clients').update({ opening_locked: false }).eq('id', clientId));
    return 'Opening balances unlocked';
  });
}
