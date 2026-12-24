-- Up to two staff owners; keep the existing single-assignee screen compatible.
create schema if not exists crm_private;
revoke all on schema crm_private from public, anon, authenticated;
grant usage on schema crm_private to authenticated;

create table public.project_owners (
  project_id uuid not null references public.projects(id) on delete cascade,
  staff_id uuid not null references public.profiles(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  primary key (project_id, staff_id)
);
create index project_owners_staff on public.project_owners(staff_id, project_id);
alter table public.project_owners enable row level security;
revoke all on public.project_owners from public, anon, authenticated;
grant select on public.project_owners to authenticated;
create policy "staff read project owners" on public.project_owners
  for select to authenticated using ((select public.is_staff()));

insert into public.project_owners (project_id, staff_id)
select p.id, p.assignee_id
from public.projects p join public.profiles u on u.id = p.assignee_id
where u.role = 'staff'
on conflict do nothing;

-- "Nobody" picked on the board, the list or the sheet takes the first owner off. The other owner, if there is one,
-- takes their place, so the board never says "unassigned" about a project somebody looks after.
create function crm_private.promote_co_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is null and old.assignee_id is not null then
    select o.staff_id into new.assignee_id
    from public.project_owners o join public.profiles u on u.id = o.staff_id and u.role = 'staff'
    where o.project_id = new.id and o.staff_id <> old.assignee_id
    order by o.assigned_at, o.staff_id limit 1;
  end if;
  return new;
end $$;
revoke all on function crm_private.promote_co_owner() from public, anon, authenticated;
create trigger projects_zz_promote_co_owner before update of assignee_id on public.projects
  for each row execute function crm_private.promote_co_owner();

create function crm_private.mirror_legacy_assignee() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.assignee_id is not distinct from new.assignee_id then return new; end if;
    delete from public.project_owners where project_id = new.id and staff_id = old.assignee_id;
  end if;
  if exists (select 1 from public.profiles where id = new.assignee_id and role = 'staff') then
    if not exists (select 1 from public.project_owners where project_id = new.id and staff_id = new.assignee_id)
       and (select count(*) from public.project_owners o join public.profiles u on u.id = o.staff_id and u.role = 'staff'
            where o.project_id = new.id) >= 2 then
      raise exception using errcode = '23514', message = 'A project can have at most two staff owners.';
    end if;
    insert into public.project_owners(project_id, staff_id) values (new.id, new.assignee_id)
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function crm_private.mirror_legacy_assignee() from public, anon, authenticated;
create trigger project_mirror_assignee after insert or update of assignee_id on public.projects
  for each row execute function crm_private.mirror_legacy_assignee();

create function crm_private.set_my_project_ownership(p_project_id uuid, p_assigned boolean) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  legacy_assignee uuid;
  successor uuid;
  owners uuid[];
begin
  if actor is null or not public.is_staff() then
    raise exception using errcode = '42501', message = 'Staff only.';
  end if;
  if p_assigned is null then raise exception using errcode = '22004', message = 'Choose whether to join or leave.'; end if;
  -- The project row also serializes writes from the old single-assignee screen.
  select assignee_id into legacy_assignee from public.projects where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Project not found.'; end if;
  select coalesce(array_agg(o.staff_id order by o.assigned_at, o.staff_id), '{}'::uuid[]) into owners
  from public.project_owners o join public.profiles u on u.id = o.staff_id and u.role = 'staff'
  where o.project_id = p_project_id;

  if p_assigned and not (actor = any(owners)) then
    if cardinality(owners) >= 2 then
      raise exception using errcode = '23514', message = 'A project can have at most two staff owners.';
    end if;
    -- Clean up stale assignments when a former staff member lost access.
    delete from public.project_owners o where o.project_id = p_project_id and not (o.staff_id = any(owners));
    if legacy_assignee is null or not (legacy_assignee = any(owners)) then
      update public.projects set assignee_id = coalesce(owners[1], actor) where id = p_project_id;
    end if;
    insert into public.project_owners(project_id, staff_id) values (p_project_id, actor) on conflict do nothing;
  elsif not p_assigned and actor = any(owners) then
    delete from public.project_owners where project_id = p_project_id and staff_id = actor;
    if legacy_assignee = actor then
      successor := (array_remove(owners, actor))[1];
      update public.projects set assignee_id = successor where id = p_project_id;
    end if;
  end if;

  return array(
    select o.staff_id from public.project_owners o
    join public.profiles u on u.id = o.staff_id and u.role = 'staff'
    where o.project_id = p_project_id order by o.assigned_at, o.staff_id
  );
end $$;
revoke all on function crm_private.set_my_project_ownership(uuid, boolean) from public, anon, authenticated;
grant execute on function crm_private.set_my_project_ownership(uuid, boolean) to authenticated;

create function public.set_my_project_ownership(p_project_id uuid, p_assigned boolean) returns uuid[]
language sql security invoker set search_path = '' as $$
  select crm_private.set_my_project_ownership(p_project_id, p_assigned);
$$;
revoke all on function public.set_my_project_ownership(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_my_project_ownership(uuid, boolean) to authenticated;

-- ---------- the second owner counts wherever the first one does ----------
-- notify_staff() as in 0073, with both owners.
create or replace function public.notify_staff(p uuid, t text, ttl text, b text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, project_id, type, title, body)
  select distinct u, p, t, ttl, b from (
    select assignee_id u from public.projects where id = p and assignee_id is not null
    union select o.staff_id from public.project_owners o join public.profiles pr on pr.id = o.staff_id where o.project_id = p and pr.role = 'staff'
    union select m.user_id from public.project_members m join public.profiles pr on pr.id = m.user_id where m.project_id = p and pr.role = 'staff'
    union select tk.assignee_id from public.tasks tk join public.profiles pr on pr.id = tk.assignee_id where tk.project_id = p and tk.done_at is null and pr.role = 'staff'
    union select w.user_id from public.project_watchers w join public.profiles pr on pr.id = w.user_id where w.project_id = p and pr.role = 'staff'
  ) x where u is not null;
  if not found then
    insert into public.notifications (user_id, project_id, type, title, body)
    select id, p, t, ttl, b from public.profiles where role = 'staff' and (t <> 'new_project' or notify_new_projects);
  end if;
end $$;
revoke execute on function public.notify_staff(uuid, text, text, text) from public, anon, authenticated;

-- on_mail_in() as in 0063, with both owners.
create or replace function public.on_mail_in() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.direction <> 'in' or lower(coalesce(new.from_addr, '')) like '%@brickandpane.co.uk' then return null; end if;
  for r in
    select distinct p.id, w.staff_id from public.projects p
    cross join lateral (
      select p.assignee_id as staff_id where p.assignee_id is not null
      union select o.staff_id from public.project_owners o join public.profiles pr on pr.id = o.staff_id where o.project_id = p.id and pr.role = 'staff'
    ) w
    where p.stage::text not in ('closed', 'completed') and (
      p.id = new.project_id or (new.project_id is null and exists (
        select 1 from public.mail_project_addresses() k
        where k.project_id = p.id and (k.addr = lower(new.from_addr) or (k.addr like '@%' and lower(new.from_addr) like '%' || k.addr)))))
  loop
    insert into public.notifications (user_id, project_id, type, title, body)
    values (r.staff_id, r.id, 'mail', 'New email: ' || left(coalesce(nullif(new.subject, ''), '(no subject)'), 160), concat_ws(' · ', nullif(new.from_name, ''), new.from_addr));
  end loop;
  return null;
exception when others then
  raise warning 'mail notification skipped: %', sqlerrm; -- a notification problem never stops the sync
  return null;
end $$;
revoke execute on function public.on_mail_in() from public, anon, authenticated;

-- owner_dashboard() as in 0074: a project counts for each of its owners in "Who carries what".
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
         (select count(*) from proj p where (p.assignee_id = pr.id or exists (select 1 from public.project_owners o where o.project_id = p.id and o.staff_id = pr.id))
            and p.stage not in ('completed', 'closed', 'on_hold')) np,
         (select count(*) from public.tasks t where t.assignee_id = pr.id and t.done_at is null and (t.project_id is null or t.project_id in (select id from proj))) nt
       from public.profiles pr where pr.role = 'staff') x)
  ) into out;
  return out;
end $$;
revoke execute on function public.owner_dashboard(int) from public, anon;
grant execute on function public.owner_dashboard(int) to authenticated;

-- A colleague joining or leaving shows at once on the other screens.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'project_owners') then
    execute 'alter publication supabase_realtime add table public.project_owners';
  end if;
end $$;
