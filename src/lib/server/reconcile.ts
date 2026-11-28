import 'server-only';
import type { Session } from '@/lib/supabase/server';
import { matchByRules, type Identity } from '@/lib/domain/matching';
import type { BankTxn } from '@/lib/types';

/**
 * Applies saved payer identities to unreviewed transactions. Only exact, unambiguous rule
 * matches are posted; everything else stays in the review queue.
 */
export async function autoMatch(s: Session, onlyIds?: number[]): Promise<{ matched: number; classified: number; ambiguous: number }> {
  const { data: ids } = await s.db.from('payer_identities').select('*').eq('active', true);
  let q = s.db.from('bank_transactions').select('*').eq('status', 'unreviewed').order('txn_date');
  if (onlyIds) q = q.in('id', onlyIds.length ? onlyIds : [-1]);
  const { data: txns } = await q;
  const out = { matched: 0, classified: 0, ambiguous: 0 };
  for (const t of (txns ?? []) as BankTxn[]) {
    const m = matchByRules(t, (ids ?? []) as Identity[]);
    if (m.kind === 'ambiguous') { out.ambiguous++; continue; }
    if (m.kind !== 'match') continue;
    if (m.target.type === 'client') {
      const r = await s.db.rpc('record_bank_receipt', { p_txn: t.id, p_client: m.target.id, p_source: 'rule', p_rule: m.identity.id });
      if (!r.error) out.matched++;
    } else {
      if (m.target.employeeId && s.role !== 'admin') continue; // salary rules are applied by the admin
      const r = await s.db.rpc('classify_bank_transaction', {
        p_txn: t.id, p_category: m.target.id, p_source: 'rule', p_employee: m.target.employeeId,
        p_vendor: m.target.vendorId, p_rule: m.identity.id, p_note: null,
      });
      if (!r.error) out.classified++;
    }
  }
  return out;
}

export function summary(r: { matched: number; classified: number; ambiguous: number }): string {
  const parts = [];
  if (r.matched) parts.push(`${r.matched} client receipt${r.matched === 1 ? '' : 's'} matched`);
  if (r.classified) parts.push(`${r.classified} classified`);
  if (r.ambiguous) parts.push(`${r.ambiguous} left for review because two mappings disagree`);
  return parts.length ? `Saved mappings applied: ${parts.join(', ')}.` : '';
}
