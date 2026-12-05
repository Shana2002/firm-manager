-- Phase 4: billing security-definer RPCs.

begin;

-- ---------------------------------------------------------------------------
-- Shared validation helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.compute_document_lines(
  p_org_id uuid,
  p_doc_type text,
  p_lines jsonb
)
returns table (lines jsonb, subtotal numeric, tax_total numeric, total numeric)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line jsonb;
  v_computed jsonb := '[]'::jsonb;
  v_line_no integer := 0;
  v_description text;
  v_quantity numeric(14, 4);
  v_unit_price numeric(14, 2);
  v_account_id uuid;
  v_tax_code_id uuid;
  v_rate numeric(5, 2);
  v_net numeric(14, 2);
  v_tax numeric(14, 2);
  v_line_total numeric(14, 2);
  v_subtotal numeric := 0;
  v_tax_total numeric := 0;
begin
  if p_doc_type not in (
    'sales_invoice', 'purchase_bill', 'sales_credit_note', 'purchase_debit_note'
  ) then
    raise exception 'invalid document type' using errcode = '22023';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'document lines must be an array' using errcode = '22023';
  end if;

  if jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 100 then
    raise exception 'document must have between 1 and 100 lines' using errcode = '22023';
  end if;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_line_no := v_line_no + 1;
    v_description := btrim(coalesce(v_line->>'description', ''));
    v_quantity := (v_line->>'quantity')::numeric;
    v_unit_price := (v_line->>'unit_price')::numeric;
    v_account_id := (v_line->>'account_id')::uuid;
    v_tax_code_id := nullif(v_line->>'tax_code_id', '')::uuid;

    if length(v_description) not between 1 and 500 then
      raise exception 'line % needs a description', v_line_no using errcode = '22023';
    end if;

    if v_quantity is null or v_quantity <= 0
       or v_quantity > 9999999999.9999 then
      raise exception 'line % has an invalid quantity', v_line_no using errcode = '22023';
    end if;

    if v_unit_price is null or v_unit_price < 0
       or v_unit_price > 999999999999.99 then
      raise exception 'line % has an invalid unit price', v_line_no using errcode = '22023';
    end if;

    v_net := round(v_quantity * v_unit_price, 2);

    if v_net <= 0 or v_net > 999999999999.99 then
      raise exception 'line % net amount is invalid', v_line_no using errcode = '22023';
    end if;

    v_rate := 0;

    if v_tax_code_id is not null then
      select t.rate into v_rate
      from public.tax_codes t
      where t.id = v_tax_code_id
        and t.organization_id = p_org_id
        and t.is_active;

      if v_rate is null then
        raise exception 'line % tax code is invalid', v_line_no using errcode = '22023';
      end if;

      if (p_doc_type in ('sales_invoice', 'sales_credit_note') and not exists (
          select 1 from public.tax_codes t
          where t.id = v_tax_code_id and t.kind = 'sales'
        ))
        or (p_doc_type in ('purchase_bill', 'purchase_debit_note') and not exists (
          select 1 from public.tax_codes t
          where t.id = v_tax_code_id and t.kind = 'purchase'
        )) then
        raise exception 'line % tax code direction is invalid', v_line_no
          using errcode = '22023';
      end if;
    end if;

    v_tax := round(v_net * v_rate / 100, 2);
    v_line_total := v_net + v_tax;

    if v_line_total > 999999999999.99 then
      raise exception 'line % total is too large', v_line_no using errcode = '22023';
    end if;

    v_subtotal := v_subtotal + v_net;
    v_tax_total := v_tax_total + v_tax;

    v_computed := v_computed || jsonb_build_array(
      jsonb_build_object(
        'line_no', v_line_no,
        'description', v_description,
        'quantity', v_quantity::text,
        'unit_price', v_unit_price::text,
        'net_amount', v_net::text,
        'tax_code_id', v_tax_code_id,
        'tax_rate', v_rate::text,
        'tax_amount', v_tax::text,
        'account_id', v_account_id,
        'total', v_line_total::text
      )
    );
  end loop;

  if v_subtotal <= 0 or v_subtotal > 999999999999.99
     or v_tax_total > 999999999999.99
     or v_subtotal + v_tax_total > 999999999999.99 then
    raise exception 'document totals are out of range' using errcode = '22023';
  end if;

  return query select v_computed, v_subtotal, v_tax_total, v_subtotal + v_tax_total;
end;
$$;

create or replace function app_private.walk_document_lines(p_org_id uuid, p_lines jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line jsonb;
begin
  for v_line in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'invalid document line' using errcode = '22023';
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Parties and tax codes
-- ---------------------------------------------------------------------------

create or replace function public.create_party(
  p_org_id uuid,
  p_kind text,
  p_name text,
  p_email text default null,
  p_phone text default null,
  p_tax_id text default null,
  p_billing_address text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_id uuid;
begin
  if v_actor is null or not app_private.can_post_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_kind not in ('customer', 'vendor', 'both') then
    raise exception 'invalid party kind' using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_name, ''))) not between 1 and 200 then
    raise exception 'party name is required' using errcode = '22023';
  end if;

  perform app_private.ensure_billing_defaults(p_org_id);

  insert into public.parties (
    organization_id, kind, name, email, phone, tax_id, billing_address, created_by
  ) values (
    p_org_id, p_kind, btrim(p_name),
    nullif(btrim(coalesce(p_email, '')), ''),
    nullif(btrim(coalesce(p_phone, '')), ''),
    nullif(btrim(coalesce(p_tax_id, '')), ''),
    nullif(btrim(coalesce(p_billing_address, '')), ''),
    v_actor
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.update_party(
  p_party_id uuid,
  p_kind text,
  p_name text,
  p_email text default null,
  p_phone text default null,
  p_tax_id text default null,
  p_billing_address text default null,
  p_is_active boolean default true
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_party public.parties%rowtype;
begin
  select p.* into v_party from public.parties p where p.id = p_party_id for update;
  if not found then
    raise exception 'party not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_party.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_kind not in ('customer', 'vendor', 'both') then
    raise exception 'invalid party kind' using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_name, ''))) not between 1 and 200 then
    raise exception 'party name is required' using errcode = '22023';
  end if;

  update public.parties
  set kind = p_kind,
      name = btrim(p_name),
      email = nullif(btrim(coalesce(p_email, '')), ''),
      phone = nullif(btrim(coalesce(p_phone, '')), ''),
      tax_id = nullif(btrim(coalesce(p_tax_id, '')), ''),
      billing_address = nullif(btrim(coalesce(p_billing_address, '')), ''),
      is_active = p_is_active
  where id = p_party_id;
end;
$$;

create or replace function public.archive_party(p_party_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select p.organization_id into v_org from public.parties p where p.id = p_party_id for update;
  if v_org is null then
    raise exception 'party not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.parties set is_active = false where id = p_party_id;
end;
$$;

create or replace function public.create_tax_code(
  p_org_id uuid,
  p_code text,
  p_name text,
  p_kind text,
  p_rate numeric,
  p_account_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not app_private.can_post_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_kind not in ('sales', 'purchase') then
    raise exception 'invalid tax code kind' using errcode = '22023';
  end if;

  if p_rate is null or p_rate < 0 or p_rate > 100 then
    raise exception 'invalid tax rate' using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_code, ''))) not between 1 and 32
     or length(btrim(coalesce(p_name, ''))) not between 1 and 100 then
    raise exception 'tax code and name are required' using errcode = '22023';
  end if;

  perform app_private.ensure_billing_defaults(p_org_id);

  insert into public.tax_codes (
    organization_id, code, name, kind, rate, account_id, created_by
  ) values (
    p_org_id, btrim(p_code), btrim(p_name), p_kind, p_rate, p_account_id, auth.uid()
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.update_tax_code(
  p_tax_code_id uuid,
  p_code text,
  p_name text,
  p_rate numeric,
  p_account_id uuid,
  p_is_active boolean default true
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code public.tax_codes%rowtype;
begin
  select t.* into v_code from public.tax_codes t where t.id = p_tax_code_id for update;
  if not found then
    raise exception 'tax code not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_code.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_rate is null or p_rate < 0 or p_rate > 100 then
    raise exception 'invalid tax rate' using errcode = '22023';
  end if;

  update public.tax_codes
  set code = btrim(p_code),
      name = btrim(p_name),
      rate = p_rate,
      account_id = p_account_id,
      is_active = p_is_active
  where id = p_tax_code_id;
end;
$$;

create or replace function public.archive_tax_code(p_tax_code_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select t.organization_id into v_org
  from public.tax_codes t
  where t.id = p_tax_code_id
  for update;

  if v_org is null then
    raise exception 'tax code not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.tax_codes set is_active = false where id = p_tax_code_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Document lifecycle
-- ---------------------------------------------------------------------------

create or replace function public.create_document(
  p_org_id uuid,
  p_doc_type text,
  p_party_id uuid,
  p_issue_date date,
  p_due_date date,
  p_notes text,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_party public.parties%rowtype;
  v_computed record;
  v_line jsonb;
  v_doc_id uuid;
begin
  if v_actor is null or not app_private.can_post_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_doc_type not in (
    'sales_invoice', 'purchase_bill', 'sales_credit_note', 'purchase_debit_note'
  ) then
    raise exception 'invalid document type' using errcode = '22023';
  end if;

  select p.* into v_party
  from public.parties p
  where p.id = p_party_id
    and p.organization_id = p_org_id
    and p.is_active;

  if not found then
    raise exception 'party is invalid or inactive' using errcode = '22023';
  end if;

  if p_doc_type in ('sales_invoice', 'sales_credit_note')
     and v_party.kind not in ('customer', 'both') then
    raise exception 'sales documents require a customer' using errcode = '22023';
  end if;

  if p_doc_type in ('purchase_bill', 'purchase_debit_note')
     and v_party.kind not in ('vendor', 'both') then
    raise exception 'purchase documents require a vendor' using errcode = '22023';
  end if;

  if p_issue_date is null then
    raise exception 'issue date is required' using errcode = '22023';
  end if;

  if p_doc_type in ('sales_invoice', 'purchase_bill') then
    if p_due_date is null or p_due_date < p_issue_date then
      raise exception 'due date must be on or after the issue date' using errcode = '22023';
    end if;
  elsif p_due_date is not null then
    raise exception 'credit/debit notes do not have a due date' using errcode = '22023';
  end if;

  perform app_private.ensure_billing_defaults(p_org_id);
  perform app_private.walk_document_lines(p_org_id, p_lines);

  select * into v_computed
  from app_private.compute_document_lines(p_org_id, p_doc_type, p_lines);

  insert into public.documents (
    organization_id, doc_type, party_id, status, issue_date, due_date,
    subtotal, tax_total, total, notes, created_by
  ) values (
    p_org_id, p_doc_type, p_party_id, 'draft', p_issue_date, p_due_date,
    v_computed.subtotal, v_computed.tax_total, v_computed.total,
    nullif(btrim(coalesce(p_notes, '')), ''), v_actor
  )
  returning id into v_doc_id;

  for v_line in select value from jsonb_array_elements(v_computed.lines) loop
    insert into public.document_lines (
      organization_id, document_id, line_no, description, quantity,
      unit_price, net_amount, tax_code_id, tax_rate, tax_amount, account_id, total
    ) values (
      p_org_id, v_doc_id, (v_line->>'line_no')::integer,
      v_line->>'description', (v_line->>'quantity')::numeric,
      (v_line->>'unit_price')::numeric, (v_line->>'net_amount')::numeric,
      nullif(v_line->>'tax_code_id', '')::uuid,
      (v_line->>'tax_rate')::numeric, (v_line->>'tax_amount')::numeric,
      (v_line->>'account_id')::uuid, (v_line->>'total')::numeric
    );
  end loop;

  return v_doc_id;
end;
$$;

create or replace function public.update_document(
  p_document_id uuid,
  p_party_id uuid,
  p_issue_date date,
  p_due_date date,
  p_notes text,
  p_lines jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_party public.parties%rowtype;
  v_computed record;
  v_line jsonb;
begin
  select d.* into v_doc from public.documents d where d.id = p_document_id for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_doc.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_doc.status <> 'draft' then
    raise exception 'only drafts can be edited' using errcode = '55000';
  end if;

  select p.* into v_party
  from public.parties p
  where p.id = p_party_id
    and p.organization_id = v_doc.organization_id
    and p.is_active;

  if not found then
    raise exception 'party is invalid or inactive' using errcode = '22023';
  end if;

  if v_doc.doc_type in ('sales_invoice', 'sales_credit_note')
     and v_party.kind not in ('customer', 'both') then
    raise exception 'sales documents require a customer' using errcode = '22023';
  end if;

  if v_doc.doc_type in ('purchase_bill', 'purchase_debit_note')
     and v_party.kind not in ('vendor', 'both') then
    raise exception 'purchase documents require a vendor' using errcode = '22023';
  end if;

  if p_issue_date is null then
    raise exception 'issue date is required' using errcode = '22023';
  end if;

  if v_doc.doc_type in ('sales_invoice', 'purchase_bill') then
    if p_due_date is null or p_due_date < p_issue_date then
      raise exception 'due date must be on or after the issue date' using errcode = '22023';
    end if;
  elsif p_due_date is not null then
    raise exception 'credit/debit notes do not have a due date' using errcode = '22023';
  end if;

  perform app_private.ensure_billing_defaults(v_doc.organization_id);
  perform app_private.walk_document_lines(v_doc.organization_id, p_lines);

  select * into v_computed
  from app_private.compute_document_lines(v_doc.organization_id, v_doc.doc_type, p_lines);

  delete from public.document_lines where document_id = p_document_id;

  update public.documents
  set party_id = p_party_id,
      issue_date = p_issue_date,
      due_date = p_due_date,
      subtotal = v_computed.subtotal,
      tax_total = v_computed.tax_total,
      total = v_computed.total,
      notes = nullif(btrim(coalesce(p_notes, '')), '')
  where id = p_document_id;

  for v_line in select value from jsonb_array_elements(v_computed.lines) loop
    insert into public.document_lines (
      organization_id, document_id, line_no, description, quantity,
      unit_price, net_amount, tax_code_id, tax_rate, tax_amount, account_id, total
    ) values (
      v_doc.organization_id, p_document_id, (v_line->>'line_no')::integer,
      v_line->>'description', (v_line->>'quantity')::numeric,
      (v_line->>'unit_price')::numeric, (v_line->>'net_amount')::numeric,
      nullif(v_line->>'tax_code_id', '')::uuid,
      (v_line->>'tax_rate')::numeric, (v_line->>'tax_amount')::numeric,
      (v_line->>'account_id')::uuid, (v_line->>'total')::numeric
    );
  end loop;
end;
$$;

create or replace function public.issue_document(p_document_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_fy uuid;
  v_number bigint;
  v_lines jsonb := '[]'::jsonb;
  v_control uuid;
  v_entry_id uuid;
  v_voucher_number bigint;
  v_debit numeric;
  v_credit numeric;
  v_group record;
  v_count integer := 0;
begin
  select d.* into v_doc from public.documents d where d.id = p_document_id for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_doc.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_doc.status <> 'draft' then
    if v_doc.status in ('issued', 'partially_paid', 'paid', 'partially_applied', 'applied') then
      return v_doc.id;
    end if;

    raise exception 'document cannot be issued from its current status'
      using errcode = '55000';
  end if;

  perform app_private.ensure_billing_defaults(v_doc.organization_id);

  select fy.id into v_fy
  from public.fiscal_years fy
  where fy.organization_id = v_doc.organization_id
    and v_doc.issue_date between fy.start_date and fy.end_date
    and fy.status = 'open';

  if v_fy is null then
    raise exception 'no open fiscal year covers the issue date' using errcode = '22023';
  end if;

  if v_doc.doc_type in ('sales_invoice', 'sales_credit_note') then
    select a.id into v_control from public.accounts a
    where a.organization_id = v_doc.organization_id and a.code = '1100';
  else
    select a.id into v_control from public.accounts a
    where a.organization_id = v_doc.organization_id and a.code = '2010';
  end if;

  if v_control is null then
    raise exception 'receivable/payable control account is missing' using errcode = '22023';
  end if;

  if v_doc.doc_type in ('sales_invoice', 'purchase_bill') then
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_control, 'debit',
        case when v_doc.doc_type = 'sales_invoice' then v_doc.total::text else '0' end,
        'credit',
        case when v_doc.doc_type = 'purchase_bill' then v_doc.total::text else '0' end)
    );
  elsif v_doc.doc_type = 'sales_credit_note' then
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_control, 'debit', '0', 'credit', v_doc.total::text)
    );
  else
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_control, 'debit', v_doc.total::text, 'credit', '0')
    );
  end if;

  for v_group in
    select l.account_id, sum(l.net_amount) as amount
    from public.document_lines l
    where l.document_id = v_doc.id
    group by l.account_id
    order by l.account_id
  loop
    if v_group.amount <= 0 then
      raise exception 'document has an invalid net group' using errcode = '22023';
    end if;

    if v_doc.doc_type = 'sales_invoice' then
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_group.account_id, 'debit', '0',
          'credit', v_group.amount::text)
      );
    elsif v_doc.doc_type = 'sales_credit_note' then
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_group.account_id, 'debit', v_group.amount::text,
          'credit', '0')
      );
    elsif v_doc.doc_type = 'purchase_bill' then
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_group.account_id, 'debit', v_group.amount::text,
          'credit', '0')
      );
    else
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_group.account_id, 'debit', '0',
          'credit', v_group.amount::text)
      );
    end if;
    v_count := v_count + 1;
  end loop;

  for v_group in
    select t.account_id, sum(l.tax_amount) as amount
    from public.document_lines l
    join public.tax_codes t on t.id = l.tax_code_id
    where l.document_id = v_doc.id
      and l.tax_amount > 0
    group by t.account_id
    order by t.account_id
  loop
    if v_doc.doc_type in ('sales_invoice', 'sales_credit_note') then
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_group.account_id, 'debit',
          case when v_doc.doc_type = 'sales_credit_note' then v_group.amount::text else '0' end,
          'credit',
          case when v_doc.doc_type = 'sales_invoice' then v_group.amount::text else '0' end)
      );
    else
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_group.account_id, 'debit',
          case when v_doc.doc_type = 'purchase_bill' then v_group.amount::text else '0' end,
          'credit',
          case when v_doc.doc_type = 'purchase_debit_note' then v_group.amount::text else '0' end)
      );
    end if;
    v_count := v_count + 1;
  end loop;

  if v_count + 1 > 200 then
    raise exception 'document has too many posting groups' using errcode = '22023';
  end if;

  insert into public.document_sequences (
    organization_id, doc_type, fiscal_year_id, next_number
  ) values (
    v_doc.organization_id, v_doc.doc_type, v_fy, 1
  )
  on conflict (organization_id, doc_type, fiscal_year_id) do nothing;

  select ds.next_number into v_number
  from public.document_sequences ds
  where ds.organization_id = v_doc.organization_id
    and ds.doc_type = v_doc.doc_type
    and ds.fiscal_year_id = v_fy
  for update;

  update public.document_sequences
  set next_number = v_number + 1,
      updated_at = now()
  where organization_id = v_doc.organization_id
    and doc_type = v_doc.doc_type
    and fiscal_year_id = v_fy;

  select entry_id, voucher_number, total_debit, total_credit
  into v_entry_id, v_voucher_number, v_debit, v_credit
  from public.post_voucher(
    v_doc.organization_id,
    'journal',
    v_doc.issue_date,
    left(v_doc.doc_type || ' ' || v_number::text, 500),
    'document:' || v_doc.id::text,
    v_lines
  );

  update public.documents
  set status = 'issued',
      number = v_number,
      fiscal_year_id = v_fy,
      journal_entry_id = v_entry_id,
      issued_at = now()
  where id = v_doc.id;

  return v_doc.id;
end;
$$;

create or replace function public.void_document(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
begin
  select d.* into v_doc from public.documents d where d.id = p_document_id for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_doc.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_doc.status = 'void' then
    return;
  end if;

  if v_doc.status <> 'draft' then
    raise exception 'only drafts can be voided; issue a credit/debit note instead'
      using errcode = '55000';
  end if;

  update public.documents
  set status = 'void', voided_at = now()
  where id = v_doc.id;
end;
$$;

create or replace function public.apply_credit(
  p_source_document_id uuid,
  p_target_document_id uuid,
  p_amount numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.documents%rowtype;
  v_target public.documents%rowtype;
  v_source_remaining numeric;
  v_target_outstanding numeric;
begin
  if p_amount is null or p_amount <= 0 or p_amount > 999999999999.99 then
    raise exception 'invalid credit amount' using errcode = '22023';
  end if;

  perform 1
  from public.documents d
  where d.id in (p_source_document_id, p_target_document_id)
  order by d.id
  for update;

  select d.* into v_source from public.documents d where d.id = p_source_document_id;
  select d.* into v_target from public.documents d where d.id = p_target_document_id;

  if v_source.id is null or v_target.id is null
     or v_source.organization_id <> v_target.organization_id then
    raise exception 'document not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_source.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_source.doc_type not in ('sales_credit_note', 'purchase_debit_note')
     or v_target.doc_type not in ('sales_invoice', 'purchase_bill')
     or v_source.party_id <> v_target.party_id
     or (v_source.doc_type = 'sales_credit_note' and v_target.doc_type <> 'sales_invoice')
     or (v_source.doc_type = 'purchase_debit_note' and v_target.doc_type <> 'purchase_bill') then
    raise exception 'credit note and target do not match' using errcode = '22023';
  end if;

  if v_source.status not in ('issued', 'partially_applied')
     or v_target.status not in ('issued', 'partially_paid') then
    raise exception 'credit note or target is not open' using errcode = '55000';
  end if;

  v_source_remaining := v_source.total - v_source.amount_applied;
  v_target_outstanding := v_target.total - v_target.amount_paid - v_target.amount_credited;

  if p_amount > v_source_remaining or p_amount > v_target_outstanding then
    raise exception 'credit application exceeds a remaining balance' using errcode = '22023';
  end if;

  insert into public.credit_applications (
    organization_id, source_document_id, target_document_id, amount
  ) values (
    v_source.organization_id, p_source_document_id, p_target_document_id, p_amount
  )
  on conflict (source_document_id, target_document_id)
  do update set amount = public.credit_applications.amount + excluded.amount;

  update public.documents
  set amount_applied = amount_applied + p_amount,
      status = case
        when amount_applied + p_amount >= total then 'applied'
        else 'partially_applied'
      end
  where id = p_source_document_id;

  update public.documents
  set amount_credited = amount_credited + p_amount,
      status = case
        when amount_paid + amount_credited + p_amount >= total then 'paid'
        else 'partially_paid'
      end
  where id = p_target_document_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Party payments and allocations
-- ---------------------------------------------------------------------------

create or replace function public.record_party_payment(
  p_org_id uuid,
  p_party_id uuid,
  p_direction text,
  p_amount numeric,
  p_paid_on date,
  p_method text,
  p_payment_account_id uuid,
  p_allocations jsonb,
  p_client_request_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_party public.parties%rowtype;
  v_existing public.party_payments%rowtype;
  v_payment_id uuid := gen_random_uuid();
  v_payment_ledger uuid;
  v_control uuid;
  v_entry_id uuid;
  v_voucher_number bigint;
  v_debit numeric;
  v_credit numeric;
  v_alloc record;
  v_doc public.documents%rowtype;
  v_alloc_total numeric := 0;
  v_seen uuid[] := array[]::uuid[];
  v_outstanding numeric;
  v_lines jsonb;
  v_ref text;
begin
  if v_actor is null or not app_private.can_post_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_client_request_id is null then
    raise exception 'client request id is required' using errcode = '22023';
  end if;

  select p.* into v_party
  from public.parties p
  where p.id = p_party_id and p.organization_id = p_org_id and p.is_active;
  if not found then
    raise exception 'party is invalid or inactive' using errcode = '22023';
  end if;

  if p_direction not in ('receipt', 'payment') then
    raise exception 'invalid payment direction' using errcode = '22023';
  end if;

  if p_direction = 'receipt' and v_party.kind not in ('customer', 'both') then
    raise exception 'receipts require a customer' using errcode = '22023';
  end if;

  if p_direction = 'payment' and v_party.kind not in ('vendor', 'both') then
    raise exception 'payments require a vendor' using errcode = '22023';
  end if;

  select p.* into v_existing
  from public.party_payments p
  where p.organization_id = p_org_id
    and p.client_request_id = p_client_request_id;

  if found then
    if v_existing.party_id <> p_party_id
       or v_existing.direction <> p_direction
       or v_existing.amount <> p_amount then
      raise exception 'client request id was already used with different details'
        using errcode = '55000';
    end if;

    return v_existing.id;
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 999999999999.99 then
    raise exception 'invalid payment amount' using errcode = '22023';
  end if;

  if p_paid_on is null or length(btrim(coalesce(p_method, ''))) not between 1 and 50 then
    raise exception 'payment date and method are required' using errcode = '22023';
  end if;

  select pa.ledger_account_id into v_payment_ledger
  from public.payment_accounts pa
  where pa.id = p_payment_account_id
    and pa.organization_id = p_org_id
    and pa.is_active;

  if v_payment_ledger is null or not exists (
    select 1 from public.accounts a
    where a.id = v_payment_ledger and a.type = 'asset'
      and a.is_postable and a.is_active
  ) then
    raise exception 'payment account is invalid' using errcode = '22023';
  end if;

  perform app_private.ensure_billing_defaults(p_org_id);

  if p_allocations is not null and jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'allocations must be an array' using errcode = '22023';
  end if;

  for v_alloc in
    select *
    from jsonb_to_recordset(coalesce(p_allocations, '[]'::jsonb))
      as x(document_id uuid, amount numeric)
    order by document_id
  loop
    if v_alloc.document_id is null or v_alloc.amount is null or v_alloc.amount <= 0 then
      raise exception 'invalid allocation' using errcode = '22023';
    end if;

    if v_alloc.document_id = any(v_seen) then
      raise exception 'duplicate allocation document' using errcode = '22023';
    end if;

    v_seen := v_seen || v_alloc.document_id;
    v_alloc_total := v_alloc_total + v_alloc.amount;
  end loop;

  if v_alloc_total > p_amount then
    raise exception 'allocations exceed the payment amount' using errcode = '22023';
  end if;

  for v_alloc in
    select *
    from jsonb_to_recordset(coalesce(p_allocations, '[]'::jsonb))
      as x(document_id uuid, amount numeric)
    order by document_id
  loop
    select d.* into v_doc
    from public.documents d
    where d.id = v_alloc.document_id
    for update;

    if v_doc.id is null
       or v_doc.organization_id <> p_org_id
       or v_doc.party_id <> p_party_id
       or v_doc.doc_type <> (case
         when p_direction = 'receipt' then 'sales_invoice'
         else 'purchase_bill'
       end)
       or v_doc.status not in ('issued', 'partially_paid') then
      raise exception 'allocation document is invalid' using errcode = '22023';
    end if;

    v_outstanding := v_doc.total - v_doc.amount_paid - v_doc.amount_credited;

    if v_alloc.amount > v_outstanding then
      raise exception 'allocation exceeds a document balance' using errcode = '22023';
    end if;
  end loop;

  if p_direction = 'receipt' then
    select a.id into v_control from public.accounts a
    where a.organization_id = p_org_id and a.code = '1100';

    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_payment_ledger, 'debit', p_amount::text, 'credit', '0'),
      jsonb_build_object('account_id', v_control, 'debit', '0', 'credit', p_amount::text)
    );
    v_ref := 'receipt:' || v_payment_id::text;
  else
    select a.id into v_control from public.accounts a
    where a.organization_id = p_org_id and a.code = '2010';

    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_control, 'debit', p_amount::text, 'credit', '0'),
      jsonb_build_object('account_id', v_payment_ledger, 'debit', '0', 'credit', p_amount::text)
    );
    v_ref := 'payment:' || v_payment_id::text;
  end if;

  if v_control is null then
    raise exception 'control account is missing' using errcode = '22023';
  end if;

  select entry_id, voucher_number, total_debit, total_credit
  into v_entry_id, v_voucher_number, v_debit, v_credit
  from public.post_voucher(
    p_org_id,
    case when p_direction = 'receipt' then 'receipt' else 'payment' end,
    p_paid_on,
    left('Party ' || p_direction || ' ' || p_amount::text, 500),
    v_ref,
    v_lines
  );

  insert into public.party_payments (
    id, organization_id, party_id, direction, amount, unallocated_amount,
    paid_on, method, payment_account_id, journal_entry_id, client_request_id, created_by
  ) values (
    v_payment_id, p_org_id, p_party_id, p_direction, p_amount, p_amount - v_alloc_total,
    p_paid_on, btrim(p_method), p_payment_account_id, v_entry_id,
    p_client_request_id, v_actor
  );

  for v_alloc in
    select *
    from jsonb_to_recordset(coalesce(p_allocations, '[]'::jsonb))
      as x(document_id uuid, amount numeric)
    order by document_id
  loop
    insert into public.payment_allocations (
      organization_id, payment_id, document_id, amount
    ) values (
      p_org_id, v_payment_id, v_alloc.document_id, v_alloc.amount
    );

    update public.documents
    set amount_paid = amount_paid + v_alloc.amount,
        status = case
          when amount_paid + amount_credited + v_alloc.amount >= total then 'paid'
          else 'partially_paid'
        end
    where id = v_alloc.document_id;
  end loop;

  return v_payment_id;
end;
$$;

create or replace function public.allocate_party_payment(
  p_payment_id uuid,
  p_allocations jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.party_payments%rowtype;
  v_alloc record;
  v_doc public.documents%rowtype;
  v_alloc_total numeric := 0;
  v_seen uuid[] := array[]::uuid[];
  v_outstanding numeric;
begin
  select p.* into v_payment from public.party_payments p where p.id = p_payment_id for update;
  if not found then
    raise exception 'payment not found' using errcode = '42501';
  end if;

  if auth.uid() is null or not app_private.can_post_journal(v_payment.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'allocations must be an array' using errcode = '22023';
  end if;

  for v_alloc in
    select *
    from jsonb_to_recordset(p_allocations) as x(document_id uuid, amount numeric)
    order by document_id
  loop
    if v_alloc.document_id is null or v_alloc.amount is null or v_alloc.amount <= 0 then
      raise exception 'invalid allocation' using errcode = '22023';
    end if;

    if v_alloc.document_id = any(v_seen) then
      raise exception 'duplicate allocation document' using errcode = '22023';
    end if;

    v_seen := v_seen || v_alloc.document_id;
    v_alloc_total := v_alloc_total + v_alloc.amount;
  end loop;

  if v_alloc_total > v_payment.unallocated_amount then
    raise exception 'allocations exceed the unallocated balance' using errcode = '22023';
  end if;

  for v_alloc in
    select *
    from jsonb_to_recordset(p_allocations) as x(document_id uuid, amount numeric)
    order by document_id
  loop
    select d.* into v_doc
    from public.documents d
    where d.id = v_alloc.document_id
    for update;

    if v_doc.id is null
       or v_doc.organization_id <> v_payment.organization_id
       or v_doc.party_id <> v_payment.party_id
       or v_doc.doc_type <> (case
         when v_payment.direction = 'receipt' then 'sales_invoice'
         else 'purchase_bill'
       end)
       or v_doc.status not in ('issued', 'partially_paid') then
      raise exception 'allocation document is invalid' using errcode = '22023';
    end if;

    v_outstanding := v_doc.total - v_doc.amount_paid - v_doc.amount_credited;

    if v_alloc.amount > v_outstanding then
      raise exception 'allocation exceeds a document balance' using errcode = '22023';
    end if;
  end loop;

  update public.party_payments
  set unallocated_amount = unallocated_amount - v_alloc_total
  where id = p_payment_id;

  for v_alloc in
    select *
    from jsonb_to_recordset(p_allocations) as x(document_id uuid, amount numeric)
    order by document_id
  loop
    insert into public.payment_allocations (
      organization_id, payment_id, document_id, amount
    ) values (
      v_payment.organization_id, p_payment_id, v_alloc.document_id, v_alloc.amount
    )
    on conflict (payment_id, document_id)
    do update set amount = public.payment_allocations.amount + excluded.amount;

    update public.documents
    set amount_paid = amount_paid + v_alloc.amount,
        status = case
          when amount_paid + amount_credited + v_alloc.amount >= total then 'paid'
          else 'partially_paid'
        end
    where id = v_alloc.document_id;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ageing
-- ---------------------------------------------------------------------------

create or replace function public.billing_control_balance(
  p_org_id uuid,
  p_kind text
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_balance numeric;
begin
  if auth.uid() is null or not app_private.can_read_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  v_code := case when p_kind = 'receivable' then '1100' when p_kind = 'payable' then '2010'
    else null end;

  if v_code is null then
    raise exception 'invalid control kind' using errcode = '22023';
  end if;

  select coalesce(sum(jl.debit - jl.credit), 0) into v_balance
  from public.journal_lines jl
  join public.journal_entries je on je.id = jl.entry_id
  join public.accounts a on a.id = jl.account_id
  where jl.organization_id = p_org_id
    and a.code = v_code
    and je.entry_date <= current_date;

  return v_balance;
end;
$$;

create or replace function public.aged_receivables(p_org_id uuid)
returns table (
  party_id uuid,
  party_name text,
  current_amount numeric,
  days_1_30 numeric,
  days_31_60 numeric,
  days_61_90 numeric,
  days_over_90 numeric,
  credits numeric,
  total numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.can_read_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  with open_docs as (
    select
      d.party_id,
      d.total
        - coalesce((
            select sum(pa.amount)
            from public.payment_allocations pa
            where pa.document_id = d.id
          ), 0)
        - coalesce((
            select sum(ca.amount)
            from public.credit_applications ca
            where ca.target_document_id = d.id
          ), 0) as outstanding,
      d.due_date
    from public.documents d
    where d.organization_id = p_org_id
      and d.doc_type = 'sales_invoice'
      and d.status in ('issued', 'partially_paid')
      and d.issue_date <= current_date
  ),
  buckets as (
    select
      od.party_id,
      sum(case when od.due_date >= current_date then od.outstanding else 0 end) as current_amount,
      sum(case when od.due_date < current_date and current_date - od.due_date between 1 and 30
        then od.outstanding else 0 end) as days_1_30,
      sum(case when current_date - od.due_date between 31 and 60 then od.outstanding else 0 end)
        as days_31_60,
      sum(case when current_date - od.due_date between 61 and 90 then od.outstanding else 0 end)
        as days_61_90,
      sum(case when current_date - od.due_date > 90 then od.outstanding else 0 end)
        as days_over_90,
      sum(od.outstanding) as gross
    from open_docs od
    group by od.party_id
  ),
  credits as (
    select p.party_id, sum(p.unallocated_amount) as amount
    from public.party_payments p
    where p.organization_id = p_org_id
      and p.direction = 'receipt'
      and p.unallocated_amount > 0
    group by p.party_id
    union all
    select d.party_id, sum(d.total - d.amount_applied) as amount
    from public.documents d
    where d.organization_id = p_org_id
      and d.doc_type = 'sales_credit_note'
      and d.status in ('issued', 'partially_applied')
      and d.total > d.amount_applied
    group by d.party_id
  ),
  credit_totals as (
    select credits.party_id, sum(credits.amount) as amount
    from credits
    group by credits.party_id
  )
  select
    p.id,
    p.name,
    coalesce(b.current_amount, 0),
    coalesce(b.days_1_30, 0),
    coalesce(b.days_31_60, 0),
    coalesce(b.days_61_90, 0),
    coalesce(b.days_over_90, 0),
    coalesce(c.amount, 0),
    coalesce(b.gross, 0) - coalesce(c.amount, 0)
  from public.parties p
  left join buckets b on b.party_id = p.id
  left join credit_totals c on c.party_id = p.id
  where b.party_id is not null or c.party_id is not null
  order by p.name;
end;
$$;

create or replace function public.aged_payables(p_org_id uuid)
returns table (
  party_id uuid,
  party_name text,
  current_amount numeric,
  days_1_30 numeric,
  days_31_60 numeric,
  days_61_90 numeric,
  days_over_90 numeric,
  credits numeric,
  total numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.can_read_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  with open_docs as (
    select
      d.party_id,
      d.total
        - coalesce((
            select sum(pa.amount)
            from public.payment_allocations pa
            where pa.document_id = d.id
          ), 0)
        - coalesce((
            select sum(ca.amount)
            from public.credit_applications ca
            where ca.target_document_id = d.id
          ), 0) as outstanding,
      d.due_date
    from public.documents d
    where d.organization_id = p_org_id
      and d.doc_type = 'purchase_bill'
      and d.status in ('issued', 'partially_paid')
      and d.issue_date <= current_date
  ),
  buckets as (
    select
      od.party_id,
      sum(case when od.due_date >= current_date then od.outstanding else 0 end) as current_amount,
      sum(case when od.due_date < current_date and current_date - od.due_date between 1 and 30
        then od.outstanding else 0 end) as days_1_30,
      sum(case when current_date - od.due_date between 31 and 60 then od.outstanding else 0 end)
        as days_31_60,
      sum(case when current_date - od.due_date between 61 and 90 then od.outstanding else 0 end)
        as days_61_90,
      sum(case when current_date - od.due_date > 90 then od.outstanding else 0 end)
        as days_over_90,
      sum(od.outstanding) as gross
    from open_docs od
    group by od.party_id
  ),
  credits as (
    select p.party_id, sum(p.unallocated_amount) as amount
    from public.party_payments p
    where p.organization_id = p_org_id
      and p.direction = 'payment'
      and p.unallocated_amount > 0
    group by p.party_id
    union all
    select d.party_id, sum(d.total - d.amount_applied) as amount
    from public.documents d
    where d.organization_id = p_org_id
      and d.doc_type = 'purchase_debit_note'
      and d.status in ('issued', 'partially_applied')
      and d.total > d.amount_applied
    group by d.party_id
  ),
  credit_totals as (
    select credits.party_id, sum(credits.amount) as amount
    from credits
    group by credits.party_id
  )
  select
    p.id,
    p.name,
    coalesce(b.current_amount, 0),
    coalesce(b.days_1_30, 0),
    coalesce(b.days_31_60, 0),
    coalesce(b.days_61_90, 0),
    coalesce(b.days_over_90, 0),
    coalesce(c.amount, 0),
    coalesce(b.gross, 0) - coalesce(c.amount, 0)
  from public.parties p
  left join buckets b on b.party_id = p.id
  left join credit_totals c on c.party_id = p.id
  where b.party_id is not null or c.party_id is not null
  order by p.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ownership and grants
-- ---------------------------------------------------------------------------

alter function app_private.compute_document_lines(uuid,text,jsonb) owner to postgres;
alter function app_private.walk_document_lines(uuid,jsonb) owner to postgres;
alter function public.create_party(uuid,text,text,text,text,text,text) owner to postgres;
alter function public.update_party(uuid,text,text,text,text,text,text,boolean) owner to postgres;
alter function public.archive_party(uuid) owner to postgres;
alter function public.create_tax_code(uuid,text,text,text,numeric,uuid) owner to postgres;
alter function public.update_tax_code(uuid,text,text,numeric,uuid,boolean) owner to postgres;
alter function public.archive_tax_code(uuid) owner to postgres;
alter function public.create_document(uuid,text,uuid,date,date,text,jsonb) owner to postgres;
alter function public.update_document(uuid,uuid,date,date,text,jsonb) owner to postgres;
alter function public.issue_document(uuid) owner to postgres;
alter function public.void_document(uuid) owner to postgres;
alter function public.apply_credit(uuid,uuid,numeric) owner to postgres;
alter function public.record_party_payment(uuid,uuid,text,numeric,date,text,uuid,jsonb,uuid) owner to postgres;
alter function public.allocate_party_payment(uuid,jsonb) owner to postgres;
alter function public.billing_control_balance(uuid,text) owner to postgres;
alter function public.aged_receivables(uuid) owner to postgres;
alter function public.aged_payables(uuid) owner to postgres;

revoke all on function app_private.compute_document_lines(uuid,text,jsonb) from public, anon;
revoke all on function app_private.walk_document_lines(uuid,jsonb) from public, anon;
revoke all on function public.create_party(uuid,text,text,text,text,text,text) from public, anon;
revoke all on function public.update_party(uuid,text,text,text,text,text,text,boolean) from public, anon;
revoke all on function public.archive_party(uuid) from public, anon;
revoke all on function public.create_tax_code(uuid,text,text,text,numeric,uuid) from public, anon;
revoke all on function public.update_tax_code(uuid,text,text,numeric,uuid,boolean) from public, anon;
revoke all on function public.archive_tax_code(uuid) from public, anon;
revoke all on function public.create_document(uuid,text,uuid,date,date,text,jsonb) from public, anon;
revoke all on function public.update_document(uuid,uuid,date,date,text,jsonb) from public, anon;
revoke all on function public.issue_document(uuid) from public, anon;
revoke all on function public.void_document(uuid) from public, anon;
revoke all on function public.apply_credit(uuid,uuid,numeric) from public, anon;
revoke all on function public.record_party_payment(uuid,uuid,text,numeric,date,text,uuid,jsonb,uuid) from public, anon;
revoke all on function public.allocate_party_payment(uuid,jsonb) from public, anon;
revoke all on function public.billing_control_balance(uuid,text) from public, anon;
revoke all on function public.aged_receivables(uuid) from public, anon;
revoke all on function public.aged_payables(uuid) from public, anon;

grant execute on function public.create_party(uuid,text,text,text,text,text,text) to authenticated;
grant execute on function public.update_party(uuid,text,text,text,text,text,text,boolean) to authenticated;
grant execute on function public.archive_party(uuid) to authenticated;
grant execute on function public.create_tax_code(uuid,text,text,text,numeric,uuid) to authenticated;
grant execute on function public.update_tax_code(uuid,text,text,numeric,uuid,boolean) to authenticated;
grant execute on function public.archive_tax_code(uuid) to authenticated;
grant execute on function public.create_document(uuid,text,uuid,date,date,text,jsonb) to authenticated;
grant execute on function public.update_document(uuid,uuid,date,date,text,jsonb) to authenticated;
grant execute on function public.issue_document(uuid) to authenticated;
grant execute on function public.void_document(uuid) to authenticated;
grant execute on function public.apply_credit(uuid,uuid,numeric) to authenticated;
grant execute on function public.record_party_payment(uuid,uuid,text,numeric,date,text,uuid,jsonb,uuid) to authenticated;
grant execute on function public.allocate_party_payment(uuid,jsonb) to authenticated;
grant execute on function public.billing_control_balance(uuid,text) to authenticated;
grant execute on function public.aged_receivables(uuid) to authenticated;
grant execute on function public.aged_payables(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Seed-time preparation
-- ---------------------------------------------------------------------------

create or replace function public.prepare_billing_defaults(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.can_manage_accounts(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.ensure_billing_defaults(p_org_id);
end;
$$;

alter function public.prepare_billing_defaults(uuid) owner to postgres;
revoke all on function public.prepare_billing_defaults(uuid) from public, anon;
grant execute on function public.prepare_billing_defaults(uuid) to authenticated;

commit;