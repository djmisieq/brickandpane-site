-- Notifications that help (comprehensive test 29.11.2026, BP-K-21 and C8). Additive only: two triggers.
--   * Nobody is told about what they did themselves (the author of "New project" got a bell for it). A row for the
--     person who caused it (auth.uid()) is dropped before it is written; jobs without a signed-in user are unchanged.
--   * A new email from a project's client reaches the person who looks after that project (its assignee), once,
--     when mail-sync files it: "New email: <subject>". Mail from the team itself or with no project tells nobody.

create or replace function public.notifications_not_self() returns trigger
language plpgsql as $$
begin
  -- Security alerts (bank details changed, 0055) go to everyone, the author too.
  if auth.uid() is not null and new.user_id = auth.uid() and new.type <> 'security' then return null; end if;
  return new;
end $$;
drop trigger if exists notifications_not_self on public.notifications;
create trigger notifications_not_self before insert on public.notifications
  for each row execute function public.notifications_not_self();

create or replace function public.on_mail_in() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.direction <> 'in' or lower(coalesce(new.from_addr, '')) like '%@brickandpane.co.uk' then return null; end if;
  for r in
    select distinct p.id, p.assignee_id from public.projects p
    where p.assignee_id is not null and p.stage::text not in ('closed', 'completed') and (
      p.id = new.project_id or (new.project_id is null and exists (
        select 1 from public.mail_project_addresses() k
        where k.project_id = p.id and (k.addr = lower(new.from_addr) or (k.addr like '@%' and lower(new.from_addr) like '%' || k.addr)))))
  loop
    insert into public.notifications (user_id, project_id, type, title, body)
    values (r.assignee_id, r.id, 'mail', 'New email: ' || left(coalesce(nullif(new.subject, ''), '(no subject)'), 160), concat_ws(' · ', nullif(new.from_name, ''), new.from_addr));
  end loop;
  return null;
exception when others then
  raise warning 'mail notification skipped: %', sqlerrm; -- a notification problem never stops the sync
  return null;
end $$;
revoke execute on function public.on_mail_in() from public, anon, authenticated;
drop trigger if exists mail_in_notify on public.mail_messages;
create trigger mail_in_notify after insert on public.mail_messages
  for each row execute function public.on_mail_in();
