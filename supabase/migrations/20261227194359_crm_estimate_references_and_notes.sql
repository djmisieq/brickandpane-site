-- BP-2026-131 was assigned to a draft during the CRM audit. Keep its number reserved.
insert into public.quote_reference_holds (year, n2) values ('2026', 131)
on conflict (year, n2) do nothing;

create or replace function public.next_quote_reference() returns text
language plpgsql security definer set search_path = '' as $$
declare
  y text := to_char(now() at time zone 'Europe/London', 'YYYY');
  n int;
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('quote_reference'));
  select coalesce(max(number), 0) + 1 into n
  from (
    select n2 as number from public.quote_reference_holds where year = y
    union all
    select substring(reference from '^BP-' || y || '-([0-9]{1,9})$')::int from public.quotes
      where reference like 'BP-' || y || '-%'
    union all
    select substring(reference from '^BP-' || y || '-([0-9]{1,9})$')::int from public.quote_sends
      where reference like 'BP-' || y || '-%'
  ) as refs;
  insert into public.quote_reference_holds (year, n2) values (y, n);
  return 'BP-' || y || '-' || lpad(n::text, greatest(3, length(n::text)), '0');
end $$;
revoke all on function public.next_quote_reference() from public, anon;
grant execute on function public.next_quote_reference() to authenticated;

-- A portal insert used the column default and then consumed another number in the guard.
alter table public.projects alter column ref drop default;
create or replace function public.guard_project_insert() returns trigger
language plpgsql set search_path = '' as $$
declare
  from_client boolean := auth.uid() is not null and not public.is_staff();
  serial_no text;
begin
  if new.ref is null or from_client then
    serial_no := nextval('public.project_ref_seq')::text;
    new.ref := 'BP-' || to_char(now(), 'YYYY') || '-' || lpad(serial_no, greatest(4, length(serial_no)), '0');
  end if;
  if from_client then
    new.assignee_id := null;
    new.stage := 'submitted';
    new.stage_changed_at := now();
    new.next_step := 'We’ll confirm receipt.';
    new.due_at := null;
    new.delivery_at := null;
    new.install_at := null;
    new.estimate_low := null;
    new.estimate_high := null;
    new.created_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Only team notes can be removed. Restoring a note updates the original row, so no mentions are sent again.
alter table public.messages add column trashed_at timestamptz;
alter table public.messages add constraint trashed_note_is_internal check (trashed_at is null or internal);
create policy "active messages" on public.messages as restrictive for all to authenticated
  using (trashed_at is null) with check (trashed_at is null);

create function public.move_project_note(pid uuid, note_id uuid, restore_from timestamptz default null) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare changed_at timestamptz;
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  update public.messages
    set trashed_at = case when restore_from is null then clock_timestamp() else null end
    where id = note_id and project_id = pid and internal and trashed_at is not distinct from restore_from
    returning trashed_at into changed_at;
  if not found then raise exception 'Note status changed. Refresh the project.'; end if;
  return changed_at;
end $$;
revoke all on function public.move_project_note(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.move_project_note(uuid, uuid, timestamptz) to authenticated;

-- Search and the project footprint run as staff RPCs and bypass the policy above.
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
    union all select 'message', g.id, g.project_id, case when g.internal then 'Note' else 'Message' end, left(g.body, 400), g.created_at, g.body from public.messages g where g.trashed_at is null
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

create or replace function public.project_footprint(pid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  select jsonb_strip_nulls(jsonb_build_object(
    'documents', nullif((select count(*) from public.documents where project_id = pid), 0),
    'messages', nullif((select count(*) from public.messages where project_id = pid and trashed_at is null), 0),
    'emails', nullif((select count(*) from public.mail_messages where project_id = pid), 0),
    'tasks', nullif((select count(*) from public.tasks where project_id = pid), 0),
    'instalments', nullif((select count(*) from public.payments where project_id = pid), 0),
    'people', nullif((select count(*) from public.project_people where project_id = pid), 0),
    'clients', nullif((select count(*) from public.project_members m join public.profiles pr on pr.id = m.user_id where m.project_id = pid and pr.role <> 'staff'), 0),
    'openings', nullif((select count(*) from public.openings where project_id = pid), 0),
    'bookings', nullif((select count(*) from public.project_bookings where project_id = pid), 0),
    'supplier_quotes', nullif((select count(*) from public.supplier_quotes where project_id = pid), 0),
    'quotes', nullif((select count(*) from public.quotes where project_id = pid), 0))) into r;
  return r;
end $$;
