-- Keep object paths and foreign keys intact. Restoration never republishes a file.
alter table public.documents add column trashed_at timestamptz;
alter table public.documents add constraint trash_is_private check (trashed_at is null or (kind <> 'quote' and not visible_to_client));
create policy "active documents" on public.documents as restrictive for all to authenticated
  using (trashed_at is null) with check (trashed_at is null);
revoke delete on public.documents from authenticated;
drop policy "docs staff delete" on public.documents;
-- Older clients must not remove the bytes behind a retained document.
drop policy "files staff delete" on storage.objects;

create function public.document_bin(pid uuid) returns table(id uuid, title text, removed timestamptz, path text, bytes bigint, available boolean)
language sql stable security definer set search_path = '' as $$
  select d.id,d.title,d.trashed_at,d.storage_path,d.size_bytes::bigint, d.storage_path is null or exists (
    select 1 from storage.objects o where o.bucket_id='project-files' and o.name=d.storage_path)
  from public.documents d where public.is_staff() and d.project_id=pid and d.trashed_at is not null
  order by d.trashed_at desc
$$;

create function public.move_document(doc uuid, restore boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.documents;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode='42501'; end if;
  select * into d from public.documents where id=doc for update;
  if not found or restore is null or restore <> (d.trashed_at is not null) then raise exception 'Document status changed. Refresh the project.'; end if;
  if d.kind='quote' then raise exception 'A quotation is withdrawn, not deleted.'; end if;
  if restore and d.storage_path is not null and not exists (
    select 1 from storage.objects o where o.bucket_id='project-files' and o.name=d.storage_path
  ) then raise exception 'The original file is missing.'; end if;
  update public.documents set visible_to_client=false, trashed_at=case when restore then null else now() end where id=doc;
end $$;
revoke all on function public.document_bin(uuid), public.move_document(uuid,boolean) from public,anon;
grant execute on function public.document_bin(uuid), public.move_document(uuid,boolean) to authenticated;

-- These staff functions bypass the active-documents policy.
create or replace function public.crm_search(q text, lim int default 30)
returns table (kind text, id uuid, project_id uuid, title text, snippet text, at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare words text[]; n int := greatest(1, least(coalesce(lim, 30), 100));
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  words := array(select w from unnest(regexp_split_to_array(public.bp_fold(trim(coalesce(q, ''))), '\s+')) w where length(w) >= 2 limit 6);
  if array_length(words, 1) is null then return; end if;
  return query
  with hits as (
    select 'project'::text k, p.id, p.id pid, coalesce(p.ref, '') || ' · ' || p.name || case when p.archived_at is not null then ' (archived)' else '' end t, coalesce(p.location, '') || ' ' || coalesce(p.brief, '') s, p.updated_at a,
           concat_ws(' ', p.ref, p.name, p.location, p.brief) hay from public.projects p
    -- 0073 (BP-K-05): enquiries from the form and those the team took down.
    union all select 'enquiry', r.id, r.project_id, coalesce(nullif(r.name, ''), r.email), concat_ws(' · ', r.ref, r.company, r.location), r.created_at,
           concat_ws(' ', r.ref, r.name, r.email, r.company, r.location, left(coalesce(r.message, ''), 2000)) from public.contact_requests r where r.status <> 'spam'
    union all select 'company', c.id, null, c.name, concat_ws(' · ', c.email, c.phone), c.created_at, concat_ws(' ', c.name, c.email, c.phone, c.notes) from public.companies c
    union all select 'person', x.id, null, x.full_name, concat_ws(' · ', x.job_title, x.email, x.phone), x.created_at, concat_ws(' ', x.full_name, x.job_title, x.email, x.phone, x.notes) from public.people x
    union all select 'mail', m.id, m.project_id, coalesce(nullif(m.subject, ''), '(no subject)'), concat_ws(' · ', m.from_name, m.from_addr) || ' — ' || left(coalesce(m.body_text, ''), 400), m.sent_at,
           concat_ws(' ', m.subject, m.from_name, m.from_addr, m.to_addrs, left(coalesce(m.body_text, ''), 20000)) from public.mail_messages m where not coalesce(m.dismissed, false) and m.id not in (select crm_private.mail_hidden())
    union all select 'message', g.id, g.project_id, case when g.internal then 'Note' else 'Message' end, left(g.body, 400), g.created_at, g.body from public.messages g
    union all select 'task', t.id, t.project_id, t.title, left(coalesce(t.note, ''), 300), t.created_at, concat_ws(' ', t.title, t.note) from public.tasks t
    union all select 'opening', o.id, o.project_id, o.ref, concat_ws(' · ', o.system, o.width_mm::text || '×' || o.height_mm::text, o.notes), o.updated_at, concat_ws(' ', o.ref, o.system, o.notes) from public.openings o
    -- 0062 (BP-K-08): a project's documents and the files of every email, by name.
    union all select 'document', dd.id, dd.project_id, dd.title, concat_ws(' · ', dd.kind::text, dd.version), dd.created_at, concat_ws(' ', dd.title, dd.version) from public.documents dd where dd.trashed_at is null
    union all select 'attachment', m.id, m.project_id, f ->> 'name', concat_ws(' · ', coalesce(nullif(m.subject, ''), '(no subject)'), m.from_name, m.from_addr), m.sent_at, f ->> 'name'
      from public.mail_messages m cross join lateral jsonb_array_elements(coalesce(m.attachments, '[]'::jsonb)) f where not coalesce(m.dismissed, false) and f ->> 'name' is not null and m.id not in (select crm_private.mail_hidden())
    union all select 'quote', qq.id, qq.project_id, qq.reference, concat_ws(' · ', qq.data ->> 'customerName', qq.data ->> 'siteAddress'), qq.updated_at,
           concat_ws(' ', qq.reference, qq.data ->> 'customerName', qq.data ->> 'email', qq.data ->> 'siteAddress', qq.data ->> 'billingAddress', qq.data ->> 'postcode') from public.quotes qq
  )
  select h.k, h.id, h.pid, h.t, h.s, h.a from hits h
  where (select bool_and(public.bp_fold(h.hay) like '%' || w || '%') from unnest(words) w)
  order by case h.k when 'project' then 0 when 'enquiry' then 1 when 'company' then 2 when 'person' then 3 else 4 end, h.a desc nulls last
  limit n;
end $$;
create or replace function crm_private.portal_open() returns table (project_id uuid, kind text, body text, who text, at timestamptz)
language sql stable security definer set search_path = '' as $$
  with came as (
    select m.project_id, 'message' kind, m.body, m.author_id by_id, m.created_at at from public.messages m where not m.internal
    union all select c.project_id, 'change', c.title, c.raised_by, c.created_at from public.changes c where c.status = 'proposed'
    union all select d.project_id, 'file', d.title, d.uploaded_by, d.created_at from public.documents d
      join public.projects p on p.id = d.project_id where d.trashed_at is null and d.kind = 'client_upload' and d.created_at > p.created_at + interval '1 hour'
  )
  select c.project_id, c.kind, left(c.body, 300), coalesce(nullif(pr.full_name, ''), 'Client'), c.at
  from came c
  join public.profiles pr on pr.id = c.by_id and pr.role <> 'staff'
  join public.projects p on p.id = c.project_id and p.archived_at is null and p.merged_into is null
  left join public.project_internal i on i.project_id = c.project_id
  where c.at > now() - interval '60 days' and c.at > coalesce(i.portal_done_at, '-infinity')
    and not exists (select 1 from public.messages a join public.profiles s on s.id = a.author_id and s.role = 'staff'
      where a.project_id = c.project_id and not a.internal and a.created_at > c.at)
    and not exists (select 1 from public.mail_messages o join public.mail_accounts ac on ac.id = o.account_id
      where o.project_id = c.project_id and o.sent_at > c.at and crm_private.mail_is_out(o.from_addr, ac.address, o.folder, o.to_addrs || o.cc_addrs)
        and exists (select 1 from public.mail_project_addresses() k where k.project_id = c.project_id and k.kind = 'client' and k.addr = any (o.to_addrs || o.cc_addrs)))
$$;
