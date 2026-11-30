-- Structured evidence for mail rules. Historical messages have no recorded
-- evidence, so a later backfill can distinguish them from freshly parsed mail.
alter table public.mail_messages add column classification_headers jsonb;
alter table public.mail_messages add constraint mail_classification_headers_object
  check (classification_headers is null or jsonb_typeof(classification_headers) = 'object');
