// The bytes of an attachment, found where they already are, never copied for good (owner, 29.11.2026):
//   - a mail's attachment: in the Zimbra mailbox, one MIME part fetched with BODY.PEEK[<section>] (read only: EXAMINE,
//     never SELECT; nothing is stored, moved or marked read);
//   - a file copied before 29.11.2026: in the private bucket mail-files (its path is on the mail);
//   - a mail sent from the CRM: its attachments are references to another mail's attachment or to a project
//     document (bucket project-files), followed here;
//   - a project document: bucket project-files.
// Used by mail-attachment (to show one) and mail-send (to attach them at the moment of sending).
import { Imap, ImapError } from './imap.ts';
import { HOST, safeName, secretName } from './mail-sync.ts';
import { type AttachmentMeta, attachmentsOf, decodePart } from './mime.ts';

// deno-lint-ignore no-explicit-any
type Db = any;
export type Ref = { kind: 'mail'; message_id: string; index: number } | { kind: 'doc'; document_id: string };
export type Loaded = { name: string; type: string; bytes: Uint8Array };
export type StoredAttachment = Partial<AttachmentMeta> & { name?: string; type?: string; size?: number; path?: string | null; part?: string | null; kind?: string; message_id?: string; index?: number; document_id?: string };

export const MAX_OPEN = 25 * 1024 * 1024;   // one attachment shown in the CRM
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown) => typeof s === 'string' && UUID.test(s);

export class FileError extends Error { constructor(public status: number, message: string) { super(message); } }

const TYPES: Record<string, string> = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', txt: 'text/plain', csv: 'text/csv', dwg: 'image/vnd.dwg', dxf: 'image/vnd.dxf', zip: 'application/zip' };
export const typeOfName = (name: string) => TYPES[(name.split('.').pop() ?? '').toLowerCase()] ?? 'application/octet-stream';

// Checks a reference sent by the CRM; returns it in its plain form or null.
export function cleanRef(r: unknown): Ref | null {
  const x = r as Record<string, unknown> | null;
  if (x?.kind === 'mail' && isUuid(x.message_id) && Number.isInteger(x.index) && (x.index as number) >= 0 && (x.index as number) < 50) return { kind: 'mail', message_id: x.message_id as string, index: x.index as number };
  if (x?.kind === 'doc' && isUuid(x.document_id)) return { kind: 'doc', document_id: x.document_id as string };
  return null;
}

export class Loader {
  private boxes = new Map<string, { imap: Imap; folder: string | null; uidvalidity: number }>();
  constructor(private db: Db, private connect: (host: string) => Promise<Imap> = (h) => Imap.connect(h), private env: (k: string) => string | undefined = (k) => Deno.env.get(k)) {}

  ref(r: Ref, max = MAX_OPEN) { return r.kind === 'mail' ? this.mailPart(r.message_id, r.index, max) : this.document(r.document_id, max); }

  async mailPart(messageId: string, index: number, max = MAX_OPEN, depth = 0): Promise<Loaded> {
    if (!isUuid(messageId) || !Number.isInteger(index) || index < 0) throw new FileError(400, 'Which attachment?');
    const { data: m } = await this.db.from('mail_messages').select('id, account_id, folder, uidvalidity, uid, message_id, attachments').eq('id', messageId).maybeSingle();
    if (!m) throw new FileError(404, 'That email is not in the CRM.');
    const att = (m.attachments as StoredAttachment[] | null)?.[index];
    if (!att) throw new FileError(404, 'That attachment is not on this email.');
    // Sent from the CRM: a reference to where the file is.
    if (att.kind === 'mail' || att.kind === 'doc') {
      if (depth >= 3) throw new FileError(404, 'That attachment is not on this email.');
      const got = att.kind === 'mail' ? await this.mailPart(String(att.message_id), Number(att.index), max, depth + 1) : await this.document(String(att.document_id), max);
      return { ...got, name: att.name || got.name };
    }
    if (Number(att.size) > max) throw new FileError(413, 'Too large to open in the CRM: open it in Zimbra.');
    // Copied before 29.11.2026: still in the bucket.
    if (att.path) {
      const { data, error } = await this.db.storage.from('mail-files').download(att.path);
      if (error || !data) throw new FileError(404, 'The file is no longer there: open the email in Zimbra.');
      return { name: att.name || 'attachment', type: att.type || data.type || typeOfName(att.name || ''), bytes: new Uint8Array(await data.arrayBuffer()) };
    }
    if (m.folder === 'CRM' || !Number(m.uidvalidity)) throw new FileError(404, 'That attachment is not on this email.');
    const { imap, uid, parts } = await this.find(m);
    // The part recorded by the sync; if the mail recorded no part (older rows, or a server without BODYSTRUCTURE),
    // the one with the same name and the nearest size.
    let p = att.part ? parts.find((x) => x.part === att.part) : undefined;
    if (p && att.type && p.type !== att.type.toLowerCase()) p = undefined;
    if (!p) {
      const same = parts.filter((x) => x.name === att.name || safeName(x.name) === att.name);
      p = same.sort((a, b) => Math.abs(a.size - Number(att.size || 0)) - Math.abs(b.size - Number(att.size || 0)))[0];
    }
    if (!p) throw new FileError(404, 'That attachment is no longer in the mailbox: open the email in Zimbra.');
    if (p.size > max) throw new FileError(413, 'Too large to open in the CRM: open it in Zimbra.');
    const raw = await imap.part(uid, p.part);
    if (!raw) throw new FileError(404, 'The email is no longer in the mailbox (moved or deleted in Zimbra).');
    const bytes = decodePart(raw, p.enc);
    if (bytes.length > max) throw new FileError(413, 'Too large to open in the CRM: open it in Zimbra.');
    return { name: att.name || p.name, type: att.type || p.type, bytes };
  }

  // Where the email is now: where the sync saw it, another mailbox that has it too (0066), or another folder of the same
  // mailbox when someone filed it away in Zimbra (looked up by its Message-ID, read only, and remembered).
  private async find(m: { id: string; account_id: string; folder: string; uidvalidity: number; uid: number; message_id?: string | null }) {
    const at = async (account: string, folder: string, uidvalidity: number, uid: number) => {
      const imap = await this.open(account, folder, uidvalidity);
      const parts = attachmentsOf(await imap.bodystructure(uid));
      if (!parts.length) throw new FileError(404, 'The email is no longer in the mailbox (moved or deleted in Zimbra).');
      return { imap, uid, parts };
    };
    let first: unknown;
    try { return await at(m.account_id, m.folder, Number(m.uidvalidity), Number(m.uid)); } catch (e) { if (!(e instanceof FileError) || e.status === 503) throw e; first = e; }
    const { data: copies } = await this.db.from('mail_message_boxes').select('account_id, folder, uidvalidity, uid').eq('message_id', m.id);
    for (const c of (copies ?? []) as { account_id: string; folder: string; uidvalidity: number; uid: number }[]) {
      try { return await at(c.account_id, c.folder, Number(c.uidvalidity), Number(c.uid)); } catch (e) { if (!(e instanceof FileError)) throw e; }
    }
    const id = String(m.message_id ?? '');
    if (!/^<[\x21-\x7e]+>$/.test(id) || /["\\]/.test(id)) throw first;
    const box = this.boxes.get(m.account_id);
    if (!box) throw first;
    for (const folder of (await box.imap.list().catch(() => [])).slice(0, 60)) {
      try {
        const uidvalidity = await box.imap.examine(folder);
        box.folder = folder; box.uidvalidity = uidvalidity;
        const uid = (await box.imap.search(`HEADER Message-ID "${id}"`)).pop();
        if (!uid) continue;
        const hit = await at(m.account_id, folder, uidvalidity, uid);
        await this.db.from('mail_message_boxes').upsert({ message_id: m.id, account_id: m.account_id, folder, uidvalidity, uid }, { onConflict: 'account_id,folder,uidvalidity,uid', ignoreDuplicates: true });
        return hit;
      } catch (e) { if (!(e instanceof FileError) && !(e instanceof ImapError)) throw e; box.folder = null; }
    }
    throw first;
  }

  async document(documentId: string, max = MAX_OPEN): Promise<Loaded> {
    if (!isUuid(documentId)) throw new FileError(400, 'Which document?');
    const { data: d } = await this.db.from('documents').select('id, title, storage_path, size_bytes').eq('id', documentId).maybeSingle();
    if (!d?.storage_path) throw new FileError(404, 'That document has no file.');
    if (Number(d.size_bytes) > max) throw new FileError(413, 'That document is too large.');
    const { data, error } = await this.db.storage.from('project-files').download(d.storage_path);
    if (error || !data) throw new FileError(404, 'The document’s file is not there.');
    const bytes = new Uint8Array(await data.arrayBuffer());
    if (bytes.length > max) throw new FileError(413, 'That document is too large.');
    // Stored as <project>/<uuid>-<file name>.
    const name = String(d.storage_path).split('/').pop()!.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '') || d.title || 'document';
    const type = data.type && data.type !== 'application/octet-stream' ? data.type : typeOfName(name);
    return { name, type, bytes };
  }

  // One connection per mailbox for the whole request; the folder opened read only (EXAMINE).
  private async open(accountId: string, folder: string, uidvalidity: number) {
    let box = this.boxes.get(accountId);
    if (!box) {
      const { data: a } = await this.db.from('mail_accounts').select('id, address').eq('id', accountId).maybeSingle();
      if (!a) throw new FileError(404, 'That mailbox is not in the CRM.');
      const pass = this.env(secretName(a.address));
      if (!pass) throw new FileError(503, `No password for ${a.address}: set the secret ${secretName(a.address)}.`);
      const imap = await this.connect(HOST);
      try { await imap.login(a.address, pass); } catch (e) { await imap.logout(); throw e; }
      box = { imap, folder: null, uidvalidity: 0 };
      this.boxes.set(accountId, box);
    }
    if (box.folder !== folder) { box.uidvalidity = await box.imap.examine(folder); box.folder = folder; }
    if (box.uidvalidity !== uidvalidity) throw new FileError(409, 'The mailbox folder changed since the email was read: open it in Zimbra.');
    return box.imap;
  }

  async close() { for (const b of this.boxes.values()) await b.imap.logout(); this.boxes.clear(); }
}
