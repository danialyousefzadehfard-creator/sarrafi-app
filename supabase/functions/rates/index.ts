/* Today's market, asked of several public sources at once and compared:
   - toman prices of the free market in Iran: tgju, and for tether also Nobitex and Bitpin;
   - world rates, how much of each currency one dollar is: Yahoo Finance (live), and the daily ones
     of the European and Turkish central banks and ExchangeRate-API to check it by;
   - tether in lira: Binance, BtcTurk and Paribu.
   The browser cannot ask most of them itself. The answer is kept for two minutes. A source that
   does not answer or is far from the others is left out, and never replaced by a guess. */
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, content-type, authorization', 'Content-Type': 'application/json' };
const TGJU: Record<string, string> = { USD: 'price_dollar_rl', USDT: 'crypto-tether-irr', EUR: 'price_eur', GBP: 'price_gbp', AED: 'price_aed', TRY: 'price_try', CNY: 'price_cny', GOLD: 'geram18', COIN: 'sekee' };
type Quote = { name: string; rate: number; at: string; live: boolean };
type Kept = { asked: number; body: { at: string; rates: Record<string, number>; cross: Record<string, number>; sources: Record<string, Quote[]> } };
let kept: Kept | null = null, asking: Promise<Kept> | null = null;

const ask = async (url: string, text = false) => {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(String(r.status));
  return text ? r.text() : r.json();
};
const number = (x: unknown) => { const v = Number(String(x ?? '').replaceAll(',', '')); return Number.isFinite(v) && v > 0 ? v : 0; };
const middle = (l: number[]) => { const s = l.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// Those within a share of the middle one. Of two that disagree neither can be called wrong.
const agreeing = (l: Quote[], share: number) => { if (l.length < 3) return l; const m = middle(l.map(q => q.rate)); return l.filter(q => Math.abs(q.rate / m - 1) <= share); };

async function collect(): Promise<Kept> {
  const now = new Date().toISOString(), iso = (ms: unknown) => { const v = Number(ms); return v > 1e12 ? new Date(v).toISOString() : v > 1e9 ? new Date(v * 1000).toISOString() : now; };
  const sources: Record<string, Quote[]> = {}, add = (key: string, name: string, rate: number, at: string, live = true) => { if (rate) (sources[key] = sources[key] ?? []).push({ name, rate, at, live }); };
  const yahoo = async (id: string, symbol: string, flip: boolean) => { const m = (await ask(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}=X?interval=5m&range=1d`)).chart.result[0].meta, v = number(m.regularMarketPrice); add('USD' + id, 'Yahoo Finance', flip && v ? 1 / v : v, iso(m.regularMarketTime)); };
  const done = await Promise.allSettled([
    // tgju writes rials, and its clock is Tehran's.
    ask('https://call1.tgju.org/ajax.json').then(x => { for (const [id, key] of Object.entries(TGJU)) { const q = x.current?.[key]; add(id, 'tgju', number(q?.p) / 10, q?.ts ? new Date(String(q.ts).replace(' ', 'T') + '+03:30').toISOString() : now); } }),
    ask('https://apiv2.nobitex.ir/v3/orderbook/USDTIRT').then(x => add('USDT', 'Nobitex', number(x.lastTradePrice) / 10, iso(x.lastUpdate))),
    ask('https://api.bitpin.ir/v1/mkt/markets/').then(x => { const m = x.results?.find((r: { code: string }) => r.code === 'USDT_IRT'); add('USDT', 'Bitpin', number(m?.price), iso(m?.price_info?.created_at)); }),
    yahoo('TRY', 'USDTRY', false), yahoo('EUR', 'EURUSD', true), yahoo('GBP', 'GBPUSD', true), yahoo('CNY', 'USDCNY', false), yahoo('AED', 'USDAED', false),
    ask('https://open.er-api.com/v6/latest/USD').then(x => { for (const id of ['TRY', 'EUR', 'GBP', 'CNY', 'AED']) add('USD' + id, 'ExchangeRate-API', number(x.rates?.[id]), iso(x.time_last_update_unix), false); }),
    ask('https://api.frankfurter.dev/v1/latest?base=USD&symbols=TRY,EUR,GBP,CNY').then(x => { for (const id of ['TRY', 'EUR', 'GBP', 'CNY']) add('USD' + id, 'ECB', number(x.rates?.[id]), `${x.date}T15:00:00.000Z`, false); }),
    ask('https://www.tcmb.gov.tr/kurlar/today.xml', true).then(x => { const usd = /CurrencyCode="USD">[\s\S]*?<ForexSelling>([\d.]+)</.exec(x), day = /Tarih="(\d+)\.(\d+)\.(\d+)"/.exec(x); add('USDTRY', 'TCMB', number(usd?.[1]), day ? `${day[3]}-${day[2]}-${day[1]}T12:30:00.000Z` : now, false); }),
    ask('https://data-api.binance.vision/api/v3/ticker/bookTicker?symbol=USDTTRY').then(x => add('USDTTRY', 'Binance', (number(x.bidPrice) + number(x.askPrice)) / 2, now)),
    ask('https://api.btcturk.com/api/v2/ticker?pairSymbol=USDTTRY').then(x => add('USDTTRY', 'BtcTurk', number(x.data?.[0]?.last), iso(x.data?.[0]?.timestamp))),
    ask('https://www.paribu.com/ticker').then(x => add('USDTTRY', 'Paribu', number(x.USDT_TL?.last), now)),
  ]);
  const failed = done.filter(d => d.status === 'rejected').length;
  // The live one, as long as the others bear it out; else the middle of those that agree.
  const best = (key: string, share: number) => { const all = sources[key] = agreeing(sources[key] ?? [], share), live = all.filter(q => q.live).map(q => q.rate), l = live.length ? live : all.map(q => q.rate); return l.length ? middle(l) : 0; };
  const cross: Record<string, number> = {}, round = (x: number, n = 1e4) => Math.round(x * n) / n;
  for (const id of ['TRY', 'EUR', 'GBP', 'CNY', 'AED']) { const v = best('USD' + id, 0.03); if (v) cross[id] = round(v, id === 'EUR' || id === 'GBP' ? 1e6 : 1e4); }
  const tether = best('USDTTRY', 0.02);
  if (tether && cross.TRY) { cross.USDT = round(cross.TRY / tether, 1e6); }
  const rates: Record<string, number> = {};
  for (const id of Object.keys(TGJU)) { const v = best(id, 0.03); if (v) rates[id] = Math.round(v); }
  // A digit lost at the only source of a toman price shows against the world's rate.
  if (rates.USD) for (const id of ['USDT', 'EUR', 'GBP', 'CNY', 'AED', 'TRY']) if (rates[id] && cross[id]) { const share = rates[id] * cross[id] / rates.USD; if (share > 1.15 || share < 0.87) delete rates[id]; }
  if (!rates.USD && !cross.TRY) throw new Error(`nothing, ${failed} failed`);
  return { asked: Date.now(), body: { at: now, rates, cross, sources } };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  try {
    if (!kept || Date.now() - kept.asked > 120000) { asking = asking ?? collect().finally(() => { asking = null; }); kept = await asking; }
    return new Response(JSON.stringify(kept.body), { headers });
  } catch (_) {
    // What was last known is still worth having for a while; its time goes with it.
    if (kept && Date.now() - kept.asked < 6 * 3600000) return new Response(JSON.stringify(kept.body), { headers });
    return new Response(JSON.stringify({ error_code: 'no_rates' }), { status: 502, headers });
  }
});
