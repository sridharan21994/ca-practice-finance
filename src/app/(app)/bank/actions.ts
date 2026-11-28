'use server';
import { requireAdmin, requireSession, must } from '@/lib/supabase/server';
import { run, str, optStr, bool, optId, type ActionResult } from '@/lib/actions';
import { readStatement } from '@/lib/server/statement-reader';
import { autoMatch, summary } from '@/lib/server/reconcile';
import { dedupeKeys } from '@/lib/domain/statements';
import { matchByRules, normalizeIdentity, parseNarration, validateIdentity, type Identity, type IdentityKind } from '@/lib/domain/matching';
import type { BankTxn } from '@/lib/types';

// ---------------------------------------------------------------- accounts

export async function saveBankAccount(id: number | null, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/bank/accounts', '/bank/import'], async () => {
    const last4 = optStr(fd, 'account_last4');
    if (last4 && !/^\d{4}$/.test(last4)) throw new Error('Enter only the last 4 digits of the account number');
    const row = {
      bank_name: str(fd, 'bank_name'), label: str(fd, 'label'), account_last4: last4, ifsc: optStr(fd, 'ifsc')?.toUpperCase() ?? null,
      is_fee_account: bool(fd, 'is_fee_account'), active: id ? bool(fd, 'active') : true,
    };
    if (!row.bank_name || !row.label) throw new Error('Bank and a short label are required');
    if (id) must(await s.db.from('bank_accounts').update(row).eq('id', id));
    else must(await s.db.from('bank_accounts').insert(row));
    return 'Bank account saved';
  });
}

// ---------------------------------------------------------------- statement import

export interface PreviewRow {
  date: string; narration: string; amount: number; balance: number | null; duplicate: boolean; autoMatch: string | null;
}
export interface PreviewData {
  parser: string; balanceVerified: boolean; warnings: string[]; rows: PreviewRow[];
  credits: number; debits: number; opening: number | null; closing: number | null; newRows: number;
}

async function parseUpload(fd: FormData) {
  const s = await requireSession();
  const accountId = Number(str(fd, 'account_id'));
  if (!accountId) throw new Error('Choose the bank account this statement belongs to');
  const file = fd.get('file');
  if (!(file instanceof File) || !file.size) throw new Error('Choose a statement file (PDF, Excel or CSV)');
  if (file.size > 12_000_000) throw new Error('The file is larger than 12 MB');
  const result = await readStatement(file, optStr(fd, 'password') ?? undefined);
  if (!result.txns.length) throw new Error('No transactions were found in the file');
  const keys = await dedupeKeys(accountId, result.txns);
  const existing = new Set<string>();
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await s.db.from('bank_transactions').select('dedupe_key').in('dedupe_key', keys.slice(i, i + 200));
    (data ?? []).forEach((r) => existing.add(r.dedupe_key));
  }
  return { s, accountId, file, result, keys, existing };
}

export async function previewStatement(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const { s, result, keys, existing } = await parseUpload(fd);
    const [{ data: ids }, { data: clients }, { data: cats }] = await Promise.all([
      s.db.from('payer_identities').select('*').eq('active', true),
      s.db.from('clients').select('id, name'), s.db.from('categories').select('id, name'),
    ]);
    const cName = new Map((clients ?? []).map((c) => [c.id, c.name]));
    const kName = new Map((cats ?? []).map((c) => [c.id, c.name]));
    const rows: PreviewRow[] = result.txns.map((t, i) => {
      const p = parseNarration(t.narration);
      const m = matchByRules({ narration: t.narration, amount: t.amount, parsed_vpa: p.vpa, parsed_name: p.name }, (ids ?? []) as Identity[]);
      return {
        date: t.date, narration: t.narration, amount: t.amount, balance: t.balance, duplicate: existing.has(keys[i]),
        autoMatch: m.kind === 'match' ? (m.target.type === 'client' ? cName.get(m.target.id) : kName.get(m.target.id)) ?? null : null,
      };
    });
    const first = result.txns[0];
    const last = result.txns.at(-1)!;
    const data: PreviewData = {
      parser: result.parser, balanceVerified: result.balanceVerified, warnings: result.warnings, rows,
      credits: result.txns.filter((t) => t.amount > 0).reduce((a, t) => a + t.amount, 0),
      debits: -result.txns.filter((t) => t.amount < 0).reduce((a, t) => a + t.amount, 0),
      opening: first.balance == null ? null : first.balance - first.amount, closing: last.balance,
      newRows: rows.filter((r) => !r.duplicate).length,
    };
    return { ok: true, message: `${rows.length} transactions read; ${data.newRows} are new.`, data };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function commitStatement(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return run(['/bank', '/due', '/', '/bank/import'], async () => {
    const { s, accountId, file, result, keys, existing } = await parseUpload(fd);
    const fresh = result.txns.map((t, i) => ({ t, key: keys[i] })).filter((x) => !existing.has(x.key));
    if (!fresh.length) return 'Nothing new in this statement; every row was already imported.';
    const path = `${accountId}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`;
    const up = await s.db.storage.from('statements').upload(path, file, { contentType: file.type || 'application/octet-stream' });
    const imp = must(await s.db.from('statement_imports').insert({
      bank_account_id: accountId, file_name: file.name, file_path: up.error ? null : path, parser: result.parser,
      period_from: result.txns[0].date, period_to: result.txns.at(-1)!.date, row_count: result.txns.length,
      new_rows: fresh.length, balance_verified: result.balanceVerified, imported_by: s.userId,
    }).select('id').single());
    const inserted: number[] = [];
    for (let i = 0; i < fresh.length; i += 500) {
      const rows = fresh.slice(i, i + 500).map(({ t, key }) => {
        const p = parseNarration(t.narration);
        return {
          bank_account_id: accountId, import_id: imp.id, txn_date: t.date, narration: t.narration, amount: t.amount,
          balance: t.balance, reference: t.reference ?? p.reference, dedupe_key: key, parsed_vpa: p.vpa, parsed_name: p.name,
        };
      });
      const ins = must(await s.db.from('bank_transactions').insert(rows).select('id'));
      inserted.push(...ins.map((r) => r.id as number));
    }
    const am = await autoMatch(s, inserted);
    return `${fresh.length} new transactions imported (${result.txns.length - fresh.length} duplicates skipped). ${summary(am)} Review the rest on the Reconcile page.`;
  });
}

// ---------------------------------------------------------------- review

const KINDS: IdentityKind[] = ['vpa', 'account', 'name', 'keyword'];

/**
 * Confirms one transaction: either a client receipt or a category. Optionally saves the
 * payer identity so the same payer matches automatically next time, then re-runs the
 * saved mappings over everything still unreviewed.
 */
export async function reviewTxn(txnId: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireSession();
  return run(['/bank', '/due', '/', '/mappings'], async () => {
    const t = must(await s.db.from('bank_transactions').select('*').eq('id', txnId).single()) as BankTxn;
    const target = str(fd, 'target');
    if (!target) throw new Error('Choose a client or a category');
    const [type, rawId] = target.split(':');
    const targetId = Number(rawId);
    const employeeId = optId(fd, 'employee_id');
    const vendorId = optId(fd, 'vendor_id');
    const kind = str(fd, 'identity_kind') as IdentityKind | '';
    let ruleId: number | null = null;
    if (kind) {
      if (!KINDS.includes(kind)) throw new Error('Unknown identity type');
      const value = normalizeIdentity(kind, str(fd, 'identity_value'));
      const problem = validateIdentity(kind, value, t);
      if (problem) throw new Error(problem);
      const direction = t.amount > 0 ? 'credit' : 'debit';
      const { data: clash } = await s.db.from('payer_identities').select('id, client_id, category_id, employee_id').eq('kind', kind).eq('value', value).eq('direction', direction).maybeSingle();
      if (clash) {
        const same = type === 'c' ? clash.client_id === targetId : clash.category_id === targetId && (clash.employee_id ?? null) === employeeId;
        if (!same) throw new Error(`"${value}" is already mapped to something else. Change it on the Mappings page first.`);
        ruleId = clash.id;
      } else {
        const ins = must(await s.db.from('payer_identities').insert({
          kind, value, direction, created_by: s.userId,
          client_id: type === 'c' ? targetId : null, category_id: type === 'k' ? targetId : null, employee_id: type === 'k' ? employeeId : null,
          vendor_id: type === 'k' ? vendorId : null,
        }).select('id').single());
        ruleId = ins.id;
      }
    }
    if (type === 'c') {
      must(await s.db.rpc('record_bank_receipt', { p_txn: txnId, p_client: targetId, p_source: 'manual', p_rule: ruleId }));
    } else {
      must(await s.db.rpc('classify_bank_transaction', {
        p_txn: txnId, p_category: targetId, p_source: 'manual', p_employee: employeeId, p_vendor: vendorId, p_rule: ruleId, p_note: optStr(fd, 'note'),
      }));
    }
    const am = ruleId ? await autoMatch(s) : null;
    return `Saved.${ruleId ? ' Mapping remembered.' : ''} ${am ? summary(am) : ''}`.trim();
  });
}

export async function undoTxn(txnId: number, _?: ActionResult | null, __?: FormData): Promise<ActionResult> {
  const s = await requireSession();
  return run(['/bank', '/due', '/'], async () => {
    must(await s.db.rpc('reset_bank_transaction', { p_txn: txnId }));
    return 'Moved back to the review queue';
  });
}

export async function rerunMappings(_: ActionResult | null, __: FormData): Promise<ActionResult> {
  const s = await requireSession();
  return run(['/bank', '/due', '/'], async () => summary(await autoMatch(s)) || 'No saved mapping applies to the open transactions.');
}

// ---------------------------------------------------------------- undo an import

export async function deleteImport(importId: number, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireAdmin();
  return run(['/bank/import', '/bank', '/due', '/'], async () => {
    const path = must(await s.db.rpc('delete_statement_import', { p_import: importId, p_force: bool(fd, 'force') })) as unknown as string | null;
    if (path) await s.db.storage.from('statements').remove([path]);
    return 'Import removed, with all its rows';
  });
}
