/* Ledger logic with no DOM access, so it can be tested on its own. */
(function (root) {
  'use strict';

  const CURRENCIES = [
    { id: 'USD', name: 'دلار', sign: '$' },
    { id: 'TRY', name: 'لیر', sign: '₺' },
    { id: 'EUR', name: 'یورو', sign: '€' },
    { id: 'CNY', name: 'یوان', sign: '¥' }
  ];
  const CUR_IDS = CURRENCIES.map(c => c.id);
  const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
  const DAY = 86400000;

  // Removes floating-point residue such as 0.30000000000000004.
  const clean = x => Math.round(x * 1e6) / 1e6;

  function emptyState() {
    const opening = { IRT: 0 };
    CUR_IDS.forEach(id => { opening[id] = { qty: 0, rate: 0 }; });
    return { v: 1, seq: 0, opening, trades: [], receipts: [] };
  }

  /* ---------- text and numbers ---------- */

  function toLatinDigits(s) {
    return String(s)
      .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06F0)
      .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660);
  }

  // Commas are thousands separators; "." and "٫" are the decimal point.
  function parseNum(s) {
    const t = toLatinDigits(s).replace(/[,٬،\s\u200e\u200f]/g, '').replace(/٫/g, '.').replace(/−/g, '-');
    return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
  }

  function cleanName(s) {
    return String(s == null ? '' : s).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
  }
  const nameKey = s => cleanName(s).toLowerCase();

  /* ---------- dates: stored as YYYY-MM-DD, shown in the Solar Hijri calendar ---------- */

  const jFormat = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
  const isoToMs = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  const msToIso = ms => new Date(ms).toISOString().slice(0, 10);
  const addDays = (iso, n) => msToIso(isoToMs(iso) + n * DAY);

  function isIso(s) {
    return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(isoToMs(s)) && msToIso(isoToMs(s)) === s;
  }

  function toJalali(iso) {
    const p = {};
    jFormat.formatToParts(new Date(isoToMs(iso))).forEach(x => { p[x.type] = x.value; });
    return { y: parseInt(p.year, 10), m: parseInt(p.month, 10), d: parseInt(p.day, 10) };
  }

  function fromJalali(y, m, d) {
    // The year starts within a day or two of March 21, so the answer is close to this guess.
    const guess = Date.UTC(y + 621, 2, 21) + ((m <= 7 ? (m - 1) * 31 : 186 + (m - 7) * 30) + d - 1) * DAY;
    for (const off of [0, -1, 1, -2, 2]) {
      const iso = msToIso(guess + off * DAY), j = toJalali(iso);
      if (j.y === y && j.m === m && j.d === d) return iso;
    }
    return null;
  }

  function monthLength(y, m) {
    if (m <= 6) return 31;
    if (m <= 11) return 30;
    return fromJalali(y, 12, 30) ? 30 : 29;
  }

  function today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }

  /* ---------- calculations ---------- */

  const inOrder = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.n - b.n);

  /* Profit exists only on a sale: amount x (sale rate - moving weighted-average cost).
     It is null when no purchase and no opening rate gives a cost. */
  function compute(state) {
    const cash = {};
    CUR_IDS.forEach(id => {
      const o = state.opening[id];
      cash[id] = { qty: o.qty, avg: o.rate, bought: 0, sold: 0, profit: 0 };
    });
    const rows = [];
    let toman = state.opening.IRT, profit = 0, missing = 0;

    state.trades.slice().sort(inOrder).forEach(t => {
      const c = cash[t.cur], total = clean(t.amount * t.rate);
      let p = null;
      if (t.side === 'buy') {
        c.avg = c.qty <= 0 ? t.rate : (c.qty * c.avg + t.amount * t.rate) / (c.qty + t.amount);
        c.qty = clean(c.qty + t.amount);
        c.bought = clean(c.bought + t.amount);
        toman = clean(toman - total);
      } else {
        if (c.avg > 0) {
          p = clean(t.amount * (t.rate - c.avg));
          c.profit = clean(c.profit + p);
          profit = clean(profit + p);
        } else missing++;
        c.qty = clean(c.qty - t.amount);
        c.sold = clean(c.sold + t.amount);
        toman = clean(toman + total);
      }
      rows.push(Object.assign({}, t, { total, avg: c.avg, profit: p }));
    });
    return { cash, toman, profit, missing, rows };
  }

  /* balance > 0: the customer owes me. Foreign-currency receipts count only in
     that currency's own balance, never in the toman one. */
  function customers(state, rows) {
    const map = new Map();
    const get = name => {
      const k = nameKey(name);
      if (!map.has(k)) {
        const cur = {};
        CUR_IDS.forEach(id => { cur[id] = { bought: 0, sold: 0, received: 0, paid: 0, balance: 0 }; });
        map.set(k, { key: k, name: cleanName(name), bought: 0, sold: 0, received: 0, paid: 0, balance: 0, profit: 0, count: 0, last: '', cur });
      }
      return map.get(k);
    };
    rows.forEach(t => {
      if (!nameKey(t.customer)) return;
      const c = get(t.customer), f = t.side === 'buy' ? 'bought' : 'sold';
      c[f] = clean(c[f] + t.total);
      c.cur[t.cur][f] = clean(c.cur[t.cur][f] + t.amount);
      c.profit = clean(c.profit + (t.profit || 0));
      c.count++;
      if (t.date > c.last) c.last = t.date;
    });
    state.receipts.forEach(r => {
      if (!nameKey(r.customer)) return;
      const c = get(r.customer), f = r.dir === 'in' ? 'received' : 'paid';
      const box = r.cur === 'IRT' ? c : c.cur[r.cur];
      box[f] = clean(box[f] + r.amount);
      c.count++;
      if (r.date > c.last) c.last = r.date;
    });
    const list = Array.from(map.values());
    list.forEach(c => {
      c.balance = clean(c.sold - c.bought - c.received + c.paid);
      CUR_IDS.forEach(id => {
        const x = c.cur[id];
        x.balance = clean((x.bought - x.received) - (x.sold - x.paid));
      });
    });
    return list;
  }

  function daily(rows, from, to) {
    const map = new Map();
    rows.forEach(t => {
      if (t.date < from || t.date > to) return;
      if (!map.has(t.date)) map.set(t.date, { date: t.date, count: 0, buy: 0, sell: 0, profit: 0 });
      const d = map.get(t.date);
      d.count++;
      d[t.side] = clean(d[t.side] + t.total);
      d.profit = clean(d.profit + (t.profit || 0));
    });
    return Array.from(map.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  /* ---------- backup files: everything is checked, nothing is trusted ---------- */

  function readBackup(data) {
    const fail = msg => { throw new Error(msg); };
    if (!data || typeof data !== 'object' || data.v !== 1 || !Array.isArray(data.trades) || !Array.isArray(data.receipts)) fail('این فایل، پشتیبان این برنامه نیست.');
    const num = (x, min) => (typeof x === 'number' && isFinite(x) && x >= min ? x : fail('در فایل پشتیبان عدد نادرست هست.'));
    const pos = x => (num(x, 0) > 0 ? x : fail('در فایل پشتیبان مقدار صفر هست.'));
    const date = x => (isIso(x) ? x : fail('در فایل پشتیبان تاریخ نادرست هست.'));
    const pick = (x, list) => (list.includes(x) ? x : fail('در فایل پشتیبان نوع نادرست هست.'));
    const text = (x, n) => String(x == null ? '' : x).slice(0, n);
    const s = emptyState();
    const o = data.opening || {};
    s.opening.IRT = typeof o.IRT === 'number' && isFinite(o.IRT) ? o.IRT : 0;
    CUR_IDS.forEach(id => { if (o[id]) s.opening[id] = { qty: num(o[id].qty, 0), rate: num(o[id].rate, 0) }; });
    const base = x => ({ n: ++s.seq, date: date(x.date), customer: cleanName(text(x.customer, 80)), ref: toLatinDigits(text(x.ref, 4)).replace(/\D/g, ''), note: text(x.note, 200) });
    const byN = (a, b) => (a.n || 0) - (b.n || 0);
    data.trades.slice().sort(byN).forEach(x => s.trades.push(Object.assign(base(x), { side: pick(x.side, ['buy', 'sell']), cur: pick(x.cur, CUR_IDS), amount: pos(x.amount), rate: pos(x.rate) })));
    data.receipts.slice().sort(byN).forEach(x => s.receipts.push(Object.assign(base(x), { dir: pick(x.dir, ['in', 'out']), cur: pick(x.cur, CUR_IDS.concat('IRT')), amount: pos(x.amount) })));
    return s;
  }

  // A leading =, +, - or @ would run as a formula when the file is opened in Excel.
  function csvCell(v) {
    if (typeof v === 'number') return String(v);
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const toCsv = table => '\ufeff' + table.map(r => r.map(csvCell).join(',')).join('\r\n');

  root.Ledger = { CURRENCIES, CUR_IDS, MONTHS, emptyState, toLatinDigits, parseNum, cleanName, nameKey, isIso, addDays, toJalali, fromJalali, monthLength, today, inOrder, compute, customers, daily, readBackup, toCsv };
})(typeof window !== 'undefined' ? window : globalThis);
