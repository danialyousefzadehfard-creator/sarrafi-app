/* Storage and sync, with no DOM. This device's copy is always complete and is written first,
   so everything works offline. Signed in, each changed entry is marked as pending, sent when
   there is a connection, and other devices' changes are fetched. Without an account nothing
   leaves the device. To move to another server, change SERVER (any Supabase-compatible one). */
(function () {
  'use strict';
  const L = window.Ledger;
  const SERVER = { url: 'https://bprbleqtakmptfauaxhu.supabase.co', key: 'sb_publishable_GHysUmyw2wHoBRRG9ZX66g_ISAz58pk' };
  const P = 'sarrafi-ledger:', DATA = P + 'data', META = P + 'sync', SESSION = P + 'session';
  const LISTS = ['trades', 'receipts', 'moves', 'counts', 'trash'], BATCH = 200, PAGE = 1000;
  let tell = () => {}, phase = 'idle', running = false, again = false, timer = 0;

  const get = key => JSON.parse(localStorage.getItem(key) || 'null');
  const put = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  // uid: whose data this is ('' = no account). pending: path -> number of the change. cursor: last rev fetched.
  // rates: rates have a row of their own since version 8; this device sends its own if the account has none.
  // v goes up when entries get a new field or currency: an older version left it out, so all is fetched again.
  const V = 24;
  const meta = () => { const m = get(META) || { uid: '', cursor: 0, count: 0, pending: {} }; if (m.v !== V) { if (m.uid && !(m.v >= 8)) m.rates = true; m.v = V; m.cursor = 0; } return m; };
  const fail = code => Object.assign(new Error(code), { code });

  /* ---------- the ledger as a set of entries ---------- */

  // A plain id for a customer. The same name gives the same id on every device.
  function idOf(name) {
    const s = L.nameKey(name);
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return 'p' + (4294967296 * (2097151 & b) + (a >>> 0)).toString(16);
  }
  const pathOf = (list, x) => list + '/' + (list === 'people' ? idOf(x.name) : 'n' + x.n);
  // Two rows, so that rates arriving by themselves never write over an opening balance. The second is
  // not under settings/, because versions before 8 would read it as an empty opening balance.
  const SETTINGS = { 'settings/main': s => ({ opening: s.opening, contact: s.contact, closed: s.closed }), 'rates/main': s => ({ rates: s.rates, auto: s.auto, cross: s.cross, crossAt: s.crossAt }) };
  const STAFF = /^(trades|receipts|trash)\//; // what the server takes from a member of staff

  function toMap(s) {
    const map = new Map(Object.keys(SETTINGS).map(p => [p, SETTINGS[p](s)]));
    LISTS.concat('people').forEach(l => s[l].forEach(x => map.set(pathOf(l, x), x)));
    return map;
  }
  function fromMap(map) {
    const s = L.emptyState();
    map.forEach((x, path) => { const l = path.split('/')[0]; if (SETTINGS[path]) Object.assign(s, x); else { s[l].push(x); if (x.n > s.seq) s.seq = x.n; } });
    return s;
  }
  // Checks an entry like a backup file and puts its fields in one order. Null when it is not valid.
  function clean(path, data) {
    const list = path.split('/')[0], file = { v: 2, trades: [], receipts: [] };
    try {
      if (SETTINGS[path]) return SETTINGS[path](L.readBackup(Object.assign(file, { opening: data.opening, contact: data.contact, closed: data.closed, rates: data.rates, auto: data.auto, cross: data.cross, crossAt: data.crossAt })));
      const x = L.readBackup(Object.assign(file, { [list]: [data] }))[list][0];
      return pathOf(list, x) === path ? x : null;
    } catch (e) { return null; }
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /* ---------- this device ---------- */

  function read() { const raw = get(DATA); return raw ? L.readBackup(raw) : L.emptyState(); }

  // Marks first and data second: if the data then cannot be written, the marks are put back.
  function save(from, to) {
    const before = localStorage.getItem(META), m = meta();
    if (m.uid) {
      try { read(); } catch (e) { m.cursor = 0; } // damaged copy replaced: fetch everything again
      const a = toMap(from), b = toMap(to);
      new Set([...a.keys(), ...b.keys()]).forEach(p => { if (!same(a.get(p), b.get(p)) && (!m.owner || STAFF.test(p))) m.pending[p] = ++m.count; });
      put(META, m);
    }
    try { put(DATA, to); } catch (e) { if (before) localStorage.setItem(META, before); throw e; }
    if (m.uid) soon(300);
  }

  /* ---------- server ---------- */

  async function call(path, options, token) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20000);
    try {
      const r = await fetch(SERVER.url + path, Object.assign({ cache: 'no-store', signal: stop.signal }, options, { headers: Object.assign({ apikey: SERVER.key, 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, options && options.headers) }));
      const text = await r.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch (e) { /* a page put in between by the network */ throw fail('offline'); }
      if (!r.ok) throw Object.assign(fail((body && (body.error_code || (body.code === 'P0001' ? body.message : body.code))) || 'http'), { status: r.status });
      return body;
    } catch (e) { if (e.code && typeof e.code === 'string') throw e; throw fail('offline'); } finally { clearTimeout(t); }
  }
  const session = r => { if (!r || !r.access_token) throw fail('no_session'); return { access: r.access_token, refresh: r.refresh_token, until: Date.now() + r.expires_in * 1000, uid: r.user.id, email: r.user.email }; };

  async function token(force) {
    const s = get(SESSION);
    if (!s) throw fail('signin');
    if (!force && s.until - Date.now() > 60000) return s.access;
    try {
      const fresh = session(await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: s.refresh }) }));
      if (!get(SESSION)) throw fail('signin');
      put(SESSION, fresh);
      return fresh.access;
    } catch (e) {
      if (e.status >= 400 && e.status < 500 && e.status !== 429) { localStorage.removeItem(SESSION); throw fail('signin'); }
      throw e;
    }
  }
  async function api(path, options) {
    try { return await call(path, options, await token()); }
    catch (e) { if (e.status !== 401) throw e; return call(path, options, await token(true)); }
  }
  const rows = (path, options) => api('/rest/v1/entries' + path, options);
  const rpc = (name, body) => api('/rest/v1/rpc/' + name, { method: 'POST', body: JSON.stringify(body || {}) });
  const page = (cursor, access, owner) => {
    const q = `?select=id,data,rev${owner ? '&user_id=eq.' + owner : ''}&rev=gt.${cursor}&order=rev.asc&limit=${PAGE}`;
    return access ? call('/rest/v1/entries' + q, {}, access) : rows(q);
  };

  async function push(uid) {
    for (;;) {
      const m = meta(), keys = Object.keys(m.pending).slice(0, BATCH);
      if (m.uid !== uid || !keys.length) return;
      const map = toMap(read());
      const mine = m.owner ? { user_id: m.owner } : {};
      await rows('?on_conflict=user_id,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(keys.map(id => Object.assign({ id, data: map.get(id) || null }, mine))) });
      const now = meta();
      if (now.uid !== uid || now.owner !== m.owner) return;
      // Changed again while it was being sent: stays pending.
      keys.forEach(k => { if (now.pending[k] === m.pending[k]) delete now.pending[k]; });
      put(META, now);
    }
  }

  async function pull(uid) {
    let changed = false;
    for (;;) {
      const was = meta(), list = await page(was.cursor, '', was.owner), m = meta();
      if (m.uid !== uid || m.owner !== was.owner) return changed; // joined someone's ledger meanwhile
      if (list.length) {
        const map = toMap(read());
        list.forEach(r => {
          m.cursor = Math.max(m.cursor, r.rev);
          if (r.id === 'rates/main') delete m.rates;
          if (m.pending[r.id]) return; // this device's own newer change wins
          const x = r.data && clean(r.id, r.data);
          if (r.data && !x) return;
          if (x ? !same(map.get(r.id), x) : map.has(r.id)) { changed = true; if (x) map.set(r.id, x); else map.delete(r.id); }
        });
        put(DATA, fromMap(map));
        put(META, m);
      }
      if (list.length < PAGE) {
        if (m.rates) { delete m.rates; if (!m.owner) { m.pending['rates/main'] = ++m.count; again = true; } put(META, m); }
        return changed;
      }
    }
  }

  async function run() {
    const uid = meta().uid;
    if (!uid) return;
    let changed = false;
    try {
      if (meta().owner && Date.now() - checked > 600000) await checkStaff();
      await push(uid); changed = await pull(uid); await sendPhotos(uid); phase = 'ok';
    } catch (e) {
      // Refused: the owner may have ended this membership. Then nothing of theirs stays here.
      if (e.status === 403 && meta().owner) await checkStaff().catch(x => { e = x; });
      if (meta().uid !== uid) return;
      if (e.code === 'removed') { signOut(); phase = 'removed'; tell(true); return; }
      phase = e.code === 'offline' ? 'offline' : e.code === 'signin' ? 'signin' : 'error';
    }
    tell(changed);
  }
  async function sync() {
    if (running) { again = true; return; }
    running = true;
    // Two tabs share the same storage, so only one of them syncs at a time.
    try { do { again = false; await (navigator.locks ? navigator.locks.request(P + 'sync', run) : run()); } while (again); } finally { running = false; }
  }
  function soon(ms) { clearTimeout(timer); timer = setTimeout(sync, ms); }

  /* ---------- staff ---------- */

  let checked = 0;
  const membership = async (uid, access) => (await (access ? call('/rest/v1/members?select=owner,name&member=eq.' + uid, {}, access) : api('/rest/v1/members?select=owner,name&member=eq.' + uid)))[0];
  async function checkStaff() {
    const m = meta(), x = await membership(m.uid);
    if (!x) throw fail('removed');
    const names = await rpc('staff_names'), now = meta();
    if (now.uid === m.uid) { now.names = names; now.name = x.name; put(META, now); checked = Date.now(); }
  }
  // Works in the ledger of whoever made the code. Only for an account that holds nothing yet.
  async function join(code, name) {
    const m = meta();
    if ([...toMap(read()).keys()].some(p => !SETTINGS[p]) || Object.keys(m.pending).some(p => !SETTINGS[p])) throw fail('has_ledger');
    const owner = await rpc('join_staff', { code, name });
    put(META, { v: V, uid: m.uid, owner, name, names: [], cursor: 0, count: 0, pending: {} });
    localStorage.removeItem(DATA);
    checked = 0; soon(0);
  }
  const staff = () => api('/rest/v1/members?select=member,name,created_at&order=created_at');
  const dismiss = member => api('/rest/v1/members?member=eq.' + member, { method: 'DELETE' });

  /* ---------- recovery code and rates ---------- */

  const sha = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map(x => x.toString(16).padStart(2, '0')).join('');
  const plainCode = s => L.toLatinDigits(String(s)).toUpperCase().replace(/[^0-9A-Z]/g, '');
  // 20 letters of 32: 100 random bits. Letters that look alike are left out.
  async function newRecovery() {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(20))).map(x => '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[x % 32]).join('');
    await rpc('set_recovery', { p_hash: await sha(code) });
    return code.match(/.{4}/g).join('-');
  }
  const recover = async (email, code, password) => call('/functions/v1/recover', { method: 'POST', body: JSON.stringify({ email, hash: await sha(plainCode(code)), password }) });
  const marketRates = () => call('/functions/v1/rates');

  /* ---------- pictures ---------- */

  /* Kept in this device's IndexedDB and sent when there is a connection. todo: 'up' to send,
     'del' to remove from the server, '' when done. */
  let left = 0;
  const store = (mode, act) => new Promise((ok, no) => {
    const o = indexedDB.open('sarrafi-ledger', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('todo', 'todo');
    o.onerror = () => no(o.error);
    o.onsuccess = () => {
      const db = o.result, t = db.transaction('photos', mode), r = act(t.objectStore('photos'));
      t.oncomplete = () => { db.close(); ok(r && r.result); };
      t.onerror = t.onabort = () => { db.close(); no(t.error); };
    };
  });
  const folder = () => { const m = meta(); return m.owner || m.uid; };
  async function file(path, options) {
    const send = async access => fetch(SERVER.url + '/storage/v1/object' + path, Object.assign({ cache: 'no-store' }, options, { headers: Object.assign({ apikey: SERVER.key, Authorization: 'Bearer ' + access }, options.headers) }));
    try { const r = await send(await token()); return r.status === 401 ? send(await token(true)) : r; } catch (e) { throw e.code && typeof e.code === 'string' ? e : fail('offline'); }
  }
  async function savePhoto(id, blob) { await store('readwrite', s => s.put({ id, blob, todo: 'up' })); left++; if (meta().uid) soon(300); }
  async function getPhoto(id) {
    const x = await store('readonly', s => s.get(id));
    if (x && x.blob) return x.blob;
    if (!folder() || x) throw fail('no_photo');
    const r = await file(`/authenticated/photos/${folder()}/${id}.jpg`, {});
    if (!r.ok) throw fail('no_photo');
    const blob = await r.blob();
    await store('readwrite', s => s.put({ id, blob, todo: '' }));
    return blob;
  }
  async function dropPhotos(ids) { for (const id of ids) await store('readwrite', s => (folder() ? s.put({ id, todo: 'del' }) : s.delete(id))); }
  async function sendPhotos(uid) {
    // '' (done) is below 'a'. Without IndexedDB there are no pictures, and the ledger still syncs.
    const list = await store('readonly', s => s.index('todo').getAll(IDBKeyRange.lowerBound('a'))).catch(() => []);
    let failed = null;
    left = list.length;
    for (const x of list) {
      if (meta().uid !== uid) return;
      const up = x.todo === 'up', path = `/photos/${folder()}/${x.id}.jpg`;
      const r = await file(path, up ? { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: x.blob } : { method: 'DELETE' });
      if (meta().uid !== uid) return;
      const done = r.ok || (up ? r.status === 409 || /Duplicate|already exists/i.test(await r.text()) : r.status < 500 && r.status !== 429);
      if (!done) { failed = fail('http'); continue; } // one that is refused does not hold up the others
      // Removed while it was being sent: it stays marked.
      await store('readwrite', s => { const q = s.get(x.id); q.onsuccess = () => { if (q.result && q.result.todo === x.todo) { if (up) s.put({ id: x.id, blob: x.blob, todo: '' }); else s.delete(x.id); } }; });
      left--;
    }
    if (failed) throw failed;
  }

  /* ---------- account ---------- */

  /* Signs in or makes an account, but changes nothing here yet. extra is how many entries of
     this device the account does not have; join(true) adds them, join(false) leaves them out. */
  async function signIn(email, password, isNew) {
    const s = session(await call(isNew ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) }));
    const m = meta();
    if (m.uid && m.uid !== s.uid) throw fail('other_account');
    const work = await membership(s.uid, s.access), owner = work ? work.owner : '';
    if (m.uid && (m.owner || '') !== owner) throw fail('other_account');
    if (m.uid) return { extra: 0, join() { put(SESSION, s); soon(0); } };
    const there = new Map();
    let cursor = 0;
    for (;;) {
      const list = await page(cursor, s.access, owner);
      list.forEach(r => { cursor = r.rev; const x = r.data && clean(r.id, r.data); if (x) there.set(r.id, x); });
      if (list.length < PAGE) break;
    }
    const none = toMap(L.emptyState()), differs = () => [...toMap(read())].filter(([p, x]) => !same(there.get(p), x) && (!owner || STAFF.test(p)) && !(SETTINGS[p] && (same(x, none.get(p)) || there.has(p) || x.auto)) && !(p.startsWith('people/') && there.has(p)));
    return {
      extra: differs().length, fresh: there.size === 0 && !owner,
      join(keep) {
        if (!keep) store('readwrite', x => x.clear()).catch(() => {});
        const all = new Map(there), next = { v: V, uid: s.uid, cursor, count: 0, pending: {} };
        if (owner) Object.assign(next, { owner, name: work.name, names: [] });
        checked = 0;
        let n = Math.max(Date.now(), ...[...there.values()].map(x => x.n || 0));
        if (keep) differs().forEach(([p, x]) => {
          // The same number for another entry on the account: this one gets a number of its own.
          if (there.has(p)) { x = Object.assign({}, x, { n: ++n }); p = p.split('/')[0] + '/n' + x.n; }
          all.set(p, x); next.pending[p] = ++next.count;
        });
        put(DATA, fromMap(all)); put(META, next); put(SESSION, s);
        soon(0);
      }
    };
  }

  // Leaves nothing of the account on this device.
  function signOut() {
    const s = get(SESSION);
    [SESSION, META, DATA].forEach(k => localStorage.removeItem(k));
    phase = 'idle'; left = 0;
    store('readwrite', x => x.clear()).catch(() => {});
    if (s) call('/auth/v1/logout?scope=local', { method: 'POST' }, s.access).catch(() => {});
  }
  const setPassword = async password => { await call('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password }) }, await token()); };

  function status() {
    const m = meta(), s = get(SESSION);
    return { on: !!m.uid, email: s ? s.email : '', pending: Object.keys(m.pending).length + left, staff: !!m.owner, name: m.name || '', names: m.names || [], phase: m.uid && !s ? 'signin' : phase };
  }

  function start(fn) {
    tell = fn;
    window.addEventListener('online', () => soon(0));
    window.addEventListener('offline', () => { if (meta().uid) { phase = 'offline'; tell(false); } });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(0); });
    setInterval(() => { if (!document.hidden && meta().uid && get(SESSION)) sync(); }, 20000);
    if (meta().uid) soon(0);
  }

  window.Sync = { DATA, META, SESSION, idOf, read, save, sync, start, status, signIn, signOut, setPassword, join, invite: () => rpc('invite_staff'), staff, dismiss, newRecovery, recover, marketRates, savePhoto, getPhoto, dropPhotos };
})();
