// Sends one mail written in the CRM (mail stage 1b; migration 0045). The person must be signed in as staff and must
// have ticked that they checked the recipients and the text: that tick is the human approval, nothing is sent
// without it, and nothing is ever sent on a schedule. SMTP 465 with the mailbox's own password (the same secrets as
// the read-only sync). The sent mail is filed in mail_messages (folder "CRM") so it shows on the project; with
// "copy to the mailbox" a Bcc lands in that mailbox too (the sync keeps it once, by Message-ID).
// 29.11.2026 (migration 0059): a new mail, a reply (reply_to) or a forward (forward_of); files are attached BY
// REFERENCE, { kind: 'mail', message_id, index } (an attachment of a mail, fetched from Zimbra right now) or
// { kind: 'doc', document_id } (a project document), 10 MB together at most (what OVH guarantees to deliver). The
// sent mail keeps the references, not a copy, so it can be opened again later through mail-attachment.
// After the mail is sent, the same multipart message is appended (flag \Seen) to the "Sent" folder of the
// mailbox it went from (owner, 29.11.2026: the one write to a mailbox allowed; _shared/imap-append.ts). If that
// fails the mail stays sent: the error is kept in mail_outbox.append_error and the CRM shows a warning. With the copy
// in "Sent", the Bcc "copy to the mailbox" is no longer needed: it is sent only when copy_me is exactly true.
// Secrets: MAIL_PASSWORD_<BOX> (as mail-sync), optional MAIL_SEND=off to stop all sending, MAIL_APPEND=off to stop
// the copies in "Sent".
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { buildMessage, type MailFile, newMessageId, Smtp, UnclearError } from '../_shared/smtp.ts';
import { HOST, secretName } from '../_shared/mail-sync.ts';
import { mailboxSignature, signedBody } from '../_shared/mail-signature.ts';
import { SentWriter } from '../_shared/imap-append.ts';
import { replyConflict } from '../_shared/reply-check.ts';
import { cleanRef, FileError, isUuid, Loader, type Ref } from '../_shared/mail-files.ts';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const ORIGINS = (Deno.env.get('ALLOWED_ORIGIN') ?? 'https://brickandpane.co.uk').split(',').map((s) => s.trim());
const PER_HOUR = 30;
const UNCLEAR = 'The mail server did not confirm, so this email may already have gone. Check the Sent folder in Zimbra before you send it again.';
const MAX_FILES = 10;
const MAX_TOTAL = 10 * 1024 * 1024;

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  const cors = { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0], 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'method' });
  // Who is asking: a signed-in staff member only.
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: u } = await supabase.auth.getUser(jwt);
  const uid = u?.user?.id;
  const { data: prof } = uid ? await supabase.from('profiles').select('role, full_name, mail_signature_name, mail_signature_title, mail_signature_phone').eq('id', uid).maybeSingle() : { data: null };
  if (!uid || prof?.role !== 'staff') return reply(403, { error: 'Staff only.' });

  const b = await req.json().catch(() => null);
  const { data: acct } = await supabase.from('mail_accounts').select('id, address, mail_signature_phone').eq('address', String(b?.from ?? '').toLowerCase()).eq('enabled', true).maybeSingle();
  if (!acct) return reply(400, { error: 'Choose a mailbox of the company.' });
  // A personal mailbox (its address is a staff login: kate@, chris@) sends only for its owner; contact@ is shared (0072, BP-R3-05).
  const { data: owner, error: ownerError } = await supabase.rpc('mail_box_owner', { addr: acct.address });
  if (ownerError) return reply(503, { error: 'The mailbox could not be verified. Try again.' });
  if (owner && owner !== uid) return reply(403, { error: 'You can send only from your own mailbox or a shared one (contact@).' });
  const signature = mailboxSignature(acct.address, owner === uid ? prof : null, acct.mail_signature_phone);
  if (b?.action === 'signature-preview') return reply(200, { signature: signature.html });
  if (Deno.env.get('MAIL_SEND') === 'off') return reply(200, { error: 'Sending from the CRM is switched off.' });
  const list = (v: unknown) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)).map((x) => String(x).trim()).filter(Boolean);
  const to = list(b?.to), cc = list(b?.cc), subject = String(b?.subject ?? '').trim(), text = String(b?.text ?? '');
  if (b?.confirm !== true) return reply(400, { error: 'Tick that you checked the recipients and the text.' });
  if (!to.length || to.length + cc.length > 10) return reply(400, { error: 'One to ten recipients.' });
  if (!subject || subject.length > 300) return reply(400, { error: 'Write a subject (up to 300 characters).' });
  if (!text.trim()) return reply(400, { error: 'Write the message.' });
  if (text.length > 50000) return reply(400, { error: 'The email is too long (over 50,000 characters): delete part of the earlier emails quoted at the bottom.' });
  // One press of "Send", one number (0085): the same press repeated never sends twice. Older pages send none.
  const sendId = isUuid(b?.send_id) ? String(b.send_id) : null;
  const again = async () => {
    if (!sendId) return null;
    const { data: was } = await supabase.from('mail_outbox').select('send_state, message_id').eq('send_id', sendId).maybeSingle();
    if (!was || was.send_state === 'refused') return null;
    return was.send_state === 'sent' ? { result: 'sent', message_id: was.message_id, repeated: true } : { error: UNCLEAR, unclear: true };
  };
  const before = await again();
  if (before) return reply(200, before);
  const replyTo = b?.reply_to || null, forwardOf = b?.forward_of || null;
  if ((replyTo && !isUuid(replyTo)) || (forwardOf && !isUuid(forwardOf))) return reply(400, { error: 'Which email is this a reply to?' });
  const rawRefs = Array.isArray(b?.attachments) ? b.attachments : [];
  if (rawRefs.length > MAX_FILES) return reply(400, { error: `Up to ${MAX_FILES} attachments.` });
  const refs = rawRefs.map(cleanRef);
  if (refs.some((r: Ref | null) => !r)) return reply(400, { error: 'An attachment could not be found.' });
  const pass = Deno.env.get(secretName(acct.address));
  if (!pass) return reply(200, { error: `No password for ${acct.address}: set the secret ${secretName(acct.address)}.` });
  const { count } = await supabase.from('mail_outbox').select('id', { count: 'exact', head: true }).gte('created_at', new Date(Date.now() - 3600e3).toISOString());
  if ((count ?? 0) >= PER_HOUR) return reply(429, { error: `More than ${PER_HOUR} mails in an hour: wait a little.` });

  let inReplyTo: string | null = null, refsHeader = '';
  // A forward hangs under the email it passes on, like a reply (BP-K-62: it made a thread of its own).
  if (replyTo || forwardOf) {
    const { data: m } = await supabase.from('mail_messages').select('message_id, refs').eq('id', replyTo || forwardOf).maybeSingle();
    inReplyTo = m?.message_id ?? null; refsHeader = m?.refs ?? '';
  }

  // The files, fetched now from where they are (Zimbra, read only; or the project's documents). Nothing is kept.
  const files: MailFile[] = [];
  const kept: Record<string, unknown>[] = [];
  const loader = new Loader(supabase);
  try {
    let left = MAX_TOTAL;
    for (const r of refs as Ref[]) {
      const f = await loader.ref(r, left);
      left -= f.bytes.length;
      files.push(f);
      kept.push({ ...r, name: f.name, type: f.type, size: f.bytes.length });
    }
  } catch (e) {
    if (e instanceof FileError) return reply(e.status === 413 ? 413 : 400, { error: e.status === 413 ? 'Attachments over 10 MB together: OVH guarantees delivery only up to 10 MB. Send fewer files or a link.' : `Attachment: ${e.message}` });
    return reply(200, { error: 'The attachments could not be fetched from the mailbox. Try again.' });
  } finally { await loader.close(); }

  // Two people on one email (0084): asked last, right before it goes; the person may send anyway.
  const conflict = await replyConflict(supabase, { reply_to: replyTo, known: b?.known, check_reply: b?.check_reply, send_anyway: b?.send_anyway }, uid);
  if (conflict) return reply(200, { conflict });

  const project_id = b?.project_id || null, messageId = newMessageId(acct.address);
  const { data: oldSettings, error: settingsError } = text.includes('\n-- ') ? await supabase.from('mail_settings').select('signature').eq('user_id', uid).maybeSingle() : { data: null, error: null };
  if (settingsError) return reply(200, { error: 'The previous signature could not be read. Try again.' });
  const signed = signedBody(text, signature, typeof b?.quoted_tail === 'string' ? b.quoted_tail : undefined, oldSettings?.signature);
  const mail = { from: acct.address, fromName: signature.name, to, cc, bcc: b?.copy_me === true ? [acct.address] : [], subject, ...signed, inReplyTo, references: refsHeader, messageId, attachments: files };
  let raw: string;
  try { raw = await buildMessage(mail); }
  catch { return reply(400, { error: 'The email could not be prepared. Check the addresses and attachments.' }); }
  const log = { account: acct.address, to_addrs: to, cc_addrs: cc, subject, body_text: text, reply_to: replyTo, project_id, approved_by: uid, message_id: messageId };
  // Written down before it goes (the hourly limit counts it too); "failed" until the server says otherwise.
  const { data: rows, error: logError } = await supabase.from('mail_outbox')
    .upsert({ ...log, forward_of: forwardOf, attachments: kept, status: 'failed', error: null, send_state: 'sending', send_id: sendId ?? crypto.randomUUID() }, { onConflict: 'send_id', ignoreDuplicates: true }).select('id');
  if (logError) return reply(200, { error: 'Not sent: the CRM could not write it down. Try again.' });
  let outboxId = rows?.[0]?.id as string | undefined;
  if (!outboxId) {
    // The same press again: after a refusal it may go, and only one of two at once gets the row.
    const { data: retry } = await supabase.from('mail_outbox').update({ ...log, forward_of: forwardOf, attachments: kept, send_state: 'sending', error: null }).eq('send_id', sendId).eq('send_state', 'refused').select('id');
    outboxId = retry?.[0]?.id;
    if (!outboxId) return reply(200, (await again()) ?? { error: UNCLEAR, unclear: true });
  }
  const logIt = async (row: Record<string, unknown>) => { await supabase.from('mail_outbox').update(row).eq('id', outboxId); };
  try {
    const smtp = await Smtp.connect();
    await smtp.send(acct.address, pass, mail, raw);
  } catch (e) {
    const error = String((e as Error)?.message ?? e).replace(/AUTH PLAIN \S+/g, 'AUTH PLAIN ***').slice(0, 300);
    const unclear = e instanceof UnclearError;
    await logIt({ status: 'failed', send_state: unclear ? 'unclear' : 'refused', error });
    console.log(JSON.stringify({ result: unclear ? 'unclear' : 'failed', account: acct.address }));
    return reply(200, unclear ? { error: UNCLEAR, unclear } : { error: `Not sent: ${error}` });
  }
  await logIt({ status: 'sent', send_state: 'sent' });
  const now = new Date().toISOString();
  // Keep the text that went out for the conversation and future replies. The outbox keeps the original draft for portal copies.
  const filed = await supabase.from('mail_messages').insert({ account_id: acct.id, folder: 'CRM', uidvalidity: 0, uid: Date.now(), message_id: messageId, in_reply_to: inReplyTo, refs: [refsHeader, inReplyTo].filter(Boolean).join(' ').trim(),
    direction: 'out', from_addr: acct.address, from_name: signature.name, to_addrs: to, cc_addrs: cc, subject, sent_at: now, body_text: signed.text, project_id, attachments: kept,
    ...(typeof b?.full_reply === 'boolean' ? { full_reply: b.full_reply } : {}) }); // 0078: the full answer, or only an acknowledgement
  // The copy in Zimbra's "Sent" (owner, 29.11.2026). It can fail without undoing anything: the mail is sent.
  let appended_to: string | null = null, append_error: string | null = null;
  if (Deno.env.get('MAIL_APPEND') !== 'off') {
    let w: SentWriter | null = null;
    try {
      w = await SentWriter.open(HOST);
      await w.login(acct.address, pass);
      appended_to = await w.appendSent(raw);
    } catch (e) {
      append_error = String((e as Error)?.message ?? e).replace(/LOGIN \S+ \S+/g, 'LOGIN ***').slice(0, 300);
    } finally { await w?.logout(); }
  }
  await logIt({ appended_to, append_error, ...(filed.error ? { error: `filing: ${filed.error.message}`.slice(0, 300) } : {}) });
  console.log(JSON.stringify({ result: 'sent', account: acct.address, recipients: to.length + cc.length, files: files.length, appended: !!appended_to }));
  return reply(200, { result: 'sent', message_id: messageId, appended_to, ...(filed.error ? { warning: 'Sent, but the CRM could not file it. It comes in from the Sent folder within a few minutes; then put it on its project.' } : append_error ? { warning: 'Sent, but the copy could not be saved in the mailbox’s Sent folder.' } : {}) });
});
