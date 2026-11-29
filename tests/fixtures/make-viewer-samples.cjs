// Builds the sample files of the file viewer (js/portal/viewer.js): the demo documents in assets/demo/ and the
// spreadsheet used by tests/viewer.spec.js. No client data: every file says it is a demo.
// Run: node tests/fixtures/make-viewer-samples.cjs   (uses the vendored JSZip and SheetJS, no install needed)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DEMO = path.join(ROOT, 'assets', 'demo');
const FIX = __dirname;
// The vendored files are UMD scripts; the repo is "type": "module", so they are evaluated as CommonJS by hand.
const umd = (file) => { const module = { exports: {} }; new Function('module', 'exports', fs.readFileSync(path.join(ROOT, 'js', 'vendor', file), 'utf8'))(module, module.exports); return module.exports; };
fs.mkdirSync(DEMO, { recursive: true });

// ---------- PDF: three A4 pages in Helvetica, the first with a simple elevation ----------
const pages = [
  ['Sample drawing (demo)', 'Elevation of a three-panel sliding door', 'Not a real project. For trying the file viewer only.', true],
  ['Sample drawing (demo), sheet 2', 'Section through the head and the sill', 'Dimensions in millimetres.', false],
  ['Sample drawing (demo), sheet 3', 'Notes', 'This file is generated for the demo mode of the CRM.', false],
];
const objs = [];
const add = (s) => { objs.push(s); return objs.length; };
const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
const fontB = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
const pagesId = add(null);
const kids = [];
pages.forEach(([h, sub, note, drawing], i) => {
  let s = `BT /F2 22 Tf 56 770 Td (${h}) Tj ET\nBT /F1 13 Tf 56 744 Td (${sub}) Tj ET\nBT /F1 10 Tf 56 60 Td (${note}  Page ${i + 1} of ${pages.length}) Tj ET\n`;
  s += '0.55 0.23 0.15 RG 2 w 40 40 515 762 re S\n';
  if (drawing) {
    s += '0 0 0 RG 1.5 w 80 300 435 300 re S 225 300 m 225 600 l S 370 300 m 370 600 l S\n';
    s += '0.6 w 95 315 115 270 re S 240 315 115 270 re S 385 315 115 270 re S\n';
    s += 'BT /F1 11 Tf 250 270 Td (5600 x 2700 mm) Tj ET\n';
  } else {
    for (let k = 0; k < 18; k += 1) s += `BT /F1 11 Tf 56 ${700 - k * 30} Td (${k + 1}. Line of sample text for the viewer, page ${i + 1}.) Tj ET\n`;
  }
  const c = add(`<< /Length ${Buffer.byteLength(s)} >>\nstream\n${s}endstream`);
  kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R /F2 ${fontB} 0 R >> >> /Contents ${c} 0 R >>`));
});
objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
let pdf = '%PDF-1.4\n';
const off = [];
objs.forEach((o, i) => { off.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = Buffer.byteLength(pdf);
pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
fs.writeFileSync(path.join(DEMO, 'sample-drawing.pdf'), pdf);

// ---------- DOCX: a heading, a table and notes ----------
const JSZip = umd('jszip-3.10.2.min.js');
const p = (t, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const cell = (t, b) => `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r>${b ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t>${t}</w:t></w:r></w:p></w:tc>`;
const row = (a, b) => `<w:tr>${a.map((t) => cell(t, b)).join('')}</w:tr>`;
const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4" w:color="999999"/>`).join('');
const body = [
  p('Sample specification (demo)', 'Heading1'),
  p('This document is generated for the demo mode of the CRM. It is not a real project and holds no client data.'),
  p('Openings', 'Heading2'),
  `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>${row(['Ref', 'Type', 'Size (mm)'], true)}${row(['D01', 'Lift and slide door', '5600 x 2700'])}${row(['W01', 'Tilt and turn window', '1200 x 1400'])}</w:tbl>`,
  p('Notes', 'Heading2'),
  p('Flush threshold to the garden. Side return windows open inwards.'),
  p('Finishes are confirmed with the drawings.'),
].join('');
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160"/></w:pPr></w:pPrDefault></w:docDefaults>`
  + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="240"/></w:pPr><w:rPr><w:b/><w:color w:val="8B3A26"/><w:sz w:val="36"/></w:rPr></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style></w:styles>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const z = new JSZip();
z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
z.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`);
z.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
z.file('word/document.xml', docXml);
z.file('word/styles.xml', styles);
z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }).then((b) => fs.writeFileSync(path.join(DEMO, 'sample-specification.docx'), b));

// ---------- XLSX: two sheets, for the test only ----------
const XLSX = umd('xlsx-0.20.3.mini.min.js');
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Ref', 'Type', 'Width', 'Height'], ['D01', 'Lift and slide', 5600, 2700], ['W01', 'Tilt and turn', 1200, 1400]]), 'Openings');
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Note'], ['Second sheet']]), 'Notes');
fs.writeFileSync(path.join(FIX, 'viewer-schedule.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
