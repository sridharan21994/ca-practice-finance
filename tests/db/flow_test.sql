-- End-to-end database test. Run with: npm run test:db
\set ON_ERROR_STOP on
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'ca@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'staff@example.com');

do $$ begin
  assert (select role from profiles where id = '00000000-0000-0000-0000-00000000000a') = 'admin', 'first user is admin';
  assert (select role from profiles where id = '00000000-0000-0000-0000-00000000000b') = 'pending', 'second user waits for approval';
end $$;

-- A pending user sees nothing.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
do $$ begin assert (select count(*) from firm_settings) = 0, 'pending user cannot read'; end $$;
reset role;
update profiles set role = 'staff' where id = '00000000-0000-0000-0000-00000000000b';

-- Act as the admin.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);

update firm_settings set invoice_prefix = 'BVN';
insert into invoice_series values ('2026-27', 175);

insert into clients (name, tds_applicable) values ('Gopavaram Narasaiah', false), ('C MART BAZAAR PRIVATE LIMITED', true);
insert into engagements (client_id, service, frequency, fee_per_cycle, start_month)
  select id, 'Accounting and compliance', 'quarterly', 6000, '2026-10-01' from clients where name = 'Gopavaram Narasaiah';
insert into engagements (client_id, service, frequency, fee_per_cycle, start_month)
  select id, 'Accounting and compliance', 'quarterly', 3000, '2026-10-01' from clients where name like 'C MART%';

-- Opening advance of 1000 for Narasaiah, opening due of 500 for C Mart.
select set_opening_balances((select id from clients where name = 'Gopavaram Narasaiah'), 0, 1000, '2026-09-30');
select set_opening_balances((select id from clients where name like 'C MART%'), 500, 0, '2026-09-30');

insert into invoices (client_id, engagement_id, invoice_date, period_start, period_months, description, amount, gst_mode, gst_rate, taxable_value, total)
  select e.client_id, e.id, '2026-11-28', '2026-10-01', 3, e.service, e.fee_per_cycle, 'none', 0, e.fee_per_cycle, e.fee_per_cycle
  from engagements e;

do $$ begin
  begin
    insert into invoices (client_id, engagement_id, invoice_date, period_start, period_months, description, amount, taxable_value, total)
      select client_id, id, '2026-11-28', '2026-10-01', 3, 'dup', 1, 1, 1 from engagements limit 1;
    assert false, 'duplicate period should fail';
  exception when unique_violation then null; end;
end $$;

select invoice_no from issue_invoices(array(select id from invoices where status = 'draft'));

do $$ begin
  assert (select count(*) from invoices where invoice_no in ('BVN/26-27/176', 'BVN/26-27/177')) = 2, 'sequential numbering continues from 175';
  -- Opening advance of 1000 applied to Narasaiah's 6000 invoice.
  assert (select balance from invoice_balances b join invoices i using (id) where i.invoice_no is not null
          and i.client_id = (select id from clients where name = 'Gopavaram Narasaiah')) = 5000, 'advance applied';
end $$;

-- Issued invoices are locked.
do $$ begin
  begin
    update invoices set amount = 1 where invoice_no = 'BVN/26-27/176';
    assert false, 'issued invoice must be locked';
  exception when raise_exception then null; end;
end $$;

-- C Mart: TDS 300 on the quarterly invoice, then cash 3000 pays opening 500 first then the rest.
select record_receipt((select id from clients where name like 'C MART%'), '2026-12-05', 300, 'tds', 'Form 26AS', null,
  (select id from invoices where client_id = (select id from clients where name like 'C MART%') and not is_opening), '194J');
select record_receipt((select id from clients where name like 'C MART%'), '2026-12-06', 3000, 'cash');

do $$ declare c bigint := (select id from clients where name like 'C MART%'); begin
  assert (select outstanding from client_balances where client_id = c) = 200, 'C Mart outstanding 200 after TDS + cash';
  assert (select tds from client_balances where client_id = c) = 300, 'TDS tracked';
end $$;

-- Bank import and receipt with overpayment to advance.
insert into bank_accounts (bank_name, label) values ('ICICI Bank', 'ICICI current');
insert into bank_transactions (bank_account_id, txn_date, narration, amount, dedupe_key, parsed_vpa)
  values ((select id from bank_accounts limit 1), '2026-12-10', 'UPI/628745123/NARASAIAH/narasaiah@upi', 7000, 'k1', 'narasaiah@upi'),
         ((select id from bank_accounts limit 1), '2026-12-11', 'APSPDCL ELECTRICITY', -2100, 'k2', null);
insert into payer_identities (kind, value, client_id) values ('vpa', 'narasaiah@upi', (select id from clients where name = 'Gopavaram Narasaiah'));
select record_bank_receipt((select id from bank_transactions where dedupe_key = 'k1'),
  (select id from clients where name = 'Gopavaram Narasaiah'), 'rule', (select id from payer_identities limit 1));
select classify_bank_transaction((select id from bank_transactions where dedupe_key = 'k2'), (select id from categories where name = 'Electricity'), 'manual');

do $$ declare c bigint := (select id from clients where name = 'Gopavaram Narasaiah'); begin
  assert (select outstanding from client_balances where client_id = c) = 0, 'Narasaiah settled';
  assert (select advance from client_balances where client_id = c) = 2000, 'excess held as advance';
  assert (select match_count from payer_identities limit 1) = 1, 'rule usage counted';
end $$;

-- Cancelling the invoice returns its money to advance; undoing the bank receipt removes it.
select cancel_invoice((select id from invoices where invoice_no = 'BVN/26-27/176'), 'Raised in error');
do $$ declare c bigint := (select id from clients where name = 'Gopavaram Narasaiah'); begin
  assert (select advance from client_balances where client_id = c) = 8000, 'cancelled invoice frees 6000';
end $$;
select reset_bank_transaction((select id from bank_transactions where dedupe_key = 'k1'));
do $$ declare c bigint := (select id from clients where name = 'Gopavaram Narasaiah'); begin
  assert (select advance from client_balances where client_id = c) = 1000, 'bank receipt removed';
  assert (select status from bank_transactions where dedupe_key = 'k1') = 'unreviewed', 'txn back in queue';
end $$;

-- Back-dated invoice in the same FY is refused.
insert into invoices (client_id, invoice_date, description, amount, taxable_value, total)
  values ((select id from clients limit 1), '2026-11-01', 'Back-dated', 100, 100, 100);
do $$ begin
  begin
    perform issue_invoices(array(select id from invoices where description = 'Back-dated'));
    assert false, 'back-dated issue must fail';
  exception when raise_exception then null; end;
end $$;

-- Act as staff: can read clients and record cash, cannot issue invoices, edit fees or see salaries.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
do $$ begin
  assert (select count(*) from clients) = 2, 'staff reads clients';
  begin
    perform issue_invoices(array(select id from invoices where description = 'Back-dated'));
    assert false, 'staff cannot issue';
  exception when insufficient_privilege then null; end;
  update engagements set fee_per_cycle = 1;
  assert (select count(*) from engagements where fee_per_cycle = 1) = 0, 'staff cannot change fees';
  assert (select count(*) from employees) = 0, 'staff sees no employees';
end $$;
select record_receipt((select id from clients where name like 'C MART%'), '2026-12-20', 200, 'cash');

reset role;
do $$ begin
  assert (select outstanding from client_balances where client_id = (select id from clients where name like 'C MART%')) = 0, 'staff cash receipt applied';
  assert (select count(*) from audit_log) > 10, 'audit log written';
end $$;

-- Undo a statement import (admin).
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
insert into statement_imports (bank_account_id, file_name, parser, row_count, new_rows)
  values ((select id from bank_accounts limit 1), 'stmt.csv', 'spreadsheet', 2, 2);
insert into bank_transactions (bank_account_id, import_id, txn_date, narration, amount, dedupe_key)
  values ((select id from bank_accounts limit 1), (select max(id) from statement_imports), '2026-12-15', 'UPI X', 500, 'u1'),
         ((select id from bank_accounts limit 1), (select max(id) from statement_imports), '2026-12-16', 'UPI Y', 700, 'u2');
select record_bank_receipt((select id from bank_transactions where dedupe_key = 'u1'), (select id from clients where name like 'C MART%'), 'manual');
do $$ begin
  begin
    perform delete_statement_import((select max(id) from statement_imports));
    assert false, 'reconciled rows must block undo';
  exception when raise_exception then null; end;
end $$;
select delete_statement_import((select max(id) from statement_imports), true);
do $$ begin
  assert (select count(*) from bank_transactions where dedupe_key in ('u1', 'u2')) = 0, 'import rows removed';
  assert (select count(*) from receipts where reference is null and amount = 500 and method = 'bank') = 0, 'its receipt removed';
end $$;

-- Built-in categories are protected.
do $$ begin
  begin
    update categories set name = 'Fees' where name = 'Client fees';
    assert false, 'Client fees must be protected';
  exception when raise_exception then null; end;
end $$;
reset role;
select 'ALL DATABASE TESTS PASSED' as result;
