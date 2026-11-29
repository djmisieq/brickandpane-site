-- The client's "next step" belongs to one stage (comprehensive test 29.11.2026, BP-K-01/02: the portal showed the
-- team's own notes, e.g. "Prepare the quotation.", as the client's "Your action", and kept "We'll confirm receipt."
-- on closed projects). Additive only: one new column and a trigger; set_stage() also records the stage.
--   * projects.next_step_stage: the stage the text in next_step was written for. The portal shows next_step only
--     while the project is still at that stage; otherwise the client reads the stage's own text (js/portal/core.js
--     clientNext). Existing rows keep their next_step untouched and get NULL here, so their old texts stop showing
--     to clients until someone on the team writes a step for the current stage.

alter table public.projects add column if not exists next_step_stage public.project_stage;
comment on column public.projects.next_step_stage is
  'The stage next_step was written for. Shown to the client only while stage = next_step_stage (0060).';

create or replace function public.projects_next_step_stage() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.next_step_stage := case when coalesce(new.next_step, '') <> '' then new.stage end;
  elsif new.next_step is distinct from old.next_step then
    new.next_step_stage := case when coalesce(new.next_step, '') <> '' then new.stage end;
  elsif auth.uid() is not null and not public.is_staff() then
    new.next_step_stage := old.next_step_stage; -- only the team (or set_stage) says which stage a text is for
  end if;
  return new;
end $$;
drop trigger if exists projects_next_step_stage on public.projects;
create trigger projects_next_step_stage before insert or update on public.projects
  for each row execute function public.projects_next_step_stage();

-- set_stage as in 0049, plus: a next step passed with the move is the client's step for the new stage.
create or replace function public.set_stage(pid uuid, to_stage public.project_stage, note text default '', visible boolean default false,
  next_step text default null, due_at timestamptz default null) returns void
language plpgsql security definer set search_path = public as $$
declare cur public.project_stage;
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  select stage into cur from public.projects where id = pid for update;
  if cur is null then raise exception 'Project not found.'; end if;
  insert into public.stage_events (project_id, from_stage, to_stage, note, visible_to_client, actor_id)
    values (pid, cur, set_stage.to_stage, coalesce(set_stage.note, ''), coalesce(visible, false), auth.uid());
  update public.projects set due_at = set_stage.due_at, next_step = coalesce(set_stage.next_step, projects.next_step) where id = pid;
  if set_stage.next_step is not null then
    update public.projects set next_step_stage = case when set_stage.next_step <> '' then set_stage.to_stage end where id = pid;
  end if;
end $$;
revoke all on function public.set_stage(uuid, public.project_stage, text, boolean, text, timestamptz) from public, anon;
grant execute on function public.set_stage(uuid, public.project_stage, text, boolean, text, timestamptz) to authenticated;
