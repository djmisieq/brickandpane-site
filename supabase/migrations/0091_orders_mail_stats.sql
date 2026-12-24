-- Orders to suppliers tied to their email, two reminders about them, and the email figures of the dashboard. Additive: two
-- columns, one table, new functions; one function replaced (run_rules of 0086). No existing order or email is changed.
--   * An order emailed from the CRM remembers that email; one sent from Zimbra is tied to it by a person. The order then
--     says when it went and whether anybody answered in that conversation. An answer never confirms an order: a person does.
--   * Two rules of run_rules() make a task, once per order: not confirmed in time, and late. Nothing is ever emailed.
--   * mail_stats(): how many conversations wait and how fast clients are answered. Numbers and staff names only.

-- ---------- 1. the email an order went with ----------
alter table public.supplier_quotes add column order_mail_id uuid references public.mail_messages (id) on delete set null, add column order_msg_ref text;
comment on column public.supplier_quotes.order_mail_id is 'The email the order was sent with (0091). Set only by order_mail_sent(), order_mail_set() and run_rules().';
comment on column public.supplier_quotes.order_msg_ref is 'Message-ID of that email when the CRM sent it: ties it later if it could not be filed at once (0091).';
create index supplier_quotes_order_mail on public.supplier_quotes (order_mail_id) where order_mail_id is not null;

-- Sent just now by the signed-in person from the CRM: the log of sent emails (0045) is the proof.
create function public.order_mail_sent(oid uuid, msg text) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.mail_outbox;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select * into b from public.mail_outbox o where o.message_id = msg and o.approved_by = auth.uid() and o.status = 'sent' order by o.created_at desc limit 1;
  if b.id is null or cardinality(crm_private.mail_external(b.to_addrs || b.cc_addrs)) = 0 then raise exception 'Choose an email we sent about this order.'; end if;
  update public.supplier_quotes q set order_msg_ref = msg, sent_on = (b.created_at at time zone 'Europe/London')::date,
    order_mail_id = (select m.id from public.mail_messages m where m.message_id = msg)
  where q.id = oid and q.po_number is not null;
  if not found then raise exception 'That order is not there.'; end if;
end $$;

-- May this email be the one the order went with: ours, in a mailbox I may read, to somebody other than the project's
-- client, and about this order (its supplier's address, its project, or its number in the subject).
create function crm_private.order_mail_fits(oid uuid, mid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.supplier_quotes q cross join public.mail_messages m join public.mail_accounts a on a.id = m.account_id
    cross join lateral (select crm_private.mail_external(m.to_addrs || m.cc_addrs) as rcpts) x
    where q.id = oid and q.po_number is not null and m.id = mid and not m.dismissed
      and crm_private.mail_is_out(m.from_addr, a.address, m.folder, m.to_addrs || m.cc_addrs)
      and exists (select 1 from unnest(x.rcpts) r where not exists (select 1 from public.mail_project_addresses() k
        where k.project_id = q.project_id and k.kind = 'client' and (k.addr = r or (k.addr like '@%' and r like '%' || k.addr))))
      and (m.project_id = q.project_id or position(lower(q.po_number) in lower(m.subject)) > 0
        or exists (select 1 from public.companies c left join public.people p on p.company_id = c.id
          where c.id = q.company_id and (lower(trim(c.email)) = any (x.rcpts) or lower(trim(p.email)) = any (x.rcpts)))
        or exists (select 1 from public.mail_contacts c, unnest(x.rcpts) r
          where c.project_id = q.project_id and c.kind = 'supplier' and (r = c.match or (c.match like '@%' and r like '%' || c.match))))
      and crm_private.mail_seen_by_me(m.id))
$$;

-- The emails to choose from, those with the order's number first.
create function public.order_mail_options(oid uuid) returns table (id uuid, sent_at timestamptz, to_addrs text[], subject text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query select m.id, m.sent_at, m.to_addrs, m.subject from public.supplier_quotes q
    join public.mail_messages m on m.sent_at > coalesce(q.ordered_at, q.created_at) - interval '60 days' and lower(m.from_addr) like '%@brickandpane.co.uk'
    where q.id = oid and crm_private.order_mail_fits(q.id, m.id)
    order by position(lower(q.po_number) in lower(m.subject)) > 0 desc, m.sent_at desc limit 30;
end $$;

-- By hand: this is the email; null takes it off, and the day it gave goes with it.
create function public.order_mail_set(oid uuid, mid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.supplier_quotes; day date;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select * into q from public.supplier_quotes s where s.id = oid for update;
  if q.id is null or q.po_number is null then raise exception 'That order is not there.'; end if;
  if mid is not null and not crm_private.order_mail_fits(oid, mid) then raise exception 'Choose an email we sent about this order.'; end if;
  select (coalesce(m.sent_at, m.created_at) at time zone 'Europe/London')::date into day from public.mail_messages m where m.id = coalesce(mid, q.order_mail_id);
  update public.supplier_quotes s set order_mail_id = mid, order_msg_ref = null,
    sent_on = case when mid is not null then day when s.sent_on = day then null else s.sent_on end
  where s.id = oid;
end $$;

-- For the orders on the screen: when the email went and the last answer in its conversation since then. Automatic
-- replies are not answers, and neither is an email from the project's own client.
create function public.order_mails(oids uuid[]) returns table (order_id uuid, mail_id uuid, sent_at timestamptz, replied_at timestamptz, bounced boolean, readable boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  select q.id, m.id, m.sent_at, r.at, coalesce(r.failed, false), crm_private.mail_seen_by_me(m.id)
  from public.supplier_quotes q join public.mail_messages m on m.id = q.order_mail_id
  left join public.mail_thread_messages x on x.message_id = m.id
  left join lateral (
    select max(f.at) filter (where not f.bounced) as at, bool_or(f.bounced) as failed
    from crm_private.mail_thread_facts(x.thread_id) f
    join public.mail_thread_messages y on y.thread_id = x.thread_id
    join public.mail_messages i on i.id = y.message_id and coalesce(i.sent_at, i.created_at) = f.at
    where not f.is_out and f.at > coalesce(m.sent_at, m.created_at)
      and not exists (select 1 from public.mail_project_addresses() k where k.project_id = q.project_id and k.kind = 'client'
        and (k.addr = lower(i.from_addr) or (k.addr like '@%' and lower(i.from_addr) like '%' || k.addr)))
  ) r on true
  where q.id = any (oids);
end $$;

revoke all on function crm_private.order_mail_fits(uuid, uuid) from public, anon, authenticated;
revoke all on function public.order_mail_sent(uuid, text), public.order_mail_options(uuid), public.order_mail_set(uuid, uuid), public.order_mails(uuid[]) from public, anon;
grant execute on function public.order_mail_sent(uuid, text), public.order_mail_options(uuid), public.order_mail_set(uuid, uuid), public.order_mails(uuid[]) to authenticated;

-- ---------- 2. two reminders about orders ----------
insert into public.automation_rules (id, active, days) values
  ('order_unconfirmed', true, 3),  -- an order sent n working days ago and not confirmed → task to chase the supplier
  ('order_late', true, 1)          -- the promised delivery day passed n days ago → task to ask when it comes
on conflict (id) do nothing;

-- Orders sent before the rules started are not chased, so the first run does not bring them all at once.
create table crm_private.order_rules_start (only_row boolean primary key default true check (only_row), at timestamptz not null default now());
insert into crm_private.order_rules_start default values;
alter table crm_private.order_rules_start enable row level security;
revoke all on crm_private.order_rules_start from public, anon, authenticated;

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

  -- An order email the CRM sent but could not file at once (0045): tied as soon as the sync has read it.
  update supplier_quotes q set order_mail_id = m.id from mail_messages m
    where q.order_mail_id is null and q.order_msg_ref is not null and m.message_id = q.order_msg_ref;

  -- 6. An order went to the supplier and nobody has confirmed it after d working days. While its conversation is in the
  -- email queue as ours (they replied, or are silent: 0079), that is the reminder and no task is made next to it.
  -- Writing to them again starts the days anew.
  select days into d from automation_rules where id = 'order_unconfirmed' and active;
  if found then
    for r in select q.id, q.po_number, q.supplier, q.project_id, p.assignee_id
      from supplier_quotes q join projects p on p.id = q.project_id cross join crm_private.order_rules_start s
      left join mail_messages m on m.id = q.order_mail_id
      left join mail_threads t on t.id = (select x.thread_id from mail_thread_messages x where x.message_id = m.id)
        and exists (select 1 from mail_thread_messages x join mail_messages y on y.id = x.message_id where x.thread_id = t.id and y.archived_at is null and not y.dismissed)
      cross join lateral (select coalesce(m.sent_at, q.sent_on::timestamp at time zone 'Europe/London') as at) o
      where q.po_number is not null and q.status = 'accepted' and q.sent_on is not null
        and q.confirmed_on is null and q.shipped_on is null and q.delivered_on is null and o.at >= s.at
        and p.archived_at is null and p.merged_into is null and not p.is_test and p.stage not in ('completed', 'closed', 'on_hold')
        and coalesce(t.ball, '') <> 'us' and not (coalesce(t.ball, '') = 'supplier' and coalesce(t.due_at <= now(), false))
        and crm_private.uk_due(greatest(o.at, case when t.ball = 'supplier' then t.ball_since end), greatest(d, 1)) <= now()
        and not exists (select 1 from automation_runs x where x.rule_id = 'order_unconfirmed' and x.object_id = q.id)
    loop
      insert into tasks (title, kind, due_on, project_id, assignee_id, rule_id, created_by)
        values ('Chase the supplier: order ' || r.po_number || ' not confirmed (' || r.supplier || ')', 'call', current_date, r.project_id, r.assignee_id, 'order_unconfirmed', null)
        returning id into tid;
      insert into automation_runs (rule_id, object_id, task_id) values ('order_unconfirmed', r.id, tid);
      n := n + 1;
    end loop;
  end if;

  -- 7. The promised delivery day passed d days ago and the order is not marked delivered. Once per order; dates that
  -- passed long ago are not dug up.
  select greatest(days, 1) into d from automation_rules where id = 'order_late' and active;
  if found then
    for r in select q.id, q.po_number, q.supplier, q.project_id, p.assignee_id
      from supplier_quotes q join projects p on p.id = q.project_id
      where q.po_number is not null and q.status = 'accepted' and q.delivered_on is null
        and q.eta <= (now() at time zone 'Europe/London')::date - d and q.eta > (now() at time zone 'Europe/London')::date - d - 14
        and p.archived_at is null and p.merged_into is null and not p.is_test and p.stage not in ('completed', 'closed', 'on_hold')
        and not exists (select 1 from automation_runs x where x.rule_id = 'order_late' and x.object_id = q.id)
    loop
      insert into tasks (title, kind, due_on, project_id, assignee_id, rule_id, created_by)
        values ('Order ' || r.po_number || ' is late: ask ' || r.supplier || ' for a delivery date', 'call', current_date, r.project_id, r.assignee_id, 'order_late', null)
        returning id into tid;
      insert into automation_runs (rule_id, object_id, task_id) values ('order_late', r.id, tid);
      n := n + 1;
    end loop;
  end if;

  return n;
end $$;

-- ---------- 3. email on the dashboard ----------
-- Minutes between two moments that fall in working time: 9:00 to 17:00 in London on UK working days, as uk_due() counts.
create function crm_private.uk_work_minutes(a timestamptz, b timestamptz) returns int
language sql stable set search_path = '' as $$
  select coalesce(sum(greatest(0, extract(epoch from least(b at time zone 'Europe/London', d + time '17:00') - greatest(a at time zone 'Europe/London', d + time '09:00'))) / 60), 0)::int
  from generate_series((a at time zone 'Europe/London')::date::timestamp, (b at time zone 'Europe/London')::date::timestamp, interval '1 day') d
  where crm_private.uk_working_day(d::date)
$$;

-- "now" counts what the queues of Email show to the same person: the newest 500 emails and everybody who waits for us.
-- An answer: from the client's first email with no full answer to our full answer, for emails that came since the queue
-- started (0078); earlier correspondence was imported, not worked here. Under 5 answers there is no median, and there is
-- no earlier period to compare with until the queue has run that long. Suppliers, spam, dismissed emails, automatic
-- replies and test projects are left out; a mailbox the person may not read is not counted.
create function public.mail_stats(days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare n int := least(greatest(coalesce(days, 30), 1), 90); start_at timestamptz; cut timestamptz; back timestamptz; res jsonb;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select q.at into start_at from crm_private.mail_queue_start q;
  cut := now() - make_interval(days => n); back := now() - make_interval(days => 2 * n);
  with l as materialized (
    select l.id, l.account, l.folder, l.from_addr, l.to_addrs || l.cc_addrs as rcpts, coalesce(l.sent_at, '-infinity') as at, l.dismissed, l.projects, x.thread_id,
      row_number() over (order by l.sent_at desc nulls last) as rn
    from public.mail_list(null, false, 3000) l join public.mail_thread_messages x on x.message_id = l.id
  ), test as materialized (
    select distinct l.thread_id from l join public.projects p on p.id = any (l.projects) where p.is_test or public.is_test_name(p.name)
  ), live as (
    -- Put off until a day: out of every queue but "Not on a project", as on the screen.
    select case when t.snooze_until > now() then null else t.ball end as ball, t.ball_since, t.due_at, bool_or(not crm_private.mail_is_out(l.from_addr, l.account, l.folder, l.rcpts)) and bool_and(cardinality(l.projects) = 0) as loose
    from l join public.mail_threads t on t.id = l.thread_id join public.mail_messages m on m.id = l.id
    where (l.rn <= 500 or t.ball = 'us') and l.thread_id not in (select test.thread_id from test)
    group by t.id having not bool_and(l.dismissed) and not bool_and(m.archived_at is not null)
  ), e as materialized (
    select c.thread_id, f.at, f.is_out, f.is_full, f.side, m.handled_at, m.from_addr, m.message_id
    from (select distinct l.thread_id from l where l.at >= greatest(back, start_at) and l.thread_id not in (select test.thread_id from test)) c
    cross join lateral crm_private.mail_thread_facts(c.thread_id) f
    join public.mail_thread_messages x on x.thread_id = c.thread_id
    -- facts puts one side of a shared email a microsecond earlier (0085)
    join public.mail_messages m on m.id = x.message_id and coalesce(m.sent_at, m.created_at) in (f.at, f.at + interval '1 microsecond')
    where not f.bounced
  ), answers as materialized (
    select distinct on (o.thread_id, q.asked) q.asked, o.at as answered, crm_private.uk_work_minutes(q.asked, o.at) as mins, o.at <= crm_private.uk_due(q.asked, 1) as in_time,
      coalesce((select b.approved_by from public.mail_outbox b where b.message_id = o.message_id and b.status = 'sent' limit 1), public.mail_box_owner(o.from_addr)) as who
    from e o cross join lateral (
      -- "No reply needed" pressed before our answer settles what came until then; pressed later it changes nothing.
      select min(i.at) as asked from e i where i.thread_id = o.thread_id and i.side = 'client' and not i.is_out and i.at < o.at and coalesce(i.handled_at > o.at, true)
        and i.at > coalesce((select max(s.at) from e s where s.thread_id = o.thread_id and s.side = 'client' and s.at < o.at
          and case when s.is_out then s.is_full else s.handled_at <= o.at end), '-infinity')
    ) q
    where o.is_out and o.is_full and o.side = 'client' and q.asked >= start_at
    order by o.thread_id, q.asked, o.at
  ), firsts as (
    select distinct on (e.thread_id) e.at, e.is_out, e.side from e order by e.thread_id, e.at, e.is_out
  ), spans as (
    select 'last' as k, cut as a, now() as b union all select 'before', back, cut where back >= start_at
  ), sums as (
    select s.k, jsonb_build_object('answers', x.n, 'minutes', case when x.n >= 5 then x.med end, 'in_time', case when x.n >= 5 then x.pct end,
      'conversations', (select count(*) from firsts f where not f.is_out and f.side = 'client' and f.at >= greatest(s.a, start_at) and f.at < s.b)) as v
    from spans s cross join lateral (
      select count(*)::int as n, round(percentile_cont(0.5) within group (order by w.mins))::int as med, round(100.0 * count(*) filter (where w.in_time) / nullif(count(*), 0))::int as pct
      from answers w where w.answered >= s.a and w.answered < s.b
    ) x
  ), people as (
    select coalesce(p.full_name, '') as name, count(*)::int as n, round(percentile_cont(0.5) within group (order by w.mins))::int as med,
      round(100.0 * count(*) filter (where w.in_time) / count(*))::int as pct
    from answers w left join public.profiles p on p.id = w.who where w.answered >= cut group by w.who, p.full_name
  )
  select jsonb_build_object('days', n, 'counted_from', start_at, 'since', greatest(cut, start_at),
    'now', (select jsonb_build_object('waiting', count(*) filter (where w.ball = 'us'), 'overdue', count(*) filter (where w.ball = 'us' and w.due_at < now()),
      'oldest_days', floor(extract(epoch from now() - min(w.ball_since) filter (where w.ball = 'us')) / 86400)::int,
      'suppliers', count(*) filter (where w.ball = 'supplier'), 'loose', count(*) filter (where w.loose)) from live w),
    'last', (select v from sums where k = 'last'), 'before', (select v from sums where k = 'before'),
    'people', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'answers', x.n, 'minutes', case when x.n >= 5 then x.med end, 'in_time', case when x.n >= 5 then x.pct end) order by x.n desc, x.name) from people x), '[]'::jsonb))
  into res;
  return res;
end $$;
revoke all on function crm_private.uk_work_minutes(timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.mail_stats(int) from public, anon;
grant execute on function public.mail_stats(int) to authenticated;
