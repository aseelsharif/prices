// قیمت‌های انرژی را از eia.gov می‌گیرد و در پوشهٔ eia/ ذخیره می‌کند
import {mkdir, writeFile} from 'node:fs/promises';
const KEY = process.env.EIA_KEY;
if (!KEY) { console.error('EIA_KEY در Secrets تنظیم نشده است'); process.exit(1); }
const SERIES = {
  WTI:   'PET.RWTC.D',
  BRENT: 'PET.RBRTE.D',
  GAS:   'PET.EER_EPMRU_PF4_Y35NY_DPG.D',
  ULSD:  'PET.EER_EPD2DXL0_PF4_Y35NY_DPG.D',
  HO:    'PET.EER_EPD2F_PF4_Y35NY_DPG.D',
  KERO:  'PET.EER_EPJK_PF4_RGC_DPG.D',
  LPG:   'PET.EER_EPLLPA_PF4_Y44MB_DPG.D',
  NG:    'NG.RNGWHHD.D'
};
await mkdir('eia/hist', {recursive: true});
const items = {};
for (const [id, sid] of Object.entries(SERIES)) {
  try {
    const r = await fetch(`https://api.eia.gov/v2/seriesid/${sid}?api_key=${KEY}`, {
      headers: {'User-Agent': 'Mozilla/5.0 (compatible; SednaEnergy/1.0)', 'Accept': 'application/json'},
      signal: AbortSignal.timeout(30000)
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 150)}`);
    const h = ((await r.json()).response?.data || [])
      .filter(x => x.value !== null && x.value !== '')
      .map(x => [Date.parse(x.period), Number(x.value)])
      .filter(a => Number.isFinite(a[0]) && Number.isFinite(a[1]))
      .sort((a, b) => a[0] - b[0]).slice(-260);
    if (!h.length) throw new Error('داده‌ای نیامد');
    const [t, p] = h[h.length - 1];
    items[id] = {p, prev: h.length > 1 ? h[h.length - 2][1] : null, t, ttl: 10 * 864e5,
      src: 'eia.gov', url: 'https://www.eia.gov/opendata/', delay: 'قیمت روزانه با چند روز تأخیر'};
    await writeFile(`eia/hist/${id}.json`, JSON.stringify({hist: h}));
    console.log('OK', id, p);
  } catch (e) { console.error('FAIL', id, String(e.message).split(KEY).join('***')); }
}
if (!Object.keys(items).length) process.exit(1);
await writeFile('eia/energy.json', JSON.stringify({items}));
