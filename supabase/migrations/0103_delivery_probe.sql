-- Inert without an explicitly registered delivery. Never changes the IMAP mailbox.
create table crm_private.delivery_probes (
  nonce uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.mail_accounts(id) on delete cascade,
  sender text not null,
  registered_at timestamptz not null default now(),
  sent_at timestamptz,
  received_at timestamptz,
  folder text
);
revoke all on crm_private.delivery_probes from public, anon, authenticated;
create index delivery_probes_time on crm_private.delivery_probes(registered_at);

create function crm_private.route_delivery_probe() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.direction <> 'in' or new.subject !~ '^BP-SYNC [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or btrim(new.body_text, E' \r\n\t') is distinct from new.subject
    or coalesce(new.attachments, '[]'::jsonb) <> '[]'::jsonb then return new; end if;
  update crm_private.delivery_probes p
     set received_at = coalesce(p.received_at, now()), folder = coalesce(p.folder,new.folder)
   where p.nonce = substring(new.subject from 9)::uuid
     and p.account_id = new.account_id and p.sender = lower(new.from_addr)
     and p.registered_at > now() - interval '30 days';
  if found then return null; end if;
  return new;
end $$;
revoke all on function crm_private.route_delivery_probe() from public, anon, authenticated;
create trigger bp_delivery_probe before insert on public.mail_messages
  for each row when (new.subject like 'BP-SYNC %') execute function crm_private.route_delivery_probe();
