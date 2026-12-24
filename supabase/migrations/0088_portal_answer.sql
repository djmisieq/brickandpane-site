-- An answer written in Email reaches the client's portal too (audit of 24.12.2026: a question asked in the portal and
-- answered by email looked unanswered there). Additive: two functions. No existing row is changed.

-- Who among these addresses reads this project in the portal, and whether something of theirs waits there for an answer.
create function public.portal_readers(pid uuid, addrs text[]) returns table (who text, waiting boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query select coalesce(nullif(p.full_name, ''), u.email::text), exists (select 1 from crm_private.portal_open() o where o.project_id = pid)
    from public.project_members m join public.profiles p on p.id = m.user_id and p.role <> 'staff' join auth.users u on u.id = m.user_id
    where m.project_id = pid and lower(u.email::text) in (select lower(btrim(a)) from unnest(addrs) a) order by 1;
end $$;

-- The answer as a message in the portal. Whoever has just had it by email gets no second email about it: their
-- notification is marked as sent, so notify-email leaves it alone; the bell in the portal still shows it.
create function public.portal_answer(pid uuid, answer text, addrs text[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  if length(btrim(coalesce(answer, ''))) = 0 then raise exception 'There is no message of your own.'; end if;
  if not exists (select 1 from public.portal_readers(pid, addrs)) then raise exception 'Nobody this email went to reads this project in the portal.'; end if;
  insert into public.messages (project_id, author_id, body, internal) values (pid, auth.uid(), left(btrim(answer), 10000), false) returning id into mid;
  update public.notifications n set emailed_at = now() from auth.users u
    where n.project_id = pid and n.type = 'message' and n.created_at = now() and n.emailed_at is null
      and u.id = n.user_id and lower(u.email::text) in (select lower(btrim(a)) from unnest(addrs) a);
  return mid;
end $$;
revoke all on function public.portal_readers(uuid, text[]), public.portal_answer(uuid, text, text[]) from public, anon;
grant execute on function public.portal_readers(uuid, text[]), public.portal_answer(uuid, text, text[]) to authenticated;
