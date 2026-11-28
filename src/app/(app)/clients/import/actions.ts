'use server';
import { requireAdmin, must } from '@/lib/supabase/server';
import { run, type ActionResult } from '@/lib/actions';
import { readSheet } from '@/lib/server/files';
import { parseClientImport } from '@/lib/domain/client-import';

async function parse(fd: FormData) {
  const s = await requireAdmin();
  const file = fd.get('file');
  if (!(file instanceof File) || !file.size) throw new Error('Choose the filled-in template (.xlsx or .csv)');
  const { data: existing } = await s.db.from('clients').select('name');
  return { s, rows: parseClientImport(await readSheet(file), (existing ?? []).map((c) => c.name)) };
}

export async function previewClients(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const { rows } = await parse(fd);
    const ok = rows.filter((r) => !r.error);
    return { ok: true, message: `${ok.length} clients ready to import, ${rows.length - ok.length} will be skipped.`, data: rows };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function importClients(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return run(['/clients', '/billing'], async () => {
    const { s, rows } = await parse(fd);
    const ok = rows.filter((r) => !r.error);
    if (!ok.length) throw new Error('No valid rows to import');
    let services = 0;
    for (const r of ok) {
      const { service, error: _e, row: _r, ...client } = r;
      const c = must(await s.db.from('clients').insert(client).select('id').single());
      if (service) { must(await s.db.from('engagements').insert({ client_id: c.id, ...service })); services++; }
    }
    return `${ok.length} clients imported with ${services} services; ${rows.length - ok.length} rows skipped.`;
  });
}
