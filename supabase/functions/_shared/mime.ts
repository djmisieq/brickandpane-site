// Attachments stay in the mailbox (owner, 29.11.2026: "bez dublowania załączników"): the sync records only where an
// attachment is (its MIME section number from the server's BODYSTRUCTURE), and mail-attachment fetches that one part
// with BODY.PEEK[<section>] when someone opens it. This file is the pure part: parsing BODYSTRUCTURE (RFC 3501 7.4.2),
// choosing which parts are attachments, decoding base64 / quoted-printable, and the file names (RFC 2047 / RFC 2231).

export type BsParams = Record<string, string>;
export type BsNode = {
  type: string;            // "application/pdf", "multipart/mixed" (lower case)
  params: BsParams;        // keys lower case; RFC 2231 pieces already joined and decoded
  id: string | null;       // Content-ID without <>
  encoding: string;        // "base64", "quoted-printable", "7bit"…
  size: number;            // octets of the part as it is in the mail (encoded)
  disposition: string | null; // "attachment" | "inline" | null
  dparams: BsParams;
  parts: BsNode[];         // multipart only
  section: string;         // "1", "2.1"… ("" for a multipart at the top)
};
export type AttachmentMeta = { name: string; type: string; size: number; part: string; enc: string; cid?: string; inline?: boolean; path: null };

const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8');

// --- s-expression reader -------------------------------------------------------------------------------------------
// The text comes from Imap.readResponse: a literal {n} is replaced there by {#i} and its bytes are in literals[i].
type Sx = string | null | Sx[];
export function readSx(text: string, literals: Uint8Array[] = []): Sx[] {
  let i = 0;
  const stack: Sx[][] = [[]];
  while (i < text.length) {
    const c = text[i];
    if (c === '(') { const l: Sx[] = []; stack[stack.length - 1].push(l); stack.push(l); i++; }
    else if (c === ')') { if (stack.length > 1) stack.pop(); i++; }
    else if (c === ' ' || c === '\r' || c === '\n' || c === '\t') i++;
    else if (c === '"') {
      let s = ''; i++;
      while (i < text.length && text[i] !== '"') { if (text[i] === '\\' && i + 1 < text.length) i++; s += text[i++]; }
      i++;
      // Quoted strings arrive as latin1 bytes; servers that send raw UTF-8 names get them back here.
      stack[stack.length - 1].push(fixUtf8(s));
    } else if (c === '{' && text[i + 1] === '#') {
      const end = text.indexOf('}', i);
      const lit = literals[Number(text.slice(i + 2, end))];
      stack[stack.length - 1].push(lit ? decodeBytes(lit) : '');
      i = end + 1;
    } else {
      let s = '';
      while (i < text.length && !' ()\r\n"'.includes(text[i])) s += text[i++];
      stack[stack.length - 1].push(/^NIL$/i.test(s) ? null : s);
    }
  }
  return stack[0];
}
const fixUtf8 = (s: string) => { if (!/[\x80-\xff]/.test(s)) return s; try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0) & 255)); } catch { return s; } };
const decodeBytes = (b: Uint8Array) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return latin1.decode(b); } };

// The BODYSTRUCTURE list out of one FETCH response text ("* 3 FETCH (UID 9 BODYSTRUCTURE (...))").
export function bodystructureOf(text: string, literals: Uint8Array[] = []): BsNode | null {
  const fetch = readSx(text, literals).find((x) => Array.isArray(x)) as Sx[] | undefined;
  if (!fetch) return null;
  const at = fetch.findIndex((x) => typeof x === 'string' && /^BODYSTRUCTURE$/i.test(x));
  if (at < 0 || !Array.isArray(fetch[at + 1])) return null;
  return node(fetch[at + 1] as Sx[], '');
}

const str = (x: Sx | undefined) => (typeof x === 'string' ? x : null);
const params = (x: Sx | undefined): BsParams => {
  const out: Record<string, string> = {};
  if (!Array.isArray(x)) return out;
  for (let i = 0; i + 1 < x.length; i += 2) { const k = str(x[i]); const v = str(x[i + 1]); if (k && v !== null) out[k.toLowerCase()] = v; }
  return joinRfc2231(out);
};
const disposition = (x: Sx | undefined) => (Array.isArray(x) && str(x[0]) ? { d: str(x[0])!.toLowerCase(), p: params(x[1]) } : { d: null, p: {} });

function node(x: Sx[], section: string): BsNode {
  if (Array.isArray(x[0])) {
    // multipart: (part)(part)… "SUBTYPE" [params [disposition [language [location]]]]
    let k = 0; while (k < x.length && Array.isArray(x[k])) k++;
    const kids = x.slice(0, k) as Sx[][];
    const sub = (str(x[k]) ?? 'mixed').toLowerCase();
    const dis = disposition(x[k + 2]);
    return { type: `multipart/${sub}`, params: params(x[k + 1]), id: null, encoding: '7bit', size: 0, disposition: dis.d, dparams: dis.p, section,
      parts: kids.map((p, i) => node(p, section ? `${section}.${i + 1}` : `${i + 1}`)) };
  }
  // single part: type subtype params id description encoding size [lines] [ext: md5 disposition language location]
  const type = `${(str(x[0]) ?? 'application').toLowerCase()}/${(str(x[1]) ?? 'octet-stream').toLowerCase()}`;
  let ext = 7;
  if (type.startsWith('text/')) ext = 8;                 // + lines
  else if (type === 'message/rfc822' || type === 'message/global') ext = 10; // + envelope, body, lines
  const dis = disposition(x[ext + 1]);
  return { type, params: params(x[2]), id: str(x[3])?.replace(/^<|>$/g, '') ?? null, encoding: (str(x[5]) ?? '7bit').toLowerCase(), size: Number(str(x[6]) ?? 0) || 0,
    disposition: dis.d, dparams: dis.p, parts: [], section: section || '1' };
}

// RFC 2231: filename*0*=utf-8''%C5%81..., filename*1*=...; filename*=utf-8''... → filename.
export function joinRfc2231(p: Record<string, string>): BsParams {
  const out: Record<string, string> = {};
  const pieces: Record<string, { n: number; v: string; enc: boolean }[]> = {};
  for (const [k, v] of Object.entries(p)) {
    const m = k.match(/^([^*]+)\*(?:(\d+)\*?|)$/);
    if (!m || !k.includes('*')) { out[k] = v; continue; }
    const enc = k.endsWith('*');
    (pieces[m[1]] ||= []).push({ n: Number(m[2] ?? 0), v, enc });
  }
  for (const [k, list] of Object.entries(pieces)) {
    list.sort((a, b) => a.n - b.n);
    let charset = 'utf-8';
    const bytes: number[] = [];
    list.forEach((x, i) => {
      let v = x.v;
      if (i === 0 && x.enc) { const m = v.match(/^([^']*)'[^']*'(.*)$/s); if (m) { charset = m[1] || 'utf-8'; v = m[2]; } }
      if (x.enc) v.replace(/%([0-9a-f]{2})|[\s\S]/gi, (all, h) => { if (h) bytes.push(parseInt(h, 16)); else for (const b of new TextEncoder().encode(all)) bytes.push(b); return ''; });
      else for (const b of new TextEncoder().encode(v)) bytes.push(b);
    });
    try { out[k] = new TextDecoder(charset).decode(Uint8Array.from(bytes)); } catch { out[k] = utf8.decode(Uint8Array.from(bytes)); }
  }
  return out;
}

// RFC 2047 encoded words (=?UTF-8?B?...?= / =?iso-8859-2?Q?...?=), which many mailers still use in file names.
export function decodeWords(s: string): string {
  return s.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=(\s+(?==\?))?/gi, (all, cs: string, mode: string, data: string) => {
    try {
      const bytes = mode.toLowerCase() === 'b' ? base64Decode(new TextEncoder().encode(data))
        : qpDecode(new TextEncoder().encode(data.replace(/_/g, ' ')));
      return new TextDecoder(cs.replace(/\*.*$/, '')).decode(bytes);
    } catch { return all; }
  });
}

// A file name for showing and for Content-Disposition: Unicode kept (Polish names), but no paths, control or
// direction-changing characters.
export const displayName = (name: string, fallback = 'attachment') => (decodeWords(name || '').normalize('NFC')
  .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, '')
  .replace(/[\\/:*?"<>|]+/g, '-').replace(/\.{2,}/g, '.').replace(/^[-. ]+/, '').trim().slice(0, 150)) || fallback;

// --- which parts are attachments -----------------------------------------------------------------------------------
// The mail's own text (text/plain, text/html without a name) is not; everything else with a name, or that is not
// text, is. Pictures referenced from the HTML (multipart/related with a Content-ID) are kept as inline:true with
// their cid, so a viewer can hide them. A forwarded mail (message/rfc822) is one attachment, not opened up.
const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'message/rfc822': 'eml', 'text/calendar': 'ics' };
// What a part without a name is called.
export const unnamed = (type: string) => `${type === 'message/rfc822' ? 'forwarded-message' : 'attachment'}${EXT[type] ? `.${EXT[type]}` : ''}`;
// A picture in the text that is a photo and not a logo or an icon of a signature: js/portal/mail.js has the same rule.
export const isPhoto = (type?: string, size?: number) => /^image\/(jpe?g|png|hei[cf])$/i.test(type ?? '') && (size ?? 0) >= 30_000;
export function attachmentsOf(root: BsNode | null): AttachmentMeta[] {
  const out: AttachmentMeta[] = [];
  const walk = (n: BsNode, related: boolean) => {
    if (n.type.startsWith('multipart/')) { n.parts.forEach((p) => walk(p, related || n.type === 'multipart/related')); return; }
    const named = n.dparams.filename || n.params.name || '';
    const isBody = n.type.startsWith('text/') && !named && n.disposition !== 'attachment' && n.type !== 'text/calendar';
    if (isBody || n.type === 'application/pgp-signature' || n.type === 'application/pkcs7-signature') return;
    const inline = n.disposition === 'inline' || (!n.disposition && related && !!n.id);
    out.push({
      name: displayName(named, unnamed(n.type)), type: /^[\w.+-]+\/[\w.+-]+$/.test(n.type) ? n.type : 'application/octet-stream',
      size: decodedSize(n.size, n.encoding), part: n.section, enc: n.encoding,
      ...(n.id ? { cid: n.id.slice(0, 200) } : {}), ...(inline && n.id ? { inline: true } : {}), path: null,
    });
  };
  if (root) walk(root, false);
  return out.slice(0, 50);
}
// The part with the mail's own words (plain text first, else HTML), for a mail too large to download whole.
export function textPartOf(root: BsNode | null): BsNode | null {
  const found: BsNode[] = [];
  const walk = (n: BsNode) => {
    if (n.type.startsWith('multipart/')) { n.parts.forEach(walk); return; }
    if ((n.type === 'text/plain' || n.type === 'text/html') && n.disposition !== 'attachment' && !n.dparams.filename && !n.params.name) found.push(n);
  };
  if (root) walk(root);
  return found.find((n) => n.type === 'text/plain') ?? found[0] ?? null;
}
// base64 lines are 76 characters + CRLF for 57 bytes.
export const decodedSize = (encoded: number, enc: string) => enc === 'base64' ? Math.floor(encoded * 57 / 78) : encoded;

// --- decoding ------------------------------------------------------------------------------------------------------
const B64 = new Int16Array(256).fill(-1);
'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.split('').forEach((c, i) => { B64[c.charCodeAt(0)] = i; });
B64['-'.charCodeAt(0)] = 62; B64['_'.charCodeAt(0)] = 63;
// Byte for byte, skipping line breaks and anything else that is not base64 (a 25 MB part is never turned into a string).
export function base64Decode(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.floor(src.length * 3 / 4) + 3);
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < src.length; i++) {
    const v = B64[src[i]];
    if (v < 0) { if (src[i] === 61) break; continue; } // "=": the end
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; }
  }
  return out.slice(0, o);
}
const hex = (b: number) => (b >= 48 && b <= 57 ? b - 48 : b >= 65 && b <= 70 ? b - 55 : b >= 97 && b <= 102 ? b - 87 : -1);
export function qpDecode(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(src.length);
  let o = 0;
  for (let i = 0; i < src.length; i++) {
    const b = src[i];
    if (b !== 61) { out[o++] = b; continue; }
    if (src[i + 1] === 13 && src[i + 2] === 10) { i += 2; continue; } // soft line break
    if (src[i + 1] === 10) { i += 1; continue; }
    const h = hex(src[i + 1] ?? 0), l = hex(src[i + 2] ?? 0);
    if (h >= 0 && l >= 0) { out[o++] = h * 16 + l; i += 2; } else out[o++] = b;
  }
  return out.slice(0, o);
}
export const decodePart = (bytes: Uint8Array, enc: string) => enc === 'base64' ? base64Decode(bytes) : enc === 'quoted-printable' ? qpDecode(bytes) : bytes;

// What the browser is told a file is: a type it would run or render as a page (HTML, SVG, XML, scripts) goes out as
// plain text, so an attachment can never act as a page of ours. Everything else keeps its type.
export const safeResponseType = (t: string) => {
  const x = (t || '').toLowerCase().trim();
  if (!/^[\w.+-]+\/[\w.+-]+$/.test(x)) return 'application/octet-stream';
  if (/html|xml|svg|javascript|ecmascript|^text\/(css|x-)|^multipart\//.test(x)) return 'text/plain; charset=utf-8';
  return x.startsWith('text/') ? `${x}; charset=utf-8` : x;
};

// Content-Disposition with the real (UTF-8) name and a plain fallback for old clients.
export const contentDisposition = (name: string, kind: 'inline' | 'attachment' = 'inline') => {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
};
