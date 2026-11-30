-- Round 3 of the live audit (30.11.2026, BP-K-33): a client's action on a project reached only its account manager
-- and the people with work on it; a colleague covering could not follow a project, and "New project" went to everyone.
-- Additive only: one table, one column, notify_staff() as in 0067 with the watchers and the new-project choice.
--   * project_watchers: who follows a project (any staff member, for themselves); they hear what the client does.
--   * profiles.notify_new_projects: whether a staff member hears about every new project (default yes, as before).

create table if not exists public.project_watchers (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
alter table public.project_watchers enable row level security;
drop policy if exists "watchers staff read" on public.project_watchers;
create policy "watchers staff read" on public.project_watchers for select to authenticated using (public.is_staff());
drop policy if exists "watchers own add" on public.project_watchers;
create policy "watchers own add" on public.project_watchers for insert to authenticated with check (public.is_staff() and user_id = auth.uid());
drop policy if exists "watchers own remove" on public.project_watchers;
create policy "watchers own remove" on public.project_watchers for delete to authenticated using (public.is_staff() and user_id = auth.uid());
revoke all on public.project_watchers from anon;
grant select, insert, delete on public.project_watchers to authenticated;

alter table public.profiles add column if not exists notify_new_projects boolean not null default true;

create or replace function public.notify_staff(p uuid, t text, ttl text, b text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, project_id, type, title, body)
  select distinct u, p, t, ttl, b from (
    select assignee_id u from public.projects where id = p and assignee_id is not null
    union select m.user_id from public.project_members m join public.profiles pr on pr.id = m.user_id where m.project_id = p and pr.role = 'staff'
    union select tk.assignee_id from public.tasks tk join public.profiles pr on pr.id = tk.assignee_id where tk.project_id = p and tk.done_at is null and pr.role = 'staff'
    union select w.user_id from public.project_watchers w join public.profiles pr on pr.id = w.user_id where w.project_id = p and pr.role = 'staff'
  ) x where u is not null;
  if not found then
    insert into public.notifications (user_id, project_id, type, title, body)
    select id, p, t, ttl, b from public.profiles where role = 'staff' and (t <> 'new_project' or notify_new_projects);
  end if;
end $$;
revoke execute on function public.notify_staff(uuid, text, text, text) from public, anon, authenticated;

-- crm_search as in 0062, with enquiries and the archive said on a project (BP-K-05).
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
           concat_ws(' ', m.subject, m.from_name, m.from_addr, m.to_addrs, left(coalesce(m.body_text, ''), 20000)) from public.mail_messages m where not coalesce(m.dismissed, false)
    union all select 'message', g.id, g.project_id, case when g.internal then 'Note' else 'Message' end, left(g.body, 400), g.created_at, g.body from public.messages g
    union all select 'task', t.id, t.project_id, t.title, left(coalesce(t.note, ''), 300), t.created_at, concat_ws(' ', t.title, t.note) from public.tasks t
    union all select 'opening', o.id, o.project_id, o.ref, concat_ws(' · ', o.system, o.width_mm::text || '×' || o.height_mm::text, o.notes), o.updated_at, concat_ws(' ', o.ref, o.system, o.notes) from public.openings o
    -- 0062 (BP-K-08): a project's documents and the files of every email, by name.
    union all select 'document', dd.id, dd.project_id, dd.title, concat_ws(' · ', dd.kind::text, dd.version), dd.created_at, concat_ws(' ', dd.title, dd.version) from public.documents dd
    union all select 'attachment', m.id, m.project_id, f ->> 'name', concat_ws(' · ', coalesce(nullif(m.subject, ''), '(no subject)'), m.from_name, m.from_addr), m.sent_at, f ->> 'name'
      from public.mail_messages m cross join lateral jsonb_array_elements(coalesce(m.attachments, '[]'::jsonb)) f where not coalesce(m.dismissed, false) and f ->> 'name' is not null
    union all select 'quote', qq.id, qq.project_id, qq.reference, concat_ws(' · ', qq.data ->> 'customerName', qq.data ->> 'siteAddress'), qq.updated_at,
           concat_ws(' ', qq.reference, qq.data ->> 'customerName', qq.data ->> 'email', qq.data ->> 'siteAddress', qq.data ->> 'billingAddress', qq.data ->> 'postcode') from public.quotes qq
  )
  select h.k, h.id, h.pid, h.t, h.s, h.a from hits h
  where (select bool_and(public.bp_fold(h.hay) like '%' || w || '%') from unnest(words) w)
  order by case h.k when 'project' then 0 when 'enquiry' then 1 when 'company' then 2 when 'person' then 3 else 4 end, h.a desc nulls last
  limit n;
end $$;
revoke all on function public.crm_search(text, int) from public, anon;
grant execute on function public.crm_search(text, int) to authenticated;

-- "Kate is writing a reply" through a function (BP-K-09): the direct upsert from the CRM never reached the table
-- (0 rows in production on 30.11, like mail_reads before mark_mail_read in 0072).
create or replace function public.mail_replying_set(key text, on_off boolean default true) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  if coalesce(length(key), 0) = 0 or length(key) > 500 then raise exception 'Which conversation?'; end if;
  if on_off then
    insert into public.mail_replying (thread_key, user_id, at) values (key, auth.uid(), now())
    on conflict (thread_key, user_id) do update set at = excluded.at;
  else
    delete from public.mail_replying where thread_key = key and user_id = auth.uid();
  end if;
end $$;
revoke all on function public.mail_replying_set(text, boolean) from public, anon;
grant execute on function public.mail_replying_set(text, boolean) to authenticated;

-- mail_list() as in 0069, up to 3000 emails when "Show older" is pressed (BP-K-11: the list stopped at 500).
create or replace function public.mail_list(pid uuid default null, unassigned boolean default false, lim int default 100)
returns table (id uuid, account text, folder text, direction text, from_addr text, from_name text, to_addrs text[],
               cc_addrs text[], subject text, sent_at timestamptz, body_text text, attachments jsonb, too_large boolean,
               message_id text, in_reply_to text, dismissed boolean, manual_project uuid, projects uuid[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  with k as (select * from public.mail_project_addresses() where project_id is not null),
  m as (
    select mm.*, a.address,
      case when mm.project_id is not null then array[mm.project_id] when mm.auto_off then array[]::uuid[] else
        array(select distinct x.pid from (
          select k.project_id as pid from k
           where k.addr = any (array[lower(mm.from_addr)] || mm.to_addrs || mm.cc_addrs)
              or (k.addr like '@%' and exists (select 1 from unnest(array[lower(mm.from_addr)] || mm.to_addrs || mm.cc_addrs) y where y like '%' || k.addr))
          union
          select w.project_id from public.mail_keywords w where position(lower(w.keyword) in lower(mm.subject)) > 0
        ) x)
      end as pids
    from public.mail_messages mm join public.mail_accounts a on a.id = mm.account_id
  )
  select m.id, m.address, m.folder, m.direction, m.from_addr, m.from_name, m.to_addrs, m.cc_addrs, m.subject, m.sent_at,
         m.body_text, m.attachments, m.too_large, m.message_id, m.in_reply_to, m.dismissed, m.project_id, m.pids
  from m
  where (pid is null or pid = any (m.pids))
    and (not unassigned or (cardinality(m.pids) = 0 and not m.dismissed))
  order by m.sent_at desc nulls last
  limit least(greatest(lim, 1), 3000);
end $$;
revoke execute on function public.mail_list(uuid, boolean, int) from public, anon;
grant execute on function public.mail_list(uuid, boolean, int) to authenticated;
