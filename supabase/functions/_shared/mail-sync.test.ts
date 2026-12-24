// Mail sync against a fake IMAP server and an in-memory database: read-only on the mailbox, private mail of chris@ /
// kate@ never downloaded, each mail kept once. Run: npx -y deno@2 test --node-modules-dir=auto supabase/functions/_shared/
import { deepStrictEqual as eq, ok as assert } from 'node:assert/strict';
import { Imap, imapDate, type Conn } from './imap.ts';
import { directionOf, fallbackAttachments, flat, reportedId, htmlToText, isKnown, outsiders, safeName, scanHeaders, secretName, syncMail, toRow } from './mail-sync.ts';
import { attachmentsOf, base64Decode, bodystructureOf, contentDisposition, decodeWords, displayName, isPhoto, qpDecode, safeResponseType } from './mime.ts';
import { cleanRef, FileError, Loader } from './mail-files.ts';

const enc = new TextEncoder();
const mail = (from: string, to: string, subject: string, id: string, body = 'Hello') =>
  `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nMessage-ID: <${id}>\r\nDate: Mon, 23 Nov 2026 10:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`;

Deno.test('mail import retains only the headers needed to classify replies and reports', async () => {
  const raw = 'From: customer@example.test\r\nTo: contact@brickandpane.co.uk\r\n' +
    'Subject: (TEST) Out of office\r\nMessage-ID: <reply@example.test>\r\n' +
    'In-Reply-To: <original@example.test>\r\nAuto-Submitted: auto-replied\r\n' +
    'X-Autoreply: yes\r\nList-ID: <example.test>\r\nPrecedence: bulk\r\n' +
    'Received: an unrelated transport trace\r\n\r\nBack tomorrow.';
  const account = { id: 'a1', address: 'contact@brickandpane.co.uk', mode: 'all' as const, folders: ['INBOX'], since: '2026-11-30', enabled: true };
  const { row } = await toRow(enc.encode(raw), account, 'INBOX', 1, 2, false);
  eq(row.in_reply_to, '<original@example.test>');
  eq(row.classification_headers, {
    'auto-submitted': 'auto-replied', 'x-autoreply': 'yes',
    'list-id': '<example.test>', precedence: 'bulk',
  });
});

// A fake IMAP server: folders of {uid, raw}; answers in 7-byte pieces so literals cross chunk borders.
// A message may carry its BODYSTRUCTURE (bs) and its encoded MIME parts by section (parts).
type Msg = { uid: number; raw: string; bs?: string; parts?: Record<string, string>; flags?: string; bodyUnavailable?: boolean; refused?: boolean };
function fakeServer(folders: Record<string, Msg[]>, log: string[], uidvalidity = 77) {
  let push!: (b: Uint8Array) => void;
  const readable = new ReadableStream<Uint8Array>({ start(c) { push = (b) => { for (let i = 0; i < b.length; i += 7) c.enqueue(b.slice(i, i + 7)); }; } });
  let current: Msg[] = [];
  const send = (s: string) => push(enc.encode(s));
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      const line = new TextDecoder().decode(chunk).trim();
      const [tag, ...rest] = line.split(' ');
      const cmd = rest.join(' ');
      log.push(cmd.startsWith('LOGIN') ? 'LOGIN ***' : cmd);
      if (/^LOGIN/i.test(cmd)) return send(`${tag} OK logged in\r\n`);
      if (/^EXAMINE/i.test(cmd)) {
        const name = cmd.match(/"(.*)"/)![1];
        if (name === 'Junk' && !folders.Junk) return send(`${tag} NO no such mailbox\r\n`);
        current = folders[name] ?? [];
        return send(`* ${current.length} EXISTS\r\n* OK [UIDVALIDITY ${uidvalidity}] ok\r\n${tag} OK [READ-ONLY] done\r\n`);
      }
      if (/^LIST/i.test(cmd)) return send(Object.keys(folders).map((f) => `* LIST (\\HasNoChildren) "/" "${f}"\r\n`).join('') + `${tag} OK\r\n`);
      if (/^UID SEARCH/i.test(cmd)) {
        const byId = cmd.match(/HEADER Message-ID "([^"]+)"/i)?.[1], who = cmd.match(/OR FROM "([^"]+)"/i)?.[1];
        if (byId || who) return send(`* SEARCH ${current.filter((x) => byId ? x.raw.includes(`Message-ID: ${byId}`) : x.raw.split('\r\n\r\n')[0].includes(who!)).map((x) => x.uid).join(' ')}\r\n${tag} OK\r\n`);
        const m = cmd.match(/UID (\d+):\*/);
        const from = m ? Number(m[1]) : 0;
        let uids = current.map((x) => x.uid).filter((u) => u >= from);
        if (m && !uids.length && current.length) uids = [current[current.length - 1].uid]; // n:* always matches the last
        return send(`* SEARCH ${uids.join(' ')}\r\n${tag} OK\r\n`);
      }
      if (/^UID FETCH/i.test(cmd)) {
        const ids = cmd.match(/^UID FETCH ([\d,]+)/i)![1].split(',').map(Number);
        let out = '';
        // Zimbra answers NO to a FETCH that includes an email whose file it cannot read.
        if (!/\(UID FLAGS\)/i.test(cmd) && current.some((x) => x.refused && ids.includes(x.uid))) return send(`${tag} NO FETCH failed\r\n`);
        if (/\(UID FLAGS\)/i.test(cmd)) {
          for (const [n, msg] of current.entries()) if (ids.includes(msg.uid)) out += `* ${n + 1} FETCH (UID ${msg.uid} FLAGS (${msg.flags ?? ''}))\r\n`;
          return send(`${out}${tag} OK\r\n`);
        }
        if (/BODYSTRUCTURE/i.test(cmd)) {
          for (const [n, msg] of current.entries()) if (ids.includes(msg.uid) && msg.bs) out += `* ${n + 1} FETCH (UID ${msg.uid} BODYSTRUCTURE ${msg.bs})\r\n`;
          return send(`${out}${tag} OK\r\n`);
        }
        const sec = cmd.match(/BODY\.PEEK\[(\d[\d.]*)\]/i)?.[1];
        if (sec) {
          for (const [n, msg] of current.entries()) {
            const p = ids.includes(msg.uid) ? msg.parts?.[sec] : undefined;
            if (p !== undefined) out += `* ${n + 1} FETCH (UID ${msg.uid} BODY[${sec}] {${enc.encode(p).length}}\r\n${p})\r\n`;
          }
          return send(`${out}${tag} OK\r\n`);
        }
        for (const [n, msg] of current.entries()) {
          if (!ids.includes(msg.uid)) continue;
          const head = msg.raw.split('\r\n\r\n')[0] + '\r\n\r\n';
          const part = /HEADER\.FIELDS/i.test(cmd) ? head.split('\r\n').filter((l) => new RegExp(`^(${cmd.match(/HEADER\.FIELDS \(([^)]*)\)/i)![1].split(' ').join('|')}):`, 'i').test(l)).join('\r\n') + '\r\n\r\n'
            : /BODY\.PEEK\[HEADER\]/i.test(cmd) ? head : /BODY\.PEEK\[\]/i.test(cmd) && !msg.bodyUnavailable ? msg.raw : null;
          const bytes = part === null ? null : enc.encode(part);
          out += `* ${n + 1} FETCH (UID ${msg.uid} RFC822.SIZE ${msg.raw.length}${bytes ? ` BODY[] {${bytes.length}}\r\n${part}` : ''})\r\n`;
        }
        return send(`${out}${tag} OK\r\n`);
      }
      if (/^LOGOUT/i.test(cmd)) return send(`* BYE\r\n${tag} OK\r\n`);
      send(`${tag} BAD unknown\r\n`);
    },
  });
  return { conn: { readable, writable, close() {} } as Conn, hello: () => send('* OK IMAP ready\r\n') };
}

// Enough of supabase-js for syncMail.
function fakeDb(known: string[]) {
  const t: Record<string, Record<string, unknown>[]> = {
    mail_accounts: [
      { id: 'a1', address: 'contact@brickandpane.co.uk', mode: 'all', folders: ['INBOX', 'Sent'], since: '2026-09-01', enabled: true, created_at: '1' },
      { id: 'a2', address: 'kate@brickandpane.co.uk', mode: 'known', folders: ['INBOX', 'Sent'], since: '2026-09-01', enabled: true, created_at: '2' },
    ],
    mail_folder_state: [], mail_messages: [], mail_header_scan: [], mail_message_boxes: [], mail_unfetched: [], mail_backfill: known.map((addr) => ({ account_id: 'a2', addr })),
  };
  const uploads: string[] = [];
  const q = (name: string) => {
    let rows = () => t[name];
    const filters: [string, unknown][] = [];
    const tests: ((r: Record<string, unknown>) => boolean)[] = [];
    const match = (r: Record<string, unknown>) => filters.every(([k, v]) => r[k] === v) && tests.every((f) => f(r));
    let op: 'select' | 'update' = 'select'; let patch: Record<string, unknown> = {};
    const b = {
      select: () => b, order: () => b, limit: () => b,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return b; },
      neq: (k: string, v: unknown) => { tests.push((r) => r[k] !== v); return b; },
      is: (k: string, v: unknown) => { tests.push((r) => (r[k] ?? null) === v); return b; },
      gte: (k: string, v: string) => { tests.push((r) => String(r[k]) >= v); return b; },
      in: (k: string, v: unknown[]) => { tests.push((r) => v.includes(r[k])); return b; },
      maybeSingle: async () => ({ data: rows().find(match) ?? null }),
      update: (p: Record<string, unknown>) => { op = 'update'; patch = p; return b; },
      upsert: async (rs: Record<string, unknown> | Record<string, unknown>[], opts: { ignoreDuplicates?: boolean } = {}) => {
        for (const r of Array.isArray(rs) ? rs : [rs]) {
          const key = (x: Record<string, unknown>) => [x.account_id ?? x.account, x.folder, x.uid ?? '', x.addr ?? ''].join('|');
          const i = rows().findIndex((x) => key(x) === key(r)); if (i < 0) rows().push({ id: crypto.randomUUID(), ...r }); else if (!opts.ignoreDuplicates) rows()[i] = r;
        }
        return { error: null };
      },
      insert: async (r: Record<string, unknown>) => {
        if (String(r.subject).includes('refused by the database')) return { error: { code: '22P05', message: 'unsupported Unicode escape sequence' } };
        if (r.message_id && rows().some((x) => x.message_id === r.message_id)) return { error: { code: '23505', message: 'dup' } };
        rows().push({ id: r.id ?? crypto.randomUUID(), ...r }); return { error: null };
      },
      then: (res: (v: unknown) => void) => {
        if (op === 'update') { rows().filter(match).forEach((r) => Object.assign(r, patch)); return res({ error: null }); }
        res({ data: rows().filter(match) });
      },
    };
    rows = () => t[name];
    return b;
  };
  return {
    t, uploads,
    from: q,
    rpc: async (fn: string) => fn === 'mail_known_addresses' ? { data: known.map((addr) => ({ addr })) } : { error: { message: fn } },
    storage: { from: () => ({ upload: async (p: string) => { uploads.push(p); return { error: null }; } }) },
  };
}

Deno.test('helpers: secret names, addresses, direction, known, text from HTML, file names', () => {
  eq(secretName('contact@brickandpane.co.uk'), 'MAIL_PASSWORD_CONTACT');
  eq(flat([{ address: 'A@X.com', name: 'A' }, { name: 'team', group: [{ address: 'b@y.com' }] }]), [{ address: 'a@x.com', name: 'A' }, { address: 'b@y.com', name: '' }]);
  eq(directionOf('Kate@BrickAndPane.co.uk', 'contact@brickandpane.co.uk'), 'in'); // a colleague's mail in contact@'s INBOX
  eq(directionOf('Contact@BrickAndPane.co.uk', 'contact@brickandpane.co.uk'), 'out');
  eq(directionOf('kate@brickandpane.co.uk', 'kate@brickandpane.co.uk', 'Sent'), 'out');
  eq(directionOf('kate@brickandpane.co.uk', 'contact@brickandpane.co.uk', 'Sent'), 'out');
  eq(directionOf('chris@brickandpane.co.uk', 'kate@brickandpane.co.uk', 'INBOX', ['client@gmail.com', 'kate@brickandpane.co.uk']), 'out');
  eq(directionOf('chris@brickandpane.co.uk', 'kate@brickandpane.co.uk', 'INBOX', ['kate@brickandpane.co.uk']), 'in');
  eq(directionOf('client@gmail.com', 'contact@brickandpane.co.uk'), 'in');
  eq(outsiders(['kate@brickandpane.co.uk', 'X@a.com', 'x@a.com']), ['x@a.com']);
  const k = { addrs: new Set(['client@gmail.com']), domains: ['@okna.pl'] };
  assert(isKnown(k, ['kate@brickandpane.co.uk', 'client@gmail.com']));
  assert(isKnown(k, ['jan@okna.pl']));
  assert(!isKnown(k, ['mum@gmail.com', 'kate@brickandpane.co.uk']));
  assert(isKnown(k, ['chris@brickandpane.co.uk', 'kate@brickandpane.co.uk'])); // the team's own mail (BP-K-01)
  eq(htmlToText('<p>Hi&nbsp;Kate</p><script>x()</script><div>Line&amp;2</div>'), 'Hi Kate\nLine&2');
  eq(safeName('../../etc\u202e/passwd.pdf'), 'etc-passwd.pdf');
  eq(imapDate(new Date('2026-11-03T00:00:00Z')), '3-Nov-2026');
});

Deno.test('imap: only PEEK fetches are allowed', async () => {
  const log: string[] = [];
  const s = fakeServer({}, log);
  const imap = new Imap(s.conn);
  await imap.fetch([1], 'BODY[]').then(() => assert(false), (e) => eq(e.message, 'fetch must PEEK'));
  await imap.fetch([1], 'RFC822').then(() => assert(false), (e) => eq(e.message, 'fetch must PEEK'));
  eq(log, []);
});

Deno.test('sync: contact@ whole, kate@ only known people, read only, each mail once, resumes', async () => {
  const boxes: Record<string, Record<string, Msg[]>> = {
    'contact@brickandpane.co.uk': {
      INBOX: [{ uid: 1, raw: mail('Stranger <new@gmail.com>', 'contact@brickandpane.co.uk', 'Sash windows?', 'm1@x'), flags: '\\Seen \\Answered' },
              { uid: 2, raw: mail('Client <client@gmail.com>', 'contact@brickandpane.co.uk', 'Re: quote', 'm2@x') }],
      Sent: [],
    },
    'kate@brickandpane.co.uk': {
      INBOX: [{ uid: 5, raw: mail('Mum <mum@gmail.com>', 'kate@brickandpane.co.uk', 'Sunday lunch', 'p1@x', 'PRIVATE') },
              { uid: 6, raw: mail('Okna <jan@okna.pl>', 'kate@brickandpane.co.uk', 'Offer', 'm3@x') }],
      Sent: [{ uid: 9, raw: mail('Kate <kate@brickandpane.co.uk>', 'client@gmail.com', 'Re: quote', 'm2@x') }, // same mail as contact@ uid 2
             { uid: 10, raw: mail('Kate <kate@brickandpane.co.uk>', 'client@gmail.com', 'Drawings', 'm4@x') }],
    },
  };
  const env = { MAIL_PASSWORD_CONTACT: 'x', MAIL_PASSWORD_KATE: 'y' } as Record<string, string>;
  const get = Deno.env.get; Deno.env.get = (k: string) => env[k];
  try {
    const db = fakeDb(['client@gmail.com', '@okna.pl']);
    const logs: string[][] = [];
    const order = ['contact@brickandpane.co.uk', 'kate@brickandpane.co.uk'];
    let n = 0;
    const connect = async () => {
      const log: string[] = []; logs.push(log);
      const s = fakeServer(boxes[order[n++ % 2]], log);
      const imap = new Imap(s.conn); s.hello(); await imap.readResponse(); return imap;
    };
    const r = await syncMail(db, connect) as Record<string, number>;
    eq([r.saved, r.failed, r.nopassword], [4, 0, 0]); // m1, m2 (contact@), m3, m4 (kate@); m2 again from kate@ Sent is a duplicate
    const subjects = db.t.mail_messages.map((m) => m.subject).sort();
    eq(subjects, ['Drawings', 'Offer', 'Re: quote', 'Sash windows?']);
    assert(!db.t.mail_messages.some((m) => String(m.body_text).includes('PRIVATE')), 'private mail is not kept');
    const all = logs.flat();
    assert(!all.some((c) => /STORE|COPY|MOVE|EXPUNGE|APPEND|DELETE|SELECT |\bBODY\[/i.test(c)), `read-only commands: ${all.join(' | ')}`);
    const kate = logs[1].join('\n');
    assert(!/UID FETCH 5 \(UID BODY\.PEEK\[\]\)/.test(kate), 'the private mail body is never fetched');
    eq(db.t.mail_messages.find((m) => m.subject === 'Drawings')!.direction, 'out');
    // 0066: m2 is kept once, and kate@'s Sent copy of it is recorded as that mailbox's.
    eq(db.t.mail_message_boxes.map((b) => `${b.account_id}/${b.folder}/${b.uid}`), ['a2/Sent/9']);
    // Next run: nothing new.
    const again = await syncMail(db, connect) as Record<string, number>;
    eq(again.saved, 0);
    eq(db.t.mail_folder_state.map((s) => `${s.account_id}/${s.folder}:${s.last_uid}`).sort(), ['a1/INBOX:2', 'a1/Sent:0', 'a2/INBOX:6', 'a2/Sent:10']);
    // 0061: what the mailbox says, read only — m1 read and answered in the webmail; m2 then moved out of INBOX there.
    const m1 = db.t.mail_messages.find((m) => m.subject === 'Sash windows?')!, m2 = db.t.mail_messages.find((m) => m.subject === 'Re: quote')!;
    eq([m1.seen_in_mailbox, m1.answered_in_mailbox, m1.in_mailbox], [true, true, true]);
    eq([m2.seen_in_mailbox, m2.in_mailbox], [false, true]);
    boxes['contact@brickandpane.co.uk'].INBOX.pop();
    await syncMail(db, connect);
    eq(m2.in_mailbox, false);
    assert(!logs.flat().some((c) => /STORE|COPY|MOVE|EXPUNGE|APPEND|DELETE|SELECT /i.test(c)), 'flags are only read');
  } finally { Deno.env.get = get; }
});

// One mailbox, run after run, against the same folders.
async function oneBox(address: string, folders: Record<string, Msg[]>, known: string[] = []) {
  const db = fakeDb(known);
  db.t.mail_accounts = db.t.mail_accounts.filter((x) => x.address === address);
  const box = { uidvalidity: 77, log: [] as string[] };
  const connect = async () => {
    const server = fakeServer(folders, box.log, box.uidvalidity);
    const imap = new Imap(server.conn);
    server.hello();
    await imap.readResponse();
    return imap;
  };
  const run = async () => {
    const env = Deno.env.get;
    Deno.env.get = (key) => key.startsWith('MAIL_PASSWORD_') ? 'test' : undefined;
    try { return await syncMail(db, connect) as Record<string, number>; } finally { Deno.env.get = env; }
  };
  return { db, box, run, subjects: () => db.t.mail_messages.map((m) => m.subject), cursor: () => db.t.mail_folder_state.map((s) => `${s.folder}:${s.last_uid}`) };
}
const ours = 'contact@brickandpane.co.uk';

for (const how of ['bodyUnavailable', 'refused'] as const) {
  Deno.test(`sync: an unreadable email (${how}) waits on a list, the rest of the mailbox comes in, and it is imported later`, async () => {
    const bad: Msg = { uid: 3, raw: mail('New client <new@example.test>', ours, '(TEST) Sash windows', 'bad@example.test'), [how]: true };
    const m = await oneBox(ours, {
      INBOX: [bad, { uid: 4, raw: mail('client@example.test', ours, 'Next enquiry', 'next@example.test') }],
      Sent: [{ uid: 1, raw: mail(ours, 'client@example.test', 'Our reply', 'sent@example.test') }],
    });
    const first = await m.run();
    eq([first.saved, first.unfetched, first.failed], [2, 1, 0]);
    eq(m.subjects(), ['Next enquiry', 'Our reply']);
    eq(m.cursor(), ['INBOX:4', 'Sent:1']);
    const w = m.db.t.mail_unfetched[0];
    eq([m.db.t.mail_unfetched.length, w.uid, w.tries, w.resolved_at], [1, 3, 1, null]);
    // The body alone is missing: the sender and the subject say what to look for in Zimbra.
    if (how === 'bodyUnavailable') eq([w.reason, w.from_addr, w.from_name, w.subject], ['body', 'new@example.test', 'New client', '(TEST) Sash windows']);
    const second = await m.run();
    eq([second.saved, second.failed, w.tries, w.resolved_at], [0, 0, 2, null]);
    bad[how] = false;
    const third = await m.run();
    eq([third.saved, w.outcome, m.subjects().includes('(TEST) Sash windows')], [1, 'imported', true]);
    eq((await m.run()).saved, 0);
    eq(m.db.t.mail_unfetched.length, 1);
    assert(!m.box.log.some((c) => /STORE|COPY|MOVE|EXPUNGE|APPEND|DELETE|SELECT |\bBODY\[/i.test(c)), 'read-only commands');
  });
}

Deno.test('sync: a waiting email deleted in Zimbra, or a folder numbered anew, leaves the list', async () => {
  const folders: Record<string, Msg[]> = { INBOX: [{ uid: 3, raw: mail('a@example.test', ours, 'One', 'one@example.test'), refused: true }, { uid: 5, raw: mail('b@example.test', ours, 'Two', 'two@example.test'), refused: true }], Sent: [] };
  const m = await oneBox(ours, folders);
  await m.run();
  folders.INBOX.shift();
  await m.run();
  eq(m.db.t.mail_unfetched.map((w) => [w.uid, w.outcome ?? null]), [[3, 'gone'], [5, null]]);
  m.box.uidvalidity = 78; folders.INBOX[0].refused = false;
  await m.run();
  eq([m.db.t.mail_unfetched[1].outcome, m.subjects()], ['gone', ['Two']]);
});

Deno.test('sync: after three days an unreadable email is no longer tried and stays on the list', async () => {
  const m = await oneBox(ours, { INBOX: [{ uid: 3, raw: mail('a@example.test', ours, 'One', 'one@example.test'), bodyUnavailable: true }], Sent: [] });
  await m.run();
  const w = m.db.t.mail_unfetched[0];
  w.first_at = new Date(Date.now() - 4 * 864e5).toISOString();
  await m.run();
  eq([w.tries, w.resolved_at], [1, null]);
});

Deno.test('sync: an email the database refuses waits on the list too', async () => {
  const m = await oneBox(ours, { INBOX: [{ uid: 3, raw: mail('a@example.test', ours, 'refused by the database', 'one@example.test') }, { uid: 4, raw: mail('b@example.test', ours, 'Two', 'two@example.test') }], Sent: [] });
  eq((await m.run()).failed, 0);
  eq([m.subjects(), m.db.t.mail_unfetched.map((w) => w.reason)], [['Two'], ['save']]);
});

Deno.test('sync: kate@ - an unreadable private email leaves no name or subject on the list, and is never kept', async () => {
  const mum: Msg = { uid: 5, raw: mail('Mum <mum@example.test>', 'kate@brickandpane.co.uk', 'Sunday lunch', 'p1@example.test', 'PRIVATE'), refused: true };
  const m = await oneBox('kate@brickandpane.co.uk', { INBOX: [mum, { uid: 6, raw: mail('jan@okna.pl', 'kate@brickandpane.co.uk', 'Offer', 'o1@example.test') }], Sent: [] }, ['@okna.pl']);
  await m.run();
  eq(m.subjects(), ['Offer']);
  assert(!/mum|lunch|PRIVATE/i.test(JSON.stringify(m.db.t.mail_unfetched)), 'nothing about the private email is written down');
  mum.refused = false;
  await m.run();
  eq([m.db.t.mail_unfetched[0].outcome, m.subjects()], ['unknown', ['Offer']]);
  assert(!m.box.log.some((c) => /UID FETCH 5 \(UID BODY\.PEEK\[\]\)/.test(c)), 'its body is never fetched');
});

Deno.test('header review: kate@ mail with unknown people, headers only, nothing else', async () => {
  const box = {
    INBOX: [{ uid: 5, raw: mail('Mum <mum@gmail.com>', 'kate@brickandpane.co.uk', 'Sunday lunch', 'p1@x', 'PRIVATE') },
            { uid: 6, raw: mail('Okna <jan@okna.pl>', 'kate@brickandpane.co.uk', 'Offer', 'm3@x') },
            { uid: 7, raw: mail('New Client <new@client.co.uk>', 'kate@brickandpane.co.uk', 'Quote for 4 Elm Road', 'n1@x', 'SECRET BODY') }],
    Sent: [],
  };
  const env = { MAIL_PASSWORD_KATE: 'y' } as Record<string, string>;
  const get = Deno.env.get; Deno.env.get = (k: string) => env[k];
  try {
    const db = fakeDb(['@okna.pl']);
    const log: string[] = [];
    const connect = async () => { const s = fakeServer(box, log); const imap = new Imap(s.conn); s.hello(); await imap.readResponse(); return imap; };
    eq(await scanHeaders(db, { account: 'contact@brickandpane.co.uk', folder: 'INBOX' }, connect), { error: 'account' }); // contact@ is read whole anyway
    const r = await scanHeaders(db, { account: 'kate@brickandpane.co.uk', folder: 'INBOX' }, connect);
    eq(r, { stored: 2, next: null });
    eq(db.t.mail_header_scan.map((x) => x.subject).sort(), ['Quote for 4 Elm Road', 'Sunday lunch']); // the known supplier is not listed
    assert(!JSON.stringify(db.t).includes('SECRET BODY') && !JSON.stringify(db.t).includes('PRIVATE'), 'no body is kept');
    assert(!log.some((c) => /BODY\.PEEK\[\]|BODY\[|STORE|COPY|MOVE|EXPUNGE|APPEND/i.test(c)), log.join(' | '));
    eq(db.t.mail_messages.length, 0);
  } finally { Deno.env.get = get; }
});

// --- attachments stay in Zimbra (29.11.2026) ------------------------------------------------------------------------
const b64s = (s: string) => { let bin = ''; for (const b of enc.encode(s)) bin += String.fromCharCode(b); return btoa(bin); };
// multipart/mixed: text, a PDF, a Word file with an RFC 2231 Polish name, an HTML body with an inline logo, a forwarded mail.
const BS = `(("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" 5 1 NIL NIL NIL NIL)("APPLICATION" "PDF" ("NAME" "plan.pdf") NIL NIL "BASE64" 78 NIL ("ATTACHMENT" ("FILENAME" "plan.pdf")) NIL NIL)` +
  `("APPLICATION" "VND.OPENXMLFORMATS-OFFICEDOCUMENT.WORDPROCESSINGML.DOCUMENT" NIL NIL NIL "BASE64" 8 NIL ("ATTACHMENT" ("FILENAME*" "utf-8''Wycena%20%C5%81%C3%B3d%C5%BA.docx")) NIL NIL)` +
  `(("TEXT" "HTML" ("CHARSET" "utf-8") NIL NIL "QUOTED-PRINTABLE" 20 1 NIL NIL NIL NIL)("IMAGE" "PNG" ("NAME" "logo.png") "<logo@x>" NIL "BASE64" 8 NIL ("INLINE" ("FILENAME" "logo.png")) NIL NIL) "RELATED" ("BOUNDARY" "b2") NIL NIL NIL)` +
  `("MESSAGE" "RFC822" NIL NIL NIL "7BIT" 300 ("date" "Old mail" NIL NIL NIL NIL NIL NIL NIL NIL) ("TEXT" "PLAIN" NIL NIL NIL "7BIT" 10 1 NIL NIL NIL NIL) 12 NIL NIL NIL NIL) "MIXED" ("BOUNDARY" "b1") NIL NIL NIL)`;

Deno.test('mime: BODYSTRUCTURE gives each attachment its section, name, type and size', () => {
  const root = bodystructureOf(`* 3 FETCH (UID 9 BODYSTRUCTURE ${BS})`);
  eq(attachmentsOf(root), [
    { name: 'plan.pdf', type: 'application/pdf', size: 57, part: '2', enc: 'base64', path: null },
    { name: 'Wycena Łódź.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 5, part: '3', enc: 'base64', path: null },
    { name: 'logo.png', type: 'image/png', size: 5, part: '4.2', enc: 'base64', cid: 'logo@x', inline: true, path: null },
    { name: 'forwarded-message.eml', type: 'message/rfc822', size: 300, part: '5', enc: '7bit', path: null },
  ]);
  // One part only (no multipart): section 1; an RFC 2047 name; a name sent as a literal.
  const single = bodystructureOf(`* 1 FETCH (UID 4 BODYSTRUCTURE ("APPLICATION" "PDF" ("NAME" "=?UTF-8?B?${b64s('Łódź.pdf')}?=") NIL NIL "BASE64" 100 NIL NIL NIL NIL))`);
  eq(attachmentsOf(single).map((a) => [a.part, a.name]), [['1', 'Łódź.pdf']]);
  const lit = bodystructureOf('* 1 FETCH (UID 4 BODYSTRUCTURE ("APPLICATION" "PDF" ("NAME" {#0}) NIL NIL "BASE64" 10 NIL NIL NIL NIL))', [enc.encode('Okno ż.pdf')]);
  eq(attachmentsOf(lit)[0].name, 'Okno ż.pdf');
  // A plain text mail has none; a path or a direction trick in a name is cut out.
  eq(attachmentsOf(bodystructureOf('* 1 FETCH (UID 1 BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" 5 1 NIL NIL NIL NIL))')), []);
  eq(displayName('../../etc‮/passwd.pdf'), 'etc-passwd.pdf');
  eq(decodeWords('=?iso-8859-2?Q?Wycena_=B3=F3d=BC?= =?UTF-8?B?LnBkZg==?='), 'Wycena łódź.pdf');
});

// A photo pasted into the text (iPhone, Outlook) next to a small logo: both keep their section and the inline mark, so an
// email of ours with a big picture in the signature still is not "a file was sent" (mail_thread_facts); the size tells them apart.
Deno.test('mime: photos in the text of an email are listed with their section; without BODYSTRUCTURE the photo stays, the logo does not', () => {
  const part = (name: string, id: string, size: number, type = 'JPEG') => `("IMAGE" "${type}" ("NAME" "${name}") "<${id}>" NIL "BASE64" ${size} NIL ("INLINE" ("FILENAME" "${name}")) NIL NIL)`;
  const root = bodystructureOf(`* 3 FETCH (UID 9 BODYSTRUCTURE (("TEXT" "HTML" ("CHARSET" "utf-8") NIL NIL "7BIT" 20 1 NIL NIL NIL NIL)${part('IMG_1.jpeg', 'p@x', 400000)}${part('logo.png', 'l@x', 6000, 'PNG')} "RELATED" ("BOUNDARY" "b") NIL NIL NIL))`);
  const list = attachmentsOf(root);
  eq(list.map((a) => [a.part, a.name, a.inline, isPhoto(a.type, a.size)]), [['2', 'IMG_1.jpeg', true, true], ['3', 'logo.png', true, false]]);
  eq([isPhoto('image/heic', 30_000), isPhoto('image/png', 29_999), isPhoto('image/gif', 90_000), isPhoto('application/pdf', 90_000), isPhoto()], [true, false, false, false, false]);
  const pic = (filename: string, mimeType: string, n: number) => ({ filename, mimeType, content: new ArrayBuffer(n), disposition: 'inline', contentId: '<x>' });
  eq(fallbackAttachments({ attachments: [pic('', 'image/jpeg', 50_000), pic('logo.png', 'image/png', 4_000), { filename: 'plan.pdf', mimeType: 'application/pdf', content: new ArrayBuffer(9), disposition: 'attachment' }] }), [
    { name: 'attachment.jpg', inline: true, type: 'image/jpeg', size: 50_000, part: null, path: null }, { name: 'plan.pdf', type: 'application/pdf', size: 9, part: null, path: null }]);
});

Deno.test('mime: base64 and quoted-printable decode byte for byte; headers for the browser; references checked', () => {
  eq(new TextDecoder().decode(base64Decode(enc.encode('SGVs\r\nbG8h'))), 'Hello!');
  eq(new TextDecoder().decode(base64Decode(enc.encode(b64s('Zażółć') + '\r\n'))), 'Zażółć');
  eq(new TextDecoder().decode(qpDecode(enc.encode('Za=C5=BC=C3=B3=C5=82=\r\nw =3D x'))), 'Zażółw = x');
  eq(contentDisposition('Wycena Łódź.pdf'), `inline; filename="Wycena __d_.pdf"; filename*=UTF-8''Wycena%20%C5%81%C3%B3d%C5%BA.pdf`);
  eq(safeResponseType('application/pdf'), 'application/pdf');
  eq(safeResponseType('text/html'), 'text/plain; charset=utf-8');
  eq(safeResponseType('image/svg+xml'), 'text/plain; charset=utf-8');
  eq(safeResponseType('text/plain'), 'text/plain; charset=utf-8');
  eq(safeResponseType('bad type'), 'application/octet-stream');
  eq(cleanRef({ kind: 'mail', message_id: '00000000-0000-4000-8000-000000000001', index: 2 }), { kind: 'mail', message_id: '00000000-0000-4000-8000-000000000001', index: 2 });
  eq(cleanRef({ kind: 'mail', message_id: 'x', index: 2 }), null);
  eq(cleanRef({ kind: 'file', path: '/etc/passwd' }), null);
});

Deno.test('sync: attachments are recorded with their section, nothing is uploaded; a mail filed by the CRM is not kept twice', async () => {
  const raw = mail('Client <client@gmail.com>', 'contact@brickandpane.co.uk', 'Drawings', 'att1@x');
  const box = { INBOX: [{ uid: 3, raw, bs: BS }], Sent: [] };
  const env = { MAIL_PASSWORD_CONTACT: 'x' } as Record<string, string>;
  const get = Deno.env.get; Deno.env.get = (k: string) => env[k];
  try {
    const db = fakeDb([]);
    db.t.mail_accounts = db.t.mail_accounts.slice(0, 1);
    const log: string[] = [];
    const connect = async () => { const s = fakeServer(box, log); const imap = new Imap(s.conn); s.hello(); await imap.readResponse(); return imap; };
    const r = await syncMail(db, connect) as Record<string, number>;
    eq(r.saved, 1);
    const atts = db.t.mail_messages[0].attachments as Record<string, unknown>[];
    eq(atts.map((a) => [a.part, a.name, a.path]), [['2', 'plan.pdf', null], ['3', 'Wycena Łódź.docx', null], ['4.2', 'logo.png', null], ['5', 'forwarded-message.eml', null]]);
    eq(db.uploads, []);
    assert(log.includes('UID FETCH 3 (UID BODYSTRUCTURE)'), log.join(' | '));
    assert(!log.some((c) => /STORE|COPY|MOVE|EXPUNGE|APPEND|SELECT /i.test(c)), log.join(' | '));
    // Sent from the CRM and appended to "Sent": the same Message-ID is already filed, so it is not kept again.
    const db2 = fakeDb([]); db2.t.mail_accounts = db2.t.mail_accounts.slice(0, 1);
    db2.t.mail_messages.push({ message_id: '<att1@x>', folder: 'CRM' });
    const again = await syncMail(db2, connect) as Record<string, number>;
    eq([again.saved, db2.t.mail_messages.length], [0, 1]);
  } finally { Deno.env.get = get; }
});

// Enough of supabase-js for the Loader: rows by id, files in buckets.
function loaderDb(rows: Record<string, Record<string, unknown>[]>, files: Record<string, string>) {
  return {
    from: (name: string) => {
      const f: [string, unknown][] = [];
      const hit = () => (rows[name] ?? []).filter((r) => f.every(([k, v]) => r[k] === v));
      const b = { select: () => b, eq: (k: string, v: unknown) => { f.push([k, v]); return b; },
        upsert: async (r: Record<string, unknown>) => { (rows[name] ??= []).push(r); return { error: null }; },
        then: (res: (v: unknown) => void) => res({ data: hit() }),
        maybeSingle: async () => ({ data: hit()[0] ?? null }) };
      return b;
    },
    storage: { from: (bucket: string) => ({ download: async (p: string) => files[`${bucket}/${p}`] !== undefined ? { data: new Blob([files[`${bucket}/${p}`]], { type: '' }) } : { data: null, error: { message: 'not found' } } }) },
  };
}

Deno.test('mail-attachment: one part fetched read only and decoded; old copies and sent references followed', async () => {
  const M = '00000000-0000-4000-8000-000000000001', OLD = '00000000-0000-4000-8000-000000000002', SENT = '00000000-0000-4000-8000-000000000003', D = '00000000-0000-4000-8000-0000000000dd';
  const pdf = '%PDF-1.4 demo drawing';
  const box = { INBOX: [{ uid: 3, raw: 'x', bs: BS, parts: { '2': b64s(pdf).replace(/(.{8})/g, '$1\r\n'), '3': b64s('PK docx') } }] };
  const meta = attachmentsOf(bodystructureOf(`* 3 FETCH (UID 9 BODYSTRUCTURE ${BS})`));
  const db = loaderDb({
    mail_accounts: [{ id: 'a1', address: 'contact@brickandpane.co.uk' }],
    mail_messages: [
      { id: M, account_id: 'a1', folder: 'INBOX', uidvalidity: 77, uid: 3, attachments: meta },
      { id: OLD, account_id: 'a1', folder: 'INBOX', uidvalidity: 77, uid: 3, attachments: [{ name: 'old.pdf', type: 'application/pdf', size: 3, path: 'a1/u/old.pdf' }, { name: 'plan.pdf', type: 'application/pdf', size: 57, path: null }] },
      { id: SENT, account_id: 'a1', folder: 'CRM', uidvalidity: 0, uid: 1, attachments: [{ kind: 'mail', message_id: M, index: 1, name: 'Wycena Łódź.docx', type: 'application/x', size: 7 }, { kind: 'doc', document_id: D, name: 'Survey.pdf', type: 'application/pdf', size: 3 }] },
    ],
    documents: [{ id: D, title: 'Survey', storage_path: 'p1/11111111-2222-4333-8444-555555555555-Survey.pdf', size_bytes: 3 }],
  }, { 'mail-files/a1/u/old.pdf': 'OLD', 'project-files/p1/11111111-2222-4333-8444-555555555555-Survey.pdf': 'DOC' });
  const log: string[] = [];
  let connects = 0;
  const connect = async () => { connects++; const s = fakeServer(box, log); const imap = new Imap(s.conn); s.hello(); await imap.readResponse(); return imap; };
  const L = new Loader(db, connect, (k) => (k === 'MAIL_PASSWORD_CONTACT' ? 'pw' : undefined));
  const f = await L.mailPart(M, 0);
  eq([f.name, f.type, new TextDecoder().decode(f.bytes)], ['plan.pdf', 'application/pdf', pdf]);
  eq(new TextDecoder().decode((await L.mailPart(OLD, 0)).bytes), 'OLD');                 // copied before: from the bucket
  eq(new TextDecoder().decode((await L.mailPart(OLD, 1)).bytes), pdf);                   // no section: found by name
  const s1 = await L.mailPart(SENT, 0);
  eq([s1.name, new TextDecoder().decode(s1.bytes)], ['Wycena Łódź.docx', 'PK docx']);    // sent from the CRM: the reference
  const s2 = await L.mailPart(SENT, 1);
  eq([s2.name, s2.type, new TextDecoder().decode(s2.bytes)], ['Survey.pdf', 'application/pdf', 'DOC']);
  await L.mailPart(M, 0, 10).then(() => assert(false), (e) => eq((e as FileError).status, 413));
  await L.mailPart(M, 9).then(() => assert(false), (e) => eq((e as FileError).status, 404));
  await L.close();
  eq(connects, 1); // one connection for the whole request
  assert(log.includes('EXAMINE "INBOX"') && log.includes('UID FETCH 3 (UID BODY.PEEK[2])'), log.join(' | '));
  assert(!log.some((c) => /STORE|COPY|MOVE|EXPUNGE|APPEND|DELETE|SELECT |\bBODY\[/i.test(c)), log.join(' | '));
  // The folder changed since the sync read it (another UIDVALIDITY): refused, nothing fetched.
  const L2 = new Loader(db, async () => { const s = fakeServer(box, [], 78); const imap = new Imap(s.conn); s.hello(); await imap.readResponse(); return imap; }, () => 'pw');
  await L2.mailPart(M, 0).then(() => assert(false), (e) => eq((e as FileError).status, 409));
  await L2.close();
  // No password for the mailbox.
  const L3 = new Loader(db, connect, () => undefined);
  await L3.mailPart(M, 0).then(() => assert(false), (e) => eq((e as FileError).status, 503));
});

// ---------- audit of 24.12.2026 ----------
const reply = (from: string, to: string, subject: string, id: string, answers: string, body = 'Hello') => mail(from, to, subject, id, body).replace('Date:', `In-Reply-To: <${answers}>\r\nReferences: <first@x> <${answers}>\r\nDate:`);
const K = 'kate@brickandpane.co.uk';

Deno.test('sync: kate@ - an answer to an email the CRM has comes in, whoever writes it; other private mail still does not', async () => {
  const s = await oneBox(K, { INBOX: [
    { uid: 1, raw: reply('Factory <sales@factory.example>', K, 'Re: Order', 'r1@x', 'order@brickandpane.co.uk') },
    { uid: 2, raw: reply('Mum <mum@gmail.com>', K, 'Re: Sunday', 'r2@x', 'private@x', 'PRIVATE') },
  ], Sent: [] }, ['client@gmail.com']);
  s.db.t.mail_messages.push({ id: 'o', message_id: '<order@brickandpane.co.uk>', folder: 'CRM', subject: 'Order' });
  await s.run();
  eq(s.subjects(), ['Order', 'Re: Order']);
  assert(!s.box.log.some((c) => /UID FETCH 2 \(UID BODY\.PEEK\[\]\)/.test(c)), 'the private body is never fetched');
});

const bounce = (to: string, about: string) => `From: Mail Delivery System <MAILER-DAEMON@mx.example>\r\nTo: ${to}\r\nSubject: Undelivered Mail\r\nMessage-ID: <b-${about}>\r\nDate: Mon, 23 Nov 2026 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/report; report-type=delivery-status; boundary="B"\r\n\r\n--B\r\nContent-Type: text/plain\r\n\r\n550 5.1.1 No such user\r\n--B\r\nContent-Type: message/rfc822\r\n\r\nFrom: ${to}\r\nMessage-ID: <${about}>\r\nSubject: Our quotation\r\n\r\nHi\r\n--B--\r\n`;
Deno.test('sync: a delivery failure is tied to the email it is about; in kate@ one about a private email leaves nothing', async () => {
  const s = await oneBox(K, { INBOX: [{ uid: 1, raw: bounce(K, 'offer@brickandpane.co.uk') }, { uid: 2, raw: bounce(K, 'private@brickandpane.co.uk') }], Sent: [] });
  s.db.t.mail_messages.push({ id: 'o', message_id: '<offer@brickandpane.co.uk>', folder: 'CRM', subject: 'Offer' });
  await s.run();
  eq(s.db.t.mail_messages.slice(1).map((m) => (m.classification_headers as Record<string, string>)['original-message-id']), ['<offer@brickandpane.co.uk>']);
  eq(reportedId(enc.encode('Message-ID: <own@x>\r\n\r\nno copy attached'), '<own@x>'), null);
});

Deno.test('sync: an address the CRM has just learnt: what it wrote before comes in, once', async () => {
  const s = await oneBox(K, { INBOX: [{ uid: 1, raw: mail('Jan <jan@okna.example>', K, 'Price list', 'j1@x') }, { uid: 2, raw: mail('Mum <mum@gmail.com>', K, 'Lunch', 'p@x') }], Sent: [] });
  await s.run();
  eq(s.subjects(), []);
  eq(s.cursor()[0], 'INBOX:2');
  s.db.rpc = async () => ({ data: [{ addr: 'jan@okna.example' }] });
  const r = await s.run();
  eq([s.subjects(), r.lookedup], [['Price list'], 1]);
  eq(s.db.t.mail_backfill.map((b) => b.addr), ['jan@okna.example']);
  const n = s.box.log.length; await s.run();
  assert(!s.box.log.slice(n).some((c) => /OR FROM/.test(c)), 'looked up once');
});

Deno.test('sync: Reply-To kept; a very large email still brings its text; one that killed the last run is not downloaded whole again', async () => {
  const big = mail('Jo <no-reply@forms.example>', ours, 'Drawings', 'big@x', 'x').replace('Subject:', 'Reply-To: Jo <Jo@Example.com>\r\nSubject:');
  const bs = '(("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "QUOTED-PRINTABLE" 40 2)("APPLICATION" "PDF" ("NAME" "plan.pdf") NIL NIL "BASE64" 30000000 NIL ("ATTACHMENT" ("FILENAME" "plan.pdf"))) "MIXED")';
  const s = await oneBox(ours, { INBOX: [{ uid: 4, raw: big, bs, parts: { '1': 'Three sashes, =C5=81=C3=B3d=C5=BA' } }], Sent: [] });
  s.db.t.mail_folder_state.push({ account_id: 'a1', folder: 'INBOX', uidvalidity: 77, last_uid: 0, trying_uid: 4 });
  await s.run();
  const m = s.db.t.mail_messages[0];
  eq(m.reply_to_addrs, ['jo@example.com']);
  assert(String(m.body_text).startsWith('Three sashes, Łódź\n\n[A very large email'), String(m.body_text));
  eq((m.attachments as { name: string }[]).map((a) => a.name), ['plan.pdf']);
  assert(!s.box.log.some((c) => /BODY\.PEEK\[\]/.test(c)), 'not downloaded whole');
  const acct = s.db.t.mail_accounts[0];
  assert(acct.last_ok_at && acct.last_ok_at === acct.last_run_at && acct.last_error === null);
});

Deno.test('text from HTML: links keep their address, prices and Polish letters are readable, nothing decoded twice', () => {
  eq(htmlToText('<p>Dzie&#324; dobry, <a href="https://wetransfer.example/a?x=1&amp;y=2">Download drawings</a></p>'), 'Dzień dobry, Download drawings (https://wetransfer.example/a?x=1&y=2)');
  eq(htmlToText('<a href="https://site.example/">site.example</a> <a href="javascript:x()">Click</a> <a href="mailto:a@b.c">a@b.c</a>'), 'site.example Click a@b.c');
  eq(htmlToText('&pound;1,200 &ndash; &oacute; &#8217; &#x2019; &amp;pound; &nothing;'), '£1,200 – ó ’ ’ &pound; &nothing;');
});

Deno.test('mail-attachment: an email filed away in Zimbra is found by its Message-ID, or in the other mailbox that has it, and remembered', async () => {
  const M = '00000000-0000-4000-8000-000000000001';
  const meta = attachmentsOf(bodystructureOf(`* 3 FETCH (UID 9 BODYSTRUCTURE ${BS})`));
  const moved = { uid: 41, raw: mail('a@b.c', ours, 'x', 'filed@x'), bs: BS, parts: { '2': b64s('PDF') } };
  const rows: Record<string, Record<string, unknown>[]> = {
    mail_accounts: [{ id: 'a1', address: ours }],
    mail_messages: [{ id: M, account_id: 'a1', folder: 'INBOX', uidvalidity: 77, uid: 3, message_id: '<filed@x>', attachments: meta }],
    mail_message_boxes: [],
  };
  const log: string[] = [];
  const open = () => new Loader(loaderDb(rows, {}), async () => { const s = fakeServer({ INBOX: [], 'Clients/Smith': [moved] }, log); const imap = new Imap(s.conn); s.hello(); await imap.readResponse(); return imap; }, () => 'pw');
  const L = open();
  eq(new TextDecoder().decode((await L.mailPart(M, 0)).bytes), 'PDF');
  await L.close();
  eq(rows.mail_message_boxes, [{ message_id: M, account_id: 'a1', folder: 'Clients/Smith', uidvalidity: 77, uid: 41 }]);
  const n = log.length, L2 = open();
  await L2.mailPart(M, 0); await L2.close();
  assert(!log.slice(n).some((c) => /^LIST/.test(c)), 'the second time it goes straight there');
  assert(!log.some((c) => /STORE|COPY|MOVE|EXPUNGE|APPEND|DELETE|SELECT |\bBODY\[/i.test(c)), log.join(' | '));
  rows.mail_message_boxes = []; moved.raw = mail('a@b.c', ours, 'x', 'other@x');
  const L3 = open();
  await L3.mailPart(M, 0).then(() => assert(false), (e) => eq((e as FileError).status, 404)); await L3.close();
});

Deno.test('sync: contact@ reads the Junk folder last; somebody writing as us is left there; a missing Junk never stops the inbox', async () => {
  const spoof = mail('contact@brickandpane.co.uk', ours, 'Your password', 'spoof@example.test'), real = mail('new@example.test', ours, 'Quote please', 'real@example.test');
  const folders: Record<string, Msg[]> = { INBOX: [{ uid: 1, raw: mail('a@example.test', ours, 'One', 'one@example.test') }], Junk: [{ uid: 5, raw: spoof }, { uid: 6, raw: real }] };
  const m = await oneBox(ours, folders); m.db.t.mail_accounts[0].folders = ['INBOX', 'Junk'];
  await m.run();
  eq(m.db.t.mail_messages.map((x) => [x.folder, x.direction, x.subject]), [['INBOX', 'in', 'One'], ['Junk', 'in', 'Quote please']]);
  eq(m.db.t.mail_accounts[0].last_error, null);
  delete folders.Junk; folders.INBOX.push({ uid: 2, raw: mail('b@example.test', ours, 'Two', 'two@example.test') });
  const again = await m.run(); eq(again.failed, 0);
  eq(m.subjects(), ['One', 'Quote please', 'Two']); eq(String(m.db.t.mail_accounts[0].last_error).startsWith('Junk: '), true);
});
