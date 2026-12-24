-- Structured evidence for mail rules. Historical messages have no recorded
-- evidence, so a later backfill can distinguish them from freshly parsed mail.
alter table public.mail_messages add column classification_headers jsonb;
alter table public.mail_messages add constraint mail_classification_headers_object
  check (classification_headers is null or jsonb_typeof(classification_headers) = 'object');

-- Emails the mailbox server would not hand over. mail-sync writes them down here, goes on with the rest of the mailbox
-- and tries them again for three days; the Email view lists them, so nobody misses an enquiry without knowing.
-- For chris@ and kate@ the sender and the subject are kept only when the sender is known to the CRM (as in 0035).
create table public.mail_unfetched (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.mail_accounts (id) on delete cascade,
  folder text not null,
  uidvalidity bigint not null,
  uid bigint not null,
  reason text not null check (reason in ('headers', 'body', 'unreadable', 'save')),
  from_addr text not null default '',
  from_name text not null default '',
  subject text not null default '',
  sent_at timestamptz,
  tries integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  resolved_at timestamptz,   -- set by the sync: imported at last, moved or deleted in the mailbox, or not for the CRM
  outcome text check (outcome in ('imported', 'gone', 'unknown')),
  checked_at timestamptz,    -- a person read it in Zimbra: off the list, still tried
  checked_by uuid references public.profiles (id) on delete set null,
  unique (account_id, folder, uidvalidity, uid)
);
create index mail_unfetched_open on public.mail_unfetched (account_id, folder, last_at) where resolved_at is null;
alter table public.mail_unfetched enable row level security;
revoke all on public.mail_unfetched from public, anon, authenticated;
grant select, insert, update on public.mail_unfetched to service_role;

-- Private mailboxes as in 0075: a colleague's list is not shown unless they share the mailbox.
create function public.mail_unfetched_list()
returns table (id uuid, account text, folder text, from_addr text, from_name text, subject text, sent_at timestamptz, first_at timestamptz, retrying boolean)
language sql stable security definer set search_path = public as $$
  select u.id, a.address, u.folder, u.from_addr, u.from_name, u.subject, u.sent_at, u.first_at, u.first_at > now() - interval '3 days'
  from public.mail_unfetched u join public.mail_accounts a on a.id = u.account_id
  where public.is_staff() and public.mail_box_visible(a.address) and u.resolved_at is null and u.checked_at is null
  order by u.first_at desc limit 50;
$$;
revoke all on function public.mail_unfetched_list() from public, anon;
grant execute on function public.mail_unfetched_list() to authenticated;

create function public.mail_unfetched_checked(mid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  update public.mail_unfetched u set checked_at = now(), checked_by = auth.uid()
  from public.mail_accounts a where u.id = mid and a.id = u.account_id and public.mail_box_visible(a.address);
  if not found then raise exception 'That email is not on the list.'; end if;
end $$;
revoke all on function public.mail_unfetched_checked(uuid) from public, anon;
grant execute on function public.mail_unfetched_checked(uuid) to authenticated;
