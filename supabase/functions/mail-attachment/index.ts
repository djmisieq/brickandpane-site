// Opens one attachment of a mail in the CRM (29.11.2026, migration 0059). Attachments are no longer copied into the
// CRM: this fetches the one MIME part from the Zimbra mailbox when someone opens it (EXAMINE + BODY.PEEK[<section>],
// read only: nothing is moved, deleted or marked read), or from the bucket for files copied before, or follows the
// references of a mail sent from the CRM (see _shared/mail-files.ts).
// GET ?m=<mail_messages.id>&a=<index>  or  POST { m, a }, with the signed-in person's JWT. Staff only.
// At most 25 MB per file and 200 opens per person per hour (mail_fetch_log). The answer is the file itself, shown
// inline; a type a browser would run (HTML, SVG, XML, scripts) is sent as plain text.
// Deploy: supabase functions deploy mail-attachment --no-verify-jwt (it checks the JWT itself, like mail-send).
// Secrets: MAIL_PASSWORD_<BOX> (as mail-sync), ALLOWED_ORIGIN (as mail-send).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { FileError, isUuid, Loader } from '../_shared/mail-files.ts';
import { contentDisposition, safeResponseType } from '../_shared/mime.ts';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const ORIGINS = (Deno.env.get('ALLOWED_ORIGIN') ?? 'https://brickandpane.co.uk').split(',').map((s) => s.trim());
const PER_HOUR = 200;

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  const cors = { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0], 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Expose-Headers': 'Content-Disposition, Content-Type, X-Attachment-Name, X-Attachment-Type', Vary: 'Origin' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'GET' && req.method !== 'POST') return reply(405, { error: 'method' });

  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: u } = jwt ? await supabase.auth.getUser(jwt) : { data: null };
  const uid = u?.user?.id;
  const { data: prof } = uid ? await supabase.from('profiles').select('role').eq('id', uid).maybeSingle() : { data: null };
  if (!uid || prof?.role !== 'staff') return reply(403, { error: 'Staff only.' });

  const q = new URL(req.url).searchParams;
  const b = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  const m = String(b?.m ?? q.get('m') ?? ''), a = Number(b?.a ?? q.get('a'));
  if (!isUuid(m) || !Number.isInteger(a) || a < 0 || a > 49) return reply(400, { error: 'Which attachment?' });

  // Asked as this person, so the rule of the table decides (0087): an email in a colleague's private mailbox is not theirs.
  const mine = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data: seen, error: seenErr } = await mine.from('mail_messages').select('id').eq('id', m).maybeSingle();
  if (seenErr) return reply(502, { error: 'Could not check this email. Try again.' });
  if (!seen) return reply(404, { error: 'This email is not on your list.' });

  // A person opening many files in a row is fine; a loop is not.
  const since = new Date(Date.now() - 3600e3).toISOString();
  const { count, error: cErr } = await supabase.from('mail_fetch_log').select('id', { count: 'exact', head: true }).eq('user_id', uid).gte('at', since);
  if (!cErr && (count ?? 0) >= PER_HOUR) return reply(429, { error: 'Too many files opened in an hour: wait a little.' });
  await supabase.from('mail_fetch_log').insert({ user_id: uid, message_id: m, idx: a });

  const loader = new Loader(supabase);
  try {
    const f = await loader.mailPart(m, a);
    const type = safeResponseType(f.type);
    return new Response(f.bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: { ...cors,
      'Content-Type': type, 'Content-Length': String(f.bytes.length), 'Content-Disposition': contentDisposition(f.name, 'inline'),
      'X-Attachment-Name': encodeURIComponent(f.name), 'X-Attachment-Type': f.type,
      'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" } });
  } catch (e) {
    if (e instanceof FileError) return reply(e.status, { error: e.message });
    console.log(JSON.stringify({ error: 'attachment', message: String((e as Error)?.message ?? e).replace(/LOGIN \S+ \S+/g, 'LOGIN ***').slice(0, 200) }));
    return reply(502, { error: 'The mailbox did not answer. Try again, or open the email in Zimbra.' });
  } finally { await loader.close(); }
});
