// Sending from the CRM, pure parts and a talk with a fake server. Run: deno test supabase/functions/_shared/smtp.test.ts
import { deepStrictEqual as eq, ok, rejects } from 'node:assert/strict';
import PostalMime from 'npm:postal-mime@4.1.4';
import { buildMessage, Smtp, word } from './smtp.ts';
import { SentWriter, sentFolderOf } from './imap-append.ts';
import type { Conn } from './imap.ts';

Deno.test('with files: multipart/mixed, the text first, each file base64 with its Polish name, bytes intact', async () => {
  const pdf = new Uint8Array(5000).map((_, i) => (i * 7) % 256); // binary, more than one base64 slice
  const msg = buildMessage({ from: 'kate@brickandpane.co.uk', to: ['jo@example.com'], subject: 'Fwd: Rysunki', text: 'Rysunki w załączniku.', messageId: '<f1@brickandpane.co.uk>',
    attachments: [{ name: 'Wycena Łódź.pdf', type: 'application/pdf', bytes: pdf }, { name: 'notes "x".txt', type: 'text/html; evil', bytes: new TextEncoder().encode('hi') }] });
  ok(/Content-Type: multipart\/mixed; boundary="=_bp_[0-9a-f]{32}"/.test(msg));
  ok(msg.split('\r\n').every((l) => l.length <= 998), 'no line over the SMTP limit');
  const p = await PostalMime.parse(msg);
  eq(p.text?.trim(), 'Rysunki w załączniku.');
  eq(p.attachments.map((a) => [a.filename, a.mimeType]), [['Wycena Łódź.pdf', 'application/pdf'], ['notes _x_.txt', 'application/octet-stream']]);
  eq(new Uint8Array(p.attachments[0].content as ArrayBuffer), pdf);
  ok(msg.includes(`filename*=UTF-8''Wycena%20%C5%81%C3%B3d%C5%BA.pdf`));
  // Without files the message is as before: one text/plain part.
  ok(!buildMessage({ from: 'kate@brickandpane.co.uk', to: ['jo@example.com'], subject: 'x', text: 'x', messageId: '<m@x>' }).includes('multipart'));
});

// A fake IMAP server for APPEND: answers LIST, takes the literal only after "+", checks its length in bytes.
function appendServer(list: string[], log: string[], refuse = false) {
  let push!: (b: Uint8Array) => void;
  const readable = new ReadableStream<Uint8Array>({ start(c) { push = (b) => { for (let i = 0; i < b.length; i += 5) c.enqueue(b.slice(i, i + 5)); }; } });
  const send = (s: string) => push(new TextEncoder().encode(s));
  let want = 0, got = 0, tag = '', body: number[] = [];
  const received: Uint8Array[] = [];
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      if (want) {
        for (const b of chunk) { if (got < want) { body.push(b); got++; } }
        if (got === want && new TextDecoder().decode(chunk).endsWith('\r\n') && chunk.length <= 2) { received.push(Uint8Array.from(body)); want = 0; send(`${tag} OK [APPENDUID 1 7] APPEND completed\r\n`); }
        return;
      }
      const line = new TextDecoder().decode(chunk).trim();
      const [t, ...rest] = line.split(' '); const cmd = rest.join(' ');
      log.push(cmd.startsWith('LOGIN') ? 'LOGIN ***' : cmd);
      if (/^LOGIN/i.test(cmd)) return send(`${t} OK\r\n`);
      if (/^LIST/i.test(cmd)) return send(`${list.map((l) => `${l}\r\n`).join('')}${t} OK\r\n`);
      const m = cmd.match(/^APPEND "([^"]+)" \(\\Seen\) \{(\d+)\}$/);
      if (m) { if (refuse) return send(`${t} NO [TRYCREATE] no such folder\r\n`); want = Number(m[2]); got = 0; body = []; tag = t; return send('+ Ready for literal data\r\n'); }
      if (/^LOGOUT/i.test(cmd)) return send(`* BYE\r\n${t} OK\r\n`);
      send(`${t} BAD\r\n`);
    },
  });
  return { conn: { readable, writable, close() {} } as Conn, received };
}

Deno.test('the copy in Sent: the \\Sent folder, APPEND with \\Seen and the exact length in bytes, nothing else', async () => {
  eq(sentFolderOf(['* LIST (\\HasNoChildren) "/" "INBOX"', '* LIST (\\HasNoChildren \\Sent) "/" "Elementy wysłane"', '* LIST () "/" "Sent"']), 'Elementy wysłane');
  eq(sentFolderOf(['* LIST (\\HasNoChildren) "/" "INBOX"', '* LIST (\\HasNoChildren) "/" "Sent Items"']), 'Sent Items');
  eq(sentFolderOf([]), 'Sent');
  const raw = buildMessage({ from: 'kate@brickandpane.co.uk', to: ['jo@example.com'], subject: 'Wycena – Łódź', text: 'Dzień dobry ż', messageId: '<a1@brickandpane.co.uk>',
    attachments: [{ name: 'plan.pdf', type: 'application/pdf', bytes: new Uint8Array([1, 2, 3, 250]) }] });
  const log: string[] = [];
  const s = appendServer(['* LIST (\\HasNoChildren) "/" "INBOX"', '* LIST (\\HasNoChildren \\Sent) "/" "Sent"', '* LIST (\\Trash) "/" "Trash"'], log);
  const w = new SentWriter(s.conn);
  await w.login('kate@brickandpane.co.uk', 'pw');
  eq(await w.appendSent(raw), 'Sent');
  await w.logout();
  const bytes = new TextEncoder().encode(raw);
  eq(log.filter((c) => c.startsWith('APPEND')), [`APPEND "Sent" (\\Seen) {${bytes.length}}`]);
  eq(s.received[0], bytes);
  ok(!log.some((c) => /STORE|COPY|MOVE|EXPUNGE|DELETE|SELECT /i.test(c)), log.join(' | '));
  // A refusal throws (mail-send keeps it as append_error; the mail stays sent).
  const s2 = appendServer([], [], true);
  const w2 = new SentWriter(s2.conn);
  await rejects(w2.appendSent(raw, 'Sent'), /APPEND: NO/);
});

const dec = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

Deno.test('a reply keeps the thread, Polish text survives, a bad address is refused', () => {
  const msg = buildMessage({ from: 'kate@brickandpane.co.uk', fromName: 'Kate · Brick & Pane', to: ['jo@example.com'], cc: ['chris@brickandpane.co.uk'], subject: 'Re: Wycena okien – Łódź',
    text: 'Dzień dobry,\nwycena w załączniku.', inReplyTo: '<a@x>', references: '<z@x>', messageId: '<m1@brickandpane.co.uk>', date: new Date('2026-11-25T10:00:00Z') });
  ok(msg.includes('To: jo@example.com\r\nCc: chris@brickandpane.co.uk'));
  ok(msg.includes('In-Reply-To: <a@x>\r\nReferences: <z@x>\r\n <a@x>'));
  // A long conversation: the first email and the last ten, no line over the 998 characters a server may refuse.
  const long = buildMessage({ from: 'kate@brickandpane.co.uk', to: ['jo@example.com'], subject: 'x', text: 'x', inReplyTo: '<last@x>', references: Array.from({ length: 60 }, (_, i) => `<${i}-${'a'.repeat(60)}@x>`).join(' '), messageId: '<n@x>' });
  const refs = long.slice(long.indexOf('References:'), long.indexOf('MIME-Version')).trim().split('\r\n');
  ok(refs.length === 11 && refs[0].startsWith('References: <0-') && refs[10] === ' <last@x>' && refs.every((l) => l.length < 200), refs.join('|'));
  ok(msg.includes(`Subject: ${word('Re: Wycena okien – Łódź')}`) && word('Re: Wycena okien – Łódź').startsWith('=?UTF-8?B?'));
  ok(msg.includes('Date: Wed, 25 Nov 2026 10:00:00 +0000'));
  const body = msg.split('\r\n\r\n')[1].replace(/\r\n/g, '');
  eq(dec(body), 'Dzień dobry,\r\nwycena w załączniku.');
  let threw = false; try { buildMessage({ from: 'kate@brickandpane.co.uk', to: ['not an address'], subject: 'x', text: 'x', messageId: '<m@x>' }); } catch { threw = true; }
  ok(threw);
});

Deno.test('the SMTP conversation: login, recipients, data, and a refusal stops it', async () => {
  const fake = (answers: string[]) => {
    const sent: string[] = []; let q = [...answers];
    const readable = new ReadableStream<Uint8Array>({ pull(c) { const a = q.shift(); if (a === undefined) { c.close(); return; } c.enqueue(new TextEncoder().encode(a)); } });
    const writable = new WritableStream<Uint8Array>({ write(ch) { sent.push(new TextDecoder().decode(ch)); } });
    return { conn: { readable, writable, close() { q = []; } }, sent };
  };
  const good = fake(['220 hi\r\n', '250-ok\r\n250 AUTH PLAIN\r\n', '235 ok\r\n', '250 ok\r\n', '250 ok\r\n', '354 go\r\n', '250 queued\r\n', '221 bye\r\n']);
  const s = await Smtp.connect('h', 465, () => Promise.resolve(good.conn));
  await s.send('kate@brickandpane.co.uk', 'pw', { from: 'kate@brickandpane.co.uk', to: ['jo@example.com'], subject: 'Hello', text: '.dot line', messageId: '<m@x>' });
  ok(good.sent[1].startsWith('AUTH PLAIN '));
  ok(good.sent.some((l) => l === 'RCPT TO:<jo@example.com>\r\n'));
  ok(good.sent.some((l) => l.endsWith('\r\n.\r\n')));
  const bad = fake(['220 hi\r\n', '250 ok\r\n', '535 bad login\r\n']);
  const s2 = await Smtp.connect('h', 465, () => Promise.resolve(bad.conn));
  await rejects(s2.send('kate@brickandpane.co.uk', 'wrong', { from: 'kate@brickandpane.co.uk', to: ['jo@example.com'], subject: 'x', text: 'x', messageId: '<m@x>' }), /535/);
});
