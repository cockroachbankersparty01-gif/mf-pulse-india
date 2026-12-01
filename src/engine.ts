/**
 * MF Nivesh Mitra – shared analysis engine.
 * Pure functions only (no React, no browser APIs), so the same code runs in the app and in
 * scripts/build-universe.mjs, which pre-computes metrics for every AMC's schemes during the CI build.
 */
import type { Category, Metrics, Technicals } from './sampleData';

export type NavPoint = [number, number];
export interface Series { t: number[]; v: number[] }

/** Risk-free rate used for Sharpe, Sortino and alpha (approx. 1-year T-bill). */
export const RF = 0.068;

export const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
export const sdev = (a: number[]) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / Math.max(1, a.length - 1)); };
export const dayNum = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 864e5);
export const isoOf = (d: number) => new Date(d * 864e5).toISOString().slice(0, 10);

/* ------------------------------------------------------------------ NAV maths */

/** Business-day series; gaps between published NAVs (weekly data, holidays) are log-linearly interpolated. */
export function toDaily(hist: NavPoint[]): Series {
  const t: number[] = [], v: number[] = [];
  if (hist.length < 2) return { t, v };
  let j = 0;
  for (let day = hist[0][0]; day <= hist[hist.length - 1][0]; day++) {
    const wd = new Date(day * 864e5).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    while (j < hist.length - 2 && hist[j + 1][0] <= day) j++;
    const a = hist[j], b = hist[Math.min(j + 1, hist.length - 1)];
    const val = day <= a[0] ? a[1] : day >= b[0] ? b[1] : Math.exp(Math.log(a[1]) + (Math.log(b[1]) - Math.log(a[1])) * (day - a[0]) / (b[0] - a[0]));
    t.push(day); v.push(val);
  }
  return { t, v };
}
export function idxAtOrBefore(s: Series, day: number): number {
  let lo = 0, hi = s.t.length - 1;
  if (hi < 0 || day < s.t[0]) return -1;
  if (day >= s.t[hi]) return hi;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s.t[m] <= day) lo = m; else hi = m - 1; }
  return lo;
}
export function sma(arr: number[], n: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  let s = 0;
  for (let i = 0; i < arr.length; i++) { s += arr[i]; if (i >= n) s -= arr[i - n]; if (i >= n - 1) out[i] = s / n; }
  return out;
}
export function rsiSeries(vals: number[], n = 14): Array<number | null> {
  const out: Array<number | null> = new Array(vals.length).fill(null);
  if (vals.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = vals[i] - vals[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n; out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
export function monthEndMap(s: Series): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.t.length; i++) m.set(isoOf(s.t[i]).slice(0, 7), s.v[i]);
  return m;
}
export function maxDD(vals: number[]): number { let pk = -Infinity, dd = 0; for (const x of vals) { pk = Math.max(pk, x); dd = Math.min(dd, x / pk - 1); } return dd; }

/** CAGR, rolling returns, Sharpe, Sortino, alpha/beta vs the benchmark, drawdowns, 50/200-DMA, RSI(14) and trend. */
export function computeLive(hist: NavPoint[], bench: Series | null, isDebt: boolean, isLiquid: boolean): { m: Metrics; t: Technicals } {
  const s = toDaily(hist);
  const m: Metrics = { cagr1: null, cagr3: null, cagr5: null, roll1: null, alpha: null, beta: null, sharpe: null, sortino: null, sd: null, mdd: null };
  const t: Technicals = { dma50: null, dma200: null, rsi: null, trend: 'Neutral', mdd1y: null };
  if (s.v.length < 30) return { m, t };
  const last = s.t.length - 1, end = s.t[last];
  for (const [k, y] of [['cagr1', 1], ['cagr3', 3], ['cagr5', 5]] as Array<[keyof Metrics, number]>) {
    const i0 = idxAtOrBefore(s, end - Math.round(y * 365.25));
    if (i0 >= 0 && end - s.t[i0] >= y * 365.25 - 10) m[k] = Math.pow(s.v[last] / s.v[i0], 1 / y) - 1;
  }
  const me = monthEndMap(s), keys = [...me.keys()];
  const rolls: number[] = [];
  for (let i = Math.max(12, keys.length - 36); i < keys.length; i++) rolls.push((me.get(keys[i]) as number) / (me.get(keys[i - 12]) as number) - 1);
  if (rolls.length >= 6) m.roll1 = mean(rolls);
  const wk = keys.slice(-37);
  if (wk.length >= 13) {
    const rF: number[] = [], rB: number[] = [];
    const bm = bench ? monthEndMap(bench) : null;
    for (let i = 1; i < wk.length; i++) {
      rF.push((me.get(wk[i]) as number) / (me.get(wk[i - 1]) as number) - 1);
      if (bm) { const a = bm.get(wk[i]), b = bm.get(wk[i - 1]); rB.push(isNum(a) && isNum(b) ? a / b - 1 : NaN); }
    }
    const rfm = Math.pow(1 + RF, 1 / 12) - 1, ex = rF.map(x => x - rfm);
    const vol = sdev(rF) * Math.sqrt(12), down = Math.sqrt(mean(ex.map(x => Math.min(0, x) ** 2))) * Math.sqrt(12);
    m.sd = vol;
    if (!isLiquid) { m.sharpe = vol > 0 ? (mean(ex) * 12) / vol : null; m.sortino = down > 0 ? (mean(ex) * 12) / down : null; }
    if (!isDebt && rB.length === rF.length && rB.every(isNum)) {
      const mF = mean(rF), mB = mean(rB);
      const cov = rF.reduce((acc, x, i) => acc + (x - mF) * (rB[i] - mB), 0) / (rF.length - 1);
      const vb = sdev(rB) ** 2;
      if (vb > 0) { m.beta = cov / vb; m.alpha = 12 * (mean(ex) - m.beta * mean(rB.map(x => x - rfm))); }
    }
  }
  /* long-window analysis: rolling returns, benchmark hit rates, capture ratios, tracking, 5-year drawdown and recovery */
  m.age = (hist[hist.length - 1][0] - hist[0][0]) / 365.25;
  const bmap = bench ? monthEndMap(bench) : null;
  const r3: number[] = [], beat3: number[] = [];
  for (let i = 36; i < keys.length; i++) {
    const f3 = Math.pow((me.get(keys[i]) as number) / (me.get(keys[i - 36]) as number), 1 / 3) - 1;
    r3.push(f3);
    if (bmap) { const x = bmap.get(keys[i - 36]), y = bmap.get(keys[i]); if (isNum(x) && isNum(y)) beat3.push(f3 > Math.pow(y / x, 1 / 3) - 1 ? 1 : 0); }
  }
  if (r3.length >= 6) { const srt = [...r3].sort((a, b) => a - b); m.roll3 = srt[Math.floor(srt.length / 2)]; m.roll3Min = srt[0]; }
  if (beat3.length >= 6) m.roll3Beat = mean(beat3);
  if (bmap) {
    const hits: number[] = [];
    for (let i = Math.max(12, keys.length - 60); i < keys.length; i++) {
      const x = bmap.get(keys[i - 12]), y = bmap.get(keys[i]);
      if (isNum(x) && isNum(y)) hits.push((me.get(keys[i]) as number) / (me.get(keys[i - 12]) as number) > y / x ? 1 : 0);
    }
    if (hits.length >= 6) m.rollHit = mean(hits);
    const fr: number[] = [], br: number[] = [];
    for (let i = Math.max(1, keys.length - 60); i < keys.length; i++) {
      const x = bmap.get(keys[i - 1]), y = bmap.get(keys[i]);
      if (isNum(x) && isNum(y)) { fr.push((me.get(keys[i]) as number) / (me.get(keys[i - 1]) as number) - 1); br.push(y / x - 1); }
    }
    if (fr.length >= 24) {
      const up = fr.filter((_, i) => br[i] > 0), upB = br.filter(x => x > 0), dn = fr.filter((_, i) => br[i] < 0), dnB = br.filter(x => x < 0);
      if (upB.length >= 6) m.upCap = mean(up) / mean(upB);
      if (dnB.length >= 6) m.downCap = mean(dn) / mean(dnB);
      const diff = fr.map((x, i) => x - br[i]), te = sdev(diff) * Math.sqrt(12);
      m.te = te;
      if (te > 0) m.ir = (mean(diff) * 12) / te;
    }
  }
  {
    const i5 = Math.max(0, idxAtOrBefore(s, end - 1826));
    let pk = -Infinity, pkI = i5, dd = 0, ddPk = i5, ddTr = i5;
    for (let i = i5; i <= last; i++) { if (s.v[i] > pk) { pk = s.v[i]; pkI = i; } const d = s.v[i] / pk - 1; if (d < dd) { dd = d; ddPk = pkI; ddTr = i; } }
    m.mdd5 = dd;
    if (dd < -0.005) { let rec = -1; for (let i = ddTr; i <= last; i++) if (s.v[i] >= s.v[ddPk]) { rec = i; break; } m.recov = rec < 0 ? 120 : (s.t[rec] - s.t[ddTr]) / 30.44; }
    else m.recov = 0;
  }
  const i3 = Math.max(0, idxAtOrBefore(s, end - 1096));
  m.mdd = maxDD(s.v.slice(i3));
  const i1 = Math.max(0, idxAtOrBefore(s, end - 365));
  t.mdd1y = maxDD(s.v.slice(i1));
  const d50 = sma(s.v, 50), d200 = sma(s.v, 200);
  t.dma50 = d50[last]; t.dma200 = d200[last];
  let k = hist.length - 1;
  while (k > 0 && hist[k][0] - hist[k - 1][0] <= 4) k--;
  const actual = hist.slice(k).map(p => p[1]);
  const r = rsiSeries(actual.length > 20 ? actual : s.v.slice(-120));
  t.rsi = isLiquid ? null : r[r.length - 1];
  const nav = s.v[last];
  if (isNum(t.dma200) && isNum(t.dma50) && nav > t.dma200 && t.dma50 > t.dma200 && (t.rsi ?? 50) >= 50) t.trend = 'Bullish';
  else if (isNum(t.dma200) && isNum(t.dma50) && nav < t.dma200 && t.dma50 < t.dma200) t.trend = 'Bearish';
  return { m, t };
}

export const isLiquidLike = (text: string) => /liquid|overnight|money market/i.test(text);

/* ------------------------------------------------------------------ scheme classification */

export interface SchemeClass { bucket: Category; eligible: boolean; sub: string }

const FACTOR = /momentum|quality|value|low vol|alpha|equal weight|dividend|esg|enhanced|200|consumption|bank|it\b|pharma|psu|infra|manufacturing|defen|auto/i;

/**
 * Maps an AMFI / MFapi category ("Open Ended Schemes(Equity Scheme - Large Cap Fund)", "Equity Scheme - Mid Cap Fund")
 * and the scheme name onto the app's buckets. `eligible` marks schemes that may fill a basket slot by default:
 * sector/thematic funds, ETFs, FoFs, ELSS (lock-in), arbitrage and credit-risk funds stay screener-only
 * unless a goal asks for them (Tax saving uses ELSS, Short-term parking uses arbitrage).
 */
export function classifyScheme(categoryText: string, name: string): SchemeClass {
  const inner = categoryText.replace(/^[^(]*schemes?\s*\(/i, '').replace(/\)\s*$/, '').trim();
  const parts = inner.split(/\s+-\s+/);
  const kind = (parts.length > 1 ? parts[0] : '').toLowerCase();
  let sub = (parts.length > 1 ? parts.slice(1).join(' - ') : inner).trim() || 'Other';
  // newer AMFI headers read "Index Funds - Equity Funds" / "Index Funds - Debt Funds"
  if (/index/.test(kind) && /^(equity|debt|other)\s+funds?$/i.test(sub)) sub = `Index Funds (${sub.replace(/\s+funds?$/i, '')})`;
  const s = sub.toLowerCase(), n = name.toLowerCase(), all = `${kind} ${s}`;
  if (/equity/.test(kind) || (!kind && /cap fund|elss|focused|thematic|sectoral|value fund|contra|dividend yield/.test(s))) {
    if (/elss|tax/.test(s)) return { bucket: 'Flexi Cap', eligible: false, sub };
    if (/sectoral|thematic/.test(s)) return { bucket: 'Other', eligible: false, sub };
    if (/large\s*(&|and)\s*mid/.test(s)) return { bucket: 'Flexi Cap', eligible: true, sub };
    if (/large cap/.test(s)) return { bucket: 'Large Cap', eligible: true, sub };
    if (/mid cap/.test(s)) return { bucket: 'Mid Cap', eligible: true, sub };
    if (/small cap/.test(s)) return { bucket: 'Small Cap', eligible: true, sub };
    if (/flexi|multi cap|focused|value|contra|dividend yield/.test(s)) return { bucket: 'Flexi Cap', eligible: true, sub };
    return { bucket: 'Other', eligible: false, sub };
  }
  if (/hybrid/.test(all)) return { bucket: 'Hybrid', eligible: /balanced advantage|dynamic asset|aggressive|multi asset/.test(s), sub };
  if (/debt/.test(kind) || /liquid|overnight|money market|duration|gilt|corporate bond|credit risk|banking and psu|floater|dynamic bond/.test(s)) {
    return { bucket: 'Debt', eligible: /liquid|money market|corporate bond|banking and psu|gilt|short duration|short term|dynamic bond|dynamic term/.test(s) && !/10.year constant|ultra/.test(s), sub };
  }
  if (/index|etf|fund of funds|fof/.test(all)) {
    if (/etf|fof|fund of funds/.test(s) || /\betf\b/.test(n)) return { bucket: 'Other', eligible: false, sub };
    const broad = !FACTOR.test(n);
    if (broad && /next\s*50/.test(n)) return { bucket: 'Large Cap', eligible: false, sub };
    if (broad && /\b(nifty\s*50|sensex|nifty\s*100|bse\s*100)\b/.test(n)) return { bucket: 'Large Cap', eligible: true, sub };
    if (broad && /midcap\s*(100|150)|mid\s*cap\s*(100|150)/.test(n)) return { bucket: 'Mid Cap', eligible: true, sub };
    if (broad && /smallcap\s*(100|250)|small\s*cap\s*(100|250)/.test(n)) return { bucket: 'Small Cap', eligible: true, sub };
    if (broad && /nifty\s*500|total market|large\s*mid\s*cap\s*250|largemidcap\s*250|multicap/.test(n)) return { bucket: 'Flexi Cap', eligible: true, sub };
    return { bucket: 'Other', eligible: false, sub };
  }
  return { bucket: 'Other', eligible: false, sub };
}

const AMC_ALIASES: Record<string, string> = { 'Kotak Mahindra': 'Kotak', quant: 'Quant', 'Mirae Asset Investment Managers': 'Mirae Asset' };
/** "Kotak Mahindra Mutual Fund" → "Kotak", "quant Mutual Fund" → "Quant", "360 ONE Mutual Fund (Formerly …)" → "360 ONE". */
export function normalizeAmc(raw: string): string {
  let s = raw.replace(/\(.*?\)/g, '').replace(/\s+(mutual fund|asset management.*|amc)\s*$/i, '').replace(/\s+/g, ' ').trim();
  if (AMC_ALIASES[s]) s = AMC_ALIASES[s];
  if (s && s === s.toLowerCase()) s = s.charAt(0).toUpperCase() + s.slice(1);
  return s || raw.trim();
}

const SHORT_PREFIX: Array<[RegExp, string]> = [
  [/^aditya birla sun life\b/i, 'ABSL'], [/^icici prudential\b/i, 'ICICI Pru'], [/^franklin india\b/i, 'Franklin'], [/^nippon india\b/i, 'Nippon'],
  [/^mirae asset\b/i, 'Mirae'], [/^motilal oswal\b/i, 'Motilal'], [/^kotak mahindra\b/i, 'Kotak'], [/^baroda bnp paribas\b/i, 'Baroda BNP'],
  [/^mahindra manulife\b/i, 'Mahindra Manulife'], [/^parag parikh\b/i, 'PPFAS'], [/^bank of india\b/i, 'BOI']
];
/** Short display name: drops plan/option suffixes and " Fund", abbreviates long AMC prefixes. */
export function shortName(name: string): string {
  let s = name.replace(/\s*\((formerly|erstwhile|earlier)[^)]*\)?/gi, '').replace(/\s*[-–(]\s*(direct|regular)\b.*$/i, '').replace(/\s*-\s*growth.*$/i, '').replace(/\s+(fund|scheme)\s*$/i, '').replace(/\s+/g, ' ').trim();
  for (const [re, abbr] of SHORT_PREFIX) if (re.test(s)) { s = s.replace(re, abbr); break; }
  return s || name;
}

/** Rebuilds the AMFI-style category text for a universe row, so the current rules can re-classify it. */
export function kindFor(bucket: Category, sub: string): string {
  if (/index|etf|fof|fund of funds/i.test(sub)) return 'Other Scheme';
  if (bucket === 'Hybrid') return 'Hybrid Scheme';
  if (bucket === 'Debt') return 'Debt Scheme';
  if (bucket === 'Other') return 'Other Scheme';
  return 'Equity Scheme';
}

/** Typical modified duration (years) by debt sub-category, used for the rate-sensitivity part of policy scoring. */
export function debtDuration(sub: string): number | null {
  const s = sub.toLowerCase();
  if (/overnight|liquid|money market/.test(s)) return 0.2;
  if (/ultra short/.test(s)) return 0.5;
  if (/low duration|floater/.test(s)) return 0.9;
  if (/short duration|arbitrage/.test(s)) return 2.2;
  if (/corporate bond|banking and psu|credit risk/.test(s)) return 3;
  if (/medium to long/.test(s)) return 5.5;
  if (/medium/.test(s)) return 3.8;
  if (/dynamic bond/.test(s)) return 5;
  if (/gilt/.test(s)) return 7;
  if (/long duration/.test(s)) return 10;
  return null;
}

/* ------------------------------------------------------------------ AMFI NAVAll.txt */

export interface AmfiEntry { code: string; name: string; amc: string; category: string; plan: 'Direct' | 'Regular'; growth: boolean; nav: number | null; date: string; isin: string }
const MON: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
const amfiDate = (s: string) => { const m = s.trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/); return m ? `${m[3]}-${MON[m[2].toLowerCase()] || '01'}-${m[1].padStart(2, '0')}` : ''; };

/** Parses AMFI's NAVAll.txt (both the 6-column and the newer 8-column layout with Plan and Option columns). */
export function parseAmfiNavAll(text: string): AmfiEntry[] {
  const out: AmfiEntry[] = [];
  let category = '', amc = '', wide = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^scheme code\s*;/i.test(line)) { wide = line.split(';').length >= 8; continue; }
    if (!line.includes(';')) {
      if (/schemes?\s*\(/i.test(line)) category = line; else amc = line;
      continue;
    }
    const f = line.split(';').map(x => x.trim());
    if (!/^\d+$/.test(f[0])) continue;
    const name = f[3] || '';
    const planText = wide ? f[4] : name, optionText = wide ? f[5] : name;
    const navText = wide ? f[6] : f[4], dateText = wide ? f[7] : f[5];
    const nav = parseFloat(navText);
    out.push({
      code: f[0], name, amc, category,
      plan: /direct/i.test(planText) ? 'Direct' : 'Regular',
      growth: /growth/i.test(optionText) && !/idcw|dividend|bonus|payout|reinvest/i.test(optionText),
      nav: Number.isFinite(nav) && nav > 0 ? nav : null,
      date: amfiDate(dateText || ''),
      isin: f.slice(1, 3).find(x => /^INF[A-Z0-9]{9}$/.test(x)) || ''
    });
  }
  return out;
}

/* ------------------------------------------------------------------ universe.json */

/** Bucket letters used in universe.json. */
export const BUCKET_CODE: Record<Category, string> = { 'Large Cap': 'L', 'Flexi Cap': 'F', 'Mid Cap': 'M', 'Small Cap': 'S', Hybrid: 'H', Debt: 'D', Other: 'O' };
export const BUCKET_FROM_CODE: Record<string, Category> = Object.fromEntries(Object.entries(BUCKET_CODE).map(([k, v]) => [v, k as Category]));
export const METRIC_KEYS: Array<keyof Metrics> = ['cagr1', 'cagr3', 'cagr5', 'roll1', 'alpha', 'beta', 'sharpe', 'sortino', 'sd', 'mdd',
  'roll3', 'roll3Min', 'rollHit', 'roll3Beat', 'upCap', 'downCap', 'ir', 'te', 'mdd5', 'recov', 'age'];

/** [code, name, amcIndex, subIndex, bucketCode, eligible, nav, navDate, metrics | 0, technicals | 0, facts | 0]
 *  facts = [expense ratio % (Direct), AUM ₹ Cr, inception date, fund managers] from the fund's factsheet data where available. */
export type UniverseFacts = [number | null, number | null, string | null, string | null];
export type UniverseRow = [string, string, number, number, string, 0 | 1, number | null, string, Array<number | null> | 0, [number | null, number | null, number | null, string, number | null] | 0, (UniverseFacts | 0)?];
export interface UniverseFile { v: 1; asOf: string; benches?: string[]; builtAt: string; source: string; amcs: string[]; subs: string[]; rows: UniverseRow[] }

const r4 = (x: number | null) => (isNum(x) ? Math.round(x * 1e4) / 1e4 : null);
export function packMetrics(m: Metrics): Array<number | null> { return METRIC_KEYS.map(k => r4(m[k] ?? null)); }
export function packTech(t: Technicals): [number | null, number | null, number | null, string, number | null] {
  return [r4(t.dma50), r4(t.dma200), isNum(t.rsi) ? Math.round(t.rsi * 10) / 10 : null, t.trend[0], r4(t.mdd1y)];
}
export function unpackMetrics(a: Array<number | null> | 0): Metrics | null {
  if (!a) return null;
  const m = {} as Metrics;
  METRIC_KEYS.forEach((k, i) => { m[k] = isNum(a[i]) ? (a[i] as number) : null; });
  return m;
}
export function unpackTech(a: UniverseRow[9]): Technicals | null {
  if (!a) return null;
  return { dma50: a[0], dma200: a[1], rsi: a[2], trend: a[3] === 'B' ? 'Bullish' : a[3] === 'E' ? 'Bearish' : 'Neutral', mdd1y: a[4] };
}

/* ------------------------------------------------------------------ benchmarks */

/** Index used to judge a fund: Nifty 50 / 100 / Midcap 150 / Smallcap 250 / 500. Debt and other passive funds get none. */
export type BenchKey = 'N50' | 'N100' | 'M150' | 'S250' | 'N500';
export const BENCH_LABEL: Record<BenchKey, string> = { N50: 'Nifty 50', N100: 'Nifty 100', M150: 'Nifty Midcap 150', S250: 'Nifty Smallcap 250', N500: 'Nifty 500' };
export const isPassive = (name: string, sub: string) => /index|etf|fund of funds|\bfof\b/i.test(sub) || /\b(index fund|etf)\b/i.test(name);
function indexOf(name: string): BenchKey | null {
  const n = name.toLowerCase();
  if (FACTOR.test(n) || /next\s*50/.test(n)) return null;
  if (/nifty\s*50\b|sensex/.test(n)) return 'N50';
  if (/nifty\s*100\b|bse\s*100\b/.test(n)) return 'N100';
  if (/mid\s*cap\s*150|midcap\s*150/.test(n)) return 'M150';
  if (/small\s*cap\s*250|smallcap\s*250/.test(n)) return 'S250';
  if (/nifty\s*500\b/.test(n) && !/multicap|50:25:25/.test(n)) return 'N500';
  return null;
}
export function benchFor(category: Category, name: string, sub: string): BenchKey | null {
  if (isPassive(name, sub)) return indexOf(name);
  switch (category) {
    case 'Large Cap': return 'N100';
    case 'Mid Cap': return 'M150';
    case 'Small Cap': return 'S250';
    case 'Flexi Cap': return 'N500';
    case 'Hybrid': return /arbitrage/i.test(sub) ? null : 'N50';
    default: return null;
  }
}

/* ------------------------------------------------------------------ fund quality score */

export interface ScoreInput { code: string; name: string; category: Category; sub: string; er: number | null; aum: number | null; m: Metrics }
export type PillarKey = 'consistency' | 'riskAdj' | 'downside' | 'returns' | 'tracking' | 'cost' | 'size';
export const PILLAR_LABEL: Record<PillarKey, string> = { consistency: 'Consistency', riskAdj: 'Risk-adjusted return', downside: 'Downside protection', returns: 'Returns', tracking: 'Tracking accuracy', cost: 'Low cost', size: 'Size & track record' };
export interface PillarScore { k: PillarKey; w: number; v: number | null }
export interface Quality { score: number; pillars: PillarScore[]; peers: number; peerKey: string; style: 'active' | 'debt' | 'passive'; flags: string[]; bench: BenchKey | null }

type Dir = 1 | -1;
type MetricGetter = (f: ScoreInput) => number | null | undefined;
const ret: MetricGetter = f => f.m.cagr5 ?? f.m.cagr3 ?? f.m.cagr1;
const SPECS: Record<Quality['style'], Array<[PillarKey, number, Array<[MetricGetter, Dir, number]>]>> = {
  active: [
    ['consistency', 25, [[f => f.m.roll3, 1, 4], [f => f.m.rollHit, 1, 3], [f => f.m.roll3Min, 1, 3]]],
    ['riskAdj', 22, [[f => f.m.sharpe, 1, 4], [f => f.m.sortino, 1, 3], [f => f.m.ir, 1, 3]]],
    ['downside', 20, [[f => f.m.downCap, -1, 4], [f => f.m.mdd5 ?? f.m.mdd, 1, 3], [f => f.m.recov, -1, 3]]],
    ['returns', 10, [[ret, 1, 1]]],
    ['cost', 15, [[f => f.er, -1, 1]]]
  ],
  debt: [
    ['consistency', 15, [[f => f.m.roll3 ?? f.m.roll1, 1, 5], [f => f.m.roll3Min, 1, 5]]],
    ['riskAdj', 20, [[f => f.m.sharpe, 1, 5], [f => f.m.sortino, 1, 5]]],
    ['downside', 30, [[f => f.m.sd, -1, 4], [f => f.m.mdd5 ?? f.m.mdd, 1, 4], [f => f.m.recov, -1, 2]]],
    ['returns', 10, [[f => f.m.cagr3 ?? f.m.cagr1, 1, 1]]],
    ['cost', 17, [[f => f.er, -1, 1]]]
  ],
  passive: [
    ['tracking', 40, [[f => f.m.te, -1, 6], [f => f.m.ir, 1, 4]]],
    ['returns', 10, [[ret, 1, 1]]],
    ['cost', 30, [[f => f.er, -1, 1]]]
  ]
};
const SIZE_W: Record<Quality['style'], number> = { active: 8, debt: 8, passive: 20 };

function subKey(sub: string): string {
  const s = sub.toLowerCase();
  const keys: Array<[RegExp, string]> = [[/balanced advantage|dynamic asset/, 'baf'], [/arbitrage/, 'arbitrage'], [/multi asset/, 'multi-asset'], [/aggressive/, 'aggressive-hybrid'],
    [/conservative/, 'conservative-hybrid'], [/equity savings/, 'equity-savings'], [/balanced hybrid/, 'balanced-hybrid'], [/overnight/, 'overnight'], [/liquid/, 'liquid'],
    [/money market/, 'money-market'], [/ultra short/, 'ultra-short'], [/low duration/, 'low-duration'], [/short duration/, 'short-duration'], [/corporate bond/, 'corporate-bond'],
    [/banking and psu|banking & psu/, 'banking-psu'], [/10.year constant/, 'gilt-10y'], [/gilt/, 'gilt'], [/dynamic bond/, 'dynamic-bond'], [/credit risk/, 'credit-risk'],
    [/medium to long/, 'medium-long'], [/medium/, 'medium'], [/long duration/, 'long-duration'], [/floater|floating/, 'floater']];
  for (const [re, k] of keys) if (re.test(s)) return k;
  return s.replace(/\s+/g, ' ').trim();
}
export function styleOf(f: ScoreInput): Quality['style'] { return isPassive(f.name, f.sub) ? 'passive' : f.category === 'Debt' ? 'debt' : 'active'; }
/** Funds are only compared with true peers: same equity bucket, same debt / hybrid sub-category, same index for passive funds. */
export function peerKeyOf(f: ScoreInput): string {
  const st = styleOf(f);
  if (st === 'passive') return 'P|' + (indexOf(f.name) || (/gold/i.test(f.name) ? 'gold' : /silver/i.test(f.name) ? 'silver' : 'other'));
  if (/elss|tax ?saver/i.test(f.sub)) return 'ELSS';
  if (f.category === 'Debt' || f.category === 'Hybrid' || f.category === 'Other') return `${f.category}|${subKey(f.sub)}`;
  return f.category;
}
function percentile(sorted: number[], v: number, dir: Dir): number {
  const n = sorted.length;
  if (n < 2) return 0.5;
  let less = 0, eq = 0;
  for (const x of sorted) { if (x < v) less++; else if (x === v) eq++; }
  const p = (less + (eq - 1) / 2) / (n - 1);
  return dir === 1 ? p : 1 - p;
}
/** 0–100 quality score for every fund, from percentile ranks inside its peer group (plus absolute size and track-record checks). */
export function qualityScores(funds: ScoreInput[]): Map<string, Quality> {
  const groups = new Map<string, ScoreInput[]>();
  for (const f of funds) { const k = peerKeyOf(f); const g = groups.get(k); if (g) g.push(f); else groups.set(k, [f]); }
  const out = new Map<string, Quality>();
  for (const [key, peers] of groups) {
    const style = styleOf(peers[0]);
    const specs = SPECS[style];
    const sortedCache = new Map<MetricGetter, number[]>();
    const sortedOf = (g: MetricGetter) => { let a = sortedCache.get(g); if (!a) { a = peers.map(g).filter(isNum).sort((x, y) => x - y); sortedCache.set(g, a); } return a; };
    for (const f of peers) {
      const pillars: PillarScore[] = specs.map(([k, w, metrics]) => {
        let sw = 0, sv = 0;
        for (const [g, dir, mw] of metrics) {
          const v = g(f);
          if (k === 'cost' && !isNum(v)) { sw += mw; sv += mw * 0.5; continue; }
          if (!isNum(v)) continue;
          sw += mw; sv += mw * percentile(sortedOf(g), v, dir);
        }
        return { k, w, v: sw ? sv / sw : null };
      });
      const aumS = isNum(f.aum) ? clamp((Math.log10(Math.max(1, f.aum)) - 2) / 1.7, 0, 1) : 0.5;
      const ageS = isNum(f.m.age) ? clamp((f.m.age - 3) / 7, 0, 1) : 0.5;
      pillars.push({ k: 'size', w: SIZE_W[style], v: 0.5 * aumS + 0.5 * ageS });
      let w = 0, s = 0;
      for (const p of pillars) if (p.v != null) { w += p.w; s += p.w * p.v; }
      const flags: string[] = [];
      if (isNum(f.aum) && f.aum < 100) flags.push('small');
      if (isNum(f.m.age) && f.m.age < 3) flags.push('young');
      if (f.m.recov === 120) flags.push('unrecovered');
      if (isNum(f.er)) { const ers = peers.map(p => p.er).filter(isNum).sort((a, b) => a - b); if (ers.length >= 4 && f.er > ers[Math.floor(ers.length / 2)] + 0.5) flags.push('costly'); }
      out.set(f.code, { score: w ? (100 * s) / w : 50, pillars, peers: peers.length, peerKey: key, style, flags, bench: benchFor(f.category, f.name, f.sub) });
    }
  }
  return out;
}

const P = (x: number | null | undefined, d = 1) => (isNum(x) ? `${(x * 100).toFixed(d)}%` : '—');
const peerWord = (q: Quality) => q.peerKey.startsWith('P|') ? 'funds tracking the same index' : q.peerKey === 'ELSS' ? 'ELSS funds' : `${q.peerKey.replace(/^.*\|/, '').replace(/-/g, ' ')} funds`;
/** Plain-language reasons, strongest pillar first, with the numbers behind them. */
export function explainQuality(f: ScoreInput, q: Quality): string[] {
  const m = f.m, b = q.bench ? BENCH_LABEL[q.bench] : 'its benchmark', out: Array<{ w: number; t: string }> = [];
  const pv = (k: PillarKey) => q.pillars.find(p => p.k === k)?.v ?? null;
  const top = (v: number | null) => (isNum(v) ? `top ${Math.max(1, Math.round((1 - v) * 100))}%` : '');
  const peers = `${q.peers} ${peerWord(q)}`;
  if (q.style === 'passive') {
    if (isNum(m.te)) out.push({ w: pv('tracking') ?? 0, t: `Tracks ${b} closely: tracking error ${P(m.te, 2)} a year (${top(pv('tracking'))} of ${peers}).` });
  } else {
    if (isNum(m.roll3)) out.push({ w: pv('consistency') ?? 0, t: `Consistent: median rolling 3-year return ${P(m.roll3)}, worst ${P(m.roll3Min)}${isNum(m.rollHit) ? `; beat ${b} in ${P(m.rollHit, 0)} of 1-year periods` : ''} (${top(pv('consistency'))} of ${peers}).` });
    if (isNum(m.sharpe)) out.push({ w: pv('riskAdj') ?? 0, t: `Return per unit of risk: Sharpe ${m.sharpe.toFixed(2)}${isNum(m.sortino) ? `, Sortino ${m.sortino.toFixed(2)}` : ''}${isNum(m.ir) ? `, information ratio ${m.ir.toFixed(2)} vs ${b}` : ''} (${top(pv('riskAdj'))}).` });
    if (q.style === 'active' && isNum(m.downCap)) out.push({ w: pv('downside') ?? 0, t: `Falls less than the market: captures ${P(m.downCap, 0)} of ${b}'s down months and ${P(m.upCap, 0)} of its up months; worst fall ${P(m.mdd5 ?? m.mdd, 0)}${m.recov === 120 ? ', not yet recovered' : isNum(m.recov) && m.recov > 0 ? `, recovered in ${Math.round(m.recov)} months` : ''}.` });
    else if (isNum(m.mdd5 ?? m.mdd)) out.push({ w: pv('downside') ?? 0, t: q.style === 'debt' ? `Stable: volatility ${P(m.sd)}, worst fall ${P(m.mdd5 ?? m.mdd, 2)} over 5 years (${top(pv('downside'))} of ${peers}).` : `Held up in falls: worst fall ${P(m.mdd5 ?? m.mdd, 0)}, volatility ${P(m.sd)} (${top(pv('downside'))} of ${peers}).` });
  }
  if (isNum(f.er)) out.push({ w: (pv('cost') ?? 0) * 0.9, t: `Expense ratio ${f.er.toFixed(2)}% (${top(pv('cost'))} cheapest of ${peers}).` });
  if (isNum(f.aum) || isNum(m.age)) out.push({ w: (pv('size') ?? 0) * 0.6, t: `${isNum(f.aum) ? `₹${Math.round(f.aum).toLocaleString('en-IN')} Cr fund` : 'Fund'}${isNum(m.age) ? ` with a ${m.age >= 7 ? '7+' : m.age.toFixed(1)}-year record` : ''}.` });
  if (isNum(ret(f))) out.push({ w: (pv('returns') ?? 0) * 0.5, t: `${isNum(m.cagr5) ? '5' : '3'}-year return ${P(ret(f))} a year.` });
  return out.sort((a, b2) => b2.w - a.w).slice(0, 3).map(x => x.t);
}

/* ------------------------------------------------------------------ goal blueprint (allocation) */

export type RiskLevel = 'Conservative' | 'Moderate' | 'Aggressive';
export type GoalKey = 'wealth' | 'home' | 'education' | 'retirement' | 'car' | 'emergency' | 'tax' | 'swp' | 'parking';
export interface SlotDef { key: string; label: string; category: Category; weight: number; pool?: RegExp }
export const FIXED_RISK_GOALS: GoalKey[] = ['emergency', 'parking', 'swp'];
const SHORT_DEBT = /liquid|money market|ultra short|low duration/i;
const BOND = /corporate bond|banking (and|&) psu|(?<!ultra )short (duration|term)/i;
const S = {
  L: (w: number): SlotDef => ({ key: 'large', label: 'Large Cap', category: 'Large Cap', weight: w }),
  F: (w: number): SlotDef => ({ key: 'flexi', label: 'Flexi Cap', category: 'Flexi Cap', weight: w }),
  M: (w: number): SlotDef => ({ key: 'mid', label: 'Mid Cap', category: 'Mid Cap', weight: w }),
  Sm: (w: number): SlotDef => ({ key: 'small', label: 'Small Cap', category: 'Small Cap', weight: w }),
  baf: (w: number): SlotDef => ({ key: 'baf', label: 'Balanced Advantage', category: 'Hybrid', weight: w, pool: /balanced advantage|dynamic asset/i }),
  arb: (w: number): SlotDef => ({ key: 'arb', label: 'Arbitrage', category: 'Hybrid', weight: w, pool: /arbitrage/i }),
  bond: (w: number): SlotDef => ({ key: 'bond', label: 'Corporate Bond / PSU', category: 'Debt', weight: w, pool: BOND }),
  short: (w: number): SlotDef => ({ key: 'short', label: 'Liquid / Ultra-short', category: 'Debt', weight: w, pool: SHORT_DEBT }),
  gold: (w: number): SlotDef => ({ key: 'gold', label: 'Gold', category: 'Other', weight: w, pool: /gold/i })
};
type Split = Partial<Record<'L' | 'F' | 'M' | 'Sm', number>>;
const BANDS: Array<{ max: number; eq: [number, number, number]; split: [Split, Split, Split]; baf: [number, number, number]; gold: [number, number, number] }> = [
  { max: 4, eq: [15, 30, 45], split: [{ L: 100 }, { L: 100 }, { L: 60, F: 40 }], baf: [15, 20, 20], gold: [0, 0, 0] },
  { max: 6, eq: [30, 50, 65], split: [{ L: 70, F: 30 }, { L: 40, F: 45, M: 15 }, { L: 30, F: 45, M: 25 }], baf: [15, 0, 0], gold: [10, 7, 5] },
  { max: 9, eq: [40, 65, 80], split: [{ L: 60, F: 40 }, { L: 35, F: 40, M: 25 }, { L: 25, F: 35, M: 25, Sm: 15 }], baf: [15, 0, 0], gold: [10, 7, 5] },
  { max: 99, eq: [45, 70, 90], split: [{ L: 55, F: 35, M: 10 }, { L: 30, F: 35, M: 20, Sm: 15 }, { L: 20, F: 30, M: 25, Sm: 25 }], baf: [15, 0, 0], gold: [10, 7, 5] }
];
const RI: Record<RiskLevel, 0 | 1 | 2> = { Conservative: 0, Moderate: 1, Aggressive: 2 };
/** Allocation for a goal: equity share from years × risk, trimmed for fixed-date goals, with gold from 5 years and a glide-path reminder. */
export function blueprint(goal: GoalKey, years: number, risk: RiskLevel): { slots: SlotDef[]; risk: RiskLevel; equity: number; notes: string[]; fixed: boolean } {
  const notes: string[] = [];
  if (goal === 'emergency') return { slots: [{ key: 'liquid', label: 'Liquid', category: 'Debt', weight: 60, pool: /liquid|overnight/i }, { key: 'mm', label: 'Money Market', category: 'Debt', weight: 40, pool: /money market/i }], risk: 'Conservative', equity: 0, fixed: true, notes: ['Emergency money stays in liquid and money-market funds: redeemable the next working day, with very small NAV swings. Aim for 6 months of expenses.'] };
  if (goal === 'parking') return { slots: [S.short(60), S.arb(40)], risk: 'Conservative', equity: 0, fixed: true, notes: ['Short-term parking: liquid and ultra-short funds for access, arbitrage funds for low risk with equity taxation (hold 3+ months).'] };
  if (goal === 'tax') return { slots: [{ key: 'elss', label: 'ELSS (tax saver)', category: 'Flexi Cap', weight: 100, pool: /elss|tax ?saver|tax saving/i }], risk, equity: 100, fixed: true, notes: ['ELSS units are locked in for 3 years from each instalment, and the 80C deduction applies only under the old tax regime.', ...(years < 3 ? ['You chose under 3 years, but ELSS money cannot be withdrawn for 3 years.'] : [])] };
  if (goal === 'swp') return { slots: [S.baf(40), S.bond(40), S.L(20)], risk: 'Conservative', equity: 30, fixed: true, notes: ['Built for withdrawals: keep the yearly SWP at or below about 6% of the corpus so it lasts.'] };
  const r = RI[risk];
  if (years <= 2) {
    notes.push('Two years or less is too short for pure equity: the plan uses short-term debt and arbitrage, with some balanced-advantage exposure for higher risk.');
    const baf = [0, 20, 30][r];
    return { slots: [S.short(70 - baf), S.arb(30), ...(baf ? [S.baf(baf)] : [])], risk, equity: baf / 2, fixed: false, notes };
  }
  const band = BANDS.find(b => years <= b.max) as typeof BANDS[number];
  let eq = band.eq[r];
  if (goal === 'home' || goal === 'education' || goal === 'car') { eq = Math.max(0, eq - 10); notes.push('This goal has a fixed date and amount, so equity is kept 10 points lower than for open-ended wealth building.'); }
  if (goal === 'retirement' && years >= 15) eq = Math.min(95, eq + 5);
  const baf = band.baf[r], gold = band.gold[r], debt = Math.max(0, 100 - eq - baf - gold);
  const slots: SlotDef[] = [];
  const split = band.split[r];
  (Object.entries(split) as Array<['L' | 'F' | 'M' | 'Sm', number]>).forEach(([k, w]) => slots.push(S[k]((eq * w) / 100)));
  if (baf) slots.push(S.baf(baf));
  if (debt) { if (years <= 4) { slots.push(S.bond(debt * 0.6), S.short(debt * 0.4)); } else slots.push(S.bond(debt)); }
  if (gold) slots.push(S.gold(gold));
  if (years < 7 && r === 2) notes.push('Small caps are left out under 7 years: their falls can last 3–4 years.');
  if (gold) notes.push(`${gold}% gold balances the portfolio: it tends to rise when equity falls or the rupee weakens.`);
  if (goal !== 'wealth' && eq >= 30) notes.push(`Glide path: about ${Math.min(3, Math.max(1, Math.round(years / 5)))} years before the goal, start moving the equity part into liquid or ultra-short funds in monthly steps, so a late market fall cannot hit the final amount.`);
  return { slots: slots.filter(s => s.weight > 0), risk, equity: eq, fixed: false, notes };
}
/** Merges slices too small to invest (SIP under ₹500 or lumpsum under ₹1,000 per fund) into the largest slot of the same asset type. */
export function mergeSmallSlots(slots: SlotDef[], sip: number, lump: number): { slots: SlotDef[]; merged: string[] } {
  const out = slots.map(s => ({ ...s })), merged: string[] = [];
  const total = out.reduce((a, s) => a + s.weight, 0) || 1;
  const tooSmall = (s: SlotDef) => (sip > 0 && (sip * s.weight) / total < 500) || (lump > 0 && sip === 0 && (lump * s.weight) / total < 1000);
  const kind = (s: SlotDef) => (s.category === 'Debt' ? 'd' : s.category === 'Other' ? 'g' : s.category === 'Hybrid' ? 'h' : 'e');
  for (;;) {
    if (out.length < 2) break;
    const small = out.filter(tooSmall).sort((a, b) => a.weight - b.weight)[0];
    if (!small) break;
    const rest = out.filter(s => s !== small), same = rest.filter(s => kind(s) === kind(small));
    const to = (same.length ? same : rest).sort((a, b) => b.weight - a.weight)[0];
    to.weight += small.weight; out.splice(out.indexOf(small), 1);
    merged.push(`${small.label} merged into ${to.label}: on its own it would be below the fund minimum.`);
  }
  return { slots: out, merged };
}

/* ------------------------------------------------------------------ verdict card */

export interface Verdict { quality: number; timing: number | null; title: string; tone: 'pos' | 'neutral' | 'warn' | 'neg'; note: string; bullets: string[] }
/**
 * Entry-timing gauge (equity and hybrid only): RSI near 50 and NAV close to its 200-day average score high;
 * overbought (RSI above 70) or far above the average (stretched) score low. Debt funds have no timing gauge.
 */
export function timingScore(tech: { rsi: number | null; dma200: number | null; nav: number | null }): number | null {
  const parts: number[] = [];
  if (isNum(tech.rsi)) parts.push(clamp(1 - Math.abs(tech.rsi - 50) / 35, 0, 1));
  if (isNum(tech.nav) && isNum(tech.dma200) && tech.dma200 > 0) {
    const r = tech.nav / tech.dma200 - 1;
    parts.push(r > 0.08 ? clamp(1 - (r - 0.08) / 0.17, 0, 1) : r < -0.1 ? 0.55 : 1);
  }
  return parts.length ? Math.round((100 * parts.reduce((a, b) => a + b, 0)) / parts.length) : null;
}
/** One-line verdict with two gauges (long-term quality vs peers, entry timing now) and the reasons behind it. */
export function fundVerdict(f: ScoreInput, q: Quality, tech: { rsi: number | null; dma200: number | null; nav: number | null }, rank?: { pos: number; of: number }): Verdict {
  const quality = Math.round(q.score);
  const timing = f.category === 'Debt' || (q.style === 'passive' && !q.bench) ? null : timingScore(tech);
  const hot = timing != null && timing < 40;
  let title: string, tone: Verdict['tone'];
  if (quality >= 75) { title = hot ? 'Top quality, but stretched: SIP now, stagger any lumpsum' : 'Top quality for its type: good to start a SIP'; tone = 'pos'; }
  else if (quality >= 60) { title = hot ? 'Solid fund, price stretched: prefer SIP over lumpsum' : 'Solid fund: suitable for a SIP'; tone = 'pos'; }
  else if (quality >= 45) { title = 'Average for its type: better options exist'; tone = 'neutral'; }
  else { title = 'Weak against its peers: avoid for new money'; tone = 'neg'; }
  if (q.flags.includes('unrecovered') && tone === 'pos') tone = 'warn';
  const notes: string[] = [];
  if (rank) notes.push(`Ranked #${rank.pos} of ${rank.of} in its type.`);
  if (q.flags.includes('young')) notes.push('Provisional: under 3 years of history.');
  if (q.flags.includes('small')) notes.push('Small fund (under ₹100 Cr).');
  if (timing == null && f.category === 'Debt') notes.push('Debt fund: entry timing does not matter much, returns come from interest.');
  const bullets = explainQuality(f, q);
  if (q.flags.includes('unrecovered')) bullets.push('Still below its 5-year peak NAV.');
  if (hot && isNum(tech.rsi)) bullets.push(`RSI ${Math.round(tech.rsi)}${isNum(tech.nav) && isNum(tech.dma200) ? `, NAV ${((tech.nav / tech.dma200 - 1) * 100).toFixed(0)}% above its 200-day average` : ''}: spread a lumpsum over 3–6 months.`);
  return { quality, timing, title, tone, note: notes.join(' '), bullets: bullets.slice(0, 4) };
}
