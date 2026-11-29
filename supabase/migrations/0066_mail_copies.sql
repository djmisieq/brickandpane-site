-- The same email in several mailboxes (final comprehensive test 29.11.2026, BP-K-01/64): the CRM keeps an email once
-- (by Message-ID), so a mail from kate@ to chris@ sat only in the mailbox read first, and chris@'s own view stayed empty.
-- Additive: one table. mail-sync records every other mailbox and folder where it finds an email it already has; the
-- Email view lists the email in each of them. Staff read it; only the sync writes.

create table if not exists public.mail_message_boxes (
  message_id uuid not null references public.mail_messages (id) on delete cascade,
  account_id uuid not null references public.mail_accounts (id) on delete cascade,
  folder text not null,
  uidvalidity bigint not null,
  uid bigint not null,
  created_at timestamptz not null default now(),
  primary key (account_id, folder, uidvalidity, uid)
);
create index if not exists mail_message_boxes_msg on public.mail_message_boxes (message_id);
alter table public.mail_message_boxes enable row level security;
drop policy if exists "mail boxes staff read" on public.mail_message_boxes;
create policy "mail boxes staff read" on public.mail_message_boxes for select to authenticated using (public.is_staff());
revoke all on public.mail_message_boxes from anon, authenticated;
grant select on public.mail_message_boxes to authenticated;
