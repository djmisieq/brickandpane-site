-- "Waiting for us": the state of every email conversation, kept by the server (brickandpane-docs/docs/SYSTEM-CRM-POCZTA.md,
-- points 1 and 2). Nobody picks a state: it follows from who wrote last. Additive only: three tables, one empty column
-- on mail_messages, functions and triggers; no existing email is rewritten.
--   * ball = us:       a client (or a supplier) wrote and has had no full answer. Due one UK working day later.
--   * ball = client:   our last full answer went to them.      * ball = supplier: we wrote to a supplier; 3 working days.
--   * A full answer:   a file is attached, or the person ticked "this is the full answer" (full_reply). Anything else is
--                      an acknowledgement: the conversation stays with us, reason "promised".
--   * Emails sent before this migration count as full answers, so the queue does not start with old correspondence.
--   * The team's own emails, automatic replies and newsletters change nothing. A bounce (5xx) brings it back to us.
--   * "No reply needed" is handled_at (0053), as before; a new email opens the conversation again by itself.

alter table public.mail_messages add column full_reply boolean;
comment on column public.mail_messages.full_reply is 'Ours: the person said this email is the full answer, not an acknowledgement (0078).';
create index mail_messages_in_reply_to on public.mail_messages (in_reply_to) where in_reply_to is not null;

-- The key is a hash and no subject or address is kept here: this table goes out on the live channel.
create table public.mail_threads (
  id uuid primary key default gen_random_uuid(),
  thread_key text not null unique,
  ball text check (ball in ('us', 'client', 'supplier')),
  reason text not null default '' check (reason in ('', 'new', 'promised', 'supplier_replied', 'bounced')),
  ball_since timestamptz,
  due_at timestamptz,
  last_inbound_at timestamptz,
  last_substantive_out_at timestamptz,
  closed_no_reply boolean not null default false,
  snooze_until timestamptz,
  snoozed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mail_threads_ball on public.mail_threads (ball, due_at);

create table public.mail_thread_messages (
  message_id uuid primary key references public.mail_messages (id) on delete cascade,
  thread_id uuid not null references public.mail_threads (id) on delete cascade
);
create index mail_thread_messages_thread on public.mail_thread_messages (thread_id);

create table public.thread_events (
  id bigint generated always as identity primary key,
  thread_id uuid not null references public.mail_threads (id) on delete cascade,
  at timestamptz not null default now(),
  actor_id uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('state', 'snoozed', 'woken', 'full_reply')),
  data jsonb not null default '{}'
);
create index thread_events_thread on public.thread_events (thread_id, at desc);

-- When the queue started: our emails sent before it count as full answers.
create table crm_private.mail_queue_start (only_row boolean primary key default true check (only_row), at timestamptz not null default now());
insert into crm_private.mail_queue_start default values;

alter table public.mail_threads enable row level security;
alter table public.mail_thread_messages enable row level security;
alter table public.thread_events enable row level security;
alter table crm_private.mail_queue_start enable row level security;
revoke all on public.mail_threads, public.mail_thread_messages, public.thread_events, crm_private.mail_queue_start from public, anon, authenticated;

-- ---------- UK working days (England and Wales) ----------
create function crm_private.uk_bank_holiday(d date) returns boolean
language plpgsql immutable set search_path = '' as $$
declare y int := extract(year from d)::int; dow int := extract(isodow from d)::int; md text := to_char(d, 'MM-DD');
  a int; b int; c int; dd int; e int; g int; h int; i int; k int; l int; m int; easter date;
begin
  if dow >= 6 then return false; end if; -- a weekend is not a working day anyway; its substitute day is below
  if md = '01-01' or (dow = 1 and md in ('01-02', '01-03')) then return true; end if;
  -- Christmas and Boxing Day, or the next weekdays when they fall on a weekend.
  if md in ('12-25', '12-26') or (md = '12-27' and dow in (1, 2)) or (md = '12-28' and dow in (1, 2)) then return true; end if;
  if dow = 1 and (md between '05-01' and '05-07' or md between '05-25' and '05-31' or md between '08-25' and '08-31') then return true; end if;
  a := y % 19; b := y / 100; c := y % 100; dd := b / 4; e := b % 4; g := (8 * b + 13) / 25; h := (19 * a + b - dd - g + 15) % 30;
  i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 19 * l) / 433;
  easter := make_date(y, (h + l - 7 * m + 90) / 25, (h + l - 7 * m + 33 * ((h + l - 7 * m + 90) / 25) + 19) % 32);
  return d in (easter - 2, easter + 1);
end $$;

create function crm_private.uk_working_day(d date) returns boolean
language sql immutable set search_path = '' as $$ select extract(isodow from d) < 6 and not crm_private.uk_bank_holiday(d) $$;

-- n working days later at the same time of day, within 9:00-17:00 in London. An email after 17:00 or on a day off is
-- due at the end of the next working day (Friday evening: Monday 17:00).
create function crm_private.uk_due(since timestamptz, n int) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare l timestamp := since at time zone 'Europe/London'; d date := l::date; t time := l::time; left_n int := n;
begin
  if since is null then return null; end if;
  t := case when not crm_private.uk_working_day(d) or t > time '17:00' then time '17:00' when t < time '09:00' then time '09:00' else t end;
  while left_n > 0 loop
    d := d + 1;
    if crm_private.uk_working_day(d) then left_n := left_n - 1; end if;
  end loop;
  return (d + t) at time zone 'Europe/London';
end $$;

-- ---------- what one email means ----------
create function crm_private.mail_external(addrs text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct lower(a)), '{}') from unnest(addrs) a where a like '%@%' and lower(a) not like '%@brickandpane.co.uk'
$$;

-- Direction as store-supabase.js listMail() reads it (BP-MAIL-01): older rows marked every email of ours as outgoing.
create function crm_private.mail_is_out(from_addr text, box text, folder text, rcpts text[]) returns boolean
language sql immutable set search_path = '' as $$
  select lower(from_addr) = lower(box) or folder = 'CRM' or folder ~* 'sent|wys[lł]ane'
    or (lower(from_addr) like '%@brickandpane.co.uk' and cardinality(crm_private.mail_external(rcpts)) > 0)
$$;

create function crm_private.mail_supplier(addrs text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.mail_contacts c, unnest(addrs) a where c.kind = 'supplier' and (a = c.match or (c.match like '@%' and a like '%' || c.match)))
    or exists (select 1 from public.companies co left join public.people pe on pe.company_id = co.id
               where co.kind = 'supplier' and (lower(trim(co.email)) = any (addrs) or lower(trim(pe.email)) = any (addrs)))
$$;

-- The emails of a conversation as the rules see them. The team's own emails and automatic ones are left out.
create function crm_private.mail_thread_facts(tid uuid)
returns table (at timestamptz, seen_at timestamptz, side text, is_out boolean, bounced boolean, is_full boolean, handled boolean, answered boolean)
language sql stable security definer set search_path = '' as $$
  with m as (
    select mm.*, coalesce(mm.sent_at, mm.created_at) as t, coalesce(mm.classification_headers, '{}'::jsonb) as h,
           crm_private.mail_is_out(mm.from_addr, a.address, mm.folder, mm.to_addrs || mm.cc_addrs) as o, s.at as start_at
    from public.mail_thread_messages x join public.mail_messages mm on mm.id = x.message_id
    join public.mail_accounts a on a.id = mm.account_id cross join crm_private.mail_queue_start s
    where x.thread_id = tid and not mm.dismissed
  ), n as (
    select m.*, crm_private.mail_external(case when m.o then m.to_addrs || m.cc_addrs else array[m.from_addr] end) as others,
      not m.o and m.t >= m.start_at and m.from_addr ~* '^(mailer-daemon|postmaster)@' and m.body_text ~ '(^|\D)5(\d\d[ -]|\.\d{1,3}\.\d{1,3})' as b,
      not m.o and (m.from_addr ~* '(^|[._-])(no-?reply|do-?not-?reply|newsletter|news|mailer|postmaster|notifications?|marketing|bounce)([._-]|@)'
        or lower(coalesce(m.h->>'auto-submitted', 'no')) !~ '^no\M' or m.h ? 'x-autoreply' or m.h ? 'list-id'
        or lower(coalesce(m.h->>'precedence', '')) in ('bulk', 'list', 'junk', 'auto_reply')) as auto
    from m
  )
  select n.t, n.created_at, case when crm_private.mail_supplier(n.others) then 'supplier' else 'client' end, n.o, n.b,
    n.o and (coalesce(n.full_reply, false) or n.t < n.start_at
      or exists (select 1 from jsonb_array_elements(n.attachments) f where not coalesce((f->>'inline')::boolean, false))),
    n.handled_at is not null, coalesce(n.answered_in_mailbox, false)
  from n where n.b or (not n.auto and cardinality(n.others) > 0)
$$;

-- ---------- the state ----------
create function crm_private.mail_thread_refresh(tid uuid, quiet boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mail_threads; n public.mail_threads; hit record; settled record;
begin
  select * into t from public.mail_threads where id = tid for update;
  if not found then return; end if;
  n := t; n.ball := null; n.reason := ''; n.ball_since := null; n.due_at := null; n.closed_no_reply := false;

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
      if not settled.is_out and settled.handled then n.closed_no_reply := true;
      else n.ball := settled.side; n.ball_since := settled.at; n.due_at := case when settled.side = 'supplier' then crm_private.uk_due(settled.at, 3) end; end if;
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
    last_substantive_out_at = n.last_substantive_out_at, closed_no_reply = n.closed_no_reply, snooze_until = n.snooze_until, snoozed_at = n.snoozed_at, updated_at = now()
  where x.id = tid;
  if not quiet and (n.ball, n.reason, n.closed_no_reply) is distinct from (t.ball, t.reason, t.closed_no_reply) then
    insert into public.thread_events (thread_id, actor_id, kind, data)
    values (tid, auth.uid(), 'state', jsonb_build_object('from', t.ball, 'to', n.ball, 'reason', n.reason, 'closed', n.closed_no_reply));
  end if;
end $$;

-- Which conversation an email belongs to: the one it answers (In-Reply-To, then References, or the original of a
-- bounce); else the same subject with the same other side (mail_thread_key, 0059); else its own.
create function crm_private.mail_thread_attach(mid uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare m record; tid uuid; k text; answers text[]; child record;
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
    insert into public.mail_threads (thread_key) values (k) on conflict (thread_key) do nothing;
    select x.id into tid from public.mail_threads x where x.thread_key = k;
  end if;
  insert into public.mail_thread_messages (message_id, thread_id) values (mid, tid);

  -- The answer can be read before the email it answers (another mailbox): the two conversations become one.
  if m.message_id is not null then
    for child in select distinct x.thread_id as id from public.mail_messages c join public.mail_thread_messages x on x.message_id = c.id
                 where c.in_reply_to = m.message_id and x.thread_id <> tid loop
      update public.mail_threads a set snooze_until = coalesce(a.snooze_until, b.snooze_until), snoozed_at = coalesce(a.snoozed_at, b.snoozed_at)
      from public.mail_threads b where a.id = tid and b.id = child.id;
      update public.mail_thread_messages set thread_id = tid where thread_id = child.id;
      update public.thread_events set thread_id = tid where thread_id = child.id;
      delete from public.mail_threads where id = child.id;
    end loop;
  end if;
  return tid;
end $$;

-- Every email the CRM already has, oldest first; then the state of each conversation.
do $$
declare r record;
begin
  for r in select id from public.mail_messages order by coalesce(sent_at, created_at), id loop perform crm_private.mail_thread_attach(r.id); end loop;
  for r in select id from public.mail_threads loop perform crm_private.mail_thread_refresh(r.id, true); end loop;
  if (select count(*) from public.mail_messages) <> (select count(*) from public.mail_thread_messages) then raise exception 'mail queue: an email has no conversation'; end if;
end $$;

-- ---------- kept up to date ----------
-- A problem here never stops the sync or a click: the email is kept, and the screen falls back to "who wrote last".
create function crm_private.mail_thread_on_mail() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform crm_private.mail_thread_refresh(crm_private.mail_thread_attach(new.id));
  return null;
exception when others then
  raise warning 'mail queue skipped: %', sqlerrm;
  return null;
end $$;
create trigger mail_queue_new after insert on public.mail_messages for each row execute function crm_private.mail_thread_on_mail();
create trigger mail_queue_change after update of handled_at, answered_in_mailbox, dismissed, full_reply on public.mail_messages for each row
  when ((old.handled_at, old.answered_in_mailbox, old.dismissed, old.full_reply) is distinct from (new.handled_at, new.answered_in_mailbox, new.dismissed, new.full_reply))
  execute function crm_private.mail_thread_on_mail();

-- An address became a supplier's, or stopped being one: its conversations change sides.
create function crm_private.mail_queue_on_contact() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; w jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; addrs text[]; r record;
begin
  if tg_table_name = 'mail_contacts' then
    if 'supplier' not in (coalesce(o->>'kind', ''), coalesce(w->>'kind', '')) then return null; end if;
    addrs := array[o->>'match', w->>'match'];
  elsif tg_table_name = 'people' then
    addrs := array[o->>'email', w->>'email'];
  else
    addrs := array[o->>'email', w->>'email'] || array(select p.email from public.people p where p.company_id = coalesce(w->>'id', o->>'id')::uuid);
  end if;
  select coalesce(array_agg(distinct lower(trim(a))), '{}') into addrs from unnest(addrs) a where trim(a) like '%@%';
  if cardinality(addrs) = 0 then return null; end if;
  for r in select distinct x.thread_id as id from public.mail_thread_messages x join public.mail_messages m on m.id = x.message_id
           cross join lateral unnest(array[m.from_addr] || m.to_addrs || m.cc_addrs) y
           where lower(y) = any (addrs) or exists (select 1 from unnest(addrs) d where d like '@%' and lower(y) like '%' || d) loop
    perform crm_private.mail_thread_refresh(r.id);
  end loop;
  return null;
exception when others then
  raise warning 'mail queue skipped: %', sqlerrm;
  return null;
end $$;
create trigger mail_queue_contact after insert or delete or update of match, kind on public.mail_contacts for each row execute function crm_private.mail_queue_on_contact();
create trigger mail_queue_company after insert or delete or update of kind, email on public.companies for each row execute function crm_private.mail_queue_on_contact();
create trigger mail_queue_person after insert or delete or update of email, company_id on public.people for each row execute function crm_private.mail_queue_on_contact();

-- ---------- for the CRM's screen (staff only) ----------
-- A conversation is mine to see when one of its emails is in a mailbox I may read (0075).
create function crm_private.mail_thread_visible(tid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_staff() and exists (select 1 from public.mail_thread_messages x join public.mail_messages m on m.id = x.message_id
    join public.mail_accounts a on a.id = m.account_id where x.thread_id = tid and public.mail_box_visible(a.address))
$$;
create policy "mail threads staff read" on public.mail_threads for select to authenticated using (crm_private.mail_thread_visible(id));
grant select on public.mail_threads to authenticated;

-- The state of the emails on the screen, by email.
create function public.mail_states(ids uuid[])
returns table (message_id uuid, thread_id uuid, ball text, reason text, ball_since timestamptz, due_at timestamptz, closed boolean, snooze_until timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.message_id, t.id, t.ball, t.reason, t.ball_since, t.due_at, t.closed_no_reply, case when t.snooze_until > now() then t.snooze_until end
  from public.mail_thread_messages x join public.mail_threads t on t.id = x.thread_id
  where public.is_staff() and x.message_id = any (ids)
$$;

-- Emails of the conversations that wait for us or are put off, however old: the list on the screen holds the newest
-- emails only, and nobody may drop out of the queue by waiting too long.
create function public.mail_waiting()
returns table (id uuid, account text, folder text, direction text, from_addr text, from_name text, to_addrs text[],
               cc_addrs text[], subject text, sent_at timestamptz, body_text text, attachments jsonb, too_large boolean,
               message_id text, in_reply_to text, dismissed boolean, manual_project uuid, projects uuid[])
language sql stable security definer set search_path = '' as $$
  select l.* from public.mail_list(null, false, 3000) l
  join public.mail_thread_messages x on x.message_id = l.id join public.mail_threads t on t.id = x.thread_id
  where t.ball = 'us' or t.snooze_until > now()
$$;

create function public.mail_thread_snooze(tid uuid, until timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not crm_private.mail_thread_visible(tid) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  if until is not null and (until <= now() or until > now() + interval '1 year') then raise exception 'Choose a day in the next 12 months.'; end if;
  update public.mail_threads set snooze_until = until, snoozed_at = case when until is not null then now() end, updated_at = now() where id = tid;
  insert into public.thread_events (thread_id, actor_id, kind, data)
  values (tid, auth.uid(), case when until is null then 'woken' else 'snoozed' end, jsonb_strip_nulls(jsonb_build_object('until', until)));
end $$;

-- "This was the full answer", for an email sent without the tick (from Zimbra there is none).
create function public.mail_full_reply(mid uuid, on_off boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare tid uuid;
begin
  select x.thread_id into tid from public.mail_thread_messages x where x.message_id = mid;
  if tid is null or not crm_private.mail_thread_visible(tid) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  update public.mail_messages m set full_reply = on_off from public.mail_accounts a
  where m.id = mid and a.id = m.account_id and crm_private.mail_is_out(m.from_addr, a.address, m.folder, m.to_addrs || m.cc_addrs);
  if not found then raise exception 'Only an email we sent can be the full answer.'; end if;
  insert into public.thread_events (thread_id, actor_id, kind, data) values (tid, auth.uid(), 'full_reply', jsonb_build_object('on', on_off));
end $$;

create function public.mail_thread_log(tid uuid) returns table (at timestamptz, actor text, kind text, data jsonb)
language sql stable security definer set search_path = '' as $$
  select e.at, coalesce(p.full_name, ''), e.kind, e.data from public.thread_events e left join public.profiles p on p.id = e.actor_id
  where e.thread_id = tid and crm_private.mail_thread_visible(tid) order by e.at desc, e.id desc limit 50
$$;

revoke all on all functions in schema crm_private from public, anon;
revoke all on function crm_private.uk_bank_holiday(date), crm_private.uk_working_day(date), crm_private.uk_due(timestamptz, int), crm_private.mail_external(text[]),
  crm_private.mail_is_out(text, text, text, text[]), crm_private.mail_supplier(text[]), crm_private.mail_thread_facts(uuid), crm_private.mail_thread_refresh(uuid, boolean),
  crm_private.mail_thread_attach(uuid), crm_private.mail_thread_on_mail(), crm_private.mail_queue_on_contact() from authenticated;
grant execute on function crm_private.mail_thread_visible(uuid) to authenticated;
revoke all on function public.mail_states(uuid[]), public.mail_waiting(), public.mail_thread_snooze(uuid, timestamptz), public.mail_full_reply(uuid, boolean), public.mail_thread_log(uuid) from public, anon;
grant execute on function public.mail_states(uuid[]), public.mail_waiting(), public.mail_thread_snooze(uuid, timestamptz), public.mail_full_reply(uuid, boolean), public.mail_thread_log(uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mail_threads') then
    execute 'alter publication supabase_realtime add table public.mail_threads';
  end if;
end $$;
