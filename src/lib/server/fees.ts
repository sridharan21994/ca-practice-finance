import 'server-only';
import { must, type Session } from '@/lib/supabase/server';

/**
 * Records a fee change effective from a month. The first time a service's fee changes,
 * its original fee is saved from the service's start month so older periods still bill
 * at the old rate. The service's current fee is updated for display.
 */
export async function recordFeeChange(s: Session, engagementId: number, newFee: number, effectiveMonth: string, note?: string) {
  const e = must(await s.db.from('engagements').select('id, fee_per_cycle, start_month').eq('id', engagementId).single());
  const { count } = await s.db.from('engagement_fee_changes').select('id', { count: 'exact', head: true }).eq('engagement_id', engagementId);
  const first = `${effectiveMonth}-01`;
  if (!count && e.start_month < first) {
    must(await s.db.from('engagement_fee_changes').insert({
      engagement_id: engagementId, effective_month: e.start_month, fee: e.fee_per_cycle, note: 'Original fee', created_by: s.userId,
    }));
  }
  must(await s.db.from('engagement_fee_changes').upsert(
    { engagement_id: engagementId, effective_month: first, fee: newFee, note: note ?? null, created_by: s.userId },
    { onConflict: 'engagement_id,effective_month' },
  ));
  // The current fee shown on screens = the latest change that has started.
  const { data: latest } = await s.db.from('engagement_fee_changes').select('fee, effective_month')
    .eq('engagement_id', engagementId).lte('effective_month', new Date().toISOString().slice(0, 10))
    .order('effective_month', { ascending: false }).limit(1);
  must(await s.db.from('engagements').update({ fee_per_cycle: latest?.[0]?.fee ?? newFee }).eq('id', engagementId));
}
