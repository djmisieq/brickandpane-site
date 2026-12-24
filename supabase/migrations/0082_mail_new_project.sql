-- A project from an email (brickandpane-docs/docs/SYSTEM-CRM-POCZTA.md, points 3 and 4): one click on a conversation that
-- is on no project. Always a person's click; the system never makes a project by itself.
--   * Stage "submitted" with the next BP number, the name from the subject, the whole conversation filed on it, the
--     sender as its contact, nobody assigned (the owner's decision of 30.11.2026: everyone assigns themselves).
--   * As with an enquiry (convert_request, 0024): a client with a portal account becomes the owner; for anybody else the
--     invitation is written down, and no email goes out until somebody sends it from the project.
--   * An enquiry from the website by the same address is turned into a project there, so nobody is entered twice.
--   * New: an answer to an email that was filed on a project by hand is filed on the same project (by In-Reply-To, then
--     References, never by the subject). A client with several projects keeps each conversation where it belongs.
-- Additive: two functions and one trigger; no existing email is changed.

create function public.mail_new_project(mid uuid, project_name text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m record; a text; tid uuid; me uuid := auth.uid(); client uuid; person uuid; pid uuid; nm text; bp text;
begin
  select mm.*, ac.address into m from public.mail_messages mm join public.mail_accounts ac on ac.id = mm.account_id where mm.id = mid;
  if not found or not public.is_staff() or not public.mail_box_visible(m.address) then raise exception 'That conversation is not on your list.' using errcode = '42501'; end if;
  a := lower(m.from_addr);
  select x.thread_id into tid from public.mail_thread_messages x where x.message_id = mid;
  -- Two people on the same email: the second one waits here and is told below.
  perform 1 from public.mail_threads t where t.id = tid for update;
  if tid is null or exists (select 1 from public.mail_thread_messages x join public.mail_messages y on y.id = x.message_id where x.thread_id = tid and y.project_id is not null) then
    raise exception 'This conversation is already on a project.';
  end if;
  if a like '%@brickandpane.co.uk' or a ~ '^(mailer-daemon|postmaster)@' or crm_private.mail_supplier(array[a]) then raise exception 'A project starts from a client’s email, not from a supplier’s or our own.'; end if;
  if exists (select 1 from public.contact_requests r where lower(r.email) = a and r.project_id is null and r.status in ('new', 'replied')) then
    raise exception 'This person has sent an enquiry from the website. Make the project from it, under Enquiries: this email will join it.';
  end if;

  nm := btrim(regexp_replace(regexp_replace(coalesce(m.subject, ''), '^\s*((re|fw|fwd|aw|odp|pd|wg)\s*(\[\d+\])?\s*:\s*)+', '', 'i'), '\s+', ' ', 'g'));
  nm := left(coalesce(nullif(btrim(project_name), ''), nullif(nm, ''), nullif(btrim(m.from_name), ''), a), 200);
  select u.id into client from auth.users u join public.profiles p on p.id = u.id
    where lower(u.email) = a and u.email_confirmed_at is not null and p.role <> 'staff' limit 1;
  insert into public.projects (name, owner_id) values (nm, coalesce(client, me)) returning id, ref into pid, bp;
  if client is null then
    delete from public.project_members where project_id = pid and user_id = me;
    insert into public.project_invites (project_id, email, role, invited_by, make_owner) values (pid, a, 'client', me, true)
      on conflict (project_id, email) do update set make_owner = true;
  end if;
  update public.project_internal set source = 'email' where project_id = pid;

  select p.id into person from public.people p where lower(btrim(p.email)) = a order by p.created_at limit 1;
  if person is null then
    insert into public.people (full_name, email) values (left(coalesce(nullif(btrim(m.from_name), ''), a), 200), a) returning id into person;
  end if;
  insert into public.project_people (project_id, person_id, role, is_main) values (pid, person, 'contact', true);

  update public.mail_messages x set project_id = pid, auto_off = false
  from public.mail_thread_messages y where y.message_id = x.id and y.thread_id = tid and not x.dismissed;
  insert into public.thread_events (thread_id, actor_id, kind, data) values (tid, me, 'state', jsonb_build_object('project', bp));
  return jsonb_build_object('id', pid, 'ref', bp, 'name', nm);
end $$;
revoke all on function public.mail_new_project(uuid, text) from public, anon;
grant execute on function public.mail_new_project(uuid, text) to authenticated;

-- A problem here never stops the sync: the email then goes by its address, as before.
create function crm_private.mail_project_of_answer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.project_id is null and not new.auto_off then
    select p.project_id into new.project_id from public.mail_messages p
    where p.project_id is not null and p.message_id <> ''
      and p.message_id = any (array_remove(array[new.in_reply_to] || regexp_split_to_array(coalesce(new.refs, ''), '\s+'), null))
    order by (p.message_id = new.in_reply_to) desc nulls last, p.sent_at desc nulls last limit 1;
  end if;
  return new;
exception when others then
  raise warning 'mail project skipped: %', sqlerrm;
  return new;
end $$;
revoke all on function crm_private.mail_project_of_answer() from public, anon, authenticated;
create trigger mail_project_answer before insert on public.mail_messages for each row execute function crm_private.mail_project_of_answer();
