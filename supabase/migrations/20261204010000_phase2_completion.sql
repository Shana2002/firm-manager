-- Phase 2 completion: chart-of-accounts templates, opening balances,
-- general ledger, and day book.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Account templates (global, read-only for authenticated)
-- ---------------------------------------------------------------------------

create table public.account_templates (
  id uuid primary key default gen_random_uuid(),
  template_group text not null
    check (template_group in ('general', 'retail', 'salon', 'tours', 'services')),
  code text not null
    check (code = btrim(code) and length(code) between 1 and 32),
  name text not null
    check (length(btrim(name)) between 1 and 200),
  type text not null
    check (type in ('asset', 'liability', 'equity', 'income', 'expense')),
  subtype text,
  parent_code text,
  normal_balance text not null
    check (normal_balance in ('debit', 'credit')),
  is_postable boolean not null default true,
  sort_order integer not null default 0,
  constraint account_templates_group_code_key unique (template_group, code),
  constraint account_templates_parent_fkey
    foreign key (template_group, parent_code)
    references public.account_templates(template_group, code)
    deferrable initially deferred,
  constraint account_templates_type_normal_balance_check check (
    (type in ('asset', 'expense') and normal_balance = 'debit')
    or (type in ('liability', 'equity', 'income') and normal_balance = 'credit')
  )
);

alter table public.account_templates enable row level security;

create policy account_templates_select_authenticated
  on public.account_templates
  for select
  to authenticated
  using (auth.uid() is not null);

revoke all on table public.account_templates
  from public, anon, authenticated, service_role;
grant select on table public.account_templates to authenticated;

insert into public.account_templates (
  template_group, code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
) values
  ('general', '1000', 'Current Assets', 'asset', null, null, 'debit', false, 10),
  ('general', '1500', 'Fixed Assets', 'asset', null, null, 'debit', false, 20),
  ('general', '2000', 'Current Liabilities', 'liability', null, null, 'credit', false, 30),
  ('general', '3000', 'Equity', 'equity', null, null, 'credit', false, 40),
  ('general', '4000', 'Income', 'income', null, null, 'credit', false, 50),
  ('general', '5000', 'Expenses', 'expense', null, null, 'debit', false, 60),
  ('general', '1010', 'Cash', 'asset', null, '1000', 'debit', true, 100),
  ('general', '1020', 'Bank', 'asset', null, '1000', 'debit', true, 110),
  ('general', '1100', 'Accounts Receivable', 'asset', null, '1000', 'debit', true, 120),
  ('general', '1200', 'Inventory', 'asset', null, '1000', 'debit', true, 130),
  ('general', '1510', 'Equipment', 'asset', null, '1500', 'debit', true, 140),
  ('general', '2010', 'Accounts Payable', 'liability', null, '2000', 'credit', true, 200),
  ('general', '2100', 'Tax Payable', 'liability', null, '2000', 'credit', true, 210),
  ('general', '3010', 'Owner Equity', 'equity', null, '3000', 'credit', true, 300),
  ('general', '3020', 'Retained Earnings', 'equity', null, '3000', 'credit', true, 310),
  ('general', '4010', 'Sales Income', 'income', null, '4000', 'credit', true, 400),
  ('general', '4020', 'Service Income', 'income', null, '4000', 'credit', true, 410),
  ('general', '5010', 'Cost of Goods Sold', 'expense', null, '5000', 'debit', true, 500),
  ('general', '6100', 'Rent Expense', 'expense', null, '5000', 'debit', true, 510),
  ('general', '6200', 'Salaries Expense', 'expense', null, '5000', 'debit', true, 520),
  ('general', '6300', 'Utilities Expense', 'expense', null, '5000', 'debit', true, 530),
  ('general', '6900', 'Other Expenses', 'expense', null, '5000', 'debit', true, 540);

insert into public.account_templates (
  template_group, code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
)
select
  'retail', code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
from public.account_templates
where template_group = 'general';

insert into public.account_templates (
  template_group, code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
)
select
  'salon', code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
from public.account_templates
where template_group = 'general';

insert into public.account_templates (
  template_group, code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
)
select
  'tours', code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
from public.account_templates
where template_group = 'general';

insert into public.account_templates (
  template_group, code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
)
select
  'services', code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
from public.account_templates
where template_group = 'general';

insert into public.account_templates (
  template_group, code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
) values
  ('retail', '1210', 'Retail Stock', 'asset', null, '1000', 'debit', true, 150),
  ('retail', '4030', 'Retail Sales', 'income', null, '4000', 'credit', true, 420),
  ('retail', '6340', 'Retail Supplies', 'expense', null, '5000', 'debit', true, 550),
  ('salon', '4040', 'Salon Services', 'income', null, '4000', 'credit', true, 430),
  ('salon', '6310', 'Salon Supplies', 'expense', null, '5000', 'debit', true, 560),
  ('tours', '4050', 'Tour Revenue', 'income', null, '4000', 'credit', true, 440),
  ('tours', '6320', 'Tour Operations', 'expense', null, '5000', 'debit', true, 570),
  ('services', '4060', 'Consulting Revenue', 'income', null, '4000', 'credit', true, 450),
  ('services', '6330', 'Subcontractors', 'expense', null, '5000', 'debit', true, 580);

-- ---------------------------------------------------------------------------
-- Seed a chart of accounts from a template
-- ---------------------------------------------------------------------------

create or replace function public.seed_chart_of_accounts(
  p_org_id uuid,
  p_template_group text default 'general'
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_group text := coalesce(nullif(btrim(p_template_group), ''), 'general');
  v_count bigint;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not app_private.can_manage_accounts(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.organizations o
    join public.firms f on f.id = o.firm_id
    where o.id = p_org_id
      and o.status = 'active'
      and f.status = 'active'
  ) then
    raise exception 'organization or firm is not active'
      using errcode = '22023';
  end if;

  if v_group not in ('general', 'retail', 'salon', 'tours', 'services') then
    raise exception 'unknown account template' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.accounts where organization_id = p_org_id
  ) then
    raise exception 'chart of accounts already exists for this organization'
      using errcode = '23505';
  end if;

  insert into public.accounts (
    organization_id,
    code,
    name,
    type,
    subtype,
    parent_id,
    normal_balance,
    is_postable,
    is_system,
    created_by
  )
  select
    p_org_id,
    t.code,
    t.name,
    t.type,
    t.subtype,
    null,
    t.normal_balance,
    t.is_postable,
    true,
    v_actor
  from public.account_templates t
  where t.template_group = v_group;

  get diagnostics v_count = row_count;

  if v_count = 0 then
    raise exception 'unknown account template' using errcode = '22023';
  end if;

  update public.accounts a
  set parent_id = p.id
  from public.accounts p
  where a.organization_id = p_org_id
    and p.organization_id = p_org_id
    and exists (
      select 1
      from public.account_templates t
      where t.template_group = v_group
        and t.code = a.code
        and t.parent_code = p.code
    );

  return v_count;
end;
$$;

alter function public.seed_chart_of_accounts(uuid, text) owner to postgres;
revoke all on function public.seed_chart_of_accounts(uuid, text)
  from public, anon;
grant execute on function public.seed_chart_of_accounts(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Opening balances
-- ---------------------------------------------------------------------------

create or replace function public.post_opening_balances(
  p_org_id uuid,
  p_fiscal_year_id uuid,
  p_description text default 'Opening balances',
  p_lines jsonb default null
)
returns table (
  entry_id uuid,
  voucher_number bigint,
  total_debit numeric,
  total_credit numeric
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_start date;
  v_status text;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not app_private.can_post_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.organizations o
    join public.firms f on f.id = o.firm_id
    where o.id = p_org_id
      and o.status = 'active'
      and f.status = 'active'
  ) then
    raise exception 'organization or firm is not active'
      using errcode = '22023';
  end if;

  select fy.start_date, fy.status
  into v_start, v_status
  from public.fiscal_years fy
  where fy.id = p_fiscal_year_id
    and fy.organization_id = p_org_id;

  if not found or v_status <> 'open' then
    raise exception 'fiscal year is not open' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.journal_entries je
    where je.organization_id = p_org_id
      and je.fiscal_year_id = p_fiscal_year_id
  ) then
    raise exception 'opening balances must be posted before other entries'
      using errcode = '22023';
  end if;

  return query
  select *
  from public.post_voucher(
    p_org_id,
    'journal',
    v_start,
    coalesce(nullif(btrim(p_description), ''), 'Opening balances'),
    'Opening balances',
    p_lines
  );
end;
$$;

alter function public.post_opening_balances(uuid, uuid, text, jsonb)
  owner to postgres;
revoke all on function public.post_opening_balances(uuid, uuid, text, jsonb)
  from public, anon;
grant execute on function public.post_opening_balances(uuid, uuid, text, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

create or replace function public.general_ledger(
  p_org_id uuid,
  p_account_id uuid,
  p_from date default null,
  p_to date default null
)
returns table (
  entry_id uuid,
  entry_date date,
  voucher_type text,
  voucher_number bigint,
  description text,
  line_no integer,
  debit numeric,
  credit numeric,
  running_balance numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    je.id,
    je.entry_date,
    je.voucher_type,
    je.voucher_number,
    je.description,
    jl.line_no,
    jl.debit,
    jl.credit,
    sum(jl.debit - jl.credit) over (
      order by je.entry_date, je.voucher_type, je.voucher_number, jl.line_no
    ) as running_balance
  from public.journal_lines jl
  join public.journal_entries je on je.id = jl.entry_id
  where jl.organization_id = p_org_id
    and jl.account_id = p_account_id
    and app_private.can_read_journal(p_org_id)
    and (p_from is null or je.entry_date >= p_from)
    and (p_to is null or je.entry_date <= p_to)
  order by je.entry_date, je.voucher_type, je.voucher_number, jl.line_no;
$$;

create or replace function public.day_book(
  p_org_id uuid,
  p_from date default null,
  p_to date default null
)
returns table (
  entry_id uuid,
  entry_date date,
  voucher_type text,
  voucher_number bigint,
  description text,
  reference text,
  total_debit numeric,
  total_credit numeric,
  line_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    je.id,
    je.entry_date,
    je.voucher_type,
    je.voucher_number,
    je.description,
    je.reference,
    je.total_debit,
    je.total_credit,
    count(jl.id) as line_count
  from public.journal_entries je
  left join public.journal_lines jl on jl.entry_id = je.id
  where je.organization_id = p_org_id
    and app_private.can_read_journal(p_org_id)
    and (p_from is null or je.entry_date >= p_from)
    and (p_to is null or je.entry_date <= p_to)
  group by
    je.id,
    je.entry_date,
    je.voucher_type,
    je.voucher_number,
    je.description,
    je.reference,
    je.total_debit,
    je.total_credit
  order by je.entry_date, je.voucher_type, je.voucher_number;
$$;

alter function public.general_ledger(uuid, uuid, date, date)
  owner to postgres;
alter function public.day_book(uuid, date, date)
  owner to postgres;

revoke all on function public.general_ledger(uuid, uuid, date, date)
  from public, anon;
revoke all on function public.day_book(uuid, date, date)
  from public, anon;

grant execute on function public.general_ledger(uuid, uuid, date, date)
  to authenticated;
grant execute on function public.day_book(uuid, date, date)
  to authenticated;

comment on table public.account_templates is
  'Global chart-of-accounts templates. Read-only for authenticated.';
comment on function public.seed_chart_of_accounts(uuid, text) is
  'Create a chart of accounts for an empty organization from a template.';
comment on function public.post_opening_balances(uuid, uuid, text, jsonb) is
  'Post one balanced opening-balance voucher at the start of an empty fiscal year.';
comment on function public.general_ledger(uuid, uuid, date, date) is
  'Account ledger with running balance, scoped to can_read_journal.';
comment on function public.day_book(uuid, date, date) is
  'Entry-level day book, scoped to can_read_journal.';