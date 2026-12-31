(function () {
  'use strict';
  const L = window.Ledger, S = window.Sync;
  const P = 'sarrafi-ledger:', THEME = P + 'theme', BACKUP = P + 'last-backup', LANG = P + 'lang', LOCK = P + 'lock', UNIT = P + 'unit', FINE = P + 'audit-fine', QUICK = P + 'quick-cur', PARITY = P + 'parity', ROUND = P + 'round', RATES_AT = P + 'rates-at';
  const $ = s => document.querySelector(s);
  const view = $('#view'), dialog = $('#dialog'), toastBox = $('#toast');
  const CUR = Object.fromEntries([{ id: 'IRT', name: 'تومان', sign: 'ت' }].concat(L.CURRENCIES).map(c => [c.id, c]));
  const LISTS = { trade: 'trades', receipt: 'receipts', move: 'moves', count: 'counts' };

  let state = L.emptyState(), broken = false, stale = false, lang = 'fa';
  // Signed in as staff: this device holds only what they entered, so no sum of it means anything.
  let staff = false;
  let filters, month = null, installEvent = null, limit = 100, repeat = '';
  const resetFilters = () => { filters = { q: '', side: '', cur: '', time: '', group: '', sort: '' }; limit = 100; };
  resetFilters();

  /* ---------- storage ---------- */

  function pref(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch (e) { /* storage closed: the setting lasts for this visit only */ }
    return null;
  }

  function load() {
    broken = false;
    try { staff = S.status().staff; } catch (e) { staff = false; }
    // Unreadable data is never overwritten: saving stays off until the user acts.
    try { state = S.read(); } catch (e) { state = L.emptyState(); broken = true; }
  }

  const photosOf = s => new Set([].concat(s.trades, s.receipts, s.moves, s.people, s.trash.map(t => t.item)).flatMap(x => [x.photo].concat(x.docs || [])).filter(Boolean));

  // Pictures that nothing points to any more go too, unless a backup is being put back.
  function commit(next, keepPhotos) {
    if (broken) { toast(T('داده‌های ذخیره‌شده خوانده نشد؛ اول از تنظیمات پشتیبان را برگردانید.')); return false; }
    L.wholeAll(next);
    if (!broken && L.breaksClosed(state, next)) {
      const msg = T('حساب‌ها تا {0} بسته شده و عوض نمی‌شود. برای تغییر، اول در «کنترل حساب‌ها» بازش کنید.', date(state.closed)), box = dialog.open && dialog.querySelector('.error');
      if (box) box.textContent = msg; else toast(msg);
      return false;
    }
    if (L.tooBig(state, next)) {
      const msg = T('این عدد خیلی بزرگ است. صفرهایش را دوباره نگاه کنید.'), box = dialog.open && dialog.querySelector('.error');
      if (box) box.textContent = msg; else toast(msg);
      return false;
    }
    L.stamp(state, L.tidy(next, L.today()), L.today());
    try { S.save(state, next); } catch (e) { toast(T('ذخیره نشد. حافظه مرورگر پر یا بسته است.')); return false; }
    const used = photosOf(next), gone = keepPhotos ? [] : [...photosOf(state)].filter(id => !used.has(id));
    if (gone.length) S.dropPhotos(gone).catch(() => { /* no storage for pictures here */ });
    state = next;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    return true;
  }
  const copy = () => JSON.parse(JSON.stringify(state));
  // Entries are numbered by the time they are made, so two devices never pick the same number.
  const newN = () => Math.max(state.seq + 1, Date.now());

  /* ---------- language and formatting ---------- */

  // Persian text is the key; i18n.js holds the Turkish. {0}, {1} are filled in.
  const T = (s, ...a) => ((lang === 'tr' && window.TR[s]) || s).replace(/\{(\d)\}/g, (_, i) => a[i]);
  const cur = id => T(CUR[id].name), unit = id => T(CUR[id].unit || CUR[id].name), label = id => T(CUR[id].label || CUR[id].name);
  // Persian and Arabic letters are no sign for a reader of Turkish.
  const signOf = id => (lang === 'tr' && { IRT: 'T', AED: 'Dh' }[id]) || CUR[id].sign;
  const cal = () => L.CALENDARS[lang];

  let nf, plain;
  function setLang(l) {
    lang = l === 'tr' ? 'tr' : 'fa';
    const locale = lang === 'tr' ? 'tr-TR' : 'fa-IR';
    nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
    plain = new Intl.NumberFormat(locale, { useGrouping: false });
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'tr' ? 'ltr' : 'rtl';
    document.title = T('دفتر صرافی');
    document.querySelectorAll('.nav span').forEach(el => { el.dataset.fa = el.dataset.fa || el.textContent; el.textContent = T(el.dataset.fa); });
    month = null;
  }

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = x => nf.format(Math.abs(x) < 0.0005 ? 0 : x);
  const num = (x, cls) => `<span class="num ${cls || ''}">${fmt(x)}</span>`;
  const tone = x => (x > 0 ? 'good' : x < 0 ? 'bad' : '');
  const signed = x => num(x, tone(x));
  // Toman is shown in whole thousands, profits too; what is worked out stays exact underneath.
  const whole = x => L.wholeOf(x, 'IRT');
  // Money is whole in every currency; gold and coins keep their fractions.
  const tidy = (x, id) => (L.FINE.includes(id) ? x : !id || id === 'IRT' ? whole(x) : Math.abs(x) < 1 ? x : Math.round(x));
  const money = (x, id) => `${num(tidy(x, id))} ${unit(id || 'IRT')}`;
  // A toman rate that was worked out, such as an average, without the tail of its division.
  const neat = x => (x >= 10000 ? Math.round(x) : x >= 1000 ? Math.round(x * 10) / 10 : x);
  // An amount as written in a form.
  const amt = (s, id) => L.wholeOf(L.parseNum(s, lang), id);
  const date = iso => { const p = cal().parts(iso); return `${plain.format(p.d)} ${cal().months[p.m - 1]} ${plain.format(p.y)}`; };
  const dayName = iso => { const t = L.today(); return iso === t ? T('امروز') : iso === L.addDays(t, -1) ? T('دیروز') : iso === L.addDays(t, 1) ? T('فردا') : date(iso); };
  // Persian also writes the Gregorian date beside its own; Turkish is Gregorian already.
  const GREG = ['ژانویه', 'فوریه', 'مارس', 'آوریل', 'مه', 'ژوئن', 'ژوئیه', 'اوت', 'سپتامبر', 'اکتبر', 'نوامبر', 'دسامبر'];
  const gregMonth = iso => `${GREG[+iso.slice(5, 7) - 1]} ${plain.format(+iso.slice(0, 4))}`;
  const greg = iso => (lang === 'tr' ? '' : `${plain.format(+iso.slice(8, 10))} ${gregMonth(iso)}`);
  const both = iso => [date(iso), greg(iso)].filter(Boolean).join(' · ');
  const dayBoth = iso => { const name = dayName(iso); return name === date(iso) || lang === 'tr' ? [name, greg(iso)].filter(Boolean).join(' · ') : `${name} · ${both(iso)}`; };
  function monthName(y, m) {
    const name = `${cal().months[m - 1]} ${plain.format(y)}`;
    if (lang === 'tr') return name;
    const a = cal().from(y, m, 1), b = cal().from(y, m, cal().length(y, m));
    return `${name} · ${a.slice(0, 4) === b.slice(0, 4) ? GREG[+a.slice(5, 7) - 1] : gregMonth(a)} – ${gregMonth(b)}`;
  }
  const digits = s => String(s).replace(/\d/g, d => plain.format(+d));
  const status = b => (b > 0 ? T('بدهکار به من') : b < 0 ? T('طلبکار از من') : T('تسویه شده'));
  const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const ICON = {
    plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18', share: 'M12 15V4m-4 4 4-4 4 4M5 13v6h14v-6', print: 'M7 9V4h10v5M7 17H4v-8h16v8h-3M7 14h10v6H7z',
    pin: 'M12 21c4-5 6.500-8 6.500-11.500a6.500 6.500 0 0 0-13 0C5.500 13 8 16 12 21zM12 11.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', bolt: 'M13 3 5 14h6l-1 7 8-11h-6z', photo: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', phone: 'M6 3h4l1.500 5-2.500 1.500a12 12 0 0 0 5.500 5.500L16 12.500l5 1.500v4a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z', chat: 'M4 20l1.500-4A8 8 0 1 1 8.500 19z', check: 'M5 12.500 10 17l9-10',
    cup: 'M5 8h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 9h2a2.500 2.500 0 0 1 0 5h-2M8 3v2M12 3v2', chart: 'M5 20v-7M12 20V5M19 20v-10', vault: 'M4 7h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 7l11-3v3M16 13h.01',
    down: 'M12 4v14m-6-6 6 6 6-6', up: 'M12 20V6m-6 6 6-6 6 6', swap: 'M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4', slip: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'
  };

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
    // Above an open dialog too, which covers everything that is not shown after it.
    if (toastBox.showPopover) { try { toastBox.hidePopover(); } catch (e) { /* was not shown */ } try { toastBox.showPopover(); } catch (e) { /* stays where it was */ } }
    clearTimeout(toast.timer);
    if (label !== T('به‌روز کن')) toast.timer = setTimeout(() => toastBox.replaceChildren(), label ? 8000 : 4000);
  }

  /* ---------- shared pieces ---------- */

  const btn = (act, label, o) => `<button type="button" class="btn ${(o && o.cls) || ''}" data-act="${act}" ${(o && o.attrs) || ''}>${o && o.icon ? icon(ICON[o.icon]) : ''}${label}</button>`;
  const head = (title, tools) => `<div class="head"><h1>${title}</h1><div class="tools">${tools || ''}</div></div>`;
  // Whether an entry has a picture and, for the owner, which member of staff wrote it.
  // Trades for a later day that are not all paid and delivered, worked out once for each state.
  let dueFor = null, dueList = [];
  function dues() { if (dueFor !== state) { dueFor = state; dueList = L.pending(state); } return dueList; }
  // Purchases made with the toman of a sale, both ways round, worked out once for each state.
  let roundFor = null, roundMap = new Map();
  function rounds() {
    if (roundFor !== state) {
      roundFor = state; roundMap = new Map();
      const by = new Map(state.trades.map(t => [t.n, t])), booked = L.compute(state).rounds;
      state.trades.forEach(buy => { const sale = buy.back && by.get(buy.back), g = booked.get(buy.n) || L.round(sale, buy); if (g) { const x = Object.assign(g, { sale, buy }); roundMap.set(buy.n, x); roundMap.set(sale.n, (roundMap.get(sale.n) || []).concat(x)); } });
    }
    return roundMap;
  }
  const rate3 = x => `<span class="num">${fmt(Math.round(x * 1000) / 1000)}</span>`;
  const gainOf = g => `${T('سود')} ${signed(tidy(g.gain, g.quote))} ${unit(g.quote)}`;
  // Under a purchase or a sale of such a round: what stands against it, and what it was worth.
  function roundOf(t) {
    if (staff) return '';
    const x = t.side === 'buy' ? t.back && rounds().get(t.n) : t.side === 'sell' && rounds().get(t.n);
    if (!x) return '';
    if (t.side === 'sell') return `</span><span class="no-print after">${T('در مقابل خرید {0}', x.map(g => money(g.buy.amount, g.buy.cur)).join(' · '))}`;
    return `</span><span class="no-print after">${T('در مقابل فروش {0}', money(x.sale.amount, x.sale.cur))} · ${cur(x.base)} ${rate3(x.eff)}${x.par ? ` · ${gainOf(x)}` : ''}${x.keep < 0.999 && x.counted !== undefined ? ` · ${T('بخشی را جدا فروختید؛ سود آن بخش همان‌جا حساب شده')}` : ''}`;
  }
  const waits = x => !!x.due && dues().some(t => t.item.n === x.n);
  const dueMark = x => (waits(x) ? `</span><span class="after"><span class="badge ${x.due < L.today() ? 'watch' : 'partner'}">${x.due === L.addDays(x.date, 1) ? T('فردایی') : T('تحویل')} · ${dayName(x.due)}</span>` : '');
  const marks = x => dueMark(x) + (x.after ? `</span><span class="after">${x.after}` : '') + (x.photo ? ` <span class="clip no-print">${icon(ICON.photo)}</span>` : '') + (x.by && !staff ? `<span class="no-print"> · ${T('ثبت: {0}', esc(x.by))}</span>` : '');
  const TAG = { buy: 'down', sell: 'up', swap: 'swap', in: 'slip', out: 'slip', expense: 'cup' };
  const row = (kind, x, tag, label, title, sub, side, under) => `<li><button type="button" class="row" data-act="edit" data-kind="${kind}" data-n="${x.n}">
    <span class="tag ${tag}">${icon(ICON[TAG[tag]] || ICON.slip)}${label}</span><span class="main"><b>${title}</b><span>${sub}${marks(x)}</span></span><span class="side"><b>${side}</b>${under}</span></button></li>`;

  const way = (a, b) => `${a} ${lang === 'tr' ? '→' : '←'} ${b}`;
  // Profit is never printed: a customer's page is also their statement.
  const earned = t => staff ? '' : t.fx && t.side === 'swap' ? `<span class="no-print">${t.fx.buy ? T('فروشش مانده') : T('خریدش مانده')}</span>` : t.gain ? `<span class="no-print ${tone(t.gain)}">${T('سود')} ${money(t.gain, t.cur2)}</span>` : t.profit === null ? `<span class="bad no-print">${T('نرخ اولیه؟')}</span>` : t.profit ? `<span class="no-print ${tone(t.profit)}">${T('سود')} ${num(whole(t.profit))}</span>` : '';
  const route = t => (t.place || t.place2 ? way(esc(t.place || '…'), esc(t.place2 || '…')) + ' · ' : '');
  // A rate between two currencies, with every digit it was written with.
  const parityText = (t, mine) => (!t.fx ? '' : mine ? ` · ${T('ریت')} <span class="num">${exact(mine === 'buy' ? t.fx.buy : t.fx.sell)}</span>` : ` · ${T('ریت')} ${[t.fx.buy ? `${T('خرید')} <span class="num">${exact(t.fx.buy)}</span>` : '', t.fx.sell ? `${T('فروش')} <span class="num">${exact(t.fx.sell)}</span>` : ''].filter(Boolean).join(' · ')}`);
  const swapRow = t => row('trade', t, 'swap', t.fx ? T('ریت') : T('تبدیل'), T('{0} دادم', money(t.amount, t.cur)), route(t) + esc(t.customer || T('بدون نام')) + parityText(t), money(t.amount2, t.cur2), earned(t) || `<span>${T('گرفتم')}</span>`);
  // On the partner's page a deal shows the partner's amount and direction.
  function dealRow(t, key) {
    const other = !!key && key === L.nameKey(t.partner) && key !== L.nameKey(t.customer), [me, them] = other ? [t.partner, t.customer] : [t.customer, t.partner];
    return row('trade', t, 'swap', t.fx ? T('ریت') : T('تبدیل'), T((t.dir === 'in') !== other ? '{0} گرفتم' : '{0} دادم', money(t.amount, t.cur)), route(t) + esc(me || T('بدون نام')) + (them ? `<span class="no-print"> · ${esc(them)}</span>` : '') + (t.fx ? `</span><span>${parityText(t, key ? (other ? 'sell' : 'buy') : '').slice(3)}` : ''), money(other ? t.amount3 : t.amount2, t.cur2), earned(t));
  }
  // Under a sale: which purchase it came out of.
  const bought = t => (staff || t.side !== 'sell' || t.profit === null || !t.from || (t.own !== undefined && t.own < 0.001) ? '' : `</span><span class="no-print">${t.from.map(l => `${T('از خرید {0}', lotName(l.n))} ${num(neat(l.say || l.rate))}`).slice(0, 2).join(lang === 'tr' ? ', ' : '، ')}${t.from.length > 2 ? ' …' : ''}`);
  // Under a purchase: how much of it is sold, and what that made.
  function soldOf(t) {
    if (staff || t.side !== 'buy' || !t.out || !t.out.length) return '';
    const qty = t.out.reduce((a, o) => a + o.qty, 0), left = Math.round((t.amount - qty) * 1000) / 1000, p = whole(t.out.reduce((a, o) => a + o.profit, 0));
    return `</span><span class="no-print after">${left > 0 ? T('{0} فروخته شد، {1} مانده', num(qty), num(left)) : T('همه فروخته شد')} · ${T('سود')} ${signed(p)}`;
  }
  function tradeRow(t, key) {
    if (t.side === 'swap') return swapRow(t);
    if (t.side === 'deal') return dealRow(t, key);
    const p = t.side === 'buy' ? `<span>${T('تومان')}</span>` : staff ? '' : t.profit === null ? `<span class="bad no-print">${T('نرخ اولیه؟')}</span>` : `<span class="no-print ${tone(t.profit)}">${T('سود')} ${num(whole(t.profit))}</span>`;
    return row('trade', t, t.side, t.side === 'buy' ? T('خرید') : T('فروش'), money(t.amount, t.cur), `<span class="who">${esc(t.customer || T('بدون نام'))}</span> · ${T('نرخ')} ${num(t.rate)}${t.place ? ' · ' + esc(t.place) : ''}${bought(t)}${soldOf(t)}${roundOf(t)}`, num(whole(t.total)), p);
  }
  // The other half of money that went straight from one customer to another; null when it has none.
  const twinOf = r => (r && r.twin && state.receipts.find(x => x.n === r.twin && x.twin === r.n)) || null;
  function receiptRow(r) {
    const mate = twinOf(r);
    const sub = [r.ref ? T('رسید {0}', digits(esc(r.ref))) : T('بدون شماره رسید')].concat(r.place ? esc(r.place) : [], r.note ? esc(r.note) : []).join(' · ') + (mate ? `</span><span class="no-print">${T(r.dir === 'in' ? 'پرداخت شد به {0}' : 'دریافت شد از {0}', esc(mate.customer))}` : '');
    return row('receipt', r, r.dir, r.dir === 'in' ? T('دریافت') : T('پرداخت'), esc(r.customer), sub, num(r.amount), `<span>${unit(r.cur)}</span>`);
  }
  const MOVES = { in: 'واریز', out: 'برداشت', expense: 'هزینه', 'own-in': 'پول آمد', 'own-out': 'پول رفت' };
  const moveRow = m => row('move', m, m.dir.replace('own-', ''), T(MOVES[m.dir]), esc(m.note || T(MOVES[m.dir])), dayName(m.date) + (m.personal ? ' · ' + (esc(m.bank) || T('شخصی')) : '') + (m.place ? ' · ' + esc(m.place) : ''), num(m.amount), `<span>${unit(m.cur)}</span>`);

  // total: what to write beside a day's date, if anything.
  function byDay(items, make, total) {
    let html = '', day = '';
    items.slice(0, limit).forEach(x => {
      if (x.date !== day) { html += (day ? '</ul>' : '') + `<div class="day"><span>${dayBoth(x.date)}</span>${total ? `<b>${total(x.date)}</b>` : ''}</div><ul class="list">`; day = x.date; }
      html += make(x);
    });
    html += day ? '</ul>' : '';
    if (items.length > limit) html += `<p class="empty">${btn('more', T('نمایش بیشتر'))}</p>`;
    return html;
  }
  const newest = rows => rows.slice().sort((a, b) => L.inOrder(b, a));
  const results = (rows, make, none) => `<div id="results"><div class="card">${rows.length ? byDay(rows, make) : `<div class="empty"><p>${none}</p></div>`}</div></div>`;

  function matches(x) {
    const q = L.nameKey(L.toLatinDigits(filters.q));
    return !q || L.nameKey(x.customer).includes(q) || (x.ref || '').includes(q) || L.nameKey(x.note).includes(q) || L.nameKey(x.place).includes(q) || L.nameKey(x.place2).includes(q) || L.nameKey(x.partner).includes(q);
  }
  // Entries taken off the lists show only when they are asked for.
  const seen = x => (filters.side === 'hidden') === !!x.hidden;
  const options = (list, v) => list.map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('');
  function filterBar(sides, toman) {
    const curs = [['', T('همه ارزها')]].concat((toman ? L.ALL_IDS : L.CUR_IDS).map(id => [id, label(id)]));
    return `<div class="filters"><input type="search" data-filter="q" value="${esc(filters.q)}" placeholder="${T('نام مشتری یا رسید')}" aria-label="${T('جستجو')}"><select data-filter="side" aria-label="${T('نوع')}">${options(sides, filters.side)}</select><select data-filter="cur" aria-label="${T('ارز')}">${options(curs, filters.cur)}</select></div>`;
  }

  function data() {
    const c = L.compute(state), people = L.customers(state, c.rows);
    return { c, people, hand: L.inHand(c, people) };
  }

  // What is in hand of each currency at today's rate, and all of it together.
  const worthOf = (id, d) => d.hand[id] * (id === 'IRT' ? 1 : state.rates[id] || d.c.cash[id].avg || 0);
  function boxCard(id, d, all) {
    const b = d.c.cash[id], hand = d.hand[id], worth = worthOf(id, d), of = x => fmt(id === 'IRT' ? whole(x) : x), nil = Math.abs(hand) < 0.005 && Math.abs(b.qty) < 0.005;
    return `<a class="box c-${id} ${id === 'IRT' ? 'toman' : ''}${nil ? ' nil' : ''}" href="#/box/${id}"><span class="top"><span class="sign">${signOf(id)}</span><span>${label(id)}</span></span><span class="cell"><small>${T('در دست')}</small><span class="qty num ${hand < -0.005 ? 'bad' : ''}">${of(hand)}</span>${id !== 'IRT' && worth ? `<small>≈ ${money(worth)}</small>` : ''}</span><span class="gauge"><i data-width="${all > 0 ? Math.max(0, Math.min(100, worth / all * 100)) : 0}"></i></span><span class="cell book"><small>${T('با طلب و بدهی')}</small><span class="num ${b.qty < -0.005 ? 'bad' : ''}">${of(b.qty)}</span>${id !== 'IRT' && b.avg ? `<small>${T('آخرین خرید')} ${num(neat(b.last))}</small>` : ''}</span></a>`;
  }
  const boxList = (d, every) => { const all = L.ALL_IDS.reduce((a, id) => a + Math.max(0, worthOf(id, d)), 0), tiles = L.ALL_IDS.map(id => boxCard(id, d, all)); return `<section class="boxes" aria-label="${T('صندوق‌ها')}"><header><h2>${every ? T('موجودی هر ارز') : T('صندوق‌ها')}</h2>${every ? '' : `<a href="#/boxes">${T('همه')}</a>`}</header>${tiles.filter(x => !x.includes(' nil"')).join('')}<div class="nils">${tiles.filter(x => x.includes(' nil"')).join('')}</div></section>`; };
  // A ring that shows a share; the number in it says the same.
  const ring = (share, text) => `<span class="ring"><svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="ring-paint" x1="0" y1="0" x2="1" y2="1"><stop class="from" offset="0"/><stop class="to" offset="1"/></linearGradient></defs><circle class="track" cx="60" cy="60" r="50"/><circle class="arc" cx="60" cy="60" r="50" pathLength="100" stroke="url(#ring-paint)" stroke-dasharray="${Math.max(0, Math.min(100, share * 100))} 100"/></svg><b>${text}</b></span>`;
  // What customers owe beside what is owed to them.
  function balanceCard(books) {
    const sum = books.owedSum + books.oweSum, share = sum > 0 ? books.owedSum / sum : 0, bar = (title, v, cls) => `<div class="${cls}"><dt>${title}</dt><dd>${num(whole(v))}</dd><span class="gauge"><i data-width="${sum > 0 ? v / sum * 100 : 0}"></i></span></div>`;
    return sum > 0 ? `<section class="card balance"><header><h2>${T('طلب در برابر بدهی')}</h2><a href="#/debts">${T('هر مشتری جدا')}</a></header><div>${ring(share, percent(Math.round(share * 100) / 100))}<dl>${bar(T('طلب من'), books.owedSum, 'owed')}${bar(T('بدهی من'), books.oweSum, 'owe')}</dl></div></section>` : '';
  }
  // The profit of the last days added up, as a line of light behind the first figure.
  function spark(c, now) {
    const from = L.addDays(now, -13), map = new Map(L.daily(c, from, now).map(d => [d.date, d.net])); let sum = 0;
    const v = Array.from({ length: 14 }, (_, i) => (sum += map.get(L.addDays(from, i)) || 0)), lo = Math.min(0, ...v), span = Math.max(...v, 0) - lo;
    if (!span) return '';
    const p = v.map((y, i) => [i * 300 / 13, 92 - (y - lo) / span * 74]).map(q => q.map(n => Math.round(n * 10) / 10));
    const path = p.map((q, i) => (i ? `C${(p[i - 1][0] + q[0]) / 2} ${p[i - 1][1]} ${(p[i - 1][0] + q[0]) / 2} ${q[1]} ${q[0]} ${q[1]}` : `M${q[0]} ${q[1]}`)).join('');
    return `<svg class="spark" viewBox="0 0 300 110" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="spark-paint" x1="0" y1="0" x2="0" y2="1"><stop class="from" offset="0"/><stop class="to" offset="1"/></linearGradient></defs><path class="area" fill="url(#spark-paint)" d="${path}L300 110L0 110z"/><path class="line" d="${path}"/></svg>`;
  }

  // One row for each currency and one column for each city. Empty until a city is written.
  function cityTable(only) {
    const cities = L.byCity(state), ids = L.ALL_IDS.filter(id => (!only || id === only) && cities.some(c => c.cur[id] && (id !== 'IRT' || c.key)));
    const shown = cities.filter(c => ids.some(id => c.cur[id]));
    if (!shown.some(c => c.key)) return '';
    return `<section class="card cities"><header><h2>${T('در دست، شهر به شهر')}</h2></header><div class="scroll"><table class="fold"><thead><tr><th>${T('ارز')}</th>${shown.map(c => `<th>${esc(c.name) || T('بدون شهر')}</th>`).join('')}</tr></thead><tbody>${ids.map(id => `<tr><td>${label(id)}</td>${shown.map(c => `<td>${num(c.cur[id] || 0, c.cur[id] < 0 ? 'bad' : c.cur[id] ? '' : 'muted')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  }
  const sums = (o, none) => L.ALL_IDS.filter(id => o[id]).map(id => money(o[id], id)).join(' · ') || none || money(0);
  const hello = () => { const h = new Date().getHours(); return h < 5 ? T('شب بخیر') : h < 12 ? T('صبح بخیر') : h < 17 ? T('روز بخیر') : h < 21 ? T('عصر بخیر') : T('شب بخیر'); };
  // The entries of every day, one touch away.
  const quickEntries = () => { const one = (label, i, attrs) => btn('new', `<span>${label}</span>`, { icon: i, attrs }); return `<section class="entries" aria-label="${T('ثبت سریع')}">${quickButton('quickcard')}${one(T('خرید'), 'down', 'data-side="buy"')}${one(T('فروش'), 'up', 'data-side="sell"')}${one(T('تبدیل'), 'swap', 'data-kind="swap"')}${one(T('دریافت'), 'slip', 'data-kind="receipt" data-dir="in"')}${one(T('پرداخت'), 'slip', 'data-kind="receipt" data-dir="out"')}</section>`; };
  const spend = () => btn('new', T('ثبت هزینه'), { cls: 'primary', icon: 'plus', attrs: 'data-kind="expense"' });
  // Gains in the currencies themselves, as one more line of a green card.
  function gainLine(c, from, to) {
    const g = L.gains(c, from, to), ids = L.CUR_IDS.filter(id => g[id]);
    return ids.length ? `<div class="gains"><dt>${T('سود ارزی این ماه')}</dt><dd>${ids.map(id => money(g[id], id)).join(' · ')}</dd></div>` : '';
  }

  /* ---------- pages ---------- */

  /* ---------- the market ---------- */

  const clock = ms => new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'fa-IR', { hour: '2-digit', minute: '2-digit' }).format(ms);
  const fine4 = x => `<span class="num">${new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'fa-IR', { maximumFractionDigits: 4 }).format(x)}</span>`;
  // Dollar and lira at a glance: in toman, and one against the other both ways.
  function marketCard() {
    const r = state.rates, ab = L.crossRate(state, 'USD', 'TRY'), ut = L.crossRate(state, 'USDT', 'TRY'), at = state.crossAt || 0;
    if (staff || (!ab && !r.USD)) return '';
    const cell = (name, value, sub) => (value ? `<div><dt>${name}</dt><dd>${value}</dd>${sub ? `<span class="small muted">${sub}</span>` : ''}</div>` : ''), old = at && Date.now() - at > 3600000;
    return `<section class="card market"><header><h2>${T('بازار الان')}</h2><span class="small ${old ? 'bad' : 'muted'}">${at ? `${isoOf(at) === L.today() ? '' : dayName(isoOf(at)) + ' · '}${T('ساعت {0}', clock(at))}` : ''}</span></header>
      <dl>${cell(T('دلار'), r.USD ? num(r.USD) : '', T('تومان'))}${cell(T('لیر'), r.TRY ? num(r.TRY) : '', T('تومان'))}${cell(T('تتر'), r.USDT ? num(r.USDT) : '', T('تومان'))}${cell(T('۱ دلار'), ab ? fine4(ab) : '', T('لیر'))}${cell(T('۱ لیر'), ab ? fine4(1 / ab) : '', T('دلار'))}${cell(T('۱ تتر'), ut ? fine4(ut) : '', T('لیر'))}</dl>
      <div class="actions wrap">${btn('sources', T('منبع‌ها'))}${btn('market-now', T('به‌روز کردن'))}${btn('rates', T('نرخ امروز'))}</div>${state.auto ? '' : `<p class="small muted">${T('نرخ تومانی را خودتان نوشته‌اید و خودکار عوض نمی‌شود. از «نرخ امروز» خودکارش کنید.')}</p>`}</section>`;
  }
  const isoOf = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  // What each source says, side by side, so that the user can judge them.
  async function openSources() {
    show(`<form>${titleBar(T('منبع‌های نرخ'))}<p class="muted" role="status">${T('چند لحظه صبر کنید…')}</p></form>`);
    let x;
    try { x = await S.marketRates(); } catch (e) { const p = dialog.querySelector('[role=status]'); if (p) p.textContent = why(e); return; }
    if (!dialog.querySelector('[role=status]')) return;
    const list = x.sources || {}, part = (key, title, show1) => (list[key] && list[key].length ? `<h3>${title}</h3><table><tbody>${list[key].slice().sort((a, b) => b.live - a.live).map(q => `<tr><td>${esc(q.name)}<br><span class="small muted">${q.live ? T('زنده') : T('روزانه')} · ${isoOf(Date.parse(q.at)) === L.today() ? T('ساعت {0}', clock(Date.parse(q.at))) : dayName(isoOf(Date.parse(q.at)))}</span></td><td>${show1(q.rate)}</td></tr>`).join('')}</tbody></table>` : '');
    dialog.innerHTML = `<form>${titleBar(T('منبع‌های نرخ'))}${part('USDTRY', T('۱ دلار به لیر'), fine4)}${part('USDTTRY', T('۱ تتر به لیر'), fine4)}${part('USD', T('دلار به تومان'), v => num(Math.round(v)))}${part('TRY', T('لیر به تومان'), v => num(Math.round(v)))}${part('USDT', T('تتر به تومان'), v => num(Math.round(v)))}<p class="small muted">${T('ریت از منبع زنده گرفته می‌شود و با منبع‌های روزانه کنترل می‌شود؛ عددی که با بقیه نخواند کنار می‌رود. این نرخ بازار است؛ نرخ نقدی صرافی‌ها ممکن است کمی فرق کند.')}</p><div class="actions">${btn('close', T('بستن'))}</div></form>`;
  }

  /* ---------- trades for tomorrow ---------- */

  // The price is agreed today; goods and money change hands on the day chosen here.
  function whenSeg(name, x) {
    const n = x && x.due ? Math.round((Date.parse(x.due) - Date.parse(x.date)) / 864e5) : 0, list = [['0', T('همین امروز')], ['1', T('فردایی')], ['2', T('پس‌فردا')]];
    return `<div class="when"><span class="small muted">${T('تحویل و پرداخت')}</span>${seg(name, n > 2 || n < 0 ? list.concat([[String(n), dayName(x.due)]]) : list, String(n))}</div>`;
  }
  const readDue = (f, name, day) => (day && +(f.get(name) || 0) ? L.addDays(day, +f.get(name)) : '');
  // A trade for tomorrow cannot be settled today, and someone must be there to settle it with.
  function paintWhen(form) {
    const on = form.querySelector('[name=when]:checked'), later = !!on && on.value !== '0';
    form.querySelectorAll('[name=settled], [name=settled2]').forEach(i => { const box = i.closest('.seg') || i.closest('.check'); box.hidden = later; });
  }
  const NEED_NAME = () => T('برای معامله فردایی نام طرف حساب را بنویسید.');
  // Checks and completes an entry whose form has the choice; gives what is wrong, or ''.
  function laterThan(item, f, name) {
    item.due = readDue(f, name, item.date);
    if (!item.due) return '';
    item.settled = false; if (item.side === 'deal') item.settled2 = false;
    return L.nameKey(item.customer) && (item.side !== 'deal' || L.nameKey(item.partner)) ? '' : NEED_NAME();
  }

  /* What is still to come and to go of the trades for a later day. Nothing here settles a trade:
     each half shrinks by the receipts entered for it, whole or in parts, on whatever day, and the
     trade leaves the card when nothing is left. */
  function dueCard() {
    const all = dues(), now = L.today();
    if (!all.length) return '';
    const group = iso => (iso < now ? T('از روزهای قبل مانده') : dayName(iso)), days = [...new Set(all.map(t => group(t.item.due)))];
    const half = (t, l) => {
      const moved = Math.round((l.amount - l.left) * 1e6) / 1e6, take = l.dir === 'in', name = t.item.partner ? ` · ${esc(l.name)}` : '';
      return `<div class="half"><span>${l.left ? `<b>${T(take ? '{0} باید بگیرم' : '{0} باید بدهم', money(l.left, l.cur))}</b>${name}${moved > 0 ? `<br><span class="small muted">${T(take ? '{0} از {1} گرفته‌ام' : '{0} از {1} داده‌ام', money(moved, l.cur), money(l.amount, l.cur))}</span>` : ''}` : `<span class="good">✓ ${T(take ? '{0} گرفتم' : '{0} دادم', money(l.amount, l.cur))}</span>${name}`}</span>${l.left ? btn('new', take ? T('ثبت دریافت') : T('ثبت پرداخت'), { attrs: `data-kind="receipt" data-with="${t.item.n}" data-name="${esc(l.name)}" data-cur="${l.cur}" data-dir="${l.dir}" data-amount="${l.left}"` }) : ''}</div>`;
    };
    return `<section class="card dues"><header><h2>${T('معاملات فردایی')}</h2><span class="muted">${fmt(all.length)}</span></header>${days.map(g => {
      const list = all.filter(t => group(t.item.due) === g), sum = L.flows(list), side = o => L.ALL_IDS.filter(id => o[id]).map(id => money(o[id], id)).join(' · ') || '—', due = list[0].item.due;
      return `<div class="dueday${due < now ? ' late' : ''}"><h3>${g}${due >= now && greg(due) ? ' · ' + both(due) : ''}</h3><p class="small"><span class="good">${T('باید بگیرم')}</span> ${side(sum.in)}<br><span class="bad">${T('باید بدهم')}</span> ${side(sum.out)}</p><ul class="list">${list.map(t => `<li class="duerow"><button type="button" class="row flat2" data-act="edit" data-kind="trade" data-n="${t.item.n}"><span class="main"><b>${dueTitle(t.item)}</b><span>${[t.item.customer, t.item.partner].filter(Boolean).map(esc).join(' · ')}${t.item.rate ? ` · ${T('نرخ')} ${num(t.item.rate)}` : ''}${due < now ? ` · ${dayName(t.item.due)}` : ''}</span></span></button>${t.legs.map(l => half(t, l)).join('')}</li>`).join('')}</ul></div>`; }).join('')}<p class="small muted">${T('هر فیشی که برای این مشتری‌ها ثبت کنید، خودش از اینجا کم می‌شود. وقتی هر دو طرف کامل شد، معامله از لیست می‌رود.')}</p></section>`;
  }
  const dueTitle = t => `${t.side === 'buy' ? T('خرید') : t.side === 'sell' ? T('فروش') : T('تبدیل')} ${money(t.amount, t.cur)}`;

  // What someone on the staff sees: their own entries and no sums.
  function staffHome() {
    const now = L.today(), mine = list => list.filter(x => x.date === now).length, line = syncText(), recent = newest(L.compute(state).rows.map(x => [tradeRow, x]).concat(state.receipts.map(x => [receiptRow, x])).filter(([, x]) => !x.hidden).map(([make, x]) => Object.assign({}, x, { make }))).slice(0, 15);
    return head(T('دفتر صرافی')) + `<div class="stack">${broken ? `<p class="notice">${T('داده‌های ذخیره‌شده روی این دستگاه خوانده نشد. از حساب خارج و دوباره وارد شوید.')}</p>` : ''}<section class="hero"><div><div class="label">${T('ثبت‌های امروز من')} · ${both(now)}</div><div class="big">${num(mine(state.trades) + mine(state.receipts))}</div></div><p class="label" id="sync" role="status">${line}</p></section>
      ${S.status().phase === 'signin' ? `<a class="btn" href="#/settings">${T('ورود')}</a>` : ''}
      <div class="actions wrap">${btn('new', T('معامله'), { cls: 'primary', icon: 'plus' })}${btn('new', T('تبدیل'), { icon: 'plus', attrs: 'data-kind="swap"' })}${btn('new', T('فیش'), { icon: 'plus', attrs: 'data-kind="receipt"' })}</div>
      ${dueCard()}<section class="card"><header><h2>${T('آخرین ثبت‌های من')}</h2></header>${recent.length ? byDay(recent, x => x.make(x)) : `<p class="muted">${T('هنوز چیزی ثبت نکرده‌اید.')}</p>`}</section></div>`;
  }

  /* ---------- a customer's file ---------- */

  const GROUP = () => ({ '': T('مشتری عادی'), vip: T('ویژه'), partner: T('همکار صراف'), watch: T('با احتیاط') });
  const sumsOf = (o, f) => L.ALL_IDS.filter(id => o[id] * f > 0).map(id => money(Math.abs(o[id]), id)).join(' · ');
  const tile = (title, value, sub, cls) => `<div class="card tile ${cls || ''}"><span class="small muted">${title}</span><b>${value}</b>${sub ? `<span class="small muted">${sub}</span>` : ''}</div>`;
  const percent = x => new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'fa-IR', { style: 'percent', maximumFractionDigits: 1 }).format(x);
  const balanceOf = x => Object.fromEntries(L.ALL_IDS.map(id => [id, x.cur[id].balance]));
  const netOf = (x, c) => L.worth(state, c, balanceOf(x));
  const fileLink = (key, part) => `#/c/${encodeURIComponent(key)}${part ? '/' + part : ''}`;

  function fileHead(x, tab) {
    const k = `data-key="${esc(x.key)}"`, tel = L.toLatinDigits(x.phone).replace(/[^\d+]/g, ''), wa = L.intlPhone(x.phone), name = `data-name="${esc(x.name)}"`;
    const sub = [x.phone && `<span class="num">${digits(esc(x.phone))}</span>`, esc(x.city), x.first && T('مشتری از {0}', date(x.first))].filter(Boolean).join(' · ');
    return `<section class="filehead"><span class="avatar big">${esc(Array.from(x.name)[0])}</span><div class="who"><h1>${esc(x.name)}</h1><div class="small muted">${x.group ? `<span class="badge ${x.group}">${GROUP()[x.group]}</span> ` : ''}${sub}</div></div>
      <div class="tools">${btn('person', T('ویرایش'), { icon: 'edit', attrs: k })}<a class="btn" href="#/s/${encodeURIComponent(x.key)}">${icon(ICON.share)}${T('صورت‌حساب')}</a>${tel ? `<a class="btn" href="tel:${tel}">${icon(ICON.phone)}${T('تماس')}</a><a class="btn" href="https://wa.me/${wa}" target="_blank" rel="noopener">${icon(ICON.chat)}${T('واتساپ')}</a>` : ''}</div></section>
      <div class="quick no-print">${btn('new', T('معامله'), { icon: 'plus', cls: 'primary', attrs: name })}${btn('new', T('تبدیل'), { icon: 'plus', attrs: `data-kind="swap" ${name}` })}${btn('new', T('فیش'), { icon: 'plus', attrs: `data-kind="receipt" ${name}` })}${quickButton('', x.name)}</div>
      <nav class="ptabs no-print" aria-label="${T('بخش‌های پرونده')}">${Object.keys(FILE).map(t => `<a href="${fileLink(x.key, t)}"${t === tab ? ' aria-current="page"' : ''}>${FILE[t].name()}</a>`).join('')}</nav>`;
  }

  // Each entry in the file says what was open after it, in the currencies it changed.
  function fileRow(e, key) {
    const ids = L.ALL_IDS.filter(id => e.delta[id]), left = ids.map(id => (e.after[id] ? `<span class="${tone(e.after[id])}">${money(Math.abs(e.after[id]), id)}</span>` : `${unit(id)} ${T('صفر')}`)).join(' · ');
    const item = Object.assign({}, e.item, { after: ids.length ? `${T('مانده بعد')}: ${left}` : T('بدون اثر بر مانده') });
    return e.kind === 'receipt' ? receiptRow(item) : tradeRow(item, key);
  }

  /* One bar a month for twelve months: the profit made on what was sold to this customer. */
  function yearChart(x, c) {
    const now = cal().parts(L.today()), months = Array.from({ length: 12 }, (_, i) => { let m = now.m - 11 + i, y = now.y; if (m < 1) { m += 12; y--; } return { y, m, v: 0 }; });
    c.rows.forEach(t => { if (!t.profit || L.nameKey(t.customer) !== x.key) return; const p = cal().parts(t.date), at = months.find(q => q.y === p.y && q.m === p.m); if (at) at.v += t.profit; });
    const name = q => `${cal().months[q.m - 1]} ${plain.format(q.y)}`;
    return barCard(T('سود ماه به ماه'), months.map(q => ({ v: q.v, text: `${name(q)}: ${fmt(whole(q.v))}` })), name(months[0]), T('این ماه'));
  }

  const PERIODS = () => [['', T('همه زمان‌ها')], ['month', T('این ماه')], ['last', T('ماه قبل')], ['90', T('۹۰ روز اخیر')], ['365', T('یک سال اخیر')]];
  function inPeriod(iso) {
    const now = L.today(), p = cal().parts(now), v = filters.time;
    if (!v) return true;
    if (v === 'month') return iso >= cal().from(p.y, p.m, 1);
    if (v === 'last') { const m = p.m === 1 ? 12 : p.m - 1, y = p.m === 1 ? p.y - 1 : p.y; return iso >= cal().from(y, m, 1) && iso < cal().from(p.y, p.m, 1); }
    return iso >= L.addDays(now, -v);
  }

  // The entries of a customer's file that the filters let through, newest first.
  function fileList(p) {
    const kind = e => (e.kind === 'receipt' ? e.item.dir : ['swap', 'deal'].includes(e.item.side) ? 'swap' : e.item.side);
    return p.events.filter(e => seen(e.item) && (!filters.side || filters.side === 'hidden' || kind(e) === filters.side) && (!filters.cur || e.item.cur === filters.cur || e.item.cur2 === filters.cur) && inPeriod(e.date) && matches(e.item)).reverse();
  }

  const FILE = {
    '': {
      name: () => T('نمای کلی'),
      html(x, p, d) {
        const now = L.today(), net = netOf(x, d.c), open = L.ALL_IDS.filter(id => x.cur[id].balance), k = `data-key="${esc(x.key)}"`, all = d.c.profit, old = overdue(withAges(d.c, [x])[0]);
        const month = p.events.filter(e => e.kind === 'trade' && cal().parts(e.date).y === cal().parts(now).y && cal().parts(e.date).m === cal().parts(now).m).length;
        const alerts = [];
        if (x.due) alerts.push(`<div class="notice line"><span><b>${dayBoth(x.due)}</b> ${esc(x.dueText || T('پیگیری'))}</span>${btn('due-done', T('انجام شد'), { icon: 'check', attrs: k })}</div>`);
        if (x.limit && net.total > x.limit) alerts.push(`<p class="notice danger">${T('{0} بیشتر از سقف اعتبارش بدهکار است.', money(net.total - x.limit))}</p>`);
        if (old >= 30) alerts.push(`<p class="notice">${T('قدیمی‌ترین طلب شما از او {0} روز است باز مانده.', fmt(old))}</p>`);
        if (x.group === 'watch') alerts.push(`<p class="notice">${T('این مشتری را «با احتیاط» علامت زده‌اید.')}</p>`);
        return `<div class="stack">${alerts.length ? `<div class="stack no-print">${alerts.join('')}</div>` : ''}<section class="hero"><div><div class="label">${T('کل حساب به تومان')} · ${status(net.total)}</div><div class="big">${num(whole(Math.abs(net.total)))} <small>${T('تومان')}</small></div>${net.missing.length ? `<div class="label">${T('بدون {0}؛ نرخ امروزش را بنویسید.', net.missing.map(cur).join(lang === 'tr' ? ', ' : '، '))}</div>` : ''}</div>
          ${x.limit ? `<div class="no-print"><div class="label">${T('سقف اعتبار')}: ${money(x.limit)} · ${percent(Math.max(0, net.total) / x.limit)}</div><div class="meter ${net.total > x.limit ? 'over' : ''}"><i data-width="${Math.min(100, Math.max(0, net.total) / x.limit * 100)}"></i></div></div>` : ''}</section>
          <section class="card"><header><h2>${T('مانده‌ها')}</h2></header>${open.length ? `<ul class="list">${open.map(id => { const y = x.cur[id].balance; return `<li class="row flat"><span class="sign">${signOf(id)}</span><span class="main"><b>${money(Math.abs(y), id)}</b><span class="${tone(y)}">${status(y)}</span></span>${btn('new', T('تسویه'), { cls: 'no-print', attrs: `data-kind="receipt" data-name="${esc(x.name)}" data-cur="${id}" data-dir="${y > 0 ? 'in' : 'out'}" data-amount="${Math.abs(y)}"` })}</li>`; }).join('')}</ul>` : `<p class="muted">${T('حساب تسویه است.')}</p>`}</section>
          <section class="tiles no-print">${tile(T('سود من از فروش به او'), `<span class="${tone(p.profit)}">${num(whole(p.profit))}</span>`, all > 0 && p.profit > 0 ? T('{0} از کل سود', percent(p.profit / all)) : T('تومان'))}${tile(T('سود از خرید از او'), `<span class="${tone(p.supplied)}">${num(whole(p.supplied))}</span>`, T('وقتی به دیگران فروختم'))}${tile(T('کل گردش'), num(whole(p.turnover)), T('تومان'))}${tile(T('معامله'), num(p.trades), T('{0} در این ماه', fmt(month)))}${tile(T('معمولاً چند روزه تسویه می‌کند'), p.days === null ? '—' : T('{0} روز', fmt(Math.round(p.days * 10) / 10)), p.days === null ? T('هنوز معلوم نیست') : T('میانگین وزنی'))}${tile(T('آخرین فعالیت'), x.last ? dayName(x.last) : '—', x.last ? greg(x.last) : '')}</section>
          <section class="card"><header><h2>${T('آخرین تراکنش‌ها')}</h2><a class="no-print" href="${fileLink(x.key, 'tx')}">${T('همه')}</a></header>${p.events.length ? byDay(p.events.filter(e => !e.item.hidden).slice(-6).reverse(), e => fileRow(e, x.key)) : `<p class="muted">${T('هنوز تراکنشی نیست.')}</p>`}</section></div>`;
      }
    },
    tx: {
      name: () => T('تراکنش‌ها'),
      html(x, p) {
        const list = fileList(p), away = p.events.filter(e => e.item.hidden).length, old = filters.side === 'hidden';
        const up = {}, down = {};
        list.forEach(e => Object.keys(e.delta).forEach(id => { const o = e.delta[id] > 0 ? up : down; o[id] = (o[id] || 0) + e.delta[id]; }));
        return filterBar([['', T('همه')], ['buy', T('خرید')], ['sell', T('فروش')], ['swap', T('تبدیل')], ['in', T('دریافت')], ['out', T('پرداخت')], ['hidden', T('پنهان‌شده‌ها')]], true).replace('</div>', `<select data-filter="time" aria-label="${T('زمان')}">${options(PERIODS(), filters.time)}</select></div>`) +
          `<div id="results"><section class="card txsum"><dl><div><dt>${T('تعداد')}</dt><dd>${num(list.length)}</dd></div><div><dt>${T('به بدهی او اضافه شد')}</dt><dd>${sumsOf(up, 1) || '—'}</dd></div><div><dt>${T('از بدهی او کم شد')}</dt><dd>${sumsOf(down, -1) || '—'}</dd></div></dl>${btn('file-csv', T('اکسل'), { attrs: `data-key="${esc(x.key)}"` })}</section>${list.length ? `<div class="actions wrap txtools">${btn('hide-all', old ? T('برگرداندن همه این‌ها به لیست') : T('پنهان کردن همه این‌ها'), { attrs: `data-key="${esc(x.key)}"` })}</div>` : ''}${away && !old ? `<p class="small muted">${T('{0} تراکنش پنهان است و در مانده حساب می‌شود. برای دیدنش از فیلتر نوع، «پنهان‌شده‌ها» را انتخاب کنید.', fmt(away))}</p><br>` : ''}<div class="card">${list.length ? byDay(list, e => fileRow(e, x.key).replace(/<\/li>$/, `<div class="actions rowtools">${btn('edit', T('ویرایش'), { icon: 'edit', attrs: `data-kind="${e.kind}" data-n="${e.item.n}"` })}${old ? btn('unhide', T('برگردان به لیست'), { attrs: `data-kind="${e.kind}" data-n="${e.item.n}"` }) : ''}${btn('remove', T('حذف'), { cls: 'danger', attrs: `data-kind="${e.kind}" data-n="${e.item.n}"` })}</div></li>`)) : `<div class="empty"><p>${T('تراکنشی پیدا نشد.')}</p></div>`}</div></div>`;
      }
    },
    money: {
      name: () => T('حساب‌ها'),
      html(x, p) {
        const used = L.ALL_IDS.filter(id => { const y = x.cur[id]; return y.old || y.bought || y.sold || y.received || y.paid; }), aged = L.ALL_IDS.filter(id => p.aging[id] && p.aging[id].balance), n = `data-name="${esc(x.name)}"`;
        const [a, b, c] = L.AGES.map(fmt), AGE = [T('تا {0} روز', a), T('{0} تا {1} روز', a, b), T('{0} تا {1} روز', b, c), T('بیشتر از {0} روز', c), T('قبل از دفتر')];
        return `<div class="stack">${used.length ? `<section class="card"><header><h2>${T('خلاصه حساب')}</h2><a class="btn" href="#/debts/${encodeURIComponent(x.key)}">${T('چرا؟ ریز حساب')}</a></header><div class="scroll"><table class="fold"><thead><tr><th>${T('ارز')}</th><th>${T('مانده قبلی')}</th><th>${T('ازش خریدم')}</th><th>${T('بهش فروختم')}</th><th>${T('دریافت کردم')}</th><th>${T('پرداخت کردم')}</th><th>${T('مانده')}</th></tr></thead><tbody>${used.map(id => { const y = x.cur[id]; return `<tr><td>${label(id)}</td><td>${signed(y.old)}</td><td>${num(y.bought)}</td><td>${num(y.sold)}</td><td>${num(y.received)}</td><td>${num(y.paid)}</td><td><b>${signed(y.balance)}</b></td></tr>`; }).join('')}</tbody></table></div><p class="small muted">${T('مانده سبز یعنی او به شما بدهکار است و قرمز یعنی شما به او.')}</p></section>` : `<div class="card empty"><p>${T('هنوز تراکنشی نیست.')}</p></div>`}
          ${aged.length ? `<section class="card"><header><h2>${T('عمر مانده‌ها')}</h2></header><div class="scroll"><table class="fold"><thead><tr><th>${T('ارز')}</th>${AGE.map(t => `<th>${t}</th>`).join('')}</tr></thead><tbody>${aged.map(id => `<tr><td>${label(id)}</td>${p.aging[id].parts.map(v => `<td>${v ? signed(v) : '<span class="muted">—</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="small muted">${T('هر پرداخت، اول قدیمی‌ترین بدهی را می‌بندد.')}</p></section>` : ''}
          <section class="card"><header><h2>${T('طلب و بدهی قبلی')}</h2>${btn('old', T('افزودن'), { icon: 'plus', attrs: n })}</header>${L.ALL_IDS.some(id => x.cur[id].old) ? `<ul class="list">${L.ALL_IDS.filter(id => x.cur[id].old).map(id => { const y = x.cur[id].old; return `<li><button type="button" class="row" data-act="old" ${n} data-cur="${id}"><span class="sign">${signOf(id)}</span><span class="main"><b>${money(Math.abs(y), id)}</b><span>${status(y)}</span></span><span class="side"><span>${T('ویرایش')}</span></span></button></li>`; }).join('')}</ul>` : `<p class="muted small">${T('اگر از قبل حسابی با این مشتری مانده، اینجا بنویسید.')}</p>`}</section></div>`;
      }
    },
    stats: {
      name: () => T('سود و تحلیل'),
      html(x, p, d) {
        const ids = L.ALL_IDS.filter(id => p.trade[id]), rank = d.people.slice().sort((a, b) => b.profit - a.profit).findIndex(y => y.key === x.key) + 1, rate = (a, b) => (b ? num(neat(a / b)) : '—');
        return `<div class="stack no-print"><section class="tiles">${tile(T('سود من از فروش به او'), `<span class="${tone(p.profit)}">${num(whole(p.profit))}</span>`, T('تومان'))}${tile(T('سود از خرید از او'), `<span class="${tone(p.supplied)}">${num(whole(p.supplied))}</span>`, T('وقتی به دیگران فروختم'))}${tile(T('رتبه در سود'), p.profit ? T('{0} از {1}', fmt(rank), fmt(d.people.length)) : '—', T('بین همه مشتری‌ها'))}${tile(T('سود از هر ۱۰۰ تومان گردش'), p.turnover ? num(p.profit / p.turnover * 100) : '—', T('تومان'))}</section>
          ${yearChart(x, d.c)}
          <section class="card"><header><h2>${T('ارز به ارز')}</h2></header>${ids.length ? `<div class="scroll"><table class="fold"><thead><tr><th>${T('ارز')}</th><th>${T('ازش خریدم')}</th><th>${T('میانگین نرخ')}</th><th>${T('بهش فروختم')}</th><th>${T('میانگین نرخ')}</th><th>${T('سود')}</th></tr></thead><tbody>${ids.map(id => { const t = p.trade[id]; return `<tr><td>${label(id)}</td><td>${num(t.bought)}</td><td>${rate(t.paid, t.bought)}</td><td>${num(t.sold)}</td><td>${rate(t.got, t.sold)}</td><td>${signed(whole(t.profit))}</td></tr>`; }).join('')}</tbody></table></div>` : `<p class="muted">${T('هنوز معامله‌ای نیست.')}</p>`}<p class="small muted">${T('سود هر فروش از خرید خودش حساب شده. «سود از خرید از او» همان سود فروش به دیگران است و دوباره به سود کل اضافه نمی‌شود.')}</p></section></div>`;
      }
    },
    file: {
      name: () => T('پرونده'),
      html(x) {
        const k = `data-key="${esc(x.key)}"`, line = (t, v) => (v ? `<div><dt>${t}</dt><dd>${v}</dd></div>` : ''), tel = v => v && `<a class="num" href="tel:${L.toLatinDigits(v).replace(/[^\d+]/g, '')}">${digits(esc(v))}</a>`, banks = x.banks.split('\n').map(s => s.trim()).filter(Boolean);
        return `<div class="stack no-print"><section class="card"><header><h2>${T('مشخصات')}</h2>${btn('person', T('ویرایش'), { icon: 'edit', attrs: k })}</header><dl class="facts">${line(T('گروه'), GROUP()[x.group])}${line(T('تلفن'), tel(x.phone))}${line(T('تلفن دوم'), tel(x.phone2))}${line(T('شهر'), esc(x.city))}${line(T('نشانی'), esc(x.address))}${line(T('سقف اعتبار'), x.limit ? money(x.limit) : '')}${line(T('مشتری از'), x.first ? both(x.first) : '')}</dl>${x.note ? `<p class="pre note">${esc(x.note)}</p>` : ''}</section>
          <section class="card"><header><h2>${T('حساب‌های بانکی')}</h2></header>${banks.length ? `<ul class="list">${banks.map(b => `<li class="row flat2 kind"><span class="main"><b class="pre">${esc(b)}</b></span>${btn('copy', T('کپی'), { attrs: `data-text="${esc(b)}"` })}</li>`).join('')}</ul>` : `<p class="muted small">${T('شماره کارت، شبا یا آدرس کیف پول را در «ویرایش» بنویسید تا موقع حواله آماده باشد.')}</p>`}</section>
          <section class="card"><header><h2>${T('مدارک')}</h2>${x.docs.length < 12 ? btn('doc-add', T('افزودن عکس'), { icon: 'photo', attrs: k }) : ''}</header>${x.docs.length ? `<div class="docs">${x.docs.map((id, i) => `<button type="button" class="thumb" data-act="doc-open" ${k} data-doc="${id}" aria-label="${T('مدرک {0}', fmt(i + 1))}"><img alt=""></button>`).join('')}</div>` : `<p class="muted small">${T('عکس قرارداد، کارت ویزیت یا هر مدرک دیگر. فقط شما می‌بینید.')}</p>`}<input type="file" id="doc-file" accept="image/*" hidden></section>
          <section class="card"><header><h2>${T('حذف مشتری')}</h2></header>${btn('person-delete', T('حذف مشتری'), { cls: 'danger', attrs: k })}</section></div>`;
      }
    }
  };

  /* ---------- the day and month reports ---------- */

  const nameOr = s => s || T('بدون نام');
  // Where a sold amount came from, as plain text.
  const sellerOf = x => (x.seller ? x.seller : x.lot === L.OPENING ? T('موجودی اول') : x.paid && x.lot ? (state.trades.some(t => t.n === x.lot && t.side === 'buy') ? T('بدون نام') : T('تبدیل یا صندوق')) : T('هنوز خریده نشده'));
  // One line a sale and purchase: bought from whom at what, sold to whom at what, and the profit.
  const matchRow = x => row('trade', x.sale, 'sell', T('فروش'), money(x.qty, x.cur), `${x.round ? T('در مقابل {0} از', money(x.round.buy.amount, x.round.buy.cur)) : T('از')} ${esc(sellerOf(x))} · ${T('خرید')} ${x.paid ? num(x.paid) : '—'}</span><span>${T('به')} ${esc(nameOr(x.buyer))} · ${T('فروش')} ${num(x.sold)}${x.bought && x.bought !== x.date ? `</span><span>${T('خرید در {0}', dayName(x.bought))}` : ''}`, x.profit === null ? T('نرخ اولیه؟') : signed(whole(x.profit)), `<span>${T('سود')}</span>`);
  function dayData(from, to) {
    const c = L.compute(state), within = x => x.date >= from && x.date <= to, rows = c.rows.filter(within);
    return { c, sales: L.matched(c, from, to), buys: rows.filter(t => t.side === 'buy'), swaps: rows.filter(t => t.side === 'swap' || t.side === 'deal'), rounds: rows.filter(t => t.side === 'buy' && t.back).map(t => rounds().get(t.n)).filter(Boolean), spent: c.moves.filter(m => m.dir === 'expense' && !m.personal && within(m)), days: L.daily(c, from, to) };
  }
  const leftOf = t => Math.max(0, Math.round((t.amount - t.out.reduce((a, o) => a + o.qty, 0)) * 1000) / 1000);
  const addUp = (days, f) => days.reduce((a, d) => a + d[f], 0);

  // The tables of a report as a PDF. It holds profits, so it is for the user and not for customers.
  const MATCH = () => ({ title: T('خرید و فروش با سود'), head: [T('خریدم از'), T('نرخ خرید'), T('فروختم به'), T('نرخ فروش'), T('مقدار'), T('سود (تومان)')], widths: [23, 13, 23, 13, 19, 17] });
  const matchCells = x => [[x.round ? `${nameOr(x.seller)} (${cur(x.round.buy.cur)})` : sellerOf(x)].concat(x.bought && x.bought !== x.date ? date(x.bought) : []), [x.paid ? fmt(neat(x.paid)) : '—'], [nameOr(x.buyer)], [fmt(x.sold)], [plainMoney(x.qty, x.cur)], [x.profit === null ? T('نرخ اولیه؟') : fmt(whole(x.profit))]];
  const buySection = buys => ({ title: T('خریدها'), head: [T('خریدم از'), T('مقدار'), T('نرخ'), T('مبلغ (تومان)'), T('هنوز نفروخته‌ام')], widths: [26, 20, 14, 22, 20], rows: buys.map(t => [[nameOr(t.customer)], [plainMoney(t.amount, t.cur)], [fmt(t.rate)], [fmt(whole(t.total))], [leftOf(t) ? plainMoney(leftOf(t), t.cur) : '—']]) });
  const swapText = t => (t.fx && t.side === 'deal' ? T('{0}: خرید با ریت {1}، فروش با ریت {2}', plainMoney(t.amount, t.cur), exact(t.fx.buy), exact(t.fx.sell)) : t.side === 'deal' ? T('{0} در برابر {1} با مشتری و {2} با همکار', plainMoney(t.amount, t.cur), plainMoney(t.amount2, t.cur2), plainMoney(t.amount3, t.cur2)) : T('{0} دادم، {1} گرفتم', plainMoney(t.amount, t.cur), plainMoney(t.amount2, t.cur2)));
  const swapSection = swaps => ({ title: T('تبدیل‌ها'), head: [T('شرح'), T('طرف حساب'), T('سود ارزی'), T('سود (تومان)')], widths: [42, 26, 17, 17], rows: swaps.map(t => [[swapText(t)], [[t.customer, t.partner].filter(Boolean).join(' · ') || T('بدون نام')], [t.gain ? plainMoney(t.gain, t.cur2) : '—'], [t.profit ? fmt(whole(t.profit)) : '—']]) });
  // The sum of rounds in each currency and in toman, of those whose market rate is known.
  function roundSum(list) {
    const by = {}, known = list.filter(g => g.par);
    const kept = g => (g.keep === undefined ? 1 : g.keep);
    known.forEach(g => { by[g.quote] = Math.round(((by[g.quote] || 0) + g.gain * kept(g)) * 1000) / 1000; });
    return { by, toman: known.reduce((a, g) => a + g.toman * kept(g), 0), open: list.length - known.length };
  }
  const roundCard = list => { const s = roundSum(list); return `<section class="card"><header><h2>${T('خرید و فروش در مقابل')}</h2></header><ul class="list">${list.map(g => row('trade', g.buy, 'swap', T('برگشت'), `${money(g.sale.amount, g.sale.cur)} ← ${money(g.buy.amount, g.buy.cur)}`, `${esc(nameOr(g.sale.customer))} · ${esc(nameOr(g.buy.customer))}</span><span>${cur(g.base)}: ${rate3(g.eff)}${g.par ? ` · ${T('ریت بازار')} ${rate3(g.par)}` : ''}`, g.par ? `${signed(tidy(g.gain, g.quote))} ${unit(g.quote)}` : '—', g.par ? `<span>≈ ${money(g.toman)}</span>` : `<span>${T('ریت بازار؟')}</span>`)).join('')}</ul><p><b>${T('جمع')}:</b> ${L.ALL_IDS.filter(id => s.by[id]).map(id => `${signed(s.by[id])} ${unit(id)}`).join(' · ') || '—'} ${s.toman ? `≈ ${money(s.toman)}` : ''}</p><p class="small muted">${T('سود هر کدام فقط از همین خرید و فروش حساب شده، نه از خریدهای قبلی، و داخل سود خالص بالا هست.')}</p></section>`; };
  const roundSection = list => { const s = roundSum(list); return { title: T('خرید و فروش در مقابل'), head: [T('فروختم'), T('در مقابلش خریدم'), T('تمام شد'), T('ریت بازار'), T('سود'), T('به تومان')], widths: [22, 22, 13, 13, 17, 18], rows: list.map(g => [[plainMoney(g.sale.amount, g.sale.cur), nameOr(g.sale.customer)], [plainMoney(g.buy.amount, g.buy.cur), nameOr(g.buy.customer)], [fmt(Math.round(g.eff * 1000) / 1000)], [g.par ? fmt(g.par) : '—'], [g.par ? plainMoney(Math.round(g.gain * 100) / 100, g.quote) : '—'], [g.par ? fmt(whole(g.toman)) : '—']]).concat([{ band: `${T('جمع')}: ${L.ALL_IDS.filter(id => s.by[id]).map(id => plainMoney(s.by[id], id)).join(' · ') || '—'} ≈ ${plainMoney(s.toman, 'IRT')}` }]) }; };
  const spentSection = spent => ({ title: T('خرج کار'), head: [T('بابت'), T('مبلغ'), T('به تومان')], widths: [50, 25, 25], rows: spent.map(m => [[m.note || T('بدون توضیح')], [plainMoney(m.amount, m.cur)], [fmt(whole(m.cost))]]) });
  const reportFoot = days => [`${T('سود معاملات')}: ${plainMoney(addUp(days, 'profit'), 'IRT')}`, `${T('خرج کار')}: ${plainMoney(addUp(days, 'expense'), 'IRT')}`, `${T('سود خالص')}: ${plainMoney(addUp(days, 'net'), 'IRT')}`];
  const PRIVATE = () => T('فقط برای خودتان: سود و نام مشتری‌ها در این گزارش هست.');
  function dayPdf(iso) {
    const d = dayData(iso, iso), some = (list, make) => (list.length ? [make(list)] : []);
    return savePdf({ title: `${T('گزارش روز')} ${date(iso)}`, lines: [greg(iso), PRIVATE()].filter(Boolean), foot: reportFoot(d.days), sections: some(d.sales, l => Object.assign(MATCH(), { rows: l.map(matchCells) })).concat(some(d.buys, buySection), some(d.rounds, roundSection), some(d.swaps, swapSection), some(d.spent, spentSection)) }, `report-${iso}.pdf`);
  }
  function sheetPdf() {
    const d = data(), b = L.sheet(state, d.c, d.people), now = L.today(), part = (l, title) => (l.length ? [{ title, head: [T('ارز'), T('مقدار'), T('نرخ'), T('به تومان')], widths: [28, 26, 20, 26], rows: l.map(x => [[label(x.id)], [fmt(x.id === 'IRT' ? whole(x.qty) : x.qty)], [x.id === 'IRT' ? '' : x.rate ? fmt(neat(x.rate)) : '—'], [fmt(whole(x.value))]]) }] : []);
    return savePdf({ title: `${T('ترازنامه')} ${date(now)}`, lines: [greg(now), T('فقط برای خودتان.')].filter(Boolean), sections: SIDES().flatMap(([k, t]) => part(b[k], t)).concat({ title: T('سرمایه از کجا آمده'), head: [T('شرح'), T('به تومان')], widths: [60, 40], rows: roots(b, d.c).map(([t, v]) => [[t], [fmt(whole(v))]]) }), foot: [`${T('کل سرمایه')}: ${plainMoney(b.total, 'IRT')}`] }, `balance-${now}.pdf`);
  }
  function closeBooks(form) {
    const day = readDate(new FormData(form)), say = s => { form.querySelector('.error').textContent = s; };
    if (!day) { say(T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.')); return; }
    if (day >= L.today()) { say(T('فقط روزهای گذشته را می‌شود بست.')); return; }
    if (commit(Object.assign(copy(), { closed: day }))) { render(true); toast(T('حساب‌ها بسته شد')); }
  }
  function monthPdf() {
    const { y, m } = month, from = cal().from(y, m, 1), to = cal().from(y, m, cal().length(y, m)), d = dayData(from, to), cell = v => [fmt(whole(v))];
    const grouped = list => { const out = []; let day = ''; list.forEach(x => { if (x.date !== day) { day = x.date; const of = d.days.find(q => q.date === day); out.push({ band: `${date(day)}${greg(day) ? ' · ' + greg(day) : ''} — ${T('سود')} ${plainMoney(of ? of.profit : 0, 'IRT')}` }); } out.push(matchCells(x)); }); return out; };
    const sections = [{ title: T('روز به روز'), head: [T('روز'), T('معامله'), T('خرید'), T('فروش'), T('سود'), T('هزینه'), T('خالص')], widths: [22, 9, 19, 19, 15, 13, 15], rows: d.days.map(q => [[date(q.date)], cell(q.count), cell(q.buy), cell(q.sell), cell(q.profit), cell(q.expense), cell(q.net)]) }];
    if (d.sales.length) sections.push(Object.assign(MATCH(), { rows: grouped(d.sales) }));
    if (d.rounds.length) sections.push(roundSection(d.rounds));
    if (d.swaps.length) sections.push(swapSection(d.swaps));
    return savePdf({ title: `${T('گزارش ماه')} ${cal().months[m - 1]} ${plain.format(y)}`, lines: [`${both(from)} – ${both(to)}`, PRIVATE()], foot: reportFoot(d.days), sections }, `report-${from.slice(0, 7)}.pdf`);
  }

  /* ---------- the accountant's page ---------- */

  // Findings the user has looked at and called right stay quiet, on this device.
  const fine = () => { try { return new Set(JSON.parse(pref(FINE)) || []); } catch (e) { return new Set(); } };
  const findings = (c, people) => { const ok = fine(); return L.audit(state, c, people, L.today()).filter(x => !ok.has(x.key)); };
  // One finding in words: what is odd, what it is about, and where to put it right.
  function finding(x) {
    const i = x.item, p = x.person, what = i ? [i.side ? T({ buy: 'خرید', sell: 'فروش', swap: 'تبدیل', deal: 'تبدیل' }[i.side]) : x.list === 'receipt' ? (i.dir === 'in' ? T('دریافت') : T('پرداخت')) : T(MOVES[i.dir]), money(i.amount, i.cur), i.rate ? `${T('نرخ')} ${num(i.rate)}` : '', esc(i.customer || ''), dayName(i.date)].filter(Boolean).join(' · ') : '';
    const edit = i && btn('edit', T('دیدن'), { attrs: `data-kind="${x.list}" data-n="${i.n}"` }), go = (href, text) => `<a class="btn" href="${href}">${text}</a>`;
    const say = {
      negative: () => [T('صندوق {0} منفی است: {1}', cur(x.cur), money(x.amount, x.cur)), T('بیشتر از آنچه دارید پرداخت شده. احتمالاً یک دریافت، یک خرید یا موجودی اول ثبت نشده است.'), go('#/box/' + x.cur, T('صندوق'))],
      cost: () => [T('سود این مورد حساب نشده'), `${what}<br>${T('نرخ خرید معلوم نیست. خریدش را ثبت کنید یا موجودی اول را بنویسید.')}`, edit],
      short: () => [T('فروش بدون خرید'), `${what}<br>${T('بیشتر از موجودی فروخته شده و سودش تخمینی است. وقتی خریدش را ثبت کنید، خودش درست می‌شود.')}`, edit],
      rate: () => [T('نرخ عجیب'), `${what}<br>${T('نرخ‌های نزدیکش حدود {0} است.', num(neat(x.usual)))}`, edit],
      own: () => [T('موجودی حساب شخصی منفی است'), `${esc(x.name)} · ${money(x.amount, x.cur)}<br>${T('موجودی واقعی را بنویسید تا درست شود.')}`, go('#/own', T('حساب شخصی'))],
      stale: () => [T('نرخ امروز {0} قدیمی است', cur(x.cur)), T('نوشته‌اید {0}، آخرین معامله {1} بوده. کل سرمایه با نرخ قدیمی حساب می‌شود.', num(x.rate), num(neat(x.usual))), btn('rates', T('نرخ امروز'))],
      twice: () => [T('شاید دو بار ثبت شده'), what + (i.hidden || x.first.hidden ? `<br><span class="bad">${T('یکی از این دو فقط پنهان شده، نه حذف؛ پس هنوز شمرده می‌شود.')}</span>` : ''), edit + btn('remove', T('حذف'), { cls: 'danger', attrs: `data-kind="${x.list}" data-n="${(x.first.hidden ? x.first : i).n}"` })],
      future: () => [T('تاریخ در آینده است'), what, edit],
      slip: () => [T('شاید رقم‌ها جابه‌جا نوشته شده'), `${what}<br>${T('اگر {0} بود، حساب «{1}» تسویه می‌شد.', money(x.amount, x.cur), esc(x.name))}`, edit],
      excess: () => [T('بیشتر از معامله پرداخت شده'), `${esc(x.name)} · ${money(x.amount, x.cur)}<br>${what}`, edit],
      overdue: () => [T('روز تحویلش گذشته'), `${what}<br>${T('قرار بود {0} انجام شود.', dayName(i.due))}`, edit],
      waiting: () => [esc(p.name), `${money(Math.abs(x.amount), x.cur)} ${status(x.amount)} · ${T('از {0}', dayName(x.since))}<br>${T('اگر تحویل شده، فیشش را ثبت کنید.')}`, go(fileLink(p.key), T('پرونده'))],
      limit: () => [T('{0} از سقف اعتبار رد شده', esc(p.name)), money(x.amount), go(fileLink(p.key), T('پرونده'))],
      names: () => [T('شاید یک نفر با دو نام'), `«${esc(p.name)}» · «${esc(x.other.name)}»<br>${T('اگر یکی هستند، نام یکی را مثل دیگری بنویسید تا حسابشان یکی شود.')}`, btn('person', T('ویرایش'), { attrs: `data-key="${esc(x.other.key)}"` })],
      count: () => [T('صندوق را بشمارید'), x.since ? T('آخرین شمارش {0} بود.', dayName(x.since)) : T('هنوز هیچ‌وقت شمرده نشده. هفته‌ای یک بار پول واقعی را با دفتر مقایسه کنید.'), go('#/count', T('شمارش صندوق'))]
    }[x.kind]();
    return `<li class="finding l${x.level}"><div><b>${say[0]}</b><span class="small muted">${say[1]}</span></div><div class="actions wrap">${say[2] || ''}${btn('audit-fine', T('درست است'), { attrs: `data-key="${esc(x.key)}"` })}</div></li>`;
  }
  // Customers with an open balance, those with the largest sum first. owes, owed: currencies each way.
  function debtRows(d) {
    const open = (x, f) => L.ALL_IDS.filter(id => x.cur[id].balance * f >= (id === 'IRT' ? 0.5 : 0.0005));
    return d.people.map(x => ({ x, owes: open(x, 1), owed: open(x, -1), net: Math.abs(netOf(x, d.c).total) })).filter(r => r.owes.length || r.owed.length).sort((a, b) => b.net - a.net);
  }
  // What an entry did to a balance in one currency, in the user's own words.
  function because(l, key, id) {
    const x = l.item, m = plainMoney, tail = (x.note ? ' · ' + x.note : '') + (x.hidden ? ' · ' + T('از لیست برداشته شده، ولی شمرده می‌شود') : '');
    if (l.kind === 'receipt') return T(x.dir === 'in' ? '{0} از او گرفتم' : '{0} به او دادم', m(x.amount, x.cur)) + (x.ref ? ' · ' + T('رسید {0}', digits(x.ref)) : '') + tail;
    if (x.side === 'buy' || x.side === 'sell') return T(x.side === 'buy' ? '{0} از او خریدم با نرخ {1}' : '{0} به او فروختم با نرخ {1}', m(x.amount, x.cur), fmt(x.rate)) + ' · ' + (id === 'IRT' ? T(x.side === 'buy' ? 'پولش را باید بدهم' : 'پولش را باید بدهد') : T(x.side === 'buy' ? 'ارز را باید بدهد' : 'ارز را باید بدهم')) + tail;
    const mine = x.side === 'swap' || L.nameKey(x.customer) === key, a = m(x.amount, x.cur), b = m(mine ? x.amount2 : x.amount3, x.cur2), gives = x.side === 'deal' && (x.dir === 'in') === mine;
    return T('تبدیل: او {0} می‌دهد و {1} می‌گیرد', gives ? a : b, gives ? b : a) + (x.fx ? ` · ${T('ریت')} ${exact(x.side === 'swap' ? x.fx.buy || x.fx.sell : mine ? x.fx.buy : x.fx.sell)}` : '') + tail;
  }
  const whyOf = (c, key) => L.reasons(state, c.rows, key).map(w => Object.assign(w, { even: Math.abs(w.balance) < (w.id === 'IRT' ? 0.5 : 0.0005), rows: (w.old ? [{ date: '', text: T('مانده قبلی، از قبل از این دفتر'), change: w.old, after: w.old }] : []).concat(w.lines.map(l => ({ date: l.date, text: because(l, key, w.id), change: l.change, after: l.after }))) })).sort((a, b) => a.even - b.even);
  function debtsPdf() {
    const d = data(), rows = debtRows(d), now = L.today(), cell = (r, f) => (r[f].length ? r[f].map(id => plainMoney(Math.abs(r.x.cur[id].balance), id)) : ['—']), total = f => L.ALL_IDS.map(id => [id, rows.reduce((a, r) => a + (r[f].includes(id) ? Math.abs(r.x.cur[id].balance) : 0), 0)]).filter(t => t[1]).map(([id, v]) => plainMoney(v, id)).join(' · ') || '—';
    return savePdf({ title: `${T('جدول طلب و بدهی')} ${date(now)}`, lines: [greg(now), T('فقط برای خودتان.')].filter(Boolean), sections: [{ title: T('هر مشتری جدا'), head: [T('مشتری'), T('از او طلب دارم'), T('به او بدهی دارم')], widths: [34, 33, 33], rows: rows.map(r => [[r.x.name], cell(r, 'owes'), cell(r, 'owed')]) }], foot: [`${T('طلب من')}: ${total('owes')}`, `${T('بدهی من')}: ${total('owed')}`] }, `debts-${now}.pdf`);
  }
  function whyPdf(key) {
    const d = data(), x = d.people.find(p => p.key === key), now = L.today(), n = v => `${v > 0 ? '+' : ''}${fmt(whole(v))}`;
    return savePdf({ title: `${T('چرا؟')} ${x.name}`, lines: [both(now), T('فقط برای خودتان.')], sections: whyOf(d.c, key).map(w => ({ title: `${label(w.id)} · ${w.even ? T('تسویه شده') : `${w.balance > 0 ? T('از او طلب دارم') : T('به او بدهی دارم')}: ${plainMoney(Math.abs(w.balance), w.id)}`}`, head: [T('تاریخ'), T('چه شد'), T('اثر'), T('مانده')], widths: [18, 46, 18, 18], rows: w.rows.map(l => [[l.date ? date(l.date) : '—'], [l.text], [w.id === 'IRT' ? n(l.change) : `${l.change > 0 ? '+' : ''}${fmt(l.change)}`], [w.id === 'IRT' ? n(l.after) : `${l.after > 0 ? '+' : ''}${fmt(l.after)}`]]) })) }, `why-${now}.pdf`);
  }
  const SIDES = () => [['cash', T('در دست')], ['owed', T('طلب از مشتری‌ها')], ['owe', T('بدهی به مشتری‌ها')]];
  // How the capital came to be. The lines add up to it.
  const roots = (b, c) => [[T('سرمایه اول دفتر'), b.start], [T('واریز و برداشت'), b.added], [T('سود خالص'), b.net]].concat(Math.abs(b.stock) >= 1 ? [[T('تفاوت نرخ خریدهای قبلی'), b.stock]] : [], [[T('اثر نرخ امروز'), b.revalued]]).concat(Math.abs(b.off) >= 1 ? [[c.missing || c.unpriced.length ? T('فروش‌هایی که نرخ خرید ندارند') : T('اختلاف'), b.off]] : []);

  const pages = {
    home() {
      if (staff) return staffHome();
      const d = data(), { c, people } = d, now = L.today(), p = cal().parts(now);
      const account = S.status(), signedIn = account.on && account.phase !== 'signin';
      let html = `<div class="head home"><div><p class="hello">${hello()}</p><h1>${T('دفتر صرافی')}</h1><p class="small muted">${T('امروز')} · ${both(now)}</p>${signedIn ? `<p class="small sync" id="sync" role="status">${syncText()}</p>` : ''}</div><div class="tools">${state.trades.length ? `<a class="btn" href="#/day">${T('گزارش امروز')}</a>` : ''}<a class="btn icon phone-only" href="#/settings" aria-label="${T('تنظیمات')}">${icon(ICON.gear)}</a></div></div>`;
      if (broken) html += `<p class="notice">${T('داده‌های ذخیره‌شده روی این دستگاه خوانده نشد و دست‌نخورده مانده است. از بخش تنظیمات، فایل پشتیبان را برگردانید.')}</p><br>`;
      if (!state.trades.length && !state.receipts.length && !state.moves.length) {
        html += `<div class="card empty"><h2>${T('اولین معامله را ثبت کنید')}</h2><p>${T('سود، صندوق هر ارز و حساب مشتری‌ها خودکار حساب می‌شود. اگر از قبل ارز دارید، اول موجودی و نرخ خرید آن را در تنظیمات بنویسید.')}</p><div class="actions">${btn('new', T('ثبت معامله'), { cls: 'primary' })}${S.status().on ? '' : btn('sample', T('دیدن نمونه'))}</div></div><br>`;
      }
      const net = from => L.daily(c, from, now).reduce((a, x) => a + x.net, 0);
      const books = L.sheet(state, c, people), wrong = findings(c, people).filter(x => x.level < 3).length;
      const past = L.daily(c, L.addDays(now, -1), L.addDays(now, -1)).reduce((a, x) => a + x.net, 0), more = net(now) - past;
      const fig = (cls, i, title, v) => `<div class="${cls}">${icon(ICON[i])}<dt>${title}</dt><dd>${num(whole(v))}</dd></div>`;
      html += `<div class="stack"><section class="hero lead"><div>${spark(c, now)}<div class="label">${T('سود خالص امروز')}</div><div class="big ${net(now) < 0 ? 'bad' : ''}">${num(whole(net(now)))} <small>${T('تومان')}</small></div>${state.trades.length ? `<div class="versus"><span class="pill ${more < 0 ? 'less' : 'plus'}">${more < 0 ? '↓' : '↑'} ${num(whole(Math.abs(more)))}</span> ${T(more < 0 ? 'کمتر از دیروز' : 'بیشتر از دیروز')}</div>` : ''}</div>
        <dl>${fig('f-month', 'chart', T('سود خالص این ماه'), net(cal().from(p.y, p.m, 1)))}${fig('f-capital', 'vault', T('کل سرمایه'), L.capital(state, c))}${fig('f-owed', 'down', T('طلب من از مشتری‌ها'), books.owedSum)}${fig('f-owe', 'up', T('بدهی من به مشتری‌ها'), books.oweSum)}${gainLine(c, cal().from(p.y, p.m, 1), now)}</dl></section>`;
      const line = (text, tool) => `<div class="notice line"><span>${text}</span>${tool}</div>`, comma = lang === 'tr' ? ', ' : '، ', last = pref(BACKUP);
      // What needs a hand today stands right under the quick entries, and only when there is something.
      let alerts = '';
      if (c.missing) alerts += `<p class="notice">${T('{0} مورد بدون نرخ خرید است و سودش حساب نشده. نرخ خرید اولیه را در تنظیمات بنویسید.', fmt(c.missing))}</p>`;
      const priceless = L.CUR_IDS.filter(id => c.cash[id].old && !c.cash[id].avg && !state.rates[id]);
      if (priceless.length) alerts += line(T('نرخ امروز {0} را بنویسید تا طلب و بدهی قبلی آن در کل سرمایه حساب شود.', priceless.map(cur).join(comma)), btn('rates', T('نرخ امروز')));
      if (c.unpriced.length) alerts += line(T('نرخ امروز {0} را بنویسید تا سود و هزینه آن به تومان هم حساب شود.', c.unpriced.map(cur).join(comma)), btn('rates', T('نرخ امروز')));
      if (wrong) alerts += line(T('{0} مورد در حساب‌ها باید بررسی شود.', fmt(wrong)), `<a class="btn" href="#/audit">${T('کنترل حساب‌ها')}</a>`);
      if (!account.on && state.trades.length) alerts += line(T('برای داشتن همین داده‌ها روی گوشی و کامپیوتر، وارد حساب شوید.'), `<a class="btn" href="#/settings">${T('ورود')}</a>`);
      else if (account.phase === 'signin') alerts += line(T('همگام‌سازی متوقف است؛ دوباره وارد حساب شوید. داده‌های این دستگاه سر جایش است.'), `<a class="btn" href="#/settings">${T('ورود')}</a>`);
      if (!account.on && state.trades.length + state.receipts.length + state.moves.length >= 10 && !(L.isIso(last) && last >= L.addDays(now, -7))) alerts += line(T('یک هفته است پشتیبان نگرفته‌اید.'), btn('backup', T('گرفتن پشتیبان')));
      const due = people.filter(x => x.due && x.due <= now).sort((a, b) => (a.due < b.due ? -1 : 1));
      const old = withAges(c, people).filter(x => overdue(x) >= 30).sort((a, b) => overdue(b) - overdue(a));
      const cards = dueCard() + (due.length ? `<section class="card"><header><h2>${T('پیگیری‌های امروز')}</h2></header><ul class="list">${due.map(x => personRow(x)).join('')}</ul></section>` : '')
        + (old.length ? `<section class="card"><header><h2>${T('بیشتر از ۳۰ روز تسویه نشده')}</h2></header><ul class="list">${old.slice(0, 5).map(x => personRow(x)).join('')}</ul></section>` : '');
      const recent = newest(c.rows.filter(t => !t.hidden)).slice(0, 5);
      html += quickEntries() + (alerts ? `<div class="alerts">${alerts}</div>` : '') + marketCard() + (cards ? `<div class="cards">${cards}</div>` : '');
      html += `<div class="stack two charts">${chart(c, now)}${balanceCard(books)}</div>${boxList(d)}`;
      html += `<div class="stack two"><section class="card"><header><h2>${T('آخرین معاملات')}</h2><a href="#/trades">${T('همه')}</a></header>${recent.length ? `<ul class="list">${recent.map(t => tradeRow(t)).join('')}</ul>` : `<p class="muted">${T('هنوز معامله‌ای نیست.')}</p>`}</section><div class="stack">
        <section class="card spend"><a href="#/expenses"><span class="muted small">${T('هزینه امروز')}</span><b>${sums(L.expenses(c, now, now).sum)}</b></a>${spend()}</section>${cityTable()}</div></div></div>`;
      return html;
    },

    trades() {
      const rows = newest(L.compute(state).rows).filter(t => seen(t) && (!filters.side || filters.side === 'hidden' || t.side === filters.side || (filters.side === 'due' && waits(t)) || (filters.side === 'swap' && t.side === 'deal')) && (!filters.cur || t.cur === filters.cur || t.cur2 === filters.cur) && matches(t));
      return head(T('معاملات'), quickButton('') + btn('new', T('تبدیل ارز'), { attrs: 'data-kind="swap"' }) + (staff ? '' : btn('new', T('ریت'), { attrs: 'data-kind="swap" data-side="parity"' }) + btn('round', T('دلار و لیر در مقابل'))) + btn('new', T('معامله تازه'), { cls: 'primary', icon: 'plus' })) + filterBar([['', T('همه')], ['buy', T('خرید')], ['sell', T('فروش')], ['swap', T('تبدیل')], ['due', T('فردایی')], ['hidden', T('پنهان‌شده‌ها')]], false) + results(rows, tradeRow, T('معامله‌ای پیدا نشد.'));
    },

    receipts() {
      const rows = newest(state.receipts).filter(r => seen(r) && (!filters.side || filters.side === 'hidden' || r.dir === filters.side) && (!filters.cur || r.cur === filters.cur) && matches(r));
      return head(T('فیش‌ها'), btn('new', T('فیش تازه'), { cls: 'primary', icon: 'plus', attrs: 'data-kind="receipt"' })) + filterBar([['', T('دریافت و پرداخت')], ['in', T('دریافت')], ['out', T('پرداخت')], ['hidden', T('پنهان‌شده‌ها')]], true) + results(rows, receiptRow, T('فیشی پیدا نشد.'));
    },

    boxes() {
      const d = data();
      return head(T('صندوق‌ها'), btn('rates', T('نرخ امروز')) + `<a class="btn" href="#/audit">${T('کنترل حساب‌ها')}</a><a class="btn" href="#/count">${T('شمارش صندوق')}</a>` + btn('new', T('واریز، برداشت، هزینه'), { cls: 'primary', icon: 'plus', attrs: 'data-kind="move"' })) +
        `<div class="stack"><section class="hero"><div><div class="label">${T('کل سرمایه')}</div><div class="big">${num(whole(L.capital(state, d.c)))} <small>${T('تومان')}</small></div></div>
        <dl><div><dt>${T('سود معاملات')}</dt><dd>${num(whole(d.c.profit))}</dd></div><div><dt>${T('خرج کار')}</dt><dd>${num(whole(d.c.expense))}</dd></div><div><dt>${T('سود خالص کل')}</dt><dd>${num(whole(d.c.net))}</dd></div></dl></section>
        ${boxList(d, true)}${cityTable()}
        <p class="muted small">${T('عدد بزرگ، پولی است که الان واقعاً در صندوق دارید. «با طلب و بدهی» یعنی اگر همه مشتری‌ها حسابشان را تسویه کنند چقدر می‌ماند.')}</p></div>`;
    },

    // Each customer with what they owe and what is owed to them, side by side; and, for one, why.
    debts(key) {
      const d = data();
      if (key) {
        const x = d.people.find(p => p.key === key);
        if (!x) return pages.customer(key);
        const list = whyOf(d.c, key), k = `data-key="${esc(key)}"`;
        return head(`${T('چرا؟')} · ${esc(x.name)}`, btn('why-pdf', T('PDF برای خودم'), { cls: 'primary', icon: 'share', attrs: k }) + `<a class="btn" href="#/debts">${T('جدول طلب و بدهی')}</a><a class="btn" href="${fileLink(key, '')}">${T('پرونده')}</a>`) + '<div class="stack">' +
          (list.map(w => `<section class="card why"><header><h2>${label(w.id)}</h2><span class="${tone(w.balance)}">${w.even ? T('تسویه شده') : `${w.balance > 0 ? T('از او طلب دارم') : T('به او بدهی دارم')}: <b>${money(Math.abs(w.balance), w.id)}</b>`}</span></header>
            ${w.earlier ? `<p class="small muted">${T('{0} مورد قبلی همدیگر را صفر کرده‌اند و در این مانده اثری ندارند.', fmt(w.earlier))}</p>` : ''}
            <ul class="list">${w.rows.map(l => `<li class="row flat2 kind"><span class="main"><b>${esc(l.text)}</b><span>${l.date ? both(l.date) : ''}</span></span><span class="side"><b class="num ${tone(l.change)}">${l.change > 0 ? '+' : ''}${fmt(w.id === 'IRT' ? whole(l.change) : l.change)}</b><span>${T('مانده')} ${signed(w.id === 'IRT' ? whole(l.after) : l.after)}</span></span></li>`).join('')}</ul></section>`).join('') || `<div class="card empty"><p>${T('با این مشتری حسابی باز نیست.')}</p></div>`) +
          (list.length ? `<p class="small muted">${T('سبز یعنی طلب من بیشتر شد یا بدهی من کمتر؛ قرمز برعکس.')}</p>` : '') + '</div>';
      }
      const q = L.nameKey(filters.q), rows = debtRows(d).filter(r => r.x.key.includes(q) && (!filters.side || r[filters.side].length)), side = (r, f) => r[f].map(id => `<div class="${f === 'owes' ? 'good' : 'bad'}">${money(Math.abs(r.x.cur[id].balance), id)}</div>`).join('') || '<span class="muted">—</span>', total = f => L.ALL_IDS.map(id => [id, rows.reduce((a, r) => a + (r[f].includes(id) ? Math.abs(r.x.cur[id].balance) : 0), 0)]).filter(t => t[1]).map(([id, v]) => `<div>${money(v, id)}</div>`).join('') || '—';
      return head(T('جدول طلب و بدهی'), btn('debts-pdf', T('PDF برای خودم'), { cls: 'primary', icon: 'share' }) + `<a class="btn" href="#/customers">${T('مشتری‌ها')}</a>`) +
        `<div class="filters"><input type="search" data-filter="q" value="${esc(filters.q)}" placeholder="${T('نام مشتری')}" aria-label="${T('جستجو')}"><select data-filter="side" aria-label="${T('نوع')}">${options([['', T('همه')], ['owes', T('از او طلب دارم')], ['owed', T('به او بدهی دارم')]], filters.side)}</select></div>
        <div id="results">${rows.length ? `<section class="card debttable"><table><thead><tr><th>${T('مشتری')}</th><th>${T('از او طلب دارم')}</th><th>${T('به او بدهی دارم')}</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${esc(r.x.name)}</b><br><a class="daylink small" href="#/debts/${encodeURIComponent(r.x.key)}">${T('چرا؟ ریز حساب')}</a></td><td>${side(r, 'owes')}</td><td>${side(r, 'owed')}</td></tr>`).join('')}</tbody><tfoot><tr><td>${T('جمع')}</td><td>${total('owes')}</td><td>${total('owed')}</td></tr></tfoot></table></section>` : `<div class="card empty"><p>${T('طلب یا بدهی بازی پیدا نشد.')}</p></div>`}</div>`;
    },

    // The user's own money, apart from the business.
    own() {
      if (!month) { const p = cal().parts(L.today()); month = { y: p.y, m: p.m }; }
      const { y, m } = month, all = L.ownAccounts(state), e = L.ownFlow(state, cal().from(y, m, 1), cal().from(y, m, cal().length(y, m))), names = all.length ? all : [{ key: '', name: bankNames()[0], cur: {}, count: 0 }], bal = a => { const ids = L.ALL_IDS.filter(id => a.cur[id]); return (ids.length ? ids : ['IRT']).map(id => `<div class="${(a.cur[id] || 0) < 0 ? 'bad' : ''}">${money(a.cur[id] || 0, id)}</div>`).join(''); };
      return head(T('حساب شخصی'), btn('month', T('ماه قبل'), { attrs: 'data-by="-1"' }) + btn('month', T('ماه بعد'), { attrs: 'data-by="1"' })) + `<div class="stack">
        ${names.map(a => { const n = `data-bank="${esc(a.name)}"`; return `<section class="card ownbank"><header><h2>${esc(a.name)}</h2>${btn('own-set', a.count ? T('درست کردن موجودی') : T('نوشتن موجودی الان'), { cls: a.count ? '' : 'primary', attrs: n })}</header><div class="big">${bal(a)}</div>
          <div class="actions wrap">${btn('new', T('خرج کردم'), { cls: 'primary', icon: 'plus', attrs: `data-kind="expense" ${n}` })}${btn('new', T('پول آمد'), { icon: 'plus', attrs: `data-kind="own" data-dir="own-in" ${n}` })}</div></section>`; }).join('')}
        <section class="hero"><div><div class="label">${T('خرج شخصی')} ${monthName(y, m)}</div><div class="big wrap">${sums(e.out)}</div></div><dl><div><dt>${T('پولی که آمد')}</dt><dd>${sums(e.in)}</dd></div><div><dt>${T('خرج امروز')}</dt><dd>${sums(L.ownFlow(state, L.today(), L.today()).out)}</dd></div></dl></section>
        ${e.kinds.length ? `<section class="card"><header><h2>${T('کجا خرج شد')}</h2></header><ul class="list">${e.kinds.map(k => `<li class="row flat2 kind"><span class="main"><b>${esc(k.name) || T('بدون توضیح')}</b><span>${T('{0} بار', fmt(k.count))}</span></span><span class="side"><b>${sums(k.sum)}</b></span></li>`).join('')}</ul></section>` : ''}
        ${e.list.length ? `<section class="card">${byDay(newest(e.list), moveRow)}</section>` : `<div class="card empty"><p>${T('در این ماه چیزی در حساب شخصی ثبت نشده.')}</p></div>`}
        <p class="small muted">${T('حساب شخصی از صرافی جداست: در صندوق‌ها، سرمایه و سود حساب نمی‌شود.')}</p></div>`;
    },

    expenses() {
      if (!month) { const p = cal().parts(L.today()); month = { y: p.y, m: p.m }; }
      const { y, m } = month, now = L.today(), c = L.compute(state), e = L.expenses(c, cal().from(y, m, 1), cal().from(y, m, cal().length(y, m)));
      return head(T('هزینه‌ها'), btn('month', T('ماه قبل'), { attrs: 'data-by="-1"' }) + btn('month', T('ماه بعد'), { attrs: 'data-by="1"' }) + `<a class="btn" href="#/own">${T('حساب شخصی')}</a>` + spend()) +
        `<div class="stack"><section class="hero"><div><div class="label">${T('هزینه')} ${monthName(y, m)}</div><div class="big wrap">${sums(e.sum)}</div></div>
        <dl><div><dt>${T('هزینه امروز')}</dt><dd>${sums(L.expenses(c, now, now).sum)}</dd></div><div><dt>${T('خرج کار')}</dt><dd>${sums(e.work)}</dd></div><div><dt>${T('خرج شخصی')}</dt><dd>${sums(e.personal)}</dd></div><div><dt>${T('جمع ماه به تومان')}</dt><dd>${num(e.cost)}</dd></div></dl></section>` +
        (c.unpriced.length ? `<div class="notice line"><span>${T('نرخ امروز {0} را بنویسید تا سود و هزینه آن به تومان هم حساب شود.', c.unpriced.map(cur).join(lang === 'tr' ? ', ' : '، '))}</span>${btn('rates', T('نرخ امروز'))}</div>` : '') +
        (e.list.length ? `<section class="card"><header><h2>${T('کجا خرج شد')}</h2></header><ul class="list">${e.kinds.map(k => `<li class="row flat2 kind"><span class="main"><b>${esc(k.name) || T('بدون توضیح')}</b><span>${k.personal ? T('شخصی') : T('کار')} · ${T('{0} بار', fmt(k.count))}</span></span><span class="side"><b>${sums(k.sum)}</b></span></li>`).join('')}</ul></section>
        <section class="card">${byDay(newest(e.list), moveRow, d => sums(e.days[d]))}</section>` : `<div class="card empty"><p>${T('در این ماه هزینه‌ای نیست.')}</p></div>`) + '</div>';
    },

    box(id) {
      if (!Object.prototype.hasOwnProperty.call(CUR, id)) return pages.boxes();
      const d = data(), b = d.c.cash[id], log = d.c.log[id].slice().reverse();
      const what = e => (e.item.side === 'deal' ? ['swap', T('تبدیل'), money(e.item.amount, e.item.cur) + [e.item.customer, e.item.partner].filter(Boolean).map(x => ' · ' + esc(x)).join('')] : e.item.side === 'swap' ? ['swap', T('تبدیل'), way(money(e.item.amount, e.item.cur), money(e.item.amount2, e.item.cur2)) + (e.item.customer ? ' · ' + esc(e.item.customer) : '')] : e.kind === 'move' ? [e.item.dir, T(MOVES[e.item.dir]), esc(e.item.note || T(MOVES[e.item.dir]))] : [e.item.side, e.item.side === 'buy' ? T('خرید') : T('فروش'), `${money(e.item.amount, e.item.cur)}${e.item.customer ? ' · ' + esc(e.item.customer) : ''}`]);
      const make = e => { const [tag, label, title] = what(e); return row(e.kind, e, tag, label, title, `${T('مانده')} ${num(e.after)}`, signed(e.delta), ''); };
      return head(T('صندوق {0}', cur(id)), btn('new', T('واریز، برداشت، هزینه'), { cls: 'primary', icon: 'plus', attrs: `data-kind="move" data-cur="${id}"` })) +
        `<div class="stack"><section class="hero"><div><div class="label">${T('در دست')}</div><div class="big">${num(d.hand[id])} <small>${unit(id)}</small></div></div>
        <dl><div><dt>${T('با طلب و بدهی')}</dt><dd>${num(b.qty)}</dd></div>${b.old ? `<div><dt>${T('از طلب و بدهی قبلی')}</dt><dd>${num(b.old)}</dd></div>` : ''}${id === 'IRT' ? '' : `<div><dt>${T('آخرین خرید')}</dt><dd>${b.last ? num(neat(b.last)) : '—'}</dd></div><div><dt>${T('نرخ امروز')}</dt><dd>${state.rates[id] ? num(state.rates[id]) : '—'}</dd></div><div><dt>${T('سود این ارز')}</dt><dd>${num(whole(b.profit))}</dd></div>`}</dl></section>${cityTable(id)}
        ${id !== 'IRT' && d.c.lots[id].length ? `<section class="card"><header><h2>${T('خریدهای فروخته‌نشده')}</h2></header><ul class="list">${d.c.lots[id].slice().reverse().map(l => `<li class="row flat2 kind"><span class="main"><b>${lotName(l.n)}</b><span>${T('نرخ')} ${num(neat(l.say || l.rate))}${l.date ? ' · ' + dayBoth(l.date) : ''}</span></span><span class="side"><b>${money(l.qty, id)}</b>${btn('new', T('فروش'), { attrs: `data-side="sell" data-cur="${id}" data-lot="${l.n}"` })}</span></li>`).join('')}</ul></section>` : ''}
        <section class="card"><header><h2>${T('گردش صندوق')}</h2></header>${log.length ? byDay(log, make) : `<p class="muted">${T('هنوز گردشی نیست.')}</p>`}</section></div>`;
    },

    customers() {
      const q = L.nameKey(L.toLatinDigits(filters.q)), now = L.today();
      const test = { '': () => true, over: c => c.limit > 0 && c.net > c.limit, owes: c => L.ALL_IDS.some(id => c.cur[id].balance > 0), owed: c => L.ALL_IDS.some(id => c.cur[id].balance < 0), late: c => L.ALL_IDS.some(id => c.cur[id].balance > 0), due: c => c.due };
      const all = data(), ranked = { owes: (a, b) => b.net - a.net, owed: (a, b) => a.net - b.net, profit: (a, b) => b.profit - a.profit, last: (a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0), name: (a, b) => a.name.localeCompare(b.name, lang) }[filters.sort];
      all.people.forEach(c => { c.net = netOf(c, all.c).total; });
      const list = withAges(all.c, all.people).filter(c => test[filters.side](c) && (!filters.group || c.group === filters.group) && (c.key.includes(q) || L.nameKey(c.city).includes(q) || (q && L.toLatinDigits(c.phone).includes(q)) || L.nameKey(c.note).includes(q)))
        .sort((a, b) => (filters.side === 'late' ? (openSince(a) < openSince(b) ? -1 : openSince(a) > openSince(b) ? 1 : 0) : 0) || (b.due && b.due <= now) - (a.due && a.due <= now) || Math.abs(b.cur.IRT.balance) - Math.abs(a.cur.IRT.balance) || L.ALL_IDS.some(id => b.cur[id].balance) - L.ALL_IDS.some(id => a.cur[id].balance) || (a.last < b.last ? 1 : -1));
      if (ranked) list.sort(ranked);
      return head(T('مشتری‌ها'), `<a class="btn" href="#/debts">${T('جدول طلب و بدهی')}</a>` + btn('old', T('طلب و بدهی قبلی')) + btn('people', T('افزودن گروهی')) + btn('person', T('مشتری تازه'), { cls: 'primary', icon: 'plus' })) +
        `<div class="filters"><input type="search" data-filter="q" value="${esc(filters.q)}" placeholder="${T('نام، تلفن یا یادداشت')}" aria-label="${T('جستجو')}"><select data-filter="side" aria-label="${T('نوع')}">${options([['', T('همه')], ['owes', T('بدهکار به من')], ['owed', T('طلبکار از من')], ['late', T('قدیمی‌ترین طلب‌ها')], ['over', T('بیشتر از سقف اعتبار')], ['due', T('پیگیری دارد')]], filters.side)}</select><select data-filter="group" aria-label="${T('گروه')}">${options([['', T('همه گروه‌ها')]].concat(Object.entries(GROUP()).filter(g => g[0])), filters.group)}</select><select data-filter="sort" aria-label="${T('ترتیب')}">${options([['', T('ترتیب عادی')], ['owes', T('بیشترین طلب من')], ['owed', T('بیشترین بدهی من')], ['profit', T('سودآورترین')], ['last', T('تازه‌ترین فعالیت')], ['name', T('الفبا')]], filters.sort)}</select></div>
        <div id="results">${list.length ? `${debts(list)}<div class="card"><ul class="list">${list.map(x => personRow(x, true)).join('')}</ul></div>` : `<div class="card empty"><p>${T('مشتری‌ای پیدا نشد. با ثبت معامله یا فیش، نام مشتری خودش اینجا می‌آید.')}</p></div>`}</div>`;
    },

    customer(key, part) {
      const d = data(), x = d.people.find(p => p.key === key);
      if (!x) return head(T('مشتری')) + `<div class="card empty"><p>${T('این مشتری پیدا نشد.')}</p><a class="btn" href="#/customers">${T('مشتری‌ها')}</a></div>`;
      const p = L.profile(state, d.c, key, L.today()), tab = Object.prototype.hasOwnProperty.call(FILE, part || '') ? part || '' : '';
      return fileHead(x, tab) + FILE[tab].html(x, p, d);
    },

    // One day: what was bought from whom, sold to whom, at which rates, and what it made.
    day(arg) {
      const now = L.today(), iso = L.isIso(arg) ? arg : now, d = dayData(iso, iso), link = (by, title) => `<a class="btn" href="#/day/${L.addDays(iso, by)}">${title}</a>`, card = (title, body) => `<section class="card"><header><h2>${title}</h2></header><ul class="list">${body}</ul></section>`;
      const empty = !d.sales.length && !d.buys.length && !d.swaps.length && !d.spent.length;
      return head(T('گزارش روز'), (empty ? '' : btn('day-pdf', T('ذخیره PDF'), { cls: 'primary', icon: 'share', attrs: `data-day="${iso}"` })) + link(-1, T('روز قبل')) + (iso < now ? link(1, T('روز بعد')) : '') + `<a class="btn" href="#/reports">${T('گزارش ماه')}</a>`) +
        `<div class="stack"><section class="hero"><div><div class="label">${T('سود خالص')} · ${dayBoth(iso)}</div><div class="big">${num(whole(addUp(d.days, 'net')))} <small>${T('تومان')}</small></div></div>
        <dl><div><dt>${T('سود معاملات')}</dt><dd>${num(whole(addUp(d.days, 'profit')))}</dd></div><div><dt>${T('خرج کار')}</dt><dd>${num(whole(addUp(d.days, 'expense')))}</dd></div><div><dt>${T('جمع خرید')}</dt><dd>${num(whole(addUp(d.days, 'buy')))}</dd></div><div><dt>${T('جمع فروش')}</dt><dd>${num(whole(addUp(d.days, 'sell')))}</dd></div>${gainLine(d.c, iso, iso).replace(T('سود ارزی این ماه'), T('سود ارزی'))}</dl></section>
        <form class="card no-print" data-day>${dateFields(iso, T('رفتن به روز'))}</form>` +
        (empty ? `<div class="card empty"><p>${T('در این روز معامله‌ای نیست.')}</p></div>` : '') +
        (d.sales.length ? card(T('خرید و فروش با سود'), d.sales.map(matchRow).join('')) : '') + (d.buys.length ? card(T('خریدهای این روز'), d.buys.map(t => tradeRow(t)).join('')) : '') + (d.rounds.length ? roundCard(d.rounds) : '') + (d.swaps.length ? card(T('تبدیل‌ها'), d.swaps.map(t => tradeRow(t)).join('')) : '') + (d.spent.length ? card(T('خرج کار'), d.spent.map(moveRow).join('')) : '') + '</div>';
    },

    reports() {
      if (!month) { const p = cal().parts(L.today()); month = { y: p.y, m: p.m }; }
      const { y, m } = month, c = L.compute(state), first = cal().from(y, m, 1), end = cal().from(y, m, cal().length(y, m)), days = L.daily(c, first, end), sales = L.matched(c, first, end).reverse();
      const F = ['count', 'buy', 'sell', 'profit', 'expense', 'net'], s = {};
      F.forEach(f => { s[f] = days.reduce((a, d) => a + d[f], 0); });
      const cells = d => F.map(f => `<td>${f === 'net' || f === 'profit' ? signed(whole(d[f])) : num(whole(d[f]))}</td>`).join('');
      return head(T('گزارش ماه'), btn('month', T('ماه قبل'), { attrs: 'data-by="-1"' }) + btn('month', T('ماه بعد'), { attrs: 'data-by="1"' }) + (days.length ? btn('month-pdf', T('ذخیره PDF'), { cls: 'primary', icon: 'share' }) : '') + `<a class="btn" href="#/day">${T('گزارش روز')}</a>`) +
        `<div class="stack"><section class="hero"><div><div class="label">${T('سود خالص')} ${monthName(y, m)}</div><div class="big">${num(whole(s.net))} <small>${T('تومان')}</small></div></div>
        <dl><div><dt>${T('سود معاملات')}</dt><dd>${num(whole(s.profit))}</dd></div><div><dt>${T('خرج کار')}</dt><dd>${num(whole(s.expense))}</dd></div><div><dt>${T('تعداد معامله')}</dt><dd>${num(s.count)}</dd></div>${gainLine(c, cal().from(y, m, 1), cal().from(y, m, cal().length(y, m)))}</dl></section>` +
        (days.length > 1 ? barCard(T('سود خالص هر روز'), days.map(d => ({ v: d.net, text: `${date(d.date)}: ${fmt(whole(d.net))}` })), date(days[0].date), date(days[days.length - 1].date)) : '') +
        (days.length ? `<section class="card"><div class="scroll"><table class="fold"><thead><tr><th>${T('روز')}</th><th>${T('معامله')}</th><th>${T('خرید')}</th><th>${T('فروش')}</th><th>${T('سود')}</th><th>${T('هزینه')}</th><th>${T('خالص')}</th></tr></thead><tbody>${days.map(d => `<tr><td><a class="daylink" href="#/day/${d.date}">${date(d.date)}</a>${lang === 'tr' ? '' : `<br><span class="small muted">${greg(d.date)}</span>`}</td>${cells(d)}</tr>`).join('')}</tbody><tfoot><tr><td>${T('جمع ماه')}</td>${cells(s)}</tr></tfoot></table></div><p class="small muted no-print">${T('روی هر روز بزنید تا ریز معاملاتش را ببینید و PDF بگیرید.')}</p></section>${sales.length ? `<section class="card"><header><h2>${T('خرید و فروش با سود')}</h2></header>${byDay(sales, matchRow, iso => signed(whole((days.find(d => d.date === iso) || { profit: 0 }).profit)))}</section>` : ''}${(l => (l.length ? roundCard(l) : ''))(dayData(first, end).rounds.slice().reverse())}`
          : `<div class="card empty"><p>${T('در این ماه معامله‌ای نیست.')}</p></div>`) + '</div>';
    },

    // A customer's statement. It is written for the customer: no profit, no partner, no private note.
    statement(key) {
      const d = data(), x = d.people.find(p => p.key === key);
      if (!x) return pages.customer(key);
      const k = `data-key="${esc(key)}"`, s = account(d.c, key), cells = o => L.ALL_IDS.filter(id => o[id]);
      const range = (name, title) => `<form data-range="${name}">${dateFields(s[name], title)}</form>`;
      return head(`${T('صورت‌حساب')} · ${esc(x.name)}`, btn('pdf', T('ارسال PDF'), { cls: 'primary', icon: 'share', attrs: k }) + btn('share', T('متن کوتاه'), { attrs: k }) + btn('print', T('چاپ'), { icon: 'print' })) +
        `<div class="stack"><section class="card no-print"><div class="ranges">${range('from', T('از تاریخ'))}${range('to', T('تا تاریخ'))}</div></section>
        <div class="paper" data-key="${esc(key)}"></div>
        <section class="card"><p class="muted small">${both(s.from)} – ${both(s.to)}</p><div class="scroll"><table class="statement fold"><thead><tr>${HEAD().map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>
        <tr><td></td><td>${T('مانده قبلی')}</td><td></td><td></td><td>${owing(s.open).map(esc).join('<br>')}</td></tr>
        ${s.lines.map(l => `<tr><td>${date(l.date)}${lang === 'tr' ? '' : `<br><span class="small muted">${greg(l.date)}</span>`}</td><td>${esc(describe(l, key))}</td><td>${cells(l.delta).filter(id => l.delta[id] > 0).map(id => plainMoney(l.delta[id], id)).join('<br>')}</td><td>${cells(l.delta).filter(id => l.delta[id] < 0).map(id => plainMoney(-l.delta[id], id)).join('<br>')}</td><td>${owing(l.after).map(esc).join('<br>')}</td></tr>`).join('')}</tbody></table></div>
        <p><b>${T('مانده نهایی')}:</b> ${owing(s.close).map(esc).join(' · ')}</p></section></div>`;
    },

    audit() {
      const d = data(), b = L.sheet(state, d.c, d.people), all = findings(d.c, d.people), even = Math.abs(b.off) < 1, groups = [[1, T('باید درست شود')], [2, T('احتمالاً اشتباه است')], [3, T('خوب است بدانید')]], quiet = fine().size;
      const table = (key, title) => (b[key].length ? `<h3>${title}</h3><div class="scroll"><table><tbody>${b[key].map(l => `<tr><td>${label(l.id)}</td><td>${num(l.id === 'IRT' ? whole(l.qty) : l.qty, l.qty < 0 ? 'bad' : '')}${l.id === 'IRT' ? '' : `<br><span class="small muted">${l.rate ? '× ' + num(neat(l.rate)) : T('نرخ ندارد')}</span>`}</td><td>${num(whole(l.value))}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2">${T('جمع به تومان')}</td><td>${num(whole(b[key + 'Sum']))}</td></tr></tfoot></table></div>` : '');
      return head(T('کنترل حساب‌ها'), btn('sheet-pdf', T('ترازنامه PDF'), { cls: 'primary', icon: 'share' }) + `<a class="btn" href="#/count">${T('شمارش صندوق')}</a>`) + `<div class="stack">
        <section class="hero"><div><div class="label">${T('کل سرمایه')} · ${both(L.today())}</div><div class="big">${num(whole(b.total))} <small>${T('تومان')}</small></div><div class="label">${even ? '✓ ' + T('دفتر تراز است') : d.c.missing || d.c.unpriced.length ? T('بعضی فروش‌ها هنوز نرخ خرید ندارند') : T('دفتر {0} اختلاف دارد', money(b.off))}</div></div>
          <dl><div><dt>${T('در دست')}</dt><dd>${num(whole(b.cashSum))}</dd></div><div><dt>${T('طلب از مشتری‌ها')}</dt><dd>${num(whole(b.owedSum))}</dd></div><div><dt>${T('بدهی به مشتری‌ها')}</dt><dd>${num(whole(-b.oweSum))}</dd></div></dl></section>
        ${groups.map(([level, title]) => { const l = all.filter(x => x.level === level); return l.length ? `<section class="card"><header><h2>${title}</h2><span class="muted">${fmt(l.length)}</span></header><ul class="list">${l.slice(0, 30).map(finding).join('')}</ul></section>` : ''; }).join('') || `<section class="card empty"><h2>✓ ${T('چیزی برای درست کردن پیدا نشد')}</h2></section>`}
        ${quiet ? `<p class="small muted">${T('{0} مورد را «درست است» زده‌اید.', fmt(quiet))} ${btn('audit-again', T('دوباره نشان بده'))}</p>` : ''}
        <section class="card books"><header><h2>${T('ترازنامه')}</h2></header>${SIDES().map(([k, t]) => table(k, t)).join('')}<h3>${T('سرمایه از کجا آمده')}</h3><div class="scroll"><table><tbody>${roots(b, d.c).map(([t, v]) => `<tr><td>${t}</td><td>${signed(whole(v))}</td></tr>`).join('')}</tbody><tfoot><tr><td>${T('کل سرمایه')}</td><td>${num(whole(b.total))}</td></tr></tfoot></table></div><p class="small muted">${T('در دست + طلب − بدهی = سرمایه. از راه سود و واریز هم باید به همان عدد برسد؛ این یعنی چیزی در حساب گم نشده.')}</p></section>
        <section class="card"><header><h2>${T('بستن حساب‌ها')}</h2></header>${state.closed ? `<p>${T('تا {0} بسته است؛ معامله، فیش و هزینه آن روزها عوض و حذف نمی‌شود.', both(state.closed))}</p><br>${btn('books-open', T('باز کردن'), { cls: 'danger' })}` : `<p class="muted">${T('وقتی حساب روزهای گذشته را چک کردید، ببندیدش تا اشتباهی عوض یا حذف نشود. هر وقت خواستید بازش می‌کنید.')}</p><br><form id="close-books" class="stack" novalidate>${dateFields(L.addDays(L.today(), -1), T('بستن تا پایان روز'))}<p class="error" role="alert"></p><div><button class="btn">${T('بستن حساب‌ها')}</button></div></form>`}</section></div>`;
    },

    count() {
      const city = countCity, cities = L.byCity(state), hand = countHand();
      const list = newest(state.counts), diff = c => L.ALL_IDS.filter(id => c.items[id] && L.near(c.items[id]) !== 0);
      return head(T('شمارش صندوق')) + `<div class="stack"><form id="count" class="card stack" novalidate><p class="muted">${T('پول واقعی را بشمارید و بنویسید. هر خانه‌ای که خالی بماند، شمرده نشده حساب می‌شود.')}</p>
        ${cities.some(c => c.key) ? `<label class="field"><span>${T('شهر')}</span><select name="city">${options([['*', T('همه شهرها')]].concat(cities.map(c => ['=' + c.key, esc(c.name) || T('بدون شهر')])).map(([v, n]) => [esc(v), n]), esc(city))}</select></label>` : ''}
        ${L.ALL_IDS.map(id => `<div class="countrow"><label class="field"><span>${label(id)} · ${T('در دست')} ${num(hand[id] || 0)}</span><input class="n" inputmode="decimal" name="${id}" autocomplete="off"></label><output data-id="${id}"></output></div>`).join('')}
        ${field(T('توضیح'), 'note', '', 'maxlength="200"')}
        ${check('fix', T('اختلاف را در صندوق هم اصلاح کن'), false)}<p class="error" role="alert"></p><div><button class="btn primary">${T('ثبت شمارش')}</button></div></form>
        ${list.length ? `<section class="card"><header><h2>${T('شمارش‌های قبلی')}</h2></header>${byDay(list, c => `<li class="row flat2 kind"><span class="main"><b>${diff(c).length ? diff(c).map(id => { const x = L.near(c.items[id]); return `${x < 0 ? T('کسری') : T('اضافه')} ${money(Math.abs(x), id)}`; }).join(' · ') : T('درست بود')}</b><span>${[c.city ? esc(c.place) || T('بدون شهر') : '', T('{0} صندوق شمرده شد', fmt(Object.keys(c.items).length)), esc(c.note)].filter(Boolean).join(' · ')}</span></span>${btn('delete', T('حذف'), { cls: 'danger', attrs: `data-kind="count" data-n="${c.n}"` })}</li>`)}</section>` : ''}</div>`;
    },

    trash() {
      const batches = new Map();
      newest(state.trash).forEach(t => { if (!batches.has(t.batch)) batches.set(t.batch, []); batches.get(t.batch).push(t); });
      const rows = [...batches].map(([batch, items]) => ({ n: batch, date: items[0].date, items }));
      const title = b => { const t = b.items[0], x = t.item; if (t.name) return [T('مشتری'), esc(t.name)]; if (t.kind === 'counts') return [T('شمارش صندوق'), '']; return [t.kind === 'receipts' ? T('فیش') : t.kind === 'moves' ? T(MOVES[x.dir]) : x.side === 'swap' || x.side === 'deal' ? T('تبدیل') : x.side === 'buy' ? T('خرید') : T('فروش'), money(x.amount, x.cur) + (x.customer ? ' · ' + esc(x.customer) : x.note ? ' · ' + esc(x.note) : '')]; };
      return head(T('سطل زباله'), rows.length ? btn('trash-empty', T('خالی کردن'), { cls: 'danger' }) : '') + `<div class="stack"><p class="muted">${T('هر چیزی که حذف کنید ۳۰ روز اینجا می‌ماند و می‌شود برش گرداند.')}</p>` +
        (rows.length ? `<div class="card">${byDay(rows, b => { const [a, t] = title(b); return `<li class="row flat2 kind"><span class="main"><b>${a}${t ? ' · ' + t : ''}</b><span>${b.items.length > 1 ? T('{0} مورد', fmt(b.items.length)) : dayName(b.items[0].item.date || b.date)}</span></span>${btn('trash-back', T('برگردان'), { attrs: `data-n="${b.n}"` })}</li>`; })}</div>` : `<div class="card empty"><p>${T('سطل زباله خالی است.')}</p></div>`) + '</div>';
    },

    more() {
      // Each line wears the icon of the same page in the side rail.
      const link = (to, title, text) => { const i = $(`.nav a[data-tab=${to}] svg`); return `<li><a class="row flat" href="#/${to}"><span class="sign">${i ? i.outerHTML : ''}</span><span class="main"><b>${title}</b><span>${text}</span></span></a></li>`; };
      const group = (title, links) => `<section class="card"><header><h2>${title}</h2></header><ul class="list">${links.join('')}</ul></section>`;
      const receipts = link('receipts', T('فیش‌ها'), T('دریافت و پرداخت مشتری‌ها')), trash = link('trash', T('سطل زباله'), T('برگرداندن چیزهای حذف‌شده'));
      if (staff) return head(T('بیشتر')) + `<div class="card"><ul class="list">${receipts}${trash}${link('settings', T('تنظیمات'), T('زبان، ظاهر، قفل، حساب'))}</ul></div>`;
      return head(T('بیشتر')) + `<div class="stack menu">${group(T('حسابداری و صندوق'), [link('boxes', T('صندوق‌ها'), T('موجودی هر ارز، گردش و هزینه‌ها')), link('expenses', T('هزینه‌ها'), T('خرج هر روز و جمع هر ماه')), link('own', T('حساب شخصی'), T('پول خودتان: موجودی، خرج روزانه، پولی که می‌آید')), link('count', T('شمارش صندوق'), T('پول واقعی با دفتر یکی است؟')), receipts])}
        ${group(T('گزارش و کنترل'), [link('day', T('گزارش روز'), T('از چه کسی خریدم، به چه کسی فروختم، چقدر سود')), link('reports', T('گزارش ماه'), T('سود و هزینه هر روز')), link('debts', T('جدول طلب و بدهی'), T('هر مشتری جدا، با دلیل هر مانده')), link('audit', T('کنترل حساب‌ها'), T('ترازنامه، پیدا کردن اشتباه، بستن حساب')), trash])}
        ${group(T('مدیریت'), [link('settings', T('تنظیمات و پشتیبان'), T('زبان، ظاهر، موجودی اول، پشتیبان'))])}</div>`;
    },

    settings() {
      const last = pref(BACKUP), theme = pref(THEME) || 'dark', o = state.opening, val = exact;
      const radio = (name, list, v) => `<div class="seg">${list.map(([k, n]) => `<label><input type="radio" name="${name}" value="${k}" ${v === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>`;
      return head(staff ? T('تنظیمات') : T('تنظیمات و پشتیبان')) + `<div class="stack sets">
        <section class="card"><header><h2>${T('زبان و ظاهر')}</h2></header><div class="stack">${radio('lang', [['fa', 'فارسی'], ['tr', 'Türkçe']], lang)}${radio('theme', [['auto', T('خودکار')], ['light', T('روشن')], ['dark', T('تیره')]], theme)}
          ${installEvent ? `<div>${btn('install', T('نصب روی این دستگاه'))}</div>` : `<p class="muted small">${T('برای نصب: در کروم از منوی مرورگر «نصب برنامه»، و در آیفون از دکمه اشتراک‌گذاری سافاری «Add to Home Screen» را بزنید.')}</p>`}
          <div class="actions wrap verline">${btn('update', T('بررسی نسخه تازه'))}<span class="small muted" id="version"></span></div></div></section>
        <section class="card"><header><h2>${T('قفل برنامه')}</h2></header><p class="muted">${lockData() ? T('روشن است.') : T('با یک رمز کوتاه، کسی که گوشی شما را بردارد حساب‌ها را نمی‌بیند.')}</p><div class="actions tools wrap">${btn('lock-set', lockData() ? T('عوض کردن رمز قفل') : T('گذاشتن قفل'))}${lockData() ? btn('lock-off', T('برداشتن قفل'), { cls: 'danger' }) : ''}</div></section>
        ${accountCard()}${staff ? '</div>' : `${staffCard()}
        <section class="card" id="backup-card"><header><h2>${T('پشتیبان')}</h2></header><div class="stack">
          <p>${S.status().on ? T('داده‌ها هم روی این دستگاه است و هم در حساب شما. فایل پشتیبان یک نسخه اضافه برای احتیاط است.') : T('داده‌ها فقط در این مرورگر است و جایی فرستاده نمی‌شود. اگر حافظه مرورگر پاک شود یا دستگاه گم شود، فقط با فایل پشتیبان برمی‌گردد.')}</p>
          <p class="muted small">${T('آخرین پشتیبان')}: ${L.isIso(last) ? both(last) : T('هنوز گرفته نشده')}</p>
          <div class="actions tools wrap">${btn('backup', T('گرفتن پشتیبان'), { cls: 'primary' })}${btn('restore', T('برگرداندن پشتیبان'))}</div>
          <div class="actions tools wrap">${btn('csv', T('اکسل معاملات'), { attrs: 'data-list="trades"' })}${btn('csv', T('اکسل فیش‌ها'), { attrs: 'data-list="receipts"' })}${btn('csv', T('اکسل صندوق'), { attrs: 'data-list="moves"' })}</div>
          <input type="file" id="file" accept=".json,application/json" hidden></div></section>
        <section class="card"><header><h2>${T('تلفن و نشانی روی صورت‌حساب و فیش')}</h2></header><form id="contact" class="stack" novalidate><p class="muted">${T('پایین صورت‌حساب و فیش مشتری نوشته می‌شود. خانه خالی نمی‌آید.')}</p>${['phone', 'whatsapp', 'address'].map(n => field({ phone: T('تلفن'), whatsapp: T('واتساپ'), address: T('نشانی') }[n], n, (state.contact || {})[n], `dir="ltr" maxlength="${n === 'address' ? 100 : 40}"`)).join('')}<div><button class="btn primary">${T('ذخیره')}</button></div></form></section>
        <section class="card"><header><h2>${T('موجودی اول')}</h2></header><form id="opening" class="stack" novalidate>
          <p class="muted">${T('موجودی و نرخ خرید قبل از اولین معامله.')}</p>
          <label class="field"><span>${T('موجودی {0}', T('تومان'))}</span><input class="n" inputmode="decimal" name="IRT" value="${val(o.IRT)}"></label>
          ${L.CUR_IDS.map(id => `<div class="pair"><label class="field"><span>${T('موجودی {0}', label(id))}</span><input class="n" inputmode="decimal" name="${id}-qty" value="${val(o[id].qty)}"></label><label class="field"><span>${T('نرخ خرید {0}', label(id))}</span><input class="n" inputmode="decimal" name="${id}-rate" value="${val(o[id].rate)}"></label></div>`).join('')}
          <p class="error" role="alert"></p><div><button class="btn primary">${T('ذخیره موجودی')}</button></div></form></section>
        <section class="card"><header><h2>${T('پاک کردن')}</h2></header>${btn('wipe', T('پاک کردن همه داده‌ها'), { cls: 'danger' })}</section></div>`}`;
    }
  };

  /* ---------- account ---------- */

  function syncText() {
    const s = S.status(), wait = s.pending ? ' ' + T('{0} مورد در نوبت ارسال است.', fmt(s.pending)) : '';
    if (s.phase === 'signin') return T('همگام‌سازی متوقف است؛ دوباره وارد حساب شوید. داده‌های این دستگاه سر جایش است.') + wait;
    if (s.phase === 'offline') return T('الان به سرور وصل نیست. برنامه کار می‌کند و بعداً خودش همگام می‌شود.') + wait;
    if (s.phase === 'error') return T('همگام‌سازی انجام نشد؛ خودش دوباره امتحان می‌کند.') + wait;
    return s.pending || s.phase === 'idle' ? T('در حال همگام‌سازی…') : T('همه چیز همگام است.');
  }
  function accountCard() {
    const s = S.status(), top = `<section class="card" id="account"><header><h2>${T('حساب و همگام‌سازی')}</h2></header>`;
    const out = btn('signout', T('خروج از حساب'));
    if (s.on && s.phase !== 'signin') return top + `<div class="stack"><p><b class="num">${esc(s.email)}</b></p><p class="muted" id="sync" role="status">${syncText()}</p>
      ${staff ? `<p>${T('همکار: {0}. فقط چیزهایی را می‌بینید که خودتان ثبت کرده‌اید.', esc(s.name))}</p>` : ''}<p class="muted small">${T('با کد بازیابی، اگر رمز را فراموش کنید باز هم به حساب می‌رسید. یک بار بسازید و جای امنی نگه دارید.')}</p>
      <div class="actions tools wrap">${btn('recovery', T('ساخت کد بازیابی'))}${btn('password', T('تغییر رمز'))}${out}</div>${!staff && blank() ? `<div>${btn('join', T('کد همکاری دارم'))}</div>` : ''}</div></section>`;
    return top + `<form class="stack" data-kind="login" novalidate><p class="muted">${s.on ? syncText() : T('با یک حساب، همین دفتر روی گوشی و کامپیوتر یکی می‌شود. بدون اینترنت هم کار می‌کند.')}</p>
      ${field(T('ایمیل'), 'email', '', 'type="email" dir="ltr" maxlength="200"').replace('autocomplete="off"', 'autocomplete="username"')}
      ${field(T('رمز (حداقل ۸ حرف)'), 'password', '', 'type="password" dir="ltr" maxlength="70"').replace('autocomplete="off"', 'autocomplete="current-password"')}
      <p class="error" role="alert"></p><div class="actions wrap"><button class="btn primary" value="in">${T('ورود')}</button>${s.on ? out : `<button class="btn" value="new">${T('ساخت حساب تازه')}</button>`}</div><div>${btn('forgot', T('رمز را فراموش کرده‌ام'))}</div></form></section>`;
  }
  const blank = () => !['trades', 'receipts', 'moves', 'people', 'counts', 'trash'].some(l => state[l].length);

  /* ---------- staff, for the owner ---------- */

  const staffCard = () => (S.status().on && S.status().phase !== 'signin' ? `<section class="card" id="staff-card"><header><h2>${T('همکارها')}</h2></header><div class="stack"><p class="muted">${T('همکار با گوشی خودش معامله و فیش ثبت می‌کند و به دفتر شما می‌آید. او سود، صندوق‌ها، مانده مشتری‌ها و ثبت‌های شما را نمی‌بیند؛ فقط نام مشتری‌ها را می‌بیند.')}</p><div id="staff"></div><div>${btn('invite', T('افزودن همکار'), { icon: 'plus' })}</div></div></section>` : '');
  async function fillStaff() {
    let html = '';
    try { html = (await S.staff()).map(x => `<li class="row flat2 kind"><span class="main"><b>${esc(x.name)}</b></span>${btn('dismiss', T('قطع دسترسی'), { cls: 'danger', attrs: `data-member="${esc(x.member)}" data-name="${esc(x.name)}"` })}</li>`).join(''); } catch (e) { html = `<li class="muted small">${why(e)}</li>`; }
    const box = $('#staff');
    if (box) box.innerHTML = html && `<ul class="list">${html}</ul>`;
  }
  const appLink = () => location.origin + location.pathname;
  // A code to keep or to send. The text goes with it when it is shared.
  const showCode = (title, code, html, text) => { shared = text; show(`<form>${titleBar(title)}<p class="code num" dir="ltr">${esc(code)}</p>${html}<div class="actions">${btn('share-code', T('کپی یا ارسال'), { cls: 'primary', icon: 'share' })}${btn('close', T('بستن'))}</div></form>`); };
  let shared = '';

  async function join(form) {
    const say = s => { form.querySelector('.error').textContent = s; }, name = L.cleanName(form.elements.name.value), code = L.toLatinDigits(form.elements.code.value).trim();
    if (!name || !code) { say(T('نام و کد را بنویسید.')); return; }
    if (signing) return;
    signing = true; say(T('چند لحظه صبر کنید…'));
    try { await S.join(code, name.slice(0, 60)); dialog.close(); load(); location.hash = '#/'; render(); toast(T('به دفتر همکارتان وصل شدید.')); } catch (e) { say(why(e)); } finally { signing = false; }
  }
  async function recover(form) {
    const say = s => { form.querySelector('.error').textContent = s; }, v = n => form.elements[n].value.trim();
    if (signing) return;
    if (!/^\S+@\S+\.\S+$/.test(v('email'))) { say(T('ایمیل را درست بنویسید.')); return; }
    if (form.elements.password.value.length < 8) { say(T('رمز باید حداقل ۸ حرف باشد.')); return; }
    signing = true; say(T('چند لحظه صبر کنید…'));
    try { await S.recover(v('email'), v('code'), form.elements.password.value); } catch (e) { say(why(e)); return; } finally { signing = false; }
    await login(form, false);
  }
  const WHY = {
    offline: () => T('به سرور وصل نشد. اینترنت را ببینید و دوباره بزنید.'), invalid_credentials: () => T('ایمیل یا رمز درست نیست.'),
    user_already_exists: () => T('با این ایمیل حساب هست؛ «ورود» را بزنید.'), email_exists: () => T('با این ایمیل حساب هست؛ «ورود» را بزنید.'),
    weak_password: () => T('رمز ضعیف است؛ رمز بلندتری انتخاب کنید.'), same_password: () => T('رمز تازه باید با رمز قبلی فرق داشته باشد.'),
    email_address_invalid: () => T('ایمیل را درست بنویسید.'), validation_failed: () => T('ایمیل را درست بنویسید.'),
    over_request_rate_limit: () => T('تعداد تلاش زیاد بود؛ چند دقیقه بعد دوباره بزنید.'),
    bad_code: () => T('این کد درست نیست یا قبلاً استفاده شده.'), has_ledger: () => T('این حساب خودش دفتر دارد. همکار باید با یک حساب تازه و خالی وارد شود.'), not_allowed: () => T('این حساب اجازه این کار را ندارد.'),
    no_rates: () => T('نرخ بازار الان در دسترس نیست؛ کمی بعد دوباره بزنید.'), other_account: () => T('داده‌های این دستگاه برای حساب دیگری است. اول از آن حساب خارج شوید.')
  };
  const why = e => (WHY[e.code] || (() => T('انجام نشد؛ کمی بعد دوباره بزنید.')))();

  let signing = false;
  async function login(form, isNew) {
    const f = new FormData(form), email = f.get('email').trim(), password = f.get('password'), say = s => { form.querySelector('.error').textContent = s; };
    if (signing) return;
    if (!/^\S+@\S+\.\S+$/.test(email)) { say(T('ایمیل را درست بنویسید.')); return; }
    if (password.length < 8) { say(T('رمز باید حداقل ۸ حرف باشد.')); return; }
    if (broken) { say(T('داده‌های ذخیره‌شده خوانده نشد؛ اول از تنظیمات پشتیبان را برگردانید.')); return; }
    signing = true; say(T('چند لحظه صبر کنید…'));
    try {
      const s = await S.signIn(email, password, isNew);
      const done = keep => { delete form.dataset.dirty; s.join(keep); load(); if (dialog.open) dialog.close(); render(); autoRates(); toast(T('وارد شدید؛ همگام‌سازی خودکار است.')); };
      // A new account simply takes what is on the device. With an existing one, the user decides.
      if (!s.extra || s.fresh) done(true);
      else {
        say('');
        show(`<form>${titleBar(T('داده‌های این دستگاه'))}<p>${T('این دستگاه {0} مورد دارد که در حساب شما نیست. اضافه شود؟ اگر همان معاملات را قبلاً در حساب ثبت کرده‌اید، اضافه نکنید تا تکراری نشود.', fmt(s.extra))}</p><div class="actions"><button type="button" class="btn primary" id="keep">${T('اضافه کن')}</button><button type="button" class="btn danger" id="drop">${T('از این دستگاه پاک کن')}</button></div></form>`);
        $('#keep').onclick = () => done(true); $('#drop').onclick = () => done(false);
      }
    } catch (e) { say(why(e)); } finally { signing = false; }
  }
  async function changePassword(form) {
    const p = new FormData(form).get('password'), say = s => { form.querySelector('.error').textContent = s; };
    if (p.length < 8) { say(T('رمز باید حداقل ۸ حرف باشد.')); return; }
    try { await S.setPassword(p); dialog.close(); toast(T('رمز عوض شد')); } catch (e) { say(why(e)); }
  }

  // Totals of the customers shown, for every currency that has a balance.
  function debts(list) {
    const sum = (id, f) => list.reduce((a, c) => a + Math.max(f * c.cur[id].balance, 0), 0), ids = L.ALL_IDS.filter(id => sum(id, 1) || sum(id, -1));
    if (!ids.length) return '';
    return `<section class="card debts"><header><h2>${T('جمع طلب و بدهی')}</h2><a class="btn" href="#/debts">${T('هر مشتری جدا')}</a></header><div class="scroll"><table><thead><tr><th>${T('ارز')}</th><th>${T('طلب من')}</th><th>${T('بدهی من')}</th></tr></thead><tbody>${ids.map(id => `<tr><td>${label(id)}</td><td>${num(sum(id, 1), sum(id, 1) ? 'good' : 'muted')}</td><td>${num(sum(id, -1), sum(id, -1) ? 'bad' : 'muted')}</td></tr>`).join('')}</tbody></table></div></section>`;
  }

  // For how many days the oldest balance owed to the user is open; 0 when not known.
  const openSince = c => (c.since ? L.ALL_IDS.filter(id => c.cur[id].balance > 0 && c.since[id]).map(id => c.since[id]).sort()[0] || '' : '');
  const overdue = c => { const s = openSince(c); return s ? Math.max(0, Math.round((Date.parse(L.today()) - Date.parse(s)) / 864e5)) : 0; };
  const withAges = (c, people) => { const a = L.ages(state, c.rows); people.forEach(p => { p.since = a.get(p.key); }); return people; };
  function personRow(c, tools) {
    const late = c.due && c.due <= L.today();
    const sub = c.due ? `${[dayName(c.due), greg(c.due)].filter(Boolean).join(' · ')} · ${esc(c.dueText || T('پیگیری'))}` : c.last ? [dayName(c.last), greg(c.last)].filter(Boolean).join(' · ') : digits(esc(c.phone)) || T('بدون معامله');
    // Every currency with a balance: first what the customer owes, then what the user owes.
    const sides = [1, -1].map(f => { const ids = L.ALL_IDS.filter(id => c.cur[id].balance * f > 0); const old = f > 0 ? overdue(c) : 0; return ids.length ? `<span>${status(f)}${old ? ' · ' + T('{0} روز', fmt(old)) : ''}</span>` + ids.map(id => `<b class="${tone(f)}">${money(Math.abs(c.cur[id].balance), id)}</b>`).join('') : ''; }).join('');
    return `<li${tools ? ' class="with-edit"' : ''}><a class="row" href="#/c/${encodeURIComponent(c.key)}"><span class="avatar">${esc(Array.from(c.name)[0])}</span><span class="main"><b>${esc(c.name)}${c.group ? ` <span class="badge ${c.group}">${GROUP()[c.group]}</span>` : ''}</b><span class="${late ? 'late' : ''}">${sub}</span>${filters.sort === 'profit' ? `<span>${T('سود')} ${signed(c.profit)}</span>` : ''}</span><span class="side">${sides || `<span>${status(0)}</span>`}</span></a>${tools ? `<button type="button" class="btn icon no-print" data-act="person" data-key="${esc(c.key)}" aria-label="${T('ویرایش یا حذف {0}', esc(c.name))}">${icon(ICON.edit)}</button>` : ''}</li>`;
  }

  /* One bar a day for 14 days, oldest first in reading order. */
  function chart(c, now) {
    const from = L.addDays(now, -13), map = new Map(L.daily(c, from, now).map(d => [d.date, d]));
    const days = Array.from({ length: 14 }, (_, i) => map.get(L.addDays(from, i)) || { date: L.addDays(from, i), net: 0 });
    return barCard(T('سود خالص ۱۴ روز'), days.map(d => ({ v: d.net, text: `${dayBoth(d.date)}: ${fmt(whole(d.net))}` })), date(from), T('امروز'));
  }
  // bars: { v, text }, oldest first. Pointing at a bar or touching it writes its text above.
  function barCard(title, bars, first, last) {
    const max = Math.max(0, ...bars.map(b => b.v)), min = Math.min(0, ...bars.map(b => b.v)), span = max - min || 1, zero = max || min ? max / span * 100 : 100, end = bars.length - 1;
    return `<section class="card"><header><h2>${title}</h2><span class="small" id="readout" aria-live="polite">${bars[end].text}</span></header>
      <div class="bars">${bars.map((b, i) => `<button type="button" data-act="bar" aria-label="${b.text}" aria-pressed="${i === end}"><span class="axis" data-top="${zero}"></span>${b.v ? `<i class="${b.v < 0 ? 'neg' : ''}" data-top="${b.v > 0 ? zero - b.v / span * 100 : zero}" data-height="${Math.max(Math.abs(b.v) / span * 100, 1)}"></i>` : ''}</button>`).join('')}</div>
      <div class="ends"><span>${first}</span><span>${last}</span></div></section>`;
  }

  /* ---------- rendering ---------- */

  // Which navigation item is lit for pages that have none of their own on a phone.
  const UNDER = { audit: 'more', expenses: 'more', own: 'more', count: 'more', trash: 'more', receipts: 'more', boxes: 'more', reports: 'more', settings: 'more', day: 'more', debts: 'more' };
  const PARTS = { account: '#account', staff: '#staff-card', backup: '#backup-card' };

  function currentPage() {
    const path = location.hash.replace(/^#\/?/, ''), at = path.indexOf('/'), name = at < 0 ? path || 'home' : path.slice(0, at);
    let arg = '';
    try { arg = decodeURIComponent(at < 0 ? '' : path.slice(at + 1)); } catch (e) { /* a broken link shows "not found" */ }
    if (staff) { const tab = ['trades', 'receipts', 'trash', 'more', 'settings'].includes(name) ? name : 'home'; return { tab, html: pages[tab] }; }
    if (name === 'c') {
      const [key, part] = path.slice(at + 1).split('/');
      try { arg = at < 0 ? '' : decodeURIComponent(key); } catch (e) { arg = ''; }
      return { tab: 'customers', html: () => pages.customer(arg, part) };
    }
    if (name === 's') return { tab: 'customers', html: () => pages.statement(arg) };
    if (name === 'day') return { tab: 'reports', html: () => pages.day(arg) };
    if (name === 'debts') return { tab: 'customers', html: () => pages.debts(arg) };
    if (name === 'box') return { tab: 'boxes', html: () => pages.box(arg) };
    const tab = Object.prototype.hasOwnProperty.call(pages, name) && !['customer', 'box', 'statement'].includes(name) ? name : 'home';
    return { tab, html: pages[tab] };
  }

  // New data came from another device. Never redraw under the user's typing: wait until it is done.
  function refresh() {
    const at = document.activeElement;
    if (dialog.open || view.querySelector('form[data-dirty]')) stale = true;
    else if (at && view.contains(at) && at.dataset.filter && $('#results')) redrawResults();
    else render(true);
  }
  function redrawResults() {
    const page = document.createElement('div');
    page.innerHTML = currentPage().html();
    fold(page);
    $('#results').replaceWith(page.querySelector('#results'));
  }

  /* On a phone the rows of a wide table become small cards, so that no figure hides beside the
     screen: each cell then carries the heading of its column. */
  const fold = root => root.querySelectorAll('table.fold').forEach(t => { const heads = [...t.querySelectorAll('thead th')].map(h => h.textContent); t.querySelectorAll('tbody tr, tfoot tr').forEach(tr => [...tr.children].forEach((td, i) => { if (i && heads[i]) td.dataset.h = heads[i]; })); });
  function render(keepScroll) {
    const { tab, html } = currentPage();
    stale = false;
    document.body.classList.toggle('staff', staff);
    view.innerHTML = html();
    fold(view);
    if ($('#staff')) fillStaff();
    if ($('#version')) fillVersion();
    view.querySelectorAll('[data-top]').forEach(el => { el.style.top = el.dataset.top + '%'; if (el.dataset.height) el.style.height = el.dataset.height + '%'; });
    view.querySelectorAll('[data-width]').forEach(el => { el.style.width = el.dataset.width + '%'; });
    if ($('.paper')) drawn = fillPaper();
    if ($('.docs')) fillDocs();
    const part = $('.ptabs [aria-current]');
    if (part) part.scrollIntoView({ block: 'nearest', inline: 'center' });
    const [at, part2] = location.hash.replace(/^#\/?/, '').split('/'), here = !staff && (at === 'day' || at === 'debts') ? at : tab;
    document.querySelectorAll('.nav a').forEach(a => {
      if (a.dataset.tab === UNDER[here] || (a.dataset.tab === here && (a.dataset.part || '') === (here === 'settings' && PARTS[part2] ? part2 : ''))) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const names = data().people.map(c => c.name);
    $('#names').innerHTML = [...new Set(names.concat(staff ? S.status().names : []))].map(n => `<option value="${esc(n)}">`).join('');
    if (!keepScroll) { const to = here === 'settings' && PARTS[part2] && $(PARTS[part2]); if (to) to.scrollIntoView(); else window.scrollTo(0, 0); }
  }

  // The version on this device is the name of its store of files.
  let swReg = null;
  async function fillVersion() {
    let v = '';
    try { v = (await caches.keys()).map(k => (/^sarrafi-ledger-v(\d+)$/.exec(k) || [])[1]).filter(Boolean).sort((a, b) => a - b)[0] || ''; } catch (e) { /* no store here */ }
    const el = $('#version');
    if (el) el.textContent = v ? T('نسخه {0}', fmt(+v)) : '';
  }

  function setTheme() {
    const t = pref(THEME) || 'dark', dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('meta[name=theme-color]').content = matchMedia('(min-width: 900px)').matches ? (dark ? '#071226' : '#e9ebee') : '#0b1731'; // the strip with the logo reaches up to it
  }

  /* ---------- entry forms ---------- */

  const gregText = iso => (iso ? `میلادی: ${greg(iso)}` : 'این ماه چنین روزی ندارد');
  function dateFields(iso, label) {
    const p = cal().parts(iso), now = cal().parts(L.today()).y, years = [];
    for (let y = Math.min(p.y, now - 5); y <= Math.max(p.y, now + 1); y++) years.push(y);
    const opts = (list, v, name) => list.map(x => `<option value="${x}" ${x === v ? 'selected' : ''}>${name(x)}</option>`).join('');
    return `<fieldset><legend>${label}</legend><div class="date"><select name="jd" aria-label="${T('روز')}">${opts(Array.from({ length: 31 }, (_, i) => i + 1), p.d, plain.format)}</select><select name="jm" aria-label="${T('ماه')}">${opts(cal().months.map((_, i) => i + 1), p.m, i => cal().months[i - 1])}</select><select name="jy" aria-label="${T('سال')}">${opts(years, p.y, plain.format)}</select></div>${lang === 'tr' ? '' : `<output class="small muted greg">${gregText(iso)}</output>`}</fieldset>`;
  }
  const readDate = f => cal().from(+f.get('jy'), +f.get('jm'), +f.get('jd'));
  const seg = (name, list, v, cls) => `<div class="seg ${cls || ''}">${list.map(([k, n]) => `<label><input type="radio" name="${name}" value="${k}" ${k === v ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>`;
  const field = (label, name, value, attrs) => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value || '')}" autocomplete="off" ${attrs || ''}></label>`;
  const N = 'class="n" inputmode="decimal"';
  // Up to six decimals, so that opening and saving an entry never rounds it.
  const exact = x => (x ? new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'fa-IR', { maximumFractionDigits: 6 }).format(x) : '');
  // Cities already used come first, then the common ones, unless written already in the other language.
  const CITIES = [['تبریز', 'tabriz', 'tebriz'], ['تهران', 'tehran', 'tahran'], ['استانبول', 'istanbul', 'i̇stanbul']];
  const places = () => { const seen = new Map(); state.trades.concat(state.receipts, state.moves).forEach(t => [t.place, t.place2].forEach(p => { if (L.nameKey(p)) seen.set(L.nameKey(p), p); })); state.people.forEach(p => { if (L.nameKey(p.city)) seen.set(L.nameKey(p.city), p.city); }); CITIES.forEach(names => { if (!names.some(p => seen.has(p))) seen.set(names[0], T(names[0])); }); return `<datalist id="places">${Array.from(seen.values()).map(p => `<option value="${esc(p)}">`).join('')}</datalist>`; };
  const city = (label, name, v) => field(label, name, v, 'list="places" maxlength="40"');
  // Gold is kept in grams of 18 karat (750). This works them out from a mesghal or another karat.
  const goldHelp = () => `<details class="gold" hidden><summary>${T('حساب از مثقال یا عیار دیگر')}</summary><div class="pair">${field(T('وزن'), 'gw', '', N)}<label class="field"><span>${T('واحد')}</span><select name="gu">${options([['1', T('گرم')], ['4.6083', T('مثقال')]], '1')}</select></label></div><label class="field"><span>${T('عیار')}</span><select name="gk">${options([750, 705, 875, 900, 916, 995, 999].map(k => [String(k), digits(k)]), '750')}</select></label></details>`;
  const showGold = () => { const box = dialog.querySelector('.gold'), on = dialog.querySelector('[name=cur]:checked'); if (box) box.hidden = !on || on.value !== 'GOLD'; };
  function fromGold(form) {
    const w = L.parseNum(form.elements.gw.value, lang), grams = Math.round(w * +form.elements.gu.value * +form.elements.gk.value / 750 * 1000) / 1000;
    if (!(grams > 0)) return;
    form.elements.amount.value = exact(grams);
    const inCur = form.querySelector('[name=unit][value=cur]');
    if (inCur) inCur.checked = true;
    if (form.dataset.kind === 'trade') preview(); else if (form.dataset.kind === 'pair') previewPair();
  }
  const check = (name, label, on) => `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  const titleBar = text => `<div class="title"><h2 id="dialog-title">${text}</h2><button type="button" class="btn icon" data-act="close" aria-label="${T('بستن')}">${icon(ICON.close)}</button></div>`;

  /* ---------- a picture on an entry ---------- */

  // What was chosen in the open form: nothing yet, { blob }, 'none' (taken off) or 'wait'.
  let picked = null, pictureUrl = '';
  const extra = (item, html, what) => `<details class="more"${item && (item.place || item.place2 || item.ref || item.photo || item.note) ? ' open' : ''}><summary>${T('جزئیات بیشتر')} <span>${what || T('شهر، رسید، توضیح، عکس')}</span></summary>${html}</details>`;
  const photoField = item => `<div class="photo" data-id="${(item && item.photo) || ''}"><button type="button" class="thumb" data-act="photo-big" aria-label="${T('بزرگ کردن عکس')}" hidden><img alt=""></button><div class="actions wrap"><button type="button" class="btn" data-act="photo-pick">${icon(ICON.photo)}<span>${T('عکس رسید')}</span></button>${btn('photo-off', T('برداشتن عکس'), { cls: 'danger', attrs: 'hidden' })}</div><input type="file" class="photo-file" accept="image/*" hidden><span class="small muted" role="status"></span></div>`;
  async function paintPhoto() {
    const box = dialog.querySelector('.photo');
    if (!box) return;
    const id = box.dataset.id, was = picked, has = picked ? !!picked.blob : !!id, say = s => { box.querySelector('[role=status]').textContent = s; };
    let blob = picked && picked.blob;
    box.querySelector('[data-act=photo-off]').hidden = !has;
    box.querySelector('.thumb').hidden = true; say(picked === 'wait' ? T('چند لحظه صبر کنید…') : '');
    if (has && !blob) { say(T('عکس در حال باز شدن…')); try { blob = await S.getPhoto(id); say(''); } catch (e) { say(e.code === 'offline' ? T('عکس روی این دستگاه نیست؛ با اینترنت باز می‌شود.') : T('عکس پیدا نشد. شاید هنوز از دستگاه دیگر نرسیده.')); } }
    if (!blob || !box.isConnected || picked !== was) return;
    URL.revokeObjectURL(pictureUrl); pictureUrl = URL.createObjectURL(blob);
    box.querySelector('img').src = pictureUrl; box.querySelector('.thumb').hidden = false;
  }
  // Small enough to send on a weak connection and still readable.
  async function shrink(file) {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    for (let side = 1400, q = 0.72; side >= 500; side -= 300, q -= 0.08) {
      const f = Math.min(1, side / Math.max(img.width, img.height)), c = document.createElement('canvas'), x = c.getContext('2d');
      c.width = Math.max(1, Math.round(img.width * f)); c.height = Math.max(1, Math.round(img.height * f));
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
      if (blob && blob.size < 400000) return blob;
    }
    throw new Error('size');
  }
  async function pickPhoto(file) {
    const box = dialog.querySelector('.photo'), was = picked;
    picked = 'wait'; paintPhoto();
    let next = was, ok = true;
    try { next = { blob: await shrink(file) }; } catch (e) { ok = false; }
    if (!box.isConnected) return;
    picked = next; paintPhoto();
    if (!ok) box.querySelector('[role=status]').textContent = T('این عکس باز نشد؛ عکس دیگری انتخاب کنید.');
  }
  /* Pictures in a customer's file. */
  let docKey = '';
  async function fillDocs() {
    for (const b of view.querySelectorAll('.docs .thumb')) {
      try { const url = URL.createObjectURL(await S.getPhoto(b.dataset.doc)), img = b.querySelector('img'); img.onload = () => URL.revokeObjectURL(url); img.src = url; } catch (e) { b.classList.add('gone'); b.title = T('عکس پیدا نشد. شاید هنوز از دستگاه دیگر نرسیده.'); }
    }
  }
  function changeDocs(key, change) {
    const next = copy(), c = data().people.find(x => x.key === key);
    let p = next.people.find(x => L.nameKey(x.name) === key);
    if (!c) return false;
    if (!p) { L.addPeople(next, c.name); p = next.people.find(x => L.nameKey(x.name) === key); }
    if (!p) return false;
    p.docs = change(p.docs || []);
    return commit(next);
  }
  async function addDoc(file) {
    const key = docKey;
    toast(T('چند لحظه صبر کنید…'));
    let blob;
    try { blob = await shrink(file); } catch (e) { toast(T('این عکس باز نشد؛ عکس دیگری انتخاب کنید.')); return; }
    const id = newN().toString(36) + Math.random().toString(36).slice(2, 10);
    try { await S.savePhoto(id, blob); } catch (e) { toast(T('عکس روی این دستگاه ذخیره نشد.')); return; }
    if (changeDocs(key, list => list.concat(id).slice(0, 12))) { render(true); toast(T('ذخیره شد')); }
  }

  // Fields that the form itself does not have: the picture, and who wrote the entry.
  const extras = (item, was) => Object.assign(item, { photo: picked && picked.blob ? newN().toString(36) + Math.random().toString(36).slice(2, 10) : picked === 'none' ? '' : (was && was.photo) || '', by: was ? was.by || '' : staff ? S.status().name : '', hidden: !!(was && was.hidden) });
  function savePicture(item) { if (picked && picked.blob) S.savePhoto(item.photo, picked.blob).catch(() => toast(T('ثبت شد ولی عکس روی این دستگاه ذخیره نشد.'))); }

  function show(html) {
    picked = null;
    dialog.innerHTML = html;
    paintPhoto();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }

  const kinds = () => staff ? { trade: T('معامله'), swap: T('تبدیل'), receipt: T('فیش') } : ({ trade: T('معامله'), swap: T('تبدیل'), receipt: T('فیش'), expense: T('هزینه'), own: T('شخصی'), move: T('صندوق'), old: T('مانده قبلی') });

  /* What was open with a customer before this ledger. With a customer and a currency that
     already have one, it opens that one for editing. */
  function openOld(preset) {
    const { customer = '', cur: id = '' } = preset || {}, p = customer && state.people.find(x => L.nameKey(x.name) === L.nameKey(customer)), was = (id && p && p.debts && p.debts[id]) || 0;
    repeat = '';
    show(`<form novalidate data-kind="old" data-was="${was ? 1 : ''}">${titleBar(was ? T('ویرایش {0}', T('مانده قبلی')) : T('ثبت تازه'))}${was ? '' : seg('kind', Object.entries(kinds()), 'old', 'tabs')}
      <p class="muted small">${T('طلب یا بدهی‌ای که قبل از این دفتر مانده. در همه حساب‌ها می‌آید ولی سود را عوض نمی‌کند.')}</p>
      ${field(T('مشتری'), 'customer', customer, was ? 'readonly' : 'list="names" maxlength="80"')}
      ${seg('dir', [['1', T('بدهکار به من')], ['-1', T('طلبکار از من')]], was < 0 ? '-1' : '1')}${seg('cur', (was ? [id] : L.ALL_IDS).map(x => [x, label(x)]), id || 'IRT', 'grid')}
      ${field(T('مبلغ'), 'amount', exact(Math.abs(was)), N)}${goldHelp()}<p class="error" role="alert"></p>
      <div class="actions"><button class="btn primary">${T('ذخیره')}</button>${was ? btn('old-delete', T('حذف'), { cls: 'danger', attrs: `data-name="${esc(customer)}" data-cur="${id}"` }) : ''}</div></form>`);
    showGold();
    dialog.querySelector(`[name=${customer ? 'amount' : 'customer'}]`).focus();
  }

  function saveOld(form) {
    const f = new FormData(form), name = L.cleanName(f.get('customer')), id = f.get('cur'), amount = amt(f.get('amount'), id), say = s => { form.querySelector('.error').textContent = s; };
    if (!name) { say(T('نام مشتری را بنویسید.')); return; }
    if (!(amount > 0)) { say(T('مقدار را با عدد بیشتر از صفر بنویسید.')); return; }
    const p = state.people.find(x => L.nameKey(x.name) === L.nameKey(name)), was = (p && p.debts && p.debts[id]) || 0, print = JSON.stringify([L.nameKey(name), id]);
    // One amount for each currency: a second one replaces the first, so say so before it does.
    if (was && !form.dataset.was && repeat !== print) {
      repeat = print;
      say(T('برای این مشتری قبلاً {0} {1} نوشته شده. اگر دوباره ذخیره را بزنید، این مبلغ جای آن را می‌گیرد.', fmt(Math.abs(was)), unit(id)));
      return;
    }
    if (commit(L.setDebt(copy(), name, id, amount * +f.get('dir')))) { dialog.close(); render(true); toast(T('ذخیره شد')); }
  }

  /* ---------- swaps: one currency for another, or the same one in another city ---------- */

  /* Two kinds in one tab: a deal between a customer and a partner, and a plain swap with one side. */
  function openSwap(item, preset) {
    if ((item && item.fx) || (!item && preset && preset.side === 'parity')) { openParity(item, preset); return; }
    const x = item || Object.assign({ date: L.today(), side: staff ? 'swap' : 'deal', dir: 'in', customer: '' }, staff || (preset && preset.side === 'swap') ? { cur: 'USDT', cur2: 'TRY' } : { cur: 'USD', cur2: 'USDT' }, preset), deal = x.side === 'deal';
    const pick = (title, name, v, list) => `<label class="field"><span>${title}</span><select name="${name}">${options(list || L.CUR_IDS.map(id => [id, label(id)]), v)}</select></label>`;
    const names = 'list="names" maxlength="80"';
    show(`<form novalidate data-kind="swap" data-side="${x.side}" data-n="${item ? item.n : ''}" data-new="${item ? '' : newN()}">${titleBar(item ? T('ویرایش {0}', T('تبدیل')) : T('ثبت تازه'))}${item ? '' : seg('kind', Object.entries(kinds()), 'swap', 'tabs') + (staff ? '' : seg('mode', MODES(), x.side))}
      ${deal ? `${seg('dir', [['in', T('از مشتری می‌گیرم')], ['out', T('به مشتری می‌دهم')]], x.dir)}
      <div class="pair">${field(T('مقدار'), 'amount', exact(x.amount), N)}${pick(T('ارز'), 'cur', x.cur)}</div>
      <div class="pair">${pick(T('در برابر'), 'cur2', x.cur2)}${pick(T('عددها را چطور می‌نویسم'), 'by', 'total', [['total', T('مبلغ کل')], ['rate', T('نرخ هر واحد')]])}</div>
      <div class="pair">${field('<span id="with-customer"></span>', 'amount2', exact(x.amount2), N)}${field('<span id="with-partner"></span>', 'amount3', exact(x.amount3), N)}</div>
      <div class="sum" id="sum"></div>
      <div class="pair">${field(T('مشتری (اختیاری)'), 'customer', x.customer, names)}${field(T('همکار (اختیاری)'), 'partner', x.partner, names)}</div>
      <div class="pair">${check('settled', T('تسویه با مشتری'), x.settled)}${check('settled2', T('تسویه با همکار'), x.settled2)}</div>
      <div class="pair">${city('<span id="city1"></span>', 'place', x.place)}${city('<span id="city2"></span>', 'place2', x.place2)}</div>` : `<div class="pair">${field(T('می‌دهم'), 'amount', exact(x.amount), N)}${pick(T('ارز'), 'cur', x.cur)}</div>
      <div class="pair">${field(T('می‌گیرم'), 'amount2', exact(x.amount2), N)}${pick(T('ارز'), 'cur2', x.cur2)}</div>
      <div class="sum" id="sum"></div>
      <div class="pair">${city(T('کجا می‌دهم (اختیاری)'), 'place', x.place)}${city(T('کجا می‌گیرم (اختیاری)'), 'place2', x.place2)}</div>
      ${field(T('مشتری (اختیاری)'), 'customer', x.customer, names)}
      ${seg('settled', [['', T('می‌ماند به حساب')], ['1', T('همان‌جا تسویه شد')]], x.settled ? '1' : '')}
      ${staff ? `<input type="hidden" name="rate" value="${exact(x.rate)}">` : field(T('نرخ تومانی ارزی که می‌دهم (اختیاری)'), 'rate', exact(x.rate), N)}`}
      ${whenSeg('when', item)}${places()}${dateFields(x.date, T('تاریخ'))}
      ${extra(item && { ref: item.ref, note: item.note, photo: item.photo }, `<div class="pair">${field(T('۴ رقم آخر رسید (اختیاری)'), 'ref', digits(x.ref || ''), 'class="n" inputmode="numeric" maxlength="4"')}${field(T('توضیح'), 'note', x.note, 'maxlength="200"')}</div>${photoField(item)}`, T('رسید، توضیح، عکس'))}<p class="error" role="alert"></p>
      <div class="actions${item ? ' wrap' : ''}"><button class="btn primary">${T('ذخیره')}</button>${item ? dropButton(item, 'trade') : ''}</div></form>`);
    previewSwap();
    if (!item) dialog.querySelector('[name=amount]').focus();
  }

  const MODES = () => [['parity', T('با ریت')], ['deal', T('مشتری و همکار')], ['swap', T('یک طرف')]];

  /* ---------- buying and selling at a rate between two currencies ---------- */

  // Every currency against every other, both ways round.
  const pairs = v => L.CUR_IDS.map(a => `<optgroup label="${cur(a)}">${options(L.CUR_IDS.filter(b => b !== a).map(b => [`${a}/${b}`, T('{0} به {1}', cur(a), cur(b))]), v)}</optgroup>`).join('');
  function openParity(item, preset) {
    const f = item && item.fx, was = (() => { try { return JSON.parse(pref(PARITY)) || {}; } catch (e) { return {}; } })(), ok = id => L.CUR_IDS.includes(id), deal = item && item.side === 'deal', who = 'list="names" maxlength="80"';
    const base = f ? f.base : ok(was.base) ? was.base : 'USD', quote = f ? (item.cur === f.base ? item.cur2 : item.cur) : ok(was.quote) && was.quote !== base ? was.quote : base === 'TRY' ? 'USD' : 'TRY', by = f ? f.by : was.by === 'quote' ? 'quote' : 'base';
    const size = f && ((by === 'base') === (item.cur === base) ? item.amount : item.amount2);
    const seller = item ? (deal || f.buy ? item.customer : '') : (preset || {}).customer, buyer = item ? (deal ? item.partner : f.buy ? '' : item.customer) : '';
    show(`<form novalidate data-kind="parity" data-n="${item ? item.n : ''}" data-new="${item ? '' : newN()}">${titleBar(item ? T('ویرایش {0}', T('ریت')) : T('ثبت تازه'))}${item ? '' : seg('kind', Object.entries(kinds()), 'swap', 'tabs') + seg('mode', MODES(), 'parity')}
      <div class="flip"><label class="field"><span>${T('جفت ارز')}</span><select name="pair">${pairs(`${base}/${quote}`)}</select></label>${btn('flip', '⇄ ' + T('برعکس'))}</div>
      ${seg('by', [['base', '<span data-say="base"></span>'], ['quote', '<span data-say="quote"></span>']], by)}
      ${field('<span id="size-label"></span>', 'size', exact(size), N)}
      <fieldset class="sale"><legend>${T('خرید')}</legend><div class="pair">${field(T('ریت خرید'), 'buy', f && f.buy ? exact(f.buy) : '', N)}${field(T('از چه کسی'), 'seller', seller, who)}</div>${check('settled', T('تسویه شد'), item && (deal || f.buy) && item.settled)}<output class="small" id="bought"></output></fieldset>
      <fieldset class="sale"><legend>${T('فروش')}</legend><div class="pair">${field(T('ریت فروش'), 'sell', f && f.sell ? exact(f.sell) : '', N)}${field(T('به چه کسی'), 'buyer', buyer, who)}</div>${check('settled2', T('تسویه شد'), item && (deal ? item.settled2 : !f.buy && item.settled))}<output class="small" id="sold"></output></fieldset>
      <div class="sum" id="sum"></div>
      ${whenSeg('when', item)}<details class="more"${item && (item.ref || item.place || item.place2 || item.note || item.photo) ? ' open' : ''}><summary>${T('رسید، شهر، عکس، توضیح')}</summary><div class="pair">${city('<span id="city1"></span>', 'place', item && placeOf(item, base))}${city('<span id="city2"></span>', 'place2', item && placeOf(item, quote))}</div><div class="pair">${field(T('۴ رقم آخر رسید'), 'ref', digits((item && item.ref) || ''), 'class="n" inputmode="numeric" maxlength="4"')}${field(T('توضیح'), 'note', item && item.note, 'maxlength="200"')}</div>${photoField(item)}</details>${places()}
      ${dateFields(item ? item.date : L.today(), T('تاریخ'))}<p class="error" role="alert"></p>
      <div class="actions${item ? ' wrap' : ''}"><button class="btn primary">${T('ذخیره')}</button>${item ? dropButton(item, 'trade') : ''}</div></form>`);
    previewParity();
    if (!item) dialog.querySelector('[name=size]').focus();
  }
  // The city of one of the two currencies: place belongs to cur and place2 to cur2.
  const placeOf = (t, id) => (t.cur === id ? t.place : t.place2) || '';

  function readParity(form) {
    const f = new FormData(form), get = n => (f.get(n).trim() ? L.parseNum(f.get(n), lang) : 0), [written, buy, sell] = ['size', 'buy', 'sell'].map(get), [base, quote] = f.get('pair').split('/'), size = L.wholeOf(written, f.get('by') === 'base' ? base : quote), day = readDate(f);
    const error = !(size > 0) ? T('مقدار را با عدد بیشتر از صفر بنویسید.') : !(buy >= 0 && sell >= 0 && buy + sell > 0) ? T('ریت خرید یا ریت فروش را بنویسید.') : !day ? T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.') : '';
    if (error) return { error, base, quote };
    const item = L.parityTrade({ base, quote, by: f.get('by'), size, buy, sell, seller: L.cleanName(f.get('seller')), buyer: L.cleanName(f.get('buyer')) }), at = id => L.cleanName(f.get(id === base ? 'place' : 'place2'));
    Object.assign(item, { date: day, note: f.get('note').trim(), ref: L.toLatinDigits(f.get('ref')).replace(/\D/g, '').slice(0, 4), place: at(item.cur), place2: at(item.cur2), settled: !!f.get(buy ? 'settled' : 'settled2') });
    if (item.side === 'deal') item.settled2 = !!f.get('settled2');
    const lack = laterThan(item, f, 'when'), whole = [item.amount, item.amount2].concat(item.side === 'deal' ? item.amount3 : []).every(v => v > 0);
    return { error: whole ? lack : T('مقدار را با عدد بیشتر از صفر بنویسید.'), item: whole ? item : null, base, quote };
  }
  function previewParity() {
    const form = dialog.querySelector('form'), { item, base, quote } = readParity(form), line = (name, value) => `<div><span class="muted">${name}</span><b>${value}</b></div>`, by = form.querySelector('[name=by]:checked').value, text = (q, s) => { $(q).innerHTML = s; };
    paintWhen(form);
    form.querySelector('[data-say=base]').textContent = T('مقدار به {0}', unit(base)); form.querySelector('[data-say=quote]').textContent = T('مقدار به {0}', unit(quote));
    text('#size-label', `${T('مقدار')} (${unit(by === 'base' ? base : quote)})`); text('#city1', T('شهر {0} (اختیاری)', cur(base))); text('#city2', T('شهر {0} (اختیاری)', cur(quote)));
    text('#bought', ''); text('#sold', '');
    const live = L.market(state, base, quote, L.today(), Date.now());
    const one = `<p class="small muted">${T('ریت یعنی ۱ {0} چند {1} است.', cur(base), cur(quote))}${live.live ? ` ${T('ریت زنده بازار الان {0} است.', `<span class="num">${exact(live.rate)}</span>`)}` : ''}</p>`;
    if (!item) { text('#sum', one); return; }
    const next = copy(), n = +form.dataset.n || +form.dataset.new, deal = item.side === 'deal';
    next.trades = next.trades.filter(t => t.n !== n).concat(Object.assign({}, item, { n }));
    const t = L.compute(next).rows.find(x => x.n === n), swapText2 = (a, x, b, y) => T('{0} گرفتم، {1} دادم', money(a, x), money(b, y));
    // Bought: the base comes in and the quote goes out; sold: the other way round.
    const half = other => { const b = item.cur === base ? item.amount : other, q = item.cur === base ? other : item.amount; return [b, q]; };
    if (item.fx.buy) { const [b, q] = half(item.amount2); text('#bought', swapText2(b, base, q, quote)); }
    if (item.fx.sell) { const [b, q] = half(deal ? item.amount3 : item.amount2); text('#sold', swapText2(q, quote, b, base)); }
    if (!deal) { text('#sum', one + `<p class="small">${T(item.fx.buy ? 'فقط خرید ثبت می‌شود. وقتی فروختید، همین معامله را باز کنید و ریت فروش را بنویسید.' : 'فقط فروش ثبت می‌شود. وقتی خریدید، همین معامله را باز کنید و ریت خرید را بنویسید.')}</p>`); return; }
    const rate = (item.fx.buy + item.fx.sell) / 2, twin = item.cur2 === quote ? t.gain / rate : t.gain * rate, back = item.cur2 === quote ? base : quote;
    text('#sum', line(T('سود'), `${signed(t.gain)} ${unit(item.cur2)}`) + (t.gain ? line('', `<span class="muted">≈ ${money(twin, back)}</span>`) + (t.profit !== null ? line(T('سود به تومان'), `≈ ${money(t.profit)}`) : '') : '') + (item.fx.sell < item.fx.buy ? `<p class="notice">${T('ریت فروش از خرید کمتر است؛ این معامله ضرر دارد.')}</p>` : '') + one);
  }
  function saveParity(form) {
    const { error, item, base, quote } = readParity(form), old = +form.dataset.n, n = old || +form.dataset.new, say = s => { form.querySelector('.error').textContent = s; };
    say(error);
    if (error) return;
    if (picked === 'wait') { say(T('عکس هنوز آماده نشده؛ چند لحظه بعد دوباره بزنید.')); return; }
    // Two rates of one deal lie close together, and so do those of one pair from day to day.
    const past = newest(state.trades).find(t => t.fx && t.n !== n && t.fx.base === base && [t.cur, t.cur2].includes(quote)), { buy, sell } = item.fx, usual = buy && sell ? buy : past && (past.fx.buy || past.fx.sell), now = sell || buy, key = `${buy} ${sell}`;
    if (usual && (now > usual * 1.2 || now < usual / 1.2) && form.dataset.odd !== key) { form.dataset.odd = key; say(T('ریت {0} با {1} خیلی فرق دارد. اگر درست است، دوباره ذخیره را بزنید.', exact(now), exact(usual))); return; }
    const next = copy(), at = next.trades.findIndex(x => x.n === n);
    if (old && at < 0) { say(T('این مورد دیگر وجود ندارد.')); return; }
    extras(item, next.trades[at]);
    if (at >= 0) L.moveReceipts(next, next.trades[at], item);
    if (at >= 0) next.trades[at] = Object.assign(item, { n }); else { next.seq = n; next.trades.push(Object.assign(item, { n })); }
    if (!commit(next)) return;
    pref(PARITY, JSON.stringify({ base, quote, by: item.fx.by })); savePicture(item); dialog.close(); render(true); savedWith(T('ذخیره شد'), 'trade', item);
  }

  function readDeal(form) {
    const f = new FormData(form), get = name => L.parseNum(f.get(name), lang), amount = amt(f.get('amount'), f.get('cur')), by = f.get('by') === 'rate' ? amount : 1, day = readDate(f);
    const [amount2, amount3] = ['amount2', 'amount3'].map(n => L.wholeOf(get(n) * by, f.get('cur2')));
    const error = ![amount, amount2, amount3].every(v => v > 0) ? T('مقدار و هر دو مبلغ را با عدد بیشتر از صفر بنویسید.') : !day ? T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.') : '';
    return { error, item: { date: day, note: f.get('note').trim(), cur: f.get('cur'), amount, customer: L.cleanName(f.get('customer')), ref: L.toLatinDigits(f.get('ref')).replace(/\D/g, '').slice(0, 4), side: 'deal', rate: 0, settled: !!f.get('settled'), cur2: f.get('cur2'), amount2, place: L.cleanName(f.get('place')), place2: L.cleanName(f.get('place2')), dir: f.get('dir'), partner: L.cleanName(f.get('partner')), amount3, settled2: !!f.get('settled2') } };
  }

  function readSwap(form) {
    const x = form.dataset.side === 'deal' ? readDeal(form) : readPlain(form), lack = laterThan(x.item, new FormData(form), 'when');
    return { error: x.error || lack, item: x.item };
  }
  function readPlain(form) {
    const f = new FormData(form), amount = amt(f.get('amount'), f.get('cur')), amount2 = amt(f.get('amount2'), f.get('cur2')), rate = f.get('rate').trim() ? L.parseNum(f.get('rate'), lang) : 0, day = readDate(f);
    const error = !(amount > 0) || !(amount2 > 0) ? T('مقدار هر دو طرف را با عدد بیشتر از صفر بنویسید.') : !(rate >= 0) ? T('نرخ را با عدد بیشتر از صفر بنویسید.') : !day ? T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.') : '';
    return { error, item: { date: day, note: f.get('note').trim(), cur: f.get('cur'), amount, customer: L.cleanName(f.get('customer')), ref: L.toLatinDigits(f.get('ref')).replace(/\D/g, '').slice(0, 4), side: 'swap', rate, settled: f.get('settled') === '1', cur2: f.get('cur2'), amount2, place: L.cleanName(f.get('place')), place2: L.cleanName(f.get('place2')) } };
  }

  function previewSwap() {
    paintWhen(dialog.querySelector('form'));
    const form = dialog.querySelector('form'), { error, item } = readSwap(form), line = (name, value) => `<div><span class="muted">${name}</span><b>${value}</b></div>`;
    if (item.side === 'deal') {
      const take = item.dir === 'in', by = form.elements.by.value === 'rate';
      const name = (id, text) => { $('#' + id).textContent = text; };
      name('with-customer', take ? T('به مشتری می‌دهم') : T('از مشتری می‌گیرم')); name('with-partner', take ? T('از همکار می‌گیرم') : T('به همکار می‌دهم'));
      name('city1', T('شهر {0} (اختیاری)', cur(item.cur))); name('city2', T('شهر {0} (اختیاری)', cur(item.cur2)));
      if (error) { $('#sum').innerHTML = line(T('سود'), '—'); return; }
      const next = copy(), n = +form.dataset.n || +form.dataset.new;
      next.trades = next.trades.filter(t => t.n !== n).concat(Object.assign(item, { n }));
      const t = L.compute(next).rows.find(x => x.n === n);
      $('#sum').innerHTML = (by ? line($('#with-customer').textContent, money(item.amount2, item.cur2)) + line($('#with-partner').textContent, money(item.amount3, item.cur2)) : '') +
        line(T('سود'), `${signed(t.gain)} ${unit(item.cur2)}`) + (t.gain && t.profit !== null ? line(T('سود به تومان'), `≈ ${money(t.profit)}`) : '');
      return;
    }
    if (error) { $('#sum').innerHTML = line(T('نرخ تبدیل'), '—'); return; }
    const next = copy(), n = +form.dataset.n || +form.dataset.new;
    next.trades = next.trades.filter(t => t.n !== n).concat(Object.assign(item, { n }));
    const c = L.compute(next), t = c.rows.find(x => x.n === n), alike = item.cur === item.cur2, up = item.amount2 >= item.amount;
    // The dearer currency is the one counted by ones, as people quote it.
    const one = (a, b, r) => `${money(1, a)} = <span class="num">${exact(r)}</span> ${unit(b)}`;
    $('#sum').innerHTML = (alike ? line(T('تفاوت'), `${signed(item.amount2 - item.amount)} ${unit(item.cur)}`) : line(T('نرخ تبدیل'), up ? one(item.cur, item.cur2, item.amount2 / item.amount) : one(item.cur2, item.cur, item.amount / item.amount2))) + (staff ? '' :
      line(T('سود'), alike && t.profit === null ? '—' : t.profit === null ? T('نرخ خرید معلوم نیست') : !alike && !item.rate ? T('بعد از فروش {0} معلوم می‌شود', cur(item.cur2)) : `${signed(t.profit)} ${T('تومان')}`) +
      [...new Set([item.cur, item.cur2])].map(id => line(T('صندوق {0} بعد از ثبت', cur(id)), num(c.cash[id].qty, c.cash[id].qty < 0 ? 'bad' : ''))).join(''));
  }

  function saveSwap(form) {
    const { error, item } = readSwap(form), old = +form.dataset.n, n = old || +form.dataset.new, say = s => { form.querySelector('.error').textContent = s; };
    say(error);
    if (error) return;
    if (picked === 'wait') { say(T('عکس هنوز آماده نشده؛ چند لحظه بعد دوباره بزنید.')); return; }
    const next = copy(), at = next.trades.findIndex(x => x.n === n);
    if (old && at < 0) { say(T('این مورد دیگر وجود ندارد.')); return; }
    extras(item, next.trades[at]);
    if (at >= 0) L.moveReceipts(next, next.trades[at], item);
    if (at >= 0) next.trades[at] = Object.assign(item, { n }); else { next.seq = n; next.trades.push(Object.assign(item, { n })); }
    if (commit(next)) { savePicture(item); dialog.close(); render(true); savedWith(T('ذخیره شد'), 'trade', item); }
  }

  /* ---------- the user's own accounts ---------- */

  // Those in use, the last used first; before there is one, a name to begin with.
  const bankNames = () => { const seen = new Map(); newest(state.moves).forEach(m => { const k = L.nameKey(m.bank); if (k && !seen.has(k)) seen.set(k, m.bank); }); return seen.size ? [...seen.values()] : [T('بلو بانک')]; };
  function bankField(v, none) {
    const l = bankNames();
    if (v && !l.some(b => L.nameKey(b) === L.nameKey(v))) l.push(v);
    return none ? `<label class="field"><span>${T('از کدام حساب شخصی')}</span><select name="bank">${options(l.map(b => [esc(b), esc(b)]).concat([['', T('هیچ‌کدام؛ فقط شمرده شود')]]), esc(v))}</select></label>` : `${field(T('کدام حساب'), 'bank', v || l[0], 'list="banks" maxlength="40"')}<datalist id="banks">${l.map(b => `<option value="${esc(b)}">`).join('')}</datalist>`;
  }
  function openOwn(item, preset) {
    const x = item || { dir: (preset && preset.dir) || 'own-in', date: L.today(), cur: 'IRT', note: '', bank: (preset && preset.bank) || '' };
    show(`<form novalidate data-kind="own" data-n="${item ? item.n : ''}" data-new="${item ? '' : newN()}">${titleBar(item ? T('ویرایش {0}', T('حساب شخصی')) : T('ثبت تازه'))}${item ? '' : seg('kind', Object.entries(kinds()), 'own', 'tabs')}
      ${seg('dir', [['own-in', T('پول آمد')], ['own-out', T('پول رفت')]], x.dir)}<p class="muted small">${T('این پول خودتان است و به صندوق و سود صرافی کاری ندارد. خرج روزانه را در «هزینه» بنویسید؛ خودش از این حساب کم می‌شود.')}</p>
      ${field(T('مبلغ'), 'amount', exact(x.amount), N)}${seg('cur', L.ALL_IDS.map(id => [id, label(id)]), x.cur, 'grid')}${bankField(x.bank)}
      ${field(T('بابت'), 'note', x.note, 'maxlength="200"')}${photoField(item)}${dateFields(x.date, T('تاریخ'))}<p class="error" role="alert"></p>
      <div class="actions"><button class="btn primary">${T('ذخیره')}</button>${item ? btn('delete', T('حذف'), { cls: 'danger', attrs: `data-kind="move" data-n="${item.n}"` }) : ''}</div></form>`);
    if (!item) dialog.querySelector('[name=amount]').focus();
  }
  function saveOwn(form) {
    const f = new FormData(form), n = +form.dataset.n, amount = amt(f.get('amount'), f.get('cur')), bank = L.cleanName(f.get('bank')), day = readDate(f), say = s => { form.querySelector('.error').textContent = s; };
    const error = !(amount > 0) ? T('مقدار را با عدد بیشتر از صفر بنویسید.') : !bank ? T('نام حساب را بنویسید.') : !day ? T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.') : picked === 'wait' ? T('عکس هنوز آماده نشده؛ چند لحظه بعد دوباره بزنید.') : '';
    say(error);
    if (error) return;
    const next = copy(), at = next.moves.findIndex(m => m.n === n);
    if (n && at < 0) { say(T('این مورد دیگر وجود ندارد.')); return; }
    const item = { date: day, note: f.get('note').trim(), cur: f.get('cur'), amount, place: '', dir: f.get('dir'), personal: true, bank, fix: at >= 0 && next.moves[at].fix === true };
    extras(item, next.moves[at]);
    if (n) next.moves[at] = Object.assign(item, { n }); else { next.seq = +form.dataset.new; next.moves.push(Object.assign(item, { n: next.seq })); }
    if (commit(next)) { savePicture(item); dialog.close(); render(true); toast(T('ذخیره شد')); }
  }
  // The balance as the bank shows it: the gap to what is written here becomes one entry.
  function openOwnSet(bank) {
    show(`<form novalidate data-kind="own-set" data-new="${newN()}">${titleBar(T('موجودی الان'))}<p class="muted">${T('موجودی‌ای را که الان در حسابتان هست بنویسید. از این به بعد خرج‌ها از آن کم و پول‌هایی که می‌آید به آن اضافه می‌شود.')}</p>
      ${bankField(bank)}${field(T('موجودی الان'), 'amount', '', N)}${seg('cur', L.ALL_IDS.map(id => [id, label(id)]), 'IRT', 'grid')}<p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('ذخیره')}</button></div></form>`);
    dialog.querySelector('[name=amount]').focus();
  }
  function saveOwnSet(form) {
    const f = new FormData(form), amount = f.get('amount').trim() ? amt(f.get('amount'), f.get('cur')) : NaN, bank = L.cleanName(f.get('bank')), id = f.get('cur'), acc = L.ownAccounts(state).find(a => a.key === L.nameKey(bank)), gap = Math.round((amount - ((acc && acc.cur[id]) || 0)) * 1e6) / 1e6;
    form.querySelector('.error').textContent = !(amount >= 0) ? T('موجودی را با عدد بنویسید.') : !bank ? T('نام حساب را بنویسید.') : '';
    if (!(amount >= 0) || !bank) return;
    if (!gap) { dialog.close(); toast(T('موجودی درست بود')); return; }
    const next = copy(), n = +form.dataset.new;
    next.seq = n; next.moves.push({ n, date: L.today(), note: acc && acc.cur[id] !== undefined ? T('اصلاح موجودی') : T('موجودی اول'), cur: id, amount: Math.abs(gap), place: '', dir: gap > 0 ? 'own-in' : 'own-out', personal: true, bank, fix: true, photo: '', by: '', hidden: false });
    if (commit(next)) { dialog.close(); render(true); toast(T('ذخیره شد')); }
  }

  /* An expense is a move out of a box. The buttons write what it was for: words used before
     come first, most used at the front. */
  function openExpense(item, preset) {
    const past = L.expenses(L.compute(state), '0000', '9999'), last = newest(past.list)[0];
    const x = item || { date: L.today(), cur: last ? last.cur : 'IRT', note: '', personal: preset && preset.bank !== undefined ? true : last ? last.personal : true, bank: (preset && preset.bank) || bankNames()[0] }, seen = new Map();
    // A button also picks work or personal: as it was used before, or what is plain from the word.
    past.kinds.filter(k => k.key).sort((a, b) => b.count - a.count).map(k => [k.name, k.personal ? '1' : '']).concat([[T('غذا'), '1'], [T('کرایه و بنزین')], [T('خرید خانه'), '1'], [T('اجاره')], [T('قبض و اینترنت')], [T('حقوق'), ''], [T('کارمزد بانک'), '']]).forEach(k => { if (!seen.has(L.nameKey(k[0]))) seen.set(L.nameKey(k[0]), k); });
    show(`<form novalidate data-kind="move" data-n="${item ? item.n : ''}" data-new="${item ? '' : newN()}">${titleBar(item ? T('ویرایش {0}', T('هزینه')) : T('ثبت تازه'))}${item ? '' : seg('kind', Object.entries(kinds()), 'expense', 'tabs')}<input type="hidden" name="dir" value="expense">
      ${seg('personal', [['1', T('خرج شخصی')], ['', T('خرج کار')]], x.personal ? '1' : '')}<p class="muted small">${T('خرج شخصی از حساب شخصی خودتان کم می‌شود، نه از صندوق و سود. خرج کار از صندوق و سود کم می‌شود.')}</p>
      <div id="bank">${bankField(x.bank || '', true)}</div>
      ${field(T('مبلغ'), 'amount', exact(x.amount), N)}${seg('cur', L.ALL_IDS.map(id => [id, label(id)]), x.cur, 'grid')}
      ${field(T('بابت'), 'note', x.note, 'maxlength="200"')}<div class="chips">${Array.from(seen.values()).slice(0, 8).map(([n, p]) => `<button type="button" class="btn" data-act="fill"${p === undefined ? '' : ` data-personal="${p}"`}>${esc(n)}</button>`).join('')}</div>
      ${dateFields(x.date, T('تاریخ'))}${extra(item && { place: item.place, photo: item.photo }, `<div id="where">${city(T('شهر (اختیاری)'), 'place', x.place)}${places()}</div>${photoField(item)}`, T('شهر و عکس'))}<p class="error" role="alert"></p>
      <div class="actions"><button class="btn primary">${T('ذخیره')}</button>${item ? btn('delete', T('حذف'), { cls: 'danger', attrs: `data-kind="move" data-n="${item.n}"` }) : ''}</div></form>`);
    showWhere();
    if (!item) dialog.querySelector('[name=amount]').focus();
  }

  const sides = both => [['buy', T('خرید')], ['sell', T('فروش')]].concat(both && !staff ? [['both', T('خرید و فروش')]] : []);

  // Whether amounts are written in the currency or as a sum of toman. The last choice is kept.
  const unitSeg = v => seg('unit', [['cur', '<span class="unit-name"></span>'], ['toman', T('به تومان')]], v || (pref(UNIT) === 'toman' ? 'toman' : 'cur'));
  function paintUnit(form) {
    const id = form.querySelector('[name=cur]:checked').value, toman = form.querySelector('[name=unit]:checked').value === 'toman';
    form.querySelector('.unit-name').textContent = T('به {0}', unit(id));
    form.querySelectorAll('.unit').forEach(x => { x.textContent = `${T('مقدار')} (${toman ? T('تومان') : unit(id)})`; });
  }
  // A profit in toman, and the same in the currency at what one of it cost.
  function gainText(p, t, id) {
    const cost = (t.total - p) / t.amount;
    return `${signed(whole(p))} ${T('تومان')}${cost > 0 && p ? ` <span class="small muted">≈ ${money(p / cost, id)}</span>` : ''}`;
  }

  /* ---------- one currency sold, another bought with its money ---------- */

  // Both halves at once. They are saved as an ordinary sale and an ordinary purchase tied to it.
  function openRound(preset) {
    const was = (() => { try { return JSON.parse(pref(ROUND)) || {}; } catch (e) { return {}; } })(), ok = id => L.CUR_IDS.includes(id), a = ok(was.a) ? was.a : 'TRY', b = ok(was.b) && was.b !== a ? was.b : a === 'USD' ? 'TRY' : 'USD', pick = (name, v) => `<select name="${name}">${options(L.CUR_IDS.map(id => [id, label(id)]), v)}</select>`;
    shots = new Map();
    show(`<form novalidate data-kind="round" data-new="${newN()}">${titleBar(T('خرید و فروش در مقابل'))}
      <fieldset class="sale"><legend>${T('فروختم')}</legend><label class="field"><span>${T('چه ارزی')}</span>${pick('cur', a)}</label>${seg('by', [['cur', '<span id="by-cur"></span>'], ['toman', T('به تومان')]], was.by === 'toman' ? 'toman' : 'cur')}
        <div class="pair">${field('<span id="amount-label"></span>', 'amount', '', N)}${field(T('نرخ فروش (تومان)'), 'rate', '', N)}</div>${field(T('به چه کسی'), 'customer', (preset || {}).customer, 'list="names" maxlength="80"')}${check('settled', T('تسویه شد'), false)}<output class="small" id="sold"></output>${moreBox('')}</fieldset>
      <fieldset class="sale"><legend>${T('در مقابلش خریدم')}</legend><label class="field"><span>${T('چه ارزی')}</span>${pick('cur2', b)}</label>
        <div class="pair">${field('<span id="amount2-label"></span>', 'amount2', '', N)}${field(T('نرخ خرید (تومان)'), 'rate2', '', N)}</div>${field(T('از چه کسی'), 'customer2', '', 'list="names" maxlength="80"')}${check('settled2', T('تسویه شد'), false)}<output class="small" id="bought"></output>${moreBox('2')}</fieldset>
      ${field('<span id="par-label"></span>', 'par', '', N)}<p class="small muted" id="par-from"></p><div class="sum" id="sum"></div>
      ${whenSeg('when')}${dateFields(L.today(), T('تاریخ'))}${places()}<input type="file" id="shot-file" accept="image/*" hidden><p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('ذخیره')}</button></div></form>`);
    previewRound(); dialog.querySelector('[name=amount]').focus();
  }
  // An amount left empty on the second half is all the toman of the first.
  function readRound(form) {
    const f = new FormData(form), get = n => (f.get(n).trim() ? L.parseNum(f.get(n), lang) : 0), [rate, rate2, par] = ['rate', 'rate2', 'par'].map(get), a = f.get('cur'), b = f.get('cur2'), day = readDate(f), n = +form.dataset.new, inToman = f.get('by') === 'toman', amount = L.wholeOf(get('amount'), inToman ? 'IRT' : a), amount2 = L.wholeOf(get('amount2'), b);
    const error = a === b ? T('دو ارز باید فرق داشته باشند.') : !(amount > 0) || !(amount2 >= 0) ? T('مقدار را با عدد بیشتر از صفر بنویسید.') : !(rate > 0) || !(rate2 > 0) ? T('نرخ را با عدد بیشتر از صفر بنویسید.') : !(par >= 0) ? T('ریت بازار باید عدد باشد.') : !day ? T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.') : '';
    if (error) return { error, a, b, rate, rate2 };
    const same = { date: day, photo: '', by: '' }, sale = Object.assign({ n }, same, { side: 'sell', cur: a, rate, amount: inToman ? L.amountFor(amount, rate, a) : amount, toman: inToman ? amount : 0, customer: L.cleanName(f.get('customer')), settled: !!f.get('settled'), lot: 0 }, extraOf(f, '')), all = L.tomanOf(sale);
    const buy = Object.assign({ n: n + 1 }, same, { side: 'buy', cur: b, rate: rate2, amount: amount2 || L.amountFor(all, rate2, b), toman: amount2 ? 0 : all, customer: L.cleanName(f.get('customer2')), settled: !!f.get('settled2'), lot: 0, back: n, par }, extraOf(f, '2'));
    const lack = laterThan(sale, f, 'when') || laterThan(buy, f, 'when');
    return { error: sale.amount > 0 && buy.amount > 0 ? lack : T('مقدار را با عدد بیشتر از صفر بنویسید.'), a, b, rate, rate2, sale, buy };
  }
  function previewRound() {
    const form = dialog.querySelector('form'), say = (q, s) => { $(q).textContent = s; }, f = form.elements;
    paintWhen(form);
    let x = readRound(form);
    say('#by-cur', T('به {0}', unit(x.a))); say('#amount-label', `${T('مقدار')} (${form.querySelector('[name=by]:checked').value === 'toman' ? T('تومان') : unit(x.a)})`); say('#amount2-label', `${T('مقدار')} (${unit(x.b)})`);
    // Which of the two is quoted in the other follows from the rates, or from today's.
    const day0 = readDate(new FormData(form)) || L.today();
    const dear = (x.rate2 || state.rates[x.b] || 0) >= (x.rate || state.rates[x.a] || 0), base = dear ? x.b : x.a, quote = dear ? x.a : x.b, m = x.a === x.b ? { rate: 0 } : L.market(state, base, quote, day0, Date.now()), own = L.market(state, base, quote, day0);
    say('#par-label', T('ریت بازار: ۱ {0} چند {1}؟', cur(base), cur(quote)));
    if (!f.par.value || f.par.dataset.auto === f.par.value) { f.par.value = m.rate ? exact(m.rate) : ''; f.par.dataset.auto = f.par.value; x = readRound(form); }
    say('#par-from', f.par.value && f.par.dataset.auto === f.par.value ? (m.live ? T('ریت زنده بازار، ساعت {0}.', clock(state.crossAt)) + (own.own ? ' ' + T('آخرین ریت خودتان {0} بود.', fmt(own.rate)) : '') : m.own ? T('از آخرین معامله ریت خودتان. اگر امروز فرق دارد، درستش کنید.') : T('از نرخ تومانی امروز دو ارز. اگر ریت دقیق را می‌دانید، همان را بنویسید.')) : '');
    f.amount2.placeholder = x.sale && !f.amount2.value ? exact(x.buy.amount) : T('خالی یعنی با همه پولش');
    say('#sold', x.sale ? `${plainMoney(x.sale.amount, x.a)} = ${plainMoney(L.tomanOf(x.sale), 'IRT')}` : ''); say('#bought', x.buy ? `${plainMoney(x.buy.amount, x.b)} = ${plainMoney(L.tomanOf(x.buy), 'IRT')}` : '');
    if (!x.sale) { $('#sum').innerHTML = `<div><span class="muted">${T('سود')}</span><b>—</b></div>`; return; }
    const left = L.tomanOf(x.sale) - L.tomanOf(x.buy), line = (a, b) => `<div class="small"><span class="muted">${a}</span><span>${b}</span></div>`;
    $('#sum').innerHTML = roundLines(L.round(x.sale, x.buy)) + (Math.abs(left) >= 1 ? line(left > 0 ? T('از پول فروش ماند') : T('بیشتر از پول فروش خریدم'), money(Math.abs(left))) : '');
  }
  function saveRound(form) {
    const x = readRound(form), say = s => { form.querySelector('.error').textContent = s; };
    say(x.error);
    if (x.error) return;
    const slip = oddRate(form, x.a, x.rate) || oddRate(form, x.b, x.rate2);
    if (slip) { say(slip); return; }
    const g = L.round(x.sale, x.buy), key = `${g.eff} ${g.par}`;
    if (g.par && (g.eff > g.par * 1.15 || g.eff < g.par / 1.15) && form.dataset.far !== key) { form.dataset.far = key; say(T('ریت {0} با {1} خیلی فرق دارد. اگر درست است، دوباره ذخیره را بزنید.', fmt(g.eff), fmt(g.par))); return; }
    const pictures = [];
    if (['', '2'].some(k => shots.get(k) === 'wait')) { say(T('عکس هنوز آماده نشده؛ چند لحظه بعد دوباره بزنید.')); return; }
    [[x.sale, ''], [x.buy, '2']].forEach(([item, k]) => { const blob = shots.get(k); if (blob) { item.photo = newN().toString(36) + (k || '1') + Math.random().toString(36).slice(2, 10); pictures.push([item.photo, blob]); } });
    const next = copy(); next.trades.push(x.sale, x.buy); next.seq = x.buy.n;
    if (!commit(next)) return;
    pictures.forEach(([id, blob]) => S.savePhoto(id, blob).catch(() => toast(T('ثبت شد ولی عکس روی این دستگاه ذخیره نشد.'))));
    pref(ROUND, JSON.stringify({ a: x.a, b: x.b, by: new FormData(form).get('by') })); dialog.close(); render(true); toast(T('ذخیره شد'));
  }

  /* ---------- quick buy and sell ---------- */

  /* One flow for a whole deal, in three steps: what was bought, to whom it was sold (one to ten
     sales), and what was paid and received. It is saved as the ordinary entries it consists of: a
     purchase, sales tied to it (lot) and receipts tied to their trade (with). Nothing is left out
     that the separate forms ask for; the rarer fields are folded away. */
  const STEPS = () => [T('خرید'), T('فروش'), T('دریافت و پرداخت')];
  let shots = new Map(), shotKey = '', draft = null;
  const moreBox = k => `<details class="more"><summary>${T('رسید، شهر، عکس، توضیح')}</summary><div class="pair">${field(T('۴ رقم آخر رسید'), 'ref' + k, '', 'class="n" inputmode="numeric" maxlength="4"')}${city(T('شهر'), 'place' + k, '')}</div>${field(T('توضیح'), 'note' + k, '', 'maxlength="200"')}<div class="shot" data-k="${k}"><img alt="" hidden>${btn('shot-pick', T('عکس رسید'), { icon: 'photo' })}${btn('shot-off', T('برداشتن عکس'), { cls: 'danger', attrs: 'hidden' })}<span class="small muted" role="status"></span></div></details>`;
  const nameField = (title, name, side, v) => `${field(title, name, v, 'list="names" maxlength="80"')}<div class="chips recent" data-for="${name}" data-side="${side}"></div>`;
  const saleBox = i => `<fieldset class="sale" data-i="${i}"><legend><span class="sale-name"></span></legend>
      <div class="pair">${field('<span class="unit"></span>', 'amount' + i, '', N)}${field(T('نرخ فروش (تومان)'), 'rate' + i, '', N)}</div><output class="words" data-of="amount${i}"></output>
      ${nameField(T('به چه کسی فروختم'), 'customer' + i, 'sell', '')}${whenSeg('when' + i)}${moreBox(i)}
      <output class="result small"></output>${btn('sale-off', T('برداشتن این فروش'), { cls: 'danger' })}</fieldset>`;

  function openPair(preset) {
    const x = Object.assign({ cur: pref(QUICK) }, preset);
    if (!L.CUR_IDS.includes(x.cur)) x.cur = 'USD';
    shots = new Map(); draft = null;
    show(`<form novalidate class="flow" data-kind="pair" data-step="1" data-new="${newN()}">${titleBar(T('خرید و فروش سریع'))}
      <div class="steps">${STEPS().map((s, i) => `<button type="button" data-act="flow-go" data-n="${i + 1}"><i>${fmt(i + 1)}</i>${s}</button>`).join('')}</div>
      <section data-page="1">${seg('cur', L.CUR_IDS.map(id => [id, label(id)]), x.cur, 'grid')}${unitSeg(x.unit)}
        <div class="pair">${field('<span class="unit"></span>', 'amount', exact(x.amount), N)}${field(T('نرخ خرید (تومان)'), 'rate', exact(x.rate), N)}</div><output class="words" data-of="amount"></output><div class="chips" id="last-rate"></div>${goldHelp()}
        ${nameField(T('از چه کسی خریدم'), 'customer', 'buy', x.customer)}${whenSeg('when')}${moreBox('')}
        <details class="more"><summary>${T('تاریخ')}: <span id="flow-day"></span></summary>${dateFields(L.today(), T('تاریخ'))}</details></section>
      <section data-page="2" hidden><div id="sales" class="stack">${saleBox(2)}</div><div>${btn('sale-add', T('فروش دیگر از همین خرید'), { icon: 'plus' })}</div><div class="sum" id="sum"></div></section>
      <section data-page="3" hidden><div class="actions">${btn('pay-all', T('همه پرداخت شد'), { icon: 'check' })}${btn('pay-none', T('هیچ‌کدام، بعداً'))}</div><div id="pays" class="stack"></div></section>
      ${places()}<input type="file" id="shot-file" accept="image/*" hidden><p class="error" role="alert"></p>
      <footer class="flowbar"><div id="live" class="small"></div><div class="actions">${btn('flow-back', T('قبلی'))}<button class="btn primary"></button>${btn('flow-save', T('پرداخت بعداً'))}</div></footer></form>`);
    previewPair(); showGold(); flowPage(1);
    dialog.querySelector('[name=amount]').focus();
  }

  // A sum of toman in words, so that a missing or extra zero is seen at once.
  function inWords(x) {
    const parts = [[1e9, T('میلیارد')], [1e6, T('میلیون')], [1e3, T('هزار')]], out = [];
    let left = Math.round(x);
    parts.forEach(([size, name]) => { const n = Math.floor(left / size); if (n) out.push(`${fmt(n)} ${name}`); left -= n * size; });
    if (left) out.push(fmt(left));
    return `${out.join(lang === 'tr' ? ' ' : ' و ')} ${T('تومان')}`;
  }

  // An amount left empty takes what the other sales leave of the purchase, in the unit written.
  function readPair(form) {
    const f = new FormData(form), get = n => (String(f.get(n)).trim() ? L.parseNum(f.get(n), lang) : null), id = f.get('cur'), toman = f.get('unit') === 'toman', day = readDate(f), n = +form.dataset.new;
    const boxes = [...form.querySelectorAll('.sale[data-i]')], size = k => { const v = get('amount' + k); return v === null ? v : L.wholeOf(v, toman ? 'IRT' : id); }, written = size(''), rate = get('rate'), sales = boxes.map(b => ({ i: b.dataset.i, written: size(b.dataset.i), rate: get('rate' + b.dataset.i) }));
    const empty = sales.filter(s => s.written === null), rest = Math.round(((written || 0) - sales.reduce((a, s) => a + (s.written || 0), 0)) * 1e6) / 1e6;
    if (empty.length === 1) empty[0].written = rest;
    const make = (side, k, w, r, i, lot) => Object.assign({ n: n + k, date: day, cur: id, photo: '', by: '', side, rate: r, amount: toman ? L.amountFor(w, r, id) : w, toman: toman ? w : 0, customer: L.cleanName(f.get('customer' + i)), settled: false, lot, due: readDue(f, 'when' + i, day) }, extraOf(f, i));
    const good = (w, r) => w > 0 && r > 0 && (!toman || L.amountFor(w, r, id) > 0);
    const amountError = T('مقدار را با عدد بیشتر از صفر بنویسید.'), rateError = T('نرخ را با عدد بیشتر از صفر بنویسید.');
    const first = !(written > 0) ? amountError : !(rate > 0) ? rateError : !good(written, rate) ? amountError : !day ? T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.') : readDue(f, 'when', day) && !L.cleanName(f.get('customer')) ? NEED_NAME() : '';
    const second = sales.some(s => !(s.rate > 0)) ? rateError : empty.length > 1 ? T('فقط مقدار یکی از فروش‌ها می‌تواند خالی بماند.') : empty.length && !(rest > 0) ? T('فروش‌های دیگر همه خرید را گرفته‌اند؛ برای این فروش چیزی نمی‌ماند.') : sales.some(s => !good(s.written, s.rate)) ? amountError : sales.some(s => readDue(f, 'when' + s.i, day) && !L.cleanName(f.get('customer' + s.i))) ? NEED_NAME() : '';
    const error = first || second, buy = first ? null : make('buy', 0, written, rate, '', 0);
    return { first, second, error, id, day, buy, keys: [''].concat(sales.map(s => s.i)), rest: empty.length === 1 && rest > 0 ? { i: empty[0].i, rest } : null, trades: error ? [] : [buy].concat(sales.map((s, k) => make('sell', k + 1, s.written, s.rate, s.i, n))) };
  }
  const extraOf = (f, k) => ({ ref: L.toLatinDigits(f.get('ref' + k) || '').replace(/\D/g, '').slice(0, 4), place: L.cleanName(f.get('place' + k) || ''), note: (f.get('note' + k) || '').trim() });
  function withPair({ trades }, receipts) { const next = copy(); next.trades.push(...trades); next.receipts.push(...(receipts || [])); next.seq = Math.max(...trades.concat(receipts || []).map(x => x.n)); return next; }

  /* The two halves of each trade: the currency and the toman. What is marked as done becomes a
     receipt. Someone without a name has no account, so there is nothing to mark. */
  const legsOf = (t, i) => ['cur', 'irt'].map(h => ({ key: `-${i || 'b'}-${h}`, t, cur: h === 'cur' ? t.cur : 'IRT', full: h === 'cur' ? t.amount : L.tomanOf(t), dir: (t.side === 'buy') === (h === 'cur') ? 'in' : 'out' }));
  function paintPays(x) {
    const box = $('#pays'), named = x.trades.map((t, k) => ({ t, i: x.keys[k] })).filter(p => p.t.customer && !p.t.due), ids = new Set(named.map(p => 'p' + p.i));
    box.querySelectorAll('.party').forEach(p => { if (!ids.has(p.dataset.p)) p.remove(); });
    named.forEach(({ t, i }) => {
      let p = box.querySelector(`[data-p="p${i}"]`);
      if (!p) {
        box.insertAdjacentHTML('beforeend', `<fieldset class="sale party" data-p="p${i}"><legend></legend>${legsOf(t, i).map(l => `<div class="leg" data-k="${l.key}"><b></b>${seg('pay' + l.key, [['', T('بعداً')], ['all', T('کامل')], ['part', T('بخشی')]], '')}<div class="part" hidden>${field(T('چقدر؟'), 'sum' + l.key, '', N)}<output class="words" data-of="sum${l.key}"></output></div><div class="done" hidden>${moreBox(l.key)}</div></div>`).join('')}<output class="result small"></output></fieldset>`);
        p = box.lastElementChild;
      }
      p.querySelector('legend').textContent = `${t.side === 'buy' ? T('فروشنده') : T('خریدار')}: ${t.customer}`;
      legsOf(t, i).forEach(l => {
        const leg = p.querySelector(`[data-k="${l.key}"]`), v = leg.querySelector('.seg input:checked').value;
        leg.querySelector('b').innerHTML = T(l.dir === 'in' ? '{0} گرفتم' : '{0} دادم', money(l.full, l.cur));
        leg.querySelector('.part').hidden = v !== 'part'; leg.querySelector('.done').hidden = !v;
      });
    });
    // Everyone in the order of the trades, whenever their name was written.
    named.forEach(({ i }) => box.append(box.querySelector(`[data-p="p${i}"]`)));
    const bare = x.trades.filter(t => !t.customer).length, later = x.trades.some(t => t.due);
    let hint = box.parentNode.querySelector('.bare');
    if (!hint) { hint = document.createElement('p'); hint.className = 'bare muted small'; box.after(hint); }
    hint.textContent = [bare ? T('طرفی که نامش را ننوشته‌اید، نقدی و تسویه حساب می‌شود.') : '', later ? T('دریافت و پرداخت معامله فردایی را هر وقت انجام شد، از صفحه خانه ثبت کنید.') : ''].filter(Boolean).join(' ');
    box.parentNode.querySelector('.actions').hidden = !named.length;
  }
  function readPays(form, x) {
    const f = new FormData(form), receipts = [], keys = [];
    let error = '', n = x.trades[x.trades.length - 1].n;
    x.trades.forEach((t, k) => { if (t.customer && !t.due) legsOf(t, x.keys[k]).forEach(l => {
      const v = f.get('pay' + l.key);
      if (!v) return;
      const amount = v === 'all' ? l.full : amt(f.get('sum' + l.key), l.cur);
      if (!(amount > 0)) { error = T('بنویسید چقدر از {0} پرداخت شد.', `${fmt(l.full)} ${unit(l.cur)}`); return; }
      receipts.push(Object.assign({ n: ++n, date: t.date, customer: t.customer, dir: l.dir, cur: l.cur, amount, photo: '', by: '', with: t.n }, extraOf(f, l.key))); keys.push(l.key);
    }); });
    return { error, receipts, keys };
  }

  // Names used lately on this side of a trade in this currency, and the last rate paid for it.
  function paintHints(form, id) {
    if (form.dataset.hints === id) return;
    form.dataset.hints = id;
    const past = newest(state.trades), last = past.find(t => t.side === 'buy' && t.cur === id);
    $('#last-rate').innerHTML = last ? `<button type="button" class="btn" data-act="fill-rate" data-v="${last.rate}">${T('آخرین نرخ خرید')}: ${fmt(last.rate)}</button>` : '';
    form.querySelectorAll('.recent').forEach(b => {
      const seen = new Map(), use = list => list.forEach(t => { const k = L.nameKey(t.customer); if (k && !seen.has(k) && seen.size < 4) seen.set(k, t.customer); });
      use(past.filter(t => t.side === b.dataset.side && t.cur === id)); use(past.filter(t => t.side === b.dataset.side));
      b.innerHTML = [...seen.values()].map(n => `<button type="button" class="btn" data-act="fill-name">${esc(n)}</button>`).join('');
    });
  }

  function previewPair() {
    const form = dialog.querySelector('form'), x = readPair(form), boxes = [...form.querySelectorAll('.sale[data-i]')], step = +form.dataset.step, line = (name, value) => `<div><span class="muted">${name}</span><b>${value}</b></div>`, live = $('#live');
    // A sale is for the same day as the purchase until something else is chosen for it.
    const due = form.querySelector('[name=when]:checked').value;
    let moved = false;
    boxes.forEach(b => { const i = b.querySelector(`.when [value="${due}"]`); if (!b.dataset.own && !i.checked) { i.checked = true; moved = true; } });
    if (moved) { previewPair(); return; }
    paintUnit(form); paintHints(form, x.id);
    const toman = form.querySelector('[name=unit]:checked').value === 'toman';
    form.querySelectorAll('.words').forEach(o => { const name = o.dataset.of, v = L.parseNum(form.elements[name].value, lang); o.textContent = v >= 1000 && (name.startsWith('sum') ? name.endsWith('irt') : toman) ? inWords(v) : ''; });
    $('#flow-day').textContent = x.day ? dayName(x.day) : '—';
    boxes.forEach((b, i) => {
      b.querySelector('.sale-name').textContent = boxes.length > 1 ? T('فروش {0}', fmt(i + 1)) : T('فروش');
      b.querySelector('[data-act=sale-off]').hidden = boxes.length < 2; b.querySelector('.result').innerHTML = '';
      b.querySelector('.n').placeholder = x.rest && x.rest.i === b.dataset.i ? exact(x.rest.rest) : T('خالی یعنی بقیه');
    });
    live.innerHTML = x.first ? '' : `${T('خرید')}: <b>${money(x.buy.amount, x.id)}</b> = <b>${money(L.tomanOf(x.buy))}</b>`;
    if (x.error) { $('#sum').innerHTML = line(T('سود'), '—'); return; }
    paintPays(x);
    const pays = readPays(form, x), next = withPair(x, pays.receipts), c = L.compute(next), row = n => c.rows.find(t => t.n === n), id = x.id, buy = row(x.buy.n), sells = x.trades.slice(1).map(t => row(t.n));
    sells.forEach((t, i) => { boxes[i].querySelector('.result').innerHTML = `${money(t.amount, id)} = ${money(t.total)}<br>${T('سود')} ${gainText(t.profit, t, id)}`; });
    const sold = sells.reduce((a, t) => a + t.amount, 0), left = Math.round((buy.amount - sold) * 1000) / 1000, p = sells.reduce((a, t) => a + t.profit, 0), unitCost = buy.total / buy.amount;
    $('#sum').innerHTML = line(T('خرید'), `${money(buy.amount, id)} = ${money(buy.total)}`) + line(T('فروش'), `${money(sold, id)} = ${money(sells.reduce((a, t) => a + t.total, 0))}`) +
      line(T('سود به تومان'), `${signed(whole(p))} ${T('تومان')}`) + line(T('سود به {0}', unit(id)), `${signed(tidy(p / unitCost, id))} ${unit(id)}`) +
      (left > 0 ? line(T('مانده از این خرید'), money(left, id)) : '') + (left > 0 && x.buy.toman ? `<p class="small muted">${T('سود تومانی و ارزی یک سود است به دو زبان؛ با هم جمع نمی‌شوند.')}</p>` : '') +
      (left < 0 ? `<p class="notice">${T('{0} بیشتر از این خرید فروخته‌اید؛ بقیه از خریدهای دیگر حساب شد.', money(-left, id))}</p>` : '');
    if (step > 1) live.innerHTML = `${T('سود')}: ${gainText(p, { total: unitCost + p, amount: 1 }, id)}`;
    // What stays open of this deal with each of them, and whether it is past their credit.
    x.trades.forEach((t, k) => {
      const box = form.querySelector(`[data-p="p${x.keys[k]}"] .result`);
      if (!box) return;
      const open = legsOf(t, x.keys[k]).map(l => ({ cur: l.cur, x: Math.round((l.dir === 'in' ? 1 : -1) * (l.full - pays.receipts.filter(r => r.with === t.n && r.cur === l.cur).reduce((a, r) => a + r.amount, 0)) * 1000) / 1000 })).filter(o => o.x);
      box.innerHTML = (open.length ? `${T('می‌ماند')}: ${open.map(o => `<span class="${tone(o.x)}">${money(Math.abs(o.x), o.cur)} ${status(o.x)}</span>`).join(' · ')}` : `<span class="good">${T('این معامله با او تسویه است.')}</span>`) + (t.side === 'sell' ? overLimit(next, c, t) : '');
    });
  }

  function flowPage(n) {
    const form = dialog.querySelector('form.flow'), last = n === 3;
    form.dataset.step = n;
    form.querySelectorAll('[data-page]').forEach(s => { s.hidden = +s.dataset.page !== n; });
    form.querySelectorAll('.steps button').forEach(b => { if (+b.dataset.n === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); b.classList.toggle('past', +b.dataset.n < n); });
    form.querySelector('[data-act=flow-back]').hidden = n === 1; form.querySelector('[data-act=flow-save]').hidden = n !== 2;
    form.querySelector('.flowbar .primary').textContent = last ? T('ثبت همه') : n === 1 ? T('بعدی: فروش') : T('بعدی: پرداخت');
    form.querySelector('.error').textContent = '';
    dialog.scrollTop = 0;
    previewPair();
  }
  // Going back is always possible; going on needs what the steps before it ask for.
  function flowGo(n) {
    const form = dialog.querySelector('form.flow'), x = readPair(form), at = n > 1 && x.first ? 1 : n > 2 && x.second ? 2 : n;
    if (+form.dataset.step !== at) flowPage(at);
    if (at !== n) { form.querySelector('.error').textContent = at === 1 ? x.first : x.second; }
    const blank = [...form.querySelectorAll(`[data-page="${at}"] .n`)].find(i => !i.value && !/^(ref|gw|sum)/.test(i.name) && !(i.name !== 'amount' && i.name.startsWith('amount')));
    if (blank) blank.focus();
    return at === n;
  }
  function savePair(form, now) {
    const step = +form.dataset.step, typed = readPair(form), slip = !typed.first && (oddRate(form, typed.id, typed.buy.rate) || (step > 1 && typed.trades.slice(1).map(t => oddRate(form, typed.id, t.rate, typed.buy.rate)).find(Boolean)));
    if (slip) { form.querySelector('.error').textContent = slip; return; }
    if (step < 3 && !now) { flowGo(step + 1); return; }
    if (!flowGo(now ? 2 : 3)) return;
    const x = readPair(form), say = s => { form.querySelector('.error').textContent = s; };
    if (x.error) { say(x.error); return; }
    const pays = now ? { error: '', receipts: [], keys: [] } : readPays(form, x), all = x.trades.concat(pays.receipts), keys = x.keys.concat(pays.keys), pictures = [];
    if (pays.error) { say(pays.error); return; }
    if (keys.some(k => shots.get(String(k)) === 'wait')) { say(T('عکس هنوز آماده نشده؛ چند لحظه بعد دوباره بزنید.')); return; }
    all.forEach((item, i) => { const blob = shots.get(String(keys[i])); if (blob) { item.photo = newN().toString(36) + i + Math.random().toString(36).slice(2, 10); pictures.push([item.photo, blob]); } });
    if (!commit(withPair(x, pays.receipts))) return;
    pictures.forEach(([id, blob]) => S.savePhoto(id, blob).catch(() => toast(T('ثبت شد ولی عکس روی این دستگاه ذخیره نشد.'))));
    pref(QUICK, x.id); form.dataset.saved = '1'; dialog.close(); render(true);
    const ids = new Set(all.map(i => i.n));
    toast(T('ثبت شد: ۱ خرید، {0} فروش، {1} فیش', fmt(x.trades.length - 1), fmt(pays.receipts.length)), T('برگردان'), () => {
      const next = copy(), out = list => next[list].filter(i => ids.has(i.n)), gone = { trades: out('trades'), receipts: out('receipts') };
      next.trades = next.trades.filter(i => !ids.has(i.n)); next.receipts = next.receipts.filter(i => !ids.has(i.n));
      L.discard(next, gone, '', newN(), L.today());
      if (commit(next)) { render(true); toast(T('برگشت خورد و به سطل زباله رفت')); }
    });
  }

  // Closed half way, by accident or not: what was written can be taken up again.
  function keepDraft() {
    const form = dialog.querySelector('form.flow');
    if (!form || form.dataset.saved || !(form.elements.amount.value || form.elements.customer.value)) return;
    draft = { step: +form.dataset.step, shots, sales: [...form.querySelectorAll('.sale[data-i]')].map(b => b.dataset.i), values: [...form.elements].filter(i => i.name && i.type !== 'file').map(i => [i.name, i.value, i.checked, i.type]) };
    toast(T('ثبت نیمه‌کاره ماند'), T('ادامه'), openDraft);
  }
  function openDraft() {
    const was = draft;
    if (!was) return;
    openPair();
    const form = dialog.querySelector('form.flow'), put = () => was.values.forEach(([name, value, checked, type]) => { if (type === 'radio') { const i = form.querySelector(`[name="${name}"][value="${value}"]`); if (i && checked) i.checked = true; } else if (form.elements[name]) { if (type === 'checkbox') form.elements[name].checked = checked; else form.elements[name].value = value; } });
    $('#sales').innerHTML = was.sales.map(saleBox).join('');
    form.querySelectorAll('.sale[data-i]').forEach(b => { b.dataset.own = '1'; });
    delete form.dataset.hints; put(); previewPair(); put();
    shots = was.shots; shots.forEach((_, k) => paintShot(k));
    flowPage(was.step); showGold();
  }

  function paintShot(k) {
    const box = [...dialog.querySelectorAll('.shot')].find(b => b.dataset.k === k), v = shots.get(k);
    if (!box) return;
    const img = box.querySelector('img');
    box.querySelector('[data-act=shot-off]').hidden = !v || v === 'wait'; box.querySelector('[role=status]').textContent = v === 'wait' ? T('چند لحظه صبر کنید…') : '';
    img.hidden = !v || v === 'wait';
    if (!img.hidden) { const url = URL.createObjectURL(v); img.onload = () => URL.revokeObjectURL(url); img.src = url; }
  }
  async function pickShot(file) {
    const k = shotKey, map = shots, was = map.get(k);
    map.set(k, 'wait'); paintShot(k);
    let bad = false;
    try { map.set(k, await shrink(file)); } catch (e) { bad = true; if (was && was !== 'wait') map.set(k, was); else map.delete(k); }
    if (map !== shots) return;
    paintShot(k);
    if (bad) toast(T('این عکس باز نشد؛ عکس دیگری انتخاب کنید.'));
  }
  const quickButton = (cls, name) => (staff ? '' : `<button type="button" class="btn ${cls}" data-act="quick"${name ? ` data-name="${esc(name)}"` : ''}>${icon(ICON.bolt)}${cls === 'quickcard' ? `<span><b>${T('خرید و فروش سریع')}</b><small>${T('خرید، فروش، دریافت و پرداخت در یک جا')}</small></span>` : T('سریع')}</button>`);

  // Expenses and the like are simply deleted; a trade or a receipt may also just leave the lists.
  const dropButton = (item, kind) => { const at = { cls: 'danger', attrs: `data-kind="${kind}" data-n="${item.n}"` }; return kind === 'move' ? btn('delete', T('حذف'), at) : (partiesOf(item).length ? btn('slip', T('فرستادن فیش'), { icon: 'share', attrs: at.attrs }) : '') + (item.hidden ? btn('unhide', T('برگردان به لیست'), { attrs: at.attrs }) : '') + btn('remove', T('حذف'), at); };
  /* Taking an entry out: off the lists only, with every balance as it was, or away for good. It
     says what each customer's balance would become, so that the choice is an informed one. */
  function askRemove(kind, n) {
    const list = LISTS[kind], x = state[list].find(y => y.n === n);
    if (!x) return;
    const at = `data-kind="${kind}" data-n="${n}"`, people = s => new Map(L.customers(s, L.compute(s).rows).map(p => [p.key, p])), now = people(state), then = people(Object.assign({}, state, { [list]: state[list].filter(y => y.n !== n) }));
    const say = p => (p ? L.ALL_IDS.filter(id => Math.abs(p.cur[id].balance) > 0.005).map(id => `${money(Math.abs(p.cur[id].balance), id)} ${status(p.cur[id].balance)}`).join(' · ') : '') || T('تسویه شده');
    const names = staff ? [] : [...new Set([x.customer, x.partner].map(v => L.nameKey(v)).filter(Boolean))].map(k => `<div class="small"><b>${esc(now.get(k).name)}</b><br><span class="muted">${T('الان')}:</span> ${say(now.get(k))}<br><span class="muted">${T('بعد از حذف کامل')}:</span> ${say(then.get(k))}</div>`).join('');
    const twice = !staff && L.audit(state, L.compute(state), L.customers(state, L.compute(state).rows), L.today()).some(f => f.kind === 'twice' && (f.item.n === n || f.first.n === n));
    show(`<form>${titleBar(T('حذف'))}${twice ? `<p class="notice">${T('این یکی دو بار ثبت شده. اگر تکراری است «حذف کامل» را بزنید؛ با برداشتن از لیست، هنوز در حساب شمرده می‌شود.')}</p>` : ''}${x.hidden ? `<p class="notice">${T('این تراکنش فقط از لیست برداشته شده و هنوز در مانده و صندوق شمرده می‌شود.')}</p>` : `<div class="choice"><b>${T('فقط از لیست بردار')}</b><p class="small muted">${T('دیگر در تراکنش‌ها دیده نمی‌شود، ولی مانده، طلب، بدهی، صندوق و سود عوض نمی‌شود.')}</p>${btn('hide', T('از لیست بردار'), { cls: 'primary', attrs: at })}</div>`}
      <div class="choice"><b>${T('حذف کامل')}</b><p class="small muted">${T('انگار هیچ‌وقت ثبت نشده؛ مانده و صندوق هم عوض می‌شود. تا ۳۰ روز از سطل زباله برمی‌گردد.')}</p>${names}${btn('delete', T('حذف کامل'), { cls: 'danger', attrs: at })}</div></form>`);
  }
  // Marks entries as left out of the lists, or back in them. ids: [kind, n].
  function setHidden(ids, on) {
    const next = copy();
    ids.forEach(([kind, n]) => { const x = next[LISTS[kind]].find(y => y.n === n); if (x) x.hidden = on; });
    if (!commit(next)) return;
    if (dialog.open) dialog.close();
    render(true);
    toast(on ? T('{0} تراکنش از لیست برداشته شد؛ مانده عوض نشد', fmt(ids.length)) : T('برگشت به لیست'), on ? T('برگردان') : '', () => setHidden(ids, false));
  }

  function openForm(kind, item, preset) {
    if (kind === 'old') { openOld(preset); return; }
    if (kind === 'swap' || (item && ['swap', 'deal'].includes(item.side))) { openSwap(item, preset); return; }
    if (kind === 'expense' || (item && item.dir === 'expense')) { openExpense(item, preset); return; }
    if (kind === 'own' || (item && String(item.dir).startsWith('own-'))) { openOwn(item, preset); return; }
    const NAMES = kinds();
    const x = item || Object.assign({ date: L.today(), side: 'buy', dir: 'in', cur: kind === 'trade' ? 'USD' : 'IRT', customer: '' }, preset);
    if (!item && kind === 'move' && !(preset && preset.dir)) x.dir = 'expense';
    const where = city(T('شهر (اختیاری)'), 'place', x.place) + places();
    const curs = (kind === 'trade' ? L.CUR_IDS : L.ALL_IDS).map(id => [id, label(id)]);
    repeat = '';
    const top = { trade: () => seg('side', sides(!item), x.side), receipt: () => seg('dir', [['in', T('دریافت از مشتری')], ['out', T('پرداخت به مشتری')]], x.dir), move: () => seg('dir', [['expense', T('هزینه')], ['in', T('واریز')], ['out', T('برداشت')]], x.dir) }[kind]();
    show(`<form novalidate data-kind="${kind}" data-with="${(!item && preset && preset.with) || ''}" data-n="${item ? item.n : ''}" data-new="${item ? '' : newN()}">${titleBar(item ? T('ویرایش {0}', NAMES[kind]) : T('ثبت تازه'))}
      ${item ? '' : seg('kind', Object.entries(NAMES), kind, 'tabs')}${top}${seg('cur', curs, x.cur, 'grid')}
      ${kind === 'trade' ? `${unitSeg(item ? (item.toman ? 'toman' : 'cur') : preset && preset.amount && !preset.unit ? 'cur' : preset && preset.unit)}<div class="pair">${field('<span class="unit"></span>', 'amount', exact(x.toman || x.amount), N)}${field(T('نرخ (تومان)'), 'rate', exact(x.rate), N)}</div>${staff ? '' : `<label class="field" id="lots" data-lot="${x.lot || 0}" hidden><span>${T('از کدام خرید')}</span><select name="lot"></select></label>`}${staff ? '' : `<div id="back" class="stack" data-back="${x.side === 'sell' ? tiedTo(x).n || x.back || 0 : x.back || 0}" hidden><label class="field"><span></span><select name="back"></select></label><div id="par" hidden>${field('<span id="par-label"></span>', 'par', tiedTo(x).par || x.par ? exact(tiedTo(x).par || x.par) : '', N)}</div></div>`}<div class="sum" id="sum"></div>` : field(T('مبلغ'), 'amount', exact(x.amount), N)}${goldHelp()}
      ${kind === 'move' ? '' : field(kind === 'trade' ? T('مشتری (اختیاری)') : T('مشتری'), 'customer', x.customer, 'list="names" maxlength="80"')}
      ${kind === 'receipt' ? `${field('<span id="twin-label"></span>', 'customer2', (twinOf(item) || {}).customer, 'list="names" maxlength="80"')}<output class="small muted" id="twin-says"></output>${staff ? '' : '<div class="sum" id="bal" hidden></div>'}` : ''}
      ${kind === 'trade' ? whenSeg('when', item) + seg('settled', [['', T('می‌ماند به حساب')], ['1', T('همان‌جا تسویه شد')]], x.settled ? '1' : '') : ''}
      ${kind === 'trade' && item ? salesOf(item) : ''}
      ${kind === 'move' ? field(T('بابت'), 'note', x.note, 'maxlength="200"') : ''}${dateFields(x.date, T('تاریخ'))}
      ${extra(item, `<div id="where">${where}</div>${kind === 'move' ? '' : `<div class="pair">${field(T('۴ رقم آخر رسید (اختیاری)'), 'ref', digits(x.ref || ''), 'class="n" inputmode="numeric" maxlength="4"')}${field(T('توضیح'), 'note', x.note, 'maxlength="200"')}</div>`}${photoField(item)}`)}<p class="error" role="alert"></p>
      <div class="actions${item ? ' wrap' : ''}"><button class="btn primary">${T('ذخیره')}</button>${item ? dropButton(item, kind) : ''}</div></form>`);
    if (kind === 'trade') preview();
    if (kind === 'receipt') paintTwin();
    showWhere(); showGold();
    // What is left stands there already: typing puts what really came in its place.
    if (!item) { const amount = dialog.querySelector('[name=amount]'); amount.focus(); if (preset && preset.with) amount.select(); }
  }

  // Personal spending touches no box, so it has no city.
  const showWhere = () => { const own = !!dialog.querySelector('[name=personal][value="1"]:checked'); $('#where').hidden = own; if ($('#bank')) $('#bank').hidden = !own; };

  function readForm(form) {
    const f = new FormData(form), kind = form.dataset.kind, trade = kind === 'trade';
    const written = amt(f.get('amount'), trade && f.get('unit') === 'toman' ? 'IRT' : f.get('cur')), rate = trade ? L.parseNum(f.get('rate'), lang) : 1, customer = L.cleanName(f.get('customer') || ''), day = readDate(f), toman = trade && f.get('unit') === 'toman' ? written : 0, amount = toman ? L.amountFor(toman, rate, f.get('cur')) : written;
    const error = !(amount > 0) ? T('مقدار را با عدد بیشتر از صفر بنویسید.') : !(rate > 0) ? T('نرخ را با عدد بیشتر از صفر بنویسید.') : kind === 'receipt' && !customer ? T('نام مشتری را بنویسید.') : !day ? T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.') : '';
    const done = item => { const lack = trade ? laterThan(item, f, 'when') : ''; return { error: error || lack, item }; };
    const item = { date: day, note: f.get('note').trim(), cur: f.get('cur'), amount, place: f.get('personal') === '1' ? '' : L.cleanName(f.get('place')) };
    if (kind !== 'move') Object.assign(item, { customer, ref: L.toLatinDigits(f.get('ref')).replace(/\D/g, '').slice(0, 4) });
    return done(Object.assign(item, trade ? { side: f.get('side'), rate, settled: f.get('settled') === '1', lot: f.get('side') === 'sell' ? +(f.get('lot') || 0) : 0, toman, back: f.get('side') === 'buy' ? +(f.get('back') || 0) : 0, par: f.get('side') === 'buy' && +(f.get('back') || 0) ? Math.max(0, L.parseNum(f.get('par') || '', lang)) || 0 : 0 } : kind === 'move' ? { dir: f.get('dir'), personal: f.get('personal') === '1', bank: f.get('personal') === '1' ? L.cleanName(f.get('bank') || '') : '', fix: false } : { dir: f.get('dir') }));
  }

  // Warns before a sale takes someone past the credit the user gave them. It never stops the sale.
  function overLimit(next, c, item) {
    const k = L.nameKey(item.customer), p = k && !item.settled && state.people.find(x => L.nameKey(x.name) === k);
    if (!p || !p.limit) return '';
    const over = netOf(L.customers(next, c.rows).find(x => x.key === k), c).total - p.limit;
    return over > 0 ? `<p class="notice danger">${T('{0} بیشتر از سقف اعتبارش بدهکار است.', money(over))}</p>` : '';
  }

  // Where a lot came from, in a few words.
  function lotName(n) {
    if (n === L.OPENING) return T('موجودی اول');
    const t = state.trades.find(x => x.n === n), own = x => esc(x.customer || T('بدون نام'));
    return t ? (t.side === 'buy' ? own(t) : `${T('تبدیل')} · ${own(t)}`) : n ? T('صندوق') : T('هنوز خریده نشده');
  }
  // The purchases a sale can come out of. The first choice leaves it to the newest one.
  function paintLots(form) {
    const box = $('#lots');
    if (!box) return;
    const f = new FormData(form), day = readDate(f), n = +form.dataset.n || +form.dataset.new, id = f.get('cur');
    const list = f.get('side') === 'sell' && day ? L.lotsFor(Object.assign({}, state, { trades: state.trades.filter(t => t.n !== n) }), { date: day, n, cur: id }) : [];
    box.hidden = !list.length;
    const key = JSON.stringify(list), pick = box.querySelector('select');
    if (box.dataset.key === key) return;
    const want = +(pick.value || box.dataset.lot);
    box.dataset.key = key;
    pick.innerHTML = options([['0', T('خودکار: آخرین خرید')]].concat(list.map(l => [String(l.n), `${lotName(l.n)} · ${T('نرخ')} ${fmt(neat(l.say || l.rate))} · ${T('مانده')} ${fmt(l.qty)}`])), String(list.some(l => l.n === want) ? want : 0));
  }

  /* A rate more than twice, or less than half, the last one in that currency is nearly always a
     digit too many or too few: said once, then allowed. Empty when there is nothing to say. */
  function oddRate(form, id, rate, beside) {
    const last = newest(state.trades).find(t => t.cur === id && t.rate > 0 && t.n !== +form.dataset.n && t.side !== 'swap'), usual = beside || (last ? last.rate : state.rates[id]), key = `${id} ${rate}`;
    if (!usual || (rate <= usual * 2 && rate >= usual / 2) || form.dataset.odd === key) return '';
    form.dataset.odd = key;
    return T('نرخ {0} با نرخ قبلی ({1}) خیلی فرق دارد. شاید یک رقم کم یا زیاد است. اگر درست است، دوباره ذخیره را بزنید.', fmt(rate), fmt(usual));
  }

  // For a purchase opened again: each sale made out of it, and a way to sell the rest.
  // For a sale opened again: what was bought with its toman, and a way to enter more.
  function backSales(item) {
    const list = rounds().get(item.n) || [], spent = list.reduce((a, g) => a + L.tomanOf(g.buy), 0), left = Math.max(0, L.tomanOf(item) - spent), other = item.cur === 'TRY' ? 'USD' : 'TRY';
    return `<section class="sum"><div><b>${T('خرید در مقابل این فروش')}</b></div>${list.map(g => `<div class="small"><span class="muted">${money(g.buy.amount, g.buy.cur)} · ${cur(g.base)} ${rate3(g.eff)}</span><span>${g.par ? `${signed(tidy(g.gain, g.quote))} ${unit(g.quote)}` : '—'}</span></div>`).join('')}${left >= 1 ? btn('new', T('خریدی که در مقابلش کردم'), { icon: 'plus', attrs: `data-side="buy" data-cur="${other}" data-back="${item.n}" data-amount="${left}"` }) : ''}</section>`;
  }
  function salesOf(item) {
    const t = L.compute(state).rows.find(x => x.n === item.n), left = L.compute(state).lots[item.cur].find(l => l.n === item.n);
    if (!staff && t && item.side === 'sell') return backSales(item);
    if (staff || !t || item.side !== 'buy') return '';
    return `<section class="sum"><div><b>${T('فروش‌های این خرید')}</b></div>${t.out.map(o => `<div class="small"><span class="muted">${esc(o.customer || T('بدون نام'))} · ${num(o.qty)} × ${num(o.rate)}</span><span>${signed(whole(o.profit))}</span></div>`).join('') || `<div class="small muted">${T('هنوز چیزی از آن فروخته نشده.')}</div>`}${left ? `<div><span class="muted">${T('مانده')}</span><b>${money(left.qty, item.cur)}</b></div>${btn('new', T('فروش از این خرید'), { icon: 'plus', attrs: `data-side="sell" data-cur="${item.cur}" data-lot="${item.n}"` })}` : ''}</section>`;
  }

  /* A purchase and a sale of two currencies for the same money are one deal, whichever came first.
     Trades of the last days on the other side are offered; one for the same sum is chosen at once.
     The market's rate is filled in, to be corrected by whoever knows it better. */
  function paintBack(form) {
    const box = $('#back');
    if (!box) return;
    const f = new FormData(form), day = readDate(f), n = +form.dataset.n, id = f.get('cur'), sell = f.get('side') === 'sell', pick = box.querySelector('select'), want = +(pick.value || box.dataset.back), rate = L.parseNum(f.get('rate'), lang), size = amt(f.get('amount'), f.get('unit') === 'toman' ? 'IRT' : id), sum = f.get('unit') === 'toman' ? size : size * rate;
    const free = t => (sell ? t.side === 'buy' && (!t.back || t.back === n || !state.trades.some(s => s.n === t.back)) : t.side === 'sell' && (!rounds().has(t.n) || t.n === want));
    const list = day ? newest(state.trades.filter(t => t.cur !== id && t.n !== n && ['buy', 'sell'].includes(t.side) && (t.n === want || (free(t) && Math.abs(Date.parse(t.date) - Date.parse(day)) <= 7 * 864e5)))).slice(0, 12) : [], key = (sell ? 's' : 'b') + id + list.map(t => t.n).join();
    box.hidden = !list.length;
    box.querySelector('.field span').textContent = sell ? T('در مقابل کدام خرید فروختم؟') : T('در مقابل کدام فروش خریدم؟');
    if (box.dataset.key !== key) { box.dataset.key = key; pick.innerHTML = options([['0', T('هیچ‌کدام')]].concat(list.map(t => [String(t.n), `${t.side === 'buy' ? T('خرید') : T('فروش')} ${money(t.amount, t.cur).replace(/<[^>]+>/g, '')} · ${esc(t.customer || T('بدون نام'))} · ${T('نرخ')} ${fmt(t.rate)} · ${dayName(t.date)}`])), String(list.some(t => t.n === want) ? want : 0)); }
    if (!n && !box.dataset.touched) { const same = sum > 0 && list.find(t => t.date === day && Math.abs(L.tomanOf(t) / sum - 1) <= 0.01), given = +box.dataset.back; pick.value = String(given && list.some(t => t.n === given) ? given : same ? same.n : 0); }
    const other = state.trades.find(t => t.n === +pick.value), self = { side: sell ? 'sell' : 'buy', cur: id, amount: 1, rate, par: 0, toman: rate }, g = other && rate > 0 ? (sell ? L.round(self, other) : L.round(other, self)) : null, par = form.elements.par;
    $('#par').hidden = !g;
    if (!g) return;
    $('#par-label').textContent = T('ریت بازار: ۱ {0} چند {1}؟', cur(g.base), cur(g.quote));
    if (!par.value || par.dataset.auto === par.value) { const m = L.market(state, g.base, g.quote, day, Date.now()); par.value = m.rate ? exact(m.rate) : ''; par.dataset.auto = par.value; }
  }
  /* The tie is kept on the purchase, also when it is made from the sale. n: the sale's number. */
  function tieSale(next, form, n) {
    if (!$('#back') || new FormData(form).get('side') !== 'sell') return;
    const f = new FormData(form), was = +$('#back').dataset.back, now = +(f.get('back') || 0), par = Math.max(0, L.parseNum(f.get('par') || '', lang)) || 0;
    next.trades.forEach(t => { if (t.side !== 'buy') return; if (t.n === now) Object.assign(t, { back: n, par }); else if (t.n === was && t.back === n) Object.assign(t, { back: 0, par: 0 }); });
  }
  // The purchase tied to a sale; an empty object when there is none.
  const tiedTo = x => (x && x.side === 'sell' && x.n && state.trades.find(t => t.back === x.n)) || {};
  // The lines of a round in a form: what the dearer currency came to, and the gain three ways.
  function roundLines(g) {
    const line = (name, value) => `<div><span class="muted">${name}</span><b>${value}</b></div>`;
    return line(T(g.bought ? 'هر {0} برایم تمام شد' : 'هر {0} را فروختم', cur(g.base)), `${rate3(g.eff)} ${unit(g.quote)}`) + (g.par ? line(T('سود این معامله'), `${signed(tidy(g.gain, g.quote))} ${unit(g.quote)}`) + line('', `<span class="muted">≈ ${money(g.inBase, g.base)} · ${money(g.toman)}</span>`) : `<p class="small muted">${T('ریت بازار را بنویسید تا سود حساب شود.')}</p>`);
  }

  // Shows the total, and for a sale the profit it would really get at its place in the ledger.
  function preview() {
    const form = dialog.querySelector('form'), box = $('#sum');
    paintUnit(form); paintWhen(form);
    paintLots(form); paintBack(form);
    const { error, item } = readForm(form);
    if (error) { box.innerHTML = `<div><span class="muted">${T('جمع')}</span><b>—</b></div>`; return; }
    const next = copy(), n = +form.dataset.n || +form.dataset.new;
    next.trades = next.trades.filter(t => t.n !== n).concat(Object.assign(item, { n })); tieSale(next, form, n);
    const c = L.compute(next), t = c.rows.find(x => x.n === n), left = c.cash[item.cur].qty, deal = item.side === 'sell' ? t.rounds : null, whole1 = deal && t.own < 0.001;
    box.innerHTML = (item.toman ? `<div><span class="muted">${T('مقدار')}</span><b>${money(item.amount, item.cur)}</b></div>` : '') + `<div><span class="muted">${T('جمع')}</span><b>${money(t.total)}</b></div>` + (staff ? '' :
      (item.side === 'sell' ? `<div><span class="muted">${T('سود')}</span><b>${t.profit === null ? T('نرخ خرید معلوم نیست') : deal ? `${signed(whole(t.profit))} ${T('تومان')}` : gainText(t.profit, t, item.cur)}</b></div>` + (deal ? deal.map(roundLines).join('') : '') + (t.profit === null ? '' : overLimit(next, c, item) + (whole1 ? [] : t.from).map(l => `<div class="small"><span class="muted">${T('از خرید {0}', lotName(l.n))}</span><span>${num(l.qty)} × ${num(neat(l.say || l.rate))}</span></div>`).join('')) : '') +
      (item.back && (c.rounds.get(n) || L.round(state.trades.find(x => x.n === item.back), item)) ? roundLines(c.rounds.get(n) || L.round(state.trades.find(x => x.n === item.back), item)) : '') +
      `<div><span class="muted">${T('صندوق {0} بعد از ثبت', cur(item.cur))}</span><b>${num(left, left < 0 ? 'bad' : '')}</b></div>`);
  }

  // Says, before it is saved, what the second name in a receipt will do.
  function paintTwin() {
    const says = $('#twin-says');
    if (!says) return;
    const f = new FormData(dialog.querySelector('form')), take = f.get('dir') === 'in', a = L.cleanName(f.get('customer')) || '…', b = L.cleanName(f.get('customer2'));
    $('#twin-label').textContent = take ? T('این پول به چه کسی پرداخت شد؟ (اختیاری)') : T('این پول از چه کسی دریافت شد؟ (اختیاری)');
    says.textContent = b ? T('دو فیش ثبت می‌شود: دریافت از «{0}» و پرداخت به «{1}».', take ? a : b, take ? b : a) : '';
    paintBalance();
  }
  // Each customer of the receipt in the open form with their balances as they stand without it.
  function sidesOf(form) {
    const f = new FormData(form), n = +form.dataset.n, was = state.receipts.find(x => x.n === n), gone = new Set([n, (twinOf(was) || {}).n]), id = f.get('cur'), take = f.get('dir') === 'in', amount = amt(f.get('amount'), id) || 0;
    const d = data(), people = n ? L.customers(Object.assign({}, state, { receipts: state.receipts.filter(x => !gone.has(x.n)) }), d.c.rows) : d.people;
    return [[f.get('customer'), take], [f.get('customer2'), !take]].map(([name, into]) => ({ p: people.find(x => x.key === L.nameKey(name || '')), into, id, amount })).filter(x => x.p);
  }
  // The balance now and after this receipt, so that a wrong digit shows before it is saved.
  function paintBalance() {
    const box = $('#bal'), form = dialog.querySelector('form');
    if (!box) return;
    const say = (b, id) => (Math.abs(b) > 0.0005 ? `${money(Math.abs(b), id)} ${status(b)}` : T('تسویه شده'));
    const all = sidesOf(form), first = all[0] && all[0].p.key === L.nameKey(form.elements.customer.value) ? all[0] : null;
    const html = all.map(({ p, into, id, amount }) => { const b = p.cur[id].balance, after = b + (into ? -amount : amount); return `<div class="small"><b>${esc(p.name)}</b><span>${say(b, id)}</span></div>${amount > 0 ? `<div class="small"><span class="muted">${T('بعد از این فیش')}</span><b>${say(after, id)}</b></div>` : ''}`; }).join('')
      + (first && !(first.amount > 0) ? `<div class="actions wrap">${L.ALL_IDS.filter(id => first.p.cur[id].balance).map(id => btn('fill-balance', T('کل {0}', money(Math.abs(first.p.cur[id].balance), id).replace(/<[^>]+>/g, '')), { attrs: `data-id="${id}" data-v="${first.p.cur[id].balance}"` })).join('')}</div>` : '');
    box.hidden = !html; box.innerHTML = html;
  }

  /* The same money at the other customer: one receives what the other pays. Receipt number,
     note, city and picture belong to both. */
  function mirror(item, mate, name, n) {
    return Object.assign({}, item, { n: mate ? mate.n : n, customer: name, dir: item.dir === 'in' ? 'out' : 'in', with: mate ? mate.with || 0 : 0, twin: item.n, by: mate ? mate.by || '' : item.by, hidden: !!(mate && mate.hidden) });
  }

  function saveEntry(form) {
    const { error, item } = readForm(form), kind = form.dataset.kind, n = +form.dataset.n, say = s => { form.querySelector('.error').textContent = s; };
    say(error);
    if (error) return;
    if (picked === 'wait') { say(T('عکس هنوز آماده نشده؛ چند لحظه بعد دوباره بزنید.')); return; }
    const odd = kind === 'trade' ? oddRate(form, item.cur, item.rate) : '';
    if (odd) { say(odd); return; }
    const next = copy(), list = next[LISTS[kind]], at = list.findIndex(x => x.n === n);
    if (n && at < 0) { say(T('این مورد دیگر وجود ندارد.')); return; }
    const was = kind === 'receipt' && at >= 0 ? Object.assign({}, list[at]) : null, mate = twinOf(was), other = kind === 'receipt' ? L.cleanName(form.elements.customer2.value) : '';
    if (other && L.nameKey(other) === L.nameKey(item.customer)) { say(T('طرف دوم باید کس دیگری باشد.')); return; }
    if (mate && !other) { say(T('این فیش با فیش «{0}» جفت است. برای جدا کردن، فیش او را حذف کنید.', mate.customer)); return; }
    // The same receipt entered twice is the usual cause of a wrong balance: warn once, then allow.
    // It is the same one with its number, or on the same day for the same customer without it.
    const print = JSON.stringify([kind, item.ref, item.amount, item.cur, item.dir, item.side, item.rate, L.nameKey(item.customer), item.date]), who = x => L.nameKey(x.customer) === L.nameKey(item.customer) && x.date === item.date;
    const alike = x => x.n !== n && x.amount === item.amount && x.cur === item.cur && (kind === 'receipt' ? x.dir === item.dir && ((item.ref && x.ref === item.ref) || (who(x) && (!item.ref || !x.ref))) : kind === 'trade' && L.nameKey(item.customer) && x.side === item.side && x.rate === item.rate && who(x) && (x.ref || '') === (item.ref || ''));
    if (!n && repeat !== print && list.some(alike)) {
      repeat = print;
      say(kind === 'trade' ? T('همین معامله با همین مشتری امروز ثبت شده. اگر تکراری نیست، دوباره ذخیره را بزنید.') : item.ref && list.some(x => alike(x) && x.ref === item.ref) ? T('فیشی با همین شماره و مبلغ قبلاً ثبت شده. اگر تکراری نیست، دوباره ذخیره را بزنید.') : T('فیشی با همین مبلغ برای همین مشتری در همین روز ثبت شده. اگر تکراری نیست، دوباره ذخیره را بزنید.'));
      return;
    }
    if (kind === 'receipt' && !staff && repeat !== print) {
      const s = sidesOf(form).map(x => ({ x, due: x.into ? x.p.cur[x.id].balance : -x.p.cur[x.id].balance })).find(y => L.slip(item.amount, y.due));
      if (s) { repeat = print; say(T('مانده «{0}» {1} است ولی {2} نوشته‌اید. رقم‌ها جابه‌جا نشده؟ اگر درست است، دوباره ذخیره را بزنید.', s.x.p.name, fmt(s.due), fmt(item.amount))); return; }
    }
    extras(item, list[at]);
    if (staff && list[at] && item.side === 'sell') item.lot = list[at].lot || 0; // staff do not see purchases
    if (staff && list[at] && item.side === 'buy') Object.assign(item, { back: list[at].back || 0, par: list[at].par || 0 });
    if (kind === 'receipt' && !was) item.with = +form.dataset.with || 0;
    const tieNow = kind === 'trade' && !staff;
    if (kind === 'trade' && at >= 0) L.moveReceipts(next, Object.assign({}, list[at]), item);
    if (was) Object.assign(item, { with: was.with || 0, twin: 0 });
    if (n) list[at] = Object.assign(item, { n }); else { next.seq = +form.dataset.new; list.push(Object.assign(item, { n: next.seq })); }
    if (tieNow) tieSale(next, form, item.n);
    if (other) {
      const half = mirror(item, mate, other, Math.max(newN(), next.seq + 1)), i = list.findIndex(x => x.n === half.n);
      item.twin = half.n; next.seq = Math.max(next.seq, half.n);
      if (i < 0) list.push(half); else list[i] = half;
    }
    if (!commit(next)) return;
    savePicture(item);
    dialog.close(); render(true); if (kind === 'move') toast(T('ذخیره شد')); else savedWith(other ? T(mate ? 'هر دو فیش عوض شد' : 'دو فیش ثبت شد') : T('ذخیره شد'), kind, item);
  }

  function openPerson(key) {
    const p = (key && data().people.find(x => x.key === key)) || { name: '', phone: '', note: '', due: '', dueText: '', group: '', phone2: '', city: '', address: '', banks: '', limit: 0 };
    show(`<form novalidate data-kind="person" data-old="${esc(p.name)}">${titleBar(p.name ? T('ویرایش {0}', T('مشتری')) : T('مشتری تازه'))}
      ${field(T('نام'), 'name', p.name, 'maxlength="80"')}${field(T('تلفن'), 'phone', p.phone, 'type="tel" dir="ltr" maxlength="30"')}
      ${seg('group', Object.entries(GROUP()), p.group, 'grid')}
      <details class="gold"${p.phone2 || p.city || p.address || p.banks || p.limit ? ' open' : ''}><summary>${T('مشخصات بیشتر')}</summary><div class="pair">${field(T('تلفن دوم'), 'phone2', p.phone2, 'type="tel" dir="ltr" maxlength="30"')}${city(T('شهر'), 'city', p.city)}${places()}</div><div>${field(T('نشانی'), 'address', p.address, 'maxlength="200"')}</div><div>${field(T('سقف اعتبار به تومان (اختیاری)'), 'limit', exact(p.limit), N)}</div><label class="field"><span>${T('حساب‌های بانکی؛ هر کدام در یک خط')}</span><textarea name="banks" rows="3" maxlength="1000">${esc(p.banks)}</textarea></label></details>
      <label class="field"><span>${T('یادداشت')}</span><textarea name="note" rows="3" maxlength="500">${esc(p.note)}</textarea></label>
      <label class="check"><input type="checkbox" name="hasDue" ${p.due ? 'checked' : ''}><span>${T('یادآوری پیگیری')}</span></label>
      <div id="due" class="stack" ${p.due ? '' : 'hidden'}>${dateFields(p.due || L.addDays(L.today(), 1), T('تاریخ پیگیری'))}${field(T('موضوع پیگیری'), 'dueText', p.dueText, 'maxlength="200"')}</div>
      <p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('ذخیره')}</button>${p.name ? btn('person-delete', T('حذف مشتری'), { cls: 'danger', attrs: `data-key="${esc(key)}"` }) : ''}</div></form>`);
  }

  function openPeople() {
    show(`<form novalidate data-kind="people">${titleBar(T('افزودن گروهی'))}<label class="field"><span>${T('هر مشتری در یک خط. تلفن را می‌توانید بعد از نام بنویسید.')}</span><textarea name="names" rows="10"></textarea></label>
      <p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('افزودن')}</button></div></form>`);
    dialog.querySelector('textarea').focus();
  }

  function savePeople(form) {
    const next = copy(), added = L.addPeople(next, new FormData(form).get('names'));
    if (!added) { form.querySelector('.error').textContent = T('نام تازه‌ای پیدا نشد.'); return; }
    if (commit(next)) { dialog.close(); render(true); toast(T('{0} مشتری اضافه شد', fmt(added))); }
  }

  function savePerson(form) {
    const f = new FormData(form), name = L.cleanName(f.get('name')), old = form.dataset.old, due = f.get('hasDue') ? readDate(f) : '';
    const limit = f.get('limit').trim() ? L.parseNum(f.get('limit'), lang) : 0, more = { group: f.get('group') || '', limit };
    ['phone2', 'city', 'address', 'banks'].forEach(n => { more[n] = f.get(n).trim(); });
    const error = !name ? T('نام مشتری را بنویسید.') : !(limit >= 0) ? T('سقف اعتبار باید عدد باشد.') : due === null ? T('این ماه چنین روزی ندارد؛ تاریخ را درست کنید.') : '';
    form.querySelector('.error').textContent = error;
    if (error) return;
    const save = () => {
      if (!commit(L.savePerson(copy(), old, Object.assign(more, { name, phone: f.get('phone').trim(), note: f.get('note').trim(), due, dueText: due ? f.get('dueText').trim() : '' })))) return;
      dialog.close();
      const part = /^#\/c\/[^/]*(\/\w+)/.exec(location.hash), to = '#/c/' + encodeURIComponent(L.nameKey(name)) + (part ? part[1] : '');
      if (location.hash === to) render(true); else location.hash = to;
      toast(T('ذخیره شد'));
    };
    const taken = L.nameKey(name) !== L.nameKey(old) && data().people.some(x => x.key === L.nameKey(name));
    if (!taken) save();
    else if (!old) form.querySelector('.error').textContent = T('مشتری با این نام هست.');
    else confirmBox(T('یکی کردن دو مشتری'), T('مشتری «{0}» از قبل هست. همه معاملات و فیش‌ها یکی می‌شود و جدا کردنش ممکن نیست.', esc(name)), T('یکی کن'), save);
  }

  function openRates() {
    show(`<form novalidate data-kind="rates">${titleBar(T('نرخ امروز'))}<p class="muted">${T('فقط برای حساب کردن کل سرمایه. خانه خالی یعنی نرخ خرید.')}</p>
      ${check('auto', T('خودکار از بازار آزاد بگیر (هر ۵ دقیقه)'), state.auto)}<div>${btn('market', T('گرفتن نرخ بازار'))}</div>
      ${L.CUR_IDS.map(id => field(id === 'GOLD' ? T('یک گرم طلا (تومان)') : `${cur(id)} (${T('تومان')})`, id, exact(state.rates[id]), N)).join('')}<p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('ذخیره')}</button></div></form>`);
  }

  // Reads number fields; an empty one is 0. Gives null when any is not a valid number.
  function readNumbers(form, names, negative) {
    const f = new FormData(form), out = {};
    for (const name of names) {
      const s = f.get(name).trim(), v = s ? L.parseNum(s, lang) : 0;
      if (isNaN(v) || (v < 0 && name !== negative)) return null;
      out[name] = v;
    }
    return out;
  }

  async function fillRates(form) {
    const say = s => { form.querySelector('.error').textContent = s; };
    say(T('چند لحظه صبر کنید…'));
    try { const { rates } = await S.marketRates(); L.CUR_IDS.forEach(id => { if (rates[id] > 0) form.elements[id].value = exact(rates[id]); }); say(''); } catch (e) { say(why(e)); }
  }
  /* Without being asked: every five minutes while the app is in sight. The world's rates always;
     toman prices only while the user has not written their own. */
  let asking = false, heard = 0;
  async function autoRates(now) {
    const due = () => !staff && !broken && !document.hidden && (now === true || Date.now() - (+pref(RATES_AT) || 0) > 300000 || (state.auto && !L.CUR_IDS.some(id => state.rates[id])));
    if (asking || !due()) return;
    asking = true;
    try {
      const x = await S.marketRates();
      if (!due()) return;
      pref(RATES_AT, String(Date.now())); heard = Date.now();
      const next = copy(), far = (a, b) => Math.abs((a || 0) / (b || 1) - 1) > 0.0002, before = JSON.stringify(state.rates);
      if (state.auto) L.CUR_IDS.forEach(id => { if (x.rates[id] > 0) next.rates[id] = x.rates[id]; });
      const cross = Object.fromEntries(Object.entries(x.cross || {}).filter(([id, v]) => L.CUR_IDS.includes(id) && v > 0)), time = Date.parse(x.at) || 0;
      // Every device writes these to the account, so not for a change that nobody would see.
      const moved = JSON.stringify(next.rates) !== before || Object.keys(cross).some(id => far(cross[id], (state.cross || {})[id])) || (time && time - (state.crossAt || 0) > 1800000);
      if (Object.keys(cross).length) Object.assign(next, { cross: Object.assign({}, state.cross, cross), crossAt: time });
      if (moved && commit(next)) refresh();
    } catch (e) { /* offline or no answer: the last rates stay */ } finally { asking = false; }
  }

  function saveRates(form) {
    const rates = readNumbers(form, L.CUR_IDS);
    if (!rates) { form.querySelector('.error').textContent = T('همه خانه‌ها باید عدد باشند.'); return; }
    if (commit(Object.assign(copy(), { rates, auto: form.elements.auto.checked }))) { dialog.close(); render(true); toast(T('ذخیره شد')); }
  }

  function saveOpening(form) {
    const v = readNumbers(form, ['IRT'].concat(...L.CUR_IDS.map(id => [id + '-qty', id + '-rate'])), 'IRT');
    const noRate = v && L.CUR_IDS.find(id => v[id + '-qty'] > 0 && !v[id + '-rate']);
    const msg = !v ? T('همه خانه‌ها باید عدد باشند.') : noRate ? T('نرخ خرید {0} را هم بنویسید تا سود درست حساب شود.', cur(noRate)) : '';
    form.querySelector('.error').textContent = msg;
    if (msg) return;
    const next = copy();
    next.opening.IRT = v.IRT;
    L.CUR_IDS.forEach(id => { next.opening[id] = { qty: v[id + '-qty'], rate: v[id + '-rate'] }; });
    if (commit(next)) { delete form.dataset.dirty; toast(T('موجودی اول ذخیره شد')); if (stale) refresh(); }
  }

  function confirmBox(title, text, label, fn) {
    show(`<form><div class="title"><h2 id="dialog-title">${title}</h2></div><p>${text}</p><div class="actions"><button type="button" class="btn danger" id="yes">${label}</button>${btn('close', T('انصراف'))}</div></form>`);
    $('#yes').onclick = () => { dialog.close(); fn(); };
  }

  /* ---------- screen lock ---------- */

  /* A PIN on this device. It keeps out someone who picks up the phone; it does not encrypt the
     data. Only a slow hash of the PIN is kept. The account's password opens a forgotten one. */
  const lockBox = $('#lock'), LOCK_AFTER = 60000;
  let away = 0, tries = 0, waitUntil = 0;
  const lockData = () => { try { return JSON.parse(pref(LOCK)); } catch (e) { return null; } };
  const hex = b => Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('');
  async function pinHash(pin, salt) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 200000 }, key, 256));
  }
  const pinOf = s => L.toLatinDigits(String(s)).trim();
  const pinField = (name, title) => field(title, name, '', 'type="password" inputmode="numeric" maxlength="8" dir="ltr"').replace('autocomplete="off"', 'autocomplete="new-password"');

  function openLock() {
    show(`<form novalidate data-kind="lock">${titleBar(T('قفل برنامه'))}<p class="muted">${T('هر بار که برنامه را باز کنید یا یک دقیقه از آن بیرون باشید، این رمز را می‌پرسد. فقط برای همین دستگاه است.')}</p>
      ${S.status().on ? '' : `<p class="notice">${T('هنوز وارد حساب نشده‌اید. اگر این رمز را فراموش کنید، راهی برای باز کردن برنامه نیست.')}</p>`}
      ${pinField('pin', T('رمز ۴ تا ۸ رقمی'))}${pinField('pin2', T('تکرار رمز'))}<p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('ذخیره')}</button></div></form>`);
    dialog.querySelector('[name=pin]').focus();
  }
  async function saveLock(form) {
    const pin = pinOf(form.elements.pin.value), say = s => { form.querySelector('.error').textContent = s; };
    if (!/^\d{4,8}$/.test(pin)) { say(T('رمز باید ۴ تا ۸ رقم باشد.')); return; }
    if (pin !== pinOf(form.elements.pin2.value)) { say(T('دو رمز یکی نیست.')); return; }
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    localStorage.setItem(LOCK, JSON.stringify({ salt, hash: await pinHash(pin, salt) }));
    dialog.close(); render(true); toast(T('قفل روشن شد'));
  }
  function showLock(forgot) {
    if (!lockData()) return;
    const on = S.status().on;
    lockBox.innerHTML = `<form novalidate data-kind="${forgot ? 'unlock-password' : 'unlock'}"><img src="icons/danial-192.png" alt="" width="64" height="64"><h2>${T('دفتر صرافی')}</h2>
      ${!forgot ? pinField('pin', T('رمز قفل')) : on ? field(T('ایمیل'), 'email', S.status().email, 'type="email" dir="ltr"') + field(T('رمز حساب'), 'password', '', 'type="password" dir="ltr"').replace('autocomplete="off"', 'autocomplete="current-password"') : `<p>${T('این دستگاه به حسابی وصل نیست، پس فقط همان رمز قفل آن را باز می‌کند.')}</p>`}
      <p class="error" role="alert"></p>${forgot && !on ? '' : `<button class="btn primary">${T('باز کردن')}</button>`}${btn(forgot ? 'lock-back' : 'lock-forgot', forgot ? T('برگشت') : T('رمز را فراموش کرده‌ام'))}</form>`;
    if (!lockBox.open) lockBox.showModal();
    const first = lockBox.querySelector('input');
    if (first) first.focus();
  }
  const opened = () => { tries = 0; lockBox.close(); lockBox.innerHTML = ''; };
  async function unlock(form) {
    const say = s => { form.querySelector('.error').textContent = s; }, lock = lockData(), left = Math.ceil((waitUntil - Date.now()) / 1000);
    if (left > 0) { say(T('{0} ثانیه صبر کنید.', fmt(left))); return; }
    if (lock && await pinHash(pinOf(form.elements.pin.value), lock.salt) !== lock.hash) {
      if (++tries >= 5) { waitUntil = Date.now() + 30000; tries = 0; }
      form.elements.pin.value = ''; say(T('رمز درست نیست.')); return;
    }
    opened();
  }
  async function unlockPassword(form) {
    const say = s => { form.querySelector('.error').textContent = s; };
    say(T('چند لحظه صبر کنید…'));
    try { (await S.signIn(form.elements.email.value.trim(), form.elements.password.value)).join(false); localStorage.removeItem(LOCK); opened(); render(true); toast(T('قفل برداشته شد؛ از تنظیمات رمز تازه بگذارید.')); } catch (e) { say(why(e)); }
  }
  lockBox.addEventListener('cancel', e => e.preventDefault());
  // Some browsers close a dialog on a second Escape whatever the page says.
  lockBox.addEventListener('close', () => { if (lockBox.innerHTML) showLock(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) away = Date.now(); else if (away && Date.now() - away >= LOCK_AFTER && !lockBox.open) showLock(); });

  /* ---------- files and sharing ---------- */

  function download(name, text, type) {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type }));
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /* ---------- a customer's statement ---------- */

  let ranges = {};
  const plainMoney = (x, id) => `${fmt(tidy(x, id))} ${unit(id)}`;
  const HEAD = () => [T('تاریخ'), T('شرح'), T('بدهکار'), T('بستانکار'), T('مانده')];
  const owing = o => { const ids = L.ALL_IDS.filter(id => o[id]); return ids.length ? ids.map(id => `${o[id] > 0 ? T('بدهی شما') : T('طلب شما')} ${plainMoney(Math.abs(o[id]), id)}`) : [T('تسویه شده')]; };
  function account(c, key) {
    const all = L.statement(state, c.rows, key, '0000', '9999').lines, now = L.today();
    const from = ranges.from || (all.length ? all[0].date : now), to = ranges.to || (all.length && all[all.length - 1].date > now ? all[all.length - 1].date : now);
    const s = L.statement(state, c.rows, key, from, to);
    return Object.assign({ from, to }, s, { lines: folded(s.lines) });
  }
  /* A customer's sums must still add up when entries are left out: those that stand together
     become one line that says how many they are. */
  function folded(lines) {
    const out = [];
    lines.forEach(l => {
      const top = out[out.length - 1];
      if (!l.item.hidden) { out.push(l); return; }
      if (top && top.count) { Object.keys(l.delta).forEach(id => { top.delta[id] = Math.round(((top.delta[id] || 0) + l.delta[id]) * 1e6) / 1e6; }); Object.assign(top, { count: top.count + 1, date: l.date, after: l.after }); } else out.push({ count: 1, kind: 'more', item: {}, date: l.date, delta: Object.assign({}, l.delta), after: l.after });
    });
    return out;
  }
  // What an entry was, in words for the customer.
  function describe(l, key) {
    if (l.count) return T('جمع {0} تراکنش دیگر', fmt(l.count));
    const x = l.item, m = plainMoney, end = s => (s ? ' · ' + T('تسویه شده') : waits(x) ? ' · ' + T('تحویل {0}', date(x.due)) : '');
    if (l.kind === 'receipt') return (x.dir === 'in' ? T('دریافت از شما: {0}', m(x.amount, x.cur)) : T('پرداخت به شما: {0}', m(x.amount, x.cur))) + (x.ref ? ' · ' + T('رسید {0}', digits(x.ref)) : '');
    if (x.side === 'swap') return T('به شما {0}، از شما {1}', m(x.amount, x.cur), m(x.amount2, x.cur2)) + (x.fx ? ` · ${T('ریت')} ${exact(x.fx.buy || x.fx.sell)}` : '') + end(x.settled);
    if (x.side === 'deal') {
      const mine = L.nameKey(x.customer) === key, a = m(x.amount, x.cur), b = m(mine ? x.amount2 : x.amount3, x.cur2);
      return ((x.dir === 'in') === mine ? T('به شما {0}، از شما {1}', b, a) : T('به شما {0}، از شما {1}', a, b)) + (x.fx ? ` · ${T('ریت')} ${exact(mine ? x.fx.buy : x.fx.sell)}` : '') + end(mine ? x.settled : x.settled2);
    }
    return `${x.side === 'buy' ? T('خرید از شما: {0}', m(x.amount, x.cur)) : T('فروش به شما: {0}', m(x.amount, x.cur))} × ${fmt(x.rate)}${end(x.settled)}`;
  }
  // The logo on what customers get. The reports for the user go without it.
  const LETTERHEAD = 'icons/letterhead.png';
  // The numbers and the address at its foot. They live in the account, not in this public code.
  const contactOf = () => [['phone', 'phone'], ['chat', 'whatsapp'], ['pin', 'address']].map(([icon, k]) => ({ icon, text: (state.contact || {})[k] || '' })).filter(x => x.text);
  const paperOf = o => Object.assign({ rtl: lang !== 'tr', thanks: T('از اعتماد شما سپاسگزاریم.'), contact: contactOf() }, o);
  // Balances the way the customer reads them.
  const owedBy = o => { const ids = L.ALL_IDS.filter(id => o[id]); return ids.length ? ids.map(id => ({ id, label: o[id] > 0 ? T('بدهی شما') : T('طلب شما'), tone: o[id] > 0 ? 'bad' : 'good', amount: plainMoney(Math.abs(o[id]), id) })) : [{ label: T('تسویه شده'), tone: 'good', amount: '' }]; };
  const inLine = b => ({ s: [b.label, b.amount].filter(Boolean).join(' '), tone: b.tone });
  function statementDoc(key) {
    const d = data(), x = d.people.find(p => p.key === key), s = account(d.c, key), file = state.people.find(p => L.nameKey(p.name) === key) || {}, now = L.today(), close = owedBy(s.close);
    const part = (o, f) => { const ids = L.ALL_IDS.filter(id => o[id] * f > 0); return ids.length ? ids.map(id => plainMoney(Math.abs(o[id]), id)) : ['']; };
    return paperOf({
      title: T('صورت‌حساب'), latin: 'STATEMENT', top: [[T('تاریخ صدور'), date(now)]].concat(greg(now) ? [[T('میلادی'), greg(now)]] : []), period: `${date(s.from)} – ${date(s.to)}`,
      toLabel: T('برای'), to: x.name, toLines: [file.city].filter(Boolean),
      balances: close.map(b => (b.id ? { name: label(b.id), sign: signOf(b.id), label: b.label, tone: b.tone, amount: fmt(tidy(Math.abs(s.close[b.id]), b.id)) } : { name: T('حساب شما'), sign: '✓', label: b.label, tone: b.tone, amount: fmt(0) })),
      stats: [[fmt(s.lines.reduce((a, l) => a + (l.count || 1), 0)), T('تراکنش')], [fmt(Math.round((Date.parse(s.to) - Date.parse(s.from)) / 864e5) + 1), T('روز')], [fmt(close.filter(b => b.id).length), T('ارز باز')]],
      listTitle: T('ریز تراکنش‌ها'), head: HEAD(), totalLabel: T('مانده نهایی'), total: close, page: (i, n) => T('صفحه {0} از {1}', fmt(i), fmt(n)),
      rows: [[[''], T('مانده قبلی'), [''], [''], owedBy(s.open).map(inLine)]].concat(s.lines.map(l => [[date(l.date), greg(l.date)].filter(Boolean), describe(l, key), part(l.delta, 1), part(l.delta, -1), owedBy(l.after).map(inLine)]))
    });
  }
  /* The slip of one trade or receipt, for one of its customers. Like the statement it names no
     profit, no other customer and no note. */
  const partiesOf = x => { const seen = new Set(); return [x.customer, x.side === 'deal' ? x.partner : ''].filter(n => { const k = L.nameKey(n); return k && !seen.has(k) && seen.add(k); }); };
  function slipDoc(kind, x, key) {
    const m = plainMoney, name = partiesOf(x).find(n => L.nameKey(n) === key) || '', top = { day: [date(x.date), greg(x.date)].filter(Boolean), no: x.ref ? [T('شماره رسید'), digits(x.ref)] : null }, place = (p, t) => (p ? [[t || T('شهر'), p]] : []);
    if (kind === 'receipt') {
      const got = x.dir === 'in', line = !staff && L.statement(state, L.compute(state).rows, key, '0000', '9999').lines.find(l => l.kind === 'receipt' && l.item.n === x.n), of = v => { const b = owedBy({ [x.cur]: Math.abs(v) < 0.0005 ? 0 : v })[0]; return inLine(b).s; };
      const after = line ? line.after[x.cur] || 0 : 0;
      return paperOf(Object.assign(top, {
        title: got ? T('رسید دریافت') : T('رسید پرداخت'), latin: got ? 'RECEIPT' : 'PAYMENT', state: { tone: 'good', icon: 'done', title: got ? T('دریافت شد') : T('پرداخت شد'), text: T('این مبلغ در حساب شما ثبت شد.') },
        saying: got ? T('از شما دریافت کردیم') : T('به شما پرداخت کردیم'), amount: fmt(x.amount), unit: unit(x.cur), words: x.cur === 'IRT' && x.amount >= 1000 ? inWords(x.amount) : '', rows: [[T('مشتری'), name]].concat(place(x.place)),
        sum: line ? { title: T('حساب {0} شما', label(x.cur)), rows: [[T('مانده قبل'), of(after - line.delta[x.cur])], [T('این رسید'), m(x.amount, x.cur)]], label: T('مانده بعد از این رسید'), value: of(after) } : { title: T('جمع'), rows: [], label: T('این رسید'), value: m(x.amount, x.cur) }
      }));
    }
    const own = x.side !== 'deal' || !key || L.nameKey(x.customer) === key, all = L.legs(x), mine = own ? all.slice(0, 2) : all.slice(2), get = mine.find(l => l.dir === 'out'), give = mine.find(l => l.dir === 'in'), done = own ? x.settled : x.settled2, plain2 = x.side === 'buy' || x.side === 'sell';
    const wait = x.due && dues().find(t => t.item.n === x.n), left = wait ? wait.legs.filter(l => l.key === key) : [], share = left.length ? left.reduce((a, l) => a + 1 - l.left / l.amount, 0) / left.length : 1, open = left.some(l => l.left > 0);
    const first = plain2 ? mine[0] : get, last = plain2 ? mine[1] : give, says = l => (l.dir === 'in' ? (done ? T('شما دادید') : T('شما می‌دهید')) : done ? T('شما گرفتید') : T('شما می‌گیرید')), rate = x.fx && (own ? x.fx.buy || x.fx.sell : x.fx.sell);
    return paperOf(Object.assign(top, {
      title: T('فیش معامله'), latin: 'EXCHANGE SLIP',
      state: done ? { tone: 'good', icon: 'done', title: T('تسویه شده'), text: T('داد و گرفت این معامله انجام شده.') } : open ? { tone: 'wait', icon: 'wait', share, title: x.due === L.addDays(x.date, 1) ? T('معامله فردایی') : T('تحویل در روز دیگر'), text: T('تحویل: {0}', both(x.due)) } : { tone: 'info', icon: 'open', title: T('ثبت در حساب'), text: T('این معامله در حساب شما ثبت شد.') },
      saying: x.side === 'buy' ? T('از شما خریدیم') : x.side === 'sell' ? T('به شما فروختیم') : says(first), amount: fmt(first.amount), unit: unit(first.cur),
      rows: (name ? [[T('مشتری'), name]] : []).concat(plain2 ? [[T('نرخ هر {0}', unit(x.cur)), `${exact(x.rate)} ${T('تومان')}`]] : rate ? [[T('ریت'), exact(rate)]] : [], plain2 ? place(x.place) : place(x.place, x.place2 ? T('شهر {0}', unit(x.cur)) : '').concat(place(x.place2, T('شهر {0}', unit(x.cur2))))),
      sum: { title: T('حساب این معامله'), rows: [[says(first), m(first.amount, first.cur)]], label: says(last), value: m(last.amount, last.cur) }
    }));
  }
  // The statement as its customer will get it, on its page. Print takes these pictures too.
  let drawn = null, paperUrls = [];
  async function fillPaper() {
    const box = $('.paper'), key = box.dataset.key;
    try {
      const pages = await window.Paper.make('statement', statementDoc(key), LETTERHEAD);
      if (!box.isConnected) return;
      paperUrls.forEach(u => URL.revokeObjectURL(u));
      paperUrls = pages.map(p => URL.createObjectURL(new Blob([p.data], { type: 'image/jpeg' })));
      box.replaceChildren(...paperUrls.map((u, i) => { const img = new Image(pages[i].w, pages[i].h); img.src = u; img.alt = `${T('صورت‌حساب')} · ${T('صفحه {0} از {1}', fmt(i + 1), fmt(pages.length))}`; return img; }));
      box.nextElementSibling.classList.add('no-print');
      await Promise.all([...box.children].map(i => i.decode()));
    } catch (e) { /* the table under it says the same */ }
  }
  // A slip is looked at first. It goes out as a picture, which WhatsApp shows at once.
  let slipReady = null;
  async function openSlip(kind, n, key) {
    const x = state[LISTS[kind]].find(y => y.n === n);
    if (!x) return;
    const names = partiesOf(x), at = key || L.nameKey(names[0] || '');
    slipReady = null;
    show(`<form class="slip">${titleBar(T('فیش مشتری'))}${names.length > 1 ? `<div class="actions wrap">${names.map(v => btn('slip', esc(v), { cls: L.nameKey(v) === at ? 'primary' : '', attrs: `data-kind="${kind}" data-n="${n}" data-key="${esc(L.nameKey(v))}" aria-pressed="${L.nameKey(v) === at}"` })).join('')}</div>` : ''}
      <div class="slippic" role="status">${T('چند لحظه صبر کنید…')}</div><div class="actions">${btn('slip-send', T('فرستادن فیش'), { cls: 'primary', icon: 'share', attrs: 'disabled' })}${btn('slip-pdf', 'PDF', { attrs: 'disabled' })}</div></form>`);
    const box = dialog.querySelector('.slippic');
    try {
      const pages = await window.Paper.make('slip', slipDoc(kind, x, at), LETTERHEAD);
      if (!box.isConnected) return;
      const name = `slip-${x.date}${x.ref ? '-' + x.ref : ''}`, url = URL.createObjectURL(new Blob([pages[0].data], { type: 'image/jpeg' })), img = new Image(pages[0].w, pages[0].h);
      slipReady = { picture: new File([pages[0].data], name + '.jpg', { type: 'image/jpeg' }), pdf: () => new File([window.Pdf.build(pages)], name + '.pdf', { type: 'application/pdf' }) };
      img.onload = () => URL.revokeObjectURL(url); img.alt = T('فیش مشتری'); img.src = url; box.replaceChildren(img);
      dialog.querySelectorAll('[data-act=slip-send], [data-act=slip-pdf]').forEach(b => { b.disabled = false; });
    } catch (e) { if (box.isConnected) box.textContent = T('فیش ساخته نشد. دوباره امتحان کنید.'); }
  }
  // After a save: one touch to the slip of what was just saved.
  const savedWith = (text, kind, item) => (partiesOf(item).length ? toast(text, T('فرستادن فیش'), () => openSlip(kind, item.n)) : toast(text));
  function saveContact(form) {
    const f = new FormData(form), next = copy();
    next.contact = Object.fromEntries(['phone', 'whatsapp', 'address'].map(n => [n, L.toLatinDigits(f.get(n)).trim()]));
    // Other numbers than those in the picture: from now on they are written out.
    const was = state.contact || {};
    next.contact.card = ['phone', 'whatsapp', 'address'].every(n => next.contact[n] === (was[n] || '')) ? was.card || '' : '';
    if (commit(next)) { delete form.dataset.dirty; toast(T('ذخیره شد')); if (stale) refresh(); }
  }
  // Hands a file to the phone's share sheet, or saves it where there is none.
  async function handOver(file, done) {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    download(file.name, file, file.type); toast(done);
  }
  let making = false;
  async function makePdf(name, build) {
    if (making) return;
    making = true; toast(T('چند لحظه صبر کنید…'));
    try { await handOver(new File([await build()], name, { type: 'application/pdf' }), T('فایل PDF ذخیره شد')); } catch (e) { toast(T('PDF ساخته نشد. از دکمه چاپ استفاده کنید.')); } finally { making = false; }
  }
  const savePdf = (doc, name) => makePdf(name, () => window.Pdf.make(Object.assign({ rtl: lang !== 'tr', page: (i, n) => T('صفحه {0} از {1}', fmt(i), fmt(n)) }, doc)));
  const pdf = key => makePdf(`statement-${account(data().c, key).to}.pdf`, async () => window.Pdf.build(await window.Paper.make('statement', statementDoc(key), LETTERHEAD)));

  /* ---------- counting the boxes ---------- */

  let countCity = '*';
  function countHand() {
    if (countCity === '*') return data().hand;
    const c = L.byCity(state).find(x => '=' + x.key === countCity);
    return c ? c.cur : {};
  }
  // Nothing written is '', and what is not a number is NaN.
  const counted = (form, id) => { const s = form.elements[id].value.trim(); return s ? amt(s, id) : ''; };
  function previewCount(form) {
    const hand = countHand();
    L.ALL_IDS.forEach(id => {
      const v = counted(form, id), x = v === '' ? 0 : L.near({ real: v, book: hand[id] || 0 }), out = form.querySelector(`output[data-id=${id}]`);
      out.className = v === '' || isNaN(v) ? '' : x ? (x < 0 ? 'bad' : 'warn') : 'good';
      out.textContent = v === '' || isNaN(v) ? '' : x ? `${x < 0 ? T('کسری') : T('اضافه')} ${fmt(Math.abs(x))}` : T('درست');
    });
  }
  function saveCount(form) {
    const hand = countHand(), items = {}, say = s => { form.querySelector('.error').textContent = s; };
    for (const id of L.ALL_IDS) { const v = counted(form, id); if (v === '') continue; if (isNaN(v) || v < 0) { say(T('همه خانه‌ها باید عدد باشند.')); return; } items[id] = { real: v, book: hand[id] || 0 }; }
    if (!Object.keys(items).length) { say(T('حداقل یک صندوق را بشمارید.')); return; }
    const next = copy(), city = countCity !== '*', place = city ? (L.byCity(state).find(x => '=' + x.key === countCity) || { name: '' }).name : '', day = L.today();
    let n = newN();
    next.counts.push({ n, date: day, note: form.elements.note.value.trim(), city, place, items });
    if (form.elements.fix.checked) Object.keys(items).forEach(id => { const x = L.near(items[id]); if (x) next.moves.push({ n: ++n, date: day, note: x < 0 ? T('کسری شمارش') : T('اضافه شمارش'), dir: x < 0 ? 'out' : 'in', cur: id, amount: Math.abs(x), place, personal: false }); });
    next.seq = n;
    if (commit(next)) { render(); toast(T('شمارش ثبت شد')); }
  }

  // Written for the customer, so it says nothing about the user's own profit.
  function statement(key) {
    const c = data().people.find(x => x.key === key), lines = [T('صورت‌حساب {0}', c.name), both(L.today()), ''];
    L.ALL_IDS.forEach(id => { const b = c.cur[id].balance; if (b) lines.push(`${b > 0 ? T('بدهی شما') : T('طلب شما')}: ${plainMoney(Math.abs(b), id)}`); });
    if (lines.length === 3) lines.push(T('حساب تسویه است.'));
    return lines.join('\n');
  }

  const share = key => send(statement(key), T('متن صورت‌حساب کپی شد'));
  async function send(text, done) {
    if (navigator.share) {
      try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast(done); } catch (e) { toast(T('کپی نشد. از دکمه چاپ استفاده کنید.')); }
  }

  function csv(list) {
    const day = x => { const j = L.toJalali(x.date); return [`${j.y}/${String(j.m).padStart(2, '0')}/${String(j.d).padStart(2, '0')}`, x.date]; };
    const c = L.compute(state), dates = [T('تاریخ شمسی'), T('تاریخ میلادی')];
    const rows = {
      trades: () => [dates.concat(T('نوع'), T('ارز'), T('مقدار'), T('نرخ'), T('مبلغ'), T('سود'), T('مشتری'), T('رسید'), T('تسویه شده'), T('توضیح'), T('شهر'), T('ارز دوم'), T('مقدار دوم'), T('شهر دوم'), T('همکار'), T('مقدار با همکار'), T('سود ارزی'), T('ریت خرید'), T('ریت فروش'), T('روز تحویل'))].concat(c.rows.map(t => day(t).concat(t.side === 'swap' || t.side === 'deal' ? T('تبدیل') : t.side === 'buy' ? T('خرید') : T('فروش'), label(t.cur), t.amount, t.rate, t.total, t.profit === null ? '' : t.profit, t.customer, t.ref, t.settled ? T('بله') : '', t.note, t.place || '', t.cur2 ? cur(t.cur2) : '', t.amount2 || '', t.place2 || '', t.partner || '', t.amount3 || '', t.gain || '', (t.fx && t.fx.buy) || '', (t.fx && t.fx.sell) || '', t.due || ''))),
      receipts: () => [dates.concat(T('نوع'), T('مشتری'), T('مبلغ'), T('ارز'), T('رسید'), T('توضیح'), T('شهر'))].concat(state.receipts.slice().sort(L.inOrder).map(r => day(r).concat(r.dir === 'in' ? T('دریافت') : T('پرداخت'), r.customer, r.amount, label(r.cur), r.ref, r.note, r.place || ''))),
      moves: () => [dates.concat(T('نوع'), T('مبلغ'), T('ارز'), T('بابت'), T('شهر یا حساب'))].concat(c.moves.map(m => day(m).concat(m.personal && m.dir === 'expense' ? T('خرج شخصی') : T(MOVES[m.dir]), m.amount, label(m.cur), m.note, m.place || m.bank || '')))
    }[list]();
    download(`sarrafi-${list}-${L.today()}.csv`, L.toCsv(rows), 'text/csv;charset=utf-8');
  }

  // One customer's entries with the balance after each. It holds no profit, so it can be sent on.
  function fileCsv(key) {
    const d = data(), p = L.profile(state, d.c, key, L.today()), rows = [[T('تاریخ شمسی'), T('تاریخ میلادی'), T('شرح'), T('ارز'), T('بدهکار'), T('بستانکار'), T('مانده')]];
    folded(p.events).forEach(l => { const j = L.toJalali(l.date), day = [`${j.y}/${String(j.m).padStart(2, '0')}/${String(j.d).padStart(2, '0')}`, l.date], ids = L.ALL_IDS.filter(id => l.delta[id]); (ids.length ? ids : ['']).forEach(id => rows.push(day.concat(describe(l, key), id ? label(id) : '', l.delta[id] > 0 ? l.delta[id] : '', l.delta[id] < 0 ? -l.delta[id] : '', id ? l.after[id] : ''))); });
    download(`sarrafi-customer-${L.today()}.csv`, L.toCsv(rows), 'text/csv;charset=utf-8');
  }

  async function restore(file) {
    let next;
    try { next = L.readBackup(JSON.parse(await file.text())); } catch (e) { toast(T(e instanceof SyntaxError ? 'این فایل، پشتیبان این برنامه نیست.' : e.message)); return; }
    confirmBox(T('برگرداندن پشتیبان'), T('{0} معامله و {1} فیش جای داده‌های فعلی ({2} معامله و {3} فیش) را می‌گیرد.', fmt(next.trades.length), fmt(next.receipts.length), fmt(state.trades.length), fmt(state.receipts.length)), T('جایگزین کن'), () => {
      broken = false;
      if (commit(next, true)) { render(); toast(T('پشتیبان برگشت')); }
    });
  }

  function sample() {
    const s = L.emptyState(), d = n => L.addDays(L.today(), -n), [a, b, c] = [1, 2, 3].map(i => `${T('مشتری نمونه')} ${plain.format(i)}`);
    const t = (ago, side, id, amount, rate, customer, settled) => s.trades.push({ n: ++s.seq, date: d(ago), side, cur: id, amount, rate, customer, settled: !!settled, ref: '', note: '' });
    const r = (ago, dir, id, amount, customer, ref) => s.receipts.push({ n: ++s.seq, date: d(ago), dir, cur: id, amount, customer, ref, note: '' });
    const m = (ago, dir, id, amount, note) => s.moves.push({ n: ++s.seq, date: d(ago), dir, cur: id, amount, note });
    s.opening.IRT = 5e9;
    t(13, 'buy', 'USD', 8000, 100000, a); t(12, 'sell', 'USD', 1500, 101200, b, true); t(11, 'buy', 'USDT', 6000, 99500, c); t(10, 'buy', 'TRY', 90000, 2400, c, true); t(9, 'sell', 'USD', 2000, 99400, c);
    t(8, 'buy', 'AED', 20000, 27200, a, true); t(7, 'sell', 'TRY', 30000, 2465, b); t(6, 'buy', 'EUR', 2500, 117000, a, true); t(5, 'sell', 'EUR', 900, 118600, c, true); t(4, 'sell', 'USDT', 2500, 100400, b);
    t(3, 'sell', 'AED', 7000, 27600, a); t(2, 'buy', 'CNY', 20000, 14100, b, true); t(1, 'sell', 'TRY', 25000, 2480, a, true); t(0, 'sell', 'USD', 1000, 102900, b);
    r(8, 'in', 'IRT', 120000000, b, '4821'); r(4, 'out', 'IRT', 600000000, a, '1093'); r(3, 'in', 'USD', 8000, a, '7750');
    m(6, 'expense', 'IRT', 1500000, T('اجاره')); m(2, 'expense', 'IRT', 400000, T('کارمزد بانک'));
    s.people.push({ name: b, phone: '', note: T('معمولاً عصرها جواب می‌دهد.'), due: L.today(), dueText: T('یادآوری تسویه تومان') });
    if (commit(s)) { render(); toast(T('داده نمونه است؛ از تنظیمات پاکش کنید.')); }
  }

  /* ---------- events ---------- */

  // Puts back only what was removed: others may have changed meanwhile on another device.
  const undo = batch => toast(T('حذف شد'), T('برگردان'), () => { const next = copy(); L.restore(next, batch); if (commit(next)) render(true); });

  const actions = {
    'trash-back': b => { const next = copy(); L.restore(next, +b.dataset.n); if (commit(next)) { render(true); toast(T('برگشت')); } },
    'trash-empty': () => confirmBox(T('خالی کردن سطل زباله'), T('همه چیزهای داخل سطل برای همیشه پاک می‌شود.'), T('خالی کردن'), () => { if (commit(Object.assign(copy(), { trash: [] }))) render(); }),
    pdf: b => pdf(b.dataset.key), 'sheet-pdf': () => sheetPdf(), 'day-pdf': b => dayPdf(b.dataset.day),
    'audit-fine': b => { pref(FINE, JSON.stringify([...fine()].slice(-400).concat(b.dataset.key))); render(true); }, 'audit-again': () => { pref(FINE, '[]'); render(true); },
    'books-open': () => confirmBox(T('باز کردن حساب‌ها'), T('معامله‌ها و فیش‌های روزهای بسته دوباره قابل تغییر می‌شود.'), T('باز کردن'), () => { const next = copy(); next.closed = ''; if (commit(next)) render(true); }), 'month-pdf': () => monthPdf(),
    'lock-set': () => openLock(), 'lock-off': () => confirmBox(T('برداشتن قفل'), T('برنامه بدون رمز باز می‌شود.'), T('برداشتن قفل'), () => { localStorage.removeItem(LOCK); render(true); }),
    'lock-forgot': () => showLock(true), 'lock-back': () => showLock(),
    // Looks for a new version at once; a found one starts by itself, as in the code at the end.
    update: async () => {
      if (!swReg) { toast(T('به سرور وصل نشد. اینترنت را ببینید و دوباره بزنید.')); return; }
      toast(T('در حال بررسی…'));
      try { await swReg.update(); } catch (e) { toast(T('به سرور وصل نشد. اینترنت را ببینید و دوباره بزنید.')); return; }
      const w = swReg.installing || swReg.waiting;
      if (!w) { toast(T('آخرین نسخه را دارید.')); return; }
      toast(T('نسخه تازه در حال دانلود است…'));
      if (w.state === 'installed') w.postMessage('activate');
      else w.addEventListener('statechange', () => { if (w.state === 'redundant') toast(T('دانلود کامل نشد. اینترنت را ببینید و دوباره بزنید.')); });
    },
    new: b => { const x = b.dataset, preset = {}; if (x.name) preset.customer = x.name; if (x.cur) preset.cur = x.cur; if (x.dir) preset.dir = x.dir; if (x.amount) preset.amount = +x.amount; if (x.side) preset.side = x.side; if (x.bank !== undefined) preset.bank = x.bank; if (x.lot) preset.lot = +x.lot; if (x.with) preset.with = +x.with; if (x.back) Object.assign(preset, { back: +x.back, unit: 'toman' }); openForm(x.kind || 'trade', null, preset); },
    edit: b => { const x = state[LISTS[b.dataset.kind]].find(y => y.n === +b.dataset.n); if (x) openForm(b.dataset.kind, x); },
    person: b => openPerson(b.dataset.key),
    'person-delete': b => {
      const c = data().people.find(x => x.key === b.dataset.key);
      if (!c) return;
      const gone = L.removePerson(copy(), c.name), open = L.ALL_IDS.filter(id => c.cur[id].balance), n = gone.trades.length, r = gone.receipts.length;
      const text = [n || r ? T('{0} معامله و {1} فیش این مشتری هم پاک می‌شود و سود و صندوق‌ها از نو حساب می‌شود.', fmt(n), fmt(r)) : T('این مشتری معامله و فیشی ندارد که پاک شود.')]
        .concat(open.length ? T('حسابش هنوز باز است: {0}.', open.map(id => `${money(Math.abs(c.cur[id].balance), id)} (${status(c.cur[id].balance)})`).join(lang === 'tr' ? ', ' : '، ')) : [])
        .concat(gone.deals.length ? T('{0} تبدیل که طرف دیگری هم دارد می‌ماند و فقط نام این مشتری از آن برداشته می‌شود.', fmt(gone.deals.length)) : []).join('<br>');
      confirmBox(T('حذف «{0}»', esc(c.name)), text, T('حذف مشتری'), () => {
        const next = copy(), batch = L.discard(next, L.removePerson(next, c.name), c.name, newN(), L.today());
        if (!commit(next)) return;
        if (location.hash.startsWith('#/c/')) location.hash = '#/customers'; else render(true);
        undo(batch);
      });
    },
    'photo-pick': () => dialog.querySelector('.photo-file').click(),
    'photo-off': () => { picked = 'none'; paintPhoto(); },
    'photo-big': b => b.classList.toggle('big'),
    market: b => fillRates(b.closest('form')),
    'share-code': () => send(shared, T('کپی شد')),
    forgot: () => show(`<form novalidate data-kind="recover">${titleBar(T('رمز را فراموش کرده‌ام'))}<p class="muted">${T('کد بازیابی‌ای را که قبلاً ساخته‌اید بنویسید و رمز تازه بگذارید.')}</p>${field(T('ایمیل'), 'email', '', 'type="email" dir="ltr" maxlength="200"')}${field(T('کد بازیابی'), 'code', '', 'dir="ltr" maxlength="60" autocapitalize="characters" spellcheck="false"')}${field(T('رمز تازه (حداقل ۸ حرف)'), 'password', '', 'type="password" dir="ltr" maxlength="70"').replace('autocomplete="off"', 'autocomplete="new-password"')}<p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('عوض کردن رمز و ورود')}</button></div></form>`),
    recovery: () => confirmBox(T('کد بازیابی'), T('یک کد تازه ساخته می‌شود و فقط همین یک بار نشان داده می‌شود. اگر قبلاً کدی ساخته‌اید، دیگر کار نمی‌کند.'), T('بساز'), async () => {
      try { const code = await S.newRecovery(); showCode(T('کد بازیابی'), code, `<p>${T('این کد را روی کاغذ بنویسید یا جای امنی نگه دارید و به کسی ندهید. با آن و ایمیل‌تان می‌شود رمز را عوض کرد. هر کد یک بار کار می‌کند.')}</p>`, code); } catch (e) { toast(why(e)); }
    }),
    invite: async () => {
      try {
        const code = (await S.invite()).match(/.{1,4}/g).join('-');
        showCode(T('افزودن همکار'), code, `<p>${T('این کد را برای همکارتان بفرستید. یک بار و تا ۲۴ ساعت کار می‌کند.')}</p><p class="muted">${T('همکار برنامه را باز می‌کند، در تنظیمات «ساخت حساب تازه» را می‌زند، بعد «کد همکاری دارم» را می‌زند و این کد را می‌نویسد.')}</p>`,
          [T('برای وصل شدن به دفتر صرافی:'), T('۱. این لینک را باز کنید: {0}', appLink()), T('۲. در تنظیمات، «ساخت حساب تازه» را بزنید.'), T('۳. «کد همکاری دارم» را بزنید و این کد را بنویسید: {0}', code)].join('\n'));
      } catch (e) { toast(why(e)); }
    },
    dismiss: b => { const { member, name } = b.dataset; confirmBox(T('قطع دسترسی «{0}»', esc(name)), T('دیگر چیزی ثبت نمی‌کند و چیزی نمی‌بیند. آنچه تا حالا ثبت کرده در دفتر شما می‌ماند.'), T('قطع دسترسی'), async () => { try { await S.dismiss(member); toast(T('دسترسی قطع شد')); } catch (e) { toast(why(e)); } if ($('#staff')) fillStaff(); }); },
    join: () => show(`<form novalidate data-kind="join">${titleBar(T('کد همکاری دارم'))}<p class="muted">${T('معامله‌ها و فیش‌هایی که ثبت می‌کنید به دفتر صاحب کد می‌رود.')}</p>${field(T('نام شما'), 'name', '', 'maxlength="60"')}${field(T('کد'), 'code', '', 'dir="ltr" maxlength="30" autocapitalize="characters" spellcheck="false"')}<p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('وصل شدن')}</button></div></form>`),
    copy: async b => { try { await navigator.clipboard.writeText(b.dataset.text); toast(T('کپی شد')); } catch (e) { toast(T('کپی نشد.')); } },
    'file-csv': b => fileCsv(b.dataset.key),
    'doc-add': b => { docKey = b.dataset.key; $('#doc-file').click(); },
    'doc-open': async b => {
      const { doc, key } = b.dataset;
      show(`<form>${titleBar(T('مدارک'))}<img class="full" alt=""><p class="small muted" role="status">${T('عکس در حال باز شدن…')}</p><div class="actions">${btn('close', T('بستن'))}<button type="button" class="btn danger" id="doc-del">${T('برداشتن عکس')}</button></div></form>`);
      $('#doc-del').onclick = () => { if (changeDocs(key, list => list.filter(x => x !== doc))) { dialog.close(); render(true); toast(T('حذف شد')); } };
      const say = s => { const p = dialog.querySelector('[role=status]'); if (p) p.textContent = s; };
      try { const url = URL.createObjectURL(await S.getPhoto(doc)), img = dialog.querySelector('.full'); if (img) { img.onload = () => URL.revokeObjectURL(url); img.src = url; } say(''); } catch (e) { say(T('عکس پیدا نشد. شاید هنوز از دستگاه دیگر نرسیده.')); }
    },
    sources: () => openSources(), 'market-now': async () => { const was = heard; await autoRates(true); toast(heard > was ? T('نرخ‌ها به‌روز شد') : T('به سرور وصل نشد. اینترنت را ببینید و دوباره بزنید.')); },
    round: () => openRound(),
    'own-set': b => openOwnSet(b.dataset.bank || ''), 'debts-pdf': () => debtsPdf(), 'why-pdf': b => whyPdf(b.dataset.key), flip: b => { const s = b.closest('form').querySelector('[name=pair]'), [x, y] = s.value.split('/'); s.value = `${y}/${x}`; previewParity(); },
    quick: b => openPair(b.dataset.name ? { customer: b.dataset.name } : {}),
    'flow-go': b => flowGo(+b.dataset.n),
    'flow-back': () => flowPage(+dialog.querySelector('form.flow').dataset.step - 1),
    'flow-save': b => savePair(b.closest('form'), true),
    'sale-add': () => { const all = dialog.querySelectorAll('.sale[data-i]'); if (all.length >= 10) { toast(T('حداکثر ۱۰ فروش در یک بار.')); return; } const i = +all[all.length - 1].dataset.i + 1; $('#sales').insertAdjacentHTML('beforeend', saleBox(i)); delete dialog.querySelector('form').dataset.hints; previewPair(); dialog.querySelector(`[name=amount${i}]`).focus(); },
    remove: b => askRemove(b.dataset.kind, +b.dataset.n), hide: b => setHidden([[b.dataset.kind, +b.dataset.n]], true), unhide: b => setHidden([[b.dataset.kind, +b.dataset.n]], false),
    'hide-all': b => {
      const d = data(), ids = fileList(L.profile(state, d.c, b.dataset.key, L.today())).map(e => [e.kind, e.item.n]), old = filters.side === 'hidden';
      if (old) { setHidden(ids, false); return; }
      confirmBox(T('پنهان کردن تراکنش‌ها'), T('{0} تراکنشی که الان در لیست می‌بینید از لیست برداشته می‌شود. مانده، طلب و بدهی عوض نمی‌شود و هر وقت خواستید برمی‌گردد.', fmt(ids.length)), T('پنهان کن'), () => setHidden(ids, true));
    },
    'sale-off': b => { const box = b.closest('.sale'); shots.delete(box.dataset.i); box.remove(); previewPair(); },
    'fill-name': b => { dialog.querySelector(`[name=${b.closest('.recent').dataset.for}]`).value = b.textContent; previewPair(); },
    'fill-balance': b => { const form = dialog.querySelector('form'), v = +b.dataset.v; form.querySelector(`[name=cur][value=${b.dataset.id}]`).checked = true; form.querySelector(`[name=dir][value=${v > 0 ? 'in' : 'out'}]`).checked = true; form.elements.amount.value = exact(Math.abs(v)); showGold(); paintTwin(); },
    'fill-rate': b => { dialog.querySelector('[name=rate]').value = exact(+b.dataset.v); previewPair(); },
    'pay-all': () => { dialog.querySelectorAll('.leg input[value=all]').forEach(i => { i.checked = true; }); previewPair(); },
    'pay-none': () => { dialog.querySelectorAll('.leg input[value=""]').forEach(i => { i.checked = true; }); previewPair(); },
    'shot-pick': b => { shotKey = b.closest('.shot').dataset.k; $('#shot-file').click(); },
    'shot-off': b => { const k = b.closest('.shot').dataset.k; shots.delete(k); paintShot(k); },
    people: openPeople,
    old: b => openOld({ customer: b.dataset.name, cur: b.dataset.cur }),
    'old-delete': b => {
      const { name, cur: id } = b.dataset, was = state.people.find(x => L.nameKey(x.name) === L.nameKey(name)).debts[id];
      if (!commit(L.setDebt(copy(), name, id, 0))) return;
      dialog.close(); render(true);
      toast(T('حذف شد'), T('برگردان'), () => { if (commit(L.setDebt(copy(), name, id, was))) render(true); });
    },
    rates: openRates,
    fill: b => { dialog.querySelector('[name=note]').value = b.textContent; if (b.dataset.personal !== undefined) dialog.querySelector(`[name=personal][value="${b.dataset.personal}"]`).checked = true; showWhere(); },
    close: () => dialog.close(),
    delete: b => {
      const k = LISTS[b.dataset.kind], n = +b.dataset.n, mate = k === 'receipts' ? twinOf(state.receipts.find(r => r.n === n)) : null, tied = k === 'trades' ? state.receipts.filter(r => r.with === n) : mate ? [mate] : [];
      const go = also => {
        const next = copy(), gone = { [k]: next[k].filter(x => x.n === n) };
        if (!gone[k].length) return;
        next[k] = next[k].filter(x => x.n !== n);
        if (also) { const ids = new Set(tied.map(r => r.n)); gone.receipts = (gone.receipts || []).concat(next.receipts.filter(r => ids.has(r.n))); next.receipts = next.receipts.filter(r => !ids.has(r.n)); }
        const batch = L.discard(next, gone, '', newN(), L.today());
        if (!commit(next)) return;
        if (dialog.open) dialog.close();
        render(true); undo(batch);
      };
      if (!tied.length) { go(false); return; }
      show(`<form>${titleBar(mate ? T('حذف فیش') : T('حذف معامله'))}<p>${mate ? T('این فیش با فیش «{0}» جفت است. هر دو حذف شود؟', esc(mate.customer)) : T('این معامله {0} فیش دریافت و پرداخت هم دارد. آنها هم حذف شوند؟', fmt(tied.length))}</p><div class="actions wrap"><button type="button" class="btn danger" id="with-all">${mate ? T('هر دو فیش') : T('معامله و فیش‌ها')}</button><button type="button" class="btn" id="only-trade">${mate ? T('فقط همین فیش') : T('فقط معامله')}</button></div></form>`);
      $('#with-all').onclick = () => go(true); $('#only-trade').onclick = () => go(false);
    },
    'due-done': b => {
      const next = copy(), p = next.people.find(x => L.nameKey(x.name) === b.dataset.key);
      Object.assign(p, { due: '', dueText: '' });
      if (commit(next)) { render(true); toast(T('پیگیری انجام شد')); }
    },
    more: () => { limit += 200; render(true); },
    month: b => { let m = month.m + +b.dataset.by, y = month.y; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } month = { y, m }; render(true); },
    bar: b => { document.querySelectorAll('.bars button').forEach(x => x.setAttribute('aria-pressed', x === b)); $('#readout').textContent = b.getAttribute('aria-label'); },
    share: b => share(b.dataset.key),
    print: async () => { if ($('.paper')) await drawn; window.print(); },
    slip: b => openSlip(b.dataset.kind, +b.dataset.n, b.dataset.key), 'slip-send': () => { if (slipReady) handOver(slipReady.picture, T('عکس فیش ذخیره شد')); }, 'slip-pdf': () => { if (slipReady) handOver(slipReady.pdf(), T('فایل PDF ذخیره شد')); },
    csv: b => csv(b.dataset.list),
    sample,
    backup: () => {
      if (broken) { toast(T('داده‌ها خوانده نشد؛ پشتیبان گرفته نشد.')); return; }
      download(`sarrafi-backup-${L.today()}.json`, JSON.stringify(state), 'application/json');
      pref(BACKUP, L.today()); render(true);
    },
    restore: () => $('#file').click(),
    password: () => show(`<form novalidate data-kind="password">${titleBar(T('تغییر رمز'))}${field(T('رمز تازه (حداقل ۸ حرف)'), 'password', '', 'type="password" dir="ltr" maxlength="70"').replace('autocomplete="off"', 'autocomplete="new-password"')}<p class="error" role="alert"></p><div class="actions"><button class="btn primary">${T('ذخیره')}</button></div></form>`),
    signout: () => {
      const n = S.status().pending;
      confirmBox(T('خروج از حساب'), n ? T('{0} مورد هنوز به حساب نرسیده و با خروج از بین می‌رود. بهتر است اول به اینترنت وصل شوید.', fmt(n)) : T('داده‌ها از این دستگاه پاک می‌شود ولی در حساب شما می‌ماند.'), T('خروج'), () => { S.signOut(); load(); render(); toast(T('از حساب خارج شدید')); });
    },
    wipe: () => confirmBox(T('پاک کردن همه داده‌ها'), S.status().on ? T('همه معاملات، فیش‌ها، صندوق‌ها و مشتری‌ها از حساب و همه دستگاه‌ها پاک می‌شود و فقط با فایل پشتیبان برمی‌گردد.') : T('همه معاملات، فیش‌ها، صندوق‌ها و مشتری‌ها از این دستگاه پاک می‌شود و فقط با فایل پشتیبان برمی‌گردد.'), T('همه را پاک کن'), () => { broken = false; if (commit(L.emptyState())) { render(); toast(T('پاک شد')); } }),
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
    // Pressed twice: the first one has saved and closed the form, so the second must do nothing.
    if (dialog.contains(e.target) && !dialog.open) return;
    const f = e.target, save = { person: savePerson, people: savePeople, rates: saveRates, old: saveOld, swap: saveSwap, parity: saveParity, own: saveOwn, 'own-set': saveOwnSet, pair: savePair, round: saveRound, lock: saveLock, unlock, 'unlock-password': unlockPassword, password: changePassword, join, recover, login: x => login(x, !!e.submitter && e.submitter.value === 'new') }[f.dataset.kind];
    if (f.id === 'count') saveCount(f); else if (f.id === 'opening') saveOpening(f); else if (f.id === 'contact') saveContact(f); else if (f.id === 'close-books') closeBooks(f); else if (save) save(f); else if (f.dataset.kind) saveEntry(f);
  });

  /* Groups thousands while typing and keeps the caret beside the same digit.
     A separator the user types is always the decimal point; the ones already there are grouping. */
  function group(input, e) {
    const [sep, dec] = lang === 'tr' ? ['.', ','] : ['٬', '٫'];
    let raw = L.toLatinDigits(input.value), at = input.selectionStart;
    const neg = /^\s*[-−]/.test(raw) && input.name === 'IRT';
    if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop') { raw = L.guessNumber(raw).replace('.', 'D'); at = raw.length; }
    else {
      const typed = /^[.,٬٫]$/.test(e.data || '') && at > 0;
      if (typed) raw = raw.slice(0, at - 1) + (raw.includes(dec) && raw.indexOf(dec) !== at - 1 ? '' : 'D') + raw.slice(at);
      raw = raw.split(dec).join('D');
      at = Math.min(at, raw.length);
    }
    const right = raw.slice(at).replace(/[^\dD]/g, '').length, s = raw.replace(/[^\dD]/g, ''), dot = s.indexOf('D');
    const whole = (dot < 0 ? s : s.slice(0, dot)).replace(/^0+(?=\d)/, ''), tail = dot < 0 ? '' : dec + s.slice(dot + 1).replace(/D/g, '');
    const out = (neg ? '-' : '') + digits(whole.replace(/\B(?=(\d{3})+$)/g, sep) + tail);
    let pos = out.length;
    for (let left = right; left > 0 && pos > 0; pos--) if (out[pos - 1] !== sep) left--;
    input.value = out;
    input.setSelectionRange(pos, pos);
  }

  document.addEventListener('input', e => {
    const x = e.target;
    if (x.matches('input.n') && !/^ref/.test(x.name)) group(x, e);
    const typing = x.closest('#opening, #contact, #count, form[data-kind=login]');
    if (typing) typing.dataset.dirty = '1';
    if (x.matches('.date select')) {
      const box = x.closest('fieldset'), out = box.querySelector('.greg'), v = n => +box.querySelector(`[name=${n}]`).value;
      if (out) out.textContent = gregText(cal().from(v('jy'), v('jm'), v('jd')));
    }
    const day = x.closest('form[data-day]');
    if (day) { const iso = readDate(new FormData(day)); if (iso) location.hash = '#/day/' + iso; return; }
    const range = x.closest('form[data-range]');
    if (range) { const day = readDate(new FormData(range)); if (day) { ranges[range.dataset.range] = day; render(true); } return; }
    if (x.closest('#count')) { if (x.name === 'city') { countCity = x.value; render(true); } else previewCount(x.form); return; }
    if (x.closest('form[data-kind=rates]')) { if (x.name === 'auto') { if (x.checked) fillRates(x.form); } else x.form.elements.auto.checked = false; return; }
    if (x.name === 'back') x.closest('#back').dataset.touched = '1';
    if (x.name.startsWith('when') && x.closest('.sale')) x.closest('.sale').dataset.own = '1';
    if (x.name === 'unit') {
      pref(UNIT, x.value);
      // An entry opened again keeps its size: only the way it is written changes.
      const f = x.form, v = L.parseNum(f.elements.amount.value, lang), r = L.parseNum(f.elements.rate.value, lang);
      if (f.dataset.n && v > 0 && r > 0) f.elements.amount.value = exact(x.value === 'toman' ? L.wholeOf(v * r, 'IRT') : L.amountFor(v, r, f.elements.cur.value));
    }
    if (x.name === 'cur') showGold();
    if (x.closest('.gold')) { fromGold(x.form); return; }
    if (x.dataset.filter) {
      filters[x.dataset.filter] = x.value; limit = 100;
      redrawResults();
    } else if (x.name === 'theme') { pref(THEME, x.value); setTheme(); }
    else if (x.name === 'lang') { pref(LANG, x.value); setLang(x.value); render(true); }
    else if (x.name === 'hasDue') $('#due').hidden = !x.checked;
    else if (x.name === 'kind') { const name = dialog.querySelector('[name=customer]'), p = picked; openForm(x.value, null, name && name.value ? { customer: name.value } : {}); picked = p; paintPhoto(); }
    else if (x.closest('form[data-kind=round]')) previewRound();
    else if (x.closest('form[data-kind=parity]') && x.name !== 'mode') previewParity();
    else if (x.name === 'mode') { const p = picked; openSwap(null, { side: x.value, customer: (dialog.querySelector('[name=customer], [name=seller]') || { value: '' }).value }); picked = p; paintPhoto(); }
    else if (x.name === 'side' && (x.value === 'both') !== (x.form.dataset.kind === 'pair')) {
      const g = n => dialog.querySelector(`[name=${n}]`).value, preset = { side: x.value, cur: dialog.querySelector('[name=cur]:checked').value, amount: L.parseNum(g('amount'), lang) || 0, rate: L.parseNum(g('rate'), lang) || 0, customer: g('customer'), unit: dialog.querySelector('[name=unit]:checked').value };
      if (x.value === 'both') openPair(preset); else openForm('trade', null, preset);
    } else if (x.closest('form[data-kind=pair]')) previewPair();
    else if (x.closest('form[data-kind=trade]')) preview();
    else if (x.closest('form[data-kind=receipt], form[data-kind=move]')) { showWhere(); paintTwin(); }
    else if (x.closest('form[data-kind=swap]')) previewSwap();
  });
  document.addEventListener('change', e => { if (e.target.id === 'file' && e.target.files[0]) { restore(e.target.files[0]); e.target.value = ''; } else if (e.target.id === 'doc-file' && e.target.files[0]) { addDoc(e.target.files[0]); e.target.value = ''; } else if (e.target.id === 'shot-file' && e.target.files[0]) { pickShot(e.target.files[0]); e.target.value = ''; } else if (e.target.matches('.photo-file') && e.target.files[0]) { pickPhoto(e.target.files[0]); e.target.value = ''; } });

  window.addEventListener('hashchange', () => { resetFilters(); ranges = {}; if (dialog.open) dialog.close(); render(); view.focus({ preventScroll: true }); });
  // Another tab saved: take its data, so that this one never writes over it.
  window.addEventListener('storage', e => { if (e.key === S.DATA || e.key === null) { load(); refresh(); } });
  dialog.addEventListener('close', () => {
    // The event comes a moment late: by then the next form may be open, and it is not to be emptied.
    if (dialog.open) return;
    keepDraft(); dialog.innerHTML = ''; URL.revokeObjectURL(pictureUrl); if (stale) refresh(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', setTheme);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; if (location.hash === '#/settings') render(true); });

  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    // Nothing half written may be lost: a new version comes in by itself only while no form is open.
    const calm = () => !dialog.open && !document.querySelector('form[data-dirty]'), start = w => w.postMessage('activate');
    let ready = null;
    const offer = w => { ready = w; if (calm()) start(w); else toast(T('نسخه تازه آماده است'), T('به‌روز کن'), () => start(w)); };
    const reload = () => { if (calm()) location.reload(); else setTimeout(reload, 2000); };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) reload(); });
    navigator.serviceWorker.register('sw.js').then(reg => {
      swReg = reg;
      if (reg.waiting && had) offer(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && had) offer(w); }); });
      // An app on the home screen may stay open for days: look again whenever it comes back.
      let last = Date.now();
      const look = () => { last = Date.now(); reg.update().catch(() => { /* offline */ }); };
      // After a form is closed, once its picture has had time to be stored.
      dialog.addEventListener('close', () => { if (ready) setTimeout(() => { if (calm()) start(ready); }, 3000); });
      document.addEventListener('visibilitychange', () => { if (ready && calm()) start(ready); else if (!document.hidden && Date.now() - last > 60000) look(); });
      window.addEventListener('online', look); setInterval(look, 1800000);
    }).catch(() => { /* the app still works, only not offline */ });
  }

  setLang(pref(LANG)); load(); setTheme(); render();
  // The shortcut on the app's icon.
  if (location.hash === '#/quick') { history.replaceState(null, '', '#/'); if (!staff) openPair(); }
  showLock();
  autoRates(); setInterval(() => autoRates(), 60000);
  document.addEventListener('visibilitychange', () => autoRates());
  S.start(changed => {
    if (changed) load();
    if (S.status().phase === 'removed') { if (dialog.open) dialog.close(); render(); toast(T('دسترسی شما به این دفتر قطع شده است.')); return; }
    const line = $('#sync');
    if (changed || (S.status().phase === 'signin' && !view.querySelector('form[data-kind=login]'))) refresh();
    else if (line) line.textContent = syncText();
  });
})();
