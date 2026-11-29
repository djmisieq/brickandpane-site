// The ONE write to a mailbox the owner allowed (29.11.2026): after mail-send has sent a mail through SMTP, the same
// MIME message (with its files, flag \Seen) is appended to the "Sent" folder of the mailbox it went from, so it is in
// Zimbra like a mail written there. Nothing else: no STORE, COPY, MOVE, EXPUNGE, DELETE, no flag of an existing mail
// is ever changed. Used by mail-send only; the sync and mail-attachment use the read-only Imap of imap.ts.
// The sync does not keep the appended copy twice: mail-send files the mail in mail_messages with its Message-ID first,
// and the sync skips a Message-ID it already has (mail-sync.ts, unique index mail_messages_message_id).
import { Imap, ImapError } from './imap.ts';
import { readSx } from './mime.ts';

const enc = new TextEncoder();
const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// The folder for sent mail: the one marked \Sent (RFC 6154 SPECIAL-USE), else one called "Sent", else "Sent".
export function sentFolderOf(listLines: string[]): string {
  const folders = listLines.map((t) => {
    const x = readSx(t);
    if (String(x[1]).toUpperCase() !== 'LIST' || !Array.isArray(x[2])) return null;
    return { attrs: (x[2] as unknown[]).map((a) => String(a).toLowerCase()), name: String(x[4] ?? '') };
  }).filter((f): f is { attrs: string[]; name: string } => !!f && !!f.name);
  return folders.find((f) => f.attrs.includes('\\sent'))?.name
    ?? folders.find((f) => /^(sent|sent items|sent messages)$/i.test(f.name))?.name
    ?? 'Sent';
}

export class SentWriter extends Imap {
  static async open(host: string, port = 993) {
    const c = await Deno.connectTls({ hostname: host, port });
    const w = new SentWriter(c);
    const hello = await w.readResponse();
    if (!/^\* (OK|PREAUTH)/i.test(hello.text)) throw new Error(`IMAP greeting: ${hello.text.slice(0, 120)}`);
    return w;
  }

  async sentFolder() {
    const res = await this.cmd('LIST "" "*"');
    return sentFolderOf(res.map((r) => r.text));
  }

  // APPEND "<folder>" (\Seen) {<bytes>} — the length is in bytes, the message CRLF throughout. Returns the folder.
  async appendSent(raw: string, folder?: string) {
    const box = folder ?? await this.sentFolder();
    const bytes = enc.encode(raw.replace(/\r?\n/g, '\r\n'));
    const t = `A${++this.tag}`;
    await this.writer.write(enc.encode(`${t} APPEND ${quote(box)} (\\Seen) {${bytes.length}}\r\n`));
    // The server says "+ go ahead" before it takes the literal (or refuses straight away).
    for (;;) {
      const r = await this.readResponse();
      if (r.text.startsWith('+')) break;
      if (r.text.startsWith(`${t} `)) throw new ImapError('APPEND', r.text.slice(t.length + 1, t.length + 200));
    }
    await this.writer.write(bytes);
    await this.writer.write(enc.encode('\r\n'));
    for (;;) {
      const r = await this.readResponse();
      if (r.text.startsWith(`${t} `)) {
        if (!/^\S+ OK/i.test(r.text)) throw new ImapError('APPEND', r.text.slice(t.length + 1, t.length + 200));
        return box;
      }
    }
  }
}
