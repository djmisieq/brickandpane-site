-- A shared address cannot identify which project an email answers. Unassigned mail needs manual confirmation.
create or replace function crm_private.portal_open() returns table (project_id uuid, kind text, body text, who text, at timestamptz)
language sql stable security definer set search_path = '' as $$
  with came as (
    select m.project_id, 'message' kind, m.body, m.author_id by_id, m.created_at at from public.messages m where not m.internal
    union all select c.project_id, 'change', c.title, c.raised_by, c.created_at from public.changes c where c.status = 'proposed'
    union all select d.project_id, 'file', d.title, d.uploaded_by, d.created_at from public.documents d
      join public.projects p on p.id = d.project_id where d.kind = 'client_upload' and d.created_at > p.created_at + interval '1 hour'
  )
  select c.project_id, c.kind, left(c.body, 300), coalesce(nullif(pr.full_name, ''), 'Client'), c.at
  from came c
  join public.profiles pr on pr.id = c.by_id and pr.role <> 'staff'
  join public.projects p on p.id = c.project_id and p.archived_at is null and p.merged_into is null
  left join public.project_internal i on i.project_id = c.project_id
  where c.at > now() - interval '60 days' and c.at > coalesce(i.portal_done_at, '-infinity')
    and not exists (select 1 from public.messages a join public.profiles s on s.id = a.author_id and s.role = 'staff'
      where a.project_id = c.project_id and not a.internal and a.created_at > c.at)
    and not exists (select 1 from public.mail_messages o join public.mail_accounts ac on ac.id = o.account_id
      where o.project_id = c.project_id and o.sent_at > c.at and crm_private.mail_is_out(o.from_addr, ac.address, o.folder, o.to_addrs || o.cc_addrs)
        and exists (select 1 from public.mail_project_addresses() k where k.project_id = c.project_id and k.kind = 'client' and k.addr = any (o.to_addrs || o.cc_addrs)))
$$;

create or replace function public.client_untold()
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
      where o.project_id = n.project_id and o.sent_at > n.created_at - interval '15 minutes' and crm_private.mail_is_out(o.from_addr, ac.address, o.folder, o.to_addrs || o.cc_addrs)
        and lower(u.email::text) = any (select lower(x) from unnest(o.to_addrs || o.cc_addrs) x))
  group by n.project_id, n.type, n.title, coalesce(n.body, '')
  order by 5;
end $$;
