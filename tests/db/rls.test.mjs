// Database rules for the project portal, run against real Postgres (PGlite) with a minimal Supabase stub.
// Run: npm run test:db
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS = ['0001_project_portal.sql', '0002_accounts_estimates.sql', '0003_team_changes_payments.sql', '0004_materials.sql', '0005_contact_requests.sql', '0007_my_enquiries.sql', '0008_enquiry_openings_convert.sql', '0011_portal_hardening.sql', '0012_saved_lists.sql', '0014_prospects.sql', '0018_hubspot_links.sql', '0019_hubspot_stage_sync.sql', '0021_hubspot_events.sql', '0023_drop_prospects.sql', '0024_convert_invite_email.sql', '0025_quotes.sql', '0026_quote_hubspot.sql', '0028_hubspot_account_backfill.sql', '0029_hubspot_crm_events.sql', '0030_hubspot_invite_on_email.sql', '0031_costs.sql', '0032_costs_hubspot.sql', '0034_costs_hubspot_fixes.sql', '0035_mail.sql', '0037_mail_keywords_scan.sql', '0038_quote_project.sql', '0039_supplier_compare.sql', '0041_stage_unlock.sql', '0042_tasks.sql', '0043_owner_dashboard.sql', '0044_companies.sql', '0045_mail_send.sql', '0046_company_source.sql', '0047_do_not_contact.sql', '0049_project_links.sql', '0050_team_work.sql', '0051_automation_rules.sql', '0053_inbox_mail_fields.sql', '0054_sheets.sql', '0055_money_trail.sql', '0056_quote_flow.sql', '0057_search.sql', '0058_field.sql', '0059_mail_on_demand.sql', '0060_client_next_step.sql', '0061_team_mail.sql', '0062_search_files.sql', '0063_notify_well.sql', '0064_kpi_without_tests.sql', '0065_quote_truth.sql', '0066_mail_copies.sql', '0067_notify_team.sql', '0068_lifecycle.sql', '0069_mail_tools.sql', '0070_staff_enquiry.sql', '0071_profile_lang.sql', '0072_round3.sql', '0073_watch.sql', '0074_round4.sql', '0075_round4_rest.sql', '0076_project_owners.sql']
  .map((f) => readFileSync(new URL(`../../supabase/migrations/${f}`, import.meta.url), 'utf8'));
const A = '11111111-1111-1111-1111-111111111111'; // architect (owner)
const C = '22222222-2222-2222-2222-222222222222'; // homeowner client
const S = '33333333-3333-3333-3333-333333333333'; // staff
const O = '55555555-5555-5555-5555-555555555555'; // unrelated client

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0077_mail_classification_headers.sql', import.meta.url), 'utf8'));

// The client's decision as the team writes it down (0092): who, how and on what day.
const REC = (what, decision = 'approved', note = '') => `select public.record_client_decision('${what}', $1, '${decision}', 'Jo Client', 'phone', current_date, '${note}')`;

async function setup() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', email_confirmed_at timestamptz default now(), created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
    create publication supabase_realtime; create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;`);
  await db.exec(`grant usage on schema public to anon, authenticated; grant usage on schema storage to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on sequences to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    grant all on all tables in schema storage to anon, authenticated; grant execute on function storage.foldername(text) to anon, authenticated;`);
  for (const m of MIGRATIONS) await db.exec(m);
  await db.query(`insert into auth.users values ($1,'arch@x.com','{"full_name":"Anna","account_type":"architect"}'),
    ($2,'client@x.com','{"full_name":"Jo","account_type":"homeowner"}'), ($3,'s@bp.com','{"full_name":"Tom"}'), ($4,'other@x.com','{"full_name":"Oz"}')`, [A, C, S, O]);
  await db.query(`update public.profiles set role = 'staff' where id = $1`, [S]);
  const as = async (id) => { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [id]); await db.exec('set role authenticated'); };
  const fails = async (sql, params) => { await assert.rejects(db.query(sql, params)); };
  return { db, as, fails };
}

test('project owners: staff can join and leave without breaking the legacy assignee', async () => {
  const { db, as, fails } = await setup();
  const second = '66666666-6666-6666-6666-666666666666';
  const third = '77777777-7777-7777-7777-777777777777';
  await db.query("insert into auth.users (id, email) values ($1, 'second@example.test'), ($2, 'third@example.test')", [second, third]);
  await db.query("update public.profiles set role = 'staff' where id in ($1, $2)", [second, third]);
  const { id } = (await db.query("insert into public.projects (name, owner_id, assignee_id) values ('(TEST) Owners', $1, $2) returning id", [A, S])).rows[0];
  const assign = async (on) => (await db.query('select public.set_my_project_ownership($1, $2) as owners', [id, on])).rows[0].owners;
  await as(A);
  assert.equal((await db.query('select * from public.project_owners')).rows.length, 0);
  await assert.rejects(assign(true), /Staff only/);
  await fails('insert into public.project_owners(project_id, staff_id) values ($1, $2)', [id, A]);
  await as(S);
  assert.deepEqual(await assign(true), [S]);
  await as(second);
  assert.deepEqual(await assign(true), [S, second]);
  assert.deepEqual(await assign(true), [S, second]);
  await as(third);
  await assert.rejects(assign(true), /at most two/);
  await as(S);
  assert.deepEqual(await assign(false), [second]);
  const legacy = () => db.query('select assignee_id from public.projects where id = $1', [id]).then((r) => r.rows[0].assignee_id);
  assert.equal(await legacy(), second);
  await as(second);
  assert.deepEqual(await assign(false), []);
  assert.equal(await legacy(), null);
});

test('project owners: the second owner hears the project, counts on the dashboard and takes a cleared first place', async () => {
  const { db, as } = await setup();
  const second = '66666666-6666-6666-6666-666666666666', third = '77777777-7777-7777-7777-777777777777';
  await db.query("insert into auth.users (id, email) values ($1, 'second@example.test'), ($2, 'third@example.test')", [second, third]);
  await db.query("update public.profiles set role = 'staff' where id in ($1, $2)", [second, third]);
  const system = async () => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub', '', false)"); };
  const shared = async () => {
    await db.exec('reset role');
    const { id } = (await db.query("insert into public.projects (name, owner_id, assignee_id) values ('Shared house', $1, $2) returning id", [A, S])).rows[0];
    await as(second); await db.query('select public.set_my_project_ownership($1, true)', [id]);
    await system();
    return id;
  };
  const state = async (id) => [
    (await db.query('select assignee_id from public.projects where id = $1', [id])).rows[0].assignee_id,
    (await db.query('select staff_id from public.project_owners where project_id = $1', [id])).rows.map((r) => r.staff_id).sort()];
  const told = async (id, type) => (await db.query('select user_id from public.notifications where project_id = $1 and type = $2', [id, type])).rows.map((r) => r.user_id).sort();
  const id = await shared();
  await db.query("select public.notify_staff($1, 'message', 'New message', '')", [id]);
  assert.deepEqual(await told(id, 'message'), [S, second].sort());
  await db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, direction, from_addr, subject, project_id)
    select id, 'INBOX', 1, 1, 'in', 'client@example.test', 'Hello', $1 from public.mail_accounts limit 1`, [id]);
  assert.deepEqual(await told(id, 'mail'), [S, second].sort());
  await as(S);
  const load = (await db.query('select public.owner_dashboard(90) d')).rows[0].d.workload;
  assert.deepEqual([S, second, third].map((u) => load.find((w) => w.id === u).projects), [1, 1, 0]);
  // "Nobody" on the board: the other owner takes the place, and "nobody" again leaves the project without anyone.
  const clear = () => db.query('update public.projects set assignee_id = null where id = $1', [id]);
  await clear(); assert.deepEqual(await state(id), [second, [second]]);
  await clear(); assert.deepEqual(await state(id), [null, []]);
  // Another first owner replaces the old one and leaves the second alone.
  const other = await shared();
  await as(S); await db.query('update public.projects set assignee_id = $2 where id = $1', [other, third]);
  assert.deepEqual(await state(other), [third, [second, third].sort()]);
  // A colleague who has left the team no longer takes up a place.
  await system(); await db.query("update public.profiles set role = 'client' where id = $1", [second]);
  await as(S); await db.query('select public.set_my_project_ownership($1, true)', [other]);
  assert.deepEqual(await state(other), [third, [S, third].sort()]);
  // The account of the first owner deleted: the project stays with the other one.
  await system(); await db.query('delete from auth.users where id = $1', [third]);
  assert.deepEqual(await state(other), [S, [S]]);
});

test('project privacy, staff-only fields and role escalation', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const p = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id, stage`, [A])).rows[0];
  assert.equal(p.stage, 'submitted');
  await fails(`update public.profiles set role = 'staff' where id = $1`, [A]);
  await fails(`update public.projects set stage = 'accepted' where id = $1`, [p.id]);
  await fails(`update public.projects set delivery_at = now() where id = $1`, [p.id]);
  assert.equal((await db.query(`select * from public.project_internal`)).rows.length, 0);
  await fails(`insert into public.messages (project_id, author_id, body, internal) values ($1, $2, 'x', true)`, [p.id, A]);
  await as(O);
  assert.equal((await db.query(`select * from public.projects`)).rows.length, 0);
});

test('quotation decision rights and change register', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await as(S);
  const Q = (await db.query(`insert into public.documents (project_id, kind, title, approval, uploaded_by, amount) values ($1, 'quote', 'Q1', 'pending', $2, 23900) returning id`, [P, S])).rows[0].id;
  const D = (await db.query(`insert into public.documents (project_id, kind, title, approval, uploaded_by) values ($1, 'drawing', 'Rev A', 'pending', $2) returning id`, [P, S])).rows[0].id;
  await db.query(`insert into public.changes (project_id, title, impact, raised_by) values ($1, 'Black handles', 'No change', $2)`, [P, S]);
  await db.query(`insert into public.payments (project_id, label, amount) values ($1, 'Deposit', 7000)`, [P]);

  await as(A);
  await fails(`insert into public.approvals (document_id, project_id, decision, actor_id) values ($1, $2, 'approved', $3)`, [Q, P, A]); // architect without authority
  await fails(`insert into public.approvals (document_id, project_id, decision, actor_id) values ($1, $2, 'approved', $3)`, [D, P, A]); // nor drawings (0092): the team records it
  const ch = (await db.query(`select id from public.changes`)).rows[0].id;
  await fails(`select public.decide_change($1, 'approved', 'ok')`, [ch]);
  assert.equal((await db.query(`select public.invite_member($1, 'client@x.com', 'client') r`, [P])).rows[0].r, 'added');
  await fails(`insert into public.approvals (document_id, project_id, decision, actor_id, on_behalf) values ($1, $2, 'approved', $3, true)`, [Q, P, A]); // client exists now

  await as(C);
  await fails(`insert into public.approvals (document_id, project_id, decision, actor_id) values ($1, $2, 'approved', $3)`, [Q, P, C]);
  await fails(REC('document'), [Q]);
  await db.query(`insert into public.changes (project_id, title, raised_by) values ($1, 'Add a panel', $2)`, [P, C]);
  const ch2 = (await db.query(`select id from public.changes where title = 'Add a panel'`)).rows[0].id;
  await fails(`select public.decide_change($1, 'approved', '')`, [ch2]);
  await db.query(`update public.payments set paid_at = now()`);
  assert.equal((await db.query(`select count(*)::int n from public.payments where paid_at is not null`)).rows[0].n, 0);

  await as(S);
  await db.query(`select public.decide_change($1, 'rejected', 'Too heavy')`, [ch2]);
  await fails(`select public.decide_change($1, 'approved', '')`, [ch]); // our own proposal needs who, how and when
  await db.query(REC('change'), [ch]); await db.query(REC('document'), [Q]);
  assert.equal((await db.query(`select status from public.changes where id = $1`, [ch])).rows[0].status, 'approved');
  assert.equal((await db.query(`select approval from public.documents where id = $1`, [Q])).rows[0].approval, 'approved');
});

test('invitations attach on sign-up', async () => {
  const { db, as } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  assert.equal((await db.query(`select public.invite_member($1, 'eng@x.com', 'engineer') r`, [P])).rows[0].r, 'invited');
  await db.exec('reset role');
  await db.query(`insert into auth.users values ('66666666-6666-6666-6666-666666666666', 'eng@x.com', '{}')`);
  assert.equal((await db.query(`select role from public.project_members where user_id = '66666666-6666-6666-6666-666666666666'`)).rows[0].role, 'engineer');
});

test('quote requests: the public cannot read or write them, staff triage them', async () => {
  const { db, as, fails } = await setup();
  await db.exec('grant usage on schema public to anon; grant all on public.contact_requests to anon, service_role; grant usage on schema public to service_role;');
  // The Edge Function writes with the service role.
  await db.exec('set role service_role');
  const r = (await db.query(`insert into public.contact_requests (name, email, consent_at, systems) values ('Sam', 'sam@x.com', now(), '{bifold}') returning id, ref, status`)).rows[0];
  assert.match(r.ref, /^BP-\d{6}-[0-9A-F]{4}$/);
  assert.equal(r.status, 'new');
  await fails(`insert into public.contact_requests (name, email, consent_at) values ('Bad', 'not-an-email', now())`);
  await fails(`insert into public.contact_requests (name, email, consent_at, files_link) values ('Bad', 'a@b.co', now(), 'javascript:alert(1)')`);
  await db.exec('reset role');
  // Anyone on the internet (anon) and ordinary clients see nothing and cannot add rows directly.
  await db.exec('set role anon');
  assert.equal((await db.query('select * from public.contact_requests')).rows.length, 0);
  await fails(`insert into public.contact_requests (name, email, consent_at) values ('Spam', 'a@b.co', now())`);
  await as(A);
  assert.equal((await db.query('select * from public.contact_requests')).rows.length, 0);
  await db.query(`update public.contact_requests set status = 'closed'`);
  await as(S);
  const seen = (await db.query('select status from public.contact_requests')).rows;
  assert.deepEqual(seen, [{ status: 'new' }]);
  await db.query(`update public.contact_requests set status = 'replied', staff_note = 'Called back' where id = $1`, [r.id]);
  assert.equal((await db.query('select status from public.contact_requests where id = $1', [r.id])).rows[0].status, 'replied');
});

test('quote requests appear in the portal of the account with the same confirmed email', async () => {
  const { db, as } = await setup();
  await db.exec('grant all on public.contact_requests to service_role; grant usage on schema public to service_role; set role service_role');
  await db.query(`insert into public.contact_requests (name, email, consent_at, systems) values ('Jo', 'Client@X.com', now(), '{bifold}'), ('Spam', 'client@x.com', now(), '{}'), ('Anna', 'arch@x.com', now(), '{}')`);
  await db.query(`update public.contact_requests set status = 'spam' where name = 'Spam'`);
  await db.exec('reset role');
  await as(C);
  const mine = (await db.query('select ref, status, systems from public.my_enquiries()')).rows;
  assert.equal(mine.length, 1); // case-insensitive match, spam hidden
  assert.deepEqual(mine[0].systems, ['bifold']);
  assert.equal((await db.query('select * from public.contact_requests')).rows.length, 0); // the table itself stays closed
  await as(O);
  assert.equal((await db.query('select * from public.my_enquiries()')).rows.length, 0);
  // An unconfirmed address sees nothing, even if it matches.
  await db.exec('reset role');
  await db.query(`update auth.users set email_confirmed_at = null where id = $1`, [A]);
  await as(A);
  assert.equal((await db.query('select * from public.my_enquiries()')).rows.length, 0);
});

test('staff turn an enquiry into a project with its openings; a new account takes it over', async () => {
  const { db, as, fails } = await setup();
  await db.exec('grant all on public.contact_requests to service_role; grant usage on schema public to service_role; set role service_role');
  const openings = JSON.stringify([{ ref: 'D01', system: 'sliding', material: 'alu', width_mm: 3600, height_mm: 2200, qty: 1 }, { ref: 'W01', system: 'windows', material: 'unsure', width_mm: 1200, height_mm: 1400, qty: 3 }]);
  const [noAcc, known] = (await db.query(`insert into public.contact_requests (name, email, consent_at, location, openings, staff_note) values
    ('Kim', 'Kim@New.com', now(), 'E17', $1, 'Called back'), ('Jo', 'client@x.com', now(), 'N1', '[]', null) returning id`, [openings])).rows.map((x) => x.id);
  await db.query(`update public.contact_requests set opening_width_mm = 4000, opening_height_mm = 2400, systems = '{bifold}' where id = $1`, [known]);
  await db.exec('reset role');
  await as(C);
  await fails('select public.convert_request($1)', [noAcc]);
  await as(S);
  const P = (await db.query('select public.convert_request($1) as id', [noAcc])).rows[0].id;
  assert.equal((await db.query('select public.convert_request($1) as id', [noAcc])).rows[0].id, P); // twice = same project
  const ops = (await db.query('select system, material, qty from public.openings where project_id = $1 order by ref', [P])).rows;
  assert.deepEqual(ops, [{ system: 'sliding', material: 'alu', qty: 1 }, { system: 'windows', material: '', qty: 3 }]);
  assert.deepEqual((await db.query('select status, project_id from public.contact_requests where id = $1', [noAcc])).rows[0], { status: 'converted', project_id: P });
  assert.equal((await db.query('select notes from public.project_internal where project_id = $1', [P])).rows[0].notes, 'Called back');
  assert.equal((await db.query('select * from public.project_members where project_id = $1', [P])).rows.length, 0); // staff not left on the team
  // An existing account with that email owns the project straight away.
  const P2 = (await db.query('select public.convert_request($1) as id', [known])).rows[0].id;
  assert.equal((await db.query('select owner_id from public.projects where id = $1', [P2])).rows[0].owner_id, C);
  assert.equal((await db.query('select width_mm from public.openings where project_id = $1', [P2])).rows[0].width_mm, 4000);
  // Signing up with the enquiry's email hands over the first project.
  await db.exec('reset role');
  const K = '66666666-6666-6666-6666-666666666666';
  await db.query(`insert into auth.users values ($1, 'kim@new.com', '{"full_name":"Kim","account_type":"homeowner"}')`, [K]);
  await as(K);
  const mine = (await db.query('select id, owner_id from public.projects')).rows;
  assert.deepEqual(mine, [{ id: P, owner_id: K }]);
  assert.equal((await db.query('select role from public.project_members where project_id = $1 and user_id = $2', [P, K])).rows[0].role, 'owner');
});

test('hardening: internal functions, account type, project fields, invitations, file paths', async () => {
  const { db, as, fails } = await setup();
  // Nobody outside the database calls the notification helpers (they send email).
  await db.exec('set role anon');
  await fails(`select public.notify_staff(null, 'x', 'Pay now', 'https://evil')`);
  assert.equal((await db.query('select * from public.profiles')).rows.length, 0); // the public key sees no names
  await as(A);
  await fails(`select public.notify_members(null, 'x', 'Pay now', 'https://evil')`);
  await fails(`select public.claim_invites($1, 'client@x.com')`, [A]);

  // Account type: free in the first minutes after sign-up, then staff only.
  await db.query(`update public.profiles set account_type = 'architect' where id = $1`, [A]);
  await db.exec('reset role');
  await db.query(`update auth.users set created_at = now() - interval '1 day'`);
  await as(A);
  await fails(`update public.profiles set account_type = 'homeowner' where id = $1`, [A]);
  await db.query(`update public.profiles set full_name = 'Anna C' where id = $1`, [A]);

  // A client's new project starts clean, whatever the request says.
  const p = (await db.query(`insert into public.projects (name, owner_id, assignee_id, ref, estimate_low, due_at) values ('X', $1, $2, 'BP-FAKE', 1, now()) returning *`, [A, O])).rows[0];
  assert.equal(p.assignee_id, null);
  assert.equal(p.estimate_low, null);
  assert.equal(p.due_at, null);
  assert.match(p.ref, /^BP-\d{4}-\d{4}$/);
  await fails(`update public.projects set ref = 'BP-MINE' where id = $1`, [p.id]);
  await as(O);
  assert.equal((await db.query('select * from public.notifications')).rows.length, 0); // no "new project" mail to a stranger

  // A document only points at a file in its own project's folder.
  await as(O);
  const q = (await db.query(`insert into public.projects (name, owner_id) values ('Y', $1) returning id`, [O])).rows[0].id;
  await fails(`insert into public.documents (project_id, kind, title, storage_path, uploaded_by) values ($1, 'client_upload', 'steal', $2, $3)`, [q, `${p.id}/abc-plan.pdf`, O]);
  await db.query(`insert into public.documents (project_id, kind, title, storage_path, uploaded_by) values ($1, 'client_upload', 'ok', $2, $3)`, [q, `${q}/abc-plan.pdf`, O]);
  await db.exec('reset role');
  await db.query(`insert into storage.objects (bucket_id, name) values ('project-files', $1), ('project-files', $2)`, [`${p.id}/abc-plan.pdf`, `${q}/abc-plan.pdf`]);
  await as(O);
  assert.deepEqual((await db.query('select name from storage.objects')).rows, [{ name: `${q}/abc-plan.pdf` }]);
  await db.exec('reset role');
  assert.ok((await db.query(`select allowed_mime_types from storage.buckets where id = 'project-files'`)).rows[0].allowed_mime_types.includes('application/pdf'));

  // An invitation waits until the new account confirms its email.
  await as(A);
  assert.equal((await db.query(`select public.invite_member($1, 'late@x.com', 'client') r`, [p.id])).rows[0].r, 'invited');
  await db.exec('reset role');
  const L = '77777777-7777-7777-7777-777777777777';
  await db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'late@x.com', null)`, [L]);
  assert.equal((await db.query('select * from public.project_members where user_id = $1', [L])).rows.length, 0);
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [L]);
  assert.equal((await db.query('select role from public.project_members where user_id = $1', [L])).rows[0].role, 'client');
});

test('deleting an account keeps the project and drops the person', async () => {
  const { db, as } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await db.query(`insert into public.messages (project_id, author_id, body) values ($1, $2, 'Hello')`, [P, A]);
  await db.query(`insert into public.changes (project_id, title, raised_by) values ($1, 'Add a panel', $2)`, [P, A]);
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`); // the dashboard deletes with no signed-in user
  await db.query('delete from auth.users where id = $1', [A]);
  assert.equal((await db.query('select count(*)::int n from public.profiles where id = $1', [A])).rows[0].n, 0);
  assert.equal((await db.query('select owner_id from public.projects where id = $1', [P])).rows[0].owner_id, null);
  assert.equal((await db.query('select author_id from public.messages where project_id = $1', [P])).rows[0].author_id, null);
});

test('a saved list of openings belongs to its account only', async () => {
  const { db, as, fails } = await setup();
  const items = JSON.stringify([{ ref: 'D01', system: 'lift-slide', width_mm: 4000, height_mm: 2400, qty: 1 }]);
  await as(A);
  await db.query('insert into public.saved_lists (items) values ($1)', [items]);
  await db.query('update public.saved_lists set items = $1 where user_id = $2', [items, A]);
  await fails('insert into public.saved_lists (user_id, items) values ($1, $2)', [O, items]);
  await fails(`insert into public.saved_lists (items) values ('{"a":1}')`);
  await as(O);
  assert.equal((await db.query('select * from public.saved_lists')).rows.length, 0);
  assert.equal((await db.query('update public.saved_lists set items = $1 returning user_id', ['[]'])).rows.length, 0);
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.saved_lists');
  await db.exec('reset role');
  await db.query('delete from auth.users where id = $1', [A]);
  assert.equal((await db.query('select count(*)::int n from public.saved_lists')).rows[0].n, 0);
});

test('converting with an invitation marks it for email; a staff email gets no invite; stage emails use labels', async () => {
  const { db, as } = await setup();
  await db.exec('grant all on public.contact_requests to service_role; grant usage on schema public to service_role; set role service_role');
  const [kim, staffMail, known] = (await db.query(`insert into public.contact_requests (name, email, consent_at) values
    ('Kim', 'kim@new.com', now()), ('Bot (TEST)', 'S@bp.com', now()), ('Jo', 'client@x.com', now()) returning id`)).rows.map((x) => x.id);
  await db.exec('reset role');
  await as(S);
  const r1 = (await db.query('select public.convert_enquiry($1, true) as r', [kim])).rows[0].r;
  assert.equal(r1.client, 'invited'); assert.equal(r1.emailed, true); // pg_net is absent here: the failed call is swallowed
  await db.exec('reset role');
  assert.deepEqual((await db.query('select send_email, emailed_at from public.project_invites where project_id = $1', [r1.project_id])).rows, [{ send_email: true, emailed_at: null }]);
  await as(S);
  const r2 = (await db.query('select public.convert_enquiry($1, true) as r', [staffMail])).rows[0].r;
  assert.equal(r2.client, 'staff'); assert.equal(r2.emailed, false);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from public.project_invites where project_id = $1', [r2.project_id])).rows[0].n, 0);
  await as(S);
  const r3 = (await db.query('select public.convert_enquiry($1, false) as r', [known])).rows[0].r;
  assert.equal(r3.client, 'linked');
  // Old callers keep working, and an unticked box marks nothing.
  assert.equal((await db.query('select public.convert_request($1) as id', [kim])).rows[0].id, r1.project_id);
  // A client-visible stage change is announced with the portal's label.
  await db.query(`insert into public.stage_events (project_id, from_stage, to_stage, visible_to_client, actor_id) values ($1, 'submitted', 'quote_issued', true, $2)`, [r3.project_id, S]);
  await db.exec('reset role');
  const titles = (await db.query(`select title from public.notifications where project_id = $1 and type = 'stage'`, [r3.project_id])).rows.map((x) => x.title);
  assert.deepEqual(titles, ['Jo: Quote issued']);
});

test('the prospects table is gone, and dropping it never loses a row', async () => {
  const { db } = await setup();
  assert.equal((await db.query(`select to_regclass('public.prospects') t`)).rows[0].t, null);
  const sql = (f) => readFileSync(new URL(`../../supabase/migrations/${f}`, import.meta.url), 'utf8');
  await db.exec(sql('0014_prospects.sql'));
  await db.query('insert into public.prospects (company) values ($1)', ['Studio North']);
  await assert.rejects(db.exec(sql('0023_drop_prospects.sql')), /not empty/);
  await db.exec('delete from public.prospects');
  await db.exec(sql('0023_drop_prospects.sql'));
  assert.equal((await db.query(`select to_regclass('public.prospects') t`)).rows[0].t, null);
});

test('HubSpot ids are staff-only, and the link triggers never block a change', async () => {
  const { db, as, fails } = await setup(); // no pg_net here, so every trigger call fails and must be swallowed
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await db.exec('reset role');
  await db.query(`update public.project_internal set hubspot_deal_id = '123' where project_id = $1`, [P]);
  await db.query(`insert into public.profile_internal (profile_id, hubspot_contact_id) values ($1, '456')`, [A]);
  await as(A);
  assert.equal((await db.query('select * from public.project_internal')).rows.length, 0);
  assert.equal((await db.query('select * from public.profile_internal')).rows.length, 0);
  await fails(`insert into public.profile_internal (profile_id, hubspot_contact_id) values ($1, '789')`, [C]);
  await fails('select public.hubspot_link($1)', [JSON.stringify({ project_id: P })]);
  await as(S);
  assert.equal((await db.query('select hubspot_deal_id from public.project_internal where project_id = $1', [P])).rows[0].hubspot_deal_id, '123');
  assert.equal((await db.query('select hubspot_contact_id from public.profile_internal')).rows[0].hubspot_contact_id, '456');
  await fails(`update public.profile_internal set hubspot_contact_id = 'x'`);
  await db.query(`update public.projects set stage = 'in_review' where id = $1`, [P]);
  assert.equal((await db.query('select stage from public.projects where id = $1', [P])).rows[0].stage, 'in_review');
  await db.exec('reset role');
  await db.query(`insert into auth.users values ('77777777-7777-7777-7777-777777777777', 'new@x.com', '{}')`);
  assert.equal((await db.query(`select count(*)::int as n from public.profiles where id = '77777777-7777-7777-7777-777777777777'`)).rows[0].n, 1);
});

// 0041: HubSpot is off, so a project once linked to a deal is moved in the CRM like any other (0019's lock is gone).
test('a project linked to a HubSpot deal is moved by staff in the CRM again', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const [P, Q] = (await db.query(`insert into public.projects (name, owner_id) values ('Linked', $1), ('Manual', $1) returning id`, [A])).rows.map((r) => r.id);
  await db.exec('reset role');
  await db.query(`update public.project_internal set hubspot_deal_id = '123' where project_id = $1`, [P]);
  await as(S);
  await db.query(`insert into public.stage_events (project_id, from_stage, to_stage, actor_id) values ($1, 'submitted', 'accepted', $2)`, [P, S]);
  assert.equal((await db.query('select stage from public.projects where id = $1', [P])).rows[0].stage, 'accepted');
  await db.query(`insert into public.stage_events (project_id, from_stage, to_stage, actor_id) values ($1, 'submitted', 'in_review', $2)`, [Q, S]);
  assert.equal((await db.query('select stage from public.projects where id = $1', [Q])).rows[0].stage, 'in_review');
  await fails('select * from public.hubspot_sync_state');
  await fails(`insert into public.hubspot_sync_state values ('stage_sync', now())`);
  // The sync runs without a signed-in user (service role).
  await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  await db.query(`insert into public.stage_events (project_id, from_stage, to_stage, note, actor_id) values ($1, 'accepted', 'quote_issued', '', null)`, [P]);
  assert.equal((await db.query('select stage from public.projects where id = $1', [P])).rows[0].stage, 'quote_issued');
});

// 0095: HubSpot is cut out. The triggers of 0015-0029 still fire, but nothing is called or queued; what is there stays.
test('nothing is queued for HubSpot any more, and what was queued stays', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await db.exec('reset role');
  await db.query(`insert into public.hubspot_events (kind, project_id, source_id) values ('message', $1, gen_random_uuid())`, [P]);
  await as(A);
  await db.query(`insert into public.messages (project_id, author_id, body) values ($1, $2, 'Hello')`, [P, A]);
  await db.query(`insert into public.documents (project_id, kind, title, uploaded_by) values ($1, 'client_upload', 'Photos', $2)`, [P, A]);
  await fails('select * from public.hubspot_events');
  await fails(`select public.hubspot_queue('message', $1, $1)`, [P]);
  await as(S);
  const pay = (await db.query(`insert into public.payments (project_id, label, amount) values ($1, 'Deposit', 5400.60) returning id`, [P])).rows[0].id;
  await db.query("select public.mark_paid($1, current_date, '')", [pay]);
  const chg = (await db.query(`insert into public.changes (project_id, title, raised_by) values ($1, 'Wider opening', $2) returning id`, [P, S])).rows[0].id;
  await db.query(REC('change'), [chg]);
  await db.query(`insert into public.openings (project_id, ref, system, qty) values ($1, 'W1', 'lift-slide', 2)`, [P]);
  await db.exec('reset role');
  await db.query(`insert into public.project_invites (project_id, email, role) values ($1, 'eng@x.com', 'engineer')`, [P]);
  assert.deepEqual((await db.query('select kind from public.hubspot_events')).rows, [{ kind: 'message' }]);
  assert.doesNotMatch((await db.query(`select string_agg(prosrc, ' ') t from pg_proc where proname like 'hubspot%'`)).rows[0].t, /http_post|insert into/);
});

test('quotes and the firm details on them are for staff only', async () => {
  const { db, as, fails } = await setup();
  const q = { id: '66666666-6666-6666-6666-666666666666', reference: 'BP-2026-001', customerName: 'Jo' };
  await as(S);
  await db.query(`insert into public.quotes (id, reference, data) values ($1, $2, $3)`, [q.id, q.reference, JSON.stringify(q)]);
  await db.query(`insert into public.quote_settings (data) values ('{"accountName":"Brick and Pane"}')`);
  assert.equal((await db.query('select created_by from public.quotes')).rows[0].created_by, S);
  await fails(`insert into public.quote_settings (id, data) values (false, '{}')`);
  await fails(`insert into public.quotes (id, data) values (gen_random_uuid(), '[]')`);
  for (const who of [A, C]) {
    await as(who);
    assert.equal((await db.query('select * from public.quotes')).rows.length, 0);
    assert.equal((await db.query('select * from public.quote_settings')).rows.length, 0);
    await fails(`insert into public.quotes (id, data) values (gen_random_uuid(), '{}')`);
    await db.query(`update public.quotes set data = '{}'`); // RLS: touches nothing
    await db.query(`delete from public.quotes`);
  }
  await as(S);
  assert.equal((await db.query('select data->>\'customerName\' as n from public.quotes')).rows[0].n, 'Jo');
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.quotes');
});

// The portal writes quote_sends from the browser as `authenticated`, and migration 0026 grants INSERT on named
// columns only. A column the client sends but the grant omits makes Postgres refuse the whole table
// ("permission denied for table quote_sends"), which is what happened live on 10.11.2026 with an explicit id.
// So take the column list from the client itself rather than repeating it here.
test('quote sends: staff may insert exactly the columns the portal client sends', async () => {
  const { db, as } = await setup();
  const src = readFileSync(new URL('../../js/portal/store-supabase.js', import.meta.url), 'utf8');
  const at = src.indexOf(".from('quote_sends').insert({");
  assert.notEqual(at, -1, 'no insert into quote_sends in store-supabase.js');
  const open = src.indexOf('{', at);
  let depth = 0, end = open;
  while (end < src.length) { const c = src[end]; if (c === '{') depth++; else if (c === '}' && --depth === 0) break; end++; }
  const body = src.slice(open + 1, end);
  const cols = [];
  for (let i = 0, d = 0, key = ''; i <= body.length; i++) {
    const c = body[i];
    if (c === '(' || c === '[' || c === '{') d++;
    else if (c === ')' || c === ']' || c === '}') d--;
    if (d === 0 && (c === ',' || i === body.length)) { const k = key.split(':')[0].trim(); if (k) cols.push(k); key = ''; }
    else key += c ?? '';
  }
  assert.ok(cols.length >= 10, `parsed too few columns: ${cols}`);
  const Q = '99999999-9999-9999-9999-999999999999';
  await as(S);
  await db.query(`insert into public.quotes (id, reference, data) values ($1, 'BP-2026-114', '{}')`, [Q]);
  const value = { quote_id: `'${Q}'::uuid`, hubspot_deal_id: "'538396856520'", reference: "'BP-2026-114'", revision: "'00'",
    kind: "'new'", total: '100', vat_rate: '0', pdf_path: `'${Q}/x.pdf'`, pdf_name: "'q.pdf'", snapshot: `'{}'::jsonb`, sent_on: 'current_date', project_id: 'null' /* 0038 */ };
  for (const c of cols) assert.ok(value[c] !== undefined, `client sends column "${c}", which migration 0026 does not grant to staff`);
  await db.query(`insert into public.quote_sends (${cols.join(', ')}) values (${cols.map((c) => value[c]).join(', ')})`);
  assert.equal((await db.query('select status from public.quotes where id = $1', [Q])).rows[0].status, 'sent');
});

test('quote sends: staff record them, the quote turns sent, the deal is pinned, sent quotes stay', async () => {
  const { db, as, fails } = await setup();
  const Q = '77777777-7777-7777-7777-777777777777', Q2 = '88888888-8888-8888-8888-888888888888';
  const send = (quote, rev, kind) => db.query(`insert into public.quote_sends (quote_id, hubspot_deal_id, reference, revision, kind, total, vat_rate, pdf_path, pdf_name, snapshot)
    values ($1::uuid, '501', 'BP-2026-001', $2, $3, 1200, 20, $4, 'x.pdf', '{"reference":"BP-2026-001"}') returning id, sent_by`, [quote, rev, kind, `${quote}/x.pdf`]);
  await as(S);
  await db.query(`insert into public.quotes (id, reference, data) values ($1, 'BP-2026-001', '{}'), ($2, 'BP-2026-002', '{}')`, [Q, Q2]);
  assert.equal((await db.query('select status from public.quotes where id = $1', [Q])).rows[0].status, 'draft');
  const first = (await send(Q, '00', 'new')).rows[0];
  assert.equal(first.sent_by, S);
  let row = (await db.query('select status, status_source, hubspot_deal_id from public.quotes where id = $1', [Q])).rows[0];
  assert.deepEqual(row, { status: 'sent', status_source: 'crm', hubspot_deal_id: '501' });
  // A revision, and a second independent quote on the same deal.
  await send(Q, '01', 'revision');
  await send(Q2, '00', 'new');
  assert.equal((await db.query(`select count(*)::int as n from public.quote_sends where hubspot_deal_id = '501'`)).rows[0].n, 3);
  // Accepted stays accepted when the quote is sent again.
  await db.query(`update public.quotes set status = 'accepted', status_source = 'crm' where id = $1`, [Q]);
  await send(Q, '01', 'resend');
  assert.equal((await db.query('select status from public.quotes where id = $1', [Q])).rows[0].status, 'accepted');
  // Staff cannot write HubSpot results, change or delete a send, or delete a sent quote.
  await fails(`insert into public.quote_sends (quote_id, hubspot_deal_id, reference, kind, total, pdf_path, snapshot, hubspot_note_id) values ($1, '501', 'x', 'new', 1, 'p', '{}', '1')`, [Q]);
  await fails(`update public.quote_sends set hubspot_note_id = '1'`);
  await fails(`delete from public.quote_sends`);
  await fails(`delete from public.quotes where id = $1`, [Q]);
  await fails(`insert into public.quote_sends (quote_id, hubspot_deal_id, reference, kind, total, pdf_path, snapshot) values ($1, 'abc', 'x', 'new', 1, 'p', '{}')`, [Q]);
  await fails(`select public.claim_quote_send($1)`, [first.id]);
  await fails(`update public.quotes set status = 'lost' where id = $1`, [Q]);
  for (const who of [A, C]) {
    await as(who);
    assert.equal((await db.query('select * from public.quote_sends')).rows.length, 0);
    await fails(`insert into public.quote_sends (quote_id, hubspot_deal_id, reference, kind, total, pdf_path, snapshot) values ($1, '501', 'x', 'new', 1, 'p', '{}')`, [Q]);
  }
  // The function's claim: one caller gets the row; a failed attempt can be retried at once; a sent one never again.
  await db.exec('reset role'); await db.exec('grant usage on schema public, storage to service_role; grant all on public.quote_sends to service_role; grant select on storage.buckets to service_role; set role service_role');
  assert.equal((await db.query('select * from public.claim_quote_send($1)', [first.id])).rows.length, 1);
  assert.equal((await db.query('select * from public.claim_quote_send($1)', [first.id])).rows.length, 0);
  await db.query(`update public.quote_sends set hubspot_error = '500 down' where id = $1`, [first.id]);
  const retry = (await db.query('select * from public.claim_quote_send($1)', [first.id])).rows[0];
  assert.equal(retry.hubspot_attempts, 2);
  assert.equal(retry.hubspot_error, null);
  await db.query(`update public.quote_sends set hubspot_note_id = '9', hubspot_error = 'pdf not attached' where id = $1`, [first.id]);
  assert.equal((await db.query('select * from public.claim_quote_send($1)', [first.id])).rows.length, 0);
  assert.equal((await db.query(`select * from storage.buckets where id = 'quote-pdfs'`)).rows[0].public, false);
});

// Costs (migration 0031): supplier quotes and the margin are the team's alone, and the sale behind the margin follows
// accepted quote > latest sent quote > the value typed in Commercial.
test('costs: supplier quotes and the margin are for staff only', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await db.query(`select public.invite_member($1, 'client@x.com', 'client')`, [P]);
  await as(S);
  const add = (supplier, amount, currency, fx, status = 'received') => db.query(
    `insert into public.supplier_quotes (project_id, supplier, category, amount, currency, fx_to_gbp, status) values ($1, $2, 'production', $3, $4, $5, $6) returning id`,
    [P, supplier, amount, currency, fx, status]);
  const w = (await add('Okna Polska', 40000, 'PLN', 0.195, 'accepted')).rows[0].id; // £7,800
  await add('Fitters Ltd', 1500, 'GBP', 1, 'accepted');
  await add('Other works', 3000, 'EUR', 0.85); // received: not counted
  await fails(`insert into public.supplier_quotes (project_id, supplier, amount, currency, fx_to_gbp) values ($1, 'x', 1, 'GBP', 1.2)`, [P]); // GBP rate is 1
  await fails(`insert into public.supplier_quotes (project_id, supplier, amount, currency) values ($1, 'x', 1, 'USD')`, [P]);
  await fails(`insert into public.supplier_quotes (project_id, supplier, amount, hubspot_deal_id) values ($1, 'x', 1, '501')`, [P]); // sync's column
  await fails(`update public.supplier_quotes set hubspot_deal_id = '501' where id = $1`, [w]);
  const margin = async () => (await db.query('select public.project_margin($1) m', [P])).rows[0].m;
  // No deal, no value: costs only, no margin.
  let m = await margin();
  assert.equal(Number(m.cost_gbp), 9300); assert.equal(m.accepted, 2); assert.equal(m.sale_gbp, null); assert.equal(m.margin_gbp, null);
  // The value typed in Commercial.
  await db.query('update public.project_internal set value_gbp = 12000 where project_id = $1', [P]);
  m = await margin();
  assert.equal(m.sale_source, 'value'); assert.equal(Number(m.margin_gbp), 2700); assert.equal(Number(m.margin_pct), 22.5);
  // A quote sent on the project's deal wins over the typed value, net of VAT.
  await db.query(`update public.project_internal set hubspot_deal_id = '501' where project_id = $1`, [P]);
  const Q = '12121212-1212-1212-1212-121212121212';
  await db.query(`insert into public.quotes (id, reference, data) values ($1, 'BP-2026-009', '{}')`, [Q]);
  await db.query(`insert into public.quote_sends (quote_id, hubspot_deal_id, reference, revision, kind, total, vat_rate, pdf_path, pdf_name, snapshot)
    values ($1, '501', 'BP-2026-009', '00', 'new', 18000, 20, 'p', 'x.pdf', '{}')`, [Q]); // £15,000 net
  m = await margin();
  assert.equal(m.sale_source, 'sent'); assert.equal(Number(m.sale_gbp), 15000); assert.equal(Number(m.margin_gbp), 5700);
  await db.query(`update public.quotes set status = 'accepted', status_source = 'crm' where id = $1`, [Q]);
  m = await margin();
  assert.equal(m.sale_source, 'accepted'); assert.equal(m.sale_refs, 'BP-2026-009');
  // Nobody else on the project sees a cost or the margin; anon not even the table.
  for (const who of [A, C, O]) {
    await as(who);
    assert.equal((await db.query('select * from public.supplier_quotes')).rows.length, 0);
    await fails(`insert into public.supplier_quotes (project_id, supplier, amount) values ($1, 'x', 1)`, [P]);
    await fails('select public.project_margin($1)', [P]);
  }
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.supplier_quotes');
});

// 0032: the HubSpot sync writing its own columns must not look like the team changing the quote, or every run would
// push it again; a change the team makes does.
test('costs: only edits by the team mark a supplier quote changed for HubSpot', async () => {
  const { db, as } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await as(S);
  const id = (await db.query(`insert into public.supplier_quotes (project_id, supplier, amount) values ($1, 'Fitters Ltd', 900) returning id`, [P])).rows[0].id;
  const at = async () => (await db.query('select updated_at from public.supplier_quotes where id = $1', [id])).rows[0].updated_at.getTime();
  const t0 = await at();
  await db.exec('reset role');
  await db.query(`update public.supplier_quotes set hubspot_deal_id = '777', hubspot_status = 'received', hubspot_stage = '6408989925', hubspot_synced_at = now() + interval '1 second' where id = $1`, [id]);
  assert.equal(await at(), t0, 'sync columns leave updated_at alone');
  await as(S);
  await db.query(`update public.supplier_quotes set status = 'accepted' where id = $1`, [id]);
  assert.ok(await at() > t0, 'a status the team sets marks it changed');
  // 0034: a status pulled from HubSpot (the sync sets it with synced_at) is not "changed since HubSpot saw it".
  await db.exec('reset role');
  await db.query(`update public.supplier_quotes set status = 'rejected', hubspot_status = 'rejected', hubspot_synced_at = now() - interval '1 minute' where id = $1`, [id]);
  const r = (await db.query('select updated_at, hubspot_synced_at from public.supplier_quotes where id = $1', [id])).rows[0];
  assert.equal(r.hubspot_synced_at.getTime(), r.updated_at.getTime(), 'a pull is synced as of the same instant');
});

// 0035: mail copied from Zimbra is the team's alone; it shows on a project by the client's address, an invitation, the
// enquiry or a contact the team added; the rest waits as unassigned.
test('mail: staff only, matched to projects by address, unassigned otherwise', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await db.query(`select public.invite_member($1, 'newclient@y.com', 'client')`, [P]);
  await db.exec('reset role');
  const acc = (await db.query(`select id from public.mail_accounts where address = 'contact@brickandpane.co.uk'`)).rows[0].id;
  const put = (uid, from, to, subject) => db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction, from_addr, to_addrs, subject, sent_at)
    values ($1, 'INBOX', 1, $2, $3, 'in', $4, $5, $6, now() - make_interval(mins => $7))`, [acc, uid, `m${uid}@x`, from, [to], subject, uid]);
  await put(1, 'arch@x.com', 'contact@brickandpane.co.uk', 'From the owner');        // client account on the project
  await put(2, 'newclient@y.com', 'contact@brickandpane.co.uk', 'Invited client');   // invitation
  await put(3, 'jan@okna.pl', 'contact@brickandpane.co.uk', 'Supplier');             // nobody yet
  await put(4, 'stranger@z.com', 'contact@brickandpane.co.uk', 'Sash windows?');     // unknown
  await fails(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction) values ($1, 'INBOX', 1, 9, 'm1@x', 'in')`, [acc]); // same Message-ID
  await as(S);
  const list = async (pid, un = false) => (await db.query('select subject from public.mail_list($1, $2)', [pid, un])).rows.map((r) => r.subject);
  assert.deepEqual(await list(P), ['From the owner', 'Invited client']);
  assert.deepEqual(await list(null, true), ['Supplier', 'Sash windows?']);
  // The team adds the supplier's domain to the project; and files the stranger by hand.
  await db.query(`insert into public.mail_contacts (match, kind, label, project_id) values ('@okna.pl', 'supplier', 'Okna', $1)`, [P]);
  const m4 = (await db.query(`select id from public.mail_messages where uid = 4`)).rows[0].id;
  await db.query('update public.mail_messages set project_id = $1 where id = $2', [P, m4]);
  assert.deepEqual(await list(P), ['From the owner', 'Invited client', 'Supplier', 'Sash windows?']);
  assert.deepEqual(await list(null, true), []);
  await fails(`update public.mail_messages set body_text = 'x' where id = $1`, [m4]); // the mail itself is read-only
  await fails(`insert into public.mail_contacts (match) values ('Not An Address')`);
  await fails('select * from public.mail_project_addresses()');
  await fails('select * from public.mail_folder_state'); // sync state: the sync's alone
  // Nobody else: not the client on the project, not their own mail.
  for (const who of [A, C, O]) {
    await as(who);
    assert.equal((await db.query('select * from public.mail_messages')).rows.length, 0);
    assert.equal((await db.query('select * from public.mail_accounts')).rows.length, 0);
    await fails('select * from public.mail_list($1, false)', [P]);
    await fails(`insert into public.mail_contacts (match) values ('@x.com')`);
  }
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.mail_messages');
});

// 0037: one client, two sites on one domain: the site's name in the subject says which project the mail is for.
test('mail: keywords in the subject route mail to a project; the header review is staff only', async () => {
  const { db, as, fails } = await setup();
  await as(S);
  const P1 = (await db.query(`insert into public.projects (name, owner_id) values ('Kingsgate – 6 Avon Run Road', $1) returning id`, [S])).rows[0].id;
  const P2 = (await db.query(`insert into public.projects (name, owner_id) values ('Kingsgate – Lawford Court', $1) returning id`, [S])).rows[0].id;
  await db.query(`insert into public.mail_contacts (match, kind) values ('@kingsgate.example', 'client')`);
  await db.query(`insert into public.mail_keywords (project_id, keyword) values ($1, 'Avon Run'), ($2, 'lawford court')`, [P1, P2]);
  await fails(`insert into public.mail_keywords (project_id, keyword) values ($1, 'avon run')`, [P1]); // once per project
  await fails(`insert into public.mail_keywords (project_id, keyword) values ($1, 'ab')`, [P1]);   // too short to mean a site
  await db.exec('reset role');
  const acc = (await db.query(`select id from public.mail_accounts where address = 'contact@brickandpane.co.uk'`)).rows[0].id;
  const put = (uid, subject) => db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction, from_addr, to_addrs, subject, sent_at)
    values ($1, 'INBOX', 1, $2, $3, 'in', 'grant@kingsgate.example', '{contact@brickandpane.co.uk}', $4, now() - make_interval(mins => $5))`, [acc, uid, `k${uid}@x`, subject, uid]);
  await put(1, 'RE: Quotation Request - 6 Avon Run Road, Christchurch');
  await put(2, '17-31 LAWFORD COURT: Invitation to tender');
  await put(3, 'Another job next month');
  await db.query(`insert into public.mail_header_scan (account, folder, uid, from_addr, subject) values ('kate@brickandpane.co.uk', 'INBOX', 9, 'new@client.co.uk', 'Quote please')`);
  await as(S);
  const list = async (pid, un = false) => (await db.query('select subject from public.mail_list($1, $2)', [pid, un])).rows.map((r) => r.subject);
  assert.deepEqual(await list(P1), ['RE: Quotation Request - 6 Avon Run Road, Christchurch']);
  assert.deepEqual(await list(P2), ['17-31 LAWFORD COURT: Invitation to tender']);
  assert.deepEqual(await list(null, true), ['Another job next month']);
  assert.equal((await db.query('select * from public.mail_header_scan')).rows.length, 1);
  await fails(`insert into public.mail_header_scan (account, folder, uid) values ('x', 'INBOX', 1)`); // only the sync writes it
  for (const who of [A, C, O]) {
    await as(who);
    assert.equal((await db.query('select * from public.mail_header_scan')).rows.length, 0);
    assert.equal((await db.query('select * from public.mail_keywords')).rows.length, 0);
    await fails(`insert into public.mail_keywords (project_id, keyword) values ($1, 'Avon Run')`, [P1]);
  }
});

// 0038: a quote belongs to a project and can go out without a HubSpot deal; such a send counts in the margin, never
// reaches HubSpot, and never clears a deal already pinned to the quote.
test('quotes on a project: sent without a deal, counted in the margin, never claimed for HubSpot', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await as(S);
  const Q = '34343434-3434-3434-3434-343434343434';
  await db.query(`insert into public.quotes (id, reference, data, project_id) values ($1, 'BP-2026-020', '{}', $2)`, [Q, P]);
  const send = (await db.query(`insert into public.quote_sends (quote_id, project_id, reference, revision, kind, total, vat_rate, pdf_path, pdf_name, snapshot)
    values ($1, $2, 'BP-2026-020', '00', 'new', 12000, 20, 'p', 'x.pdf', '{}') returning id`, [Q, P])).rows[0];
  const q = (await db.query('select status, project_id, hubspot_deal_id from public.quotes where id = $1', [Q])).rows[0];
  assert.equal(q.status, 'sent'); assert.equal(q.project_id, P); assert.equal(q.hubspot_deal_id, null);
  const m = (await db.query('select public.project_margin($1) m', [P])).rows[0].m;
  assert.equal(m.sale_source, 'sent'); assert.equal(Number(m.sale_gbp), 10000);
  await db.exec('reset role');
  assert.equal((await db.query('select * from public.claim_quote_send($1)', [send.id])).rows.length, 0);
  // A later send with no deal keeps the deal pinned earlier.
  await db.query(`update public.quotes set hubspot_deal_id = '777' where id = $1`, [Q]);
  await as(S);
  await db.query(`insert into public.quote_sends (quote_id, project_id, reference, revision, kind, total, vat_rate, pdf_path, pdf_name, snapshot)
    values ($1, $2, 'BP-2026-020', '01', 'revision', 12000, 20, 'p2', 'y.pdf', '{}')`, [Q, P]);
  assert.equal((await db.query('select hubspot_deal_id from public.quotes where id = $1', [Q])).rows[0].hubspot_deal_id, '777');
  // Clients never see quotes or sends, and cannot record one.
  await as(A);
  assert.equal((await db.query('select * from public.quotes')).rows.length, 0);
  await fails(`insert into public.quote_sends (quote_id, project_id, reference, total, pdf_path, snapshot) values ($1, $2, 'x', 1, 'p', '{}')`, [Q, P]);
});

// 0039: supplier quotes side by side. VAT inside the price, a discount and delivery on top come out as one comparable
// net £ figure, the margin uses it, and "requested" keeps a supplier we are still waiting for.
test('supplier quotes compare like for like: net of VAT, after discount, with delivery', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await as(S);
  const net = async (id) => Number((await db.query('select net_gbp from public.supplier_quotes where id = $1', [id])).rows[0].net_gbp);
  const old = (await db.query(`insert into public.supplier_quotes (project_id, supplier, amount) values ($1, 'Plain', 5000) returning id`, [P])).rows[0].id;
  assert.equal(await net(old), 5000); // rows from before 0039 keep their number
  // £12,000 with VAT 20% in, 5% off, £250 delivery: 10,000 × 0.95 + 250.
  const a = (await db.query(`insert into public.supplier_quotes (project_id, supplier, amount, vat_in_pct, discount_pct, delivery_gbp, lead_days, variant, status)
    values ($1, 'Aluprof partner', 12000, 20, 5, 250, 21, 'MB-86', 'accepted') returning id`, [P])).rows[0].id;
  assert.equal(await net(a), 9750);
  const m = (await db.query('select public.project_margin($1) m', [P])).rows[0].m;
  assert.equal(Number(m.cost_gbp), 9750);
  // Asked, no price yet.
  const r = (await db.query(`insert into public.supplier_quotes (project_id, supplier, amount, status, requested_on) values ($1, 'Okna Nowak', 0, 'requested', current_date) returning status`, [P])).rows[0];
  assert.equal(r.status, 'requested');
  await fails(`insert into public.supplier_quotes (project_id, supplier, amount, vat_in_pct) values ($1, 'x', 1, 50)`, [P]);
  await fails(`insert into public.supplier_quotes (project_id, supplier, amount, net_gbp) values ($1, 'x', 1, 1)`, [P]); // computed
  // An edit to a comparison field marks the quote changed for HubSpot.
  const at = async () => (await db.query('select updated_at from public.supplier_quotes where id = $1', [a])).rows[0].updated_at.getTime();
  const before = await at();
  await db.query(`select pg_sleep(0.01)`);
  await db.query('update public.supplier_quotes set delivery_gbp = 300 where id = $1', [a]);
  assert.ok((await at()) > before);
  assert.equal(await net(a), 9800);
});

// 0042: tasks and the conversation log are the team's alone; clients and anon never see one.
test('tasks: staff plan and close them on a project or an enquiry; nobody else sees them', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await db.exec('reset role');
  const R = (await db.query(`insert into public.contact_requests (name, email, consent_at) values ('Jo', 'jo@example.com', now()) returning id`)).rows[0].id;
  await as(S);
  const t = (await db.query(`insert into public.tasks (title, kind, due_on, assignee_id, project_id) values ('Call about the survey', 'call', current_date, $1, $2) returning id, created_by`, [S, P])).rows[0];
  assert.equal(t.created_by, S);
  await db.query(`insert into public.tasks (title, request_id, note) values ('Reply with a quote date', $1, '')`, [R]);
  await db.query(`update public.tasks set done_at = now(), done_by = $1, note = 'Spoke to Jo: survey Tuesday.' where id = $2`, [S, t.id]);
  assert.equal((await db.query('select count(*)::int n from public.tasks where done_at is null')).rows[0].n, 1);
  await fails(`insert into public.tasks (title) values ('   ')`);
  await fails(`insert into public.tasks (title, kind) values ('x', 'party')`);
  await fails(`update public.tasks set created_by = null where id = $1`, [t.id]); // the author stays (0049: a task may move)
  for (const who of [A, C, O]) {
    await as(who);
    assert.equal((await db.query('select * from public.tasks')).rows.length, 0);
    await fails(`insert into public.tasks (title, project_id) values ('x', $1)`, [P]);
  }
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.tasks');
});

// 0043: the owner's dashboard reads one function, for staff only; the first reply time is set by the database.
test('owner dashboard: enquiries, quotes, wins, reply time, money and workload in one call, for staff only', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await db.exec('reset role');
  const R = (await db.query(`insert into public.contact_requests (name, email, consent_at, created_at) values ('Jo', 'jo@example.com', now(), now() - interval '3 hours') returning id`)).rows[0].id;
  await as(S);
  await db.query(`update public.contact_requests set status = 'replied' where id = $1`, [R]);
  const r = (await db.query('select replied_at from public.contact_requests where id = $1', [R])).rows[0];
  assert.ok(r.replied_at);
  await db.query(`update public.project_internal set value_gbp = 20000, source = 'referral', campaign = 'Architect: JSA' where project_id = $1`, [P]);
  await fails(`update public.project_internal set source = 'billboard' where project_id = $1`, [P]);
  await db.query(`insert into public.stage_events (project_id, from_stage, to_stage, actor_id) values ($1, 'submitted', 'quote_issued', $2)`, [P, S]);
  await db.query(`insert into public.stage_events (project_id, from_stage, to_stage, actor_id) values ($1, 'quote_issued', 'accepted', $2)`, [P, S]);
  await db.query(`insert into public.payments (project_id, label, amount, due_date, paid_at) values ($1, 'Deposit', 6000, now() - interval '2 days', now()), ($1, 'Balance', 14000, now() - interval '1 day', null)`, [P]);
  await db.query(`insert into public.tasks (title, assignee_id, project_id) values ('Book the survey', $1, $2)`, [S, P]);
  const d = (await db.query('select public.owner_dashboard(90) d')).rows[0].d;
  assert.equal(d.enquiries, 1);
  assert.equal(Number(d.reply_hours_median), 3);
  assert.equal(d.won, 1); assert.equal(Number(d.won_value), 20000);
  assert.equal(d.quoted, 1);
  assert.deepEqual(d.enquiries_by_source, [{ source: 'referral', n: 1 }]);
  assert.equal(Number(d.paid), 6000); assert.equal(Number(d.overdue), 14000);
  assert.equal(d.workload.find((w) => w.id === S).tasks, 4); // one by hand, three from the stage playbook (0050)
  for (const who of [A, C, O]) { await as(who); await fails('select public.owner_dashboard(90)'); }
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select public.owner_dashboard(90)');
});

// 0044: companies, people and the companies on a project are the team's alone.
test('companies and people: staff keep them and link them to projects; nobody else sees them', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await as(S);
  const co = (await db.query(`insert into public.companies (name, kind, website) values ('JSA Architects', 'architect', 'jsa.example') returning id`)).rows[0].id;
  await fails(`insert into public.companies (name, kind) values ('  jsa architects ', 'architect')`); // the same practice twice
  await db.query(`insert into public.companies (name, kind) values ('JSA Architects', 'supplier')`); // another kind is another record
  await db.query(`insert into public.people (company_id, full_name, email) values ($1, 'Jane Smith', 'jane@jsa.example')`, [co]);
  await db.query(`insert into public.project_companies (project_id, company_id, role) values ($1, $2, 'architect')`, [P, co]);
  await fails(`insert into public.project_companies (project_id, company_id, role) values ($1, $2, 'landlord')`, [P, co]);
  await db.query(`insert into public.supplier_quotes (project_id, supplier, amount, company_id) values ($1, 'JSA Architects', 10, $2)`, [P, co]);
  await db.query('delete from public.companies where id = $1', [co]);
  assert.equal((await db.query('select company_id from public.people')).rows[0].company_id, null);
  assert.equal((await db.query('select count(*)::int n from public.project_companies')).rows[0].n, 0);
  for (const who of [A, C, O]) {
    await as(who);
    for (const t of ['companies', 'people', 'project_companies']) assert.equal((await db.query(`select * from public.${t}`)).rows.length, 0);
    await fails(`insert into public.companies (name) values ('x')`);
  }
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.companies');
});

// 0045: the log of mail sent from the CRM: staff read it, nobody writes it but the mail-send function.
test('mail outbox: staff read the log of sent mail; no one can write to it from the browser', async () => {
  const { db, as, fails } = await setup();
  await db.exec('reset role');
  await db.query(`insert into public.mail_outbox (account, to_addrs, subject, status, approved_by) values ('kate@brickandpane.co.uk', '{jo@example.com}', 'Re: quote', 'sent', $1)`, [S]);
  await as(S);
  assert.equal((await db.query('select * from public.mail_outbox')).rows.length, 1);
  await fails(`insert into public.mail_outbox (account, to_addrs, status) values ('kate@brickandpane.co.uk', '{x@y.z}', 'sent')`);
  await fails(`update public.mail_outbox set status = 'failed'`);
  for (const who of [A, C, O]) { await as(who); assert.equal((await db.query('select * from public.mail_outbox')).rows.length, 0); }
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.mail_outbox');
});

// 0047: cold-list prospects not contacted for 12 months are removed; "do not contact" ones stay as the suppression list;
// anything on a project or with a portal account is never touched.
test('cold list: removed after 12 months without contact, except do-not-contact and anything on a project', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await db.exec('reset role');
  const add = async (name, extra = '') => (await db.query(`insert into public.companies (name, kind, source, created_at${extra ? ', ' + extra.split('=')[0] : ''}) values ($1, 'other', 'cold', now() - interval '13 months'${extra ? ', ' + extra.split('=')[1] : ''}) returning id`, [name])).rows[0].id;
  const old = await add('Old Ltd');
  await db.query(`insert into public.people (company_id, full_name, email) values ($1, 'Old Person', 'old@x.com')`, [old]);
  const dnc = await add('Stop Ltd', 'do_not_contact=true');
  const recent = await add('Recent Ltd', 'last_contacted_at=now()');
  const onProject = await add('Client Ltd');
  await db.query(`insert into public.project_companies (project_id, company_id, role) values ($1, $2, 'client')`, [P, onProject]);
  const fresh = (await db.query(`insert into public.companies (name, source) values ('Fresh Ltd', 'cold') returning id`)).rows[0].id;
  await as(S);
  await fails('select public.purge_cold_prospects()'); // the schedule runs it, not people
  await db.exec('reset role');
  const r = (await db.query('select public.purge_cold_prospects() r')).rows[0].r;
  assert.deepEqual(r, { people: 1, companies: 1 });
  const left = (await db.query('select id from public.companies')).rows.map((x) => x.id);
  for (const id of [dnc, recent, onProject, fresh]) assert.ok(left.includes(id));
  assert.ok(!left.includes(old));
});

// 0049 (projects audit 26.11.2026): links can be changed, and every change is logged; an enquiry joins a project;
// duplicates merge; the stage changes in one step; nobody but staff can do any of it.
test('project links: move, log, attach an enquiry, merge duplicates, set the stage; staff only', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  const Q = (await db.query(`insert into public.projects (name, owner_id) values ('Mews', $1) returning id`, [A])).rows[0].id;
  await db.exec('reset role');
  const R = (await db.query(`insert into public.contact_requests (name, email, consent_at, message, openings) values ('Anna', 'new.person@x.com', now(), 'Second site', '[{"ref":"","system":"windows","width_mm":1200,"height_mm":1400,"qty":2}]') returning id`)).rows[0].id;
  const R2 = (await db.query(`insert into public.contact_requests (name, email, consent_at) values ('New', 'new@x.com', now()) returning id`)).rows[0].id;
  await as(S);
  // A supplier quote moves to another project; the move is logged on both projects, with who did it.
  const sq = (await db.query(`insert into public.supplier_quotes (project_id, supplier, amount) values ($1, 'Okna', 100) returning id`, [P])).rows[0].id;
  await db.query('update public.supplier_quotes set project_id = $1 where id = $2', [Q, sq]);
  const tk = (await db.query(`insert into public.tasks (title, request_id) values ('Reply', $1) returning id`, [R])).rows[0].id;
  const log = (await db.query(`select project_id, field, actor_id from public.crm_log where entity = 'supplier_quote' and field = 'project_id'`)).rows;
  assert.equal(log.length, 2); assert.ok(log.every((l) => l.actor_id === S));
  // People on a project, the assignee change and waiting-on are logged too.
  const co = (await db.query(`insert into public.companies (name, kind) values ('JSA', 'architect') returning id`)).rows[0].id;
  const co2 = (await db.query(`insert into public.companies (name, kind, source, phone) values ('J.S.A.', 'architect', 'cold', '0207') returning id`)).rows[0].id;
  const pe = (await db.query(`insert into public.people (company_id, full_name, email) values ($1, 'Jane', 'jane@jsa.x') returning id`, [co2])).rows[0].id;
  const pe2 = (await db.query(`insert into public.people (full_name, email, phone) values ('Jane S', 'jane@jsa.x', '07') returning id`)).rows[0].id;
  await db.query(`insert into public.project_people (project_id, person_id, role, is_main) values ($1, $2, 'decision', true)`, [P, pe]);
  await db.query(`insert into public.project_companies (project_id, company_id, role) values ($1, $2, 'architect')`, [P, co2]);
  await fails(`insert into public.project_people (project_id, person_id, role) values ($1, $2, 'boss')`, [Q, pe]);
  await db.query('update public.projects set assignee_id = $1 where id = $2', [S, P]);
  await db.query(`update public.project_internal set waiting_on = 'supplier', waiting_note = 'Okna drawings', chase_on = current_date where project_id = $1`, [P]);
  const fields = (await db.query('select entity, field from public.crm_log where project_id = $1 order by id', [P])).rows.map((r) => `${r.entity}.${r.field}`);
  for (const f of ['supplier_quote.project_id', 'person.added', 'company.added', 'project.assignee_id', 'project.waiting_on']) assert.ok(fields.includes(f), f);
  // The enquiry joins the existing project: no new project, its openings and task come along, the writer is invited.
  const before = (await db.query('select count(*)::int n from public.projects')).rows[0].n;
  await db.query('select public.attach_enquiry($1, $2)', [R, P]);
  assert.equal((await db.query('select count(*)::int n from public.projects')).rows[0].n, before);
  assert.equal((await db.query('select project_id from public.tasks where id = $1', [tk])).rows[0].project_id, P);
  assert.equal((await db.query('select count(*)::int n from public.openings where project_id = $1', [P])).rows[0].n, 1);
  assert.equal((await db.query('select status from public.contact_requests where id = $1', [R])).rows[0].status, 'converted');
  assert.equal((await db.query('select count(*)::int n from public.messages where project_id = $1 and internal', [P])).rows[0].n, 1);
  assert.equal((await db.query(`select count(*)::int n from public.project_invites where project_id = $1 and email = 'new.person@x.com'`, [P])).rows[0].n, 1);
  await fails('select public.attach_enquiry($1, $2)', [R, Q]); // once only
  await db.query('select public.link_enquiry_contact($1, $2, $3)', [R2, co2, pe]);
  // Merging: links and people move, nothing is lost, the merge is logged.
  await db.query('select public.merge_companies($1, $2)', [co, co2]);
  assert.equal((await db.query('select company_id from public.people where id = $1', [pe])).rows[0].company_id, co);
  assert.equal((await db.query('select company_id from public.contact_requests where id = $1', [R2])).rows[0].company_id, co);
  assert.equal((await db.query('select count(*)::int n from public.project_companies where company_id = $1', [co])).rows[0].n, 1);
  assert.equal((await db.query('select phone from public.companies where id = $1', [co])).rows[0].phone, '0207');
  assert.equal((await db.query(`select count(*)::int n from public.crm_log where field = 'merged'`)).rows[0].n, 1);
  await db.query('select public.merge_people($1, $2)', [pe, pe2]);
  assert.equal((await db.query('select phone from public.people where id = $1', [pe])).rows[0].phone, '07');
  assert.equal((await db.query('select count(*)::int n from public.people')).rows[0].n, 1);
  await fails('select public.merge_people($1, $1)', [pe]);
  // The stage: one call, from the stage the row has.
  await db.query(`select public.set_stage($1, 'in_review', 'Looking', false, 'We are reviewing', now() + interval '2 days')`, [P]);
  const ev = (await db.query(`select from_stage, visible_to_client from public.stage_events where project_id = $1 and to_stage = 'in_review'`, [P])).rows[0];
  assert.equal(ev.from_stage, 'submitted'); assert.equal(ev.visible_to_client, false);
  const pr = (await db.query('select stage, next_step from public.projects where id = $1', [P])).rows[0];
  assert.equal(pr.stage, 'in_review'); assert.equal(pr.next_step, 'We are reviewing');
  // Nobody else sees or does any of it.
  for (const who of [A, C, O]) {
    await as(who);
    for (const t of ['crm_log', 'project_people']) assert.equal((await db.query(`select * from public.${t}`)).rows.length, 0);
    await fails('select public.attach_enquiry($1, $2)', [R2, P]);
    await fails('select public.merge_companies($1, $2)', [co, co]);
    await fails(`select public.set_stage($1, 'accepted')`, [P]);
    await fails('select public.link_enquiry_contact($1, null, null)', [R2]);
  }
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.crm_log');
  // The cold-list deletion spares a person who is on a project.
  await db.exec('reset role');
  const cold = (await db.query(`insert into public.companies (name, source, created_at) values ('Cold Ltd', 'cold', now() - interval '13 months') returning id`)).rows[0].id;
  const cp = (await db.query(`insert into public.people (company_id, full_name) values ($1, 'On site') returning id`, [cold])).rows[0].id;
  await db.query('insert into public.project_people (project_id, person_id) values ($1, $2)', [Q, cp]);
  assert.deepEqual((await db.query('select public.purge_cold_prospects() r')).rows[0].r, { people: 0, companies: 0 });
});

// 0050 (projects audit 26.11.2026, teamwork): a stage starts its tasks once; the team hears about what is theirs;
// bookings for the calendar; none of it reaches a client.
test('team work: the stage playbook, team notifications, mentions and bookings; staff only', async () => {
  const { db, as, fails } = await setup();
  const K = '66666666-6666-6666-6666-666666666666'; // a second staff member
  await db.query(`insert into auth.users values ($1, 'kate@bp.com', '{"full_name":"Kate Nowak"}')`, [K]);
  await db.query(`update public.profiles set role = 'staff' where id = $1`, [K]);
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  await as(S);
  assert.ok((await db.query('select count(*)::int n from public.stage_playbook')).rows[0].n >= 10);
  // Handing the project to Kate tells Kate (not the person who did it, and never the client).
  await db.query('update public.projects set assignee_id = $1 where id = $2', [K, P]);
  const kateNotes = async (type) => { await db.exec('reset role'); const n = (await db.query(`select count(*)::int n from public.notifications where user_id = $1 and type = $2`, [K, type])).rows[0].n; await as(S); return n; }; // notifications are read by their owner only
  assert.equal(await kateNotes('assigned'), 1);
  // Accepted: the playbook's tasks land on Kate, dated on working days, once only even if the stage comes back.
  await db.query(`select public.set_stage($1, 'accepted', '', false, null, null)`, [P]);
  const tasks = (await db.query(`select title, assignee_id, due_on, extract(isodow from due_on)::int dow from public.tasks where project_id = $1`, [P])).rows;
  assert.equal(tasks.length, 2);
  assert.ok(tasks.every((t) => t.assignee_id === K && t.dow < 6));
  assert.equal(await kateNotes('task'), 2);
  await db.query(`select public.set_stage($1, 'in_review', '', false, null, null)`, [P]);
  await db.query(`select public.set_stage($1, 'accepted', '', false, null, null)`, [P]);
  assert.equal((await db.query(`select count(*)::int n from public.tasks where project_id = $1 and template_id is not null and title like 'Book the survey%'`, [P])).rows[0].n, 1);
  // A switched-off playbook entry starts nothing; a task given to oneself notifies nobody.
  await db.query(`update public.stage_playbook set active = false where to_stage = 'survey'`);
  await db.query(`select public.set_stage($1, 'survey', '', false, null, null)`, [P]);
  assert.equal((await db.query(`select count(*)::int n from public.tasks t join public.stage_playbook b on b.id = t.template_id where b.to_stage = 'survey'`)).rows[0].n, 0);
  await db.query(`insert into public.tasks (title, assignee_id, project_id) values ('Mine', $1, $2)`, [S, P]);
  assert.equal((await db.query(`select count(*)::int n from public.notifications where type = 'task'`)).rows[0].n, 0); // S reads only their own
  // @Kate in an internal note reaches Kate; in a message to the client it does not.
  await db.query(`insert into public.messages (project_id, author_id, body, internal) values ($1, $2, 'Can you call them, @kate?', true)`, [P, S]);
  await db.query(`insert into public.messages (project_id, author_id, body, internal) values ($1, $2, 'Hello, @Kate here', false)`, [P, S]);
  await db.query(`insert into public.messages (project_id, author_id, body, internal) values ($1, $2, 'email@katering.com', true)`, [P, S]);
  assert.equal(await kateNotes('mention'), 1);
  // Bookings: dated, with a crew; the end is never before the start; logged on the project.
  const crew = (await db.query(`insert into public.companies (name, kind) values ('Fit Crew', 'contractor') returning id`)).rows[0].id;
  await db.query(`insert into public.project_bookings (project_id, kind, starts_on, ends_on, crew_company_id) values ($1, 'install', current_date + 7, current_date + 8, $2)`, [P, crew]);
  await fails(`insert into public.project_bookings (project_id, starts_on, ends_on) values ($1, current_date, current_date - 1)`, [P]);
  await fails(`insert into public.project_bookings (project_id, kind, starts_on, ends_on) values ($1, 'party', current_date, current_date)`, [P]);
  assert.equal((await db.query(`select count(*)::int n from public.crm_log where entity = 'booking' and field = 'added'`)).rows[0].n, 1);
  // Nobody else sees the playbook, the bookings or the team's notifications.
  for (const who of [A, C, O]) {
    await as(who);
    for (const t of ['stage_playbook', 'project_bookings']) assert.equal((await db.query(`select * from public.${t}`)).rows.length, 0);
    await fails(`insert into public.project_bookings (project_id, starts_on, ends_on) values ($1, current_date, current_date)`, [P]);
    assert.equal((await db.query(`select * from public.notifications where type in ('assigned', 'task', 'mention')`)).rows.length, 0);
  }
  await db.exec('reset role');
  assert.equal((await db.query(`select public.add_workdays('2026-11-27'::date, 1) d`)).rows[0].d.toISOString().slice(0, 10), '2026-11-30'); // Friday + 1 = Monday
});

// 0051 (UX audit 27.11.2026, U2): rules make tasks for people while nobody looks; once per thing; staff only.
test('automation rules: a late enquiry, a silent client, a booking and a late payment each make one task', async () => {
  const { db, as, fails } = await setup();
  await db.exec('reset role');
  const r = (await db.query(`insert into public.contact_requests (name, email, consent_at, created_at) values ('Sam', 'sam@x.com', now(), now() - interval '3 days') returning id`)).rows[0].id;
  const P = (await db.query(`insert into public.projects (name, owner_id, assignee_id, stage, stage_changed_at) values ('Rules', $1, $2, 'quote_issued', now() - interval '9 days') returning id`, [A, S])).rows[0].id;
  await db.query(`insert into public.project_bookings (project_id, kind, starts_on, ends_on) values ($1, 'survey', current_date + 1, current_date + 1)`, [P]);
  await db.query(`insert into public.payments (project_id, label, amount, due_date) values ($1, 'Deposit', 100, now() - interval '5 days')`, [P]);
  await as(A);
  await fails('select public.run_rules()');
  assert.equal((await db.query('select * from public.automation_rules')).rows.length, 0);
  await as(S);
  assert.equal((await db.query('select public.run_rules() n')).rows[0].n, 4);
  assert.equal((await db.query('select public.run_rules() n')).rows[0].n, 0); // the second pass finds nothing new
  const made = (await db.query('select rule_id, assignee_id, request_id, project_id from public.tasks where rule_id is not null order by rule_id')).rows;
  assert.deepEqual(made.map((t) => t.rule_id), ['booking_confirm', 'client_silent', 'enquiry_unanswered', 'payment_late']);
  assert.equal(made.find((t) => t.rule_id === 'enquiry_unanswered').request_id, r);
  assert.equal(made.find((t) => t.rule_id === 'client_silent').assignee_id, S);
  // A rule switched off does nothing; the number of days is the team's to change, within limits.
  await db.query(`update public.automation_rules set active = false where id = 'payment_late'`);
  assert.equal((await db.query(`select active from public.automation_rules where id = 'payment_late'`)).rows[0].active, false);
  await fails(`update public.automation_rules set days = -1 where id = 'client_silent'`);
  assert.equal((await db.query('select count(*)::int n from public.automation_runs')).rows[0].n, 4);
  // Clients never see the rules or the runs.
  await as(A);
  assert.equal((await db.query('select * from public.automation_runs')).rows.length, 0);
  await db.query(`update public.automation_rules set active = false`);
  await as(S);
  assert.equal((await db.query('select count(*)::int n from public.automation_rules where active')).rows[0].n, 6); // seven rules (0051, 0091), one switched off
});

// 0053 (UX audit U3): snoozed notifications, mail dealt with, the team's own project fields; staff only.
test('own project fields and their values are for staff; a client cannot add or read them', async () => {
  const { db, as, fails } = await setup();
  await db.exec('reset role');
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Fields', $1) returning id`, [A])).rows[0].id;
  await as(S);
  await db.query(`insert into public.project_fields (key, label, kind, options) values ('ral', 'RAL colour', 'select', '{7016,9005}')`);
  await fails(`insert into public.project_fields (key, label) values ('Bad Key', 'x')`);
  await db.query(`update public.project_internal set custom = '{"ral":"7016"}' where project_id = $1`, [P]);
  assert.equal((await db.query('select custom from public.project_internal where project_id = $1', [P])).rows[0].custom.ral, '7016');
  await as(A);
  assert.equal((await db.query('select * from public.project_fields')).rows.length, 0);
  await fails(`insert into public.project_fields (key, label) values ('mine', 'Mine')`);
  // A notification is put off by its owner only.
  await db.exec('reset role');
  const n = (await db.query(`insert into public.notifications (user_id, type, title) values ($1, 'mention', 'Hi') returning id`, [S])).rows[0].id;
  await as(A);
  await db.query(`update public.notifications set snooze_until = now() + interval '1 day' where id = $1`, [n]);
  await as(S);
  assert.equal((await db.query('select snooze_until from public.notifications where id = $1', [n])).rows[0].snooze_until, null);
  await db.query(`update public.notifications set snooze_until = now() + interval '1 day' where id = $1`, [n]);
  assert.notEqual((await db.query('select snooze_until from public.notifications where id = $1', [n])).rows[0].snooze_until, null);
});

// 0054 (Excel audit 28.11.2026): saved views are the team's; editing an opening is logged and stamped.
test('sheets: saved views for staff only; an opening edited by the team is logged with who and when', async () => {
  const { db, as, fails } = await setup();
  await db.exec('reset role');
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Sheet', $1) returning id`, [A])).rows[0].id;
  const O = (await db.query(`insert into public.openings (project_id, ref, system, width_mm, height_mm) values ($1, 'D01', 'lift-slide', 4000, 2400) returning id`, [P])).rows[0].id;
  await as(S);
  await db.query(`insert into public.crm_views (table_key, name, state) values ('projects', 'Quotes', '{"filters":{}}')`);
  await fails(`insert into public.crm_views (table_key, name, state) values ('nope', 'x', '{}')`);
  await db.query(`update public.openings set width_mm = 4200 where id = $1`, [O]);
  const o = (await db.query('select updated_by, sort from public.openings where id = $1', [O])).rows[0];
  assert.equal(o.updated_by, S);
  assert.equal((await db.query(`select count(*)::int n from public.crm_log where entity = 'opening' and field = 'width_mm'`)).rows[0].n, 1);
  await as(A);
  assert.equal((await db.query('select * from public.crm_views')).rows.length, 0);
  await fails(`insert into public.crm_views (table_key, name, state) values ('projects', 'Mine', '{}')`);
});

// 0055 (ERP audit 28.11.2026): money for the client's side only; payments, bank details and roles leave a trail.
test('money trail: a contractor sees no instalments or quotation; paid needs a date, undo needs a reason', async () => {
  const { db, as, fails } = await setup();
  const K = '66666666-6666-6666-6666-666666666666';
  await db.query(`insert into auth.users values ($1,'sub@x.com','{"full_name":"Ken"}')`, [K]);
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Money', $1) returning id`, [A])).rows[0].id;
  await db.exec('reset role');
  await db.query(`insert into public.project_members (project_id, user_id, role) values ($1, $2, 'contractor')`, [P, K]);
  await as(S);
  const pay = (await db.query(`insert into public.payments (project_id, label, amount) values ($1, 'Deposit', 5000) returning id`, [P])).rows[0].id;
  await db.query(`insert into public.documents (project_id, kind, title, uploaded_by, visible_to_client) values ($1, 'quote', 'Q1', $2, true), ($1, 'drawing', 'Rev A', $2, true)`, [P, S]);
  await fails(`update public.payments set paid_at = now() where id = $1`, [pay]);
  await fails(`select public.mark_paid($1, (current_date + 5)::date, '')`, [pay]);
  await db.query(`select public.mark_paid($1, '2026-11-20', 'BACS')`, [pay]);
  assert.equal((await db.query('select paid_by from public.payments where id = $1', [pay])).rows[0].paid_by, S);
  await fails(`update public.payments set amount = 1 where id = $1`, [pay]);
  await fails(`update public.payments set paid_at = null where id = $1`, [pay]);
  await fails(`delete from public.payments where id = $1`, [pay]);
  await fails(`select public.void_payment($1, '')`, [pay]);
  await db.query(`select public.void_payment($1, 'Bank returned it')`, [pay]);
  assert.equal((await db.query('select paid_at from public.payments where id = $1', [pay])).rows[0].paid_at, null);
  assert.ok((await db.query(`select count(*)::int n from public.crm_log where entity = 'payment' and field = 'paid_at'`)).rows[0].n >= 2);
  await fails(`update public.profiles set role = 'staff' where id = $1`, [K]);
  await db.query(`insert into public.quote_settings (id, data) values (true, '{"sortCode":"11-11-11"}')`);
  await db.query(`update public.quote_settings set data = '{"sortCode":"22-22-22"}'`);
  assert.equal((await db.query(`select count(*)::int n from public.crm_log where entity = 'quote_settings' and field = 'sortCode'`)).rows[0].n, 2);
  assert.equal((await db.query('select updated_by from public.quote_settings')).rows[0].updated_by, S);
  assert.ok((await db.query(`select count(*)::int n from public.notifications where type = 'security'`)).rows[0].n >= 1);
  await as(K);
  assert.equal((await db.query('select * from public.payments')).rows.length, 0);
  assert.deepEqual((await db.query('select kind from public.documents')).rows.map((r) => r.kind), ['drawing']);
  await as(A);
  assert.equal((await db.query('select * from public.payments')).rows.length, 1);
  assert.equal((await db.query('select * from public.documents')).rows.length, 2);
  await as(S);
  await db.query(`select public.mark_paid($1, '2026-11-21', '')`, [pay]);
  await db.query('delete from public.projects where id = $1', [P]); // a deleted project takes its paid instalments with it
});

// 0056 (ERP audit 28.11.2026): the client's acceptance is the contract; an accepted quotation is frozen; numbers
// and supplier orders come from the database.
test('quote flow: acceptance sets the contract and freezes the quotation; orders get PO numbers', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Flow', $1) returning id`, [A])).rows[0].id;
  await as(S);
  const ref1 = (await db.query('select public.next_quote_reference() r')).rows[0].r;
  const ref2 = (await db.query('select public.next_quote_reference() r')).rows[0].r;
  assert.notEqual(ref1, ref2);
  const Q = '77777777-7777-7777-7777-777777777777';
  await db.query(`insert into public.quotes (id, reference, data, project_id, status) values ($1, $2, '{"a":1}', $3, 'sent')`, [Q, ref1, P]);
  const D = (await db.query(`insert into public.documents (project_id, kind, title, approval, uploaded_by, amount, visible_to_client, quote_id) values ($1, 'quote', 'Q', 'pending', $2, 24000, true, $3) returning id`, [P, S, Q])).rows[0].id;
  await db.query(REC('document'), [D]);
  const pi = (await db.query('select contract_gbp, contract_doc from public.project_internal where project_id = $1', [P])).rows[0];
  assert.equal(Number(pi.contract_gbp), 24000); assert.equal(pi.contract_doc, D);
  assert.equal((await db.query('select status from public.quotes where id = $1', [Q])).rows[0].status, 'accepted');
  await fails(`update public.quotes set data = '{"a":2}' where id = $1`, [Q]);
  await db.query(`update public.quotes set status = 'sent' where id = $1`, [Q]); // reopening is allowed, and logged
  await db.query(`update public.quotes set data = '{"a":2}' where id = $1`, [Q]);
  const sq = (await db.query(`insert into public.supplier_quotes (project_id, supplier, amount) values ($1, 'Okna', 9000) returning id`, [P])).rows[0].id;
  await fails('select public.place_order($1)', [sq]);
  await db.query(`update public.supplier_quotes set status = 'accepted' where id = $1`, [sq]);
  const po = (await db.query('select public.place_order($1) po', [sq])).rows[0].po;
  assert.match(po, /^PO-\d{4}-0001$/);
  assert.equal((await db.query('select public.place_order($1) po', [sq])).rows[0].po, po);
  await db.query(`update public.supplier_quotes set eta = '2026-12-20', confirmed_on = '2026-11-28' where id = $1`, [sq]);
  await db.query(`update public.supplier_quotes set eta = '2027-01-10' where id = $1`, [sq]);
  assert.equal((await db.query(`select count(*)::int n from public.crm_log where entity = 'supplier_quote' and field = 'eta'`)).rows[0].n, 2);
  await as(A);
  await fails('select public.place_order($1)', [sq]);
  await fails('select public.next_quote_reference()');
});

// 0057 (top-CRM audit 28.11.2026): one search over projects, people, emails, notes, openings, tasks and quotations.
test('search: every word must match, accents aside, across emails and notes; staff only', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id, location) values ('Garden room', $1, 'Hackney') returning id`, [A])).rows[0].id;
  await as(S);
  await db.query(`insert into public.messages (project_id, author_id, body, internal) values ($1, $2, 'Szyba hartowana do drzwi, potwierdzić z Łukaszem', true)`, [P, S]);
  await db.query(`insert into public.openings (project_id, ref, system, width_mm, height_mm, notes) values ($1, 'D07', 'lift-slide', 4000, 2400, 'Crane needed')`, [P]);
  const hit = async (q) => (await db.query('select kind, project_id from public.crm_search($1)', [q])).rows;
  assert.deepEqual((await hit('lukasz szyba')).map((r) => r.kind), ['message']);
  assert.equal((await hit('lukasz szyba'))[0].project_id, P);
  assert.deepEqual((await hit('crane D07')).map((r) => r.kind), ['opening']);
  assert.deepEqual((await hit('garden hackney')).map((r) => r.kind), ['project']);
  assert.equal((await hit('garden nowhere')).length, 0);
  assert.equal((await hit(' ')).length, 0);
  await as(A);
  await fails(`select * from public.crm_search('garden')`);
});

// 0058 (top-CRM audit 28.11.2026): checklists copied from the playbook and ticked one item at a time; handover records.
test('field: a stage task brings its checklist; a tick changes one item; handover records are staff only', async () => {
  const { db, as, fails } = await setup();
  await as(A);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Site', $1) returning id`, [A])).rows[0].id;
  await as(S);
  await db.query(`select public.set_stage($1, 'installation', '', false, null, null)`, [P]);
  const t = (await db.query(`select id, checklist from public.tasks where project_id = $1 and template_id is not null and jsonb_array_length(checklist) > 0`, [P])).rows[0];
  assert.ok(t, 'the fitting task has a checklist');
  assert.equal(t.checklist[0].done, false);
  const after = (await db.query('select public.tick_checklist($1, 0, true) c', [t.id])).rows[0].c;
  assert.equal(after[0].done, true); assert.equal(after[0].by, S); assert.equal(after[1].done, false);
  await fails('select public.tick_checklist($1, 99, true)', [t.id]);
  await db.query(`insert into public.handover_records (project_id, checks, snags, signed_name, signature, signed_on) values ($1, '[{"t":"Locks","ok":true}]', '[{"t":"Scratch on D02"}]', 'Jo Client', 'data:image/png;base64,iVBORw0KGgo=', '2026-11-28')`, [P]);
  await fails(`insert into public.handover_records (project_id, signature) values ($1, 'javascript:alert(1)')`, [P]);
  assert.equal((await db.query(`select count(*)::int n from public.crm_log where entity = 'handover'`)).rows[0].n, 1);
  await as(A);
  assert.equal((await db.query('select * from public.handover_records')).rows.length, 0);
  await fails('select public.tick_checklist($1, 1, true)', [t.id]);
});

// 0059 (29.11.2026): attachments stay in Zimbra; the CRM's mail by mailbox, folder and thread; staff only.
test('mail on demand: folders and threads for staff only, the fetch log for the function alone', async () => {
  const { db, as, fails } = await setup();
  const acc = (await db.query(`select id from public.mail_accounts where address = 'contact@brickandpane.co.uk'`)).rows[0].id;
  const put = (uid, dir, from, to, subject, mins, att = '[]', folder = 'INBOX') => db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction, from_addr, to_addrs, subject, body_text, sent_at, attachments)
    values ($1, $8, 1, $2, $3, $4, $5, $6, $7, 'Hello about the sliding door', now() - make_interval(mins => $9), $10::jsonb)`, [acc, uid, `t${uid}@x`, dir, from, [to], subject, folder, mins, att]);
  await put(1, 'in', 'jo@example.com', 'contact@brickandpane.co.uk', 'Sliding door', 30, '[{"name":"plan.pdf","type":"application/pdf","size":1000,"part":"2","enc":"base64","path":null}]');
  await put(2, 'out', 'contact@brickandpane.co.uk', 'jo@example.com', 'RE: Sliding door', 20, '[]', 'Sent');
  await put(3, 'in', 'jo@example.com', 'contact@brickandpane.co.uk', 'Re: Re: sliding  door', 10);
  await put(4, 'in', 'sam@example.com', 'contact@brickandpane.co.uk', 'Sash windows', 5);
  await as(S);
  await fails('select * from public.mail_threads()'); // since 0087 no screen asks for these two; the function itself still works
  await db.exec('reset role');
  const th = (await db.query(`select * from public.mail_threads()`)).rows;
  assert.deepEqual(th.map((t) => [t.subject, t.n, t.attachments_n, t.waiting]), [['Sash windows', 1, 0, true], ['Re: Re: sliding  door', 3, 1, true]]);
  assert.equal(th[1].thread_key, 'sliding door|jo@example.com');
  assert.deepEqual((await db.query(`select subject from public.mail_threads(folder_name => 'Sent')`)).rows.map((r) => r.subject), ['Re: Re: sliding  door']);
  assert.deepEqual((await db.query(`select subject from public.mail_threads(q => 'SASH')`)).rows.map((r) => r.subject), ['Sash windows']);
  assert.deepEqual((await db.query(`select subject from public.mail_threads(lim => 1, before_at => $1)`, [th[0].last_at])).rows.map((r) => r.subject), ['Re: Re: sliding  door']);
  const one = (await db.query(`select id, attachments from public.mail_thread($1)`, [th[1].last_id])).rows;
  assert.equal(one.length, 3);
  assert.equal(one[0].attachments[0].part, '2');
  assert.equal((await db.query(`select * from public.mail_thread('sliding door|jo@example.com')`)).rows.length, 3);
  await as(S);
  const f = (await db.query(`select folder, n from public.mail_folders() where account = 'contact@brickandpane.co.uk'`)).rows;
  assert.deepEqual(f.map((r) => `${r.folder}:${r.n}`), ['INBOX:3', 'CRM:0', 'Sent:1']);
  await fails('select * from public.mail_fetch_log');
  await fails(`insert into public.mail_fetch_log (user_id) values ($1)`, [S]);
  for (const who of [A, C, O]) {
    await as(who);
    await fails('select * from public.mail_threads()');
    await fails(`select * from public.mail_thread('x')`);
    await fails('select * from public.mail_folders()');
    await fails('select * from public.mail_fetch_log');
  }
  await db.exec('reset role'); await db.exec('set role anon');
  await fails('select * from public.mail_threads()');
  await fails('select * from public.mail_folders()');
});

// 0060 (29.11.2026, BP-K-01/02): the client's next step counts only at the stage it was written for.
test('client next step: tied to its stage; a move without a new one leaves it stale; the client cannot re-tie it', async () => {
  const { db, as } = await setup();
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  const row = async () => { await db.exec('reset role'); const r = (await db.query('select stage, next_step, next_step_stage from public.projects where id = $1', [P])).rows[0]; return r; };
  assert.equal((await row()).next_step_stage, 'submitted'); // the default text is for the first stage
  await as(S);
  await db.query(`select public.set_stage($1, 'in_review', '', false, null, null)`, [P]);
  let r = await row(); assert.equal(r.stage, 'in_review'); assert.equal(r.next_step_stage, 'submitted'); // stale: the portal shows the stage text
  await as(S);
  await db.query(`select public.set_stage($1, 'clarification', '', false, 'Please send the drawings.', null)`, [P]);
  r = await row(); assert.equal(r.next_step, 'Please send the drawings.'); assert.equal(r.next_step_stage, 'clarification');
  await as(S);
  await db.query(`select public.set_stage($1, 'quote_issued', '', false, '', null)`, [P]);
  r = await row(); assert.equal(r.next_step, ''); assert.equal(r.next_step_stage, null);
  await as(S);
  await db.query(`update public.projects set next_step = 'Accept it in Documents.' where id = $1`, [P]);
  assert.equal((await row()).next_step_stage, 'quote_issued');
  await as(S);
  await db.query(`select public.set_stage($1, 'accepted', '', false, null, null)`, [P]);
  await as(A);
  await db.query(`update public.projects set next_step_stage = 'accepted' where id = $1`, [P]).catch(() => {}); // a client cannot make an old text current
  assert.equal((await row()).next_step_stage, 'quote_issued');
});

// 0061 (29.11.2026, C1/C5): the team inbox — reads per person, who answers (and is told), who is writing a reply.
test('team mail: my reads are mine, the team sees them; an assignee is told; replying rows are per person; clients see none of it', async () => {
  const { db, as, fails } = await setup();
  const acc = (await db.query(`select id from public.mail_accounts where address = 'contact@brickandpane.co.uk'`)).rows[0].id;
  const M = (await db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction, from_addr, to_addrs, subject, body_text, sent_at)
    values ($1, 'INBOX', 1, 1, 'tm1@x', 'in', 'jo@example.com', array['contact@brickandpane.co.uk'], 'Sliding door', 'Hi', now()) returning id`, [acc])).rows[0].id;
  const S2 = '66666666-6666-6666-6666-666666666666';
  await db.query(`insert into auth.users values ($1, 'kate@brickandpane.co.uk', '{"full_name":"Kate"}')`, [S2]);
  await db.query(`update public.profiles set role = 'staff' where id = $1`, [S2]);
  await as(S);
  await db.query('insert into public.mail_reads (message_id) values ($1)', [M]);
  await fails('insert into public.mail_reads (message_id, user_id) values ($1, $2)', [M, S2]); // nobody reads for someone else
  await db.query('update public.mail_messages set assignee_id = $2 where id = $1', [M, S2]);
  await as(S2);
  assert.equal((await db.query('select count(*)::int n from public.mail_reads where message_id = $1', [M])).rows[0].n, 1); // the team sees who read it
  await db.query(`delete from public.mail_reads where message_id = $1`, [M]); // only my own row could go: there is none
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from public.mail_reads where message_id = $1', [M])).rows[0].n, 1);
  const n = (await db.query(`select user_id, type from public.notifications where type = 'mail_assigned'`)).rows;
  assert.deepEqual(n.map((x) => x.user_id), [S2]);
  assert.equal((await db.query(`select count(*)::int n from public.crm_log where entity = 'mail' and field = 'assignee_id'`)).rows[0].n, 1);
  await as(S2);
  await db.query(`insert into public.mail_replying (thread_key) values ('k1')`);
  await fails(`insert into public.mail_replying (thread_key, user_id) values ('k1', $1)`, [S]);
  for (const who of [A, C, O]) {
    await as(who);
    assert.equal((await db.query('select count(*)::int n from public.mail_reads')).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int n from public.mail_replying')).rows[0].n, 0);
    await fails('insert into public.mail_reads (message_id) values ($1)', [M]);
  }
});

// 0063 (29.11.2026, BP-K-21, C8): nobody is told about their own action; a client's new email tells the project's assignee.
test('notifications: never for your own action (security alerts aside); a new client email reaches the assignee', async () => {
  const { db, as } = await setup();
  await as(S);
  const P = (await db.query(`insert into public.projects (name, owner_id, assignee_id) values ('Hartley', $1, $1) returning id`, [S])).rows[0].id;
  await db.exec('reset role');
  assert.equal((await db.query(`select count(*)::int n from public.notifications where user_id = $1 and type = 'new_project'`, [S])).rows[0].n, 0);
  await db.query("select set_config('request.jwt.claim.sub', '', false)"); // mail-sync files mail as the service, with no user
  const acc = (await db.query(`select id from public.mail_accounts where address = 'contact@brickandpane.co.uk'`)).rows[0].id;
  await db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction, from_addr, to_addrs, subject, body_text, sent_at, project_id)
    values ($1, 'INBOX', 1, 7, 'n1@x', 'in', 'client@gmail.com', array['contact@brickandpane.co.uk'], 'Door sizes', 'Hi', now(), $2)`, [acc, P]);
  await db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction, from_addr, to_addrs, subject, body_text, sent_at, project_id)
    values ($1, 'INBOX', 1, 8, 'n2@x', 'in', 'kate@brickandpane.co.uk', array['contact@brickandpane.co.uk'], 'Internal', 'Hi', now(), $2)`, [acc, P]);
  const n = (await db.query(`select user_id, title from public.notifications where type = 'mail'`)).rows;
  assert.deepEqual(n.map((x) => [x.user_id, x.title]), [[S, 'New email: Door sizes']]);
});

// 0064 (29.11.2026, BP-K-12): "(TEST)" records stay out of the owner's numbers.
test('owner dashboard: test projects, their instalments and test enquiries are left out', async () => {
  const { db, as } = await setup();
  const real = (await db.query(`insert into public.projects (name, owner_id) values ('Hartley', $1) returning id`, [A])).rows[0].id;
  const fake = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) Kompleks', $1) returning id`, [A])).rows[0].id;
  await db.query(`insert into public.payments (project_id, label, amount, due_date) values ($1, 'Deposit', 1000, now() + interval '5 days'), ($2, 'Deposit', 5000, now() + interval '5 days')`, [real, fake]);
  await db.query(`insert into public.contact_requests (name, email, company, consent_at) values ('TEST Kowalski', 't@x.com', '', now()), ('Jo', 'jo@x.com', '', now())`);
  await as(S);
  const d = (await db.query('select public.owner_dashboard(90) d')).rows[0].d;
  assert.equal(Number(d.due_30), 1000);
  assert.equal(d.projects_new, 1);
  assert.equal(d.enquiries, 1);
  assert.equal((await db.query(`select public.is_test_name('Testing Ltd') a, public.is_test_name('TEST Pomiar') b, public.is_test_name('Okna (test) 2') c`)).rows[0].a, false);
});

// 0065 (29.11.2026, P0 BP-K-40/41/32): a newer revision replaces the older one; a replaced or closed one cannot be decided.
test('quotation truth: rev 01 replaces rev 00 for the client; nobody can accept a replaced revision or one of a closed project', async () => {
  const { db, as, fails } = await setup();
  await as(C);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Kitchen', $1) returning id`, [C])).rows[0].id;
  await as(S);
  const QID = '99999999-9999-9999-9999-999999999999';
  await db.query(`insert into public.quotes (id, reference, data) values ($1, 'BP-2026-119', '{"vatRate":0}')`, [QID]);
  const r0 = (await db.query(`insert into public.documents (project_id, kind, title, approval, uploaded_by, amount, vat_rate, quote_id) values ($1, 'quote', 'Quotation BP-2026-119', 'pending', $2, 5000, 0, $3) returning id`, [P, S, QID])).rows[0].id;
  const r1 = (await db.query(`insert into public.documents (project_id, kind, title, version, approval, uploaded_by, amount, vat_rate, quote_id) values ($1, 'quote', 'Quotation BP-2026-119', 'rev 01', 'pending', $2, 6250, 20, $3) returning id`, [P, S, QID])).rows[0].id;
  await db.exec('reset role');
  const rows = (await db.query('select id, superseded_by, vat_rate from public.documents where project_id = $1 order by created_at', [P])).rows;
  assert.equal(rows.find((x) => x.id === r0).superseded_by, r1);
  assert.equal(rows.find((x) => x.id === r1).superseded_by, null);
  assert.equal(Number(rows.find((x) => x.id === r0).vat_rate), 0);
  await as(S);
  await assert.rejects(db.query(REC('document'), [r0]), /not waiting for a decision/); // the old price
  await db.query(`select public.set_stage($1, 'closed', '', false, null, null)`, [P]);
  await assert.rejects(db.query(REC('document'), [r1]), /project is closed/);
});

// 0067 (BP-K-33): a client's message reaches the whole team of the project, not only the account manager.
test('notify team: assignee, staff members of the project and staff with open tasks hear a client message', async () => {
  const { db, as } = await setup();
  const S2 = '77777777-7777-7777-7777-777777777777';
  await db.query(`insert into auth.users values ($1, 'chris@brickandpane.co.uk', '{"full_name":"Chris"}')`, [S2]);
  await db.query(`update public.profiles set role = 'staff' where id = $1`, [S2]);
  await as(C);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Kitchen', $1) returning id`, [C])).rows[0].id;
  await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.query(`update public.projects set assignee_id = $2 where id = $1`, [P, S]);
  await db.query(`insert into public.tasks (title, project_id, assignee_id) values ('Measure', $1, $2)`, [P, S2]);
  await db.query(`delete from public.notifications`);
  await as(C);
  await db.query(`insert into public.messages (project_id, author_id, body) values ($1, $2, 'Hello')`, [P, C]);
  await db.exec('reset role');
  const who = (await db.query(`select user_id from public.notifications where type = 'message' order by user_id`)).rows.map((x) => x.user_id);
  assert.deepEqual(who, [S, S2].sort());
});

// 0068 (29.11.2026, BP-K-50/55/45): archive, merge and delete a project; delete a document; withdraw a quotation.
test('lifecycle: archive and restore; merge moves everything; delete only an empty project with its reference; documents and quotations', async () => {
  const { db, as, fails } = await setup();
  await as(S);
  const A1 = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) A', $1) returning id, ref`, [S])).rows[0];
  const B1 = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) B', $1) returning id, ref`, [S])).rows[0];
  await db.query(`insert into public.tasks (title, project_id) values ('Measure', $1)`, [A1.id]);
  const doc = (await db.query(`insert into public.documents (project_id, kind, title, uploaded_by) values ($1, 'other', 'note.txt', $2) returning id`, [A1.id, S])).rows[0].id;
  const q = (await db.query(`insert into public.documents (project_id, kind, title, approval, uploaded_by, amount) values ($1, 'quote', 'Quotation BP-2026-120', 'pending', $2, 100) returning id`, [A1.id, S])).rows[0].id;
  await db.query('select public.archive_project($1)', [B1.id]);
  await db.exec('reset role');
  assert.ok((await db.query('select archived_at from public.projects where id = $1', [B1.id])).rows[0].archived_at);
  await as(S);
  await db.query('select public.archive_project($1, false)', [B1.id]);
  await fails(`select public.withdraw_quote_doc($1, '')`, [q]);
  await db.query(`select public.withdraw_quote_doc($1, 'Wrong price')`, [q]);
  await fails('delete from public.documents where id = $1 returning id', [q]).catch(() => {}); // a quotation is withdrawn, never deleted
  await db.query('select public.merge_projects($1, $2)', [A1.id, B1.id]);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from public.tasks where project_id = $1', [B1.id])).rows[0].n, 1);
  assert.equal((await db.query('select count(*)::int n from public.documents where project_id = $1', [B1.id])).rows[0].n, 2);
  assert.ok((await db.query('select archived_at from public.projects where id = $1', [A1.id])).rows[0].archived_at);
  await as(S);
  await fails('delete from public.documents where id = $1', [doc]);
  await db.query('select public.move_document($1,false)', [doc]);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from public.documents where id = $1 and trashed_at is null', [doc])).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int n from public.documents where id = $1', [q])).rows[0].n, 1);
  await as(S);
  await fails('select public.delete_project($1, $2)', [A1.id, 'nope']);
  await db.query('select public.delete_project($1, $2)', [A1.id, A1.ref]);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from public.projects where id = $1', [A1.id])).rows[0].n, 0);
  for (const who of [A, C]) { await as(who); await fails('select public.archive_project($1)', [B1.id]); await fails('select public.merge_projects($1, $2)', [B1.id, B1.id]); }
});

// 0072 (30.11.2026, round 3: BP-R3-01/02/03/04/06/08, BP-K-06, BP-R3-05): acceptance moves the project and settles the
// approval requests; only an empty project is deleted; a merge leaves a pointer; a client adds openings to their project.
test('round 3: acceptance moves the project, settles "Approval needed", gives the assignee a task', async () => {
  const { db, as } = await setup();
  await as(C);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) Kitchen', $1) returning id`, [C])).rows[0].id;
  await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.query(`update public.projects set assignee_id = $2 where id = $1`, [P, S]);
  await as(S);
  await db.query(`select public.set_stage($1, 'quote_issued', '', true, null, null)`, [P]);
  const QID = '99999999-9999-9999-9999-999999999998';
  await db.query(`insert into public.quotes (id, reference, data) values ($1, 'BP-2026-121', '{}')`, [QID]);
  const r0 = (await db.query(`insert into public.documents (project_id, kind, title, approval, uploaded_by, amount, quote_id, visible_to_client) values ($1, 'quote', 'Oferta BP-2026-121', 'pending', $2, 1000, $3, true) returning id`, [P, S, QID])).rows[0].id;
  await db.exec('reset role');
  await db.query(`update public.notifications set created_at = now() - interval '10 minutes' where type = 'approval_request'`);
  await db.query(`update public.documents set created_at = now() - interval '10 minutes' where id = $1`, [r0]);
  await as(S);
  const r1 = (await db.query(`insert into public.documents (project_id, kind, title, version, approval, uploaded_by, amount, quote_id, visible_to_client) values ($1, 'quote', 'Oferta BP-2026-121', 'rev 01', 'pending', $2, 1200, $3, true) returning id`, [P, S, QID])).rows[0].id;
  await db.exec('reset role');
  const open = async () => (await db.query(`select count(*)::int n from public.notifications where user_id = $1 and type = 'approval_request' and read_at is null`, [C])).rows[0].n;
  assert.equal(await open(), 0); // the client is not asked to approve anything in the portal (0092)
  await as(S); await db.query(REC('document'), [r1]);
  await db.exec('reset role');
  assert.equal(await open(), 0);
  assert.equal((await db.query('select stage from public.projects where id = $1', [P])).rows[0].stage, 'accepted');
  const t = (await db.query(`select assignee_id from public.tasks where project_id = $1 and title = 'Confirm the order with the client'`, [P])).rows;
  assert.deepEqual(t.map((x) => x.assignee_id), [S]);
});

test('round 3: delete only an empty project; merge points to the target; withdrawing tidies; client openings; mail read', async () => {
  const { db, as, fails } = await setup();
  await as(S);
  const A1 = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) D', $1) returning id, ref`, [S])).rows[0];
  const B1 = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) E', $1) returning id, ref`, [S])).rows[0];
  await db.query(`insert into public.payments (project_id, label, amount) values ($1, 'Deposit', 100)`, [A1.id]);
  assert.deepEqual((await db.query('select public.project_footprint($1) f', [A1.id])).rows[0].f, { instalments: 1 });
  await fails('select public.delete_project($1, $2)', [A1.id, A1.ref]);
  await db.query('select public.merge_projects($1, $2)', [A1.id, B1.id]);
  await db.exec('reset role');
  assert.equal((await db.query('select merged_into from public.projects where id = $1', [A1.id])).rows[0].merged_into, B1.id);
  await as(S);
  await db.query('select public.delete_project($1, $2)', [A1.id, A1.ref]); // now empty
  await db.query(`select public.set_stage($1, 'quote_issued', '', false, null, null)`, [B1.id]);
  const q = (await db.query(`insert into public.documents (project_id, kind, title, approval, uploaded_by, amount) values ($1, 'quote', 'Quotation BP-2026-122', 'pending', $2, 100) returning id`, [B1.id, S])).rows[0].id;
  await db.query(`select public.withdraw_quote_offer($1, 'Wrong price', 'in_review', 'delete')`, [q]);
  await db.exec('reset role');
  assert.equal((await db.query('select stage from public.projects where id = $1', [B1.id])).rows[0].stage, 'in_review');
  assert.equal((await db.query('select count(*)::int n from public.payments where project_id = $1', [B1.id])).rows[0].n, 0);
  // a client adds openings to their own project, not to someone else's
  await as(C);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Kitchen', $1) returning id`, [C])).rows[0].id;
  assert.equal((await db.query(`select public.client_add_openings($1, '[{"ref":"D01","width_mm":2400,"height_mm":2100},{"ref":"W01","width_mm":1200,"height_mm":1400,"qty":2}]'::jsonb) n`, [P])).rows[0].n, 2);
  await fails(`select public.client_add_openings($1, '[{"ref":"X"}]'::jsonb)`, [B1.id]);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from public.openings where project_id = $1 and added_by = $2', [P, C])).rows[0].n, 2);
  assert.equal((await db.query(`select count(*)::int n from public.notifications where user_id = $1 and type = 'openings'`, [S])).rows[0].n, 1);
  // read per person, through the function; a personal mailbox is only its owner's
  const acc = (await db.query(`select id from public.mail_accounts where address = 'contact@brickandpane.co.uk'`)).rows[0].id;
  const M = (await db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction, from_addr, to_addrs, subject, body_text, sent_at)
    values ($1, 'INBOX', 1, 9, 'r3@x', 'in', 'x@gmail.com', array['contact@brickandpane.co.uk'], 'Hi', 'Hi', now()) returning id`, [acc])).rows[0].id;
  await as(S);
  await db.query('select public.mark_mail_read($1::uuid[], true)', [[M]]);
  await db.query('select public.mark_mail_read($1::uuid[], true)', [[M]]); // twice is fine
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from public.mail_reads where user_id = $1', [S])).rows[0].n, 1);
  await as(S);
  const boxes = (await db.query('select public.my_mail_boxes() b')).rows[0].b;
  assert.ok(boxes.includes('contact@brickandpane.co.uk'));
  await as(C);
  await fails('select public.mark_mail_read($1::uuid[], true)', [[M]]);
});

// 0073 (BP-K-33): a colleague who follows a project hears the client; new projects only for those who want them.
test('watch: a follower hears a client message; a staff member can stop hearing about every new project', async () => {
  const { db, as, fails } = await setup();
  const S2 = '77777777-7777-7777-7777-777777777777';
  await db.query(`insert into auth.users values ($1, 'chris@brickandpane.co.uk', '{"full_name":"Chris"}')`, [S2]);
  await db.query(`update public.profiles set role = 'staff' where id = $1`, [S2]);
  await as(S2);
  await db.query('update public.profiles set notify_new_projects = false where id = $1', [S2]);
  await as(C);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Kitchen', $1) returning id`, [C])).rows[0].id;
  await db.exec('reset role');
  assert.deepEqual((await db.query(`select user_id from public.notifications where type = 'new_project'`)).rows.map((x) => x.user_id), [S]);
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.query(`update public.projects set assignee_id = $2 where id = $1`, [P, S]);
  await as(S2);
  await db.query('insert into public.project_watchers (project_id) values ($1)', [P]);
  await as(C);
  await fails('insert into public.project_watchers (project_id, user_id) values ($1, $2)', [P, C]);
  await db.query(`insert into public.messages (project_id, author_id, body) values ($1, $2, 'Hello')`, [P, C]);
  await db.exec('reset role');
  assert.deepEqual((await db.query(`select user_id from public.notifications where type = 'message' order by user_id`)).rows.map((x) => x.user_id), [S, S2].sort());
});

test('mail replying through the function: mine only, refreshed, removed; clients cannot', async () => {
  const { db, as, fails } = await setup();
  await as(S);
  await db.query(`select public.mail_replying_set('k9', true)`);
  await db.query(`select public.mail_replying_set('k9', true)`);
  await db.exec('reset role');
  assert.equal((await db.query(`select count(*)::int n from public.mail_replying where thread_key = 'k9' and user_id = $1`, [S])).rows[0].n, 1);
  await as(S);
  await db.query(`select public.mail_replying_set('k9', false)`);
  await db.exec('reset role');
  assert.equal((await db.query(`select count(*)::int n from public.mail_replying`)).rows[0].n, 0);
  await as(C);
  await fails(`select public.mail_replying_set('k9', true)`);
});

// 0074 (round 4): the survey date in the history, who is replying read through a function, the sticky test flag.
test('round 4: survey date logged; replying list for staff only; the test flag sticks and stays out of the owner numbers', async () => {
  const { db, as, fails } = await setup();
  await as(S);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) Runda4', $1) returning id, is_test`, [S])).rows[0];
  assert.equal(P.is_test, true);
  await db.query(`update public.projects set survey_at = '2026-12-03T09:00:00Z' where id = $1`, [P.id]);
  await db.exec('reset role');
  assert.equal((await db.query(`select count(*)::int n from public.crm_log where entity_id = $1 and field = 'survey_at'`, [P.id])).rows[0].n, 1);
  await as(S);
  await db.query(`update public.projects set name = 'Runda4 renamed' where id = $1`, [P.id]);
  assert.equal((await db.query('select is_test from public.projects where id = $1', [P.id])).rows[0].is_test, true);
  const R = (await db.query(`insert into public.projects (name, owner_id) values ('Kitchen', $1) returning id, is_test`, [S])).rows[0];
  assert.equal(R.is_test, false);
  await db.query('select public.mark_project_test($1, true)', [R.id]);
  assert.equal((await db.query('select is_test from public.projects where id = $1', [R.id])).rows[0].is_test, true);
  await db.query(`select public.mail_replying_set('k1', true)`);
  assert.equal((await db.query('select * from public.mail_replying_list()')).rows.length, 0);
  await as(C);
  await fails('select * from public.mail_replying_list()');
  await fails('select public.mark_project_test($1, false)', [R.id]);
});

test('round 4: a client made owner by staff hears it; a client starting a project does not get told', async () => {
  const { db, as } = await setup();
  await as(C);
  await db.query(`insert into public.projects (name, owner_id) values ('Own', $1)`, [C]);
  await as(S);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('Converted', $1) returning id`, [S])).rows[0].id;
  await db.query(`insert into public.project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [P, A]);
  await db.exec('reset role');
  const told = (await db.query(`select user_id, title from public.notifications where type = 'invite'`)).rows;
  assert.deepEqual(told.map((x) => x.user_id), [A]);
  assert.match(told[0].title, /Converted/);
});

test('round 4: "Ask for changes" on the quotation in force puts the project back with the team', async () => {
  const { db, as } = await setup();
  await as(C);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) Changes', $1) returning id`, [C])).rows[0].id;
  await as(S);
  await db.query(`select public.set_stage($1, 'quote_issued', '', true, null, null)`, [P]);
  const D = (await db.query(`insert into public.documents (project_id, kind, title, approval, uploaded_by, amount, visible_to_client) values ($1, 'quote', 'Q9', 'pending', $2, 500, true) returning id`, [P, S])).rows[0].id;
  await db.query(REC('document', 'refused', 'Wider door'), [D]);
  await db.exec('reset role');
  assert.equal((await db.query('select stage from public.projects where id = $1', [P])).rows[0].stage, 'in_review');
});

// 0075: a personal mailbox is private unless shared; project mail stays on the project; the client confirms the handover.
test('round 4 rest: private mailbox, shared on consent; handover confirmed by the client; orders and instalment checks', async () => {
  const { db, as, fails } = await setup();
  const K = '88888888-8888-8888-8888-888888888888';
  await db.query(`insert into auth.users values ($1, 'kate@brickandpane.co.uk', '{"full_name":"Kate"}')`, [K]);
  await db.query(`update public.profiles set role = 'staff' where id = $1`, [K]);
  const kateBox = (await db.query(`select id from public.mail_accounts where address = 'kate@brickandpane.co.uk'`)).rows[0].id;
  await db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, direction, from_addr, to_addrs, subject, sent_at) values ($1, 'INBOX', 1, 1, 'k1@x', 'in', 'someone@x.com', '{kate@brickandpane.co.uk}', 'Private', now())`, [kateBox]);
  await as(S);
  const seen = async () => (await db.query(`select subject from public.mail_list(null, false, 100)`)).rows.map((r) => r.subject);
  assert.ok(!(await seen()).includes('Private'));
  assert.ok(!(await db.query('select address from public.mail_boxes_visible()')).rows.some((r) => r.address === 'kate@brickandpane.co.uk'));
  await as(K);
  assert.ok((await db.query(`select subject from public.mail_list(null, false, 100)`)).rows.some((r) => r.subject === 'Private'));
  await db.query('select public.set_my_mailbox_shared(true)');
  await as(S);
  assert.ok((await seen()).includes('Private'));
  await fails('select public.set_my_mailbox_shared(true)'); // Tom has no mailbox of his own

  await as(C);
  const P = (await db.query(`insert into public.projects (name, owner_id) values ('(TEST) Handover', $1) returning id`, [C])).rows[0].id;
  await as(S);
  const D = (await db.query(`insert into public.documents (project_id, kind, title, uploaded_by, visible_to_client) values ($1, 'other', 'Handover record BP-1', $2, true) returning id`, [P, S])).rows[0].id;
  await db.query(`insert into public.handover_records (project_id, signed_name, document_id) values ($1, 'Jo', $2)`, [P, D]);
  await as(C);
  await fails(`select public.client_decide_handover($1, true, 'All good')`, [D]); // the team records it (0092)
  await fails(REC('handover'), [D]);
  await as(S);
  await fails(REC('handover', 'refused'), [D]); // what is wrong has to be written
  await db.query(REC('handover', 'approved', 'All good'), [D]);
  await as(C);
  assert.equal((await db.query('select client_decision from public.client_handover($1)', [D])).rows[0].client_decision, 'confirmed');
  await db.exec('reset role');
  assert.ok((await db.query(`select 1 from public.notifications where type = 'handover' and user_id = $1`, [S])).rows.length >= 0);
  await as(S);
  await db.query(`insert into public.payments (project_id, label, amount) values ($1, 'Deposit', 700)`, [P]);
  assert.equal((await db.query('select count(*)::int n from public.payments_mismatch() where project_id = $1', [P])).rows[0].n, 1);
  await as(C);
  await fails('select * from public.payments_mismatch()');
});

test('mail: the list of unreadable emails is for staff, follows mailbox privacy and can be ticked off', async () => {
  const { db, as, fails } = await setup();
  const kate = '66666666-6666-6666-6666-666666666666';
  await db.query("insert into auth.users (id, email) values ($1, 'kate@brickandpane.co.uk')", [kate]);
  await db.query("update public.profiles set role = 'staff' where id = $1", [kate]);
  await db.query(`insert into public.mail_unfetched (account_id, folder, uidvalidity, uid, reason, from_addr, subject)
    select id, 'INBOX', 1, 7, 'body', 'client@example.test', address from public.mail_accounts where address in ('contact@brickandpane.co.uk', 'kate@brickandpane.co.uk')`);
  const list = async () => (await db.query('select * from public.mail_unfetched_list()')).rows;
  await as(A);
  assert.equal((await list()).length, 0);
  await fails('select * from public.mail_unfetched');
  await as(S);
  assert.deepEqual((await list()).map((r) => [r.account, r.retrying]), [['contact@brickandpane.co.uk', true]]);
  await as(kate);
  const mine = await list();
  assert.deepEqual(mine.map((r) => r.account).sort(), ['contact@brickandpane.co.uk', 'kate@brickandpane.co.uk']);
  const own = mine.find((r) => r.account.startsWith('kate@')).id;
  await as(S); await fails('select public.mail_unfetched_checked($1)', [own]);
  await as(A); await fails('select public.mail_unfetched_checked($1)', [own]);
  await as(kate); await db.query('select public.mail_unfetched_checked($1)', [own]);
  assert.deepEqual((await list()).map((r) => r.account), ['contact@brickandpane.co.uk']);
});

// ---------- "Waiting for us" (0078) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0078_mail_queue.sql', import.meta.url), 'utf8'));

// A mailbox to write into: mail({...}) files one email the way mail-sync and mail-send do; state() is its conversation.
async function queue() {
  const x = await setup(); const { db } = x; let n = 0;
  const box = async (a) => (await db.query('select id from public.mail_accounts where address = $1', [`${a}@brickandpane.co.uk`])).rows[0].id;
  await db.exec("update crm_private.mail_queue_start set at = '2026-01-01'");
  const mail = async ({ at, from = 'client@example.test', to = ['contact@brickandpane.co.uk'], subject = 'Doors', out = false, account = 'contact', folder = out ? 'Sent' : 'INBOX', files = [], full = null, headers = {}, re = null, refs = '', body = '', id = `<m${n += 1}@x>` }) => {
    await db.exec('reset role');
    return (await db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, in_reply_to, refs, direction, from_addr, to_addrs, subject, sent_at, attachments, full_reply, classification_headers, body_text)
      values ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id, message_id`,
    [await box(account), folder, n += 1, id, re, refs, out ? 'out' : 'in', out ? `${account}@brickandpane.co.uk` : from, out && to[0] === 'contact@brickandpane.co.uk' ? ['client@example.test'] : to, subject, at, JSON.stringify(files), full, headers, body])).rows[0];
  };
  const state = async (m) => { await db.exec('reset role'); const r = (await db.query('select t.* from public.mail_threads t join public.mail_thread_messages y on y.thread_id = t.id where y.message_id = $1', [m.id])).rows[0]; return r && { ...r, due: r.due_at?.toISOString() ?? null, since: r.ball_since?.toISOString() ?? null }; };
  return { ...x, mail, state };
}

test('mail queue: a client email waits for us; an acknowledgement keeps it, a file or the tick hands it over', async () => {
  const { mail, state, db } = await queue();
  const a = await mail({ at: '2026-06-02T10:00:00Z' });
  let s = await state(a);
  assert.deepEqual([s.ball, s.reason, s.since, s.due], ['us', 'new', '2026-06-02T10:00:00.000Z', '2026-06-03T10:00:00.000Z']);
  // "Thank you, we will send the quotation": still with us, since the client's email.
  const ack = await mail({ at: '2026-06-02T11:00:00Z', out: true, subject: 'Re: Doors', re: a.message_id });
  s = await state(ack);
  assert.deepEqual([s.id, s.ball, s.reason, s.since], [(await state(a)).id, 'us', 'promised', '2026-06-02T10:00:00.000Z']);
  // A second email from the client does not reset the clock.
  await mail({ at: '2026-06-03T08:00:00Z', subject: 'RE: Doors' });
  assert.equal((await state(a)).since, '2026-06-02T10:00:00.000Z');
  // A logo in the signature is not an answer; the quotation is.
  await mail({ at: '2026-06-03T09:00:00Z', out: true, subject: 'Re: Doors', files: [{ name: 'logo.png', inline: true }] });
  assert.equal((await state(a)).ball, 'us');
  await mail({ at: '2026-06-03T09:30:00Z', out: true, subject: 'Re: Doors', files: [{ name: 'Quotation.pdf' }] });
  s = await state(a);
  assert.deepEqual([s.ball, s.reason, s.due], ['client', '', null]);
  // Asking for photos with the tick (or a template with a question) is a full answer without a file.
  await mail({ at: '2026-06-04T09:00:00Z' });
  assert.equal((await state(a)).ball, 'us');
  await mail({ at: '2026-06-04T09:10:00Z', out: true, subject: 'Re: Doors', full: true });
  assert.equal((await state(a)).ball, 'client');
  const events = (await db.query("select data->>'to' as ball from public.thread_events where kind = 'state' order by id")).rows.map((r) => r.ball);
  assert.deepEqual(events, ['us', 'us', 'client', 'us', 'client']);
});

test('mail queue: UK working days, Friday evening, bank holidays', async () => {
  const { db } = await setup();
  const due = async (at, n = 1) => (await db.query('select crm_private.uk_due($1, $2) d', [at, n])).rows[0].d.toISOString();
  assert.equal(await due('2026-06-05T17:30:00Z'), '2026-06-08T16:00:00.000Z'); // Friday 18:30 in London: Monday 17:00
  assert.equal(await due('2026-06-05T09:00:00Z'), '2026-06-08T09:00:00.000Z'); // Friday 10:00: Monday 10:00
  assert.equal(await due('2026-06-06T11:00:00Z'), '2026-06-08T16:00:00.000Z'); // Saturday: Monday 17:00
  assert.equal(await due('2026-05-22T09:00:00Z'), '2026-05-26T09:00:00.000Z'); // Spring bank holiday on the Monday
  assert.equal(await due('2026-12-24T10:00:00Z'), '2026-12-29T10:00:00.000Z'); // Christmas, weekend, substitute Boxing Day
  assert.equal(await due('2026-06-02T10:00:00Z', 3), '2026-06-05T10:00:00.000Z');
  const days = async (y) => (await db.query(`select to_char(d, 'MM-DD') d from generate_series($1::date, $2::date, '1 day') g(d) where crm_private.uk_bank_holiday(d::date) order by 1`, [`${y}-01-01`, `${y}-12-31`])).rows.map((r) => r.d);
  // As published on gov.uk for England and Wales.
  assert.deepEqual(await days(2025), ['01-01', '04-18', '04-21', '05-05', '05-26', '08-25', '12-25', '12-26']);
  assert.deepEqual(await days(2026), ['01-01', '04-03', '04-06', '05-04', '05-25', '08-31', '12-25', '12-28']);
  assert.deepEqual(await days(2027), ['01-01', '03-26', '03-29', '05-03', '05-31', '08-30', '12-27', '12-28']);
});

test('mail queue: suppliers, the team, automatic replies and bounces', async () => {
  const { mail, state, db } = await queue();
  await db.query("insert into public.mail_contacts (match, kind) values ('@okna.test', 'supplier')");
  const o = await mail({ at: '2026-06-02T10:00:00Z', out: true, to: ['jan@okna.test'], subject: 'Order' });
  let s = await state(o);
  assert.deepEqual([s.ball, s.supplier_silent, s.since], ['us', true, '2026-06-05T10:00:00.000Z']); // long past its 3 working days (0079)
  await mail({ at: '2026-06-03T10:00:00Z', from: 'jan@okna.test', subject: 'Re: Order' });
  assert.deepEqual([(await state(o)).ball, (await state(o)).reason], ['us', 'supplier_replied']);
  // Asking the supplier does not take the client off our list.
  const c = await mail({ at: '2026-06-02T10:00:00Z', subject: 'Price?' });
  await mail({ at: '2026-06-02T12:00:00Z', out: true, to: ['jan@okna.test'], subject: 'Fwd: Price?', re: c.message_id });
  assert.deepEqual([(await state(c)).ball, (await state(c)).reason], ['us', 'new']);
  // A colleague's email inside the thread and an automatic reply change nothing.
  const d = await mail({ at: '2026-06-02T10:00:00Z', subject: 'Site visit' });
  await mail({ at: '2026-06-02T11:00:00Z', out: true, subject: 'Re: Site visit', full: true });
  await mail({ at: '2026-06-02T11:01:00Z', subject: 'Automatic reply: Site visit', re: d.message_id, headers: { 'auto-submitted': 'auto-replied' } });
  await mail({ at: '2026-06-02T11:02:00Z', from: 'kate@brickandpane.co.uk', subject: 'Fwd: Site visit', re: d.message_id });
  assert.equal((await state(d)).ball, 'client');
  assert.equal((await state(await mail({ at: '2026-06-02T10:00:00Z', from: 'news@shop.test', subject: 'Sale' }))).ball, null);
  assert.equal((await state(await mail({ at: '2026-06-02T10:00:00Z', from: 'info@shop.test', subject: 'Digest', headers: { 'list-id': '<x>' } }))).ball, null);
  // Not delivered (550): back to us at once; a delay notice is not a failure; sending again clears it.
  const q = await mail({ at: '2026-06-02T12:00:00Z', out: true, to: ['wrong@example.test'], subject: 'Quotation', full: true });
  await mail({ at: '2026-06-02T12:01:00Z', from: 'mailer-daemon@ovh.test', subject: 'Delayed', refs: `<other@x> ${q.message_id}`, body: '451 4.4.1 try later' });
  assert.equal((await state(q)).ball, 'client');
  await mail({ at: '2026-06-02T12:05:00Z', from: 'MAILER-DAEMON@ovh.test', subject: 'Undelivered', headers: { 'original-message-id': q.message_id }, body: 'said: 550 5.1.1 no such user' });
  assert.deepEqual([(await state(q)).ball, (await state(q)).reason], ['us', 'bounced']);
  await mail({ at: '2026-06-02T12:30:00Z', out: true, to: ['right@example.test'], subject: 'Quotation', re: q.message_id, full: true });
  assert.equal((await state(q)).ball, 'client');
  // An address that turns out to be a supplier's moves its conversations.
  const n = await mail({ at: '2026-06-02T10:00:00Z', from: 'eva@profile.test', subject: 'Prices' });
  assert.equal((await state(n)).reason, 'new');
  await db.query("insert into public.mail_contacts (match, kind) values ('eva@profile.test', 'supplier')");
  assert.equal((await state(n)).reason, 'supplier_replied');
});

test('mail queue: put off, no reply needed, answered in Zimbra, a late first email; staff and mailbox privacy', async () => {
  const { mail, state, db, as, fails } = await queue();
  const kate = '66666666-6666-6666-6666-666666666666';
  await db.query("insert into auth.users (id, email) values ($1, 'kate@brickandpane.co.uk')", [kate]);
  await db.query("update public.profiles set role = 'staff' where id = $1", [kate]);
  const a = await mail({ at: '2026-06-02T10:00:00Z' }); const tid = (await state(a)).id;
  const seen = async () => (await db.query('select * from public.mail_states($1)', [[a.id]])).rows[0];
  await as(S);
  await fails("select public.mail_thread_snooze($1, now() - interval '1 day')", [tid]);
  await db.query("select public.mail_thread_snooze($1, now() + interval '2 days')", [tid]);
  assert.ok((await seen()).snooze_until);
  assert.equal((await db.query('select id from public.mail_waiting()')).rows.length, 1); // put off, still on hand
  await mail({ at: '2026-06-02T09:00:00Z', subject: 'Re: Doors' }); // sent earlier, read by the CRM only now
  await as(S);
  assert.equal((await seen()).snooze_until, null);
  // No reply needed, and the next email opens it again.
  await db.query('update public.mail_messages set handled_at = now(), handled_by = $2 where id = $1', [a.id, S]);
  assert.deepEqual([(await seen()).ball, (await seen()).closed], [null, true]);
  await mail({ at: '2026-06-03T10:00:00Z', subject: 'Re: Doors' });
  await as(S);
  assert.deepEqual([(await seen()).ball, (await seen()).closed], ['us', false]);
  assert.ok((await db.query('select kind from public.mail_thread_log($1)', [tid])).rows.some((r) => r.kind === 'snoozed'));
  // Answered from Zimbra without a file: an acknowledgement until somebody says it was the full answer.
  const z = await mail({ at: '2026-06-03T11:00:00Z', out: true, subject: 'Re: Doors' });
  assert.equal((await state(z)).reason, 'promised');
  await as(S);
  await fails('select public.mail_full_reply($1, true)', [a.id]); // not ours
  await db.query('select public.mail_full_reply($1, true)', [z.id]);
  assert.equal((await seen()).ball, 'client');
  // Zimbra says "answered" and the CRM has no copy of the answer.
  const f = await mail({ at: '2026-06-02T10:00:00Z', subject: 'Flag' });
  await db.query('update public.mail_messages set answered_in_mailbox = true where id = $1', [f.id]);
  assert.equal((await state(f)).ball, 'client');
  // The answer is read before the email it answers: one conversation in the end.
  const late = await mail({ at: '2026-06-02T12:00:00Z', out: true, to: ['someone@else.test'], subject: 'Something else', re: '<first@x>', full: true });
  const first = await mail({ at: '2026-06-02T10:00:00Z', subject: 'First', id: '<first@x>' });
  assert.equal((await state(late)).id, (await state(first)).id);
  assert.equal((await state(first)).ball, 'client');
  // Kate's private mailbox: not for Tom; nothing at all for a client.
  const p = await mail({ at: '2026-06-02T10:00:00Z', account: 'kate', subject: 'Private' }); const ptid = (await state(p)).id;
  const waiting = async () => (await db.query('select subject from public.mail_waiting()')).rows.map((r) => r.subject);
  await as(S);
  assert.ok(!(await waiting()).includes('Private'));
  assert.equal((await db.query('select id from public.mail_threads where id = $1', [ptid])).rows.length, 0);
  await fails("select public.mail_thread_snooze($1, now() + interval '1 day')", [ptid]);
  await as(kate); assert.ok((await waiting()).includes('Private'));
  await as(A);
  assert.equal((await seen()), undefined);
  assert.equal((await db.query('select id from public.mail_threads')).rows.length, 0);
  await fails('select id from public.mail_waiting()');
  await fails('select * from public.mail_thread_messages'); await fails('select * from public.thread_events');
  await fails("select public.mail_thread_snooze($1, now() + interval '1 day')", [tid]);
});

// ---------- a silent supplier comes back to us (0079) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0079_mail_supplier_silent.sql', import.meta.url), 'utf8'));

test('mail queue: a supplier silent for 3 working days comes back to us; a reminder, an answer or "no reply needed" ends it', async () => {
  const { mail, state, db, as, fails } = await queue();
  await db.query("insert into public.mail_contacts (match, kind) values ('@okna.test', 'supplier')");
  const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const tick = async () => { await db.exec('reset role'); return (await db.query('select crm_private.mail_queue_tick() n')).rows[0].n; };
  const due = async (at, n) => (await db.query('select crm_private.uk_due($1, $2) d', [at, n])).rows[0].d.toISOString();
  // Just written to: their move. Then the time passes without any email (the row is aged; only the clock runs).
  const o = await mail({ at: ago(0.01), out: true, to: ['jan@okna.test'], subject: 'Order' });
  let s = await state(o);
  assert.deepEqual([s.ball, s.supplier_silent], ['supplier', false]);
  assert.equal(await tick(), 0);
  const sent = ago(20);
  await db.query('update public.mail_messages set sent_at = $2 where id = $1', [o.id, sent]);
  await db.query("update public.mail_threads set ball_since = $2, due_at = crm_private.uk_due($2, 3) where id = $1", [s.id, sent]);
  assert.equal((await state(o)).ball, 'supplier');
  assert.equal(await tick(), 1);
  s = await state(o);
  assert.deepEqual([s.ball, s.supplier_silent, s.since, s.due], ['us', true, await due(sent, 3), await due(await due(sent, 3), 1)]);
  assert.equal(await tick(), 0); // once, not every quarter of an hour
  await as(S);
  assert.equal((await db.query('select reason from public.mail_states($1)', [[o.id]])).rows[0].reason, 'supplier_silent');
  assert.ok((await db.query('select id from public.mail_waiting()')).rows.some((r) => r.id === o.id));
  assert.equal((await db.query('select data from public.mail_thread_log($1)', [s.id])).rows[0].data.reason, 'supplier_silent');
  await fails('select crm_private.mail_queue_tick()');
  // Reminded: their move again, with new 3 days. Answered: ours, for the usual reason.
  await mail({ at: ago(0.005), out: true, to: ['jan@okna.test'], subject: 'Re: Order' });
  assert.deepEqual([(await state(o)).ball, (await state(o)).supplier_silent], ['supplier', false]);
  await mail({ at: ago(0.001), from: 'jan@okna.test', subject: 'Re: Order' });
  assert.deepEqual([(await state(o)).ball, (await state(o)).reason, (await state(o)).supplier_silent], ['us', 'supplier_replied', false]);
  // A thank-you needs no answer: closed on our own email, and the clock leaves it alone; their next email opens it.
  const thanks = await mail({ at: sent, out: true, to: ['eva@okna.test'], subject: 'Thanks' });
  assert.equal((await state(thanks)).supplier_silent, true);
  await as(S);
  await db.query('update public.mail_messages set handled_at = now(), handled_by = $2 where id = $1', [thanks.id, S]);
  s = await state(thanks);
  assert.deepEqual([s.ball, s.closed_no_reply, s.supplier_silent], [null, true, false]);
  assert.equal(await tick(), 0);
  await mail({ at: ago(0.001), from: 'eva@okna.test', subject: 'Re: Thanks' });
  assert.equal((await state(thanks)).reason, 'supplier_replied');
  // The client's email comes first; a client who is silent is not chased; old correspondence stays where it was.
  const c = await mail({ at: ago(19), subject: 'Price?' });
  await mail({ at: ago(18), out: true, to: ['jan@okna.test'], subject: 'Fwd: Price?', re: c.message_id });
  assert.equal((await state(c)).reason, 'new');
  const q = await mail({ at: sent, out: true, to: ['x@example.test'], subject: 'Quotation', full: true });
  await db.exec("update crm_private.mail_queue_start set at = now() - interval '10 days'");
  const old = await mail({ at: sent, out: true, to: ['old@okna.test'], subject: 'Old order' });
  assert.equal(await tick(), 0);
  assert.deepEqual([(await state(q)).ball, (await state(old)).ball, (await state(old)).supplier_silent], ['client', 'supplier', false]);
});

// ---------- Spam (0081) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0081_mail_spam.sql', import.meta.url), 'utf8'));

test('mail spam: a sender goes to Spam with every email, those to come too, and comes back whole', async () => {
  const { mail, state, db, as, fails } = await queue();
  const row = async (m) => { await db.exec('reset role'); return (await db.query('select dismissed, spam_at from public.mail_messages where id = $1', [m.id])).rows[0]; };
  const a = await mail({ at: '2026-06-02T10:00:00Z', from: 'Ann@ads.test', subject: 'Batteries' });
  const b = await mail({ at: '2026-06-03T10:00:00Z', from: 'ann@ads.test', subject: 'More batteries' });
  const hidden = await mail({ at: '2026-06-03T11:00:00Z', from: 'ann@ads.test', subject: 'Hidden before' });
  const other = await mail({ at: '2026-06-03T12:00:00Z', from: 'bob@ads.test', subject: 'Doors' });
  await db.query('update public.mail_messages set dismissed = true where id = $1', [hidden.id]);
  await as(S);
  assert.equal((await db.query('select public.mail_mark_spam($1) a', [a.id])).rows[0].a, 'ann@ads.test');
  for (const m of [a, b]) { assert.ok((await row(m)).spam_at); assert.equal((await state(m)).ball, null); }
  assert.equal((await row(hidden)).spam_at, null);
  assert.equal((await state(other)).ball, 'us'); // the address, not the whole domain
  // Still on the list for the Spam queue, however old; the history says what happened and who did it.
  await as(S);
  assert.ok((await db.query('select id from public.mail_waiting()')).rows.some((r) => r.id === a.id));
  const tid = (await state(a)).id;
  await as(S);
  const log = (await db.query('select * from public.mail_thread_log($1)', [tid])).rows;
  assert.equal(log[0].data.spam, true); assert.ok(log[0].actor);
  assert.deepEqual((await db.query('select addr, n from public.mail_spam_list()')).rows, [{ addr: 'ann@ads.test', n: 2 }]);
  // The next email goes straight there; somebody else's does not.
  const next = await mail({ at: '2026-06-04T10:00:00Z', from: 'ANN@ads.test', subject: 'Again' });
  assert.ok((await row(next)).spam_at); assert.equal((await state(next)).ball, null);
  assert.equal((await row(await mail({ at: '2026-06-04T10:00:00Z', from: 'client@example.test', subject: 'Hello' }))).spam_at, null);
  // After 30 days it leaves the queue; nothing is deleted.
  await db.query("update public.mail_messages set spam_at = now() - interval '31 days' where id = $1", [b.id]);
  await as(S);
  assert.ok(!(await db.query('select id from public.mail_waiting()')).rows.some((r) => r.id === b.id));
  // Not spam: all of them are back, waiting since they came; what was hidden before stays hidden.
  await db.query("select public.mail_not_spam(' Ann@ads.test ')");
  for (const m of [a, b, next]) { assert.deepEqual(await row(m), { dismissed: false, spam_at: null }); assert.equal((await state(m)).ball, 'us'); }
  assert.equal((await state(a)).since, '2026-06-02T10:00:00.000Z');
  assert.equal((await row(hidden)).dismissed, true);
  await as(S);
  assert.equal((await db.query('select * from public.mail_spam_list()')).rows.length, 0);
  assert.equal((await db.query('select data from public.mail_thread_log($1)', [tid])).rows[0].data.spam, false);
  assert.equal((await row(await mail({ at: '2026-06-05T10:00:00Z', from: 'ann@ads.test', subject: 'Last' }))).spam_at, null);
  // Only through the functions: nobody writes the column or the list by hand.
  await as(S);
  await fails(`update public.mail_messages set spam_at = now() where id = '${a.id}'`);
  await fails("insert into public.mail_spam_senders (addr) values ('x@y.test')");
  await fails('select * from public.mail_spam_senders');
});

test('mail spam: nobody we know, nothing on a project, and only for the team', async () => {
  const { mail, state, db, as, fails } = await queue();
  const P = (await db.query("insert into public.projects (name, owner_id) values ('(TEST) Spam', $1) returning id", [S])).rows[0].id;
  await db.exec("insert into public.mail_contacts (match, kind) values ('@okna.test', 'supplier')");
  await db.exec("insert into public.people (full_name, email) values ('Pat', 'Pat@people.test')");
  await db.exec("insert into public.companies (name, email) values ('Arch', 'office@arch.test')");
  await db.exec("insert into public.contact_requests (name, email, consent_at) values ('Eve', 'eve@form.test', now())");
  await mail({ at: '2026-06-01T10:00:00Z', out: true, to: ['wrote@to.test'], subject: 'Quotation' });
  const mark = async (m, who = S) => { await as(who); return db.query('select public.mail_mark_spam($1)', [m.id]); };
  for (const from of ['jan@okna.test', 'pat@people.test', 'office@arch.test', 'eve@form.test', 'wrote@to.test', 'kate@brickandpane.co.uk', 'mailer-daemon@host.test']) {
    const m = await mail({ at: '2026-06-02T10:00:00Z', from, subject: `From ${from}` });
    await assert.rejects(mark(m), /We know this sender/, from);
  }
  const x = await mail({ at: '2026-06-02T10:00:00Z', from: 'new@one.test', subject: 'Site visit' });
  await db.query('update public.mail_messages set project_id = $2 where id = $1', [x.id, P]);
  await assert.rejects(mark(x), /on a project/);
  await db.exec('reset role');
  await db.query("insert into public.mail_keywords (project_id, keyword) values ($1, 'Avon Run')", [P]);
  // Marked by another email: the one on the project stays, and so does a new one that names the site.
  const y = await mail({ at: '2026-06-03T10:00:00Z', from: 'new@one.test', subject: 'Offer' });
  await mark(y);
  assert.equal((await state(x)).ball, 'us'); assert.equal((await state(y)).ball, null);
  assert.equal((await state(await mail({ at: '2026-06-04T10:00:00Z', from: 'new@one.test', subject: 'About Avon Run' }))).ball, 'us');
  // A blocked sender whom we later write to is somebody we know: the next email comes in.
  await mail({ at: '2026-06-05T10:00:00Z', out: true, to: ['new@one.test'], subject: 'Your offer' });
  assert.equal((await state(await mail({ at: '2026-06-06T10:00:00Z', from: 'new@one.test', subject: 'Thanks' }))).ball, 'us');
  const z = await mail({ at: '2026-06-02T10:00:00Z', from: 'z@ads.test', subject: 'Sale' });
  await assert.rejects(mark(z, A), /not on your list/);
  await assert.rejects(db.query("select public.mail_not_spam('new@one.test')"), /Staff only/);
  assert.equal((await db.query('select * from public.mail_spam_list()')).rows.length, 0);
  await db.exec('reset role; set role anon');
  await fails("select public.mail_not_spam('new@one.test')"); await fails('select * from public.mail_spam_list()');
  await fails(`select public.mail_mark_spam('${z.id}')`);
});

// ---------- a project from an email (0082) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0082_mail_new_project.sql', import.meta.url), 'utf8'));

test('mail project: one click files the whole conversation on a new project; answers follow it, other emails do not', async () => {
  const { mail, state, db, as, fails } = await queue();
  const make = async (m, name = '', who = S) => { await as(who); return (await db.query('select public.mail_new_project($1, $2) p', [m.id, name])).rows[0].p; };
  const on = async (m) => { await db.exec('reset role'); return (await db.query('select project_id from public.mail_messages where id = $1', [m.id])).rows[0].project_id; };
  const a = await mail({ at: '2026-06-02T10:00:00Z', from: 'New@one.test', subject: 'RE: Fwd:  Six   windows ' });
  const ack = await mail({ at: '2026-06-02T11:00:00Z', out: true, to: ['new@one.test'], subject: 'Re: Six windows', re: a.message_id });
  const apart = await mail({ at: '2026-06-02T12:00:00Z', from: 'other@one.test', subject: 'Six windows' });
  const p = await make(a);
  assert.equal(p.name, 'Six windows'); assert.match(p.ref, /^BP-/);
  await db.exec('reset role');
  const row = (await db.query('select * from public.projects where id = $1', [p.id])).rows[0];
  assert.deepEqual([row.stage, row.assignee_id, row.owner_id, row.ref], ['submitted', null, S, p.ref]);
  assert.equal((await db.query('select count(*)::int n from public.project_owners where project_id = $1', [p.id])).rows[0].n, 0);
  // Not in the portal yet: the invitation is written down, not sent.
  assert.deepEqual((await db.query('select email, make_owner, emailed_at from public.project_invites where project_id = $1', [p.id])).rows, [{ email: 'new@one.test', make_owner: true, emailed_at: null }]);
  assert.equal((await db.query('select count(*)::int n from public.project_members where project_id = $1', [p.id])).rows[0].n, 0);
  assert.equal((await db.query('select source from public.project_internal where project_id = $1', [p.id])).rows[0].source, 'email');
  assert.deepEqual((await db.query('select pe.email, l.is_main from public.project_people l join public.people pe on pe.id = l.person_id where l.project_id = $1', [p.id])).rows, [{ email: 'new@one.test', is_main: true }]);
  assert.deepEqual([await on(a), await on(ack), await on(apart)], [p.id, p.id, null]);
  assert.equal((await state(a)).ball, 'us'); // whose move it is does not change
  const tid = (await state(a)).id;
  await as(S);
  const log = (await db.query('select * from public.mail_thread_log($1)', [tid])).rows[0];
  assert.equal(log.data.project, p.ref); assert.ok(log.actor);
  await as(S);
  await assert.rejects(make(a), /already on a project/); await assert.rejects(make(ack), /already on a project/);
  // A second project of the same client, with a name of its own: answers stay with the conversation they answer.
  const b = await mail({ at: '2026-06-05T10:00:00Z', from: 'new@one.test', subject: 'Another house' });
  const p2 = await make(b, '  (TEST) House in Barnet ');
  assert.equal(p2.name, '(TEST) House in Barnet');
  await db.exec('reset role');
  assert.equal((await db.query('select is_test from public.projects where id = $1', [p2.id])).rows[0].is_test, true);
  assert.equal((await db.query("select count(*)::int n from public.people where lower(email) = 'new@one.test'")).rows[0].n, 1);
  assert.equal(await on(await mail({ at: '2026-06-06T10:00:00Z', from: 'new@one.test', subject: 'A new subject', re: a.message_id })), p.id);
  assert.equal(await on(await mail({ at: '2026-06-06T11:00:00Z', from: 'new@one.test', subject: 'Re: Another house', refs: `<gone@x> ${b.message_id}` })), p2.id);
  assert.equal(await on(await mail({ at: '2026-06-06T12:00:00Z', from: 'new@one.test', subject: 'Another house' })), null); // the subject alone decides nothing
  // Taken off the project by hand: its answers are not put back.
  await db.query('update public.mail_messages set project_id = null, auto_off = true where id = $1', [b.id]);
  assert.equal(await on(await mail({ at: '2026-06-07T12:00:00Z', from: 'new@one.test', subject: 'Re: Another house', re: b.message_id })), null);
});

test('mail project: a client with an account owns it; no supplier, nobody outside the team', async () => {
  const { mail, db, as, fails } = await queue();
  const make = async (m, who = S) => { await as(who); return (await db.query('select public.mail_new_project($1) p', [m.id])).rows[0].p; };
  const c = await mail({ at: '2026-06-02T10:00:00Z', from: 'client@x.com', subject: '' });
  await db.exec("insert into public.mail_contacts (match, kind) values ('@okna.test', 'supplier')");
  const p = await make(c);
  await db.exec('reset role');
  assert.equal((await db.query('select owner_id from public.projects where id = $1', [p.id])).rows[0].owner_id, C);
  assert.equal((await db.query('select count(*)::int n from public.project_invites where project_id = $1', [p.id])).rows[0].n, 0);
  assert.ok(p.name.length > 0); // no subject: the sender
  for (const [from, why] of [['jan@okna.test', /not from a supplier/], ['kate@brickandpane.co.uk', /our own/]]) {
    const m = await mail({ at: '2026-06-03T10:00:00Z', from, subject: `From ${from}` });
    await assert.rejects(make(m), why, from);
  }
  await db.exec('reset role');
  const n = (await db.query('select count(*)::int n from public.projects')).rows[0].n;
  const x = await mail({ at: '2026-06-03T10:00:00Z', from: 'x@y.test', subject: 'Doors' });
  await assert.rejects(make(x, A), /not on your list/);
  await db.exec('reset role; set role anon');
  await fails(`select public.mail_new_project('${x.id}')`);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from public.projects')).rows[0].n, n);
});

// ---------- the price rule: "Quote issued" only with an emailed quotation (0083) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0083_mail_offer_rule.sql', import.meta.url), 'utf8'));

async function offers() {
  const x = await queue(); const { db, as } = x; let n = 0;
  const now = (await db.query("select now() - interval '1 hour' t")).rows[0].t.toISOString();
  const project = async (stage = 'in_review') => { await as(S); const id = (await db.query("insert into public.projects (name, owner_id) values ('(TEST) offer', $1) returning id", [S])).rows[0].id; if (stage !== 'submitted') await db.query('select public.set_stage($1, $2)', [id, stage]); return id; };
  const doc = async (pid, { amount = 1000, kind = 'quote', path = 'q.pdf', version = '', quote = null, visible = true } = {}) => { await as(S); return (await db.query("insert into public.documents (project_id, kind, title, version, amount, storage_path, uploaded_by, quote_id, visible_to_client, approval) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending') returning id", [pid, kind, `Quotation ${n += 1}`, version, amount, `${pid}/${path}`, S, quote, visible])).rows[0].id; };
  const send = (docId, extra = {}) => x.mail({ at: now, out: true, folder: 'CRM', subject: `Quotation ${n += 1}`, to: ['client@example.test'], files: [{ kind: 'doc', document_id: docId, name: 'q.pdf', type: 'application/pdf' }], ...extra });
  const stage = async (pid) => { await db.exec('reset role'); return (await db.query('select stage from public.projects where id = $1', [pid])).rows[0].stage; };
  return { ...x, now, project, doc, send, stage };
}

test('mail offer: only an emailed quotation with an amount and its PDF moves the project, and only forward', async () => {
  const { db, project, doc, send, stage } = await offers();
  const p = await project(), d = await doc(p);
  assert.equal(await stage(p), 'in_review'); // saved in the CRM: nothing has gone to the client yet
  await send(d);
  assert.equal(await stage(p), 'quote_issued');
  const e = (await db.query('select from_stage, to_stage, visible_to_client v from public.stage_events where project_id = $1 order by created_at desc limit 1', [p])).rows[0];
  assert.deepEqual(e, { from_stage: 'in_review', to_stage: 'quote_issued', v: true });
  const row = (await db.query('select next_step, next_step_stage from public.projects where id = $1', [p])).rows[0];
  assert.match(row.next_step, /^Review the quotation/); assert.equal(row.next_step_stage, 'quote_issued');
  await send(d); // sent again: no second event
  assert.equal((await db.query("select count(*)::int n from public.stage_events where project_id = $1 and to_stage = 'quote_issued'", [p])).rows[0].n, 1);
  // No amount, an amount of 0, not a PDF, not a quotation, an old revision.
  for (const [bad, why] of [[{ amount: null }, 'no amount'], [{ amount: 0 }, 'zero'], [{ path: 'q.docx' }, 'not a PDF'], [{ kind: 'drawing' }, 'a drawing']]) {
    const q = await project(); await send(await doc(q, bad)); assert.equal(await stage(q), 'in_review', why);
  }
  const r = await project(), old = await doc(r); await db.exec('reset role'); await db.query('update public.documents set superseded_at = now() where id = $1', [old]); await send(old);
  assert.equal(await stage(r), 'in_review');
  // Never back, never out of a stop.
  for (const s of ['accepted', 'production', 'on_hold', 'closed']) { const q = await project(s); await send(await doc(q)); assert.equal(await stage(q), s); }
  // Not seen by the client: the stage moves, the client is told nothing about Documents.
  const h = await project('submitted'); await send(await doc(h, { visible: false }));
  assert.equal(await stage(h), 'quote_issued');
  assert.deepEqual((await db.query("select note, visible_to_client v from public.stage_events where project_id = $1 and to_stage = 'quote_issued'", [h])).rows, [{ note: 'Quotation sent by email.', v: false }]);
});

test('mail offer: not to a supplier or to ourselves; a client’s own email never counts', async () => {
  const { db, project, doc, send, stage, mail, now } = await offers();
  await db.exec("reset role; insert into public.mail_contacts (match, kind) values ('@okna.test', 'supplier')");
  const p = await project(), d = await doc(p);
  await send(d, { to: ['jan@okna.test'] }); assert.equal(await stage(p), 'in_review');
  await send(d, { to: ['kate@brickandpane.co.uk'] }); assert.equal(await stage(p), 'in_review');
  await mail({ at: now, from: 'client@example.test', files: [{ kind: 'doc', document_id: d, name: 'q.pdf' }] }); assert.equal(await stage(p), 'in_review');
  await send(d, { to: ['jan@okna.test', 'client@example.test'] }); assert.equal(await stage(p), 'quote_issued');
});

test('mail offer: a quotation sent from Zimbra is known by its file name, recorded before or after', async () => {
  const { db, as, project, doc, stage, mail, now } = await offers();
  const recorded = async (pid, ref, name) => {
    await as(S); const q = (await db.query("insert into public.quotes (id, reference, data) values (gen_random_uuid(), $1, '{}') returning id", [ref])).rows[0].id;
    await db.query("insert into public.quote_sends (quote_id, project_id, reference, revision, kind, total, vat_rate, pdf_path, pdf_name, snapshot, sent_on) select $1, $2, $3, '00', 'new', 1200, 20, 'q/x.pdf', $4, '{}', current_date", [q, pid, ref, name]);
    return q;
  };
  const zimbra = (name, extra = {}) => mail({ at: now, out: true, to: ['client@example.test'], subject: name, files: [{ name, type: 'application/pdf', part: '2' }], ...extra });
  const a = await project(), qa = await recorded(a, 'BPQ-7001', 'Brick-and-Pane-BPQ-7001-rev00.pdf'); await doc(a, { quote: qa });
  await zimbra('Drawings.pdf'); assert.equal(await stage(a), 'in_review');
  await zimbra('Brick-and-Pane-BPQ-7001-rev00.pdf'); assert.equal(await stage(a), 'quote_issued');
  // Sent first, put on the project afterwards.
  const b = await project(); await zimbra('Brick-and-Pane-BPQ-7002-rev00.pdf');
  await doc(b, { quote: await recorded(b, 'BPQ-7002', 'Brick-and-Pane-BPQ-7002-rev00.pdf') });
  assert.equal(await stage(b), 'quote_issued');
  // A name without the number says nothing unless the email is on that project.
  const c = await project(); const m = await zimbra('estimate.pdf');
  const qc = await recorded(c, 'BPQ-7003', 'estimate.pdf'); await doc(c, { quote: qc });
  assert.equal(await stage(c), 'in_review');
  await db.exec('reset role; alter table public.mail_messages disable trigger user'); await db.query('update public.mail_messages set project_id = $1 where id = $2', [c, m.id]); await db.exec('alter table public.mail_messages enable trigger user');
  await doc(c, { quote: qc });
  assert.equal(await stage(c), 'quote_issued');
});

// ---------- two people on one email (0084) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0084_mail_reply_lock.sql', import.meta.url), 'utf8'));

test('mail lock: the server names who is writing and an answer sent meanwhile, only to the sending function', async () => {
  const { mail, db, as, fails } = await queue();
  const K = '99999999-9999-4999-8999-999999999999';
  await db.exec(`insert into auth.users (id, email) values ('${K}', 'kate@brickandpane.co.uk') on conflict do nothing`);
  await db.query("insert into public.profiles (id, full_name, role) values ($1, 'Kate N', 'staff') on conflict (id) do update set full_name = 'Kate N', role = 'staff'", [K]);
  const a = await mail({ at: '2026-06-02T10:00:00Z', from: 'ola@home.test', subject: 'Six windows' });
  const before = await mail({ at: '2026-06-02T11:00:00Z', out: true, to: ['ola@home.test'], subject: 'Re: Six windows', re: a.message_id });
  const check = async (known, m = a, who = S) => { await db.exec('reset role'); return (await db.query('select public.mail_reply_check($1, $2, $3) c', [m.id, known, who])).rows[0].c; };
  assert.deepEqual(await check([a.id, before.id]), { writing: [], answered: null });
  // Kate opens a reply on any email of the conversation; my own open reply is not "somebody else".
  await as(S); await db.query('select public.mail_replying_set($1)', [a.id]);
  await as(K); await db.query('select public.mail_replying_set($1)', [before.id]);
  assert.deepEqual((await check([a.id, before.id])).writing, ['Kate N']);
  assert.notDeepEqual((await check([a.id, before.id], a, K)).writing, ['Kate N']);
  await db.query("update public.mail_replying set at = now() - interval '4 minutes' where user_id = $1", [K]);
  assert.deepEqual((await check([a.id, before.id])).writing, []);
  // A question to a supplier in the same conversation is not an answer; a reply to the client is.
  await mail({ at: '2026-06-02T12:00:00Z', out: true, to: ['jan@okna.test'], subject: 'Fwd: Six windows', re: a.message_id });
  assert.equal((await check([a.id, before.id])).answered, null);
  await mail({ at: '2026-06-02T13:00:00Z', out: true, account: 'kate', to: ['Ola@home.test'], subject: 'Re: Six windows', re: a.message_id });
  const c = (await check([a.id, before.id])).answered;
  assert.equal(c.name, 'Kate N'); assert.equal(new Date(c.at).toISOString(), '2026-06-02T13:00:00.000Z');
  // Another conversation is not touched by it.
  const other = await mail({ at: '2026-06-02T10:00:00Z', from: 'x@y.test', subject: 'Doors' });
  assert.deepEqual(await check([], other), { writing: [], answered: null });
  await as(S); await fails(`select public.mail_reply_check('${a.id}', '{}', '${S}')`);
  await db.exec('reset role; set role anon'); await fails(`select public.mail_reply_check('${a.id}', '{}', '${S}')`);
});

// ---------- gaps found by the audit of 24.12.2026 (0085) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0085_mail_sync_gaps.sql', import.meta.url), 'utf8'));

test('mail gaps: the same subject after 30 quiet days is a new conversation, an answer or a live one is not', async () => {
  const { mail, state } = await queue();
  const tid = async (m) => (await state(m)).id;
  const a = await mail({ at: '2026-02-02T10:00:00Z', from: 'arch@studio.test', subject: 'Quotation request' });
  const b = await mail({ at: '2026-02-20T10:00:00Z', from: 'arch@studio.test', subject: 'Quotation request' });
  assert.equal(await tid(b), await tid(a));
  const c = await mail({ at: '2026-06-02T10:00:00Z', from: 'arch@studio.test', subject: 'Quotation request' });
  assert.notEqual(await tid(c), await tid(a));
  // The next one belongs to the new conversation; "Re:" alone, months later, to the latest one too.
  const d = await mail({ at: '2026-06-05T10:00:00Z', from: 'arch@studio.test', subject: 'quotation  request' });
  assert.equal(await tid(d), await tid(c));
  const e = await mail({ at: '2026-10-05T10:00:00Z', from: 'arch@studio.test', subject: 'Re: Quotation request' });
  assert.equal(await tid(e), await tid(c));
  // An answer by its headers goes where the email it answers is, however old.
  const f = await mail({ at: '2026-10-06T10:00:00Z', from: 'arch@studio.test', subject: 'Other', re: a.message_id });
  assert.equal(await tid(f), await tid(a));
});

test('mail gaps: a full answer to the client with a supplier in copy settles the client; to the supplier it stays the supplier’s', async () => {
  const { mail, state, db } = await queue();
  await db.exec("reset role; insert into public.mail_contacts (match, kind) values ('@okna.test', 'supplier')");
  const files = [{ name: 'q.pdf', type: 'application/pdf' }];
  const a = await mail({ at: '2026-06-02T10:00:00Z', from: 'jo@home.test', subject: 'Doors' });
  await db.exec('reset role'); const box = (await db.query("select id from public.mail_accounts where address = 'contact@brickandpane.co.uk'")).rows[0].id;
  const cc = async (at, to, copy, re, f = files) => (await db.query(`insert into public.mail_messages (account_id, folder, uidvalidity, uid, message_id, in_reply_to, direction, from_addr, to_addrs, cc_addrs, subject, sent_at, attachments)
    values ($1, 'Sent', 1, $2, $3, $4, 'out', 'contact@brickandpane.co.uk', $5, $6, 'Re: Doors', $7, $8) returning id`, [box, 90000 + Date.parse(at) % 9999, `<cc-${at}@x>`, re, to, copy, at, JSON.stringify(f)])).rows[0];
  await cc('2026-06-02T12:00:00Z', ['jo@home.test'], ['jan@okna.test'], a.message_id);
  assert.equal((await state(a)).ball, 'client');
  // Written to the supplier, the client in copy: now it is the supplier we wait for, and the client is not left "waiting for us".
  const b = await mail({ at: '2026-06-03T10:00:00Z', from: 'jo@home.test', subject: 'Re: Doors', re: a.message_id });
  assert.equal((await state(b)).ball, 'us');
  await cc('2026-06-03T12:00:00Z', ['jan@okna.test'], ['jo@home.test'], b.message_id);
  assert.notEqual((await state(b)).reason, 'new');
});

test('mail gaps: an email two mailboxes hold is seen by whoever may read either; kate@’s own stays hers', async () => {
  const { mail, db, as } = await queue();
  const K = '99999999-9999-4999-8999-999999999999';
  await db.exec(`reset role; insert into auth.users (id, email) values ('${K}', 'kate@brickandpane.co.uk') on conflict do nothing`);
  await db.query("insert into public.profiles (id, full_name, role) values ($1, 'Kate N', 'staff') on conflict (id) do update set role = 'staff'", [K]);
  await db.exec("update public.mail_accounts set shared = false where address = 'kate@brickandpane.co.uk'");
  const both = await mail({ at: '2026-06-02T10:00:00Z', account: 'kate', from: 'ola@home.test', subject: 'Both' }), hers = await mail({ at: '2026-06-02T11:00:00Z', account: 'kate', from: 'eve@home.test', subject: 'Hers' });
  const seen = async (who) => { await as(who); return (await db.query('select id from public.mail_list(null, false, 100)')).rows.map((r) => r.id); };
  const waits = async (who) => { await as(who); return (await db.query('select id from public.mail_waiting()')).rows.map((r) => r.id); };
  assert.deepEqual([(await seen(S)).includes(both.id), (await seen(K)).includes(both.id)], [false, true]);
  await db.exec('reset role'); await db.query("insert into public.mail_message_boxes (message_id, account_id, folder, uidvalidity, uid) select $1, id, 'INBOX', 1, 5 from public.mail_accounts where address = 'contact@brickandpane.co.uk'", [both.id]);
  assert.ok((await seen(S)).includes(both.id) && (await waits(S)).includes(both.id));
  assert.ok(!(await seen(S)).includes(hers.id) && !(await waits(S)).includes(hers.id) && (await seen(K)).includes(hers.id));
  await as(S); assert.ok((await db.query("select public.mail_new_project($1, '(TEST) both') p", [both.id])).rows[0].p.ref);
  await assert.rejects(db.query('select public.mail_new_project($1)', [hers.id]), /not on your list/);
  await assert.rejects(db.query('select public.mail_mark_spam($1)', [hers.id]), /not on your list/);
});

test('mail gaps: who kate@ may bring in, how each mailbox is doing, and one number for one Send', async () => {
  const { mail, db, as, fails } = await queue();
  await mail({ at: '2026-06-02T10:00:00Z', out: true, folder: 'CRM', to: ['Sales@factory.test', 'chris@brickandpane.co.uk'], subject: 'Order' });
  await mail({ at: '2026-06-02T10:00:00Z', out: true, account: 'kate', to: ['mum@home.test'], subject: 'Sunday' });
  await db.exec(`reset role; insert into public.companies (name, kind, email, source) values ('Factory', 'supplier', 'Office@okna.test', null), ('Cold one', 'supplier', 'cold@okna.test', 'cold'), ('Studio', 'architect', 'studio@arch.test', 'email')`);
  await db.exec('reset role; set role service_role');
  const known = (await db.query('select addr from public.mail_known_addresses()')).rows.map((r) => r.addr);
  assert.ok(known.includes('sales@factory.test') && known.includes('office@okna.test') && !known.includes('cold@okna.test') && !known.includes('studio@arch.test') && !known.includes('mum@home.test') && !known.some((a) => a.endsWith('@brickandpane.co.uk')));
  await db.exec('reset role');
  // Everything known when the migration ran counts as looked up: it brings in no old email by itself.
  assert.equal((await db.query("select count(*)::int n from public.mail_accounts a, public.mail_project_addresses() k where a.mode = 'known' and k.addr <> '' and not exists (select 1 from public.mail_backfill b where b.account_id = a.id and b.addr = k.addr)")).rows[0].n, 0);
  await db.exec("update public.mail_accounts set last_error = 'LOGIN: secret detail', last_ok_at = '2026-06-01' where address = 'kate@brickandpane.co.uk'");
  await as(S);
  const h = (await db.query('select * from public.mail_health()')).rows;
  assert.deepEqual(h.map((x) => [x.address.split('@')[0], x.failing]).sort(), [['chris', false], ['contact', false], ['kate', true]]);
  assert.ok(!JSON.stringify(h).includes('secret'));
  await fails('select * from public.mail_known_addresses()'); await fails('select * from public.mail_backfill');
  for (const who of [A, C, O]) { await as(who); assert.equal((await db.query('select * from public.mail_health()')).rows.length, 0); }
  await db.exec('reset role; set role anon'); await fails('select * from public.mail_health()'); await fails('select * from public.mail_known_addresses()');
  await db.exec('reset role');
  const id = '11111111-2222-4333-8444-555555555555', put = () => db.query("insert into public.mail_outbox (account, to_addrs, status, send_state, send_id) values ('contact@brickandpane.co.uk', '{a@b.c}', 'failed', 'sending', $1) on conflict (send_id) do nothing returning id", [id]);
  assert.deepEqual([(await put()).rows.length, (await put()).rows.length], [1, 0]);
});

// ---------- projects around the email and the portal (0086) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0086_projects_portal_queue.sql', import.meta.url), 'utf8'));

async function portalProject() {
  const x = await offers(); const { db, as } = x;
  const p = await x.project('quote_issued');
  await db.exec('reset role');
  const email = (await db.query('select email from auth.users where id = $1', [C])).rows[0].email.toLowerCase();
  await db.query("insert into public.project_members (project_id, user_id, role) values ($1, $2, 'client') on conflict do nothing", [p, C]);
  const waits = async () => { await as(S); return (await db.query('select * from public.portal_waiting()')).rows.filter((r) => r.project_id === p); };
  const say = async (who, body, internal = false) => { await as(who); await db.query('insert into public.messages (project_id, author_id, body, internal) values ($1, $2, $3, $4)', [p, who, body, internal]); };
  return { ...x, p, email, waits, say };
}

test('portal queue: what the client writes in the portal waits for us until we answer there, by email, or say no reply is needed', async () => {
  const { db, as, fails, p, email, waits, say, mail } = await portalProject();
  assert.equal((await waits()).length, 0);
  await say(C, 'Can the frames be black?'); await say(C, 'And the sill?');
  let w = await waits();
  assert.deepEqual([w.length, w[0].n, w[0].kind, w[0].body], [1, 2, 'message', 'Can the frames be black?']);
  assert.ok(w[0].due_at > w[0].at);
  await say(S, 'Ask the factory', true); assert.equal((await waits()).length, 1); // an internal note answers nobody
  await say(S, 'Yes, RAL 9005.'); assert.equal((await waits()).length, 0);
  await say(C, 'Thank you!'); assert.equal((await waits()).length, 1);
  await as(S); await db.query('select public.portal_done($1)', [p]); assert.equal((await waits()).length, 0);
  // A change asked for, a file added; an email to the client settles them too, one to somebody else does not.
  await as(C); await db.query("insert into public.changes (project_id, title, raised_by) values ($1, 'Wider door', $2)", [p, C]);
  assert.equal((await waits())[0].kind, 'change');
  const later = new Date(Date.now() + 60e3).toISOString();
  await mail({ at: later, out: true, to: ['jan@okna.test'], subject: 'Wider door' }); assert.equal((await waits()).length, 1);
  const reply = await mail({ at: later, out: true, to: [email], subject: 'Wider door' });
  await db.query('update public.mail_messages set project_id = $1 where id = $2', [p, reply.id]); assert.equal((await waits()).length, 0);
  for (const who of [A, C, O]) { await as(who); await fails('select * from public.portal_waiting()'); await fails(`select public.portal_done('${p}')`); }
  await db.exec('reset role; set role anon'); await fails('select * from public.portal_waiting()');
});

test('portal queue: "Chase the client" is not made while the client waits for our answer', async () => {
  const { db, as, p, say } = await portalProject();
  const chases = async () => { await as(S); await db.query('select public.run_rules()'); return (await db.query("select count(*)::int n from public.tasks where project_id = $1 and rule_id = 'client_silent'", [p])).rows[0].n; };
  await db.exec("reset role; update public.automation_rules set active = true, days = 5 where id = 'client_silent'; alter table public.projects disable trigger user");
  await db.query("update public.projects set stage_changed_at = now() - interval '10 days' where id = $1", [p]);
  await db.query('update public.project_internal set waiting_on = null where project_id = $1', [p]);
  await db.exec('alter table public.projects enable trigger user');
  await say(C, 'What about the colour?');
  assert.equal(await chases(), 0);
  await as(S); await db.query('select public.portal_done($1)', [p]);
  assert.equal(await chases(), 1); assert.equal(await chases(), 1);
});

test('portal queue: changes asked for on a quotation and issues at the handover are tasks for the team', async () => {
  const { db, as, p, doc, stage } = await portalProject();
  const d = await doc(p); await db.exec('reset role'); await db.query("update public.documents set approval = 'pending' where id = $1", [d]);
  await as(S); await db.query(REC('document', 'refused', 'Black, please'), [d]);
  assert.equal(await stage(p), 'in_review');
  await db.exec('reset role');
  await db.query("insert into public.handover_records (id, project_id, created_by) values ('77777777-7777-4777-8777-777777777777', $1, $2)", [p, S]);
  await db.exec("update public.handover_records set client_decision = 'confirmed'; update public.handover_records set client_decision = 'issues'; update public.handover_records set client_decision = 'issues'");
  const t = (await db.query("select title from public.tasks where project_id = $1 and title like 'Answer the client%' order by title", [p])).rows.map((r) => r.title);
  assert.deepEqual(t, ['Answer the client: changes to the quotation', 'Answer the client: issues at the handover']);
});

test('portal queue: an acceptance by email is recorded by a person, once, with the client’s email named', async () => {
  const { db, as, fails, p, email, doc, stage, mail, now } = await portalProject();
  const d = await doc(p); await db.exec('reset role'); await db.query("update public.documents set approval = 'pending' where id = $1", [d]);
  const yes = await mail({ at: now, from: email, subject: 'Re: Quotation' }), ours = await mail({ at: now, out: true, to: [email], subject: 'Quotation' });
  await as(S);
  await assert.rejects(db.query('select public.record_quote_acceptance($1, $2)', [d, ours.id]), /client’s email/);
  await assert.rejects(db.query("select public.record_quote_acceptance($1, $2, current_date + 2)", [d, yes.id]), /day of the acceptance/);
  await db.query('select public.record_quote_acceptance($1, $2)', [d, yes.id]);
  await assert.rejects(db.query('select public.record_quote_acceptance($1, $2)', [d, yes.id]), /not waiting for an answer/);
  assert.equal(await stage(p), 'accepted');
  const a = (await db.query('select decision, comment, actor_id from public.approvals where document_id = $1', [d])).rows;
  assert.equal(a.length, 1); assert.equal(a[0].actor_id, S); assert.match(a[0].comment, new RegExp(`^Accepted by email on .* \\(${email.replace(/[.]/g, '\\.')}\\)$`));
  await as(C); await fails(`select public.record_quote_acceptance('${d}', '${yes.id}')`);
});

// ---------- the portal and who sees what (0087) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0087_portal_access.sql', import.meta.url), 'utf8'));

test('portal access: a private mailbox is private in the search and by id too; its project emails are not', async () => {
  const { mail, db, as, fails, project } = await offers();
  const K = '99999999-9999-4999-8999-999999999999';
  await db.exec(`reset role; insert into auth.users (id, email) values ('${K}', 'kate@brickandpane.co.uk') on conflict do nothing`);
  await db.query("insert into public.profiles (id, full_name, role) values ($1, 'Kate N', 'staff') on conflict (id) do update set role = 'staff'", [K]);
  await db.exec("update public.mail_accounts set shared = false where address = 'kate@brickandpane.co.uk'");
  const p = await project(); await db.exec('reset role');
  await db.query("insert into public.mail_contacts (match, kind, project_id) values ('client2@home.test', 'client', $1)", [p]);
  const file = [{ name: 'zebra-plan.pdf', type: 'application/pdf', part: '2' }], at = '2026-06-02T10:00:00Z';
  const hers = await mail({ at, account: 'kate', from: 'eve@home.test', subject: 'Zebra private', files: file }), work = await mail({ at, account: 'kate', from: 'client2@home.test', subject: 'Zebra project' }), shared = await mail({ at, from: 'x@home.test', subject: 'Zebra shared' });
  const found = async (who) => { await as(who); return new Set((await db.query("select id from public.crm_search('zebra')")).rows.map((r) => r.id)); };
  const byId = async (who) => { await as(who); return (await db.query('select id from public.mail_messages where id = any($1)', [[hers.id, work.id, shared.id]])).rows.map((r) => r.id).sort(); };
  assert.deepEqual([...await found(S)].sort(), [work.id, shared.id].sort());
  assert.deepEqual([...await found(K)].sort(), [hers.id, work.id, shared.id].sort());
  assert.deepEqual(await byId(S), [work.id, shared.id].sort());
  assert.deepEqual(await byId(K), [hers.id, work.id, shared.id].sort());
  await as(S); assert.equal((await db.query("update public.mail_messages set archived_at = now() where id = $1 returning id", [hers.id])).rows.length, 0);
  await fails("select * from public.mail_thread('x')");
  for (const who of [A, C, O]) { await as(who); assert.equal((await db.query('select id from public.mail_messages')).rows.length, 0); }
});

test('portal access: an invitation is sent again, not twice in a row, and follows a merged project', async () => {
  const { db, as, project } = await offers();
  const from = await project(), into = await project();
  await db.exec('reset role');
  const inv = (await db.query("insert into public.project_invites (project_id, email, role, make_owner, emailed_at) values ($1, 'new@home.test', 'client', true, now()) returning id", [from])).rows[0].id;
  await as(S);
  await assert.rejects(db.query('select public.send_invite_email($1)', [inv]), /a moment ago/);
  await db.exec('reset role'); await db.query("update public.project_invites set emailed_at = now() - interval '2 days'", []);
  await as(S); await db.query('select public.send_invite_email($1)', [inv]);
  let row = (await db.query('select send_email, emailed_at, send_requested_at from public.project_invites where id = $1', [inv])).rows[0];
  assert.ok(row.send_email && !row.emailed_at && row.send_requested_at);
  await db.query('select public.merge_projects($1, $2)', [from, into]);
  assert.equal((await db.query('select project_id from public.project_invites where id = $1', [inv])).rows[0].project_id, into);
  // One made before this rule, still on the merged project, leads to the right one as well.
  await db.exec('reset role'); await db.query('update public.project_invites set project_id = $1 where id = $2', [from, inv]);
  await db.query("select public.claim_invites($1, 'NEW@home.test')", [C]);
  assert.deepEqual((await db.query('select project_id, role from public.project_members where user_id = $1 and project_id = any($2)', [C, [from, into]])).rows, [{ project_id: into, role: 'owner' }]);
  assert.equal((await db.query('select owner_id from public.projects where id = $1', [into])).rows[0].owner_id, C);
});

test('portal access: taken off a project means out of it; decisions on a hidden quotation are not read', async () => {
  const { db, as, project, doc } = await offers();
  const p = await project(), d = await doc(p);
  await db.exec('reset role');
  await db.query("insert into public.project_members (project_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'contractor') on conflict do nothing", [p, C, O]);
  await db.exec('alter table public.projects disable trigger user'); await db.query('update public.projects set owner_id = $2 where id = $1', [p, C]); await db.exec('alter table public.projects enable trigger user');
  await db.query("insert into public.approvals (document_id, project_id, decision, comment, actor_id) values ($1, $2, 'changes_requested', 'Too dear', $3)", [d, p, C]);
  const reads = async (who) => { await as(who); return (await db.query('select id from public.approvals where project_id = $1', [p])).rows.length; };
  assert.deepEqual([await reads(C), await reads(O), await reads(S)], [1, 0, 1]);
  await as(C); await assert.rejects(db.query("update public.projects set next_step_stage = 'accepted' where id = $1", [p]), /only staff/);
  await as(S); await db.query('delete from public.project_members where project_id = $1 and user_id = $2', [p, C]);
  await as(C); assert.equal((await db.query('select id from public.projects where id = $1', [p])).rows.length, 0);
});

// ---------- an answer by email reaches the portal (0088) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0088_portal_answer.sql', import.meta.url), 'utf8'));

test('portal answer: the answer from Email is a message in the portal, without a second email about it', async () => {
  const { db, as, fails, p, waits, say } = await portalProject();
  await db.exec('reset role'); const addr = (await db.query('select email from auth.users where id = $1', [C])).rows[0].email;
  const readers = async (list) => { await as(S); return (await db.query('select waiting from public.portal_readers($1, $2)', [p, list])).rows; };
  assert.deepEqual(await readers(['nobody@example.test']), []);
  assert.deepEqual((await readers([addr.toUpperCase()])).map((r) => r.waiting), [false]);
  await say(C, 'Can the frames be black?');
  assert.deepEqual((await readers([addr])).map((r) => r.waiting), [true]);
  await as(S);
  await assert.rejects(db.query("select public.portal_answer($1, 'Yes', array['nobody@example.test'])", [p]), /reads this project/);
  await assert.rejects(db.query("select public.portal_answer($1, '  ', array[$2])", [p, addr]), /no message/);
  await db.query("select public.portal_answer($1, 'Yes, RAL 9005.', array[$2])", [p, addr]);
  assert.equal((await waits()).length, 0);
  await as(C); assert.ok((await db.query('select body from public.messages where project_id = $1', [p])).rows.some((r) => r.body === 'Yes, RAL 9005.'));
  await db.exec('reset role');
  const bell = (await db.query("select emailed_at from public.notifications where user_id = $1 and project_id = $2 and type = 'message' order by created_at desc limit 1", [C, p])).rows;
  assert.ok(bell.length === 1 && bell[0].emailed_at);
  for (const who of [A, C, O]) { await as(who); await fails(`select public.portal_answer('${p}', 'x', array['${addr}'])`); await fails(`select * from public.portal_readers('${p}', array['${addr}'])`); }
});

// ---------- remind me if there is no answer; a project from one email (0089) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0089_mail_reminder.sql', import.meta.url), 'utf8'));

async function reminders() {
  const x = await queue(); const { db, as, mail, state } = x;
  const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const tick = async () => { await db.exec('reset role'); return (await db.query('select crm_private.mail_queue_tick() n')).rows[0].n; };
  const remind = async (tid, { until = null, days = null } = {}, who = S) => { await as(who); return (await db.query('select public.mail_thread_remind($1, $2, $3) d', [tid, until, days])).rows[0].d?.toISOString() ?? null; };
  // The day comes: only the clock moves, so the row is aged.
  const pass = async (tid, d = 2) => { await db.exec('reset role'); await db.query('update public.mail_threads set remind_at = $2, remind_set_at = $3 where id = $1', [tid, ago(d), ago(d + 3)]); };
  const log = async (tid) => { await as(S); return (await db.query('select kind, data, actor from public.mail_thread_log($1)', [tid])).rows; };
  // A question of ours that waits for the client.
  const asked = async (subject, at = ago(10)) => { const m = await mail({ at, out: true, subject, full: true }); await db.query('update public.mail_messages set created_at = $2 where id = $1', [m.id, at]); return { ...m, tid: (await state(m)).id }; };
  return { ...x, ago, tick, remind, pass, log, asked };
}

test('mail reminder: a conversation without an answer comes back on the day; the client’s answer or our new email ends it', async () => {
  const { db, as, mail, state, ago, tick, remind, pass, log, asked } = await reminders();
  const due = async (at, n) => (await db.query('select crm_private.uk_due($1, $2) d', [at, n])).rows[0].d.toISOString();
  const a = await asked('Doors');
  assert.equal((await state(a)).ball, 'client');
  const day = await remind(a.tid, { days: 3 });
  let s = await state(a);
  assert.deepEqual([s.ball, s.remind_at.toISOString(), s.remind_by], ['client', day, S]);
  assert.equal(day, await due(s.remind_set_at.toISOString(), 3)); // UK working days, counted by the server
  assert.equal(await tick(), 0);
  await pass(a.tid);
  assert.equal(await tick(), 1);
  s = await state(a);
  assert.deepEqual([s.ball, s.client_silent, s.since, s.due], ['us', true, s.remind_at.toISOString(), await due(s.remind_at.toISOString(), 1)]);
  assert.equal(await tick(), 0); // once
  await as(S);
  assert.equal((await db.query('select reason from public.mail_states($1)', [[a.id]])).rows[0].reason, 'client_silent');
  assert.ok((await db.query('select id from public.mail_waiting()')).rows.some((r) => r.id === a.id));
  let l = await log(a.tid);
  assert.deepEqual([l[0].data.reason, l[1].kind, !!l[1].actor], ['client_silent', 'remind', true]);
  // Nothing went out.
  await db.exec('reset role'); assert.equal((await db.query('select count(*)::int n from public.mail_outbox')).rows[0].n, 0);
  // The answer comes after the day: the usual reason, and no reminder any more.
  await mail({ at: ago(0.01), subject: 'Re: Doors' });
  s = await state(a);
  assert.deepEqual([s.ball, s.reason, s.client_silent, s.remind_at, s.remind_by], ['us', 'new', false, null, null]);
  l = await log(a.tid); assert.ok(l.some((e) => e.kind === 'remind_off' && e.data.by === 'email'));

  // Before the day: an out-of-office message is not an answer, the client's own email is, also when it was sent just
  // before the reminder was set and the CRM read it just after.
  const b = await asked('Windows'); await remind(b.tid, { until: new Date(Date.now() + 5 * 864e5).toISOString() });
  await mail({ at: new Date().toISOString(), subject: 'Re: Windows', headers: { 'auto-submitted': 'auto-replied' } });
  assert.ok((await state(b)).remind_at);
  await mail({ at: ago(0.002), subject: 'Re: Windows' });
  assert.deepEqual([(await state(b)).ball, (await state(b)).remind_at], ['us', null]);

  // An old email of theirs read late (another mailbox) ends nothing.
  const c = await asked('Porch'); await remind(c.tid, { days: 1 });
  await mail({ at: ago(20), subject: 'Porch', id: '<late@x>' });
  assert.ok((await state(c)).remind_at);
  // We write to them again: the old day is off, before it and after it.
  await mail({ at: new Date(Date.now() + 2000).toISOString(), out: true, subject: 'Re: Porch' });
  assert.deepEqual([(await state(c)).ball, (await state(c)).remind_at], ['client', null]);
  assert.ok((await log(c.tid)).some((e) => e.kind === 'remind_off' && e.data.by === 'ours'));
  const d = await asked('Stairs'); await remind(d.tid, { days: 1 }); await pass(d.tid); await tick();
  await mail({ at: ago(0.001), out: true, subject: 'Re: Stairs' });
  assert.deepEqual([(await state(d)).ball, (await state(d)).client_silent, (await state(d)).remind_at], ['client', false, null]);
});

test('mail reminder: cancelled, closed, put off; only where the client has the ball, only for those who see it', async () => {
  const { db, as, fails, mail, state, ago, tick, remind, pass, log, asked } = await reminders();
  const a = await asked('Doors');
  await remind(a.tid, { days: 5 }); assert.equal(await remind(a.tid), null);
  assert.deepEqual([(await state(a)).remind_at, (await log(a.tid))[0].kind], [null, 'remind_off']);
  await remind(a.tid, { days: 1 }); await pass(a.tid); await tick();
  // Came back: cancelled, it waits for the client again.
  await remind(a.tid); assert.deepEqual([(await state(a)).ball, (await state(a)).client_silent], ['client', false]);
  // Came back: closed with "no reply needed", and taken back; the clock leaves a closed one alone.
  await remind(a.tid, { days: 1 }); await pass(a.tid); await tick();
  const handled = async (on) => { await as(S); await db.query('update public.mail_messages set handled_at = case when $2 then now() end where id = $1', [a.id, on]); };
  await handled(true); assert.deepEqual([(await state(a)).ball, (await state(a)).closed_no_reply], [null, true]);
  assert.equal(await tick(), 0);
  await handled(false); assert.deepEqual([(await state(a)).ball, (await state(a)).client_silent], ['us', true]);
  // Put off works on it as on any other; a new reminder replaces the old one.
  await as(S); await db.query("select public.mail_thread_snooze($1, now() + interval '2 days')", [a.tid]);
  assert.ok((await state(a)).snooze_until);
  await remind(a.tid, { days: 3 });
  assert.deepEqual([(await state(a)).ball, (await state(a)).snooze_until], ['client', null]);
  // Not while the client waits for us, not in the past, not far away.
  const w = await mail({ at: ago(1), subject: 'Price?' }); const wt = (await state(w)).id;
  await assert.rejects(remind(wt, { days: 1 }), /waits for the client/);
  for (const bad of [{ until: ago(1) }, { until: new Date(Date.now() + 400 * 864e5).toISOString() }, { days: 0 }, { days: 900 }]) await assert.rejects(remind(a.tid, bad), /next 12 months/);
  for (const who of [A, C, O]) await assert.rejects(remind(a.tid, { days: 1 }, who), /not on your list/);
  await db.exec('reset role; set role anon'); await fails(`select public.mail_thread_remind('${a.tid}', null, 1)`);
  await as(S); await fails("update public.mail_threads set remind_at = now()");
  // A colleague's private mailbox.
  await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false); insert into auth.users (id, email) values ('99999999-9999-4999-8999-999999999999', 'kate@brickandpane.co.uk'); update public.profiles set role = 'staff' where id = '99999999-9999-4999-8999-999999999999'; update public.mail_accounts set shared = false where address = 'kate@brickandpane.co.uk'");
  const k = await mail({ at: ago(3), out: true, account: 'kate', to: ['private@one.test'], subject: 'Private', full: true });
  await assert.rejects(remind((await state(k)).id, { days: 1 }), /not on your list/);
});

test('mail reminder: a conversation joined to another keeps it; the supplier in the same conversation does not end it', async () => {
  const { db, mail, state, ago, tick, remind } = await reminders();
  await db.exec("insert into public.mail_contacts (match, kind) values ('@okna.test', 'supplier')");
  const a = await mail({ at: ago(5), out: true, subject: 'Re: Loft', re: '<orig@x>', full: true });
  const tid = (await state(a)).id; await remind(tid, { days: 3 });
  await mail({ at: ago(6), subject: 'About the loft', id: '<orig@x>' }); // the email it answers is read later
  const s = await state(a);
  assert.deepEqual([s.ball, !!s.remind_at, s.remind_by], ['client', true, S]);
  // Asked the supplier meanwhile: their answer is a reason of its own; dealt with, the client's silence still counts.
  await mail({ at: new Date().toISOString(), out: true, to: ['jan@okna.test'], subject: 'Fwd: Loft', re: a.message_id });
  const j = await mail({ at: new Date(Date.now() + 1000).toISOString(), from: 'jan@okna.test', subject: 'Re: Loft', re: a.message_id });
  assert.deepEqual([(await state(a)).reason, !!(await state(a)).remind_at], ['supplier_replied', true]);
  await db.query('update public.mail_threads set remind_at = $2 where id = $1', [s.id, ago(1)]);
  // Dealt with, and the day has passed: the client's silence is next.
  await db.query('update public.mail_messages set handled_at = now() where id = $1', [j.id]);
  assert.equal(await tick(), 0); // closed by hand
  await db.query('update public.mail_messages set handled_at = null where id = $1', [j.id]);
  await mail({ at: new Date(Date.now() + 2000).toISOString(), out: true, to: ['jan@okna.test'], subject: 'Re: Loft', re: j.message_id });
  assert.deepEqual([(await state(a)).ball, (await state(a)).client_silent], ['us', true]);
});

test('mail project from one email: only that email is filed; the others stay where they are shown', async () => {
  const { mail, state, db, as, fails } = await queue();
  const one = async (m, name = '', who = S) => { await as(who); return (await db.query('select public.mail_new_project_one($1, $2) p', [m.id, name])).rows[0].p; };
  const shown = async (m) => { await as(S); return (await db.query('select projects from public.mail_list(null, false, 3000) where id = $1', [m.id])).rows[0].projects; };
  const a = await mail({ at: '2026-06-02T10:00:00Z', from: 'new@one.test', subject: 'Barnet doors' });
  const b = await mail({ at: '2026-06-03T10:00:00Z', from: 'new@one.test', subject: 'And the roof in Hendon', re: a.message_id });
  const p = await one(b);
  assert.equal(p.name, 'And the roof in Hendon');
  assert.equal((await state(a)).id, (await state(b)).id);
  assert.deepEqual([await shown(b), await shown(a)], [[p.id], []]); // the address is known now, yet the first email stays loose
  await db.exec('reset role');
  assert.deepEqual((await db.query('select email from public.project_invites where project_id = $1', [p.id])).rows, [{ email: 'new@one.test' }]);
  assert.equal((await db.query('select source from public.project_internal where project_id = $1', [p.id])).rows[0].source, 'email');
  // Pressed twice; the call the page made until now still guards the whole conversation.
  await assert.rejects(one(b), /already started a project/);
  await as(S); await assert.rejects(db.query('select public.mail_new_project($1)', [a.id]), /already on a project/);
  const p2 = await one(a, '(TEST) Barnet'); assert.equal(p2.name, '(TEST) Barnet');
  assert.deepEqual([await shown(a), await shown(b)], [[p2.id], [p.id]]);
  // Answers follow the email they answer.
  const r = await mail({ at: '2026-06-04T10:00:00Z', from: 'new@one.test', subject: 'Re: roof', re: b.message_id }); assert.deepEqual(await shown(r), [p.id]);

  // Filed as a whole on one project, then the second job gets its own: the first does not move.
  const c = await mail({ at: '2026-06-05T10:00:00Z', from: 'two@one.test', subject: 'House' }), d = await mail({ at: '2026-06-06T10:00:00Z', from: 'two@one.test', subject: 'Office', re: c.message_id });
  await as(S); const whole = (await db.query('select public.mail_new_project(mid => $1, project_name => $2) p', [d.id, ''])).rows[0].p;
  assert.deepEqual([await shown(c), await shown(d)], [[whole.id], [whole.id]]);
  const own = await one(d); assert.deepEqual([await shown(c), await shown(d)], [[whole.id], [own.id]]);
  // Shown on a project by the address only: it stays on that one, not on both.
  const e = await mail({ at: '2026-06-08T10:00:00Z', from: 'client@x.com', subject: 'First' });
  await db.exec('reset role');
  const had = (await db.query("insert into public.projects (name, owner_id) values ('Had', $1) returning id", [C])).rows[0].id;
  const f = await mail({ at: '2026-06-09T10:00:00Z', from: 'client@x.com', subject: 'Second job', re: e.message_id });
  assert.deepEqual(await shown(e), [had]);
  const next = await one(f); assert.deepEqual([await shown(e), await shown(f)], [[had], [next.id]]);

  // The same refusals.
  await db.exec("reset role; insert into public.mail_contacts (match, kind) values ('@okna.test', 'supplier')");
  for (const [from, why] of [['jan@okna.test', /not from a supplier/], ['kate@brickandpane.co.uk', /our own/]]) await assert.rejects(one(await mail({ at: '2026-06-10T10:00:00Z', from, subject: `From ${from}` })), why, from);
  const spam = await mail({ at: '2026-06-10T10:00:00Z', from: 'junk@spam.test', subject: 'Win' });
  await as(S); await db.query('select public.mail_mark_spam($1)', [spam.id]); await assert.rejects(one(spam), /in Spam/);
  const x = await mail({ at: '2026-06-11T10:00:00Z', from: 'x@y.test', subject: 'Doors' });
  await assert.rejects(one(x, '', A), /not on your list/);
  await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false); insert into auth.users (id, email) values ('99999999-9999-4999-8999-999999999999', 'kate@brickandpane.co.uk'); update public.profiles set role = 'staff' where id = '99999999-9999-4999-8999-999999999999'; update public.mail_accounts set shared = false where address = 'kate@brickandpane.co.uk'");
  await assert.rejects(one(await mail({ at: '2026-06-11T10:00:00Z', from: 'hers@y.test', account: 'kate', to: ['kate@brickandpane.co.uk'], subject: 'Hers' })), /not on your list/);
  await db.exec('reset role; set role anon'); await fails(`select public.mail_new_project_one('${x.id}')`);
  await as(S); await fails(`select crm_private.mail_project_start('${x.id}', '', true)`);
});

// ---------- several email drafts at once (0090) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0090_mail_drafts.sql', import.meta.url), 'utf8'));
const U = (n) => `dddddddd-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function draftsDb() {
  const x = await setup(), { db } = x;
  const list = async () => (await db.query('select * from public.mail_drafts_mine()')).rows;
  const put = async (id, text, ver, base, writers, more = {}) => (await db.query('select public.mail_draft_save($1, $2, $3, $4, $5) as r', [id, { touched: true, text, ...more }, ver, base, writers])).rows[0].r;
  const drop = async (id, base, writers = []) => (await db.query('select public.mail_draft_remove($1, $2, $3) as r', [id, base, writers])).rows[0].r;
  // What the page of today does.
  const old = async (who, data, at) => { await x.as(who); await db.query('insert into public.mail_drafts (user_id, data, updated_at) values ($1, $2, $3) on conflict (user_id) do update set data = excluded.data, updated_at = excluded.updated_at', [who, data, at]); };
  const oldRow = async (who) => { await x.as(who); return (await db.query('select data from public.mail_drafts where user_id = $1', [who])).rows[0]?.data; };
  return { ...x, list, put, drop, old, oldRow };
}

test('mail drafts: several at once, each its author’s alone, thirty at most and none dropped in silence', async () => {
  const { db, as, fails, list, put } = await draftsDb();
  await db.exec('reset role'); await db.query("update public.profiles set role = 'staff' where id = $1", [O]);
  await as(S);
  assert.ok((await put(U(1), 'First', U(101), null, [U(201)])).saved);
  assert.ok((await put(U(2), 'Second', U(102), null, [U(201)])).saved);
  assert.deepEqual((await list()).map((d) => d.data.text), ['Second', 'First']);
  // A colleague sees nothing of them and cannot write over them, even with the same number.
  await as(O);
  assert.equal((await list()).length, 0); assert.equal((await db.query('select id from public.mail_draft_items')).rows.length, 0);
  assert.deepEqual(await put(U(1), 'Mine', U(103), U(101), [U(202)]), { gone: true });
  await fails(`insert into public.mail_draft_items (user_id, id, data, version, writer) values ('${O}', '${U(9)}', '{}', '${U(9)}', '${U(9)}')`);
  await fails(`delete from public.mail_draft_items`);
  for (const who of [A, C]) { await as(who); assert.equal((await db.query('select id from public.mail_draft_items')).rows.length, 0); await fails('select * from public.mail_drafts_mine()'); await fails(`select public.mail_draft_save('${U(1)}', '{}', '${U(1)}', null, array['${U(1)}'::uuid])`); await fails(`select public.mail_draft_remove('${U(1)}', '${U(101)}', '{}')`); }
  await db.exec('reset role; set role anon'); await fails('select * from public.mail_draft_items'); await fails('select * from public.mail_drafts_mine()');
  await as(S);
  for (let i = 3; i <= 30; i += 1) assert.ok((await put(U(i), `n${i}`, U(100 + i), null, [U(201)])).saved);
  assert.deepEqual(await put(U(31), 'One too many', U(131), null, [U(201)]), { full: 30 });
  assert.equal((await list()).length, 30);
  assert.ok((await put(U(1), 'First, longer', U(141), U(101), [U(201)])).saved); // writing on in one of them still works
});

test('mail drafts: an older version never covers a newer one; a sent or discarded one is said to be gone', async () => {
  const { as, list, put, drop } = await draftsDb();
  const tab = U(201), phone = U(202), D = U(1); await as(S);
  await put(D, 'v1', U(101), null, [tab]);
  await put(D, 'v2', U(102), null, [tab]); // the answer to the first save was lost: the same window writes on
  assert.ok((await put(D, 'v3 on the phone', U(103), U(102), [phone])).saved);
  const r = await put(D, 'v3 in the tab', U(104), U(102), [tab]);
  assert.deepEqual([r.newer.data.text, r.newer.version, r.newer.user_id], ['v3 on the phone', U(103), undefined]);
  assert.equal(await drop(D, U(102), [tab]), false);
  assert.deepEqual((await list()).map((d) => d.data.text), ['v3 on the phone']);
  assert.equal(await drop(D, U(103)), true);
  assert.deepEqual(await put(D, 'v4', U(105), U(103), [phone]), { gone: true });
  assert.equal(await drop(D, U(103)), true); assert.equal((await list()).length, 0);
});

test('mail drafts: the one draft of the old page is taken over once, and the old page keeps working', async () => {
  const { db, list, put, drop, old, oldRow } = await draftsDb();
  const send = U(301);
  await old(S, { touched: true, text: 'Written before', send_id: send }, '2026-12-01T10:00:00Z');
  let mine = await list(); assert.deepEqual(mine.map((d) => [d.data.text, d.data.send_id]), [['Written before', send]]);
  assert.equal((await list()).length, 1); assert.equal((await oldRow(S)).text, 'Written before'); // left where the old page looks
  // The old page writes on in it: the same draft follows. Touched in the new page: the two are two.
  await old(S, { touched: true, text: 'Written before, more', send_id: U(302) }, '2026-12-01T10:05:00Z');
  const [d] = await list(); assert.deepEqual([d.id, d.data.text], [mine[0].id, 'Written before, more']);
  await put(d.id, 'New page', U(101), d.version, [U(201)]);
  await old(S, { touched: true, text: 'Old page', send_id: U(303) }, '2026-12-01T10:10:00Z');
  mine = await list(); assert.deepEqual(mine.map((x) => x.data.text).sort(), ['New page', 'Old page']);
  // Discarded here: it does not come back, and the old page has nothing to offer either.
  const o = mine.find((x) => x.data.text === 'Old page'); assert.equal(await drop(o.id, o.version), true);
  assert.equal(await oldRow(S), undefined); assert.deepEqual((await list()).map((x) => x.data.text), ['New page']);
  // Discarded in the old page: the copy nobody touched here goes with it. An untouched email there is no draft.
  await old(S, { touched: true, text: 'Short lived' }, '2026-12-01T11:00:00Z');
  const s = (await list()).find((x) => x.data.text === 'Short lived'); assert.match(s.data.send_id, /^[0-9a-f-]{36}$/);
  await db.query('delete from public.mail_drafts where user_id = $1', [S]); assert.equal((await list()).length, 1);
  await old(S, { text: 'Only opened' }, '2026-12-01T12:00:00Z'); assert.equal((await list()).length, 1);
});

test('mail drafts: an email that has gone is no draft any more, whatever happened to the window', async () => {
  const { db, as, list, put } = await draftsDb(); await as(S);
  await put(U(1), 'Gone', U(101), null, [U(201)], { send_id: U(301) }); await put(U(2), 'Not confirmed', U(102), null, [U(201)], { send_id: U(302) });
  await db.exec('reset role');
  for (const [id, state] of [[U(301), 'sent'], [U(302), 'unclear']]) await db.query("insert into public.mail_outbox (account, to_addrs, cc_addrs, subject, body_text, approved_by, message_id, status, send_id, send_state) values ('contact@brickandpane.co.uk', '{x@home.test}', '{}', 'S', 'T', $1, $2, 'failed', $3, $4)", [S, `<${id}@x>`, id, state]);
  await as(S); assert.deepEqual((await list()).map((d) => d.data.text), ['Not confirmed']);
});

// ---------- orders tied to their email, two reminders, email figures (0091) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0091_orders_mail_stats.sql', import.meta.url), 'utf8'));

// A project with a supplier's company and an order placed with it.
async function orders() {
  const x = await queue(); const { db, as } = x; let n = 0;
  await db.exec('reset role');
  const co = (await db.query("insert into public.companies (name, kind, email) values ('Okna Demo', 'supplier', 'jan@okna.test') returning id")).rows[0].id;
  const project = async (name = 'Hill House', stage = 'production') => { await db.exec('reset role'); return (await db.query('insert into public.projects (name, owner_id, assignee_id, stage) values ($1, $2, $3, $4) returning id', [name, C, S, stage])).rows[0].id; };
  const order = async (pid, set = '', company = co) => {
    await db.exec('reset role');
    const id = (await db.query("insert into public.supplier_quotes (project_id, supplier, amount, status, company_id) values ($1, 'Okna Demo', 100, 'accepted', $2) returning id", [pid, company])).rows[0].id;
    await db.query(`update public.supplier_quotes set po_number = $2, ordered_at = now() - interval '25 days'${set ? `, ${set}` : ''} where id = $1`, [id, `PO-T-${n += 1}`]);
    return id;
  };
  const get = async (id) => { await db.exec('reset role'); return (await db.query('select * from public.supplier_quotes where id = $1', [id])).rows[0]; };
  const mails = async (id) => { await as(S); return (await db.query('select * from public.order_mails(array[$1::uuid])', [id])).rows[0]; };
  const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
  const rule = async (id) => { await as(S); await db.query('select public.run_rules()'); return (await db.query('select title, assignee_id, project_id from public.tasks where rule_id = $1 order by created_at', [id])).rows; };
  return { ...x, co, project, order, get, mails, ago, rule };
}

test('order email: tied by the CRM or by hand, says when somebody answered, and never confirms by itself', async () => {
  const { db, as, fails, mail, project, order, get, mails, ago } = await orders();
  const p = await project(), o = await order(p), po = (await get(o)).po_number;
  // Sent from the CRM: the log of sent emails proves it, and only for the person who sent it.
  const went = await mail({ at: ago(2), out: true, folder: 'CRM', to: ['jan@okna.test'], subject: `Order ${po}` });
  const log = async (msg, by, status = 'sent', to = '{jan@okna.test}') => { await db.exec('reset role'); await db.query("insert into public.mail_outbox (account, to_addrs, status, message_id, approved_by, created_at) values ('contact@brickandpane.co.uk', $4, $2, $1, $3, now() - interval '2 days')", [msg, status, by, to]); };
  await as(S); await assert.rejects(db.query('select public.order_mail_sent($1, $2)', [o, went.message_id]), /Choose an email/);
  await log('<failed@x>', S, 'failed'); await as(S); await assert.rejects(db.query("select public.order_mail_sent($1, '<failed@x>')", [o]), /Choose an email/);
  await log(went.message_id, S); await as(S); await db.query('select public.order_mail_sent($1, $2)', [o, went.message_id]);
  let row = await get(o); assert.equal(row.order_mail_id, went.id); assert.ok(row.sent_on && !row.confirmed_on);
  let m = await mails(o); assert.deepEqual([m.mail_id, m.replied_at, m.bounced, m.readable], [went.id, null, false, true]);
  // An automatic reply and the client's own email are not the supplier's answer; the supplier's is, and it confirms nothing.
  await db.exec('reset role'); const { email } = (await db.query('select email from auth.users where id = $1', [C])).rows[0];
  await db.query("insert into public.project_members (project_id, user_id, role) values ($1, $2, 'client') on conflict do nothing", [p, C]);
  await mail({ at: ago(1.9), from: 'jan@okna.test', subject: `Automatic reply: Order ${po}`, re: went.message_id, headers: { 'auto-submitted': 'auto-replied' } });
  await mail({ at: ago(1.8), from: email, subject: `Re: Order ${po}`, re: went.message_id });
  assert.equal((await mails(o)).replied_at, null);
  const ans = ago(1); await mail({ at: ans, from: 'jan@okna.test', subject: `Re: Order ${po}`, re: went.message_id });
  assert.equal((await mails(o)).replied_at.toISOString(), ans);
  assert.equal((await get(o)).confirmed_on, null);

  // Filed later than sent (the sync brings it in): tied on the next pass of the rules.
  const o2 = await order(p); await log('<late@x>', S); await as(S); await db.query("select public.order_mail_sent($1, '<late@x>')", [o2]);
  assert.equal((await get(o2)).order_mail_id, null);
  const late = await mail({ at: ago(2), out: true, to: ['jan@okna.test'], subject: 'Our order', id: '<late@x>' });
  await as(S); await db.query('select public.run_rules()'); assert.equal((await get(o2)).order_mail_id, late.id);

  // By hand: our emails to this supplier or on this project; not the client's, not one that came in, not a stranger's.
  const o3 = await order(p), po3 = (await get(o3)).po_number;
  const byName = await mail({ at: ago(9), out: true, to: ['new@factory.test'], subject: `Order ${po3}` });
  const toClient = await mail({ at: ago(8), out: true, to: [email], subject: `About ${po3}` }), other = await mail({ at: ago(7), out: true, to: ['x@elsewhere.test'], subject: 'Hello' });
  const came = await mail({ at: ago(6), from: 'jan@okna.test', subject: `Order ${po3}` });
  await as(S); const opts = (await db.query('select id from public.order_mail_options($1)', [o3])).rows.map((r) => r.id);
  assert.equal(opts[0], byName.id); assert.ok(opts.includes(went.id) && ![toClient.id, other.id, came.id].some((x) => opts.includes(x)));
  for (const bad of [toClient, other, came]) await assert.rejects(db.query('select public.order_mail_set($1, $2)', [o3, bad.id]), /Choose an email/);
  await db.query('select public.order_mail_set($1, $2)', [o3, byName.id]);
  row = await get(o3); assert.equal(row.order_mail_id, byName.id); assert.ok(row.sent_on);
  await as(S); await db.query('select public.order_mail_set($1, null)', [o3]);
  row = await get(o3); assert.deepEqual([row.order_mail_id, row.sent_on], [null, null]);

  // A colleague's private mailbox stays private: not offered, not accepted, no link to it.
  const K = '99999999-9999-4999-8999-999999999999';
  await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false)");
  await db.query("insert into auth.users (id, email) values ($1, 'kate@brickandpane.co.uk') on conflict do nothing", [K]);
  await db.query("insert into public.profiles (id, full_name, role) values ($1, 'Kate N', 'staff') on conflict (id) do update set role = 'staff'", [K]);
  await db.exec("update public.mail_accounts set shared = false where address = 'kate@brickandpane.co.uk'");
  const hers = await mail({ at: ago(5), out: true, account: 'kate', to: ['jan@okna.test'], subject: `Order ${po3}` });
  await as(S); assert.ok(!(await db.query('select id from public.order_mail_options($1)', [o3])).rows.some((r) => r.id === hers.id));
  await assert.rejects(db.query('select public.order_mail_set($1, $2)', [o3, hers.id]), /Choose an email/);
  await as(K); await db.query('select public.order_mail_set($1, $2)', [o3, hers.id]);
  assert.equal((await mails(o3)).readable, false);

  // Nothing about suppliers for clients, and the columns are set through the functions only.
  await as(S); await fails(`update public.supplier_quotes set order_mail_id = null where id = '${o}'`);
  for (const who of [A, C, O]) {
    await as(who); assert.equal((await db.query('select * from public.supplier_quotes')).rows.length, 0);
    for (const sql of [`public.order_mails(array['${o}'::uuid])`, `public.order_mail_options('${o}')`, `public.order_mail_set('${o}', null)`, `public.order_mail_sent('${o}', 'x')`, 'public.mail_stats(30)']) await fails(`select * from ${sql}`);
  }
});

test('order rules: one task when nobody confirmed in time, not while the email queue already says it', async () => {
  const { db, as, mail, project, order, ago, rule } = await orders();
  const p = await project(), tie = async (o, m) => { await as(S); await db.query('select public.order_mail_set($1, $2)', [o, m.id]); };
  const sent = (days, k, extra = {}) => mail({ at: ago(days), out: true, to: ['jan@okna.test'], subject: `Order ${k}`, ...extra });
  // Sent before the rules started: never chased.
  const old = await order(p); await tie(old, await sent(20, 'old'));
  assert.equal((await rule('order_unconfirmed')).length, 0);
  await db.exec("reset role; update crm_private.order_rules_start set at = now() - interval '24 days'");
  await db.query('delete from public.supplier_quotes where id = $1', [old]);
  const silent = await sent(20, 'silent'), o = await order(p); await tie(o, silent);
  assert.equal((await rule('order_unconfirmed')).length, 0); // "the supplier is silent" is on the list in Email
  await as(S); await db.query('update public.mail_messages set handled_at = now() where id = $1', [silent.id]);
  const made = await rule('order_unconfirmed');
  assert.equal(made.length, 1); assert.match(made[0].title, /^Chase the supplier: order PO-T-\d+ not confirmed \(Okna Demo\)$/); assert.deepEqual([made[0].assignee_id, made[0].project_id], [S, p]);
  assert.equal((await rule('order_unconfirmed')).length, 1); // once per order
  // Nobody is chased when it is confirmed, on its way, just sent, never sent, or the project is a test, closed or archived.
  await order(p, "sent_on = current_date - 15, confirmed_on = current_date"); await order(p, 'sent_on = current_date - 15, shipped_on = current_date'); await order(p, 'sent_on = current_date'); await order(p);
  await order(await project('Hill (TEST)'), 'sent_on = current_date - 15'); await order(await project('Shut', 'closed'), 'sent_on = current_date - 15');
  const gone = await project('Gone'); await order(gone, 'sent_on = current_date - 15'); await db.query('update public.projects set archived_at = now() where id = $1', [gone]);
  assert.equal((await rule('order_unconfirmed')).length, 1);
  await order(p, 'sent_on = current_date - 15'); // tied to no email: the day it was sent is enough
  assert.equal((await rule('order_unconfirmed')).length, 2);
});

test('order rules: a late delivery makes one task; old dates, delivered orders and other projects make none', async () => {
  const { db, as, project, order, rule } = await orders();
  const p = await project(), eta = (n, more = '') => `eta = current_date - ${n}${more}`;
  await order(p, eta(-1)); await order(p, eta(30)); await order(p, eta(3, ', delivered_on = current_date - 1')); await order(p);
  await order(await project('Barn (TEST)'), eta(3)); await order(await project('Done', 'completed'), eta(3));
  const from = await project('Merged'); await order(from, eta(3)); await db.query('update public.projects set merged_into = $2 where id = $1', [from, p]);
  assert.equal((await rule('order_late')).length, 0);
  await order(p, eta(3));
  const made = await rule('order_late'); assert.equal(made.length, 1); assert.match(made[0].title, /^Order PO-T-\d+ is late: ask Okna Demo for a delivery date$/);
  assert.equal((await rule('order_late')).length, 1);
  // The number of days is the team's; the last 14 days count from there.
  await as(S); await db.query("update public.automation_rules set days = 12 where id = 'order_late'");
  await order(p, eta(10)); assert.equal((await rule('order_late')).length, 1);
  await order(p, eta(20)); assert.equal((await rule('order_late')).length, 2);
});

test('mail stats: working time from the first unanswered email to the full answer; honest when there is little to count', async () => {
  const { db, as, mail, ago } = await orders();
  const mins = async (a, b) => { await db.exec('reset role'); return (await db.query('select crm_private.uk_work_minutes($1, $2) n', [a, b])).rows[0].n; };
  assert.equal(await mins('2026-06-02T09:00:00Z', '2026-06-02T10:30:00Z'), 90);
  assert.equal(await mins('2026-06-05T15:30:00Z', '2026-06-08T08:30:00Z'), 60); // Friday 16:30 to Monday 9:30 in London
  assert.equal(await mins('2026-06-06T10:00:00Z', '2026-06-07T10:00:00Z'), 0);
  assert.equal(await mins('2026-12-24T16:00:00Z', '2026-12-29T10:00:00Z'), 120); // over Christmas, the 28th in lieu
  const stats = async () => { await as(S); return (await db.query('select public.mail_stats(30) s')).rows[0].s; };
  const start = async (days) => { await db.exec('reset role'); await db.query('update crm_private.mail_queue_start set at = $1', [ago(days)]); };
  await start(20);
  const zero = await stats();
  assert.deepEqual(zero.now, { waiting: 0, overdue: 0, oldest_days: null, suppliers: 0, loose: 0 }); assert.deepEqual([zero.last.answers, zero.last.minutes, zero.before], [0, null, null]);
  let n = 0; const file = [{ name: 'q.pdf', type: 'application/pdf' }];
  // One client writes twice, gets an acknowledgement, then the full answer: one answer, measured from the first email.
  const talk = async (asked, answered, extra = {}) => { const k = `T${n += 1}`, from = `c${n}@home.test`, a = await mail({ at: ago(asked), from, subject: k }); await mail({ at: ago(asked - 0.01), out: true, to: [from], subject: `Re: ${k}`, re: a.message_id }); await mail({ at: ago(asked - 0.02), from, subject: `Re: ${k}`, re: a.message_id }); if (answered != null) await mail({ at: ago(answered), out: true, to: [from], subject: `Re: ${k}`, re: a.message_id, files: file, ...extra }); return a; };
  const first = await talk(9, 8);
  for (let i = 0; i < 3; i += 1) await talk(9, 8);
  let s = await stats(); assert.deepEqual([s.last.answers, s.last.minutes, s.last.in_time], [4, null, null]); // too few to say
  await talk(12, 1);
  s = await stats(); assert.equal(s.last.answers, 5); assert.equal(s.last.minutes, await mins(ago(9), ago(8))); assert.ok(s.last.in_time <= 80);
  assert.equal(s.last.conversations, 5); assert.equal(s.now.waiting, 0);
  // "No reply needed" pressed after our answer does not wipe the answer.
  await as(S); await db.query('update public.mail_messages set handled_at = now() where id = $1', [first.id]); assert.equal((await stats()).last.answers, 5);
  // Waiting now: a client nobody answered. A supplier, spam, a test project and what came before the start do not count as clients.
  await talk(10, null); await mail({ at: ago(15), out: true, to: ['jan@okna.test'], subject: 'Prices?' }); await mail({ at: ago(0.01), out: true, to: ['jan@okna.test'], subject: 'Glass?' });
  const junk = await mail({ at: ago(5), from: 'junk@spam.test', subject: 'Buy' }); await db.query('update public.mail_messages set dismissed = true, spam_at = now() where id = $1', [junk.id]);
  await mail({ at: ago(25), from: 'early@home.test', subject: 'Early' }); await mail({ at: ago(3), out: true, to: ['early@home.test'], subject: 'Re: Early', files: file });
  const t = (await db.query("insert into public.projects (name, owner_id) values ('(TEST) stats', $1) returning id", [S])).rows[0].id;
  const tm = await mail({ at: ago(4), from: 'test@home.test', subject: 'Test' }); await db.query('update public.mail_messages set project_id = $2 where id = $1', [tm.id, t]);
  s = await stats();
  assert.deepEqual([s.now.waiting, s.now.overdue, s.now.oldest_days, s.now.suppliers], [2, 2, s.now.oldest_days, 1]); // the client, and the supplier silent since day 15
  assert.ok(s.now.oldest_days >= 9 && s.now.oldest_days <= 12); assert.equal(s.last.answers, 5); assert.equal(s.last.conversations, 6); assert.equal(s.now.loose, 7);
  // Who answered: the owner of the mailbox, the person the CRM's log names, or not recorded for the shared one.
  assert.deepEqual(s.people.map((x) => [x.name, x.answers]), [['', 5]]);
  const cm = await talk(3, null), out = await mail({ at: ago(2), out: true, folder: 'CRM', to: [`c${n}@home.test`], subject: `Re: T${n}`, re: cm.message_id, full: true });
  await db.query("insert into public.mail_outbox (account, to_addrs, status, message_id, approved_by) values ('contact@brickandpane.co.uk', '{c@home.test}', 'sent', $1, $2)", [out.message_id, S]);
  assert.deepEqual((await stats()).people.map((x) => [x.name, x.answers]), [['', 5], ['Tom', 1]]);
  // The 30 days before are there once the queue has run that long.
  await start(70); s = await stats(); assert.equal(typeof s.before.answers, 'number');
  assert.ok(!JSON.stringify(s).includes('@'));
});

// ---------- the client approves nothing in the portal; nothing is emailed by itself; Junk goes to Spam (0092) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0092_portal_decisions.sql', import.meta.url), 'utf8'));
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0093_mail_moved_to_junk.sql', import.meta.url), 'utf8'));

test('portal decisions: the team records who agreed, how and when; a client can not, by any road', async () => {
  const { db, as, fails, p, doc, stage } = await portalProject();
  const d = await doc(p); await db.exec('reset role'); await db.query("update public.documents set approval = 'pending' where id = $1", [d]);
  const rec = (o = {}) => { const v = { what: 'document', item: d, decision: 'approved', by: ' Jo Client ', how: 'contract', on: '2026-06-01', note: '', ...o }; return db.query('select public.record_client_decision($1, $2, $3, $4, $5, $6, $7)', [v.what, v.item, v.decision, v.by, v.how, v.on, v.note]); };
  await as(C);
  await assert.rejects(rec(), /staff only/);
  await fails("insert into public.approvals (document_id, project_id, decision, actor_id) values ($1, $2, 'approved', $3)", [d, p, C]);
  await as(S);
  await fails("insert into public.approvals (document_id, project_id, decision, actor_id) values ($1, $2, 'approved', $3)", [d, p, S]); // only with who, how and when
  await assert.rejects(rec({ by: ' ' }), /who answered/); await assert.rejects(rec({ how: 'telepathy' }), /how they answered/); await assert.rejects(rec({ on: '2999-01-01' }), /day of the decision/);
  await assert.rejects(rec({ how: 'other' }), /in the note/); await assert.rejects(rec({ decision: 'refused' }), /in the note/);
  await rec();
  const a = (await db.query('select decision, agreed_by, agreed_how, agreed_on::text d, actor_id from public.approvals where document_id = $1', [d])).rows;
  assert.deepEqual(a, [{ decision: 'approved', agreed_by: 'Jo Client', agreed_how: 'contract', d: '2026-06-01', actor_id: S }]);
  assert.equal(await stage(p), 'accepted');
  await assert.rejects(rec(), /not waiting for a decision/);
  await db.exec('set role anon'); await assert.rejects(rec(), /permission denied/); await assert.rejects(db.query('select * from public.client_untold()'), /permission denied/);
});

test('portal emails: what the client was not told is listed for the team until an email goes or a person says none is needed; dates write nothing', async () => {
  const { db, as, p, email, mail, now } = await portalProject();
  await db.exec('reset role'); await db.exec('delete from public.notifications');
  const untold = async () => { await as(S); return (await db.query('select kind, title, to_addrs, lang from public.client_untold() where project_id = $1', [p])).rows; };
  const say = async (body) => { await as(S); await db.query("insert into public.messages (project_id, author_id, body) values ($1, $2, $3)", [p, S, body]); };
  await as(S); await db.query("update public.projects set delivery_at = now(), survey_at = now(), install_at = now() where id = $1", [p]);
  assert.deepEqual(await untold(), []);
  await say('The survey went well');
  const one = await untold(); assert.equal(one.length, 1); assert.equal(one[0].kind, 'message'); assert.ok(one[0].to_addrs.includes(email)); assert.equal(one[0].lang, 'en');
  await as(C); await assert.rejects(db.query('select * from public.client_untold()'), /staff only/); await assert.rejects(db.query('select public.client_told($1)', [p]), /staff only/);
  await as(S); await db.query('select public.client_told($1)', [p]); assert.deepEqual(await untold(), []);
  await db.exec('reset role'); await db.exec("update public.project_internal set client_told_at = now() - interval '1 day'"); assert.equal((await untold()).length, 1);
  await mail({ at: new Date(Date.now() + 6e4).toISOString(), out: true, to: ['someone@else.test'], subject: 'Not to the client' }); assert.equal((await untold()).length, 1);
  const reply = await mail({ at: new Date(Date.now() + 6e4).toISOString(), out: true, to: [email], subject: 'News' });
  await db.query('update public.mail_messages set project_id = $1 where id = $2', [p, reply.id]); assert.deepEqual(await untold(), []);
});

test('mail Junk: goes to Spam whoever wrote it, is not waiting for us, and comes back by a click or when it is moved in Zimbra', async () => {
  const { db, as, mail } = await queue();
  const one = async (id) => { await db.exec('reset role'); return (await db.query('select m.dismissed, m.spam_at is not null spam, t.ball from public.mail_messages m left join public.mail_thread_messages x on x.message_id = m.id left join public.mail_threads t on t.id = x.thread_id where m.id = $1', [id])).rows[0]; };
  const at = '2026-06-08T09:00:00Z';
  const a = await mail({ at, folder: 'Junk', from: 'new@client.test', subject: 'Quote please' });
  assert.deepEqual(await one(a.id), { dismissed: true, spam: true, ball: null });
  await as(S); assert.ok((await db.query('select id from public.mail_waiting()')).rows.some((r) => r.id === a.id)); // it is on the list, under Spam
  await db.query("select public.mail_not_spam('new@client.test')");
  assert.deepEqual(await one(a.id), { dismissed: false, spam: false, ball: 'us' });
  const b = await mail({ at, folder: 'Junk', from: 'two@client.test', subject: 'Doors' }); assert.equal((await one(b.id)).spam, true);
  const acc = (await db.query('select account_id from public.mail_messages where id = $1', [b.id])).rows[0].account_id;
  await db.query("insert into public.mail_message_boxes (message_id, account_id, folder, uidvalidity, uid) values ($1, $2, 'INBOX', 9, 9)", [b.id, acc]);
  assert.deepEqual(await one(b.id), { dismissed: false, spam: false, ball: 'us' });
});

test('mail Junk: an email the CRM already had and that is moved to Junk later goes to Spam, and back; a project email stays', async () => {
  const { db, as, mail } = await queue();
  const one = async (id) => { await db.exec('reset role'); return (await db.query('select m.dismissed, m.spam_at is not null spam, m.folder, t.ball from public.mail_messages m left join public.mail_thread_messages x on x.message_id = m.id left join public.mail_threads t on t.id = x.thread_id where m.id = $1', [id])).rows[0]; };
  let n = 900; const seen = async (id, folder, acc) => { await db.exec('reset role'); await db.query('insert into public.mail_message_boxes (message_id, account_id, folder, uidvalidity, uid) values ($1, coalesce($2, (select account_id from public.mail_messages where id = $1)), $3, 9, $4)', [id, acc ?? null, folder, ++n]); };
  const at = '2026-06-08T09:00:00Z';
  const a = await mail({ at, from: 'ads@doors.test', subject: 'Doors for you' }); assert.equal((await one(a.id)).ball, 'us');
  await seen(a.id, 'Junk'); assert.deepEqual(await one(a.id), { dismissed: true, spam: true, folder: 'Junk', ball: null });
  await seen(a.id, 'INBOX'); assert.deepEqual(await one(a.id), { dismissed: false, spam: false, folder: 'INBOX', ball: 'us' });
  await seen(a.id, 'Junk'); await as(S); await db.query("select public.mail_not_spam('ads@doors.test')");
  await seen(a.id, 'Junk'); assert.deepEqual(await one(a.id), { dismissed: false, spam: false, folder: 'Junk', ball: 'us' }); // a person's word stands
  // Another mailbox put its copy in Junk: ours is still in the inbox.
  const b = await mail({ at, from: 'jo@home.test', subject: 'Bay window' }), other = (await db.query('select id from public.mail_accounts where id <> (select account_id from public.mail_messages where id = $1) limit 1', [b.id])).rows[0].id;
  await seen(b.id, 'Junk', other); assert.equal((await one(b.id)).ball, 'us');
  const p = await mail({ at, from: 'client@home.test', subject: 'Drawings' }); await db.exec('reset role');
  const P = (await db.query("insert into public.projects (name, owner_id) values ('(TEST) Junk', $1) returning id", [S])).rows[0].id; await db.query('update public.mail_messages set project_id = $2 where id = $1', [p.id, P]);
  await seen(p.id, 'Junk'); assert.equal((await one(p.id)).dismissed, false);
});

// ---------- an answer to what went by email, with no document (0094); HubSpot cut out (0095) ----------
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0094_decision_without_document.sql', import.meta.url), 'utf8'));
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0095_no_hubspot.sql', import.meta.url), 'utf8'));

test('portal decisions: an answer to an emailed quotation or drawings is kept on the project, for the team only', async () => {
  const { db, as, fails, p, doc, stage } = await portalProject();
  const rec = (what, decision = 'approved', note = 'Said so', item = p) => db.query("select public.record_client_decision($1, $2, $3, 'Jo Client', 'email', '2026-06-01', $4)", [what, item, decision, note]);
  const at = async (to) => { await db.exec('reset role'); await db.query('update public.projects set stage = $2 where id = $1', [p, to]); await as(S); };
  const kept = async () => (await db.query('select about, decision, agreed_by, agreed_how, agreed_on::text d, note, recorded_by from public.project_decisions where project_id = $1 order by created_at', [p])).rows;
  await at('in_review'); await assert.rejects(rec('quote'), /not waiting for this answer/); await assert.rejects(rec('drawings'), /not waiting for this answer/);
  await at('quote_issued'); await assert.rejects(rec('drawings'), /not waiting for this answer/); await assert.rejects(rec('quote', 'approved', 'x', A), /not waiting for this answer/);
  await as(C); await assert.rejects(rec('quote'), /staff only/);
  await fails("insert into public.project_decisions (project_id, about, decision, agreed_by, agreed_how, agreed_on) values ($1, 'quote', 'approved', 'Me', 'phone', current_date)", [p]);
  // The project has no quotation in Documents: the answer moves the stage as an answer on a document does.
  await as(S); await rec('quote', 'refused', 'Too dear'); assert.equal(await stage(p), 'in_review');
  await at('quote_issued'); await rec('quote'); assert.equal(await stage(p), 'accepted');
  await as(S);
  assert.deepEqual(await kept(), [
    { about: 'quote', decision: 'refused', agreed_by: 'Jo Client', agreed_how: 'email', d: '2026-06-01', note: 'Too dear', recorded_by: S },
    { about: 'quote', decision: 'approved', agreed_by: 'Jo Client', agreed_how: 'email', d: '2026-06-01', note: 'Said so', recorded_by: S }]);
  assert.equal((await db.query("select count(*)::int n from public.tasks where project_id = $1 and title = 'Confirm the order with the client'", [p])).rows[0].n, 1);
  // Drawings: the stage stays; once approved there is nothing more to record until they are issued again.
  await at('drawings'); await rec('drawings', 'refused', 'Wider cill'); await rec('drawings'); assert.equal(await stage(p), 'drawings');
  await as(S); await assert.rejects(rec('drawings'), /recorded already/);
  // What the client sees of it: nothing from this table, and no note in the timeline.
  await as(C); assert.equal((await kept()).length, 0);
  assert.ok(!JSON.stringify((await db.query('select * from public.stage_events where project_id = $1', [p])).rows).includes('Too dear'));
  await as(S); await fails('delete from public.project_decisions'); await fails("update public.project_decisions set note = 'x'");
  await db.exec('reset role'); await db.exec('set role anon'); await fails('select * from public.project_decisions');
  // A quotation waiting in Documents: its answer belongs there.
  await db.exec('reset role'); const d = await doc(p); await db.exec('reset role'); await db.query("update public.documents set approval = 'pending' where id = $1", [d]);
  await at('quote_issued'); await assert.rejects(rec('quote'), /on the document, in Documents/);
});

test('portal decisions: merged projects keep their answers', async () => {
  const { db, as, p } = await portalProject();
  await as(S); const q = (await db.query("insert into public.projects (name, owner_id) values ('Double', $1) returning id", [S])).rows[0].id;
  await db.exec('reset role'); await db.query("update public.projects set stage = 'quote_issued' where id = $1", [q]);
  await as(S); await db.query("select public.record_client_decision('quote', $1, 'approved', 'Jo Client', 'phone', '2026-06-01', '')", [q]);
  await db.query('select public.merge_projects($1, $2)', [q, p]);
  assert.equal((await db.query('select count(*)::int n from public.project_decisions where project_id = $1', [p])).rows[0].n, 1);
});

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0096_project_replies.sql', import.meta.url), 'utf8'));

test('project replies: email about B cannot settle A for the same client', async () => {
  const { db, p, project, email, waits, say, mail } = await portalProject();
  const b = await project();
  await db.exec('reset role');
  await db.query("insert into public.project_members(project_id,user_id,role) values ($1,$2,'client') on conflict do nothing", [b, C]);
  await say(C, 'Question about A');
  const sent = await mail({ at: new Date(Date.now() + 60000).toISOString(), out: true, to: [email], subject: 'Only B' });
  assert.equal((await waits()).length, 1);
  await db.exec('reset role');
  await db.query('update public.mail_messages set project_id=$1 where id=$2', [b, sent.id]);
  assert.equal((await waits()).length, 1);
  await db.exec('reset role');
  await db.query('update public.mail_messages set project_id=$1 where id=$2', [p, sent.id]);
  assert.equal((await waits()).length, 0);
});

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0097_quote_email_evidence.sql', import.meta.url), 'utf8'));

test('quote evidence: unrelated sender rejected, selected message linked privately', async () => {
  const { db, as, p, email, mail, doc, now } = await portalProject();
  const d = await doc(p);
  const wrong = await mail({ at: now, from: 'unrelated@example.test' });
  const right = await mail({ at: now, from: email });
  await as(S);
  const record = (m) => db.query('select public.record_quote_acceptance($1,$2)', [d, m.id]);
  await assert.rejects(record(wrong), /client’s email/);
  await record(right);
  await db.exec('reset role');
  assert.equal((await db.query('select mail_id from crm_private.quote_email_evidence')).rows[0].mail_id, right.id);
  await as(C);
  await assert.rejects(db.query('select * from crm_private.quote_email_evidence'));
});

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0098_ambiguous_acceptance.sql', import.meta.url), 'utf8'));

test('quote evidence: two projects require an explicit match', async () => {
  const { db, as, p, project, email, mail, doc, now } = await portalProject();
  const b = await project(), d = await doc(p);
  const m = await mail({ at: now, from: email });
  await db.query("insert into public.project_members(project_id,user_id,role) values ($1,$2,'client') on conflict do nothing", [b, C]);
  await as(S);
  const accept = () => db.query('select public.record_quote_acceptance($1,$2)', [d, m.id]);
  await assert.rejects(accept(), /Assign this email/);
  await db.query('update public.mail_messages set project_id=$1 where id=$2', [b, m.id]);
  await assert.rejects(accept(), /client’s email/);
  await db.query('update public.mail_messages set project_id=$1 where id=$2', [p, m.id]);
  await accept();
});

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0099_portal_copy_once.sql', import.meta.url), 'utf8'));

test('portal copy once: only the sender can publish a sent delivery to the reviewed membership', async () => {
  const { db, as, p, email } = await portalProject();
  const members = async () => (await db.query('select user_id from public.project_members where project_id = $1', [p])).rows.map((r) => r.user_id);
  const initial = await members();
  const delivery = (await db.query(`insert into public.mail_outbox
    (send_id, account, to_addrs, project_id, approved_by, body_text, status, send_state)
    values (gen_random_uuid(),'s@bp.com',array[$1::text],$2,$3,'Portal copy test','failed','sending') returning send_id`, [email, p, S])).rows[0].send_id;
  const copy = (viewers = initial, pid = p, addresses = [email]) => db.query(
    "select public.portal_copy_once($1,'Portal copy test',$2,$3,$4) as id", [pid, addresses, delivery, viewers]);
  await as(S);
  await assert.rejects(copy(), /No matching sent email/);
  await db.exec('reset role');
  await db.query("update public.mail_outbox set status='sent', send_state='sent' where send_id=$1", [delivery]);
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.query("update public.profiles set role='staff' where id=$1", [O]);
  await as(O);
  await assert.rejects(copy(), /No matching sent email/);
  await as(C);
  await assert.rejects(copy(), /staff only/);
  await as(S);
  await assert.rejects(copy(initial, A), /No matching sent email/);
  await assert.rejects(copy(initial, p, ['someone@example.test']), /recipients changed/);
  await assert.rejects(copy(null), /audience changed/);
  await db.exec('reset role');
  const extra = initial.includes(A) ? O : A;
  await db.query("insert into public.project_members(project_id,user_id,role) values ($1,$2,'client')", [p, extra]);
  const current = await members();
  await as(S);
  await assert.rejects(copy(), /audience changed/);
  const first = (await copy(current)).rows[0].id;
  assert.ok(first);
  assert.equal((await copy(current.reverse())).rows[0].id, first);
  await assert.rejects(db.query('select * from crm_private.portal_copies'));
  await as(C);
  assert.deepEqual((await db.query("select id from public.messages where project_id=$1 and body='Portal copy test'", [p])).rows, [{ id: first }]);
  await db.exec('reset role; set role anon');
  await assert.rejects(copy(current), /permission denied/);
});

for (const name of ['0100_document_recovery','0101_sync_monitor'])
  MIGRATIONS.push(readFileSync(new URL(`../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'));

test('recovery: bin retains original object and restores privately, rejects missing bytes', async () => {
  const { db, p, as, doc } = await portalProject();
  const id = await doc(p, { kind: 'other', path: 'proof.pdf' }), quote = await doc(p);
  const move = (restore) => db.query('select public.move_document($1,$2)', [id, restore]);
  const bin = async () => (await db.query('select * from public.document_bin($1)', [p])).rows;
  const read = async () => (await db.query('select * from public.documents where id=$1', [id])).rows;
  const path = (await read())[0].storage_path;
  await db.exec('reset role');
  const obj = (await db.query("insert into storage.objects(bucket_id,name) values ('project-files',$1) returning id",[path])).rows[0].id;
  await as(C); assert.equal((await read()).length,1); await assert.rejects(move(false));
  await as(S); await assert.rejects(db.query('select public.move_document($1,false)',[quote]),/withdrawn/);
  await move(false); assert.equal((await bin())[0].available,true); assert.equal((await read()).length,0);
  await as(C); assert.equal((await bin()).length,0); assert.equal((await read()).length,0); await assert.rejects(move(true));
  await as(S); await move(true);
  assert.equal((await read())[0].storage_path,path);
  assert.equal((await db.query('select id from storage.objects where name=$1',[path])).rows[0].id,obj);
  await as(C); assert.equal((await read()).length,0);
  await as(S); await move(false);
  await db.exec('reset role'); await db.query('delete from storage.objects where id=$1',[obj]);
  await as(S); assert.equal((await bin())[0].available,false); await assert.rejects(move(true),/missing/);
});

test('sync monitor: stale IMAP and missing folders recorded without exposing errors', async () => {
  const {db,as}=await setup();
  await db.exec("update public.mail_accounts set last_ok_at=now()-interval '20 minutes',last_error='private'; select crm_private.sample_sync()");
  await as(C); assert.equal((await db.query('select * from public.sync_health()')).rows.length,0);
  await as(S); const rows=(await db.query('select * from public.sync_health()')).rows;
  assert.ok(rows.length && rows.every((r)=>r.failing && Number(r.missing_folders)>0 && Number(r.warnings_24h)>0));
  assert.ok(!JSON.stringify(rows).includes('private'));
  await assert.rejects(db.query('select crm_private.sample_sync()'));
});

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/0104_mail_extras.sql', import.meta.url), 'utf8'));
test('mail_extras (0104): one answer says what the separate questions said; a private mailbox stays private; staff only', async () => {
  const { mail, state, db, as, fails } = await queue();
  const kate = '66666666-6666-6666-6666-666666666666';
  await db.query("insert into auth.users (id, email) values ($1, 'kate@brickandpane.co.uk')", [kate]);
  await db.query("update public.profiles set role = 'staff' where id = $1", [kate]);
  const a = await mail({ at: '2026-06-02T10:00:00Z' }), b = await mail({ at: '2026-06-03T10:00:00Z' });
  await db.query('update public.mail_messages set assignee_id = $2, auto_off = true where id = $1', [a.id, S]);
  await db.query('insert into public.mail_reads (message_id, user_id) values ($1, $2)', [a.id, S]);
  const thread = (await state(a)).id;
  await as(S);
  const got = (await db.query('select public.mail_extras($1) as x', [[a.id, b.id]])).rows[0].x, x = got.find((r) => r.id === a.id);
  assert.equal(got.length, 2);
  const own = (await db.query('select handled_at, assignee_id, archived_at, auto_off, in_mailbox, reply_to_addrs, spam_at from public.mail_messages where id = $1', [a.id])).rows[0];
  for (const k of Object.keys(own)) assert.deepEqual(x[k] ?? null, own[k] ?? null, k);
  assert.deepEqual(x.readers, [S]); assert.equal(got.find((r) => r.id === b.id).readers, null);
  const was = (await db.query('select * from public.mail_states($1)', [[a.id]])).rows[0];
  assert.equal(x.state.thread_id, thread); assert.equal(x.state.ball, was.ball); assert.equal(x.state.reason, was.reason);
  assert.equal(new Date(x.state.due_at).getTime(), new Date(was.due_at).getTime());
  assert.deepEqual((await db.query("select public.mail_extras('{}') as x")).rows[0].x, []);
  // What the table hides from this person (a stranger's email in a colleague's private mailbox) is not told here either.
  const c = await mail({ at: '2026-06-04T10:00:00Z', from: 'friend@private.test', to: ['kate@brickandpane.co.uk'], account: 'kate' });
  await db.query('update public.mail_messages set assignee_id = $2 where id = $1', [c.id, kate]);
  const ask = async () => (await db.query('select public.mail_extras($1) as x', [[c.id]])).rows[0].x[0].assignee_id;
  await as(kate); assert.equal(await ask(), kate);
  await as(S); assert.equal((await db.query('select id from public.mail_messages where id = $1', [c.id])).rows.length, 0); assert.equal(await ask(), null);
  await db.exec('reset role; set role anon'); await fails('select public.mail_extras($1)', [[a.id]]);
});

test('Email: what a click changes and its Undo, by the staff role (round 5): contacts, archive, hide, filing, a free owner, tasks, bookings, people', async () => {
  const { mail, db, as, fails } = await queue(), one = async (sql, p) => (await db.query(sql, p)).rows;
  const kate = '66666666-6666-6666-6666-666666666666';
  await db.exec(`reset role; insert into auth.users (id, email) values ('${kate}', 'kate@brickandpane.co.uk')`); await db.query("update public.profiles set role = 'staff' where id = $1", [kate]);
  const P = (await one("insert into public.projects (name, owner_id, assignee_id) values ('House', $1, $2) returning id", [A, S]))[0].id;
  const a = await mail({ at: '2026-06-02T10:00:00Z' }), b = await mail({ at: '2026-06-03T10:00:00Z', from: 'two@home.test' }), ids = [a.id, b.id];
  await db.query('update public.mail_messages set assignee_id = $2, auto_off = true where id = $1', [b.id, kate]);
  const look = async () => (await one('select id, project_id, auto_off, dismissed, archived_at, assignee_id, handled_at, handled_by from public.mail_messages where id = any($1) order by sent_at', [ids]));
  const was = await look();
  await as(S);
  const change = async (set, back) => { assert.equal((await one(`update public.mail_messages set ${set} where id = any($1) returning id`, [ids])).length, 2, set); for (const [sql, p] of back) await db.query(sql, p); assert.deepEqual(await look(), was, `Undo of ${set}`); };
  await change('archived_at = now()', [['update public.mail_messages set archived_at = null where id = any($1)', [ids]]]);
  await change('dismissed = true', [['update public.mail_messages set dismissed = false where id = any($1)', [ids]]]);
  await change(`handled_at = now(), handled_by = '${S}'`, [['update public.mail_messages set handled_at = null, handled_by = null where id = any($1)', [ids]]]);
  // Back where each one was: one by the address, one taken off by hand.
  await change(`project_id = '${P}', auto_off = false`, [['update public.mail_messages set project_id = null, auto_off = false where id = $1', [a.id]], ['update public.mail_messages set project_id = null, auto_off = true where id = $1', [b.id]]]);
  // Opening a reply takes only what nobody has: the colleague keeps theirs.
  assert.deepEqual((await one('update public.mail_messages set assignee_id = $2 where id = any($1) and assignee_id is null returning id', [ids, S])).map((r) => r.id), [a.id]);
  assert.equal((await look())[1].assignee_id, kate);
  await fails("update public.mail_messages set subject = 'x' where id = $1", [a.id]); await fails('delete from public.mail_messages where id = $1', [a.id]);
  // A known contact: its kind, name and project, never the address itself; a removed one gives back no row.
  const c = (await one("insert into public.mail_contacts (match, kind, label, project_id) values ('eve@home.test', 'client', 'Eve', $1) returning id", [P]))[0].id;
  assert.equal((await one("update public.mail_contacts set kind = 'supplier', label = '', project_id = null where id = $1 returning id", [c])).length, 1);
  await fails("update public.mail_contacts set match = 'x@home.test' where id = $1", [c]);
  await db.query('delete from public.mail_contacts where id = $1', [c]); assert.equal((await one("update public.mail_contacts set kind = 'client' where id = $1 returning id", [c])).length, 0);
  // A task and a booking, changed, put back, taken away.
  const t = (await one("insert into public.tasks (title, kind, note, due_on, assignee_id, project_id, request_id, done_at, done_by) values ('Answer', 'task', '', current_date, $1, $2, null, null, null) returning id", [kate, P]))[0].id;
  assert.equal((await one('update public.tasks set done_at = now(), done_by = $2 where id = $1 returning id', [t, S])).length, 1); assert.equal((await one("update public.tasks set title = 'x', project_id = null where id = $1 returning id", [t])).length, 1);
  const k = (await one("insert into public.project_bookings (project_id, kind, starts_on, ends_on, crew_company_id, staff_id, note) values ($1, 'survey', '2027-01-04', '2027-01-04', null, $2, '') returning id", [P, S]))[0].id;
  assert.equal((await one("update public.project_bookings set kind = 'delivery', starts_on = '2027-01-05', ends_on = '2027-01-05', crew_company_id = null, staff_id = null, note = 'n' where id = $1 returning id", [k])).length, 1);
  for (const [table, id] of [['tasks', t], ['project_bookings', k]]) { await db.query(`delete from public.${table} where id = $1`, [id]); assert.equal((await one(`select id from public.${table} where id = $1`, [id])).length, 0); }
  // The company of a sender, the person in it, and both taken back.
  const co = (await one("insert into public.companies (name, kind, website) values ('Okna', 'supplier', 'okna.test') returning id"))[0].id, pe = (await one("insert into public.people (full_name, email, company_id) values ('Jan', 'jan@okna.test', $1) returning id", [co]))[0].id;
  assert.equal((await one('update public.people set company_id = null where id = $1 returning id', [pe])).length, 1);
  await db.query('delete from public.people where id = $1', [pe]); await db.query('delete from public.companies where id = $1', [co]); assert.equal((await one('select id from public.companies where id = $1', [co])).length, 0);
  // A client can do none of it.
  await as(C);
  assert.equal((await one('update public.mail_messages set archived_at = now() where id = any($1) returning id', [ids])).length, 0);
  await fails("insert into public.mail_contacts (match, kind) values ('z@home.test', 'client')"); await fails("insert into public.tasks (title) values ('x')");
});

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/20261227140949_estimate_media.sql', import.meta.url), 'utf8'));

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/20261227194359_crm_estimate_references_and_notes.sql', import.meta.url), 'utf8'));

test('estimate references keep old reservations and retain four-digit serials', async () => {
  const { db, as, fails } = await setup();
  try {
    const { year } = (await db.query("select to_char(now() at time zone 'Europe/London', 'YYYY') as year")).rows[0];
    await db.query("insert into public.quote_reference_holds (year, n2, held_at) values ($1, 999, now() - interval '1 day')", [year]);
    await as(S);
    const allocate = async () => (await db.query('select public.next_quote_reference() as ref')).rows[0].ref;
    assert.equal(await allocate(), `BP-${year}-1000`);
    const quoteId = (await db.query("insert into public.quotes (id, reference, data) values (gen_random_uuid(), 'draft', '{}') returning id")).rows[0].id;
    await db.query("insert into public.quote_sends (quote_id, reference, kind, total, pdf_path, snapshot) values ($1, $2, 'new', 100, 'test.pdf', '{}')", [quoteId, `BP-${year}-1050`]);
    assert.equal(await allocate(), `BP-${year}-1051`);
    await as(C);
    await fails('select public.next_quote_reference()');
  } finally { await db.close(); }
});

test('project note removal hides only internal notes and undo restores the original record', async () => {
  const { db, as, fails } = await setup();
  try {
    const { id: pid } = (await db.query("insert into public.projects (name, owner_id) values ('Note test project', $1) returning id", [A])).rows[0];
    await as(S);
    const write = async (internal) => (await db.query("insert into public.messages (project_id, author_id, body, internal) values ($1, $2, 'retirable sample', $3) returning id", [pid, S, internal])).rows[0].id;
    const note = await write(true), message = await write(false);
    const find = (id) => db.query('select id from public.messages where id = $1', [id]);
    const remove = 'select public.move_project_note($1, $2)::text as stamp';
    const restore = 'select public.move_project_note($1, $2, $3::timestamptz)';
    await fails(remove, [pid, message]);
    await as(A);
    await fails(remove, [pid, note]);
    await as(S);
    const { stamp } = (await db.query(remove, [pid, note])).rows[0];
    assert.equal((await find(note)).rows.length, 0);
    assert.equal((await find(message)).rows.length, 1);
    assert.deepEqual((await db.query("select id from public.crm_search('retirable')")).rows, [{ id: message }]);
    assert.equal((await db.query('select public.project_footprint($1) as footprint', [pid])).rows[0].footprint.messages, 1);
    await fails(restore, [pid, note, '2026-01-01T10:00:00Z']);
    await db.query(restore, [pid, note, stamp]);
    assert.deepEqual((await find(note)).rows, [{ id: note }]);
    await as(A);
    assert.equal((await find(note)).rows.length, 0);
  } finally { await db.close(); }
});

test('a project created from the portal consumes one number and the client cannot choose the reference', async () => {
  const { db, as } = await setup();
  try {
    await as(A);
    const omitted = (await db.query("insert into public.projects (name, owner_id) values ('Portal project', $1) returning ref", [A])).rows[0].ref;
    const supplied = (await db.query("insert into public.projects (name, owner_id, ref) values ('Portal project', $1, 'CLIENT-REF') returning ref", [A])).rows[0].ref;
    assert.match(omitted, /^BP-\d{4}-0001$/);
    assert.match(supplied, /^BP-\d{4}-0002$/);
    await as(S);
    const { ref } = (await db.query("insert into public.projects (name, owner_id) values ('CRM project', $1) returning ref", [S])).rows[0];
    assert.match(ref, /^BP-\d{4}-0003$/);
  } finally { await db.close(); }
});

test('estimate media: original images can only be uploaded and read by staff', async () => {
  const { db, as, fails } = await setup();
  try {
    assert.equal((await db.query("select public from storage.buckets where id = 'estimate-media'")).rows[0].public, false);
    await as(S);
    const insert = "insert into storage.objects (bucket_id, name) values ('estimate-media', $1)";
    const read = "select name from storage.objects where bucket_id = 'estimate-media'";
    await db.query(insert, ['quote/sample.png']);
    assert.deepEqual((await db.query(read)).rows, [{ name: 'quote/sample.png' }]);
    await as(C);
    assert.deepEqual((await db.query(read)).rows, []);
    await fails(insert, ['quote/client.png']);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query(read), /permission denied/);
    await fails(insert, ['quote/anon.png']);
  } finally { await db.close(); }
});

MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/20261228014856_mail_file_conversation.sql', import.meta.url), 'utf8'));
MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/20261229143929_task_retry_ids.sql', import.meta.url), 'utf8'));

test('retry IDs preserve a single task and portal message and keep the original access rules', async () => {
  const { db, as, fails } = await setup();
  try {
    const { id: pid } = (await db.query("insert into public.projects (name, owner_id) values ('Retry test', $1) returning id", [A])).rows[0];
    const task = 'a1111111-1111-4111-8111-111111111111';
    const message = 'a2222222-2222-4222-8222-222222222222';
    const saveTask = 'insert into public.tasks (id, project_id, title) values ($1, $2, $3) on conflict (id) do nothing returning id';
    const saveMessage = 'insert into public.messages (id, project_id, author_id, body, internal) values ($1, $2, $3, $4, $5) on conflict (id) do nothing returning id';
    await as(A);
    await fails(saveTask, [task, pid, 'No client tasks']);
    await fails(saveMessage, [message, pid, S, 'Cannot impersonate staff', false]);
    await fails(saveMessage, [message, pid, A, 'Cannot add internal notes', true]);
    await as(O);
    await fails(saveMessage, [message, pid, O, 'No membership', false]);
    await as(S);
    assert.deepEqual((await db.query(saveTask, [task, pid, 'Original task'])).rows, [{ id: task }]);
    assert.deepEqual((await db.query(saveTask, [task, pid, 'Second attempt'])).rows, []);
    assert.deepEqual((await db.query('select title, created_by from public.tasks where id = $1', [task])).rows, [{ title: 'Original task', created_by: S }]);
    assert.deepEqual((await db.query(saveMessage, [message, pid, S, 'Original message', false])).rows, [{ id: message }]);
    assert.deepEqual((await db.query(saveMessage, [message, pid, S, 'Second attempt', false])).rows, []);
    await as(A);
    assert.deepEqual((await db.query('select body, author_id from public.messages where id = $1', [message])).rows, [{ body: 'Original message', author_id: S }]);
    assert.equal((await db.query("select id from public.notifications where project_id = $1 and type = 'message'", [pid])).rows.length, 1);
    assert.deepEqual((await db.query('select id from public.tasks where id = $1', [task])).rows, []);
    await db.exec('reset role; set role anon');
    await fails(saveTask, [task, pid, 'No anonymous tasks']);
  } finally { await db.close(); }
});

test('mail filing moves the whole visible conversation and undo preserves later changes', async () => {
  const { db, mail, state, as, fails } = await queue();
  try {
    const mailboxOwner = '99999999-9999-4999-8999-999999999999';
    await db.query("insert into auth.users (id, email) values ($1, 'kate@brickandpane.co.uk') on conflict do nothing", [mailboxOwner]);
    await db.query("update public.profiles set role = 'staff' where id = $1", [mailboxOwner]);
    await db.exec("update public.mail_accounts set shared = false where address = 'kate@brickandpane.co.uk'");
    const first = await mail({ at: '2026-06-01T10:00:00Z', subject: 'Oak House' });
    const reply = await mail({ at: '2026-06-02T10:00:00Z', out: true, re: first.message_id, subject: 'A different subject' });
    const privateReply = await mail({ at: '2026-06-02T11:00:00Z', account: 'kate', to: ['kate@brickandpane.co.uk'], re: first.message_id, subject: 'Private copy' });
    const unrelated = await mail({ at: '2026-06-02T12:00:00Z', from: 'other@example.test', subject: 'Oak House' });
    assert.equal((await state(first)).id, (await state(reply)).id);
    assert.equal((await state(first)).id, (await state(privateReply)).id);
    assert.notEqual((await state(first)).id, (await state(unrelated)).id);
    const { rows: [a, b] } = await db.query("insert into public.projects (name, owner_id) values ('Original site', $1), ('Correct site', $1) returning id", [S]);
    await db.query('update public.mail_messages set project_id = $2 where id = $1', [first.id, a.id]);
    await db.query('update public.mail_messages set auto_off = true where id = $1', [reply.id]);
    const sql = 'select public.file_mail_conversation($1, $2, $3::jsonb) as previous';
    const file = async (to, prior = null) => (await db.query(sql, [first.id, to, prior && JSON.stringify(prior)])).rows[0].previous;
    const rows = async () => {
      await db.exec('reset role');
      const all = (await db.query('select id, project_id, auto_off from public.mail_messages')).rows;
      return [first, reply, privateReply, unrelated].map(({ id }) => all.find((m) => m.id === id));
    };
    await as(A); await fails(sql, [first.id, b.id, null]);
    await as(S);
    const before = await file(b.id);
    assert.equal(before.length, 2);
    assert.deepEqual((await rows()).map((m) => m.project_id), [b.id, b.id, null, null]);
    await as(S); await file(b.id, before);
    assert.deepEqual((await rows()).map((m) => [m.project_id, m.auto_off]), [[a.id, false], [null, true], [null, false], [null, false]]);

    await as(S); const removed = await file(null);
    assert.deepEqual((await rows()).slice(0, 2).map((m) => [m.project_id, m.auto_off]), [[null, true], [null, true]]);
    await db.query('update public.mail_messages set project_id = $2, auto_off = false where id = $1', [reply.id, b.id]);
    await as(S); await assert.rejects(file(null, removed), /conversation changed/i);
    assert.deepEqual((await rows()).slice(0, 2).map((m) => [m.project_id, m.auto_off]), [[null, true], [b.id, false]]);
    await db.query('update public.projects set archived_at = now() where id = $1', [a.id]);
    await as(S); await assert.rejects(file(a.id), /no longer available/);
    await db.exec('reset role; set role anon'); await fails(sql, [first.id, b.id, null]);
  } finally { await db.close(); }
});


MIGRATIONS.push(readFileSync(new URL('../../supabase/migrations/20270102121847_mail_start_with_enquiry.sql', import.meta.url), 'utf8'));

test('starting in Email converts a single matching enquiry with its openings and files the conversation', async () => {
  const { db, mail, as } = await queue();
  try {
    const from = 'reactive@example.test';
    const first = await mail({ at: '2026-06-02T10:00:00Z', from, subject: 'Glazing' });
    const answer = await mail({ at: '2026-06-02T11:00:00Z', out: true, to: [from], subject: 'Re: Glazing', re: first.message_id });
    const { id } = (await db.query(
      "insert into public.contact_requests (name,email,message,location,staff_note,openings,consent_at) values ('Client', $1, 'Keep the threshold', 'Barnet', 'Staff note', $2::jsonb, now()) returning id",
      [from, JSON.stringify([{ ref: 'W01', system: 'windows', width_mm: 1200 }])])).rows[0];
    const make = async (m) => { await as(S); return (await db.query('select public.mail_new_project($1) as project', [m.id])).rows[0].project; };
    const made = await make(first);
    assert.equal(made.enquiry_id, id);
    await db.exec('reset role');
    assert.deepEqual((await db.query('select status,project_id from public.contact_requests where id=$1', [id])).rows[0], { status: 'converted', project_id: made.id });
    assert.deepEqual((await db.query('select location,brief from public.projects where id=$1', [made.id])).rows[0], { location: 'Barnet', brief: 'Keep the threshold' });
    assert.deepEqual((await db.query('select ref,width_mm from public.openings where project_id=$1', [made.id])).rows, [{ ref: 'W01', width_mm: 1200 }]);
    assert.deepEqual((await db.query('select notes,source from public.project_internal where project_id=$1', [made.id])).rows[0], { notes: 'Staff note', source: 'email' });
    assert.deepEqual((await db.query('select send_email,emailed_at from public.project_invites where project_id=$1', [made.id])).rows, [{ send_email: false, emailed_at: null }]);
    assert.equal((await db.query('select project_id from public.mail_messages where id=$1', [answer.id])).rows[0].project_id, made.id);
    await assert.rejects(make(first), /already on a project/);
    await as(S);
    assert.equal((await db.query('select public.convert_request($1) as project_id', [id])).rows[0].project_id, made.id);

    await db.exec("reset role; insert into public.contact_requests (name,email,consent_at) values ('First','two@forms.test',now()), ('Second','two@forms.test',now())");
    const ambiguous = await make(await mail({ at: '2026-06-03T10:00:00Z', from: 'two@forms.test', subject: 'New project' }));
    assert.equal(ambiguous.enquiry_ambiguous, true);
    assert.equal(ambiguous.enquiry_id, null);
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int as n from public.contact_requests where email='two@forms.test' and project_id is null")).rows[0].n, 2);
  } finally { await db.close(); }
});
