-- The owner's decisions about the portal and the Junk folder (24.12.2026, brickandpane-docs/docs/AUDYT-POCZTA-PORTAL-2026-12-24.md):
--   * The client approves nothing in the portal. They agree by phone, by email or with a signed contract, and the team
--     writes down who agreed, how and on what day (record_client_decision). The database refuses a client's own decision too.
--   * The portal shows no dates, so a change of dates no longer writes a notification to the client.
--   * No email goes to a client by itself. What they have not been told yet is listed for the team (client_untold), who
--     check the prepared email and send it, or say that none is needed (client_told).
--   * What Zimbra put in the Junk folder of a mailbox goes to the Spam queue of 0081, never to "Waiting for us".
-- Additive: empty columns and new functions; six functions replaced, one policy narrowed, no row changed or removed.

-- ---------- 1. who agreed, how and when ----------
alter table public.approvals add column agreed_by text, add column agreed_how text, add column agreed_on date;
alter table public.changes add column agreed_by text, add column agreed_how text, add column agreed_on date;
alter table public.handover_records add column agreed_by text, add column agreed_how text, add column agreed_on date;

alter policy "approvals insert" on public.approvals with check (false); -- only through the two functions below
revoke execute on function public.client_decide_handover(uuid, boolean, text) from authenticated;

create function public.record_client_decision(what text, item uuid, decision text, agreed_by text, how text, agreed_on date, note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.documents; ch public.changes; h public.handover_records; st text;
  who text := btrim(coalesce(agreed_by, '')); said text := left(btrim(coalesce(note, '')), 2000);
  yes boolean := decision = 'approved';
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  if decision is null or decision not in ('approved', 'refused') then raise exception 'Unknown decision.'; end if;
  if length(who) < 2 or length(who) > 200 then raise exception 'Write who answered.'; end if;
  if how is null or how not in ('phone', 'email', 'contract', 'meeting', 'other') then raise exception 'Choose how they answered.'; end if;
  if agreed_on is null or agreed_on > (now() at time zone 'Europe/London')::date or agreed_on < current_date - 1000 then raise exception 'The day of the decision is not right.'; end if;
  if (not yes or how = 'other') and length(said) < 3 then raise exception 'Write a few words in the note.'; end if;

  if what = 'document' then
    select * into d from public.documents where id = item for update;
    if d.id is null or d.kind = 'client_upload' or d.superseded_at is not null or d.withdrawn_reason is not null or d.approval = 'approved' then raise exception 'This document is not waiting for a decision.'; end if;
    select p.stage::text into st from public.projects p where p.id = d.project_id;
    if st in ('closed', 'completed') then raise exception 'The project is closed.'; end if;
    insert into public.approvals (document_id, project_id, decision, comment, actor_id, agreed_by, agreed_how, agreed_on)
      values (d.id, d.project_id, case when yes then 'approved' else 'changes_requested' end::public.approval_state, said, auth.uid(), who, how, record_client_decision.agreed_on);
  elsif what = 'change' then
    select * into ch from public.changes where id = item for update;
    if ch.id is null or ch.status <> 'proposed' then raise exception 'This change is not awaiting a decision.'; end if;
    if not exists (select 1 from public.profiles p where p.id = ch.raised_by and p.role = 'staff') then raise exception 'The client asked for this change: answer it yourself.'; end if;
    update public.changes c set status = case when yes then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), comment = said,
      agreed_by = who, agreed_how = how, agreed_on = record_client_decision.agreed_on where c.id = ch.id;
  elsif what = 'handover' then
    select * into h from public.handover_records r where r.document_id = item order by r.created_at desc limit 1 for update;
    if h.id is null then raise exception 'That handover record is not there.'; end if;
    if h.client_decision = 'confirmed' then raise exception 'The handover is confirmed already.'; end if;
    update public.handover_records r set client_decision = case when yes then 'confirmed' else 'issues' end, client_note = nullif(said, ''),
      client_decided_at = now(), client_decided_by = auth.uid(), agreed_by = who, agreed_how = how, agreed_on = record_client_decision.agreed_on where r.id = h.id;
  else
    raise exception 'Unknown decision.';
  end if;
end $$;

-- As in 0086, and it fills in who, how and when as well.
create or replace function public.record_quote_acceptance(doc uuid, mid uuid, accepted_on date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.documents; m public.mail_messages; day date;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select * into d from public.documents where id = doc for update;
  if d.id is null or d.kind <> 'quote' or d.superseded_at is not null or d.approval <> 'pending' then
    raise exception 'This quotation is not waiting for an answer.';
  end if;
  select * into m from public.mail_messages where id = mid;
  if m.id is null or m.direction <> 'in' or not crm_private.mail_seen_by_me(m.id) or crm_private.mail_supplier(array[lower(m.from_addr)]) then
    raise exception 'Choose the client’s email that accepts it.';
  end if;
  day := coalesce(accepted_on, (m.sent_at at time zone 'Europe/London')::date, current_date);
  if day > current_date or day < (d.created_at at time zone 'Europe/London')::date - 1 then raise exception 'The day of the acceptance is not right.'; end if;
  insert into public.approvals (document_id, project_id, decision, comment, actor_id, agreed_by, agreed_how, agreed_on)
    values (d.id, d.project_id, 'approved', 'Accepted by email on ' || to_char(day, 'DD Mon YYYY') || ' (' || m.from_addr || ')', auth.uid(),
      left(coalesce(nullif(btrim(m.from_name), ''), m.from_addr), 200), 'email', day);
end $$;

-- A client may still take back their own request; the team answers it. A change the team proposed: record_client_decision().
create or replace function public.decide_change(c uuid, decision text, note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare ch public.changes; raiser_staff boolean;
begin
  select * into ch from public.changes where id = c for update;
  if ch.id is null or ch.status <> 'proposed' then raise exception 'This change is not awaiting a decision.'; end if;
  if decision not in ('approved', 'rejected', 'withdrawn') then raise exception 'Unknown decision.'; end if;
  select role = 'staff' into raiser_staff from public.profiles where id = ch.raised_by;
  if decision = 'withdrawn' then
    if ch.raised_by <> auth.uid() then raise exception 'Only the person who raised a change can withdraw it.'; end if;
  elsif not public.is_staff() then
    raise exception 'Tell us by phone or email: Brick & Pane records your decision.';
  elsif raiser_staff then
    raise exception 'Record who agreed to this change, how and when.';
  end if;
  update public.changes set status = decision, decided_by = auth.uid(), decided_at = now(), comment = coalesce(note, '') where id = c;
  if public.is_staff() then
    perform public.notify_members(ch.project_id, 'change', 'Change ' || decision || ': ' || ch.title, coalesce(note, ''));
  else
    perform public.notify_staff(ch.project_id, 'change', 'Change ' || decision || ': ' || ch.title, coalesce(note, ''));
  end if;
end $$;

-- ---------- 2. what the client reads under the bell: nothing to approve, no dates ----------
create or replace function public.on_document() returns trigger
language plpgsql security definer set search_path = public as $$
declare pname text;
begin
  select name into pname from public.projects where id = new.project_id;
  if public.is_staff() and new.visible_to_client then
    perform public.notify_members(new.project_id, 'document', 'New document: ' || new.title, pname);
  elsif not public.is_staff() then
    perform public.notify_staff(new.project_id, 'document', 'Client uploaded: ' || new.title, pname);
  end if;
  return new;
end $$;

create or replace function public.on_change_raised() returns trigger
language plpgsql security definer set search_path = public as $$
declare pname text;
begin
  select name into pname from public.projects where id = new.project_id;
  if public.is_staff() then
    perform public.notify_members(new.project_id, 'change', 'Proposed change: ' || new.title, pname);
  else
    perform public.notify_staff(new.project_id, 'change', 'Change requested: ' || new.title, pname);
  end if;
  return new;
end $$;

-- The trigger stays; the team gives the dates of visits by email or phone.
create or replace function public.on_dates_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  return new;
end $$;

-- ---------- 3. what the client has not been told ----------
alter table public.project_internal add column client_told_at timestamptz;

-- What went under the client's bell in the last 14 days and no email of ours to the client came after. The email that
-- goes just before the change (a quotation is sent, then the stage moves) counts too: 15 minutes.
create function public.client_untold()
returns table (project_id uuid, kind text, title text, body text, at timestamptz, to_addrs text[], who text, lang text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  select n.project_id, n.type::text, n.title::text, coalesce(n.body, '')::text, max(n.created_at),
    array_agg(distinct lower(u.email::text)), (array_agg(coalesce(c.full_name, '') order by u.created_at))[1], (array_agg(coalesce(c.lang, 'en') order by u.created_at))[1]
  from public.notifications n
  join public.profiles c on c.id = n.user_id and c.role <> 'staff'
  join auth.users u on u.id = c.id
  join public.project_members mb on mb.project_id = n.project_id and mb.user_id = n.user_id
  join public.projects p on p.id = n.project_id and p.archived_at is null and p.merged_into is null
  left join public.project_internal i on i.project_id = n.project_id
  where n.type in ('stage', 'document', 'approval_request', 'message', 'change') and n.emailed_at is null
    and n.created_at > now() - interval '14 days' and n.created_at > coalesce(i.client_told_at, '-infinity')
    and not exists (select 1 from public.mail_messages o join public.mail_accounts ac on ac.id = o.account_id
      where o.sent_at > n.created_at - interval '15 minutes' and crm_private.mail_is_out(o.from_addr, ac.address, o.folder, o.to_addrs || o.cc_addrs)
        and lower(u.email::text) = any (select lower(x) from unnest(o.to_addrs || o.cc_addrs) x))
  group by n.project_id, n.type, n.title, coalesce(n.body, '')
  order by 5;
end $$;

create function public.client_told(pid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  insert into public.project_internal (project_id, client_told_at) values (pid, now())
    on conflict (project_id) do update set client_told_at = excluded.client_told_at;
end $$;

-- ---------- 4. the Junk folder ----------
-- As in 0081, and first: an email from Junk goes to Spam whoever wrote it, because Zimbra put it there. "Not spam" brings it back.
create or replace function crm_private.mail_spam_on_new() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.folder ~* '^(junk|spam)$' then
    new.dismissed := true; new.spam_at := now();
  elsif new.direction = 'in' and not new.dismissed and exists (select 1 from public.mail_spam_senders s where s.addr = lower(new.from_addr))
     and not crm_private.mail_on_project(new.project_id, new.subject) and not crm_private.mail_known_sender(lower(new.from_addr)) then
    new.dismissed := true; new.spam_at := now();
  end if;
  return new;
exception when others then
  raise warning 'mail spam skipped: %', sqlerrm;
  return new;
end $$;

-- Somebody took it out of Junk in Zimbra: the sync finds the same email in the inbox, and it comes back here as well.
create function crm_private.mail_out_of_junk() returns trigger
language plpgsql security definer set search_path = '' as $$
declare tids uuid[];
begin
  if new.folder ~* '^(junk|spam)$' then return null; end if;
  with moved as (
    update public.mail_messages x set dismissed = false, spam_at = null
    where x.id = new.message_id and x.folder ~* '^(junk|spam)$' and x.spam_at is not null
      and not exists (select 1 from public.mail_spam_senders s where s.addr = lower(x.from_addr)) returning x.id
  ) select array_agg(distinct y.thread_id) into tids from moved join public.mail_thread_messages y on y.message_id = moved.id;
  if tids is not null then perform crm_private.mail_spam_log(tids, false); end if;
  return null;
exception when others then
  raise warning 'out of junk skipped: %', sqlerrm;
  return null;
end $$;
create trigger mail_boxes_out_of_junk after insert on public.mail_message_boxes for each row execute function crm_private.mail_out_of_junk();

revoke all on function public.record_client_decision(text, uuid, text, text, text, date, text), public.client_untold(), public.client_told(uuid) from public, anon;
grant execute on function public.record_client_decision(text, uuid, text, text, text, date, text), public.client_untold(), public.client_told(uuid) to authenticated;
revoke all on function crm_private.mail_out_of_junk() from public, anon, authenticated;
