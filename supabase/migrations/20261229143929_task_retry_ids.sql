-- A task keeps the same primary key while the browser retries a write. Staff-only RLS still controls inserts.
grant insert (id) on public.tasks to authenticated;
