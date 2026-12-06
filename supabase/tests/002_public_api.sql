-- pgTAP tenant-isolation and API-key suite for Phase 6.
--
-- Run with: bash supabase/tests/run.sh supabase/tests/002_public_api.sql

begin;

create extension if not exists pgtap with schema extensions;
create schema if not exists tests;

set search_path = public, extensions, tests;

select no_plan();

grant usage on schema extensions to firmmanger_api_gateway;
grant usage on schema tests to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers and fixtures
-- ---------------------------------------------------------------------------

create or replace function tests.set_claims(p_sub uuid, p_email text, p_claims jsonb)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_sub::text, true);
  perform set_config('request.jwt.claims', p_claims::text, true);
end;
$$;

create or replace function tests.set_user(p_sub uuid, p_email text)
returns void
language plpgsql
as $$
begin
  perform tests.set_claims(
    p_sub,
    p_email,
    jsonb_build_object('sub', p_sub, 'email', p_email, 'role', 'authenticated')
  );
end;
$$;

create or replace function tests.set_api_user(p_sub uuid, p_email text, p_org uuid)
returns void
language plpgsql
as $$
begin
  perform tests.set_claims(
    p_sub,
    p_email,
    jsonb_build_object(
      'sub', p_sub,
      'email', p_email,
      'role', 'authenticated',
      'api_organization_id', p_org
    )
  );
end;
$$;

create or replace function tests.create_user(
  p_id uuid,
  p_email text
)
returns void
language plpgsql
as $$
begin
  insert into auth.users (
    id, email, email_confirmed_at, aud, role,
    raw_app_meta_data, raw_user_meta_data
  ) values (
    p_id, lower(p_email), now(), 'authenticated', 'authenticated',
    '{}'::jsonb, '{}'::jsonb
  )
  on conflict (id) do nothing;
end;
$$;

select tests.create_user('10000000-0000-0000-0000-000000000001', 'owner@phase6.test');
select tests.create_user('10000000-0000-0000-0000-000000000002', 'admin@phase6.test');
select tests.create_user('10000000-0000-0000-0000-000000000003', 'accountant@phase6.test');
select tests.create_user('10000000-0000-0000-0000-000000000004', 'user@phase6.test');
select tests.create_user('10000000-0000-0000-0000-000000000005', 'outsider@phase6.test');

insert into public.firms (id, name, created_by)
values (
  '20000000-0000-0000-0000-000000000001',
  'Phase 6 Test Firm',
  '10000000-0000-0000-0000-000000000001'
);

insert into public.organizations (id, firm_id, name, created_by)
values
  (
    '30000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001',
    'Phase 6 Org A',
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '30000000-0000-0000-0000-000000000002',
    '20000000-0000-0000-0000-000000000001',
    'Phase 6 Org B',
    '10000000-0000-0000-0000-000000000001'
  );

insert into public.memberships (user_id, organization_id, role, created_by)
values
  (
    '10000000-0000-0000-0000-000000000001',
    '30000000-0000-0000-0000-000000000001',
    'firm_owner',
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '10000000-0000-0000-0000-000000000002',
    '30000000-0000-0000-0000-000000000001',
    'org_admin',
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '10000000-0000-0000-0000-000000000003',
    '30000000-0000-0000-0000-000000000001',
    'firm_accountant',
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '10000000-0000-0000-0000-000000000004',
    '30000000-0000-0000-0000-000000000001',
    'org_user',
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '10000000-0000-0000-0000-000000000005',
    '30000000-0000-0000-0000-000000000002',
    'org_user',
    '10000000-0000-0000-0000-000000000001'
  );

insert into public.api_keys (
  id, organization_id, firm_id, name, key_prefix, key_hash, scopes, created_by
) values
  (
    '40000000-0000-0000-0000-000000000001',
    '30000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001',
    'Org A key',
    'fmk_aaaaaa',
    repeat('a', 64),
    array['invoices:read', 'invoices:write', 'reports:read'],
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '40000000-0000-0000-0000-000000000002',
    '30000000-0000-0000-0000-000000000002',
    '20000000-0000-0000-0000-000000000001',
    'Org B key',
    'fmk_bbbbbb',
    repeat('b', 64),
    array['invoices:read'],
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '40000000-0000-0000-0000-000000000003',
    '30000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001',
    'Revoked key',
    'fmk_cccccc',
    repeat('c', 64),
    array['invoices:read'],
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '40000000-0000-0000-0000-000000000004',
    '30000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001',
    'Expired key',
    'fmk_dddddd',
    repeat('d', 64),
    array['invoices:read'],
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '40000000-0000-0000-0000-000000000005',
    '30000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001',
    'Admin key',
    'fmk_eeeeee',
    repeat('e', 64),
    array['invoices:read', 'reports:read'],
    '10000000-0000-0000-0000-000000000002'
  );

update public.api_keys
set revoked_at = now()
where id = '40000000-0000-0000-0000-000000000003';

update public.api_keys
set created_at = now() - interval '2 days',
    expires_at = now() - interval '1 day'
where id = '40000000-0000-0000-0000-000000000004';

insert into public.webhook_endpoints (
  id, organization_id, firm_id, url, description,
  secret_ciphertext, secret_iv, secret_tag, created_by
) values
  (
    '50000000-0000-0000-0000-000000000001',
    '30000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001',
    'https://example.test/org-a',
    'Org A endpoint',
    'cipher-a',
    'iv-a',
    'tag-a',
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '50000000-0000-0000-0000-000000000002',
    '30000000-0000-0000-0000-000000000002',
    '20000000-0000-0000-0000-000000000001',
    'https://example.test/org-b',
    'Org B endpoint',
    'cipher-b',
    'iv-b',
    'tag-b',
    '10000000-0000-0000-0000-000000000001'
  );

insert into public.webhook_events (
  id, organization_id, event_type, aggregate_type, aggregate_id, payload
) values
  (
    '60000000-0000-0000-0000-000000000001',
    '30000000-0000-0000-0000-000000000001',
    'invoice.created',
    'document',
    '70000000-0000-0000-0000-000000000001',
    '{"invoiceId":"70000000-0000-0000-0000-000000000001"}'::jsonb
  ),
  (
    '60000000-0000-0000-0000-000000000002',
    '30000000-0000-0000-0000-000000000002',
    'invoice.created',
    'document',
    '70000000-0000-0000-0000-000000000002',
    '{"invoiceId":"70000000-0000-0000-0000-000000000002"}'::jsonb
  );

insert into public.webhook_deliveries (
  id, organization_id, event_id, endpoint_id, status
) values
  (
    '80000000-0000-0000-0000-000000000001',
    '30000000-0000-0000-0000-000000000001',
    '60000000-0000-0000-0000-000000000001',
    '50000000-0000-0000-0000-000000000001',
    'pending'
  ),
  (
    '80000000-0000-0000-0000-000000000002',
    '30000000-0000-0000-0000-000000000002',
    '60000000-0000-0000-0000-000000000002',
    '50000000-0000-0000-0000-000000000002',
    'pending'
  );

-- ---------------------------------------------------------------------------
-- Key resolution
-- ---------------------------------------------------------------------------

set local role firmmanger_api_gateway;
set local search_path = public, extensions, tests;

select is(
  (select organization_id::text from app_private.resolve_api_key(repeat('a', 64))),
  '30000000-0000-0000-0000-000000000001',
  'active key resolves to its organization'
);

select is(
  (select count(*)::integer from app_private.resolve_api_key(repeat('c', 64))),
  0,
  'revoked key does not resolve'
);

select is(
  (select count(*)::integer from app_private.resolve_api_key(repeat('d', 64))),
  0,
  'expired key does not resolve'
);

select is(
  (select email from app_private.resolve_api_key(repeat('e', 64))),
  'admin@phase6.test',
  'org-admin key resolves with the creator email'
);

reset role;

-- ---------------------------------------------------------------------------
-- API key visibility and column denial
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000002',
  'admin@phase6.test'
);
set local role authenticated;
set local search_path = public, extensions, tests;

select is(
  (select count(*)::integer from public.api_keys where id = '40000000-0000-0000-0000-000000000001'),
  1,
  'org admin can see a key in the same org'
);

select is(
  (select count(*)::integer from public.api_keys where id = '40000000-0000-0000-0000-000000000002'),
  0,
  'org admin cannot see a key in another org'
);

reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000003',
  'accountant@phase6.test'
);
set local role authenticated;
set local search_path = public, extensions, tests;

select is(
  (select count(*)::integer from public.api_keys where organization_id = '30000000-0000-0000-0000-000000000001'),
  0,
  'firm accountant cannot see API keys'
);

reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000004',
  'user@phase6.test'
);
set local role authenticated;
set local search_path = public, extensions, tests;

select is(
  (select count(*)::integer from public.api_keys where organization_id = '30000000-0000-0000-0000-000000000001'),
  0,
  'org user cannot see API keys'
);

reset role;

select ok(
  not has_column_privilege('authenticated', 'public.api_keys', 'key_hash', 'SELECT'),
  'authenticated cannot select API key hashes'
);
select ok(
  not has_column_privilege(
    'authenticated',
    'public.webhook_endpoints',
    'secret_ciphertext',
    'SELECT'
  ),
  'authenticated cannot select webhook secret ciphertext'
);
select ok(
  not has_column_privilege(
    'authenticated',
    'public.webhook_endpoints',
    'secret_iv',
    'SELECT'
  ),
  'authenticated cannot select webhook secret IV'
);

-- ---------------------------------------------------------------------------
-- Webhook tenant isolation
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000002',
  'admin@phase6.test'
);
set local role authenticated;
set local search_path = public, extensions, tests;

select is(
  (select count(*)::integer from public.webhook_endpoints where id = '50000000-0000-0000-0000-000000000001'),
  1,
  'org admin can see the org A endpoint'
);
select is(
  (select count(*)::integer from public.webhook_endpoints where id = '50000000-0000-0000-0000-000000000002'),
  0,
  'org admin cannot see the org B endpoint'
);
select is(
  (select count(*)::integer from public.webhook_events where organization_id = '30000000-0000-0000-0000-000000000001'),
  1,
  'org admin can see org A webhook events'
);
select is(
  (select count(*)::integer from public.webhook_events where organization_id = '30000000-0000-0000-0000-000000000002'),
  0,
  'org admin cannot see org B webhook events'
);
select is(
  (select count(*)::integer from public.webhook_deliveries where organization_id = '30000000-0000-0000-0000-000000000001'),
  1,
  'org admin can see org A deliveries'
);
select is(
  (select count(*)::integer from public.webhook_deliveries where organization_id = '30000000-0000-0000-0000-000000000002'),
  0,
  'org admin cannot see org B deliveries'
);

select throws_ok(
  $$ select * from public.api_idempotency_keys $$,
  '42501',
  null,
  'idempotency keys are not directly readable by clients'
);

reset role;

-- ---------------------------------------------------------------------------
-- API claim narrows the existing membership helpers
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000001',
  'owner@phase6.test'
);
set local role authenticated;
set local search_path = public, extensions, tests;

select ok(
  app_private.is_org_member('30000000-0000-0000-0000-000000000002'),
  'firm owner normally sees the second org'
);

select tests.set_api_user(
  '10000000-0000-0000-0000-000000000001',
  'owner@phase6.test',
  '30000000-0000-0000-0000-000000000001'
);

select ok(
  not app_private.is_org_member('30000000-0000-0000-0000-000000000002'),
  'API claim denies the second org even for a firm owner'
);
select ok(
  not app_private.has_org_role(
    '30000000-0000-0000-0000-000000000002',
    array['org_user']::text[]
  ),
  'API claim denies org role functions on the second org'
);
select ok(
  app_private.is_org_member('30000000-0000-0000-0000-000000000001'),
  'API claim still allows the bound org'
);

reset role;

select * from finish();
rollback;