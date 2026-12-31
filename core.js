/* Ledger logic with no DOM access, so it can be tested on its own. */
(function (root) {
  'use strict';

  // To add a currency, add a line here and its name to i18n.js. Every page and cash box follows.
  const CURRENCIES = [
    { id: 'USD', name: 'دلار', sign: '$' },
    { id: 'USDT', name: 'تتر', sign: '₮' },
    { id: 'EUR', name: 'یورو', sign: '€' },
    { id: 'GBP', name: 'پوند', sign: '£' },
    { id: 'AED', name: 'درهم', sign: 'د.إ' },
    { id: 'TRY', name: 'لیر', sign: '₺' },
    { id: 'CNY', name: 'یوان', sign: '¥' },
    // unit: how an amount reads; label: the name where a bare number stands beside it.
    { id: 'GOLD', name: 'طلا', sign: 'Au', unit: 'گرم طلا', label: 'طلا (گرم)' },
    { id: 'COIN', name: 'سکه', sign: '◉', label: 'سکه تمام' }
  ];
  const CUR_IDS = CURRENCIES.map(c => c.id), ALL_IDS = ['IRT'].concat(CUR_IDS);
  const DAY = 86400000;

  // Removes floating-point residue such as 0.30000000000000004.
  const clean = x => Math.round(x * 1e6) / 1e6;

  function emptyState() {
    const opening = { IRT: 0 }, rates = {};
    CUR_IDS.forEach(id => { opening[id] = { qty: 0, rate: 0 }; rates[id] = 0; });
    return { v: 2, seq: 0, opening, rates, trades: [], receipts: [], moves: [], people: [], counts: [], trash: [], auto: true, contact: { phone: '', whatsapp: '', address: '', card: '' }, closed: '', cross: {}, crossAt: 0 };
  }

  /* ---------- text and numbers ---------- */

  function toLatinDigits(s) {
    return String(s)
      .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06F0)
      .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660);
  }

  // Persian writes 1٬000٫5 (or 1,000.5) and Turkish 1.000,5.
  function parseNum(s, lang) {
    let t = toLatinDigits(s).replace(/[\s\u200e\u200f]/g, '').replace(/−/g, '-');
    t = lang === 'tr' ? t.replace(/\./g, '').replace(/,/g, '.') : t.replace(/[,٬،]/g, '').replace(/٫/g, '.');
    return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
  }

  // For pasted text, whose separators may follow another country's habit. Gives plain "1000.5".
  function guessNumber(s) {
    const t = toLatinDigits(s).replace(/[^\d.,٬٫]/g, '').replace(/٬/g, ',').replace(/٫/g, '.');
    const last = Math.max(t.lastIndexOf('.'), t.lastIndexOf(',')), seps = t.replace(/\d/g, '');
    if (last < 0) return t;
    const mixed = seps.includes('.') && seps.includes(','), tail = t.length - last - 1;
    const decimal = mixed ? seps.split(t[last]).length === 2 : seps.length === 1 && tail !== 3;
    return decimal ? t.slice(0, last).replace(/[.,]/g, '') + '.' + t.slice(last + 1) : t.replace(/[.,]/g, '');
  }

  function cleanName(s) {
    return String(s == null ? '' : s).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
  }
  const nameKey = s => cleanName(s).toLowerCase();

  // International form for a WhatsApp link: 09... is Iran, 05... with 11 digits is Turkey.
  function intlPhone(s) {
    const d = toLatinDigits(s).replace(/\D/g, '');
    if (/^00/.test(d)) return d.slice(2);
    if (/^09\d{9}$/.test(d)) return '98' + d.slice(1);
    if (/^05\d{9}$/.test(d)) return '90' + d.slice(1);
    return d;
  }

  /* ---------- dates: stored as YYYY-MM-DD ---------- */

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

  // Persian shows the Solar Hijri calendar and Turkish the Gregorian one.
  const CALENDARS = {
    fa: {
      months: ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'],
      parts: toJalali,
      from: fromJalali,
      length: (y, m) => (m <= 6 ? 31 : m <= 11 || fromJalali(y, 12, 30) ? 30 : 29)
    },
    tr: {
      months: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'],
      parts: iso => ({ y: +iso.slice(0, 4), m: +iso.slice(5, 7), d: +iso.slice(8, 10) }),
      from: (y, m, d) => { const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return isIso(iso) ? iso : null; },
      length: (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()
    }
  };

  function today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }

  /* ---------- calculations ---------- */

  /* What a customer's file holds beside name, phone and note. banks: one account in a line.
     limit: how much toman the customer may owe, 0 for no limit. docs: ids of pictures. */
  const GROUPS = ['', 'vip', 'partner', 'watch'];
  function details(p) {
    const s = (x, n) => String(x == null ? '' : x).slice(0, n);
    return {
      group: GROUPS.includes(p.group) ? p.group : '', phone2: s(p.phone2, 30), city: s(p.city, 40), address: s(p.address, 200), banks: s(p.banks, 1000),
      limit: typeof p.limit === 'number' && isFinite(p.limit) && p.limit > 0 ? p.limit : 0,
      docs: (Array.isArray(p.docs) ? p.docs : []).filter(x => typeof x === 'string' && /^[a-z0-9]{1,30}$/.test(x)).slice(0, 12)
    };
  }

  /* A trade may be written as a sum of toman: toman holds that sum, exactly, and amount is what it
     buys at the rate, rounded to what people really hand over. */
  // A trade comes to whole thousands of toman, like every other sum of toman.
  const tomanOf = x => x.toman || wholeOf(x.amount * x.rate, 'IRT');
  /* Every amount of money is a whole number, half and more going up: the user wants no fractions in
     trades or balances. Toman goes further, to whole thousands, so that its last three digits are
     always 0. Gold and coins keep three digits, for a tenth of a gram is a lot of money.
     Less than half of one stays as written, or it would become nothing. */
  const FINE = ['GOLD', 'COIN'];
  function wholeOf(x, id) {
    if (FINE.includes(id)) return Math.round(x * 1000) / 1000 || x;
    const a = clean(Math.abs(x));
    return Math.sign(x) * ((id === 'IRT' && Math.round(a / 1000) * 1000) || Math.round(a)) || x;
  }
  const amountFor = (toman, rate, id) => wholeOf(toman / rate, id);
  /* Makes the amounts of a ledger whole, in place. A trade whose amount changes keeps what it came
     to in toman. Reading saved data goes through here: old entries need no rewriting. */
  function wholeAll(s) {
    s.trades.forEach(x => {
      const a = wholeOf(x.amount, x.cur);
      if (a !== x.amount && (x.side === 'buy' || x.side === 'sell')) x.toman = tomanOf(x);
      if (x.toman) x.toman = wholeOf(x.toman, 'IRT');
      x.amount = a;
      ['amount2', 'amount3'].forEach(k => { if (x[k]) x[k] = wholeOf(x[k], x.cur2); });
    });
    s.receipts.concat(s.moves).forEach(x => { x.amount = wholeOf(x.amount, x.cur); });
    s.opening.IRT = wholeOf(s.opening.IRT, 'IRT');
    CUR_IDS.forEach(id => { s.opening[id].qty = wholeOf(s.opening[id].qty, id); });
    s.people.forEach(p => Object.keys(p.debts || {}).forEach(id => { p.debts[id] = wholeOf(p.debts[id], id); }));
    s.counts.forEach(x => Object.keys(x.items).forEach(id => { const i = x.items[id]; i.real = wholeOf(i.real, id); i.book = wholeOf(i.book, id); }));
    return s;
  }

  const OPENING = -1; // the lot of the opening balance
  const inOrder = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.n - b.n);

  /* Profit exists only on a sale: amount x (sale rate - cost), null when nothing gives a cost.
     Purchases are never mixed: each one stays a lot with its own rate. A sale comes out of the
     purchase the user picked (lot: its n), and the rest out of the newest ones, because here
     something is mostly bought for the sale that follows. Whatever else leaves a box comes out
     of the oldest lot, so that it does not cut into what was just bought.
     What is sold before it is bought costs the last known rate for the time being; the purchase
     that covers it then sets the true cost, and the sale's profit with it.
     avg is the average of the lots still there. It values a box and never sets a sale's profit.
     An expense also lowers the net profit, at its cost.
     log[cur] is every change of a box with the quantity after it. */
  function compute(state) {
    const cash = {}, log = {}, old = {}, lots = {}, last = {}, shorts = {};
    ALL_IDS.forEach(id => {
      const o = id === 'IRT' ? { qty: state.opening.IRT, rate: 1 } : state.opening[id];
      cash[id] = { qty: o.qty, avg: o.rate, profit: 0 };
      log[id] = [];
      lots[id] = o.qty > 0 ? [{ n: OPENING, qty: o.qty, rate: o.rate, date: '' }] : [];
      last[id] = o.rate;
      shorts[id] = [];
      // Debts from before this ledger belong to the box, but never touch average cost or profit.
      old[id] = clean(state.people.reduce((a, p) => a + ((p.debts && p.debts[id]) || 0), 0));
    });
    const rows = [], moves = [], unpriced = [], bought = new Map();
    let profit = 0, expense = 0, missing = 0, priced = 0;
    const shift = (id, delta, kind, item) => {
      cash[id].qty = clean(cash[id].qty + delta);
      log[id].push({ kind, item, delta, after: clean(cash[id].qty + old[id]), date: item.date, n: item.n });
    };

    const level = id => {
      const l = lots[id] = lots[id].filter(x => x.qty > 1e-6), qty = l.reduce((a, x) => a + x.qty, 0);
      cash[id].avg = l.length > 1 ? l.reduce((a, x) => a + x.qty * x.rate, 0) / qty : l.length ? l[0].rate : last[id];
    };
    /* What one of a currency was worth when nothing had been bought yet: as kept with the entry
       (val), else the nearest trade in it, and only then today's rate. Without this the profit of
       a day long past would move with the market. */
    const quotes = {};
    function worthThen(id, x) {
      if (x.val > 0) return x.val;
      const l = quotes[id] = quotes[id] || state.trades.filter(t => t.cur === id && (t.side === 'buy' || t.side === 'sell')).sort(inOrder), i = l.findIndex(t => inOrder(t, x) > 0), t = i < 0 ? l[l.length - 1] : l[i - 1] || l[i];
      return t ? tomanOf(t) / t.amount : state.rates[id] || 0;
    }
    /* The first price known for a currency that so far had none: what lies in the box gets it as its
       cost, and so does what went out before it came in. priced: what that added to the capital. */
    function price(id, rate) {
      if (cash[id].avg || !(rate > 0)) return;
      lots[id].forEach(l => { priced = clean(priced + l.qty * (rate - l.rate)); l.rate = rate; });
      last[id] = rate;
      level(id);
    }
    // Call add and take before shift. Without a rate, what comes in costs the present average.
    // say: the rate as it was written, where the cost of one differs from it by a rounding.
    function add(id, amount, rate, x) {
      if (id === 'IRT') return;
      const c = cash[id], left = clean(amount - Math.max(0, -c.qty));
      if (rate) price(id, rate);
      if (rate) last[id] = rate;
      cover(id, amount, rate || c.avg, x);
      if (left > 0) lots[id].push({ n: x.n, qty: left, rate: rate || c.avg, say: x.side === 'buy' ? x.rate : 0, date: x.date });
      level(id);
    }
    /* What went out before it came in gets its true cost from what comes in now, oldest first.
       What is still uncovered is counted at this newer rate, so that boxes and profit agree. */
    function cover(id, amount, rate, x) {
      let left = amount;
      shorts[id] = shorts[id].filter(s => {
        const qty = Math.min(s.qty, left);
        if (qty > 0) { left = clean(left - qty); s.qty = clean(s.qty - qty); s.settle(qty, rate, { n: x.n, qty, rate, say: x.side === 'buy' ? x.rate : rate, date: x.date }); }
        if (!(s.qty > 0)) return false;
        if (rate > 0) s.settle(s.qty, rate, null);
        return true;
      });
    }
    // Gives the cost and the lots it came from. What was sold before it was bought costs the last rate.
    // later(more): the cost turned out higher by more, or lower.
    function take(id, amount, newest, lot, later) {
      if (id === 'IRT') return { cost: amount, from: [] };
      const list = newest ? lots[id].slice().reverse() : lots[id].slice(), from = [], first = lot && list.findIndex(l => l.n === lot);
      if (lot && first > 0) list.unshift(list.splice(first, 1)[0]);
      let left = amount, cost = 0;
      list.forEach(l => {
        const qty = Math.min(l.qty, left);
        if (!(qty > 0)) return;
        from.push({ n: l.n, qty, rate: l.rate, say: l.say || l.rate, date: l.date });
        l.qty = clean(l.qty - qty); left = clean(left - qty); cost += qty * l.rate;
      });
      if (left > 0) {
        const open = { n: 0, qty: left, rate: last[id], say: last[id], date: '' };
        cost += left * last[id]; from.push(open);
        shorts[id].push({ qty: left, settle(qty, rate, found) {
          const more = clean(qty * (rate - open.rate));
          if (found) { open.qty = clean(open.qty - qty); from.splice(from.indexOf(open), open.qty > 0 ? 0 : 1, found); } else { open.rate = open.say = rate; }
          if (later) later(more, found);
        } });
      }
      level(id);
      return { cost: clean(cost), from };
    }

    /* A gain or loss made in a currency itself, not in toman. Its toman value is at cost,
       else at today's rate; with neither it is null and the currency is listed in unpriced. */
    function gained(id, amount, rate, x, later) {
      const b = cash[id], value = b.avg || rate || worthThen(id, x);
      if (!b.avg && b.qty <= 0 && value) { price(id, value); cover(id, 0, value, x); }
      const blind = !b.avg && value; // goods of unknown cost lie there and keep it
      if (blind) priced = clean(priced - amount * value);
      const cost = amount < 0 ? take(id, -amount, false, 0, later).cost : 0;
      if (amount > 0) add(id, amount, 0, x);
      if (amount < 0 && b.avg) return -cost;
      if (amount && !value && !unpriced.includes(id)) unpriced.push(id);
      return amount && !value ? null : clean(amount * value);
    }
    // For a row whose profit was booked before its cost was final.
    const mend = (id, row) => more => { if (row.profit === null) return; row.profit = clean(row.profit - more); earn(id, -more); };
    const earn = (id, p) => { cash[id].profit = clean(cash[id].profit + p); profit = clean(profit + p); };

    const outOf = (l, x, total) => ({ n: x.n, date: x.date, customer: x.customer, qty: l.qty, rate: x.rate, profit: clean(l.qty * (total / x.amount - l.rate)) });

    /* A swap gives amount of cur and takes amount2 of cur2, with no toman in between.
       What is taken costs what was given for it, so the profit appears when it is sold. With a
       toman rate for the given currency it counts as a sale at that rate and a purchase.
       The same currency on both sides (another city) gains or loses the difference at once. */
    function swap(x, c) {
      const extra = {}, known = c.avg > 0, row = Object.assign({}, x);
      let p = null, total = 0;
      if (x.cur === x.cur2) {
        extra.gain = clean(x.amount2 - x.amount);
        total = clean(x.amount * (x.rate || c.avg));
        p = gained(x.cur, extra.gain, x.rate, x, mend(x.cur, row));
      } else {
        const { cost, from } = take(x.cur, x.amount, true, 0, mend(x.cur, row));
        total = x.rate ? clean(x.amount * x.rate) : cost;
        add(x.cur2, x.amount2, total / x.amount2, x);
        extra.from = from;
        if (known) p = clean(total - cost); else missing++;
      }
      if (p !== null) earn(x.cur, p);
      Object.assign(row, { total, avg: c.avg, profit: p }, extra);
      rows.push(row);
      shift(x.cur, -x.amount, 'trade', row);
      shift(x.cur2, x.amount2, 'trade', row);
    }

    /* A deal passes amount of cur between the customer and a partner. Against it stands amount2
       of cur2 with the customer and amount3 with the partner; the gap is the gain, in cur2. */
    function deal(x) {
      const gain = clean(x.dir === 'in' ? x.amount3 - x.amount2 : x.amount2 - x.amount3), row = Object.assign({}, x), p = gained(x.cur2, gain, 0, x, mend(x.cur2, row));
      if (p !== null) earn(x.cur2, p);
      Object.assign(row, { rate: 0, total: clean(x.amount2 * cash[x.cur2].avg), avg: cash[x.cur2].avg, profit: p, gain });
      rows.push(row);
      if (gain) shift(x.cur2, gain, 'trade', row);
    }

    state.trades.map(x => ({ x, trade: true })).concat(state.moves.map(x => ({ x, trade: false })))
      .sort((a, b) => inOrder(a.x, b.x)).forEach(({ x, trade }) => {
        const c = cash[x.cur];
        if (!trade) {
          // value: what a deposit or withdrawal was worth, which is no profit but changes the capital.
          let cost = 0, value = 0;
          const row = Object.assign({}, x), spent = x.dir === 'expense';
          if (x.dir === 'expense') {
            // At cost, else at today's rate, like a gain made in a currency.
            const one = c.avg || worthThen(x.cur, x);
            if (!x.personal && !c.avg && one) { if (c.qty <= 0) { price(x.cur, one); cover(x.cur, 0, one, x); } else priced = clean(priced + x.amount * one); }
            if (c.avg && !x.personal) cost = take(x.cur, x.amount, false, 0, more => { row.cost = clean(row.cost + more); expense = clean(expense + more); }).cost; else if (one) cost = clean(x.amount * one); else if (!unpriced.includes(x.cur)) unpriced.push(x.cur);
            if (!x.personal) expense = clean(expense + cost);
          }
          if (x.dir === 'in') { value = clean(x.amount * c.avg); add(x.cur, x.amount, 0, x); } else if (!x.personal && !(spent && c.avg)) value = -take(x.cur, x.amount, false, 0, more => { row.value = clean(row.value - more); }).cost;
          Object.assign(row, { cost, value: spent ? 0 : value });
          moves.push(row);
          // Personal spending is only counted: it touches no box and no profit.
          if (!x.personal) shift(x.cur, x.dir === 'in' ? x.amount : -x.amount, 'move', row);
          return;
        }
        if (x.side === 'swap') { swap(x, c); return; }
        if (x.side === 'deal') { deal(x); return; }
        const total = tomanOf(x), buy = x.side === 'buy';
        const known = c.avg > 0, extra = {}, row = Object.assign({}, x);
        let p = null;
        if (buy) { row.out = []; bought.set(x.n, row); add(x.cur, x.amount, total === x.amount * x.rate ? x.rate : total / x.amount, x); }
        else {
          let cost = 0;
          const sale = (more, found) => {
            cost = clean(cost + more);
            if (found) { const b = bought.get(found.n); if (b) b.out.push(outOf(found, x, total)); }
            if (row.profit !== null) mend(x.cur, row)(more);
            else if (row.from.every(l => l.n && l.rate > 0)) { row.profit = clean(total - cost); earn(x.cur, row.profit); missing--; } // sold first, bought later: now the cost is known
          };
          const t = take(x.cur, x.amount, true, x.lot, sale);
          cost = t.cost; extra.from = t.from;
          if (known) p = clean(total - cost); else missing++;
        }
        if (p !== null) {
          c.profit = clean(c.profit + p);
          profit = clean(profit + p);
        }
        Object.assign(row, { total, avg: c.avg, profit: p }, extra);
        // out: the sales that came out of a purchase, each with its own profit.
        if (!buy && p !== null) extra.from.forEach(l => { const b = bought.get(l.n); if (b) b.out.push(outOf(l, x, total)); });
        rows.push(row);
        shift(x.cur, buy ? x.amount : -x.amount, 'trade', row);
        shift('IRT', buy ? -total : total, 'trade', row);
      });
    /* A sale whose money bought another currency, or was paid for by it, is one deal with that
       purchase: its profit is what the two of them made at the market's rate of the day, and older
       purchases of the currency sold have no say in it (the user asked for this). What those had
       cost more or less is no profit of the deal; it goes to stock, a line of the balance sheet.
       Dollars of such a deal that are sold or exchanged after all make their profit there: that
       part of the sale falls back to what its own currency had cost. */
    const rounds = new Map(), sales = new Map(rows.filter(t => t.side === 'sell').map(t => [t.n, t])), spent = new Map(), plain = new Map(), gone = new Map();
    rows.forEach(t => (t.from || []).forEach(l => gone.set(l.n, (gone.get(l.n) || 0) + l.qty)));
    let stock = 0;
    rows.filter(t => t.side === 'buy' && t.back && t.par && sales.has(t.back)).forEach(buy => {
      const sale = sales.get(buy.back), left = sale.total - (spent.get(sale.n) || 0), used = Math.min(buy.total, left), g = used > 0 ? round(sale, buy, used) : null;
      if (!g) return;
      spent.set(sale.n, (spent.get(sale.n) || 0) + used);
      const keep = Math.max(0, 1 - (gone.get(buy.n) || 0) / buy.amount), whole = sale.own === undefined ? 1 : sale.own, part = used / sale.total * keep, share = part > whole - 0.0001 ? whole : part, made = clean(g.toman * keep);
      if (!plain.has(sale.n)) plain.set(sale.n, sale.profit);
      const was = plain.get(sale.n), x = Object.assign(g, { sale, buy, keep, share, made, counted: false });
      rounds.set(buy.n, x);
      if (was === null ? share < 0.999 : share <= 0) return;
      const more = was === null ? made : clean(made - was * share);
      if (was === null) { missing--; sale.profit = 0; stock = clean(stock + sale.total - sale.from.reduce((a, l) => a + l.qty * l.rate, 0)); }
      x.counted = true; sale.own = was === null ? 0 : Math.max(0, whole - share); sale.rounds = (sale.rounds || []).concat(x);
      sale.profit = clean(sale.profit + more); earn(sale.cur, more); stock = clean(stock - more);
    });
    // The purchases that gave the goods show only the part of the profit that is still theirs.
    rows.forEach(t => { if (t.out) t.out.forEach(o => { const s = sales.get(o.n); if (s && s.own !== undefined) o.profit = clean(o.profit * s.own); }); });
    ALL_IDS.forEach(id => { cash[id].qty = clean(cash[id].qty + old[id]); cash[id].old = old[id]; cash[id].last = last[id]; });
    return { cash, log, lots, rows, moves, rounds, stock, priced, profit, expense, net: clean(profit - expense), missing, unpriced };
  }

  // The lots a sale could come out of: those of its currency at its place in the ledger, newest first.
  function lotsFor(state, item) {
    const before = x => inOrder(x, item) < 0;
    return compute(Object.assign({}, state, { trades: state.trades.filter(before), moves: state.moves.filter(before) })).lots[item.cur].slice().reverse();
  }

  /* balance > 0: the customer owes me. Foreign-currency receipts count only in that
     currency's own balance. A trade settled on the spot counts as received and paid at once. */
  function customers(state, rows) {
    const map = new Map();
    const box = () => ({ old: 0, bought: 0, sold: 0, received: 0, paid: 0, balance: 0 });
    const get = name => {
      const k = nameKey(name);
      if (!map.has(k)) {
        const cur = {};
        ALL_IDS.forEach(id => { cur[id] = box(); });
        map.set(k, Object.assign({ key: k, name: cleanName(name), phone: '', note: '', due: '', dueText: '', profit: 0, count: 0, first: '', last: '', cur }, details({})));
      }
      return map.get(k);
    };
    const add = (o, f, x) => { o[f] = clean(o[f] + x); };
    const seen = (c, date) => { c.count++; if (date > c.last) c.last = date; if (!c.first || date < c.first) c.first = date; };
    state.people.forEach(p => { Object.assign(get(p.name), { phone: p.phone, note: p.note, due: p.due, dueText: p.dueText }, details(p)); ALL_IDS.forEach(id => { get(p.name).cur[id].old = (p.debts && p.debts[id]) || 0; }); });
    // One side of a deal: this person hands me what "gives" says and takes the other.
    const side = (t, name, gives, amount2, settled) => {
      const c = get(name), [a, b] = gives ? ['bought', 'sold'] : ['sold', 'bought'], [ap, bp] = gives ? ['received', 'paid'] : ['paid', 'received'];
      add(c.cur[t.cur], a, t.amount); add(c.cur[t.cur2], b, amount2);
      if (settled) { add(c.cur[t.cur], ap, t.amount); add(c.cur[t.cur2], bp, amount2); }
      return c;
    };
    rows.forEach(t => {
      if (t.side === 'deal') {
        const both = new Set();
        if (nameKey(t.customer)) { const c = side(t, t.customer, t.dir === 'in', t.amount2, t.settled); add(c, 'profit', t.profit || 0); both.add(c); }
        if (nameKey(t.partner)) both.add(side(t, t.partner, t.dir !== 'in', t.amount3, t.settled2));
        both.forEach(c => seen(c, t.date));
        return;
      }
      if (!nameKey(t.customer)) return;
      const c = get(t.customer), buy = t.side === 'buy', f = buy ? 'bought' : 'sold';
      if (t.side === 'swap') {
        add(c.cur[t.cur], 'sold', t.amount); add(c.cur[t.cur2], 'bought', t.amount2);
        if (t.settled) { add(c.cur[t.cur], 'paid', t.amount); add(c.cur[t.cur2], 'received', t.amount2); }
        add(c, 'profit', t.profit || 0);
        seen(c, t.date);
        return;
      }
      add(c.cur.IRT, f, t.total);
      add(c.cur[t.cur], f, t.amount);
      if (t.settled) {
        add(c.cur.IRT, buy ? 'paid' : 'received', t.total);
        add(c.cur[t.cur], buy ? 'received' : 'paid', t.amount);
      }
      add(c, 'profit', t.profit || 0);
      seen(c, t.date);
    });
    state.receipts.forEach(r => {
      if (!nameKey(r.customer)) return;
      const c = get(r.customer);
      add(c.cur[r.cur], r.dir === 'in' ? 'received' : 'paid', r.amount);
      seen(c, r.date);
    });
    const list = Array.from(map.values());
    list.forEach(c => ALL_IDS.forEach(id => {
      // Toman goes the other way: selling currency to someone makes them owe toman.
      const x = c.cur[id], traded = id === 'IRT' ? x.sold - x.bought : x.bought - x.sold;
      x.balance = clean(x.old + traded - x.received + x.paid);
    }));
    return list;
  }

  /* What is physically in a box: its book quantity, less what customers still owe,
     plus what I still have to hand over. */
  function inHand(c, people) {
    const out = {};
    ALL_IDS.forEach(id => { out[id] = clean(people.reduce((a, p) => a - p.cur[id].balance, c.cash[id].qty)); });
    return out;
  }

  /* Every trade and receipt with what it changed in each person's balance, oldest first. The
     change is worked out by customers() itself, so it always agrees with the balances. */
  function history(state, rows) {
    return rows.map(x => ({ x, kind: 'trade' })).concat(state.receipts.map(x => ({ x, kind: 'receipt' }))).sort((a, b) => inOrder(a.x, b.x)).map(({ x, kind }) => {
      const delta = {};
      customers({ people: [], receipts: kind === 'receipt' ? [x] : [] }, kind === 'trade' ? [x] : []).forEach(p => {
        const d = delta[p.key] = {};
        ALL_IDS.forEach(id => { if (p.cur[id].balance) d[id] = p.cur[id].balance; });
      });
      return { kind, item: x, date: x.date, delta };
    });
  }
  const debtsOf = (state, key) => { const p = state.people.find(x => nameKey(x.name) === key); return Object.assign({}, p && p.debts); };

  // One customer's account from one day to another: what was open before, each entry, what is open after.
  function statement(state, rows, key, from, to) {
    const run = debtsOf(state, key), lines = [];
    let open = Object.assign({}, run);
    history(state, rows).filter(e => e.delta[key] && e.date <= to).forEach(e => {
      const d = e.delta[key];
      Object.keys(d).forEach(id => { run[id] = clean((run[id] || 0) + d[id]); });
      if (e.date < from) open = Object.assign({}, run); else lines.push({ kind: e.kind, item: e.item, date: e.date, delta: d, after: Object.assign({}, run) });
    });
    return { open, lines, close: run };
  }

  /* A customer's account in one currency, first in first out: a payment closes the oldest debt.
     Gives the open balance split by age, and how long their debts to me took to be paid.
     list: [date, change]. A date of '' is from before this ledger. */
  const AGES = [7, 30, 90];
  function aging(list, now) {
    const queue = [], days = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 864e5));
    let paid = 0, waited = 0;
    list.forEach(([date, change]) => {
      let d = change;
      while (d && queue.length && queue[0].left * d < 0) {
        const q = queue[0], part = Math.min(Math.abs(q.left), Math.abs(d));
        if (q.left > 0 && q.date) { paid += part; waited += part * days(q.date, date); }
        q.left = clean(q.left + Math.sign(d) * part); d = clean(d - Math.sign(d) * part);
        if (!q.left) queue.shift();
      }
      if (d) queue.push({ date, left: d });
    });
    const parts = AGES.map(() => 0).concat(0, 0); // up to 7, 30 and 90 days, older, before this ledger
    queue.forEach(q => { const at = q.date ? AGES.findIndex(a => days(q.date, now) <= a) : 4, i = at < 0 ? 3 : at; parts[i] = clean(parts[i] + q.left); });
    return { parts, balance: clean(queue.reduce((a, q) => a + q.left, 0)), paid, waited };
  }

  // A balance in every currency as toman: at today's rate, else at cost. missing: those with neither.
  function worth(state, c, balances) {
    const missing = [];
    const total = ALL_IDS.reduce((a, id) => { const x = balances[id] || 0, r = id === 'IRT' ? 1 : state.rates[id] || c.cash[id].avg; if (x && !r) missing.push(id); return a + x * (r || 0); }, 0);
    return { total: clean(total), missing };
  }

  /* All there is to know about one customer. events: each trade and receipt with the balances
     after it. trade[id]: amounts bought from and sold to them with their toman, and the profit.
     profit: what was made on what was sold to them. supplied: what was made, from anyone, on
     what was bought from them. */
  function profile(state, c, key, now) {
    const mine = x => nameKey(x.customer) === key || nameKey(x.partner) === key, rows = c.rows.filter(mine);
    const p = statement(Object.assign({}, state, { receipts: state.receipts.filter(mine) }), rows, key, '0000', '9999');
    const out = { events: p.lines, balances: p.close, trade: {}, turnover: 0, profit: 0, supplied: 0, trades: rows.length, receipts: 0, aging: {}, days: null };
    const of = id => out.trade[id] = out.trade[id] || { bought: 0, paid: 0, sold: 0, got: 0, profit: 0 }, plus = (o, f, x) => { o[f] = clean(o[f] + x); };
    out.receipts = p.lines.length - rows.length;
    rows.forEach(t => {
      plus(out, 'turnover', t.total || (t.side === 'deal' ? worth(state, c, { [t.cur2]: t.amount2 }).total : 0));
      if (nameKey(t.customer) === key && t.profit) { plus(out, 'profit', t.profit); plus(of(t.side === 'deal' ? t.cur2 : t.cur), 'profit', t.profit); }
      if (t.side === 'buy') { plus(of(t.cur), 'bought', t.amount); plus(of(t.cur), 'paid', t.total); }
      if (t.side === 'sell') { plus(of(t.cur), 'sold', t.amount); plus(of(t.cur), 'got', t.total); }
    });
    const from = new Set(rows.filter(t => t.side === 'buy').map(t => t.n));
    c.rows.forEach(t => { if (t.side === 'sell' && t.profit !== null) (t.from || []).forEach(l => { if (from.has(l.n)) plus(out, 'supplied', (t.own === undefined ? 1 : t.own) * l.qty * (t.total / t.amount - l.rate)); }); if (t.rounds) t.rounds.forEach(x => { if (from.has(x.buy.n)) plus(out, 'supplied', x.made); }); });
    let paid = 0, waited = 0;
    ALL_IDS.forEach(id => {
      const list = p.lines.filter(l => l.delta[id]).map(l => [l.date, l.delta[id]]);
      if (p.open[id]) list.unshift(['', p.open[id]]);
      if (!list.length) return;
      const a = out.aging[id] = aging(list, now), rate = worth(state, c, { [id]: 1 }).total;
      paid += a.paid * rate; waited += a.waited * rate;
    });
    if (paid) out.days = waited / paid;
    return out;
  }

  /* Why a balance is what it is, for each open currency of one customer: the entries since it was
     last even, each with the balance after it. earlier: how many before that cancel each other out.
     old: what was open before this ledger, if it is still part of it. */
  function reasons(state, rows, key) {
    const debts = debtsOf(state, key), list = history(state, rows).filter(e => e.delta[key]);
    return ALL_IDS.map(id => {
      let run = debts[id] || 0, old = run, lines = [], earlier = 0, before = old ? 1 : 0;
      list.filter(e => e.delta[key][id]).forEach(e => {
        run = clean(run + e.delta[key][id]);
        lines.push({ kind: e.kind, item: e.item, date: e.date, change: e.delta[key][id], after: run });
        if (Math.abs(run) < (id === 'IRT' ? 0.5 : 0.0005)) { earlier += lines.length + before; before = 0; lines = []; old = 0; }
      });
      return { id, balance: run, old, lines, earlier };
    }).filter(x => x.lines.length || x.old);
  }

  /* The user's own accounts, apart from the business: what came in, less what went out and the
     personal spending paid from them. Nothing here touches a box, the capital or profit. */
  const ownSign = m => (m.dir === 'own-in' ? 1 : -1);
  function ownAccounts(state) {
    const map = new Map();
    state.moves.filter(m => m.personal && nameKey(m.bank)).sort(inOrder).forEach(m => {
      const k = nameKey(m.bank);
      if (!map.has(k)) map.set(k, { key: k, name: m.bank, cur: {}, count: 0 });
      const a = map.get(k);
      a.count++; a.name = m.bank; a.cur[m.cur] = clean((a.cur[m.cur] || 0) + ownSign(m) * m.amount);
    });
    return Array.from(map.values());
  }
  // One span of days of them: what came, what was spent, on what. Set-right entries are neither.
  function ownFlow(state, from, to, bank) {
    const list = state.moves.filter(m => m.personal && nameKey(m.bank) && (!bank || nameKey(m.bank) === bank) && m.date >= from && m.date <= to), sum = { in: {}, out: {} }, kinds = new Map();
    list.filter(m => !m.fix).forEach(m => {
      const o = sum[m.dir === 'own-in' ? 'in' : 'out'];
      o[m.cur] = clean((o[m.cur] || 0) + m.amount);
      if (m.dir === 'own-in') return;
      const k = nameKey(m.note);
      if (!kinds.has(k)) kinds.set(k, { name: cleanName(m.note), count: 0, sum: {} });
      const x = kinds.get(k); x.count++; x.sum[m.cur] = clean((x.sum[m.cur] || 0) + m.amount);
    });
    return { list, in: sum.in, out: sum.out, kinds: Array.from(kinds.values()).sort((a, b) => (b.sum.IRT || 0) - (a.sum.IRT || 0) || b.count - a.count) };
  }

  // Since when each balance is open, by customer and currency. '' means since before this ledger.
  function ages(state, rows) {
    const out = new Map(), run = new Map();
    state.people.forEach(p => { const k = nameKey(p.name), d = debtsOf(state, k); run.set(k, d); out.set(k, Object.fromEntries(Object.keys(d).map(id => [id, '']))); });
    history(state, rows).forEach(e => Object.keys(e.delta).forEach(k => {
      if (!run.has(k)) { run.set(k, {}); out.set(k, {}); }
      const r = run.get(k), since = out.get(k);
      Object.keys(e.delta[k]).forEach(id => { const was = r[id] || 0, now = r[id] = clean(was + e.delta[k][id]); if (!now) delete since[id]; else if (was * now <= 0) since[id] = e.date; });
    }));
    return out;
  }

  /* What is in hand, split by city: only money that really moved, so each currency adds up to
     inHand. An entry without a city goes under ''. The toman side of a trade goes there too: it is
     mostly paid through a bank. Toman receipts and moves may have a city. */
  function byCity(state) {
    const cities = new Map();
    const put = (place, id, x) => {
      const k = nameKey(place);
      if (!cities.has(k)) cities.set(k, { key: k, name: cleanName(place), cur: {} });
      const c = cities.get(k).cur;
      c[id] = clean((c[id] || 0) + x);
    };
    if (state.opening.IRT) put('', 'IRT', state.opening.IRT);
    CUR_IDS.forEach(id => { if (state.opening[id].qty) put('', id, state.opening[id].qty); });
    state.trades.forEach(t => {
      const mine = t.settled || !nameKey(t.customer), f = t.dir === 'in' ? 1 : -1;
      if (t.side === 'deal') {
        if (mine) { put(t.place, t.cur, f * t.amount); put(t.place2, t.cur2, -f * t.amount2); }
        if (t.settled2 || !nameKey(t.partner)) { put(t.place, t.cur, -f * t.amount); put(t.place2, t.cur2, f * t.amount3); }
      } else if (mine && t.side === 'swap') { put(t.place, t.cur, -t.amount); put(t.place2, t.cur2, t.amount2); }
      else if (mine) { const f2 = t.side === 'buy' ? 1 : -1; put(t.place, t.cur, f2 * t.amount); put('', 'IRT', -f2 * tomanOf(t)); }
    });
    state.receipts.forEach(r => { if (nameKey(r.customer)) put(r.place, r.cur, r.dir === 'in' ? r.amount : -r.amount); });
    state.moves.filter(m => !m.personal).forEach(m => put(m.place, m.cur, m.dir === 'in' ? m.amount : -m.amount));
    // Named cities by name, the rest last.
    return Array.from(cities.values()).sort((a, b) => !a.key - !b.key || (a.key < b.key ? -1 : 1));
  }

  /* Expenses from one day to another: in toman, by currency, by day and by what they were for
     (the note, so that the same words in another spelling count together). */
  function expenses(c, from, to) {
    const list = c.moves.filter(m => m.dir === 'expense' && m.date >= from && m.date <= to), sum = {}, work = {}, personal = {}, days = {}, kinds = new Map();
    const add = (o, m) => { o[m.cur] = clean((o[m.cur] || 0) + m.amount); };
    list.forEach(m => {
      const note = nameKey(m.note), k = (m.personal ? 'p ' : 'w ') + note;
      if (!kinds.has(k)) kinds.set(k, { key: note, name: cleanName(m.note), personal: !!m.personal, cost: 0, count: 0, sum: {} });
      const x = kinds.get(k);
      x.count++; x.cost = clean(x.cost + m.cost);
      add(x.sum, m); add(sum, m); add(m.personal ? personal : work, m); add(days[m.date] = days[m.date] || {}, m);
    });
    return { list, sum, work, personal, days, cost: clean(list.reduce((a, m) => a + m.cost, 0)), kinds: Array.from(kinds.values()).sort((a, b) => b.cost - a.cost || b.count - a.count) };
  }

  // Gains made in the currencies themselves, from one day to another.
  function gains(c, from, to) {
    const out = {};
    c.rows.forEach(t => { if (t.gain && t.date >= from && t.date <= to) { const id = t.cur2; out[id] = clean((out[id] || 0) + t.gain); } });
    return out;
  }

  // How far a counted box is from the ledger. Less than a hundredth is rounding, not money.
  const near = x => { const d = clean(x.real - x.book); return Math.abs(d) < 0.01 ? 0 : d; };

  // Everything in toman, at today's rate where the user gave one, else at average cost.
  function capital(state, c) {
    return clean(CUR_IDS.reduce((a, id) => a + c.cash[id].qty * (state.rates[id] || c.cash[id].avg), c.cash.IRT.qty));
  }

  function daily(c, from, to) {
    const map = new Map();
    const day = date => {
      if (!map.has(date)) map.set(date, { date, count: 0, buy: 0, sell: 0, profit: 0, expense: 0, net: 0 });
      return map.get(date);
    };
    const within = x => x.date >= from && x.date <= to;
    c.rows.filter(within).forEach(t => {
      const d = day(t.date);
      d.count++;
      if (t.side === 'buy' || t.side === 'sell') d[t.side] = clean(d[t.side] + t.total);
      d.profit = clean(d.profit + (t.profit || 0));
    });
    c.moves.filter(m => m.dir === 'expense' && !m.personal && within(m)).forEach(m => { const d = day(m.date); d.expense = clean(d.expense + m.cost); });
    map.forEach(d => { d.net = clean(d.profit - d.expense); });
    return Array.from(map.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  const priceOf = (state, c, id) => (id === 'IRT' ? 1 : state.rates[id] || c.cash[id].avg || 0);

  /* The balance sheet: what is in the boxes, what customers owe, what is owed to them, and what is
     left, which is the capital. Beside it, how the capital came to be: what there was at the
     start, what was put in or taken out, the net profit, and what today's rates add to the cost
     of what is held. off is the gap between the two ways, 0 when the books are right. */
  function sheet(state, c, people) {
    const hand = inHand(c, people), sum = l => clean(l.reduce((a, x) => a + x.value, 0));
    const line = (id, qty) => ({ id, qty: clean(qty), rate: priceOf(state, c, id), value: clean(qty * priceOf(state, c, id)) });
    const side = f => ALL_IDS.map(id => line(id, people.reduce((a, p) => a + Math.max(f * p.cur[id].balance, 0), 0))).filter(l => l.qty);
    const cash = ALL_IDS.map(id => line(id, hand[id])).filter(l => l.qty), owed = side(1), owe = side(-1), total = capital(state, c);
    const start = clean(state.opening.IRT + CUR_IDS.reduce((a, id) => a + state.opening[id].qty * state.opening[id].rate, 0) + ALL_IDS.reduce((a, id) => a + c.cash[id].old * priceOf(state, c, id), 0));
    const added = clean(c.moves.reduce((a, m) => a + (m.value || 0), 0) + c.priced);
    const revalued = clean(CUR_IDS.reduce((a, id) => a + (c.cash[id].qty - c.cash[id].old) * (priceOf(state, c, id) - c.cash[id].avg), 0));
    return { cash, owed, owe, cashSum: sum(cash), owedSum: sum(owed), oweSum: sum(owe), total, start, added, net: c.net, stock: c.stock, revalued, off: clean(total - start - added - c.net - c.stock - revalued) };
  }

  // Letters that are often mixed up count as the same, and so do marks and spaces.
  const plainName = s => nameKey(s).replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f\u064b-\u0652\u200c\s()._-]/g, '');
  function apart(a, b, most) {
    if (Math.abs(a.length - b.length) > most) return most + 1;
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
    return row[b.length];
  }

  /* The halves of a trade that change hands: who, which currency, how much, and whether it comes
     in or goes out. */
  function legs(t) {
    const leg = (name, dir, cur, amount) => ({ name, dir, cur, amount }), back = d => (d === 'in' ? 'out' : 'in');
    if (t.side === 'swap') return [leg(t.customer, 'out', t.cur, t.amount), leg(t.customer, 'in', t.cur2, t.amount2)];
    if (t.side === 'deal') return [leg(t.customer, t.dir, t.cur, t.amount), leg(t.customer, back(t.dir), t.cur2, t.amount2), leg(t.partner, back(t.dir), t.cur, t.amount), leg(t.partner, t.dir, t.cur2, t.amount3)];
    const dir = t.side === 'buy' ? 'in' : 'out';
    return [leg(t.customer, dir, t.cur, t.amount), leg(t.customer, back(dir), 'IRT', tomanOf(t))];
  }
  /* One currency sold and, with its toman, another one bought (back: the sale's n). The two toman
     rates make a rate between the currencies, eff: what one of the dearer came to in the cheaper.
     Against the market's own (par) that shows what the round was worth: whoever sells lira at
     5890 and buys dollars at 298000 got them at 50.59 lira; with a market of 51.3 each brought
     0.71 lira. Only as much of either counts as the other covers. compute() makes it the profit
     of the sale. */
  function round(sale, buy, used) {
    if (!sale || !buy || sale.side !== 'sell' || buy.side !== 'buy' || sale.cur === buy.cur) return null;
    const got = tomanOf(buy) / buy.amount, gave = tomanOf(sale) / sale.amount, bought = got >= gave, base = bought ? buy.cur : sale.cur, quote = bought ? sale.cur : buy.cur;
    const eff = bought ? got / gave : gave / got, part = (used === undefined ? Math.min(tomanOf(buy), tomanOf(sale)) : used) / tomanOf(buy), size = (bought ? buy.amount : tomanOf(buy) / gave) * part, par = buy.par || 0, gain = par ? clean(size * (bought ? par - eff : eff - par)) : null;
    return { base, quote, bought, eff, par, gain, inBase: par ? clean(gain / par) : null, toman: par ? clean(gain * Math.min(got, gave)) : null };
  }
  // A small rate, such as lira in dollars, keeps six digits that count.
  const tidyRate = (x, n) => (x >= 1 ? Math.round(x * n) / n : +x.toPrecision(6));
  // Between two currencies on the world market: how much of quote one of base is; 0 when not known.
  function crossRate(state, base, quote) {
    const of = id => (id === 'USD' ? 1 : (state.cross || {})[id] || 0), a = of(base), b = of(quote);
    return a && b ? tidyRate(b / a, 1e4) : 0;
  }
  /* The market's rate between two currencies. For today it is the world market's, if fetched within
     the last twelve hours; else the user's own last trade at a rate, if it is at most two days old;
     else that day's toman rates one against the other. 0 when nothing is known. */
  function market(state, base, quote, on, now) {
    const live = now && on === today() && now - (state.crossAt || 0) < 12 * 3600000 ? crossRate(state, base, quote) : 0;
    if (live) return { rate: live, own: false, live: true };
    const t = state.trades.filter(x => x.fx && x.fx.base === base && [x.cur, x.cur2].includes(quote) && x.date <= on && x.date >= addDays(on, -2)).sort(inOrder).pop();
    if (t) return { rate: t.fx.buy && t.fx.sell ? (t.fx.buy + t.fx.sell) / 2 : t.fx.buy || t.fx.sell, own: true };
    const a = state.rates[base], b = state.rates[quote];
    return { rate: a && b ? tidyRate(a / b, 1000) : 0, own: false };
  }

  /* A size bought and sold at two rates, as an entry of the ledger. The size stays the same on
     both sides, and the gain is in the other currency: 2000 dollars bought at 51.5 and sold at 51.6
     leave 200 lira; 100000 lira's worth leaves dollars. With one rate only it is a swap that may be
     completed later. */
  function parityTrade({ base, quote, by, size, buy, sell, seller, buyer }) {
    const inBase = by === 'base', other = inBase ? quote : base, cur = inBase ? base : quote, fx = { base, by, buy, sell };
    const at = rate => wholeOf(inBase ? size * rate : size / rate, other);
    if (buy && sell) return { side: 'deal', dir: inBase ? 'in' : 'out', cur, amount: size, cur2: other, amount2: at(buy), amount3: at(sell), customer: seller, partner: buyer, rate: 0, fx };
    const b = inBase ? size : at(buy || sell), q = inBase ? at(buy || sell) : size;
    return Object.assign({ side: 'swap', rate: 0, customer: buy ? seller : buyer, fx }, buy ? { cur: quote, amount: q, cur2: base, amount2: b } : { cur: base, amount: b, cur2: quote, amount2: q });
  }

  /* Trades for a later day whose money or goods have not all changed hands, the earliest first:
     { item, legs }, each leg with what is still left of it. Toman and currency may come on
     different days and in parts, so nothing is ever ticked off: the receipts say what has moved.
     A receipt made for a trade (with) counts for that one. The others go, in their order, to the
     same customer's earliest trade that waits for that currency, that way, since before them. */
  function pending(state) {
    const list = state.trades.filter(t => t.due).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : inOrder(a, b))).map(item => ({ item, legs: legs(item).map(l => Object.assign(l, { key: nameKey(l.name), left: l.amount })) }));
    if (!list.length) return [];
    const pay = (t, r, amount) => t.legs.reduce((rest, l) => { if (l.key !== nameKey(r.customer) || l.cur !== r.cur || l.dir !== r.dir) return rest; const part = Math.min(l.left, rest); l.left = clean(l.left - part); return clean(rest - part); }, amount);
    const free = [];
    state.receipts.slice().sort(inOrder).forEach(r => { const own = r.with && list.find(t => t.item.n === r.with), rest = own ? pay(own, r, r.amount) : r.amount; if (rest > 0 && (own || !r.with || !state.trades.some(t => t.n === r.with))) free.push([r, rest]); });
    free.forEach(([r, amount]) => { let rest = amount; list.forEach(t => { if (rest > 0 && t.item.n < r.n && t.item.date <= r.date) rest = pay(t, r, rest); }); });
    // Less than a toman, or half a cent, is nobody's debt.
    list.forEach(t => t.legs.forEach(l => { if (l.left < (l.cur === 'IRT' ? 1 : 0.005)) l.left = 0; }));
    return list.filter(t => t.legs.some(l => l.left));
  }
  function flows(list) { const out = { in: {}, out: {} }; list.forEach(t => t.legs.forEach(l => { if (l.left) out[l.dir][l.cur] = clean((out[l.dir][l.cur] || 0) + l.left); })); return out; }

  /* Whether a is b written wrong: two neighbouring digits changed places, or a zero too many or too
     few. 4825 for 4285 leaves 540 open for good, and looks right at a glance. */
  function slip(a, b) {
    if (!(a > 0 && b > 0) || a === b) return false;
    if (a === b * 10 || b === a * 10) return true;
    const s = String(a), t = String(b), i = [...s].findIndex((x, k) => x !== t[k]);
    return s.length === t.length && s.length > 2 && s[i] === t[i + 1] && s[i + 1] === t[i] && s.slice(i + 2) === t.slice(i + 2);
  }
  // Sums no exchange ever sees, and above which numbers lose their last digits. Gives the first entry
  // of next that has one and did not have it before.
  function tooBig(state, next) {
    const big = (x, id) => Math.abs(x) > (id === 'IRT' ? 1e14 : FINE.includes(id) ? 1e6 : Math.min(1e9, 1e14 / (next.rates[id] || 1))), all = s => s.trades.concat(s.receipts, s.moves), was = new Map(all(state).map(x => [x.n, x])), print = x => JSON.stringify([x.amount, x.amount2, x.amount3, x.rate, x.toman]);
    const odd = x => x.rate > 1e10 || big(x.amount, x.cur) || big(x.amount2 || 0, x.cur2) || big(x.amount3 || 0, x.cur2) || big(x.toman || 0, 'IRT') || big(x.amount * (x.rate || 0), 'IRT');
    return CUR_IDS.some(id => next.rates[id] > 1e10 && next.rates[id] !== state.rates[id]) || all(next).some(x => odd(x) && (!was.has(x.n) || print(was.get(x.n)) !== print(x))) || next.people.some(p => Object.keys(p.debts || {}).some(id => big(p.debts[id], id) && !state.people.some(q => q.debts && q.debts[id] === p.debts[id])))
      || (big(next.opening.IRT, 'IRT') && next.opening.IRT !== state.opening.IRT) || CUR_IDS.some(id => { const o = next.opening[id], w = state.opening[id]; return (o.rate > 1e10 || big(o.qty, id) || big(o.qty * o.rate, 'IRT')) && (o.qty !== w.qty || o.rate !== w.rate); });
  }

  /* What an accountant would look for. Each finding has a level (1 wrong, 2 likely wrong,
     3 worth knowing), a kind, a key that names it for good, and what it is about. */
  function audit(state, c, people, now) {
    const out = [], hand = inHand(c, people), add = (level, kind, key, x) => out.push(Object.assign({ level, kind, key: kind + ':' + key }, x));
    ALL_IDS.forEach(id => { if (hand[id] < -0.005) add(1, 'negative', id, { cur: id, amount: hand[id] }); });
    c.rows.forEach(t => {
      if (t.side === 'sell' && t.from.some(l => !l.n)) add(t.profit === null ? 1 : 2, 'short', t.n, { item: t, list: 'trade' }); else if (t.profit === null && !t.fx && ['sell', 'swap'].includes(t.side)) add(1, 'cost', t.n, { item: t, list: 'trade' });
    });
    ownAccounts(state).forEach(a => ALL_IDS.forEach(id => { if (a.cur[id] < -0.005) add(3, 'own', a.key + id, { cur: id, amount: a.cur[id], name: a.name }); }));
    // A rate far from those just before and after it in the same currency is mostly a slip.
    CUR_IDS.forEach(id => {
      const l = c.rows.filter(t => t.cur === id && (t.side === 'buy' || t.side === 'sell'));
      l.forEach((t, i) => {
        const near = l.slice(Math.max(0, i - 3), i + 4).filter(x => x !== t).map(x => x.rate).sort((a, b) => a - b), mid = near[near.length >> 1];
        if (near.length >= 2 && (t.rate > mid * 1.12 || t.rate < mid / 1.12)) add(2, 'rate', t.n, { item: t, list: 'trade', usual: mid });
      });
      // The middle one of the last three, so that a slip is not taken for the market.
      const last = l.slice(-3).map(x => x.rate).sort((a, b) => a - b), usual = l.length < 3 ? l.length && l[l.length - 1].rate : last[1];
      if (usual && state.rates[id] && c.cash[id].qty && Math.abs(state.rates[id] / usual - 1) > (state.auto ? 0.1 : 0.02)) add(3, 'stale', id + usual, { cur: id, rate: state.rates[id], usual });
    });
    const twice = (items, list, print, alike) => { const seen = new Map(); items.forEach(x => { const k = JSON.stringify(print(x)); if (seen.has(k) && (!alike || alike(seen.get(k), x))) add(2, 'twice', x.n, { item: x, list, first: seen.get(k) }); else seen.set(k, x); }); };
    // A receipt written once with its number and once without is still the same receipt.
    twice(state.receipts, 'receipt', r => [nameKey(r.customer), r.dir, r.cur, r.amount, r.date], (a, b) => !a.ref || !b.ref || a.ref === b.ref);
    twice(state.trades, 'trade', t => [nameKey(t.customer), nameKey(t.partner), t.side, t.dir, t.cur, t.amount, t.rate, t.cur2, t.amount2, t.date, t.ref, t.lot]);
    state.trades.map(x => [x, 'trade']).concat(state.receipts.map(x => [x, 'receipt']), state.moves.map(x => [x, 'move'])).forEach(([x, list]) => { if (x.date > now) add(2, 'future', x.n, { item: x, list }); });
    pending(state).filter(t => t.item.due < now).forEach(t => add(3, 'overdue', t.item.n + t.item.due, { item: t.item, list: 'trade' }));
    const expected = new Set(pending(state).flatMap(t => t.legs.filter(l => l.left).map(l => l.key + l.cur)));
    // More paid for a trade than it came to: a slip, or money that belongs to another trade.
    const tied = new Map();
    state.receipts.forEach(r => { if (r.with) tied.set(r.with, (tied.get(r.with) || []).concat(r)); });
    state.trades.filter(t => tied.has(t.n)).forEach(t => legs(t).forEach(l => { const got = tied.get(t.n).filter(r => nameKey(r.customer) === nameKey(l.name) && r.cur === l.cur && r.dir === l.dir).reduce((a, r) => a + r.amount, 0); if (got > l.amount + (l.cur === 'IRT' ? 1 : 0.01)) add(2, 'excess', t.n + l.name + l.cur, { item: t, list: 'trade', name: l.name, cur: l.cur, amount: clean(got - l.amount) }); }));
    const open = ages(state, c.rows), late = addDays(now, -3);
    people.forEach(p => {
      const since = open.get(p.key) || {};
      CUR_IDS.forEach(id => { if (since[id] && since[id] <= late && !expected.has(p.key + id) && Math.abs(p.cur[id].balance) > 0.005) add(3, 'waiting', p.key + id + since[id], { person: p, cur: id, amount: p.cur[id].balance, since: since[id] }); });
      if (p.limit) { const w = worth(state, c, Object.fromEntries(ALL_IDS.map(id => [id, p.cur[id].balance]))).total; if (w > p.limit) add(2, 'limit', p.key, { person: p, amount: w - p.limit }); }
    });
    // What is left open is just what two digits out of place in one receipt would leave.
    people.forEach(p => ALL_IDS.forEach(id => {
      const b = p.cur[id].balance, r = b && state.receipts.filter(x => x.cur === id && nameKey(x.customer) === p.key).sort(inOrder).reverse().find(x => slip(x.amount, clean(x.dir === 'in' ? x.amount + b : x.amount - b)));
      if (r) add(2, 'slip', r.n + p.key, { item: r, list: 'receipt', cur: id, name: p.name, amount: clean(r.dir === 'in' ? r.amount + b : r.amount - b) });
    }));
    const names = people.map(p => ({ p, s: plainName(p.name) }));
    names.forEach((a, i) => { for (let j = i + 1; j < names.length; j++) { const b = names[j], most = Math.min(a.s.length, b.s.length) >= 10 ? 2 : 1; if (Math.min(a.s.length, b.s.length) >= 5 && a.s.replace(/\D/g, '') === b.s.replace(/\D/g, '') && apart(a.s, b.s, most) <= most) add(2, 'names', [a.p.key, b.p.key].sort().join('|'), { person: a.p, other: b.p }); } });
    const counted = state.counts.reduce((a, x) => (x.date > a ? x.date : a), '');
    if (state.trades.length >= 10 && counted < addDays(now, -7)) add(3, 'count', counted, { since: counted });
    return out.sort((a, b) => a.level - b.level);
  }

  /* Keeps today's rate with new entries whose worth in toman may one day depend on it: a gain made
     in a currency, and spending in one. An entry that is changed keeps the rate it had. */
  function stamp(state, next, now) {
    const of = x => (x.side === 'deal' ? x.cur2 : x.side === 'swap' && x.cur === x.cur2 ? x.cur : x.dir === 'expense' && x.cur !== 'IRT' ? x.cur : '');
    ['trades', 'moves'].forEach(list => {
      const old = new Map(state[list].map(x => [x.n, x]));
      next[list].forEach(x => {
        const was = old.get(x.n), id = of(x);
        if (!id) { if (x.val) x.val = 0; return; }
        if (was && was.val && of(was) === id && was.date === x.date) x.val = was.val; else if (!(x.val > 0) || (was && (of(was) !== id || was.date !== x.date))) x.val = x.date >= addDays(now, -1) && x.date <= now ? next.rates[id] || 0 : 0;
      });
    });
    return next;
  }

  /* Whether next changes money in a closed period. Names, notes and pictures may still change. */
  function breaksClosed(state, next) {
    if (!state.closed) return false;
    // A purchase tied to a sale sets that sale's profit, on whatever day it was made.
    const ties = s => { const shut = new Set(s.trades.filter(x => x.date <= state.closed).map(x => x.n)); return s.trades.filter(x => x.back && x.par && (shut.has(x.back) || shut.has(x.n))).map(x => `tie${x.n} ${x.back} ${x.par}`); };
    const print = s => ['trades', 'receipts', 'moves'].flatMap(l => s[l].filter(x => x.date <= state.closed).map(x => l + JSON.stringify([x.n, x.date, x.side, x.dir, x.cur, x.amount, x.rate, x.toman || 0, x.cur2, x.amount2, x.amount3, !!x.settled, !!x.settled2, x.lot || 0, x.personal === true, !nameKey(x.customer), !nameKey(x.partner)]))).concat(ties(s)).sort().join();
    // So does what was there before the first of them. Names may be put together: only sums count.
    const start = s => JSON.stringify([s.opening, ALL_IDS.map(id => clean(s.people.reduce((a, p) => a + ((p.debts && p.debts[id]) || 0), 0)))]);
    return print(state) !== print(next) || start(state) !== start(next);
  }

  /* Every sale of a period beside the purchase it came out of: from whom at which rate, to whom at
     which rate, and what that part made. A sale out of two purchases gives two lines. The profits
     add up to the sales' own; null where the cost is not known. */
  function matched(c, from, to) {
    const by = new Map(c.rows.map(t => [t.n, t])), out = [];
    c.rows.filter(t => t.side === 'sell' && t.date >= from && t.date <= to).forEach(t => { (t.rounds || []).forEach(x => {
      const qty = clean(t.amount * x.share);
      out.push({ sale: t, lot: x.buy.n, date: t.date, cur: t.cur, qty, buyer: t.customer, sold: t.rate, seller: x.buy.customer, paid: x.buy.rate, bought: x.buy.date, profit: x.made, round: x });
    }); const own = t.own === undefined ? 1 : t.own; if (own > 0.0001) (t.from.length ? t.from : [{ n: 0, qty: t.amount, rate: 0 }]).forEach(l => {
      const b = by.get(l.n);
      out.push({ sale: t, lot: l.n, date: t.date, cur: t.cur, qty: clean(l.qty * own), buyer: t.customer, sold: t.rate, seller: b && b.side === 'buy' ? b.customer : '', paid: t.profit === null ? 0 : l.say || l.rate, bought: l.date || '', profit: t.profit === null ? null : clean(own * l.qty * (t.total / t.amount - l.rate)) });
    }); });
    return out;
  }

  /* ---------- saved data and backup files: everything is checked, nothing is trusted ---------- */

  // Reads version 1 (no moves, people or rates) and version 2, and always gives version 2.
  function readBackup(data) {
    const fail = msg => { throw new Error(msg); };
    if (!data || typeof data !== 'object' || ![1, 2].includes(data.v) || !Array.isArray(data.trades) || !Array.isArray(data.receipts)) fail('این فایل، پشتیبان این برنامه نیست.');
    const bad = () => fail('در فایل پشتیبان داده نادرست هست.');
    const num = x => (typeof x === 'number' && isFinite(x) && x >= 0 ? x : bad());
    const pos = x => (num(x) > 0 ? x : bad());
    const date = x => (isIso(x) ? x : bad());
    const pick = (x, list) => (list.includes(x) ? x : bad());
    const text = (x, n) => String(x == null ? '' : x).slice(0, n);
    const list = x => (x === undefined ? [] : Array.isArray(x) ? x : bad());
    const s = emptyState(), o = data.opening || {}, r = data.rates || {}, own = data.contact || {};
    // On what customers get. card: the id of a picture with the logo, the numbers and the address in
    // one, kept like the photos; without it the texts are written under the logo.
    s.contact = { phone: text(own.phone, 40), whatsapp: text(own.whatsapp, 40), address: text(own.address, 100), card: /^[a-z0-9]{1,30}$/.test(own.card || '') ? own.card : '' };
    s.opening.IRT = typeof o.IRT === 'number' && isFinite(o.IRT) ? o.IRT : 0;
    CUR_IDS.forEach(id => {
      if (o[id]) s.opening[id] = { qty: num(o[id].qty), rate: num(o[id].rate) };
      if (r[id] !== undefined) s.rates[id] = num(r[id]);
    });
    // The world market: how much of each currency one dollar is, and when that was (ms).
    CUR_IDS.forEach(id => { const v = data.cross && data.cross[id]; if (id !== 'USD' && typeof v === 'number' && isFinite(v) && v > 0) s.cross[id] = v; });
    s.crossAt = Number.isInteger(data.crossAt) && data.crossAt > 0 ? data.crossAt : 0;
    s.closed = isIso(data.closed) ? data.closed : ''; // entries up to this day are final
    // Rates come from the market by themselves, unless the user has written their own.
    s.auto = data.auto === undefined ? !CUR_IDS.some(id => s.rates[id]) : data.auto !== false;
    // hidden: left out of the lists, but it counts in every balance, box and profit as before.
    // photo: the id of a picture kept outside the ledger. by: the member of staff who wrote the entry.
    const extra = x => ({ val: typeof x.val === 'number' && isFinite(x.val) && x.val > 0 ? x.val : 0, photo: /^[a-z0-9]{1,30}$/.test(x.photo || '') ? x.photo : '', by: text(x.by, 60), hidden: x.hidden === true });
    const used = new Set();
    const read = (from, to, more) => from.forEach(x => {
      if (!x || typeof x !== 'object') bad();
      // n is the order in which entries were made, shared by all three lists.
      const n = Number.isInteger(x.n) && x.n > 0 ? x.n : bad();
      if (used.has(n)) bad();
      used.add(n);
      s.seq = Math.max(s.seq, n);
      to.push(Object.assign({ n, date: date(x.date), note: text(x.note, 200), amount: pos(x.amount) }, more(x), extra(x)));
    });
    const party = x => ({ customer: cleanName(text(x.customer, 80)), ref: toLatinDigits(text(x.ref, 4)).replace(/\D/g, '') });
    const swapped = x => Object.assign(party(x), { side: 'swap', cur: pick(x.cur, CUR_IDS), rate: num(x.rate), settled: x.settled === true, cur2: pick(x.cur2, CUR_IDS), amount2: pos(x.amount2), place: text(x.place, 40), place2: text(x.place2, 40) });
    const dealt = x => Object.assign(swapped(Object.assign({}, x, { rate: 0 })), { side: 'deal', dir: pick(x.dir, ['in', 'out']), partner: cleanName(text(x.partner, 80)), amount3: pos(x.amount3), settled2: x.settled2 === true });
    // due: the day it is to be delivered and paid, when that is not at once.
    const later = x => ({ due: isIso(x.due) ? x.due : '' });
    // fx: written as a rate between two currencies. One base is buy when bought and sell when sold,
    // 0 for a side that has not happened; by says which of the two the size was written in.
    const parity = x => {
      const f = x.fx, ok = v => typeof v === 'number' && isFinite(v) && v >= 0;
      return { fx: ['swap', 'deal'].includes(x.side) && f && typeof f === 'object' && x.cur !== x.cur2 && [x.cur, x.cur2].includes(f.base) && ok(f.buy) && ok(f.sell) && f.buy + f.sell > 0 ? { base: f.base, by: f.by === 'quote' ? 'quote' : 'base', buy: f.buy, sell: f.sell } : null };
    };
    read(data.trades, s.trades, x => Object.assign(x.side === 'swap' ? swapped(x) : x.side === 'deal' ? dealt(x) : Object.assign(party(x), { side: pick(x.side, ['buy', 'sell']), cur: pick(x.cur, CUR_IDS), rate: pos(x.rate), settled: x.settled === true, place: text(x.place, 40), lot: x.side === 'sell' && Number.isInteger(x.lot) && x.lot >= OPENING ? x.lot : 0, toman: typeof x.toman === 'number' && x.toman > 0 && Math.abs(x.toman - x.amount * x.rate) <= x.rate * 0.51 + 501 ? x.toman : 0, back: x.side === 'buy' && Number.isInteger(x.back) && x.back > 0 ? x.back : 0, par: x.side === 'buy' && x.back > 0 && typeof x.par === 'number' && isFinite(x.par) && x.par > 0 ? x.par : 0 }), later(x), x.fx ? parity(x) : {}));
    read(data.receipts, s.receipts, x => Object.assign(party(x), { dir: pick(x.dir, ['in', 'out']), cur: pick(x.cur, ALL_IDS), place: text(x.place, 40), with: Number.isInteger(x.with) && x.with > 0 ? x.with : 0, twin: Number.isInteger(x.twin) && x.twin > 0 ? x.twin : 0 })); // with: the trade it was entered with. twin: the same money at the other customer
    // bank: the user's own account that personal money came to or went from. fix: only sets its balance right.
    const bankOf = x => { const mine = x.dir.startsWith('own-'), bank = mine || (x.dir === 'expense' && x.personal === true) ? cleanName(text(x.bank, 40)) : ''; if (mine && !bank) bad(); return { bank, fix: mine && x.fix === true }; };
    read(list(data.moves), s.moves, x => (Object.assign({ dir: pick(x.dir, ['in', 'out', 'expense', 'own-in', 'own-out']), cur: pick(x.cur, ALL_IDS), place: text(x.place, 40), personal: x.dir.startsWith('own-') || (x.dir === 'expense' && x.personal === true) }, bankOf(x))));
    // Counts of the boxes and the trash are numbered with the others.
    const numbered = (from, to, make) => list(from).forEach(x => {
      if (!x || typeof x !== 'object' || !Number.isInteger(x.n) || x.n <= 0 || used.has(x.n)) bad();
      used.add(x.n); s.seq = Math.max(s.seq, x.n);
      to.push(Object.assign({ n: x.n, date: date(x.date) }, make(x)));
    });
    const real = x => (typeof x === 'number' && isFinite(x) ? x : bad());
    numbered(data.counts, s.counts, x => {
      const items = {}, from = x.items && typeof x.items === 'object' ? x.items : bad();
      ALL_IDS.forEach(id => { if (from[id]) items[id] = { real: num(from[id].real), book: real(from[id].book) }; });
      return { note: text(x.note, 200), city: x.city === true, place: text(x.place, 40), items };
    });
    numbered(data.trash, s.trash, x => {
      const kind = pick(x.kind, GONE), l = kind === 'deals' ? 'trades' : kind;
      return { batch: Number.isInteger(x.batch) ? x.batch : bad(), name: text(x.name, 80), kind, item: readBackup(Object.assign({ v: 2, trades: [], receipts: [] }, { [l]: [x.item] }))[l][0] };
    });
    const keys = new Set();
    list(data.people).forEach(p => {
      if (!p || typeof p !== 'object') bad();
      const name = cleanName(text(p.name, 80)), k = nameKey(name);
      if (!k || keys.has(k)) return;
      keys.add(k);
      // debts: what was open before this ledger, by currency. Positive: the customer owes the user.
      const debts = {}, d = p.debts || {};
      ALL_IDS.forEach(id => { if (d[id] !== undefined && (typeof d[id] !== 'number' || !isFinite(d[id]))) bad(); if (d[id]) debts[id] = d[id]; });
      s.people.push(Object.assign({ name, phone: text(p.phone, 30), note: text(p.note, 500), due: p.due ? date(p.due) : '', dueText: text(p.dueText, 200), debts }, details(p)));
    });
    return wholeAll(s);
  }

  /* Removes a customer with their trades and receipts. A deal that also has another person stays
     for that one: only this name leaves it, and its side counts as settled. Gives back what was
     there before, for restorePerson. */
  function removePerson(state, name) {
    const k = nameKey(name), is = v => nameKey(v) === k, gone = { people: [], trades: [], receipts: [], deals: [] };
    const take = (list, test) => { const out = state[list].filter(test); state[list] = state[list].filter(x => !test(x)); return out; };
    if (!k) return gone;
    gone.people = take('people', p => is(p.name));
    gone.receipts = take('receipts', r => is(r.customer));
    const shared = t => t.side === 'deal' && [t.customer, t.partner].some(v => nameKey(v) && !is(v));
    gone.trades = take('trades', t => (is(t.customer) || is(t.partner)) && !shared(t));
    state.trades.filter(t => is(t.customer) || is(t.partner)).forEach(t => {
      gone.deals.push(Object.assign({}, t));
      if (is(t.customer)) Object.assign(t, { customer: '', settled: true }); else Object.assign(t, { partner: '', settled2: true });
    });
    return gone;
  }
  // Puts back only what was removed: other entries may have changed meanwhile.
  function restorePerson(state, gone) {
    ['trades', 'receipts', 'moves', 'counts'].forEach(list => {
      const items = (gone[list] || []).concat(list === 'trades' ? gone.deals || [] : []), ids = new Set(items.map(x => x.n));
      state[list] = state[list].filter(x => !ids.has(x.n)).concat(items);
    });
    (gone.people || []).forEach(p => {
      const now = state.people.find(x => nameKey(x.name) === nameKey(p.name));
      // Made again meanwhile: the present details stay and the old debts add up.
      if (!now) state.people.push(p); else ALL_IDS.forEach(id => { const x = clean(((now.debts || {})[id] || 0) + ((p.debts || {})[id] || 0)); now.debts = now.debts || {}; if (x) now.debts[id] = x; else delete now.debts[id]; });
    });
    return state;
  }

  /* The trash holds one row for each removed item, so that no row grows large. Those removed
     together share a batch. After 30 days they are dropped by tidy(). */
  const GONE = ['trades', 'receipts', 'moves', 'counts', 'people', 'deals'], KEEP = 30;
  function discard(state, gone, name, n, on) {
    const batch = n;
    GONE.forEach(kind => (gone[kind] || []).forEach(item => { state.trash.push({ n, date: on, batch, name: cleanName(name), kind, item }); state.seq = Math.max(state.seq, n); n++; }));
    return batch;
  }
  function restore(state, batch) {
    const gone = {};
    state.trash.filter(t => t.batch === batch).forEach(t => { (gone[t.kind] = gone[t.kind] || []).push(t.item); });
    state.trash = state.trash.filter(t => t.batch !== batch);
    return restorePerson(state, gone);
  }
  function tidy(state, now) { const from = addDays(now, -KEEP); state.trash = state.trash.filter(t => t.date >= from); return state; }

  // Saves a customer's details. A new name is carried into all their entries.
  function savePerson(state, oldName, person) {
    const from = nameKey(oldName), to = nameKey(person.name), debts = {};
    // Two customers made into one: their old debts add up.
    state.people.filter(p => [from, to].includes(nameKey(p.name))).forEach(p => ALL_IDS.forEach(id => { const x = clean((debts[id] || 0) + ((p.debts && p.debts[id]) || 0)); if (x) debts[id] = x; else delete debts[id]; }));
    const was = state.people.filter(p => [from, to].includes(nameKey(p.name))).sort((a, b) => (nameKey(b.name) === from) - (nameKey(a.name) === from));
    // What the form does not have stays; with two made into one, the pictures of both.
    person = Object.assign({}, details(was[0] || {}), person, { debts, docs: person.docs || [...new Set([].concat(...was.map(p => p.docs || [])))].slice(0, 12) });
    state.people = state.people.filter(p => nameKey(p.name) !== from && nameKey(p.name) !== to);
    state.people.push(person);
    if (from) state.trades.concat(state.receipts).forEach(x => { ['customer', 'partner'].forEach(f => { if (x[f] && nameKey(x[f]) === from) x[f] = person.name; }); });
    return state;
  }

  /* A trade given to another customer takes the receipts entered with it along; those of the
     other side stay. was: the trade before. */
  function moveReceipts(state, was, now) {
    ['customer', 'partner'].forEach(f => { const from = nameKey(was[f]), to = cleanName(now[f]); if (from && nameKey(to) && from !== nameKey(to)) state.receipts.forEach(r => { if (r.with === was.n && nameKey(r.customer) === from) r.customer = to; }); });
    return state;
  }

  // Sets what was open with a customer before this ledger; 0 removes it. Adds the customer if new.
  function setDebt(state, name, id, amount) {
    let p = state.people.find(x => nameKey(x.name) === nameKey(name));
    if (!p) state.people.push(p = { name: cleanName(name), phone: '', note: '', due: '', dueText: '', debts: {} });
    p.debts = Object.assign({}, p.debts);
    if (amount) p.debts[id] = amount; else delete p.debts[id];
    return state;
  }

  // One customer a line, with a phone number after the name if there is one.
  // Names already known are left alone. Gives how many were added.
  function addPeople(state, text) {
    const known = new Set(state.people.concat(state.trades.map(t => ({ name: t.customer })), state.receipts.map(r => ({ name: r.customer }))).map(p => nameKey(p.name)));
    let added = 0;
    String(text).split(/\r?\n/).forEach(line => {
      const m = /^(.*?)[\s,،;:]*((?:\+|00)?[\d۰-۹٠-٩][\d۰-۹٠-٩\s-]{6,})?$/.exec(line.trim()), name = cleanName(m[1]).slice(0, 80);
      if (!name || known.has(nameKey(name))) return;
      known.add(nameKey(name));
      state.people.push({ name, phone: (m[2] || '').trim().slice(0, 30), note: '', due: '', dueText: '', debts: {} });
      added++;
    });
    return added;
  }

  // A leading =, +, - or @ would run as a formula when the file is opened in Excel.
  function csvCell(v) {
    if (typeof v === 'number') return String(v);
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const toCsv = table => '\ufeff' + table.map(r => r.map(csvCell).join(',')).join('\r\n');

  root.Ledger = { CURRENCIES, CUR_IDS, ALL_IDS, CALENDARS, emptyState, toLatinDigits, parseNum, guessNumber, cleanName, nameKey, intlPhone, isIso, addDays, toJalali, fromJalali, today, inOrder, compute, lotsFor, OPENING, amountFor, wholeOf, wholeAll, FINE, tomanOf, customers, inHand, byCity, gains, expenses, capital, sheet, legs, parityTrade, round, market, crossRate, pending, flows, reasons, stamp, slip, tooBig, ownAccounts, ownFlow, audit, breaksClosed, daily, matched, readBackup, savePerson, moveReceipts, removePerson, discard, restore, tidy, history, statement, ages, AGES, GROUPS, aging, worth, profile, near, addPeople, setDebt, toCsv };
})(typeof window !== 'undefined' ? window : globalThis);
