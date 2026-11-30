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

create function crm_private.mirror_legacy_assignee() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.assignee_id is not distinct from new.assignee_id then return new; end if;
    delete from public.project_owners where project_id = new.id and staff_id = old.assignee_id;
  end if;
  if exists (select 1 from public.profiles where id = new.assignee_id and role = 'staff') then
    if not exists (select 1 from public.project_owners where project_id = new.id and staff_id = new.assignee_id)
       and (select count(*) from public.project_owners where project_id = new.id) >= 2 then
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
