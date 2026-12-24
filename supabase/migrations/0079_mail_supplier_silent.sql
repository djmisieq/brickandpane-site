-- A supplier who does not answer in 3 UK working days comes back to "Waiting for us" (SYSTEM-CRM-POCZTA.md, point 6), with
-- one working day to chase. Writing to them again starts the 3 days anew; their answer or a day put off works as before.
--   * Only for emails sent since the queue started (0078): old correspondence stays under "Waiting for the supplier".
--   * "No reply needed" now also closes a conversation whose last email is ours to a supplier (a thank-you, say): it is
--     handled_at on that email.
-- Additive: one column, two functions of 0078 replaced, one new.

alter table public.mail_threads add column supplier_silent boolean not null default false;
comment on column public.mail_threads.supplier_silent is 'With us because the supplier did not answer in time (0079). mail_states() gives it as the reason.';

create or replace function crm_private.mail_thread_refresh(tid uuid, quiet boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mail_threads; n public.mail_threads; hit record; settled record;
begin
  select * into t from public.mail_threads where id = tid for update;
  if not found then return; end if;
  n := t; n.ball := null; n.reason := ''; n.ball_since := null; n.due_at := null; n.closed_no_reply := false; n.supplier_silent := false;

  -- Not answered yet: an incoming email with nothing that settles it on the same side afterwards.
  with f as (select * from crm_private.mail_thread_facts(tid)),
  s as (select f.* from f where (f.is_out and (f.is_full or f.side = 'supplier')) or (not f.is_out and f.handled)
          or (not f.is_out and f.answered and not exists (select 1 from f o where o.is_out and o.side = f.side and o.at > f.at)))
  select f.at, f.side, f.bounced, exists (select 1 from f o where o.is_out and o.side = f.side and o.at > f.at) as promised into hit
  from f where not f.is_out and not f.handled
    and case when f.bounced then not exists (select 1 from f o where o.is_out and o.at > f.at)
        else not exists (select 1 from s where s.side = f.side and (s.at > f.at or (s.at = f.at and not s.is_out))) end
  order by f.bounced desc, f.at limit 1;

  if found then
    n.ball := 'us'; n.ball_since := hit.at; n.due_at := crm_private.uk_due(hit.at, 1);
    n.reason := case when hit.bounced then 'bounced' when hit.side = 'supplier' then 'supplier_replied' when hit.promised then 'promised' else 'new' end;
  else
    -- Settled: by whom, or closed as "no reply needed"; else a conversation we started.
    select f.at, f.side, f.is_out, f.handled into settled from crm_private.mail_thread_facts(tid) f
    where f.is_out or f.handled or f.answered
    order by (f.is_full or not f.is_out or f.side = 'supplier') desc, f.at desc limit 1;
    if found then
      if settled.handled and (not settled.is_out or settled.side = 'supplier') then n.closed_no_reply := true;
      else
        n.ball := settled.side; n.ball_since := settled.at; n.due_at := case when settled.side = 'supplier' then crm_private.uk_due(settled.at, 3) end;
        -- The supplier's time is up: ours again since then, with one working day to chase.
        if settled.side = 'supplier' and settled.is_out and n.due_at <= now() and settled.at >= (select q.at from crm_private.mail_queue_start q) then
          n.ball := 'us'; n.supplier_silent := true; n.ball_since := n.due_at; n.due_at := crm_private.uk_due(n.ball_since, 1);
        end if;
      end if;
    end if;
  end if;

  select max(f.at) filter (where not f.is_out and not f.bounced), max(f.at) filter (where f.is_out and f.is_full) into n.last_inbound_at, n.last_substantive_out_at
  from crm_private.mail_thread_facts(tid) f;
  -- Put off until a day: anything that comes in after that brings it back (by when the CRM got it, not when it was sent).
  if t.snooze_until is not null and exists (select 1 from crm_private.mail_thread_facts(tid) f where not f.is_out and f.seen_at > t.snoozed_at) then
    n.snooze_until := null; n.snoozed_at := null;
    insert into public.thread_events (thread_id, kind, data) values (tid, 'woken', '{"by":"email"}');
  end if;

  if n is not distinct from t then return; end if;
  update public.mail_threads x set ball = n.ball, reason = n.reason, ball_since = n.ball_since, due_at = n.due_at, last_inbound_at = n.last_inbound_at,
    last_substantive_out_at = n.last_substantive_out_at, closed_no_reply = n.closed_no_reply, supplier_silent = n.supplier_silent, snooze_until = n.snooze_until, snoozed_at = n.snoozed_at, updated_at = now()
  where x.id = tid;
  if not quiet and (n.ball, n.reason, n.closed_no_reply, n.supplier_silent) is distinct from (t.ball, t.reason, t.closed_no_reply, t.supplier_silent) then
    insert into public.thread_events (thread_id, actor_id, kind, data)
    values (tid, auth.uid(), 'state', jsonb_build_object('from', t.ball, 'to', n.ball, 'reason', case when n.supplier_silent then 'supplier_silent' else n.reason end, 'closed', n.closed_no_reply));
  end if;
end $$;

create or replace function public.mail_states(ids uuid[])
returns table (message_id uuid, thread_id uuid, ball text, reason text, ball_since timestamptz, due_at timestamptz, closed boolean, snooze_until timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.message_id, t.id, t.ball, case when t.supplier_silent then 'supplier_silent' else t.reason end, t.ball_since, t.due_at, t.closed_no_reply, case when t.snooze_until > now() then t.snooze_until end
  from public.mail_thread_messages x join public.mail_threads t on t.id = x.thread_id
  where public.is_staff() and x.message_id = any (ids)
$$;

-- Time passes without any email: the clock (0080) calls this. One conversation failing does not stop the others.
create function crm_private.mail_queue_tick() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select t.id from public.mail_threads t where t.ball = 'supplier' and t.due_at <= now()
           and t.ball_since >= (select q.at from crm_private.mail_queue_start q) loop
    begin
      perform crm_private.mail_thread_refresh(r.id); n := n + 1;
    exception when others then raise warning 'mail queue tick skipped %: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end $$;
revoke all on function crm_private.mail_queue_tick() from public, anon, authenticated;
