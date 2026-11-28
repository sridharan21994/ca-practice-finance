-- CA Practice Finance: core schema (all phases).
-- Money is numeric(14,2) in rupees. Bank amounts are signed: credit > 0, debit < 0.

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------- users
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  role text not null default 'pending' check (role in ('admin', 'staff', 'pending')),
  created_at timestamptz not null default now()
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin', 'staff'));
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

-- The first account to sign up becomes the admin. Later sign-ups wait as 'pending'
-- until the admin approves them, so an open sign-up page cannot expose client data.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    case when exists (select 1 from profiles) then 'pending' else 'admin' end
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- settings
create table public.firm_settings (
  id int primary key default 1 check (id = 1),
  firm_name text not null default 'Your firm name',
  address text not null default '',
  phone text not null default '',
  email text not null default '',
  state_code text not null default '37',
  state_name text not null default 'Andhra Pradesh',
  gstin text,
  pan text,
  gst_registered boolean not null default false,
  gst_rate numeric(5,2) not null default 18,
  invoice_prefix text not null default 'INV',
  invoice_number_pad int not null default 3 check (invoice_number_pad between 1 and 6),
  default_sac text not null default '998222',
  bank_name text,
  bank_account_no text,
  bank_ifsc text,
  bank_account_holder text,
  signature_path text,
  signatory_label text not null default 'Authorized Signatory',
  invoice_footer text,
  updated_at timestamptz not null default now()
);
insert into public.firm_settings (id) values (1);

-- Last invoice number used per financial year, e.g. ('2026-27', 175).
create table public.invoice_series (
  fy text primary key check (fy ~ '^\d{4}-\d{2}$'),
  last_number int not null default 0 check (last_number >= 0)
);

-- ---------------------------------------------------------------- clients
create table public.clients (
  id bigint generated always as identity primary key,
  code text unique,
  name text not null check (length(trim(name)) > 0),
  address text,
  phone text,
  email text,
  gstin text,
  pan text,
  tan text,
  state_code text,
  state_name text,
  tds_applicable boolean not null default false,
  status text not null default 'active' check (status in ('active', 'inactive')),
  opening_outstanding numeric(14,2) not null default 0 check (opening_outstanding >= 0),
  opening_advance numeric(14,2) not null default 0 check (opening_advance >= 0),
  opening_as_of date,
  opening_locked boolean not null default false,
  notes text,
  legacy_id text unique,
  created_at timestamptz not null default now()
);
create index clients_name_trgm on public.clients using gin (name gin_trgm_ops);

create or replace function public.set_client_code() returns trigger language plpgsql as $$
begin
  if new.code is null then new.code := 'CL-' || lpad(new.id::text, 4, '0'); end if;
  return new;
end $$;
create trigger clients_code before insert on public.clients
  for each row execute function public.set_client_code();

create table public.engagements (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  service text not null default 'Professional services',
  sac text,
  frequency text not null check (frequency in ('monthly', 'quarterly', 'yearly', 'one_time')),
  fee_per_cycle numeric(14,2) not null check (fee_per_cycle >= 0),
  start_month date not null check (extract(day from start_month) = 1),
  end_month date check (end_month is null or extract(day from end_month) = 1),
  active boolean not null default true,
  legacy_ref text unique,
  created_at timestamptz not null default now()
);
create index engagements_client on public.engagements (client_id);

-- ---------------------------------------------------------------- invoices
create table public.invoices (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id),
  engagement_id bigint references public.engagements (id),
  status text not null default 'draft' check (status in ('draft', 'issued', 'cancelled')),
  is_opening boolean not null default false,
  invoice_no text unique,
  fy text,
  invoice_date date not null,
  period_start date,
  period_months int check (period_months is null or period_months > 0),
  description text not null,
  sac text,
  amount numeric(14,2) not null check (amount >= 0),
  gst_mode text not null default 'none' check (gst_mode in ('none', 'exclusive', 'inclusive')),
  gst_rate numeric(5,2) not null default 0,
  taxable_value numeric(14,2) not null,
  cgst numeric(14,2) not null default 0,
  sgst numeric(14,2) not null default 0,
  igst numeric(14,2) not null default 0,
  total numeric(14,2) not null check (total >= 0),
  place_of_supply text,
  cancel_reason text,
  issued_at timestamptz,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  legacy_id text unique,
  check (round(taxable_value + cgst + sgst + igst, 2) = total),
  check (status <> 'issued' or is_opening or invoice_no is not null)
);
create index invoices_client on public.invoices (client_id, invoice_date);
-- One live invoice per engagement and billing period.
create unique index invoices_one_per_period on public.invoices (engagement_id, period_start)
  where status <> 'cancelled' and engagement_id is not null;
create unique index invoices_one_opening on public.invoices (client_id) where is_opening;

-- ---------------------------------------------------------------- receipts
-- A receipt is money (or a TDS credit) received from a client. Allocations
-- tie receipts to invoices; whatever is not allocated is the client's advance.
create table public.receipts (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id),
  receipt_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  method text not null check (method in ('bank', 'cash', 'cheque', 'tds', 'opening_advance', 'adjustment')),
  bank_transaction_id bigint unique,
  reference text,
  note text,
  tds_section text,
  tds_fy text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  legacy_id text unique,
  check (method <> 'tds' or coalesce(trim(reference), '') <> '' or coalesce(trim(note), '') <> '')
);
create index receipts_client on public.receipts (client_id, receipt_date);

create table public.allocations (
  id bigint generated always as identity primary key,
  receipt_id bigint not null references public.receipts (id) on delete cascade,
  invoice_id bigint not null references public.invoices (id),
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now()
);
create index allocations_invoice on public.allocations (invoice_id);
create index allocations_receipt on public.allocations (receipt_id);

-- Never allocate more than a receipt holds or more than an invoice is worth.
create or replace function public.check_allocation() returns trigger
language plpgsql as $$
declare r_amt numeric; r_client bigint; i_total numeric; i_client bigint; i_status text;
begin
  select amount, client_id into r_amt, r_client from receipts where id = new.receipt_id;
  select total, client_id, status into i_total, i_client, i_status from invoices where id = new.invoice_id;
  if r_client <> i_client then raise exception 'Receipt and invoice belong to different clients'; end if;
  if i_status <> 'issued' then raise exception 'Only issued invoices can receive payments'; end if;
  if (select coalesce(sum(amount), 0) from allocations where receipt_id = new.receipt_id and id <> new.id) + new.amount > r_amt then
    raise exception 'Allocation exceeds receipt amount';
  end if;
  if (select coalesce(sum(amount), 0) from allocations where invoice_id = new.invoice_id and id <> new.id) + new.amount > i_total then
    raise exception 'Allocation exceeds invoice total';
  end if;
  return new;
end $$;
create trigger allocations_check before insert or update on public.allocations
  for each row execute function public.check_allocation();

-- ---------------------------------------------------------------- banking
create table public.bank_accounts (
  id bigint generated always as identity primary key,
  bank_name text not null,
  label text not null unique,
  account_last4 text check (account_last4 is null or account_last4 ~ '^\d{4}$'),
  ifsc text,
  is_fee_account boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.statement_imports (
  id bigint generated always as identity primary key,
  bank_account_id bigint not null references public.bank_accounts (id),
  file_name text not null,
  file_path text,
  parser text not null,
  period_from date,
  period_to date,
  row_count int not null,
  new_rows int not null,
  balance_verified boolean not null default false,
  imported_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.categories (
  id bigint generated always as identity primary key,
  name text not null unique,
  direction text not null check (direction in ('credit', 'debit', 'any')),
  cash_flow_group text not null check (cash_flow_group in (
    'fee_receipts', 'other_operating_receipts', 'operating_payments', 'staff_costs',
    'taxes', 'capital', 'financing', 'owner', 'internal', 'unclassified')),
  is_system boolean not null default false,
  sort_order int not null default 100
);

create table public.employees (
  id bigint generated always as identity primary key,
  code text unique,
  name text not null,
  phone text,
  monthly_salary numeric(14,2) not null default 0 check (monthly_salary >= 0),
  joined_on date,
  left_on date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create or replace function public.set_employee_code() returns trigger language plpgsql as $$
begin
  if new.code is null then new.code := 'EMP-' || lpad(new.id::text, 3, '0'); end if;
  return new;
end $$;
create trigger employees_code before insert on public.employees
  for each row execute function public.set_employee_code();

create table public.vendors (
  id bigint generated always as identity primary key,
  name text not null unique,
  default_category_id bigint references public.categories (id),
  created_at timestamptz not null default now()
);

create table public.bank_transactions (
  id bigint generated always as identity primary key,
  bank_account_id bigint not null references public.bank_accounts (id),
  import_id bigint references public.statement_imports (id),
  txn_date date not null,
  narration text not null,
  amount numeric(14,2) not null check (amount <> 0),
  balance numeric(14,2),
  reference text,
  dedupe_key text not null unique,
  parsed_vpa text,
  parsed_name text,
  status text not null default 'unreviewed' check (status in ('unreviewed', 'matched', 'classified')),
  client_id bigint references public.clients (id),
  category_id bigint references public.categories (id),
  employee_id bigint references public.employees (id),
  vendor_id bigint references public.vendors (id),
  match_source text check (match_source in ('rule', 'manual')),
  rule_id bigint,
  note text,
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'matched' or (client_id is not null and amount > 0)),
  check (status <> 'classified' or category_id is not null)
);
create index bank_txn_account_date on public.bank_transactions (bank_account_id, txn_date);
create index bank_txn_status on public.bank_transactions (status);
create index bank_txn_vpa on public.bank_transactions (parsed_vpa);

alter table public.receipts
  add constraint receipts_bank_txn_fk foreign key (bank_transaction_id)
  references public.bank_transactions (id) on delete restrict;

-- Learned mappings: a payer identity (UPI ID, account, name or keyword) that
-- points at a client, employee, vendor or category.
create table public.payer_identities (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('vpa', 'account', 'name', 'keyword')),
  value text not null check (length(value) >= 3),
  direction text not null default 'credit' check (direction in ('credit', 'debit')),
  client_id bigint references public.clients (id) on delete cascade,
  employee_id bigint references public.employees (id) on delete cascade,
  vendor_id bigint references public.vendors (id) on delete cascade,
  category_id bigint references public.categories (id),
  active boolean not null default true,
  match_count int not null default 0,
  last_matched_at timestamptz,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (kind, value, direction),
  check (num_nonnulls(client_id, category_id) >= 1),
  check (direction = 'debit' or employee_id is null)
);
alter table public.bank_transactions
  add constraint bank_txn_rule_fk foreign key (rule_id) references public.payer_identities (id) on delete set null;

-- Cash spent outside the bank (petty cash, cash salary).
create table public.cash_expenses (
  id bigint generated always as identity primary key,
  expense_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  category_id bigint not null references public.categories (id),
  employee_id bigint references public.employees (id),
  vendor_id bigint references public.vendors (id),
  note text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.recurring_expenses (
  id bigint generated always as identity primary key,
  name text not null,
  category_id bigint not null references public.categories (id),
  employee_id bigint references public.employees (id),
  vendor_id bigint references public.vendors (id),
  expected_amount numeric(14,2) not null check (expected_amount > 0),
  frequency text not null default 'monthly' check (frequency in ('monthly', 'quarterly', 'yearly')),
  start_month date not null default date_trunc('month', current_date)::date,
  due_day int not null default 5 check (due_day between 1 and 28),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Form 26AS / AIS TDS lines imported from TRACES or the income tax portal.
create table public.tds_credits (
  id bigint generated always as identity primary key,
  fy text not null,
  deductor_name text not null,
  tan text,
  section text,
  transaction_date date,
  amount_paid numeric(14,2),
  tds_amount numeric(14,2) not null,
  status text,
  client_id bigint references public.clients (id),
  receipt_id bigint references public.receipts (id) on delete set null,
  dedupe_key text not null unique,
  imported_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- audit
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  table_name text not null,
  row_id text,
  action text not null,
  before jsonb,
  after jsonb
);
create index audit_log_row on public.audit_log (table_name, row_id);

create or replace function public.audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log (user_id, table_name, row_id, action, before, after)
  values (
    auth.uid(), tg_table_name,
    coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id', ''),
    lower(tg_op),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['clients', 'engagements', 'invoices', 'receipts', 'payer_identities',
                           'firm_settings', 'invoice_series', 'employees', 'bank_accounts', 'cash_expenses']
  loop
    execute format('create trigger %I_audit after insert or update or delete on public.%I
                    for each row execute function public.audit()', t, t);
  end loop;
end $$;
