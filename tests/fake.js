/* A pretend server for the tests: the same answers as the real one, held in the test page. */
if (parent !== window && location.hostname === 'localhost') {
  const F = parent.FAKE = parent.FAKE || { users: {}, rows: {}, tokens: {}, down: false, calls: 0, sent: [], members: {}, invites: {}, recovery: {}, photos: {}, rates: null, cross: null, sources: null };
  const real = window.fetch.bind(window);
  window.fetch = async (url, o) => {
    if (!String(url).startsWith('https://')) return real(url, o);
    if (!String(url).endsWith('/v1/rates')) F.calls++;
    await new Promise(r => setTimeout(r, F.slow || 5));
    if (F.down) throw new TypeError('Failed to fetch');
    o = Object.assign({ headers: {} }, o);
    const u = new URL(url), body = typeof o.body === 'string' ? JSON.parse(o.body) : o.body, bearer = (o.headers.Authorization || '').slice(7);
    const answer = (status, x) => new Response(x === undefined ? null : JSON.stringify(x), { status });
    const session = email => { const t = 't' + Math.random(), r = 'r' + Math.random(); F.tokens[t] = email; F.tokens[r] = email; return answer(200, { access_token: t, refresh_token: r, expires_in: 3600, user: { id: 'u-' + email, email } }); };
    if (u.pathname === '/auth/v1/signup') { if (F.users[body.email]) return answer(422, { error_code: 'user_already_exists' }); F.users[body.email] = body.password; return session(body.email); }
    if (u.pathname === '/auth/v1/token' && body.refresh_token) { const e = F.tokens[body.refresh_token]; if (!e) return answer(400, { error_code: 'refresh_token_not_found' }); delete F.tokens[body.refresh_token]; return session(e); }
    if (u.pathname === '/auth/v1/token') return F.users[body.email] === body.password ? session(body.email) : answer(400, { error_code: 'invalid_credentials' });
    if (u.pathname === '/auth/v1/logout') { delete F.tokens[bearer]; return answer(204); }
    if (u.pathname === '/functions/v1/rates') return F.rates ? answer(200, { at: F.cross ? new Date().toISOString() : '', rates: F.rates, cross: F.cross || {}, sources: F.sources || {} }) : answer(502, { error_code: 'no_rates' });
    if (u.pathname === '/functions/v1/recover') { if (!F.recovery[body.email] || F.recovery[body.email] !== body.hash) return answer(400, { error_code: 'bad_code' }); F.users[body.email] = body.password; delete F.recovery[body.email]; return answer(200, { ok: true }); }
    const who = F.tokens[bearer];
    if (!who) return answer(401, { code: 'PGRST301' });
    if (u.pathname === '/auth/v1/user') { F.users[who] = body.password; return answer(200, {}); }
    const boss = F.members[who], rpc = u.pathname.split('/rpc/')[1], eq = n => (u.searchParams.get(n) || '').replace(/^eq\.u-/, '');
    const raised = m => answer(400, { code: 'P0001', message: m });
    if (rpc === 'invite_staff') { F.invites.ABC123 = who; return answer(200, 'ABC123'); }
    if (rpc === 'join_staff') { const b = F.invites[body.code]; if (!b) return raised('bad_code'); delete F.invites[body.code]; F.members[who] = { owner: b, name: body.name }; return answer(200, 'u-' + b); }
    if (rpc === 'staff_names') return answer(200, Object.values(F.rows[boss.owner] || {}).filter(r => r.data && r.id.startsWith('people/')).map(r => r.data.name));
    if (rpc === 'set_recovery') { F.recovery[who] = body.p_hash; return answer(204); }
    if (u.pathname === '/rest/v1/recovery') return answer(200, F.recovery[who] ? [{ created_at: '' }] : []);
    if (u.pathname === '/rest/v1/members') {
      if (o.method === 'DELETE') { delete F.members[eq('member')]; return answer(204); }
      const list = Object.keys(F.members).filter(m => (u.searchParams.has('member') ? m === eq('member') : F.members[m].owner === who));
      return answer(200, list.map(m => ({ member: 'u-' + m, owner: 'u-' + F.members[m].owner, name: F.members[m].name })));
    }
    if (u.pathname.startsWith('/storage/')) {
      const id = u.pathname.split('/').slice(-2).join('/');
      if (o.method === 'POST') { F.photos[id] = body; return answer(200, {}); }
      if (o.method === 'DELETE') { delete F.photos[id]; return answer(200, {}); }
      return F.photos[id] ? new Response(F.photos[id], { status: 200 }) : answer(400, {});
    }
    const ledger = o.method === 'POST' ? (body[0].user_id || 'u-' + who).slice(2) : eq('user_id') || who;
    if (ledger !== who && !(boss && boss.owner === ledger)) return o.method === 'POST' ? answer(403, { code: '42501' }) : answer(200, []);
    const mine = F.rows[ledger] = F.rows[ledger] || {};
    if (ledger !== who && o.method === 'POST' && body.some(r => !/^(trades|receipts|trash)\//.test(r.id) || (mine[r.id] && mine[r.id].author !== who))) return answer(403, { code: '42501' });
    if (o.method === 'POST') {
      for (const r of body) { F.sent.push(r.id); mine[r.id] = { id: r.id, data: r.data, author: mine[r.id] ? mine[r.id].author : who, rev: Math.max(0, ...Object.values(mine).map(x => x.rev)) + 1 }; }
      if (F.loseAnswer) { F.loseAnswer = false; throw new TypeError('Failed to fetch'); }
      return answer(201);
    }
    const from = +u.searchParams.get('rev').slice(3);
    // The database returns fields in an order of its own.
    const mixed = d => d && Object.fromEntries(Object.entries(d).sort((a, b) => (a[0] < b[0] ? 1 : -1)));
    return answer(200, Object.values(mine).filter(r => r.rev > from && (ledger === who || r.author === who)).sort((a, b) => a.rev - b.rev).slice(0, +u.searchParams.get('limit')).map(r => ({ id: r.id, rev: r.rev, data: mixed(r.data) })));
  };
}
