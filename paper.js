/* Draws what a customer gets, a statement or a slip, in the colours of the logo, as JPEG pages. No
   app state. One canvas serves every page, because a phone cannot hold many. Places are counted from the side where reading starts, so both languages share one drawing. */
(function () {
  'use strict';
  const FONT = 'Vazirmatn, sans-serif', INK = '#10192b', MUT = '#5a6577', NAVY = '#0a1730', LINE = '#d5dbe4', PALE = '#e9edf3';
  const TONE = { good: ['#0b6e4d', '#dff3ea'], bad: ['#b3262f', '#fbe5e6'], wait: ['#8a5a00', '#fdf0cf'], info: ['#24508f', '#e2ebf9'] };
  const SIGN = { phone: 'M8 3H5.5A2.5 2.5 0 0 0 3 5.6C3.6 13.900 10.100 20.400 18.400 21A2.5 2.5 0 0 0 21 18.500V16l-4.500-2-2 2.200A13 13 0 0 1 7.800 9.500L10 7.500z', chat: 'M4 20l1.300-4A8 8 0 1 1 8.300 19z', pin: 'M12 21s7-6.300 7-11.500a7 7 0 0 0-14 0C5 14.700 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z' };

  function pen(cv, W, H, rtl) {
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d'), X = x => (rtl ? W - x : x);
    if (!c.roundRect) c.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); }; // Safari before 16
    const p = { cv, c, W, H, X };
    p.font = (size, weight) => { c.font = `${weight || 400} ${size}px ${FONT}`; };
    p.wide = (s, size, weight) => { p.font(size, weight); return c.measureText(s).width; };
    // side: start, end or mid. ltr is for telephone numbers. A text too wide for max is made smaller.
    p.text = (s, x, y, size, weight, color, side, o) => {
      o = o || {}; s = String(s);
      if (o.max) while (size > 13 && p.wide(s, size, weight) > o.max) size--;
      p.font(size, weight); c.fillStyle = color || INK; c.direction = o.ltr ? 'ltr' : rtl ? 'rtl' : 'ltr';
      c.textAlign = side === 'mid' ? 'center' : (side === 'end') === rtl ? 'left' : 'right';
      c.fillText(s, X(x), y);
    };
    // Latin capitals with air between them, always from left to right.
    p.caps = (s, x, y, size, gap, color, side) => {
      p.font(size, 500); const all = [...s].reduce((a, l) => a + c.measureText(l).width + gap, -gap);
      let at = side === 'mid' ? X(x) - all / 2 : (side === 'end') === rtl ? X(x) : X(x) - all;
      c.fillStyle = color; c.direction = 'ltr'; c.textAlign = 'left'; for (const l of s) { c.fillText(l, at, y); at += c.measureText(l).width + gap; } return all;
    };
    p.box = (x, y, w, h, r, fill, o) => {
      o = o || {}; c.save(); c.beginPath(); c.roundRect(rtl ? W - x - w : x, y, w, h, r);
      if (o.shadow) { c.shadowColor = 'rgba(16,30,60,.16)'; c.shadowBlur = 34; c.shadowOffsetY = 12; }
      c.fillStyle = fill; c.fill(); c.shadowColor = 'transparent'; if (o.line) { c.strokeStyle = o.line; c.lineWidth = 2; c.stroke(); } c.restore();
    };
    p.dark = (x, y, w, h) => { const g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, '#39414f'); g.addColorStop(1, '#161b25'); return g; };
    p.rule = (x, y, w, color, dash) => { c.save(); c.strokeStyle = color; c.lineWidth = 2; if (dash) c.setLineDash(dash); c.beginPath(); c.moveTo(X(x), y); c.lineTo(X(x + w), y); c.stroke(); c.restore(); };
    p.icon = (d, x, y, size, color, w) => { c.save(); c.translate(X(x) - size / 2, y - size / 2); c.scale(size / 24, size / 24); c.strokeStyle = color; c.lineWidth = w || 2; c.lineCap = c.lineJoin = 'round'; c.stroke(new Path2D(d)); c.restore(); };
    // Fine crossing lines, as on a banknote.
    p.rosette = (x, y, r, alpha, color) => {
      c.save(); c.strokeStyle = color || '#cfd8e8'; c.globalAlpha = alpha; c.lineWidth = 1.2;
      for (let k = 0; k < 16; k++) { c.beginPath(); for (let i = 0; i <= 360; i++) { const t = i * Math.PI / 180, q = r * (0.66 + 0.24 * Math.sin(9 * t + k * Math.PI / 8) + 0.1 * Math.cos(18 * t)); c[i ? 'lineTo' : 'moveTo'](X(x) + q * Math.cos(t), y + q * Math.sin(t)); } c.stroke(); }
      c.restore();
    };
    p.room = () => {
      const g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#fafbfd'); g.addColorStop(0.5, '#eef1f6'); g.addColorStop(1, '#f8fafc'); c.fillStyle = g; c.fillRect(0, 0, W, H);
      [[0.1, 0.42, 0.5, '#dfe6f1'], [0.95, 0.75, 0.55, '#e0eae9']].forEach(([x, y, r, k]) => { const a = c.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * W); a.addColorStop(0, k); a.addColorStop(1, k + '00'); c.fillStyle = a; c.fillRect(0, 0, W, H); });
    };
    // The logo without its frame. Only what is lighter than the ground is drawn, so no edge shows.
    p.logo = (img, x, y, w, side) => { if (!img) return; const h = w * 340 / 1050, k = img.width / 1240, at = side === 'mid' ? X(x) - w / 2 : rtl ? X(x) - w : X(x); c.save(); c.globalCompositeOperation = 'lighten'; c.imageSmoothingQuality = 'high'; c.drawImage(img, 95 * k, 30 * k, 1050 * k, 340 * k, at, y, w, h); c.restore(); };
    p.shape = (fill, draw) => { c.save(); if (rtl) { c.translate(W, 0); c.scale(-1, 1); } c.beginPath(); draw(c); c.closePath(); c.fillStyle = fill; c.fill(); c.restore(); };
    p.pill = (s, x, y, size, tone, side) => { const w = p.wide(s, size, 700) + size * 1.5, h = size * 1.9, at = side === 'end' ? x - w : side === 'mid' ? x - w / 2 : x; p.box(at, y, w, h, h / 2, TONE[tone][1]); p.text(s, at + w / 2, y + h * 0.68, size, 700, TONE[tone][0], 'mid'); return w; };
    p.wrap = (s, max, size, weight) => { const out = []; let l = ''; p.font(size, weight); String(s).replace(/ × /g, ' ×\u00a0').split(' ').forEach(w => { const n = l ? l + ' ' + w : w; if (l && c.measureText(n).width > max) { out.push(l); l = w; } else l = n; }); return out.concat(l).map(x => x.replace(/^· | ·$/g, '')); };
    // Numbers and address, middle at y. A long address goes under the numbers, not into tiny letters.
    p.contact = (list, y, size) => {
      const gap = 58, fits = (l, s) => { const w = l.map(i => s * 2.05 + p.wide(i.text, s, 700)); return w.reduce((a, b) => a + b, gap * (l.length - 1)) <= W - 100 ? w : null; };
      const one = (l, at, s) => {
        let w; while (!(w = fits(l, s)) && s > 12) s--; w = w || l.map(i => s * 2.05 + p.wide(i.text, s, 700));
        let x = (W - w.reduce((a, b) => a + b, 0) - gap * (l.length - 1)) / 2; const R = s * 0.78;
        l.forEach((i, k) => {
          c.fillStyle = { phone: '#dfe5ef', chat: '#1fae57', pin: '#cf4034' }[i.icon]; c.beginPath(); c.arc(x + R, at, R, 0, 7); c.fill(); p.icon(SIGN[i.icon], X(x + R), at, s * 0.98, i.icon === 'phone' ? NAVY : '#fff', 2.4);
          p.font(s, 700); c.fillStyle = '#fff'; c.direction = 'ltr'; c.textAlign = 'left'; c.fillText(i.text, x + s * 2.05, at + s * 0.35); x += w[k] + gap;
          if (k < l.length - 1) { c.fillStyle = '#50607c'; c.fillRect(x - gap / 2 - 1, at - s * 0.65, 2, s * 1.3); }
        });
      };
      if (list.length < 3 || fits(list, size - 4)) { one(list, y, size); return; }
      one(list.slice(0, -1), y - size * 0.82, size - 3); one(list.slice(-1), y + size * 0.9, size - 3);
    };
    return p;
  }

  /* d: { rtl, title, latin, top: [[label, value]], period, to, toLabel, toLines, balances: [{ name, sign, label, tone, amount }],
     stats: [[number, word]], listTitle, head, rows: [[date, day], text, [debit], [credit], [balance]], totalLabel, total: [text], thanks, contact, page(i, n) } */
  async function statement(d, logo, done) {
    const W = 1240, H = 1754, M = 76, R = W - 2 * M, FOOT = 104, cv = document.createElement('canvas');
    const run = async (count, done) => {
      let p, y, pages = 0;
      const foot = async () => { p.shape(NAVY, k => { k.moveTo(0, H - FOOT - 56); k.bezierCurveTo(0, H - FOOT - 18, 26, H - FOOT, 74, H - FOOT); k.lineTo(W, H - FOOT); k.lineTo(W, H); k.lineTo(0, H); }); p.contact(d.contact, H - FOOT / 2, 27); p.text(d.page(pages, count), W - M, H - FOOT - 22, 19, 500, MUT, 'end'); await done(cv); };
      const fresh = async () => {
        if (p) await foot();
        p = pen(cv, W, H, d.rtl); pages++; p.room();
        if (pages > 1) { p.shape(NAVY, k => { k.moveTo(0, 0); k.lineTo(W, 0); k.lineTo(W, 84); k.lineTo(560, 84); k.bezierCurveTo(480, 84, 480, 132, 400, 132); k.lineTo(0, 132); }); p.logo(logo, M, 18, 296); p.text(`${d.title} · ${d.to}`, W - M, 54, 25, 700, '#fff', 'end', { max: 560 }); y = 190; return; }
        const c = p.c;
        const deep = k => { k.moveTo(0, 0); k.lineTo(W, 0); k.lineTo(W, 214); k.lineTo(836, 214); k.bezierCurveTo(716, 214, 696, 290, 650, 348); k.bezierCurveTo(604, 408, 566, 446, 470, 446); k.lineTo(0, 446); };
        p.shape('rgba(120,140,175,.28)', k => { k.save(); k.translate(0, 13); deep(k); k.restore(); }); p.shape(NAVY, deep);
        c.save(); c.beginPath(); c.rect(0, 0, W, 214); c.clip(); p.rosette(1010, 90, 250, 0.16); c.restore();
        p.logo(logo, M - 8, 40, 424);
        p.text(d.title, M, 292, 78, 800, '#fff', 'start', { max: 500 });
        const w = p.caps(d.latin, M, 342, 23, 9, '#aebbd0'); p.rule(M + w + 24, 334, 130, '#5d6d8b');
        p.text(d.period, M, 398, 25, 500, '#dde5f2', 'start', { max: 480 });
        d.top.forEach(([a, b], i) => { p.text(a, 800, 92 + i * 52, 23, 500, '#aebbd0'); p.text(b, W - M, 92 + i * 52, 25, 700, '#fff', 'end', { max: 270 }); });
        p.text(d.toLabel, 800, 286, 23, 500, MUT); p.text(d.to, 800, 338, 40, 800, INK, 'start', { max: 360 }); d.toLines.forEach((s, i) => p.text(s, 800, 382 + i * 36, 24, 500, MUT, 'start', { max: 360 }));
        // what is open, a card for each currency
        y = 500; const n = Math.min(3, d.balances.length), g = 22, w1 = (R - g * (n - 1)) / n;
        d.balances.forEach((b, i) => {
          const x = M + (i % n) * (w1 + g), t = y + Math.floor(i / n) * 176, first = !i, hue = first ? '#fff' : INK;
          p.box(x, t, w1, 154, 28, first ? p.dark(x, t, w1, 154) : 'rgba(255,255,255,.86)', { shadow: true, line: first ? '#4a5362' : '#fff' });
          p.box(x + 24, t + 24, 50, 50, 15, first ? 'rgba(255,255,255,.14)' : PALE); p.text(b.sign, x + 49, t + 58, 25, 700, hue, 'mid'); p.text(b.name, x + 90, t + 58, 25, 600, hue);
          p.pill(b.label, x + w1 - 24, t + 28, 21, b.tone, 'end'); p.text(b.amount, x + 24, t + 124, 41, 800, hue, 'start', { max: w1 - 48 });
        });
        y += Math.ceil(d.balances.length / n) * 176 + 52;
        p.text(d.listTitle, M, y + 14, 34, 800);
        // three joined discs
        const S = 47; let x = W - M - S; c.fillStyle = '#1b212d'; d.stats.slice().reverse().forEach(([a, b], i) => { const cx = x; if (i) p.box(cx + S - 14, y - 11, 32, 26, 0, '#1b212d'); c.fillStyle = '#1b212d'; c.beginPath(); c.arc(p.X(cx), y + 2, S, 0, 7); c.fill(); p.text(a, cx, y + 5, 27, 800, '#fff', 'mid'); p.text(b, cx, y + 27, 15, 500, '#c3ccda', 'mid', { max: 74 }); x -= S * 2 + 4; });
        y += 78;
      };
      const cols = [0, 0.135, 0.44, 0.6, 0.76, 1].map(k => M + 20 + k * (R - 20));
      const head = () => { p.box(M, y, R, 56, 18, p.dark(M, y, R, 56)); d.head.forEach((s, i) => p.text(s, cols[i], y + 37, 22, 700, '#fff')); y += 66; };
      await fresh(); head();
      for (let i = 0; i < d.rows.length; i++) {
        const row = d.rows[i];
        const cells = row.map((v, k) => (Array.isArray(v) ? v : p.wrap(v, cols[k + 1] - cols[k] - 22, 22, 500))), h = Math.max(...cells.map(v => v.length)) * 30 + 18;
        if (y + h > H - FOOT - 70) { await fresh(); head(); }
        if (i % 2 === 0) p.box(M, y, R, h, 16, 'rgba(255,255,255,.9)');
        cells.forEach((lines, k) => { const top = y + (h - lines.length * 30) / 2 + 23; const fit = k < 2 ? 22 : lines.reduce((a, s) => { while (a > 13 && p.wide(s.s || s, a, 700) > cols[k + 1] - cols[k] - 14) a--; return a; }, 22); lines.forEach((s, j) => { const o = typeof s === 'string' ? { s } : s; p.text(o.s, cols[k], top + j * 30, k ? fit : j ? 18 : 22, k === 1 || (!k && j) ? 500 : 700, o.tone ? TONE[o.tone][0] : !k && j ? MUT : INK, 'start', { max: cols[k + 1] - cols[k] - 12 }); }); });
        y += h + 4;
      }
      const h = 44 + d.total.length * 44, need = h + 24;
      if (y + need > H - FOOT - 50) await fresh();
      y += 16; p.box(M, y, R, h, 26, p.dark(M, y, R, h), { shadow: true }); p.text(d.totalLabel, M + 30, y + h / 2 + 11, 30, 800, '#fff');
      d.total.forEach((s, i) => { const at = W - M - 30, ty = y + 53 + i * 44; p.text(s.amount, at, ty, 29, 800, '#fff', 'end'); p.pill(s.label, at - (s.amount ? p.wide(s.amount, 29, 800) + 20 : 0), ty - 30, 20, s.tone, 'end'); });
      y += h + 48; if (y < H - FOOT - 60) p.text(d.thanks, M + 10, y, 23, 600, MUT);
      await foot(); return pages;
    };
    // Once to count the pages, once to keep them.
    await run(await run(0, async () => {}), done);
  }

  /* d: { rtl, title, latin, day, state: { tone, icon: 'done'|'wait'|'open', title, text }, saying, amount, unit, words,
     rows: [[label, value, small]], sum: { title, rows: [[label, value]], label, value }, thanks, contact } */
  async function slip(d, logo, done) {
    const cv = document.createElement('canvas'), W = 1080, M = 60, R = W - 2 * M;
    const go = H => {
      const p = pen(cv, W, H, d.rtl), c = p.c; p.room();
      const deep = k => { k.moveTo(0, 0); k.lineTo(W, 0); k.lineTo(W, 210); k.lineTo(760, 210); k.bezierCurveTo(640, 210, 620, 262, 580, 306); k.bezierCurveTo(540, 350, 500, 374, 420, 374); k.lineTo(0, 374); };
      p.shape('rgba(120,140,175,.28)', k => { k.save(); k.translate(0, 12); deep(k); k.restore(); }); p.shape(NAVY, deep);
      c.save(); c.beginPath(); c.rect(0, 0, W, 210); c.clip(); p.rosette(880, 80, 230, 0.17); c.restore();
      p.logo(logo, M - 8, 36, 390); p.text(d.title, M, 270, 62, 800, '#fff', 'start', { max: 460 }); p.caps(d.latin, M, 320, 21, 8, '#aebbd0');
      d.day.forEach((s, i) => p.text(s, W - M, 98 + i * 40, i ? 23 : 28, i ? 500 : 700, i ? '#c3cddd' : '#fff', 'end', { max: 420 }));
      if (d.no) { p.text(d.no[0], W - M, 272, 22, 500, MUT, 'end'); p.text(d.no[1], W - M, 314, 32, 800, INK, 'end'); }
      let y = 424; const [ink, soft] = TONE[d.state.tone];
      p.box(M, y, R, 122, 26, soft); c.save(); c.beginPath(); c.roundRect(M, y, R, 122, 26); c.clip(); c.fillStyle = ink; c.fillRect(d.rtl ? W - M - 12 : M, y, 12, 122); c.restore();
      const ix = M + 78, iy = y + 61; c.lineWidth = 6; c.strokeStyle = ink; c.globalAlpha = 0.22; c.beginPath(); c.arc(p.X(ix), iy, 32, 0, 7); c.stroke(); c.globalAlpha = 1; c.lineCap = 'round'; c.beginPath(); c.arc(p.X(ix), iy, 32, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * (d.state.share == null ? 1 : d.state.share)); c.stroke();
      p.icon({ done: 'M6 12.500l4 4 8-9', wait: 'M12 6v6l4 2.500', open: 'M7 9h10M7 15h10' }[d.state.icon], ix, iy, 36, ink, 2.6);
      p.text(d.state.title, M + 136, y + 56, 31, 800, ink, 'start', { max: R - 170 }); p.text(d.state.text, M + 136, y + 95, 24, 500, INK, 'start', { max: R - 170 }); y += 152;
      p.box(M, y, R, d.words ? 252 : 206, 32, 'rgba(255,255,255,.92)', { shadow: true, line: '#fff' }); p.text(d.saying, W / 2, y + 58, 28, 600, MUT, 'mid');
      { let s = 92; const u = 38, gap = 18; while (p.wide(d.amount, s, 800) + gap + p.wide(d.unit, u, 600) > R - 70) s -= 2; const a = p.wide(d.amount, s, 800), b = p.wide(d.unit, u, 600), x = (W - a - b - gap) / 2; p.text(d.amount, x, y + 156, s, 800); p.text(d.unit, x + a + gap, y + 152, u, 600, MUT); }
      if (d.words) p.text(d.words, W / 2, y + 216, 25, 500, MUT, 'mid', { max: R - 60 });
      y += (d.words ? 252 : 206) + 36;
      d.rows.forEach(([a, b, s], i) => { const h = s ? 92 : 74; p.text(a, M + 12, y + 46, 26, 500, MUT); p.text(b, W - M - 12, y + (s ? 40 : 46), 29, 700, INK, 'end', { max: 640 }); if (s) p.text(s, W - M - 12, y + 74, 22, 500, MUT, 'end', { max: 640 }); y += h; if (i < d.rows.length - 1) p.rule(M + 12, y, R - 24, LINE); });
      y += 26; const S = d.sum, h = 92 + S.rows.length * 50 + 92;
      p.box(M, y, R, h, 32, p.dark(M, y, R, h), { shadow: true }); p.text(S.title, M + 34, y + 60, 28, 800, '#fff');
      S.rows.forEach(([a, b], i) => { p.text(a, M + 34, y + 112 + i * 50, 25, 500, '#c3ccda'); p.text(b, W - M - 34, y + 112 + i * 50, 26, 600, '#fff', 'end'); });
      const ly = y + 92 + S.rows.length * 50; p.rule(M + 34, ly, R - 68, '#5a6476'); p.text(S.label, M + 34, ly + 57, 29, 700, '#fff'); p.text(S.value, W - M - 34, ly + 58, 38, 800, '#fff', 'end', { max: 600 });
      y += h + 46;
      // where the slip is torn off
      p.rule(M, y, R, '#aeb8c8', [4, 14]); c.fillStyle = NAVY; y += 52; p.text(d.thanks, W / 2, y, 25, 600, MUT, 'mid'); y += 34;
      p.shape(NAVY, k => { k.moveTo(0, y); k.bezierCurveTo(0, y + 34, 24, y + 50, 70, y + 50); k.lineTo(W, y + 50); k.lineTo(W, H); k.lineTo(0, H); });
      p.contact(d.contact, y + 99, 26); return y + 150;
    };
    go(go(2600)); await done(cv);
  }

  // Gives the pages as [{ data, w, h }], ready for Pdf.build or, one alone, as a picture.
  async function make(kind, d, src) {
    await Promise.all([400, 500, 600, 700, 800].map(w => document.fonts.load(`${w} 24px Vazirmatn`, 'آ')));
    // Without the logo it is still worth having.
    const logo = await new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; }), out = [];
    await (kind === 'slip' ? slip : statement)(d, logo, async cv => { out.push({ data: await window.Pdf.jpeg(cv), w: cv.width, h: cv.height }); });
    return out;
  }
  window.Paper = { make };
})();
