-- Phase 4: parties, tax codes, invoices/bills/notes, allocations, and ageing.
-- Schema and RLS first; the security-definer RPCs follow in the next migration.

begin;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.parties (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('customer', 'vendor', 'both')),
  name text not null check (length(btrim(name)) between 1 and 200),
  email text check (email is null or length(btrim(email)) between 3 and 254),
  phone text check (phone is null or length(btrim(phone)) between 1 and 50),
  tax_id text check (tax_id is null or length(btrim(tax_id)) between 1 and 64),
  billing_address text check (
    billing_address is null or length(btrim(billing_address)) between 1 and 1000
  ),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint parties_id_org_key unique (id, organization_id)
);

create index parties_org_kind_name_idx
  on public.parties (organization_id, kind, name);

create table public.tax_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  code text not null check (length(btrim(code)) between 1 and 32),
  name text not null check (length(btrim(name)) between 1 and 100),
  kind text not null check (kind in ('sales', 'purchase')),
  rate numeric(5, 2) not null check (rate >= 0 and rate <= 100),
  account_id uuid not null,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tax_codes_id_org_key unique (id, organization_id),
  constraint tax_codes_org_code_key unique (organization_id, code),
  constraint tax_codes_account_fkey
    foreign key (account_id, organization_id)
    references public.accounts(id, organization_id) on delete restrict
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  doc_type text not null check (
    doc_type in ('sales_invoice', 'purchase_bill', 'sales_credit_note', 'purchase_debit_note')
  ),
  party_id uuid not null,
  status text not null default 'draft' check (
    status in (
      'draft', 'issued', 'partially_paid', 'paid',
      'partially_applied', 'applied', 'void'
    )
  ),
  number bigint check (number is null or number > 0),
  fiscal_year_id uuid,
  issue_date date not null,
  due_date date,
  subtotal numeric(14, 2) not null default 0 check (subtotal >= 0),
  tax_total numeric(14, 2) not null default 0 check (tax_total >= 0),
  total numeric(14, 2) not null default 0 check (total > 0),
  amount_paid numeric(14, 2) not null default 0 check (amount_paid >= 0),
  amount_credited numeric(14, 2) not null default 0 check (amount_credited >= 0),
  amount_applied numeric(14, 2) not null default 0 check (amount_applied >= 0),
  journal_entry_id uuid,
  notes text check (notes is null or length(notes) <= 2000),
  issued_at timestamptz,
  voided_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint documents_id_org_key unique (id, organization_id),
  constraint documents_party_fkey
    foreign key (party_id, organization_id)
    references public.parties(id, organization_id) on delete restrict,
  constraint documents_fiscal_year_fkey
    foreign key (fiscal_year_id, organization_id)
    references public.fiscal_years(id, organization_id) on delete restrict,
  constraint documents_journal_entry_fkey
    foreign key (journal_entry_id, organization_id)
    references public.journal_entries(id, organization_id) on delete restrict,
  constraint documents_number_key
    unique (organization_id, doc_type, fiscal_year_id, number),
  constraint documents_totals_check check (total = subtotal + tax_total),
  constraint documents_due_date_check check (
    (
      doc_type in ('sales_invoice', 'purchase_bill')
      and due_date is not null
      and due_date >= issue_date
    )
    or (
      doc_type in ('sales_credit_note', 'purchase_debit_note')
      and due_date is null
    )
  ),
  constraint documents_status_fields_check check (
    (
      status = 'draft'
      and number is null
      and fiscal_year_id is null
      and journal_entry_id is null
    )
    or (
      status in ('issued', 'partially_paid', 'paid', 'partially_applied', 'applied')
      and number is not null
      and fiscal_year_id is not null
      and journal_entry_id is not null
    )
    or (
      status = 'void'
      and number is null
      and fiscal_year_id is null
      and journal_entry_id is null
    )
  ),
  constraint documents_status_type_check check (
    (doc_type in ('sales_invoice', 'purchase_bill')
      and status in ('draft', 'issued', 'partially_paid', 'paid', 'void'))
    or (doc_type in ('sales_credit_note', 'purchase_debit_note')
      and status in ('draft', 'issued', 'partially_applied', 'applied', 'void'))
  ),
  constraint documents_payment_cap_check check (
    amount_paid + amount_credited <= total
  ),
  constraint documents_application_cap_check check (
    amount_applied <= total
  ),
  constraint documents_note_amounts_check check (
    (doc_type in ('sales_invoice', 'purchase_bill') and amount_applied = 0)
    or (doc_type in ('sales_credit_note', 'purchase_debit_note')
      and amount_paid = 0 and amount_credited = 0)
  )
);

create unique index documents_journal_entry_key
  on public.documents (journal_entry_id)
  where journal_entry_id is not null;

create index documents_org_type_status_idx
  on public.documents (organization_id, doc_type, status, issue_date desc);
create index documents_org_party_idx
  on public.documents (organization_id, party_id, issue_date desc);
create index documents_org_due_idx
  on public.documents (organization_id, due_date)
  where due_date is not null;

create table public.document_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  document_id uuid not null,
  line_no integer not null check (line_no > 0),
  description text not null check (length(btrim(description)) between 1 and 500),
  quantity numeric(14, 4) not null check (quantity > 0),
  unit_price numeric(14, 2) not null check (unit_price >= 0),
  net_amount numeric(14, 2) not null check (net_amount > 0),
  tax_code_id uuid,
  tax_rate numeric(5, 2) not null default 0 check (tax_rate >= 0 and tax_rate <= 100),
  tax_amount numeric(14, 2) not null default 0 check (tax_amount >= 0),
  account_id uuid not null,
  total numeric(14, 2) not null check (total > 0),
  created_at timestamptz not null default now(),
  constraint document_lines_id_org_key unique (id, organization_id),
  constraint document_lines_line_key unique (document_id, line_no),
  constraint document_lines_document_fkey
    foreign key (document_id, organization_id)
    references public.documents(id, organization_id) on delete cascade,
  constraint document_lines_account_fkey
    foreign key (account_id, organization_id)
    references public.accounts(id, organization_id) on delete restrict,
  constraint document_lines_tax_code_fkey
    foreign key (tax_code_id, organization_id)
    references public.tax_codes(id, organization_id) on delete restrict,
  constraint document_lines_math_check check (
    net_amount = round(quantity * unit_price, 2)
    and total = net_amount + tax_amount
    and tax_amount = round(net_amount * tax_rate / 100, 2)
  ),
  constraint document_lines_zero_tax_check check (
    (tax_code_id is null and tax_rate = 0 and tax_amount = 0)
    or tax_code_id is not null
  )
);

create index document_lines_document_idx
  on public.document_lines (document_id, line_no);
create index document_lines_org_account_idx
  on public.document_lines (organization_id, account_id);

create table public.document_sequences (
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  doc_type text not null check (
    doc_type in ('sales_invoice', 'purchase_bill', 'sales_credit_note', 'purchase_debit_note')
  ),
  fiscal_year_id uuid not null,
  next_number bigint not null default 1 check (next_number > 0),
  updated_at timestamptz not null default now(),
  primary key (organization_id, doc_type, fiscal_year_id),
  constraint document_sequences_fy_fkey
    foreign key (fiscal_year_id, organization_id)
    references public.fiscal_years(id, organization_id) on delete cascade
);

create table public.party_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  party_id uuid not null,
  direction text not null check (direction in ('receipt', 'payment')),
  amount numeric(14, 2) not null check (amount > 0),
  unallocated_amount numeric(14, 2) not null check (unallocated_amount >= 0),
  paid_on date not null,
  method text not null check (length(btrim(method)) between 1 and 50),
  payment_account_id uuid not null,
  journal_entry_id uuid not null,
  client_request_id uuid not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint party_payments_id_org_key unique (id, organization_id),
  constraint party_payments_request_key unique (organization_id, client_request_id),
  constraint party_payments_journal_key unique (organization_id, journal_entry_id),
  constraint party_payments_unallocated_check check (unallocated_amount <= amount),
  constraint party_payments_party_fkey
    foreign key (party_id, organization_id)
    references public.parties(id, organization_id) on delete restrict,
  constraint party_payments_account_fkey
    foreign key (payment_account_id, organization_id)
    references public.payment_accounts(id, organization_id) on delete restrict,
  constraint party_payments_journal_fkey
    foreign key (journal_entry_id, organization_id)
    references public.journal_entries(id, organization_id) on delete restrict
);

create index party_payments_org_party_idx
  on public.party_payments (organization_id, party_id, paid_on desc);

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  payment_id uuid not null,
  document_id uuid not null,
  amount numeric(14, 2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  constraint payment_allocations_id_org_key unique (id, organization_id),
  constraint payment_allocations_payment_document_key unique (payment_id, document_id),
  constraint payment_allocations_payment_fkey
    foreign key (payment_id, organization_id)
    references public.party_payments(id, organization_id) on delete cascade,
  constraint payment_allocations_document_fkey
    foreign key (document_id, organization_id)
    references public.documents(id, organization_id) on delete restrict
);

create index payment_allocations_payment_idx
  on public.payment_allocations (payment_id, document_id);
create index payment_allocations_document_idx
  on public.payment_allocations (document_id);

create table public.credit_applications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  source_document_id uuid not null,
  target_document_id uuid not null,
  amount numeric(14, 2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  constraint credit_applications_id_org_key unique (id, organization_id),
  constraint credit_applications_source_target_key unique (source_document_id, target_document_id),
  constraint credit_applications_distinct_check check (source_document_id <> target_document_id),
  constraint credit_applications_source_fkey
    foreign key (source_document_id, organization_id)
    references public.documents(id, organization_id) on delete restrict,
  constraint credit_applications_target_fkey
    foreign key (target_document_id, organization_id)
    references public.documents(id, organization_id) on delete restrict
);

create index credit_applications_target_idx
  on public.credit_applications (target_document_id);
create index credit_applications_source_idx
  on public.credit_applications (source_document_id);

-- ---------------------------------------------------------------------------
-- Validation and guards
-- ---------------------------------------------------------------------------

create or replace function app_private.validate_tax_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text;
  v_postable boolean;
  v_active boolean;
begin
  select a.type, a.is_postable, a.is_active
  into v_type, v_postable, v_active
  from public.accounts a
  where a.id = new.account_id
    and a.organization_id = new.organization_id;

  if v_type is null then
    raise exception 'tax account not found' using errcode = '22023';
  end if;

  if new.kind = 'sales' and v_type <> 'liability' then
    raise exception 'sales tax account must be a liability' using errcode = '22023';
  end if;

  if new.kind = 'purchase' and v_type <> 'asset' then
    raise exception 'purchase tax account must be an asset' using errcode = '22023';
  end if;

  if not v_postable or not v_active then
    raise exception 'tax account must be postable and active' using errcode = '22023';
  end if;

  return new;
end;
$$;

create trigger tax_codes_validate
before insert or update on public.tax_codes
for each row execute function app_private.validate_tax_code();

create or replace function app_private.guard_party_kind_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind is distinct from old.kind and exists (
    select 1 from public.documents d
    where d.organization_id = old.organization_id
      and d.party_id = old.id
  ) then
    raise exception 'party kind cannot change after documents reference it'
      using errcode = '22023';
  end if;

  return new;
end;
$$;

create trigger parties_kind_guard
before update on public.parties
for each row execute function app_private.guard_party_kind_update();

create or replace function app_private.guard_tax_code_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.kind is distinct from old.kind or new.account_id is distinct from old.account_id)
     and exists (
       select 1 from public.document_lines l
       where l.organization_id = old.organization_id
         and l.tax_code_id = old.id
     ) then
    raise exception 'tax code kind/account cannot change after documents reference it'
      using errcode = '22023';
  end if;

  return new;
end;
$$;

create trigger tax_codes_reference_guard
before update on public.tax_codes
for each row execute function app_private.guard_tax_code_update();

create or replace function app_private.validate_document_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc_type text;
  v_account_type text;
  v_account_code text;
  v_tax_kind text;
  v_tax_rate numeric(5, 2);
begin
  select d.doc_type into v_doc_type
  from public.documents d
  where d.id = new.document_id
    and d.organization_id = new.organization_id;

  if v_doc_type is null then
    raise exception 'document not found' using errcode = '22023';
  end if;

  select a.type, a.code into v_account_type, v_account_code
  from public.accounts a
  where a.id = new.account_id
    and a.organization_id = new.organization_id;

  if v_account_type is null then
    raise exception 'line account not found' using errcode = '22023';
  end if;

  if v_account_code in ('1100', '2010', '1300', '2100') then
    raise exception 'control/tax accounts cannot be document lines' using errcode = '22023';
  end if;

  if v_doc_type in ('sales_invoice', 'sales_credit_note') and v_account_type <> 'income' then
    raise exception 'sales lines require an income account' using errcode = '22023';
  end if;

  if v_doc_type in ('purchase_bill', 'purchase_debit_note')
     and v_account_type not in ('expense', 'asset') then
    raise exception 'purchase lines require an expense or asset account'
      using errcode = '22023';
  end if;

  if new.tax_code_id is not null then
    select t.kind, t.rate into v_tax_kind, v_tax_rate
    from public.tax_codes t
    where t.id = new.tax_code_id
      and t.organization_id = new.organization_id
      and t.is_active;

    if v_tax_kind is null then
      raise exception 'tax code not found or inactive' using errcode = '22023';
    end if;

    if (v_doc_type in ('sales_invoice', 'sales_credit_note') and v_tax_kind <> 'sales')
       or (v_doc_type in ('purchase_bill', 'purchase_debit_note') and v_tax_kind <> 'purchase') then
      raise exception 'tax code direction does not match the document' using errcode = '22023';
    end if;

    if new.tax_rate <> v_tax_rate then
      raise exception 'tax rate snapshot does not match the tax code' using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

create trigger document_lines_validate
before insert or update on public.document_lines
for each row execute function app_private.validate_document_line();

create or replace function app_private.guard_document_lines()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  select d.status into v_status
  from public.documents d
  where d.id = coalesce(new.document_id, old.document_id);

  if v_status is distinct from 'draft' then
    raise exception 'document lines are immutable after issue' using errcode = 'P0001';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

create trigger document_lines_immutable
before update or delete on public.document_lines
for each row execute function app_private.guard_document_lines();

create or replace function app_private.guard_document_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.doc_type is distinct from old.doc_type
     or new.party_id is distinct from old.party_id
     or new.issue_date is distinct from old.issue_date
     or new.due_date is distinct from old.due_date
     or new.subtotal is distinct from old.subtotal
     or new.tax_total is distinct from old.tax_total
     or new.total is distinct from old.total
     or new.number is distinct from old.number
     or new.fiscal_year_id is distinct from old.fiscal_year_id
     or new.journal_entry_id is distinct from old.journal_entry_id then
    if old.status <> 'draft' then
      raise exception 'issued documents are immutable' using errcode = 'P0001';
    end if;
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'draft' and new.status in ('issued', 'void'))
      or (old.status = 'issued' and new.status in (
        'partially_paid', 'paid', 'partially_applied', 'applied'
      ))
      or (old.status = 'partially_paid' and new.status = 'paid')
      or (old.status = 'partially_applied' and new.status = 'applied')
    ) then
      raise exception 'invalid document status transition' using errcode = '55000';
    end if;
  end if;

  return new;
end;
$$;

create trigger documents_status_guard
before update on public.documents
for each row execute function app_private.guard_document_update();

create or replace function app_private.prevent_document_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'documents are voided, not deleted' using errcode = 'P0001';
end;
$$;

create trigger documents_no_delete
before delete on public.documents
for each row execute function app_private.prevent_document_delete();

create trigger documents_set_updated_at
before update on public.documents
for each row execute function app_private.set_updated_at();

create trigger parties_set_updated_at
before update on public.parties
for each row execute function app_private.set_updated_at();

create trigger tax_codes_set_updated_at
before update on public.tax_codes
for each row execute function app_private.set_updated_at();

-- Counter reconciliation, deferred so RPCs can update headers/allocations in any order.
create or replace function app_private.assert_document_counters()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc_id uuid;
  v_paid numeric;
  v_credited numeric;
  v_applied numeric;
  v_doc public.documents%rowtype;
begin
  if tg_table_name = 'payment_allocations' then
    v_doc_id := coalesce(new.document_id, old.document_id);

    select d.* into v_doc from public.documents d where d.id = v_doc_id;
    if v_doc.id is null then
      return null;
    end if;

    select coalesce(sum(a.amount), 0) into v_paid
    from public.payment_allocations a
    where a.document_id = v_doc_id;

    if v_paid <> v_doc.amount_paid then
      raise exception 'document paid counter is out of sync' using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'credit_applications' then
    v_doc_id := coalesce(new.target_document_id, old.target_document_id);
    select d.* into v_doc from public.documents d where d.id = v_doc_id;
    if v_doc.id is not null then
      select coalesce(sum(c.amount), 0) into v_credited
      from public.credit_applications c
      where c.target_document_id = v_doc_id;

      if v_credited <> v_doc.amount_credited then
        raise exception 'document credited counter is out of sync' using errcode = 'P0001';
      end if;
    end if;

    v_doc_id := coalesce(new.source_document_id, old.source_document_id);
    select d.* into v_doc from public.documents d where d.id = v_doc_id;
    if v_doc.id is not null then
      select coalesce(sum(c.amount), 0) into v_applied
      from public.credit_applications c
      where c.source_document_id = v_doc_id;

      if v_applied <> v_doc.amount_applied then
        raise exception 'document applied counter is out of sync' using errcode = 'P0001';
      end if;
    end if;
  end if;

  return null;
end;
$$;

create constraint trigger payment_allocations_counters
after insert or update or delete on public.payment_allocations
deferrable initially deferred
for each row execute function app_private.assert_document_counters();

create constraint trigger credit_applications_counters
after insert or update or delete on public.credit_applications
deferrable initially deferred
for each row execute function app_private.assert_document_counters();

create or replace function app_private.assert_payment_unallocated()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment_id uuid;
  v_allocated numeric;
  v_payment public.party_payments%rowtype;
begin
  v_payment_id := coalesce(new.payment_id, old.payment_id);

  select p.* into v_payment from public.party_payments p where p.id = v_payment_id;
  if v_payment.id is null then
    return null;
  end if;

  select coalesce(sum(a.amount), 0) into v_allocated
  from public.payment_allocations a
  where a.payment_id = v_payment_id;

  if v_allocated + v_payment.unallocated_amount <> v_payment.amount then
    raise exception 'payment unallocated counter is out of sync' using errcode = 'P0001';
  end if;

  return null;
end;
$$;

create constraint trigger payment_allocations_unallocated
after insert or update or delete on public.payment_allocations
deferrable initially deferred
for each row execute function app_private.assert_payment_unallocated();

create or replace function app_private.block_billing_reversal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reversal_of_entry_id is not null and (
    exists (
      select 1 from public.documents d
      where d.journal_entry_id = new.reversal_of_entry_id
    )
    or exists (
      select 1 from public.party_payments p
      where p.journal_entry_id = new.reversal_of_entry_id
    )
  ) then
    raise exception 'billing entries cannot be reversed through the generic path'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create trigger journal_entries_billing_reversal_guard
before insert on public.journal_entries
for each row execute function app_private.block_billing_reversal();

alter function app_private.validate_tax_code() owner to postgres;
alter function app_private.guard_party_kind_update() owner to postgres;
alter function app_private.guard_tax_code_update() owner to postgres;
alter function app_private.validate_document_line() owner to postgres;
alter function app_private.guard_document_lines() owner to postgres;
alter function app_private.guard_document_update() owner to postgres;
alter function app_private.prevent_document_delete() owner to postgres;
alter function app_private.assert_document_counters() owner to postgres;
alter function app_private.assert_payment_unallocated() owner to postgres;
alter function app_private.block_billing_reversal() owner to postgres;

revoke all on function app_private.validate_tax_code() from public, anon;
revoke all on function app_private.guard_party_kind_update() from public, anon;
revoke all on function app_private.guard_tax_code_update() from public, anon;
revoke all on function app_private.validate_document_line() from public, anon;
revoke all on function app_private.guard_document_lines() from public, anon;
revoke all on function app_private.guard_document_update() from public, anon;
revoke all on function app_private.prevent_document_delete() from public, anon;
revoke all on function app_private.assert_document_counters() from public, anon;
revoke all on function app_private.assert_payment_unallocated() from public, anon;
revoke all on function app_private.block_billing_reversal() from public, anon;

-- ---------------------------------------------------------------------------
-- Audit
-- ---------------------------------------------------------------------------

create trigger parties_audit
after insert or update or delete on public.parties
for each row execute function app_private.audit_journal_change();

create trigger tax_codes_audit
after insert or update or delete on public.tax_codes
for each row execute function app_private.audit_journal_change();

create trigger documents_audit
after insert or update or delete on public.documents
for each row execute function app_private.audit_journal_change();

create trigger document_lines_audit
after insert or update or delete on public.document_lines
for each row execute function app_private.audit_journal_change();

create trigger party_payments_audit
after insert or update or delete on public.party_payments
for each row execute function app_private.audit_journal_change();

create trigger payment_allocations_audit
after insert or update or delete on public.payment_allocations
for each row execute function app_private.audit_journal_change();

create trigger credit_applications_audit
after insert or update or delete on public.credit_applications
for each row execute function app_private.audit_journal_change();

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------

alter table public.parties enable row level security;
alter table public.tax_codes enable row level security;
alter table public.documents enable row level security;
alter table public.document_lines enable row level security;
alter table public.document_sequences enable row level security;
alter table public.party_payments enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.credit_applications enable row level security;

create policy parties_select
  on public.parties for select to authenticated
  using (app_private.can_read_journal(organization_id));
create policy parties_tenant_guard
  on public.parties as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy tax_codes_select
  on public.tax_codes for select to authenticated
  using (app_private.can_read_journal(organization_id));
create policy tax_codes_tenant_guard
  on public.tax_codes as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy documents_select
  on public.documents for select to authenticated
  using (app_private.can_read_journal(organization_id));
create policy documents_tenant_guard
  on public.documents as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy document_lines_select
  on public.document_lines for select to authenticated
  using (app_private.can_read_journal(organization_id));
create policy document_lines_tenant_guard
  on public.document_lines as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy party_payments_select
  on public.party_payments for select to authenticated
  using (app_private.can_read_journal(organization_id));
create policy party_payments_tenant_guard
  on public.party_payments as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy payment_allocations_select
  on public.payment_allocations for select to authenticated
  using (app_private.can_read_journal(organization_id));
create policy payment_allocations_tenant_guard
  on public.payment_allocations as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy credit_applications_select
  on public.credit_applications for select to authenticated
  using (app_private.can_read_journal(organization_id));
create policy credit_applications_tenant_guard
  on public.credit_applications as restrictive for all to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

revoke all on table public.parties from public, anon, authenticated, service_role;
revoke all on table public.tax_codes from public, anon, authenticated, service_role;
revoke all on table public.documents from public, anon, authenticated, service_role;
revoke all on table public.document_lines from public, anon, authenticated, service_role;
revoke all on table public.document_sequences from public, anon, authenticated, service_role;
revoke all on table public.party_payments from public, anon, authenticated, service_role;
revoke all on table public.payment_allocations from public, anon, authenticated, service_role;
revoke all on table public.credit_applications from public, anon, authenticated, service_role;

grant select on table public.parties to authenticated;
grant select on table public.tax_codes to authenticated;
grant select on table public.documents to authenticated;
grant select on table public.document_lines to authenticated;
grant select on table public.party_payments to authenticated;
grant select on table public.payment_allocations to authenticated;
grant select on table public.credit_applications to authenticated;

-- ---------------------------------------------------------------------------
-- Default accounts and template rows
-- ---------------------------------------------------------------------------

insert into public.account_templates (
  template_group, code, name, type, subtype, parent_code,
  normal_balance, is_postable, sort_order
)
select
  g.template_group,
  '1300',
  'Tax Receivable',
  'asset',
  null,
  '1000',
  'debit',
  true,
  135
from (values ('general'), ('retail'), ('salon'), ('tours'), ('services')) as g(template_group)
on conflict (template_group, code) do nothing;

create or replace function app_private.ensure_billing_defaults(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text;
  v_normal text;
  v_postable boolean;
  v_active boolean;
begin
  if not exists (
    select 1 from public.organizations o where o.id = p_org_id
  ) then
    return;
  end if;

  if not exists (
    select 1 from public.accounts a where a.organization_id = p_org_id
  ) then
    return;
  end if;

  perform app_private.ensure_collection_defaults(p_org_id);

  select a.type, a.normal_balance, a.is_postable, a.is_active
  into v_type, v_normal, v_postable, v_active
  from public.accounts a
  where a.organization_id = p_org_id and a.code = '2100';

  if found then
    if v_type <> 'liability' or v_normal <> 'credit' or not v_postable or not v_active then
      raise exception 'account 2100 conflicts with Tax Payable' using errcode = '22023';
    end if;
  else
    insert into public.accounts (
      organization_id, code, name, type, normal_balance,
      is_postable, is_system, is_active
    ) values (
      p_org_id, '2100', 'Tax Payable', 'liability', 'credit', true, true, true
    );
  end if;

  select a.type, a.normal_balance, a.is_postable, a.is_active
  into v_type, v_normal, v_postable, v_active
  from public.accounts a
  where a.organization_id = p_org_id and a.code = '1300';

  if found then
    if v_type <> 'asset' or v_normal <> 'debit' or not v_postable or not v_active then
      raise exception 'account 1300 conflicts with Tax Receivable' using errcode = '22023';
    end if;
  else
    insert into public.accounts (
      organization_id, code, name, type, normal_balance,
      is_postable, is_system, is_active
    ) values (
      p_org_id, '1300', 'Tax Receivable', 'asset', 'debit', true, true, true
    );
  end if;
end;
$$;

alter function app_private.ensure_billing_defaults(uuid) owner to postgres;
revoke all on function app_private.ensure_billing_defaults(uuid) from public, anon, authenticated;

do $$
declare
  v_org record;
begin
  for v_org in select distinct a.organization_id from public.accounts a loop
    begin
      perform app_private.ensure_billing_defaults(v_org.organization_id);
    exception when others then
      raise warning 'billing defaults skipped for organization %: %',
        v_org.organization_id, sqlerrm;
    end;
  end loop;
end;
$$;

commit;