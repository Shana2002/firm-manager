-- Keep webhook money values as decimal strings, never JSON numbers/floats.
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
      'number', new.number::text,
      'status', new.status,
      'partyId', new.party_id,
      'issueDate', new.issue_date,
      'dueDate', new.due_date,
      'subtotal', new.subtotal::text,
      'taxTotal', new.tax_total::text,
      'total', new.total::text,
      'amountPaid', new.amount_paid::text,
      'amountCredited', new.amount_credited::text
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