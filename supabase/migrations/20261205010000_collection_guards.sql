-- Phase 3 hardening: seed-safe defaults, status/reversal guards, payment
-- idempotency, safer storage paths, and a stable ledger-options RPC.

begin;

-- ---------------------------------------------------------------------------
-- Uniqueness and idempotency
-- ---------------------------------------------------------------------------

alter table public.payments add column client_request_id uuid;
alter table public.payments alter column client_request_id set not null;

create unique index payments_org_request_key
  on public.payments (organization_id, client_request_id);
create unique index payments_journal_entry_key
  on public.payments (journal_entry_id);
create unique index transactions_org_journal_entry_key
  on public.transactions (organization_id, journal_entry_id)
  where journal_entry_id is not null;
create unique index payment_accounts_org_ledger_key
  on public.payment_accounts (organization_id, ledger_account_id);
create unique index attachments_org_path_key
  on public.attachments (organization_id, storage_path);

-- ---------------------------------------------------------------------------
-- New template accounts for future orgs
-- ---------------------------------------------------------------------------

insert into public.account_templates (
  template_group, code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
)
select
  g.template_group,
  v.code,
  v.name,
  v.type,
  v.subtype,
  v.parent_code,
  v.normal_balance,
  true,
  v.sort_order
from (values
  ('2150', 'Due to Owner', 'liability', null::text, '2000', 'credit', 220),
  ('9998', 'Unclassified Income', 'income', null::text, '4000', 'credit', 420),
  ('9999', 'Unclassified Expense', 'expense', null::text, '5000', 'debit', 550)
) as v(code, name, type, subtype, parent_code, normal_balance, sort_order)
cross join (values
  ('general'), ('retail'), ('salon'), ('tours'), ('services')
) as g(template_group)
on conflict (template_group, code) do nothing;

-- ---------------------------------------------------------------------------
-- Defaults: never create a partial chart; validate existing codes
-- ---------------------------------------------------------------------------

create or replace function app_private.ensure_collection_defaults(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expected record;
  v_type text;
  v_normal text;
  v_postable boolean;
  v_active boolean;
begin
  if not exists (
    select 1
    from public.organizations o
    join public.firms f on f.id = o.firm_id
    where o.id = p_org_id
      and o.status = 'active'
      and f.status = 'active'
  ) then
    raise exception 'organization or firm is not active' using errcode = '22023';
  end if;

  -- A partial chart would make seed_chart_of_accounts() permanently unusable.
  if not exists (
    select 1 from public.accounts a where a.organization_id = p_org_id
  ) then
    return;
  end if;

  for v_expected in
    select * from (values
      ('1100', 'Accounts Receivable', 'asset', 'debit'),
      ('2010', 'Accounts Payable', 'liability', 'credit'),
      ('2150', 'Due to Owner', 'liability', 'credit'),
      ('9998', 'Unclassified Income', 'income', 'credit'),
      ('9999', 'Unclassified Expense', 'expense', 'debit')
    ) as x(code, name, type, normal_balance)
  loop
    select a.type, a.normal_balance, a.is_postable, a.is_active
    into v_type, v_normal, v_postable, v_active
    from public.accounts a
    where a.organization_id = p_org_id
      and a.code = v_expected.code;

    if found then
      if v_type <> v_expected.type
         or v_normal <> v_expected.normal_balance
         or not v_postable
         or not v_active then
        raise exception 'account code % conflicts with collection defaults',
          v_expected.code
          using errcode = '22023';
      end if;
    else
      insert into public.accounts (
        organization_id, code, name, type, normal_balance,
        is_postable, is_system, is_active
      ) values (
        p_org_id, v_expected.code, v_expected.name, v_expected.type,
        v_expected.normal_balance, true, true, true
      );
    end if;
  end loop;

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
  on conflict do nothing;
end;
$$;

alter function app_private.ensure_collection_defaults(uuid) owner to postgres;
revoke all on function app_private.ensure_collection_defaults(uuid) from public, anon, authenticated;

-- Stable, safe options; a GET must not create accounts.
create or replace function public.collection_ledger_options(p_org_id uuid)
returns table (id uuid, code text, name text, type text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.is_org_member(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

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
-- Status transitions: needs-info must be resubmitted before approval
-- ---------------------------------------------------------------------------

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
      or (old.status = 'needs_info' and new.status = 'submitted')
    ) then
      raise exception 'invalid transaction status transition'
        using errcode = '55000';
    end if;
  end if;

  return new;
end;
$$;

alter function app_private.guard_transaction_update() owner to postgres;
revoke all on function app_private.guard_transaction_update() from public, anon;

-- ---------------------------------------------------------------------------
-- Review: only submitted rows, no self-offsetting entries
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

  if v_tx.status <> 'submitted' then
    raise exception 'transaction is not awaiting review' using errcode = '55000';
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

  if p_ledger_id = v_offset then
    raise exception 'final ledger must differ from the settlement account'
      using errcode = '22023';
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

alter function public.review_collection_transaction(uuid,text,uuid,text) owner to postgres;
revoke all on function public.review_collection_transaction(uuid,text,uuid,text) from public, anon;
grant execute on function public.review_collection_transaction(uuid,text,uuid,text) to authenticated;

-- ---------------------------------------------------------------------------
-- Payments: idempotent, partial, and owner-reimbursement settlement
-- ---------------------------------------------------------------------------

drop function if exists public.record_collection_payment(uuid,numeric,date,text,uuid);

create or replace function public.record_collection_payment(
  p_transaction_id uuid,
  p_amount numeric,
  p_paid_on date,
  p_method text,
  p_payment_account_id uuid,
  p_client_request_id uuid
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
  v_existing uuid;
begin
  if p_client_request_id is null then
    raise exception 'client request id is required' using errcode = '22023';
  end if;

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

  select p.id into v_existing
  from public.payments p
  where p.organization_id = v_tx.organization_id
    and p.client_request_id = p_client_request_id;

  if found then
    return v_existing;
  end if;

  if v_tx.status <> 'approved' then
    raise exception 'transaction is not approved' using errcode = '55000';
  end if;

  if not (
    (v_tx.kind = 'expense' and v_tx.settlement in ('unpaid', 'paid_owner'))
    or (v_tx.kind = 'income' and v_tx.settlement = 'unpaid')
  ) then
    raise exception 'transaction does not have an outstanding balance'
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

  if v_tx.kind = 'expense' and v_tx.settlement = 'paid_owner' then
    select a.id into v_offset from public.accounts a
    where a.organization_id = v_tx.organization_id and a.code = '2150';

    if v_offset is null then
      raise exception 'due-to-owner account is missing' using errcode = '22023';
    end if;

    v_voucher_type := 'payment';
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_offset, 'debit', p_amount::text, 'credit', '0'),
      jsonb_build_object('account_id', v_payment_ledger, 'debit', '0', 'credit', p_amount::text)
    );
  elsif v_tx.kind = 'expense' then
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

  if v_payment_ledger = v_offset then
    raise exception 'payment account ledger must differ from the settlement account'
      using errcode = '22023';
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
    payment_account_id, journal_entry_id, created_by, client_request_id
  ) values (
    v_tx.organization_id, v_tx.id, p_amount, p_paid_on, btrim(p_method),
    p_payment_account_id, v_entry_id, v_actor, p_client_request_id
  )
  returning id into v_payment_id;

  return v_payment_id;
end;
$$;

alter function public.record_collection_payment(uuid,numeric,date,text,uuid,uuid) owner to postgres;
revoke all on function public.record_collection_payment(uuid,numeric,date,text,uuid,uuid) from public, anon;
grant execute on function public.record_collection_payment(uuid,numeric,date,text,uuid,uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Attachments: path includes the transaction id
-- ---------------------------------------------------------------------------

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

  v_prefix := v_firm_id::text || '/' || v_tx.organization_id::text || '/'
    || v_tx.id::text || '/';

  if p_storage_path is null
     or p_storage_path not like v_prefix || '%'
     or p_storage_path !~ (
       '^' || v_firm_id::text || '/' || v_tx.organization_id::text || '/'
       || v_tx.id::text || '/[A-Za-z0-9._-]+$'
     ) then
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

alter function public.register_collection_attachment(uuid,text,text,bigint) owner to postgres;
revoke all on function public.register_collection_attachment(uuid,text,text,bigint) from public, anon;
grant execute on function public.register_collection_attachment(uuid,text,text,bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Storage path helper: malformed names must deny, not raise
-- ---------------------------------------------------------------------------

create or replace function app_private.storage_org_id(object_name text)
returns uuid
language sql
immutable
security definer
set search_path = ''
as $$
  select case
    when split_part(object_name, '/', 2)
      ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(object_name, '/', 2)::uuid
    else null
  end;
$$;

alter function app_private.storage_org_id(text) owner to postgres;
revoke all on function app_private.storage_org_id(text) from public, anon;
grant execute on function app_private.storage_org_id(text) to authenticated;

drop policy if exists collection_attachments_select on storage.objects;
drop policy if exists collection_attachments_insert on storage.objects;

create policy collection_attachments_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'attachments'
    and app_private.is_org_member(app_private.storage_org_id(name))
  );

create policy collection_attachments_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'attachments'
    and app_private.is_org_member(app_private.storage_org_id(name))
  );

-- ---------------------------------------------------------------------------
-- Collection-linked journal entries cannot be reversed through the generic path
-- ---------------------------------------------------------------------------

create or replace function app_private.block_collection_reversal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reversal_of_entry_id is not null and (
    exists (
      select 1 from public.transactions t
      where t.journal_entry_id = new.reversal_of_entry_id
    )
    or exists (
      select 1 from public.payments p
      where p.journal_entry_id = new.reversal_of_entry_id
    )
  ) then
    raise exception 'collection entries cannot be reversed through the generic path'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

alter function app_private.block_collection_reversal() owner to postgres;
revoke all on function app_private.block_collection_reversal() from public, anon;

create trigger journal_entries_collection_reversal_guard
before insert on public.journal_entries
for each row execute function app_private.block_collection_reversal();

-- ---------------------------------------------------------------------------
-- Payment and truncate guards
-- ---------------------------------------------------------------------------

create or replace function app_private.guard_collection_payment_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_settlement text;
begin
  select t.status, t.settlement into v_status, v_settlement
  from public.transactions t
  where t.id = new.transaction_id
    and t.organization_id = new.organization_id;

  if v_status is distinct from 'approved'
     or v_settlement not in ('unpaid', 'paid_owner') then
    raise exception 'payments require an approved outstanding transaction'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

alter function app_private.guard_collection_payment_insert() owner to postgres;
revoke all on function app_private.guard_collection_payment_insert() from public, anon;

create trigger payments_status_guard
before insert on public.payments
for each row execute function app_private.guard_collection_payment_insert();

create or replace function app_private.prevent_collection_truncate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'collection tables cannot be truncated' using errcode = 'P0001';
end;
$$;

alter function app_private.prevent_collection_truncate() owner to postgres;
revoke all on function app_private.prevent_collection_truncate() from public, anon;

create trigger payment_accounts_no_truncate before truncate on public.payment_accounts
for each statement execute function app_private.prevent_collection_truncate();
create trigger transactions_no_truncate before truncate on public.transactions
for each statement execute function app_private.prevent_collection_truncate();
create trigger attachments_no_truncate before truncate on public.attachments
for each statement execute function app_private.prevent_collection_truncate();
create trigger comments_no_truncate before truncate on public.comments
for each statement execute function app_private.prevent_collection_truncate();
create trigger payments_no_truncate before truncate on public.payments
for each statement execute function app_private.prevent_collection_truncate();

commit;