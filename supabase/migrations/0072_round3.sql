-- Round 3 of the live audit (30.11.2026, docs/FEEDBACK-RUNDA3-2026-11-30.md). Additive only: new columns, functions
-- and triggers; existing client rows are not rewritten (the one clean-up below touches "(TEST)" projects only).
--   1. BP-R3-01: the client's acceptance of the quotation in force moves the project to "Order confirmed" in the same
--      transaction, clears "waiting on the client" and gives the assignee a task to confirm the order.
--   2. BP-R3-02: an "Approval needed" notification is settled (read) once the document no longer waits: accepted,
--      sent back, replaced by a newer revision, withdrawn, hidden from the client, or the project closed.
--   3. BP-R3-04: only an empty project can be deleted; project_footprint() says what a project holds (delete, merge).
--   4. BP-R3-06: a merged project remembers where it went (projects.merged_into).
--   5. BP-R3-08: withdraw_quote_offer(): withdrawing a quotation can move the project back and drop unpaid instalments.
--   6. BP-R3-03: client_add_openings(): a client adds openings to their own project (not a new project), the team hears.
--      A project a client starts gets the assignee of that client's other projects.
--   7. BP-K-06: mark_mail_read() (the direct insert never reached the table: 0 rows in production on 30.11).
--   8. BP-R3-05: a personal mailbox (one whose address is a staff login) sends only for its owner; my_mail_boxes().
--   9. BP-R3-13: projects.survey_at, the survey date the client sees.

-- ---------- 0. columns first, and the project guard ----------
alter table public.projects add column if not exists survey_at timestamptz;
alter table public.projects add column if not exists merged_into uuid references public.projects (id) on delete set null;

-- The project guard of 0011 with three more staff-only columns (survey_at, merged_into, archived_at) and one
-- exception: a move the database makes itself after a client's acceptance (bp.system_move, set only inside a trigger).
create or replace function public.guard_project_update() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and not public.is_staff() and coalesce(current_setting('bp.system_move', true), '') <> 'on' and (
    new.stage is distinct from old.stage or new.assignee_id is distinct from old.assignee_id or
    new.owner_id is distinct from old.owner_id or new.next_step is distinct from old.next_step or
    new.due_at is distinct from old.due_at or new.delivery_at is distinct from old.delivery_at or
    new.install_at is distinct from old.install_at or new.estimate_low is distinct from old.estimate_low or
    new.estimate_high is distinct from old.estimate_high or new.ref is distinct from old.ref or
    new.stage_changed_at is distinct from old.stage_changed_at or new.created_at is distinct from old.created_at or
    new.survey_at is distinct from old.survey_at or new.merged_into is distinct from old.merged_into or
    new.archived_at is distinct from old.archived_at) then
    raise exception 'only staff can change stage, owner, assignee, reference, dates or estimates';
  end if;
  new.updated_at = now();
  return new;
end $$;

-- ---------- 1. acceptance moves the project ----------
create or replace function public.quote_accept_moves() returns trigger
language plpgsql security definer set search_path = public as $$
declare doc public.documents; pr public.projects;
begin
  if new.decision <> 'approved' then return null; end if;
  select * into doc from public.documents where id = new.document_id;
  if doc.id is null or doc.kind <> 'quote' or doc.superseded_at is not null then return null; end if;
  select * into pr from public.projects where id = doc.project_id;
  if pr.id is null then return null; end if;
  begin
    perform set_config('bp.system_move', 'on', true);
    if pr.stage in ('submitted', 'in_review', 'clarification', 'quote_issued') then
      insert into public.stage_events (project_id, from_stage, to_stage, note, visible_to_client, actor_id)
        values (pr.id, pr.stage, 'accepted', 'Quotation accepted.', true, null);
    end if;
    update public.project_internal set waiting_on = null, chase_on = null where project_id = pr.id and waiting_on = 'client';
    insert into public.tasks (title, kind, due_on, assignee_id, project_id, created_by)
      values ('Confirm the order with the client', 'call', public.add_workdays(current_date, 1), pr.assignee_id, pr.id, null);
    perform set_config('bp.system_move', '', true);
  exception when others then
    perform set_config('bp.system_move', '', true);
    raise warning 'acceptance follow-up skipped: %', sqlerrm; -- the acceptance itself always stands
  end;
  return null;
end $$;
revoke execute on function public.quote_accept_moves() from public, anon, authenticated;
drop trigger if exists quote_accept_moves on public.approvals;
create trigger quote_accept_moves after insert on public.approvals for each row execute function public.quote_accept_moves();

-- ---------- 2. "Approval needed" settles ----------
create or replace function public.settle_approval_notes(doc public.documents) returns void
language sql security definer set search_path = public as $$
  update public.notifications n set read_at = now()
  where n.project_id = doc.project_id and n.type = 'approval_request' and n.read_at is null
    and n.title = 'Approval needed: ' || doc.title
    and n.created_at >= doc.created_at - interval '1 minute'
    and n.created_at < coalesce((select min(x.created_at) from public.documents x
      where x.project_id = doc.project_id and x.title = doc.title and x.id <> doc.id and x.created_at > doc.created_at), 'infinity');
$$;
revoke execute on function public.settle_approval_notes(public.documents) from public, anon, authenticated;

create or replace function public.documents_settle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (old.approval = 'pending' and new.approval <> 'pending')
     or (old.superseded_at is null and new.superseded_at is not null)
     or (old.visible_to_client and not new.visible_to_client) then
    perform public.settle_approval_notes(new);
  end if;
  return null;
end $$;
revoke execute on function public.documents_settle() from public, anon, authenticated;
drop trigger if exists documents_settle on public.documents;
create trigger documents_settle after update on public.documents for each row execute function public.documents_settle();

create or replace function public.stage_settle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.to_stage in ('closed', 'completed') then
    update public.notifications set read_at = now() where project_id = new.project_id and type = 'approval_request' and read_at is null;
  end if;
  return null;
end $$;
revoke execute on function public.stage_settle() from public, anon, authenticated;
drop trigger if exists stage_events_settle on public.stage_events;
create trigger stage_events_settle after insert on public.stage_events for each row execute function public.stage_settle();

-- The audit's own leftovers, on test projects only: approval requests for documents that no longer wait.
update public.notifications n set read_at = now()
from public.projects p
where p.id = n.project_id and public.is_test_name(p.name) and n.type = 'approval_request' and n.read_at is null
  and (p.stage in ('closed', 'completed') or not exists (select 1 from public.documents d
    where d.project_id = p.id and n.title = 'Approval needed: ' || d.title and d.approval = 'pending' and d.superseded_at is null and d.visible_to_client));

-- ---------- 3. what a project holds; delete only an empty one ----------
create or replace function public.project_footprint(pid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  select jsonb_strip_nulls(jsonb_build_object(
    'documents', nullif((select count(*) from public.documents where project_id = pid), 0),
    'messages', nullif((select count(*) from public.messages where project_id = pid), 0),
    'emails', nullif((select count(*) from public.mail_messages where project_id = pid), 0),
    'tasks', nullif((select count(*) from public.tasks where project_id = pid), 0),
    'instalments', nullif((select count(*) from public.payments where project_id = pid), 0),
    'people', nullif((select count(*) from public.project_people where project_id = pid), 0),
    'clients', nullif((select count(*) from public.project_members m join public.profiles pr on pr.id = m.user_id where m.project_id = pid and pr.role <> 'staff'), 0),
    'openings', nullif((select count(*) from public.openings where project_id = pid), 0),
    'bookings', nullif((select count(*) from public.project_bookings where project_id = pid), 0),
    'supplier_quotes', nullif((select count(*) from public.supplier_quotes where project_id = pid), 0),
    'quotes', nullif((select count(*) from public.quotes where project_id = pid), 0))) into r;
  return r;
end $$;
revoke all on function public.project_footprint(uuid) from public, anon;
grant execute on function public.project_footprint(uuid) to authenticated;

create or replace function public.delete_project(pid uuid, confirm_ref text) returns void
language plpgsql security definer set search_path = public as $$
declare r text; held jsonb;
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  select ref into r from public.projects where id = pid;
  if r is null then raise exception 'Project not found.'; end if;
  if upper(trim(coalesce(confirm_ref, ''))) <> upper(r) then raise exception 'Type the reference % to delete the project.', r; end if;
  if exists (select 1 from public.quote_sends where project_id = pid) then raise exception 'A quotation was sent on this project: archive it instead.'; end if;
  held := public.project_footprint(pid) - 'openings'; -- the schedule (also copied by Duplicate) goes with it
  if held <> '{}'::jsonb then
    raise exception 'This project is not empty (%): archive it instead.',
      (select string_agg(v || ' ' || replace(k, '_', ' '), ', ') from jsonb_each_text(held) as e(k, v));
  end if;
  perform set_config('bp.payment_reason', 'project deleted', true);
  perform set_config('bp.deleting_project', 'on', true);
  delete from public.projects where id = pid;
end $$;
revoke all on function public.delete_project(uuid, text) from public, anon;
grant execute on function public.delete_project(uuid, text) to authenticated;

-- ---------- 4. a merged project points to where it went ----------
alter table public.projects add column if not exists merged_into uuid references public.projects (id) on delete set null;

create or replace function public.projects_merged_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- merge_projects (0068) logs the move on the source; the source then points at the project it went into.
  if new.entity = 'project' and new.field = 'merged' and new.project_id is not null and new.entity_id is not null
     and new.project_id <> new.entity_id
     and exists (select 1 from public.projects where id = new.project_id and ref = new.old_val) then
    update public.projects set merged_into = new.entity_id where id = new.project_id;
  end if;
  return null;
end $$;
revoke execute on function public.projects_merged_mark() from public, anon, authenticated;
drop trigger if exists crm_log_merged_mark on public.crm_log;
create trigger crm_log_merged_mark after insert on public.crm_log for each row execute function public.projects_merged_mark();

-- ---------- 5. withdrawing a quotation tidies the project ----------
create or replace function public.withdraw_quote_offer(doc uuid, reason text, back_to text default null, unpaid text default 'keep') returns void
language plpgsql security definer set search_path = public as $$
declare d public.documents; cur public.project_stage;
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  if coalesce(unpaid, 'keep') not in ('keep', 'delete') then raise exception 'Keep or delete the unpaid instalments.'; end if;
  perform public.withdraw_quote_doc(doc, reason);
  select * into d from public.documents where id = doc;
  select stage into cur from public.projects where id = d.project_id;
  if back_to is not null and back_to <> cur::text and cur in ('quote_issued', 'accepted')
     and not exists (select 1 from public.documents x where x.project_id = d.project_id and x.kind = 'quote'
       and x.approval = 'pending' and x.superseded_at is null and x.id <> doc) then
    if back_to not in ('in_review', 'clarification', 'on_hold', 'closed') then raise exception 'Choose the stage the project goes back to.'; end if;
    insert into public.stage_events (project_id, from_stage, to_stage, note, visible_to_client, actor_id)
      values (d.project_id, cur, back_to::public.project_stage, 'Quotation withdrawn.', false, auth.uid());
  end if;
  if unpaid = 'delete' then
    perform set_config('bp.payment_reason', 'quotation withdrawn', true);
    delete from public.payments where project_id = d.project_id and paid_at is null;
    perform set_config('bp.payment_reason', '', true);
  end if;
  update public.project_internal set waiting_on = null, chase_on = null where project_id = d.project_id and waiting_on = 'client';
end $$;
revoke all on function public.withdraw_quote_offer(uuid, text, text, text) from public, anon;
grant execute on function public.withdraw_quote_offer(uuid, text, text, text) to authenticated;

-- ---------- 6. openings a client adds to their project ----------
alter table public.openings
  add column if not exists added_by uuid references public.profiles (id) on delete set null,
  add column if not exists added_at timestamptz;

create or replace function public.client_add_openings(pid uuid, rows_in jsonb, note text default '') returns int
language plpgsql security definer set search_path = public as $$
declare pname text; st public.project_stage; n int := 0; r jsonb;
begin
  if auth.uid() is null or not (public.is_staff() or public.is_member(pid)) then raise exception 'This is not your project.'; end if;
  select name, stage into pname, st from public.projects where id = pid;
  if pname is null then raise exception 'Project not found.'; end if;
  if st in ('closed', 'completed') then raise exception 'This project is closed: start a new one.'; end if;
  if jsonb_typeof(rows_in) <> 'array' or jsonb_array_length(rows_in) = 0 or jsonb_array_length(rows_in) > 100 then
    raise exception 'Add one to a hundred openings.';
  end if;
  for r in select * from jsonb_array_elements(rows_in) loop
    insert into public.openings (project_id, ref, system, material, width_mm, height_mm, config, glazing, qty, notes, added_by, added_at)
    values (pid, left(coalesce(r ->> 'ref', ''), 40), left(coalesce(nullif(r ->> 'system', ''), 'lift-slide'), 40), left(coalesce(r ->> 'material', ''), 40),
      nullif(r ->> 'width_mm', '')::int, nullif(r ->> 'height_mm', '')::int, left(coalesce(r ->> 'config', ''), 40),
      left(coalesce(r ->> 'glazing', ''), 40), greatest(coalesce(nullif(r ->> 'qty', '')::int, 1), 1),
      left(coalesce(r ->> 'notes', ''), 500), auth.uid(), now());
    n := n + 1;
  end loop;
  if not public.is_staff() then
    perform public.notify_staff(pid, 'openings', 'Client added openings: ' || pname,
      n || case when n = 1 then ' opening' else ' openings' end || case when coalesce(trim(note), '') <> '' then ' · ' || left(trim(note), 200) else '' end);
  end if;
  insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id)
    values (pid, 'project', pid, 'openings_added', null, n::text, auth.uid());
  return n;
end $$;
revoke all on function public.client_add_openings(uuid, jsonb, text) from public, anon;
grant execute on function public.client_add_openings(uuid, jsonb, text) to authenticated;

-- A project a client starts goes to whoever looks after that client's other projects.
create or replace function public.projects_client_assignee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.assignee_id is null and auth.uid() is not null and not public.is_staff() then
    select p.assignee_id into new.assignee_id from public.projects p
    where p.owner_id = auth.uid() and p.assignee_id is not null order by p.created_at desc limit 1;
  end if;
  return new;
end $$;
revoke execute on function public.projects_client_assignee() from public, anon, authenticated;
-- Named to run after projects_guard_insert (0011), which clears the assignee a client might send (triggers run by name).
drop trigger if exists projects_zz_client_assignee on public.projects;
create trigger projects_zz_client_assignee before insert on public.projects for each row execute function public.projects_client_assignee();

-- ---------- 7. read / unread per person ----------
create or replace function public.mark_mail_read(ids uuid[], on_off boolean default true) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  if coalesce(array_length(ids, 1), 0) > 500 then raise exception 'Too many emails at once.'; end if;
  if on_off then
    insert into public.mail_reads (user_id, message_id)
      select auth.uid(), m.id from public.mail_messages m where m.id = any (ids)
    on conflict do nothing;
  else
    delete from public.mail_reads where user_id = auth.uid() and message_id = any (ids);
  end if;
end $$;
revoke all on function public.mark_mail_read(uuid[], boolean) from public, anon;
grant execute on function public.mark_mail_read(uuid[], boolean) to authenticated;

-- ---------- 8. who may send from which mailbox ----------
-- A mailbox whose address is a staff member's login is that person's; the others (contact@) are shared.
create or replace function public.mail_box_owner(addr text) returns uuid
language sql stable security definer set search_path = public as $$
  select u.id from auth.users u join public.profiles p on p.id = u.id
  where p.role = 'staff' and lower(u.email) = lower(trim(addr)) limit 1;
$$;
revoke all on function public.mail_box_owner(text) from public, anon, authenticated;
grant execute on function public.mail_box_owner(text) to service_role;

create or replace function public.my_mail_boxes() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(a.address order by a.address), '{}') from public.mail_accounts a
  where public.is_staff() and a.enabled and (public.mail_box_owner(a.address) is null or public.mail_box_owner(a.address) = auth.uid());
$$;
revoke all on function public.my_mail_boxes() from public, anon;
grant execute on function public.my_mail_boxes() to authenticated;

-- ---------- 9. the survey date the client sees ----------
-- The dates email of 0010 with the survey too.
create or replace function public.on_dates_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.delivery_at is distinct from old.delivery_at or new.install_at is distinct from old.install_at or new.survey_at is distinct from old.survey_at then
    perform public.notify_members(new.id, 'dates', new.name || ': dates updated',
      concat_ws(' · ', 'Survey ' || to_char(new.survey_at, 'Dy DD Mon'), 'Delivery ' || to_char(new.delivery_at, 'Dy DD Mon'), 'Fitting ' || to_char(new.install_at, 'Dy DD Mon')));
  end if;
  return new;
end $$;
