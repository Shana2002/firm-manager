-- Phase 6 cursor pagination index for the public invoice list.
create index if not exists documents_org_created_id_idx
  on public.documents (organization_id, created_at desc, id desc);