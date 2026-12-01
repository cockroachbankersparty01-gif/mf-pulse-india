#!/usr/bin/env node
/**
 * Builds public/universe.json: every open-ended Direct Growth scheme from every AMC (AMFI NAVAll.txt),
 * with returns, risk metrics and technicals computed from MFapi.in NAV history by src/engine.ts –
 * the same code the app runs on the phone.
 *
 * Best effort by design: if AMFI or MFapi.in can't be reached it writes what it has (or nothing) and
 * exits 0, so the APK still builds with its built-in funds.
 *
 * Fund facts (expense ratio, AUM, launch date, managers) come from mf.captnemo.in (Kuvera data by ISIN), also best effort.
 *
 * Environment (all optional): AMFI_URL, MFAPI_BASE, FACTS_BASE, UNIVERSE_CONCURRENCY (default 6), UNIVERSE_MINUTES (default 12).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'public', 'universe.json');
const AMFI_URLS = process.env.AMFI_URL ? [process.env.AMFI_URL] : ['https://portal.amfiindia.com/spages/NAVAll.txt', 'https://www.amfiindia.com/spages/NAVAll.txt'];
const MFAPI = (process.env.MFAPI_BASE || 'https://api.mfapi.in').replace(/\/$/, '');
const CONCURRENCY = Number(process.env.UNIVERSE_CONCURRENCY || 6);
const DEADLINE = Date.now() + Number(process.env.UNIVERSE_MINUTES || 12) * 60_000;
const BENCHMARK = '120716'; // UTI Nifty 50 Index Fund – Direct Growth
const HISTORY_DAYS = 7 * 365 + 30; // 7 years: rolling 3-year windows over 4 years, 5-year drawdowns
const FACTS_API = (process.env.FACTS_BASE || 'https://mf.captnemo.in/kuvera').replace(/\/$/, '');
const notice = msg => console.log(`::notice::${msg}`);
const log = msg => console.log(`[universe] ${msg}`);
const warn = msg => console.log(`::warning::${msg}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchWithTimeout(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'MF-Pulse-India-build (personal use)', Accept: '*/*' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}
async function withRetry(fn, attempts = 4) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch (e) { last = e; if (i < attempts - 1) await sleep(1000 * 2 ** i + Math.random() * 400); }
  }
  throw last;
}

/* 1. Compile the shared engine (TypeScript) so this script uses exactly the app's maths */
let E;
try {
  const { build } = await import('esbuild');
  const tmp = join(root, 'node_modules', '.cache', 'mfpulse');
  mkdirSync(tmp, { recursive: true });
  await build({ entryPoints: [join(root, 'src', 'engine.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node18', outfile: join(tmp, 'engine.mjs'), logLevel: 'warning' });
  E = await import(pathToFileURL(join(tmp, 'engine.mjs')).href);
} catch (e) {
  warn(`Fund universe skipped: could not compile src/engine.ts (${e.message}).`);
  process.exit(0);
}

/* 2. Every scheme from every AMC */
let text = '';
for (const url of AMFI_URLS) {
  try {
    text = await withRetry(async () => (await fetchWithTimeout(url, 60_000)).text());
    if (text.includes(';')) { log(`AMFI list: ${(text.length / 1e6).toFixed(2)} MB from ${url}`); break; }
  } catch (e) {
    log(`AMFI list failed at ${url}: ${e.message}`);
  }
}
if (!text.includes(';')) {
  warn('Fund universe skipped: AMFI NAVAll.txt could not be downloaded. The app will use its built-in funds.');
  process.exit(0);
}

const seen = new Set(), seenName = new Set();
const schemes = [];
for (const e of E.parseAmfiNavAll(text)) {
  if (!/^open ended/i.test(e.category) || e.plan !== 'Direct' || !e.growth || seen.has(e.code)) continue;
  const amc = E.normalizeAmc(e.amc);
  const name = e.name.replace(/\s*[-–(]\s*(direct|regular)\b.*$/i, '').replace(/\s*-\s*growth.*$/i, '').trim();
  const key = `${amc}|${name.toLowerCase()}`;
  if (seenName.has(key)) continue;
  seen.add(e.code); seenName.add(key);
  schemes.push({ ...e, amc, name, cls: E.classifyScheme(e.category, name) });
}
log(`${schemes.length} open-ended Direct Growth schemes from ${new Set(schemes.map(s => s.amc)).size} AMCs`);

/* 3. NAV history and metrics for each scheme */
const today = Math.floor(Date.now() / 864e5);
async function history(code) {
  const url = `${MFAPI}/mf/${code}?startDate=${E.isoOf(today - HISTORY_DAYS)}&endDate=${E.isoOf(today)}`;
  const json = await withRetry(async () => (await fetchWithTimeout(url, 30_000)).json());
  const pts = [];
  for (const row of Array.isArray(json?.data) ? json.data : []) {
    const [dd, mm, yyyy] = String(row.date).split('-');
    const v = parseFloat(row.nav);
    if (yyyy && Number.isFinite(v) && v > 0) pts.push([E.dayNum(`${yyyy}-${mm}-${dd}`), v]);
  }
  return pts.sort((a, b) => a[0] - b[0]);
}

/* Category benchmarks: index funds stand in for the indices (UTI Nifty 50 for Nifty 50; the longest-running
   Direct Growth index fund for Nifty 100, Midcap 150, Smallcap 250 and Nifty 500). */
const BENCH_PATTERNS = {
  N100: /nifty\s*100\s*index/i, M150: /mid\s*cap\s*150\s*index|midcap\s*150\s*index/i,
  S250: /small\s*cap\s*250\s*index|smallcap\s*250\s*index/i, N500: /nifty\s*500\s*index/i
};
const BENCH_EXCLUDE = /low vol|quality|equal|alpha|esg|enhanced|momentum|value|multicap|50:25:25|shariah|etf|fof/i;
const benches = {};
try {
  const b = await history(BENCHMARK);
  if (b.length > 100) benches.N50 = E.toDaily(b);
} catch (e) {
  log(`Nifty 50 benchmark history failed: ${e.message}`);
}
for (const [key, re] of Object.entries(BENCH_PATTERNS)) {
  const cands = schemes.filter(s => re.test(s.name) && !BENCH_EXCLUDE.test(s.name)).slice(0, 4);
  let best = null, bestName = '';
  for (const c of cands) {
    try { const h = await history(c.code); if (h.length > 100 && (!best || h[0][0] < best[0][0])) { best = h; bestName = c.name; } } catch { /* next */ }
  }
  if (best) { benches[key] = E.toDaily(best); log(`benchmark ${key}: ${bestName} from ${E.isoOf(best[0][0])}`); }
  else log(`benchmark ${key}: no index fund found, falling back to Nifty 50`);
}
const benchSeries = key => (key ? benches[key] || benches.N50 || null : null);
const results = new Map();
const errors = new Map();
let short = 0, timedOut = 0;
async function runPass(list, lanesCount, label) {
  let next = 0, done = 0;
  const failedNow = [];
  const lanes = Array.from({ length: Math.min(lanesCount, list.length) }, async () => {
    while (next < list.length) {
      const s = list[next++];
      if (Date.now() > DEADLINE) { timedOut++; continue; }
      try {
        const pts = await history(s.code);
        if (pts.length >= 30) {
          const isDebt = s.cls.bucket === 'Debt';
          const { m, t } = E.computeLive(pts, isDebt ? null : benchSeries(E.benchFor(s.cls.bucket, s.name, s.cls.sub)), isDebt, isDebt && E.isLiquidLike(`${s.cls.sub} ${s.name}`));
          const last = pts[pts.length - 1];
          results.set(s.code, { m: E.packMetrics(m), t: E.packTech(t), nav: last[1], date: E.isoOf(last[0]) });
        } else short++;
      } catch (e) {
        failedNow.push(s);
        const key = String(e?.name === 'AbortError' ? 'timeout' : e?.message || e).slice(0, 40);
        errors.set(key, (errors.get(key) || 0) + 1);
      }
      if (++done % 300 === 0) log(`${label}: ${done}/${list.length}`);
    }
  });
  await Promise.all(lanes);
  return failedNow;
}
let failed = await runPass(schemes, CONCURRENCY, 'metrics');
if (failed.length && Date.now() < DEADLINE) {
  log(`retrying ${failed.length} schemes more slowly (${[...errors.entries()].map(([k, v]) => `${k}: ${v}`).join(', ')})`);
  errors.clear();
  await sleep(5000);
  failed = await runPass(failed, 2, 'retry');
}
log(`metrics for ${results.size} schemes (${failed.length} failed, ${short} with under 30 NAVs, ${timedOut} skipped at the time limit)${errors.size ? ` – errors: ${[...errors.entries()].map(([k, v]) => `${k}: ${v}`).join(', ')}` : ''}`);

/* 3b. Fund facts by ISIN: expense ratio, AUM, launch date and fund managers (best effort, own time budget) */
const facts = new Map();
const FACTS_DEADLINE = Date.now() + Number(process.env.FACTS_MINUTES || 6) * 60_000;
const num = x => { const v = typeof x === 'string' ? parseFloat(x) : x; return Number.isFinite(v) ? v : null; };
let factsShown = 0, factsErr = 0;
{
  const list = schemes.filter(s => s.isin && results.has(s.code));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, list.length) }, async () => {
    while (next < list.length && Date.now() < FACTS_DEADLINE) {
      const s = list[next++];
      try {
        const json = await withRetry(async () => (await fetchWithTimeout(`${FACTS_API}/${s.isin}`, 20_000)).json(), 2);
        const d = Array.isArray(json) ? json[0] : json;
        if (!d || typeof d !== 'object') continue;
        if (factsShown < 2) { factsShown++; notice(`facts sample ${s.code} ${s.name}: ${JSON.stringify(d).slice(0, 900)}`); }
        const mgr = Array.isArray(d.fund_managers) ? d.fund_managers.map(x => (typeof x === 'string' ? x : x?.name)).filter(Boolean).join(', ') : typeof d.fund_manager === 'string' ? d.fund_manager : null;
        facts.set(s.code, { er: num(d.expense_ratio), aumRaw: num(d.aum), start: typeof d.start_date === 'string' ? d.start_date.slice(0, 10) : null, mgr: mgr ? mgr.slice(0, 120) : null });
      } catch { factsErr++; }
    }
  }));
  // AUM units: calibrate so the median of the largest funds lands in ₹ crore (Kuvera reports it in ₹ crore or ₹ lakh depending on the endpoint)
  const big = ['122639', '118989', '120716'].map(c => facts.get(c)?.aumRaw).filter(x => x != null);
  // Parag Parikh Flexi Cap and HDFC Mid Cap are ₹1 lakh Cr+ funds: pick the power of ten that puts the largest near 1e5 crore
  const scale = big.length ? Math.pow(10, Math.round(Math.log10(1.2e5 / Math.max(...big)))) : 1;
  for (const f of facts.values()) f.aum = f.aumRaw == null ? null : Math.round(f.aumRaw * scale * 10) / 10;
  notice(`fund facts for ${facts.size}/${list.length} schemes (${factsErr} failed); AUM scale ${scale}; sample AUM raw ${JSON.stringify(big)}; expense ratios found ${[...facts.values()].filter(f => f.er != null).length}`);
}

/* 4. Write the compact universe file */
const amcs = [...new Set(schemes.map(s => s.amc))].sort((a, b) => a.localeCompare(b));
const subs = [...new Set(schemes.map(s => s.cls.sub))].sort((a, b) => a.localeCompare(b));
const dates = schemes.map(s => s.date).filter(Boolean).sort();
const asOf = dates.length ? dates[Math.floor(dates.length * 0.9)] : E.isoOf(today);
const rows = schemes
  .map(s => {
    const r = results.get(s.code);
    return [s.code, s.name, amcs.indexOf(s.amc), subs.indexOf(s.cls.sub), E.BUCKET_CODE[s.cls.bucket], s.cls.eligible ? 1 : 0,
      r ? r.nav : s.nav, r ? r.date : s.date, r ? r.m : 0, r ? r.t : 0,
      facts.has(s.code) ? (f => [f.er, f.aum, f.start, f.mgr])(facts.get(s.code)) : 0];
  })
  .sort((a, b) => a[2] - b[2] || String(a[1]).localeCompare(String(b[1])));
const universe = { v: 1, asOf, benches: Object.keys(benches), builtAt: new Date().toISOString(), source: 'AMFI NAVAll.txt + MFapi.in NAV history', amcs, subs, rows };
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(universe));
const byBucket = {};
for (const r of rows) byBucket[r[4]] = (byBucket[r[4]] || 0) + 1;
log(`wrote public/universe.json: ${rows.length} schemes, ${amcs.length} AMCs, ${results.size} with metrics, ${(JSON.stringify(universe).length / 1024).toFixed(0)} KB, NAVs as of ${asOf}`);
log(`by bucket: ${JSON.stringify(byBucket)}`);
notice(`universe: ${rows.length} schemes, ${results.size} with metrics, ${facts.size} with facts, benchmarks ${Object.keys(benches).join('/')}, ${(JSON.stringify(universe).length / 1024).toFixed(0)} KB`);
