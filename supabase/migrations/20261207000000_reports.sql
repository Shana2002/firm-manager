-- Phase 5: financial reports, statements, cash flow, and dashboard aggregates.

begin;

-- ---------------------------------------------------------------------------
-- Profit and loss
-- ---------------------------------------------------------------------------

create or replace function public.profit_and_loss(
  p_org_id uuid,
  p_from date,
  p_to date,
  p_compare_from date default null,
  p_compare_to date default null
)
returns table (
  section text,
  account_id uuid,
  code text,
  name text,
  type text,
  current_amount numeric,
  compare_amount numeric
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

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid report range' using errcode = '22023';
  end if;

  if (p_compare_from is null) <> (p_compare_to is null) then
    raise exception 'comparison range must be complete' using errcode = '22023';
  end if;

  if p_compare_from is not null and p_compare_from > p_compare_to then
    raise exception 'invalid comparison range' using errcode = '22023';
  end if;

  return query
  with current_moves as (
    select
      a.id as account_id,
      a.code,
      a.name,
      a.type,
      sum(
        case when a.type = 'income' then jl.credit - jl.debit
          else jl.debit - jl.credit end
      ) as amount
    from public.journal_lines jl
    join public.journal_entries je on je.id = jl.entry_id
    join public.accounts a on a.id = jl.account_id
    where jl.organization_id = p_org_id
      and je.entry_date between p_from and p_to
      and a.type in ('income', 'expense')
    group by a.id, a.code, a.name, a.type
  ),
  compare_moves as (
    select
      a.id as account_id,
      sum(
        case when a.type = 'income' then jl.credit - jl.debit
          else jl.debit - jl.credit end
      ) as amount
    from public.journal_lines jl
    join public.journal_entries je on je.id = jl.entry_id
    join public.accounts a on a.id = jl.account_id
    where p_compare_from is not null
      and jl.organization_id = p_org_id
      and je.entry_date between p_compare_from and p_compare_to
      and a.type in ('income', 'expense')
    group by a.id
  )
  select
    coalesce(c.type, cm.type) as section,
    coalesce(c.account_id, cmp.account_id) as account_id,
    coalesce(c.code, cm.code) as code,
    coalesce(c.name, cm.name) as name,
    coalesce(c.type, cm.type) as type,
    coalesce(c.amount, 0),
    coalesce(cmp.amount, 0)
  from current_moves c
  full join compare_moves cmp on cmp.account_id = c.account_id
  left join public.accounts cm on cm.id = cmp.account_id
  where coalesce(c.amount, 0) <> 0 or coalesce(cmp.amount, 0) <> 0
  order by section, code;
end;
$$;

-- ---------------------------------------------------------------------------
-- Balance sheet
-- ---------------------------------------------------------------------------

create or replace function public.balance_sheet(
  p_org_id uuid,
  p_as_of date
)
returns table (
  section text,
  account_id uuid,
  code text,
  name text,
  type text,
  amount numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_fy_start date;
  v_prior numeric := 0;
  v_current numeric := 0;
begin
  if auth.uid() is null or not app_private.can_read_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_as_of is null then
    raise exception 'as-of date is required' using errcode = '22023';
  end if;

  select fy.start_date into v_fy_start
  from public.fiscal_years fy
  where fy.organization_id = p_org_id
    and fy.start_date <= p_as_of
  order by fy.start_date desc
  limit 1;

  if v_fy_start is not null then
    select coalesce(sum(
      case when a.type = 'income' then jl.credit - jl.debit
        else -(jl.debit - jl.credit) end
    ), 0) into v_prior
    from public.journal_lines jl
    join public.journal_entries je on je.id = jl.entry_id
    join public.accounts a on a.id = jl.account_id
    where jl.organization_id = p_org_id
      and je.entry_date < v_fy_start
      and a.type in ('income', 'expense');
  end if;

  select coalesce(sum(
    case when a.type = 'income' then jl.credit - jl.debit
      else -(jl.debit - jl.credit) end
  ), 0) into v_current
  from public.journal_lines jl
  join public.journal_entries je on je.id = jl.entry_id
  join public.accounts a on a.id = jl.account_id
  where jl.organization_id = p_org_id
    and je.entry_date <= p_as_of
    and a.type in ('income', 'expense')
    and (v_fy_start is null or je.entry_date >= v_fy_start);

  return query
  select
    a.type::text as section,
    a.id,
    a.code,
    a.name,
    a.type,
    a.amount
  from (
    select
      a.id,
      a.code,
      a.name,
      a.type,
      case when a.type = 'asset' then sum(jl.debit - jl.credit)
        else sum(jl.credit - jl.debit) end as amount
    from public.accounts a
    join public.journal_lines jl on jl.account_id = a.id
    join public.journal_entries je on je.id = jl.entry_id
    where a.organization_id = p_org_id
      and a.type in ('asset', 'liability', 'equity')
      and je.entry_date <= p_as_of
    group by a.id, a.code, a.name, a.type
    having case when a.type = 'asset' then sum(jl.debit - jl.credit)
      else sum(jl.credit - jl.debit) end <> 0
  ) a
  union all
  select 'equity', null::uuid, 'PRIOR', 'Prior earnings', 'equity', v_prior
  where v_prior <> 0
  union all
  select 'equity', null::uuid, 'CURRENT', 'Current earnings', 'equity', v_current
  order by section, code;
end;
$$;

-- ---------------------------------------------------------------------------
-- Cash flow
-- ---------------------------------------------------------------------------

create or replace function public.cash_balances(
  p_org_id uuid,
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
  if auth.uid() is null or not app_private.can_read_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_as_of is null then
    raise exception 'as-of date is required' using errcode = '22023';
  end if;

  with cash_accounts as (
    select pa.ledger_account_id as id
    from public.payment_accounts pa
    where pa.organization_id = p_org_id
      and pa.is_active
    union
    select a.id
    from public.accounts a
    where a.organization_id = p_org_id
      and a.code in ('1000', '1010', '1020')
  )
  select coalesce(sum(jl.debit - jl.credit), 0) into v_balance
  from public.journal_lines jl
  join public.journal_entries je on je.id = jl.entry_id
  where jl.organization_id = p_org_id
    and je.entry_date <= p_as_of
    and jl.account_id in (select id from cash_accounts);

  return v_balance;
end;
$$;

create or replace function public.cash_flow(
  p_org_id uuid,
  p_from date,
  p_to date
)
returns table (
  category text,
  inflow numeric,
  outflow numeric,
  net numeric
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

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid report range' using errcode = '22023';
  end if;

  return query
  with cash_accounts as (
    select pa.ledger_account_id as id
    from public.payment_accounts pa
    where pa.organization_id = p_org_id
      and pa.is_active
    union
    select a.id
    from public.accounts a
    where a.organization_id = p_org_id
      and a.code in ('1000', '1010', '1020')
  ),
  cash_entries as (
    select
      je.id,
      sum(case when jl.debit > 0 then jl.debit else 0 end) as inflow,
      sum(case when jl.credit > 0 then jl.credit else 0 end) as outflow
    from public.journal_entries je
    join public.journal_lines jl on jl.entry_id = je.id
    where je.organization_id = p_org_id
      and je.entry_date between p_from and p_to
      and jl.account_id in (select id from cash_accounts)
    group by je.id
  ),
  counterparts as (
    select
      je.id,
      bool_or(
        a.type in ('income', 'expense')
        or a.code in ('1100', '2010', '1300', '2100', '9998', '9999')
        or (a.type = 'asset' and a.code not like '15%')
      ) as operating,
      bool_or(a.type = 'asset' and a.code like '15%') as investing,
      bool_or(
        a.type = 'equity'
        or (a.type = 'liability' and a.code not in ('2010', '2100'))
      ) as financing,
      count(*) > 0 as has_counterpart
    from public.journal_entries je
    join public.journal_lines jl on jl.entry_id = je.id
    join public.accounts a on a.id = jl.account_id
    where je.organization_id = p_org_id
      and je.entry_date between p_from and p_to
      and jl.account_id not in (select id from cash_accounts)
    group by je.id
  ),
  classified as (
    select
      ce.inflow,
      ce.outflow,
      case
        when not coalesce(cp.has_counterpart, false) then 'transfer'
        when (coalesce(cp.operating, false)::int
          + coalesce(cp.investing, false)::int
          + coalesce(cp.financing, false)::int) <> 1 then 'other'
        when coalesce(cp.operating, false) then 'operating'
        when coalesce(cp.investing, false) then 'investing'
        else 'financing'
      end as category
    from cash_entries ce
    left join counterparts cp on cp.id = ce.id
  )
  select
    cl.category,
    sum(cl.inflow),
    sum(cl.outflow),
    sum(cl.inflow - cl.outflow)
  from classified cl
  group by cl.category
  order by cl.category;
end;
$$;

-- ---------------------------------------------------------------------------
-- Party statement
-- ---------------------------------------------------------------------------

create or replace function public.party_statement(
  p_org_id uuid,
  p_party_id uuid,
  p_from date,
  p_to date
)
returns table (
  entry_date date,
  kind text,
  reference text,
  description text,
  debit numeric,
  credit numeric,
  running_balance numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_opening numeric := 0;
begin
  if auth.uid() is null or not app_private.can_read_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid report range' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.parties p
    where p.id = p_party_id and p.organization_id = p_org_id
  ) then
    raise exception 'party not found' using errcode = '42501';
  end if;

  select coalesce(sum(x.amount), 0) into v_opening
  from (
    select case
      when d.doc_type in ('sales_invoice', 'purchase_debit_note') then d.total
      else -d.total
    end as amount
    from public.documents d
    where d.organization_id = p_org_id
      and d.party_id = p_party_id
      and d.status not in ('draft', 'void')
      and d.issue_date < p_from
    union all
    select case when pp.direction = 'payment' then pp.amount else -pp.amount end
    from public.party_payments pp
    where pp.organization_id = p_org_id
      and pp.party_id = p_party_id
      and pp.paid_on < p_from
  ) x;

  return query
  with entries as (
    select
      d.issue_date as entry_date,
      d.created_at,
      d.id::text as row_id,
      d.doc_type as kind,
      d.number::text as reference,
      d.doc_type as description,
      case when d.doc_type in ('sales_invoice', 'purchase_debit_note') then d.total
        else 0 end as debit,
      case when d.doc_type in ('purchase_bill', 'sales_credit_note') then d.total
        else 0 end as credit
    from public.documents d
    where d.organization_id = p_org_id
      and d.party_id = p_party_id
      and d.status not in ('draft', 'void')
      and d.issue_date between p_from and p_to
    union all
    select
      pp.paid_on,
      pp.created_at,
      pp.id::text,
      pp.direction,
      pp.method,
      'Party payment',
      case when pp.direction = 'payment' then pp.amount else 0 end,
      case when pp.direction = 'receipt' then pp.amount else 0 end
    from public.party_payments pp
    where pp.organization_id = p_org_id
      and pp.party_id = p_party_id
      and pp.paid_on between p_from and p_to
  ),
  combined as (
    select
      p_from as entry_date,
      '-infinity'::timestamptz as created_at,
      'opening'::text as row_id,
      'opening'::text as kind,
      null::text as reference,
      'Opening balance'::text as description,
      0::numeric as debit,
      0::numeric as credit
    union all
    select e.entry_date, e.created_at, e.row_id, e.kind, e.reference, e.description,
           e.debit, e.credit
    from entries e
  )
  select
    cb.entry_date,
    cb.kind,
    cb.reference,
    cb.description,
    cb.debit,
    cb.credit,
    v_opening + sum(cb.debit - cb.credit) over (
      order by cb.entry_date, cb.created_at, cb.row_id
    ) as running_balance
  from combined cb
  order by cb.entry_date, cb.created_at, cb.row_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ledger statement with opening balance
-- ---------------------------------------------------------------------------

create or replace function public.ledger_statement(
  p_org_id uuid,
  p_account_id uuid,
  p_from date,
  p_to date
)
returns table (
  entry_date date,
  voucher_type text,
  voucher_number bigint,
  description text,
  line_no integer,
  debit numeric,
  credit numeric,
  running_balance numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_opening numeric := 0;
begin
  if auth.uid() is null or not app_private.can_read_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid report range' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.accounts a
    where a.id = p_account_id and a.organization_id = p_org_id
  ) then
    raise exception 'account not found' using errcode = '42501';
  end if;

  select coalesce(sum(jl.debit - jl.credit), 0) into v_opening
  from public.journal_lines jl
  join public.journal_entries je on je.id = jl.entry_id
  where jl.organization_id = p_org_id
    and jl.account_id = p_account_id
    and je.entry_date < p_from;

  return query
  with entries as (
    select
      je.entry_date,
      je.voucher_type,
      je.voucher_number,
      je.description,
      jl.line_no,
      jl.debit,
      jl.credit
    from public.journal_lines jl
    join public.journal_entries je on je.id = jl.entry_id
    where jl.organization_id = p_org_id
      and jl.account_id = p_account_id
      and je.entry_date between p_from and p_to
  ),
  combined as (
    select
      p_from as entry_date,
      'opening'::text as voucher_type,
      0::bigint as voucher_number,
      'Opening balance'::text as description,
      0 as line_no,
      0::numeric as debit,
      0::numeric as credit
    union all
    select e.entry_date, e.voucher_type, e.voucher_number, e.description,
           e.line_no, e.debit, e.credit
    from entries e
  )
  select
    cb.entry_date,
    cb.voucher_type,
    cb.voucher_number,
    cb.description,
    cb.line_no,
    cb.debit,
    cb.credit,
    v_opening + sum(cb.debit - cb.credit) over (
      order by cb.entry_date, cb.voucher_type, cb.voucher_number, cb.line_no
    ) as running_balance
  from combined cb
  order by cb.entry_date, cb.voucher_type, cb.voucher_number, cb.line_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard aggregates
-- ---------------------------------------------------------------------------

create or replace function public.org_dashboard(
  p_org_id uuid,
  p_from date,
  p_to date
)
returns table (
  income numeric,
  expenses numeric,
  net numeric,
  cash numeric,
  ar numeric,
  ap numeric,
  pending_reviews bigint,
  unpaid_bills numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_income numeric := 0;
  v_expenses numeric := 0;
  v_cash numeric := 0;
  v_ar numeric := 0;
  v_ap numeric := 0;
  v_pending bigint := 0;
  v_unpaid numeric := 0;
begin
  if auth.uid() is null or not app_private.can_read_journal(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid dashboard range' using errcode = '22023';
  end if;

  select
    coalesce(sum(case when p.section = 'income' then p.current_amount else 0 end), 0),
    coalesce(sum(case when p.section = 'expense' then p.current_amount else 0 end), 0)
  into v_income, v_expenses
  from public.profit_and_loss(p_org_id, p_from, p_to, null, null) p;

  v_cash := public.cash_balances(p_org_id, p_to);
  select coalesce(sum(r.total), 0) into v_ar from public.aged_receivables(p_org_id) r;
  select coalesce(sum(r.total), 0) into v_ap from public.aged_payables(p_org_id) r;

  select count(*) into v_pending
  from public.transactions t
  where t.organization_id = p_org_id
    and t.status in ('submitted', 'needs_info');

  select coalesce(sum(d.total - d.amount_paid - d.amount_credited), 0) into v_unpaid
  from public.documents d
  where d.organization_id = p_org_id
    and d.doc_type = 'purchase_bill'
    and d.status in ('issued', 'partially_paid')
    and d.issue_date <= p_to;

  return query select
    v_income,
    v_expenses,
    v_income - v_expenses,
    v_cash,
    v_ar,
    v_ap,
    v_pending,
    v_unpaid;
end;
$$;

create or replace function public.firm_dashboard(
  p_from date,
  p_to date
)
returns table (
  organization_id uuid,
  organization_name text,
  income numeric,
  expenses numeric,
  net numeric,
  cash numeric,
  ar numeric,
  ap numeric,
  pending_reviews bigint,
  unpaid_bills numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid dashboard range' using errcode = '22023';
  end if;

  return query
  select
    o.id,
    o.name,
    d.income,
    d.expenses,
    d.net,
    d.cash,
    d.ar,
    d.ap,
    d.pending_reviews,
    d.unpaid_bills
  from public.organizations o
  cross join lateral public.org_dashboard(o.id, p_from, p_to) d
  where app_private.can_read_journal(o.id)
  order by o.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ownership and grants
-- ---------------------------------------------------------------------------

alter function public.profit_and_loss(uuid,date,date,date,date) owner to postgres;
alter function public.balance_sheet(uuid,date) owner to postgres;
alter function public.cash_balances(uuid,date) owner to postgres;
alter function public.cash_flow(uuid,date,date) owner to postgres;
alter function public.party_statement(uuid,uuid,date,date) owner to postgres;
alter function public.ledger_statement(uuid,uuid,date,date) owner to postgres;
alter function public.org_dashboard(uuid,date,date) owner to postgres;
alter function public.firm_dashboard(date,date) owner to postgres;

revoke all on function public.profit_and_loss(uuid,date,date,date,date) from public, anon;
revoke all on function public.balance_sheet(uuid,date) from public, anon;
revoke all on function public.cash_balances(uuid,date) from public, anon;
revoke all on function public.cash_flow(uuid,date,date) from public, anon;
revoke all on function public.party_statement(uuid,uuid,date,date) from public, anon;
revoke all on function public.ledger_statement(uuid,uuid,date,date) from public, anon;
revoke all on function public.org_dashboard(uuid,date,date) from public, anon;
revoke all on function public.firm_dashboard(date,date) from public, anon;

grant execute on function public.profit_and_loss(uuid,date,date,date,date) to authenticated;
grant execute on function public.balance_sheet(uuid,date) to authenticated;
grant execute on function public.cash_balances(uuid,date) to authenticated;
grant execute on function public.cash_flow(uuid,date,date) to authenticated;
grant execute on function public.party_statement(uuid,uuid,date,date) to authenticated;
grant execute on function public.ledger_statement(uuid,uuid,date,date) to authenticated;
grant execute on function public.org_dashboard(uuid,date,date) to authenticated;
grant execute on function public.firm_dashboard(date,date) to authenticated;

commit;