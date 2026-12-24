-- The Spam queue (brickandpane-docs/docs/SYSTEM-CRM-POCZTA.md, point 3). Spam is a decision about a sender, made by a
-- person and never by the system: every email from that address goes to Spam, those here and those still to come.
--   * It can be taken back at any time ("Not spam"): all their emails return to where they were. Nothing is deleted,
--     here or in the mailbox. The queue shows the last 30 days; older ones stay findable and can still be brought back.
--   * Somebody we know can not be marked: a client, a supplier, a contact, a person or company in the CRM, an enquiry
--     from the website, or anyone we have ever written to. A blocked sender who becomes one of these comes in normally.
--   * An email on a project (by hand or by a site name in its subject) never goes to Spam.
--   * An email in Spam is also "dismissed" (0035), so the queues, the search, the counters and the reminders skip it.
-- Additive: one table, one empty column, new functions; mail_waiting() of 0078 replaced with one condition more.

create table public.mail_spam_senders (
  addr text primary key check (addr = lower(addr) and addr like '%_@_%' and length(addr) <= 320),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null
);
alter table public.mail_spam_senders enable row level security;
revoke all on public.mail_spam_senders from public, anon, authenticated;

alter table public.mail_messages add column spam_at timestamptz;
comment on column public.mail_messages.spam_at is 'In Spam since then, because of its sender (0081). Set only by mail_mark_spam(), mail_not_spam() and the arrival of an email.';
create index mail_messages_spam on public.mail_messages (spam_at) where spam_at is not null;

-- Us, the robots that report a failed delivery, and everyone the CRM knows or has written to.
create function crm_private.mail_known_sender(a text) returns boolean
language sql stable security definer set search_path = '' as $$
  select a like '%@brickandpane.co.uk' or a ~ '^(mailer-daemon|postmaster)@'
    or exists (select 1 from public.mail_project_addresses() k where lower(k.addr) = a or (k.addr like '@%' and a like '%' || lower(k.addr)))
    or exists (select 1 from public.people p where lower(trim(p.email)) = a)
    or exists (select 1 from public.companies c where lower(trim(c.email)) = a)
    or exists (select 1 from public.mail_messages m where (m.to_addrs @> array[a] or m.cc_addrs @> array[a]) and lower(m.from_addr) like '%@brickandpane.co.uk')
$$;

create function crm_private.mail_on_project(pid uuid, subject text) returns boolean
language sql stable security definer set search_path = '' as $$
  select pid is not null or exists (select 1 from public.mail_keywords w where position(lower(w.keyword) in lower(coalesce(subject, ''))) > 0)
$$;

-- An email arrives from a sender marked as spam. A problem here never stops the sync: the email then comes in normally.
create function crm_private.mail_spam_on_new() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.direction = 'in' and not new.dismissed and exists (select 1 from public.mail_spam_senders s where s.addr = lower(new.from_addr))
     and not crm_private.mail_on_project(new.project_id, new.subject) and not crm_private.mail_known_sender(lower(new.from_addr)) then
    new.dismissed := true; new.spam_at := now();
  end if;
  return new;
exception when others then
  raise warning 'mail spam skipped: %', sqlerrm;
  return new;
end $$;
create trigger mail_spam_new before insert on public.mail_messages for each row execute function crm_private.mail_spam_on_new();

-- The history of each conversation says why it moved: on the change the queue has just written down (0078), or by itself.
create function crm_private.mail_spam_log(tids uuid[], on_off boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.thread_events e set data = e.data || jsonb_build_object('spam', on_off) where e.thread_id = any (tids) and e.at = now() and e.kind = 'state';
  insert into public.thread_events (thread_id, actor_id, kind, data)
  select t, auth.uid(), 'state', jsonb_build_object('spam', on_off) from unnest(tids) t
  where not exists (select 1 from public.thread_events e where e.thread_id = t and e.at = now() and e.kind = 'state');
  update public.mail_threads x set updated_at = now() where x.id = any (tids); -- a colleague's screen hears about it
end $$;

create function public.mail_mark_spam(mid uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare m record; a text; tids uuid[];
begin
  select mm.*, ac.address into m from public.mail_messages mm join public.mail_accounts ac on ac.id = mm.account_id where mm.id = mid;
  if not found or not public.is_staff() or not public.mail_box_visible(m.address) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  a := lower(m.from_addr);
  if crm_private.mail_known_sender(a) then raise exception 'We know this sender or have written to them, so their emails do not go to Spam.'; end if;
  if crm_private.mail_on_project(m.project_id, m.subject) then raise exception 'This email is on a project, so it does not go to Spam.'; end if;
  insert into public.mail_spam_senders (addr, created_by) values (a, auth.uid()) on conflict (addr) do nothing;
  with moved as (
    update public.mail_messages x set dismissed = true, spam_at = now()
    where lower(x.from_addr) = a and not x.dismissed and not crm_private.mail_on_project(x.project_id, x.subject) returning x.id
  ) select array_agg(distinct y.thread_id) into tids from moved join public.mail_thread_messages y on y.message_id = moved.id;
  perform crm_private.mail_spam_log(coalesce(tids, '{}'), true);
  return a;
end $$;

create function public.mail_not_spam(sender text) returns void
language plpgsql security definer set search_path = '' as $$
declare a text := lower(trim(sender)); tids uuid[];
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  delete from public.mail_spam_senders s where s.addr = a;
  with moved as (
    update public.mail_messages x set dismissed = false, spam_at = null where lower(x.from_addr) = a and x.spam_at is not null returning x.id
  ) select array_agg(distinct y.thread_id) into tids from moved join public.mail_thread_messages y on y.message_id = moved.id;
  perform crm_private.mail_spam_log(coalesce(tids, '{}'), false);
end $$;

-- The senders marked as spam, for the settings; the number counts only the mailboxes I may read (0075).
create function public.mail_spam_list() returns table (addr text, since timestamptz, by_name text, n int)
language sql stable security definer set search_path = '' as $$
  select s.addr, s.created_at, coalesce(p.full_name, ''),
    (select count(*)::int from public.mail_messages m join public.mail_accounts a on a.id = m.account_id
     where lower(m.from_addr) = s.addr and m.spam_at is not null and public.mail_box_visible(a.address))
  from public.mail_spam_senders s left join public.profiles p on p.id = s.created_by
  where public.is_staff() order by s.created_at desc
$$;

-- As in 0078, and the Spam of the last 30 days, so the queue is whole when the list on the screen holds the newest emails only.
create or replace function public.mail_waiting()
returns table (id uuid, account text, folder text, direction text, from_addr text, from_name text, to_addrs text[],
               cc_addrs text[], subject text, sent_at timestamptz, body_text text, attachments jsonb, too_large boolean,
               message_id text, in_reply_to text, dismissed boolean, manual_project uuid, projects uuid[])
language sql stable security definer set search_path = '' as $$
  select l.* from public.mail_list(null, false, 3000) l
  join public.mail_thread_messages x on x.message_id = l.id join public.mail_threads t on t.id = x.thread_id
  where t.ball = 'us' or t.snooze_until > now()
    or exists (select 1 from public.mail_messages s where s.id = l.id and s.spam_at > now() - interval '30 days')
$$;

revoke all on function crm_private.mail_known_sender(text), crm_private.mail_on_project(uuid, text), crm_private.mail_spam_on_new(), crm_private.mail_spam_log(uuid[], boolean) from public, anon, authenticated;
revoke all on function public.mail_mark_spam(uuid), public.mail_not_spam(text), public.mail_spam_list() from public, anon;
grant execute on function public.mail_mark_spam(uuid), public.mail_not_spam(text), public.mail_spam_list() to authenticated;
