-- Views and transactional functions. Every function that changes money checks
-- the caller's role itself, because they run as security definer.

-- ---------------------------------------------------------------- helpers
create or replace function public.fy_of(d date) returns text
language sql immutable as $$
  select case when extract(month from d) >= 4
    then extract(year from d)::int || '-' || lpad(((extract(year from d)::int + 1) % 100)::text, 2, '0')
    else (extract(year from d)::int - 1) || '-' || lpad((extract(year from d)::int % 100)::text, 2, '0')
  end;
$$;

create or replace function public.require_member() returns void
language plpgsql stable as $$
begin
  if not public.is_member() then raise exception 'Not signed in' using errcode = '42501'; end if;
end $$;

create or replace function public.require_admin() returns void
language plpgsql stable as $$
begin
  if not public.is_admin() then raise exception 'Only the admin can do this' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- views
create or replace view public.invoice_balances with (security_invoker = true) as
select
  i.id, i.client_id, i.invoice_no, i.invoice_date, i.status, i.is_opening, i.total,
  coalesce(sum(a.amount) filter (where r.method = 'bank'), 0)::numeric(14,2) as received_bank,
  coalesce(sum(a.amount) filter (where r.method in ('cash', 'cheque')), 0)::numeric(14,2) as received_cash,
  coalesce(sum(a.amount) filter (where r.method = 'tds'), 0)::numeric(14,2) as tds,
  coalesce(sum(a.amount) filter (where r.method in ('opening_advance', 'adjustment')), 0)::numeric(14,2) as adjusted,
  (i.total - coalesce(sum(a.amount), 0))::numeric(14,2) as balance
from public.invoices i
left join public.allocations a on a.invoice_id = i.id
left join public.receipts r on r.id = a.receipt_id
group by i.id;

create or replace view public.receipt_balances with (security_invoker = true) as
select r.id, r.client_id, r.receipt_date, r.method, r.amount,
  coalesce(sum(a.amount), 0)::numeric(14,2) as allocated,
  (r.amount - coalesce(sum(a.amount), 0))::numeric(14,2) as unallocated
from public.receipts r
left join public.allocations a on a.receipt_id = r.id
group by r.id;

create or replace view public.client_balances with (security_invoker = true) as
select c.id as client_id, c.code, c.name, c.status, c.tds_applicable,
  coalesce(inv.billed, 0)::numeric(14,2) as billed,
  coalesce(inv.outstanding, 0)::numeric(14,2) as outstanding,
  coalesce(rec.received, 0)::numeric(14,2) as received,
  coalesce(rec.tds, 0)::numeric(14,2) as tds,
  coalesce(rec.advance, 0)::numeric(14,2) as advance,
  inv.oldest_due
from public.clients c
left join (
  select client_id, sum(total) as billed, sum(balance) as outstanding,
         min(invoice_date) filter (where balance > 0) as oldest_due
  from public.invoice_balances where status = 'issued' group by client_id
) inv on inv.client_id = c.id
left join (
  select client_id,
         sum(amount) filter (where method <> 'tds') as received,
         sum(amount) filter (where method = 'tds') as tds,
         sum(unallocated) as advance
  from public.receipt_balances group by client_id
) rec on rec.client_id = c.id;

-- ---------------------------------------------------------------- invoice guard
create or replace function public.guard_invoice() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('app.bypass_guard', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Issued invoices cannot be deleted; cancel them instead'; end if;
    return old;
  end if;
  if old.status = 'issued' and (
       new.total <> old.total or new.amount <> old.amount or new.client_id <> old.client_id
       or new.invoice_date <> old.invoice_date or new.invoice_no is distinct from old.invoice_no
       or new.status <> old.status) then
    raise exception 'Issued invoices are locked; cancel and reissue to change them';
  end if;
  if old.status = 'cancelled' then raise exception 'Cancelled invoices cannot be changed'; end if;
  if old.status = 'draft' and new.status <> 'draft' then
    raise exception 'Use issue_invoices() to issue an invoice';
  end if;
  return new;
end $$;
create trigger invoices_guard before update or delete on public.invoices
  for each row execute function public.guard_invoice();

-- ---------------------------------------------------------------- allocation
-- Applies a receipt's unallocated amount to the client's open invoices, oldest first.
create or replace function public.allocate_receipt(p_receipt bigint) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_left numeric; v_client bigint; v_take numeric; v_done numeric := 0; inv record;
begin
  perform require_member();
  select unallocated, client_id into v_left, v_client from receipt_balances where id = p_receipt;
  if v_left is null or v_left <= 0 then return 0; end if;
  -- Serialise allocation per client so two sessions can't over-apply the same receipt.
  perform pg_advisory_xact_lock(hashtext('client-alloc'), v_client::int);
  select unallocated into v_left from receipt_balances where id = p_receipt;
  for inv in
    select id, balance from invoice_balances
    where client_id = v_client and status = 'issued' and balance > 0
    order by invoice_date, id
  loop
    exit when v_left <= 0;
    v_take := least(v_left, inv.balance);
    insert into allocations (receipt_id, invoice_id, amount) values (p_receipt, inv.id, v_take);
    v_left := v_left - v_take;
    v_done := v_done + v_take;
  end loop;
  return v_done;
end $$;

create or replace function public.apply_client_advances(p_client bigint) returns numeric
language plpgsql security definer set search_path = public as $$
declare r record; v_total numeric := 0;
begin
  perform require_member();
  for r in select id from receipt_balances where client_id = p_client and unallocated > 0
           order by receipt_date, id loop
    v_total := v_total + allocate_receipt(r.id);
  end loop;
  return v_total;
end $$;

-- ---------------------------------------------------------------- invoices
-- Assigns FY-wise sequential numbers (PREFIX/26-27/176) in date order, then
-- applies any client advances to the newly issued invoices.
create or replace function public.issue_invoices(p_ids bigint[]) returns setof public.invoices
language plpgsql security definer set search_path = public as $$
declare
  inv record; v_fy text; v_n int; v_prefix text; v_pad int; v_last_date date; v_clients bigint[] := '{}';
begin
  perform require_admin();
  select invoice_prefix, invoice_number_pad into v_prefix, v_pad from firm_settings where id = 1;
  for inv in select * from invoices where id = any (p_ids) and status = 'draft'
             order by invoice_date, id for update loop
    v_fy := fy_of(inv.invoice_date);
    select max(invoice_date) into v_last_date from invoices
      where fy = v_fy and status <> 'draft' and not is_opening;
    if v_last_date is not null and inv.invoice_date < v_last_date then
      raise exception 'Invoice date % is earlier than the last issued invoice (%) in FY %. Use a date on or after it.',
        to_char(inv.invoice_date, 'DD-MM-YYYY'), to_char(v_last_date, 'DD-MM-YYYY'), v_fy;
    end if;
    insert into invoice_series (fy) values (v_fy) on conflict (fy) do nothing;
    update invoice_series set last_number = last_number + 1 where fy = v_fy returning last_number into v_n;
    perform set_config('app.bypass_guard', 'on', true);
    update invoices set
      status = 'issued', fy = v_fy, issued_at = now(),
      invoice_no = v_prefix || '/' || substr(v_fy, 3, 2) || '-' || substr(v_fy, 6, 2) || '/' || lpad(v_n::text, v_pad, '0')
    where id = inv.id;
    perform set_config('app.bypass_guard', 'off', true);
    v_clients := array_append(v_clients, inv.client_id);
  end loop;
  for inv in select distinct unnest(v_clients) as client_id loop
    perform apply_client_advances(inv.client_id);
  end loop;
  return query select * from invoices where id = any (p_ids) order by invoice_no;
end $$;

-- Cancels an issued invoice (its number is kept, never reused) or deletes a draft.
-- Money already allocated to it goes back to the client's advance and is re-applied.
create or replace function public.cancel_invoice(p_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_status text; v_client bigint; v_opening boolean;
begin
  perform require_admin();
  select status, client_id, is_opening into v_status, v_client, v_opening from invoices where id = p_id for update;
  if v_status is null then raise exception 'Invoice not found'; end if;
  if v_opening then raise exception 'Change opening balances from the client page'; end if;
  if v_status = 'draft' then delete from invoices where id = p_id; return; end if;
  if v_status = 'cancelled' then return; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A cancellation reason is required'; end if;
  delete from allocations where invoice_id = p_id;
  perform set_config('app.bypass_guard', 'on', true);
  update invoices set status = 'cancelled', cancel_reason = p_reason where id = p_id;
  perform set_config('app.bypass_guard', 'off', true);
  perform apply_client_advances(v_client);
end $$;

-- ---------------------------------------------------------------- receipts
-- Cash, cheque, TDS or (admin only) adjustment. If an invoice is given it is
-- settled first; anything left goes to older dues, then stays as advance.
create or replace function public.record_receipt(
  p_client bigint, p_date date, p_amount numeric, p_method text,
  p_reference text default null, p_note text default null, p_invoice bigint default null,
  p_tds_section text default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_bal numeric; v_inv_client bigint; v_status text;
begin
  perform require_member();
  if p_method not in ('cash', 'cheque', 'tds', 'adjustment') then
    raise exception 'Use bank reconciliation for bank receipts';
  end if;
  if p_method = 'adjustment' then perform require_admin(); end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be positive'; end if;
  if p_invoice is not null then
    select client_id, status, balance into v_inv_client, v_status, v_bal from invoice_balances where id = p_invoice;
    if v_inv_client is distinct from p_client then raise exception 'Invoice belongs to another client'; end if;
    if p_method = 'tds' and p_amount > v_bal then raise exception 'TDS cannot exceed the invoice balance'; end if;
  end if;
  insert into receipts (client_id, receipt_date, amount, method, reference, note, tds_section, tds_fy, created_by)
  values (p_client, p_date, round(p_amount, 2), p_method, nullif(trim(p_reference), ''), nullif(trim(p_note), ''),
          case when p_method = 'tds' then p_tds_section end,
          case when p_method = 'tds' then fy_of(p_date) end, auth.uid())
  returning id into v_id;
  if p_invoice is not null and v_status = 'issued' and v_bal > 0 then
    insert into allocations (receipt_id, invoice_id, amount) values (v_id, p_invoice, least(round(p_amount, 2), v_bal));
  end if;
  perform allocate_receipt(v_id);
  return v_id;
end $$;

create or replace function public.delete_receipt(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_client bigint; v_method text;
begin
  perform require_admin();
  select client_id, method into v_client, v_method from receipts where id = p_id;
  if v_method is null then raise exception 'Receipt not found'; end if;
  if v_method = 'bank' then raise exception 'Undo bank receipts from the bank screen'; end if;
  if v_method = 'opening_advance' then raise exception 'Change opening balances from the client page'; end if;
  update tds_credits set receipt_id = null where receipt_id = p_id;
  delete from receipts where id = p_id;
  perform apply_client_advances(v_client);
end $$;

-- ---------------------------------------------------------------- opening balances
create or replace function public.set_opening_balances(
  p_client bigint, p_outstanding numeric, p_advance numeric, p_as_of date
) returns void
language plpgsql security definer set search_path = public as $$
declare v_locked boolean; v_inv bigint; v_rec bigint;
begin
  perform require_admin();
  select opening_locked into v_locked from clients where id = p_client for update;
  if v_locked is null then raise exception 'Client not found'; end if;
  if v_locked then raise exception 'Opening balances are locked for this client'; end if;
  if p_outstanding < 0 or p_advance < 0 then raise exception 'Opening amounts cannot be negative'; end if;

  update clients set opening_outstanding = p_outstanding, opening_advance = p_advance, opening_as_of = p_as_of
  where id = p_client;

  perform set_config('app.bypass_guard', 'on', true);
  select id into v_inv from invoices where client_id = p_client and is_opening;
  if v_inv is not null then
    delete from allocations where invoice_id = v_inv;
    if p_outstanding > 0 then
      update invoices set amount = p_outstanding, taxable_value = p_outstanding, total = p_outstanding,
        invoice_date = p_as_of, fy = fy_of(p_as_of) where id = v_inv;
    else
      delete from invoices where id = v_inv;
    end if;
  elsif p_outstanding > 0 then
    insert into invoices (client_id, status, is_opening, fy, invoice_date, description, amount, taxable_value, total, created_by)
    values (p_client, 'issued', true, fy_of(p_as_of), p_as_of, 'Opening balance', p_outstanding, p_outstanding, p_outstanding, auth.uid());
  end if;
  perform set_config('app.bypass_guard', 'off', true);

  select id into v_rec from receipts where client_id = p_client and method = 'opening_advance';
  if v_rec is not null then delete from receipts where id = v_rec; end if;
  if p_advance > 0 then
    insert into receipts (client_id, receipt_date, amount, method, note, created_by)
    values (p_client, p_as_of, p_advance, 'opening_advance', 'Opening advance', auth.uid());
  end if;
  perform apply_client_advances(p_client);
end $$;

-- ---------------------------------------------------------------- bank matching
create or replace function public.record_bank_receipt(
  p_txn bigint, p_client bigint, p_source text, p_rule bigint default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare t record; v_id bigint;
begin
  perform require_member();
  select * into t from bank_transactions where id = p_txn for update;
  if t.id is null then raise exception 'Transaction not found'; end if;
  if t.amount <= 0 then raise exception 'Only credits can be client receipts'; end if;
  if t.status <> 'unreviewed' then raise exception 'Transaction already reviewed'; end if;
  insert into receipts (client_id, receipt_date, amount, method, bank_transaction_id, reference, note, created_by)
  values (p_client, t.txn_date, t.amount, 'bank', t.id, t.reference, left(t.narration, 200), auth.uid())
  returning id into v_id;
  update bank_transactions set status = 'matched', client_id = p_client,
    category_id = (select id from categories where name = 'Client fees'),
    match_source = p_source, rule_id = p_rule, reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_txn;
  if p_rule is not null then
    update payer_identities set match_count = match_count + 1, last_matched_at = now() where id = p_rule;
  end if;
  perform allocate_receipt(v_id);
  return v_id;
end $$;

create or replace function public.classify_bank_transaction(
  p_txn bigint, p_category bigint, p_source text,
  p_employee bigint default null, p_vendor bigint default null,
  p_rule bigint default null, p_note text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare t record; c record;
begin
  perform require_member();
  select * into t from bank_transactions where id = p_txn for update;
  if t.id is null then raise exception 'Transaction not found'; end if;
  if t.status <> 'unreviewed' then raise exception 'Transaction already reviewed'; end if;
  select * into c from categories where id = p_category;
  if c.id is null then raise exception 'Category not found'; end if;
  if c.name = 'Client fees' then raise exception 'Match client fees to a client instead'; end if;
  if (c.direction = 'credit' and t.amount < 0) or (c.direction = 'debit' and t.amount > 0) then
    raise exception 'Category "%" does not apply to this direction', c.name;
  end if;
  if p_employee is not null then perform require_admin(); end if;
  update bank_transactions set status = 'classified', category_id = p_category,
    employee_id = p_employee, vendor_id = p_vendor, match_source = p_source, rule_id = p_rule,
    note = coalesce(p_note, note), reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_txn;
  if p_rule is not null then
    update payer_identities set match_count = match_count + 1, last_matched_at = now() where id = p_rule;
  end if;
end $$;

create or replace function public.reset_bank_transaction(p_txn bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_rec bigint; v_client bigint;
begin
  perform require_member();
  select id, client_id into v_rec, v_client from receipts where bank_transaction_id = p_txn;
  if v_rec is not null then
    update tds_credits set receipt_id = null where receipt_id = v_rec;
    delete from receipts where id = v_rec;
  end if;
  update bank_transactions set status = 'unreviewed', client_id = null, category_id = null,
    employee_id = null, vendor_id = null, match_source = null, rule_id = null,
    reviewed_by = null, reviewed_at = null
  where id = p_txn;
  if v_client is not null then perform apply_client_advances(v_client); end if;
end $$;

-- ---------------------------------------------------------------- grants
revoke execute on all functions in schema public from anon;
grant execute on function public.fy_of(date) to authenticated;
grant execute on function public.allocate_receipt(bigint) to authenticated;
grant execute on function public.apply_client_advances(bigint) to authenticated;
grant execute on function public.issue_invoices(bigint[]) to authenticated;
grant execute on function public.cancel_invoice(bigint, text) to authenticated;
grant execute on function public.record_receipt(bigint, date, numeric, text, text, text, bigint, text) to authenticated;
grant execute on function public.delete_receipt(bigint) to authenticated;
grant execute on function public.set_opening_balances(bigint, numeric, numeric, date) to authenticated;
grant execute on function public.record_bank_receipt(bigint, bigint, text, bigint) to authenticated;
grant execute on function public.classify_bank_transaction(bigint, bigint, text, bigint, bigint, bigint, text) to authenticated;
grant execute on function public.reset_bank_transaction(bigint) to authenticated;
