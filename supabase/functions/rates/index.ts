// Today's free-market rates in toman. The browser cannot ask the source itself (it does not
// allow other sites), so this does, and keeps the answer for ten minutes.
const SOURCE = 'https://call1.tgju.org/ajax.json';
const NAMES: Record<string, string> = { USD: 'price_dollar_rl', USDT: 'crypto-tether-irr', EUR: 'price_eur', AED: 'price_aed', TRY: 'price_try', CNY: 'price_cny', GOLD: 'geram18', COIN: 'sekee' };
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, content-type, authorization', 'Content-Type': 'application/json' };
let kept: { at: number; body: string } | null = null;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (kept && Date.now() - kept.at < 600000) return new Response(kept.body, { headers });
  try {
    const r = await fetch(SOURCE, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    const current = (await r.json()).current, rates: Record<string, number> = {};
    // The source writes rials. A missing or strange price is left out, never guessed.
    for (const [id, name] of Object.entries(NAMES)) { const x = Number(String(current?.[name]?.p ?? '').replaceAll(',', '')) / 10; if (Number.isFinite(x) && x > 0) rates[id] = x; }
    if (!rates.USD) throw new Error('no dollar');
    kept = { at: Date.now(), body: JSON.stringify({ at: new Date().toISOString(), rates }) };
    return new Response(kept.body, { headers });
  } catch (_) {
    return new Response(JSON.stringify({ error_code: 'no_rates' }), { status: 502, headers });
  }
});
