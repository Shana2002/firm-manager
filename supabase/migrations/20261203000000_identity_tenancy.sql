-- Phase 1 identity and tenancy migration.
--
-- Five tenant tables, RLS for every table, and security-definer RPCs for every
-- write path that can cross a tenant boundary.
--
-- Design rules enforced here:
--   * memberships is the only authorization source;
--   * a firm_owner membership in any org grants access to every org in that firm;
--   * a firm_accountant is scoped only to assigned orgs;
--   * org_admin/org_user are strictly org-scoped;
--   * direct INSERT/DELETE is denied everywhere;
--   * memberships/invitations/audit_log have no direct UPDATE/DELETE;
--   * token_hash is never readable by authenticated;
--   * audit_log is append-only.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists app_private;

revoke all on schema app_private from public, anon, authenticated;
revoke create on schema app_private from public, anon, authenticated;
grant usage on schema app_private to authenticated;

revoke create on schema public from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.firms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  status text not null default 'active'
    check (status in ('active', 'suspended', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 200),
  registration_no text,
  tax_id text,
  fiscal_year_start smallint not null default 1
    check (fiscal_year_start between 1 and 12),
  currency char(3) not null default 'USD'
    check (currency ~ '^[A-Z]{3}$'),
  contact_email text,
  contact_phone text,
  logo_url text,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organizations_id_firm_id_key unique (id, firm_id)
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  role text not null
    check (role in ('firm_owner', 'firm_accountant', 'org_admin', 'org_user')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memberships_user_org_key unique (user_id, organization_id)
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null,
  organization_id uuid not null,
  email text not null
    check (
      email = lower(btrim(email))
      and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
    ),
  role text not null
    check (role in ('firm_owner', 'firm_accountant', 'org_admin', 'org_user')),
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invitations_org_firm_fkey
    foreign key (organization_id, firm_id)
    references public.organizations(id, firm_id) on delete cascade,
  constraint invitations_not_accepted_and_revoked
    check (accepted_at is null or revoked_at is null),
  constraint invitations_accepted_by
    check (accepted_by is null or accepted_at is not null),
  constraint invitations_expiry
    check (expires_at > created_at)
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  firm_id uuid,
  organization_id uuid,
  table_name text not null,
  record_id text not null,
  operation text not null
    check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  actor_id uuid,
  old_data jsonb,
  new_data jsonb,
  occurred_at timestamptz not null default clock_timestamp(),
  txid bigint not null default txid_current()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index organizations_firm_id_idx
  on public.organizations (firm_id);
create index organizations_firm_status_idx
  on public.organizations (firm_id, status);

create index memberships_user_id_idx
  on public.memberships (user_id);
create index memberships_organization_id_idx
  on public.memberships (organization_id);
create index memberships_org_role_idx
  on public.memberships (organization_id, role);

create index invitations_org_idx
  on public.invitations (organization_id);
create index invitations_firm_idx
  on public.invitations (firm_id);
create unique index invitations_pending_unique
  on public.invitations (organization_id, lower(email))
  where accepted_at is null and revoked_at is null;

create index audit_log_firm_time_idx
  on public.audit_log (firm_id, occurred_at desc);
create index audit_log_org_time_idx
  on public.audit_log (organization_id, occurred_at desc);
create index audit_log_record_idx
  on public.audit_log (record_id);

-- ---------------------------------------------------------------------------
-- Authorization helpers (not exposed through PostgREST)
-- ---------------------------------------------------------------------------

create or replace function app_private.is_firm_member(target_firm uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = (select auth.uid())
      and o.firm_id = target_firm
  );
$$;

create or replace function app_private.is_org_member(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations m_org on m_org.id = m.organization_id
    join public.organizations target_org on target_org.id = target_org_id
    where m.user_id = (select auth.uid())
      and (
        m.organization_id = target_org_id
        or (m.role = 'firm_owner' and m_org.firm_id = target_org.firm_id)
      )
  );
$$;

create or replace function app_private.has_org_role(
  target_org uuid,
  allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.user_id = (select auth.uid())
      and m.organization_id = target_org
      and m.role = any(allowed_roles)
  );
$$;

create or replace function app_private.has_firm_role(
  target_firm uuid,
  allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = (select auth.uid())
      and o.firm_id = target_firm
      and m.role = any(allowed_roles)
  );
$$;

create or replace function app_private.has_firm_role_for_org(
  target_org_id uuid,
  allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations m_org on m_org.id = m.organization_id
    join public.organizations target_org on target_org.id = target_org_id
    where m.user_id = (select auth.uid())
      and m_org.firm_id = target_org.firm_id
      and m.role = any(allowed_roles)
  );
$$;

create or replace function app_private.is_firm_owner_of_org(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_firm_role_for_org(
    target_org_id,
    array['firm_owner']::text[]
  );
$$;

alter function app_private.is_firm_member(uuid) owner to postgres;
alter function app_private.is_org_member(uuid) owner to postgres;
alter function app_private.has_org_role(uuid, text[]) owner to postgres;
alter function app_private.has_firm_role(uuid, text[]) owner to postgres;
alter function app_private.has_firm_role_for_org(uuid, text[]) owner to postgres;
alter function app_private.is_firm_owner_of_org(uuid) owner to postgres;

revoke all on function app_private.is_firm_member(uuid) from public, anon;
revoke all on function app_private.is_org_member(uuid) from public, anon;
revoke all on function app_private.has_org_role(uuid, text[]) from public, anon;
revoke all on function app_private.has_firm_role(uuid, text[]) from public, anon;
revoke all on function app_private.has_firm_role_for_org(uuid, text[]) from public, anon;
revoke all on function app_private.is_firm_owner_of_org(uuid) from public, anon;

grant execute on function app_private.is_firm_member(uuid) to authenticated;
grant execute on function app_private.is_org_member(uuid) to authenticated;
grant execute on function app_private.has_org_role(uuid, text[]) to authenticated;
grant execute on function app_private.has_firm_role(uuid, text[]) to authenticated;
grant execute on function app_private.has_firm_role_for_org(uuid, text[]) to authenticated;
grant execute on function app_private.is_firm_owner_of_org(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.firms enable row level security;
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.invitations enable row level security;
alter table public.audit_log enable row level security;

-- Do not FORCE RLS: security-definer helpers and RPCs rely on the owner
-- bypass to query memberships and to write audit rows.

-- firms ---------------------------------------------------------------------

create policy firms_select_member
  on public.firms
  for select
  to authenticated
  using (app_private.is_firm_member(id));

create policy firms_update_owner
  on public.firms
  for update
  to authenticated
  using (app_private.has_firm_role(id, array['firm_owner']::text[]))
  with check (app_private.has_firm_role(id, array['firm_owner']::text[]));

create policy firms_tenant_guard
  on public.firms
  as restrictive
  for all
  to authenticated
  using (app_private.is_firm_member(id))
  with check (app_private.is_firm_member(id));

-- organizations -------------------------------------------------------------

create policy organizations_select_member
  on public.organizations
  for select
  to authenticated
  using (app_private.is_org_member(id));

create policy organizations_update_org_admin_or_owner
  on public.organizations
  for update
  to authenticated
  using (
    app_private.has_org_role(id, array['org_admin']::text[])
    or app_private.is_firm_owner_of_org(id)
  )
  with check (
    app_private.has_org_role(id, array['org_admin']::text[])
    or app_private.is_firm_owner_of_org(id)
  );

create policy organizations_tenant_guard
  on public.organizations
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(id))
  with check (app_private.is_org_member(id));

-- memberships ---------------------------------------------------------------

create policy memberships_select_self
  on public.memberships
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy memberships_select_org_staff
  on public.memberships
  for select
  to authenticated
  using (
    app_private.has_org_role(
      organization_id,
      array['org_admin', 'firm_accountant']::text[]
    )
    or app_private.is_firm_owner_of_org(organization_id)
  );

create policy memberships_tenant_guard
  on public.memberships
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

-- invitations ---------------------------------------------------------------

create policy invitations_select_org_staff
  on public.invitations
  for select
  to authenticated
  using (
    app_private.has_org_role(
      organization_id,
      array['org_admin', 'firm_accountant']::text[]
    )
    or app_private.is_firm_owner_of_org(organization_id)
  );

create policy invitations_tenant_guard
  on public.invitations
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

-- audit_log -----------------------------------------------------------------

create policy audit_log_select_org_staff
  on public.audit_log
  for select
  to authenticated
  using (
    organization_id is not null
    and (
      app_private.has_org_role(
        organization_id,
        array['org_admin', 'firm_accountant']::text[]
      )
      or app_private.is_firm_owner_of_org(organization_id)
    )
  );

create policy audit_log_select_firm_owner
  on public.audit_log
  for select
  to authenticated
  using (
    organization_id is null
    and firm_id is not null
    and app_private.has_firm_role(firm_id, array['firm_owner']::text[])
  );

create policy audit_log_tenant_guard
  on public.audit_log
  as restrictive
  for all
  to authenticated
  using (
    (organization_id is null and firm_id is not null
      and app_private.is_firm_member(firm_id))
    or (organization_id is not null
      and app_private.is_org_member(organization_id))
  )
  with check (
    (organization_id is null and firm_id is not null
      and app_private.is_firm_member(firm_id))
    or (organization_id is not null
      and app_private.is_org_member(organization_id))
  );

-- ---------------------------------------------------------------------------
-- Table grants
-- ---------------------------------------------------------------------------

revoke all on table public.firms
  from public, anon, authenticated;
revoke all on table public.organizations
  from public, anon, authenticated;
revoke all on table public.memberships
  from public, anon, authenticated;
revoke all on table public.invitations
  from public, anon, authenticated;
revoke all on table public.audit_log
  from public, anon, authenticated;

grant select on table public.firms to authenticated;
grant update (name, status) on table public.firms to authenticated;

grant select on table public.organizations to authenticated;
grant update (
  name,
  registration_no,
  tax_id,
  fiscal_year_start,
  currency,
  contact_email,
  contact_phone,
  logo_url
) on table public.organizations to authenticated;

grant select on table public.memberships to authenticated;

-- Deliberately no table-level SELECT on invitations: token_hash must not be
-- exposed. Clients select the safe columns explicitly.
grant select (
  id,
  firm_id,
  organization_id,
  email,
  role,
  invited_by,
  expires_at,
  accepted_at,
  accepted_by,
  revoked_at,
  created_at,
  updated_at
) on table public.invitations to authenticated;

grant select on table public.audit_log to authenticated;

revoke all on sequence public.audit_log_id_seq
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Immutability and timestamp triggers
-- ---------------------------------------------------------------------------

create or replace function app_private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function app_private.enforce_firm_immutable_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- created_by may be nulled by the auth.users FK's ON DELETE SET NULL.
  -- It must never be reassigned to a different user by application code.
  if new.id is distinct from old.id
     or new.created_at is distinct from old.created_at
     or (
       new.created_by is distinct from old.created_by
       and not (old.created_by is not null and new.created_by is null)
     ) then
    raise exception 'firms identity columns are immutable'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function app_private.enforce_org_immutable_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.firm_id is distinct from old.firm_id
     or new.created_at is distinct from old.created_at
     or (
       new.created_by is distinct from old.created_by
       and not (old.created_by is not null and new.created_by is null)
     ) then
    raise exception 'organizations identity columns are immutable'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function app_private.enforce_membership_immutable_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id
     or new.organization_id is distinct from old.organization_id
     or new.created_at is distinct from old.created_at
     or (
       new.created_by is distinct from old.created_by
       and not (old.created_by is not null and new.created_by is null)
     ) then
    raise exception 'membership identity columns are immutable'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function app_private.enforce_invitation_immutable_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.organization_id is distinct from old.organization_id
     or new.firm_id is distinct from old.firm_id
     or new.email is distinct from old.email
     or new.role is distinct from old.role
     or new.token_hash is distinct from old.token_hash
     or new.created_at is distinct from old.created_at
     or (
       new.invited_by is distinct from old.invited_by
       and not (old.invited_by is not null and new.invited_by is null)
     ) then
    raise exception 'invitation identity columns are immutable'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function app_private.prevent_last_firm_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_firm uuid;
  v_remaining bigint;
begin
  if tg_op = 'DELETE' then
    if old.role <> 'firm_owner' then
      return old;
    end if;

    select o.firm_id into v_firm
    from public.organizations o
    where o.id = old.organization_id;

    if v_firm is null then
      return old;
    end if;

    select count(*) into v_remaining
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where o.firm_id = v_firm
      and m.role = 'firm_owner'
      and m.id <> old.id;

    if v_remaining = 0 then
      raise exception 'cannot remove the last firm owner'
        using errcode = '42501';
    end if;

    return old;
  end if;

  if old.role = 'firm_owner' and new.role <> 'firm_owner' then
    select o.firm_id into v_firm
    from public.organizations o
    where o.id = old.organization_id;

    if v_firm is not null then
      select count(*) into v_remaining
      from public.memberships m
      join public.organizations o on o.id = m.organization_id
      where o.firm_id = v_firm
        and m.role = 'firm_owner'
        and m.id <> old.id;

      if v_remaining = 0 then
        raise exception 'cannot demote the last firm owner'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

create or replace function app_private.audit_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only' using errcode = 'P0001';
end;
$$;

create or replace function app_private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_firm uuid;
  v_org uuid;
  v_record_id text;
  v_old jsonb;
  v_new jsonb;
begin
  v_actor := auth.uid();

  if tg_op = 'DELETE' then
    v_record_id := old.id::text;
  else
    v_record_id := new.id::text;
  end if;

  if tg_table_name = 'firms' then
    v_firm := case when tg_op = 'DELETE' then old.id else new.id end;
    v_org := null;
  elsif tg_table_name = 'organizations' then
    v_firm := case when tg_op = 'DELETE' then old.firm_id else new.firm_id end;
    v_org := case when tg_op = 'DELETE' then old.id else new.id end;
  elsif tg_table_name = 'memberships' then
    v_org := case
      when tg_op = 'DELETE' then old.organization_id
      else new.organization_id
    end;
    select o.firm_id into v_firm
    from public.organizations o
    where o.id = v_org;
  elsif tg_table_name = 'invitations' then
    v_firm := case when tg_op = 'DELETE' then old.firm_id else new.firm_id end;
    v_org := case
      when tg_op = 'DELETE' then old.organization_id
      else new.organization_id
    end;
  else
    v_firm := null;
    v_org := null;
  end if;

  if tg_table_name = 'invitations' then
    if tg_op in ('UPDATE', 'DELETE') then
      v_old := pg_catalog.jsonb_build_object(
        'id', old.id,
        'firm_id', old.firm_id,
        'organization_id', old.organization_id,
        'email', old.email,
        'role', old.role,
        'invited_by', old.invited_by,
        'expires_at', old.expires_at,
        'accepted_at', old.accepted_at,
        'accepted_by', old.accepted_by,
        'revoked_at', old.revoked_at,
        'created_at', old.created_at,
        'updated_at', old.updated_at
      );
    else
      v_old := null;
    end if;

    if tg_op in ('INSERT', 'UPDATE') then
      v_new := pg_catalog.jsonb_build_object(
        'id', new.id,
        'firm_id', new.firm_id,
        'organization_id', new.organization_id,
        'email', new.email,
        'role', new.role,
        'invited_by', new.invited_by,
        'expires_at', new.expires_at,
        'accepted_at', new.accepted_at,
        'accepted_by', new.accepted_by,
        'revoked_at', new.revoked_at,
        'created_at', new.created_at,
        'updated_at', new.updated_at
      );
    else
      v_new := null;
    end if;
  else
    if tg_op = 'DELETE' then
      v_old := pg_catalog.to_jsonb(old);
      v_new := null;
    elsif tg_op = 'INSERT' then
      v_old := null;
      v_new := pg_catalog.to_jsonb(new);
    else
      v_old := pg_catalog.to_jsonb(old);
      v_new := pg_catalog.to_jsonb(new);
    end if;
  end if;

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

alter function app_private.prevent_last_firm_owner() owner to postgres;
alter function app_private.audit_row_change() owner to postgres;

revoke all on function app_private.set_updated_at() from public, anon;
revoke all on function app_private.enforce_firm_immutable_columns() from public, anon;
revoke all on function app_private.enforce_org_immutable_columns() from public, anon;
revoke all on function app_private.enforce_membership_immutable_columns() from public, anon;
revoke all on function app_private.enforce_invitation_immutable_columns() from public, anon;
revoke all on function app_private.prevent_last_firm_owner() from public, anon;
revoke all on function app_private.audit_log_immutable() from public, anon;
revoke all on function app_private.audit_row_change() from public, anon;

create trigger firms_set_updated_at
  before update on public.firms
  for each row execute function app_private.set_updated_at();

create trigger firms_enforce_immutable
  before update on public.firms
  for each row execute function app_private.enforce_firm_immutable_columns();

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function app_private.set_updated_at();

create trigger organizations_enforce_immutable
  before update on public.organizations
  for each row execute function app_private.enforce_org_immutable_columns();

create trigger memberships_set_updated_at
  before update on public.memberships
  for each row execute function app_private.set_updated_at();

create trigger memberships_enforce_immutable
  before update on public.memberships
  for each row execute function app_private.enforce_membership_immutable_columns();

create trigger memberships_prevent_last_owner
  before update or delete on public.memberships
  for each row execute function app_private.prevent_last_firm_owner();

create trigger invitations_set_updated_at
  before update on public.invitations
  for each row execute function app_private.set_updated_at();

create trigger invitations_enforce_immutable
  before update on public.invitations
  for each row execute function app_private.enforce_invitation_immutable_columns();

create trigger audit_log_immutable
  before update or delete on public.audit_log
  for each row execute function app_private.audit_log_immutable();

create trigger firms_audit
  after insert or update or delete on public.firms
  for each row execute function app_private.audit_row_change();

create trigger organizations_audit
  after insert or update or delete on public.organizations
  for each row execute function app_private.audit_row_change();

create trigger memberships_audit
  after insert or update or delete on public.memberships
  for each row execute function app_private.audit_row_change();

create trigger invitations_audit
  after insert or update or delete on public.invitations
  for each row execute function app_private.audit_row_change();

-- ---------------------------------------------------------------------------
-- Write-path RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_firm_with_org(
  p_firm_name text,
  p_org_name text,
  p_currency text default 'USD',
  p_fiscal_year_start integer default 1
)
returns table (created_firm_id uuid, created_organization_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_firm_id uuid;
  v_org_id uuid;
  v_currency text;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if length(btrim(coalesce(p_firm_name, ''))) = 0
     or length(btrim(coalesce(p_org_name, ''))) = 0 then
    raise exception 'firm and organization names are required'
      using errcode = '22023';
  end if;

  v_currency := upper(btrim(coalesce(p_currency, 'USD')));
  if v_currency !~ '^[A-Z]{3}$' then
    raise exception 'invalid currency' using errcode = '22023';
  end if;
  if p_fiscal_year_start is null
     or p_fiscal_year_start < 1
     or p_fiscal_year_start > 12 then
    raise exception 'invalid fiscal year start' using errcode = '22023';
  end if;

  insert into public.firms (name, created_by)
  values (btrim(p_firm_name), v_actor)
  returning id into v_firm_id;

  insert into public.organizations (
    firm_id,
    name,
    currency,
    fiscal_year_start,
    created_by
  ) values (
    v_firm_id,
    btrim(p_org_name),
    v_currency,
    p_fiscal_year_start,
    v_actor
  )
  returning id into v_org_id;

  insert into public.memberships (
    user_id,
    organization_id,
    role,
    created_by
  ) values (
    v_actor,
    v_org_id,
    'firm_owner',
    v_actor
  );

  return query select v_firm_id, v_org_id;
end;
$$;

create or replace function public.create_organization(
  p_firm_id uuid,
  p_name text,
  p_registration_no text default null,
  p_tax_id text default null,
  p_fiscal_year_start integer default 1,
  p_currency text default 'USD',
  p_contact_email text default null,
  p_contact_phone text default null,
  p_logo_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_firm_status text;
  v_currency text;
  v_org_id uuid;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select f.status into v_firm_status
  from public.firms f
  where f.id = p_firm_id;

  if v_firm_status is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not app_private.has_firm_role(
    p_firm_id,
    array['firm_owner']::text[]
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_firm_status <> 'active' then
    raise exception 'firm is not active' using errcode = '22023';
  end if;

  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'organization name is required' using errcode = '22023';
  end if;

  v_currency := upper(btrim(coalesce(p_currency, 'USD')));
  if v_currency !~ '^[A-Z]{3}$' then
    raise exception 'invalid currency' using errcode = '22023';
  end if;
  if p_fiscal_year_start is null
     or p_fiscal_year_start < 1
     or p_fiscal_year_start > 12 then
    raise exception 'invalid fiscal year start' using errcode = '22023';
  end if;

  insert into public.organizations (
    firm_id,
    name,
    registration_no,
    tax_id,
    fiscal_year_start,
    currency,
    contact_email,
    contact_phone,
    logo_url,
    created_by
  ) values (
    p_firm_id,
    btrim(p_name),
    nullif(btrim(coalesce(p_registration_no, '')), ''),
    nullif(btrim(coalesce(p_tax_id, '')), ''),
    p_fiscal_year_start,
    v_currency,
    nullif(btrim(coalesce(p_contact_email, '')), ''),
    nullif(btrim(coalesce(p_contact_phone, '')), ''),
    nullif(btrim(coalesce(p_logo_url, '')), ''),
    v_actor
  )
  returning id into v_org_id;

  return v_org_id;
end;
$$;

create or replace function public.archive_organization(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_firm_id uuid;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select o.firm_id into v_firm_id
  from public.organizations o
  where o.id = p_org_id;

  if v_firm_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not app_private.has_firm_role(
    v_firm_id,
    array['firm_owner']::text[]
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.organizations
  set status = 'archived'
  where id = p_org_id
    and status <> 'archived';
end;
$$;

create or replace function public.create_invitation(
  p_org_id uuid,
  p_email text,
  p_role text
)
returns table (invitation_id uuid, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_firm_id uuid;
  v_org_status text;
  v_firm_status text;
  v_email text;
  v_token text;
  v_hash text;
  v_invitation_id uuid;
  v_existing_member boolean;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_role is null
     or p_role not in ('firm_owner', 'firm_accountant', 'org_admin', 'org_user') then
    raise exception 'invalid role' using errcode = '22023';
  end if;

  v_email := lower(btrim(coalesce(p_email, '')));
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;

  select o.firm_id, o.status
  into v_firm_id, v_org_status
  from public.organizations o
  where o.id = p_org_id;

  if v_firm_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select f.status into v_firm_status
  from public.firms f
  where f.id = v_firm_id;

  if v_firm_status is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if app_private.has_firm_role(
    v_firm_id,
    array['firm_owner']::text[]
  ) then
    -- A firm owner may invite any role in any org of the firm.
    null;
  elsif app_private.has_org_role(
    p_org_id,
    array['org_admin']::text[]
  ) then
    if p_role <> 'org_user' then
      raise exception 'org admins may only invite org_user'
        using errcode = '42501';
    end if;
  else
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_org_status <> 'active' or v_firm_status <> 'active' then
    raise exception 'organization or firm is not active'
      using errcode = '22023';
  end if;

  select exists (
    select 1
    from public.memberships m
    join auth.users u on u.id = m.user_id
    where m.organization_id = p_org_id
      and lower(u.email) = v_email
  ) into v_existing_member;

  if v_existing_member then
    raise exception 'user is already a member of this organization'
      using errcode = '23505';
  end if;

  update public.invitations
  set revoked_at = now()
  where organization_id = p_org_id
    and lower(email) = v_email
    and accepted_at is null
    and revoked_at is null
    and expires_at <= now();

  if exists (
    select 1
    from public.invitations i
    where i.organization_id = p_org_id
      and lower(i.email) = v_email
      and i.accepted_at is null
      and i.revoked_at is null
      and i.expires_at > now()
  ) then
    raise exception 'an active invitation already exists for this email'
      using errcode = '23505';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');

  insert into public.invitations (
    firm_id,
    organization_id,
    email,
    role,
    token_hash,
    invited_by
  ) values (
    v_firm_id,
    p_org_id,
    v_email,
    p_role,
    v_hash,
    v_actor
  )
  returning id into v_invitation_id;

  return query select v_invitation_id, v_token;
end;
$$;

create or replace function public.get_invitation(p_token text)
returns table (
  firm_name text,
  organization_name text,
  role text,
  email_masked text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_hash text;
  v_inv public.invitations%rowtype;
  v_org_status text;
  v_firm_status text;
  v_user_email text;
  v_email_confirmed timestamptz;
  v_masked_email text;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  v_hash := encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');

  select i.* into v_inv
  from public.invitations i
  where i.token_hash = v_hash;

  if not found then
    raise exception 'invitation is invalid or expired' using errcode = '42501';
  end if;

  if v_inv.accepted_at is not null
     or v_inv.revoked_at is not null
     or v_inv.expires_at <= now() then
    raise exception 'invitation is invalid or expired' using errcode = '22023';
  end if;

  select lower(u.email), u.email_confirmed_at
  into v_user_email, v_email_confirmed
  from auth.users u
  where u.id = v_actor;

  if v_user_email is null
     or v_email_confirmed is null
     or v_user_email <> lower(v_inv.email) then
    raise exception 'invitation is invalid or expired' using errcode = '42501';
  end if;

  select o.status, f.status
  into v_org_status, v_firm_status
  from public.organizations o
  join public.firms f on f.id = o.firm_id
  where o.id = v_inv.organization_id
    and f.id = v_inv.firm_id;

  if v_org_status is null
     or v_org_status <> 'active'
     or v_firm_status is null
     or v_firm_status <> 'active' then
    raise exception 'organization or firm is not active'
      using errcode = '22023';
  end if;

  v_masked_email := regexp_replace(v_inv.email, '^(.)[^@]*@', '\1***@');

  return query
  select
    f.name,
    o.name,
    v_inv.role,
    v_masked_email,
    v_inv.expires_at
  from public.organizations o
  join public.firms f on f.id = o.firm_id
  where o.id = v_inv.organization_id
    and f.id = v_inv.firm_id;
end;
$$;

create or replace function public.accept_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_hash text;
  v_firm_id uuid;
  v_inv public.invitations%rowtype;
  v_org_status text;
  v_firm_status text;
  v_user_email text;
  v_email_confirmed timestamptz;
  v_existing_role text;
  v_inviter_is_owner boolean;
  v_inviter_is_admin boolean;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  v_hash := encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');

  -- Read the firm first, then serialize with owner/removal RPCs by taking a
  -- share lock on the firm row. This closes the stale-inviter race.
  select i.firm_id into v_firm_id
  from public.invitations i
  where i.token_hash = v_hash;

  if v_firm_id is null then
    raise exception 'invitation is invalid or expired' using errcode = '42501';
  end if;

  perform 1
  from public.firms f
  where f.id = v_firm_id
  for share;

  if not found then
    raise exception 'invitation is invalid or expired' using errcode = '42501';
  end if;

  select i.* into v_inv
  from public.invitations i
  where i.token_hash = v_hash
  for update of i;

  if not found then
    raise exception 'invitation is invalid or expired' using errcode = '42501';
  end if;

  if v_inv.accepted_at is not null
     or v_inv.revoked_at is not null
     or v_inv.expires_at <= now() then
    raise exception 'invitation is invalid or expired' using errcode = '22023';
  end if;

  select lower(u.email), u.email_confirmed_at
  into v_user_email, v_email_confirmed
  from auth.users u
  where u.id = v_actor;

  if v_user_email is null
     or v_email_confirmed is null
     or v_user_email <> lower(v_inv.email) then
    raise exception 'invitation is invalid or expired' using errcode = '42501';
  end if;

  select o.status, f.status
  into v_org_status, v_firm_status
  from public.organizations o
  join public.firms f on f.id = o.firm_id
  where o.id = v_inv.organization_id
    and f.id = v_inv.firm_id;

  if v_org_status is null
     or v_org_status <> 'active'
     or v_firm_status is null
     or v_firm_status <> 'active' then
    raise exception 'organization or firm is not active'
      using errcode = '22023';
  end if;

  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = v_inv.invited_by
      and o.firm_id = v_inv.firm_id
      and m.role = 'firm_owner'
  ) into v_inviter_is_owner;

  select exists (
    select 1
    from public.memberships m
    where m.user_id = v_inv.invited_by
      and m.organization_id = v_inv.organization_id
      and m.role = 'org_admin'
  ) into v_inviter_is_admin;

  if v_inv.role = 'org_user' then
    if not (v_inviter_is_owner or v_inviter_is_admin) then
      raise exception 'invitation is invalid or expired'
        using errcode = '42501';
    end if;
  else
    if not v_inviter_is_owner then
      raise exception 'invitation is invalid or expired'
        using errcode = '42501';
    end if;
  end if;

  select m.role into v_existing_role
  from public.memberships m
  where m.user_id = v_actor
    and m.organization_id = v_inv.organization_id;

  if v_existing_role is not null then
    if v_existing_role <> v_inv.role then
      raise exception 'user already has a different role in this organization'
        using errcode = '23505';
    end if;

    update public.invitations
    set accepted_at = now(),
        accepted_by = v_actor
    where id = v_inv.id
      and accepted_at is null
      and revoked_at is null;
    return v_inv.organization_id;
  end if;

  insert into public.memberships (
    user_id,
    organization_id,
    role,
    created_by
  ) values (
    v_actor,
    v_inv.organization_id,
    v_inv.role,
    v_inv.invited_by
  );

  update public.invitations
  set accepted_at = now(),
      accepted_by = v_actor
  where id = v_inv.id
    and accepted_at is null
    and revoked_at is null;

  return v_inv.organization_id;
end;
$$;

create or replace function public.revoke_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_inv public.invitations%rowtype;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select i.* into v_inv
  from public.invitations i
  where i.id = p_invitation_id
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_inv.accepted_at is not null then
    raise exception 'accepted invitations cannot be revoked'
      using errcode = '22023';
  end if;

  if app_private.has_firm_role(
    v_inv.firm_id,
    array['firm_owner']::text[]
  ) then
    null;
  elsif app_private.has_org_role(
    v_inv.organization_id,
    array['org_admin']::text[]
  ) and v_inv.role = 'org_user' then
    null;
  else
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_inv.revoked_at is not null then
    return;
  end if;

  update public.invitations
  set revoked_at = now()
  where id = p_invitation_id
    and accepted_at is null
    and revoked_at is null;
end;
$$;

create or replace function public.change_member_role(
  p_membership_id uuid,
  p_new_role text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_membership public.memberships%rowtype;
  v_firm_id uuid;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_new_role is null
     or p_new_role not in ('firm_owner', 'firm_accountant', 'org_admin', 'org_user') then
    raise exception 'invalid role' using errcode = '22023';
  end if;

  select m.* into v_membership
  from public.memberships m
  where m.id = p_membership_id;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select o.firm_id into v_firm_id
  from public.organizations o
  where o.id = v_membership.organization_id;

  if v_firm_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform 1
  from public.firms f
  where f.id = v_firm_id
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Re-read after taking the firm lock so a concurrent role change cannot
  -- leave us acting on a stale membership row.
  select m.* into v_membership
  from public.memberships m
  where m.id = p_membership_id
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not app_private.has_firm_role(
    v_firm_id,
    array['firm_owner']::text[]
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_membership.role = p_new_role then
    return;
  end if;

  if v_membership.role = 'firm_owner' and p_new_role <> 'firm_owner' then
    if not exists (
      select 1
      from public.memberships m
      join public.organizations o on o.id = m.organization_id
      where o.firm_id = v_firm_id
        and m.role = 'firm_owner'
        and m.id <> p_membership_id
    ) then
      raise exception 'cannot demote the last firm owner'
        using errcode = '42501';
    end if;
  end if;

  update public.memberships
  set role = p_new_role
  where id = p_membership_id;
end;
$$;

create or replace function public.remove_member(p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_membership public.memberships%rowtype;
  v_firm_id uuid;
  v_actor_is_owner boolean;
  v_actor_is_admin boolean;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select m.* into v_membership
  from public.memberships m
  where m.id = p_membership_id;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select o.firm_id into v_firm_id
  from public.organizations o
  where o.id = v_membership.organization_id;

  if v_firm_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform 1
  from public.firms f
  where f.id = v_firm_id
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Re-read after taking the firm lock so a concurrent role change cannot
  -- leave us acting on a stale membership row.
  select m.* into v_membership
  from public.memberships m
  where m.id = p_membership_id
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  v_actor_is_owner := app_private.has_firm_role(
    v_firm_id,
    array['firm_owner']::text[]
  );
  v_actor_is_admin := app_private.has_org_role(
    v_membership.organization_id,
    array['org_admin']::text[]
  );

  if v_actor_is_owner then
    null;
  elsif v_membership.user_id = v_actor then
    null;
  elsif v_actor_is_admin and v_membership.role = 'org_user' then
    null;
  else
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_membership.role = 'firm_owner' then
    if not exists (
      select 1
      from public.memberships m
      join public.organizations o on o.id = m.organization_id
      where o.firm_id = v_firm_id
        and m.role = 'firm_owner'
        and m.id <> p_membership_id
    ) then
      raise exception 'cannot remove the last firm owner'
        using errcode = '42501';
    end if;
  end if;

  update public.invitations
  set revoked_at = now()
  where invited_by = v_membership.user_id
    and accepted_at is null
    and revoked_at is null
    and (
      organization_id = v_membership.organization_id
      or (v_membership.role = 'firm_owner' and firm_id = v_firm_id)
    );

  delete from public.memberships
  where id = p_membership_id;
end;
$$;

create or replace function public.leave_organization(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_membership_id uuid;
begin
  if v_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select m.id into v_membership_id
  from public.memberships m
  where m.user_id = v_actor
    and m.organization_id = p_org_id;

  if v_membership_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform public.remove_member(v_membership_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC ownership and grants
-- ---------------------------------------------------------------------------

alter function public.create_firm_with_org(text, text, text, integer)
  owner to postgres;
alter function public.create_organization(
  uuid, text, text, text, integer, text, text, text, text
) owner to postgres;
alter function public.archive_organization(uuid) owner to postgres;
alter function public.create_invitation(uuid, text, text) owner to postgres;
alter function public.get_invitation(text) owner to postgres;
alter function public.accept_invitation(text) owner to postgres;
alter function public.revoke_invitation(uuid) owner to postgres;
alter function public.change_member_role(uuid, text) owner to postgres;
alter function public.remove_member(uuid) owner to postgres;
alter function public.leave_organization(uuid) owner to postgres;

revoke all on function public.create_firm_with_org(text, text, text, integer)
  from public, anon;
revoke all on function public.create_organization(
  uuid, text, text, text, integer, text, text, text, text
) from public, anon;
revoke all on function public.archive_organization(uuid) from public, anon;
revoke all on function public.create_invitation(uuid, text, text) from public, anon;
revoke all on function public.get_invitation(text) from public, anon;
revoke all on function public.accept_invitation(text) from public, anon;
revoke all on function public.revoke_invitation(uuid) from public, anon;
revoke all on function public.change_member_role(uuid, text) from public, anon;
revoke all on function public.remove_member(uuid) from public, anon;
revoke all on function public.leave_organization(uuid) from public, anon;

grant execute on function public.create_firm_with_org(text, text, text, integer)
  to authenticated;
grant execute on function public.create_organization(
  uuid, text, text, text, integer, text, text, text, text
) to authenticated;
grant execute on function public.archive_organization(uuid) to authenticated;
grant execute on function public.create_invitation(uuid, text, text) to authenticated;
grant execute on function public.get_invitation(text) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
grant execute on function public.revoke_invitation(uuid) to authenticated;
grant execute on function public.change_member_role(uuid, text) to authenticated;
grant execute on function public.remove_member(uuid) to authenticated;
grant execute on function public.leave_organization(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Documentation comments
-- ---------------------------------------------------------------------------

comment on table public.firms is
  'Firm root tenant. RLS: members read, firm_owner writes profile/status.';
comment on table public.organizations is
  'Client organization under a firm. Direct INSERT/DELETE denied; use RPCs.';
comment on table public.memberships is
  'Authorization source of truth. Direct INSERT/UPDATE/DELETE denied; use RPCs.';
comment on table public.invitations is
  'Invitation metadata. token_hash is never selectable by authenticated.';
comment on table public.audit_log is
  'Append-only audit trail. No client INSERT/UPDATE/DELETE/TRUNCATE.';
comment on column public.invitations.token_hash is
  'SHA-256 of the raw invitation token. The raw token is never stored.';
