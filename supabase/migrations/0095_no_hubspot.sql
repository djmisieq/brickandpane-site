-- HubSpot is cut out of the application (owner, 25.12.2026). It has been off since 25.11.2026 (0040), yet the database
-- still called the hubspot-link function on a new project or account, and still queued portal events for it.
-- Its three entry points now do nothing, so every trigger behind them is harmless and the server functions can go.
-- No data is touched: the hubspot_* columns and hubspot_events stay as the record of what came from there.

create or replace function public.hubspot_link(body jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  return; -- was: a call to the hubspot-link server function
end $$;

create or replace function public.hubspot_queue(k text, pid uuid, src uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  return; -- was: a row in hubspot_events
end $$;

create or replace function public.hubspot_queue_again(k text, pid uuid, src uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  return; -- was: a row in hubspot_events, reopened on every edit
end $$;
