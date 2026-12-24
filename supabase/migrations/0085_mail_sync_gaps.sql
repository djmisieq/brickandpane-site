-- Gaps found by the audit of 24.12.2026 in how email reaches the CRM. Additive: three columns, one table, three new
-- functions; two functions of 0078 replaced. No existing email or conversation is changed.
--   * Reply-To is kept, so an answer goes where the sender asked for it and not to a no-reply address.
--   * kate@ and chris@ also bring in emails of the suppliers in the CRM (not the cold contacts), the people on projects
--     and those the CRM wrote to (mail_known_addresses), and what people the CRM learns about later
--     wrote before the CRM knew them (mail_backfill remembers which addresses were already looked up).
--   * mail_accounts.last_ok_at: when a mailbox was really read. last_run_at moves on a failed run as well.
--   * A new email that only shares its subject with an old conversation starts its own (after 30 quiet days).
--   * An email to a client with a supplier in copy answers the client too.

alter table public.mail_messages add column reply_to_addrs text[] not null default '{}';
alter table public.mail_accounts add column last_ok_at timestamptz;
alter table public.mail_threads add column base_key text;
create index mail_threads_base_key on public.mail_threads (base_key) where base_key is not null;

-- The addresses whose emails kate@ and chris@ may bring in: the people and suppliers the CRM knows, and those it wrote
-- to itself. Cold contacts stay out.
create function public.mail_known_addresses() returns table (addr text)
language sql stable security definer set search_path = '' as $$
  select k.addr from public.mail_project_addresses() k
  union
  select lower(a) from public.mail_messages m, unnest(m.to_addrs || m.cc_addrs) a
  where m.folder = 'CRM' and a like '%@%' and lower(a) not like '%@brickandpane.co.uk'
  union
  select lower(btrim(x.email)) from (
    select co.email from public.companies co where co.kind = 'supplier' and co.source is distinct from 'cold'
    union all select pe.email from public.people pe join public.companies co on co.id = pe.company_id where co.kind = 'supplier' and co.source is distinct from 'cold'
    union all select pe.email from public.people pe join public.project_people pp on pp.person_id = pe.id
  ) x where x.email like '%@%' and lower(x.email) not like '%@brickandpane.co.uk'
$$;
revoke all on function public.mail_known_addresses() from public, anon, authenticated;
grant execute on function public.mail_known_addresses() to service_role;

create table public.mail_backfill (
  account_id uuid not null references public.mail_accounts (id) on delete cascade,
  addr text not null,
  done_at timestamptz not null default now(),
  primary key (account_id, addr)
);
alter table public.mail_backfill enable row level security;
revoke all on public.mail_backfill from anon, authenticated;
grant select, insert on public.mail_backfill to service_role;
comment on table public.mail_backfill is 'Addresses whose earlier emails were already looked up in a personal mailbox (0085). Service role only.';
-- What the CRM knew until today was always brought in: only addresses that become known from now on are looked up.
insert into public.mail_backfill (account_id, addr)
select a.id, k.addr from public.mail_accounts a, (select distinct addr from public.mail_known_addresses() where addr <> '') k where a.mode = 'known';

-- Whether each mailbox is being read, for every member of staff: the address and the times only, never the error text.
create function public.mail_health() returns table (address text, last_ok_at timestamptz, failing boolean)
language sql stable security definer set search_path = '' as $$
  select a.address, a.last_ok_at, a.last_error is not null from public.mail_accounts a
  where public.is_staff() and a.enabled order by a.created_at
$$;
revoke all on function public.mail_health() from public, anon;
grant execute on function public.mail_health() to authenticated;

-- ---------- what one email means: both sides of an email to a client and a supplier ----------
create or replace function crm_private.mail_thread_facts(tid uuid)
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
  ), w as (
    select n.*, crm_private.mail_supplier(n.others) as sup,
      n.o and exists (select 1 from unnest(n.others) a where not crm_private.mail_supplier(array[a])) as cli,
      -- Written to the client, the supplier only in copy: the next move is the client's.
      n.o and not crm_private.mail_supplier(crm_private.mail_external(n.to_addrs)) and cardinality(crm_private.mail_external(n.to_addrs)) > 0 as to_client
    from n
  )
  -- The side the email was not mainly written to comes a microsecond earlier, so the main one decides whose move it is.
  select w.t - case when w.sup and w.cli and (s.side = 'supplier') = w.to_client then interval '1 microsecond' else interval '0' end,
    w.created_at, s.side, w.o, w.b,
    w.o and (coalesce(w.full_reply, false) or w.t < w.start_at
      or exists (select 1 from jsonb_array_elements(w.attachments) f where not coalesce((f->>'inline')::boolean, false))),
    w.handled_at is not null, coalesce(w.answered_in_mailbox, false)
  from w cross join lateral (
    select 'supplier'::text as side where w.sup union all select 'client' where not w.sup or w.cli
  ) s
  where w.b or (not w.auto and cardinality(w.others) > 0)
$$;

-- ---------- which conversation a new email belongs to ----------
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
      update public.mail_threads a set snooze_until = coalesce(a.snooze_until, b.snooze_until), snoozed_at = coalesce(a.snoozed_at, b.snoozed_at)
      from public.mail_threads b where a.id = tid and b.id = child.id;
      update public.mail_thread_messages set thread_id = tid where thread_id = child.id;
      update public.thread_events set thread_id = tid where thread_id = child.id;
      delete from public.mail_threads where id = child.id;
    end loop;
  end if;
  return tid;
end $$;

-- ---------- an email that reached two mailboxes ----------
-- The CRM keeps it once, under the mailbox read first (0066). Whoever may see any of the mailboxes holding it sees it:
-- an email to contact@ with kate@ in copy was hidden from the others when kate@ was read first.
create function crm_private.mail_seen_by_me(mid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.mail_accounts a where public.mail_box_visible(a.address)
    and (a.id = (select m.account_id from public.mail_messages m where m.id = mid) or a.id in (select b.account_id from public.mail_message_boxes b where b.message_id = mid)))
$$;
revoke all on function crm_private.mail_seen_by_me(uuid) from public, anon, authenticated;

create or replace function public.mail_list(pid uuid default null, unassigned boolean default false, lim int default 100)
returns table (id uuid, account text, folder text, direction text, from_addr text, from_name text, to_addrs text[],
               cc_addrs text[], subject text, sent_at timestamptz, body_text text, attachments jsonb, too_large boolean,
               message_id text, in_reply_to text, dismissed boolean, manual_project uuid, projects uuid[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  with k as (select * from public.mail_project_addresses() where project_id is not null),
  vis as (select a.id from public.mail_accounts a where public.mail_box_visible(a.address)),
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
    where pid is not null or mm.account_id in (select vis.id from vis)
      or exists (select 1 from public.mail_message_boxes b where b.message_id = mm.id and b.account_id in (select vis.id from vis))
  )
  select m.id, m.address, m.folder, m.direction, m.from_addr, m.from_name, m.to_addrs, m.cc_addrs, m.subject, m.sent_at,
         m.body_text, m.attachments, m.too_large, m.message_id, m.in_reply_to, m.dismissed, m.project_id, m.pids
  from m
  where (pid is null or pid = any (m.pids))
    and (not unassigned or (cardinality(m.pids) = 0 and not m.dismissed))
  order by m.sent_at desc nulls last
  limit least(greatest(lim, 1), 3000);
end $$;

create or replace function crm_private.mail_thread_visible(tid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_staff() and exists (select 1 from public.mail_thread_messages x where x.thread_id = tid and crm_private.mail_seen_by_me(x.message_id))
$$;

create or replace function public.mail_mark_spam(mid uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare m record; a text; tids uuid[];
begin
  select mm.*, ac.address into m from public.mail_messages mm join public.mail_accounts ac on ac.id = mm.account_id where mm.id = mid;
  if not found or not public.is_staff() or not crm_private.mail_seen_by_me(mid) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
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

create or replace function public.mail_new_project(mid uuid, project_name text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m record; a text; tid uuid; me uuid := auth.uid(); client uuid; person uuid; pid uuid; nm text; bp text;
begin
  select mm.*, ac.address into m from public.mail_messages mm join public.mail_accounts ac on ac.id = mm.account_id where mm.id = mid;
  if not found or not public.is_staff() or not crm_private.mail_seen_by_me(mid) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  a := lower(m.from_addr);
  select x.thread_id into tid from public.mail_thread_messages x where x.message_id = mid;
  -- Two people on the same email: the second one waits here and is told below.
  perform 1 from public.mail_threads t where t.id = tid for update;
  if tid is null or exists (select 1 from public.mail_thread_messages x join public.mail_messages y on y.id = x.message_id where x.thread_id = tid and y.project_id is not null) then
    raise exception 'This conversation is already on a project.';
  end if;
  if a like '%@brickandpane.co.uk' or a ~ '^(mailer-daemon|postmaster)@' or crm_private.mail_supplier(array[a]) then raise exception 'A project starts from a client’s email, not from a supplier’s or our own.'; end if;
  if exists (select 1 from public.contact_requests r where lower(r.email) = a and r.project_id is null and r.status in ('new', 'replied')) then
    raise exception 'This person has sent an enquiry from the website. Make the project from it, under Enquiries: this email will join it.';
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
  from public.mail_thread_messages y where y.message_id = x.id and y.thread_id = tid and not x.dismissed;
  insert into public.thread_events (thread_id, actor_id, kind, data) values (tid, me, 'state', jsonb_build_object('project', bp));
  return jsonb_build_object('id', pid, 'ref', bp, 'name', nm);
end $$;

-- ---------- sending once, reading on ----------
-- One press of "Send" has one number: pressed again after a lost answer, the email does not go out twice.
alter table public.mail_outbox add column send_id uuid unique, add column send_state text check (send_state in ('sending', 'sent', 'refused', 'unclear'));
-- The email being downloaded right now: if the run dies on it, the next one takes its headers and text only.
alter table public.mail_folder_state add column trying_uid bigint;
