// Small files made in the browser for the demo (no file is stored in demo mode): a one-page PDF and a Word .docx,
// so opening an attachment works without a server. Generic text only, no client data.
import { makeDocx } from './docx.js';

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

export function demoDocx(title = 'Demo document', lines = []) {
  return makeDocx(title, [...lines, 'Brick & Pane CRM demo: this file was made in your browser.'].map((text) => ({ text })));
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
