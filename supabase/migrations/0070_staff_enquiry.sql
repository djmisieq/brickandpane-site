-- An enquiry the team takes down itself (final comprehensive test 29.11.2026, BP-K-30: enquiries came only from the
-- website form). Additive: a staff-only insert policy. The enquiry gets its reference and status as from the form; consent
-- is the moment the team records it (the person asked to be contacted on the phone or in person).

drop policy if exists "requests staff insert" on public.contact_requests;
create policy "requests staff insert" on public.contact_requests for insert to authenticated with check (public.is_staff());
grant insert on public.contact_requests to authenticated;
