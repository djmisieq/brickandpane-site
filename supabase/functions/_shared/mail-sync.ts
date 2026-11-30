// Mail in the CRM, stage 1a: read the OVH Zimbra mailboxes and keep a copy of the text (migration 0035). Attachments
// are NOT copied (since 29.11.2026): a mail records [{name, type, size, part, enc, cid?, inline?, path: null}] and
// mail-attachment fetches the part from the mailbox when it is opened. Files copied before that keep their path. READ ONLY on the mail
// side: imap.ts can only EXAMINE and PEEK. contact@ is read whole (INBOX, Sent); chris@ and kate@ only for mail to or
// from an address the CRM knows (a client on a project, an invitation, an enquiry, a contact the team added): their
// headers are read first and the body of anything else is never downloaded.
import PostalMime from 'npm:postal-mime@4.1.4';
import { Imap, imapDate } from './imap.ts';
import { attachmentsOf, displayName } from './mime.ts';

export const HOST = 'imap.mail.ovh.net';
export const OUR_DOMAIN = '@brickandpane.co.uk';
const CHUNK = 50;                       // UIDs looked at per round trip
const BODIES_PER_RUN = 25;              // mails downloaded per run, all folders together (CPU limit of a function)
const MAX_FETCH = 20 * 1024 * 1024;     // bigger: headers only, "open it in Zimbra"
const TIME_BUDGET = 100_000;            // ms; the cron calls again in 5 minutes

export type Account = { id: string; address: string; mode: 'all' | 'known'; folders: string[]; since: string; enabled: boolean };
type Addr = { address?: string; name?: string; group?: Addr[] };
// deno-lint-ignore no-explicit-any
type Db = any;

export const secretName = (address: string) => `MAIL_PASSWORD_${address.split('@')[0].toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

export const flat = (list: Addr | Addr[] | undefined | null): { address: string; name: string }[] =>
  (Array.isArray(list) ? list : list ? [list] : []).flatMap((a) => a.group ? flat(a.group) : a.address ? [{ address: a.address.toLowerCase(), name: a.name ?? '' }] : []);

// Out: the mailbox itself wrote it, or it sits in a Sent folder (or was sent from the CRM). A colleague's mail in this
// mailbox's INBOX is incoming (feedback BP-MAIL-01, 29.11.2026); js/portal/store-supabase.js reads older rows the same way.
// A colleague writing to a client with this mailbox in copy is still the company's outgoing mail.
export const directionOf = (from: string, account: string, folder = 'INBOX', recipients: string[] = []) => {
  const f = from.toLowerCase();
  const colleague = f.endsWith(OUR_DOMAIN) && f !== account.toLowerCase();
  return f === account.toLowerCase() || folder === 'CRM' || /sent|wys[lł]ane/i.test(folder) || (colleague && outsiders(recipients).length > 0) ? 'out' : 'in';
};

// The addresses of a mail that are not ours: what "known" is checked against.
export const outsiders = (addrs: string[]) => [...new Set(addrs.map((a) => a.toLowerCase()).filter((a) => a.includes('@') && !a.endsWith(OUR_DOMAIN)))];

export type Known = { addrs: Set<string>; domains: string[] };
// Known: someone outside the team the CRM knows, or mail inside the team only (BP-K-01: kate@ → chris@ never came in).
export const isKnown = (k: Known, addrs: string[]) => {
  const out = outsiders(addrs);
  if (!out.length) return addrs.some((a) => a.includes('@')); // every address is @brickandpane.co.uk: the team's own mail
  return out.some((a) => k.addrs.has(a) || k.domains.some((d) => a.endsWith(d)));
};

// Plain text of an HTML-only mail; the CRM shows text only (never the sender's markup).
export const htmlToText = (html: string) => html
  .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|blockquote)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export const safeName = (name: string) => (name || 'attachment').normalize('NFKC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\w.\- ]+/g, '-').replace(/\.{2,}/g, '-').replace(/-{2,}/g, '-').replace(/^[-. ]+/, '').slice(0, 120) || 'attachment';

// Without a BODYSTRUCTURE (a server that does not answer it): the names the parser saw, with no section;
// mail-attachment then finds the part by its name when someone opens it.
// deno-lint-ignore no-explicit-any
export const fallbackAttachments = (parsed: any) => ((parsed?.attachments ?? []) as { filename?: string; mimeType?: string; content?: ArrayBuffer; disposition?: string; contentId?: string }[])
  .filter((att) => !(att.disposition === 'inline' && att.contentId))
  .map((att) => ({ name: displayName(att.filename ?? ''), type: /^[\w.+-]+\/[\w.+-]+$/.test(att.mimeType ?? '') ? att.mimeType! : 'application/octet-stream', size: (att.content as ArrayBuffer)?.byteLength ?? 0, part: null, path: null }))
  .slice(0, 50);

// Only retain headers used by mail rules. Other headers can contain personal
// routing details, signatures or long transport traces.
const CLASSIFICATION_HEADERS = new Set([
  'auto-submitted', 'x-autoreply', 'list-id', 'precedence',
  'content-type', 'return-path', 'original-message-id',
]);

// What the CRM keeps of one mail.
export async function toRow(raw: Uint8Array, account: Account, folder: string, uidvalidity: number, uid: number, tooLarge: boolean) {
  const m = await PostalMime.parse(raw);
  const from = flat(m.from as Addr)[0] ?? { address: '', name: '' };
  const classificationHeaders: Record<string, string> = {};
  for (const { key, value } of m.headers ?? []) {
    if (CLASSIFICATION_HEADERS.has(key) && !Object.hasOwn(classificationHeaders, key)) {
      classificationHeaders[key] = value.trim().slice(0, 1000);
    }
  }
  return {
    parsed: m,
    row: {
      account_id: account.id, folder, uidvalidity, uid,
      message_id: m.messageId?.trim().slice(0, 500) || null,
      in_reply_to: m.inReplyTo?.trim().slice(0, 500) || null,
      refs: (m.references ?? '').slice(0, 4000),
      classification_headers: classificationHeaders,
      direction: directionOf(from.address, account.address, folder, [...flat(m.to as Addr[]), ...flat(m.cc as Addr[])].map((a) => a.address)),
      from_addr: from.address, from_name: from.name.slice(0, 200),
      to_addrs: flat(m.to as Addr[]).map((a) => a.address).slice(0, 100),
      cc_addrs: flat(m.cc as Addr[]).map((a) => a.address).slice(0, 100),
      subject: (m.subject ?? '').slice(0, 500),
      sent_at: m.date && !isNaN(Date.parse(m.date)) ? new Date(m.date).toISOString() : null,
      body_text: (m.text?.trim() || (m.html ? htmlToText(m.html) : '')).slice(0, 100_000) + (tooLarge ? '\n\n[Too large for the CRM: open it in Zimbra.]' : ''),
      too_large: tooLarge,
    },
  };
}

export async function loadKnown(supabase: Db): Promise<Known> {
  const { data, error } = await supabase.rpc('mail_project_addresses');
  if (error) throw new Error(`known addresses: ${error.message}`);
  const all = ((data ?? []) as { addr: string }[]).map((r) => (r.addr ?? '').toLowerCase()).filter(Boolean);
  return { addrs: new Set(all.filter((a) => !a.startsWith('@'))), domains: all.filter((a) => a.startsWith('@')) };
}

// 0061: the mailbox's own state of the mails the CRM keeps from one folder (the newest 500): \Seen, \Answered, and
// whether the mail is still in that folder. Only rows whose state changed are written.
export async function checkFlags(supabase: Db, imap: Imap, accountId: string, folder: string, uidvalidity: number) {
  const { data: rows } = await supabase.from('mail_messages').select('id, uid, seen_in_mailbox, answered_in_mailbox, in_mailbox')
    .eq('account_id', accountId).eq('folder', folder).eq('uidvalidity', uidvalidity).order('uid', { ascending: false }).limit(500);
  if (!rows?.length) return 0;
  const all = new Set(await imap.search('ALL'));
  const here = rows.filter((r: { uid: number }) => all.has(Number(r.uid)));
  const flags = await imap.flags(here.map((r: { uid: number }) => Number(r.uid)));
  const now = new Date().toISOString();
  let changed = 0;
  for (const r of rows as { id: string; uid: number; seen_in_mailbox: boolean | null; answered_in_mailbox: boolean | null; in_mailbox: boolean | null }[]) {
    const f = flags.get(Number(r.uid));
    const next = { in_mailbox: all.has(Number(r.uid)), seen_in_mailbox: f ? f.some((x) => x.toLowerCase() === '\\seen') : r.seen_in_mailbox, answered_in_mailbox: f ? f.some((x) => x.toLowerCase() === '\\answered') : r.answered_in_mailbox };
    if (next.in_mailbox === r.in_mailbox && next.seen_in_mailbox === r.seen_in_mailbox && next.answered_in_mailbox === r.answered_in_mailbox) continue;
    await supabase.from('mail_messages').update({ ...next, flags_at: now }).eq('id', r.id);
    changed++;
  }
  return changed;
}

export async function syncMail(supabase: Db, connect: (host: string) => Promise<Imap> = (h) => Imap.connect(h)) {
  if (Deno.env.get('MAIL_SYNC') === 'off') return { skipped: 'off' };
  const started = Date.now();
  const counts = { accounts: 0, scanned: 0, saved: 0, skipped: 0, failed: 0, nopassword: 0 };
  const { data: accounts } = await supabase.from('mail_accounts').select('*').eq('enabled', true).order('created_at');
  let known: Known | null = null;
  let budget = BODIES_PER_RUN;

  for (const a of (accounts ?? []) as Account[]) {
    const pass = Deno.env.get(secretName(a.address));
    if (!pass) { counts.nopassword++; await supabase.from('mail_accounts').update({ last_error: `No password: set the secret ${secretName(a.address)}.` }).eq('id', a.id); continue; }
    if (a.mode === 'known' && !known) known = await loadKnown(supabase);
    let imap: Imap | null = null;
    try {
      imap = await connect(HOST);
      await imap.login(a.address, pass);
      counts.accounts++;
      for (const folder of a.folders) {
        const uidvalidity = await imap.examine(folder);
        const { data: st, error: stateError } = await supabase.from('mail_folder_state').select('*').eq('account_id', a.id).eq('folder', folder).maybeSingle();
        if (stateError) throw new Error(`read cursor: ${stateError.message}`);
        const fresh = !st || Number(st.uidvalidity) !== uidvalidity;
        let last = fresh ? 0 : Number(st.last_uid);
        const uids = (fresh ? await imap.search(`SINCE ${imapDate(new Date(a.since))}`) : await imap.search(`UID ${last + 1}:*`)).filter((u) => u > last);
        if (fresh) {
          const { error } = await supabase.from('mail_folder_state').upsert({ account_id: a.id, folder, uidvalidity, last_uid: 0 });
          if (error) throw new Error(`initialize cursor: ${error.message}`);
        }
        let stop = false;
        for (let i = 0; i < uids.length && !stop; i += CHUNK) {
          const chunk = uids.slice(i, i + CHUNK);
          const heads = await imap.fetch(chunk, a.mode === 'known' ? 'RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM TO CC)]' : 'RFC822.SIZE');
          const byUid = new Map(heads.map((h) => [h.uid, h]));
          for (const uid of chunk) {
            const h = byUid.get(uid);
            counts.scanned++;
            if (!h || (a.mode === 'known' && !h.data)) {
              if ((await imap.search(`UID ${uid}:*`)).includes(uid)) throw new Error(`Mail headers unavailable for UID ${uid}.`);
              last = uid;
              continue;
            }
            if (a.mode === 'known') {
              const hp = await PostalMime.parse(h.data!);
              const addresses = [...flat(hp.from as Addr), ...flat(hp.to as Addr[]), ...flat(hp.cc as Addr[])].map((x) => x.address);
              if (!isKnown(known!, addresses)) { counts.skipped++; last = uid; continue; }
            }
            if (budget <= 0 || Date.now() - started > TIME_BUDGET) { stop = true; break; }
            const big = h.size > MAX_FETCH;
            const [body] = await imap.fetch([uid], big ? 'BODY.PEEK[HEADER]' : 'BODY.PEEK[]');
            if (body?.data) {
              const { parsed, row } = await toRow(body.data, a, folder, uidvalidity, uid, big);
              const byMessageId = async () => {
                if (!row.message_id) return null;
                const { data, error } = await supabase.from('mail_messages').select('id').eq('message_id', row.message_id).maybeSingle();
                if (error) throw new Error(`find mail: ${error.message}`);
                return data;
              };
              let dup = await byMessageId();
              // Already in the CRM from another mailbox: this mailbox and folder hold it too (0066).
              if (!dup) {
                // Where the attachments are, not their bytes: they stay in Zimbra (mail-attachment fetches one on demand).
                const bs = await imap.bodystructure(uid).catch(() => null);
                const attachments = bs ? attachmentsOf(bs) : fallbackAttachments(parsed);
                const ins = await supabase.from('mail_messages').insert({ ...row, attachments });
                if (ins.error && ins.error.code !== '23505') throw new Error(`save: ${ins.error.message}`);
                if (!ins.error) counts.saved++;
                else {
                  dup = await byMessageId();
                  if (!dup) {
                    const { data: existing, error } = await supabase.from('mail_messages').select('id')
                      .eq('account_id', a.id).eq('folder', folder).eq('uidvalidity', uidvalidity).eq('uid', uid).maybeSingle();
                    if (error || !existing) throw new Error(`verify duplicate: ${error?.message ?? ins.error.message}`);
                  }
                }
              }
              if (dup) {
                const { error } = await supabase.from('mail_message_boxes').upsert({ message_id: dup.id, account_id: a.id, folder, uidvalidity, uid }, { onConflict: 'account_id,folder,uidvalidity,uid', ignoreDuplicates: true });
                if (error) throw new Error(`save mailbox copy: ${error.message}`);
              }
              budget--;
            } else if ((await imap.search(`UID ${uid}:*`)).includes(uid)) {
              throw new Error(`Mail body unavailable for UID ${uid}.`);
            }
            last = uid;
          }
          const { error } = await supabase.from('mail_folder_state').update({ last_uid: last }).eq('account_id', a.id).eq('folder', folder);
          if (error) throw new Error(`save cursor: ${error.message}`);
        }
        if (stop) break;
        // What Zimbra says about the mails the CRM already has here (0061): read or answered in the webmail, or no longer
        // in this folder (moved or deleted). EXAMINE + UID SEARCH ALL + UID FETCH (FLAGS): nothing in the mailbox changes.
        await checkFlags(supabase, imap, a.id, folder, uidvalidity).catch((e) => console.log(JSON.stringify({ flags: 'failed', error: String(e?.message ?? e).slice(0, 200) })));
      }
      await supabase.from('mail_accounts').update({ last_run_at: new Date().toISOString(), last_error: null }).eq('id', a.id);
    } catch (e) {
      counts.failed++;
      await supabase.from('mail_accounts').update({ last_run_at: new Date().toISOString(), last_error: String((e as Error)?.message ?? e).slice(0, 500) }).eq('id', a.id);
    } finally {
      await imap?.logout();
    }
    if (budget <= 0 || Date.now() - started > TIME_BUDGET) break;
  }
  return counts;
}

// One-off review (migration 0037): HEADERS ONLY of chris@ / kate@ mail with people the CRM does not know, written to
// the staff-only table mail_header_scan, never returned to the caller. Called page by page: { account, folder, after }
// → { next } (the last UID looked at, or null at the end). The body of these mails is never fetched.
const SCAN_PAGE = 300;
export async function scanHeaders(supabase: Db, req: { account: string; folder: string; after?: number }, connect: (host: string) => Promise<Imap> = (h) => Imap.connect(h)) {
  const { data: a } = await supabase.from('mail_accounts').select('*').eq('address', req.account).maybeSingle();
  if (!a || a.mode !== 'known' || !(a.folders as string[]).includes(req.folder)) return { error: 'account' };
  const pass = Deno.env.get(secretName(a.address));
  if (!pass) return { error: 'no password' };
  const known = await loadKnown(supabase);
  const imap = await connect(HOST);
  try {
    await imap.login(a.address, pass);
    await imap.examine(req.folder);
    const after = Number(req.after) || 0;
    const uids = (await imap.search(`SINCE ${imapDate(new Date(a.since))}`)).filter((u) => u > after).slice(0, SCAN_PAGE);
    let stored = 0;
    for (let i = 0; i < uids.length; i += 100) {
      const heads = await imap.fetch(uids.slice(i, i + 100), 'BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE)]');
      const rows = [];
      for (const h of heads) {
        if (!h.data) continue;
        const p = await PostalMime.parse(h.data);
        const from = flat(p.from as Addr)[0] ?? { address: '', name: '' };
        const to = [...flat(p.to as Addr[]), ...flat(p.cc as Addr[])].map((x) => x.address);
        if (isKnown(known, [from.address, ...to])) continue; // already in the CRM
        rows.push({ account: a.address, folder: req.folder, uid: h.uid, from_addr: from.address, from_name: from.name.slice(0, 200), to_addrs: to.slice(0, 50), subject: (p.subject ?? '').slice(0, 500), sent_at: p.date && !isNaN(Date.parse(p.date)) ? new Date(p.date).toISOString() : null });
      }
      if (rows.length) {
        const up = await supabase.from('mail_header_scan').upsert(rows);
        if (up.error) throw new Error(`scan: ${up.error.message}`);
        stored += rows.length;
      }
    }
    return { stored, next: uids.length === SCAN_PAGE ? uids[uids.length - 1] : null };
  } finally { await imap.logout(); }
}
