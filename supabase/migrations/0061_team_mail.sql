-- Mail as a team inbox (comprehensive test 29.11.2026: C1 read/unread, C5 who answers a thread and "someone is
-- already replying", C2/C11 the mailbox's own state). Additive only: new columns, two tables, one trigger.
--   * mail_reads: who opened which email in the CRM (per person). Unread = no row of yours; mails the CRM had before
--     0061 count as read (mail_read_from), so the inbox does not start with 230 bold emails.
--   * mail_messages.assignee_id: who answers this email (a thread's owner is the assignee of its latest email);
--     the new assignee is told (a notification), changes go to crm_log like the project of a mail.
--   * mail_messages.seen_in_mailbox / answered_in_mailbox / in_mailbox / flags_at: what Zimbra says about the email,
--     read by mail-sync with UID FETCH (FLAGS) and UID SEARCH ALL on a mailbox opened with EXAMINE (read only):
--     read or answered in the webmail, or no longer in that folder (moved or deleted there).
--   * mail_replying: "Kate is writing a reply" — who has a reply open on a thread, refreshed while the window is open.

alter table public.mail_messages
  add column if not exists assignee_id uuid references public.profiles (id) on delete set null,
  add column if not exists seen_in_mailbox boolean,
  add column if not exists answered_in_mailbox boolean,
  add column if not exists in_mailbox boolean,
  add column if not exists flags_at timestamptz;
-- The team sets who answers (RLS "mail staff update" keeps it to staff); the Zimbra state is written by mail-sync alone.
grant update (assignee_id) on public.mail_messages to authenticated;
create index if not exists mail_messages_assignee on public.mail_messages (assignee_id) where assignee_id is not null;

create table if not exists public.mail_reads (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  message_id uuid not null references public.mail_messages (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, message_id)
);
alter table public.mail_reads enable row level security;
drop policy if exists "mail reads staff see" on public.mail_reads;
create policy "mail reads staff see" on public.mail_reads for select to authenticated using (public.is_staff());
drop policy if exists "mail reads own" on public.mail_reads;
create policy "mail reads own" on public.mail_reads for insert to authenticated with check (public.is_staff() and user_id = auth.uid());
drop policy if exists "mail reads own delete" on public.mail_reads;
create policy "mail reads own delete" on public.mail_reads for delete to authenticated using (public.is_staff() and user_id = auth.uid());
revoke all on public.mail_reads from anon;
grant select, insert, delete on public.mail_reads to authenticated;

-- Emails the CRM held before this migration count as read for everyone.
create or replace function public.mail_read_from() returns timestamptz language sql immutable as $$ select timestamptz '2026-11-29 14:00:00+00' $$;
grant execute on function public.mail_read_from() to authenticated;

create table if not exists public.mail_replying (
  thread_key text not null,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  at timestamptz not null default now(),
  primary key (thread_key, user_id)
);
alter table public.mail_replying enable row level security;
drop policy if exists "mail replying staff see" on public.mail_replying;
create policy "mail replying staff see" on public.mail_replying for select to authenticated using (public.is_staff());
drop policy if exists "mail replying own" on public.mail_replying;
create policy "mail replying own" on public.mail_replying for all to authenticated using (public.is_staff() and user_id = auth.uid()) with check (public.is_staff() and user_id = auth.uid());
revoke all on public.mail_replying from anon;
grant select, insert, update, delete on public.mail_replying to authenticated;

-- A new assignee hears about it (not when you take an email yourself); the change is in the project's history.
create or replace function public.on_mail_assignee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.assignee_id is not null and new.assignee_id is distinct from old.assignee_id and new.assignee_id is distinct from auth.uid() then
    insert into public.notifications (user_id, project_id, type, title, body)
    values (new.assignee_id, new.project_id, 'mail_assigned',
            'An email for you to answer: ' || left(coalesce(nullif(new.subject, ''), '(no subject)'), 160),
            concat_ws(' · ', nullif(new.from_name, ''), new.from_addr));
  end if;
  return new;
end $$;
revoke execute on function public.on_mail_assignee() from public, anon, authenticated;
drop trigger if exists mail_assignee_notify on public.mail_messages;
create trigger mail_assignee_notify after update of assignee_id on public.mail_messages
  for each row execute function public.on_mail_assignee();
drop trigger if exists crm_log_mail_assignee on public.mail_messages;
create trigger crm_log_mail_assignee after update of assignee_id on public.mail_messages
  for each row execute function public.crm_log_change('project_id', 'mail', 'id', 'assignee_id');
