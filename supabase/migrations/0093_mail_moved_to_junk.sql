-- An email the CRM took from the inbox and that Zimbra, or somebody there, moved to Junk later goes to Spam as well.
-- 0092 only knew the emails that came straight from Junk. It changes nothing by itself: the rule works when the sync
-- next finds an email in a folder it has not seen it in. The email also remembers the folder it lies in now.
create or replace function crm_private.mail_out_of_junk() returns trigger
language plpgsql security definer set search_path = '' as $$
declare tids uuid[]; into_junk boolean := new.folder ~* '^(junk|spam)$';
begin
  if into_junk then
    -- Not an email on a project, not ours, and not one another mailbox keeps in its inbox: only its own mailbox decides.
    -- One a person took out of Spam stays out: it already lies in Junk.
    with moved as (
      update public.mail_messages x set dismissed = true, spam_at = now(), folder = new.folder, uidvalidity = new.uidvalidity, uid = new.uid
      where x.id = new.message_id and x.account_id = new.account_id and x.direction = 'in' and x.folder <> 'CRM' and x.folder !~* '^(junk|spam)$'
        and x.spam_at is null and not crm_private.mail_on_project(x.project_id, x.subject) returning x.id
    ) select array_agg(distinct y.thread_id) into tids from moved join public.mail_thread_messages y on y.message_id = moved.id;
  else
    with moved as (
      update public.mail_messages x set dismissed = false, spam_at = null,
        folder = case when x.account_id = new.account_id then new.folder else x.folder end,
        uidvalidity = case when x.account_id = new.account_id then new.uidvalidity else x.uidvalidity end,
        uid = case when x.account_id = new.account_id then new.uid else x.uid end
      where x.id = new.message_id and x.folder ~* '^(junk|spam)$' and x.spam_at is not null
        and not exists (select 1 from public.mail_spam_senders s where s.addr = lower(x.from_addr)) returning x.id
    ) select array_agg(distinct y.thread_id) into tids from moved join public.mail_thread_messages y on y.message_id = moved.id;
  end if;
  if tids is not null then perform crm_private.mail_spam_log(tids, into_junk); end if;
  return null;
exception when others then
  raise warning 'junk folder skipped: %', sqlerrm;
  return null;
end $$;
