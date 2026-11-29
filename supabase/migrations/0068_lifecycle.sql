-- The whole life of a record (final comprehensive test 29.11.2026, BP-K-50/55/16/45). Additive: columns, policies and
-- functions; nothing is changed or deleted by the migration itself.
--   * Documents: the team may delete one (not a quotation: that one is withdrawn, so its history stays) and its file;
--     a quotation can be withdrawn with a reason (it stops asking the client, 0065 already refuses replaced ones).
--   * Projects: archive / restore (archived_at: off the board and the lists, still found by the search and in reports),
--     merge (everything of one project moves to another, the first is archived with a note), delete (only a project
--     with no quotation sent, no payment received and no email kept on it — the reference must be typed to confirm).

alter table public.documents add column if not exists withdrawn_reason text;
alter table public.projects add column if not exists archived_at timestamptz;
create index if not exists projects_archived on public.projects (archived_at) where archived_at is not null;

drop policy if exists "docs staff delete" on public.documents;
create policy "docs staff delete" on public.documents for delete to authenticated using (public.is_staff() and kind <> 'quote');
grant delete on public.documents to authenticated;
drop policy if exists "files staff delete" on storage.objects;
create policy "files staff delete" on storage.objects for delete to authenticated using (bucket_id = 'project-files' and public.is_staff());

create or replace function public.withdraw_quote_doc(doc uuid, reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  if length(trim(coalesce(reason, ''))) < 3 then raise exception 'Say why the quotation is withdrawn.'; end if;
  update public.documents set superseded_at = now(), withdrawn_reason = left(trim(reason), 300)
  where id = doc and kind = 'quote' and approval = 'pending';
  if not found then raise exception 'Only a quotation still waiting for the client can be withdrawn.'; end if;
  insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id)
  select project_id, 'document', id, 'withdrawn', title, left(trim(reason), 300), auth.uid() from public.documents where id = doc;
end $$;
revoke all on function public.withdraw_quote_doc(uuid, text) from public, anon;
grant execute on function public.withdraw_quote_doc(uuid, text) to authenticated;

create or replace function public.archive_project(pid uuid, on_off boolean default true) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  update public.projects set archived_at = case when on_off then now() end where id = pid;
  insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id)
  values (pid, 'project', pid, 'archived', null, case when on_off then 'archived' else 'restored' end, auth.uid());
end $$;
revoke all on function public.archive_project(uuid, boolean) from public, anon;
grant execute on function public.archive_project(uuid, boolean) to authenticated;

create or replace function public.merge_projects(from_id uuid, into_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare f text; t text;
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  if from_id = into_id then raise exception 'Choose another project to merge into.'; end if;
  select ref into f from public.projects where id = from_id; select ref into t from public.projects where id = into_id;
  if f is null or t is null then raise exception 'Project not found.'; end if;
  update public.documents set project_id = into_id where project_id = from_id;
  update public.messages set project_id = into_id where project_id = from_id;
  update public.tasks set project_id = into_id where project_id = from_id;
  update public.payments set project_id = into_id where project_id = from_id;
  update public.openings set project_id = into_id where project_id = from_id;
  update public.changes set project_id = into_id where project_id = from_id;
  update public.approvals set project_id = into_id where project_id = from_id;
  update public.mail_messages set project_id = into_id where project_id = from_id;
  update public.mail_outbox set project_id = into_id where project_id = from_id;
  update public.mail_contacts set project_id = into_id where project_id = from_id;
  update public.mail_keywords set project_id = into_id where project_id = from_id;
  update public.supplier_quotes set project_id = into_id where project_id = from_id;
  update public.project_bookings set project_id = into_id where project_id = from_id;
  update public.contact_requests set project_id = into_id where project_id = from_id;
  update public.quote_sends set project_id = into_id where project_id = from_id;
  update public.quotes set project_id = into_id where project_id = from_id;
  update public.handover_records set project_id = into_id where project_id = from_id;
  insert into public.project_members (project_id, user_id, role) select into_id, user_id, role from public.project_members where project_id = from_id on conflict do nothing;
  insert into public.project_people (project_id, person_id, role, is_main) select into_id, person_id, role, false from public.project_people where project_id = from_id on conflict do nothing;
  insert into public.project_companies (project_id, company_id, role) select into_id, company_id, role from public.project_companies where project_id = from_id on conflict do nothing;
  update public.projects set archived_at = now() where id = from_id;
  insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id) values
    (into_id, 'project', from_id, 'merged', f, t, auth.uid()), (from_id, 'project', into_id, 'merged', f, t, auth.uid());
end $$;
revoke all on function public.merge_projects(uuid, uuid) from public, anon;
grant execute on function public.merge_projects(uuid, uuid) to authenticated;

create or replace function public.delete_project(pid uuid, confirm_ref text) returns void
language plpgsql security definer set search_path = public as $$
declare r text;
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  select ref into r from public.projects where id = pid;
  if r is null then raise exception 'Project not found.'; end if;
  if upper(trim(coalesce(confirm_ref, ''))) <> upper(r) then raise exception 'Type the reference % to delete the project.', r; end if;
  if exists (select 1 from public.quote_sends where project_id = pid) then raise exception 'A quotation was sent on this project: archive it instead.'; end if;
  if exists (select 1 from public.payments where project_id = pid and paid_at is not null) then raise exception 'A payment was received on this project: archive it instead.'; end if;
  if exists (select 1 from public.mail_messages where project_id = pid) then raise exception 'Emails are filed on this project: move them or archive it instead.'; end if;
  perform set_config('bp.payment_reason', 'project deleted', true);
  perform set_config('bp.deleting_project', 'on', true);
  delete from public.projects where id = pid;
end $$;
revoke all on function public.delete_project(uuid, text) from public, anon;
grant execute on function public.delete_project(uuid, text) to authenticated;

-- crm_log_change() as in 0049, quiet while a project is deleted (its rows would point at a project that is gone).
create or replace function public.crm_log_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  pcol text := tg_argv[0]; ent text := tg_argv[1]; icol text := tg_argv[2];
  r jsonb := coalesce(n, o); f text; i int; pid uuid; summary text;
begin
  -- A project being deleted (delete_project, 0068) leaves no log rows behind it.
  if current_setting('bp.deleting_project', true) = 'on' then return null; end if;
  pid := case when pcol = '' then null else nullif(r ->> pcol, '')::uuid end;
  if tg_op = 'UPDATE' then
    for i in 3 .. tg_nargs - 1 loop
      f := tg_argv[i];
      if (o -> f) is distinct from (n -> f) then
        insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id)
          values (pid, ent, nullif(r ->> icol, '')::uuid, f, o ->> f, n ->> f, auth.uid());
        if f = pcol and (o ->> f) is not null and (n ->> f) is not null then
          insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id)
            values ((o ->> f)::uuid, ent, nullif(r ->> icol, '')::uuid, f, o ->> f, n ->> f, auth.uid());
        end if;
      end if;
    end loop;
  else
    select string_agg(coalesce(r ->> tg_argv[g], ''), ' · ') into summary from generate_series(3, tg_nargs - 1) g;
    insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id)
      values (pid, ent, nullif(r ->> icol, '')::uuid, case when tg_op = 'INSERT' then 'added' else 'removed' end,
        case when tg_op = 'DELETE' then summary end, case when tg_op = 'INSERT' then summary end, auth.uid());
  end if;
  return null;
end $$;
revoke execute on function public.crm_log_change() from public, anon, authenticated;
