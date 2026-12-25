-- Keep the source link private. Retain its identifiers if the mailbox is later removed.
create table crm_private.quote_email_evidence (
  approval_id uuid primary key references public.approvals(id) on delete cascade,
  mail_id uuid not null,
  message_id text
);
revoke all on crm_private.quote_email_evidence from public, anon, authenticated;

create or replace function public.record_quote_acceptance(doc uuid, mid uuid, accepted_on date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.documents; m public.mail_messages; day date; evidence uuid;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select * into d from public.documents where id = doc for update;
  if d.id is null or d.kind <> 'quote' or d.superseded_at is not null or d.approval <> 'pending' then
    raise exception 'This quotation is not waiting for an answer.';
  end if;
  select * into m from public.mail_messages where id = mid;
  if m.id is null or m.direction <> 'in' or not crm_private.mail_seen_by_me(m.id) or crm_private.mail_supplier(array[lower(m.from_addr)])
      or (m.project_id is not null and m.project_id <> d.project_id)
      or not exists (select 1 from public.mail_project_addresses() k
        where k.project_id = d.project_id and k.kind = 'client' and k.addr = lower(btrim(m.from_addr))) then
    raise exception 'Choose the client’s email that accepts it.';
  end if;
  day := coalesce(accepted_on, (m.sent_at at time zone 'Europe/London')::date, current_date);
  if day > current_date or day < (d.created_at at time zone 'Europe/London')::date - 1 then raise exception 'The day of the acceptance is not right.'; end if;
  insert into public.approvals (document_id, project_id, decision, comment, actor_id, agreed_by, agreed_how, agreed_on)
    values (d.id, d.project_id, 'approved', 'Accepted by email on ' || to_char(day, 'DD Mon YYYY') || ' (' || m.from_addr || ')', auth.uid(),
      left(coalesce(nullif(btrim(m.from_name), ''), m.from_addr), 200), 'email', day) returning id into evidence;
  insert into crm_private.quote_email_evidence (approval_id, mail_id, message_id) values (evidence, m.id, m.message_id);
end $$;
