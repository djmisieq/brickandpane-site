// Mail in the CRM, stage 1a: read the OVH Zimbra mailboxes and keep a copy of the text (migration 0035). Attachments
// are NOT copied (since 29.11.2026): a mail records [{name, type, size, part, enc, cid?, inline?, path: null}] and
// mail-attachment fetches the part from the mailbox when it is opened. Files copied before that keep their path. READ ONLY on the mail
// side: imap.ts can only EXAMINE and PEEK. contact@ is read whole (INBOX, Sent); chris@ and kate@ only for mail to or
// from an address the CRM knows (a client on a project, an invitation, an enquiry, a contact the team added): their
// headers are read first and the body of anything else is never downloaded. Known is also an answer to an email the CRM
// has, whoever writes it (audit 24.12.2026: suppliers' answers to an order never came in). One exception to "never
// downloaded": a delivery failure, to see which email it is about; it is kept only when that email is in the CRM.
import PostalMime from 'npm:postal-mime@4.1.4';
import { type Fetched, Imap, imapDate, ImapError } from './imap.ts';
import { attachmentsOf, decodePart, displayName, isPhoto, textPartOf, unnamed } from './mime.ts';

export const HOST = 'imap.mail.ovh.net';
export const OUR_DOMAIN = '@brickandpane.co.uk';
const CHUNK = 50;                       // UIDs looked at per round trip
const BODIES_PER_RUN = 25;              // mails downloaded per run, all folders together (CPU limit of a function)
const MAX_FETCH = 20 * 1024 * 1024;     // bigger: headers only, "open it in Zimbra"
const HEAVY = 3 * 1024 * 1024;          // an email that could use up the function's memory or time on its own
const TIME_BUDGET = 100_000;            // ms; the cron calls again in 5 minutes
const RETRIES_PER_RUN = 5;              // emails on the waiting list (0077) tried again per run and folder
const BACKFILL_PER_RUN = 5;             // addresses the CRM has just learnt, looked up in a personal mailbox per run
const RETRY_DAYS = 3;                   // after that an unreadable email stays listed in the CRM, no longer tried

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

const ENTITIES: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", pound: '£', euro: '€', yen: '¥', copy: '©', reg: '®', trade: '™', deg: '°', middot: '·', bull: '•',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', times: '×', frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³',
  zwnj: '', zwj: '', shy: '', ensp: ' ', emsp: ' ', thinsp: ' ', oacute: 'ó', Oacute: 'Ó', eacute: 'é', Eacute: 'É', egrave: 'è', agrave: 'à', aacute: 'á', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß', ccedil: 'ç', amp: '&' };
// One pass, so "&amp;pound;" stays the text "&pound;".
const decodeEntities = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z][a-z0-9]{1,10}));/gi, (all, dec, hex, name) => {
  if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : all;
  const n = dec ? Number(dec) : parseInt(hex, 16);
  return n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) && !(n >= 127 && n < 160)) ? String.fromCodePoint(n) : '';
});
// A link keeps its address: "Download drawings (https://…)". Web links only, and only when the text does not say it already.
const links = (html: string) => html.replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi, (_, a, b, c, inner) => {
  const url = decodeEntities(String(a ?? b ?? c ?? '')).trim(), text = decodeEntities(inner.replace(/<[^>]+>/g, '')).trim();
  if (!/^https?:\/\/\S+$/i.test(url) || url.length > 1500 || !text) return inner;
  const bare = (s: string) => s.replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase();
  return bare(text) === bare(url) ? inner : `${inner} (${url.replace(/&/g, '&amp;').replace(/</g, '&lt;')})`;
});
// Plain text of an HTML-only mail; the CRM shows text only (never the sender's markup).
export const htmlToText = (html: string) => decodeEntities(links(html
  .replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ''))
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|blockquote)>/gi, '\n')
  .replace(/<[^>]+>/g, ''))
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export const safeName = (name: string) => (name || 'attachment').normalize('NFKC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\w.\- ]+/g, '-').replace(/\.{2,}/g, '-').replace(/-{2,}/g, '-').replace(/^[-. ]+/, '').slice(0, 120) || 'attachment';

// Without a BODYSTRUCTURE (a server that does not answer it): the names the parser saw, with no section;
// mail-attachment then finds the part by its name when someone opens it.
// A picture in the text of the email: a photo is listed (inline, as attachmentsOf lists it), a logo is left out.
const picture = (att: { disposition?: string; contentId?: string }) => att.disposition === 'inline' && !!att.contentId;
// deno-lint-ignore no-explicit-any
export const fallbackAttachments = (parsed: any) => ((parsed?.attachments ?? []) as { filename?: string; mimeType?: string; content?: ArrayBuffer; disposition?: string; contentId?: string }[])
  .filter((att) => !picture(att) || isPhoto(att.mimeType, att.content?.byteLength))
  .map((att) => ({ name: displayName(att.filename ?? '', picture(att) ? unnamed(att.mimeType ?? '') : undefined), ...(picture(att) ? { inline: true } : {}), type: /^[\w.+-]+\/[\w.+-]+$/.test(att.mimeType ?? '') ? att.mimeType! : 'application/octet-stream', size: (att.content as ArrayBuffer)?.byteLength ?? 0, part: null, path: null }))
  .slice(0, 50);

// Only retain headers used by mail rules. Other headers can contain personal
// routing details, signatures or long transport traces.
const CLASSIFICATION_HEADERS = new Set([
  'auto-submitted', 'x-autoreply', 'list-id', 'precedence',
  'content-type', 'return-path', 'original-message-id',
]);

// Who sends delivery failures.
export const isDaemon = (from: string) => /^(mailer-daemon|postmaster)@/i.test(from);
// The email a delivery failure is about: its Message-ID stands in the copy attached to the report, not in the report's
// own headers. One of ours if there is one, else the last one named.
export function reportedId(raw: Uint8Array, own: string | null): string | null {
  const text = new TextDecoder('latin1').decode(raw.subarray(0, 512 * 1024));
  const body = text.slice(Math.max(0, text.search(/\r?\n\r?\n/)));
  const ids = [...body.matchAll(/^(?:X-)?(?:Original-)?Message-ID:\s*(<[^<>\s]{3,490}>)/gim)].map((m) => m[1]).filter((id) => id !== own);
  return ids.filter((id) => id.toLowerCase().endsWith(`${OUR_DOMAIN}>`)).pop() ?? ids.pop() ?? null;
}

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
  if (isDaemon(from.address) && !classificationHeaders['original-message-id']) {
    const id = reportedId(raw, m.messageId?.trim() ?? null);
    if (id) classificationHeaders['original-message-id'] = id;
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
      reply_to_addrs: [...new Set(flat(m.replyTo as Addr[]).map((a) => a.address))].filter((a) => a !== from.address).slice(0, 10),
      subject: (m.subject ?? '').slice(0, 500),
      sent_at: m.date && !isNaN(Date.parse(m.date)) ? new Date(m.date).toISOString() : null,
      body_text: (m.text?.trim() || (m.html ? htmlToText(m.html) : '')).slice(0, 100_000) + (tooLarge ? '\n\n[Too large for the CRM: open it in Zimbra.]' : ''),
      too_large: tooLarge,
    },
  };
}

export async function loadKnown(supabase: Db): Promise<Known> {
  const { data, error } = await supabase.rpc('mail_known_addresses');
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

// What happened to one email: kept (or already here), from people the CRM does not know, no longer in the folder, left
// for the next run (the budget is used up), or unreadable for now.
const JUNK = /^(junk|spam)$/i;
type Outcome = 'imported' | 'unknown' | 'gone' | 'stop' | { reason: 'headers' | 'body' | 'unreadable' | 'save'; envelope: Record<string, unknown> };

export async function syncMail(supabase: Db, connect: (host: string) => Promise<Imap> = (h) => Imap.connect(h)) {
  if (Deno.env.get('MAIL_SYNC') === 'off') return { skipped: 'off' };
  const started = Date.now();
  const counts = { accounts: 0, scanned: 0, saved: 0, skipped: 0, unfetched: 0, failed: 0, nopassword: 0, lookedup: 0 };
  const { data: accounts } = await supabase.from('mail_accounts').select('*').eq('enabled', true).order('mode').order('created_at'); // contact@ ("all") first: an email it shares with a personal mailbox is kept under it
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
      // Addresses the CRM has learnt since the last run: what they wrote before is looked up below, a few at a time.
      let learnt: string[] = [];
      if (a.mode === 'known') {
        const { data: done, error } = await supabase.from('mail_backfill').select('addr').eq('account_id', a.id);
        if (error) throw new Error(`looked up: ${error.message}`);
        const had = new Set((done ?? []).map((r: { addr: string }) => r.addr));
        learnt = [...known!.addrs, ...known!.domains].filter((x) => !had.has(x)).slice(0, BACKFILL_PER_RUN);
      }
      let whole = true; // every folder of this mailbox was read to the end
      let junkError: string | null = null;
      for (const folder of a.folders) {
        // The Junk folder (0092) comes last and may be missing: that never stops the inbox, it is only written down.
        const uidvalidity = JUNK.test(folder) ? await imap.examine(folder).catch((e) => { if (!(e instanceof ImapError)) throw e; junkError = `${folder}: ${e.message}`; return null; }) : await imap.examine(folder);
        if (uidvalidity === null) continue;
        const { data: st, error: stateError } = await supabase.from('mail_folder_state').select('*').eq('account_id', a.id).eq('folder', folder).maybeSingle();
        if (stateError) throw new Error(`read cursor: ${stateError.message}`);
        const fresh = !st || Number(st.uidvalidity) !== uidvalidity;
        let last = fresh ? 0 : Number(st.last_uid);
        const uids = (fresh ? await imap.search(`SINCE ${imapDate(new Date(a.since))}`) : await imap.search(`UID ${last + 1}:*`)).filter((u) => u > last);
        if (fresh) {
          const { error } = await supabase.from('mail_folder_state').upsert({ account_id: a.id, folder, uidvalidity, last_uid: 0 });
          if (error) throw new Error(`initialize cursor: ${error.message}`);
          // The folder was numbered anew and is read again from the start: the old numbers on the waiting list mean nothing.
          const old = await supabase.from('mail_unfetched').update({ resolved_at: new Date().toISOString(), outcome: 'gone' }).eq('account_id', a.id).eq('folder', folder).neq('uidvalidity', uidvalidity).is('resolved_at', null);
          if (old.error) throw new Error(`clear waiting list: ${old.error.message}`);
        }
        const box = imap, trying = fresh ? 0 : Number(st.trying_uid ?? 0);
        const headItems = a.mode === 'known' ? 'RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM TO CC IN-REPLY-TO REFERENCES)]' : 'RFC822.SIZE';
        const outOfTime = () => Date.now() - started > TIME_BUDGET;
        // One email. The server refusing just this one (NO) counts as "nothing came"; a lost connection still stops the run.
        const one = async (uid: number, items: string): Promise<Fetched | null> => {
          try { return (await box.fetch([uid], items)).find((f) => f.uid === uid) ?? null; }
          catch (e) { if (e instanceof ImapError) return null; throw e; }
        };
        const present = async (uid: number) => (await box.search(`UID ${uid}`)).includes(uid);
        // Who wrote it and about what, so a person can find it in Zimbra. Read only for an email the CRM may keep.
        const envelope = async (uid: number) => {
          const h = await one(uid, 'BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)]');
          const p = h?.data ? await PostalMime.parse(h.data).catch(() => null) : null;
          if (!p) return {};
          const from = flat(p.from as Addr)[0] ?? { address: '', name: '' };
          const clean = (s: string, n: number) => s.split(String.fromCharCode(0)).join('').slice(0, n);
          return { from_addr: clean(from.address, 320), from_name: clean(from.name, 200), subject: clean(p.subject ?? '', 500), sent_at: p.date && !isNaN(Date.parse(p.date)) ? new Date(p.date).toISOString() : null };
        };
        const inCrm = async (ids: string[]) => {
          if (!ids.length) return false;
          const { data, error } = await supabase.from('mail_messages').select('id').in('message_id', ids).limit(1);
          if (error) throw new Error(`find answered mail: ${error.message}`);
          return !!data?.length;
        };
        const take = async (uid: number, head?: Fetched): Promise<Outcome> => {
          let h: Fetched | null = head ?? null, failure = false;
          if (!h || (a.mode === 'known' && !h.data)) h = await one(uid, headItems);
          // Without its addresses an email of chris@ or kate@ may be private: nothing about it is written down.
          if (!h || (a.mode === 'known' && !h.data)) return (await present(uid)) ? { reason: 'headers', envelope: {} } : 'gone';
          if (a.mode === 'known') {
            const hp = await PostalMime.parse(h.data!).catch(() => null);
            if (!hp) return { reason: 'headers', envelope: {} };
            const addresses = [...flat(hp.from as Addr), ...flat(hp.to as Addr[]), ...flat(hp.cc as Addr[])].map((x) => x.address);
            if (!isKnown(known!, addresses)) {
              const ids = [...new Set(`${hp.inReplyTo ?? ''} ${hp.references ?? ''}`.match(/<[^<>\s]+>/g) ?? [])].slice(-20);
              if (!(await inCrm(ids))) { if (!isDaemon(addresses[0] ?? '')) return 'unknown'; failure = true; }
            }
          }
          if (budget <= 0 || outOfTime()) return 'stop';
          budget--;
          // The last run died while downloading this very email: its headers and text are enough, so it cannot stop the rest.
          const big = h.size > MAX_FETCH || trying === uid;
          if (h.size > HEAVY || trying === uid) {
            const { error } = await supabase.from('mail_folder_state').update({ trying_uid: uid }).eq('account_id', a.id).eq('folder', folder);
            if (error) throw new Error(`mark download: ${error.message}`);
          }
          const body = await one(uid, big ? 'BODY.PEEK[HEADER]' : 'BODY.PEEK[]');
          if (!body?.data) return (await present(uid)) ? { reason: 'body', envelope: await envelope(uid) } : 'gone';
          const read = await toRow(body.data, a, folder, uidvalidity, uid, big).catch(() => null);
          if (!read) return { reason: 'unreadable', envelope: await envelope(uid) };
          const { parsed, row } = read;
          // Somebody writing as us to our own Junk folder is never us: such an email would pass for one we sent.
          if (JUNK.test(folder) && /@brickandpane\.co\.uk$/i.test(row.from_addr ?? '')) return 'unknown';
          if (JUNK.test(folder)) row.direction = 'in';
          // A delivery failure in a personal mailbox about an email the CRM does not have: nothing of it is kept.
          if (failure && !(await inCrm([row.classification_headers['original-message-id']].filter(Boolean)))) return 'unknown';
          const byMessageId = async () => {
            if (!row.message_id) return null;
            const { data, error } = await supabase.from('mail_messages').select('id').eq('message_id', row.message_id).maybeSingle();
            if (error) throw new Error(`find mail: ${error.message}`);
            return data;
          };
          let dup = await byMessageId();
          if (!dup) {
            // Where the attachments are, not their bytes: they stay in Zimbra (mail-attachment fetches one on demand).
            const bs = await box.bodystructure(uid).catch(() => null);
            const attachments = bs ? attachmentsOf(bs) : fallbackAttachments(parsed);
            // Too large to download whole, but its words are a small part of it.
            const words = big ? textPartOf(bs) : null;
            if (words && words.size < 1024 * 1024) {
              const bytes = await box.part(uid, words.section).catch(() => null);
              if (bytes) {
                let text: string;
                try { text = new TextDecoder(words.params.charset || 'utf-8').decode(decodePart(bytes, words.encoding)); } catch { text = new TextDecoder().decode(decodePart(bytes, words.encoding)); }
                text = (words.type === 'text/html' ? htmlToText(text) : text).split(String.fromCharCode(0)).join('').trim().slice(0, 100_000);
                if (text) row.body_text = `${text}\n\n[A very large email: if an attachment does not open here, open it in Zimbra.]`;
              }
            }
            const ins = await supabase.from('mail_messages').insert({ ...row, attachments });
            if (!ins.error) { counts.saved++; return 'imported'; }
            // 22xxx / 23xxx: the database refuses the content of this one email. Anything else concerns them all.
            if (ins.error.code !== '23505') {
              if (/^2[23]/.test(String(ins.error.code ?? ''))) return { reason: 'save', envelope: await envelope(uid) };
              throw new Error(`save: ${ins.error.message}`);
            }
            dup = await byMessageId();
            if (!dup) {
              const { data: existing, error } = await supabase.from('mail_messages').select('id')
                .eq('account_id', a.id).eq('folder', folder).eq('uidvalidity', uidvalidity).eq('uid', uid).maybeSingle();
              if (error || !existing) throw new Error(`verify duplicate: ${error?.message ?? ins.error.message}`);
            }
          }
          // Already in the CRM from another mailbox: this mailbox and folder hold it too (0066).
          if (dup) {
            const { error } = await supabase.from('mail_message_boxes').upsert({ message_id: dup.id, account_id: a.id, folder, uidvalidity, uid }, { onConflict: 'account_id,folder,uidvalidity,uid', ignoreDuplicates: true });
            if (error) throw new Error(`save mailbox copy: ${error.message}`);
          }
          return 'imported';
        };

        let stop = false;
        const heldNow = new Set<number>();
        for (let i = 0; i < uids.length && !stop; i += CHUNK) {
          const chunk = uids.slice(i, i + CHUNK);
          // One email the server cannot read may make it refuse the whole group: then each is asked for on its own.
          const heads = await box.fetch(chunk, headItems).catch((e) => { if (e instanceof ImapError) return [] as Fetched[]; throw e; });
          const byUid = new Map(heads.map((h) => [h.uid, h]));
          for (const uid of chunk) {
            if (outOfTime()) { stop = true; break; }
            const got = await take(uid, byUid.get(uid));
            if (got === 'stop') { stop = true; break; }
            counts.scanned++;
            if (got === 'unknown') counts.skipped++;
            // Unreadable: it goes on the waiting list first, only then does the cursor pass it. So one bad email neither
            // disappears without a word nor keeps every later one out of the CRM.
            if (typeof got === 'object') {
              const now = new Date().toISOString();
              const { error } = await supabase.from('mail_unfetched').upsert({ account_id: a.id, folder, uidvalidity, uid, reason: got.reason, ...got.envelope, tries: 1, first_at: now, last_at: now, resolved_at: null }, { onConflict: 'account_id,folder,uidvalidity,uid', ignoreDuplicates: true });
              if (error) throw new Error(`waiting list: ${error.message}`);
              heldNow.add(uid); counts.unfetched++;
            }
            last = uid;
            // A heavy email is behind us: the position is kept at once, not with the whole group.
            if ((byUid.get(uid)?.size ?? 0) > HEAVY) {
              const { error } = await supabase.from('mail_folder_state').update({ last_uid: last }).eq('account_id', a.id).eq('folder', folder);
              if (error) throw new Error(`save cursor: ${error.message}`);
            }
          }
          const { error } = await supabase.from('mail_folder_state').update({ last_uid: last }).eq('account_id', a.id).eq('folder', folder);
          if (error) throw new Error(`save cursor: ${error.message}`);
        }
        if (stop) { whole = false; break; }
        // The waiting list, the longest untried first.
        const { data: held, error: heldError } = await supabase.from('mail_unfetched').select('id, uid, tries').eq('account_id', a.id).eq('folder', folder).eq('uidvalidity', uidvalidity)
          .is('resolved_at', null).gte('first_at', new Date(started - RETRY_DAYS * 864e5).toISOString()).order('last_at').limit(RETRIES_PER_RUN);
        if (heldError) throw new Error(`read waiting list: ${heldError.message}`);
        for (const w of (held ?? []) as { id: string; uid: number; tries: number }[]) {
          if (heldNow.has(Number(w.uid))) continue;
          const got = await take(Number(w.uid));
          if (got === 'stop') break;
          const now = new Date().toISOString();
          const { error } = await supabase.from('mail_unfetched').update(typeof got === 'object' ? { reason: got.reason, ...got.envelope, tries: w.tries + 1, last_at: now } : { resolved_at: now, last_at: now, outcome: got }).eq('id', w.id);
          if (error) throw new Error(`waiting list: ${error.message}`);
        }
        // What the newly learnt addresses wrote (or were written) before the CRM knew them: those emails were passed over.
        for (const addr of learnt) {
          if (!/^[\w.+\-'%]*@[\w.\-]+$/.test(addr)) continue;
          const old = (await box.search(`SINCE ${imapDate(new Date(a.since))} OR FROM "${addr}" OR TO "${addr}" CC "${addr}"`)).filter((u) => u <= last);
          if (old.length) {
            const { data: have } = await supabase.from('mail_messages').select('uid').eq('account_id', a.id).eq('folder', folder).eq('uidvalidity', uidvalidity).in('uid', old);
            const kept = new Set((have ?? []).map((r: { uid: number }) => Number(r.uid)));
            for (const uid of old) {
              if (kept.has(uid)) continue;
              const got = await take(uid);
              if (got === 'stop') { whole = false; break; }
              if (got === 'imported') counts.lookedup++;
            }
          }
          if (!whole) break;
        }
        // What Zimbra says about the mails the CRM already has here (0061): read or answered in the webmail, or no longer
        // in this folder (moved or deleted). EXAMINE + UID SEARCH ALL + UID FETCH (FLAGS): nothing in the mailbox changes.
        await checkFlags(supabase, imap, a.id, folder, uidvalidity).catch((e) => console.log(JSON.stringify({ flags: 'failed', error: String(e?.message ?? e).slice(0, 200) })));
      }
      if (whole && learnt.length) await supabase.from('mail_backfill').upsert(learnt.map((addr) => ({ account_id: a.id, addr })), { onConflict: 'account_id,addr', ignoreDuplicates: true });
      const now = new Date().toISOString();
      await supabase.from('mail_accounts').update({ last_run_at: now, last_ok_at: now, last_error: junkError }).eq('id', a.id);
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
