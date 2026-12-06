-- Phase 6: organization-scoped public API keys and idempotency.
--
-- API keys are hashed at rest and resolved by the API through a dedicated
-- non-login role. The resolved key pins the database session to one
-- organization with the `api_organization_id` claim, so the existing
-- membership helpers deny every other tenant at the RLS/RPC layer.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Dedicated database roles
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'firmmanger_api_gateway') then
    create role firmmanger_api_gateway nologin;
  end if;

  if not exists (select 1 from pg_roles where rolname = 'firmmanger_webhook_worker') then
    create role firmmanger_webhook_worker nologin;
  end if;
end;
$$;

grant firmmanger_api_gateway to authenticator;
grant firmmanger_webhook_worker to authenticator;
grant usage on schema app_private to firmmanger_api_gateway;
grant usage on schema public to firmmanger_api_gateway;
grant usage on schema public to firmmanger_webhook_worker;

-- ---------------------------------------------------------------------------
-- Tenant pinning for API-key requests
-- ---------------------------------------------------------------------------

create or replace function app_private.api_organization_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb
      ->> 'api_organization_id',
    ''
  )::uuid;
$$;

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
      and (
        app_private.api_organization_id() is null
        or target_firm = (
          select o2.firm_id
          from public.organizations o2
          where o2.id = app_private.api_organization_id()
        )
      )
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
      and (
        app_private.api_organization_id() is null
        or target_org_id = app_private.api_organization_id()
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
      and (
        app_private.api_organization_id() is null
        or target_org = app_private.api_organization_id()
      )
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
      and (
        app_private.api_organization_id() is null
        or target_firm = (
          select o2.firm_id
          from public.organizations o2
          where o2.id = app_private.api_organization_id()
        )
      )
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
      and (
        app_private.api_organization_id() is null
        or target_org.id = app_private.api_organization_id()
      )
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

create or replace function app_private.can_manage_org(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.is_firm_owner_of_org(target_org_id)
    or app_private.has_org_role(target_org_id, array['org_admin']::text[]);
$$;

alter function app_private.api_organization_id() owner to postgres;
alter function app_private.is_firm_member(uuid) owner to postgres;
alter function app_private.is_org_member(uuid) owner to postgres;
alter function app_private.has_org_role(uuid, text[]) owner to postgres;
alter function app_private.has_firm_role(uuid, text[]) owner to postgres;
alter function app_private.has_firm_role_for_org(uuid, text[]) owner to postgres;
alter function app_private.is_firm_owner_of_org(uuid) owner to postgres;
alter function app_private.can_manage_org(uuid) owner to postgres;

revoke all on function app_private.api_organization_id() from public, anon;
revoke all on function app_private.can_manage_org(uuid) from public, anon;
grant execute on function app_private.can_manage_org(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- API keys
-- ---------------------------------------------------------------------------

create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  firm_id uuid not null,
  name text not null
    check (length(btrim(name)) between 1 and 100),
  key_prefix text not null
    check (key_prefix ~ '^fmk_[A-Za-z0-9]{6,24}$'),
  key_hash text not null unique
    check (key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null
    check (
      cardinality(scopes) > 0
      and scopes <@ array[
        'invoices:read',
        'invoices:write',
        'reports:read'
      ]::text[]
    ),
  created_by uuid references auth.users(id) on delete set null,
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint api_keys_id_org_key unique (id, organization_id),
  constraint api_keys_org_firm_fkey
    foreign key (organization_id, firm_id)
    references public.organizations(id, firm_id) on delete cascade,
  constraint api_keys_expiry_check check (expires_at is null or expires_at > created_at),
  constraint api_keys_revocation_check check (
    revoked_at is null or revoked_at >= created_at
  )
);

create index api_keys_org_created_idx
  on public.api_keys (organization_id, created_at desc);

create table public.api_idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  api_key_id uuid not null,
  idempotency_key text not null
    check (length(idempotency_key) between 1 and 255),
  request_hash text not null
    check (request_hash ~ '^[0-9a-f]{64}$'),
  resource_type text not null default 'invoice'
    check (resource_type in ('invoice')),
  resource_id uuid,
  response_status integer,
  response_body jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  constraint api_idempotency_key_key unique (api_key_id, idempotency_key),
  constraint api_idempotency_id_org_key unique (id, organization_id),
  constraint api_idempotency_key_org_fkey
    foreign key (api_key_id, organization_id)
    references public.api_keys(id, organization_id) on delete cascade
);

create index api_idempotency_expiry_idx
  on public.api_idempotency_keys (organization_id, expires_at);

create trigger api_keys_set_updated_at
  before update on public.api_keys
  for each row execute function app_private.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------

alter table public.api_keys enable row level security;
alter table public.api_idempotency_keys enable row level security;

create policy api_keys_select_managers
  on public.api_keys
  for select
  to authenticated
  using (app_private.can_manage_org(organization_id));

create policy api_keys_tenant_guard
  on public.api_keys
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy api_idempotency_tenant_guard
  on public.api_idempotency_keys
  as restrictive
  for all
  to authenticated
  using (app_private.can_post_journal(organization_id))
  with check (app_private.can_post_journal(organization_id));

revoke all on table public.api_keys
  from public, anon, authenticated, service_role;
revoke all on table public.api_idempotency_keys
  from public, anon, authenticated, service_role;

-- key_hash is deliberately excluded from the safe column list.
grant select (
  id,
  organization_id,
  firm_id,
  name,
  key_prefix,
  scopes,
  created_by,
  last_used_at,
  expires_at,
  revoked_at,
  created_at,
  updated_at
) on table public.api_keys to authenticated;

-- api_idempotency_keys has no client grants; all access goes through RPCs.

-- ---------------------------------------------------------------------------
-- Key resolution and management
-- ---------------------------------------------------------------------------

create or replace function app_private.resolve_api_key(p_hash text)
returns table (
  key_id uuid,
  organization_id uuid,
  firm_id uuid,
  scopes text[],
  user_id uuid,
  email text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key public.api_keys%rowtype;
  v_email text;
begin
  select k.* into v_key
  from public.api_keys k
  where k.key_hash = p_hash
    and k.revoked_at is null
    and (k.expires_at is null or k.expires_at > now());

  if not found then
    return;
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = v_key.created_by;

  if v_email is null then
    return;
  end if;

  if not exists (
    select 1
    from public.memberships m
    join public.organizations mo on mo.id = m.organization_id
    where m.user_id = v_key.created_by
      and (
        (m.organization_id = v_key.organization_id and m.role = 'org_admin')
        or (m.role = 'firm_owner' and mo.firm_id = v_key.firm_id)
      )
  ) then
    return;
  end if;

  update public.api_keys
  set last_used_at = now()
  where id = v_key.id
    and (last_used_at is null or last_used_at < now() - interval '1 minute');

  return query
    select v_key.id, v_key.organization_id, v_key.firm_id,
           v_key.scopes, v_key.created_by, v_email;
end;
$$;

alter function app_private.resolve_api_key(text) owner to postgres;
revoke all on function app_private.resolve_api_key(text)
  from public, anon, authenticated;
grant execute on function app_private.resolve_api_key(text)
  to firmmanger_api_gateway;

create or replace function public.create_api_key(
  p_organization_id uuid,
  p_name text,
  p_scopes text[],
  p_key_hash text,
  p_key_prefix text,
  p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_firm uuid;
  v_id uuid;
begin
  if v_actor is null or not app_private.can_manage_org(p_organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select o.firm_id into v_firm
  from public.organizations o
  where o.id = p_organization_id;

  if v_firm is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  if p_scopes is null
     or cardinality(p_scopes) = 0
     or not (p_scopes <@ array[
       'invoices:read',
       'invoices:write',
       'reports:read'
     ]::text[])
     or cardinality(p_scopes) <> (
       select count(distinct s) from unnest(p_scopes) s
     ) then
    raise exception 'invalid scopes' using errcode = '22023';
  end if;

  if 'invoices:write' = any(p_scopes)
     and not app_private.can_post_journal(p_organization_id) then
    raise exception 'invoices:write requires posting access'
      using errcode = '42501';
  end if;

  if (
    'invoices:read' = any(p_scopes)
    or 'reports:read' = any(p_scopes)
  ) and not app_private.can_read_journal(p_organization_id) then
    raise exception 'read scopes require journal read access'
      using errcode = '42501';
  end if;

  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'expiry must be in the future' using errcode = '22023';
  end if;

  insert into public.api_keys (
    organization_id, firm_id, name, key_prefix, key_hash,
    scopes, created_by, expires_at
  ) values (
    p_organization_id, v_firm, btrim(p_name), p_key_prefix, p_key_hash,
    p_scopes, v_actor, p_expires_at
  )
  returning id into v_id;

  return v_id;
end;
$$;

alter function public.create_api_key(uuid, text, text[], text, text, timestamptz)
  owner to postgres;
revoke all on function public.create_api_key(uuid, text, text[], text, text, timestamptz)
  from public, anon, service_role;
grant execute on function public.create_api_key(uuid, text, text[], text, text, timestamptz)
  to authenticated;

create or replace function public.revoke_api_key(p_key_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key public.api_keys%rowtype;
begin
  select k.* into v_key
  from public.api_keys k
  where k.id = p_key_id
  for update;

  if not found or auth.uid() is null
     or not app_private.can_manage_org(v_key.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.api_keys
  set revoked_at = coalesce(revoked_at, now())
  where id = p_key_id;
end;
$$;

alter function public.revoke_api_key(uuid) owner to postgres;
revoke all on function public.revoke_api_key(uuid)
  from public, anon, service_role;
grant execute on function public.revoke_api_key(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- HTTP idempotency
-- ---------------------------------------------------------------------------

create or replace function public.claim_api_idempotency(
  p_key_id uuid,
  p_organization_id uuid,
  p_idempotency_key text,
  p_request_hash text
)
returns table (
  state text,
  claim_id uuid,
  resource_id uuid,
  response_status integer,
  response_body jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key public.api_keys%rowtype;
  v_claim public.api_idempotency_keys%rowtype;
  v_id uuid;
begin
  select k.* into v_key
  from public.api_keys k
  where k.id = p_key_id
    and k.organization_id = p_organization_id
    and k.revoked_at is null
    and (k.expires_at is null or k.expires_at > now());

  if not found
     or auth.uid() is null
     or v_key.created_by is distinct from auth.uid()
     or not ('invoices:write' = any(v_key.scopes)) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_idempotency_key is null
     or length(p_idempotency_key) not between 1 and 255 then
    raise exception 'invalid idempotency key' using errcode = '22023';
  end if;

  insert into public.api_idempotency_keys (
    organization_id, api_key_id, idempotency_key, request_hash
  ) values (
    p_organization_id, p_key_id, p_idempotency_key, p_request_hash
  )
  on conflict (api_key_id, idempotency_key) do nothing
  returning id into v_id;

  if v_id is not null then
    return query select 'new'::text, v_id, null::uuid, null::integer, null::jsonb;
    return;
  end if;

  select c.* into v_claim
  from public.api_idempotency_keys c
  where c.api_key_id = p_key_id
    and c.idempotency_key = p_idempotency_key;

  if v_claim.request_hash <> p_request_hash then
    raise exception 'idempotency key reused with a different request'
      using errcode = '55000';
  end if;

  if v_claim.resource_id is null then
    raise exception 'idempotent request is still in progress'
      using errcode = '55000';
  end if;

  return query select
    'replay'::text,
    v_claim.id,
    v_claim.resource_id,
    v_claim.response_status,
    v_claim.response_body;
end;
$$;

alter function public.claim_api_idempotency(uuid, uuid, text, text)
  owner to postgres;
revoke all on function public.claim_api_idempotency(uuid, uuid, text, text)
  from public, anon, service_role;
grant execute on function public.claim_api_idempotency(uuid, uuid, text, text)
  to authenticated;

create or replace function public.complete_api_idempotency(
  p_claim_id uuid,
  p_resource_id uuid,
  p_status integer,
  p_body jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim public.api_idempotency_keys%rowtype;
  v_creator uuid;
begin
  select c.* into v_claim
  from public.api_idempotency_keys c
  where c.id = p_claim_id
  for update;

  if not found then
    raise exception 'idempotency claim not found' using errcode = '42501';
  end if;

  select k.created_by into v_creator
  from public.api_keys k
  where k.id = v_claim.api_key_id;

  if v_creator is distinct from auth.uid() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.api_idempotency_keys
  set resource_id = p_resource_id,
      response_status = p_status,
      response_body = p_body
  where id = p_claim_id;
end;
$$;

alter function public.complete_api_idempotency(uuid, uuid, integer, jsonb)
  owner to postgres;
revoke all on function public.complete_api_idempotency(uuid, uuid, integer, jsonb)
  from public, anon, service_role;
grant execute on function public.complete_api_idempotency(uuid, uuid, integer, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Audit key creation/revocation without logging last_used_at touches
-- ---------------------------------------------------------------------------

create or replace function app_private.audit_api_access_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'api_keys'
     and tg_op = 'UPDATE'
     and old.name is not distinct from new.name
     and old.scopes is not distinct from new.scopes
     and old.expires_at is not distinct from new.expires_at
     and old.revoked_at is not distinct from new.revoked_at then
    return null;
  end if;

  insert into public.audit_log (
    firm_id, organization_id, table_name, record_id, operation,
    actor_id, old_data, new_data, occurred_at, txid
  ) values (
    case when tg_op = 'DELETE' then old.firm_id else new.firm_id end,
    case when tg_op = 'DELETE' then old.organization_id else new.organization_id end,
    tg_table_name,
    case when tg_op = 'DELETE' then old.id::text else new.id::text end,
    tg_op,
    auth.uid(),
    case when tg_op = 'INSERT' then null else to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end,
    clock_timestamp(),
    txid_current()
  );

  return null;
end;
$$;

alter function app_private.audit_api_access_change() owner to postgres;
revoke all on function app_private.audit_api_access_change() from public, anon;

create trigger api_keys_audit
  after insert or update or delete on public.api_keys
  for each row execute function app_private.audit_api_access_change();