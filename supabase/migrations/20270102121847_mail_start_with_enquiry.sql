-- Start from Email even when the sender has an open website enquiry.
create or replace function crm_private.mail_project_start(mid uuid, project_name text, only_it boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m record; a text; tid uuid; me uuid := auth.uid(); client uuid; person uuid; pid uuid; nm text; bp text; was jsonb := '{}'; req_ids uuid[]; req_id uuid;
begin
  select mm.*, ac.address into m from public.mail_messages mm join public.mail_accounts ac on ac.id = mm.account_id where mm.id = mid;
  if not found or not public.is_staff() or not crm_private.mail_seen_by_me(mid) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  a := lower(m.from_addr);
  select x.thread_id into tid from public.mail_thread_messages x where x.message_id = mid;
  -- Two people on the same email: the second one waits here and is told below.
  perform 1 from public.mail_threads t where t.id = tid for update;
  if tid is null then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  if m.spam_at is not null or (only_it and m.dismissed) then raise exception 'This email is in Spam or hidden, so no project starts from it.'; end if;
  if only_it then
    -- Pressed twice, or by two people: one project from one email.
    if exists (select 1 from public.thread_events e where e.thread_id = tid and e.kind = 'state' and e.data->>'mail' = mid::text)
       and exists (select 1 from public.mail_messages y where y.id = mid and y.project_id is not null) then
      raise exception 'This email has already started a project.';
    end if;
  elsif exists (select 1 from public.mail_thread_messages x join public.mail_messages y on y.id = x.message_id where x.thread_id = tid and y.project_id is not null) then
    raise exception 'This conversation is already on a project.';
  end if;
  if a like '%@brickandpane.co.uk' or a ~ '^(mailer-daemon|postmaster)@' or crm_private.mail_supplier(array[a]) then raise exception 'A project starts from a client’s email, not from a supplier’s or our own.'; end if;
  select array(select r.id from public.contact_requests r
    where lower(r.email) = a and r.project_id is null and r.status in ('new', 'replied')
    order by r.id limit 2) into req_ids;
  if cardinality(req_ids) = 1 then req_id := req_ids[1]; end if;

  -- The sender becomes a contact of the new project, and emails with no project of their own go by their address: where the
  -- others are shown now is remembered, so they stay there.
  if only_it then
    select coalesce(jsonb_object_agg(x.id, to_jsonb(crm_private.mail_fits(x.id))), '{}') into was
    from public.mail_messages x join public.mail_thread_messages y on y.message_id = x.id
    where y.thread_id = tid and x.id <> mid and x.project_id is null and not x.auto_off;
  end if;

  nm := btrim(regexp_replace(regexp_replace(coalesce(m.subject, ''), '^\s*((re|fw|fwd|aw|odp|pd|wg)\s*(\[\d+\])?\s*:\s*)+', '', 'i'), '\s+', ' ', 'g'));
  nm := left(coalesce(nullif(btrim(project_name), ''), nullif(nm, ''), nullif(btrim(m.from_name), ''), a), 200);
  if req_id is not null then
    -- Reuse the normal enquiry conversion, including openings and notes. It locks the enquiry and sends no email.
    pid := public.convert_request(req_id);
    if nullif(btrim(project_name), '') is not null then
      update public.projects set name = nm where id = pid;
    end if;
    select p.ref, p.name into bp, nm from public.projects p where p.id = pid;
  else
    select u.id into client from auth.users u join public.profiles p on p.id = u.id
      where lower(u.email) = a and u.email_confirmed_at is not null and p.role <> 'staff' limit 1;
    insert into public.projects (name, owner_id) values (nm, coalesce(client, me)) returning id, ref into pid, bp;
    if client is null then
      delete from public.project_members where project_id = pid and user_id = me;
      insert into public.project_invites (project_id, email, role, invited_by, make_owner) values (pid, a, 'client', me, true)
        on conflict (project_id, email) do update set make_owner = true;
    end if;
  end if;
  update public.project_internal set source = 'email' where project_id = pid;

  select p.id into person from public.people p where lower(btrim(p.email)) = a order by p.created_at limit 1;
  if person is null then
    insert into public.people (full_name, email) values (left(coalesce(nullif(btrim(m.from_name), ''), a), 200), a) returning id into person;
  end if;
  insert into public.project_people (project_id, person_id, role, is_main) values (pid, person, 'contact', true) on conflict (project_id, person_id) do nothing;

  update public.mail_messages x set project_id = pid, auto_off = false
  from public.mail_thread_messages y where y.message_id = x.id and y.thread_id = tid and case when only_it then x.id = mid else not x.dismissed end;
  -- On no project: still on none. On one: on that one. On several: nobody knows which, so they are left alone.
  update public.mail_messages x set project_id = (w.value->>0)::uuid, auto_off = jsonb_array_length(w.value) = 0
  from jsonb_each(was) w where x.id = w.key::uuid and jsonb_array_length(w.value) < 2;
  insert into public.thread_events (thread_id, actor_id, kind, data) values (tid, me, 'state', jsonb_strip_nulls(jsonb_build_object('project', bp, 'mail', case when only_it then mid end)));
  return jsonb_build_object('id', pid, 'ref', bp, 'name', nm, 'enquiry_id', req_id, 'enquiry_ambiguous', cardinality(req_ids) > 1);
end $$;
