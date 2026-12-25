-- Two minutes after the usual five-minute IMAP run. No mail is sent.
select cron.schedule('bp-sync-monitor','2-59/5 * * * *','select crm_private.sample_sync()');
