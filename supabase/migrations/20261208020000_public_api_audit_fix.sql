-- Fix audit trigger record access.
--
-- The generic audit function is attached to more than api_keys. Referencing
-- old/new fields in a single boolean expression fails on INSERT/DELETE, where
-- one of the records is not assigned. Branch explicitly instead.

create or replace function app_private.audit_api_access_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_firm uuid;
  v_org uuid;
  v_record_id text;
  v_old jsonb;
  v_new jsonb;
begin
  if tg_table_name = 'api_keys' and tg_op = 'UPDATE' then
    if old.name is not distinct from new.name
       and old.scopes is not distinct from new.scopes
       and old.expires_at is not distinct from new.expires_at
       and old.revoked_at is not distinct from new.revoked_at then
      return null;
    end if;
  end if;

  if tg_op = 'DELETE' then
    v_firm := old.firm_id;
    v_org := old.organization_id;
    v_record_id := old.id::text;
    v_old := to_jsonb(old);
    v_new := null;
  else
    v_firm := new.firm_id;
    v_org := new.organization_id;
    v_record_id := new.id::text;
    v_old := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
    v_new := to_jsonb(new);
  end if;

  insert into public.audit_log (
    firm_id, organization_id, table_name, record_id, operation,
    actor_id, old_data, new_data, occurred_at, txid
  ) values (
    v_firm, v_org, tg_table_name, v_record_id, tg_op,
    auth.uid(), v_old, v_new, clock_timestamp(), txid_current()
  );

  return null;
end;
$$;

alter function app_private.audit_api_access_change() owner to postgres;
revoke all on function app_private.audit_api_access_change() from public, anon;