-- The price rule (brickandpane-docs/docs/SYSTEM-CRM-POCZTA.md, point 5): a project is at "Quote issued" once an email
-- with a quotation has really gone to the client. The quotation is a document of kind "quote" with an amount above 0,
-- the revision in force (not replaced, not withdrawn), as a PDF. A PDF of drawings or questions is not a quotation, and
-- saving a quotation in the CRM sends nothing, so by itself it no longer moves the stage (js/portal/quotes.js).
--   * An email sent from the CRM names the document it carries.
--   * An email sent from Zimbra is recognised by the file name of the PDF recorded in quote_sends (the name holds the
--     quotation's number; without the number the email must already be on the same project). It may be recorded in the
--     CRM before or after it went, so both sides are looked at.
--   * Only forward: from Received, Technical review or Questions. Emails to suppliers and to ourselves never count.
-- Additive: three functions and two triggers. Nothing is worked out for emails already here; no row is changed.

create function crm_private.mail_offers(mid uuid, did uuid) returns table (message_id uuid, document_id uuid)
language sql stable security definer set search_path = '' as $$
  select m.id, d.id
  from public.mail_messages m
  join public.mail_accounts ac on ac.id = m.account_id
  cross join lateral jsonb_array_elements(case when jsonb_typeof(m.attachments) = 'array' then m.attachments else '[]'::jsonb end) a
  join public.documents d on d.kind = 'quote' and d.amount > 0 and d.superseded_at is null and d.storage_path ~* '\.pdf$' and (did is null or d.id = did)
  where (mid is null or m.id = mid) and m.sent_at > now() - interval '30 days'
    and crm_private.mail_is_out(m.from_addr, ac.address, m.folder, m.to_addrs || m.cc_addrs)
    and exists (select 1 from unnest(crm_private.mail_external(m.to_addrs || m.cc_addrs)) x where not crm_private.mail_supplier(array[x]))
    and (
      (a ->> 'kind' = 'doc' and a ->> 'document_id' = d.id::text)
      or (a ->> 'kind' is distinct from 'doc' and exists (
        select 1 from public.quote_sends s
        where s.quote_id = d.quote_id and s.project_id = d.project_id and s.total > 0
          and s.revision = coalesce(nullif(regexp_replace(d.version, '^\s*rev\s*', '', 'i'), ''), '00')
          and regexp_replace(lower(s.pdf_name), '[^a-z0-9]+', '', 'g') = regexp_replace(lower(coalesce(a ->> 'name', '')), '[^a-z0-9]+', '', 'g')
          and (position(regexp_replace(lower(s.reference), '[^a-z0-9]+', '', 'g') in regexp_replace(lower(s.pdf_name), '[^a-z0-9]+', '', 'g')) > 0 or m.project_id = d.project_id)))
    )
$$;

create function crm_private.offer_went(mid uuid, did uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; cur public.project_stage;
begin
  for r in select distinct on (d.project_id) d.project_id, d.visible_to_client, m.from_addr, m.from_name
           from crm_private.mail_offers(mid, did) o join public.documents d on d.id = o.document_id join public.mail_messages m on m.id = o.message_id
           order by d.project_id, d.visible_to_client desc loop
    select stage into cur from public.projects where id = r.project_id for update;
    continue when cur not in ('submitted', 'in_review', 'clarification');
    -- As set_stage() (0060), by whoever sent the email. The client reads about it only when they can see the document.
    insert into public.stage_events (project_id, from_stage, to_stage, note, visible_to_client, actor_id)
      values (r.project_id, cur, 'quote_issued', case when r.visible_to_client then 'Quotation is in Documents.' else 'Quotation sent by email.' end, r.visible_to_client,
        coalesce(public.mail_box_owner(r.from_addr), (select p.id from public.profiles p where p.role = 'staff' and p.full_name = r.from_name and r.from_name <> '' order by p.id limit 1)));
    update public.projects set due_at = null where id = r.project_id;
    if r.visible_to_client then
      update public.projects set next_step = 'Review the quotation and accept it, or ask for changes.', next_step_stage = 'quote_issued' where id = r.project_id;
    end if;
  end loop;
end $$;

-- A problem here never stops an email or a document from being kept.
create function crm_private.offer_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'mail_messages' then
    perform crm_private.offer_went(new.id, null);
  elsif new.kind = 'quote' and new.amount > 0 and (auth.uid() is null or public.is_staff()) then
    perform crm_private.offer_went(null, new.id);
  end if;
  return null;
exception when others then
  raise warning 'offer rule skipped: %', sqlerrm;
  return null;
end $$;
revoke all on function crm_private.mail_offers(uuid, uuid), crm_private.offer_went(uuid, uuid), crm_private.offer_check() from public, anon, authenticated;
create trigger mail_offer_went after insert on public.mail_messages
  for each row when (new.attachments is not null and new.attachments::text <> '[]') execute function crm_private.offer_check();
create trigger documents_offer_went after insert on public.documents
  for each row when (new.kind = 'quote') execute function crm_private.offer_check();
