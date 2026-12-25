-- A client's answer to a quotation or to shop drawings that went by email, with no document in the project (review of the
-- live CRM, 24.12.2026): 0092 kept a decision only on a document, so "yes" to an emailed quotation had nowhere to go.
--   * project_decisions: what was answered, who, how and on what day. For the team only; written only by the function.
--   * record_client_decision(): 'quote' and 'drawings' take the project itself. The rest is as in 0092.
--   * merge_projects(): as in 0087, and these answers move with the project.
-- Additive: a new table and two functions replaced; no existing row changed or removed.

create table public.project_decisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  about text not null check (about in ('quote', 'drawings')),
  decision text not null check (decision in ('approved', 'refused')),
  agreed_by text not null,
  agreed_how text not null check (agreed_how in ('phone', 'email', 'contract', 'meeting', 'other')),
  agreed_on date not null,
  note text not null default '',
  recorded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index project_decisions_project on public.project_decisions (project_id, created_at);
alter table public.project_decisions enable row level security;
create policy "project decisions read" on public.project_decisions for select to authenticated using (public.is_staff());
revoke all on public.project_decisions from public, anon, authenticated;
grant select on public.project_decisions to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'alter publication supabase_realtime add table public.project_decisions';
  end if;
end $$;

create or replace function public.record_client_decision(what text, item uuid, decision text, agreed_by text, how text, agreed_on date, note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.documents; ch public.changes; h public.handover_records; pr public.projects; st text;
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
  elsif what in ('quote', 'drawings') then
    -- The project itself: what went by email. While a document is there to answer, the answer belongs on it.
    select * into pr from public.projects p where p.id = item for update;
    if pr.id is null or pr.archived_at is not null or pr.stage::text <> (case what when 'quote' then 'quote_issued' else 'drawings' end) then raise exception 'The project is not waiting for this answer.'; end if;
    if exists (select 1 from public.documents x where x.project_id = pr.id and x.kind::text = (case what when 'quote' then 'quote' else 'drawing' end)
      and x.superseded_at is null and x.withdrawn_reason is null and x.approval <> 'approved') then raise exception 'Record this decision on the document, in Documents.'; end if;
    if what = 'drawings' and exists (select 1 from public.project_decisions y where y.project_id = pr.id and y.about = 'drawings' and y.decision = 'approved' and y.created_at >= pr.stage_changed_at) then
      raise exception 'This decision is recorded already.'; end if;
    insert into public.project_decisions (project_id, about, decision, agreed_by, agreed_how, agreed_on, note, recorded_by)
      values (pr.id, what, record_client_decision.decision, who, how, record_client_decision.agreed_on, said, auth.uid());
    -- What a decision on a quotation in Documents does as well (0072, 0074): the project moves on, nobody chases the client.
    perform set_config('bp.system_move', 'on', true);
    if what = 'quote' then
      insert into public.stage_events (project_id, from_stage, to_stage, note, visible_to_client, actor_id)
        values (pr.id, pr.stage, case when yes then 'accepted' else 'in_review' end::public.project_stage,
          case when yes then 'Quotation accepted.' else 'Changes requested on the quotation.' end, true, null);
      if yes then
        insert into public.tasks (title, kind, due_on, assignee_id, project_id, created_by)
          values ('Confirm the order with the client', 'call', public.add_workdays(current_date, 1), pr.assignee_id, pr.id, null);
      end if;
    end if;
    update public.project_internal i set waiting_on = null, chase_on = null where i.project_id = pr.id and i.waiting_on = 'client';
    perform set_config('bp.system_move', '', true);
  else
    raise exception 'Unknown decision.';
  end if;
end $$;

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
  update public.project_decisions set project_id = into_id where project_id = from_id;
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
  -- Who was invited to the merged project is invited to this one, and its client keeps being the client (0087).
  update public.project_invites i set project_id = into_id where i.project_id = from_id and not exists (select 1 from public.project_invites o where o.project_id = into_id and lower(o.email) = lower(i.email));
  update public.projects t set owner_id = f.owner_id from public.projects f where t.id = into_id and f.id = from_id and t.owner_id is null;
  insert into public.project_people (project_id, person_id, role, is_main) select into_id, person_id, role, false from public.project_people where project_id = from_id on conflict do nothing;
  insert into public.project_companies (project_id, company_id, role) select into_id, company_id, role from public.project_companies where project_id = from_id on conflict do nothing;
  update public.projects set archived_at = now() where id = from_id;
  insert into public.crm_log (project_id, entity, entity_id, field, old_val, new_val, actor_id) values
    (into_id, 'project', from_id, 'merged', f, t, auth.uid()), (from_id, 'project', into_id, 'merged', f, t, auth.uid());
end $$;
