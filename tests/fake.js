/* A pretend server for the tests: the same answers as the real one, held in the test page. */
if (parent !== window && location.hostname === 'localhost') {
  const F = parent.FAKE = parent.FAKE || { users: {}, rows: {}, tokens: {}, down: false, calls: 0, sent: [] };
  const real = window.fetch.bind(window);
  window.fetch = async (url, o) => {
    if (!String(url).startsWith('https://')) return real(url, o);
    F.calls++;
    await new Promise(r => setTimeout(r, F.slow || 5));
    if (F.down) throw new TypeError('Failed to fetch');
    const u = new URL(url), body = o.body ? JSON.parse(o.body) : null, bearer = (o.headers.Authorization || '').slice(7);
    const answer = (status, x) => new Response(x === undefined ? null : JSON.stringify(x), { status });
    const session = email => { const t = 't' + Math.random(), r = 'r' + Math.random(); F.tokens[t] = email; F.tokens[r] = email; return answer(200, { access_token: t, refresh_token: r, expires_in: 3600, user: { id: 'u-' + email, email } }); };
    if (u.pathname === '/auth/v1/signup') { if (F.users[body.email]) return answer(422, { error_code: 'user_already_exists' }); F.users[body.email] = body.password; return session(body.email); }
    if (u.pathname === '/auth/v1/token' && body.refresh_token) { const e = F.tokens[body.refresh_token]; if (!e) return answer(400, { error_code: 'refresh_token_not_found' }); delete F.tokens[body.refresh_token]; return session(e); }
    if (u.pathname === '/auth/v1/token') return F.users[body.email] === body.password ? session(body.email) : answer(400, { error_code: 'invalid_credentials' });
    if (u.pathname === '/auth/v1/logout') { delete F.tokens[bearer]; return answer(204); }
    const who = F.tokens[bearer];
    if (!who) return answer(401, { code: 'PGRST301' });
    if (u.pathname === '/auth/v1/user') { F.users[who] = body.password; return answer(200, {}); }
    const mine = F.rows[who] = F.rows[who] || {};
    if (o.method === 'POST') {
      for (const r of body) { F.sent.push(r.id); mine[r.id] = { id: r.id, data: r.data, rev: Math.max(0, ...Object.values(mine).map(x => x.rev)) + 1 }; }
      if (F.loseAnswer) { F.loseAnswer = false; throw new TypeError('Failed to fetch'); }
      return answer(201);
    }
    const from = +u.searchParams.get('rev').slice(3);
    // The database returns fields in an order of its own.
    const mixed = d => d && Object.fromEntries(Object.entries(d).sort((a, b) => (a[0] < b[0] ? 1 : -1)));
    return answer(200, Object.values(mine).filter(r => r.rev > from).sort((a, b) => a.rev - b.rev).slice(0, +u.searchParams.get('limit')).map(r => Object.assign({}, r, { data: mixed(r.data) })));
  };
}
