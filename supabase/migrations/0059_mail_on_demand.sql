-- Mail in the CRM without copies of the attachments (owner, 29.11.2026: "bez dublowania załączników"). Additive only:
-- new columns, one new table, new functions and an index; no existing row or file is changed or deleted.
--   * mail_messages.attachments, from now on: [{name, type, size, part, enc, cid?, inline?, path: null}] for a mail
--     read from Zimbra (part = MIME section; the bytes stay in the mailbox and mail-attachment fetches them with
--     BODY.PEEK when opened); [{kind: 'mail', message_id, index | kind: 'doc', document_id, name, type, size}] for a
--     mail sent from the CRM (references, no copy). Older rows keep {name, type, size, path} with their files in
--     mail-files, which still open.
--   * mail_outbox: what a sent mail was forwarding, the references of its files, and the copy in Zimbra's "Sent"
--     (the one write to a mailbox the owner allowed, 29.11.2026: IMAP APPEND by mail-send after the SMTP send).
--   * mail_fetch_log: who opened which attachment, for the hourly limit of mail-attachment. The function's alone.
--   * mail_folders(), mail_threads(), mail_thread(): the CRM's mail view by mailbox and folder, in threads. Staff only.

comment on column public.mail_messages.attachments is
  'Read from Zimbra: [{name,type,size,part,enc,cid?,inline?,path:null}] (bytes stay in the mailbox; older rows: path in mail-files). Sent from the CRM: [{kind:mail,message_id,index|kind:doc,document_id,name,type,size}].';

alter table public.mail_outbox
  add column if not exists forward_of uuid references public.mail_messages (id) on delete set null,
  add column if not exists attachments jsonb not null default '[]',
  add column if not exists appended_to text,
  add column if not exists append_error text;

create table if not exists public.mail_fetch_log (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  message_id uuid,
  idx int,
  at timestamptz not null default now()
);
create index if not exists mail_fetch_log_user_at on public.mail_fetch_log (user_id, at desc);
alter table public.mail_fetch_log enable row level security;
revoke all on public.mail_fetch_log from anon, authenticated;

-- One conversation: the subject without "Re:/Fwd:/Odp:" and the other side of it (who wrote to us, or whom we wrote
-- to), as js/portal/mail.js threads() does it.
create or replace function public.mail_thread_key(subject text, direction text, from_addr text, to_addrs text[])
returns text language sql immutable as $$
  select btrim(lower(regexp_replace(regexp_replace(coalesce(subject, ''), '^\s*((re|fw|fwd|aw|odp|pd|wg)\s*(\[\d+\])?\s*:\s*)+', '', 'i'), '\s+', ' ', 'g')))
    || '|' || lower(coalesce(case when direction = 'out' then to_addrs[1] else from_addr end, ''))
$$;
create index if not exists mail_messages_thread on public.mail_messages (public.mail_thread_key(subject, direction, from_addr, to_addrs));

-- Mailboxes and their folders with how much mail the CRM has of each ("CRM" = sent from the CRM).
create or replace function public.mail_folders()
returns table (account text, folder text, n int, last_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  select x.address, x.f, coalesce(count(mm.id), 0)::int, max(mm.sent_at)
  from (select a.id, a.address, unnest(a.folders || array['CRM']) f from public.mail_accounts a where a.enabled
        union select a.id, a.address, mm2.folder from public.mail_messages mm2 join public.mail_accounts a on a.id = mm2.account_id) x
  left join public.mail_messages mm on mm.account_id = x.id and mm.folder = x.f and not mm.dismissed
  group by x.address, x.f
  order by x.address, (x.f <> 'INBOX'), x.f;
end $$;

-- Threads, newest first, a page at a time (before_at = last_at of the last thread shown). A thread is listed when one
-- of its mails is in the mailbox / folder and matches every word of q; its numbers count all its mails.
create or replace function public.mail_threads(account_addr text default null, folder_name text default null, q text default null,
                                               lim int default 50, before_at timestamptz default null)
returns table (thread_key text, subject text, last_at timestamptz, n int, last_id uuid, last_direction text, last_from_addr text,
               last_from_name text, snippet text, attachments_n int, waiting boolean, accounts text[], folders text[], message_ids uuid[])
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  with m as (
    select mm.id, mm.subject, mm.direction, mm.from_addr, mm.from_name, mm.to_addrs, mm.cc_addrs, mm.body_text, mm.attachments,
           mm.folder, coalesce(mm.sent_at, mm.created_at) as at, a.address,
           public.mail_thread_key(mm.subject, mm.direction, mm.from_addr, mm.to_addrs) as k
    from public.mail_messages mm join public.mail_accounts a on a.id = mm.account_id
    where not mm.dismissed
  ),
  words as (select w from unnest(regexp_split_to_array(lower(btrim(coalesce(mail_threads.q, ''))), '\s+')) w where w <> ''),
  hit as (
    select distinct m.k from m
    where (mail_threads.account_addr is null or m.address = lower(mail_threads.account_addr))
      and (mail_threads.folder_name is null or m.folder = mail_threads.folder_name)
      and not exists (select 1 from words where position(words.w in lower(concat_ws(' ', m.subject, m.from_name, m.from_addr,
            array_to_string(m.to_addrs, ' '), array_to_string(m.cc_addrs, ' '), left(m.body_text, 20000)))) = 0)
  ),
  g as (
    select m.k, (array_agg(m.id order by m.at desc))[1] as lid, count(*)::int as cnt, max(m.at) as lat,
           coalesce(sum(jsonb_array_length(m.attachments)), 0)::int as att,
           array_agg(distinct m.address) as accts, array_agg(distinct m.folder) as flds, array_agg(m.id order by m.at desc) as ids
    from m where m.k in (select hit.k from hit) group by m.k
  )
  select g.k, l.subject, g.lat, g.cnt, g.lid, l.direction, l.from_addr, l.from_name,
         left(btrim(regexp_replace(l.body_text, '\s+', ' ', 'g')), 200), g.att,
         (l.direction = 'in' and l.handled_at is null), g.accts, g.flds, g.ids
  from g join public.mail_messages l on l.id = g.lid
  where mail_threads.before_at is null or g.lat < mail_threads.before_at
  order by g.lat desc
  limit least(greatest(coalesce(mail_threads.lim, 50), 1), 200);
end $$;

-- Every mail of one thread, oldest first: by its key, or by the id of one of its mails.
create or replace function public.mail_thread(k text)
returns table (id uuid, account text, folder text, direction text, from_addr text, from_name text, to_addrs text[], cc_addrs text[],
               subject text, sent_at timestamptz, body_text text, attachments jsonb, too_large boolean, message_id text,
               in_reply_to text, dismissed boolean, manual_project uuid, handled_at timestamptz, thread_key text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare key text := mail_thread.k;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  if key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select public.mail_thread_key(mm.subject, mm.direction, mm.from_addr, mm.to_addrs) into key from public.mail_messages mm where mm.id = key::uuid;
  end if;
  return query
  select mm.id, a.address, mm.folder, mm.direction, mm.from_addr, mm.from_name, mm.to_addrs, mm.cc_addrs, mm.subject, mm.sent_at,
         mm.body_text, mm.attachments, mm.too_large, mm.message_id, mm.in_reply_to, mm.dismissed, mm.project_id, mm.handled_at, key
  from public.mail_messages mm join public.mail_accounts a on a.id = mm.account_id
  where public.mail_thread_key(mm.subject, mm.direction, mm.from_addr, mm.to_addrs) = key
  order by mm.sent_at asc nulls first
  limit 200;
end $$;

revoke execute on function public.mail_folders() from public, anon;
revoke execute on function public.mail_threads(text, text, text, int, timestamptz) from public, anon;
revoke execute on function public.mail_thread(text) from public, anon;
grant execute on function public.mail_folders() to authenticated;
grant execute on function public.mail_threads(text, text, text, int, timestamptz) to authenticated;
grant execute on function public.mail_thread(text) to authenticated;
