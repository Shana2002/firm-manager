-- Phase 3: prepare collection defaults when a chart is seeded, and backfill
-- existing organizations that already have a chart.

begin;

create or replace function public.prepare_collection_defaults(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.can_manage_accounts(p_org_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.ensure_collection_defaults(p_org_id);
end;
$$;

alter function public.prepare_collection_defaults(uuid) owner to postgres;
revoke all on function public.prepare_collection_defaults(uuid) from public, anon;
grant execute on function public.prepare_collection_defaults(uuid) to authenticated;

do $$
declare
  v_org record;
begin
  for v_org in
    select distinct a.organization_id
    from public.accounts a
  loop
    begin
      perform app_private.ensure_collection_defaults(v_org.organization_id);
    exception when others then
      raise warning 'collection defaults skipped for organization %: %',
        v_org.organization_id, sqlerrm;
    end;
  end loop;
end;
$$;

commit;