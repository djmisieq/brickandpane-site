-- Round 4, the rest (30.11.2026, docs/FEEDBACK-RUNDA4-2026-11-30.md). Additive only.
--   1. BP-R4-23: a personal mailbox is private to its owner unless the owner shares it. contact@ stays shared. Emails
--      of a private mailbox that belong to a project are still seen on that project (the team's correspondence).
--   2. BP-R4-20: the client confirms the handover record in the portal, or reports issues; the team hears it.
--   3. Purchases (wytyczna 30, BP-R4-17): an order sent, confirmed, on its way, delivered; one list over all projects.
--   4. BP-K-43: the projects whose instalments do not add up to the quotation in force, for the team to check by hand.

-- ---------- 1. private mailboxes ----------
alter table public.mail_accounts add column if not exists shared boolean not null default false;

create or replace function public.mail_box_visible(addr text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_staff() and (
    public.mail_box_owner(addr) is null or public.mail_box_owner(addr) = auth.uid()
    or exists (select 1 from public.mail_accounts a where lower(a.address) = lower(addr) and a.shared));
$$;
revoke all on function public.mail_box_visible(text) from public, anon;
grant execute on function public.mail_box_visible(text) to authenticated;

-- The mailboxes a person sees in Email: shared ones, their own, and those a colleague shares.
create or replace function public.mail_boxes_visible()
returns table (address text, mode text, last_run_at timestamptz, last_error text, mine boolean, shared boolean, personal boolean)
language sql stable security definer set search_path = public as $$
  select a.address, a.mode, a.last_run_at, a.last_error, public.mail_box_owner(a.address) = auth.uid(), a.shared,
         public.mail_box_owner(a.address) is not null
  from public.mail_accounts a
  where public.is_staff() and public.mail_box_visible(a.address)
  order by a.created_at;
$$;
revoke all on function public.mail_boxes_visible() from public, anon;
grant execute on function public.mail_boxes_visible() to authenticated;

create or replace function public.set_my_mailbox_shared(on_off boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  update public.mail_accounts a set shared = on_off where public.mail_box_owner(a.address) = auth.uid();
  if not found then raise exception 'You have no mailbox of your own in the CRM.'; end if;
end $$;
revoke all on function public.set_my_mailbox_shared(boolean) from public, anon;
grant execute on function public.set_my_mailbox_shared(boolean) to authenticated;

-- mail_list() as in 0073, with the privacy rule: in Email (no project) only visible mailboxes; on a project every
-- email of that project, whichever mailbox it came through.
create or replace function public.mail_list(pid uuid default null, unassigned boolean default false, lim int default 100)
returns table (id uuid, account text, folder text, direction text, from_addr text, from_name text, to_addrs text[],
               cc_addrs text[], subject text, sent_at timestamptz, body_text text, attachments jsonb, too_large boolean,
               message_id text, in_reply_to text, dismissed boolean, manual_project uuid, projects uuid[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  with k as (select * from public.mail_project_addresses() where project_id is not null),
  vis as (select a.id from public.mail_accounts a where public.mail_box_visible(a.address)),
  m as (
    select mm.*, a.address,
      case when mm.project_id is not null then array[mm.project_id] when mm.auto_off then array[]::uuid[] else
        array(select distinct x.pid from (
          select k.project_id as pid from k
           where k.addr = any (array[lower(mm.from_addr)] || mm.to_addrs || mm.cc_addrs)
              or (k.addr like '@%' and exists (select 1 from unnest(array[lower(mm.from_addr)] || mm.to_addrs || mm.cc_addrs) y where y like '%' || k.addr))
          union
          select w.project_id from public.mail_keywords w where position(lower(w.keyword) in lower(mm.subject)) > 0
        ) x)
      end as pids
    from public.mail_messages mm join public.mail_accounts a on a.id = mm.account_id
    where pid is not null or mm.account_id in (select vis.id from vis)
  )
  select m.id, m.address, m.folder, m.direction, m.from_addr, m.from_name, m.to_addrs, m.cc_addrs, m.subject, m.sent_at,
         m.body_text, m.attachments, m.too_large, m.message_id, m.in_reply_to, m.dismissed, m.project_id, m.pids
  from m
  where (pid is null or pid = any (m.pids))
    and (not unassigned or (cardinality(m.pids) = 0 and not m.dismissed))
  order by m.sent_at desc nulls last
  limit least(greatest(lim, 1), 3000);
end $$;
revoke execute on function public.mail_list(uuid, boolean, int) from public, anon;
grant execute on function public.mail_list(uuid, boolean, int) to authenticated;

-- ---------- 2. the client confirms the handover ----------
alter table public.handover_records
  add column if not exists client_decision text check (client_decision in ('confirmed', 'issues')),
  add column if not exists client_note text check (client_note is null or length(client_note) <= 2000),
  add column if not exists client_decided_at timestamptz,
  add column if not exists client_decided_by uuid references public.profiles (id) on delete set null;

-- What the client sees of a handover record: its document and their own decision (the record itself is the team's).
create or replace function public.client_handover(doc uuid)
returns table (id uuid, client_decision text, client_note text, client_decided_at timestamptz)
language sql stable security definer set search_path = public as $$
  select h.id, h.client_decision, h.client_note, h.client_decided_at from public.handover_records h
  where h.document_id = doc and (public.is_staff() or public.is_member(h.project_id))
  order by h.created_at desc limit 1;
$$;
revoke all on function public.client_handover(uuid) from public, anon;
grant execute on function public.client_handover(uuid) to authenticated;

create or replace function public.client_decide_handover(doc uuid, ok boolean, note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare h public.handover_records; pname text;
begin
  select * into h from public.handover_records where document_id = doc order by created_at desc limit 1;
  if h.id is null then raise exception 'That handover record is not there.'; end if;
  if not exists (select 1 from public.project_members m where m.project_id = h.project_id and m.user_id = auth.uid() and m.role in ('owner', 'client')) then
    raise exception 'Only the client can confirm the handover.';
  end if;
  if not ok and length(trim(coalesce(note, ''))) < 3 then raise exception 'Write what is wrong.'; end if;
  update public.handover_records set client_decision = case when ok then 'confirmed' else 'issues' end,
    client_note = nullif(left(trim(coalesce(note, '')), 2000), ''), client_decided_at = now(), client_decided_by = auth.uid()
  where id = h.id;
  select name into pname from public.projects where id = h.project_id;
  perform public.notify_staff(h.project_id, 'handover',
    case when ok then 'Handover confirmed: ' else 'Handover issues: ' end || coalesce(pname, ''),
    coalesce(nullif(left(trim(coalesce(note, '')), 300), ''), case when ok then 'The client confirmed the handover in the portal.' else '' end));
end $$;
revoke all on function public.client_decide_handover(uuid, boolean, text) from public, anon;
grant execute on function public.client_decide_handover(uuid, boolean, text) to authenticated;

-- ---------- 3. purchases ----------
alter table public.supplier_quotes
  add column if not exists sent_on date,
  add column if not exists shipped_on date,
  add column if not exists delivered_on date;
grant update (sent_on, shipped_on, delivered_on) on public.supplier_quotes to authenticated;
do $$ begin
  drop trigger if exists crm_log_sq on public.supplier_quotes;
  create trigger crm_log_sq after insert or update or delete on public.supplier_quotes for each row
    execute function public.crm_log_change('project_id', 'supplier_quote', 'id', 'project_id', 'company_id', 'supplier', 'amount', 'currency', 'status', 'po_number', 'confirmed_on', 'eta', 'sent_on', 'shipped_on', 'delivered_on');
end $$;

-- ---------- 4. instalments that do not add up to the quotation in force ----------
create or replace function public.payments_mismatch()
returns table (project_id uuid, ref text, name text, instalments numeric, quote_net numeric, quote_gross numeric, is_test boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
  with q as (
    select distinct on (d.project_id) d.project_id, d.amount::numeric net,
           round(d.amount::numeric * (1 + coalesce(d.vat_rate, 20)::numeric / 100)) gross
    from public.documents d where d.kind = 'quote' and d.amount is not null and d.superseded_at is null
    order by d.project_id, d.created_at desc),
  s as (select x.project_id, sum(x.amount)::numeric total from public.payments x group by 1)
  select p.id, p.ref, p.name, s.total, q.net, q.gross, p.is_test or public.is_test_name(p.name)
  from public.projects p join s on s.project_id = p.id left join q on q.project_id = p.id
  where p.archived_at is null and p.stage not in ('closed')
    and (q.project_id is null or (abs(s.total - q.net) > 1 and abs(s.total - q.gross) > 1))
  order by p.ref;
end $$;
revoke all on function public.payments_mismatch() from public, anon;
grant execute on function public.payments_mismatch() to authenticated;

-- The PDF of each handover record made so far, found by project and title next to the record (the CRM did not link it).
update public.handover_records h set document_id = (
  select d.id from public.documents d
  where d.project_id = h.project_id and (d.title like 'Handover record%' or d.title like 'Protokół odbioru%')
    and d.created_at between h.created_at - interval '1 minute' and h.created_at + interval '10 minutes'
  order by d.created_at limit 1)
where h.document_id is null;
