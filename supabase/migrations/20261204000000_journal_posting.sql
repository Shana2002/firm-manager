-- Phase 2: double-entry journal schema and posting engine.
--
-- The database is authoritative for balance, immutability, closed periods,
-- gapless voucher numbers, and tenant isolation. Application code may only
-- call the security-definer RPCs below.

create extension if not exists btree_gist with schema extensions;

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  code text not null
    check (code = btrim(code) and length(code) between 1 and 32),
  name text not null
    check (length(btrim(name)) between 1 and 200),
  type text not null
    check (type in ('asset', 'liability', 'equity', 'income', 'expense')),
  subtype text
    check (subtype is null or length(btrim(subtype)) between 1 and 64),
  parent_id uuid,
  normal_balance text not null
    check (normal_balance in ('debit', 'credit')),
  is_postable boolean not null default true,
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accounts_org_code_key unique (organization_id, code),
  constraint accounts_id_org_key unique (id, organization_id),
  constraint accounts_parent_fkey
    foreign key (parent_id, organization_id)
    references public.accounts(id, organization_id) on delete restrict,
  constraint accounts_type_normal_balance_check check (
    (type in ('asset', 'expense') and normal_balance = 'debit')
    or (type in ('liability', 'equity', 'income') and normal_balance = 'credit')
  )
);

create table public.fiscal_years (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  name text not null
    check (length(btrim(name)) between 1 and 100),
  start_date date not null,
  end_date date not null,
  status text not null default 'open'
    check (status in ('open', 'closed')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fiscal_years_id_org_key unique (id, organization_id),
  constraint fiscal_years_dates_check check (end_date >= start_date),
  constraint fiscal_years_no_overlap exclude using gist (
    organization_id with =,
    daterange(start_date, end_date, '[]') with &&
  )
);

create table public.periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  fiscal_year_id uuid not null,
  period_no smallint not null check (period_no between 1 and 12),
  start_date date not null,
  end_date date not null,
  status text not null default 'open'
    check (status in ('open', 'closed')),
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint periods_id_org_key unique (id, organization_id),
  constraint periods_id_fy_org_key unique (id, fiscal_year_id, organization_id),
  constraint periods_org_fy_no_key unique (organization_id, fiscal_year_id, period_no),
  constraint periods_fy_fkey
    foreign key (fiscal_year_id, organization_id)
    references public.fiscal_years(id, organization_id) on delete cascade,
  constraint periods_dates_check check (end_date >= start_date),
  constraint periods_no_overlap exclude using gist (
    organization_id with =,
    fiscal_year_id with =,
    daterange(start_date, end_date, '[]') with &&
  ),
  constraint periods_closed_check check (
    (status = 'open' and closed_at is null and closed_by is null)
    or (status = 'closed' and closed_at is not null)
  )
);

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  fiscal_year_id uuid not null,
  period_id uuid not null,
  voucher_type text not null
    check (voucher_type in ('payment', 'receipt', 'journal', 'contra')),
  voucher_number bigint not null check (voucher_number > 0),
  entry_date date not null,
  description text not null
    check (length(btrim(description)) between 1 and 500),
  reference text
    check (reference is null or length(reference) <= 100),
  total_debit numeric(14, 2) not null check (total_debit > 0),
  total_credit numeric(14, 2) not null check (total_credit > 0),
  reversal_of_entry_id uuid,
  posted_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint journal_entries_org_voucher_key
    unique (organization_id, voucher_type, fiscal_year_id, voucher_number),
  constraint journal_entries_id_org_key unique (id, organization_id),
  constraint journal_entries_period_fkey
    foreign key (period_id, fiscal_year_id, organization_id)
    references public.periods(id, fiscal_year_id, organization_id)
    on delete restrict,
  constraint journal_entries_reversal_fkey
    foreign key (reversal_of_entry_id, organization_id)
    references public.journal_entries(id, organization_id)
    on delete restrict,
  constraint journal_entries_balanced_totals check (total_debit = total_credit)
);

create unique index journal_entries_reversal_unique
  on public.journal_entries (reversal_of_entry_id)
  where reversal_of_entry_id is not null;

create table public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null,
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  line_no integer not null check (line_no > 0),
  account_id uuid not null,
  debit numeric(14, 2) not null default 0 check (debit >= 0),
  credit numeric(14, 2) not null default 0 check (credit >= 0),
  description text
    check (description is null or length(description) <= 500),
  created_at timestamptz not null default now(),
  constraint journal_lines_entry_line_key unique (entry_id, line_no),
  constraint journal_lines_entry_fkey
    foreign key (entry_id, organization_id)
    references public.journal_entries(id, organization_id) on delete restrict,
  constraint journal_lines_account_fkey
    foreign key (account_id, organization_id)
    references public.accounts(id, organization_id) on delete restrict,
  constraint journal_lines_one_side_check check (
    (debit > 0 and credit = 0)
    or (credit > 0 and debit = 0)
  )
);

create table public.number_sequences (
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  voucher_type text not null
    check (voucher_type in ('payment', 'receipt', 'journal', 'contra')),
  fiscal_year_id uuid not null,
  next_number bigint not null default 1 check (next_number > 0),
  updated_at timestamptz not null default now(),
  primary key (organization_id, voucher_type, fiscal_year_id),
  constraint number_sequences_fy_fkey
    foreign key (fiscal_year_id, organization_id)
    references public.fiscal_years(id, organization_id) on delete cascade
);

create table public.period_balances (
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  period_id uuid not null,
  account_id uuid not null,
  debit_total numeric(14, 2) not null default 0 check (debit_total >= 0),
  credit_total numeric(14, 2) not null default 0 check (credit_total >= 0),
  updated_at timestamptz not null default now(),
  primary key (period_id, account_id),
  constraint period_balances_period_fkey
    foreign key (period_id, organization_id)
    references public.periods(id, organization_id) on delete cascade,
  constraint period_balances_account_fkey
    foreign key (account_id, organization_id)
    references public.accounts(id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index accounts_org_parent_idx
  on public.accounts (organization_id, parent_id);
create index fiscal_years_org_start_idx
  on public.fiscal_years (organization_id, start_date);
create index periods_org_fy_start_idx
  on public.periods (organization_id, fiscal_year_id, start_date);
create index journal_entries_org_period_date_idx
  on public.journal_entries (organization_id, period_id, entry_date);
create index journal_entries_org_date_idx
  on public.journal_entries (organization_id, entry_date);
create index journal_lines_org_account_entry_idx
  on public.journal_lines (organization_id, account_id, entry_id);
create index journal_lines_entry_idx
  on public.journal_lines (entry_id);
create index period_balances_org_period_idx
  on public.period_balances (organization_id, period_id);

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.can_read_journal(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_org_role(
      target_org_id,
      array['firm_accountant', 'org_admin']::text[]
    )
    or app_private.is_firm_owner_of_org(target_org_id);
$$;

create or replace function app_private.can_post_journal(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_org_role(
      target_org_id,
      array['firm_accountant']::text[]
    )
    or app_private.is_firm_owner_of_org(target_org_id);
$$;

create or replace function app_private.can_manage_accounts(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.can_post_journal(target_org_id);
$$;

create or replace function app_private.can_reopen_period(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.is_firm_owner_of_org(target_org_id);
$$;

alter function app_private.can_read_journal(uuid) owner to postgres;
alter function app_private.can_post_journal(uuid) owner to postgres;
alter function app_private.can_manage_accounts(uuid) owner to postgres;
alter function app_private.can_reopen_period(uuid) owner to postgres;

revoke all on function app_private.can_read_journal(uuid) from public, anon;
revoke all on function app_private.can_post_journal(uuid) from public, anon;
revoke all on function app_private.can_manage_accounts(uuid) from public, anon;
revoke all on function app_private.can_reopen_period(uuid) from public, anon;

grant execute on function app_private.can_read_journal(uuid) to authenticated;
grant execute on function app_private.can_post_journal(uuid) to authenticated;
grant execute on function app_private.can_manage_accounts(uuid) to authenticated;
grant execute on function app_private.can_reopen_period(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.accounts enable row level security;
alter table public.fiscal_years enable row level security;
alter table public.periods enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security;
alter table public.number_sequences enable row level security;
alter table public.period_balances enable row level security;

create policy accounts_select_journal
  on public.accounts
  for select
  to authenticated
  using (app_private.can_read_journal(organization_id));

create policy accounts_tenant_guard
  on public.accounts
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy fiscal_years_select_journal
  on public.fiscal_years
  for select
  to authenticated
  using (app_private.can_read_journal(organization_id));

create policy fiscal_years_tenant_guard
  on public.fiscal_years
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy periods_select_journal
  on public.periods
  for select
  to authenticated
  using (app_private.can_read_journal(organization_id));

create policy periods_tenant_guard
  on public.periods
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy journal_entries_select_journal
  on public.journal_entries
  for select
  to authenticated
  using (app_private.can_read_journal(organization_id));

create policy journal_entries_tenant_guard
  on public.journal_entries
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy journal_lines_select_journal
  on public.journal_lines
  for select
  to authenticated
  using (app_private.can_read_journal(organization_id));

create policy journal_lines_tenant_guard
  on public.journal_lines
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy period_balances_select_journal
  on public.period_balances
  for select
  to authenticated
  using (app_private.can_read_journal(organization_id));

create policy period_balances_tenant_guard
  on public.period_balances
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

-- number_sequences intentionally has no policies and no authenticated grants.

-- ---------------------------------------------------------------------------
-- Table grants
-- ---------------------------------------------------------------------------

revoke all on table public.accounts
  from public, anon, authenticated, service_role;
revoke all on table public.fiscal_years
  from public, anon, authenticated, service_role;
revoke all on table public.periods
  from public, anon, authenticated, service_role;
revoke all on table public.journal_entries
  from public, anon, authenticated, service_role;
revoke all on table public.journal_lines
  from public, anon, authenticated, service_role;
revoke all on table public.number_sequences
  from public, anon, authenticated, service_role;
revoke all on table public.period_balances
  from public, anon, authenticated, service_role;

grant select on table public.accounts to authenticated;
grant select on table public.fiscal_years to authenticated;
grant select on table public.periods to authenticated;
grant select on table public.journal_entries to authenticated;
grant select on table public.journal_lines to authenticated;
grant select on table public.period_balances to authenticated;

-- Audit history and journal internals are not writable by the Supabase
-- service_role either; use the posting RPCs or the database owner.
revoke all on table public.audit_log from service_role;
revoke all on sequence public.audit_log_id_seq from service_role;


-- ---------------------------------------------------------------------------
-- Integrity triggers
-- ---------------------------------------------------------------------------

create or replace function app_private.prevent_account_cycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.parent_id is null then
    return new;
  end if;

  if new.parent_id = new.id then
    raise exception 'an account cannot be its own parent'
      using errcode = 'P0001';
  end if;

  if exists (
    with recursive ancestors as (
      select a.id, a.parent_id
      from public.accounts a
      where a.id = new.parent_id
      union all
      select a.id, a.parent_id
      from public.accounts a
      join ancestors p on a.id = p.parent_id
    )
    select 1
    from ancestors
    where id = new.id
  ) then
    raise exception 'account hierarchy cycle detected'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create or replace function app_private.validate_period_dates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start date;
  v_end date;
begin
  select fy.start_date, fy.end_date
  into v_start, v_end
  from public.fiscal_years fy
  where fy.id = new.fiscal_year_id
    and fy.organization_id = new.organization_id;

  if not found then
    raise exception 'fiscal year not found'
      using errcode = '23503';
  end if;

  if new.start_date < v_start
     or new.end_date > v_end
     or new.end_date < new.start_date then
    raise exception 'period dates fall outside the fiscal year'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create or replace function app_private.journal_entry_period_open()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_start date;
  v_end date;
  v_fiscal_year_status text;
  v_org_status text;
  v_firm_status text;
begin
  select p.status, p.start_date, p.end_date, fy.status, o.status, f.status
  into v_status, v_start, v_end, v_fiscal_year_status, v_org_status, v_firm_status
  from public.periods p
  join public.fiscal_years fy
    on fy.id = p.fiscal_year_id
   and fy.organization_id = p.organization_id
  join public.organizations o on o.id = p.organization_id
  join public.firms f on f.id = o.firm_id
  where p.id = new.period_id
    and p.fiscal_year_id = new.fiscal_year_id
    and p.organization_id = new.organization_id
  for share of p;

  if not found then
    raise exception 'invalid period'
      using errcode = 'P0001';
  end if;

  if v_status <> 'open'
     or v_fiscal_year_status <> 'open'
     or v_org_status <> 'active'
     or v_firm_status <> 'active' then
    raise exception 'period, fiscal year, or organization is not open'
      using errcode = 'P0001';
  end if;

  if new.entry_date < v_start or new.entry_date > v_end then
    raise exception 'entry date is outside the period'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create or replace function app_private.journal_line_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period_status text;
  v_fiscal_year_status text;
  v_org_status text;
  v_firm_status text;
  v_is_postable boolean;
  v_is_active boolean;
begin
  select p.status, fy.status, o.status, f.status
  into v_period_status, v_fiscal_year_status, v_org_status, v_firm_status
  from public.journal_entries je
  join public.periods p on p.id = je.period_id
  join public.fiscal_years fy
    on fy.id = p.fiscal_year_id
   and fy.organization_id = p.organization_id
  join public.organizations o on o.id = p.organization_id
  join public.firms f on f.id = o.firm_id
  where je.id = new.entry_id
    and je.organization_id = new.organization_id
  for share of p;

  if not found then
    raise exception 'journal entry not found'
      using errcode = 'P0001';
  end if;

  if v_period_status <> 'open'
     or v_fiscal_year_status <> 'open'
     or v_org_status <> 'active'
     or v_firm_status <> 'active' then
    raise exception 'period, fiscal year, or organization is not open'
      using errcode = 'P0001';
  end if;

  select a.is_postable, a.is_active
  into v_is_postable, v_is_active
  from public.accounts a
  where a.id = new.account_id
    and a.organization_id = new.organization_id;

  if not found or not v_is_postable or not v_is_active then
    raise exception 'account is not postable'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create or replace function app_private.prevent_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'truncate is not allowed on journal/audit tables'
    using errcode = 'P0001';
end;
$$;

create or replace function app_private.journal_entry_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Allow the auth.users FK's ON DELETE SET NULL to clear created_by.
  -- No other delta is permitted on a posted entry.
  if tg_op = 'UPDATE'
     and old.created_by is not null
     and new.created_by is null
     and (pg_catalog.to_jsonb(new) - 'created_by')
       = (pg_catalog.to_jsonb(old) - 'created_by') then
    return new;
  end if;

  raise exception 'posted journal entries are immutable'
    using errcode = 'P0001';
end;
$$;

create or replace function app_private.journal_line_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'posted journal lines are immutable'
    using errcode = 'P0001';
end;
$$;

create or replace function app_private.assert_entry_balanced()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry_id uuid;
  v_count bigint;
  v_debit numeric;
  v_credit numeric;
  v_total_debit numeric(14, 2);
  v_total_credit numeric(14, 2);
begin
  if tg_table_name = 'journal_entries' then
    v_entry_id := case when tg_op = 'DELETE' then old.id else new.id end;
  else
    v_entry_id := case when tg_op = 'DELETE' then old.entry_id else new.entry_id end;
  end if;

  select count(*), coalesce(sum(jl.debit), 0), coalesce(sum(jl.credit), 0)
  into v_count, v_debit, v_credit
  from public.journal_lines jl
  where jl.entry_id = v_entry_id;

  if v_count < 2 then
    raise exception 'journal entry must have at least two lines'
      using errcode = 'P0001';
  end if;

  select je.total_debit, je.total_credit
  into v_total_debit, v_total_credit
  from public.journal_entries je
  where je.id = v_entry_id;

  if v_total_debit is null then
    raise exception 'journal entry not found'
      using errcode = 'P0001';
  end if;

  if v_debit <> v_credit
     or v_debit <> v_total_debit
     or v_credit <> v_total_credit then
    raise exception 'journal entry is not balanced'
      using errcode = 'P0001';
  end if;

  return null;
end;
$$;

create or replace function app_private.assert_period_balance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry_id uuid;
  v_period_id uuid;
  v_organization_id uuid;
  v_account_id uuid;
  v_debit numeric;
  v_credit numeric;
  v_balance_debit numeric(14, 2);
  v_balance_credit numeric(14, 2);
begin
  v_entry_id := case when tg_op = 'DELETE' then old.entry_id else new.entry_id end;
  v_account_id := case when tg_op = 'DELETE' then old.account_id else new.account_id end;

  select je.period_id, je.organization_id
  into v_period_id, v_organization_id
  from public.journal_entries je
  where je.id = v_entry_id;

  if not found then
    return null;
  end if;

  select coalesce(sum(jl.debit), 0), coalesce(sum(jl.credit), 0)
  into v_debit, v_credit
  from public.journal_lines jl
  join public.journal_entries je on je.id = jl.entry_id
  where je.period_id = v_period_id
    and je.organization_id = v_organization_id
    and jl.account_id = v_account_id;

  select pb.debit_total, pb.credit_total
  into v_balance_debit, v_balance_credit
  from public.period_balances pb
  where pb.period_id = v_period_id
    and pb.account_id = v_account_id;

  if v_balance_debit is null
     or v_balance_debit <> v_debit
     or v_balance_credit <> v_credit then
    raise exception 'period_balances is out of sync'
      using errcode = 'P0001';
  end if;

  return null;
end;
$$;


create or replace function app_private.validate_period_balance_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_debit numeric;
  v_credit numeric;
  v_line_count bigint;
begin
  if tg_op = 'DELETE' then
    select count(*)
    into v_line_count
    from public.journal_lines jl
    join public.journal_entries je on je.id = jl.entry_id
    where je.period_id = old.period_id
      and jl.account_id = old.account_id
      and jl.organization_id = old.organization_id;

    if v_line_count > 0 then
      raise exception 'period_balances row is required while journal lines exist'
        using errcode = 'P0001';
    end if;

    return null;
  end if;

  select coalesce(sum(jl.debit), 0), coalesce(sum(jl.credit), 0)
  into v_debit, v_credit
  from public.journal_lines jl
  join public.journal_entries je on je.id = jl.entry_id
  where je.period_id = new.period_id
    and jl.account_id = new.account_id
    and jl.organization_id = new.organization_id;

  if new.debit_total <> v_debit or new.credit_total <> v_credit then
    raise exception 'period_balances does not match journal lines'
      using errcode = 'P0001';
  end if;

  return null;
end;
$$;

create or replace function app_private.validate_reversal_header()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_original public.journal_entries%rowtype;
begin
  if new.reversal_of_entry_id is null then
    return new;
  end if;

  if new.reversal_of_entry_id = new.id then
    raise exception 'an entry cannot reverse itself'
      using errcode = 'P0001';
  end if;

  select je.* into v_original
  from public.journal_entries je
  where je.id = new.reversal_of_entry_id;

  if not found then
    raise exception 'original entry not found'
      using errcode = 'P0001';
  end if;

  if v_original.organization_id <> new.organization_id then
    raise exception 'reversal crosses organizations'
      using errcode = 'P0001';
  end if;

  if new.entry_date < v_original.entry_date then
    raise exception 'reversal date precedes the original entry'
      using errcode = 'P0001';
  end if;

  if new.total_debit <> v_original.total_debit
     or new.total_credit <> v_original.total_credit then
    raise exception 'reversal totals do not match the original entry'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create or replace function app_private.assert_reversal_mirror()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mismatches bigint;
begin
  if new.reversal_of_entry_id is null then
    return null;
  end if;

  select count(*)
  into v_mismatches
  from (
    (
      select account_id, debit, credit
      from public.journal_lines
      where entry_id = new.reversal_of_entry_id
      except all
      select account_id, credit, debit
      from public.journal_lines
      where entry_id = new.id
    )
    union all
    (
      select account_id, credit, debit
      from public.journal_lines
      where entry_id = new.id
      except all
      select account_id, debit, credit
      from public.journal_lines
      where entry_id = new.reversal_of_entry_id
    )
  ) mismatches;

  if v_mismatches > 0 then
    raise exception 'reversal lines do not mirror the original entry'
      using errcode = 'P0001';
  end if;

  return null;
end;
$$;

create or replace function app_private.audit_journal_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_org uuid;
  v_firm uuid;
  v_record_id text;
  v_old jsonb;
  v_new jsonb;
begin
  v_actor := auth.uid();

  if tg_op = 'DELETE' then
    v_org := old.organization_id;
    v_record_id := old.id::text;
    v_old := pg_catalog.to_jsonb(old);
    v_new := null;
  elsif tg_op = 'INSERT' then
    v_org := new.organization_id;
    v_record_id := new.id::text;
    v_old := null;
    v_new := pg_catalog.to_jsonb(new);
  else
    v_org := new.organization_id;
    v_record_id := new.id::text;
    v_old := pg_catalog.to_jsonb(old);
    v_new := pg_catalog.to_jsonb(new);
  end if;

  select o.firm_id into v_firm
  from public.organizations o
  where o.id = v_org;

  insert into public.audit_log (
    firm_id,
    organization_id,
    table_name,
    record_id,
    operation,
    actor_id,
    old_data,
    new_data,
    occurred_at,
    txid
  ) values (
    v_firm,
    v_org,
    tg_table_name,
    v_record_id,
    tg_op,
    v_actor,
    v_old,
    v_new,
    clock_timestamp(),
    txid_current()
  );

  return null;
end;
$$;

alter function app_private.prevent_account_cycle() owner to postgres;
alter function app_private.validate_period_dates() owner to postgres;
alter function app_private.journal_entry_period_open() owner to postgres;
alter function app_private.prevent_truncate() owner to postgres;
alter function app_private.journal_line_guard() owner to postgres;
alter function app_private.assert_entry_balanced() owner to postgres;
alter function app_private.assert_period_balance() owner to postgres;
alter function app_private.validate_period_balance_write() owner to postgres;
alter function app_private.validate_reversal_header() owner to postgres;
alter function app_private.assert_reversal_mirror() owner to postgres;
alter function app_private.audit_journal_change() owner to postgres;

revoke all on function app_private.prevent_account_cycle() from public, anon;
revoke all on function app_private.validate_period_dates() from public, anon;
revoke all on function app_private.journal_entry_period_open() from public, anon;
revoke all on function app_private.prevent_truncate() from public, anon;
revoke all on function app_private.journal_line_guard() from public, anon;
revoke all on function app_private.journal_entry_immutable() from public, anon;
revoke all on function app_private.journal_line_immutable() from public, anon;
revoke all on function app_private.assert_entry_balanced() from public, anon;
revoke all on function app_private.assert_period_balance() from public, anon;
revoke all on function app_private.validate_period_balance_write() from public, anon;
revoke all on function app_private.validate_reversal_header() from public, anon;
revoke all on function app_private.assert_reversal_mirror() from public, anon;
revoke all on function app_private.audit_journal_change() from public, anon;

create trigger accounts_set_updated_at
  before update on public.accounts
  for each row execute function app_private.set_updated_at();

create trigger accounts_prevent_cycle
  before insert or update on public.accounts
  for each row execute function app_private.prevent_account_cycle();

create trigger fiscal_years_set_updated_at
  before update on public.fiscal_years
  for each row execute function app_private.set_updated_at();

create trigger periods_set_updated_at
  before update on public.periods
  for each row execute function app_private.set_updated_at();

create trigger periods_validate_dates
  before insert or update on public.periods
  for each row execute function app_private.validate_period_dates();

create trigger journal_entries_period_open
  before insert on public.journal_entries
  for each row execute function app_private.journal_entry_period_open();

create trigger journal_entries_immutable
  before update or delete on public.journal_entries
  for each row execute function app_private.journal_entry_immutable();

create trigger journal_lines_guard
  before insert on public.journal_lines
  for each row execute function app_private.journal_line_guard();

create trigger journal_lines_immutable
  before update or delete on public.journal_lines
  for each row execute function app_private.journal_line_immutable();

create trigger number_sequences_set_updated_at
  before update on public.number_sequences
  for each row execute function app_private.set_updated_at();

create trigger period_balances_set_updated_at
  before update on public.period_balances
  for each row execute function app_private.set_updated_at();

create trigger period_balances_validate_write
  after insert or update or delete on public.period_balances
  for each row execute function app_private.validate_period_balance_write();

create trigger journal_entries_reversal_header
  before insert on public.journal_entries
  for each row execute function app_private.validate_reversal_header();

create constraint trigger journal_entries_balanced
  after insert or update on public.journal_entries
  deferrable initially deferred
  for each row execute function app_private.assert_entry_balanced();

create constraint trigger journal_entries_reversal_mirror
  after insert or update on public.journal_entries
  deferrable initially deferred
  for each row execute function app_private.assert_reversal_mirror();

create constraint trigger journal_lines_balanced
  after insert or update or delete on public.journal_lines
  deferrable initially deferred
  for each row execute function app_private.assert_entry_balanced();

create constraint trigger journal_lines_period_balanced
  after insert or update or delete on public.journal_lines
  deferrable initially deferred
  for each row execute function app_private.assert_period_balance();

create trigger accounts_no_truncate
  before truncate on public.accounts
  for each statement execute function app_private.prevent_truncate();

create trigger fiscal_years_no_truncate
  before truncate on public.fiscal_years
  for each statement execute function app_private.prevent_truncate();

create trigger periods_no_truncate
  before truncate on public.periods
  for each statement execute function app_private.prevent_truncate();

create trigger journal_entries_no_truncate
  before truncate on public.journal_entries
  for each statement execute function app_private.prevent_truncate();

create trigger journal_lines_no_truncate
  before truncate on public.journal_lines
  for each statement execute function app_private.prevent_truncate();

create trigger number_sequences_no_truncate
  before truncate on public.number_sequences
  for each statement execute function app_private.prevent_truncate();

create trigger period_balances_no_truncate
  before truncate on public.period_balances
  for each statement execute function app_private.prevent_truncate();

create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function app_private.prevent_truncate();

create trigger accounts_audit
  after insert or update or delete on public.accounts
  for each row execute function app_private.audit_journal_change();

create trigger fiscal_years_audit
  after insert or update or delete on public.fiscal_years
  for each row execute function app_private.audit_journal_change();

create trigger periods_audit
  after insert or update or delete on public.periods
  for each row execute function app_private.audit_journal_change();

create trigger journal_entries_audit
  after insert or update or delete on public.journal_entries
  for each row execute function app_private.audit_journal_change();

create trigger journal_lines_audit
  after insert or update or delete on public.journal_lines
  for each row execute function app_private.audit_journal_change();

-- ---------------------------------------------------------------------------
-- Setup and posting RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_account(
  p_org_id uuid,
  p_code text,
  p_name text,
  p_type text,
  p_subtype text default null,
  p_parent_id uuid default null,
  p_is_postable boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_normal_balance text;
  v_parent_org uuid;
  v_account_id uuid;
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

  if p_type is null
     or p_type not in ('asset', 'liability', 'equity', 'income', 'expense') then
    raise exception 'invalid account type' using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_code, ''))) = 0
     or length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'account code and name are required'
      using errcode = '22023';
  end if;

  v_normal_balance := case
    when p_type in ('asset', 'expense') then 'debit'
    else 'credit'
  end;

  if p_parent_id is not null then
    select a.organization_id into v_parent_org
    from public.accounts a
    where a.id = p_parent_id;

    if v_parent_org is null or v_parent_org <> p_org_id then
      raise exception 'parent account is not in this organization'
        using errcode = '42501';
    end if;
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
    created_by
  ) values (
    p_org_id,
    btrim(p_code),
    btrim(p_name),
    p_type,
    nullif(btrim(coalesce(p_subtype, '')), ''),
    p_parent_id,
    v_normal_balance,
    coalesce(p_is_postable, true),
    v_actor
  )
  returning id into v_account_id;

  return v_account_id;
end;
$$;

create or replace function public.create_fiscal_year(
  p_org_id uuid,
  p_name text,
  p_start_date date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_fiscal_year_id uuid;
  v_period_start date;
  v_period_end date;
  v_i integer;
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

  if p_start_date is null
     or p_start_date <> date_trunc('month', p_start_date)::date then
    raise exception 'fiscal year must start on the first of a month'
      using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'fiscal year name is required' using errcode = '22023';
  end if;

  insert into public.fiscal_years (
    organization_id,
    name,
    start_date,
    end_date,
    created_by
  ) values (
    p_org_id,
    btrim(p_name),
    p_start_date,
    (p_start_date + interval '1 year - 1 day')::date,
    v_actor
  )
  returning id into v_fiscal_year_id;

  for v_i in 0..11 loop
    v_period_start := (p_start_date + make_interval(months => v_i))::date;
    v_period_end := (v_period_start + interval '1 month - 1 day')::date;

    insert into public.periods (
      organization_id,
      fiscal_year_id,
      period_no,
      start_date,
      end_date
    ) values (
      p_org_id,
      v_fiscal_year_id,
      (v_i + 1)::smallint,
      v_period_start,
      v_period_end
    );
  end loop;

  return v_fiscal_year_id;
end;
$$;

create or replace function public.close_period(p_period_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid;
  v_status text;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select p.organization_id, p.status
  into v_org, v_status
  from public.periods p
  where p.id = p_period_id
  for update;

  if not found then
    raise exception 'period not found' using errcode = '42501';
  end if;

  if not app_private.can_post_journal(v_org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_status = 'closed' then
    return;
  end if;

  update public.periods
  set status = 'closed',
      closed_at = clock_timestamp(),
      closed_by = v_actor
  where id = p_period_id;
end;
$$;

create or replace function public.reopen_period(p_period_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid;
  v_status text;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select p.organization_id, p.status
  into v_org, v_status
  from public.periods p
  where p.id = p_period_id
  for update;

  if not found then
    raise exception 'period not found' using errcode = '42501';
  end if;

  if not app_private.can_reopen_period(v_org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_status = 'open' then
    return;
  end if;

  update public.periods
  set status = 'open',
      closed_at = null,
      closed_by = null
  where id = p_period_id;
end;
$$;

create or replace function public.post_voucher(
  p_org_id uuid,
  p_voucher_type text,
  p_entry_date date,
  p_description text,
  p_reference text,
  p_lines jsonb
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
  v_line jsonb;
  v_line_count integer;
  v_line_no integer := 0;
  v_account_id uuid;
  v_debit numeric(14, 2);
  v_credit numeric(14, 2);
  v_total_debit numeric := 0;
  v_total_credit numeric := 0;
  v_period_id uuid;
  v_fiscal_year_id uuid;
  v_period_status text;
  v_fiscal_year_status text;
  v_period_start date;
  v_period_end date;
  v_voucher_number bigint;
  v_entry_id uuid;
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

  if p_voucher_type is null
     or p_voucher_type not in ('payment', 'receipt', 'journal', 'contra') then
    raise exception 'invalid voucher type' using errcode = '22023';
  end if;

  if p_entry_date is null then
    raise exception 'entry date is required' using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_description, ''))) = 0
     or length(p_description) > 500 then
    raise exception 'invalid description' using errcode = '22023';
  end if;

  if p_reference is not null and length(p_reference) > 100 then
    raise exception 'reference is too long' using errcode = '22023';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'lines must be a JSON array' using errcode = '22023';
  end if;

  v_line_count := jsonb_array_length(p_lines);

  if v_line_count < 2 or v_line_count > 200 then
    raise exception 'a voucher must have between 2 and 200 lines'
      using errcode = '22023';
  end if;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if coalesce(jsonb_typeof(v_line), 'missing') <> 'object'
       or coalesce(jsonb_typeof(v_line -> 'account_id'), 'missing') <> 'string'
       or coalesce(jsonb_typeof(v_line -> 'debit'), 'missing') <> 'string'
       or coalesce(jsonb_typeof(v_line -> 'credit'), 'missing') <> 'string' then
      raise exception 'invalid journal line shape'
        using errcode = '22023';
    end if;

    if (v_line ->> 'debit') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$'
       or (v_line ->> 'credit') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$' then
      raise exception 'invalid money format'
        using errcode = '22023';
    end if;

    v_account_id := (v_line ->> 'account_id')::uuid;
    v_debit := (v_line ->> 'debit')::numeric(14, 2);
    v_credit := (v_line ->> 'credit')::numeric(14, 2);

    if not ((v_debit > 0 and v_credit = 0)
      or (v_credit > 0 and v_debit = 0)) then
      raise exception 'each line must debit or credit, not both'
        using errcode = '22023';
    end if;

    if not exists (
      select 1
      from public.accounts a
      where a.id = v_account_id
        and a.organization_id = p_org_id
        and a.is_postable
        and a.is_active
    ) then
      raise exception 'account is not postable in this organization'
        using errcode = '22023';
    end if;

    v_total_debit := v_total_debit + v_debit;
    v_total_credit := v_total_credit + v_credit;
  end loop;

  if v_total_debit = 0 or v_total_debit <> v_total_credit then
    raise exception 'voucher is not balanced' using errcode = '22023';
  end if;

  if v_total_debit > 999999999999.99 then
    raise exception 'voucher total exceeds numeric(14,2)'
      using errcode = '22003';
  end if;

  select p.id, p.fiscal_year_id, p.status, fy.status, p.start_date, p.end_date
  into v_period_id, v_fiscal_year_id, v_period_status,
       v_fiscal_year_status, v_period_start, v_period_end
  from public.periods p
  join public.fiscal_years fy
    on fy.id = p.fiscal_year_id
   and fy.organization_id = p.organization_id
  where p.organization_id = p_org_id
    and p.start_date <= p_entry_date
    and p.end_date >= p_entry_date
  for share of p;

  if not found then
    raise exception 'no period covers the entry date'
      using errcode = '22023';
  end if;

  if v_period_status <> 'open' or v_fiscal_year_status <> 'open' then
    raise exception 'period or fiscal year is closed' using errcode = '22023';
  end if;

  if p_entry_date < v_period_start or p_entry_date > v_period_end then
    raise exception 'entry date is outside the period'
      using errcode = '22023';
  end if;

  insert into public.number_sequences (
    organization_id,
    voucher_type,
    fiscal_year_id,
    next_number
  ) values (
    p_org_id,
    p_voucher_type,
    v_fiscal_year_id,
    1
  )
  on conflict (organization_id, voucher_type, fiscal_year_id)
  do nothing;

  select ns.next_number into v_voucher_number
  from public.number_sequences ns
  where ns.organization_id = p_org_id
    and ns.voucher_type = p_voucher_type
    and ns.fiscal_year_id = v_fiscal_year_id
  for update;

  update public.number_sequences
  set next_number = v_voucher_number + 1
  where organization_id = p_org_id
    and voucher_type = p_voucher_type
    and fiscal_year_id = v_fiscal_year_id;

  insert into public.journal_entries (
    organization_id,
    fiscal_year_id,
    period_id,
    voucher_type,
    voucher_number,
    entry_date,
    description,
    reference,
    total_debit,
    total_credit,
    created_by
  ) values (
    p_org_id,
    v_fiscal_year_id,
    v_period_id,
    p_voucher_type,
    v_voucher_number,
    p_entry_date,
    btrim(p_description),
    nullif(btrim(coalesce(p_reference, '')), ''),
    v_total_debit,
    v_total_credit,
    v_actor
  )
  returning id into v_entry_id;

  v_line_no := 0;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_line_no := v_line_no + 1;

    insert into public.journal_lines (
      entry_id,
      organization_id,
      line_no,
      account_id,
      debit,
      credit,
      description
    ) values (
      v_entry_id,
      p_org_id,
      v_line_no,
      (v_line ->> 'account_id')::uuid,
      (v_line ->> 'debit')::numeric(14, 2),
      (v_line ->> 'credit')::numeric(14, 2),
      nullif(btrim(coalesce(v_line ->> 'description', '')), '')
    );
  end loop;

  insert into public.period_balances (
    organization_id,
    period_id,
    account_id,
    debit_total,
    credit_total,
    updated_at
  )
  select
    p_org_id,
    v_period_id,
    s.account_id,
    s.debit_total,
    s.credit_total,
    clock_timestamp()
  from (
    select
      (line ->> 'account_id')::uuid as account_id,
      sum((line ->> 'debit')::numeric(14, 2)) as debit_total,
      sum((line ->> 'credit')::numeric(14, 2)) as credit_total
    from jsonb_array_elements(p_lines) line
    group by 1
    order by 1
  ) s
  on conflict (period_id, account_id) do update
  set debit_total = public.period_balances.debit_total + excluded.debit_total,
      credit_total = public.period_balances.credit_total + excluded.credit_total,
      updated_at = clock_timestamp();

  return query
  select v_entry_id, v_voucher_number, v_total_debit, v_total_credit;
end;
$$;

create or replace function public.reverse_entry(
  p_entry_id uuid,
  p_reversal_date date default current_date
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
  v_original public.journal_entries%rowtype;
  v_reversal_date date;
  v_period_id uuid;
  v_fiscal_year_id uuid;
  v_period_status text;
  v_fiscal_year_status text;
  v_voucher_number bigint;
  v_new_entry_id uuid;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select je.* into v_original
  from public.journal_entries je
  where je.id = p_entry_id
  for update;

  if not found then
    raise exception 'journal entry not found' using errcode = '42501';
  end if;

  if not app_private.can_post_journal(v_original.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.organizations o
    join public.firms f on f.id = o.firm_id
    where o.id = v_original.organization_id
      and o.status = 'active'
      and f.status = 'active'
  ) then
    raise exception 'organization or firm is not active'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.journal_entries r
    where r.reversal_of_entry_id = p_entry_id
  ) then
    raise exception 'entry has already been reversed'
      using errcode = '23505';
  end if;

  v_reversal_date := coalesce(p_reversal_date, current_date);

  if v_reversal_date < v_original.entry_date then
    raise exception 'reversal date precedes the original entry'
      using errcode = '22023';
  end if;

  select p.id, p.fiscal_year_id, p.status, fy.status
  into v_period_id, v_fiscal_year_id, v_period_status, v_fiscal_year_status
  from public.periods p
  join public.fiscal_years fy
    on fy.id = p.fiscal_year_id
   and fy.organization_id = p.organization_id
  where p.organization_id = v_original.organization_id
    and p.start_date <= v_reversal_date
    and p.end_date >= v_reversal_date
  for share of p;

  if not found then
    raise exception 'no period covers the reversal date'
      using errcode = '22023';
  end if;

  if v_period_status <> 'open' or v_fiscal_year_status <> 'open' then
    raise exception 'period or fiscal year is closed' using errcode = '22023';
  end if;

  insert into public.number_sequences (
    organization_id,
    voucher_type,
    fiscal_year_id,
    next_number
  ) values (
    v_original.organization_id,
    v_original.voucher_type,
    v_fiscal_year_id,
    1
  )
  on conflict (organization_id, voucher_type, fiscal_year_id)
  do nothing;

  select ns.next_number into v_voucher_number
  from public.number_sequences ns
  where ns.organization_id = v_original.organization_id
    and ns.voucher_type = v_original.voucher_type
    and ns.fiscal_year_id = v_fiscal_year_id
  for update;

  update public.number_sequences
  set next_number = v_voucher_number + 1
  where organization_id = v_original.organization_id
    and voucher_type = v_original.voucher_type
    and fiscal_year_id = v_fiscal_year_id;

  insert into public.journal_entries (
    organization_id,
    fiscal_year_id,
    period_id,
    voucher_type,
    voucher_number,
    entry_date,
    description,
    reference,
    total_debit,
    total_credit,
    reversal_of_entry_id,
    created_by
  ) values (
    v_original.organization_id,
    v_fiscal_year_id,
    v_period_id,
    v_original.voucher_type,
    v_voucher_number,
    v_reversal_date,
    'Reversal of ' || v_original.voucher_type || ' #' || v_original.voucher_number,
    null,
    v_original.total_debit,
    v_original.total_credit,
    p_entry_id,
    v_actor
  )
  returning id into v_new_entry_id;

  insert into public.journal_lines (
    entry_id,
    organization_id,
    line_no,
    account_id,
    debit,
    credit,
    description
  )
  select
    v_new_entry_id,
    v_original.organization_id,
    (row_number() over (order by jl.line_no))::integer,
    jl.account_id,
    jl.credit,
    jl.debit,
    jl.description
  from public.journal_lines jl
  where jl.entry_id = p_entry_id;

  insert into public.period_balances (
    organization_id,
    period_id,
    account_id,
    debit_total,
    credit_total,
    updated_at
  )
  select
    v_original.organization_id,
    v_period_id,
    s.account_id,
    s.credit_total,
    s.debit_total,
    clock_timestamp()
  from (
    select
      jl.account_id,
      sum(jl.debit) as debit_total,
      sum(jl.credit) as credit_total
    from public.journal_lines jl
    where jl.entry_id = p_entry_id
    group by jl.account_id
    order by jl.account_id
  ) s
  on conflict (period_id, account_id) do update
  set debit_total = public.period_balances.debit_total + excluded.debit_total,
      credit_total = public.period_balances.credit_total + excluded.credit_total,
      updated_at = clock_timestamp();

  return query
  select v_new_entry_id, v_voucher_number,
         v_original.total_debit, v_original.total_credit;
end;
$$;

create or replace function public.trial_balance(
  p_org_id uuid,
  p_from date default null,
  p_to date default null
)
returns table (
  account_id uuid,
  account_code text,
  account_name text,
  debit_total numeric,
  credit_total numeric,
  balance numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    a.id,
    a.code,
    a.name,
    coalesce(sum(jl.debit) filter (
      where (p_from is null or je.entry_date >= p_from)
        and (p_to is null or je.entry_date <= p_to)
    ), 0) as debit_total,
    coalesce(sum(jl.credit) filter (
      where (p_from is null or je.entry_date >= p_from)
        and (p_to is null or je.entry_date <= p_to)
    ), 0) as credit_total,
    coalesce(sum(jl.debit) filter (
      where (p_from is null or je.entry_date >= p_from)
        and (p_to is null or je.entry_date <= p_to)
    ), 0)
    - coalesce(sum(jl.credit) filter (
      where (p_from is null or je.entry_date >= p_from)
        and (p_to is null or je.entry_date <= p_to)
    ), 0) as balance
  from public.accounts a
  left join public.journal_lines jl
    on jl.account_id = a.id
   and jl.organization_id = a.organization_id
  left join public.journal_entries je on je.id = jl.entry_id
  where a.organization_id = p_org_id
    and app_private.can_read_journal(p_org_id)
  group by a.id, a.code, a.name
  order by a.code;
$$;

-- ---------------------------------------------------------------------------
-- RPC ownership and grants
-- ---------------------------------------------------------------------------

alter function public.create_account(uuid, text, text, text, text, uuid, boolean)
  owner to postgres;
alter function public.create_fiscal_year(uuid, text, date)
  owner to postgres;
alter function public.close_period(uuid) owner to postgres;
alter function public.reopen_period(uuid) owner to postgres;
alter function public.post_voucher(uuid, text, date, text, text, jsonb)
  owner to postgres;
alter function public.reverse_entry(uuid, date) owner to postgres;
alter function public.trial_balance(uuid, date, date) owner to postgres;

revoke all on function public.create_account(uuid, text, text, text, text, uuid, boolean)
  from public, anon;
revoke all on function public.create_fiscal_year(uuid, text, date)
  from public, anon;
revoke all on function public.close_period(uuid) from public, anon;
revoke all on function public.reopen_period(uuid) from public, anon;
revoke all on function public.post_voucher(uuid, text, date, text, text, jsonb)
  from public, anon;
revoke all on function public.reverse_entry(uuid, date) from public, anon;
revoke all on function public.trial_balance(uuid, date, date)
  from public, anon;

grant execute on function public.create_account(uuid, text, text, text, text, uuid, boolean)
  to authenticated;
grant execute on function public.create_fiscal_year(uuid, text, date)
  to authenticated;
grant execute on function public.close_period(uuid) to authenticated;
grant execute on function public.reopen_period(uuid) to authenticated;
grant execute on function public.post_voucher(uuid, text, date, text, text, jsonb)
  to authenticated;
grant execute on function public.reverse_entry(uuid, date) to authenticated;
grant execute on function public.trial_balance(uuid, date, date) to authenticated;

comment on table public.journal_entries is
  'Posted journal entries. Immutable; corrections are reversal entries.';
comment on table public.journal_lines is
  'Journal lines. Direct writes are denied; posting RPC only.';
comment on table public.number_sequences is
  'Gapless per-org/voucher-type/fiscal-year counters. RPC-only.';
comment on table public.period_balances is
  'Derived period account totals maintained by the posting engine.';