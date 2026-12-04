-- pgTAP tenant-isolation suite for the Phase 1 identity/tenancy migration.
--
-- Run with: pnpm dlx supabase test db
--
-- Every negative assertion runs as the `authenticated` role (or `anon`), with
-- request.jwt.claims set, and every positive control runs as a role that is
-- legitimately authorized. This prevents an all-deny policy set from passing
-- by accident.

begin;

create extension if not exists pgtap with schema extensions;
create schema if not exists tests;
drop table if exists tests.invite_tokens cascade;

set search_path = public, extensions, tests;

select no_plan();

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

create table tests.invite_tokens (
  name text primary key,
  invitation_id uuid,
  token text
);
grant usage on schema tests to authenticated;
grant select, insert, update on tests.invite_tokens to authenticated;

create or replace function tests.set_claims(
  p_id uuid,
  p_email text,
  p_claims jsonb
)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, true);
  perform set_config('request.jwt.claims', p_claims::text, true);
end;
$$;

create or replace function tests.set_user(p_id uuid, p_email text)
returns void
language plpgsql
as $$
begin
  perform tests.set_claims(
    p_id,
    p_email,
    jsonb_build_object(
      'sub', p_id,
      'email', p_email,
      'role', 'authenticated'
    )
  );
end;
$$;

create or replace function tests.set_anon()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

create or replace function tests.create_user(
  p_id uuid,
  p_email text,
  p_confirmed boolean default true
)
returns void
language plpgsql
as $$
begin
  insert into auth.users (
    id,
    email,
    email_confirmed_at,
    aud,
    role,
    raw_app_meta_data,
    raw_user_meta_data
  ) values (
    p_id,
    lower(p_email),
    case when p_confirmed then now() else null end,
    'authenticated',
    'authenticated',
    '{}'::jsonb,
    '{}'::jsonb
  )
  on conflict (id) do update
    set email = excluded.email,
        email_confirmed_at = excluded.email_confirmed_at;
end;
$$;

select tests.create_user('10000000-0000-0000-0000-000000000001', 'owner1@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000002', 'acct1@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000003', 'admin_a@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000004', 'user_a@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000005', 'target_a@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000006', 'admin_temp@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000007', 'user_c@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000008', 'user_remove@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000009', 'leaver@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000011', 'owner2@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000012', 'admin_b@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000013', 'user_b@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000021', 'multi_firm@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000031', 'outsider@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000041', 'invitee1@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000042', 'invitee2@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000043', 'invitee3@test.local');
select tests.create_user('10000000-0000-0000-0000-000000000044', 'invitee_unconfirmed@test.local', false);
select tests.create_user('10000000-0000-0000-0000-000000000051', 'new_user@test.local');

insert into public.firms (id, name, created_by) values
  ('11111111-1111-1111-1111-111111111111', 'Firm One',
    '10000000-0000-0000-0000-000000000001'),
  ('22222222-2222-2222-2222-222222222222', 'Firm Two',
    '10000000-0000-0000-0000-000000000011');

insert into public.organizations (
  id, firm_id, name, currency, fiscal_year_start, created_by
) values
  ('aaaaaaaa-0000-0000-0000-000000000001',
    '11111111-1111-1111-1111-111111111111', 'Org A', 'USD', 1,
    '10000000-0000-0000-0000-000000000001'),
  ('cccccccc-0000-0000-0000-000000000003',
    '11111111-1111-1111-1111-111111111111', 'Org C', 'USD', 1,
    '10000000-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000002',
    '22222222-2222-2222-2222-222222222222', 'Org B', 'USD', 1,
    '10000000-0000-0000-0000-000000000011');

insert into public.memberships (
  id, user_id, organization_id, role, created_by
) values
  ('50000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001',
    'aaaaaaaa-0000-0000-0000-000000000001', 'firm_owner',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000002',
    'aaaaaaaa-0000-0000-0000-000000000001', 'firm_accountant',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000003',
    '10000000-0000-0000-0000-000000000003',
    'aaaaaaaa-0000-0000-0000-000000000001', 'org_admin',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000004',
    '10000000-0000-0000-0000-000000000004',
    'aaaaaaaa-0000-0000-0000-000000000001', 'org_user',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000005',
    '10000000-0000-0000-0000-000000000005',
    'aaaaaaaa-0000-0000-0000-000000000001', 'org_user',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000006',
    '10000000-0000-0000-0000-000000000006',
    'aaaaaaaa-0000-0000-0000-000000000001', 'org_admin',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000007',
    '10000000-0000-0000-0000-000000000007',
    'cccccccc-0000-0000-0000-000000000003', 'org_user',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000008',
    '10000000-0000-0000-0000-000000000008',
    'aaaaaaaa-0000-0000-0000-000000000001', 'org_user',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000009',
    '10000000-0000-0000-0000-000000000009',
    'aaaaaaaa-0000-0000-0000-000000000001', 'org_user',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000011',
    '10000000-0000-0000-0000-000000000011',
    'bbbbbbbb-0000-0000-0000-000000000002', 'firm_owner',
    '10000000-0000-0000-0000-000000000011'),
  ('50000000-0000-0000-0000-000000000012',
    '10000000-0000-0000-0000-000000000012',
    'bbbbbbbb-0000-0000-0000-000000000002', 'org_admin',
    '10000000-0000-0000-0000-000000000011'),
  ('50000000-0000-0000-0000-000000000013',
    '10000000-0000-0000-0000-000000000013',
    'bbbbbbbb-0000-0000-0000-000000000002', 'org_user',
    '10000000-0000-0000-0000-000000000011'),
  ('50000000-0000-0000-0000-000000000021',
    '10000000-0000-0000-0000-000000000021',
    'aaaaaaaa-0000-0000-0000-000000000001', 'org_user',
    '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000022',
    '10000000-0000-0000-0000-000000000021',
    'bbbbbbbb-0000-0000-0000-000000000002', 'org_user',
    '10000000-0000-0000-0000-000000000011');

insert into public.invitations (
  id, firm_id, organization_id, email, role, token_hash,
  invited_by, expires_at, accepted_at, accepted_by, revoked_at, created_at
) values
  ('40000000-0000-0000-0000-000000000001',
    '11111111-1111-1111-1111-111111111111',
    'aaaaaaaa-0000-0000-0000-000000000001',
    'seed_invite@test.local', 'org_user',
    encode(extensions.digest('token-a', 'sha256'), 'hex'),
    '10000000-0000-0000-0000-000000000001',
    now() + interval '7 days', null, null, null, now()),
  ('40000000-0000-0000-0000-000000000002',
    '22222222-2222-2222-2222-222222222222',
    'bbbbbbbb-0000-0000-0000-000000000002',
    'seed_b@test.local', 'org_user',
    encode(extensions.digest('token-b', 'sha256'), 'hex'),
    '10000000-0000-0000-0000-000000000011',
    now() + interval '7 days', null, null, null, now()),
  ('40000000-0000-0000-0000-000000000003',
    '11111111-1111-1111-1111-111111111111',
    'cccccccc-0000-0000-0000-000000000003',
    'seed_c@test.local', 'org_user',
    encode(extensions.digest('token-c', 'sha256'), 'hex'),
    '10000000-0000-0000-0000-000000000001',
    now() + interval '7 days', null, null, null, now()),
  ('40000000-0000-0000-0000-000000000004',
    '11111111-1111-1111-1111-111111111111',
    'aaaaaaaa-0000-0000-0000-000000000001',
    'expired@test.local', 'org_user',
    encode(extensions.digest('token-expired', 'sha256'), 'hex'),
    '10000000-0000-0000-0000-000000000001',
    now() - interval '1 day', null, null, null, now() - interval '2 days'),
  ('40000000-0000-0000-0000-000000000005',
    '11111111-1111-1111-1111-111111111111',
    'aaaaaaaa-0000-0000-0000-000000000001',
    'revoked@test.local', 'org_user',
    encode(extensions.digest('token-revoked', 'sha256'), 'hex'),
    '10000000-0000-0000-0000-000000000001',
    now() + interval '7 days', null, null, now(), now()),
  ('40000000-0000-0000-0000-000000000006',
    '11111111-1111-1111-1111-111111111111',
    'aaaaaaaa-0000-0000-0000-000000000001',
    'accepted@test.local', 'org_user',
    encode(extensions.digest('token-accepted', 'sha256'), 'hex'),
    '10000000-0000-0000-0000-000000000001',
    now() + interval '7 days', now(), '10000000-0000-0000-0000-000000000001',
    null, now());

select ok(
  (select count(*) from public.firms where id in (
    '11111111-1111-1111-1111-111111111111',
    '22222222-2222-2222-2222-222222222222'
  )) = 2,
  'two firms seeded'
);
select ok(
  (select count(*) from public.organizations where id in (
    'aaaaaaaa-0000-0000-0000-000000000001',
    'bbbbbbbb-0000-0000-0000-000000000002',
    'cccccccc-0000-0000-0000-000000000003'
  )) = 3,
  'three orgs seeded'
);
select ok((select count(*) from public.memberships) >= 14, 'memberships seeded');
select ok((select count(*) from public.audit_log) > 0, 'audit trigger produced rows');

-- ---------------------------------------------------------------------------
-- Helper/RPC hardening
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_private', 'public')
      and p.proname in (
        'is_firm_member', 'is_org_member', 'has_org_role', 'has_firm_role',
        'has_firm_role_for_org', 'is_firm_owner_of_org',
        'create_firm_with_org', 'create_organization', 'archive_organization',
        'create_invitation', 'get_invitation', 'accept_invitation',
        'revoke_invitation', 'change_member_role', 'remove_member',
        'leave_organization'
      )
      and (
        not p.prosecdef
        or pg_get_userbyid(p.proowner)::text <> 'postgres'
        or not exists (
          select 1
          from unnest(coalesce(p.proconfig, array[]::text[])) c
          where c like 'search_path=%'
        )
      )
  ),
  0::bigint,
  'security definer helpers/RPCs are postgres-owned with explicit search_path'
);

select is(
  (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_private', 'public')
      and p.proname in (
        'is_firm_member', 'is_org_member', 'has_org_role', 'has_firm_role',
        'has_firm_role_for_org', 'is_firm_owner_of_org',
        'create_firm_with_org', 'create_organization', 'archive_organization',
        'create_invitation', 'get_invitation', 'accept_invitation',
        'revoke_invitation', 'change_member_role', 'remove_member',
        'leave_organization'
      )
      and has_function_privilege('anon', p.oid, 'EXECUTE')
  ),
  0::bigint,
  'anon cannot execute helpers or RPCs'
);

select is(
  (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_private', 'public')
      and p.proname in (
        'is_firm_member', 'is_org_member', 'has_org_role', 'has_firm_role',
        'has_firm_role_for_org', 'is_firm_owner_of_org',
        'create_firm_with_org', 'create_organization', 'archive_organization',
        'create_invitation', 'get_invitation', 'accept_invitation',
        'revoke_invitation', 'change_member_role', 'remove_member',
        'leave_organization'
      )
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ),
  0::bigint,
  'authenticated can execute helpers and RPCs'
);

select is(
  (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private')
      and p.prorettype = 'public.invitations'::regtype
  ),
  0::bigint,
  'no function returns the invitations row type'
);

select ok(
  not has_column_privilege(
    'authenticated', 'public.invitations', 'token_hash', 'SELECT'
  ),
  'authenticated has no SELECT on invitations.token_hash'
);

select ok(
  pg_get_function_result('public.get_invitation(text)'::regprocedure)
    not like '%token_hash%',
  'get_invitation return type omits token_hash'
);

select ok(
  not has_table_privilege('authenticated', 'public.firms', 'TRUNCATE'),
  'authenticated cannot truncate firms'
);
select ok(
  not has_table_privilege('authenticated', 'public.organizations', 'REFERENCES'),
  'authenticated cannot create references on organizations'
);
select ok(
  not has_table_privilege('authenticated', 'public.memberships', 'TRIGGER'),
  'authenticated cannot create triggers on memberships'
);
select ok(
  not has_sequence_privilege(
    'authenticated', 'public.audit_log_id_seq', 'USAGE'
  ),
  'authenticated cannot use the audit sequence'
);
select ok(
  not has_schema_privilege('authenticated', 'public', 'CREATE'),
  'authenticated cannot create objects in public'
);
select ok(
  has_schema_privilege('authenticated', 'app_private', 'USAGE'),
  'authenticated can resolve private RLS helpers'
);
select ok(
  not has_schema_privilege('authenticated', 'app_private', 'CREATE'),
  'authenticated cannot create objects in app_private'
);

-- ---------------------------------------------------------------------------
-- Anonymous
-- ---------------------------------------------------------------------------

select tests.set_anon();
set local role anon;

select is(current_user::text, 'anon', 'running as anon');
select throws_ok(
  $$ select id from public.firms limit 1 $$,
  '42501', null, 'anon cannot select firms'
);
select throws_ok(
  $$ select id from public.organizations limit 1 $$,
  '42501', null, 'anon cannot select organizations'
);
select throws_ok(
  $$ select id from public.memberships limit 1 $$,
  '42501', null, 'anon cannot select memberships'
);
select throws_ok(
  $$ select id from public.invitations limit 1 $$,
  '42501', null, 'anon cannot select invitations'
);
select throws_ok(
  $$ select id from public.audit_log limit 1 $$,
  '42501', null, 'anon cannot select audit_log'
);
select throws_ok(
  $$ select public.create_firm_with_org('x', 'y') $$,
  '42501', null, 'anon cannot execute RPCs'
);
select throws_ok(
  $$ select app_private.is_firm_member('11111111-1111-1111-1111-111111111111') $$,
  '42501', null, 'anon cannot execute private helpers'
);
reset role;

-- ---------------------------------------------------------------------------
-- firms
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select is(current_user::text, 'authenticated', 'running as authenticated');
select is(
  (select count(*) from public.firms
    where id = '11111111-1111-1111-1111-111111111111'),
  1::bigint, 'owner1 sees F1'
);
select is(
  (select count(*) from public.firms
    where id = '22222222-2222-2222-2222-222222222222'),
  0::bigint, 'owner1 cannot select F2'
);
select results_eq(
  $$ update public.firms set name = 'hacked'
     where id = '22222222-2222-2222-2222-222222222222'
     returning id $$,
  $$ select null::uuid where false $$,
  'owner1 cannot update F2'
);
select throws_ok(
  $$ insert into public.firms (name) values ('direct') $$,
  '42501', null, 'direct firm INSERT is denied'
);
select throws_ok(
  $$ delete from public.firms
     where id = '22222222-2222-2222-2222-222222222222' $$,
  '42501', null, 'direct firm DELETE is denied'
);
select results_eq(
  $$ update public.firms set name = 'Firm One Updated'
     where id = '11111111-1111-1111-1111-111111111111'
     returning id $$,
  $$ select '11111111-1111-1111-1111-111111111111'::uuid $$,
  'owner1 can update F1'
);
select results_eq(
  $$ update public.firms set name = 'Firm One'
     where id = '11111111-1111-1111-1111-111111111111'
     returning id $$,
  $$ select '11111111-1111-1111-1111-111111111111'::uuid $$,
  'owner1 can restore F1'
);
reset role;

select is(
  (select name from public.firms
    where id = '22222222-2222-2222-2222-222222222222'),
  'Firm Two'::text,
  'F2 was not changed by a cross-tenant attempt'
);

select tests.set_user(
  '10000000-0000-0000-0000-000000000003', 'admin_a@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.firms
    where id = '11111111-1111-1111-1111-111111111111'),
  1::bigint, 'org admin sees the firm it belongs to'
);
select is(
  (select count(*) from public.firms
    where id = '22222222-2222-2222-2222-222222222222'),
  0::bigint, 'org admin cannot select F2'
);
select results_eq(
  $$ update public.firms set name = 'admin hack'
     where id = '11111111-1111-1111-1111-111111111111'
     returning id $$,
  $$ select null::uuid where false $$,
  'org admin cannot update the firm'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000002', 'acct1@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.firms
    where id = '11111111-1111-1111-1111-111111111111'),
  1::bigint, 'firm accountant sees its firm'
);
select results_eq(
  $$ update public.firms set name = 'acct hack'
     where id = '11111111-1111-1111-1111-111111111111'
     returning id $$,
  $$ select null::uuid where false $$,
  'firm accountant cannot update the firm'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000004', 'user_a@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.firms
    where id = '11111111-1111-1111-1111-111111111111'),
  1::bigint, 'org user sees its firm'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000031', 'outsider@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.firms),
  0::bigint, 'outsider sees no firms'
);
reset role;

-- ---------------------------------------------------------------------------
-- organizations
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.organizations
    where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  1::bigint, 'owner1 sees org A'
);
select is(
  (select count(*) from public.organizations
    where id = 'cccccccc-0000-0000-0000-000000000003'),
  1::bigint, 'owner1 sees sibling org C'
);
select is(
  (select count(*) from public.organizations
    where id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  0::bigint, 'owner1 cannot select org B'
);
select results_eq(
  $$ update public.organizations set name = 'hacked B'
     where id = 'bbbbbbbb-0000-0000-0000-000000000002'
     returning id $$,
  $$ select null::uuid where false $$,
  'owner1 cannot update org B'
);
select throws_ok(
  $$ insert into public.organizations (firm_id, name)
     values ('22222222-2222-2222-2222-222222222222', 'direct') $$,
  '42501', null, 'direct organization INSERT is denied'
);
select throws_ok(
  $$ delete from public.organizations
     where id = 'bbbbbbbb-0000-0000-0000-000000000002' $$,
  '42501', null, 'direct organization DELETE is denied'
);
select throws_ok(
  $$ select public.create_organization(
       '22222222-2222-2222-2222-222222222222', 'cross-firm org'
     ) $$,
  '42501', null, 'owner1 cannot create an org in another firm'
);
select ok(
  public.create_organization(
    '11111111-1111-1111-1111-111111111111', 'New Org F1'
  ) is not null,
  'owner1 can create an org in its own firm'
);
select is(
  (select count(*) from public.organizations
    where name = 'New Org F1'),
  1::bigint, 'owner1 can select the org it created'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000003', 'admin_a@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.organizations
    where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  1::bigint, 'org admin sees A'
);
select is(
  (select count(*) from public.organizations
    where id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'org admin cannot see sibling C'
);
select is(
  (select count(*) from public.organizations
    where id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  0::bigint, 'org admin cannot see B'
);
select results_eq(
  $$ update public.organizations set name = 'Org A Updated'
     where id = 'aaaaaaaa-0000-0000-0000-000000000001'
     returning id $$,
  $$ select 'aaaaaaaa-0000-0000-0000-000000000001'::uuid $$,
  'org admin can update its org profile'
);
select results_eq(
  $$ update public.organizations set name = 'Org A'
     where id = 'aaaaaaaa-0000-0000-0000-000000000001'
     returning id $$,
  $$ select 'aaaaaaaa-0000-0000-0000-000000000001'::uuid $$,
  'org admin can restore its org name'
);
select results_eq(
  $$ update public.organizations set name = 'hacked C'
     where id = 'cccccccc-0000-0000-0000-000000000003'
     returning id $$,
  $$ select null::uuid where false $$,
  'org admin cannot update sibling C'
);
select results_eq(
  $$ update public.organizations set name = 'hacked B'
     where id = 'bbbbbbbb-0000-0000-0000-000000000002'
     returning id $$,
  $$ select null::uuid where false $$,
  'org admin cannot update B'
);
select throws_ok(
  $$ update public.organizations set status = 'archived'
     where id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501', null, 'org admin cannot change status directly'
);
select throws_ok(
  $$ update public.organizations
     set firm_id = '22222222-2222-2222-2222-222222222222'
     where id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501', null, 'org admin cannot change firm_id directly'
);
select throws_ok(
  $$ select public.create_organization(
       '11111111-1111-1111-1111-111111111111', 'admin org'
     ) $$,
  '42501', null, 'org admin cannot create orgs'
);
select throws_ok(
  $$ select public.archive_organization(
       'aaaaaaaa-0000-0000-0000-000000000001'
     ) $$,
  '42501', null, 'org admin cannot archive orgs'
);
reset role;

select throws_ok(
  $$ update public.organizations
     set firm_id = '22222222-2222-2222-2222-222222222222'
     where id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  'P0001', null, 'firm_id immutability trigger blocks tenant reassignment'
);
select throws_ok(
  $$ update public.firms set id = gen_random_uuid()
     where id = '11111111-1111-1111-1111-111111111111' $$,
  'P0001', null, 'firms.id is immutable'
);
select throws_ok(
  $$ update public.organizations set id = gen_random_uuid()
     where id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  'P0001', null, 'organizations.id is immutable'
);
select throws_ok(
  $$ update public.memberships
     set user_id = '10000000-0000-0000-0000-000000000031'
     where id = '50000000-0000-0000-0000-000000000004' $$,
  'P0001', null, 'membership user_id is immutable'
);
select throws_ok(
  $$ update public.invitations set email = 'hacked@test.local'
     where id = '40000000-0000-0000-0000-000000000001' $$,
  'P0001', null, 'invitation email is immutable'
);

select tests.set_user(
  '10000000-0000-0000-0000-000000000002', 'acct1@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.organizations
    where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  1::bigint, 'firm accountant sees assigned A'
);
select is(
  (select count(*) from public.organizations
    where id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'firm accountant cannot see C'
);
select results_eq(
  $$ update public.organizations set name = 'acct hack'
     where id = 'aaaaaaaa-0000-0000-0000-000000000001'
     returning id $$,
  $$ select null::uuid where false $$,
  'firm accountant cannot update A'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000021', 'multi_firm@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.organizations
    where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  1::bigint, 'multi-firm user sees A'
);
select is(
  (select count(*) from public.organizations
    where id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  1::bigint, 'multi-firm user sees B'
);
select is(
  (select count(*) from public.organizations
    where id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'multi-firm user cannot see C'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000031', 'outsider@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.organizations),
  0::bigint, 'outsider sees no organizations'
);
reset role;

-- ---------------------------------------------------------------------------
-- memberships
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000003', 'admin_a@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from public.memberships
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001') > 0,
  'org admin sees its org roster'
);
select is(
  (select count(*) from public.memberships
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'org admin cannot see C roster'
);
select is(
  (select count(*) from public.memberships
    where organization_id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  0::bigint, 'org admin cannot see B roster'
);
select is(
  (select count(*) from public.memberships
    where user_id = '10000000-0000-0000-0000-000000000004'),
  1::bigint, 'org user sees only its own membership'
);
select throws_ok(
  $$ insert into public.memberships (user_id, organization_id, role)
     values ('10000000-0000-0000-0000-000000000003',
             'bbbbbbbb-0000-0000-0000-000000000002', 'org_user') $$,
  '42501', null, 'direct cross-org membership INSERT is denied'
);
select throws_ok(
  $$ update public.memberships set role = 'firm_owner'
     where id = '50000000-0000-0000-0000-000000000003' $$,
  '42501', null, 'direct self-promotion is denied'
);
select throws_ok(
  $$ delete from public.memberships
     where id = '50000000-0000-0000-0000-000000000012' $$,
  '42501', null, 'direct cross-org membership DELETE is denied'
);
select throws_ok(
  $$ select public.change_member_role(
       '50000000-0000-0000-0000-000000000005', 'org_admin'
     ) $$,
  '42501', null, 'org admin cannot change member roles'
);
select throws_ok(
  $$ select public.remove_member(
       '50000000-0000-0000-0000-000000000006'
     ) $$,
  '42501', null, 'org admin cannot remove another org admin'
);
select lives_ok(
  $$ select public.remove_member(
       '50000000-0000-0000-0000-000000000008'
     ) $$,
  'org admin can remove an org_user'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from public.memberships
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001') > 0,
  'firm owner sees A roster'
);
select is(
  (select count(*) from public.memberships
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'),
  1::bigint, 'firm owner sees sibling C roster'
);
select is(
  (select count(*) from public.memberships
    where organization_id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  0::bigint, 'firm owner cannot see B roster'
);
select throws_ok(
  $$ select public.change_member_role(
       '50000000-0000-0000-0000-000000000012', 'org_user'
     ) $$,
  '42501', null, 'firm owner cannot change B membership'
);
select throws_ok(
  $$ select public.remove_member(
       '50000000-0000-0000-0000-000000000012'
     ) $$,
  '42501', null, 'firm owner cannot remove B membership'
);
select lives_ok(
  $$ select public.change_member_role(
       '50000000-0000-0000-0000-000000000005', 'org_admin'
     ) $$,
  'firm owner can promote a member in its firm'
);
select is(
  (select role from public.memberships
    where id = '50000000-0000-0000-0000-000000000005'),
  'org_admin'::text, 'promotion is visible'
);
select lives_ok(
  $$ select public.remove_member(
       '50000000-0000-0000-0000-000000000005'
     ) $$,
  'firm owner can remove a member in its firm'
);
select is(
  (select count(*) from public.memberships
    where id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'removed member row is gone'
);
select throws_ok(
  $$ select public.change_member_role(
       '50000000-0000-0000-0000-000000000001', 'org_admin'
     ) $$,
  '42501', null, 'last firm owner cannot be demoted'
);
select throws_ok(
  $$ select public.remove_member(
       '50000000-0000-0000-0000-000000000001'
     ) $$,
  '42501', null, 'last firm owner cannot be removed'
);
select throws_ok(
  $$ select public.leave_organization(
       'aaaaaaaa-0000-0000-0000-000000000001'
     ) $$,
  '42501', null, 'last firm owner cannot leave'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000005', 'target_a@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.organizations
    where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  0::bigint, 'removed member loses access immediately'
);
select is(
  (select count(*) from public.memberships
    where user_id = '10000000-0000-0000-0000-000000000005'),
  0::bigint, 'removed member has no membership row'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000002', 'acct1@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from public.memberships
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001') > 0,
  'firm accountant sees assigned roster'
);
select is(
  (select count(*) from public.memberships
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'firm accountant cannot see C roster'
);
select throws_ok(
  $$ select public.change_member_role(
       '50000000-0000-0000-0000-000000000004', 'org_admin'
     ) $$,
  '42501', null, 'firm accountant cannot change roles'
);
select throws_ok(
  $$ select public.remove_member(
       '50000000-0000-0000-0000-000000000004'
     ) $$,
  '42501', null, 'firm accountant cannot remove members'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000004', 'user_a@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.memberships
    where user_id = '10000000-0000-0000-0000-000000000004'),
  1::bigint, 'org user sees its own membership'
);
select is(
  (select count(*) from public.memberships
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  1::bigint, 'org user cannot enumerate the A roster'
);
select throws_ok(
  $$ update public.memberships set role = 'org_admin'
     where id = '50000000-0000-0000-0000-000000000004' $$,
  '42501', null, 'org user cannot self-promote directly'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000021', 'multi_firm@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.memberships
    where user_id = '10000000-0000-0000-0000-000000000021'),
  2::bigint, 'multi-firm user sees both own memberships'
);
select is(
  (select count(*) from public.memberships
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'multi-firm user cannot see C roster'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000009', 'leaver@test.local'
);
set local role authenticated;
select lives_ok(
  $$ select public.leave_organization(
       'aaaaaaaa-0000-0000-0000-000000000001'
     ) $$,
  'ordinary member can leave'
);
reset role;
select is(
  (select count(*) from public.memberships
    where user_id = '10000000-0000-0000-0000-000000000009'),
  0::bigint, 'leaver membership is gone'
);

-- ---------------------------------------------------------------------------
-- invitations
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000003', 'admin_a@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001'
  ) s) > 0,
  'org admin sees A invitations'
);
select is(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'
  ) s),
  0::bigint, 'org admin cannot see C invitations'
);
select is(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'bbbbbbbb-0000-0000-0000-000000000002'
  ) s),
  0::bigint, 'org admin cannot see B invitations'
);
select throws_ok(
  $$ select token_hash from public.invitations
     where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001'
     limit 1 $$,
  '42501', null, 'token_hash is not selectable'
);
select throws_ok(
  $$ select * from public.invitations
     where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001'
     limit 1 $$,
  '42501', null, 'SELECT * on invitations is denied'
);
select throws_ok(
  $$ insert into public.invitations (
       firm_id, organization_id, email, role, token_hash
     ) values (
       '22222222-2222-2222-2222-222222222222',
       'bbbbbbbb-0000-0000-0000-000000000002',
       'cross@test.local', 'org_user', repeat('a', 64)
     ) $$,
  '42501', null, 'direct cross-org invitation INSERT is denied'
);
select throws_ok(
  $$ update public.invitations set role = 'org_admin'
     where id = '40000000-0000-0000-0000-000000000002' $$,
  '42501', null, 'direct cross-org invitation UPDATE is denied'
);
select throws_ok(
  $$ delete from public.invitations
     where id = '40000000-0000-0000-0000-000000000002' $$,
  '42501', null, 'direct cross-org invitation DELETE is denied'
);
select throws_ok(
  $$ select public.create_invitation(
       'bbbbbbbb-0000-0000-0000-000000000002',
       'cross@test.local', 'org_user'
     ) $$,
  '42501', null, 'org admin cannot invite into B'
);
select throws_ok(
  $$ select public.create_invitation(
       'aaaaaaaa-0000-0000-0000-000000000001',
       'invitee1@test.local', 'org_admin'
     ) $$,
  '42501', null, 'org admin cannot invite an org_admin'
);
select lives_ok(
  $$ insert into tests.invite_tokens (name, invitation_id, token)
     select 'invite_a', invitation_id, token
     from public.create_invitation(
       'aaaaaaaa-0000-0000-0000-000000000001',
       'invitee1@test.local', 'org_user'
     ) $$,
  'org admin can invite an org_user'
);
select throws_ok(
  $$ select public.create_invitation(
       'aaaaaaaa-0000-0000-0000-000000000001',
       'invitee1@test.local', 'org_user'
     ) $$,
  '23505', null, 'duplicate active invitation is rejected'
);
select throws_ok(
  $$ select public.create_invitation(
       'aaaaaaaa-0000-0000-0000-000000000001',
       'user_a@test.local', 'org_user'
     ) $$,
  '23505', null, 'inviting an existing member is rejected'
);
select lives_ok(
  $$ insert into tests.invite_tokens (name, invitation_id, token)
     select 'invite_revoke', invitation_id, token
     from public.create_invitation(
       'aaaaaaaa-0000-0000-0000-000000000001',
       'revoke_me@test.local', 'org_user'
     ) $$,
  'org admin can create an invitation to revoke'
);
select lives_ok(
  $$ select public.revoke_invitation(
       (select invitation_id from tests.invite_tokens
        where name = 'invite_revoke')
     ) $$,
  'org admin can revoke an org_user invitation'
);
select throws_ok(
  $$ select public.revoke_invitation(
       '40000000-0000-0000-0000-000000000002'
     ) $$,
  '42501', null, 'org admin cannot revoke a B invitation'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'
  ) s) > 0,
  'firm owner sees C invitations'
);
select is(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'bbbbbbbb-0000-0000-0000-000000000002'
  ) s),
  0::bigint, 'firm owner cannot see B invitations'
);
select throws_ok(
  $$ select public.create_invitation(
       'bbbbbbbb-0000-0000-0000-000000000002',
       'cross@test.local', 'org_user'
     ) $$,
  '42501', null, 'firm owner cannot invite into another firm'
);
select throws_ok(
  $$ select public.accept_invitation('token-b') $$,
  '42501', null, 'wrong email cannot accept B invitation'
);
select lives_ok(
  $$ insert into tests.invite_tokens (name, invitation_id, token)
     select 'invite_c', invitation_id, token
     from public.create_invitation(
       'cccccccc-0000-0000-0000-000000000003',
       'invitee2@test.local', 'firm_accountant'
     ) $$,
  'firm owner can invite a firm_accountant to a sibling org'
);
select throws_ok(
  $$ select public.revoke_invitation(
       '40000000-0000-0000-0000-000000000002'
     ) $$,
  '42501', null, 'firm owner cannot revoke a B invitation'
);
select throws_ok(
  $$ select public.revoke_invitation(
       '40000000-0000-0000-0000-000000000006'
     ) $$,
  '22023', null, 'accepted invitations cannot be revoked'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000002', 'acct1@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001'
  ) s) > 0,
  'firm accountant sees assigned invites'
);
select is(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'
  ) s),
  0::bigint, 'firm accountant cannot see C invites'
);
select is(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'bbbbbbbb-0000-0000-0000-000000000002'
  ) s),
  0::bigint, 'firm accountant cannot see B invites'
);
select throws_ok(
  $$ select public.create_invitation(
       'aaaaaaaa-0000-0000-0000-000000000001',
       'acct_invite@test.local', 'org_user'
     ) $$,
  '42501', null, 'firm accountant cannot create invitations'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000004', 'user_a@test.local'
);
set local role authenticated;
select is(
  (select count(*) from (
    select id from public.invitations
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001'
  ) s),
  0::bigint, 'org user cannot list invitations'
);
select throws_ok(
  $$ select * from public.get_invitation('token-b') $$,
  '42501', null, 'wrong email cannot read a B invitation'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000041', 'invitee1@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.get_invitation(
    (select token from tests.invite_tokens where name = 'invite_a')
  )),
  1::bigint, 'invitee can read safe invitation details'
);
select is(
  public.accept_invitation(
    (select token from tests.invite_tokens where name = 'invite_a')
  ),
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid,
  'invitee1 accepts A'
);
select throws_ok(
  $$ select public.accept_invitation(
       (select token from tests.invite_tokens where name = 'invite_a')
     ) $$,
  '22023', null, 'accepted invitation cannot be replayed'
);
select throws_ok(
  $$ select public.accept_invitation('token-b') $$,
  '42501', null, 'invitee1 cannot accept B invitation'
);
select is(
  (select count(*) from public.organizations
    where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  1::bigint, 'invitee1 can see A after acceptance'
);
select is(
  (select count(*) from public.memberships
    where user_id = '10000000-0000-0000-0000-000000000041'
      and organization_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  1::bigint, 'invitee1 membership was created'
);
select is(
  (select count(*) from public.organizations
    where id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  0::bigint, 'invitee1 cannot see B after accepting A'
);
select is(
  (select count(*) from public.organizations
    where id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'invitee1 cannot see sibling C after accepting A'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select throws_ok(
  $$ select public.accept_invitation('token-expired') $$,
  '22023', null, 'expired invitation is rejected'
);
select throws_ok(
  $$ select public.accept_invitation('token-revoked') $$,
  '22023', null, 'revoked invitation is rejected'
);
select throws_ok(
  $$ select public.accept_invitation('token-accepted') $$,
  '22023', null, 'accepted invitation is rejected'
);
select throws_ok(
  $$ select public.accept_invitation('invalid-token') $$,
  '42501', null, 'invalid token is rejected'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000003', 'admin_a@test.local'
);
set local role authenticated;
select lives_ok(
  $$ insert into tests.invite_tokens (name, invitation_id, token)
     select 'invite_unconfirmed', invitation_id, token
     from public.create_invitation(
       'aaaaaaaa-0000-0000-0000-000000000001',
       'invitee_unconfirmed@test.local', 'org_user'
     ) $$,
  'org admin can invite an unconfirmed user'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000044', 'invitee_unconfirmed@test.local'
);
set local role authenticated;
select throws_ok(
  $$ select public.accept_invitation(
       (select token from tests.invite_tokens where name = 'invite_unconfirmed')
     ) $$,
  '42501', null, 'unconfirmed email cannot accept'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000006', 'admin_temp@test.local'
);
set local role authenticated;
select lives_ok(
  $$ insert into tests.invite_tokens (name, invitation_id, token)
     select 'invite_stale', invitation_id, token
     from public.create_invitation(
       'aaaaaaaa-0000-0000-0000-000000000001',
       'invitee3@test.local', 'org_user'
     ) $$,
  'org admin can create an invite before being demoted'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select lives_ok(
  $$ select public.change_member_role(
       '50000000-0000-0000-0000-000000000006', 'org_user'
     ) $$,
  'firm owner demotes the inviter'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000043', 'invitee3@test.local'
);
set local role authenticated;
select throws_ok(
  $$ select public.accept_invitation(
       (select token from tests.invite_tokens where name = 'invite_stale')
     ) $$,
  '42501', null, 'stale invite is rejected after inviter loses authority'
);
reset role;

-- ---------------------------------------------------------------------------
-- audit_log
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000003', 'admin_a@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from public.audit_log
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001') > 0,
  'org admin sees A audit rows'
);
select is(
  (select count(*) from public.audit_log
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'org admin cannot see C audit rows'
);
select is(
  (select count(*) from public.audit_log
    where organization_id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  0::bigint, 'org admin cannot see B audit rows'
);
select is(
  (select count(*) from public.audit_log
    where firm_id = '11111111-1111-1111-1111-111111111111'
      and organization_id is null),
  0::bigint, 'org admin cannot see firm-level audit rows'
);
select throws_ok(
  $$ insert into public.audit_log (
       table_name, record_id, operation
     ) values ('firms', 'x', 'INSERT') $$,
  '42501', null, 'direct audit INSERT is denied'
);
select throws_ok(
  $$ update public.audit_log set operation = 'UPDATE'
     where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501', null, 'direct audit UPDATE is denied'
);
select throws_ok(
  $$ delete from public.audit_log
     where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501', null, 'direct audit DELETE is denied'
);
select throws_ok(
  $$ truncate public.audit_log $$,
  '42501', null, 'authenticated cannot truncate audit_log'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000002', 'acct1@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from public.audit_log
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001') > 0,
  'firm accountant sees assigned audit rows'
);
select is(
  (select count(*) from public.audit_log
    where organization_id = 'cccccccc-0000-0000-0000-000000000003'),
  0::bigint, 'firm accountant cannot see C audit rows'
);
select is(
  (select count(*) from public.audit_log
    where firm_id = '11111111-1111-1111-1111-111111111111'
      and organization_id is null),
  0::bigint, 'firm accountant cannot see firm-level audit rows'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select ok(
  (select count(*) from public.audit_log
    where organization_id = 'cccccccc-0000-0000-0000-000000000003') > 0,
  'firm owner sees C audit rows'
);
select ok(
  (select count(*) from public.audit_log
    where firm_id = '11111111-1111-1111-1111-111111111111'
      and organization_id is null) > 0,
  'firm owner sees firm-level audit rows'
);
select is(
  (select count(*) from public.audit_log
    where organization_id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  0::bigint, 'firm owner cannot see B audit rows'
);
select is(
  (select count(*) from public.audit_log
    where firm_id = '22222222-2222-2222-2222-222222222222'),
  0::bigint, 'firm owner cannot see F2 audit rows'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000004', 'user_a@test.local'
);
set local role authenticated;
select is(
  (select count(*) from public.audit_log
    where organization_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  0::bigint, 'org user cannot see audit rows'
);
reset role;

select throws_ok(
  $$ update public.audit_log set operation = 'UPDATE'
     where id = (select min(id) from public.audit_log) $$,
  'P0001', null, 'audit_log UPDATE is blocked even for the owner'
);
select throws_ok(
  $$ delete from public.audit_log
     where id = (select min(id) from public.audit_log) $$,
  'P0001', null, 'audit_log DELETE is blocked even for the owner'
);

select is(
  (select new_data ? 'token_hash'
   from public.audit_log
   where table_name = 'invitations'
     and record_id = (
       select invitation_id::text from tests.invite_tokens
       where name = 'invite_a'
     )
   order by id desc
   limit 1),
  false,
  'invitation audit payload omits token_hash'
);

select is(
  (select actor_id
   from public.audit_log
   where table_name = 'invitations'
     and operation = 'INSERT'
     and record_id = (
       select invitation_id::text from tests.invite_tokens
       where name = 'invite_a'
     )
   order by id desc
   limit 1),
  '10000000-0000-0000-0000-000000000003'::uuid,
  'invitation audit actor is the inviter'
);

-- ---------------------------------------------------------------------------
-- RPC / role-escalation / forged claims
-- ---------------------------------------------------------------------------

select tests.set_claims(
  '10000000-0000-0000-0000-000000000004',
  'user_a@test.local',
  jsonb_build_object(
    'sub', '10000000-0000-0000-0000-000000000004',
    'email', 'user_a@test.local',
    'role', 'firm_owner',
    'firm_id', '22222222-2222-2222-2222-222222222222'
  )
);
set local role authenticated;
select is(
  (select count(*) from public.firms
    where id = '22222222-2222-2222-2222-222222222222'),
  0::bigint, 'forged firm_id claim grants nothing'
);
select results_eq(
  $$ update public.firms set name = 'forged'
     where id = '22222222-2222-2222-2222-222222222222'
     returning id $$,
  $$ select null::uuid where false $$,
  'forged role claim cannot update F2'
);
select results_eq(
  $$ update public.organizations set name = 'forged'
     where id = 'aaaaaaaa-0000-0000-0000-000000000001'
     returning id $$,
  $$ select null::uuid where false $$,
  'forged org_admin claim cannot update A'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000051', 'new_user@test.local'
);
set local role authenticated;
select ok(
  public.create_firm_with_org('New Firm', 'New Org') is not null,
  'authenticated user can create a new firm atomically'
);
select ok(
  (select count(*) from public.firms where name = 'New Firm') = 1,
  'creator can see the new firm'
);
select is(
  (select count(*) from public.firms
    where id = '11111111-1111-1111-1111-111111111111'),
  0::bigint, 'new firm creator cannot see F1'
);
reset role;

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select lives_ok(
  $$ select public.archive_organization(
       (select id from public.organizations where name = 'New Org F1')
     ) $$,
  'firm owner can archive its org'
);
reset role;

-- ---------------------------------------------------------------------------
-- Auth-user deletion may null creator references; it must not reassign them
-- ---------------------------------------------------------------------------

insert into public.firms (id, name, created_by) values (
  '33333333-3333-3333-3333-333333333333',
  'Creator Null Test',
  '10000000-0000-0000-0000-000000000031'
);

insert into public.invitations (
  id, firm_id, organization_id, email, role, token_hash, invited_by
) values (
  '44444444-4444-4444-4444-444444444444',
  '11111111-1111-1111-1111-111111111111',
  'aaaaaaaa-0000-0000-0000-000000000001',
  'creator-null@test.local', 'org_user',
  encode(extensions.digest('token-creator-null', 'sha256'), 'hex'),
  '10000000-0000-0000-0000-000000000042'
);

select is(
  (select created_by from public.firms
    where id = '33333333-3333-3333-3333-333333333333'),
  '10000000-0000-0000-0000-000000000031'::uuid,
  'temp firm has a creator'
);

delete from auth.users
where id in (
  '10000000-0000-0000-0000-000000000031',
  '10000000-0000-0000-0000-000000000042'
);

select is(
  (select created_by from public.firms
    where id = '33333333-3333-3333-3333-333333333333'),
  null::uuid,
  'deleting a creator nulls firms.created_by'
);
select is(
  (select invited_by from public.invitations
    where id = '44444444-4444-4444-4444-444444444444'),
  null::uuid,
  'deleting an inviter nulls invitations.invited_by'
);

-- ---------------------------------------------------------------------------
-- RLS helper recursion smoke test
-- ---------------------------------------------------------------------------

select tests.set_user(
  '10000000-0000-0000-0000-000000000001', 'owner1@test.local'
);
set local role authenticated;
select lives_ok('select count(*) from public.firms', 'no RLS recursion on firms');
select lives_ok('select count(*) from public.organizations', 'no RLS recursion on organizations');
select lives_ok('select count(*) from public.memberships', 'no RLS recursion on memberships');
select lives_ok('select id from public.invitations limit 1', 'no RLS recursion on invitations');
select lives_ok('select count(*) from public.audit_log', 'no RLS recursion on audit_log');
reset role;

select * from finish();
rollback;
