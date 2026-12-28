-- Resolve membership from the CRM's thread, including visible messages outside the loaded inbox page.
-- Only the lookup needs elevated access. Filing uses the caller's normal mail_messages permissions.
create function crm_private.fileable_conversation(mid uuid) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare tid uuid; ids uuid[];
begin
  if auth.uid() is null or not public.is_staff() then
    raise exception 'Staff only.' using errcode = '42501';
  end if;
  select x.thread_id into tid from public.mail_thread_messages x where x.message_id = mid;
  perform 1 from public.mail_threads t where t.id = tid for update;
  if not found then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  select coalesce(array_agg(m.id order by m.id), array[]::uuid[]) into ids
  from public.mail_thread_messages x join public.mail_messages m on m.id = x.message_id
  where x.thread_id = tid and not m.dismissed and m.spam_at is null
    and m.id not in (select crm_private.mail_hidden());
  if not (mid = any(ids)) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  return ids;
end $$;
revoke all on function crm_private.fileable_conversation(uuid) from public, anon;
grant execute on function crm_private.fileable_conversation(uuid) to authenticated;

create function public.file_mail_conversation(mid uuid, pid uuid, prior jsonb default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare ids uuid[]; saved jsonb; restored int;
begin
  ids := crm_private.fileable_conversation(mid);
  if prior is null then
    if pid is not null and not exists (select 1 from public.projects p where p.id = pid and p.archived_at is null) then
      raise exception 'That project is no longer available. Choose another project.';
    end if;
    with before as materialized (
      select m.id, m.project_id, m.auto_off from public.mail_messages m
      where m.id = any(ids) order by m.id for update
    ), filed as (
      update public.mail_messages m set project_id = pid, auto_off = (pid is null) from before b
      where m.id = b.id returning b.*
    )
    select coalesce(jsonb_agg(to_jsonb(filed)), '[]'::jsonb) into saved from filed;
    if jsonb_array_length(saved) <> cardinality(ids) then
      raise exception 'The conversation changed. Refresh and try again.';
    end if;
    return saved;
  end if;

  -- Roll back the whole change together. Leave later changes by colleagues in place.
  update public.mail_messages m set project_id = b.project_id, auto_off = b.auto_off
  from jsonb_to_recordset(prior) as b(id uuid, project_id uuid, auto_off boolean)
  where m.id = b.id and m.id = any(ids) and m.project_id is not distinct from pid and m.auto_off = (pid is null);
  get diagnostics restored = row_count;
  if restored = 0 or restored <> jsonb_array_length(prior) then
    raise exception 'The conversation changed. Refresh and try again.';
  end if;
  return '[]'::jsonb;
end $$;
revoke all on function public.file_mail_conversation(uuid, uuid, jsonb) from public, anon;
grant execute on function public.file_mail_conversation(uuid, uuid, jsonb) to authenticated;
