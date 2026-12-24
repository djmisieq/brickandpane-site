-- Every 15 minutes: suppliers whose 3 working days are up come back to "Waiting for us" (0079). Same name = the job is
-- replaced, so re-running this is safe. Not part of tests/db (pglite has no pg_cron). To stop: cron.unschedule('mail-queue').
select cron.schedule('mail-queue', '*/15 * * * *', $$ select crm_private.mail_queue_tick() $$);
