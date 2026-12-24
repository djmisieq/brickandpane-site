-- Two things a person asked for in Email (24.12.2026). Neither sends an email, neither happens by itself.
--   1. "Remind me if there is no answer": on a conversation that waits for the client, a person picks a day (or a number of
--      UK working days). When it passes without a word from the client, the conversation comes back to "Waiting for us"
--      with the reason client_silent and one working day to act. As with a silent supplier (0079) the clock is the
--      mail-queue job (0080), which needs no change.
--        * An email from the client ends the reminder, before the day or after it. An automatic reply (out of office) or a
--          bounce does not: nobody has answered.
--        * A new email of ours to the client ends it too: the question it was set for is no longer the last word, and an
--          old day would bring the conversation back a day after we wrote. Whoever writes can set a new one.
--        * "No reply needed" on a conversation that came back closes it, by handled_at on our own email.
--   2. A project from ONE email of a conversation that holds two jobs. Only that email moves.
-- Additive: columns, new functions, four functions replaced from their last version (0079, 0085); no existing row is changed.

alter table public.mail_threads
  add column remind_at timestamptz,
  add column remind_set_at timestamptz,
  add column remind_by uuid references public.profiles (id) on delete set null,
  add column client_silent boolean not null default false;
comment on column public.mail_threads.remind_at is 'Back to us on this day if the client has not answered (0089). Set only by mail_thread_remind().';
comment on column public.mail_threads.client_silent is 'With us because the client did not answer by remind_at (0089). mail_states() gives it as the reason.';
create index mail_threads_remind on public.mail_threads (remind_at) where remind_at is not null;

-- The same kinds as before and two more, so every row there is stays valid.
alter table public.thread_events drop constraint thread_events_kind_check;
alter table public.thread_events add constraint thread_events_kind_check check (kind in ('state', 'snoozed', 'woken', 'full_reply', 'remind', 'remind_off'));

-- ---------- 1. the reminder ----------
create or replace function crm_private.mail_thread_refresh(tid uuid, quiet boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mail_threads; n public.mail_threads; hit record; settled record; ended text;
begin
  select * into t from public.mail_threads where id = tid for update;
  if not found then return; end if;
  n := t; n.ball := null; n.reason := ''; n.ball_since := null; n.due_at := null; n.closed_no_reply := false; n.supplier_silent := false; n.client_silent := false;

  -- "Remind me if there is no answer": over when the client wrote (whenever they sent it, the CRM got it after the reminder
  -- was set, and it is newer than what was known then) or we wrote to them again.
  if t.remind_at is not null then
    with f as (select * from crm_private.mail_thread_facts(tid) x where x.side = 'client' and not x.bounced)
    select case when bool_or(not f.is_out) then 'email' else 'ours' end into ended from f
    where f.seen_at > t.remind_set_at and case when f.is_out then f.at > t.remind_set_at
      else f.at > coalesce((select max(k.at) from f k where k.seen_at <= t.remind_set_at), '-infinity') end
    having count(*) > 0;
    if ended is not null then
      n.remind_at := null; n.remind_set_at := null; n.remind_by := null;
      insert into public.thread_events (thread_id, kind, data) values (tid, 'remind_off', jsonb_build_object('by', ended));
    end if;
  end if;

  -- Not answered yet: an incoming email with nothing that settles it on the same side afterwards.
  with f as (select * from crm_private.mail_thread_facts(tid)),
  s as (select f.* from f where (f.is_out and (f.is_full or f.side = 'supplier')) or (not f.is_out and f.handled)
          or (not f.is_out and f.answered and not exists (select 1 from f o where o.is_out and o.side = f.side and o.at > f.at)))
  select f.at, f.side, f.bounced, exists (select 1 from f o where o.is_out and o.side = f.side and o.at > f.at) as promised into hit
  from f where not f.is_out and not f.handled
    and case when f.bounced then not exists (select 1 from f o where o.is_out and o.at > f.at)
        else not exists (select 1 from s where s.side = f.side and (s.at > f.at or (s.at = f.at and not s.is_out))) end
  order by f.bounced desc, f.at limit 1;

  if found then
    n.ball := 'us'; n.ball_since := hit.at; n.due_at := crm_private.uk_due(hit.at, 1);
    n.reason := case when hit.bounced then 'bounced' when hit.side = 'supplier' then 'supplier_replied' when hit.promised then 'promised' else 'new' end;
  else
    -- Settled: by whom, or closed as "no reply needed"; else a conversation we started.
    select f.at, f.side, f.is_out, f.handled into settled from crm_private.mail_thread_facts(tid) f
    where f.is_out or f.handled or f.answered
    order by (f.is_full or not f.is_out or f.side = 'supplier') desc, f.at desc limit 1;
    if found then
      if settled.handled and (not settled.is_out or settled.side = 'supplier' or n.remind_at is not null) then n.closed_no_reply := true;
      else
        n.ball := settled.side; n.ball_since := settled.at; n.due_at := case when settled.side = 'supplier' then crm_private.uk_due(settled.at, 3) end;
        -- The supplier's time is up: ours again since then, with one working day to chase.
        if settled.side = 'supplier' and settled.is_out and n.due_at <= now() and settled.at >= (select q.at from crm_private.mail_queue_start q) then
          n.ball := 'us'; n.supplier_silent := true; n.ball_since := n.due_at; n.due_at := crm_private.uk_due(n.ball_since, 1);
        -- The day somebody asked to be reminded: no answer from the client until then.
        elsif n.remind_at <= now() then
          n.ball := 'us'; n.client_silent := true; n.ball_since := n.remind_at; n.due_at := crm_private.uk_due(n.ball_since, 1);
        end if;
      end if;
    end if;
  end if;

  select max(f.at) filter (where not f.is_out and not f.bounced), max(f.at) filter (where f.is_out and f.is_full) into n.last_inbound_at, n.last_substantive_out_at
  from crm_private.mail_thread_facts(tid) f;
  -- Put off until a day: anything that comes in after that brings it back (by when the CRM got it, not when it was sent).
  if t.snooze_until is not null and exists (select 1 from crm_private.mail_thread_facts(tid) f where not f.is_out and f.seen_at > t.snoozed_at) then
    n.snooze_until := null; n.snoozed_at := null;
    insert into public.thread_events (thread_id, kind, data) values (tid, 'woken', '{"by":"email"}');
  end if;

  if n is not distinct from t then return; end if;
  update public.mail_threads x set ball = n.ball, reason = n.reason, ball_since = n.ball_since, due_at = n.due_at, last_inbound_at = n.last_inbound_at,
    last_substantive_out_at = n.last_substantive_out_at, closed_no_reply = n.closed_no_reply, supplier_silent = n.supplier_silent, client_silent = n.client_silent,
    remind_at = n.remind_at, remind_set_at = n.remind_set_at, remind_by = n.remind_by, snooze_until = n.snooze_until, snoozed_at = n.snoozed_at, updated_at = now()
  where x.id = tid;
  if not quiet and (n.ball, n.reason, n.closed_no_reply, n.supplier_silent, n.client_silent) is distinct from (t.ball, t.reason, t.closed_no_reply, t.supplier_silent, t.client_silent) then
    insert into public.thread_events (thread_id, actor_id, kind, data)
    values (tid, auth.uid(), 'state', jsonb_build_object('from', t.ball, 'to', n.ball, 'reason', case when n.supplier_silent then 'supplier_silent' when n.client_silent then 'client_silent' else n.reason end, 'closed', n.closed_no_reply));
  end if;
end $$;

create or replace function public.mail_states(ids uuid[])
returns table (message_id uuid, thread_id uuid, ball text, reason text, ball_since timestamptz, due_at timestamptz, closed boolean, snooze_until timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.message_id, t.id, t.ball, case when t.supplier_silent then 'supplier_silent' when t.client_silent then 'client_silent' else t.reason end, t.ball_since, t.due_at, t.closed_no_reply, case when t.snooze_until > now() then t.snooze_until end
  from public.mail_thread_messages x join public.mail_threads t on t.id = x.thread_id
  where public.is_staff() and x.message_id = any (ids)
$$;

-- The clock (0080): suppliers whose time is up, and the reminders whose day has come.
create or replace function crm_private.mail_queue_tick() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select t.id from public.mail_threads t where (t.ball = 'supplier' and t.due_at <= now()
             and t.ball_since >= (select q.at from crm_private.mail_queue_start q))
           or (t.ball in ('client', 'supplier') and t.remind_at <= now()) loop
    begin
      perform crm_private.mail_thread_refresh(r.id); n := n + 1;
    exception when others then raise warning 'mail queue tick skipped %: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end $$;

-- As in 0085; when two conversations become one, the reminder goes along.
create or replace function crm_private.mail_thread_attach(mid uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare m record; tid uuid; k text; answers text[]; child record; at timestamptz; same boolean;
begin
  perform pg_advisory_xact_lock(780078);
  select x.thread_id into tid from public.mail_thread_messages x where x.message_id = mid;
  if found then return tid; end if;
  select mm.*, crm_private.mail_is_out(mm.from_addr, a.address, mm.folder, mm.to_addrs || mm.cc_addrs) as o into m
  from public.mail_messages mm join public.mail_accounts a on a.id = mm.account_id where mm.id = mid;
  if not found then return null; end if;

  answers := array_remove(array[m.in_reply_to, m.classification_headers->>'original-message-id'] || regexp_split_to_array(coalesce(m.refs, ''), '\s+'), null);
  select x.thread_id into tid from public.mail_messages p join public.mail_thread_messages x on x.message_id = p.id
  where p.message_id = any (answers) and p.message_id <> '' and p.id <> mid
  order by (p.message_id = m.in_reply_to) desc nulls last, p.sent_at desc nulls last limit 1;
  if tid is null then
    k := public.mail_thread_key(m.subject, case when m.o then 'out' else 'in' end, m.from_addr, m.to_addrs);
    k := md5(case when split_part(k, '|', 1) = '' then 'id:' || mid else k end);
    -- The same subject with the same person: the same conversation while it is alive. "Quotation request" again after
    -- 30 quiet days is a new matter, unless its subject says it is an answer.
    at := coalesce(m.sent_at, m.created_at);
    same := m.subject ~* '^\s*(re|odp|fw|fwd|pd)\s*:';
    select t.id into tid from public.mail_threads t
    where (t.thread_key = k or t.base_key = k) and (same or not exists (select 1 from public.mail_thread_messages x where x.thread_id = t.id)
      or exists (select 1 from public.mail_thread_messages x join public.mail_messages p on p.id = x.message_id
                 where x.thread_id = t.id and coalesce(p.sent_at, p.created_at) between at - interval '30 days' and at + interval '30 days'))
    order by (select max(coalesce(p.sent_at, p.created_at)) from public.mail_thread_messages x join public.mail_messages p on p.id = x.message_id where x.thread_id = t.id) desc nulls last
    limit 1;
    if tid is null then
      insert into public.mail_threads (thread_key, base_key)
      select case when exists (select 1 from public.mail_threads t where t.thread_key = k) then md5(k || '|' || mid) else k end, k
      returning id into tid;
    end if;
  end if;
  insert into public.mail_thread_messages (message_id, thread_id) values (mid, tid);

  -- The answer can be read before the email it answers (another mailbox): the two conversations become one.
  if m.message_id is not null then
    for child in select distinct x.thread_id as id from public.mail_messages c join public.mail_thread_messages x on x.message_id = c.id
                 where c.in_reply_to = m.message_id and x.thread_id <> tid loop
      update public.mail_threads a set snooze_until = coalesce(a.snooze_until, b.snooze_until), snoozed_at = coalesce(a.snoozed_at, b.snoozed_at),
        remind_at = case when a.remind_at is null then b.remind_at else a.remind_at end, remind_set_at = case when a.remind_at is null then b.remind_set_at else a.remind_set_at end,
        remind_by = case when a.remind_at is null then b.remind_by else a.remind_by end
      from public.mail_threads b where a.id = tid and b.id = child.id;
      update public.mail_thread_messages set thread_id = tid where thread_id = child.id;
      update public.thread_events set thread_id = tid where thread_id = child.id;
      delete from public.mail_threads where id = child.id;
    end loop;
  end if;
  return tid;
end $$;

-- A day, or a number of UK working days counted here (bank holidays are known here only); neither: no reminder any more.
-- Returns the day, so the screen says the real one.
create function public.mail_thread_remind(tid uuid, until timestamptz default null, days int default null) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare t public.mail_threads; d timestamptz := until;
begin
  if not crm_private.mail_thread_visible(tid) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  select * into t from public.mail_threads x where x.id = tid for update;
  if days is not null then
    if days not between 1 and 60 then raise exception 'Choose a day in the next 12 months.'; end if;
    d := crm_private.uk_due(now(), days);
  end if;
  if d is null then
    if t.remind_at is null then return null; end if;
    update public.mail_threads set remind_at = null, remind_set_at = null, remind_by = null, updated_at = now() where id = tid;
    insert into public.thread_events (thread_id, actor_id, kind) values (tid, auth.uid(), 'remind_off');
  else
    if d <= now() or d > now() + interval '1 year' then raise exception 'Choose a day in the next 12 months.'; end if;
    -- An answer that came in while the menu was open is not covered up.
    if t.ball is distinct from 'client' and not t.client_silent then raise exception 'A reminder is for a conversation that waits for the client.'; end if;
    update public.mail_threads set remind_at = d, remind_set_at = now(), remind_by = auth.uid(), snooze_until = null, snoozed_at = null, updated_at = now() where id = tid;
    insert into public.thread_events (thread_id, actor_id, kind, data) values (tid, auth.uid(), 'remind', jsonb_build_object('until', d));
  end if;
  perform crm_private.mail_thread_refresh(tid);
  return d;
end $$;

-- ---------- 2. a project from one email ----------
-- The projects one email is shown on: by hand, else by address and site name. The same rule as in mail_list() (0085).
create function crm_private.mail_fits(mid uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select case when mm.project_id is not null then array[mm.project_id] when mm.auto_off then array[]::uuid[] else
    array(select distinct x.pid from (
      select k.project_id as pid from public.mail_project_addresses() k
       where k.project_id is not null and (k.addr = any (array[lower(mm.from_addr)] || mm.to_addrs || mm.cc_addrs)
          or (k.addr like '@%' and exists (select 1 from unnest(array[lower(mm.from_addr)] || mm.to_addrs || mm.cc_addrs) y where y like '%' || k.addr)))
      union
      select w.project_id from public.mail_keywords w where position(lower(w.keyword) in lower(mm.subject)) > 0
    ) x) end
  from public.mail_messages mm where mm.id = mid
$$;

-- mail_new_project() of 0085 with one choice more: the whole conversation, or this email only.
create function crm_private.mail_project_start(mid uuid, project_name text, only_it boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m record; a text; tid uuid; me uuid := auth.uid(); client uuid; person uuid; pid uuid; nm text; bp text; was jsonb := '{}';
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
  if exists (select 1 from public.contact_requests r where lower(r.email) = a and r.project_id is null and r.status in ('new', 'replied')) then
    raise exception 'This person has sent an enquiry from the website. Make the project from it, under Enquiries: this email will join it.';
  end if;

  -- The sender becomes a contact of the new project, and emails with no project of their own go by their address: where the
  -- others are shown now is remembered, so they stay there.
  if only_it then
    select coalesce(jsonb_object_agg(x.id, to_jsonb(crm_private.mail_fits(x.id))), '{}') into was
    from public.mail_messages x join public.mail_thread_messages y on y.message_id = x.id
    where y.thread_id = tid and x.id <> mid and x.project_id is null and not x.auto_off;
  end if;

  nm := btrim(regexp_replace(regexp_replace(coalesce(m.subject, ''), '^\s*((re|fw|fwd|aw|odp|pd|wg)\s*(\[\d+\])?\s*:\s*)+', '', 'i'), '\s+', ' ', 'g'));
  nm := left(coalesce(nullif(btrim(project_name), ''), nullif(nm, ''), nullif(btrim(m.from_name), ''), a), 200);
  select u.id into client from auth.users u join public.profiles p on p.id = u.id
    where lower(u.email) = a and u.email_confirmed_at is not null and p.role <> 'staff' limit 1;
  insert into public.projects (name, owner_id) values (nm, coalesce(client, me)) returning id, ref into pid, bp;
  if client is null then
    delete from public.project_members where project_id = pid and user_id = me;
    insert into public.project_invites (project_id, email, role, invited_by, make_owner) values (pid, a, 'client', me, true)
      on conflict (project_id, email) do update set make_owner = true;
  end if;
  update public.project_internal set source = 'email' where project_id = pid;

  select p.id into person from public.people p where lower(btrim(p.email)) = a order by p.created_at limit 1;
  if person is null then
    insert into public.people (full_name, email) values (left(coalesce(nullif(btrim(m.from_name), ''), a), 200), a) returning id into person;
  end if;
  insert into public.project_people (project_id, person_id, role, is_main) values (pid, person, 'contact', true);

  update public.mail_messages x set project_id = pid, auto_off = false
  from public.mail_thread_messages y where y.message_id = x.id and y.thread_id = tid and case when only_it then x.id = mid else not x.dismissed end;
  -- On no project: still on none. On one: on that one. On several: nobody knows which, so they are left alone.
  update public.mail_messages x set project_id = (w.value->>0)::uuid, auto_off = jsonb_array_length(w.value) = 0
  from jsonb_each(was) w where x.id = w.key::uuid and jsonb_array_length(w.value) < 2;
  insert into public.thread_events (thread_id, actor_id, kind, data) values (tid, me, 'state', jsonb_strip_nulls(jsonb_build_object('project', bp, 'mail', case when only_it then mid end)));
  return jsonb_build_object('id', pid, 'ref', bp, 'name', nm);
end $$;

-- The page open now calls it with these two arguments: same name, same arguments, same answer.
create or replace function public.mail_new_project(mid uuid, project_name text default '') returns jsonb
language sql security definer set search_path = '' as $$ select crm_private.mail_project_start(mid, project_name, false) $$;
create function public.mail_new_project_one(mid uuid, project_name text default '') returns jsonb
language sql security definer set search_path = '' as $$ select crm_private.mail_project_start(mid, project_name, true) $$;

revoke all on function crm_private.mail_fits(uuid), crm_private.mail_project_start(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.mail_thread_remind(uuid, timestamptz, int), public.mail_new_project_one(uuid, text) from public, anon;
grant execute on function public.mail_thread_remind(uuid, timestamptz, int), public.mail_new_project_one(uuid, text) to authenticated;
