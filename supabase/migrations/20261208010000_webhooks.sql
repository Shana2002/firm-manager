-- Phase 6: transactional webhook outbox, endpoints, and delivery log.
--
-- The outbox event and per-endpoint delivery rows are written in the same
-- transaction as the invoice issue by a SECURITY DEFINER trigger. A dedicated
-- non-login worker role reads endpoints/secrets and updates delivery state;
-- clients only see redacted endpoint metadata and delivery logs.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  firm_id uuid not null,
  url text not null
    check (length(url) between 8 and 2048 and url ~ '^https?://'),
  description text check (description is null or length(btrim(description)) <= 500),
  secret_ciphertext text not null check (length(secret_ciphertext) > 0),
  secret_iv text not null check (length(secret_iv) > 0),
  secret_tag text not null check (length(secret_tag) > 0),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint webhook_endpoints_id_org_key unique (id, organization_id),
  constraint webhook_endpoints_org_firm_fkey
    foreign key (organization_id, firm_id)
    references public.organizations(id, firm_id) on delete cascade
);

create index webhook_endpoints_org_created_idx
  on public.webhook_endpoints (organization_id, created_at desc);

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  event_type text not null
    check (event_type in ('invoice.created', 'webhook.test')),
  aggregate_type text not null
    check (length(btrim(aggregate_type)) between 1 and 64),
  aggregate_id uuid not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'failed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint webhook_events_id_org_key unique (id, organization_id)
);

create unique index webhook_events_invoice_created_key
  on public.webhook_events (
    organization_id, event_type, aggregate_type, aggregate_id
  )
  where event_type = 'invoice.created';

create index webhook_events_org_status_idx
  on public.webhook_events (organization_id, status, created_at);

create table public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  event_id uuid not null,
  endpoint_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'delivering', 'delivered', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  last_attempt_at timestamptz,
  response_status integer,
  response_body text,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint webhook_deliveries_event_endpoint_key unique (event_id, endpoint_id),
  constraint webhook_deliveries_id_org_key unique (id, organization_id),
  constraint webhook_deliveries_event_fkey
    foreign key (event_id, organization_id)
    references public.webhook_events(id, organization_id) on delete cascade,
  constraint webhook_deliveries_endpoint_fkey
    foreign key (endpoint_id, organization_id)
    references public.webhook_endpoints(id, organization_id) on delete cascade
);

create index webhook_deliveries_org_status_idx
  on public.webhook_deliveries (organization_id, status, created_at);
create index webhook_deliveries_pending_idx
  on public.webhook_deliveries (status, created_at)
  where status in ('pending', 'delivering');

create trigger webhook_endpoints_set_updated_at
  before update on public.webhook_endpoints
  for each row execute function app_private.set_updated_at();

create trigger webhook_deliveries_set_updated_at
  before update on public.webhook_deliveries
  for each row execute function app_private.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------

alter table public.webhook_endpoints enable row level security;
alter table public.webhook_events enable row level security;
alter table public.webhook_deliveries enable row level security;

create policy webhook_endpoints_select_managers
  on public.webhook_endpoints
  for select
  to authenticated
  using (app_private.can_manage_org(organization_id));

create policy webhook_endpoints_tenant_guard
  on public.webhook_endpoints
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy webhook_events_select_managers
  on public.webhook_events
  for select
  to authenticated
  using (app_private.can_manage_org(organization_id));

create policy webhook_events_tenant_guard
  on public.webhook_events
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy webhook_deliveries_select_managers
  on public.webhook_deliveries
  for select
  to authenticated
  using (app_private.can_manage_org(organization_id));

create policy webhook_deliveries_tenant_guard
  on public.webhook_deliveries
  as restrictive
  for all
  to authenticated
  using (app_private.is_org_member(organization_id))
  with check (app_private.is_org_member(organization_id));

create policy webhook_endpoints_worker
  on public.webhook_endpoints
  for all
  to firmmanger_webhook_worker
  using (true)
  with check (true);

create policy webhook_events_worker
  on public.webhook_events
  for all
  to firmmanger_webhook_worker
  using (true)
  with check (true);

create policy webhook_deliveries_worker
  on public.webhook_deliveries
  for all
  to firmmanger_webhook_worker
  using (true)
  with check (true);

revoke all on table public.webhook_endpoints
  from public, anon, authenticated, service_role;
revoke all on table public.webhook_events
  from public, anon, authenticated, service_role;
revoke all on table public.webhook_deliveries
  from public, anon, authenticated, service_role;

-- Secret columns are deliberately excluded from safe endpoint metadata.
grant select (
  id,
  organization_id,
  firm_id,
  url,
  description,
  is_active,
  created_by,
  created_at,
  updated_at
) on table public.webhook_endpoints to authenticated;

grant select (
  id,
  organization_id,
  event_type,
  aggregate_type,
  aggregate_id,
  payload,
  status,
  created_at,
  completed_at
) on table public.webhook_events to authenticated;

grant select (
  id,
  organization_id,
  event_id,
  endpoint_id,
  status,
  attempts,
  last_attempt_at,
  response_status,
  response_body,
  last_error,
  delivered_at,
  created_at,
  updated_at
) on table public.webhook_deliveries to authenticated;

grant select on table public.webhook_endpoints
  to firmmanger_webhook_worker;
grant select on table public.webhook_events
  to firmmanger_webhook_worker;
grant select on table public.webhook_deliveries
  to firmmanger_webhook_worker;
grant insert on table public.webhook_deliveries
  to firmmanger_webhook_worker;
grant update on table public.webhook_events
  to firmmanger_webhook_worker;
grant update on table public.webhook_deliveries
  to firmmanger_webhook_worker;

-- ---------------------------------------------------------------------------
-- Endpoint management RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_webhook_endpoint(
  p_organization_id uuid,
  p_url text,
  p_description text,
  p_secret_ciphertext text,
  p_secret_iv text,
  p_secret_tag text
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

  if p_url is null
     or length(p_url) not between 8 and 2048
     or p_url !~ '^https?://' then
    raise exception 'invalid webhook URL' using errcode = '22023';
  end if;

  if p_secret_ciphertext is null
     or p_secret_iv is null
     or p_secret_tag is null then
    raise exception 'webhook secret is required' using errcode = '22023';
  end if;

  insert into public.webhook_endpoints (
    organization_id, firm_id, url, description,
    secret_ciphertext, secret_iv, secret_tag, created_by
  ) values (
    p_organization_id, v_firm, p_url,
    nullif(btrim(coalesce(p_description, '')), ''),
    p_secret_ciphertext, p_secret_iv, p_secret_tag, v_actor
  )
  returning id into v_id;

  return v_id;
end;
$$;

alter function public.create_webhook_endpoint(uuid, text, text, text, text, text)
  owner to postgres;
revoke all on function public.create_webhook_endpoint(uuid, text, text, text, text, text)
  from public, anon, service_role;
grant execute on function public.create_webhook_endpoint(uuid, text, text, text, text, text)
  to authenticated;

create or replace function public.set_webhook_endpoint_active(
  p_endpoint_id uuid,
  p_is_active boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.webhook_endpoints%rowtype;
begin
  select e.* into v_endpoint
  from public.webhook_endpoints e
  where e.id = p_endpoint_id
  for update;

  if not found
     or auth.uid() is null
     or not app_private.can_manage_org(v_endpoint.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.webhook_endpoints
  set is_active = p_is_active
  where id = p_endpoint_id;
end;
$$;

alter function public.set_webhook_endpoint_active(uuid, boolean)
  owner to postgres;
revoke all on function public.set_webhook_endpoint_active(uuid, boolean)
  from public, anon, service_role;
grant execute on function public.set_webhook_endpoint_active(uuid, boolean)
  to authenticated;

create or replace function public.enqueue_test_webhook(p_endpoint_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.webhook_endpoints%rowtype;
  v_event_id uuid;
  v_delivery_id uuid;
begin
  select e.* into v_endpoint
  from public.webhook_endpoints e
  where e.id = p_endpoint_id
    and e.is_active
  for update;

  if not found
     or auth.uid() is null
     or not app_private.can_manage_org(v_endpoint.organization_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  insert into public.webhook_events (
    organization_id, event_type, aggregate_type, aggregate_id, payload
  ) values (
    v_endpoint.organization_id,
    'webhook.test',
    'webhook_endpoint',
    v_endpoint.id,
    jsonb_build_object(
      'message', 'This is a test webhook from Firm Manager.',
      'endpointId', v_endpoint.id
    )
  )
  returning id into v_event_id;

  insert into public.webhook_deliveries (
    organization_id, event_id, endpoint_id, status
  ) values (
    v_endpoint.organization_id, v_event_id, v_endpoint.id, 'delivering'
  )
  returning id into v_delivery_id;

  return v_delivery_id;
end;
$$;

alter function public.enqueue_test_webhook(uuid) owner to postgres;
revoke all on function public.enqueue_test_webhook(uuid)
  from public, anon, service_role;
grant execute on function public.enqueue_test_webhook(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- invoice.created outbox trigger
-- ---------------------------------------------------------------------------

create or replace function app_private.enqueue_invoice_created_webhook()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id uuid;
begin
  if old.status <> 'draft'
     or new.status <> 'issued'
     or new.doc_type <> 'sales_invoice' then
    return null;
  end if;

  if not exists (
    select 1
    from public.webhook_endpoints e
    where e.organization_id = new.organization_id
      and e.is_active
  ) then
    return null;
  end if;

  insert into public.webhook_events (
    organization_id, event_type, aggregate_type, aggregate_id, payload
  ) values (
    new.organization_id,
    'invoice.created',
    'document',
    new.id,
    jsonb_build_object(
      'invoiceId', new.id,
      'number', new.number,
      'status', new.status,
      'partyId', new.party_id,
      'issueDate', new.issue_date,
      'dueDate', new.due_date,
      'subtotal', new.subtotal,
      'taxTotal', new.tax_total,
      'total', new.total,
      'amountPaid', new.amount_paid,
      'amountCredited', new.amount_credited
    )
  )
  on conflict do nothing
  returning id into v_event_id;

  if v_event_id is null then
    return null;
  end if;

  insert into public.webhook_deliveries (
    organization_id, event_id, endpoint_id, status
  )
  select new.organization_id, v_event_id, e.id, 'pending'
  from public.webhook_endpoints e
  where e.organization_id = new.organization_id
    and e.is_active;

  return null;
end;
$$;

alter function app_private.enqueue_invoice_created_webhook() owner to postgres;
revoke all on function app_private.enqueue_invoice_created_webhook() from public, anon;

create trigger documents_invoice_created_webhook
  after update of status on public.documents
  for each row execute function app_private.enqueue_invoice_created_webhook();

-- ---------------------------------------------------------------------------
-- Audit endpoint changes
-- ---------------------------------------------------------------------------

create trigger webhook_endpoints_audit
  after insert or update or delete on public.webhook_endpoints
  for each row execute function app_private.audit_api_access_change();