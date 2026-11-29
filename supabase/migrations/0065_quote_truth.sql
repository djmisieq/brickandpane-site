-- One amount and one state of a quotation (final comprehensive test 29.11.2026, P0: BP-K-31/40/41/32). Additive:
-- two new columns on documents, a trigger, and can_decide_document() as in 0003 with two more conditions.
--   * documents.vat_rate: the VAT rate of the quotation sent (0 = not VAT-registered: the amount is what is paid).
--     The portal showed every quotation as amount × 1.2 "inc. VAT", also those sent without VAT. Filled for the
--     quotation documents already there from quote_sends (the same revision), else from the quotation itself.
--   * documents.superseded_at / superseded_by: a newer revision of the same quotation replaces the older one for the
--     client. Sending rev 01 left rev 00 waiting for acceptance too, so a client could accept the old price.
--   * can_decide_document(): a replaced revision, and any document of a closed or completed project, can no longer
--     be accepted or sent back (the server says no, whatever the page shows).

alter table public.documents
  add column if not exists vat_rate numeric(5, 2),
  add column if not exists superseded_at timestamptz,
  add column if not exists superseded_by uuid references public.documents (id) on delete set null;

update public.documents d set vat_rate = coalesce(
    (select s.vat_rate from public.quote_sends s
      where s.quote_id = d.quote_id and s.revision = coalesce(nullif(regexp_replace(d.version, '^\s*rev\s*', '', 'i'), ''), '00')
      order by s.created_at desc limit 1),
    (select nullif(q.data ->> 'vatRate', '')::numeric from public.quotes q where q.id = d.quote_id))
where d.kind = 'quote' and d.quote_id is not null and d.vat_rate is null;

-- The newest quotation document of each quotation replaces the older ones still waiting for the client.
update public.documents o set superseded_at = now(), superseded_by = n.id
from (select distinct on (quote_id) id, quote_id, created_at from public.documents where kind = 'quote' and quote_id is not null order by quote_id, created_at desc) n
where o.kind = 'quote' and o.quote_id = n.quote_id and o.id <> n.id and o.created_at < n.created_at
  and o.superseded_at is null and o.approval = 'pending';

create or replace function public.supersede_quote_docs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'quote' and new.quote_id is not null then
    update public.documents set superseded_at = now(), superseded_by = new.id
    where quote_id = new.quote_id and id <> new.id and kind = 'quote' and superseded_at is null and approval = 'pending';
  end if;
  return null;
end $$;
revoke execute on function public.supersede_quote_docs() from public, anon, authenticated;
drop trigger if exists documents_supersede on public.documents;
create trigger documents_supersede after insert on public.documents
  for each row execute function public.supersede_quote_docs();

create or replace function public.can_decide_document(d uuid, behalf boolean, decision public.approval_state) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.documents doc
    join public.projects p on p.id = doc.project_id
    join public.project_members m on m.project_id = doc.project_id and m.user_id = auth.uid()
    join public.profiles pr on pr.id = auth.uid()
    where doc.id = d and doc.approval = 'pending' and doc.visible_to_client and pr.role = 'client'
      and doc.superseded_at is null and p.stage::text not in ('closed', 'completed') and (
      (doc.kind <> 'quote' and m.role in ('owner', 'architect', 'client', 'engineer'))
      or (doc.kind = 'quote' and (
        m.role = 'client'
        or (m.role = 'owner' and pr.account_type <> 'architect')
        or (m.role in ('owner', 'architect')
            and (behalf or decision = 'changes_requested')
            and not exists (select 1 from public.project_members c where c.project_id = doc.project_id and c.role = 'client'))
      ))
    )
  );
$$;
revoke execute on function public.can_decide_document(uuid, boolean, public.approval_state) from public, anon;
