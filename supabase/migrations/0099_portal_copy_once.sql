-- A retry of the same approved delivery returns its original portal message.
create table crm_private.portal_copies (
  send_id uuid primary key,
  message_id uuid not null
);
revoke all on crm_private.portal_copies from public, anon, authenticated;

create function public.portal_copy_once(pid uuid, answer text, addrs text[], delivery uuid, viewers uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  sent public.mail_outbox;
  mid uuid;
  audience uuid[];
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select o.* into sent from public.mail_outbox o
    where o.send_id = delivery and o.approved_by = auth.uid() and o.project_id = pid
      and o.status = 'sent' and o.send_state = 'sent' for update;
  if not found then raise exception 'No matching sent email.'; end if;
  select c.message_id into mid from crm_private.portal_copies c where c.send_id = delivery;
  if found then return mid; end if;

  if answer is null or length(answer) > 10000 or strpos(sent.body_text, answer) = 0 then
    raise exception 'The copy must be part of the sent message and at most 10000 characters.';
  end if;
  if array(select distinct lower(btrim(a)) from unnest(addrs) a order by 1)
     is distinct from array(select distinct lower(btrim(a)) from unnest(sent.to_addrs || sent.cc_addrs) a order by 1)
  then raise exception 'Email recipients changed.'; end if;

  -- Hold the parent against new membership FK checks and existing rows against removal.
  perform 1 from public.projects p where p.id = pid for update;
  audience := array(select m.user_id from public.project_members m where m.project_id = pid order by m.user_id for share);
  if viewers is null or cardinality(audience) = 0 or audience is distinct from array(select distinct v from unnest(viewers) v order by v)
  then raise exception 'Portal audience changed.'; end if;

  mid := public.portal_answer(pid, answer, sent.to_addrs || sent.cc_addrs);
  insert into crm_private.portal_copies(send_id, message_id) values (delivery, mid);
  return mid;
end $$;
revoke all on function public.portal_copy_once(uuid, text, text[], uuid, uuid[]) from public, anon;
grant execute on function public.portal_copy_once(uuid, text, text[], uuid, uuid[]) to authenticated;
