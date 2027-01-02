// Sending mail from the CRM (mail stage 1b, owner 25.11.2026: "5 ok"). Only after a person approves it in the CRM:
// supabase/functions/mail-send checks a signed-in staff member and their tick before this is called.
// SMTP over TLS on 465 (OVH Zimbra; Supabase blocks 25 and 587). The same mailbox passwords as the read-only sync.
// MailComposer builds UTF-8 MIME. The exact same output goes to SMTP and IMAP APPEND.
import MailComposer from 'npm:nodemailer@11.4.1/lib/mail-composer/index.js';
import { Buffer } from 'node:buffer';

export const SMTP_HOST = 'smtp.mail.ovh.net';
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const addr = (a: string) => { const x = a.trim(); if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(x)) throw new Error(`Not an email address: ${x.slice(0, 80)}`); return x; };
export type MailFile = { name: string; type: string; bytes: Uint8Array };
export type Mail = { from: string; fromName?: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; replyTo?: string; text: string; html: string; inReplyTo?: string | null; references?: string; messageId: string; date?: Date; attachments?: MailFile[] };

export async function buildMessage(m: Mail): Promise<string> {
  const refs = [...new Set(`${m.references ?? ''} ${m.inReplyTo ?? ''}`.match(/<[^<>\s]+>/g) ?? [])];
  const compiled = new MailComposer({
    from: { name: m.fromName ?? '', address: addr(m.from) },
    to: m.to.map(addr), cc: m.cc?.map(addr), replyTo: m.replyTo ? addr(m.replyTo) : undefined,
    subject: m.subject.replace(/[\r\n]+/g, ' ').trim(),
    date: m.date ?? new Date(), messageId: m.messageId,
    inReplyTo: refs.at(-1), references: refs.length > 11 ? [refs[0], ...refs.slice(-10)] : refs,
    text: m.text, html: m.html, textEncoding: 'base64', encoding: 'base64', newline: 'windows',
    disableFileAccess: true, disableUrlAccess: true,
    attachments: m.attachments?.map((file) => ({
      filename: file.name.replace(/[\r\n"\\]/g, '_').slice(0, 150) || 'attachment',
      contentType: /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type.toLowerCase() : 'application/octet-stream',
      content: Buffer.from(file.bytes),
    })),
  }).compile();
  return (await compiled.build()).toString('utf8');
}
export const newMessageId = (from: string) => `<${crypto.randomUUID()}@${from.split('@')[1] || 'brickandpane.co.uk'}>`;

type Conn = { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array>; close(): void };
// Said no (SmtpError), or stopped answering after the whole message was handed over (UnclearError).
export class SmtpError extends Error {}
export class UnclearError extends Error {}
export class Smtp {
  private reader: ReadableStreamDefaultReader<Uint8Array>; private writer: WritableStreamDefaultWriter<Uint8Array>; private buf = '';
  constructor(private conn: Conn) { this.reader = conn.readable.getReader(); this.writer = conn.writable.getWriter(); }
  static async connect(host = SMTP_HOST, port = 465, open = (h: string, p: number) => Deno.connectTls({ hostname: h, port: p }) as Promise<Conn>) {
    const s = new Smtp(await open(host, port)); await s.expect(220); return s;
  }
  // One reply (multi-line "250-..." then "250 ..."), with a 30 s limit.
  async reply(): Promise<{ code: number; text: string }> {
    const text: string[] = [];
    for (;;) {
      let i: number;
      while ((i = this.buf.indexOf('\r\n')) < 0) {
        const t = setTimeout(() => this.reader.cancel('timeout').catch(() => {}), 30000);
        try { const { value, done } = await this.reader.read(); if (done || !value) throw new Error('SMTP connection closed'); this.buf += dec.decode(value); } finally { clearTimeout(t); }
      }
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 2); text.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) return { code: Number(line.slice(0, 3)), text: text.join('\n') };
    }
  }
  async expect(code: number) { const r = await this.reply(); if (r.code !== code) throw new SmtpError(`SMTP ${r.code}: ${r.text.slice(0, 200)}`); return r; }
  async cmd(line: string, code: number) { await this.writer.write(enc.encode(`${line}\r\n`)); return this.expect(code); }
  // raw: the message built once by the caller, so the copy appended to "Sent" is byte for byte what went out.
  async send(user: string, pass: string, m: Mail, raw?: string) {
    await this.cmd('EHLO brickandpane.co.uk', 250);
    await this.cmd(`AUTH PLAIN ${b64(`\0${user}\0${pass}`)}`, 235);
    await this.cmd(`MAIL FROM:<${addr(m.from)}>`, 250);
    for (const r of [...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])]) await this.cmd(`RCPT TO:<${addr(r)}>`, 250);
    await this.cmd('DATA', 354);
    // Dot-stuffing: a line that starts with "." gets one more (base64 lines never do, headers might).
    const body = (raw ?? await buildMessage(m)).split('\r\n').map((l) => (l.startsWith('.') ? `.${l}` : l)).join('\r\n');
    // Once the whole message is on its way, a lost answer does not mean it was not sent.
    try { await this.writer.write(enc.encode(`${body}${body.endsWith('\r\n') ? '' : '\r\n'}.\r\n`)); await this.expect(250); }
    catch (e) { throw e instanceof SmtpError ? e : new UnclearError(String((e as Error)?.message ?? e)); }
    try { await this.cmd('QUIT', 221); } catch { /* the mail is accepted */ }
    try { this.conn.close(); } catch { /* closed */ }
  }
}
