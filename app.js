(function () {
  'use strict';
  const L = window.Ledger;
  const KEY = 'sarrafi-ledger:data', THEME = 'sarrafi-ledger:theme', BACKUP = 'sarrafi-ledger:last-backup';
  const $ = s => document.querySelector(s);
  const view = $('#view'), dialog = $('#dialog'), toastBox = $('#toast');
  const CUR = Object.fromEntries(L.CURRENCIES.map(c => [c.id, c]));
  CUR.IRT = { id: 'IRT', name: 'تومان', sign: 'ت' };

  let state = L.emptyState(), broken = false;
  let filters = { q: '', side: '', cur: '' }, month = null, installEvent = null, limit = 100;

  /* ---------- storage ---------- */

  function load() {
    broken = false;
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { broken = true; }
    if (!raw) { state = L.emptyState(); return; }
    // Unreadable data is never overwritten: saving stays off until the user acts.
    try { state = L.readBackup(JSON.parse(raw)); } catch (e) { state = L.emptyState(); broken = true; }
  }

  function commit(next) {
    if (broken) { toast('داده‌های ذخیره‌شده خوانده نشد؛ اول از تنظیمات پشتیبان را برگردانید.'); return false; }
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { toast('ذخیره نشد. حافظه مرورگر پر یا بسته است.'); return false; }
    state = next;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    return true;
  }
  const copy = () => JSON.parse(JSON.stringify(state));

  /* ---------- formatting ---------- */

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
  const plain = new Intl.NumberFormat('fa-IR', { useGrouping: false });
  const fmt = x => nf.format(Math.abs(x) < 0.005 ? 0 : x);
  const num = (x, cls) => `<span class="num ${cls || ''}">${fmt(x)}</span>`;
  const tone = x => (x > 0 ? 'good' : x < 0 ? 'bad' : '');
  const signed = x => num(x, tone(x));
  const jDate = iso => { const j = L.toJalali(iso); return `${plain.format(j.d)} ${L.MONTHS[j.m - 1]} ${plain.format(j.y)}`; };
  const dayName = iso => (iso === L.today() ? 'امروز' : iso === L.addDays(L.today(), -1) ? 'دیروز' : jDate(iso));
  const faDigits = s => String(s).replace(/\d/g, d => plain.format(+d));
  const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const ICON = { plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18', share: 'M12 15V4m-4 4 4-4 4 4M5 13v6h14v-6', print: 'M7 9V4h10v5M7 17H4v-8h16v8h-3M7 14h10v6H7z', chart: 'M5 20v-7M12 20V5M19 20v-10', gear: 'M4 7h16M4 17h16M9 4v6M15 14v6' };
  const status = b => (b > 0 ? 'بدهکار به من' : b < 0 ? 'طلبکار از من' : 'تسویه');

  function toast(text, label, fn) {
    const box = document.createElement('div');
    box.append(text);
    if (label) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      b.onclick = () => { toastBox.replaceChildren(); fn(); };
      box.append(b);
    }
    toastBox.replaceChildren(box);
    clearTimeout(toast.timer);
    if (label !== 'به‌روز کن') toast.timer = setTimeout(() => toastBox.replaceChildren(), label ? 8000 : 4000);
  }

  /* ---------- shared pieces ---------- */

  function tradeRow(t) {
    const p = t.side === 'buy' ? '' : t.profit === null ? '<span class="bad no-print">نرخ اولیه؟</span>' : `<span class="no-print ${tone(t.profit)}">سود ${num(t.profit)}</span>`;
    return `<li><button type="button" class="row" data-act="edit-trade" data-n="${t.n}">
      <span class="tag ${t.side}">${t.side === 'buy' ? 'خرید' : 'فروش'}</span>
      <span class="main"><b>${num(t.amount)} ${CUR[t.cur].name}</b><span>نرخ ${num(t.rate)} · ${esc(t.customer || 'بدون نام')}</span></span>
      <span class="side"><b>${num(t.total)}</b>${p || '<span>تومان</span>'}</span></button></li>`;
  }

  function receiptRow(r) {
    return `<li><button type="button" class="row" data-act="edit-receipt" data-n="${r.n}">
      <span class="tag ${r.dir}">${r.dir === 'in' ? 'دریافت' : 'پرداخت'}</span>
      <span class="main"><b>${esc(r.customer)}</b><span>${r.ref ? 'رسید ' + faDigits(esc(r.ref)) : 'بدون شماره رسید'}${r.note ? ' · ' + esc(r.note) : ''}</span></span>
      <span class="side"><b>${num(r.amount)}</b><span>${CUR[r.cur].name}</span></span></button></li>`;
  }

  function byDay(items, row) {
    let html = '', day = '';
    items.slice(0, limit).forEach(x => {
      if (x.date !== day) { html += (day ? '</ul>' : '') + `<div class="day">${dayName(x.date)}</div><ul class="list">`; day = x.date; }
      html += row(x);
    });
    html += day ? '</ul>' : '';
    if (items.length > limit) html += `<p class="empty"><button type="button" class="btn" data-act="more">نمایش بیشتر</button></p>`;
    return html;
  }

  const newest = rows => rows.slice().sort((a, b) => L.inOrder(b, a));
  const empty = (title, text, buttons) => `<div class="card empty"><h2>${title}</h2><p>${text}</p><div class="actions">${buttons}</div></div>`;
  const head = (title, tools) => `<div class="head"><h1>${title}</h1><div class="tools">${tools || ''}</div></div>`;

  /* ---------- pages ---------- */

  const pages = {
    home() {
      const c = L.compute(state), now = L.today(), j = L.toJalali(now);
      const phoneTools = `<a class="btn icon phone-only" href="#/reports" aria-label="گزارش ماه">${icon(ICON.chart)}</a><a class="btn icon phone-only" href="#/settings" aria-label="تنظیمات و پشتیبان">${icon(ICON.gear)}</a>`;
      let html = head('دفتر صرافی', phoneTools);
      if (broken) html += `<p class="notice">داده‌های ذخیره‌شده روی این دستگاه خوانده نشد و دست‌نخورده مانده است. از بخش تنظیمات، فایل پشتیبان را برگردانید.</p><br>`;
      if (!state.trades.length && !state.receipts.length) {
        html += empty('اولین معامله را ثبت کنید', 'سود، موجودی هر ارز و حساب مشتری‌ها خودکار حساب می‌شود. همه‌چیز فقط روی همین دستگاه می‌ماند. اگر از قبل ارز دارید، اول موجودی و نرخ خرید آن را در تنظیمات بنویسید.',
          `<button type="button" class="btn primary" data-act="new-trade">ثبت معامله</button><button type="button" class="btn" data-act="sample">دیدن نمونه</button>`) + '<br>';
      }
      const sumFrom = from => L.daily(c.rows, from, now).reduce((a, d) => a + d.profit, 0);
      const people = L.customers(state, c.rows);
      const owed = people.reduce((a, p) => a + Math.max(p.balance, 0), 0), owe = people.reduce((a, p) => a + Math.max(-p.balance, 0), 0);
      html += `<div class="stack"><section class="hero">
        <div><div class="label">سود امروز، ${jDate(now)}</div><div class="big">${num(sumFrom(now))} <small>تومان</small></div></div>
        <dl><div><dt>سود این ماه</dt><dd>${num(sumFrom(L.fromJalali(j.y, j.m, 1)))}</dd></div>
        <div><dt>سود کل</dt><dd>${num(c.profit)}</dd></div>
        <div><dt>طلب من از مشتری‌ها</dt><dd>${num(owed)}</dd></div>
        <div><dt>بدهی من به مشتری‌ها</dt><dd>${num(owe)}</dd></div></dl></section>`;
      if (c.missing) html += `<p class="notice">${fmt(c.missing)} فروش بدون نرخ خرید است و سودش حساب نشده. نرخ خرید اولیه را در تنظیمات بنویسید.</p>`;
      html += `<section class="boxes" aria-label="صندوق">` + L.CURRENCIES.map(x => {
        const b = c.cash[x.id];
        return `<div class="card box"><div class="top"><span class="sign">${x.sign}</span>${x.name}</div><div class="qty num ${b.qty < 0 ? 'bad' : ''}">${fmt(b.qty)}</div><div class="small muted">میانگین خرید ${b.avg ? num(b.avg) : '—'}</div></div>`;
      }).join('') + `</section>
        <div class="card box"><div class="top"><span class="sign">ت</span>صندوق تومان</div><div class="qty num ${c.toman < 0 ? 'bad' : ''}">${fmt(c.toman)}</div></div>`;
      const recent = newest(c.rows).slice(0, 5);
      html += `<div class="stack two">${chart(c.rows, now)}
        <section class="card"><header><h2>آخرین معاملات</h2><a href="#/trades">همه</a></header>${recent.length ? `<ul class="list">${recent.map(tradeRow).join('')}</ul>` : '<p class="muted">هنوز معامله‌ای نیست.</p>'}</section></div></div>`;
      return html;
    },

    trades() {
      const rows = newest(L.compute(state).rows).filter(t => (!filters.side || t.side === filters.side) && (!filters.cur || t.cur === filters.cur) && matches(t));
      return head('معاملات', `<button type="button" class="btn primary" data-act="new-trade">${icon(ICON.plus)}معامله تازه</button>`) +
        filterBar([['', 'خرید و فروش'], ['buy', 'خرید'], ['sell', 'فروش']], false) +
        `<div id="results">${results(rows, tradeRow, 'معامله‌ای پیدا نشد.')}</div>`;
    },

    receipts() {
      const rows = newest(state.receipts).filter(r => (!filters.side || r.dir === filters.side) && (!filters.cur || r.cur === filters.cur) && matches(r));
      return head('فیش‌ها', `<button type="button" class="btn primary" data-act="new-receipt">${icon(ICON.plus)}فیش تازه</button>`) +
        filterBar([['', 'دریافت و پرداخت'], ['in', 'دریافت'], ['out', 'پرداخت']], true) +
        `<div id="results">${results(rows, receiptRow, 'فیشی پیدا نشد.')}</div>`;
    },

    customers() {
      const q = L.nameKey(filters.q);
      const list = L.customers(state, L.compute(state).rows).filter(c => c.key.includes(q)).sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance) || (a.last < b.last ? 1 : -1));
      return head('مشتری‌ها') + `<div class="filters"><input type="search" data-filter="q" value="${esc(filters.q)}" placeholder="جستجوی نام" aria-label="جستجوی نام"></div><div id="results">` +
        (list.length ? `<div class="card"><ul class="list">${list.map(c => `<li><a class="row" href="#/c/${encodeURIComponent(c.key)}"><span class="avatar">${esc(Array.from(c.name)[0])}</span><span class="main"><b>${esc(c.name)}</b><span>${dayName(c.last)}</span></span><span class="side"><b class="${tone(c.balance)}">${num(Math.abs(c.balance))}</b><span>${status(c.balance)}</span></span></a></li>`).join('')}</ul></div>`
          : '<div class="card empty"><p>با ثبت معامله یا فیش، نام مشتری خودش اینجا می‌آید.</p></div>') + '</div>';
    },

    customer(key) {
      const rows = L.compute(state).rows, c = L.customers(state, rows).find(x => x.key === key);
      if (!c) return head('مشتری') + '<div class="card empty"><p>این مشتری معامله یا فیشی ندارد.</p><a class="btn" href="#/customers">مشتری‌ها</a></div>';
      const t = newest(rows.filter(x => L.nameKey(x.customer) === key)), r = newest(state.receipts.filter(x => L.nameKey(x.customer) === key));
      const used = L.CURRENCIES.filter(x => { const y = c.cur[x.id]; return y.bought || y.sold || y.received || y.paid; });
      return head(esc(c.name), `<button type="button" class="btn" data-act="share" data-key="${esc(key)}">${icon(ICON.share)}ارسال صورت‌حساب</button><button type="button" class="btn" data-act="print">${icon(ICON.print)}چاپ</button><button type="button" class="btn primary" data-act="new-receipt" data-name="${esc(c.name)}">${icon(ICON.plus)}فیش</button>`) +
        `<div class="stack"><section class="hero"><div><div class="label">مانده تومان، ${status(c.balance)}</div><div class="big">${num(Math.abs(c.balance))} <small>تومان</small></div></div>
        <dl><div><dt>ازش خریدم</dt><dd>${num(c.bought)}</dd></div><div><dt>بهش فروختم</dt><dd>${num(c.sold)}</dd></div><div><dt>دریافت کردم</dt><dd>${num(c.received)}</dd></div><div><dt>پرداخت کردم</dt><dd>${num(c.paid)}</dd></div></dl></section>
        <p class="no-print">سود من از این مشتری: <b>${signed(c.profit)}</b> تومان</p>` +
        (used.length ? `<section class="card"><header><h2>مانده ارزی</h2></header><div class="scroll"><table><thead><tr><th>ارز</th><th>خرید</th><th>فروش</th><th>دریافت</th><th>پرداخت</th><th>مانده</th></tr></thead><tbody>${used.map(x => { const y = c.cur[x.id]; return `<tr><td>${x.name}</td><td>${num(y.bought)}</td><td>${num(y.sold)}</td><td>${num(y.received)}</td><td>${num(y.paid)}</td><td><b>${num(Math.abs(y.balance), tone(y.balance))}</b> ${status(y.balance)}</td></tr>`; }).join('')}</tbody></table></div></section>` : '') +
        (t.length ? `<section class="card"><header><h2>معاملات</h2></header>${byDay(t, tradeRow)}</section>` : '') +
        (r.length ? `<section class="card"><header><h2>فیش‌ها</h2></header>${byDay(r, receiptRow)}</section>` : '') + '</div>';
    },

    reports() {
      const j = L.toJalali(L.today());
      if (!month) month = { y: j.y, m: j.m };
      const { y, m } = month, from = L.fromJalali(y, m, 1), to = L.fromJalali(y, m, L.monthLength(y, m));
      const days = L.daily(L.compute(state).rows, from, to);
      const s = days.reduce((a, d) => ({ count: a.count + d.count, buy: a.buy + d.buy, sell: a.sell + d.sell, profit: a.profit + d.profit }), { count: 0, buy: 0, sell: 0, profit: 0 });
      return head('گزارش ماه', `<button type="button" class="btn" data-act="month" data-by="-1">ماه قبل</button><button type="button" class="btn" data-act="month" data-by="1">ماه بعد</button><button type="button" class="btn" data-act="print">${icon(ICON.print)}چاپ</button>`) +
        `<div class="stack"><section class="hero"><div><div class="label">سود ${L.MONTHS[m - 1]} ${plain.format(y)}</div><div class="big">${num(s.profit)} <small>تومان</small></div></div>
        <dl><div><dt>تعداد معامله</dt><dd>${num(s.count)}</dd></div><div><dt>خرید</dt><dd>${num(s.buy)}</dd></div><div><dt>فروش</dt><dd>${num(s.sell)}</dd></div></dl></section>` +
        (days.length ? `<section class="card"><div class="scroll"><table><thead><tr><th>روز</th><th>معامله</th><th>خرید (تومان)</th><th>فروش (تومان)</th><th>سود (تومان)</th></tr></thead><tbody>${days.map(d => `<tr><td>${jDate(d.date)}</td><td>${num(d.count)}</td><td>${num(d.buy)}</td><td>${num(d.sell)}</td><td>${signed(d.profit)}</td></tr>`).join('')}</tbody><tfoot><tr><td>جمع ماه</td><td>${num(s.count)}</td><td>${num(s.buy)}</td><td>${num(s.sell)}</td><td>${signed(s.profit)}</td></tr></tfoot></table></div></section>`
          : '<div class="card empty"><p>در این ماه معامله‌ای نیست.</p></div>') + '</div>';
    },

    settings() {
      let last = null, theme = 'auto';
      try { last = localStorage.getItem(BACKUP); theme = localStorage.getItem(THEME) || 'auto'; } catch (e) { /* storage closed */ }
      const o = state.opening, val = x => (x ? fmt(x) : '');
      return head('تنظیمات و پشتیبان') + `<div class="stack">
        <section class="card"><header><h2>پشتیبان</h2></header><div class="stack">
          <p>داده‌ها فقط در این مرورگر است و جایی فرستاده نمی‌شود. اگر حافظه مرورگر پاک شود یا دستگاه گم شود، فقط با فایل پشتیبان برمی‌گردد.</p>
          <p class="muted small">آخرین پشتیبان: ${last && L.isIso(last) ? jDate(last) : 'هنوز گرفته نشده'}</p>
          <div class="actions tools"><button type="button" class="btn primary" data-act="backup">گرفتن پشتیبان</button><button type="button" class="btn" data-act="restore">برگرداندن پشتیبان</button></div>
          <div class="actions tools"><button type="button" class="btn" data-act="csv" data-kind="trades">اکسل معاملات (CSV)</button><button type="button" class="btn" data-act="csv" data-kind="receipts">اکسل فیش‌ها (CSV)</button></div>
          <input type="file" id="file" accept=".json,application/json" hidden></div></section>
        <section class="card"><header><h2>موجودی اول</h2></header><form id="opening" class="stack" novalidate>
          <p class="muted">موجودی و نرخ خرید قبل از اولین معامله.</p>
          ${L.CURRENCIES.map(x => `<div class="pair"><label class="field"><span>موجودی ${x.name}</span><input class="n" inputmode="decimal" name="${x.id}-qty" value="${val(o[x.id].qty)}"></label><label class="field"><span>نرخ خرید ${x.name} (تومان)</span><input class="n" inputmode="decimal" name="${x.id}-rate" value="${val(o[x.id].rate)}"></label></div>`).join('')}
          <label class="field"><span>موجودی تومان</span><input class="n" inputmode="decimal" name="IRT" value="${val(o.IRT)}"></label>
          <p class="error" role="alert"></p><div><button class="btn primary">ذخیره موجودی</button></div></form></section>
        <section class="card"><header><h2>ظاهر و نصب</h2></header><div class="stack">
          <div class="seg">${[['auto', 'خودکار'], ['light', 'روشن'], ['dark', 'تیره']].map(([v, n]) => `<label><input type="radio" name="theme" value="${v}" ${theme === v ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>
          ${installEvent ? '<div><button type="button" class="btn" data-act="install">نصب روی این دستگاه</button></div>' : '<p class="muted small">برای نصب: در کروم از منوی مرورگر «نصب برنامه»، و در آیفون از دکمه اشتراک‌گذاری سافاری «Add to Home Screen» را بزنید.</p>'}</div></section>
        <section class="card"><header><h2>پاک کردن</h2></header><button type="button" class="btn danger" data-act="wipe">پاک کردن همه داده‌ها</button></section></div>`;
    }
  };

  function matches(x) {
    const q = L.nameKey(L.toLatinDigits(filters.q));
    return !q || L.nameKey(x.customer).includes(q) || (x.ref || '').includes(q) || L.nameKey(x.note).includes(q);
  }

  function filterBar(sides, toman) {
    const opt = (list, v) => list.map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('');
    const curs = [['', 'همه ارزها']].concat(L.CURRENCIES.map(c => [c.id, c.name]), toman ? [['IRT', 'تومان']] : []);
    return `<div class="filters"><input type="search" data-filter="q" value="${esc(filters.q)}" placeholder="نام مشتری یا رسید" aria-label="جستجو"><select data-filter="side" aria-label="نوع">${opt(sides, filters.side)}</select><select data-filter="cur" aria-label="ارز">${opt(curs, filters.cur)}</select></div>`;
  }
  const results = (rows, row, none) => `<div class="card">${rows.length ? byDay(rows, row) : `<div class="empty"><p>${none}</p></div>`}</div>`;

  /* One bar a day for 14 days. Oldest day first in reading order (right to left). */
  function chart(rows, now) {
    const from = L.addDays(now, -13), map = new Map(L.daily(rows, from, now).map(d => [d.date, d]));
    const days = Array.from({ length: 14 }, (_, i) => map.get(L.addDays(from, i)) || { date: L.addDays(from, i), profit: 0, count: 0 });
    const max = Math.max(0, ...days.map(d => d.profit)), min = Math.min(0, ...days.map(d => d.profit)), span = max - min || 1;
    const zero = max || min ? max / span * 100 : 100;
    return `<section class="card"><header><h2>سود ۱۴ روز</h2><span class="small" id="readout" aria-live="polite">${readout(days[13])}</span></header>
      <div class="bars">${days.map((d, i) => `<button type="button" data-act="bar" data-text="${esc(readout(d))}" aria-label="${esc(readout(d).replace(/<[^>]*>/g, ''))}" aria-pressed="${i === 13}"><span class="axis" data-top="${zero}"></span>${d.profit ? `<i class="${d.profit < 0 ? 'neg' : ''}" data-top="${d.profit > 0 ? zero - d.profit / span * 100 : zero}" data-height="${Math.max(Math.abs(d.profit) / span * 100, 1)}"></i>` : ''}</button>`).join('')}</div>
      <div class="ends"><span>${jDate(from)}</span><span>امروز</span></div></section>`;
  }
  const readout = d => `${dayName(d.date)}: <b class="num">${fmt(d.profit)}</b>`;

  /* ---------- rendering ---------- */

  function render(keepScroll) {
    const path = location.hash.replace(/^#\/?/, '');
    let tab = path || 'home', html;
    if (path.startsWith('c/')) {
      let key = '';
      try { key = decodeURIComponent(path.slice(2)); } catch (e) { /* a broken link shows "not found" */ }
      tab = 'customers'; html = pages.customer(key);
    } else {
      if (!Object.prototype.hasOwnProperty.call(pages, tab) || tab === 'customer') tab = 'home';
      html = pages[tab]();
    }
    view.innerHTML = html;
    view.querySelectorAll('[data-top]').forEach(el => { el.style.top = el.dataset.top + '%'; if (el.dataset.height) el.style.height = el.dataset.height + '%'; });
    document.querySelectorAll('.nav a').forEach(a => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $('#names').innerHTML = L.customers(state, L.compute(state).rows).map(c => `<option value="${esc(c.name)}">`).join('');
    if (!keepScroll) window.scrollTo(0, 0);
  }

  function setTheme() {
    let t = 'auto';
    try { t = localStorage.getItem(THEME) || 'auto'; } catch (e) { /* storage closed */ }
    const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('meta[name=theme-color]').content = dark ? '#0c1412' : '#eef2ef';
  }

  /* ---------- entry forms ---------- */

  function dateFields(iso) {
    const j = L.toJalali(iso), now = L.toJalali(L.today()).y, years = [];
    for (let y = Math.min(j.y, now - 5); y <= Math.max(j.y, now + 1); y++) years.push(y);
    const opts = (list, v, name) => list.map(x => `<option value="${x}" ${x === v ? 'selected' : ''}>${name(x)}</option>`).join('');
    return `<fieldset><legend>تاریخ</legend><div class="date"><select name="jd" aria-label="روز">${opts(Array.from({ length: 31 }, (_, i) => i + 1), j.d, plain.format)}</select><select name="jm" aria-label="ماه">${opts(L.MONTHS.map((_, i) => i + 1), j.m, i => L.MONTHS[i - 1])}</select><select name="jy" aria-label="سال">${opts(years, j.y, plain.format)}</select></div></fieldset>`;
  }
  const seg = (name, list, v) => `<div class="seg">${list.map(([k, n]) => `<label><input type="radio" name="${name}" value="${k}" ${k === v ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>`;
  const field = (label, name, value, attrs) => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value || '')}" autocomplete="off" ${attrs || ''}></label>`;

  function openForm(kind, item, name) {
    const t = kind === 'trade', x = item || { date: L.today(), side: 'buy', dir: 'in', cur: t ? 'USD' : 'IRT', customer: name || '' };
    const curs = L.CURRENCIES.map(c => [c.id, c.name]);
    dialog.innerHTML = `<form novalidate data-kind="${kind}" data-n="${item ? item.n : ''}">
      <div class="title"><h2 id="dialog-title">${item ? 'ویرایش' : 'ثبت'} ${t ? 'معامله' : 'فیش'}</h2><button type="button" class="btn icon" data-act="close" aria-label="بستن">${icon(ICON.close)}</button></div>
      ${t ? seg('side', [['buy', 'خرید'], ['sell', 'فروش']], x.side) : seg('dir', [['in', 'دریافت از مشتری'], ['out', 'پرداخت به مشتری']], x.dir)}
      ${seg('cur', t ? curs : [['IRT', 'تومان']].concat(curs), x.cur)}
      ${t ? `<div class="pair">${field('مقدار', 'amount', x.amount && fmt(x.amount), 'class="n" inputmode="decimal"')}${field('نرخ (تومان)', 'rate', x.rate && fmt(x.rate), 'class="n" inputmode="decimal"')}</div><div class="sum" id="sum"></div>` : field('مبلغ', 'amount', x.amount && fmt(x.amount), 'class="n" inputmode="decimal"')}
      ${field(t ? 'مشتری (اختیاری)' : 'مشتری', 'customer', x.customer, 'list="names" maxlength="80"')}
      <div class="pair">${field('۴ رقم رسید', 'ref', faDigits(x.ref || ''), 'class="n" inputmode="numeric" maxlength="4"')}${field('توضیح', 'note', x.note, 'maxlength="200"')}</div>
      ${dateFields(x.date)}
      <p class="error" role="alert"></p>
      <div class="actions"><button class="btn primary">ذخیره</button>${item ? `<button type="button" class="btn danger" data-act="delete" data-kind="${kind}" data-n="${item.n}">حذف</button>` : ''}</div></form>`;
    dialog.showModal();
    if (t) preview();
    if (!item) dialog.querySelector('[name=amount]').focus();
  }

  function readForm(form) {
    const f = new FormData(form), t = form.dataset.kind === 'trade';
    const amount = L.parseNum(f.get('amount')), rate = t ? L.parseNum(f.get('rate')) : 1;
    const customer = L.cleanName(f.get('customer')), date = L.fromJalali(+f.get('jy'), +f.get('jm'), +f.get('jd'));
    const error = !(amount > 0) ? 'مقدار را با عدد بیشتر از صفر بنویسید.' : !(rate > 0) ? 'نرخ را با عدد بیشتر از صفر بنویسید.' : !t && !customer ? 'نام مشتری را بنویسید.' : !date ? 'این ماه چنین روزی ندارد؛ تاریخ را درست کنید.' : '';
    const base = { date, customer, ref: L.toLatinDigits(f.get('ref')).replace(/\D/g, '').slice(0, 4), note: f.get('note').trim(), cur: f.get('cur'), amount };
    return { error, item: t ? Object.assign(base, { side: f.get('side'), rate }) : Object.assign(base, { dir: f.get('dir') }) };
  }

  // Shows the total, and for a sale the profit it would really get at its place in the ledger.
  function preview() {
    const form = dialog.querySelector('form'), box = $('#sum'), { error, item } = readForm(form);
    if (error) { box.innerHTML = '<div><span class="muted">جمع</span><b>—</b></div>'; return; }
    const next = copy(), n = +form.dataset.n || next.seq + 1;
    next.trades = next.trades.filter(t => t.n !== n).concat(Object.assign(item, { n }));
    const c = L.compute(next), row = c.rows.find(t => t.n === n), left = c.cash[item.cur].qty;
    box.innerHTML = `<div><span class="muted">جمع</span><b>${num(row.total)} تومان</b></div>` +
      (item.side === 'sell' ? `<div><span class="muted">سود</span><b>${row.profit === null ? 'نرخ خرید معلوم نیست' : signed(row.profit) + ' تومان'}</b></div>` : '') +
      `<div><span class="muted">موجودی ${CUR[item.cur].name} بعد از ثبت</span><b class="${left < 0 ? 'bad' : ''}">${num(left)}</b></div>`;
  }

  function saveEntry(form) {
    const { error, item } = readForm(form);
    form.querySelector('.error').textContent = error;
    if (error) return;
    const next = copy(), list = form.dataset.kind === 'trade' ? next.trades : next.receipts, n = +form.dataset.n;
    const at = list.findIndex(x => x.n === n);
    if (n && at < 0) { form.querySelector('.error').textContent = 'این مورد دیگر وجود ندارد.'; return; }
    if (n) list[at] = Object.assign(item, { n }); else list.push(Object.assign(item, { n: ++next.seq }));
    if (!commit(next)) return;
    dialog.close(); render(true); toast('ذخیره شد');
  }

  function confirmBox(title, text, label, fn) {
    dialog.innerHTML = `<form method="dialog"><div class="title"><h2 id="dialog-title">${title}</h2></div><p>${text}</p><div class="actions"><button type="button" class="btn danger" id="yes">${label}</button><button type="button" class="btn" data-act="close">انصراف</button></div></form>`;
    if (!dialog.open) dialog.showModal();
    $('#yes').onclick = () => { dialog.close(); fn(); };
  }

  /* ---------- files and sharing ---------- */

  function download(name, text, type) {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type }));
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function statement(key) {
    const c = L.customers(state, L.compute(state).rows).find(x => x.key === key);
    // Written for the customer, so it says nothing about the user's own profit.
    const side = b => (b > 0 ? 'بدهی شما' : 'طلب شما');
    const lines = [`صورت‌حساب ${c.name}`, jDate(L.today()), '', c.balance ? `${side(c.balance)}: ${fmt(Math.abs(c.balance))} تومان` : 'حساب تومان تسویه است.'];
    L.CURRENCIES.forEach(x => { const b = c.cur[x.id].balance; if (b) lines.push(`${side(b)}: ${fmt(Math.abs(b))} ${x.name}`); });
    return lines.join('\n');
  }

  async function share(key) {
    const text = statement(key);
    if (navigator.share) {
      try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast('متن صورت‌حساب کپی شد'); } catch (e) { toast('کپی نشد. از دکمه چاپ استفاده کنید.'); }
  }

  function csv(kind) {
    const rows = kind === 'trades'
      ? [['تاریخ', 'تاریخ میلادی', 'خرید/فروش', 'ارز', 'مقدار', 'نرخ', 'مبلغ', 'سود', 'مشتری', 'رسید', 'توضیح']].concat(L.compute(state).rows.map(t => [jIso(t.date), t.date, t.side === 'buy' ? 'خرید' : 'فروش', CUR[t.cur].name, t.amount, t.rate, t.total, t.profit === null ? '' : t.profit, t.customer, t.ref, t.note]))
      : [['تاریخ', 'تاریخ میلادی', 'دریافت/پرداخت', 'مشتری', 'مبلغ', 'ارز', 'رسید', 'توضیح']].concat(state.receipts.slice().sort(L.inOrder).map(r => [jIso(r.date), r.date, r.dir === 'in' ? 'دریافت' : 'پرداخت', r.customer, r.amount, CUR[r.cur].name, r.ref, r.note]));
    download(`sarrafi-${kind}-${L.today()}.csv`, L.toCsv(rows), 'text/csv;charset=utf-8');
  }
  const jIso = iso => { const j = L.toJalali(iso); return `${j.y}/${String(j.m).padStart(2, '0')}/${String(j.d).padStart(2, '0')}`; };

  async function restore(file) {
    let next;
    try { next = L.readBackup(JSON.parse(await file.text())); } catch (e) { toast(e instanceof SyntaxError ? 'این فایل، پشتیبان این برنامه نیست.' : e.message); return; }
    confirmBox('برگرداندن پشتیبان', `${fmt(next.trades.length)} معامله و ${fmt(next.receipts.length)} فیش جای داده‌های فعلی (${fmt(state.trades.length)} معامله و ${fmt(state.receipts.length)} فیش) را می‌گیرد.`, 'جایگزین کن', () => {
      broken = false;
      if (commit(next)) { render(); toast('پشتیبان برگشت'); }
    });
  }

  function sample() {
    const s = L.emptyState(), d = n => L.addDays(L.today(), -n);
    const t = (ago, side, cur, amount, rate, customer) => s.trades.push({ n: ++s.seq, date: d(ago), side, cur, amount, rate, customer, ref: '', note: '' });
    const r = (ago, dir, cur, amount, customer, ref) => s.receipts.push({ n: ++s.seq, date: d(ago), dir, cur, amount, customer, ref, note: '' });
    const [a, b, c] = ['مشتری نمونه ۱', 'مشتری نمونه ۲', 'مشتری نمونه ۳'];
    s.opening.IRT = 5e9;
    t(13, 'buy', 'USD', 8000, 100000, a); t(12, 'sell', 'USD', 1500, 101200, b); t(10, 'buy', 'TRY', 90000, 2400, c); t(9, 'sell', 'USD', 2000, 99400, c);
    t(7, 'sell', 'TRY', 30000, 2465, b); t(6, 'buy', 'EUR', 2500, 117000, a); t(5, 'sell', 'EUR', 900, 118600, c); t(3, 'sell', 'USD', 1200, 102300, a);
    t(2, 'buy', 'CNY', 20000, 14100, b); t(1, 'sell', 'TRY', 25000, 2480, a); t(0, 'sell', 'USD', 1000, 102900, b);
    r(8, 'in', 'IRT', 120000000, b, '4821'); r(4, 'out', 'IRT', 600000000, a, '1093'); r(1, 'in', 'IRT', 80000000, c, '7750');
    if (commit(s)) { render(); toast('داده نمونه است؛ از تنظیمات پاکش کنید.'); }
  }

  /* ---------- events ---------- */

  const actions = {
    'new-trade': () => openForm('trade'),
    'new-receipt': b => openForm('receipt', null, b.dataset.name),
    'edit-trade': b => { const x = state.trades.find(t => t.n === +b.dataset.n); if (x) openForm('trade', x); },
    'edit-receipt': b => { const x = state.receipts.find(r => r.n === +b.dataset.n); if (x) openForm('receipt', x); },
    close: () => dialog.close(),
    delete: b => {
      const before = copy(), next = copy(), k = b.dataset.kind === 'trade' ? 'trades' : 'receipts';
      next[k] = next[k].filter(x => x.n !== +b.dataset.n);
      if (commit(next)) { dialog.close(); render(true); toast('حذف شد', 'برگردان', () => { if (commit(before)) render(true); }); }
    },
    more: () => { limit += 200; render(true); },
    month: b => { let m = month.m + +b.dataset.by, y = month.y; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } month = { y, m }; render(true); },
    bar: b => { document.querySelectorAll('.bars button').forEach(x => x.setAttribute('aria-pressed', x === b)); $('#readout').innerHTML = b.dataset.text; },
    share: b => share(b.dataset.key),
    print: () => window.print(),
    csv: b => csv(b.dataset.kind),
    sample,
    backup: () => {
      if (broken) { toast('داده‌ها خوانده نشد؛ پشتیبان گرفته نشد.'); return; }
      download(`sarrafi-backup-${L.today()}.json`, JSON.stringify(state), 'application/json');
      try { localStorage.setItem(BACKUP, L.today()); } catch (e) { /* only the reminder date is lost */ }
      render(true);
    },
    restore: () => $('#file').click(),
    wipe: () => confirmBox('پاک کردن همه داده‌ها', 'همه معاملات، فیش‌ها و موجودی اول از این دستگاه پاک می‌شود و فقط با فایل پشتیبان برمی‌گردد.', 'همه را پاک کن', () => { broken = false; if (commit(L.emptyState())) { render(); toast('پاک شد'); } }),
    install: async () => { const e = installEvent; installEvent = null; if (e) await e.prompt(); render(true); }
  };

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b) actions[b.dataset.act](b);
    else if (e.target === dialog) dialog.close();
  });
  document.addEventListener('pointerover', e => { const b = e.target.closest('.bars button'); if (b) actions.bar(b); });

  document.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id === 'opening') {
      const next = copy(), f = new FormData(e.target);
      let bad = false;
      const read = name => { const s = f.get(name).trim(), v = s ? L.parseNum(s) : 0; if (isNaN(v) || (name !== 'IRT' && v < 0)) bad = true; return v; };
      L.CUR_IDS.forEach(id => { next.opening[id] = { qty: read(id + '-qty'), rate: read(id + '-rate') }; });
      next.opening.IRT = read('IRT');
      const noRate = L.CURRENCIES.find(c => next.opening[c.id].qty > 0 && !next.opening[c.id].rate);
      const msg = bad ? 'همه خانه‌ها باید عدد باشند.' : noRate ? `نرخ خرید ${noRate.name} را هم بنویسید تا سود درست حساب شود.` : '';
      e.target.querySelector('.error').textContent = msg;
      if (!msg && commit(next)) toast('موجودی اول ذخیره شد');
    } else if (e.target.dataset.kind) saveEntry(e.target);
  });

  // Groups thousands while typing and keeps the caret beside the same digit.
  function group(input) {
    const raw = L.toLatinDigits(input.value).replace(/٫/g, '.'), right = raw.slice(input.selectionStart).replace(/[^\d.]/g, '').length;
    const neg = /^\s*[-−]/.test(raw) && input.name === 'IRT', s = raw.replace(/[^\d.]/g, ''), dot = s.indexOf('.');
    const whole = (dot < 0 ? s : s.slice(0, dot)).replace(/^0+(?=\d)/, ''), dec = dot < 0 ? '' : '٫' + s.slice(dot + 1).replace(/\./g, '');
    const out = (neg ? '-' : '') + faDigits(whole.replace(/\B(?=(\d{3})+$)/g, '٬') + dec);
    let pos = out.length;
    for (let left = right; left > 0 && pos > 0; pos--) if (/[۰-۹٫]/.test(out[pos - 1])) left--;
    input.value = out;
    input.setSelectionRange(pos, pos);
  }

  document.addEventListener('input', e => {
    const x = e.target;
    if (x.matches('input.n') && x.name !== 'ref') group(x);
    if (x.dataset.filter) {
      filters[x.dataset.filter] = x.value; limit = 100;
      const page = document.createElement('div');
      page.innerHTML = pages[location.hash.replace(/^#\/?/, '')]();
      $('#results').replaceWith(page.querySelector('#results'));
    } else if (x.name === 'theme') {
      try { localStorage.setItem(THEME, x.value); } catch (err) { /* applies to this visit only */ }
      setTheme();
    } else if (x.closest('form[data-kind=trade]')) preview();
  });
  document.addEventListener('change', e => { if (e.target.id === 'file' && e.target.files[0]) { restore(e.target.files[0]); e.target.value = ''; } });

  window.addEventListener('hashchange', () => { filters = { q: '', side: '', cur: '' }; limit = 100; if (dialog.open) dialog.close(); render(); view.focus({ preventScroll: true }); });
  // Another tab saved: take its data, so that this one never writes over it.
  window.addEventListener('storage', e => { if (e.key === KEY || e.key === null) { load(); if (!dialog.open) render(true); } });
  dialog.addEventListener('close', () => { dialog.innerHTML = ''; });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', setTheme);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; if (location.hash === '#/settings') render(true); });

  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    const offer = w => toast('نسخه تازه آماده است', 'به‌روز کن', () => w.postMessage('activate'));
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });
    navigator.serviceWorker.register('sw.js').then(reg => {
      if (reg.waiting && had) offer(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && had) offer(w); }); });
    }).catch(() => { /* the app still works, only not offline */ });
  }

  load(); setTheme(); render();
})();
