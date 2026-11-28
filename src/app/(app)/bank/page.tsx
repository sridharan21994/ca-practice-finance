import Link from 'next/link';
import { requireSession } from '@/lib/supabase/server';
import { Badge, Card, FilterBar, Money, PageHeader, input, LinkButton } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { rerunMappings, reviewTxn, undoTxn } from './actions';
import { suggestClients, type ClientForSuggest } from '@/lib/domain/matching';
import type { BankTxn, Category, ClientBalance, Employee, InvoiceBalance } from '@/lib/types';
import { formatDate, lastDayOfMonth } from '@/lib/domain/dates';

const PAGE = 50;

export default async function ReconcilePage({ searchParams }: {
  searchParams: Promise<{ status?: string; dir?: string; account?: string; month?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const status = sp.status ?? 'unreviewed';
  const dir = sp.dir ?? 'credit';
  const page = Math.max(0, Number(sp.page ?? 0));
  const s = await requireSession();
  const admin = s.role === 'admin';

  let q = s.db.from('bank_transactions').select('*', { count: 'exact' }).order('txn_date', { ascending: status === 'unreviewed' }).order('id');
  if (status !== 'all') q = q.eq('status', status);
  if (dir === 'credit') q = q.gt('amount', 0); else if (dir === 'debit') q = q.lt('amount', 0);
  if (sp.account) q = q.eq('bank_account_id', Number(sp.account));
  if (sp.month && /^\d{4}-\d{2}$/.test(sp.month)) q = q.gte('txn_date', `${sp.month}-01`).lte('txn_date', lastDayOfMonth(sp.month));
  const { data: vendors } = await s.db.from('vendors').select('id, name').order('name');
  const [{ data: txns, count }, { data: accounts }, { data: clients }, { data: open }, { data: cats }, { data: emps }, counts] = await Promise.all([
    q.range(page * PAGE, page * PAGE + PAGE - 1),
    s.db.from('bank_accounts').select('id, label'),
    s.db.from('client_balances').select('client_id, name, outstanding, status').order('name'),
    s.db.from('invoice_balances').select('client_id, balance').eq('status', 'issued').gt('balance', 0),
    s.db.from('categories').select('*').order('sort_order'),
    admin ? s.db.from('employees').select('id, name').eq('active', true) : Promise.resolve({ data: [] as Employee[] }),
    Promise.all([
      s.db.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('status', 'unreviewed').gt('amount', 0),
      s.db.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('status', 'unreviewed').lt('amount', 0),
    ]),
  ]);
  const acc = new Map((accounts ?? []).map((a) => [a.id as number, a.label as string]));
  const cl = (clients ?? []) as Pick<ClientBalance, 'client_id' | 'name' | 'outstanding' | 'status'>[];
  const cName = new Map(cl.map((c) => [c.client_id, c.name]));
  const openBy = new Map<number, number[]>();
  ((open ?? []) as Pick<InvoiceBalance, 'client_id' | 'balance'>[]).forEach((o) => openBy.set(o.client_id, [...(openBy.get(o.client_id) ?? []), o.balance]));
  const forSuggest: ClientForSuggest[] = cl.map((c) => ({ id: c.client_id, name: c.name, outstanding: c.outstanding, openBalances: openBy.get(c.client_id) ?? [] }));
  const categories = (cats ?? []) as Category[];
  const kName = new Map(categories.map((c) => [c.id, c.name]));
  const eName = new Map(((emps ?? []) as Pick<Employee, 'id' | 'name'>[]).map((e) => [e.id, e.name]));
  const creditCats = categories.filter((c) => c.direction !== 'debit' && c.name !== 'Client fees');
  const debitCats = categories.filter((c) => c.direction !== 'credit');
  const [unCredit, unDebit] = counts.map((c) => c.count ?? 0);
  const qs = (over: Record<string, string | number>) => new URLSearchParams({ status, dir, ...(sp.account ? { account: sp.account } : {}), ...(sp.month ? { month: sp.month } : {}), ...Object.fromEntries(Object.entries(over).map(([k, v]) => [k, String(v)])) }).toString();

  return (
    <>
      <PageHeader
        title="Reconcile bank"
        subtitle={<>{unCredit} credits and {unDebit} debits to review. Confirm a payer once and tick “remember” — the next statement matches it automatically.</>}
        actions={<>
          <ActionForm action={rerunMappings} inline><Submit variant="secondary">Re-apply saved mappings</Submit></ActionForm>
          <LinkButton href="/bank/import" variant="primary">Import statement</LinkButton>
        </>}
      />
      <FilterBar>
        <select name="status" defaultValue={status} className={input}>
          <option value="unreviewed">To review</option><option value="matched">Matched to clients</option><option value="classified">Classified</option><option value="all">All</option>
        </select>
        <select name="dir" defaultValue={dir} className={input}>
          <option value="credit">Credits (money in)</option><option value="debit">Debits (money out)</option><option value="all">Both</option>
        </select>
        <select name="account" defaultValue={sp.account ?? ''} className={input}>
          <option value="">All accounts</option>
          {(accounts ?? []).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
        <input type="month" name="month" defaultValue={sp.month ?? ''} className={input} />
      </FilterBar>

      <div className="space-y-2">
        {!(txns ?? []).length && <Card><p className="text-sm text-slate-500">Nothing here. {status === 'unreviewed' && 'Everything is reconciled.'}</p></Card>}
        {((txns ?? []) as BankTxn[]).map((t) => {
          const credit = t.amount > 0;
          const sugg = credit && t.status === 'unreviewed' ? suggestClients(t, forSuggest) : [];
          const defKind = t.parsed_vpa ? 'vpa' : t.parsed_name ? 'name' : '';
          const defVal = t.parsed_vpa ?? t.parsed_name ?? '';
          return (
            <div key={t.id} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
                <div className="w-24 text-sm text-slate-600">{formatDate(t.txn_date)}<div className="text-xs text-slate-400">{acc.get(t.bank_account_id)}</div></div>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="break-words font-mono text-xs text-slate-800">{t.narration}</div>
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {t.parsed_vpa && <Badge tone="blue">UPI {t.parsed_vpa}</Badge>}
                    {t.parsed_name && <Badge>{t.parsed_name}</Badge>}
                  </div>
                </div>
                <div className={`w-32 text-right text-sm font-semibold ${credit ? 'text-emerald-700' : 'text-slate-800'}`}><Money value={t.amount} /></div>
              </div>
              {t.status === 'unreviewed' ? (
                <ActionForm action={reviewTxn.bind(null, t.id)} className="mt-2 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2">
                  {sugg.length > 0 && (
                    <div className="w-full text-xs text-slate-600">
                      Suggested: {sugg.map((x) => <span key={x.clientId} className="mr-2"><b>{cName.get(x.clientId)}</b> ({x.reasons.join(', ')})</span>)}
                    </div>
                  )}
                  <select name="target" defaultValue={sugg[0] ? `c:${sugg[0].clientId}` : ''} className={`${input} max-w-xs`} required>
                    <option value="">{credit ? 'Client or type of receipt…' : 'Type of payment…'}</option>
                    {credit && sugg.length > 0 && <optgroup label="Suggested">{sugg.map((x) => <option key={x.clientId} value={`c:${x.clientId}`}>{cName.get(x.clientId)}</option>)}</optgroup>}
                    {credit && <optgroup label="Client fees">{cl.map((c) => <option key={c.client_id} value={`c:${c.client_id}`}>{c.name}{c.status === 'inactive' ? ' (inactive)' : ''}</option>)}</optgroup>}
                    <optgroup label={credit ? 'Other credits (not fees)' : 'Expenses and other debits'}>
                      {(credit ? creditCats : debitCats).map((c) => <option key={c.id} value={`k:${c.id}`}>{c.name}</option>)}
                    </optgroup>
                  </select>
                  {!credit && admin && (
                    <select name="employee_id" className={input} defaultValue="">
                      <option value="">Employee (for salary)…</option>
                      {((emps ?? []) as Pick<Employee, 'id' | 'name'>[]).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                    </select>
                  )}
                  {!credit && !!vendors?.length && (
                    <select name="vendor_id" className={input} defaultValue="">
                      <option value="">Vendor…</option>
                      {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                    </select>
                  )}
                  <select name="identity_kind" defaultValue={defKind} className={input} title="Remember this payer for next time">
                    <option value="">Don’t remember</option>
                    <option value="vpa">Remember UPI ID</option><option value="name">Remember name</option>
                    <option value="keyword">Remember keyword</option><option value="account">Remember account digits</option>
                  </select>
                  <input name="identity_value" defaultValue={defVal} placeholder="value to remember" className={`${input} w-56`} />
                  <Submit>Confirm</Submit>
                </ActionForm>
              ) : (
                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-sm">
                  {t.status === 'matched'
                    ? <>Receipt from <Link href={`/clients/${t.client_id}`} className="font-medium text-brand hover:underline">{cName.get(t.client_id!)}</Link></>
                    : <>Classified as <b>{kName.get(t.category_id!)}</b>{t.employee_id ? ` · ${eName.get(t.employee_id) ?? 'employee'}` : ''}</>}
                  <Badge tone={t.match_source === 'rule' ? 'blue' : 'slate'}>{t.match_source === 'rule' ? 'auto' : 'manual'}</Badge>
                  <span className="flex-1" />
                  <ActionForm action={undoTxn.bind(null, t.id)} inline><Submit variant="secondary">Undo</Submit></ActionForm>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {(count ?? 0) > PAGE && (
        <div className="mt-4 flex gap-3 text-sm">
          {page > 0 && <Link className="text-brand underline" href={`/bank?${qs({ page: page - 1 })}`}>← Previous</Link>}
          <span className="text-slate-500">Page {page + 1} of {Math.ceil((count ?? 0) / PAGE)}</span>
          {(page + 1) * PAGE < (count ?? 0) && <Link className="text-brand underline" href={`/bank?${qs({ page: page + 1 })}`}>Next →</Link>}
        </div>
      )}
    </>
  );
}
