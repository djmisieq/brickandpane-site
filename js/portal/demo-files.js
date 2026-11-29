// Small files made in the browser for the demo (no file is stored in demo mode): a one-page PDF and a Word .docx,
// so opening an attachment works without a server. Generic text only, no client data.
const enc = new TextEncoder();

// A valid one-page PDF with a few lines of Helvetica text (ASCII).
export function demoPdf(title = 'Demo document', lines = []) {
  const esc = (s) => String(s).replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&');
  const all = [title, '', ...lines, '', 'Brick & Pane CRM demo: this file was made in your browser.'];
  const content = `BT /F1 16 Tf 72 770 Td ${all.map((l, i) => `${i ? '0 -24 Td ' : ''}(${esc(l)}) Tj`).join(' ')} ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  let out = '%PDF-1.4\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: 'application/pdf' });
}

// --- .docx: a ZIP (stored, no compression) with the three parts Word needs ---
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const [name, text] of files) {
    const n = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(n.length), ...u16(0)];
    const local = Uint8Array.from([...u32(0x04034b50), ...common]);
    parts.push(local, n, data);
    central.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), n);
    offset += local.length + n.length + data.length;
  }
  const size = central.reduce((s, x) => s + x.length, 0);
  const end = Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(offset), ...u16(0)]);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function demoDocx(title = 'Demo document', lines = []) {
  const p = (t, bold = false) => `<w:p><w:r>${bold ? '<w:rPr><w:b/><w:sz w:val="32"/></w:rPr>' : ''}<w:t xml:space="preserve">${xml(t)}</w:t></w:r></w:p>`;
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zip([
    ['[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${head}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${p(title, true)}${lines.map((l) => p(l)).join('')}${p('Brick & Pane CRM demo: this file was made in your browser.')}</w:body></w:document>`],
  ]);
}

// The demo file for an attachment, by its type.
export function demoFile({ name = 'attachment', type = '' } = {}) {
  const title = name.replace(/\.[^.]+$/, '');
  if (type === 'application/pdf' || /\.pdf$/i.test(name)) return demoPdf(title, ['Opening D01: 3600 x 2200 mm', 'Threshold: flush, with a drainage channel']);
  if (/wordprocessingml|msword/.test(type) || /\.docx?$/i.test(name)) return demoDocx(title, ['Frames: aluminium, RAL 7016', 'Glazing: double, warm edge spacer']);
  if (/^image\//.test(type) || /\.(jpe?g|png|gif|webp)$/i.test(name)) {
    return new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#e9e5dd"/><text x="400" y="260" font-family="sans-serif" font-size="28" text-anchor="middle" fill="#55514a">Demo image: ${name.replace(/[<>&]/g, '')}</text></svg>`], { type: 'image/svg+xml' });
  }
  return new Blob([`${name}\n\nBrick & Pane CRM demo: this file was made in your browser.\n`], { type: type.startsWith('text/') ? type : 'text/plain' });
}
