// Supabase Edge Function: copies mail from the OVH Zimbra mailboxes into the CRM (migration 0035), READ ONLY on the
// mail side. Called by pg_cron every 5 minutes (migration 0036) and by "Refresh now" in the CRM's Email view (0061);
// the rules are in _shared/mail-sync.ts. Idempotent (a mail is kept once, by mailbox UID and by Message-ID), so it runs
// without JWT verification, like hubspot-costs. A call from the browser is answered for the CRM's own origin only and
// at most once a minute (a run already reads every mailbox).
// Deploy: supabase functions deploy mail-sync --no-verify-jwt
// Secrets: MAIL_PASSWORD_CONTACT, MAIL_PASSWORD_CHRIS, MAIL_PASSWORD_KATE (set by the owner; a mailbox without one is
// skipped), optional MAIL_SYNC=off to pause, plus SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (provided). Logs counts only.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { scanHeaders, syncMail } from '../_shared/mail-sync.ts';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const ORIGINS = (Deno.env.get('ALLOWED_ORIGIN') ?? 'https://brickandpane.co.uk').split(',').map((s) => s.trim());

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  const cors: Record<string, string> = origin ? { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0], 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' } : {};
  const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'method' });
  try {
    const body = await req.json().catch(() => ({}));
    if (origin) {
      // From the CRM: a signed-in staff member, no header review, and not again within a minute of the last run.
      const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data: u } = await supabase.auth.getUser(jwt);
      const { data: prof } = u?.user ? await supabase.from('profiles').select('role').eq('id', u.user.id).maybeSingle() : { data: null };
      if (prof?.role !== 'staff') return reply(403, { error: 'Staff only.' });
      const { data: last } = await supabase.from('mail_accounts').select('last_run_at').eq('enabled', true).order('last_run_at', { ascending: false }).limit(1).maybeSingle();
      if (last?.last_run_at && Date.now() - Date.parse(last.last_run_at) < 60e3) return reply(200, { result: 'fresh', last_run_at: last.last_run_at });
      const result = await syncMail(supabase);
      console.log(JSON.stringify({ by: 'crm', ...result }));
      return reply(200, result);
    }
    // { scan: { account, folder, after } }: the one-off header review (0037); it answers with a cursor only.
    const result = body?.scan ? await scanHeaders(supabase, body.scan) : await syncMail(supabase);
    console.log(JSON.stringify(result));
    return reply(200, result);
  } catch (e) {
    console.log(JSON.stringify({ error: 'sync' }));
    return reply(200, { error: 'sync', message: String((e as Error)?.message ?? e).slice(0, 200) });
  }
});
