-- What a client does reaches the whole team of the project (final comprehensive test 29.11.2026, BP-K-33: a client's
-- file and message told only the account manager; Kate and Chris on the same project heard nothing). Additive:
-- notify_staff() as in 0001, with more people: the account manager, the team members on the project, and whoever has
-- an open task on it. Nobody of those = every staff member, as before. (0063 still drops a row for whoever caused it.)

create or replace function public.notify_staff(p uuid, t text, ttl text, b text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, project_id, type, title, body)
  select distinct u, p, t, ttl, b from (
    select assignee_id u from public.projects where id = p and assignee_id is not null
    union select m.user_id from public.project_members m join public.profiles pr on pr.id = m.user_id where m.project_id = p and pr.role = 'staff'
    union select tk.assignee_id from public.tasks tk join public.profiles pr on pr.id = tk.assignee_id where tk.project_id = p and tk.done_at is null and pr.role = 'staff'
  ) x where u is not null;
  if not found then
    insert into public.notifications (user_id, project_id, type, title, body)
    select id, p, t, ttl, b from public.profiles where role = 'staff';
  end if;
end $$;
revoke execute on function public.notify_staff(uuid, text, text, text) from public, anon, authenticated;
