type Profile = {
  full_name?: string | null;
  mail_signature_name?: string | null;
  mail_signature_title?: string | null;
  mail_signature_phone?: string | null;
};

const SOCIALS = [
  ['brickandpane.co.uk', 'https://brickandpane.co.uk'],
  ['LinkedIn', 'https://www.linkedin.com/company/brickandpane/'],
  ['Instagram', 'https://www.instagram.com/brickandpane.co.uk/'],
  ['Facebook', 'https://www.facebook.com/people/Brick-Pane/61595551690070/'],
] as const;
const ADDRESS = 'Brick & Pane, 30 Pettman Close, Herne Bay, Kent CT6 5TJ, United Kingdom';
const REGARDS = 'Kind regards,';
const FONT = 'font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#333333;line-height:1.5';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const line = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
const link = (href: string, label: string, color: string) => `<a href="${esc(href)}" style="color:${color};text-decoration:none">${esc(label)}</a>`;

export function mailboxSignature(email: string, profile?: Profile | null, sharedPhone?: string | null) {
  const personal = email !== 'contact@brickandpane.co.uk';
  const name = (personal && (line(profile?.mail_signature_name) || line(profile?.full_name))) || 'Brick & Pane team';
  const title = personal ? line(profile?.mail_signature_title) : '';
  const phone = line(personal ? profile?.mail_signature_phone : sharedPhone);
  const number = phone.replace(/[^\d+]/g, '');
  const validPhone = /^\+[1-9]\d{6,14}$/.test(number);
  const links = SOCIALS.map(([label, url]) => link(url, label, '#8a5a3b')).join(' &middot; ');
  const html = `<div data-bp-signature="1">
<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="${FONT};max-width:600px">
<tr><td style="padding-top:16px;padding-bottom:10px;color:#333333">${REGARDS}</td></tr>
<tr><td style="border-left:3px solid #8a5a3b;padding-left:12px;color:#333333">
<div style="font-size:15px;font-weight:bold;color:#8a5a3b">${esc(name)}</div>
${title ? `<div style="color:#555555">${esc(title)}</div>` : ''}
<div style="margin-top:6px;color:#333333">${link(`mailto:${email}`, email, '#333333')}${validPhone ? ` &middot; ${link(`tel:${number}`, phone, '#333333')}` : ''}</div>
<div style="color:#8a5a3b">${links}</div>
<div style="margin-top:8px;font-size:11px;color:#888888">${esc(ADDRESS)}</div>
</td></tr></table></div>`;
  const text = [REGARDS, name, title, email, validPhone ? phone : '', ...SOCIALS.map(([, url]) => url), ADDRESS].filter(Boolean).join('\n');
  return { name, text, html };
}

const quoteStart = /^(?:On .{4,200} wrote:|Wiadomość od .{4,200}:|\s*-{4,}[^\n]*-{4,}\s*$|> )/m;
const blocks = (text: string) => esc(text).replace(/\n/g, '<br>\n');
export function signedBody(raw: string, signature: ReturnType<typeof mailboxSignature>, quotedTail?: string, legacy = '') {
  const body = raw.replace(/\r\n?/g, '\n');
  const tail = quotedTail?.replace(/\r\n?/g, '\n');
  const boundary = tail && body.endsWith(tail) ? body.length - tail.length : body.search(quoteStart);
  let own = (boundary < 0 ? body : body.slice(0, boundary)).trimEnd();
  const quoted = boundary < 0 ? '' : body.slice(boundary).trim();
  const old = legacy.replace(/\r\n?/g, '\n').trim();
  const oldFooter = `\n-- \n${old}`;
  if (old && own.endsWith(oldFooter)) own = own.slice(0, -oldFooter.length).trimEnd();
  if (own.endsWith(signature.text)) own = own.slice(0, -signature.text.length).trimEnd();
  own = own.replace(/(?:^|\n)(?:Kind regards,|Best regards,|Pozdrawiamy,|Pozdrawiam,)$/i, '').trimEnd();
  const text = [own, signature.text, quoted].filter(Boolean).join('\n\n');
  const html = `<div style="${FONT}">${blocks(own)}</div>${signature.html}${quoted ? `<blockquote style="${FONT};margin-top:16px">${blocks(quoted)}</blockquote>` : ''}`;
  return { text, html };
}
