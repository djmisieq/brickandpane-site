-- Operational metrics only. No subjects, senders, errors or message bodies.
create table crm_private.sync_samples (
  account_id uuid references public.mail_accounts(id) on delete cascade,
  checked_at timestamptz not null default now(),
  ok_at timestamptz, problem boolean not null, inbox_uid bigint,
  primary key(account_id, checked_at)
);
create index sync_sample_age on crm_private.sync_samples(checked_at);
revoke all on crm_private.sync_samples from public, anon, authenticated;

create function public.sync_health() returns table (
  address text, last_ok_at timestamptz, failing boolean, enabled boolean, mode text,
  checked_at timestamptz, pending bigint, missing_folders bigint, last_incoming timestamptz,
  sampled_at timestamptz, warnings_24h bigint, last_uid bigint
) language sql stable security definer set search_path = '' as $$
 select a.address,a.last_ok_at,a.last_error is not null,a.enabled,a.mode,now(),
   (select count(*) from public.mail_unfetched u where u.account_id=a.id and u.resolved_at is null),
   (select count(*) from unnest(a.folders) f where not exists
    (select 1 from public.mail_folder_state s where s.account_id=a.id and s.folder=f)),
   (select max(m.created_at) from public.mail_messages m where m.account_id=a.id and m.direction='in'),
   h.sampled_at,h.warnings_24h,
   (select s.last_uid from public.mail_folder_state s where s.account_id=a.id and s.folder='INBOX')
 from public.mail_accounts a cross join lateral (
   select max(s.checked_at) sampled_at, count(*) filter(where s.problem and s.checked_at>now()-interval '24 hours') warnings_24h
   from crm_private.sync_samples s where s.account_id=a.id
 ) h where public.is_staff() and public.mail_box_visible(a.address) order by a.created_at,a.address
$$;
revoke all on function public.sync_health() from public,anon;
grant execute on function public.sync_health() to authenticated;

create function crm_private.sample_sync() returns void language sql security definer set search_path = '' as $$
  insert into crm_private.sync_samples(account_id,ok_at,problem,inbox_uid)
  select a.id,a.last_ok_at, a.last_error is not null or a.last_ok_at is null or a.last_ok_at < now()-interval '15 minutes'
    or exists(select 1 from public.mail_unfetched u where u.account_id=a.id and u.resolved_at is null)
    or exists(select 1 from unnest(a.folders) f where not exists
      (select 1 from public.mail_folder_state s where s.account_id=a.id and s.folder=f)),
    (select s.last_uid from public.mail_folder_state s where s.account_id=a.id and s.folder='INBOX')
  from public.mail_accounts a where a.enabled on conflict do nothing;
  delete from crm_private.sync_samples where checked_at < now()-interval '30 days';
$$;
revoke all on function crm_private.sample_sync() from public,anon,authenticated;
select crm_private.sample_sync();
