-- Phase 7 banking RPCs.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Bank account creation
-- ---------------------------------------------------------------------------

create or replace function public.create_bank_account(
  p_organization_id uuid,
  p_name text,
  p_code text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_account_id uuid;
  v_payment_account_id uuid;
begin
  if v_actor is null or not app_private.can_post_journal(p_organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.organizations o
    join public.firms f on f.id = o.firm_id
    where o.id = p_organization_id
      and o.status = 'active'
      and f.status = 'active'
  ) then
    raise exception 'organization or firm is not active' using errcode = '22023';
  end if;

  if p_name is null
     or length(btrim(p_name)) not between 1 and 100
     or p_code is null
     or length(btrim(p_code)) not between 1 and 32 then
    raise exception 'bank name and code are required' using errcode = '22023';
  end if;

  v_account_id := public.create_account(
    p_organization_id,
    btrim(p_code),
    btrim(p_name),
    'asset'
  );

  insert into public.payment_accounts (
    organization_id, name, kind, ledger_account_id, created_by
  ) values (
    p_organization_id, btrim(p_name), 'bank', v_account_id, v_actor
  )
  returning id into v_payment_account_id;

  return v_payment_account_id;
end;
$$;

alter function public.create_bank_account(uuid, text, text) owner to postgres;
revoke all on function public.create_bank_account(uuid, text, text) from public, anon;
grant execute on function public.create_bank_account(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Statement import
-- ---------------------------------------------------------------------------

create or replace function public.import_bank_statement(
  p_organization_id uuid,
  p_payment_account_id uuid,
  p_period_start date,
  p_period_end date,
  p_opening_balance numeric,
  p_closing_balance numeric,
  p_filename text,
  p_source_hash text,
  p_column_mapping jsonb,
  p_lines jsonb
)
returns table (
  statement_id uuid,
  inserted_count integer,
  skipped_count integer,
  duplicate_hints integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_payment public.payment_accounts%rowtype;
  v_statement_id uuid;
  v_line jsonb;
  v_line_no integer;
  v_amount numeric(14, 2);
  v_balance numeric(14, 2);
  v_date date;
  v_description text;
  v_reference text;
  v_fingerprint text;
  v_total numeric := 0;
  v_inserted integer := 0;
  v_skipped integer := 0;
  v_total_lines integer;
  v_hints integer := 0;
begin
  if v_actor is null or not app_private.can_post_journal(p_organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.organizations o
    join public.firms f on f.id = o.firm_id
    where o.id = p_organization_id
      and o.status = 'active'
      and f.status = 'active'
  ) then
    raise exception 'organization or firm is not active' using errcode = '22023';
  end if;

  select pa.* into v_payment
  from public.payment_accounts pa
  where pa.id = p_payment_account_id
    and pa.organization_id = p_organization_id
    and pa.kind = 'bank'
    and pa.is_active;

  if not found then
    raise exception 'active bank account not found' using errcode = '22023';
  end if;

  if p_period_start is null
     or p_period_end is null
     or p_period_end < p_period_start then
    raise exception 'invalid statement period' using errcode = '22023';
  end if;

  if p_opening_balance is null or p_closing_balance is null then
    raise exception 'opening and closing balances are required'
      using errcode = '22023';
  end if;

  if p_filename is null or length(btrim(p_filename)) not between 1 and 255 then
    raise exception 'invalid statement filename' using errcode = '22023';
  end if;

  if p_source_hash is null or p_source_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid source hash' using errcode = '22023';
  end if;

  if p_column_mapping is null or jsonb_typeof(p_column_mapping) <> 'object' then
    raise exception 'invalid column mapping' using errcode = '22023';
  end if;

  if p_lines is null
     or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) not between 1 and 5000 then
    raise exception 'statement must contain between 1 and 5000 lines'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.bank_statements s
    where s.organization_id = p_organization_id
      and s.payment_account_id = p_payment_account_id
      and s.source_hash = p_source_hash
  ) then
    raise exception 'this statement has already been imported'
      using errcode = '55000';
  end if;

  v_total_lines := jsonb_array_length(p_lines);

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_line_no := nullif(v_line->>'lineNo', '')::integer;
    v_date := nullif(v_line->>'date', '')::date;
    v_description := btrim(coalesce(v_line->>'description', ''));
    v_reference := nullif(btrim(coalesce(v_line->>'reference', '')), '');
    v_fingerprint := v_line->>'fingerprint';

    if v_line_no is null or v_line_no <= 0 then
      raise exception 'invalid statement line number' using errcode = '22023';
    end if;

    if v_date is null or v_date < p_period_start or v_date > p_period_end then
      raise exception 'statement line date is outside the statement period'
        using errcode = '22023';
    end if;

    if v_description = '' or length(v_description) > 1000 then
      raise exception 'invalid statement line description' using errcode = '22023';
    end if;

    if v_reference is not null and length(v_reference) > 500 then
      raise exception 'statement line reference is too long' using errcode = '22023';
    end if;

    if v_line->>'amount' is null
       or v_line->>'amount' !~ '^-?(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$' then
      raise exception 'invalid statement line amount' using errcode = '22023';
    end if;

    v_amount := (v_line->>'amount')::numeric(14, 2);

    if v_amount = 0 then
      raise exception 'statement line amount cannot be zero' using errcode = '22023';
    end if;

    if v_line->>'balance' is not null and v_line->>'balance' <> '' then
      if v_line->>'balance' !~ '^-?(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$' then
        raise exception 'invalid statement line balance' using errcode = '22023';
      end if;
      v_balance := (v_line->>'balance')::numeric(14, 2);
    else
      v_balance := null;
    end if;

    if v_fingerprint is null or v_fingerprint !~ '^[0-9a-f]{64}$' then
      raise exception 'invalid statement line fingerprint' using errcode = '22023';
    end if;

    v_total := v_total + v_amount;
  end loop;

  if abs((p_opening_balance + v_total) - p_closing_balance) > 0.01 then
    raise exception 'statement balances do not match its lines'
      using errcode = '22023';
  end if;

  insert into public.bank_statements (
    organization_id, payment_account_id, ledger_account_id,
    period_start, period_end, opening_balance, closing_balance,
    filename, source_hash, column_mapping, line_count, imported_by
  ) values (
    p_organization_id, p_payment_account_id, v_payment.ledger_account_id,
    p_period_start, p_period_end, p_opening_balance, p_closing_balance,
    btrim(p_filename), p_source_hash, p_column_mapping, 0, v_actor
  )
  returning id into v_statement_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_line_no := (v_line->>'lineNo')::integer;
    v_date := (v_line->>'date')::date;
    v_amount := (v_line->>'amount')::numeric(14, 2);
    v_description := btrim(v_line->>'description');
    v_reference := nullif(btrim(coalesce(v_line->>'reference', '')), '');
    v_fingerprint := v_line->>'fingerprint';
    v_balance := case
      when v_line->>'balance' is null or v_line->>'balance' = '' then null
      else (v_line->>'balance')::numeric(14, 2)
    end;

    insert into public.bank_statement_lines (
      organization_id, statement_id, payment_account_id, line_no,
      transaction_date, description, reference, amount, balance,
      fingerprint, raw, status
    ) values (
      p_organization_id, v_statement_id, p_payment_account_id, v_line_no,
      v_date, v_description, v_reference, v_amount, v_balance,
      v_fingerprint, v_line, 'unmatched'
    )
    on conflict do nothing;

    if found then
      v_inserted := v_inserted + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  update public.bank_statements
  set line_count = v_inserted,
      skipped_count = v_skipped
  where id = v_statement_id;

  select count(*)::integer into v_hints
  from public.bank_statement_lines l
  where l.organization_id = p_organization_id
    and l.payment_account_id = p_payment_account_id
    and l.statement_id <> v_statement_id
    and exists (
      select 1
      from jsonb_array_elements(p_lines) x
      where x->>'fingerprint' = l.fingerprint
    );

  return query select v_statement_id, v_inserted, v_skipped, v_hints;
end;
$$;

alter function public.import_bank_statement(uuid, uuid, date, date, numeric, numeric, text, text, jsonb, jsonb)
  owner to postgres;
revoke all on function public.import_bank_statement(uuid, uuid, date, date, numeric, numeric, text, text, jsonb, jsonb)
  from public, anon;
grant execute on function public.import_bank_statement(uuid, uuid, date, date, numeric, numeric, text, text, jsonb, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Discard and auto-match
-- ---------------------------------------------------------------------------

create or replace function public.discard_bank_statement(p_statement_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_statement public.bank_statements%rowtype;
begin
  select s.* into v_statement
  from public.bank_statements s
  where s.id = p_statement_id
  for update;

  if not found
     or auth.uid() is null
     or not app_private.can_post_journal(v_statement.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_statement.status = 'reconciled' then
    raise exception 'reconciled statements cannot be discarded' using errcode = '55000';
  end if;

  if exists (
    select 1
    from public.bank_matches m
    join public.bank_statement_lines l on l.id = m.statement_line_id
    where l.statement_id = p_statement_id
      and m.source = 'created'
  ) then
    raise exception 'unmatch and reverse entries created from this statement before discarding it'
      using errcode = '55000';
  end if;

  delete from public.bank_statements where id = p_statement_id;
end;
$$;

alter function public.discard_bank_statement(uuid) owner to postgres;
revoke all on function public.discard_bank_statement(uuid) from public, anon;
grant execute on function public.discard_bank_statement(uuid) to authenticated;

create or replace function public.auto_match_bank_statement(p_statement_id uuid)
returns table (matched_count integer, ambiguous_count integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_statement public.bank_statements%rowtype;
  v_line public.bank_statement_lines%rowtype;
  v_candidate uuid;
  v_candidate_count integer;
  v_matched integer := 0;
  v_ambiguous integer := 0;
begin
  select s.* into v_statement
  from public.bank_statements s
  where s.id = p_statement_id;

  if not found
     or auth.uid() is null
     or not app_private.can_post_journal(v_statement.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_statement.status <> 'imported' then
    raise exception 'reconciled statements cannot be matched' using errcode = '55000';
  end if;

  for v_line in
    select l.*
    from public.bank_statement_lines l
    where l.statement_id = p_statement_id
      and l.status = 'unmatched'
    order by l.line_no
  loop
    select count(*)::integer, (array_agg(q.id))[1]
    into v_candidate_count, v_candidate
    from (
      select jl.id
      from public.journal_lines jl
      join public.journal_entries je
        on je.id = jl.entry_id and je.organization_id = jl.organization_id
      where jl.organization_id = v_statement.organization_id
        and jl.account_id = v_statement.ledger_account_id
        and je.reversal_of_entry_id is null
        and not exists (
          select 1 from public.journal_entries r
          where r.reversal_of_entry_id = je.id
        )
        and not exists (
          select 1 from public.bank_matches m
          where m.journal_line_id = jl.id
        )
        and je.entry_date between v_line.transaction_date - 3 and v_line.transaction_date + 3
        and (
          (v_line.amount > 0 and jl.debit = abs(v_line.amount))
          or (v_line.amount < 0 and jl.credit = abs(v_line.amount))
        )
      limit 2
    ) q;

    if v_candidate_count = 1 then
      insert into public.bank_matches (
        organization_id, statement_line_id, journal_line_id, amount, source, created_by
      ) values (
        v_statement.organization_id, v_line.id, v_candidate,
        abs(v_line.amount), 'auto', auth.uid()
      );
      v_matched := v_matched + 1;
    elsif v_candidate_count > 1 then
      v_ambiguous := v_ambiguous + 1;
    end if;
  end loop;

  return query select v_matched, v_ambiguous;
end;
$$;

alter function public.auto_match_bank_statement(uuid) owner to postgres;
revoke all on function public.auto_match_bank_statement(uuid) from public, anon;
grant execute on function public.auto_match_bank_statement(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Manual matching
-- ---------------------------------------------------------------------------

create or replace function public.match_bank_statement_line(
  p_line_id uuid,
  p_journal_line_id uuid,
  p_amount numeric
)
returns void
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
  if p_amount is null or p_amount <= 0 then
    raise exception 'match amount must be positive' using errcode = '22023';
  end if;

  select l.* into v_line
  from public.bank_statement_lines l
  where l.id = p_line_id
  for update;

  if not found then
    raise exception 'statement line not found' using errcode = '42501';
  end if;

  select s.* into v_statement
  from public.bank_statements s
  where s.id = v_line.statement_id
  for update;

  if auth.uid() is null
     or not app_private.can_post_journal(v_statement.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_statement.status <> 'imported' then
    raise exception 'reconciled statements cannot be matched' using errcode = '55000';
  end if;

  if v_line.status = 'ignored' then
    raise exception 'ignored statement lines cannot be matched' using errcode = '55000';
  end if;

  select coalesce(sum(m.amount), 0)::numeric(14, 2)
  into v_line_matched
  from public.bank_matches m
  where m.statement_line_id = p_line_id;

  if v_line_matched + p_amount > abs(v_line.amount) then
    raise exception 'statement line would be over-matched' using errcode = '55000';
  end if;

  select jl.* into v_journal_line
  from public.journal_lines jl
  where jl.id = p_journal_line_id
    and jl.organization_id = v_statement.organization_id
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

  if v_entry.reversal_of_entry_id is not null
     or exists (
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
  into v_journal_matched
  from public.bank_matches m
  where m.journal_line_id = p_journal_line_id;

  if v_journal_matched + p_amount > v_side then
    raise exception 'journal line would be over-matched' using errcode = '55000';
  end if;

  insert into public.bank_matches (
    organization_id, statement_line_id, journal_line_id, amount, source, created_by
  ) values (
    v_statement.organization_id, p_line_id, p_journal_line_id, p_amount, 'manual', auth.uid()
  );
end;
$$;

alter function public.match_bank_statement_line(uuid, uuid, numeric) owner to postgres;
revoke all on function public.match_bank_statement_line(uuid, uuid, numeric) from public, anon;
grant execute on function public.match_bank_statement_line(uuid, uuid, numeric) to authenticated;

create or replace function public.unmatch_bank_statement_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match public.bank_matches%rowtype;
  v_statement public.bank_statements%rowtype;
begin
  select m.* into v_match
  from public.bank_matches m
  where m.id = p_match_id
  for update;

  if not found then
    raise exception 'bank match not found' using errcode = '42501';
  end if;

  select s.* into v_statement
  from public.bank_statement_lines l
  join public.bank_statements s on s.id = l.statement_id
  where l.id = v_match.statement_line_id
  for update of s;

  if auth.uid() is null
     or not app_private.can_post_journal(v_statement.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_statement.status <> 'imported' then
    raise exception 'reconciled statements cannot be changed' using errcode = '55000';
  end if;

  delete from public.bank_matches where id = p_match_id;
end;
$$;

alter function public.unmatch_bank_statement_match(uuid) owner to postgres;
revoke all on function public.unmatch_bank_statement_match(uuid) from public, anon;
grant execute on function public.unmatch_bank_statement_match(uuid) to authenticated;

create or replace function public.set_bank_statement_line_ignored(
  p_line_id uuid,
  p_ignored boolean,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.bank_statement_lines%rowtype;
  v_statement public.bank_statements%rowtype;
begin
  select l.* into v_line
  from public.bank_statement_lines l
  where l.id = p_line_id
  for update;

  if not found then
    raise exception 'statement line not found' using errcode = '42501';
  end if;

  select s.* into v_statement
  from public.bank_statements s
  where s.id = v_line.statement_id
  for update;

  if auth.uid() is null
     or not app_private.can_post_journal(v_statement.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_statement.status <> 'imported' then
    raise exception 'reconciled statements cannot be changed' using errcode = '55000';
  end if;

  if p_ignored then
    if exists (
      select 1 from public.bank_matches m where m.statement_line_id = p_line_id
    ) then
      raise exception 'unmatch the line before ignoring it' using errcode = '55000';
    end if;

    if p_reason is null or length(btrim(p_reason)) not between 1 and 500 then
      raise exception 'an ignore reason is required' using errcode = '22023';
    end if;

    update public.bank_statement_lines
    set status = 'ignored',
        ignored_reason = btrim(p_reason),
        ignored_by = auth.uid(),
        ignored_at = now()
    where id = p_line_id;
  else
    update public.bank_statement_lines
    set status = 'unmatched',
        ignored_reason = null,
        ignored_by = null,
        ignored_at = null
    where id = p_line_id;
  end if;
end;
$$;

alter function public.set_bank_statement_line_ignored(uuid, boolean, text) owner to postgres;
revoke all on function public.set_bank_statement_line_ignored(uuid, boolean, text) from public, anon;
grant execute on function public.set_bank_statement_line_ignored(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Create a voucher from a statement line
-- ---------------------------------------------------------------------------

create or replace function public.create_bank_statement_line_entry(
  p_line_id uuid,
  p_counter_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.bank_statement_lines%rowtype;
  v_statement public.bank_statements%rowtype;
  v_counter jsonb;
  v_account public.accounts%rowtype;
  v_account_id uuid;
  v_amount numeric(14, 2);
  v_total numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_description text;
  v_entry_id uuid;
  v_bank_line_id uuid;
begin
  select l.* into v_line
  from public.bank_statement_lines l
  where l.id = p_line_id
  for update;

  if not found then
    raise exception 'statement line not found' using errcode = '42501';
  end if;

  select s.* into v_statement
  from public.bank_statements s
  where s.id = v_line.statement_id
  for update;

  if auth.uid() is null
     or not app_private.can_post_journal(v_statement.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_statement.status <> 'imported' then
    raise exception 'reconciled statements cannot be changed' using errcode = '55000';
  end if;

  if v_line.status <> 'unmatched' then
    raise exception 'only unmatched statement lines can create an entry'
      using errcode = '55000';
  end if;

  if p_counter_lines is null
     or jsonb_typeof(p_counter_lines) <> 'array'
     or jsonb_array_length(p_counter_lines) not between 1 and 50 then
    raise exception 'one to fifty counter lines are required' using errcode = '22023';
  end if;

  for v_counter in select value from jsonb_array_elements(p_counter_lines) loop
    v_account_id := nullif(v_counter->>'accountId', '')::uuid;

    if v_account_id is null then
      raise exception 'counter account is required' using errcode = '22023';
    end if;

    if v_account_id = v_statement.ledger_account_id then
      raise exception 'counter account cannot be the bank ledger account'
        using errcode = '22023';
    end if;

    select a.* into v_account
    from public.accounts a
    where a.id = v_account_id
      and a.organization_id = v_statement.organization_id
      and a.is_postable
      and a.is_active;

    if not found then
      raise exception 'counter account is invalid or inactive' using errcode = '22023';
    end if;

    if v_counter->>'amount' is null
       or v_counter->>'amount' !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$' then
      raise exception 'invalid counter line amount' using errcode = '22023';
    end if;

    v_amount := (v_counter->>'amount')::numeric(14, 2);

    if v_amount <= 0 then
      raise exception 'counter line amount must be positive' using errcode = '22023';
    end if;

    v_total := v_total + v_amount;

    if v_line.amount > 0 then
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object(
          'account_id', v_account_id,
          'debit', '0',
          'credit', v_amount::text,
          'description', left(coalesce(v_counter->>'description', v_line.description), 500)
        )
      );
    else
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object(
          'account_id', v_account_id,
          'debit', v_amount::text,
          'credit', '0',
          'description', left(coalesce(v_counter->>'description', v_line.description), 500)
        )
      );
    end if;
  end loop;

  if v_total <> abs(v_line.amount) then
    raise exception 'counter lines must total the statement line amount'
      using errcode = '22023';
  end if;

  if v_line.amount > 0 then
    v_lines := jsonb_build_array(
      jsonb_build_object(
        'account_id', v_statement.ledger_account_id,
        'debit', abs(v_line.amount)::text,
        'credit', '0',
        'description', left(v_line.description, 500)
      )
    ) || v_lines;
  else
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object(
        'account_id', v_statement.ledger_account_id,
        'debit', '0',
        'credit', abs(v_line.amount)::text,
        'description', left(v_line.description, 500)
      )
    );
  end if;

  v_description := left('Bank: ' || v_line.description, 500);

  select entry_id into v_entry_id
  from public.post_voucher(
    v_statement.organization_id,
    'journal',
    v_line.transaction_date,
    v_description,
    'bank-line:' || v_line.id::text,
    v_lines
  );

  select jl.id into v_bank_line_id
  from public.journal_lines jl
  where jl.entry_id = v_entry_id
    and jl.organization_id = v_statement.organization_id
    and jl.account_id = v_statement.ledger_account_id
    and (jl.debit > 0 or jl.credit > 0)
  limit 1;

  if v_bank_line_id is null then
    raise exception 'created entry has no bank line' using errcode = '55000';
  end if;

  insert into public.bank_matches (
    organization_id, statement_line_id, journal_line_id, amount, source, created_by
  ) values (
    v_statement.organization_id, p_line_id, v_bank_line_id,
    abs(v_line.amount), 'created', auth.uid()
  );

  return v_entry_id;
end;
$$;

alter function public.create_bank_statement_line_entry(uuid, jsonb) owner to postgres;
revoke all on function public.create_bank_statement_line_entry(uuid, jsonb) from public, anon;
grant execute on function public.create_bank_statement_line_entry(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Reconcile
-- ---------------------------------------------------------------------------

create or replace function public.reconcile_bank_statement(
  p_statement_id uuid,
  p_note text default null,
  p_acknowledge_difference boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_statement public.bank_statements%rowtype;
  v_unresolved integer;
  v_matched integer;
  v_ignored integer;
  v_book_opening numeric;
  v_book_closing numeric;
  v_cleared numeric;
  v_difference numeric;
  v_unmatched_book_count integer;
  v_unmatched_book_amount numeric;
begin
  select s.* into v_statement
  from public.bank_statements s
  where s.id = p_statement_id
  for update;

  if not found
     or auth.uid() is null
     or not app_private.can_post_journal(v_statement.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_statement.status <> 'imported' then
    raise exception 'statement is already reconciled' using errcode = '55000';
  end if;

  select count(*)::integer into v_unresolved
  from public.bank_statement_lines l
  where l.statement_id = p_statement_id
    and l.status in ('unmatched', 'partially_matched');

  if v_unresolved > 0 then
    raise exception 'every statement line must be matched or ignored'
      using errcode = '55000';
  end if;

  select count(*) filter (where l.status = 'matched')::integer,
         count(*) filter (where l.status = 'ignored')::integer
  into v_matched, v_ignored
  from public.bank_statement_lines l
  where l.statement_id = p_statement_id;

  v_book_opening := public.bank_book_balance(
    v_statement.organization_id,
    v_statement.payment_account_id,
    v_statement.period_start - 1
  );
  v_book_closing := public.bank_book_balance(
    v_statement.organization_id,
    v_statement.payment_account_id,
    v_statement.period_end
  );

  select coalesce(sum(m.amount), 0)::numeric(14, 2)
  into v_cleared
  from public.bank_matches m
  join public.bank_statement_lines l on l.id = m.statement_line_id
  where l.statement_id = p_statement_id;

  v_cleared := v_statement.opening_balance + v_cleared;
  v_difference := v_statement.closing_balance - v_book_closing;

  if v_difference <> 0 and (
    not p_acknowledge_difference
    or p_note is null
    or length(btrim(p_note)) = 0
  ) then
    raise exception 'a non-zero difference requires acknowledgement and a note'
      using errcode = '22023';
  end if;

  select count(*)::integer,
         coalesce(sum(case when jl.debit > 0 then jl.debit else jl.credit end), 0)::numeric(14, 2)
  into v_unmatched_book_count, v_unmatched_book_amount
  from public.journal_lines jl
  join public.journal_entries je
    on je.id = jl.entry_id and je.organization_id = jl.organization_id
  where jl.organization_id = v_statement.organization_id
    and jl.account_id = v_statement.ledger_account_id
    and je.entry_date <= v_statement.period_end
    and not exists (
      select 1 from public.bank_matches m where m.journal_line_id = jl.id
    );

  update public.bank_statements
  set status = 'reconciled',
      reconciled_by = auth.uid(),
      reconciled_at = now(),
      book_opening_balance = v_book_opening,
      book_closing_balance = v_book_closing,
      cleared_balance = v_cleared,
      difference = v_difference,
      difference_acknowledged = p_acknowledge_difference,
      reconciliation_note = nullif(btrim(coalesce(p_note, '')), ''),
      reconciliation_summary = jsonb_build_object(
        'matchedLines', v_matched,
        'ignoredLines', v_ignored,
        'unmatchedBookLines', v_unmatched_book_count,
        'unmatchedBookAmount', v_unmatched_book_amount
      )
  where id = p_statement_id;
end;
$$;

alter function public.reconcile_bank_statement(uuid, text, boolean) owner to postgres;
revoke all on function public.reconcile_bank_statement(uuid, text, boolean) from public, anon;
grant execute on function public.reconcile_bank_statement(uuid, text, boolean) to authenticated;