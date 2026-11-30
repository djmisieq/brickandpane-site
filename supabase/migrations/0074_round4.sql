-- Round 4 of the live audit (30.11.2026, docs/FEEDBACK-RUNDA4-2026-11-30.md). Additive only.
--   1. BP-R4-03: the survey date is in the project history like the other dates (crm_log_projects).
--   2. BP-R4-11: approvals in the live channel, so "Ask for changes" reaches the quote page and the portal at once.
--   3. BP-R4-04: who has a reply open, read through a function (mail_replying_list), errors said, not swallowed.
--   4. BP-R4-10: projects.is_test, a flag that sticks: set from the name "(TEST)", kept after a rename, set by staff
--      for a project made from a test enquiry. owner_dashboard() of 0064 leaves flagged projects out too.
--   5. BP-R4-42: renaming a project is logged (it already was: 'name' is in crm_log_projects) and staff-only for clients.

-- ---------- 1. the survey date in the history ----------
do $$ begin
  drop trigger if exists crm_log_projects on public.projects;
  create trigger crm_log_projects after update on public.projects for each row
    execute function public.crm_log_change('id', 'project', 'id', 'assignee_id', 'due_at', 'delivery_at', 'install_at', 'survey_at', 'name', 'location');
end $$;

-- ---------- 2. approvals live ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'approvals') then
    execute 'alter publication supabase_realtime add table public.approvals';
  end if;
end $$;

-- ---------- 3. who is replying ----------
create or replace function public.mail_replying_list() returns table (thread_key text, user_id uuid, at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  return query select r.thread_key, r.user_id, r.at from public.mail_replying r
    where r.at >= now() - interval '3 minutes' and r.user_id <> auth.uid();
end $$;
revoke all on function public.mail_replying_list() from public, anon;
grant execute on function public.mail_replying_list() to authenticated;

-- ---------- 4. the test flag ----------
alter table public.projects add column if not exists is_test boolean not null default false;

create or replace function public.projects_test_flag() returns trigger
language plpgsql as $$
begin
  if public.is_test_name(new.name) then new.is_test := true; end if;
  if tg_op = 'UPDATE' and old.is_test and not new.is_test and not public.is_staff() then new.is_test := true; end if;
  return new;
end $$;
drop trigger if exists projects_test_flag on public.projects;
create trigger projects_test_flag before insert or update of name, is_test on public.projects for each row execute function public.projects_test_flag();

-- Staff mark a project as a test one (a project made from a test enquiry whose name has no "(TEST)").
create or replace function public.mark_project_test(pid uuid, on_off boolean default true) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  update public.projects set is_test = on_off or public.is_test_name(name) where id = pid;
end $$;
revoke all on function public.mark_project_test(uuid, boolean) from public, anon;
grant execute on function public.mark_project_test(uuid, boolean) to authenticated;

-- Test records only: the flag on projects named "(TEST)" and on projects made from an enquiry named "(TEST)".
update public.projects p set is_test = true where not p.is_test and (public.is_test_name(p.name)
  or exists (select 1 from public.contact_requests r where r.project_id = p.id and public.is_test_name(concat_ws(' ', r.name, r.company, r.message))));

-- A client may not clear the flag or rename past the guard: the 0072 guard with is_test and name added.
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
    new.archived_at is distinct from old.archived_at or new.is_test is distinct from old.is_test) then
    raise exception 'only staff can change stage, owner, assignee, reference, dates or estimates';
  end if;
  new.updated_at = now();
  return new;
end $$;

-- owner_dashboard() as in 0064, the flag counted with the name.
create or replace function public.owner_dashboard(days int default 90) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(days => greatest(1, least(days, 3650))); out jsonb;
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  with
  proj as (select p.id, p.ref, p.name, p.is_test, p.stage, p.created_at, p.assignee_id, i.value_gbp, i.source, i.campaign, i.lost_reason
           from public.projects p left join public.project_internal i on i.project_id = p.id where not (p.is_test or public.is_test_name(p.name))),
  enq as (select * from public.contact_requests where created_at >= since and status <> 'spam' and not public.is_test_name(concat_ws(' ', name, company))),
  firstsend as (select coalesce(s.project_id, (select i.project_id from public.project_internal i where i.hubspot_deal_id = s.hubspot_deal_id limit 1)) as pid,
                       min(s.created_at) as at
                from public.quote_sends s group by 1),
  reached as (select project_id, to_stage, min(created_at) as at from public.stage_events group by 1, 2),
  quoted as (select p.id, coalesce(f.at, r.at) as at from proj p left join firstsend f on f.pid = p.id
             left join reached r on r.project_id = p.id and r.to_stage = 'quote_issued' where coalesce(f.at, r.at) is not null),
  won as (select p.*, r.at from proj p join reached r on r.project_id = p.id and r.to_stage = 'accepted'),
  lost as (select p.*, r.at from proj p join reached r on r.project_id = p.id and r.to_stage = 'closed'
           where not exists (select 1 from reached w where w.project_id = p.id and w.to_stage = 'accepted')),
  inplay as (select q.id, q.reference, q.project_id, s.created_at as sent_at, s.total / (1 + s.vat_rate / 100) as net
             from public.quotes q join lateral (select * from public.quote_sends x where x.quote_id = q.id order by x.created_at desc limit 1) s on true
             where q.status = 'sent' and (q.project_id is null or q.project_id in (select id from proj)) and not public.is_test_name(q.data ->> 'customerName')),
  marg as (select p.id, p.ref, p.name, public.project_margin(p.id) as m from proj p
           where p.stage not in ('closed') and exists (select 1 from public.supplier_quotes c where c.project_id = p.id and c.status = 'accepted'))
  select jsonb_build_object(
    'days', days,
    'enquiries', (select count(*) from enq),
    'enquiries_by_source', (select coalesce(jsonb_agg(jsonb_build_object('source', s, 'n', n) order by n desc), '[]') from
      (select coalesce(i.source, 'unknown') s, count(*) n from public.projects p left join public.project_internal i on i.project_id = p.id
       where p.created_at >= since and not (p.is_test or public.is_test_name(p.name)) group by 1) x),
    'projects_new', (select count(*) from proj where created_at >= since),
    'quoted', (select count(*) from quoted q join proj p on p.id = q.id where p.created_at >= since),
    'won', (select count(*) from won where at >= since),
    'won_value', (select coalesce(sum(value_gbp), 0) from won where at >= since),
    'lost', (select count(*) from lost where at >= since),
    'lost_reasons', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'n', n) order by n desc), '[]') from
      (select coalesce(nullif(trim(lost_reason), ''), '—') reason, count(*) n from lost where at >= since group by 1) x),
    'reply_hours_median', (select round((percentile_cont(0.5) within group (order by extract(epoch from replied_at - created_at) / 3600))::numeric, 1)
      from enq where replied_at is not null),
    'replied_known', (select count(*) from enq where replied_at is not null),
    'unanswered', (select count(*) from public.contact_requests where status = 'new' and not public.is_test_name(concat_ws(' ', name, company))),
    'quote_days_median', (select round((percentile_cont(0.5) within group (order by extract(epoch from q.at - p.created_at) / 86400))::numeric, 1)
      from quoted q join proj p on p.id = q.id where q.at >= since),
    'in_play', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'reference', reference, 'project_id', project_id, 'sent_at', sent_at, 'net', round(net, 2)) order by sent_at), '[]') from inplay),
    'in_play_value', (select coalesce(round(sum(net), 2), 0) from inplay),
    'margin', (select jsonb_build_object('projects', count(*), 'sale', coalesce(round(sum((m->>'sale_gbp')::numeric), 2), 0), 'cost', coalesce(round(sum((m->>'cost_gbp')::numeric), 2), 0),
      'low', coalesce(jsonb_agg(jsonb_build_object('id', id, 'ref', ref, 'name', name, 'pct', (m->>'margin_pct')::numeric)) filter (where (m->>'margin_pct')::numeric < 20), '[]'))
      from marg where m->>'sale_gbp' is not null),
    'paid', (select coalesce(sum(amount), 0) from public.payments where paid_at >= since and project_id in (select id from proj)),
    'due_30', (select coalesce(sum(amount), 0) from public.payments where project_id in (select id from proj) and paid_at is null and due_date >= now() and due_date < now() + interval '30 days'),
    'overdue', (select coalesce(sum(amount), 0) from public.payments where project_id in (select id from proj) and paid_at is null and due_date < now()),
    'paid_by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(mo, 'YYYY-MM'), 'gbp', gbp) order by mo), '[]') from
      (select date_trunc('month', paid_at) mo, sum(amount) gbp from public.payments where project_id in (select id from proj) and paid_at >= date_trunc('month', now()) - interval '5 months' group by 1) x),
    'workload', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name, 'projects', np, 'tasks', nt) order by np desc), '[]') from
      (select pr.id, pr.full_name,
         (select count(*) from proj p where p.assignee_id = pr.id and p.stage not in ('completed', 'closed', 'on_hold')) np,
         (select count(*) from public.tasks t where t.assignee_id = pr.id and t.done_at is null and (t.project_id is null or t.project_id in (select id from proj))) nt
       from public.profiles pr where pr.role = 'staff') x)
  ) into out;
  return out;
end $$;
revoke execute on function public.owner_dashboard(int) from public, anon;
grant execute on function public.owner_dashboard(int) to authenticated;

-- ---------- 6. a document hidden from the client leaves the portal at once (BP-R4-15) ----------
-- A row the client may no longer read never reaches them on the live channel, so the project row is touched: the
-- client hears "the project changed" and the portal reads its documents again.
create or replace function public.documents_touch_project() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.visible_to_client is distinct from old.visible_to_client or new.superseded_at is distinct from old.superseded_at
     or new.approval is distinct from old.approval or new.withdrawn_reason is distinct from old.withdrawn_reason then
    update public.projects set updated_at = now() where id = new.project_id;
  end if;
  return null;
end $$;
revoke execute on function public.documents_touch_project() from public, anon, authenticated;
drop trigger if exists documents_touch_project on public.documents;
create trigger documents_touch_project after update on public.documents for each row execute function public.documents_touch_project();

-- ---------- 7. the team of a project: an invitation cancelled or sent by email by staff (BP-R4-21) ----------
-- Members themselves are changed and removed by staff through the table ("members staff write", 0001; crm_log keeps it).
create or replace function public.cancel_invite(inv uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  delete from public.project_invites where id = inv;
end $$;
revoke all on function public.cancel_invite(uuid) from public, anon;
grant execute on function public.cancel_invite(uuid) to authenticated;

create or replace function public.send_invite_email(inv uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  update public.project_invites set send_email = true where id = inv and emailed_at is null;
  if found then perform public.invite_email(inv); end if;
end $$;
revoke all on function public.send_invite_email(uuid) from public, anon;
grant execute on function public.send_invite_email(uuid) to authenticated;

-- ---------- 8. a client made owner by staff hears it (BP-R4-34) ----------
-- convert_request() puts the enquiry's account on the project as owner without a word; invite_member() already tells
-- the people it adds (and never adds an owner), and a client starting their own project needs no notice.
create or replace function public.members_owner_told() returns trigger
language plpgsql security definer set search_path = public as $$
declare pname text;
begin
  if new.role <> 'owner' or auth.uid() is null or auth.uid() = new.user_id or not public.is_staff() then return null; end if;
  if exists (select 1 from public.profiles where id = new.user_id and role = 'staff') then return null; end if;
  select name into pname from public.projects where id = new.project_id;
  insert into public.notifications (user_id, project_id, type, title, body)
    values (new.user_id, new.project_id, 'invite', 'You''ve been added to ' || coalesce(pname, 'a project'), 'As owner.');
  return null;
end $$;
revoke execute on function public.members_owner_told() from public, anon, authenticated;
drop trigger if exists members_owner_told on public.project_members;
create trigger members_owner_told after insert on public.project_members for each row execute function public.members_owner_told();

-- ---------- 9. "Ask for changes" puts the ball with the team (BP-R4-11) ----------
-- A client asking to change the quotation in force no longer leaves the project "waiting on you": it goes back to
-- technical review, which both sides see at once, like an acceptance moves it on (quote_accept_moves, 0072).
create or replace function public.quote_changes_moves() returns trigger
language plpgsql security definer set search_path = public as $$
declare doc public.documents; pr public.projects;
begin
  if new.decision <> 'changes_requested' then return null; end if;
  select * into doc from public.documents where id = new.document_id;
  if doc.id is null or doc.kind <> 'quote' or doc.superseded_at is not null then return null; end if;
  select * into pr from public.projects where id = doc.project_id;
  if pr.id is null or pr.stage <> 'quote_issued' then return null; end if;
  begin
    perform set_config('bp.system_move', 'on', true);
    insert into public.stage_events (project_id, from_stage, to_stage, note, visible_to_client, actor_id)
      values (pr.id, pr.stage, 'in_review', 'Changes requested on the quotation.', true, null);
    update public.project_internal set waiting_on = null, chase_on = null where project_id = pr.id and waiting_on = 'client';
    perform set_config('bp.system_move', '', true);
  exception when others then
    perform set_config('bp.system_move', '', true);
    raise warning 'change request follow-up skipped: %', sqlerrm;
  end;
  return null;
end $$;
revoke execute on function public.quote_changes_moves() from public, anon, authenticated;
drop trigger if exists quote_changes_moves on public.approvals;
create trigger quote_changes_moves after insert on public.approvals for each row execute function public.quote_changes_moves();
