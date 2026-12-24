-- The portal and who sees what (audit of 24.12.2026). Additive: one column, new functions, one trigger; functions and two
-- read rules replaced. No existing row is changed.
--   * A private mailbox is private everywhere, as its switch says ("Off: only you see it in Email. Emails that belong to a
--     project are seen on that project"): the search, reading a message by its id and its attachments too.
--   * An invitation can be sent again, also when the first one never went; it follows a merged project.
--   * A person taken off a project no longer counts as its client.
--   * Decisions on a document are read by those who may see the document.

-- ---------- 1. private mailboxes ----------
-- The emails the signed-in person may not read: in no mailbox they see, and on no project.
create function crm_private.mail_hidden() returns setof uuid
language sql stable security definer set search_path = '' as $$
  with vis as materialized (select a.id from public.mail_accounts a where public.mail_box_visible(a.address)),
  k as materialized (select distinct x.addr from public.mail_project_addresses() x where x.project_id is not null and x.addr <> '')
  select m.id from public.mail_messages m
  where m.project_id is null and m.account_id not in (select vis.id from vis)
    and not exists (select 1 from public.mail_message_boxes b where b.message_id = m.id and b.account_id in (select vis.id from vis))
    and (m.auto_off or not (
      exists (select 1 from k where k.addr = any (array[lower(m.from_addr)] || m.to_addrs || m.cc_addrs)
        or (k.addr like '@%' and exists (select 1 from unnest(array[lower(m.from_addr)] || m.to_addrs || m.cc_addrs) y where y like '%' || k.addr)))
      or exists (select 1 from public.mail_keywords w where position(lower(w.keyword) in lower(m.subject)) > 0)))
$$;
revoke all on function crm_private.mail_hidden() from public, anon;
grant execute on function crm_private.mail_hidden() to authenticated;
alter policy "mail staff read" on public.mail_messages using (public.is_staff() and id not in (select crm_private.mail_hidden()));
-- Lists of an earlier screen that looked past the switch; nothing in the CRM uses them now.
revoke execute on function public.mail_threads(text, text, text, int, timestamptz), public.mail_thread(text) from authenticated;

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
    union all select 'document', dd.id, dd.project_id, dd.title, concat_ws(' · ', dd.kind::text, dd.version), dd.created_at, concat_ws(' ', dd.title, dd.version) from public.documents dd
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

-- ---------- 2. invitations ----------
alter table public.project_invites add column send_requested_at timestamptz;
create or replace function public.send_invite_email(inv uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  -- Again too, but not twice within ten minutes: a second press is not a second email.
  update public.project_invites set send_email = true, send_requested_at = now(), emailed_at = null
    where id = inv and (emailed_at is null or emailed_at < now() - interval '10 minutes');
  if found then perform public.invite_email(inv);
  elsif exists (select 1 from public.project_invites where id = inv) then raise exception 'This invitation went a moment ago. Wait ten minutes before you send it again.';
  end if;
end $$;

-- An invitation to a project that was merged leads to the project it went into.
create or replace function public.claim_invites(uid uuid, addr text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.project_members (project_id, user_id, role)
    select coalesce(p.merged_into, p.id), uid, case when i.make_owner then 'owner' else i.role end
    from public.project_invites i join public.projects p on p.id = i.project_id where i.email = lower(addr)
    on conflict do nothing;
  update public.projects set owner_id = uid
    where id in (select coalesce(p.merged_into, p.id) from public.project_invites i join public.projects p on p.id = i.project_id where i.email = lower(addr) and i.make_owner);
  delete from public.project_invites where email = lower(addr);
end $$;

create or replace function public.merge_projects(from_id uuid, into_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare f text; t text;
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  if from_id = into_id then raise exception 'Choose another project to merge into.'; end if;
  select ref into f from public.projects where id = from_id; select ref into t from public.projects where id = into_id;
  if f is null or t is null then raise exception 'Project not found.'; end if;
  update public.documents set project_id = into_id where project_id = from_id;
  update public.messages set project_id = into_id where project_id = from_id;
  update public.tasks set project_id = into_id where project_id = from_id;
  update public.payments set project_id = into_id where project_id = from_id;
  update public.openings set project_id = into_id where project_id = from_id;
  update public.changes set project_id = into_id where project_id = from_id;
  update public.approvals set project_id = into_id where project_id = from_id;
  update public.mail_messages set project_id = into_id where project_id = from_id;
  update public.mail_outbox set project_id = into_id where project_id = from_id;
  update public.mail_contacts set project_id = into_id where project_id = from_id;
  update public.mail_keywords set project_id = into_id where project_id = from_id;
  update public.supplier_quotes set project_id = into_id where project_id = from_id;
  update public.project_bookings set project_id = into_id where project_id = from_id;
  update public.contact_requests set project_id = into_id where project_id = from_id;
  update public.quote_sends set project_id = into_id where project_id = from_id;
  update public.quotes set project_id = into_id where project_id = from_id;
  update public.handover_records set project_id = into_id where project_id = from_id;
  insert into public.project_members (project_id, user_id, role) select into_id, user_id, role from public.project_members where project_id = from_id on conflict do nothing;
  -- Who was invited to the merged project is invited to this one, and its client keeps being the client (0087).
  update public.project_invites i set project_id = into_id where i.project_id = from_id and not exists (select 1 from public.project_invites o where o.project_id = into_id and lower(o.email) = lower(i.email));
  update public.projects t set owner_id = f.owner_id from public.projects f where t.id = into_id and f.id = from_id and t.owner_id is null;
  insert into public.project_people (project_id, person_id, role, is_main) select into_id, person_id, role, false from public.project_people where project_id = from_id on conflict do nothing;
  insert into public.project_companies (project_id, company_id, role) select into_id, company_id, role from public.project_companies where project_id = from_id on conflict do nothing;
  update public.projects set archived_at = now() where id = from_id;
  insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id) values
    (into_id, 'project', from_id, 'merged', f, t, auth.uid()), (from_id, 'project', into_id, 'merged', f, t, auth.uid());
end $$;

-- ---------- 3. off the project is off the project ----------
create function public.member_left() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- A colleague who set the project up is not its client: their own row comes and goes when a project is made.
  if public.is_staff() and not exists (select 1 from public.profiles f where f.id = old.user_id and f.role = 'staff') then
    update public.projects set owner_id = null where id = old.project_id and owner_id = old.user_id;
  end if;
  return null;
end $$;
revoke execute on function public.member_left() from public, anon, authenticated;
create trigger member_left after delete on public.project_members for each row execute function public.member_left();

create or replace function public.guard_project_update() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and not public.is_staff() and coalesce(current_setting('bp.system_move', true), '') <> 'on' and (
    new.stage is distinct from old.stage or new.assignee_id is distinct from old.assignee_id or
    new.owner_id is distinct from old.owner_id or new.next_step is distinct from old.next_step or
    new.due_at is distinct from old.due_at or new.delivery_at is distinct from old.delivery_at or
    new.install_at is distinct from old.install_at or new.estimate_low is distinct from old.estimate_low or
    new.estimate_high is distinct from old.estimate_high or new.ref is distinct from old.ref or
    new.stage_changed_at is distinct from old.stage_changed_at or new.created_at is distinct from old.created_at or
    new.survey_at is distinct from old.survey_at or new.merged_into is distinct from old.merged_into or
    new.archived_at is distinct from old.archived_at or new.is_test is distinct from old.is_test or
    new.next_step_stage is distinct from old.next_step_stage or new.id is distinct from old.id) then
    raise exception 'only staff can change stage, owner, assignee, reference, dates or estimates';
  end if;
  new.updated_at = now();
  return new;
end $$;

alter policy "approvals read" on public.approvals using (public.is_staff() or (public.is_member(project_id) and exists (select 1 from public.documents d where d.id = document_id)));
