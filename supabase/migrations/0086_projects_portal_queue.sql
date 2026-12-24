-- Projects around the email and the portal (audit of 24.12.2026). Additive: one column, new functions, one trigger; two
-- functions replaced (run_rules of 0051, quote_changes_moves of 0074). No existing row is changed.
--   * What a client writes, asks to change or uploads in the portal waits for us like an email (portal_waiting), until
--     somebody answers in the portal or by email, or says no reply is needed (portal_done).
--   * "Chase the client" is not made while the client has written and we owe the answer.
--   * "Ask for changes" and a handover with issues make a task, as an acceptance does.
--   * An acceptance that came by email is recorded by a person, with that email named (record_quote_acceptance).

alter table public.project_internal add column portal_done_at timestamptz;

-- ---------- 1. the portal in "Waiting for us" ----------
create function crm_private.portal_open() returns table (project_id uuid, kind text, body text, who text, at timestamptz)
language sql stable security definer set search_path = '' as $$
  with came as (
    select m.project_id, 'message' kind, m.body, m.author_id by_id, m.created_at at from public.messages m where not m.internal
    union all select c.project_id, 'change', c.title, c.raised_by, c.created_at from public.changes c where c.status = 'proposed'
    union all select d.project_id, 'file', d.title, d.uploaded_by, d.created_at from public.documents d
      join public.projects p on p.id = d.project_id where d.kind = 'client_upload' and d.created_at > p.created_at + interval '1 hour'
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
      where o.sent_at > c.at and crm_private.mail_is_out(o.from_addr, ac.address, o.folder, o.to_addrs || o.cc_addrs)
        and exists (select 1 from public.mail_project_addresses() k where k.project_id = c.project_id and k.kind = 'client' and k.addr = any (o.to_addrs || o.cc_addrs)))
$$;
-- One line per project: the oldest thing waiting, how many there are, and until when an answer is due.
create function public.portal_waiting() returns table (project_id uuid, kind text, body text, who text, at timestamptz, n int, due_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query select distinct on (o.project_id) o.project_id, o.kind, o.body, o.who, o.at, (count(*) over (partition by o.project_id))::int, crm_private.uk_due(o.at, 1)
    from crm_private.portal_open() o order by o.project_id, o.at;
end $$;
create function public.portal_done(pid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  insert into public.project_internal (project_id, portal_done_at) values (pid, now())
    on conflict (project_id) do update set portal_done_at = excluded.portal_done_at;
end $$;
revoke all on function crm_private.portal_open() from public, anon, authenticated;
revoke all on function public.portal_waiting(), public.portal_done(uuid) from public, anon;
grant execute on function public.portal_waiting(), public.portal_done(uuid) to authenticated;

-- ---------- 2. "Chase the client" only when the client is silent ----------
create function crm_private.client_wrote(pid uuid, since timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from crm_private.portal_open() o where o.project_id = pid)
    or exists (select 1 from public.mail_messages m
      left join public.mail_thread_messages x on x.message_id = m.id left join public.mail_threads t on t.id = x.thread_id
      where m.direction = 'in' and (m.sent_at > since or t.ball = 'us')
        and (m.project_id = pid or (m.project_id is null and not m.auto_off))
        and not crm_private.mail_supplier(array[lower(m.from_addr)])
        and exists (select 1 from public.mail_project_addresses() k where k.project_id = pid and k.kind = 'client' and k.addr = lower(m.from_addr)))
$$;
revoke all on function crm_private.client_wrote(uuid, timestamptz) from public, anon, authenticated;

create or replace function public.run_rules() returns integer
language plpgsql security definer set search_path = public as $$
declare
  n integer := 0;
  d integer;
  r record;
  tid uuid;
begin
  if auth.uid() is not null and not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;

  -- 1. A website enquiry nobody has answered.
  select days into d from automation_rules where id = 'enquiry_unanswered' and active;
  if found then
    for r in select c.id, c.name, c.company from contact_requests c
      where c.status = 'new' and c.created_at < now() - make_interval(days => greatest(d, 0)) and c.created_at > now() - interval '30 days'
        and not exists (select 1 from automation_runs x where x.rule_id = 'enquiry_unanswered' and x.object_id = c.id)
    loop
      insert into tasks (title, kind, due_on, request_id, rule_id, created_by)
        values (left('Reply to the enquiry from ' || coalesce(nullif(trim(r.name), ''), 'the website') || coalesce(', ' || nullif(trim(r.company), ''), ''), 300), 'email', current_date, r.id, 'enquiry_unanswered', null)
        returning id into tid;
      insert into automation_runs (rule_id, object_id, task_id) values ('enquiry_unanswered', r.id, tid);
      n := n + 1;
    end loop;
  end if;

  -- 2. The client has had the ball for d days and nobody is chasing it.
  select days into d from automation_rules where id = 'client_silent' and active;
  if found then
    for r in select p.id, p.assignee_id, p.stage_changed_at from projects p left join project_internal i on i.project_id = p.id
      where p.stage in ('clarification', 'quote_issued', 'drawings') and i.waiting_on is null
        and p.stage_changed_at < now() - make_interval(days => greatest(d, 1)) and p.stage_changed_at > now() - interval '60 days'
        and not crm_private.client_wrote(p.id, now() - make_interval(days => greatest(d, 1)))
        and not exists (select 1 from automation_runs x where x.rule_id = 'client_silent' and x.object_id = p.id and x.cycle = p.stage_changed_at::date::text)
    loop
      insert into tasks (title, kind, due_on, project_id, assignee_id, rule_id, created_by)
        values ('Chase the client: no answer for ' || d || ' days', 'call', current_date, r.id, r.assignee_id, 'client_silent', null)
        returning id into tid;
      insert into automation_runs (rule_id, object_id, cycle, task_id) values ('client_silent', r.id, r.stage_changed_at::date::text, tid);
      n := n + 1;
    end loop;
  end if;

  -- 3. The chase date set under "Waiting on" has come.
  select days into d from automation_rules where id = 'chase_date' and active;
  if found then
    for r in select p.id, p.assignee_id, i.chase_on, i.waiting_on from projects p join project_internal i on i.project_id = p.id
      where i.waiting_on is not null and i.chase_on is not null and i.chase_on <= current_date and i.chase_on > current_date - 30
        and p.stage not in ('completed', 'closed', 'on_hold')
        and not exists (select 1 from automation_runs x where x.rule_id = 'chase_date' and x.object_id = p.id and x.cycle = r_cycle(i.chase_on))
    loop
      insert into tasks (title, kind, due_on, project_id, assignee_id, rule_id, created_by)
        values ('Chase ' || case r.waiting_on when 'client' then 'the client' when 'supplier' then 'the supplier' when 'subcontractor' then 'the subcontractor' else 'them' end, 'call', r.chase_on, r.id, r.assignee_id, 'chase_date', null)
        returning id into tid;
      insert into automation_runs (rule_id, object_id, cycle, task_id) values ('chase_date', r.id, r_cycle(r.chase_on), tid);
      n := n + 1;
    end loop;
  end if;

  -- 4. A survey, delivery or fitting is d days away: confirm it with the client and the crew.
  select days into d from automation_rules where id = 'booking_confirm' and active;
  if found then
    for r in select b.id, b.kind, b.starts_on, b.project_id, coalesce(b.staff_id, p.assignee_id) as who from project_bookings b join projects p on p.id = b.project_id
      where b.kind in ('survey', 'delivery', 'install') and b.starts_on between current_date and current_date + greatest(d, 0)
        and not exists (select 1 from automation_runs x where x.rule_id = 'booking_confirm' and x.object_id = b.id and x.cycle = r_cycle(b.starts_on))
    loop
      insert into tasks (title, kind, due_on, project_id, assignee_id, rule_id, created_by)
        values ('Confirm the ' || case r.kind when 'install' then 'fitting' else r.kind end || ' on ' || to_char(r.starts_on, 'DD Mon') || ' with the client and the crew', 'call', greatest(current_date, r.starts_on - 1), r.project_id, r.who, 'booking_confirm', null)
        returning id into tid;
      insert into automation_runs (rule_id, object_id, cycle, task_id) values ('booking_confirm', r.id, r_cycle(r.starts_on), tid);
      n := n + 1;
    end loop;
  end if;

  -- 5. A payment is d days late: a person writes the reminder (nothing is emailed by itself).
  select days into d from automation_rules where id = 'payment_late' and active;
  if found then
    for r in select y.id, y.label, y.project_id, p.assignee_id from payments y join projects p on p.id = y.project_id
      where y.paid_at is null and y.due_date is not null and y.due_date < now() - make_interval(days => greatest(d, 0)) and y.due_date > now() - interval '60 days'
        and not exists (select 1 from automation_runs x where x.rule_id = 'payment_late' and x.object_id = y.id)
    loop
      insert into tasks (title, kind, due_on, project_id, assignee_id, rule_id, created_by)
        values (left('Payment reminder: ' || r.label, 300), 'email', current_date, r.project_id, r.assignee_id, 'payment_late', null)
        returning id into tid;
      insert into automation_runs (rule_id, object_id, task_id) values ('payment_late', r.id, tid);
      n := n + 1;
    end loop;
  end if;

  return n;
end $$;

-- ---------- 3. a request for changes and a handover with issues are work ----------
create or replace function public.quote_changes_moves() returns trigger
language plpgsql security definer set search_path = public as $$
declare doc public.documents; pr public.projects;
begin
  if new.decision <> 'changes_requested' then return null; end if;
  select * into doc from public.documents where id = new.document_id;
  if doc.id is null or doc.kind <> 'quote' or doc.superseded_at is not null then return null; end if;
  select * into pr from public.projects where id = doc.project_id;
  if pr.id is null or pr.stage in ('completed', 'closed') then return null; end if;
  begin
    perform set_config('bp.system_move', 'on', true);
    if pr.stage = 'quote_issued' then
      insert into public.stage_events (project_id, from_stage, to_stage, note, visible_to_client, actor_id)
        values (pr.id, pr.stage, 'in_review', 'Changes requested on the quotation.', true, null);
    end if;
    insert into public.tasks (title, kind, due_on, assignee_id, project_id, created_by)
      values ('Answer the client: changes to the quotation', 'email', public.add_workdays(current_date, 1), pr.assignee_id, pr.id, null);
    update public.project_internal set waiting_on = null, chase_on = null where project_id = pr.id and waiting_on = 'client';
    perform set_config('bp.system_move', '', true);
  exception when others then
    perform set_config('bp.system_move', '', true);
    raise warning 'change request follow-up skipped: %', sqlerrm;
  end;
  return null;
end $$;

create function public.handover_issue_task() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.tasks (title, kind, due_on, assignee_id, project_id, created_by)
    select 'Answer the client: issues at the handover', 'call', public.add_workdays(current_date, 1), p.assignee_id, p.id, null from public.projects p where p.id = new.project_id;
  return null;
exception when others then
  raise warning 'handover task skipped: %', sqlerrm; -- what the client said always stands
  return null;
end $$;
revoke execute on function public.handover_issue_task() from public, anon, authenticated;
create trigger handover_issue_task after update of client_decision on public.handover_records
  for each row when (new.client_decision = 'issues' and old.client_decision is distinct from 'issues') execute function public.handover_issue_task();

-- ---------- 4. accepted by email ----------
create function public.record_quote_acceptance(doc uuid, mid uuid, accepted_on date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.documents; m public.mail_messages; day date;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select * into d from public.documents where id = doc for update;
  if d.id is null or d.kind <> 'quote' or d.superseded_at is not null or d.approval <> 'pending' then
    raise exception 'This quotation is not waiting for an answer.';
  end if;
  select * into m from public.mail_messages where id = mid;
  if m.id is null or m.direction <> 'in' or not crm_private.mail_seen_by_me(m.id) or crm_private.mail_supplier(array[lower(m.from_addr)]) then
    raise exception 'Choose the client’s email that accepts it.';
  end if;
  day := coalesce(accepted_on, (m.sent_at at time zone 'Europe/London')::date, current_date);
  if day > current_date or day < (d.created_at at time zone 'Europe/London')::date - 1 then raise exception 'The day of the acceptance is not right.'; end if;
  insert into public.approvals (document_id, project_id, decision, comment, actor_id)
    values (d.id, d.project_id, 'approved', 'Accepted by email on ' || to_char(day, 'DD Mon YYYY') || ' (' || m.from_addr || ')', auth.uid());
end $$;
revoke all on function public.record_quote_acceptance(uuid, uuid, date) from public, anon;
grant execute on function public.record_quote_acceptance(uuid, uuid, date) to authenticated;
