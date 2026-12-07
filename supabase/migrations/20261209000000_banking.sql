-- Phase 7: bank statements, CSV staging, matching, and reconciliation.
--
-- Bank statement lines are staging metadata only. Any new accounting fact is
-- created through public.post_voucher; journal tables remain immutable.

set search_path = public, extensions;

-- Composite FK target for bank_matches.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'journal_lines_id_org_key'
      and conrelid = 'public.journal_lines'::regclass
  ) then
    alter table public.journal_lines
      add constraint journal_lines_id_org_key unique (id, organization_id);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.bank_statements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  payment_account_id uuid not null,
  ledger_account_id uuid not null,
  period_start date not null,
  period_end date not null,
  opening_balance numeric(14, 2) not null,
  closing_balance numeric(14, 2) not null,
  filename text not null check (length(btrim(filename)) between 1 and 255),
  source_hash text not null check (source_hash ~ '^[0-9a-f]{64}$'),
  column_mapping jsonb not null default '{}'::jsonb,
  line_count integer not null default 0 check (line_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  status text not null default 'imported'
    check (status in ('imported', 'reconciled')),
  imported_by uuid references auth.users(id) on delete set null,
  imported_at timestamptz not null default now(),
  reconciled_by uuid references auth.users(id) on delete set null,
  reconciled_at timestamptz,
  book_opening_balance numeric(14, 2),
  book_closing_balance numeric(14, 2),
  cleared_balance numeric(14, 2),
  difference numeric(14, 2),
  difference_acknowledged boolean not null default false,
  reconciliation_note text
    check (reconciliation_note is null or length(reconciliation_note) <= 2000),
  reconciliation_summary jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bank_statements_id_org_key unique (id, organization_id),
  constraint bank_statements_source_key
    unique (organization_id, payment_account_id, source_hash),
  constraint bank_statements_period_check check (period_end >= period_start),
  constraint bank_statements_payment_account_fkey
    foreign key (payment_account_id, organization_id)
    references public.payment_accounts(id, organization_id) on delete restrict,
  constraint bank_statements_ledger_fkey
    foreign key (ledger_account_id, organization_id)
    references public.accounts(id, organization_id) on delete restrict
);

create index bank_statements_org_account_idx
  on public.bank_statements (organization_id, payment_account_id, period_end desc);

create table public.bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  statement_id uuid not null,
  payment_account_id uuid not null,
  line_no integer not null check (line_no > 0),
  transaction_date date not null,
  description text not null
    check (length(btrim(description)) between 1 and 1000),
  reference text check (reference is null or length(reference) <= 500),
  amount numeric(14, 2) not null check (amount <> 0),
  balance numeric(14, 2),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  raw jsonb not null default '{}'::jsonb,
  status text not null default 'unmatched'
    check (status in ('unmatched', 'partially_matched', 'matched', 'ignored')),
  ignored_reason text
    check (ignored_reason is null or length(btrim(ignored_reason)) between 1 and 500),
  ignored_by uuid references auth.users(id) on delete set null,
  ignored_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bank_statement_lines_id_org_key unique (id, organization_id),
  constraint bank_statement_lines_line_key unique (statement_id, line_no),
  constraint bank_statement_lines_fingerprint_key unique (statement_id, fingerprint),
  constraint bank_statement_lines_statement_fkey
    foreign key (statement_id, organization_id)
    references public.bank_statements(id, organization_id) on delete cascade,
  constraint bank_statement_lines_payment_account_fkey
    foreign key (payment_account_id, organization_id)
    references public.payment_accounts(id, organization_id) on delete restrict
);

create index bank_statement_lines_org_fingerprint_idx
  on public.bank_statement_lines (organization_id, payment_account_id, fingerprint);
create index bank_statement_lines_statement_status_idx
  on public.bank_statement_lines (statement_id, status, line_no);
create index bank_statement_lines_date_idx
  on public.bank_statement_lines (organization_id, transaction_date);

create table public.bank_matches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  statement_line_id uuid not null,
  journal_line_id uuid not null,
  amount numeric(14, 2) not null check (amount > 0),
  source text not null default 'manual'
    check (source in ('auto', 'manual', 'created')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint bank_matches_id_org_key unique (id, organization_id),
  constraint bank_matches_pair_key unique (statement_line_id, journal_line_id),
  constraint bank_matches_line_fkey
    foreign key (statement_line_id, organization_id)
    references public.bank_statement_lines(id, organization_id) on delete cascade,
  constraint bank_matches_journal_line_fkey
    foreign key (journal_line_id, organization_id)
    references public.journal_lines(id, organization_id) on delete restrict
);

create index bank_matches_line_idx
  on public.bank_matches (statement_line_id);
create index bank_matches_journal_line_idx
  on public.bank_matches (journal_line_id);

-- ---------------------------------------------------------------------------
-- Balance and status helpers
-- ---------------------------------------------------------------------------

create or replace function public.bank_book_balance(
  p_organization_id uuid,
  p_payment_account_id uuid,
  p_as_of date
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_balance numeric;
begin
  if auth.uid() is null or not app_private.can_read_journal(p_organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select coalesce(sum(jl.debit - jl.credit), 0)::numeric(14, 2)
  into v_balance
  from public.payment_accounts pa
  join public.journal_lines jl
    on jl.organization_id = pa.organization_id
   and jl.account_id = pa.ledger_account_id
  join public.journal_entries je
    on je.id = jl.entry_id and je.organization_id = jl.organization_id
  where pa.id = p_payment_account_id
    and pa.organization_id = p_organization_id
    and je.entry_date <= p_as_of;

  return coalesce(v_balance, 0);
end;
$$;

alter function public.bank_book_balance(uuid, uuid, date) owner to postgres;
revoke all on function public.bank_book_balance(uuid, uuid, date) from public, anon;
grant execute on function public.bank_book_balance(uuid, uuid, date) to authenticated;

create or replace function app_private.recompute_bank_line_status(p_line_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.bank_statement_lines%rowtype;
  v_matched numeric;
  v_status text;
begin
  select l.* into v_line
  from public.bank_statement_lines l
  where l.id = p_line_id
  for update;

  if not found then
    return;
  end if;

  if v_line.status = 'ignored' then
    return;
  end if;

  select coalesce(sum(m.amount), 0)::numeric(14, 2)
  into v_matched
  from public.bank_matches m
  where m.statement_line_id = p_line_id;

  if v_matched > abs(v_line.amount) then
    raise exception 'bank match exceeds statement line amount'
      using errcode = '55000';
  end if;

  v_status := case
    when v_matched = 0 then 'unmatched'
    when v_matched = abs(v_line.amount) then 'matched'
    else 'partially_matched'
  end;

  update public.bank_statement_lines
  set status = v_status
  where id = p_line_id;
end;
$$;

alter function app_private.recompute_bank_line_status(uuid) owner to postgres;
revoke all on function app_private.recompute_bank_line_status(uuid) from public, anon;

create or replace function app_private.bank_match_status_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.recompute_bank_line_status(
    case when tg_op = 'DELETE' then old.statement_line_id else new.statement_line_id end
  );
  return null;
end;
$$;

alter function app_private.bank_match_status_trigger() owner to postgres;
revoke all on function app_private.bank_match_status_trigger() from public, anon;

create or replace function app_private.guard_bank_match_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.bank_statement_lines%rowtype;
  v_statement public.bank_statements%rowtype;
  v_journal_line public.journal_lines%rowtype;
  v_entry public.journal_entries%rowtype;
  v_line_matched numeric;
  v_journal_matched numeric;
  v_side numeric;
begin
  select l.* into v_line
  from public.bank_statement_lines l
  where l.id = new.statement_line_id
  for update;

  if not found then
    raise exception 'statement line not found' using errcode = '42501';
  end if;

  select s.* into v_statement
  from public.bank_statements s
  where s.id = v_line.statement_id
  for share;

  if v_statement.status <> 'imported' then
    raise exception 'reconciled statement cannot be changed' using errcode = '55000';
  end if;

  if v_line.status = 'ignored' then
    raise exception 'ignored statement line cannot be matched' using errcode = '55000';
  end if;

  select jl.* into v_journal_line
  from public.journal_lines jl
  where jl.id = new.journal_line_id
    and jl.organization_id = v_line.organization_id
    and jl.account_id = v_statement.ledger_account_id
  for share;

  if not found then
    raise exception 'journal line is not a bank line for this statement'
      using errcode = '22023';
  end if;

  select je.* into v_entry
  from public.journal_entries je
  where je.id = v_journal_line.entry_id
    and je.organization_id = v_journal_line.organization_id
  for share;

  if v_entry.reversal_of_entry_id is not null then
    raise exception 'reversal entries cannot be matched' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.journal_entries r
    where r.reversal_of_entry_id = v_entry.id
  ) then
    raise exception 'reversed entries cannot be matched' using errcode = '55000';
  end if;

  v_side := case when v_line.amount > 0 then v_journal_line.debit else v_journal_line.credit end;

  if v_side <= 0 then
    raise exception 'journal line direction does not match the statement line'
      using errcode = '22023';
  end if;

  select coalesce(sum(m.amount), 0)::numeric(14, 2)
  into v_line_matched
  from public.bank_matches m
  where m.statement_line_id = new.statement_line_id;

  if v_line_matched + new.amount > abs(v_line.amount) then
    raise exception 'statement line would be over-matched' using errcode = '55000';
  end if;

  select coalesce(sum(m.amount), 0)::numeric(14, 2)
  into v_journal_matched
  from public.bank_matches m
  where m.journal_line_id = new.journal_line_id;

  if v_journal_matched + new.amount > v_side then
    raise exception 'journal line would be over-matched' using errcode = '55000';
  end if;

  return new;
end;
$$;

alter function app_private.guard_bank_match_insert() owner to postgres;
revoke all on function app_private.guard_bank_match_insert() from public, anon;

create or replace function app_private.guard_bank_reconciled_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_statement_status text;
  v_line_id uuid;
begin
  if tg_table_name = 'bank_matches' then
    v_line_id := case when tg_op = 'DELETE' then old.statement_line_id else new.statement_line_id end;

    select s.status into v_statement_status
    from public.bank_statement_lines l
    join public.bank_statements s on s.id = l.statement_id
    where l.id = v_line_id;
  else
    select s.status into v_statement_status
    from public.bank_statements s
    where s.id = case when tg_op = 'DELETE' then old.statement_id else new.statement_id end;
  end if;

  if v_statement_status = 'reconciled' then
    raise exception 'reconciled bank statements are immutable' using errcode = 'P0001';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

alter function app_private.guard_bank_reconciled_mutation() owner to postgres;
revoke all on function app_private.guard_bank_reconciled_mutation() from public, anon;

create or replace function app_private.block_bank_reversal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reversal_of_entry_id is not null and exists (
    select 1
    from public.bank_matches m
    join public.journal_lines jl on jl.id = m.journal_line_id
    where jl.entry_id = new.reversal_of_entry_id
  ) then
    raise exception 'bank-matched entries cannot be reversed through the generic path'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

alter function app_private.block_bank_reversal() owner to postgres;
revoke all on function app_private.block_bank_reversal() from public, anon;

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------

alter table public.bank_statements enable row level security;
alter table public.bank_statement_lines enable row level security;
alter table public.bank_matches enable row level security;

create policy bank_statements_select_reader
  on public.bank_statements for select to authenticated
  using (app_private.can_read_journal(organization_id));

create policy bank_statements_tenant_guard
  on public.bank_statements as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy bank_statement_lines_select_reader
  on public.bank_statement_lines for select to authenticated
  using (app_private.can_read_journal(organization_id));

create policy bank_statement_lines_tenant_guard
  on public.bank_statement_lines as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy bank_matches_select_reader
  on public.bank_matches for select to authenticated
  using (app_private.can_read_journal(organization_id));

create policy bank_matches_tenant_guard
  on public.bank_matches as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

revoke all on table public.bank_statements
  from public, anon, authenticated, service_role;
revoke all on table public.bank_statement_lines
  from public, anon, authenticated, service_role;
revoke all on table public.bank_matches
  from public, anon, authenticated, service_role;

grant select on table public.bank_statements to authenticated;
grant select on table public.bank_statement_lines to authenticated;
grant select on table public.bank_matches to authenticated;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create trigger bank_statements_set_updated_at
  before update on public.bank_statements
  for each row execute function app_private.set_updated_at();

create trigger bank_statement_lines_set_updated_at
  before update on public.bank_statement_lines
  for each row execute function app_private.set_updated_at();

create trigger bank_matches_insert_guard
  before insert on public.bank_matches
  for each row execute function app_private.guard_bank_match_insert();

create trigger bank_matches_status
  after insert or update or delete on public.bank_matches
  for each row execute function app_private.bank_match_status_trigger();

create trigger bank_matches_reconciled_guard
  before update or delete on public.bank_matches
  for each row execute function app_private.guard_bank_reconciled_mutation();

create trigger bank_statement_lines_reconciled_guard
  before update or delete on public.bank_statement_lines
  for each row execute function app_private.guard_bank_reconciled_mutation();

create trigger journal_entries_bank_reversal_guard
  before insert on public.journal_entries
  for each row execute function app_private.block_bank_reversal();

create trigger bank_statements_no_truncate
  before truncate on public.bank_statements
  for each statement execute function app_private.prevent_truncate();

create trigger bank_statement_lines_no_truncate
  before truncate on public.bank_statement_lines
  for each statement execute function app_private.prevent_truncate();

create trigger bank_matches_no_truncate
  before truncate on public.bank_matches
  for each statement execute function app_private.prevent_truncate();

create trigger bank_statements_audit
  after insert or update or delete on public.bank_statements
  for each row execute function app_private.audit_journal_change();

create trigger bank_statement_lines_audit
  after update or delete on public.bank_statement_lines
  for each row execute function app_private.audit_journal_change();

create trigger bank_matches_audit
  after insert or update or delete on public.bank_matches
  for each row execute function app_private.audit_journal_change();