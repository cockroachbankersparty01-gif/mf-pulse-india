/**
 * MF Pulse India – shared analysis engine.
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

export interface AmfiEntry { code: string; name: string; amc: string; category: string; plan: 'Direct' | 'Regular'; growth: boolean; nav: number | null; date: string }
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
      date: amfiDate(dateText || '')
    });
  }
  return out;
}

/* ------------------------------------------------------------------ universe.json */

/** Bucket letters used in universe.json. */
export const BUCKET_CODE: Record<Category, string> = { 'Large Cap': 'L', 'Flexi Cap': 'F', 'Mid Cap': 'M', 'Small Cap': 'S', Hybrid: 'H', Debt: 'D', Other: 'O' };
export const BUCKET_FROM_CODE: Record<string, Category> = Object.fromEntries(Object.entries(BUCKET_CODE).map(([k, v]) => [v, k as Category]));
export const METRIC_KEYS: Array<keyof Metrics> = ['cagr1', 'cagr3', 'cagr5', 'roll1', 'alpha', 'beta', 'sharpe', 'sortino', 'sd', 'mdd'];

/** [code, name, amcIndex, subIndex, bucketCode, eligible, nav, navDate, metrics | 0, technicals | 0] */
export type UniverseRow = [string, string, number, number, string, 0 | 1, number | null, string, Array<number | null> | 0, [number | null, number | null, number | null, string, number | null] | 0];
export interface UniverseFile { v: 1; asOf: string; builtAt: string; source: string; amcs: string[]; subs: string[]; rows: UniverseRow[] }

const r4 = (x: number | null) => (isNum(x) ? Math.round(x * 1e4) / 1e4 : null);
export function packMetrics(m: Metrics): Array<number | null> { return METRIC_KEYS.map(k => r4(m[k])); }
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
