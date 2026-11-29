-- Mail tools (final comprehensive test 29.11.2026, BP-K-58/10/60). Additive: columns, two tables, mail_list() as in 0037
-- with one more case.
--   * mail_messages.auto_off: "Unpin" — the email is on no project, and the address or keyword matching stops for it
--     (it used to come back on the project its sender belongs to). archived_at: the team's archive of an email (CRM only;
--     nothing moves in Zimbra).
--   * mail_settings: each person's signature and reply templates.
--   * mail_drafts: the email being written, kept on the server for its author (another computer, a cleared browser).

alter table public.mail_messages add column if not exists auto_off boolean not null default false,
  add column if not exists archived_at timestamptz;
grant update (auto_off, archived_at) on public.mail_messages to authenticated;

create table if not exists public.mail_settings (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  signature text not null default '' check (length(signature) <= 2000),
  templates jsonb not null default '[]' check (jsonb_typeof(templates) = 'array' and pg_column_size(templates) <= 65536),
  updated_at timestamptz not null default now()
);
alter table public.mail_settings enable row level security;
drop policy if exists "mail settings own" on public.mail_settings;
create policy "mail settings own" on public.mail_settings for all to authenticated using (public.is_staff() and user_id = auth.uid()) with check (public.is_staff() and user_id = auth.uid());
drop policy if exists "mail settings team templates" on public.mail_settings;
create policy "mail settings team templates" on public.mail_settings for select to authenticated using (public.is_staff());
revoke all on public.mail_settings from anon;
grant select, insert, update on public.mail_settings to authenticated;

create table if not exists public.mail_drafts (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 262144),
  updated_at timestamptz not null default now()
);
alter table public.mail_drafts enable row level security;
drop policy if exists "mail drafts own" on public.mail_drafts;
create policy "mail drafts own" on public.mail_drafts for all to authenticated using (public.is_staff() and user_id = auth.uid()) with check (public.is_staff() and user_id = auth.uid());
revoke all on public.mail_drafts from anon;
grant select, insert, update, delete on public.mail_drafts to authenticated;

-- mail_list() as in 0037: an unpinned email (auto_off) is on no project.
create or replace function public.mail_list(pid uuid default null, unassigned boolean default false, lim int default 100)
returns table (id uuid, account text, folder text, direction text, from_addr text, from_name text, to_addrs text[],
               cc_addrs text[], subject text, sent_at timestamptz, body_text text, attachments jsonb, too_large boolean,
               message_id text, in_reply_to text, dismissed boolean, manual_project uuid, projects uuid[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  with k as (select * from public.mail_project_addresses() where project_id is not null),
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
  )
  select m.id, m.address, m.folder, m.direction, m.from_addr, m.from_name, m.to_addrs, m.cc_addrs, m.subject, m.sent_at,
         m.body_text, m.attachments, m.too_large, m.message_id, m.in_reply_to, m.dismissed, m.project_id, m.pids
  from m
  where (pid is null or pid = any (m.pids))
    and (not unassigned or (cardinality(m.pids) = 0 and not m.dismissed))
  order by m.sent_at desc nulls last
  limit least(greatest(lim, 1), 500);
end $$;
revoke execute on function public.mail_list(uuid, boolean, int) from public, anon;
grant execute on function public.mail_list(uuid, boolean, int) to authenticated;
