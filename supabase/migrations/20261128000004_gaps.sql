-- Round 2: dated fee changes, staff assignment, undoing a statement import,
-- and protection for the categories the database functions rely on.

-- ---------------------------------------------------------------- fee history
-- A fee change applies to billing periods starting on or after effective_month.
create table public.engagement_fee_changes (
  id bigint generated always as identity primary key,
  engagement_id bigint not null references public.engagements (id) on delete cascade,
  effective_month date not null check (extract(day from effective_month) = 1),
  fee numeric(14,2) not null check (fee >= 0),
  note text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (engagement_id, effective_month)
);
alter table public.engagement_fee_changes enable row level security;
create policy member_read on public.engagement_fee_changes for select to authenticated using (public.is_member());
create policy admin_write on public.engagement_fee_changes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.engagement_fee_changes to authenticated;
create trigger engagement_fee_changes_audit after insert or update or delete on public.engagement_fee_changes
  for each row execute function public.audit();

-- ---------------------------------------------------------------- staff assignment
alter table public.clients add column assigned_to uuid references auth.users (id) on delete set null;
create index clients_assigned on public.clients (assigned_to);

-- ---------------------------------------------------------------- categories guard
-- record_bank_receipt looks up 'Client fees' by name, and system categories carry
-- the cash-flow grouping, so they can be renamed only where safe and never deleted.
create or replace function public.guard_category() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.is_system then raise exception 'Built-in categories cannot be deleted'; end if;
    return old;
  end if;
  if old.name = 'Client fees' and (new.name <> old.name or new.direction <> old.direction or new.cash_flow_group <> old.cash_flow_group) then
    raise exception '"Client fees" is used by bank matching and cannot be changed';
  end if;
  return new;
end $$;
create trigger categories_guard before update or delete on public.categories
  for each row execute function public.guard_category();

-- ---------------------------------------------------------------- undo import
-- Deletes a statement import and its rows. Rows already reconciled block the undo
-- unless p_force is true, in which case they are reset first (their receipts removed
-- and client advances re-applied). Returns the stored file path so it can be removed.
create or replace function public.delete_statement_import(p_import bigint, p_force boolean default false)
returns text
language plpgsql security definer set search_path = public as $$
declare v_path text; v_reviewed int; t record;
begin
  perform require_admin();
  select file_path into v_path from statement_imports where id = p_import for update;
  if not found then raise exception 'Import not found'; end if;
  select count(*) into v_reviewed from bank_transactions where import_id = p_import and status <> 'unreviewed';
  if v_reviewed > 0 and not p_force then
    raise exception '% row(s) from this import are already reconciled. Tick "also undo reconciled rows" to remove them too.', v_reviewed;
  end if;
  for t in select id from bank_transactions where import_id = p_import and status <> 'unreviewed' loop
    perform reset_bank_transaction(t.id);
  end loop;
  delete from bank_transactions where import_id = p_import;
  delete from statement_imports where id = p_import;
  return v_path;
end $$;
grant execute on function public.delete_statement_import(bigint, boolean) to authenticated;

create policy admin_delete on public.statement_imports for delete to authenticated using (public.is_admin());
