-- Phase 3: client collections, attachments, review, and payment settlement.
--
-- The collection layer is above the journal engine. Approval and payment RPCs call
-- public.post_voucher inside the same transaction; they never write journal tables
-- directly.

begin;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.payment_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  kind text not null check (kind in ('bank', 'cash')),
  ledger_account_id uuid not null,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_accounts_id_org_key unique (id, organization_id),
  constraint payment_accounts_org_name_key unique (organization_id, name),
  constraint payment_accounts_ledger_fkey
    foreign key (ledger_account_id, organization_id)
    references public.accounts(id, organization_id) on delete restrict
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('income', 'expense')),
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'needs_info', 'approved', 'rejected')),
  billing_date date not null,
  description text not null check (length(btrim(description)) between 1 and 500),
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  party_name text check (party_name is null or length(btrim(party_name)) between 1 and 200),
  suggested_ledger_id uuid,
  ledger_id uuid,
  settlement text not null,
  payment_account_id uuid,
  journal_entry_id uuid,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transactions_id_org_key unique (id, organization_id),
  constraint transactions_suggested_ledger_fkey
    foreign key (suggested_ledger_id, organization_id)
    references public.accounts(id, organization_id) on delete restrict,
  constraint transactions_ledger_fkey
    foreign key (ledger_id, organization_id)
    references public.accounts(id, organization_id) on delete restrict,
  constraint transactions_payment_account_fkey
    foreign key (payment_account_id, organization_id)
    references public.payment_accounts(id, organization_id) on delete restrict,
  constraint transactions_journal_entry_fkey
    foreign key (journal_entry_id, organization_id)
    references public.journal_entries(id, organization_id) on delete restrict,
  constraint transactions_settlement_check check (
    (kind = 'expense' and settlement in ('paid_company', 'paid_owner', 'unpaid'))
    or (kind = 'income' and settlement in ('received', 'unpaid'))
  ),
  constraint transactions_payment_account_check check (
    (settlement in ('paid_company', 'received') and payment_account_id is not null)
    or (settlement in ('paid_owner', 'unpaid') and payment_account_id is null)
  ),
  constraint transactions_approved_check check (
    (status = 'approved' and ledger_id is not null and journal_entry_id is not null)
    or (status <> 'approved' and journal_entry_id is null)
  )
);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  transaction_id uuid not null,
  storage_path text not null check (length(storage_path) between 1 and 500),
  mime_type text not null
    check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif')),
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint attachments_id_org_key unique (id, organization_id),
  constraint attachments_transaction_path_key unique (transaction_id, storage_path),
  constraint attachments_transaction_fkey
    foreign key (transaction_id, organization_id)
    references public.transactions(id, organization_id) on delete cascade
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  transaction_id uuid not null,
  author_id uuid references auth.users(id) on delete set null,
  kind text not null default 'comment'
    check (kind in ('comment', 'request_info', 'rejection')),
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  constraint comments_id_org_key unique (id, organization_id),
  constraint comments_transaction_fkey
    foreign key (transaction_id, organization_id)
    references public.transactions(id, organization_id) on delete cascade
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  transaction_id uuid not null,
  amount numeric(14, 2) not null check (amount > 0),
  paid_on date not null,
  method text not null check (length(btrim(method)) between 1 and 50),
  payment_account_id uuid not null,
  journal_entry_id uuid not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint payments_id_org_key unique (id, organization_id),
  constraint payments_transaction_fkey
    foreign key (transaction_id, organization_id)
    references public.transactions(id, organization_id) on delete restrict,
  constraint payments_payment_account_fkey
    foreign key (payment_account_id, organization_id)
    references public.payment_accounts(id, organization_id) on delete restrict,
  constraint payments_journal_entry_fkey
    foreign key (journal_entry_id, organization_id)
    references public.journal_entries(id, organization_id) on delete restrict
);

create index payment_accounts_org_idx
  on public.payment_accounts (organization_id, is_active);
create index transactions_org_status_idx
  on public.transactions (organization_id, status, billing_date desc);
create index transactions_org_creator_idx
  on public.transactions (organization_id, created_by, created_at desc);
create index attachments_transaction_idx
  on public.attachments (transaction_id, created_at);
create index comments_transaction_idx
  on public.comments (transaction_id, created_at);
create index payments_transaction_idx
  on public.payments (transaction_id, paid_on);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create trigger payment_accounts_set_updated_at
before update on public.payment_accounts
for each row execute function app_private.set_updated_at();

create trigger transactions_set_updated_at
before update on public.transactions
for each row execute function app_private.set_updated_at();

create trigger payment_accounts_audit
after insert or update or delete on public.payment_accounts
for each row execute function app_private.audit_journal_change();

create trigger transactions_audit
after insert or update or delete on public.transactions
for each row execute function app_private.audit_journal_change();

create trigger attachments_audit
after insert or update or delete on public.attachments
for each row execute function app_private.audit_journal_change();

create trigger comments_audit
after insert or update or delete on public.comments
for each row execute function app_private.audit_journal_change();

create trigger payments_audit
after insert or update or delete on public.payments
for each row execute function app_private.audit_journal_change();

create or replace function app_private.guard_transaction_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status in ('approved', 'rejected') then
    raise exception 'reviewed submissions are immutable' using errcode = 'P0001';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'draft' and new.status = 'submitted')
      or (old.status = 'submitted' and new.status in ('needs_info', 'approved', 'rejected'))
      or (old.status = 'needs_info' and new.status in ('submitted', 'approved', 'rejected'))
    ) then
      raise exception 'invalid transaction status transition'
        using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

create trigger transactions_status_guard
before update on public.transactions
for each row execute function app_private.guard_transaction_update();

create or replace function app_private.prevent_collection_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'collection rows are append-only' using errcode = 'P0001';
end;
$$;

create trigger transactions_no_delete
before delete on public.transactions
for each row execute function app_private.prevent_collection_delete();

create trigger attachments_no_update_delete
before update or delete on public.attachments
for each row execute function app_private.prevent_collection_delete();

create trigger comments_no_update_delete
before update or delete on public.comments
for each row execute function app_private.prevent_collection_delete();

create trigger payments_no_update_delete
before update or delete on public.payments
for each row execute function app_private.prevent_collection_delete();

create or replace function app_private.guard_attachment_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  select t.status into v_status
  from public.transactions t
  where t.id = new.transaction_id
    and t.organization_id = new.organization_id;

  if v_status is null then
    raise exception 'transaction not found' using errcode = 'P0001';
  end if;

  if v_status in ('approved', 'rejected') then
    raise exception 'attachments cannot be added after review' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create trigger attachments_status_guard
before insert on public.attachments
for each row execute function app_private.guard_attachment_insert();

alter function app_private.guard_transaction_update() owner to postgres;
alter function app_private.prevent_collection_delete() owner to postgres;
alter function app_private.guard_attachment_insert() owner to postgres;

revoke all on function app_private.guard_transaction_update() from public, anon;
revoke all on function app_private.prevent_collection_delete() from public, anon;
revoke all on function app_private.guard_attachment_insert() from public, anon;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.payment_accounts enable row level security;
alter table public.transactions enable row level security;
alter table public.attachments enable row level security;
alter table public.comments enable row level security;
alter table public.payments enable row level security;

create policy payment_accounts_select_org_members
  on public.payment_accounts
  for select
  to authenticated
  using (app_private.is_org_member(organization_id));

create policy payment_accounts_tenant_guard
  on public.payment_accounts
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy transactions_select_org_members
  on public.transactions
  for select
  to authenticated
  using (app_private.is_org_member(organization_id));

create policy transactions_tenant_guard
  on public.transactions
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy attachments_select_org_members
  on public.attachments
  for select
  to authenticated
  using (app_private.is_org_member(organization_id));

create policy attachments_tenant_guard
  on public.attachments
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy comments_select_org_members
  on public.comments
  for select
  to authenticated
  using (app_private.is_org_member(organization_id));

create policy comments_tenant_guard
  on public.comments
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy payments_select_org_members
  on public.payments
  for select
  to authenticated
  using (app_private.is_org_member(organization_id));

create policy payments_tenant_guard
  on public.payments
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

revoke all on table public.payment_accounts from public, anon, authenticated, service_role;
revoke all on table public.transactions from public, anon, authenticated, service_role;
revoke all on table public.attachments from public, anon, authenticated, service_role;
revoke all on table public.comments from public, anon, authenticated, service_role;
revoke all on table public.payments from public, anon, authenticated, service_role;

grant select on table public.payment_accounts to authenticated;
grant select on table public.transactions to authenticated;
grant select on table public.attachments to authenticated;
grant select on table public.comments to authenticated;
grant select on table public.payments to authenticated;

-- ---------------------------------------------------------------------------
-- Default accounts and payment accounts
-- ---------------------------------------------------------------------------

create or replace function app_private.ensure_collection_defaults(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.organizations o where o.id = p_org_id
  ) then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  -- Do not create system accounts before the org has a chart of accounts.
  if not exists (
    select 1 from public.accounts a where a.organization_id = p_org_id
  ) then
    return;
  end if;

  insert into public.accounts (
    organization_id, code, name, type, normal_balance,
    is_postable, is_system, is_active
  ) values
    (p_org_id, '1100', 'Accounts Receivable', 'asset', 'debit', true, true, true),
    (p_org_id, '2010', 'Accounts Payable', 'liability', 'credit', true, true, true),
    (p_org_id, '2150', 'Due to Owner', 'liability', 'credit', true, true, true),
    (p_org_id, '9998', 'Unclassified Income', 'income', 'credit', true, true, true),
    (p_org_id, '9999', 'Unclassified Expense', 'expense', 'debit', true, true, true)
  on conflict (organization_id, code) do nothing;

  insert into public.payment_accounts (
    organization_id, name, kind, ledger_account_id
  )
  select
    p_org_id,
    a.name,
    case when a.code = '1020' then 'bank' else 'cash' end,
    a.id
  from public.accounts a
  where a.organization_id = p_org_id
    and a.code in ('1000', '1010', '1020')
    and a.is_postable
    and a.is_active
  on conflict (organization_id, name) do nothing;
end;
$$;

alter function app_private.ensure_collection_defaults(uuid) owner to postgres;
revoke all on function app_private.ensure_collection_defaults(uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- Client-safe ledger and payment account listings
-- ---------------------------------------------------------------------------

create or replace function public.collection_ledger_options(p_org_id uuid)
returns table (id uuid, code text, name text, type text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.is_org_member(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.ensure_collection_defaults(p_org_id);

  return query
  select a.id, a.code, a.name, a.type
  from public.accounts a
  where a.organization_id = p_org_id
    and a.type in ('income', 'expense')
    and a.is_postable
    and a.is_active
  order by a.code;
end;
$$;

alter function public.collection_ledger_options(uuid) owner to postgres;
revoke all on function public.collection_ledger_options(uuid) from public, anon;
grant execute on function public.collection_ledger_options(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Submission lifecycle
-- ---------------------------------------------------------------------------

create or replace function public.create_collection_transaction(
  p_org_id uuid,
  p_kind text,
  p_billing_date date,
  p_description text,
  p_amount numeric,
  p_suggested_ledger_id uuid default null,
  p_settlement text default 'unpaid',
  p_payment_account_id uuid default null,
  p_party_name text default null,
  p_submit boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_currency text;
  v_status text;
  v_org_status text;
  v_firm_status text;
  v_id uuid;
begin
  if v_actor is null or not app_private.is_org_member(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select o.currency, o.status, f.status
  into v_currency, v_org_status, v_firm_status
  from public.organizations o
  join public.firms f on f.id = o.firm_id
  where o.id = p_org_id;

  if v_currency is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  if v_org_status <> 'active' or v_firm_status <> 'active' then
    raise exception 'organization or firm is not active' using errcode = '22023';
  end if;

  perform app_private.ensure_collection_defaults(p_org_id);

  if p_kind not in ('income', 'expense') then
    raise exception 'invalid transaction kind' using errcode = '22023';
  end if;

  if p_settlement is null or not (
    (p_kind = 'expense' and p_settlement in ('paid_company', 'paid_owner', 'unpaid'))
    or (p_kind = 'income' and p_settlement in ('received', 'unpaid'))
  ) then
    raise exception 'invalid settlement for transaction kind' using errcode = '22023';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 999999999999.99 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;

  if p_billing_date is null then
    raise exception 'billing date is required' using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_description, ''))) not between 1 and 500 then
    raise exception 'description is required' using errcode = '22023';
  end if;

  if p_suggested_ledger_id is not null and not exists (
    select 1
    from public.accounts a
    where a.id = p_suggested_ledger_id
      and a.organization_id = p_org_id
      and a.type = p_kind
      and a.is_postable
      and a.is_active
  ) then
    raise exception 'suggested ledger is invalid' using errcode = '22023';
  end if;

  if p_settlement in ('paid_company', 'received') then
    if p_payment_account_id is null or not exists (
      select 1
      from public.payment_accounts pa
      where pa.id = p_payment_account_id
        and pa.organization_id = p_org_id
        and pa.is_active
    ) then
      raise exception 'payment account is invalid' using errcode = '22023';
    end if;
  elsif p_payment_account_id is not null then
    raise exception 'payment account is not allowed for this settlement'
      using errcode = '22023';
  end if;

  if p_party_name is not null
     and length(btrim(p_party_name)) not between 1 and 200 then
    raise exception 'party name is too long' using errcode = '22023';
  end if;

  v_status := case when p_submit then 'submitted' else 'draft' end;

  insert into public.transactions (
    organization_id, kind, status, billing_date, description, amount, currency,
    party_name, suggested_ledger_id, settlement, payment_account_id,
    submitted_at, created_by
  ) values (
    p_org_id, p_kind, v_status, p_billing_date, btrim(p_description), p_amount,
    v_currency, nullif(btrim(coalesce(p_party_name, '')), ''),
    p_suggested_ledger_id, p_settlement, p_payment_account_id,
    case when p_submit then now() else null end, v_actor
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.update_collection_transaction(
  p_transaction_id uuid,
  p_billing_date date,
  p_description text,
  p_amount numeric,
  p_suggested_ledger_id uuid default null,
  p_settlement text default 'unpaid',
  p_payment_account_id uuid default null,
  p_party_name text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_tx public.transactions%rowtype;
begin
  select t.* into v_tx
  from public.transactions t
  where t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'transaction not found' using errcode = '42501';
  end if;

  if v_actor is null or v_tx.created_by <> v_actor then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_tx.status not in ('draft', 'needs_info') then
    raise exception 'only drafts and needs-info submissions can be edited'
      using errcode = '22023';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 999999999999.99 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;

  if p_billing_date is null or length(btrim(coalesce(p_description, ''))) not between 1 and 500 then
    raise exception 'billing date and description are required' using errcode = '22023';
  end if;

  if p_settlement is null or not (
    (v_tx.kind = 'expense' and p_settlement in ('paid_company', 'paid_owner', 'unpaid'))
    or (v_tx.kind = 'income' and p_settlement in ('received', 'unpaid'))
  ) then
    raise exception 'invalid settlement for transaction kind' using errcode = '22023';
  end if;

  if p_suggested_ledger_id is not null and not exists (
    select 1 from public.accounts a
    where a.id = p_suggested_ledger_id
      and a.organization_id = v_tx.organization_id
      and a.type = v_tx.kind
      and a.is_postable
      and a.is_active
  ) then
    raise exception 'suggested ledger is invalid' using errcode = '22023';
  end if;

  if p_settlement in ('paid_company', 'received') then
    if p_payment_account_id is null or not exists (
      select 1 from public.payment_accounts pa
      where pa.id = p_payment_account_id
        and pa.organization_id = v_tx.organization_id
        and pa.is_active
    ) then
      raise exception 'payment account is invalid' using errcode = '22023';
    end if;
  elsif p_payment_account_id is not null then
    raise exception 'payment account is not allowed for this settlement'
      using errcode = '22023';
  end if;

  update public.transactions
  set billing_date = p_billing_date,
      description = btrim(p_description),
      amount = p_amount,
      party_name = nullif(btrim(coalesce(p_party_name, '')), ''),
      suggested_ledger_id = p_suggested_ledger_id,
      settlement = p_settlement,
      payment_account_id = p_payment_account_id
  where id = p_transaction_id;
end;
$$;

create or replace function public.submit_collection_transaction(p_transaction_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_tx public.transactions%rowtype;
begin
  select t.* into v_tx
  from public.transactions t
  where t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'transaction not found' using errcode = '42501';
  end if;

  if v_actor is null or v_tx.created_by <> v_actor then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_tx.status not in ('draft', 'needs_info') then
    raise exception 'only drafts and needs-info submissions can be submitted'
      using errcode = '22023';
  end if;

  update public.transactions
  set status = 'submitted',
      submitted_at = now()
  where id = p_transaction_id;
end;
$$;

create or replace function public.register_collection_attachment(
  p_transaction_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_tx public.transactions%rowtype;
  v_firm_id uuid;
  v_prefix text;
  v_id uuid;
  v_count integer;
begin
  select t.* into v_tx
  from public.transactions t
  where t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'transaction not found' using errcode = '42501';
  end if;

  if v_actor is null or not (
    v_tx.created_by = v_actor
    or app_private.can_post_journal(v_tx.organization_id)
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_tx.status in ('approved', 'rejected') then
    raise exception 'attachments cannot be added after review' using errcode = '22023';
  end if;

  if p_mime_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif') then
    raise exception 'attachment type is not allowed' using errcode = '22023';
  end if;

  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 10485760 then
    raise exception 'attachment size is not allowed' using errcode = '22023';
  end if;

  select o.firm_id into v_firm_id
  from public.organizations o
  where o.id = v_tx.organization_id;

  v_prefix := v_firm_id::text || '/' || v_tx.organization_id::text || '/';

  if p_storage_path is null
     or p_storage_path not like v_prefix || '%'
     or p_storage_path !~ ('^' || v_firm_id::text || '/' || v_tx.organization_id::text
        || '/[0-9]{4}/[0-9]{2}/[A-Za-z0-9._-]+$') then
    raise exception 'attachment path is invalid' using errcode = '22023';
  end if;

  select count(*) into v_count
  from public.attachments a
  where a.transaction_id = p_transaction_id;

  if v_count >= 10 then
    raise exception 'too many attachments' using errcode = '22023';
  end if;

  insert into public.attachments (
    organization_id, transaction_id, storage_path, mime_type, size_bytes, uploaded_by
  ) values (
    v_tx.organization_id, p_transaction_id, p_storage_path, p_mime_type, p_size_bytes, v_actor
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.add_collection_comment(
  p_transaction_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_tx public.transactions%rowtype;
  v_id uuid;
begin
  select t.* into v_tx
  from public.transactions t
  where t.id = p_transaction_id;

  if not found then
    raise exception 'transaction not found' using errcode = '42501';
  end if;

  if v_actor is null or not app_private.is_org_member(v_tx.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_tx.status in ('approved', 'rejected') then
    raise exception 'comments are closed for reviewed submissions' using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_body, ''))) not between 1 and 2000 then
    raise exception 'comment is required' using errcode = '22023';
  end if;

  insert into public.comments (
    organization_id, transaction_id, author_id, kind, body
  ) values (
    v_tx.organization_id, p_transaction_id, v_actor, 'comment', btrim(p_body)
  )
  returning id into v_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Review, approval, and settlement
-- ---------------------------------------------------------------------------

create or replace function public.review_collection_transaction(
  p_transaction_id uuid,
  p_action text,
  p_ledger_id uuid default null,
  p_comment text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_tx public.transactions%rowtype;
  v_offset uuid;
  v_entry_id uuid;
  v_number bigint;
  v_debit numeric;
  v_credit numeric;
  v_lines jsonb;
begin
  select t.* into v_tx
  from public.transactions t
  where t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'transaction not found' using errcode = '42501';
  end if;

  if v_actor is null or not app_private.can_post_journal(v_tx.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_tx.status not in ('submitted', 'needs_info') then
    raise exception 'only submitted or needs-info transactions can be reviewed'
      using errcode = '22023';
  end if;

  if p_action not in ('approve', 'reject', 'request_info') then
    raise exception 'invalid review action' using errcode = '22023';
  end if;

  if p_action = 'request_info' then
    if length(btrim(coalesce(p_comment, ''))) not between 1 and 2000 then
      raise exception 'request-info comment is required' using errcode = '22023';
    end if;

    insert into public.comments (
      organization_id, transaction_id, author_id, kind, body
    ) values (
      v_tx.organization_id, v_tx.id, v_actor, 'request_info', btrim(p_comment)
    );

    update public.transactions
    set status = 'needs_info', reviewed_at = now(), reviewed_by = v_actor
    where id = v_tx.id;

    return;
  end if;

  if p_action = 'reject' then
    if p_comment is not null and length(btrim(p_comment)) > 2000 then
      raise exception 'comment is too long' using errcode = '22023';
    end if;

    if p_comment is not null and length(btrim(p_comment)) > 0 then
      insert into public.comments (
        organization_id, transaction_id, author_id, kind, body
      ) values (
        v_tx.organization_id, v_tx.id, v_actor, 'rejection', btrim(p_comment)
      );
    end if;

    update public.transactions
    set status = 'rejected', reviewed_at = now(), reviewed_by = v_actor
    where id = v_tx.id;

    return;
  end if;

  -- approve
  if p_ledger_id is null or not exists (
    select 1 from public.accounts a
    where a.id = p_ledger_id
      and a.organization_id = v_tx.organization_id
      and a.type = v_tx.kind
      and a.is_postable
      and a.is_active
  ) then
    raise exception 'a valid final ledger is required' using errcode = '22023';
  end if;

  perform app_private.ensure_collection_defaults(v_tx.organization_id);

  if v_tx.kind = 'expense' then
    if v_tx.settlement = 'paid_company' then
      select pa.ledger_account_id into v_offset
      from public.payment_accounts pa
      where pa.id = v_tx.payment_account_id
        and pa.organization_id = v_tx.organization_id
        and pa.is_active;

      if v_offset is null then
        raise exception 'payment account is invalid' using errcode = '22023';
      end if;
    elsif v_tx.settlement = 'paid_owner' then
      select a.id into v_offset from public.accounts a
      where a.organization_id = v_tx.organization_id and a.code = '2150';
    else
      select a.id into v_offset from public.accounts a
      where a.organization_id = v_tx.organization_id and a.code = '2010';
    end if;
  else
    if v_tx.settlement = 'received' then
      select pa.ledger_account_id into v_offset
      from public.payment_accounts pa
      where pa.id = v_tx.payment_account_id
        and pa.organization_id = v_tx.organization_id
        and pa.is_active;

      if v_offset is null then
        raise exception 'payment account is invalid' using errcode = '22023';
      end if;
    else
      select a.id into v_offset from public.accounts a
      where a.organization_id = v_tx.organization_id and a.code = '1100';
    end if;
  end if;

  if v_offset is null then
    raise exception 'collection default account is missing' using errcode = '22023';
  end if;

  if v_tx.kind = 'expense' then
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', p_ledger_id, 'debit', v_tx.amount::text, 'credit', '0'),
      jsonb_build_object('account_id', v_offset, 'debit', '0', 'credit', v_tx.amount::text)
    );
  else
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_offset, 'debit', v_tx.amount::text, 'credit', '0'),
      jsonb_build_object('account_id', p_ledger_id, 'debit', '0', 'credit', v_tx.amount::text)
    );
  end if;

  select entry_id, voucher_number, total_debit, total_credit
  into v_entry_id, v_number, v_debit, v_credit
  from public.post_voucher(
    v_tx.organization_id,
    'journal',
    v_tx.billing_date,
    left(v_tx.description, 500),
    'transaction:' || v_tx.id::text,
    v_lines
  );

  update public.transactions
  set status = 'approved',
      ledger_id = p_ledger_id,
      journal_entry_id = v_entry_id,
      reviewed_at = now(),
      reviewed_by = v_actor
  where id = v_tx.id;
end;
$$;

create or replace function public.record_collection_payment(
  p_transaction_id uuid,
  p_amount numeric,
  p_paid_on date,
  p_method text,
  p_payment_account_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_tx public.transactions%rowtype;
  v_paid numeric;
  v_outstanding numeric;
  v_offset uuid;
  v_payment_ledger uuid;
  v_entry_id uuid;
  v_number bigint;
  v_debit numeric;
  v_credit numeric;
  v_lines jsonb;
  v_payment_id uuid;
  v_voucher_type text;
begin
  select t.* into v_tx
  from public.transactions t
  where t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'transaction not found' using errcode = '42501';
  end if;

  if v_actor is null or not app_private.can_post_journal(v_tx.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_tx.status <> 'approved' or v_tx.settlement <> 'unpaid' then
    raise exception 'only approved unpaid transactions can receive payments'
      using errcode = '22023';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 999999999999.99 then
    raise exception 'invalid payment amount' using errcode = '22023';
  end if;

  if p_paid_on is null or length(btrim(coalesce(p_method, ''))) not between 1 and 50 then
    raise exception 'payment date and method are required' using errcode = '22023';
  end if;

  select coalesce(sum(p.amount), 0) into v_paid
  from public.payments p
  where p.transaction_id = v_tx.id;

  v_outstanding := v_tx.amount - v_paid;

  if p_amount > v_outstanding then
    raise exception 'payment exceeds the outstanding amount' using errcode = '22023';
  end if;

  select pa.ledger_account_id into v_payment_ledger
  from public.payment_accounts pa
  where pa.id = p_payment_account_id
    and pa.organization_id = v_tx.organization_id
    and pa.is_active;

  if v_payment_ledger is null then
    raise exception 'payment account is invalid' using errcode = '22023';
  end if;

  perform app_private.ensure_collection_defaults(v_tx.organization_id);

  if v_tx.kind = 'expense' then
    select a.id into v_offset from public.accounts a
    where a.organization_id = v_tx.organization_id and a.code = '2010';

    if v_offset is null then
      raise exception 'accounts payable is missing' using errcode = '22023';
    end if;

    v_voucher_type := 'payment';
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_offset, 'debit', p_amount::text, 'credit', '0'),
      jsonb_build_object('account_id', v_payment_ledger, 'debit', '0', 'credit', p_amount::text)
    );
  else
    select a.id into v_offset from public.accounts a
    where a.organization_id = v_tx.organization_id and a.code = '1100';

    if v_offset is null then
      raise exception 'accounts receivable is missing' using errcode = '22023';
    end if;

    v_voucher_type := 'receipt';
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_payment_ledger, 'debit', p_amount::text, 'credit', '0'),
      jsonb_build_object('account_id', v_offset, 'debit', '0', 'credit', p_amount::text)
    );
  end if;

  select entry_id, voucher_number, total_debit, total_credit
  into v_entry_id, v_number, v_debit, v_credit
  from public.post_voucher(
    v_tx.organization_id,
    v_voucher_type,
    p_paid_on,
    left('Payment: ' || v_tx.description, 500),
    'transaction-payment:' || v_tx.id::text,
    v_lines
  );

  insert into public.payments (
    organization_id, transaction_id, amount, paid_on, method,
    payment_account_id, journal_entry_id, created_by
  ) values (
    v_tx.organization_id, v_tx.id, p_amount, p_paid_on, btrim(p_method),
    p_payment_account_id, v_entry_id, v_actor
  )
  returning id into v_payment_id;

  return v_payment_id;
end;
$$;

alter function public.create_collection_transaction(uuid,text,date,text,numeric,uuid,text,uuid,text,boolean) owner to postgres;
alter function public.update_collection_transaction(uuid,date,text,numeric,uuid,text,uuid,text) owner to postgres;
alter function public.submit_collection_transaction(uuid) owner to postgres;
alter function public.register_collection_attachment(uuid,text,text,bigint) owner to postgres;
alter function public.add_collection_comment(uuid,text) owner to postgres;
alter function public.review_collection_transaction(uuid,text,uuid,text) owner to postgres;
alter function public.record_collection_payment(uuid,numeric,date,text,uuid) owner to postgres;

revoke all on function public.create_collection_transaction(uuid,text,date,text,numeric,uuid,text,uuid,text,boolean) from public, anon;
revoke all on function public.update_collection_transaction(uuid,date,text,numeric,uuid,text,uuid,text) from public, anon;
revoke all on function public.submit_collection_transaction(uuid) from public, anon;
revoke all on function public.register_collection_attachment(uuid,text,text,bigint) from public, anon;
revoke all on function public.add_collection_comment(uuid,text) from public, anon;
revoke all on function public.review_collection_transaction(uuid,text,uuid,text) from public, anon;
revoke all on function public.record_collection_payment(uuid,numeric,date,text,uuid) from public, anon;

grant execute on function public.create_collection_transaction(uuid,text,date,text,numeric,uuid,text,uuid,text,boolean) to authenticated;
grant execute on function public.update_collection_transaction(uuid,date,text,numeric,uuid,text,uuid,text) to authenticated;
grant execute on function public.submit_collection_transaction(uuid) to authenticated;
grant execute on function public.register_collection_attachment(uuid,text,text,bigint) to authenticated;
grant execute on function public.add_collection_comment(uuid,text) to authenticated;
grant execute on function public.review_collection_transaction(uuid,text,uuid,text) to authenticated;
grant execute on function public.record_collection_payment(uuid,numeric,date,text,uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Supabase Storage bucket and policies
-- ---------------------------------------------------------------------------

insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
) values (
  'attachments',
  'attachments',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy collection_attachments_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'attachments'
    and app_private.is_org_member(((storage.foldername(name))[2])::uuid)
  );

create policy collection_attachments_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'attachments'
    and app_private.is_org_member(((storage.foldername(name))[2])::uuid)
  );

commit;