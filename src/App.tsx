import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import {
  ResponsiveContainer, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, PieChart, Pie, Cell, BarChart, Bar,
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar
} from 'recharts';
import {
  Activity, ArrowDownRight, ArrowUpRight, ChartLine, ChevronLeft, ChevronRight, CircleCheck, Clock, Database, ExternalLink, FileUp,
  Filter, Gauge, GitCompare, Globe, House, IndianRupee, Landmark, Layers, Newspaper, Plus, Radar as RadarIcon, RefreshCw, Search,
  ShieldCheck, SlidersHorizontal, Sparkles, Target, Trash2, TrendingDown, TrendingUp, TriangleAlert, Wallet, Wifi, WifiOff, X, Zap
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import {
  SAMPLE_FUNDS, POLICIES, HEADLINES, MARKET, HIST_BASE, SAMPLE_NAV_DATE, BENCHMARK_CODE
} from './sampleData';
import type { Category, FundSeed, HoldingRow, Metrics, Technicals, Trend, PolicyDef } from './sampleData';

/* =============================== types =============================== */
type NavPoint = [number, number];
type Plan = 'Direct' | 'Regular';
type RiskProfile = 'Conservative' | 'Moderate' | 'Aggressive';
type TabId = 'home' | 'screener' | 'radar' | 'data';
type Entry = 'Good to Deploy' | 'Stagger via STP/SIP';
interface Profile {
  goal: string; target: number; horizon: number; sip: number; lumpsum: number; existing: string[];
  risk: RiskProfile; maxEr: number; amcs: string[]; policies: string[]; done: boolean;
}
interface NavCacheEntry { h: string; syncedAt: string }
type NavCache = Record<string, NavCacheEntry>;
interface Upload { rows: HoldingRow[]; month: string; fileName: string; importedAt: string }
type Uploads = Record<string, Upload>;
interface Fund extends Omit<FundSeed, 'hist'> {
  hist: NavPoint[]; histSource: 'live' | 'sample' | 'none'; nav: number | null; navDate: string | null; dayChange: number | null;
  live: Metrics; liveTech: Technicals; metricsSource: 'live' | 'snapshot' | 'mixed'; holdingsSource: 'factsheet' | 'upload' | 'none'; uploadMonth: string | null;
}
interface Contribution { sector: string; weight: number; score: number; c: number }
interface Common { stock: string; a: number; b: number }
interface Scored {
  fund: Fund; parts: { fundamentals: number; policy: number; technical: number; overlap: number }; total: number; impact: number;
  contrib: Contribution[]; overlap: { pct: number; with: Fund | null; common: Common[] }; entry: Entry; limited: boolean;
}
interface Pick extends Scored { category: Category; weight: number; sip: number; lump: number; reasons: string[]; runnerUp: Scored | null; cagr: number }
type Overlay = { type: 'wizard' } | { type: 'fund'; code: string } | { type: 'compare' } | { type: 'addFund' };
interface SyncState { state: 'idle' | 'syncing' | 'live' | 'partial' | 'offline'; done: number; total: number; lastSync: string | null; message: string }
interface ParsedGroup { key: string; code: string | null; schemeName: string; month: string; rows: HoldingRow[] }
interface ParsedFile { groups: ParsedGroup[]; warnings: string[]; context: string }

/* =============================== constants =============================== */
const CATEGORIES: Category[] = ['Large Cap', 'Flexi Cap', 'Mid Cap', 'Small Cap', 'Hybrid', 'Debt'];
const SECTORS = ['Banking', 'IT', 'Pharma', 'Infra', 'Auto', 'FMCG', 'Energy', 'Metals'];
const RISK_PROFILES: RiskProfile[] = ['Conservative', 'Moderate', 'Aggressive'];
const TEMPLATES: Record<RiskProfile, Partial<Record<Category, number>>> = {
  Conservative: { 'Large Cap': 25, Hybrid: 35, Debt: 40 },
  Moderate: { 'Large Cap': 25, 'Flexi Cap': 30, 'Mid Cap': 15, Hybrid: 20, Debt: 10 },
  Aggressive: { 'Flexi Cap': 30, 'Large Cap': 20, 'Mid Cap': 25, 'Small Cap': 25 }
};
const PLANNING_RETURN: Record<Category, number> = { 'Large Cap': 0.11, 'Flexi Cap': 0.12, 'Mid Cap': 0.13, 'Small Cap': 0.14, Hybrid: 0.095, Debt: 0.07 };
const REG_GAP: Record<Category, number> = { 'Large Cap': 0.7, 'Flexi Cap': 0.7, 'Mid Cap': 0.75, 'Small Cap': 0.8, Hybrid: 0.7, Debt: 0.35 };
const CAT_COLOR: Record<Category, string> = { 'Large Cap': '#257de0', 'Flexi Cap': '#f47230', 'Mid Cap': '#00b894', 'Small Cap': '#f2a600', Hybrid: '#ee7fac', Debt: '#008a17' };
const SERIES = ['#257de0', '#f47230', '#00b894'];
const POS = '#059669';
const NEG = '#dc2626';
const DARK = '#090D16';
const RF = 0.068;
const OPPOSITE: Record<string, string> = { rbi_rate_cut: 'rbi_rate_hike', rbi_rate_hike: 'rbi_rate_cut', fed_rate_cut: 'fed_rate_hike', fed_rate_hike: 'fed_rate_cut' };
const GOALS = [
  { id: 'wealth', label: 'Wealth creation', icon: TrendingUp },
  { id: 'retirement', label: 'Retirement', icon: Wallet },
  { id: 'education', label: "Child's education", icon: Target },
  { id: 'home', label: 'Home purchase', icon: House },
  { id: 'emergency', label: 'Short-term / emergency', icon: ShieldCheck }
];
const DEFAULT_PROFILE: Profile = {
  goal: 'wealth', target: 10000000, horizon: 10, sip: 25000, lumpsum: 200000, existing: [BENCHMARK_CODE],
  risk: 'Moderate', maxEr: 2.0, amcs: [], policies: ['rbi_rate_hike', 'fed_rate_hike'], done: false
};
const MFAPI = 'https://api.mfapi.in';
const STALE_MS = 6 * 3600 * 1000;
const HISTORY_DAYS = 5 * 365 + 30;
const TABS: Array<{ id: TabId; label: string; icon: typeof House }> = [
  { id: 'home', label: 'Advisor', icon: Sparkles }, { id: 'screener', label: 'Screener', icon: Filter },
  { id: 'radar', label: 'Policy Radar', icon: RadarIcon }, { id: 'data', label: 'Holdings', icon: Layers }
];
const KEY = { profile: 'mfpulse.v2.profile', cache: 'mfpulse.v2.navcache', custom: 'mfpulse.v2.custom', uploads: 'mfpulse.v2.uploads', ui: 'mfpulse.v2.ui', sync: 'mfpulse.v2.lastsync' };

/* =============================== utilities =============================== */
const store = {
  get<T>(key: string, fallback: T): T { try { const v = window.localStorage.getItem(key); return v == null ? fallback : (JSON.parse(v) as T); } catch { return fallback; } },
  set(key: string, value: unknown): boolean { try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  del(key: string): void { try { window.localStorage.removeItem(key); } catch { /* storage unavailable */ } }
};
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lin = (v: number | null | undefined, a: number, b: number): number | null => (isNum(v) ? clamp((v - a) / (b - a), 0, 1) : null);
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const sdev = (a: number[]) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / Math.max(1, a.length - 1)); };
const inr = (x: number | null | undefined) => (isNum(x) ? '₹' + Math.round(x).toLocaleString('en-IN') : '—');
const inrShort = (x: number | null | undefined) => {
  if (!isNum(x)) return '—';
  const a = Math.abs(x);
  if (a >= 1e7) return '₹' + (x / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' Cr';
  if (a >= 1e5) return '₹' + (x / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' L';
  return inr(x);
};
const crore = (x: number | null | undefined) => (isNum(x) ? '₹' + Math.round(x).toLocaleString('en-IN') + ' Cr' : '—');
const pct = (x: number | null | undefined, d = 1, sign = false) => {
  if (!isNum(x)) return '—';
  const v = Math.abs(x) < 0.5 * Math.pow(10, -d - 2) ? 0 : x;
  return (sign && v > 0 ? '+' : '') + (v * 100).toFixed(d) + '%';
};
const num = (x: number | null | undefined, d = 2) => (isNum(x) ? x.toFixed(d) : '—');
/** +1.2 / -0.4 / 0.0 – never "-0.0" for values that round to zero. */
const signTone = (x: number, d = 1) => (Number(x.toFixed(d)) === 0 ? 'text-slate-500' : x > 0 ? 'text-emerald-700' : 'text-red-700');
const signed = (x: number, d = 1) => { const r = Number(x.toFixed(d)); return r === 0 ? (0).toFixed(d) : (r > 0 ? '+' : '') + r.toFixed(d); };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayNum = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 864e5);
const isoOf = (d: number) => new Date(d * 864e5).toISOString().slice(0, 10);
const todayDay = () => Math.floor(Date.now() / 864e5);
const fmtDate = (iso: string | null | undefined) => { if (!iso) return '—'; const d = new Date(iso.slice(0, 10) + 'T00:00:00Z'); return isNaN(d.getTime()) ? iso : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const fmtShort = (iso: string) => { const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z'); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`; };
const fmtMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return y && m >= 1 && m <= 12 ? `${MONTHS[m - 1]} ${y}` : ym; };
const istDay = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
const syncTime = (ts: string | null) => { const d = ts ? new Date(ts) : null; return d && !isNaN(d.getTime()) ? d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }) : 'Never'; };
const syncDay = (ts: string | null) => {
  const d = ts ? new Date(ts) : null;
  if (!d || isNaN(d.getTime())) return 'not synced yet';
  return (istDay(d) === istDay(new Date()) ? 'Today' : d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })) + ' · IST';
};
const cx = (...a: Array<string | false | null | undefined>) => a.filter(Boolean).join(' ');
const normName = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/\b(ltd|limited|the|india|inc|corp|co)\b/g, '').replace(/[^a-z0-9]/g, '');
const sleep = (ms: number) => new Promise<void>(res => setTimeout(res, ms));
function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read the file.'));
    reader.readAsText(file);
  });
}
const isNative = () => Capacitor.isNativePlatform();

function categoryOf(raw: string): Category {
  const s = raw.toLowerCase();
  if (/liquid|debt|bond|gilt|money market|overnight|duration|credit risk|banking and psu|floater|corporate/.test(s)) return 'Debt';
  if (/hybrid|balanced|advantage|equity savings|arbitrage|multi asset|dynamic asset/.test(s)) return 'Hybrid';
  if (/small/.test(s)) return 'Small Cap';
  if (/mid/.test(s) && !/large (&|and) mid/.test(s)) return 'Mid Cap';
  if (/large|bluechip|index|nifty 50|sensex|top 100/.test(s)) return 'Large Cap';
  return 'Flexi Cap';
}
function sectorOf(raw: string): string {
  const s = raw.toLowerCase().trim();
  if (!s) return 'Other';
  if (/treps|repo|cash|net (current )?(assets|receivables)|margin|call money/.test(s)) return 'Cash';
  if (/debt|bond|g-sec|gsec|gilt|treasury|certificate of deposit|commercial paper|sovereign|t-bill|sdl|government securit/.test(s)) return 'Debt';
  if (/pharma|health|hospital|drug|life science|diagnostic|biotech/.test(s)) return 'Pharma';
  if (/bank|financ|nbfc|insur|capital market|lending|housing finance|broking|exchange/.test(s)) return 'Banking';
  if (/\bit\b|information tech|\btechnology\b|software|computers|it - |it services|internet|digital/.test(s)) return 'IT';
  if (/infra|construct|capital good|industrial|cement|engineering|real estate|realty|defence|railway|electrical equip|aerospace/.test(s)) return 'Infra';
  if (/auto|vehicle|tyre|component/.test(s)) return 'Auto';
  if (/fmcg|consumer staple|staples|food|beverage|tobacco|personal care|personal product|household/.test(s)) return 'FMCG';
  if (/energy|oil|gas|power|utilit|coal|petro|renewable|refiner|fuel/.test(s)) return 'Energy';
  if (/metal|mining|steel|alumin|zinc|copper|minerals/.test(s)) return 'Metals';
  return 'Other';
}

/* =============================== NAV history maths =============================== */
interface Series { t: number[]; v: number[] }
function decodeSample(h: string): NavPoint[] {
  const base = dayNum(HIST_BASE);
  return h.split(' ').filter(Boolean).map(tok => { const [o, v] = tok.split(':'); return [base + Number(o), Number(v)] as NavPoint; });
}
function decodeCache(h: string): NavPoint[] {
  return h.split(' ').filter(Boolean).map(tok => { const [d, v] = tok.split(':'); return [Number(d), Number(v)] as NavPoint; }).filter(p => isNum(p[0]) && isNum(p[1]) && p[1] > 0);
}
const encodeCache = (pts: NavPoint[]) => pts.map(([d, v]) => `${d}:${+v.toFixed(4)}`).join(' ');
function toDaily(hist: NavPoint[]): Series {
  // business-day series; gaps between published NAVs (weekly sample data, holidays) are log-linearly interpolated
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
function idxAtOrBefore(s: Series, day: number): number {
  let lo = 0, hi = s.t.length - 1;
  if (hi < 0 || day < s.t[0]) return -1;
  if (day >= s.t[hi]) return hi;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s.t[m] <= day) lo = m; else hi = m - 1; }
  return lo;
}
function sma(arr: number[], n: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  let s = 0;
  for (let i = 0; i < arr.length; i++) { s += arr[i]; if (i >= n) s -= arr[i - n]; if (i >= n - 1) out[i] = s / n; }
  return out;
}
function rsiSeries(vals: number[], n = 14): Array<number | null> {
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
function monthEndMap(s: Series): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.t.length; i++) m.set(isoOf(s.t[i]).slice(0, 7), s.v[i]);
  return m;
}
function maxDD(vals: number[]): number { let pk = -Infinity, dd = 0; for (const x of vals) { pk = Math.max(pk, x); dd = Math.min(dd, x / pk - 1); } return dd; }
function computeLive(hist: NavPoint[], bench: Series | null, isDebt: boolean, isLiquid: boolean): { m: Metrics; t: Technicals } {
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

/* =============================== fund assembly =============================== */
function holdingsFromUpload(u: Upload): { top: HoldingRow[]; sectors: Record<string, number> } {
  const equity = u.rows.filter(r => r.sector !== 'Cash' && r.sector !== 'Debt');
  const sectors: Record<string, number> = {};
  for (const r of equity) { const s = SECTORS.includes(r.sector) ? r.sector : 'Other'; sectors[s] = (sectors[s] || 0) + r.weight; }
  return { top: [...equity].sort((a, b) => b.weight - a.weight).slice(0, 10), sectors };
}
function assembleFunds(seeds: FundSeed[], cache: NavCache, uploads: Uploads): Fund[] {
  const histOf = (seed: FundSeed): { h: NavPoint[]; src: Fund['histSource'] } => {
    const c = cache[seed.code];
    if (c && c.h) { const h = decodeCache(c.h); if (h.length > 20) return { h, src: 'live' }; }
    if (seed.hist) return { h: decodeSample(seed.hist), src: 'sample' };
    return { h: [], src: 'none' };
  };
  const benchSeed = seeds.find(s => s.code === BENCHMARK_CODE);
  const bench = benchSeed ? toDaily(histOf(benchSeed).h) : null;
  return seeds.map(seed => {
    const { h, src } = histOf(seed);
    const isDebt = seed.category === 'Debt', isLiquid = isDebt && /liquid|overnight|money market/i.test(seed.sub + ' ' + seed.name);
    const { m, t } = computeLive(h, bench && bench.t.length ? bench : null, isDebt, isLiquid);
    const base = seed.metrics;
    const pick = <K extends keyof Metrics>(k: K): number | null => (src === 'live' && isNum(m[k]) ? (m[k] as number) : base && isNum(base[k]) ? (base[k] as number) : (m[k] as number | null));
    const live: Metrics = { cagr1: pick('cagr1'), cagr3: pick('cagr3'), cagr5: pick('cagr5'), roll1: pick('roll1'), alpha: pick('alpha'), beta: pick('beta'), sharpe: pick('sharpe'), sortino: pick('sortino'), sd: pick('sd'), mdd: pick('mdd') };
    const usedLive = (Object.keys(live) as Array<keyof Metrics>).filter(k => src === 'live' && isNum(m[k])).length;
    const liveTech: Technicals = src === 'live' || !seed.tech ? t : seed.tech;
    const up = uploads[seed.code];
    let holdings = seed.holdings, sectors = seed.sectors, holdingsSource: Fund['holdingsSource'] = seed.holdings.length ? 'factsheet' : 'none';
    if (up && up.rows.length) { const x = holdingsFromUpload(up); holdings = x.top; sectors = x.sectors; holdingsSource = 'upload'; }
    const lastP = h.length ? h[h.length - 1] : null, prevP = h.length > 1 ? h[h.length - 2] : null;
    return {
      ...seed, holdings, sectors, hist: h, histSource: src, nav: lastP ? lastP[1] : null, navDate: lastP ? isoOf(lastP[0]) : null,
      dayChange: lastP && prevP && lastP[0] - prevP[0] <= 4 ? lastP[1] / prevP[1] - 1 : null,
      live, liveTech, metricsSource: usedLive >= 8 ? 'live' : usedLive > 0 ? 'mixed' : 'snapshot', holdingsSource, uploadMonth: up ? up.month : null
    };
  });
}

/* =============================== live sync (MFapi.in) =============================== */
async function getJSON(url: string, timeoutMs = 15000): Promise<unknown> {
  // Promise.race timeout: works with the browser fetch and with Capacitor's native HTTP bridge
  const res = await Promise.race([
    fetch(url, { headers: { Accept: 'application/json' } }),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Request timed out')), timeoutMs))
  ]);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let last: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch (e) { last = e; if (i < attempts - 1) await sleep(700 * Math.pow(2, i)); }
  }
  throw last instanceof Error ? last : new Error('Request failed');
}
interface MfMeta { fund_house?: string; scheme_category?: string; scheme_name?: string; scheme_type?: string }
async function fetchNav(code: string, fromDay: number, toDay: number): Promise<{ points: NavPoint[]; meta: MfMeta }> {
  const json = (await getJSON(`${MFAPI}/mf/${encodeURIComponent(code)}?startDate=${isoOf(fromDay)}&endDate=${isoOf(toDay)}`)) as { data?: Array<{ date: string; nav: string }>; meta?: MfMeta };
  if (!json || !Array.isArray(json.data)) throw new Error('Unexpected response');
  const points: NavPoint[] = [];
  for (const row of json.data) {
    const [dd, mm, yyyy] = String(row.date).split('-');
    const v = parseFloat(row.nav);
    if (yyyy && isNum(v) && v > 0) points.push([dayNum(`${yyyy}-${mm}-${dd}`), v]);
  }
  points.sort((a, b) => a[0] - b[0]);
  return { points, meta: json.meta || {} };
}
async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const item = items[next++]; await worker(item); } });
  await Promise.all(lanes);
}
function mergePoints(oldH: string | undefined, fresh: NavPoint[]): string {
  const map = new Map<number, number>();
  if (oldH) for (const [d, v] of decodeCache(oldH)) map.set(d, v);
  for (const [d, v] of fresh) map.set(d, v);
  const floor = todayDay() - HISTORY_DAYS - 60;
  return encodeCache([...map.entries()].filter(([d]) => d >= floor).sort((a, b) => a[0] - b[0]));
}
function seedFromMeta(code: string, meta: MfMeta): FundSeed {
  const name = (meta.scheme_name || `Scheme ${code}`).trim();
  const short = name.replace(/\s*-\s*(direct|regular).*$/i, '').replace(/\s+(fund)\b.*$/i, '').trim() || name;
  const amc = (meta.fund_house || '—').replace(/\s*mutual fund\s*$/i, '').trim();
  const category = categoryOf(`${meta.scheme_category || ''} ${name}`);
  return {
    code, name, short: short.length > 34 ? short.slice(0, 33) + '…' : short, amc, category, sub: meta.scheme_category || '', riskometer: '—', benchmark: '',
    aum: null, er: null, erReg: null, cash: 0, duration: category === 'Debt' ? 2 : null,
    marketCap: { large: 0, mid: 0, small: 0, cash: 0, debt: category === 'Debt' ? 95 : 0, other: 0 }, sectors: {}, holdings: [], metrics: null, tech: null, hist: '', custom: true
  };
}

/* =============================== holdings uploader parsing =============================== */
function parseCSV(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/).find(l => l.trim()) || '';
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c !== ''));
}
const toWeight = (raw: unknown): number | null => {
  if (isNum(raw)) return raw;
  const s = String(raw ?? '').replace(/[%,\s]/g, '');
  if (!s || !/^-?\d*\.?\d+$/.test(s)) return null;
  return parseFloat(s);
};
const FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "Portfolio as on 31-Oct-2026", "October 2026", "31/10/2026" or "2026-10" → "2026-10"; "" when no date is found. */
function monthFromText(text: string): string {
  const s = text.toLowerCase();
  const pad = (n: number) => String(n).padStart(2, '0');
  const byName = (w: string) => (w.length >= 3 ? FULL_MONTHS.findIndex(m => m.startsWith(w)) : -1);
  let m = s.match(/\b(\d{4})-(\d{1,2})(?:-\d{1,2})?\b/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${pad(+m[2])}`;
  m = s.match(/\b(\d{1,2})[\s\-/.]+([a-z]{3,9})[\s\-/.,]+(\d{4})\b/);
  if (m && byName(m[2]) >= 0) return `${m[3]}-${pad(byName(m[2]) + 1)}`;
  m = s.match(/\b([a-z]{3,9})[\s\-/.,']+(\d{4})\b/);
  if (m && byName(m[1]) >= 0) return `${m[2]}-${pad(byName(m[1]) + 1)}`;
  m = s.match(/\b(\d{1,2})[\-/.](\d{1,2})[\-/.](\d{4})\b/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[3]}-${pad(+m[2])}`;
  return '';
}
function rowsFromObjects(list: unknown[], known?: Map<string, string>): Array<HoldingRow & { code?: string; scheme?: string; month?: string }> {
  const out: Array<HoldingRow & { code?: string; scheme?: string; month?: string }> = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const o = it as Record<string, unknown>;
    const pickKey = (re: RegExp) => Object.keys(o).find(k => re.test(k.toLowerCase()));
    const kStock = pickKey(/^(stock|name|company|instrument|security|holding|name of the instrument)$/) || pickKey(/instrument|company|stock|security/);
    const kW = pickKey(/^(weight|pct|percent|allocation)$/) || pickKey(/%|weight|net asset|to nav/);
    const w = kW ? toWeight(o[kW]) : null;
    const stock = kStock ? String(o[kStock] ?? '').trim() : '';
    if (!stock || w == null || /^\s*(sub[\s-]*total|grand[\s-]*total|total)\b/i.test(stock)) continue;
    const kSector = pickKey(/^(sector|industry)$/) || pickKey(/industry|sector/);
    const kIsin = pickKey(/isin/), kCode = pickKey(/scheme.?code|amfi.?code|^code$/), kScheme = pickKey(/scheme.?name|^scheme$|^fund$/), kMonth = pickKey(/month|as.?on|date/);
    const sectorRaw = kSector ? String(o[kSector] ?? '').trim() : '';
    let sector = SECTORS.includes(sectorRaw) || ['Other', 'Cash', 'Debt'].includes(sectorRaw) ? sectorRaw : sectorOf(sectorRaw || stock);
    if (sector === 'Other' && known) sector = known.get(normName(stock)) || sector;
    out.push({
      stock, weight: w, isin: kIsin ? String(o[kIsin] ?? '').trim() || null : null, sector,
      code: kCode ? String(o[kCode] ?? '').trim() : undefined, scheme: kScheme ? String(o[kScheme] ?? '').trim() : undefined, month: kMonth ? String(o[kMonth] ?? '').trim() : undefined
    });
  }
  return out;
}
function parseHoldingsFile(fileName: string, text: string, known?: Map<string, string>): ParsedFile {
  const warnings: string[] = [];
  let context = '';
  let flat: Array<HoldingRow & { code?: string; scheme?: string; month?: string }> = [];
  const isJson = /\.json$/i.test(fileName) || /^\s*[[{]/.test(text);
  if (isJson) {
    const data = JSON.parse(text) as unknown;
    if (Array.isArray(data)) flat = rowsFromObjects(data, known);
    else if (data && typeof data === 'object') {
      const o = data as Record<string, unknown>;
      if (Array.isArray(o.funds)) {
        for (const f of o.funds as Array<Record<string, unknown>>) {
          const code = String(f.scheme_code ?? f.code ?? '');
          const rows = rowsFromObjects(Array.isArray(f.holdings) ? f.holdings : [], known);
          flat.push(...rows.map(r => ({ ...r, code: r.code || code, scheme: r.scheme || String(f.name ?? ''), month: r.month || String(f.month ?? f.as_of ?? '') })));
        }
      } else if (Array.isArray(o.holdings)) {
        const code = String(o.scheme_code ?? o.code ?? '');
        flat = rowsFromObjects(o.holdings, known).map(r => ({ ...r, code: r.code || code, scheme: r.scheme || String(o.scheme_name ?? o.name ?? ''), month: r.month || String(o.month ?? o.as_of ?? '') }));
      } else {
        for (const [k, v] of Object.entries(o)) if (Array.isArray(v)) flat.push(...rowsFromObjects(v, known).map(r => ({ ...r, code: r.code || k })));
      }
    }
  } else {
    const rows = parseCSV(text);
    let hIdx = -1, map: Record<string, number> = {};
    for (let i = 0; i < Math.min(rows.length, 25) && hIdx < 0; i++) {
      const h = rows[i].map(c => c.toLowerCase());
      const find = (re: RegExp) => h.findIndex(c => re.test(c));
      const w = [/% ?(to|of) ?(net ?assets|nav|aum)/, /weight|allocation/, /%/].map(find).find(x => x >= 0) ?? -1;
      const s = find(/instrument|company|issuer|security|stock|holding/) >= 0 ? find(/instrument|company|issuer|security|stock|holding/) : find(/^name$/);
      if (w >= 0 && s >= 0) {
        hIdx = i;
        map = { stock: s, weight: w, isin: find(/isin/), sector: find(/industry|sector/), code: find(/scheme.?code|amfi.?code|^code$/), scheme: find(/scheme.?name|^scheme$|^fund name$/), month: find(/month|as.?on|^date$/) };
      }
    }
    if (hIdx < 0) throw new Error('No header row with a holding name and a % weight column was found.');
    context = rows.slice(0, hIdx).map(r => r.filter(Boolean).join(' ')).join(' | ');
    const objs = rows.slice(hIdx + 1).map(r => {
      const g = (k: string) => (map[k] >= 0 ? r[map[k]] ?? '' : '');
      return { stock: g('stock'), weight: g('weight'), isin: g('isin'), sector: g('sector'), scheme_code: g('code'), scheme_name: g('scheme'), month: g('month') };
    });
    flat = rowsFromObjects(objs, known);
  }
  if (!flat.length) throw new Error('The file has no rows with a numeric weight.');
  const groups = new Map<string, ParsedGroup>();
  for (const r of flat) {
    const key = r.code || r.scheme || 'file';
    const g = groups.get(key) || { key, code: r.code || null, schemeName: r.scheme || '', month: r.month || '', rows: [] };
    g.rows.push({ stock: r.stock, isin: r.isin || null, sector: r.sector, weight: r.weight });
    groups.set(key, g);
  }
  const fileMonth = monthFromText(context + ' ' + fileName.replace(/[_]+/g, ' '));
  for (const g of groups.values()) {
    const maxW = Math.max(...g.rows.map(x => x.weight));
    if (maxW <= 1 && g.rows.reduce((s, x) => s + x.weight, 0) <= 1.5) g.rows = g.rows.map(x => ({ ...x, weight: x.weight * 100 }));
    const total = g.rows.reduce((s, x) => s + x.weight, 0);
    if (total > 140) warnings.push(`${g.schemeName || g.code || 'File'}: weights add up to ${total.toFixed(0)}% – check for subtotal rows.`);
    if (total < 30) warnings.push(`${g.schemeName || g.code || 'File'}: only ${total.toFixed(0)}% of the portfolio is listed.`);
    g.month = monthFromText(g.month) || fileMonth || new Date().toISOString().slice(0, 7);
  }
  return { groups: [...groups.values()], warnings, context };
}

/* =============================== scoring engine =============================== */
function planView(f: Fund, plan: Plan): { er: number | null; m: Metrics; modelled: boolean } {
  if (plan !== 'Regular') return { er: f.er, m: f.live, modelled: false };
  const gap = isNum(f.erReg) && isNum(f.er) ? (f.erReg - f.er) / 100 : REG_GAP[f.category] / 100;
  const sub = (x: number | null) => (isNum(x) ? x - gap : x);
  const m = f.live;
  return { er: isNum(f.erReg) ? f.erReg : isNum(f.er) ? f.er + REG_GAP[f.category] : null, m: { ...m, cagr1: sub(m.cagr1), cagr3: sub(m.cagr3), cagr5: sub(m.cagr5), roll1: sub(m.roll1), alpha: sub(m.alpha) }, modelled: true };
}
function fundamentalsScore(f: Fund, plan: Plan): number {
  const { er, m } = planView(f, plan), debt = f.category === 'Debt';
  const parts: Array<[number, number | null]> = [
    [8, debt ? (isNum(m.sharpe) ? lin(m.sharpe, -0.5, 1) : 0.5) : lin(m.sharpe, 0, 1)],
    [6, debt ? (isNum(m.sortino) ? lin(m.sortino, -0.5, 1.5) : 0.5) : lin(m.sortino, 0, 1.5)],
    [6, debt ? null : lin(m.alpha, -0.02, 0.06)],
    [5, debt ? lin(m.mdd, -0.06, -0.005) : lin(m.mdd, -0.35, -0.08)],
    [6, debt ? lin(er, 1.0, 0.15) : lin(er, 1.8, 0.4)],
    [4, isNum(f.aum) ? lin(Math.log10(Math.max(1, f.aum)), 3, 4.6) : null]
  ];
  let w = 0, s = 0;
  for (const [wt, v] of parts) if (v != null) { w += wt; s += wt * v; }
  return w ? (35 * s) / w : 17.5;
}
function technicalScore(f: Fund): number {
  if (f.category === 'Debt') return 14;
  const base = f.liveTech.trend === 'Bullish' ? 11 : f.liveTech.trend === 'Bearish' ? 3 : 7;
  const r = f.liveTech.rsi;
  return base + (isNum(r) ? 9 * clamp(1 - Math.abs(r - 55) / 25, 0, 1) : 4.5);
}
function policyImpact(f: Fund, keys: string[]): { impact: number; contrib: Contribution[] } {
  const agg = new Map<string, Contribution>();
  let total = 0;
  const add = (label: string, weight: number, score: number, c: number) => {
    const a = agg.get(label) || { sector: label, weight, score: 0, c: 0 };
    a.score += score; a.c += c; agg.set(label, a); total += c;
  };
  for (const k of keys) {
    const p: PolicyDef | undefined = POLICIES[k];
    if (!p) continue;
    for (const s of SECTORS) { const w = f.sectors[s] || 0, sc = p.sectors[s] || 0; if (w && sc) add(s, w, sc, (w / 100) * sc); }
    const cap = p.cap || {};
    for (const c of ['large', 'mid', 'small'] as const) { const w = f.marketCap[c] || 0, sc = cap[c] || 0; if (w && sc) add(c[0].toUpperCase() + c.slice(1) + ' caps', w, sc, (w / 100) * sc); }
    const debtPct = f.category === 'Debt' ? (f.marketCap.debt || Math.max(0, 100 - f.cash)) : f.category === 'Hybrid' ? f.marketCap.debt : 0;
    const dsc = p.sectors.Debt || 0;
    if (debtPct && dsc) { const factor = isNum(f.duration) ? clamp(f.duration / 4, 0, 2) : 0.5; add('Bonds', debtPct, dsc, (debtPct / 100) * dsc * factor); }
  }
  return { impact: clamp(total, -10, 10), contrib: [...agg.values()].sort((a, b) => Math.abs(b.c) - Math.abs(a.c)) };
}
function stockExposure(f: Fund, keys: string[]): Array<HoldingRow & { c: number }> {
  return f.holdings.filter(h => h.sector !== 'Debt' && h.sector !== 'Cash').map(h => {
    let c = 0;
    for (const k of keys) { const p = POLICIES[k]; if (p) c += (h.weight / 100) * (p.sectors[h.sector] || 0); }
    return { ...h, c };
  }).filter(h => Math.abs(h.c) > 1e-9).sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
}
function overlap(a: Fund, b: Fund): { pct: number; common: Common[] } {
  const byIsin = new Map<string, HoldingRow>(), byName = new Map<string, HoldingRow>();
  for (const h of b.holdings) { if (h.isin) byIsin.set(h.isin, h); byName.set(normName(h.stock), h); }
  let total = 0;
  const common: Common[] = [], seen = new Set<HoldingRow>();
  for (const h of a.holdings) {
    if (h.sector === 'Debt' || h.sector === 'Cash') continue;
    const o = (h.isin && byIsin.get(h.isin)) || byName.get(normName(h.stock));
    if (o && !seen.has(o) && o.sector !== 'Debt' && o.sector !== 'Cash') { seen.add(o); total += Math.min(h.weight, o.weight); common.push({ stock: h.stock, a: h.weight, b: o.weight }); }
  }
  return { pct: total, common: common.sort((x, y) => Math.min(y.a, y.b) - Math.min(x.a, x.b)) };
}
function scoreFund(f: Fund, plan: Plan, keys: string[], existing: Fund[], lumpsum: number): Scored {
  const fundamentals = fundamentalsScore(f, plan), technical = technicalScore(f);
  const limited = !f.holdings.length;
  const pol = policyImpact(f, keys);
  const policy = 12.5 + 1.25 * pol.impact;
  let worst: Scored['overlap'] = { pct: 0, with: null, common: [] };
  for (const e of existing) { if (e.code === f.code) continue; const o = overlap(f, e); if (o.pct > worst.pct) worst = { pct: o.pct, with: e, common: o.common }; }
  const ov = limited ? 10 : 20 * clamp(1 - worst.pct / 40, 0, 1);
  const entry: Entry = lumpsum > 0 && f.category !== 'Debt' && isNum(f.liveTech.rsi) && f.liveTech.rsi > 70 ? 'Stagger via STP/SIP' : 'Good to Deploy';
  return { fund: f, parts: { fundamentals, policy, technical, overlap: ov }, total: fundamentals + policy + technical + ov, impact: pol.impact, contrib: pol.contrib, overlap: worst, entry, limited };
}
function reasonsFor(s: Scored, plan: Plan, keys: string[], existing: Fund[]): string[] {
  const f = s.fund, { er, m } = planView(f, plan);
  const out: Array<{ w: number; t: string }> = [];
  const bits: string[] = [];
  if (isNum(m.sharpe)) bits.push(`Sharpe ${num(m.sharpe)}`);
  if (isNum(m.alpha) && f.category !== 'Debt') bits.push(`alpha ${pct(m.alpha, 1, true)}`);
  if (isNum(m.mdd)) bits.push(`3Y max drawdown ${pct(m.mdd)}`);
  out.push({ w: s.parts.fundamentals / 35, t: `${s.parts.fundamentals >= 24 ? 'Strong' : 'Best available'} fundamentals in ${f.category} (${s.parts.fundamentals.toFixed(0)}/35): ${bits.join(', ') || 'limited history'}.` });
  if (keys.length) {
    const top = s.contrib.find(c => Math.sign(c.c) === Math.sign(s.impact));
    const label = top ? `${top.weight.toFixed(0)}% in ${top.sector}` : 'its sector mix';
    out.push({
      w: Math.abs(s.impact) / 6 + (s.impact > 0 ? 0.2 : 0),
      t: s.impact >= 0.5 ? `Policy tailwind ${signed(s.impact)}/10 under your active scenarios, led by ${label}.`
        : s.impact <= -0.5 ? `Policy headwind ${signed(s.impact)}/10 (${label}), but it still ranks first in ${f.category}.`
          : `Policy-neutral (${signed(s.impact)}/10) under your active scenarios.`
    });
  }
  out.push({ w: s.parts.technical / 20, t: f.category === 'Debt' ? 'Accrual-driven NAV, so timing matters less: deploy as planned.' : `Trend ${f.liveTech.trend.toLowerCase()} with RSI ${num(f.liveTech.rsi, 0)}: ${s.entry === 'Good to Deploy' ? 'fine to deploy now.' : 'overbought, so stagger the lumpsum via STP/SIP.'}` });
  out.push(existing.length
    ? { w: s.parts.overlap / 20, t: s.limited ? 'No holdings data yet – upload its monthly portfolio for an overlap check.' : s.overlap.pct < 1 ? 'No top-10 overlap with your existing funds, so it adds real diversification.' : `Only ${s.overlap.pct.toFixed(1)}% top-10 overlap with ${s.overlap.with ? s.overlap.with.short : 'your funds'}.` }
    : { w: 0.5, t: 'No existing funds selected – add them in the goal wizard for an overlap check.' });
  if (isNum(er)) out.push({ w: (lin(er, 1.6, 0.3) ?? 0) * 0.9, t: `Low running cost: ${num(er)}% expense ratio (${plan}${plan === 'Regular' ? ', modelled' : ''}).` });
  if (isNum(m.roll1)) out.push({ w: 0.45, t: `1-year rolling returns averaged ${pct(m.roll1)} over the last 3 years.` });
  return out.sort((a, b) => b.w - a.w).slice(0, 3).map(x => x.t);
}
function allocate(picks: Pick[], total: number, step: number, field: 'sip' | 'lump') {
  let used = 0;
  for (const p of picks) { p[field] = Math.floor((total * p.weight) / step) * step; used += p[field]; }
  if (picks.length) { const big = picks.reduce((a, b) => (b.weight > a.weight ? b : a)); big[field] += total - used; }
}
function buildBasket(funds: Fund[], profile: Profile, plan: Plan) {
  const risk: RiskProfile = profile.horizon < 3 ? 'Conservative' : profile.risk;
  const owned = new Set(profile.existing);
  const existing = funds.filter(f => owned.has(f.code));
  const keys = profile.policies.filter(k => POLICIES[k]);
  const scored = funds.map(f => scoreFund(f, plan, keys, existing, profile.lumpsum));
  const picks: Pick[] = [];
  const notes: string[] = [];
  for (const [cat, w] of Object.entries(TEMPLATES[risk]) as Array<[Category, number]>) {
    const inCat = scored.filter(s => s.fund.category === cat && !owned.has(s.fund.code));
    const filtered = inCat.filter(s => (!profile.amcs.length || profile.amcs.includes(s.fund.amc)) && (!isNum(planView(s.fund, plan).er) || (planView(s.fund, plan).er as number) <= profile.maxEr));
    const pool = (filtered.length ? filtered : inCat).sort((a, b) => b.total - a.total);
    if (!filtered.length && inCat.length) notes.push(`No ${cat} fund met your AMC / expense-ratio filters, so the best overall ${cat} fund was used.`);
    if (pool.length) picks.push({ ...pool[0], category: cat, weight: w, sip: 0, lump: 0, reasons: [], runnerUp: pool[1] || null, cagr: 0 });
  }
  const W = picks.reduce((s, p) => s + p.weight, 0) || 1;
  for (const p of picks) p.weight = p.weight / W;
  allocate(picks, profile.sip, 100, 'sip');
  allocate(picks, profile.lumpsum, 1000, 'lump');
  for (const p of picks) {
    p.reasons = reasonsFor(p, plan, keys, existing);
    const { m } = planView(p.fund, plan);
    p.cagr = m.cagr5 ?? m.cagr3 ?? m.cagr1 ?? 0;
  }
  const blended = picks.reduce((s, p) => s + p.weight * p.cagr, 0);
  const planning = picks.reduce((s, p) => s + p.weight * PLANNING_RETURN[p.category], 0);
  return { risk, downgraded: risk !== profile.risk, picks, scored, blended, planning, keys, existing, notes };
}
function futureValue(sip: number, lump: number, rate: number, years: number) {
  const n = Math.round(years * 12), i = Math.pow(1 + rate, 1 / 12) - 1;
  const fvSip = i === 0 ? sip * n : sip * ((Math.pow(1 + i, n) - 1) / i) * (1 + i);
  return { invested: sip * n + lump, value: fvSip + lump * Math.pow(1 + rate, years) };
}
function requiredSip(target: number, lump: number, rate: number, years: number) {
  const n = Math.round(years * 12), i = Math.pow(1 + rate, 1 / 12) - 1;
  const gap = target - lump * Math.pow(1 + rate, years);
  if (gap <= 0) return 0;
  return i === 0 ? gap / n : gap / (((Math.pow(1 + i, n) - 1) / i) * (1 + i));
}

/* =============================== small UI pieces =============================== */
function Card({ title, icon: Icon, right, children, className }: { title?: string; icon?: typeof House; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-2xl border border-slate-200 bg-white shadow-sm', className)}>
      {(title || right) && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-2 pt-4">
          {Icon && <Icon size={16} className="text-slate-500" aria-hidden="true" />}
          {title && <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</h3>}
          {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
        </div>
      )}
      <div className="px-4 pb-4 pt-1">{children}</div>
    </section>
  );
}
type Tone = 'pos' | 'neg' | 'warn' | 'info' | 'neutral' | 'dark';
function Badge({ tone = 'neutral', icon: Icon, children }: { tone?: Tone; icon?: typeof House; children: ReactNode }) {
  const tones: Record<Tone, string> = {
    pos: 'bg-emerald-50 text-emerald-700 ring-emerald-200', neg: 'bg-red-50 text-red-700 ring-red-200', warn: 'bg-amber-50 text-amber-800 ring-amber-200',
    info: 'bg-blue-50 text-blue-700 ring-blue-200', neutral: 'bg-slate-100 text-slate-700 ring-slate-200', dark: 'bg-slate-900 text-white ring-slate-900'
  };
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset', tones[tone])}>{Icon && <Icon size={12} aria-hidden="true" />}{children}</span>;
}
const TrendBadge = ({ trend }: { trend: Trend }) => <Badge tone={trend === 'Bullish' ? 'pos' : trend === 'Bearish' ? 'neg' : 'warn'} icon={trend === 'Bullish' ? TrendingUp : trend === 'Bearish' ? TrendingDown : Activity}>{trend}</Badge>;
const EntryBadge = ({ entry }: { entry: Entry }) => <Badge tone={entry === 'Good to Deploy' ? 'pos' : 'warn'} icon={entry === 'Good to Deploy' ? CircleCheck : Clock}>{entry}</Badge>;
function RiskBadge({ value }: { value: string }) {
  const tone: Tone = /very high/i.test(value) ? 'neg' : /high/i.test(value) ? 'warn' : /moderate/i.test(value) ? 'info' : value === '—' ? 'neutral' : 'pos';
  return <Badge tone={tone} icon={ShieldCheck}>{value === '—' ? 'Risk n/a' : value}</Badge>;
}
function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cx('shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors', active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 active:bg-slate-100')}>{children}</button>
  );
}
function Segmented<T extends string>({ options, value, onChange }: { options: T[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-xl bg-slate-100 p-1" role="group">
      {options.map(o => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}
          className={cx('rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors', value === o ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600')}>{o}</button>
      ))}
    </div>
  );
}
function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'pos' | 'neg' }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 px-3 py-2.5">
      <div className="truncate text-xs text-slate-500">{label}</div>
      <div className={cx('mt-0.5 truncate text-base font-bold tabular-nums', tone === 'pos' ? 'text-emerald-700' : tone === 'neg' ? 'text-red-700' : 'text-slate-900')}>{value}</div>
      {sub && <div className="truncate text-xs text-slate-500">{sub}</div>}
    </div>
  );
}
function ScoreBar({ parts }: { parts: Scored['parts'] }) {
  const segs = [
    { k: 'fundamentals' as const, label: 'Fundamentals', max: 35, color: '#1e3a8a' },
    { k: 'policy' as const, label: 'Policy', max: 25, color: '#257de0' },
    { k: 'technical' as const, label: 'Technicals', max: 20, color: '#00b894' },
    { k: 'overlap' as const, label: 'Low overlap', max: 20, color: '#f2a600' }
  ];
  return (
    <div>
      <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-slate-100" role="img" aria-label="100-point score breakdown">
        {segs.map(s => (
          <div key={s.k} className="relative h-full bg-slate-200" style={{ flexGrow: s.max, flexBasis: 0 }} title={`${s.label}: ${parts[s.k].toFixed(1)} / ${s.max}`}>
            <div className="absolute inset-y-0 left-0" style={{ width: `${(100 * parts[s.k]) / s.max}%`, background: s.color }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-slate-600">
        {segs.map(s => (
          <span key={s.k} className="flex min-w-0 items-center gap-1.5"><span className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: s.color }} /><span className="truncate">{s.label}</span><b className="ml-auto tabular-nums text-slate-800">{parts[s.k].toFixed(0)}/{s.max}</b></span>
        ))}
      </div>
    </div>
  );
}
function RsiGauge({ value }: { value: number | null }) {
  const v = isNum(value) ? clamp(value, 0, 100) : null;
  const arc = (a0: number, a1: number) => {
    const p = (a: number) => [90 + 70 * Math.cos(Math.PI * (1 - a / 100)), 86 - 70 * Math.sin(Math.PI * (1 - a / 100))];
    const [x0, y0] = p(a0), [x1, y1] = p(a1);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)} A70 70 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  };
  const ang = v == null ? 0 : Math.PI * (1 - v / 100);
  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 180 100" className="w-44 max-w-full" role="img" aria-label={`RSI 14: ${v == null ? 'not available' : v.toFixed(0)}`}>
        <path d={arc(0, 30)} stroke="#a7f3d0" strokeWidth="14" fill="none" />
        <path d={arc(30, 70)} stroke="#e2e8f0" strokeWidth="14" fill="none" />
        <path d={arc(70, 100)} stroke="#fecaca" strokeWidth="14" fill="none" />
        {v != null && <line x1="90" y1="86" x2={(90 + 58 * Math.cos(ang)).toFixed(1)} y2={(86 - 58 * Math.sin(ang)).toFixed(1)} stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />}
        <circle cx="90" cy="86" r="5" fill="#0f172a" />
      </svg>
      <div className="-mt-1 text-2xl font-bold tabular-nums">{v == null ? '—' : v.toFixed(0)}</div>
      <div className={cx('text-xs font-semibold', v != null && v >= 70 ? 'text-red-700' : v != null && v <= 30 ? 'text-emerald-700' : 'text-slate-500')}>RSI (14) · {v == null ? 'n/a' : v >= 70 ? 'Overbought' : v <= 30 ? 'Oversold' : 'Neutral zone'}</div>
    </div>
  );
}
interface TipItem { name?: string; value?: number | string; color?: string; fill?: string; stroke?: string; dataKey?: string; payload?: { fill?: string } }
function ChartTip({ active, payload, label, fmt, labelFmt }: { active?: boolean; payload?: TipItem[]; label?: string | number; fmt?: (v: number) => string; labelFmt?: (l: string) => string }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow-lg">
      {label != null && label !== '' && <div className="mb-1 text-slate-300">{labelFmt ? labelFmt(String(label)) : String(label)}</div>}
      {payload.filter(p => p.value != null).map((p, i) => (
        <div key={`${p.dataKey ?? ''}${i}`} className="flex items-center gap-2"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: p.color || p.fill || p.stroke || (p.payload && p.payload.fill) }} />{p.name}: <b>{fmt && typeof p.value === 'number' ? fmt(p.value) : String(p.value)}</b></div>
      ))}
    </div>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <div className="py-8 text-center text-sm text-slate-500">{children}</div>;
function SheetHeader({ title, onClose, back, right }: { title: string; onClose: () => void; back?: boolean; right?: ReactNode }) {
  return (
    <div className="pt-safe sticky top-0 z-10 bg-[#090D16] text-white">
      <div className="flex h-14 items-center gap-2 px-2">
        <button type="button" onClick={onClose} className="rounded-full p-2 active:bg-white/10" aria-label={back ? 'Back' : 'Close'}>{back ? <ChevronLeft size={22} /> : <X size={22} />}</button>
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h2>
        {right}
      </div>
    </div>
  );
}
function PolicyChips({ active, onToggle }: { active: string[]; onToggle: (k: string) => void }) {
  return (
    <div className="space-y-3">
      {(['domestic', 'global'] as const).map(g => (
        <div key={g}>
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{g === 'domestic' ? <Landmark size={13} /> : <Globe size={13} />}{g === 'domestic' ? 'Domestic' : 'Foreign / global'}</div>
          <div className="flex flex-wrap gap-1.5">{Object.entries(POLICIES).filter(([, p]) => p.group === g).map(([k, p]) => <Chip key={k} active={active.includes(k)} onClick={() => onToggle(k)}>{p.label}</Chip>)}</div>
        </div>
      ))}
    </div>
  );
}
function togglePolicy(list: string[], k: string): string[] {
  let a = list.includes(k) ? list.filter(x => x !== k) : [...list, k];
  if (OPPOSITE[k] && a.includes(k)) a = a.filter(x => x !== OPPOSITE[k]);
  return a;
}
/* =============================== wizard =============================== */
function Wizard({ profile, funds, step, setStep, onSave, onClose }: { profile: Profile; funds: Fund[]; step: number; setStep: (n: number) => void; onSave: (p: Profile) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<Profile>(profile);
  const [q, setQ] = useState('');
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setDraft(d => ({ ...d, [k]: v }));
  const amcs = useMemo(() => [...new Set(funds.map(f => f.amc))].sort(), [funds]);
  const steps = ['Goal', 'Investment', 'Criteria'];
  const numberInput = (label: string, k: 'target' | 'sip' | 'lumpsum', stepBy: number) => (
    <label className="block text-xs font-semibold text-slate-600">{label}
      <div className="relative mt-1">
        <IndianRupee size={15} className="absolute left-3 top-3 text-slate-400" aria-hidden="true" />
        <input type="number" inputMode="numeric" min={0} step={stepBy} value={draft[k]} onChange={e => set(k, Math.max(0, Math.round(Number(e.target.value) || 0)))}
          className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-base font-semibold tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
      </div>
      <span className="mt-1 block font-normal text-slate-500">{inrShort(draft[k])}</span>
    </label>
  );
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-slate-50">
      <SheetHeader title="Goal & criteria" onClose={step > 0 ? () => setStep(step - 1) : onClose} back={step > 0} />
      <div className="flex gap-2 px-4 pt-3">
        {steps.map((s, i) => (
          <div key={s} className="flex-1">
            <div className={cx('h-1.5 rounded-full', i <= step ? 'bg-blue-600' : 'bg-slate-200')} />
            <div className={cx('mt-1 text-xs font-semibold', i === step ? 'text-slate-900' : 'text-slate-400')}>{i + 1}. {s}</div>
          </div>
        ))}
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {step === 0 && <>
          <div>
            <div className="mb-2 text-sm font-semibold text-slate-800">What are you investing for?</div>
            <div className="grid grid-cols-2 gap-2">
              {GOALS.map(g => (
                <button key={g.id} type="button" onClick={() => { set('goal', g.id); if (g.id === 'emergency') set('horizon', Math.min(draft.horizon, 2)); }}
                  className={cx('flex items-center gap-2 rounded-xl border p-3 text-left text-sm font-semibold', draft.goal === g.id ? 'border-blue-600 bg-blue-50 text-blue-900' : 'border-slate-200 bg-white text-slate-700')}>
                  <g.icon size={18} aria-hidden="true" />{g.label}
                </button>
              ))}
            </div>
          </div>
          {numberInput('Target amount', 'target', 100000)}
          <label className="block text-xs font-semibold text-slate-600">
            <span className="flex justify-between">Time horizon <b className="text-slate-900">{draft.horizon} years</b></span>
            <input type="range" min={1} max={25} value={draft.horizon} onChange={e => set('horizon', Number(e.target.value))} className="mt-3 w-full accent-blue-600" aria-label="Time horizon in years" />
            <span className="flex justify-between font-normal text-slate-400"><span>1</span><span>25</span></span>
          </label>
          {draft.horizon < 3 && <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900"><TriangleAlert size={16} className="shrink-0" />Under 3 years, the basket is built as Conservative whatever risk level you pick.</p>}
        </>}
        {step === 1 && <>
          <div className="grid grid-cols-2 gap-3">{numberInput('Monthly SIP', 'sip', 500)}{numberInput('Lumpsum now', 'lumpsum', 10000)}</div>
          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-800">Funds you already hold</div>
            <p className="mb-2 text-xs text-slate-500">Used to avoid overlap. They are left out of new picks.</p>
            <div className="relative mb-2">
              <Search size={15} className="absolute left-3 top-3 text-slate-400" aria-hidden="true" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search your funds" aria-label="Search funds"
                className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
              {funds.filter(f => !q || `${f.name} ${f.amc}`.toLowerCase().includes(q.toLowerCase())).map(f => (
                <label key={f.code} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={draft.existing.includes(f.code)}
                    onChange={() => set('existing', draft.existing.includes(f.code) ? draft.existing.filter(c => c !== f.code) : [...draft.existing, f.code])} />
                  <span className="min-w-0 flex-1 truncate">{f.short}</span><span className="shrink-0 text-xs text-slate-500">{f.category}</span>
                </label>
              ))}
            </div>
          </div>
        </>}
        {step === 2 && <>
          <div>
            <div className="mb-2 text-sm font-semibold text-slate-800">Risk profile</div>
            <div className="space-y-2">
              {RISK_PROFILES.map(r => (
                <button key={r} type="button" onClick={() => set('risk', r)}
                  className={cx('w-full rounded-xl border p-3 text-left', draft.risk === r ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white')}>
                  <div className="text-sm font-semibold text-slate-900">{r}</div>
                  <div className="text-xs text-slate-500">{Object.entries(TEMPLATES[r]).map(([c, w]) => `${c} ${w}%`).join(' · ')}</div>
                </button>
              ))}
            </div>
          </div>
          <label className="block text-xs font-semibold text-slate-600">
            <span className="flex justify-between">Maximum expense ratio <b className="text-slate-900">{draft.maxEr.toFixed(2)}%</b></span>
            <input type="range" min={0.3} max={2.5} step={0.05} value={draft.maxEr} onChange={e => set('maxEr', Number(e.target.value))} className="mt-3 w-full accent-blue-600" aria-label="Maximum expense ratio" />
          </label>
          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-800">Preferred AMCs <span className="font-normal text-slate-500">(optional)</span></div>
            <div className="flex flex-wrap gap-1.5">{amcs.map(a => <Chip key={a} active={draft.amcs.includes(a)} onClick={() => set('amcs', draft.amcs.includes(a) ? draft.amcs.filter(x => x !== a) : [...draft.amcs, a])}>{a}</Chip>)}</div>
          </div>
          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-800">Your policy view</div>
            <PolicyChips active={draft.policies} onToggle={k => set('policies', togglePolicy(draft.policies, k))} />
          </div>
        </>}
      </div>
      <div className="pb-safe border-t border-slate-200 bg-white">
        <div className="flex gap-2 p-3">
          {step > 0 && <button type="button" onClick={() => setStep(step - 1)} className="flex-1 rounded-xl border border-slate-300 py-3 text-sm font-semibold text-slate-700">Back</button>}
          {step < 2
            ? <button type="button" onClick={() => setStep(step + 1)} className="flex-[2] rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white active:bg-blue-700">Next</button>
            : <button type="button" onClick={() => onSave({ ...draft, done: true })} className="flex-[2] rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white active:bg-emerald-700">Save &amp; build my basket</button>}
        </div>
      </div>
    </div>
  );
}

/* =============================== home: advisor =============================== */
function HomeTab({ profile, basket, plan, onEdit, onOpen }: { profile: Profile; basket: ReturnType<typeof buildBasket>; plan: Plan; onEdit: () => void; onOpen: (code: string) => void }) {
  const goal = GOALS.find(g => g.id === profile.goal) || GOALS[0];
  const proj = futureValue(profile.sip, profile.lumpsum, basket.planning, profile.horizon);
  const need = requiredSip(profile.target, profile.lumpsum, basket.planning, profile.horizon);
  const onTrack = proj.value >= profile.target;
  const donut = basket.picks.map(p => ({ name: p.category, value: Math.round(p.weight * 1000) / 10 }));
  const horizons = [5, 10, 15].map(y => ({ name: `${y}Y`, ...futureValue(profile.sip, profile.lumpsum, basket.blended, y) }));
  const chart = horizons.map(h => ({ name: h.name, Invested: Math.round(h.invested), Gains: Math.max(0, Math.round(h.value - h.invested)) }));
  return (
    <div className="space-y-4">
      <Card title="My goal" icon={Target} right={<button type="button" onClick={onEdit} className="flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 active:bg-slate-200"><SlidersHorizontal size={13} />Edit</button>}>
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><goal.icon size={22} /></div>
          <div className="min-w-0">
            <div className="text-base font-bold text-slate-900">{goal.label}: {inrShort(profile.target)} in {profile.horizon} yrs</div>
            <div className="text-xs text-slate-500">{inr(profile.sip)}/month + {inrShort(profile.lumpsum)} now · {basket.risk}{basket.downgraded ? ' (auto, short horizon)' : ''} · {plan}</div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Stat label="Projected corpus" value={inrShort(proj.value)} sub={`at ${pct(basket.planning)} a year`} tone={onTrack ? 'pos' : 'neg'} />
          <Stat label={onTrack ? 'Status' : 'SIP needed'} value={onTrack ? 'On track' : inr(Math.ceil(need / 100) * 100)} sub={onTrack ? `${inrShort(proj.value - profile.target)} ahead` : `${inr(Math.ceil((need - profile.sip) / 100) * 100)}/mo more`} tone={onTrack ? 'pos' : 'neg'} />
        </div>
        <p className="mt-2 text-xs text-slate-500">Planning return uses long-run category assumptions (large cap 11%, flexi 12%, mid 13%, small 14%, hybrid 9.5%, debt 7%), not recent returns.</p>
      </Card>
      <Card title="Recommended basket" icon={Sparkles} right={<span className="text-xs text-slate-500">{basket.picks.length} funds</span>}>
        {basket.picks.length ? (
          <div className="space-y-3">
            {basket.picks.map(p => (
              <article key={p.fund.code} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: CAT_COLOR[p.category] }} />
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{p.category} · {(p.weight * 100).toFixed(0)}%</span>
                  <EntryBadge entry={p.entry} />
                </div>
                <button type="button" onClick={() => onOpen(p.fund.code)} className="mt-1 flex w-full items-center gap-1 text-left">
                  <span className="min-w-0 flex-1 truncate text-base font-bold text-slate-900">{p.fund.short}</span><ChevronRight size={18} className="text-slate-400" />
                </button>
                <div className="text-xs text-slate-500">{p.fund.amc}{p.runnerUp ? ` · runner-up ${p.runnerUp.fund.short} (${p.runnerUp.total.toFixed(0)})` : ''}</div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <div><div className="text-xs text-slate-500">SIP / month</div><div className="text-base font-bold tabular-nums">{inr(p.sip)}</div></div>
                  <div><div className="text-xs text-slate-500">Lumpsum</div><div className="text-base font-bold tabular-nums">{inr(p.lump)}</div></div>
                  <div className="text-right"><div className="text-xs text-slate-500">Score</div><div className="text-base font-bold tabular-nums text-blue-700">{p.total.toFixed(0)}<span className="text-xs text-slate-400">/100</span></div></div>
                </div>
                <div className="mt-2"><ScoreBar parts={p.parts} /></div>
                <ul className="mt-2 space-y-1">{p.reasons.map((r, i) => <li key={i} className="flex gap-2 text-sm text-slate-700"><CircleCheck size={15} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />{r}</li>)}</ul>
                {p.entry !== 'Good to Deploy' && p.lump > 0 && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Stagger plan: park {inr(p.lump)} in a liquid fund and move about {inr(Math.round(p.lump / 6 / 100) * 100)} a month over 6 months.</p>}
              </article>
            ))}
            {basket.notes.map((n, i) => <p key={i} className="text-xs text-amber-800">{n}</p>)}
            <p className="text-xs text-slate-500">Score = Fundamentals 35 + Policy fit 25 + Technical entry 20 + Low overlap 20. Funds you already hold are excluded.</p>
          </div>
        ) : <Empty>No funds match this profile&apos;s categories.</Empty>}
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Category allocation" icon={Layers}>
          <div className="mx-auto h-44 w-44">
            <ResponsiveContainer width="100%" height={176}>
              <PieChart>
                <Pie data={donut} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} paddingAngle={2}>{donut.map(d => <Cell key={d.name} fill={CAT_COLOR[d.name as Category]} />)}</Pie>
                <Tooltip content={<ChartTip fmt={v => `${v}%`} />} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-2 space-y-1.5 text-sm">{basket.picks.map(p => <li key={p.category} className="flex items-center gap-2"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: CAT_COLOR[p.category] }} />{p.category}<span className="ml-auto text-xs tabular-nums text-slate-500">{inr(p.sip)}/mo</span><b className="w-10 text-right tabular-nums">{(p.weight * 100).toFixed(0)}%</b></li>)}</ul>
        </Card>
        <Card title="Projected wealth" icon={TrendingUp} right={<Badge tone="info">Blended CAGR {pct(basket.blended)}</Badge>}>
          <div className="grid grid-cols-3 gap-2">{horizons.map(h => <div key={h.name} className="rounded-xl bg-slate-50 px-2 py-2"><div className="text-xs font-semibold text-slate-500">{h.name}</div><div className="text-sm font-bold tabular-nums">{inrShort(h.value)}</div><div className="text-[11px] text-slate-500">Inv {inrShort(h.invested)}</div></div>)}</div>
          <div className="mt-3 h-36">
            <ResponsiveContainer width="100%" height={144}>
              <BarChart data={chart} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={(v: number) => inrShort(v)} tick={{ fontSize: 10 }} width={58} />
                <Tooltip content={<ChartTip fmt={v => inr(v)} />} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Invested" stackId="a" fill="#94a3b8" />
                <Bar dataKey="Gains" stackId="a" fill={POS} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-xs text-slate-500">Uses each pick&apos;s 5-yr CAGR (3-yr if shorter). Past returns are not a forecast.</p>
        </Card>
      </div>
    </div>
  );
}

/* =============================== screener =============================== */
function ScreenerTab({ funds, scoredMap, plan, setPlan, compare, setCompare, onOpen, onCompare, onAdd }: {
  funds: Fund[]; scoredMap: Record<string, Scored>; plan: Plan; setPlan: (p: Plan) => void; compare: string[]; setCompare: (c: string[]) => void;
  onOpen: (code: string) => void; onCompare: () => void; onAdd: () => void;
}) {
  const [q, setQ] = useState('');
  const [cats, setCats] = useState<Category[]>([]);
  const [amcs, setAmcs] = useState<string[]>([]);
  const [risks, setRisks] = useState<string[]>([]);
  const [sort, setSort] = useState('score');
  const [warn, setWarn] = useState('');
  const allAmcs = useMemo(() => [...new Set(funds.map(f => f.amc))].sort(), [funds]);
  const allRisks = useMemo(() => [...new Set(funds.map(f => f.riskometer).filter(r => r !== '—'))], [funds]);
  const sorters: Record<string, (f: Fund) => number | string> = {
    score: f => -(scoredMap[f.code]?.total ?? 0), er: f => planView(f, plan).er ?? 99, aum: f => -(f.aum ?? 0), c3: f => -(planView(f, plan).m.cagr3 ?? -9), sharpe: f => -(f.live.sharpe ?? -9), name: f => f.short
  };
  const list = funds.filter(f => (!cats.length || cats.includes(f.category)) && (!amcs.length || amcs.includes(f.amc)) && (!risks.length || risks.includes(f.riskometer)) && (!q || `${f.name} ${f.amc}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => { const x = sorters[sort](a), y = sorters[sort](b); return typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y); });
  const tog = <T,>(arr: T[], set: (v: T[]) => void, v: T) => set(arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);
  const toggleCmp = (code: string) => {
    setWarn('');
    if (compare.includes(code)) setCompare(compare.filter(c => c !== code));
    else if (compare.length >= 3) setWarn('Compare up to 3 funds – remove one first.');
    else setCompare([...compare, code]);
  };
  return (
    <div className="space-y-3">
      <div className="relative">
        <Search size={16} className="absolute left-3 top-3 text-slate-400" aria-hidden="true" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search fund or AMC" aria-label="Search funds" className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
      </div>
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">{CATEGORIES.map(c => <Chip key={c} active={cats.includes(c)} onClick={() => tog(cats, setCats, c)}>{c}</Chip>)}</div>
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">{allAmcs.map(a => <Chip key={a} active={amcs.includes(a)} onClick={() => tog(amcs, setAmcs, a)}>{a}</Chip>)}</div>
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">{allRisks.map(r => <Chip key={r} active={risks.includes(r)} onClick={() => tog(risks, setRisks, r)}>{r}</Chip>)}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<Plan> options={['Direct', 'Regular']} value={plan} onChange={setPlan} />
        <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort" className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700">
          <option value="score">Sort: score</option><option value="er">Expense ratio</option><option value="aum">AUM</option><option value="c3">3Y CAGR</option><option value="sharpe">Sharpe</option><option value="name">Name</option>
        </select>
        <button type="button" onClick={onAdd} className="ml-auto flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white active:bg-blue-700"><Plus size={14} />Add any fund</button>
      </div>
      {plan === 'Regular' && <p className="text-xs text-amber-800">Regular-plan figures are modelled from Direct data minus the expense gap.</p>}
      <Card title={`${list.length} schemes`} icon={Filter} right={<span className={cx('text-xs', warn ? 'font-semibold text-red-700' : 'text-slate-500')}>{warn || `Compare ${compare.length}/3`}</span>}>
        <div className="divide-y divide-slate-100">
          {list.map(f => {
            const pv = planView(f, plan);
            return (
              <div key={f.code} className="flex items-center gap-3 py-2.5">
                <label className="-m-2 shrink-0 p-2"><input type="checkbox" checked={compare.includes(f.code)} onChange={() => toggleCmp(f.code)} aria-label={`Compare ${f.short}`} className="h-5 w-5 accent-blue-600" /></label>
                <button type="button" onClick={() => onOpen(f.code)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-center gap-2"><span className="truncate text-sm font-semibold">{f.short}</span>{f.custom && <Badge tone="info">Added</Badge>}</div>
                  <div className="truncate text-xs text-slate-500">{f.amc} · {f.category} · ER {num(pv.er)}% · 3Y {pct(pv.m.cagr3)} · Sharpe {num(f.live.sharpe)}</div>
                  <div className="mt-1 flex flex-wrap gap-1"><RiskBadge value={f.riskometer} /><TrendBadge trend={f.liveTech.trend} /></div>
                </button>
                <div className="w-10 text-right"><div className="text-base font-bold tabular-nums text-blue-700">{scoredMap[f.code] ? scoredMap[f.code].total.toFixed(0) : '—'}</div><div className="text-[10px] text-slate-400">score</div></div>
              </div>
            );
          })}
          {!list.length && <Empty>No schemes match these filters.</Empty>}
        </div>
      </Card>
      {compare.length > 0 && (
        <button type="button" onClick={onCompare} className="sticky bottom-24 z-10 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-3 text-sm font-semibold text-white shadow-lg active:bg-slate-800">
          <GitCompare size={16} />Compare {compare.length} fund{compare.length > 1 ? 's' : ''}
        </button>
      )}
    </div>
  );
}
function CompareSheet({ funds, scoredMap, plan, onClose, onOpen }: { funds: Fund[]; scoredMap: Record<string, Scored>; plan: Plan; onClose: () => void; onOpen: (code: string) => void }) {
  const rows: Array<[string, (f: Fund) => number | string | null, 'hi' | 'lo' | null, ((v: number) => string) | null]> = [
    ['Category', f => f.category, null, null], ['Riskometer', f => f.riskometer, null, null], ['AUM', f => f.aum, null, v => crore(v)],
    ['Expense ratio', f => planView(f, plan).er, 'lo', v => `${num(v)}%`], ['1Y CAGR', f => planView(f, plan).m.cagr1, 'hi', v => pct(v)], ['3Y CAGR', f => planView(f, plan).m.cagr3, 'hi', v => pct(v)],
    ['5Y CAGR', f => planView(f, plan).m.cagr5, 'hi', v => pct(v)], ['Rolling 1Y avg', f => planView(f, plan).m.roll1, 'hi', v => pct(v)], ['Alpha', f => planView(f, plan).m.alpha, 'hi', v => pct(v, 1, true)],
    ['Beta', f => f.live.beta, null, v => num(v)], ['Sharpe', f => f.live.sharpe, 'hi', v => num(v)], ['Sortino', f => f.live.sortino, 'hi', v => num(v)], ['Std deviation', f => f.live.sd, 'lo', v => pct(v)],
    ['Max drawdown', f => f.live.mdd, 'hi', v => pct(v)], ['Trend', f => f.liveTech.trend, null, null], ['RSI (14)', f => f.liveTech.rsi, null, v => num(v, 0)], ['Score /100', f => scoredMap[f.code]?.total ?? null, 'hi', v => num(v, 0)]
  ];
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-slate-50">
      <SheetHeader title="Compare funds" onClose={onClose} />
      <div className="flex-1 overflow-auto p-3">
        <table className="w-full min-w-[22rem] border-separate border-spacing-0 rounded-xl bg-white text-sm shadow-sm">
          <thead><tr>
            <th className="sticky left-0 top-0 z-10 rounded-tl-xl bg-slate-100 px-3 py-2 text-left text-xs font-semibold text-slate-500">Metric</th>
            {funds.map((f, i) => <th key={f.code} className="bg-slate-100 px-3 py-2 text-right text-xs font-semibold text-slate-700"><button type="button" onClick={() => onOpen(f.code)} className="text-right"><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: SERIES[i] }} />{f.short}</button></th>)}
          </tr></thead>
          <tbody>
            {rows.map(([label, get, dir, fmt]) => {
              const vals = funds.map(get), nums = vals.map(v => (isNum(v) ? v : null)), valid = nums.filter(isNum);
              const best = dir && valid.length > 1 ? (dir === 'hi' ? Math.max(...valid) : Math.min(...valid)) : null;
              return (
                <tr key={label}>
                  <td className="sticky left-0 border-t border-slate-100 bg-white px-3 py-2 text-xs font-medium text-slate-600">{label}</td>
                  {vals.map((v, i) => <td key={i} className="border-t border-slate-100 px-3 py-2 text-right tabular-nums">{nums[i] != null && nums[i] === best ? <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">{fmt ? fmt(v as number) : v}</span> : fmt && isNum(v) ? fmt(v) : v == null ? '—' : String(v)}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">Best value in each row is highlighted where better is clear.</p>
      </div>
    </div>
  );
}
function AddFundSheet({ onClose, onAdd, existingCodes }: { onClose: () => void; onAdd: (code: string, name: string) => Promise<void>; existingCodes: string[] }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Array<{ schemeCode: number | string; schemeName: string }>>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'adding'>('idle');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const term = q.trim();
    if (term.length < 3) { setResults([]); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      setState('loading');
      try {
        const data = (await withRetry(() => getJSON(`${MFAPI}/mf/search?q=${encodeURIComponent(term)}`, 12000), 2)) as Array<{ schemeCode: number | string; schemeName: string }>;
        if (!cancelled) { setResults(Array.isArray(data) ? data.slice(0, 40) : []); setState('idle'); }
      } catch {
        if (!cancelled) { setState('error'); setMsg('Search needs an internet connection.'); }
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-slate-50">
      <SheetHeader title="Add any fund" onClose={onClose} />
      <div className="p-4">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-3 text-slate-400" aria-hidden="true" />
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. Axis Bluechip Direct Growth" aria-label="Search all AMFI schemes"
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <p className="mt-2 text-xs text-slate-500">Searches every AMFI scheme on MFapi.in. Pick the Direct Growth option for a fair comparison. Added funds get live NAVs; upload their monthly portfolio in Holdings for overlap and policy scores.</p>
        {state === 'loading' && <p className="mt-3 text-sm text-slate-500">Searching…</p>}
        {state === 'error' && <p className="mt-3 text-sm text-red-700">{msg}</p>}
        {state === 'adding' && <p className="mt-3 text-sm text-blue-700">{msg}</p>}
      </div>
      <div className="flex-1 overflow-y-auto px-4 pb-6">
        <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {results.map(r => {
            const code = String(r.schemeCode), have = existingCodes.includes(code), direct = /direct/i.test(r.schemeName) && /growth/i.test(r.schemeName);
            return (
              <button key={code} type="button" disabled={have || state === 'adding'} onClick={async () => { setState('adding'); setMsg(`Fetching ${r.schemeName}…`); try { await onAdd(code, r.schemeName); } catch (e) { setState('error'); setMsg(e instanceof Error ? e.message : 'Could not add this fund.'); } }}
                className="flex w-full items-center gap-3 px-3 py-3 text-left disabled:opacity-50">
                <div className="min-w-0 flex-1"><div className="text-sm font-medium text-slate-900">{r.schemeName}</div><div className="text-xs text-slate-500">Code {code}{direct ? ' · Direct Growth' : ''}</div></div>
                {have ? <Badge tone="neutral">Added</Badge> : <Plus size={18} className="text-blue-600" />}
              </button>
            );
          })}
          {!results.length && <Empty>{q.trim().length < 3 ? 'Type at least 3 letters.' : state === 'loading' ? 'Searching…' : 'No schemes found.'}</Empty>}
        </div>
      </div>
    </div>
  );
}

/* =============================== policy radar =============================== */
function RadarTab({ funds, profile, setPolicies, onOpen }: { funds: Fund[]; profile: Profile; setPolicies: (p: string[]) => void; onOpen: (code: string) => void }) {
  const keys = profile.policies.filter(k => POLICIES[k]);
  const [src, setSrc] = useState('All');
  const net = SECTORS.map(s => ({ sector: s, score: clamp(keys.reduce((t, k) => t + (POLICIES[k].sectors[s] || 0), 0), -10, 10) }));
  const ranking = funds.map(f => ({ f, ...policyImpact(f, keys) })).filter(r => r.f.holdings.length || r.f.category === 'Debt').sort((a, b) => b.impact - a.impact);
  const exposed = new Map<string, { stock: string; sector: string; c: number; funds: number }>();
  for (const f of funds) for (const h of stockExposure(f, keys)) { const k = normName(h.stock); const e = exposed.get(k) || { stock: h.stock, sector: h.sector, c: 0, funds: 0 }; e.c += h.c; e.funds += 1; exposed.set(k, e); }
  const topStocks = [...exposed.values()].sort((a, b) => Math.abs(b.c) - Math.abs(a.c)).slice(0, 8);
  const sources = ['All', ...new Set(HEADLINES.map(h => h.source))];
  return (
    <div className="space-y-4">
      <Card title="Scenarios" icon={Zap} right={keys.length ? <button type="button" onClick={() => setPolicies([])} className="text-xs font-semibold text-blue-700">Clear</button> : null}>
        <PolicyChips active={profile.policies} onToggle={k => setPolicies(togglePolicy(profile.policies, k))} />
        {keys.length > 0 && <ul className="mt-3 space-y-1 text-xs text-slate-600">{keys.map(k => <li key={k}><b className="text-slate-800">{POLICIES[k].label}:</b> {POLICIES[k].blurb}</li>)}</ul>}
      </Card>
      <Card title="Sector radar (−10 to +10)" icon={RadarIcon}>
        {keys.length ? (
          <div className="h-64">
            <ResponsiveContainer width="100%" height={256}>
              <RadarChart data={net} outerRadius="72%">
                <PolarGrid />
                <PolarAngleAxis dataKey="sector" tick={{ fontSize: 11 }} />
                <PolarRadiusAxis domain={[-10, 10]} angle={90} tick={{ fontSize: 9 }} tickCount={5} />
                <Radar dataKey="score" name="Net sector score" stroke={SERIES[0]} fill={SERIES[0]} fillOpacity={0.25} />
                <Tooltip content={<ChartTip fmt={v => (v > 0 ? '+' : '') + v} />} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        ) : <Empty>Turn on a scenario to see which sectors gain or lose.</Empty>}
        <div className="mt-2 grid grid-cols-2 gap-1.5">{net.map(n => <div key={n.sector} className={cx('flex justify-between rounded-lg px-2 py-1 text-xs font-semibold', n.score > 0 ? 'bg-emerald-50 text-emerald-800' : n.score < 0 ? 'bg-red-50 text-red-800' : 'bg-slate-50 text-slate-500')}>{n.sector}<span className="tabular-nums">{n.score > 0 ? '▲ +' : n.score < 0 ? '▼ ' : ''}{n.score}</span></div>)}</div>
      </Card>
      <Card title="Policy Impact Score by fund" icon={Gauge}>
        {keys.length ? (
          <div className="divide-y divide-slate-100">
            {ranking.map(r => (
              <button key={r.f.code} type="button" onClick={() => onOpen(r.f.code)} className="flex w-full items-center gap-3 py-2 text-left">
                <span className="w-32 shrink-0 truncate text-sm font-medium sm:w-48">{r.f.short}</span>
                <div className="relative h-3 flex-1 rounded bg-slate-100"><div className="absolute bottom-0 top-0 w-px bg-slate-400" style={{ left: '50%' }} /><div className="absolute bottom-0.5 top-0.5 rounded" style={r.impact >= 0 ? { left: '50%', width: `${(r.impact / 10) * 50}%`, background: POS } : { right: '50%', width: `${(-r.impact / 10) * 50}%`, background: NEG }} /></div>
                <span className={cx('w-12 text-right text-sm font-bold tabular-nums', signTone(r.impact))}>{signed(r.impact)}</span>
              </button>
            ))}
          </div>
        ) : <Empty>Pick a scenario to score every fund from −10 to +10.</Empty>}
        <p className="mt-2 text-xs text-slate-500">Σ scenarios Σ sectors (fund weight × sector score) + market-cap tilt + bond-duration effect, capped at ±10. Funds without holdings data are hidden.</p>
      </Card>
      <Card title="Most exposed stocks" icon={TriangleAlert}>
        {keys.length && topStocks.length ? (
          <ul className="divide-y divide-slate-100">{topStocks.map(s => (
            <li key={s.stock} className="flex items-center gap-2 py-2 text-sm">
              {s.c >= 0 ? <ArrowUpRight size={16} className="shrink-0 text-emerald-600" /> : <ArrowDownRight size={16} className="shrink-0 text-red-600" />}
              <div className="min-w-0"><div className="truncate font-medium">{s.stock}</div><div className="text-xs text-slate-500">{s.sector} · in {s.funds} fund{s.funds > 1 ? 's' : ''}&apos; top 10</div></div>
              <b className={cx('ml-auto tabular-nums', signTone(s.c, 2))}>{signed(s.c, 2)}</b>
            </li>))}</ul>
        ) : <Empty>Pick a scenario to see the holdings carrying the most risk or upside.</Empty>}
      </Card>
      <Card title="Policy & macro feed" icon={Newspaper}>
        <div className="no-scrollbar -mx-4 mb-2 flex gap-1.5 overflow-x-auto px-4">{sources.map(s => <Chip key={s} active={src === s} onClick={() => setSrc(s)}>{s}</Chip>)}</div>
        <ul className="divide-y divide-slate-100">
          {HEADLINES.filter(h => src === 'All' || h.source === src).map((h, i) => (
            <li key={i} className="py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs"><Badge tone={h.source === 'RBI' ? 'dark' : h.source === 'US Fed' ? 'info' : 'neutral'}>{h.source}</Badge><span className="text-slate-500">{fmtDate(h.published)}</span>
                {h.policyKey && POLICIES[h.policyKey] && !profile.policies.includes(h.policyKey) && <button type="button" onClick={() => setPolicies(togglePolicy(profile.policies, h.policyKey as string))} className="ml-auto font-semibold text-blue-700">Apply: {POLICIES[h.policyKey].label}</button>}</div>
              <a href={h.url} target="_blank" rel="noopener noreferrer" className="mt-1 block text-sm text-slate-800 active:text-blue-700">{h.title} <ExternalLink size={11} className="inline" aria-hidden="true" /></a>
            </li>
          ))}
        </ul>
        <div className="mt-2 grid grid-cols-2 gap-2">{MARKET.map(m => <div key={m.label} className="rounded-xl bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">{m.label}</div><div className="text-sm font-bold">{m.value} <span className="text-[11px] font-normal text-slate-500">{fmtShort(m.asOf)}</span></div><div className="text-[11px] text-slate-500">{m.note}</div></div>)}</div>
      </Card>
    </div>
  );
}

/* =============================== holdings uploader & data =============================== */
function DataTab({ funds, uploads, setUploads, sync, onSync, cacheInfo, onClearCache, customCodes, onRemoveCustom }: {
  funds: Fund[]; uploads: Uploads; setUploads: (u: Uploads) => void; sync: SyncState; onSync: () => void; cacheInfo: { funds: number; newest: string | null };
  onClearCache: () => void; customCodes: string[]; onRemoveCustom: (code: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const anyRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<(ParsedFile & { fileName: string }) | null>(null);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const codes = new Set(funds.map(f => f.code));
  const known = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of SAMPLE_FUNDS) for (const h of f.holdings) if (SECTORS.includes(h.sector)) m.set(normName(h.stock), h.sector);
    return m;
  }, []);
  const matchFund = (text: string): Fund | undefined => {
    const t = normName(text);
    if (t.length < 6) return undefined;
    return funds.find(f => {
      const full = normName(f.name.replace(/\s*-\s*(direct|regular).*$/i, '')), short = normName(f.short);
      return (full.length >= 8 && t.includes(full)) || (short.length >= 8 && t.includes(short)) || (t.length >= 8 && full.includes(t));
    });
  };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    setError(''); setDone(''); setParsed(null);
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setError('That file is larger than 5 MB – export just the scheme’s portfolio sheet.'); return; }
    try {
      const text = await readFileText(file);
      const res = parseHoldingsFile(file.name, text, known);
      const t: Record<string, string> = {};
      for (const g of res.groups) {
        if (g.code && codes.has(g.code)) t[g.key] = g.code;
        else { const hit = (g.schemeName && matchFund(g.schemeName)) || (res.groups.length === 1 && res.context ? matchFund(res.context) : undefined); t[g.key] = hit ? hit.code : ''; }
      }
      setTargets(t); setParsed({ fileName: file.name, ...res });
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not read that file.'); }
  };
  const apply = () => {
    if (!parsed) return;
    const next = { ...uploads };
    let n = 0;
    for (const g of parsed.groups) { const code = targets[g.key]; if (!code) continue; next[code] = { rows: g.rows, month: g.month, fileName: parsed.fileName, importedAt: new Date().toISOString() }; n++; }
    setUploads(next); setParsed(null); setDone(n ? `Applied holdings to ${n} fund${n > 1 ? 's' : ''}.` : 'Pick a target fund first.');
  };
  return (
    <div className="space-y-4">
      <Card title="Monthly AMC holdings" icon={FileUp}>
        <p className="text-sm text-slate-600">Upload a scheme&apos;s monthly portfolio disclosure (CSV or JSON). It replaces the built-in top-10 for overlap, sector and policy scoring.</p>
        <input ref={fileRef} type="file" accept=".csv,.json,text/csv,application/json" className="hidden" onChange={onFile} />
        <input ref={anyRef} type="file" className="hidden" onChange={onFile} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white active:bg-blue-700"><FileUp size={16} />Choose CSV / JSON</button>
          <button type="button" onClick={() => anyRef.current?.click()} className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-semibold text-slate-600">File greyed out? Browse all files</button>
        </div>
        <details className="mt-3 text-xs text-slate-600">
          <summary className="cursor-pointer font-semibold text-slate-700">Accepted formats</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>AMC portfolio CSV with columns like <i>Name of the Instrument</i>, <i>ISIN</i>, <i>Industry</i>, <i>% to Net Assets</i>. Title rows above the table are skipped.</li>
            <li>Simple CSV: <code>scheme_code,stock,isin,sector,weight</code> – several schemes in one file are fine.</li>
            <li>JSON: <code>{'{"scheme_code":"122639","month":"2026-10","holdings":[{"stock":"HDFC Bank","sector":"Banking","weight":7.5}]}'}</code>, a list of such rows, or the engine&apos;s <code>holdings.json</code>.</li>
          </ul>
        </details>
        {error && <p className="mt-3 flex gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-800"><TriangleAlert size={16} className="shrink-0" />{error}</p>}
        {done && <p className="mt-3 flex gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><CircleCheck size={16} className="shrink-0" />{done}</p>}
        {parsed && (
          <div className="mt-3 space-y-3 rounded-xl border border-slate-200 p-3">
            <div className="text-sm font-semibold">{parsed.fileName}</div>
            {parsed.warnings.map((w, i) => <p key={i} className="text-xs text-amber-800">{w}</p>)}
            {parsed.groups.map(g => {
              const total = g.rows.reduce((s, r) => s + r.weight, 0);
              const eq = g.rows.filter(r => r.sector !== 'Cash' && r.sector !== 'Debt').sort((a, b) => b.weight - a.weight);
              return (
                <div key={g.key} className="rounded-lg bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">{g.schemeName || (g.code ? `Scheme ${g.code}` : 'Holdings in file')} · {g.rows.length} rows · {total.toFixed(1)}% of NAV · {fmtMonth(g.month)}</div>
                  <label className="mt-2 block text-xs font-semibold text-slate-600">Apply to
                    <select value={targets[g.key] || ''} onChange={e => setTargets(t => ({ ...t, [g.key]: e.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm">
                      <option value="">Choose a fund…</option>
                      {funds.map(f => <option key={f.code} value={f.code}>{f.short} · {f.amc}</option>)}
                    </select>
                  </label>
                  <ul className="mt-2 space-y-0.5 text-xs text-slate-700">{eq.slice(0, 5).map((r, i) => <li key={`${r.stock}-${i}`} className="flex gap-2"><span className="truncate">{r.stock}</span><span className="text-slate-400">{r.sector}</span><b className="ml-auto tabular-nums">{r.weight.toFixed(2)}%</b></li>)}</ul>
                </div>
              );
            })}
            <div className="flex gap-2">
              <button type="button" onClick={() => setParsed(null)} className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-semibold text-slate-700">Cancel</button>
              <button type="button" onClick={apply} className="flex-[2] rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white active:bg-emerald-700">Apply holdings</button>
            </div>
          </div>
        )}
        {Object.keys(uploads).length > 0 && (
          <div className="mt-4">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Uploaded portfolios</div>
            <ul className="divide-y divide-slate-100">{Object.entries(uploads).map(([code, u]) => {
              const f = funds.find(x => x.code === code);
              return (
                <li key={code} className="flex items-center gap-2 py-2 text-sm">
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{f ? f.short : `Scheme ${code}`}</div><div className="truncate text-xs text-slate-500">{fmtMonth(u.month)} · {u.rows.length} rows · {u.fileName}</div></div>
                  <button type="button" onClick={() => { const next = { ...uploads }; delete next[code]; setUploads(next); }} aria-label="Remove upload" className="rounded-lg p-2 text-slate-500 active:bg-slate-100"><Trash2 size={16} /></button>
                </li>
              );
            })}</ul>
          </div>
        )}
      </Card>
      <Card title="Live NAV sync" icon={Database} right={<button type="button" onClick={onSync} disabled={sync.state === 'syncing'} className="flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-60"><RefreshCw size={13} className={sync.state === 'syncing' ? 'animate-spin' : ''} />Sync now</button>}>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Status" value={sync.state === 'syncing' ? `Syncing ${sync.done}/${sync.total}` : sync.state === 'live' ? 'Live' : sync.state === 'partial' ? 'Partly live' : sync.state === 'offline' ? 'Offline' : 'Not synced yet'} tone={sync.state === 'live' ? 'pos' : sync.state === 'offline' ? 'neg' : undefined} />
          <Stat label="Last sync" value={syncTime(sync.lastSync)} sub={syncDay(sync.lastSync)} />
          <Stat label="Funds with live history" value={`${cacheInfo.funds} / ${funds.length}`} />
          <Stat label="Latest NAV date" value={fmtDate(cacheInfo.newest || SAMPLE_NAV_DATE)} sub={cacheInfo.newest ? 'from MFapi.in' : 'built-in data'} />
        </div>
        {sync.message && <p className="mt-2 text-xs text-slate-600">{sync.message}</p>}
        <p className="mt-2 text-xs text-slate-500">NAVs come from MFapi.in (AMFI). The app syncs on launch when data is over 6 hours old, keeps 5 years of history on the phone, and falls back to the last good data – or the built-in data – when offline.</p>
        <button type="button" onClick={onClearCache} className="mt-3 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600">Clear cached NAVs</button>
      </Card>
      {customCodes.length > 0 && (
        <Card title="Funds you added" icon={Plus}>
          <ul className="divide-y divide-slate-100">{customCodes.map(code => { const f = funds.find(x => x.code === code); return (
            <li key={code} className="flex items-center gap-2 py-2 text-sm"><span className="min-w-0 flex-1 truncate">{f ? f.name : code}</span><button type="button" onClick={() => onRemoveCustom(code)} aria-label="Remove fund" className="rounded-lg p-2 text-slate-500 active:bg-slate-100"><Trash2 size={16} /></button></li>); })}</ul>
        </Card>
      )}
    </div>
  );
}

/* =============================== deep-dive drawer =============================== */
const RANGES: Array<{ id: string; days: number }> = [{ id: '3M', days: 91 }, { id: '6M', days: 182 }, { id: '1Y', days: 365 }, { id: '3Y', days: 1096 }, { id: '5Y', days: 1827 }];
function FundDrawer({ fund, scored, plan, existing, keys, onClose }: { fund: Fund; scored: Scored | undefined; plan: Plan; existing: Fund[]; keys: string[]; onClose: () => void }) {
  const [range, setRange] = useState('1Y');
  const [show, setShow] = useState({ d50: true, d200: true });
  const [open, setOpen] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setOpen(true)); return () => cancelAnimationFrame(t); }, []);
  const series = useMemo(() => { const s = toDaily(fund.hist); return { ...s, d50: sma(s.v, 50), d200: sma(s.v, 200) }; }, [fund.hist]);
  const span = series.t.length ? series.t[series.t.length - 1] - series.t[0] : 0;
  const ranges = RANGES.filter(r => r.days <= span + 20 || r.id === '3M');
  const days = (ranges.find(r => r.id === range) || ranges[ranges.length - 1]).days;
  const view = useMemo(() => {
    if (!series.t.length) return { rows: [] as Array<{ date: string; nav: number; dma50: number | null; dma200: number | null }>, mdd: null as number | null, ret: null as number | null };
    const end = series.t[series.t.length - 1], start = end - days, idx: number[] = [];
    for (let i = 0; i < series.t.length; i++) if (series.t[i] >= start) idx.push(i);
    const step = Math.max(1, Math.ceil(idx.length / 240));
    const rows = idx.filter((_, k) => k % step === 0 || k === idx.length - 1).map(i => ({ date: isoOf(series.t[i]), nav: +series.v[i].toFixed(4), dma50: series.d50[i] == null ? null : +(series.d50[i] as number).toFixed(4), dma200: series.d200[i] == null ? null : +(series.d200[i] as number).toFixed(4) }));
    const vals = idx.map(i => series.v[i]);
    return { rows, mdd: maxDD(vals), ret: vals.length ? vals[vals.length - 1] / vals[0] - 1 : null };
  }, [series, days]);
  const pv = planView(fund, plan), m = pv.m, t = fund.liveTech;
  const navFmt = (v: number) => '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: v < 100 ? 2 : 1 });
  const exposure = stockExposure(fund, keys);
  const vsExisting = existing.filter(e => e.code !== fund.code).map(e => ({ e, o: overlap(fund, e) })).sort((a, b) => b.o.pct - a.o.pct);
  const maxW = Math.max(1, ...fund.holdings.map(h => h.weight));
  const sectorRows = [...SECTORS, 'Other'].map(s => ({ s, w: fund.sectors[s] || 0 })).filter(x => x.w > 0.05).sort((a, b) => b.w - a.w);
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={fund.short}>
      <button type="button" aria-label="Close details" onClick={onClose} className={cx('absolute inset-0 bg-slate-950/50 transition-opacity duration-200', open ? 'opacity-100' : 'opacity-0')} />
      <div className={cx('absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-slate-50 shadow-2xl transition-transform duration-200', open ? 'translate-x-0' : 'translate-x-full')}>
        <SheetHeader title={fund.short} onClose={onClose} back right={scored ? <span className="rounded-lg bg-blue-600 px-2 py-1 text-xs font-bold">{scored.total.toFixed(0)}/100</span> : null} />
        <div className="pb-safe flex-1 overflow-y-auto"><div className="space-y-4 p-4">
          <div>
            <div className="text-xs text-slate-500">{fund.name}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5"><Badge>{fund.amc}</Badge><Badge>{fund.category}{fund.sub && !fund.custom ? ` · ${fund.sub}` : ''}</Badge><RiskBadge value={fund.riskometer} /><TrendBadge trend={t.trend} />{scored && <EntryBadge entry={scored.entry} />}</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold tabular-nums">{isNum(fund.nav) ? '₹' + fund.nav.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</span>
              {isNum(fund.dayChange) && <span className={cx('text-sm font-semibold', fund.dayChange >= 0 ? 'text-emerald-700' : 'text-red-700')}>{fund.dayChange >= 0 ? '▲' : '▼'} {pct(fund.dayChange, 2, true)}</span>}
              <span className="text-xs text-slate-500">NAV {fmtDate(fund.navDate)} · {fund.histSource === 'live' ? 'live' : 'built-in'}</span>
            </div>
          </div>
          {scored && <Card title="100-point score" icon={Gauge}><ScoreBar parts={scored.parts} />{scored.limited && <p className="mt-2 text-xs text-amber-800">No holdings data: overlap and policy are neutral until you upload its portfolio.</p>}</Card>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="AUM" value={crore(fund.aum)} /><Stat label="Expense ratio" value={isNum(pv.er) ? `${num(pv.er)}%` : '—'} sub={plan + (pv.modelled ? ' (modelled)' : '')} />
            <Stat label="1Y CAGR" value={pct(m.cagr1)} tone={isNum(m.cagr1) ? (m.cagr1 >= 0 ? 'pos' : 'neg') : undefined} /><Stat label="3Y CAGR" value={pct(m.cagr3)} /><Stat label="5Y CAGR" value={pct(m.cagr5)} />
            <Stat label="Rolling 1Y avg" value={pct(m.roll1)} sub="last 3 yrs" /><Stat label="Alpha" value={pct(m.alpha, 1, true)} sub="vs Nifty 50" tone={isNum(m.alpha) ? (m.alpha >= 0 ? 'pos' : 'neg') : undefined} />
            <Stat label="Beta" value={num(fund.live.beta)} /><Stat label="Sharpe" value={num(fund.live.sharpe)} sub="rf 6.8%" /><Stat label="Sortino" value={num(fund.live.sortino)} />
            <Stat label="Std deviation" value={pct(fund.live.sd)} sub="annualised" /><Stat label="Max drawdown" value={pct(fund.live.mdd)} sub="3 years" tone="neg" />
          </div>
          <p className="text-xs text-slate-500">Metrics: {fund.metricsSource === 'live' ? 'computed on the phone from live MFapi.in NAVs' : fund.metricsSource === 'mixed' ? 'live where history allows, built-in snapshot (27 Nov 2026) otherwise' : 'built-in snapshot from 27 Nov 2026 – sync for live figures'}.</p>
          <Card title="NAV & moving averages" icon={ChartLine} right={<span className="text-xs text-slate-500">{range} <b className={isNum(view.ret) && view.ret >= 0 ? 'text-emerald-700' : 'text-red-700'}>{pct(view.ret, 1, true)}</b></span>}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Segmented options={ranges.map(r => r.id)} value={ranges.some(r => r.id === range) ? range : ranges[ranges.length - 1].id} onChange={setRange} />
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={show.d50} onChange={e => setShow(s => ({ ...s, d50: e.target.checked }))} className="accent-blue-600" />50-DMA</label>
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={show.d200} onChange={e => setShow(s => ({ ...s, d200: e.target.checked }))} className="accent-blue-600" />200-DMA</label>
            </div>
            {view.rows.length > 1 ? (
              <div className="h-60">
                <ResponsiveContainer width="100%" height={240}>
                  <ComposedChart data={view.rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="date" tickFormatter={(v: string) => fmtShort(v)} tick={{ fontSize: 10 }} minTickGap={36} />
                    <YAxis domain={['auto', 'auto']} tickFormatter={(v: number) => navFmt(v)} tick={{ fontSize: 10 }} width={58} />
                    <Tooltip content={<ChartTip fmt={navFmt} labelFmt={fmtDate} />} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="nav" name="NAV" stroke={SERIES[0]} strokeWidth={2} dot={false} />
                    {show.d50 && <Line type="monotone" dataKey="dma50" name="50-DMA" stroke={SERIES[1]} strokeWidth={1.5} dot={false} connectNulls />}
                    {show.d200 && <Line type="monotone" dataKey="dma200" name="200-DMA" stroke={SERIES[2]} strokeWidth={1.5} dot={false} connectNulls />}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : <Empty>No NAV history yet – sync when online.</Empty>}
            <p className="mt-1 text-xs text-slate-500">Max drawdown in this view: <b className="text-red-700">{pct(view.mdd)}</b>.{fund.histSource === 'live' ? '' : ' Gaps between weekly built-in NAVs are interpolated.'}</p>
          </Card>
          <Card title="Technical signal" icon={Activity}>
            <RsiGauge value={t.rsi} />
            <div className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Trend</span><TrendBadge trend={t.trend} /></div>
              <div className="flex justify-between"><span className="text-slate-500">50-DMA / 200-DMA</span><b className="tabular-nums">{isNum(t.dma50) ? navFmt(t.dma50) : '—'} / {isNum(t.dma200) ? navFmt(t.dma200) : '—'}</b></div>
              <div className="flex justify-between"><span className="text-slate-500">NAV vs 200-DMA</span><b className="tabular-nums">{isNum(t.dma200) && isNum(fund.nav) ? pct(fund.nav / t.dma200 - 1, 1, true) : '—'}</b></div>
              <div className="flex justify-between"><span className="text-slate-500">Max drawdown (1Y)</span><b className="tabular-nums">{pct(t.mdd1y)}</b></div>
            </div>
            <p className="mt-2 text-xs text-slate-500">Bullish: NAV and 50-DMA above 200-DMA with RSI ≥ 50. Bearish: NAV and 50-DMA below 200-DMA.</p>
          </Card>
          <Card title="Top holdings" icon={Layers} right={<span className="text-xs text-slate-500">{fund.holdingsSource === 'upload' ? `Uploaded · ${fmtMonth(fund.uploadMonth || '')}` : fund.holdingsSource === 'factsheet' ? 'Factsheet, Nov 2026' : 'None'}</span>}>
            {fund.holdings.length ? (
              <ul className="space-y-1.5">{fund.holdings.map((h, i) => (
                <li key={`${h.stock}-${i}`} className="text-sm"><div className="flex gap-2"><span className="min-w-0 flex-1 truncate">{h.stock}</span><span className="text-xs text-slate-500">{h.sector}</span><b className="w-14 text-right tabular-nums">{h.weight.toFixed(2)}%</b></div>
                  <div className="mt-0.5 h-1 rounded-full bg-slate-100"><div className="h-1 rounded-full bg-blue-600" style={{ width: `${(100 * h.weight) / maxW}%` }} /></div></li>))}</ul>
            ) : <Empty>No holdings yet. Upload the monthly portfolio in the Holdings tab.</Empty>}
            {sectorRows.length > 0 && <div className="mt-4"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Sector mix</div>
              {sectorRows.map(r => <div key={r.s} className="flex items-center gap-2 text-xs"><span className="w-16">{r.s}</span><div className="h-2 flex-1 rounded bg-slate-100"><div className="h-2 rounded" style={{ width: `${Math.min(100, r.w)}%`, background: SERIES[0] }} /></div><span className="w-12 text-right tabular-nums">{r.w.toFixed(1)}%</span></div>)}</div>}
            {fund.category !== 'Debt' && <div className="mt-3 text-xs text-slate-500">Market cap: large {fund.marketCap.large.toFixed(0)}% · mid {fund.marketCap.mid.toFixed(0)}% · small {fund.marketCap.small.toFixed(0)}% · cash &amp; debt {(fund.marketCap.cash + fund.marketCap.debt).toFixed(0)}%</div>}
          </Card>
          <Card title="Overlap with my funds" icon={GitCompare}>
            {vsExisting.length ? vsExisting.map(({ e, o }) => (
              <div key={e.code} className="py-1.5">
                <div className="flex text-sm"><span className="min-w-0 flex-1 truncate">vs {e.short}</span><b className={cx('tabular-nums', o.pct > 25 ? 'text-red-700' : o.pct > 10 ? 'text-amber-700' : 'text-emerald-700')}>{o.pct.toFixed(1)}%</b></div>
                {o.common.length > 0 && <div className="text-xs text-slate-500">Common: {o.common.map(c => c.stock).join(', ')}</div>}
              </div>
            )) : <Empty>Add your existing funds in the goal wizard.</Empty>}
          </Card>
          <Card title="Policy exposure" icon={Landmark} right={scored && keys.length ? <Badge tone={scored.impact > 0.15 ? 'pos' : scored.impact < -0.15 ? 'neg' : 'neutral'}>{signed(scored.impact)} / 10</Badge> : null}>
            {keys.length ? (exposure.length ? (
              <ul className="space-y-1">{exposure.slice(0, 6).map((h, i) => <li key={`${h.stock}-${i}`} className="flex gap-2 text-sm"><span className="min-w-0 flex-1 truncate">{h.stock}</span><span className="text-xs text-slate-500">{h.weight.toFixed(1)}%</span><b className={cx('w-12 text-right tabular-nums', signTone(h.c, 2))}>{signed(h.c, 2)}</b></li>)}</ul>
            ) : <Empty>None of its top holdings sit in sectors these scenarios touch.</Empty>) : <Empty>Turn on scenarios in Policy Radar.</Empty>}
          </Card>
        </div></div>
      </div>
    </div>
  );
}

/* =============================== app =============================== */
export default function App() {
  const [profile, setProfileState] = useState<Profile>(() => ({ ...DEFAULT_PROFILE, ...store.get<Partial<Profile>>(KEY.profile, {}) }));
  const [customSeeds, setCustomSeeds] = useState<FundSeed[]>(() => store.get<FundSeed[]>(KEY.custom, []));
  const [navCache, setNavCache] = useState<NavCache>(() => store.get<NavCache>(KEY.cache, {}));
  const [uploads, setUploadsState] = useState<Uploads>(() => store.get<Uploads>(KEY.uploads, {}));
  const ui = useMemo(() => store.get<{ tab?: TabId; plan?: Plan }>(KEY.ui, {}), []);
  const [tab, setTabState] = useState<TabId>(ui.tab || 'home');
  const [plan, setPlanState] = useState<Plan>(ui.plan || 'Direct');
  const [tabHistory, setTabHistory] = useState<TabId[]>([]);
  const [overlays, setOverlays] = useState<Overlay[]>(() => (store.get<Partial<Profile>>(KEY.profile, {}).done ? [] : [{ type: 'wizard' }]));
  const [wizardStep, setWizardStep] = useState(0);
  const [compare, setCompare] = useState<string[]>([]);
  const [toast, setToast] = useState('');
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [sync, setSync] = useState<SyncState>(() => ({ state: 'idle', done: 0, total: 0, lastSync: store.get<string | null>(KEY.sync, null), message: '' }));
  const syncing = useRef(false);
  const cacheRef = useRef(navCache);
  cacheRef.current = navCache;
  const exitArmed = useRef(0);

  const seeds = useMemo(() => [...SAMPLE_FUNDS, ...customSeeds.filter(c => !SAMPLE_FUNDS.some(s => s.code === c.code))], [customSeeds]);
  const funds = useMemo(() => assembleFunds(seeds, navCache, uploads), [seeds, navCache, uploads]);
  const basket = useMemo(() => buildBasket(funds, profile, plan), [funds, profile, plan]);
  const scoredMap = useMemo(() => Object.fromEntries(basket.scored.map(s => [s.fund.code, s])) as Record<string, Scored>, [basket]);
  const cacheInfo = useMemo(() => {
    const codes = Object.keys(navCache).filter(c => navCache[c].h);
    let newest: string | null = null;
    for (const c of codes) { const h = navCache[c].h; const lastTok = h.slice(h.lastIndexOf(' ') + 1); const d = Number(lastTok.split(':')[0]); if (isNum(d)) { const iso = isoOf(d); if (!newest || iso > newest) newest = iso; } }
    return { funds: codes.length, newest };
  }, [navCache]);

  const showToast = useCallback((msg: string) => { setToast(msg); window.setTimeout(() => setToast(t => (t === msg ? '' : t)), 2200); }, []);
  const setProfile = (p: Profile) => { setProfileState(p); store.set(KEY.profile, p); };
  const setUploads = (u: Uploads) => { setUploadsState(u); if (!store.set(KEY.uploads, u)) showToast('Phone storage is full – upload kept for this session only.'); };
  const setTab = (t: TabId) => { if (t === tab) return; setTabHistory(h => [...h.slice(-9), tab]); setTabState(t); store.set(KEY.ui, { tab: t, plan }); window.scrollTo({ top: 0 }); };
  const setPlan = (p: Plan) => { setPlanState(p); store.set(KEY.ui, { tab, plan: p }); };
  const pushOverlay = (o: Overlay) => setOverlays(s => [...s, o]);
  const popOverlay = () => setOverlays(s => s.slice(0, -1));
  const openFund = (code: string) => pushOverlay({ type: 'fund', code });

  /* ---- live NAV sync with per-fund isolation, retries and offline fallback ---- */
  const runSync = useCallback(async (reason: 'auto' | 'manual') => {
    if (syncing.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSync(s => ({ ...s, state: 'offline', message: 'You are offline – showing the last saved NAVs.' }));
      if (reason === 'manual') showToast('Offline – using saved NAVs');
      return;
    }
    syncing.current = true;
    const codes = seeds.map(s => s.code);
    setSync(s => ({ ...s, state: 'syncing', done: 0, total: codes.length, message: '' }));
    const today = todayDay(), next: NavCache = { ...cacheRef.current }, failed: string[] = [];
    let ok = 0;
    await runPool(codes, 4, async code => {
      const prev = next[code];
      const prevPts = prev && prev.h ? decodeCache(prev.h) : [];
      const from = prevPts.length > 200 ? prevPts[prevPts.length - 1][0] - 10 : today - HISTORY_DAYS;
      try {
        const { points } = await withRetry(() => fetchNav(code, from, today));
        if (points.length) { next[code] = { h: mergePoints(prev ? prev.h : undefined, points), syncedAt: new Date().toISOString() }; ok++; }
        else failed.push(code);
      } catch { failed.push(code); }
      setSync(s => ({ ...s, done: s.done + 1 }));
    });
    const saved = store.set(KEY.cache, next);
    setNavCache(next);
    const now = new Date().toISOString();
    if (ok > 0) store.set(KEY.sync, now);
    const names = failed.map(c => seeds.find(s => s.code === c)?.short || c);
    setSync(s => ({
      ...s, done: s.total, lastSync: ok > 0 ? now : s.lastSync,
      state: ok === 0 ? 'offline' : failed.length ? 'partial' : 'live',
      message: ok === 0 ? 'Could not reach MFapi.in – showing the last saved NAVs.' : failed.length ? `Updated ${ok} funds; kept saved data for ${names.join(', ')}.` : `Updated all ${ok} funds.${saved ? '' : ' Phone storage is full, so history was not saved.'}`
    }));
    if (reason === 'manual') showToast(ok === 0 ? 'Sync failed – using saved NAVs' : 'NAVs updated');
    syncing.current = false;
  }, [seeds, showToast]);

  useEffect(() => {
    const stale = !sync.lastSync || Date.now() - Date.parse(sync.lastSync) > STALE_MS;
    if (stale) void runSync('auto');
    const goOnline = () => { setOnline(true); void runSync('auto'); };
    const goOffline = () => { setOnline(false); setSync(s => ({ ...s, state: s.state === 'syncing' ? s.state : 'offline' })); };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => { window.removeEventListener('online', goOnline); window.removeEventListener('offline', goOffline); };
    // runs once on launch; later syncs come from app resume, reconnecting or the Sync button
  }, []);

  /* ---- native polish: dark status bar, hardware back button, resume sync ---- */
  useEffect(() => {
    if (!isNative()) return;
    (async () => {
      try {
        await StatusBar.setOverlaysWebView({ overlay: false });
        await StatusBar.setBackgroundColor({ color: DARK });
        await StatusBar.setStyle({ style: Style.Dark });
      } catch { /* status bar not available on this device */ }
    })();
  }, []);
  const handleBack = useRef<() => void>(() => undefined);
  handleBack.current = () => {
    const top = overlays[overlays.length - 1];
    if (top) {
      if (top.type === 'wizard' && wizardStep > 0) { setWizardStep(wizardStep - 1); return; }
      popOverlay();
      if (top.type === 'wizard') setWizardStep(0);
      return;
    }
    if (tabHistory.length) { const prev = tabHistory[tabHistory.length - 1]; setTabHistory(h => h.slice(0, -1)); setTabState(prev); window.scrollTo({ top: 0 }); return; }
    if (tab !== 'home') { setTabState('home'); window.scrollTo({ top: 0 }); return; }
    if (!isNative()) return;
    if (Date.now() - exitArmed.current < 2000) { void CapApp.exitApp(); return; }
    exitArmed.current = Date.now();
    showToast('Press back again to exit');
  };
  useEffect(() => {
    if (!isNative()) return;
    const handles: PluginListenerHandle[] = [];
    let cancelled = false;
    void (async () => {
      const back = await CapApp.addListener('backButton', () => handleBack.current());
      const resume = await CapApp.addListener('appStateChange', ({ isActive }) => {
        const last = store.get<string | null>(KEY.sync, null);
        if (isActive && (!last || Date.now() - Date.parse(last) > STALE_MS)) void runSync('auto');
      });
      if (cancelled) { void back.remove(); void resume.remove(); } else handles.push(back, resume);
    })();
    return () => { cancelled = true; handles.forEach(h => void h.remove()); };
  }, [runSync]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') handleBack.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { document.body.style.overflow = overlays.length ? 'hidden' : ''; }, [overlays.length]);

  const addCustomFund = async (code: string) => {
    const today = todayDay();
    const { points, meta } = await withRetry(() => fetchNav(code, today - HISTORY_DAYS, today));
    if (points.length < 2) throw new Error('MFapi.in has no recent NAVs for this scheme.');
    const seed = seedFromMeta(code, meta);
    const nextSeeds = [...customSeeds.filter(s => s.code !== code), seed];
    setCustomSeeds(nextSeeds); store.set(KEY.custom, nextSeeds);
    const nextCache = { ...cacheRef.current, [code]: { h: mergePoints(undefined, points), syncedAt: new Date().toISOString() } };
    setNavCache(nextCache); store.set(KEY.cache, nextCache);
    setOverlays(s => [...s.slice(0, -1), { type: 'fund', code }]);
    showToast(`${seed.short} added`);
  };
  const removeCustom = (code: string) => {
    const nextSeeds = customSeeds.filter(s => s.code !== code);
    setCustomSeeds(nextSeeds); store.set(KEY.custom, nextSeeds);
    const nextCache = { ...navCache }; delete nextCache[code]; setNavCache(nextCache); store.set(KEY.cache, nextCache);
    setCompare(c => c.filter(x => x !== code));
    if (profile.existing.includes(code)) setProfile({ ...profile, existing: profile.existing.filter(c => c !== code) });
  };
  const clearCache = () => { setNavCache({}); store.del(KEY.cache); store.del(KEY.sync); setSync(s => ({ ...s, state: 'idle', lastSync: null, message: 'Cache cleared – using built-in NAVs until the next sync.' })); };

  const top = overlays[overlays.length - 1];
  const drawerFund = top && top.type === 'fund' ? funds.find(f => f.code === top.code) : undefined;
  const syncPill = sync.state === 'syncing' ? <Badge tone="info" icon={RefreshCw}>Syncing {sync.done}/{sync.total}</Badge>
    : sync.state === 'live' ? <Badge tone="pos" icon={Wifi}>Live · {fmtShort(cacheInfo.newest || SAMPLE_NAV_DATE)}</Badge>
      : sync.state === 'partial' ? <Badge tone="warn" icon={Wifi}>Partly live</Badge>
        : !online || sync.state === 'offline' ? <Badge tone="warn" icon={WifiOff}>Offline · {fmtShort(cacheInfo.newest || SAMPLE_NAV_DATE)}</Badge>
          : <Badge tone="neutral" icon={Database}>{cacheInfo.newest ? `Saved · ${fmtShort(cacheInfo.newest)}` : `Built-in · ${fmtShort(SAMPLE_NAV_DATE)}`}</Badge>;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="pt-safe sticky top-0 z-30 bg-[#090D16] text-white shadow">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2.5 px-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600"><Activity size={18} aria-hidden="true" /></div>
          <div className="min-w-0 flex-1"><div className="truncate text-base font-bold leading-tight">MF Pulse India</div><div className="truncate text-[11px] text-slate-400">{TABS.find(t => t.id === tab)?.label}</div></div>
          <button type="button" onClick={() => void runSync('manual')} className="shrink-0" aria-label="Sync NAVs now">{syncPill}</button>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-32 pt-4">
        {tab === 'home' && <HomeTab profile={profile} basket={basket} plan={plan} onEdit={() => { setWizardStep(0); pushOverlay({ type: 'wizard' }); }} onOpen={openFund} />}
        {tab === 'screener' && <ScreenerTab funds={funds} scoredMap={scoredMap} plan={plan} setPlan={setPlan} compare={compare.filter(c => funds.some(f => f.code === c))} setCompare={setCompare} onOpen={openFund} onCompare={() => pushOverlay({ type: 'compare' })} onAdd={() => pushOverlay({ type: 'addFund' })} />}
        {tab === 'radar' && <RadarTab funds={funds} profile={profile} setPolicies={p => setProfile({ ...profile, policies: p })} onOpen={openFund} />}
        {tab === 'data' && <DataTab funds={funds} uploads={uploads} setUploads={setUploads} sync={sync} onSync={() => void runSync('manual')} cacheInfo={cacheInfo} onClearCache={clearCache} customCodes={customSeeds.map(s => s.code)} onRemoveCustom={removeCustom} />}
        <p className="mt-6 text-center text-[11px] text-slate-400">For personal research, not investment advice. Mutual fund investments are subject to market risks.</p>
      </main>
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 bg-[#090D16]" aria-label="Main">
        <div className="mx-auto flex max-w-3xl">
          {TABS.map(t => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}
              className={cx('flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-semibold', tab === t.id ? 'text-white' : 'text-slate-400')}>
              <t.icon size={20} aria-hidden="true" className={tab === t.id ? 'text-blue-400' : ''} />{t.label}
            </button>
          ))}
        </div>
      </nav>
      {overlays.map((o, i) => {
        if (o.type === 'wizard') return <Wizard key={`w${i}`} profile={profile} funds={funds} step={wizardStep} setStep={setWizardStep} onClose={() => { popOverlay(); setWizardStep(0); }} onSave={p => { setProfile(p); popOverlay(); setWizardStep(0); setTab('home'); showToast('Goal saved – basket updated'); }} />;
        if (o.type === 'compare') return <CompareSheet key={`c${i}`} funds={compare.map(c => funds.find(f => f.code === c)).filter((f): f is Fund => !!f)} scoredMap={scoredMap} plan={plan} onClose={popOverlay} onOpen={openFund} />;
        if (o.type === 'addFund') return <AddFundSheet key={`a${i}`} onClose={popOverlay} onAdd={addCustomFund} existingCodes={funds.map(f => f.code)} />;
        return null;
      })}
      {drawerFund && <FundDrawer key={drawerFund.code} fund={drawerFund} scored={scoredMap[drawerFund.code]} plan={plan} existing={basket.existing} keys={basket.keys} onClose={popOverlay} />}
      {toast && <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4"><div className="rounded-full bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div></div>}
    </div>
  );
}

