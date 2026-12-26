-- What the list of emails needs beside mail_list, in one answer (26.12.2026): the CRM's state of each email, who read it,
-- the mailboxes and folders it is in, whose move the conversation is, the reminder. The browser asked for this in parts
-- of a hundred emails, three questions each: about 70 requests to open Email. Only reads.
-- The rights of the person asking apply (security invoker), as for the questions it replaces.
create or replace function public.mail_extras(ids uuid[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id, 'handled_at', m.handled_at, 'handled_by', m.handled_by, 'assignee_id', m.assignee_id,
    'seen_in_mailbox', m.seen_in_mailbox, 'answered_in_mailbox', m.answered_in_mailbox, 'in_mailbox', m.in_mailbox,
    'archived_at', m.archived_at, 'auto_off', m.auto_off, 'reply_to_addrs', m.reply_to_addrs, 'spam_at', m.spam_at,
    'readers', r.readers, 'boxes', b.boxes,
    'state', case when s.thread_id is not null then to_jsonb(s) || jsonb_build_object('remind_at', t.remind_at) end
  )), '[]'::jsonb)
  from unnest(ids) as u(id)
  left join public.mail_messages m on m.id = u.id
  left join public.mail_states(ids) s on s.message_id = u.id
  left join public.mail_threads t on t.id = s.thread_id
  left join (select x.message_id, jsonb_agg(x.user_id order by x.read_at) as readers from public.mail_reads x where x.message_id = any (ids) group by x.message_id) r on r.message_id = u.id
  left join (select x.message_id, jsonb_agg(jsonb_build_object('account', lower(a.address), 'folder', x.folder)) as boxes
             from public.mail_message_boxes x left join public.mail_accounts a on a.id = x.account_id where x.message_id = any (ids) group by x.message_id) b on b.message_id = u.id
$$;
revoke all on function public.mail_extras(uuid[]) from public, anon;
grant execute on function public.mail_extras(uuid[]) to authenticated;
