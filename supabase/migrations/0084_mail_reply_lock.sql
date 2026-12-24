-- Two people on one email (brickandpane-docs/docs/SYSTEM-CRM-POCZTA.md, point 8; BP-R4-04):
--   * who has a reply open goes over the live channel, so a colleague sees it at once and not at the next look;
--   * mail_reply_check(): asked by the mail-send function at the moment of sending, on the server: is somebody else
--     writing in this conversation, and did an answer go out that the writer had not seen when they started.
-- Additive: one function, and mail_replying joins the live channel (staff only, by its own policy from 0061).

create function public.mail_reply_check(mid uuid, known uuid[], who uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select x.thread_id, lower(m.from_addr) as client, crm_private.mail_is_out(m.from_addr, a.address, m.folder, m.to_addrs || m.cc_addrs) as ours
              from public.mail_messages m join public.mail_accounts a on a.id = m.account_id left join public.mail_thread_messages x on x.message_id = m.id where m.id = mid),
  thread as (select mid as id union select x.message_id from public.mail_thread_messages x join me on me.thread_id = x.thread_id),
  sent as (
    select coalesce(nullif(p.full_name, ''), nullif(m.from_name, ''), m.from_addr) as name, coalesce(m.sent_at, m.created_at) as at
    from thread t join public.mail_messages m on m.id = t.id join public.mail_accounts a on a.id = m.account_id cross join me
    left join public.profiles p on p.id = public.mail_box_owner(m.from_addr)
    where not (m.id = any (coalesce(known, '{}') || mid))
      and crm_private.mail_is_out(m.from_addr, a.address, m.folder, m.to_addrs || m.cc_addrs)
      -- An answer to the same person; a question to a supplier in the same conversation is not one.
      and (me.ours or exists (select 1 from unnest(m.to_addrs || m.cc_addrs) r where lower(r) = me.client))
      and coalesce(m.sent_at, m.created_at) > coalesce((select k.sent_at from public.mail_messages k where k.id = mid), '-infinity')
    order by 2 desc limit 1)
  select jsonb_build_object(
    'writing', coalesce((select jsonb_agg(distinct coalesce(p.full_name, '')) from public.mail_replying r left join public.profiles p on p.id = r.user_id
                         where r.user_id <> who and r.at >= now() - interval '3 minutes' and r.thread_key in (select id::text from thread)), '[]'::jsonb),
    'answered', (select to_jsonb(s) from sent s))
$$;
revoke all on function public.mail_reply_check(uuid, uuid[], uuid) from public, anon, authenticated;
grant execute on function public.mail_reply_check(uuid, uuid[], uuid) to service_role;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mail_replying') then
    execute 'alter publication supabase_realtime add table public.mail_replying';
  end if;
end $$;
