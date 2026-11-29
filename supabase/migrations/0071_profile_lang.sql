-- The language each person reads in (final comprehensive test 29.11.2026, BP-K-19: every system email was in English,
-- also for Polish clients and the Polish-speaking team). Additive: one column. The portal and the CRM set it to the
-- language the person uses them in; notify-email writes in it (English when unknown).
alter table public.profiles add column if not exists lang text check (lang in ('en', 'pl'));
grant update (lang) on public.profiles to authenticated;
