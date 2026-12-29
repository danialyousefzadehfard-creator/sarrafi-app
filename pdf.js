/* Makes a PDF of one table, with no library. The browser draws each page on a canvas, because
   only it can join Persian letters; the PDF then holds those pages as pictures. */
(function () {
  'use strict';
  const W = 1240, H = 1754, M = 80, FONT = 'Vazirmatn, sans-serif';

  // doc: { rtl, title, lines: [text], head: [text], widths: [share], rows: [[[text, ...], ...]], foot: [text], page(i, n) }
  function draw(doc) {
    const pages = [], edge = doc.rtl ? W - M : M, room = W - 2 * M;
    let c, y;
    const text = (s, x, size, weight, color) => { c.font = `${weight || 400} ${size}px ${FONT}`; c.fillStyle = color || '#14211d'; c.fillText(s, x, y); };
    const page = () => {
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      c = canvas.getContext('2d');
      c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
      c.direction = doc.rtl ? 'rtl' : 'ltr'; c.textAlign = 'start'; c.textBaseline = 'alphabetic';
      pages.push(canvas); y = M + 30;
    };
    // Breaks a text into lines that fit a column.
    const wrap = (s, width) => {
      const out = [];
      let line = '';
      c.font = `400 24px ${FONT}`;
      String(s).split(' ').forEach(w => { const next = line ? line + ' ' + w : w; if (line && c.measureText(next).width > width) { out.push(line); line = w; } else line = next; });
      return out.concat(line);
    };
    const total = doc.widths.reduce((a, b) => a + b, 0), cols = [];
    let at = 0;
    doc.widths.forEach(w => { cols.push({ x: doc.rtl ? edge - at : edge + at, w: w / total * room - 16 }); at += w / total * room; });
    const line = color => { c.fillStyle = color; c.fillRect(M, y, room, 2); };
    const head = () => { doc.head.forEach((h, i) => text(h, cols[i].x, 23, 700, '#5b6b65')); y += 18; line('#0d6e4f'); y += 38; };
    page();
    text(doc.title, edge, 42, 700); y += 50;
    doc.lines.forEach(s => { text(s, edge, 25, 400, '#5b6b65'); y += 38; });
    y += 26; head();
    doc.rows.forEach(row => {
      const cells = row.map((cell, i) => cell.flatMap(s => wrap(s, cols[i].w))), n = Math.max(...cells.map(x => x.length));
      if (y + n * 34 > H - M - 50) { page(); head(); }
      const top = y;
      cells.forEach((lines, i) => { y = top; lines.forEach(s => { text(s, cols[i].x, 24); y += 34; }); });
      y = top + n * 34 - 14; line('#e3e9e6'); y += 36;
    });
    y += 16;
    doc.foot.forEach(s => { if (y > H - M - 50) page(); text(s, edge, 28, 700); y += 46; });
    pages.forEach((p, i) => { c = p.getContext('2d'); y = H - 50; text(doc.page(i + 1, pages.length), edge, 20, 400, '#5b6b65'); });
    return pages;
  }

  const jpeg = canvas => new Promise((ok, no) => canvas.toBlob(b => (b ? b.arrayBuffer().then(x => ok(new Uint8Array(x)), no) : no(new Error('canvas'))), 'image/jpeg', 0.9));

  function build(images) {
    const parts = [], at = [];
    let size = 0;
    const add = x => { const b = typeof x === 'string' ? new TextEncoder().encode(x) : x; parts.push(b); size += b.length; };
    const object = (n, head, body) => { at[n] = size; add(`${n} 0 obj\n${head}\n`); if (body) { add('stream\n'); add(body); add('\nendstream\n'); } add('endobj\n'); };
    add('%PDF-1.4\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
    images.forEach((img, i) => {
      const n = 3 + i * 3, draws = new TextEncoder().encode('q 595 0 0 842 0 0 cm /I Do Q');
      object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
      object(n + 1, `<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>`, img);
      object(n + 2, `<< /Length ${draws.length} >>`, draws);
    });
    const start = size;
    add(`xref\n0 ${at.length}\n0000000000 65535 f \n${at.slice(1).map(x => String(x).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${at.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  async function make(doc) {
    // The font must be ready before anything is drawn with it.
    await Promise.all([400, 700].map(w => document.fonts.load(`${w} 24px Vazirmatn`, 'آ')));
    const images = [];
    for (const p of draw(doc)) images.push(await jpeg(p));
    return build(images);
  }
  window.Pdf = { make };
})();
