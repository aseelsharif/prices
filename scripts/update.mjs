// دریافت قیمت‌ها و ذخیره در data/prices.json و data/hist/<ID>.json (اجرا توسط GitHub Actions)
// منابع: Gold-API.com، U.S. EIA (با جایگزین Stooq)، Metals.Dev، Frankfurter
import fs from 'node:fs';
const MIN = 6e4, H = 36e5, D = 864e5, DIR = 'data';
fs.mkdirSync(DIR + '/hist', { recursive: true });
const rd = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const wr = (f, o) => fs.writeFileSync(f, JSON.stringify(o));
const S = rd(DIR + '/state.json', { last: {}, err: {} });
const P = rd(DIR + '/prices.json', { items: {}, fx: {} });
const EIA = { BRENT: 'RBRTE', WTI: 'RWTC', GAS: 'EER_EPMRU_PF4_Y35NY_DPG', ULSD: 'EER_EPD2DXL0_PF4_Y35NY_DPG', HO: 'EER_EPD2F_PF4_Y35NY_DPG', KERO: 'EER_EPJK_PF4_RGC_DPG', LPG: 'EER_EPLLPA_PF4_Y44MB_DPG', NG: 'RNGWHHD' };
const MD = { CU: 'copper', AL: 'aluminum', NI: 'nickel', ZN: 'zinc', PB: 'lead' };
const ST = { BRENT: 'cb.f', WTI: 'cl.f', NG: 'ng.f', GAS: 'rb.f', ULSD: 'ho.f' };
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept': 'application/json,text/csv,*/*' };
const fetchOk = async u => {
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) {
    const t = (await r.text().catch(() => '')).replace(/api_key=[^&"\s]+/g, 'api_key=***').replace(/\s+/g, ' ').slice(0, 120);
    throw new Error('HTTP ' + r.status + ' ' + t);
  }
  return r;
};
const get = async u => (await fetchOk(u)).json();

function put(id, p, t, o) {
  let h = o.hist || rd(`${DIR}/hist/${id}.json`, []);
  if (!o.hist) { const l = h[h.length - 1]; if (!l || t - l[0] >= o.gap) h.push([t, p]); }
  h = h.filter(a => a[0] > t - 400 * D);
  const prev = o.hist ? h[h.length - 2] : [...h].reverse().find(a => a[0] <= t - 23 * H);
  wr(`${DIR}/hist/${id}.json`, h);
  P.items[id] = { p, t, prev: prev ? prev[1] : null, src: o.src, url: o.url, ttl: o.ttl, delay: o.delay };
}

async function eiaRun(key) {
  const q = (path, ids) => {
    const u = new URL('https://api.eia.gov/v2/' + path);
    u.searchParams.set('api_key', key); u.searchParams.set('frequency', 'daily'); u.searchParams.set('data[0]', 'value');
    ids.forEach(i => u.searchParams.append('facets[series][]', i));
    u.searchParams.set('sort[0][column]', 'period'); u.searchParams.set('sort[0][direction]', 'desc'); u.searchParams.set('length', '4000');
    return get(u.toString());
  };
  const [a, b] = await Promise.all([q('petroleum/pri/spt/data/', Object.values(EIA).filter(x => x !== 'RNGWHHD')), q('natural-gas/pri/fut/data/', ['RNGWHHD'])]);
  const by = {};
  [...a.response.data, ...b.response.data].forEach(r => { const v = parseFloat(r.value); if (isFinite(v)) (by[r.series] || (by[r.series] = [])).push([Date.parse(r.period + 'T12:00:00Z'), v]); });
  for (const id in EIA) {
    const h = (by[EIA[id]] || []).sort((x, y) => x[0] - y[0]);
    if (h.length) put(id, h[h.length - 1][1], h[h.length - 1][0], { hist: h, src: 'U.S. EIA', url: 'https://www.eia.gov/opendata/', ttl: 5 * D, delay: 'قیمت روزانهٔ عمده‌فروشی؛ حدود ۱ تا ۲ روز تأخیر' });
  }
}

async function stooqRun() {
  let n = 0, last = '';
  for (const id in ST) {
    try {
      const txt = await (await fetchOk('https://stooq.com/q/d/l/?s=' + ST[id] + '&i=d')).text();
      const rows = txt.trim().split('\n').slice(1).map(l => l.split(',')).map(c => [Date.parse(c[0] + 'T20:00:00Z'), parseFloat(c[4])]).filter(a => isFinite(a[0]) && isFinite(a[1]));
      if (rows.length < 2) throw new Error('no rows ' + ST[id]);
      const h = rows.slice(-380);
      put(id, h[h.length - 1][1], h[h.length - 1][0], { hist: h, src: 'Stooq (قرارداد آتی)', url: 'https://stooq.com', ttl: 5 * D, delay: 'قیمت قرارداد آتی نزدیک‌ترین سررسید؛ نه قیمت نقدی. روزانه' });
      n++;
    } catch (e) { last = String(e.message || e); }
  }
  if (!n) throw new Error(last || 'stooq empty');
}

const SRC = {
  gold: { every: 15 * MIN, async run() {
    for (const s of ['XAU', 'XAG', 'XPT', 'XPD']) {
      const j = await get('https://api.gold-api.com/price/' + s);
      if (j.price > 0) put(s, j.price, Date.parse(j.updatedAt) || Date.now(), { src: 'Gold-API.com', url: 'https://gold-api.com', ttl: 3 * H, delay: 'قیمت بازار نقدی (spot)؛ هر ۱۵ دقیقه', gap: H });
    }
  } },
  eia: { every: H, async run() {
    const key = (process.env.EIA_KEY || '').trim();
    try {
      if (!key) throw new Error('EIA_KEY missing');
      await eiaRun(key); delete S.note;
    } catch (e) {
      try { await stooqRun(); S.note = 'eia failed, using stooq: ' + String(e.message || e).slice(0, 100); }
      catch (e2) { throw new Error(String(e.message || e).slice(0, 100) + ' | stooq: ' + String(e2.message || e2) + ' | keylen=' + key.length); }
    }
  } },
  md: { every: 8 * H, async run() {
    const key = (process.env.METALS_DEV_KEY || '').trim(); if (!key) throw new Error('METALS_DEV_KEY missing');
    const j = await get('https://api.metals.dev/v1/latest?currency=USD&unit=mt&api_key=' + key);
    if (j.unit && j.unit !== 'mt') throw new Error('unexpected unit');
    const t = Date.parse(j.timestamps && j.timestamps.metal) || Date.now();
    for (const id in MD) { const v = j.metals && j.metals[MD[id]]; if (v > 0) put(id, v, t, { src: 'Metals.Dev (LME)', url: 'https://metals.dev', ttl: 16 * H, delay: 'هر ۸ ساعت (سقف پلن رایگان)', gap: 6 * H }); }
  } },
  fx: { every: 6 * H, async run() {
    const j = await get('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,GBP');
    P.fx = { ...j.rates, t: Date.parse(j.date) || Date.now() };
  } }
};

const n = Date.now();
for (const [k, s] of Object.entries(SRC)) {
  if (n - (S.last[k] || 0) < s.every * 0.9) continue; // رعایت محدودیت هر منبع
  S.last[k] = n;
  try { await s.run(); delete S.err[k]; console.log('ok', k); } catch (e) { S.err[k] = String(e.message || e); console.log('FAIL', k, S.err[k]); }
}
P.updated = n; P.errors = Object.keys(S.err);
wr(DIR + '/prices.json', P); wr(DIR + '/state.json', S);
