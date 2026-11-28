-- Row-level security. Staff record collections and reconcile the bank; only the
-- admin changes fees, issues invoices, edits settings or sees salaries.

do $$
declare t text;
begin
  foreach t in array array['profiles', 'firm_settings', 'invoice_series', 'clients', 'engagements', 'invoices',
    'receipts', 'allocations', 'bank_accounts', 'statement_imports', 'categories', 'employees', 'vendors',
    'bank_transactions', 'payer_identities', 'cash_expenses', 'recurring_expenses', 'tds_credits', 'audit_log']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Readable by every signed-in member.
do $$
declare t text;
begin
  foreach t in array array['profiles', 'firm_settings', 'invoice_series', 'clients', 'engagements', 'invoices',
    'receipts', 'allocations', 'bank_accounts', 'statement_imports', 'categories', 'vendors',
    'bank_transactions', 'payer_identities', 'tds_credits']
  loop
    execute format('create policy member_read on public.%I for select to authenticated using (public.is_member())', t);
  end loop;
end $$;

-- Admin-only tables (salaries and cash spending).
do $$
declare t text;
begin
  foreach t in array array['employees', 'cash_expenses', 'recurring_expenses', 'audit_log']
  loop
    execute format('create policy admin_read on public.%I for select to authenticated using (public.is_admin())', t);
  end loop;
  foreach t in array array['employees', 'cash_expenses', 'recurring_expenses']
  loop
    execute format('create policy admin_write on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

-- Admin writes.
do $$
declare t text;
begin
  foreach t in array array['firm_settings', 'invoice_series', 'engagements', 'invoices', 'bank_accounts', 'categories']
  loop
    execute format('create policy admin_insert on public.%I for insert to authenticated with check (public.is_admin())', t);
    execute format('create policy admin_update on public.%I for update to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('create policy admin_delete on public.%I for delete to authenticated using (public.is_admin())', t);
  end loop;
end $$;

-- Everyone can read their own profile (so a pending user can see they await approval).
create policy own_profile on public.profiles for select to authenticated using (id = auth.uid());

create policy admin_update on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Member writes.
create policy member_insert on public.clients for insert to authenticated with check (public.is_member());
create policy member_update on public.clients for update to authenticated using (public.is_member()) with check (public.is_member());
create policy admin_delete on public.clients for delete to authenticated using (public.is_admin());

create policy member_insert on public.statement_imports for insert to authenticated with check (public.is_member());
create policy member_insert on public.bank_transactions for insert to authenticated with check (public.is_member());
create policy admin_delete on public.bank_transactions for delete to authenticated using (public.is_admin());

create policy member_insert on public.vendors for insert to authenticated with check (public.is_member());
create policy member_update on public.vendors for update to authenticated using (public.is_member()) with check (public.is_member());

create policy member_insert on public.payer_identities for insert to authenticated with check (public.is_member());
create policy member_update on public.payer_identities for update to authenticated using (public.is_member()) with check (public.is_member());
create policy admin_delete on public.payer_identities for delete to authenticated using (public.is_admin());

create policy member_insert on public.tds_credits for insert to authenticated with check (public.is_member());
create policy member_update on public.tds_credits for update to authenticated using (public.is_member()) with check (public.is_member());

-- Staff must not see employee names through mappings either.
create policy staff_hide_salary_rules on public.payer_identities as restrictive for select to authenticated
  using (employee_id is null or public.is_admin());

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------- categories
insert into public.categories (name, direction, cash_flow_group, is_system, sort_order) values
  ('Client fees', 'credit', 'fee_receipts', true, 1),
  ('Other professional income', 'credit', 'other_operating_receipts', true, 2),
  ('Staff fee collection', 'credit', 'fee_receipts', true, 3),
  ('Refund / reimbursement', 'credit', 'other_operating_receipts', true, 4),
  ('Interest received', 'credit', 'other_operating_receipts', true, 5),
  ('Self transfer', 'any', 'internal', true, 6),
  ('Friends and family', 'credit', 'financing', true, 7),
  ('Bank loan', 'credit', 'financing', true, 8),
  ('Private loan', 'credit', 'financing', true, 9),
  ('Personal receipt', 'credit', 'owner', true, 10),
  ('Other receipt', 'credit', 'other_operating_receipts', true, 11),
  ('Salary', 'debit', 'staff_costs', true, 20),
  ('Salary advance', 'debit', 'staff_costs', true, 21),
  ('Bonus / incentive', 'debit', 'staff_costs', true, 22),
  ('Staff welfare', 'debit', 'staff_costs', true, 23),
  ('Office rent', 'debit', 'operating_payments', true, 30),
  ('Repairs and maintenance', 'debit', 'operating_payments', true, 31),
  ('Electricity', 'debit', 'operating_payments', true, 32),
  ('Internet and telephone', 'debit', 'operating_payments', true, 33),
  ('Software subscriptions', 'debit', 'operating_payments', true, 34),
  ('ICAI and professional fees', 'debit', 'operating_payments', true, 35),
  ('Courses and seminars', 'debit', 'operating_payments', true, 36),
  ('Stationery, printing and courier', 'debit', 'operating_payments', true, 37),
  ('Travel and fuel', 'debit', 'operating_payments', true, 38),
  ('Bank charges', 'debit', 'operating_payments', true, 39),
  ('Client expenses paid', 'debit', 'operating_payments', true, 40),
  ('Other office expenses', 'debit', 'operating_payments', true, 41),
  ('GST paid', 'debit', 'taxes', true, 50),
  ('TDS paid', 'debit', 'taxes', true, 51),
  ('Income tax paid', 'debit', 'taxes', true, 52),
  ('Computers and equipment', 'debit', 'capital', true, 60),
  ('Furniture', 'debit', 'capital', true, 61),
  ('Loan repayment', 'debit', 'financing', true, 70),
  ('Interest paid', 'debit', 'financing', true, 71),
  ('Drawings / personal', 'debit', 'owner', true, 80),
  ('Unidentified', 'any', 'unclassified', true, 99);

-- ---------------------------------------------------------------- storage
-- Private buckets for original statements and the signature image.
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('statements', 'statements', false)
      on conflict (id) do nothing;
    insert into storage.buckets (id, name, public) values ('branding', 'branding', false)
      on conflict (id) do nothing;
    execute $p$create policy "members read statements" on storage.objects for select to authenticated
      using (bucket_id in ('statements', 'branding') and public.is_member())$p$;
    execute $p$create policy "members upload statements" on storage.objects for insert to authenticated
      with check (bucket_id = 'statements' and public.is_member())$p$;
    execute $p$create policy "admin manages branding" on storage.objects for all to authenticated
      using (bucket_id = 'branding' and public.is_admin()) with check (bucket_id = 'branding' and public.is_admin())$p$;
  end if;
end $$;
