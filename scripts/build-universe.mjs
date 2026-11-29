#!/usr/bin/env node
/**
 * Builds public/universe.json: every open-ended Direct Growth scheme from every AMC (AMFI NAVAll.txt),
 * with returns, risk metrics and technicals computed from MFapi.in NAV history by src/engine.ts –
 * the same code the app runs on the phone.
 *
 * Best effort by design: if AMFI or MFapi.in can't be reached it writes what it has (or nothing) and
 * exits 0, so the APK still builds with its built-in funds.
 *
 * Environment (all optional): AMFI_URL, MFAPI_BASE, UNIVERSE_CONCURRENCY (default 10), UNIVERSE_MINUTES (default 9).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'public', 'universe.json');
const AMFI_URLS = process.env.AMFI_URL ? [process.env.AMFI_URL] : ['https://portal.amfiindia.com/spages/NAVAll.txt', 'https://www.amfiindia.com/spages/NAVAll.txt'];
const MFAPI = (process.env.MFAPI_BASE || 'https://api.mfapi.in').replace(/\/$/, '');
const CONCURRENCY = Number(process.env.UNIVERSE_CONCURRENCY || 6);
const DEADLINE = Date.now() + Number(process.env.UNIVERSE_MINUTES || 9) * 60_000;
const BENCHMARK = '120716'; // UTI Nifty 50 Index Fund – Direct Growth
const HISTORY_DAYS = 5 * 365 + 30;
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

let bench = null;
try {
  const b = await history(BENCHMARK);
  if (b.length > 100) bench = E.toDaily(b);
} catch (e) {
  log(`benchmark history failed: ${e.message} – alpha and beta will be blank`);
}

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
          const { m, t } = E.computeLive(pts, bench, isDebt, isDebt && E.isLiquidLike(`${s.cls.sub} ${s.name}`));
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

/* 4. Write the compact universe file */
const amcs = [...new Set(schemes.map(s => s.amc))].sort((a, b) => a.localeCompare(b));
const subs = [...new Set(schemes.map(s => s.cls.sub))].sort((a, b) => a.localeCompare(b));
const dates = schemes.map(s => s.date).filter(Boolean).sort();
const asOf = dates.length ? dates[Math.floor(dates.length * 0.9)] : E.isoOf(today);
const rows = schemes
  .map(s => {
    const r = results.get(s.code);
    return [s.code, s.name, amcs.indexOf(s.amc), subs.indexOf(s.cls.sub), E.BUCKET_CODE[s.cls.bucket], s.cls.eligible ? 1 : 0,
      r ? r.nav : s.nav, r ? r.date : s.date, r ? r.m : 0, r ? r.t : 0];
  })
  .sort((a, b) => a[2] - b[2] || String(a[1]).localeCompare(String(b[1])));
const universe = { v: 1, asOf, builtAt: new Date().toISOString(), source: 'AMFI NAVAll.txt + MFapi.in NAV history', amcs, subs, rows };
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(universe));
const byBucket = {};
for (const r of rows) byBucket[r[4]] = (byBucket[r[4]] || 0) + 1;
log(`wrote public/universe.json: ${rows.length} schemes, ${amcs.length} AMCs, ${results.size} with metrics, ${(JSON.stringify(universe).length / 1024).toFixed(0)} KB, NAVs as of ${asOf}`);
log(`by bucket: ${JSON.stringify(byBucket)}`);
