-- pgTAP tenant-isolation suite for Phase 7 banking tables.

begin;

create extension if not exists pgtap with schema extensions;
create schema if not exists tests;

set search_path = public, extensions, tests;

select no_plan();

grant usage on schema extensions to authenticated;
grant usage on schema tests to authenticated;

create or replace function tests.set_user(p_sub uuid, p_email text)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_sub::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_sub, 'email', p_email, 'role', 'authenticated')::text,
    true
  );
end;
$$;

create or replace function tests.create_user(p_id uuid, p_email text)
returns void
language plpgsql
as $$
begin
  insert into auth.users (
    id, email, email_confirmed_at, aud, role,
    raw_app_meta_data, raw_user_meta_data
  ) values (
    p_id, lower(p_email), now(), 'authenticated', 'authenticated',
    '{}'::jsonb, '{}'::jsonb
  )
  on conflict (id) do nothing;
end;
$$;

select tests.create_user('90000000-0000-0000-0000-000000000001', 'owner@banking.test');
select tests.create_user('90000000-0000-0000-0000-000000000002', 'admin@banking.test');
select tests.create_user('90000000-0000-0000-0000-000000000003', 'accountant@banking.test');
select tests.create_user('90000000-0000-0000-0000-000000000004', 'user@banking.test');
select tests.create_user('90000000-0000-0000-0000-000000000005', 'outsider@banking.test');

insert into public.firms (id, name, created_by)
values (
  '91000000-0000-0000-0000-000000000001',
  'Banking Test Firm',
  '90000000-0000-0000-0000-000000000001'
);

insert into public.organizations (id, firm_id, name, created_by)
values
  (
    '92000000-0000-0000-0000-000000000001',
    '91000000-0000-0000-0000-000000000001',
    'Banking Org A',
    '90000000-0000-0000-0000-000000000001'
  ),
  (
    '92000000-0000-0000-0000-000000000002',
    '91000000-0000-0000-0000-000000000001',
    'Banking Org B',
    '90000000-0000-0000-0000-000000000001'
  );

insert into public.memberships (user_id, organization_id, role, created_by)
values
  ('90000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000001', 'firm_owner', '90000000-0000-0000-0000-000000000001'),
  ('90000000-0000-0000-0000-000000000002', '92000000-0000-0000-0000-000000000001', 'org_admin', '90000000-0000-0000-0000-000000000001'),
  ('90000000-0000-0000-0000-000000000003', '92000000-0000-0000-0000-000000000001', 'firm_accountant', '90000000-0000-0000-0000-000000000001'),
  ('90000000-0000-0000-0000-000000000004', '92000000-0000-0000-0000-000000000001', 'org_user', '90000000-0000-0000-0000-000000000001'),
  ('90000000-0000-0000-0000-000000000005', '92000000-0000-0000-0000-000000000002', 'org_user', '90000000-0000-0000-0000-000000000001');

insert into public.accounts (
  id, organization_id, code, name, type, normal_balance, is_postable, is_active
) values
  (
    '93000000-0000-0000-0000-000000000001',
    '92000000-0000-0000-0000-000000000001',
    '1020', 'Bank A', 'asset', 'debit', true, true
  ),
  (
    '93000000-0000-0000-0000-000000000002',
    '92000000-0000-0000-0000-000000000002',
    '1020', 'Bank B', 'asset', 'debit', true, true
  );

insert into public.payment_accounts (
  id, organization_id, name, kind, ledger_account_id, created_by
) values
  (
    '94000000-0000-0000-0000-000000000001',
    '92000000-0000-0000-0000-000000000001',
    'Bank A', 'bank', '93000000-0000-0000-0000-000000000001',
    '90000000-0000-0000-0000-000000000001'
  ),
  (
    '94000000-0000-0000-0000-000000000002',
    '92000000-0000-0000-0000-000000000002',
    'Bank B', 'bank', '93000000-0000-0000-0000-000000000002',
    '90000000-0000-0000-0000-000000000001'
  );

insert into public.fiscal_years (
  id, organization_id, name, start_date, end_date, status, created_by
) values (
  '95000000-0000-0000-0000-000000000001',
  '92000000-0000-0000-0000-000000000001',
  'FY2026', '2026-01-01', '2026-12-31', 'open',
  '90000000-0000-0000-0000-000000000001'
);

insert into public.periods (
  id, organization_id, fiscal_year_id, period_no, start_date, end_date, status
) values (
  '96000000-0000-0000-0000-000000000001',
  '92000000-0000-0000-0000-000000000001',
  '95000000-0000-0000-0000-000000000001',
  1, '2026-01-01', '2026-01-31', 'open'
);

insert into public.journal_entries (
  id, organization_id, fiscal_year_id, period_id, voucher_type, voucher_number,
  entry_date, description, total_debit, total_credit, created_by
) values (
  '97000000-0000-0000-0000-000000000001',
  '92000000-0000-0000-0000-000000000001',
  '95000000-0000-0000-0000-000000000001',
  '96000000-0000-0000-0000-000000000001',
  'journal', 1, '2026-01-05', 'Bank test entry', 10.00, 10.00,
  '90000000-0000-0000-0000-000000000001'
);

insert into public.journal_lines (
  id, entry_id, organization_id, line_no, account_id, debit, credit, description
) values (
  '98000000-0000-0000-0000-000000000001',
  '97000000-0000-0000-0000-000000000001',
  '92000000-0000-0000-0000-000000000001',
  1, '93000000-0000-0000-0000-000000000001', 10.00, 0, 'Bank test line'
);

insert into public.bank_statements (
  id, organization_id, payment_account_id, ledger_account_id,
  period_start, period_end, opening_balance, closing_balance,
  filename, source_hash, column_mapping, line_count, imported_by
) values
  (
    '99000000-0000-0000-0000-000000000001',
    '92000000-0000-0000-0000-000000000001',
    '94000000-0000-0000-0000-000000000001',
    '93000000-0000-0000-0000-000000000001',
    '2026-01-01', '2026-01-31', 0, 10,
    'a.csv', repeat('a', 64), '{}'::jsonb, 1,
    '90000000-0000-0000-0000-000000000001'
  ),
  (
    '99000000-0000-0000-0000-000000000002',
    '92000000-0000-0000-0000-000000000002',
    '94000000-0000-0000-0000-000000000002',
    '93000000-0000-0000-0000-000000000002',
    '2026-01-01', '2026-01-31', 0, 10,
    'b.csv', repeat('b', 64), '{}'::jsonb, 1,
    '90000000-0000-0000-0000-000000000001'
  );

insert into public.bank_statement_lines (
  id, organization_id, statement_id, payment_account_id, line_no,
  transaction_date, description, amount, fingerprint, raw, status
) values
  (
    '9a000000-0000-0000-0000-000000000001',
    '92000000-0000-0000-0000-000000000001',
    '99000000-0000-0000-0000-000000000001',
    '94000000-0000-0000-0000-000000000001',
    1, '2026-01-05', 'Deposit', 10.00, repeat('c', 64), '{}'::jsonb, 'unmatched'
  ),
  (
    '9a000000-0000-0000-0000-000000000002',
    '92000000-0000-0000-0000-000000000002',
    '99000000-0000-0000-0000-000000000002',
    '94000000-0000-0000-0000-000000000002',
    1, '2026-01-05', 'Deposit B', 10.00, repeat('d', 64), '{}'::jsonb, 'unmatched'
  );

insert into public.bank_matches (
  id, organization_id, statement_line_id, journal_line_id, amount, source, created_by
) values (
  '9b000000-0000-0000-0000-000000000001',
  '92000000-0000-0000-0000-000000000001',
  '9a000000-0000-0000-0000-000000000001',
  '98000000-0000-0000-0000-000000000001',
  10.00, 'manual', '90000000-0000-0000-0000-000000000001'
);

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------

select tests.set_user('90000000-0000-0000-0000-000000000002', 'admin@banking.test');
set local role authenticated;
set local search_path = public, extensions, tests;

select is(
  (select count(*)::integer from public.bank_statements where id = '99000000-0000-0000-0000-000000000001'),
  1,
  'org admin can read own bank statement'
);
select is(
  (select count(*)::integer from public.bank_statements where id = '99000000-0000-0000-0000-000000000002'),
  0,
  'org admin cannot read another org bank statement'
);
select is(
  (select count(*)::integer from public.bank_statement_lines where organization_id = '92000000-0000-0000-0000-000000000001'),
  1,
  'org admin can read own statement lines'
);
select is(
  (select count(*)::integer from public.bank_statement_lines where organization_id = '92000000-0000-0000-0000-000000000002'),
  0,
  'org admin cannot read another org statement lines'
);
select is(
  (select count(*)::integer from public.bank_matches where organization_id = '92000000-0000-0000-0000-000000000001'),
  1,
  'org admin can read own bank matches'
);
select is(
  (select count(*)::integer from public.bank_matches where organization_id = '92000000-0000-0000-0000-000000000002'),
  0,
  'org admin cannot read another org bank matches'
);

reset role;

select tests.set_user('90000000-0000-0000-0000-000000000004', 'user@banking.test');
set local role authenticated;
set local search_path = public, extensions, tests;

select is(
  (select count(*)::integer from public.bank_statements where organization_id = '92000000-0000-0000-0000-000000000001'),
  0,
  'org user cannot read bank statements'
);

reset role;

select ok(
  not has_table_privilege('anon', 'public.bank_statements', 'SELECT'),
  'anon cannot select bank statements'
);
select ok(
  not has_table_privilege('authenticated', 'public.bank_statements', 'INSERT'),
  'authenticated cannot insert bank statements directly'
);
select ok(
  not has_table_privilege('authenticated', 'public.bank_statement_lines', 'UPDATE'),
  'authenticated cannot update statement lines directly'
);
select ok(
  not has_table_privilege('authenticated', 'public.bank_matches', 'DELETE'),
  'authenticated cannot delete bank matches directly'
);

-- ---------------------------------------------------------------------------
-- RPC authorization and guards
-- ---------------------------------------------------------------------------

select tests.set_user('90000000-0000-0000-0000-000000000004', 'user@banking.test');
set local role authenticated;
set local search_path = public, extensions, tests;

select throws_ok(
  $$ select public.create_bank_account(
       '92000000-0000-0000-0000-000000000001', 'Denied', '1099'
     ) $$,
  '42501',
  null,
  'org user cannot create a bank account'
);

reset role;

select tests.set_user('90000000-0000-0000-0000-000000000001', 'owner@banking.test');
set local role authenticated;
set local search_path = public, extensions, tests;

select lives_ok(
  $$ select public.create_bank_account(
       '92000000-0000-0000-0000-000000000001', 'New Bank', '1099'
     ) $$,
  'firm owner can create a bank account'
);

reset role;

select throws_ok(
  $$ truncate table public.bank_matches $$,
  'P0001',
  null,
  'bank matches cannot be truncated'
);

select ok(
  exists (
    select 1 from public.audit_log
    where table_name = 'bank_statements'
  ),
  'bank statement changes are audited'
);

select * from finish();
rollback;