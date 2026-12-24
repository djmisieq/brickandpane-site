-- Several email drafts at once: every email being written is its own draft, not one per person (0069).
--
-- A NEW TABLE, public.mail_draft_items, with an id per draft. public.mail_drafts stays as it is, because the database is
-- migrated before the page is replaced: the page of today upserts there on user_id and reads it with maybeSingle(), and
-- a second row per person, or a different key, would break it. The new page reads through mail_drafts_mine(), which takes
-- the person's old row over once and remembers which version of it was taken (crm_private.mail_drafts_moved). An old page
-- still open somewhere that writes its row again is taken over again: into the same draft while nobody has touched it in
-- the new page, else as a draft of its own. This migration changes no existing row.
--
-- Two windows, one draft: each save says which version it was made from and which windows it continues. A version written
-- by anybody else is never overwritten: the function answers {"newer": …} or {"gone": true} and the page keeps both.

create table public.mail_draft_items (
  user_id uuid not null references public.profiles (id) on delete cascade,
  id uuid not null,                 -- made in the browser, so a draft has its number before the server hears of it
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  version uuid not null,            -- of the text: a new one with every save
  writer uuid not null,             -- the window that saved it last
  updated_at timestamptz not null default now(),
  primary key (user_id, id)         -- two people never meet on one number
);
alter table public.mail_draft_items enable row level security;
create policy "mail draft items own" on public.mail_draft_items for select to authenticated using (public.is_staff() and user_id = auth.uid());
-- Written only by the functions below: they compare the versions and keep the limit.
revoke all on public.mail_draft_items from public, anon, authenticated;
grant select on public.mail_draft_items to authenticated;

create table crm_private.mail_drafts_moved (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  old_at timestamptz not null, item_id uuid not null, version uuid not null
);
alter table crm_private.mail_drafts_moved enable row level security;
revoke all on crm_private.mail_drafts_moved from public, anon, authenticated;

-- One person's drafts are changed by one call at a time (the limit, the first save, taking the old one over).
create function crm_private.mail_drafts_mine_lock() returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mail_drafts:' || me::text, 0));
  return me;
end $$;
revoke all on function crm_private.mail_drafts_mine_lock() from public, anon, authenticated;

create function public.mail_drafts_mine() returns setof public.mail_draft_items
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := crm_private.mail_drafts_mine_lock();
  prev public.mail_drafts; moved crm_private.mail_drafts_moved; ver uuid := gen_random_uuid(); item uuid; body jsonb;
begin
  select * into prev from public.mail_drafts d where d.user_id = me;
  select * into moved from crm_private.mail_drafts_moved m where m.user_id = me;
  if prev.user_id is null then
    -- The old page sent or discarded it: the copy nobody has touched here goes too.
    delete from public.mail_draft_items i where i.user_id = me and i.id = moved.item_id and i.version = moved.version;
  elsif prev.data ->> 'touched' = 'true' and prev.updated_at is distinct from moved.old_at then
    -- The number that keeps one email from going out twice (0085) goes along; an older draft gets one.
    body := jsonb_build_object('send_id', gen_random_uuid()) || prev.data;
    update public.mail_draft_items i set data = body, version = ver, updated_at = prev.updated_at
      where i.user_id = me and i.id = moved.item_id and i.version = moved.version returning i.id into item;
    if item is null then
      item := gen_random_uuid();
      insert into public.mail_draft_items (user_id, id, data, version, writer, updated_at) values (me, item, body, ver, gen_random_uuid(), prev.updated_at);
    end if;
    insert into crm_private.mail_drafts_moved as m (user_id, old_at, item_id, version) values (me, prev.updated_at, item, ver)
      on conflict (user_id) do update set old_at = excluded.old_at, item_id = excluded.item_id, version = excluded.version;
  end if;
  -- An email that has gone is no draft, even when the window closed before it could say so.
  delete from public.mail_draft_items i using public.mail_outbox o
    where i.user_id = me and o.send_state = 'sent' and o.send_id::text = i.data ->> 'send_id';
  return query select * from public.mail_draft_items i where i.user_id = me order by i.updated_at desc;
end $$;

-- base: the version this text was made from (null: a new draft). writers: the windows it continues, this one last.
-- Returns {"saved": time} | {"newer": the other version} | {"gone": true}: sent or discarded elsewhere | {"full": 30}.
create function public.mail_draft_save(draft uuid, body jsonb, ver uuid, base uuid, writers uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := crm_private.mail_drafts_mine_lock();
  most constant int := 30; stamp timestamptz := clock_timestamp(); cur public.mail_draft_items;
begin
  if draft is null or ver is null or writers[cardinality(writers)] is null or jsonb_typeof(body) is distinct from 'object' then raise exception 'This draft could not be saved.'; end if;
  if octet_length(body::text) > 1000000 then raise exception 'This draft is too long to keep on the server.'; end if;
  select * into cur from public.mail_draft_items i where i.user_id = me and i.id = draft;
  if cur.id is null then
    if base is not null then return jsonb_build_object('gone', true); end if;
    -- A full list refuses the new one and says so; it never drops an old one in silence.
    if (select count(*) from public.mail_draft_items i where i.user_id = me) >= most then return jsonb_build_object('full', most); end if;
    insert into public.mail_draft_items (user_id, id, data, version, writer, updated_at) values (me, draft, body, ver, writers[cardinality(writers)], stamp);
  elsif coalesce(cur.version = base, false) or coalesce(cur.writer = any (writers), false) then
    update public.mail_draft_items i set data = body, version = ver, writer = writers[cardinality(writers)], updated_at = stamp where i.user_id = me and i.id = draft;
  else
    return jsonb_build_object('newer', to_jsonb(cur) - 'user_id');
  end if;
  return jsonb_build_object('saved', stamp);
end $$;

-- Sent or discarded. False: another window has written a newer version since, and that one stays.
create function public.mail_draft_remove(draft uuid, base uuid, writers uuid[]) returns boolean
language plpgsql security definer set search_path = '' as $$
declare me uuid := crm_private.mail_drafts_mine_lock(); cur public.mail_draft_items;
begin
  select * into cur from public.mail_draft_items i where i.user_id = me and i.id = draft;
  if cur.id is null then return true; end if;
  if not (coalesce(cur.version = base, false) or coalesce(cur.writer = any (writers), false)) then return false; end if;
  delete from public.mail_draft_items i where i.user_id = me and i.id = draft;
  -- The old row this draft came from goes with it, as when the old page discards: an old page must not offer it again.
  delete from public.mail_drafts d using crm_private.mail_drafts_moved m
    where d.user_id = me and m.user_id = me and m.item_id = draft and d.updated_at = m.old_at;
  return true;
end $$;

revoke all on function public.mail_drafts_mine(), public.mail_draft_save(uuid, jsonb, uuid, uuid, uuid[]), public.mail_draft_remove(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.mail_drafts_mine(), public.mail_draft_save(uuid, jsonb, uuid, uuid, uuid[]), public.mail_draft_remove(uuid, uuid, uuid[]) to authenticated;
