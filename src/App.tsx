import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import {
  ResponsiveContainer, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, PieChart, Pie, Cell, BarChart, Bar,
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar
} from 'recharts';
import {
  Activity, ArrowDownRight, ArrowUpRight, Building2, Car, ChartLine, ChevronLeft, ChevronRight, CircleCheck, Clock,
  Database, ExternalLink, FileUp, Filter, Gauge, GitCompare, Globe, GraduationCap, House, IndianRupee, Landmark, Layers, LoaderCircle, Moon,
  Newspaper, Plus, Radar as RadarIcon, ReceiptIndianRupee, RefreshCw, Search, ShieldCheck, SlidersHorizontal, Smartphone, Sparkles, Sun, Sunset, Target,
  Trash2, TrendingDown, TrendingUp, TriangleAlert, Trophy, Umbrella, Wallet, X, Zap
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import {
  SAMPLE_FUNDS, POLICIES, HEADLINES, MARKET, HIST_BASE, SAMPLE_NAV_DATE, BENCHMARK_CODE
} from './sampleData';
import type { Category, FundSeed, HoldingRow, Metrics, Technicals, Trend, PolicyDef } from './sampleData';
import {
  BENCH_LABEL, BUCKET_FROM_CODE, FIXED_RISK_GOALS, METRIC_KEYS, PILLAR_LABEL, blueprint, classifyScheme, clamp, computeLive, dayNum, debtDuration, explainQuality,
  fundVerdict, isLiquidLike, isNum, isoOf, kindFor, maxDD, mergeSmallSlots, normalizeAmc, parseAmfiNavAll, qualityScores, shortName, sma, toDaily, unpackMetrics, unpackTech
} from './engine';
import type { GoalKey, NavPoint, PillarKey, Quality, RiskLevel, ScoreInput, SlotDef, UniverseFile } from './engine';
import logoMark from './assets/logo-mark.png';

/* =============================== types =============================== */
type Plan = 'Direct' | 'Regular';
type RiskProfile = RiskLevel;
type TabId = 'home' | 'rank' | 'screener' | 'radar' | 'data';
type Entry = 'Good to Deploy' | 'Stagger via STP/SIP';
type Theme = 'dark' | 'light';
/** What the user picked: a fixed theme, or follow the phone's setting. */
type ThemePref = Theme | 'system';
type GoalId = GoalKey;
interface Profile {
  goal: GoalId; target: number; horizon: number; sip: number; lumpsum: number; existing: string[];
  risk: RiskProfile; maxEr: number; maxDD: number; amcs: string[]; policies: string[]; done: boolean;
}
/** One basket position: which category it draws from and, for goal-specific baskets, which sub-type qualifies. */
type Slot = SlotDef;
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
  /** quality = 0–100 analysis score; policy and overlap adjust it only when the fund's holdings are known */
  fund: Fund; q: Quality; quality: number; policyAdj: number; overlapAdj: number; total: number; impact: number;
  contrib: Contribution[]; overlap: { pct: number; with: Fund | null; common: Common[] }; entry: Entry; limited: boolean;
  /** position within its fund type (same ranking as the Rankings tab) */
  rank?: { pos: number; of: number };
}
interface Pick extends Scored { slot: Slot; category: Category; weight: number; sip: number; lump: number; reasons: string[]; runnerUp: Scored | null; cagr: number; compared: number }
type Overlay = { type: 'wizard' } | { type: 'fund'; code: string } | { type: 'compare' } | { type: 'addFund' };
interface SyncState { state: 'idle' | 'syncing' | 'live' | 'partial' | 'offline'; done: number; total: number; lastSync: string | null; message: string }
interface ParsedGroup { key: string; code: string | null; schemeName: string; month: string; rows: HoldingRow[] }
interface ParsedFile { groups: ParsedGroup[]; warnings: string[]; context: string }

/* =============================== constants =============================== */
const CATEGORIES: Category[] = ['Large Cap', 'Flexi Cap', 'Mid Cap', 'Small Cap', 'Hybrid', 'Debt', 'Other'];
const SECTORS = ['Banking', 'IT', 'Pharma', 'Infra', 'Auto', 'FMCG', 'Energy', 'Metals'];
const RISK_PROFILES: RiskProfile[] = ['Conservative', 'Moderate', 'Aggressive'];
const PLANNING_RETURN: Record<Category, number> = { 'Large Cap': 0.11, 'Flexi Cap': 0.12, 'Mid Cap': 0.13, 'Small Cap': 0.14, Hybrid: 0.095, Debt: 0.07, Other: 0.08 }; // Other = gold in baskets
const REG_GAP: Record<Category, number> = { 'Large Cap': 0.7, 'Flexi Cap': 0.7, 'Mid Cap': 0.75, 'Small Cap': 0.8, Hybrid: 0.7, Debt: 0.35, Other: 0.75 };
const CAT_COLOR: Record<Category, string> = { 'Large Cap': '#3B82F6', 'Flexi Cap': '#F97316', 'Mid Cap': '#14B8A6', 'Small Cap': '#EAB308', Hybrid: '#EC4899', Debt: '#8B5CF6', Other: '#64748B' };
const POS = '#16AA60';
const NEG = '#EF4444';
const DARK = '#1A1C20';
const LIGHT = '#FFFFFF';
/** Chart colours that read well on each theme's card background. */
interface ChartTheme { grid: string; tick: string; card: string; series: string[]; gauge: [string, string, string] }
const CHART: Record<Theme, ChartTheme> = {
  dark: { grid: '#33373E', tick: '#9CA3AD', card: '#22252A', series: ['#4D9DF0', '#F6A21C', '#2BD47A'], gauge: ['#0F6B3E', '#33373E', '#7F1D1D'] },
  light: { grid: '#E1E4E9', tick: '#6B7280', card: '#FFFFFF', series: ['#1D6ED3', '#D97706', '#0E9F55'], gauge: ['#BBF0D2', '#E1E4E9', '#FECACA'] }
};
const ChartCtx = createContext<ChartTheme>(CHART.dark);
const OPPOSITE: Record<string, string> = { rbi_rate_cut: 'rbi_rate_hike', rbi_rate_hike: 'rbi_rate_cut', fed_rate_cut: 'fed_rate_hike', fed_rate_hike: 'fed_rate_cut' };
const GOALS: Array<{ id: GoalId; label: string; sub: string; icon: typeof House; horizon: number; risk?: RiskProfile }> = [
  { id: 'wealth', label: 'Wealth Creation', sub: 'Long-term compounding', icon: TrendingUp, horizon: 10 },
  { id: 'home', label: 'Home Down Payment', sub: 'Planned property milestone', icon: House, horizon: 5 },
  { id: 'education', label: "Child's Education", sub: 'Higher studies corpus', icon: GraduationCap, horizon: 12 },
  { id: 'retirement', label: 'Retirement Corpus', sub: 'Financial independence', icon: Sunset, horizon: 20 },
  { id: 'car', label: 'Buy a Car / Travel', sub: 'Lifestyle purchase', icon: Car, horizon: 3 },
  { id: 'emergency', label: 'Emergency Fund', sub: 'Instant liquidity & safety', icon: Umbrella, horizon: 1, risk: 'Conservative' },
  { id: 'tax', label: 'Tax Saving (ELSS)', sub: 'Section 80C + growth', icon: ReceiptIndianRupee, horizon: 3 },
  { id: 'swp', label: 'Regular Income (SWP)', sub: 'Steady monthly cashflow', icon: Wallet, horizon: 5, risk: 'Conservative' },
  { id: 'parking', label: 'Short-Term Parking', sub: 'Safe parking (<2 yrs)', icon: Clock, horizon: 1, risk: 'Conservative' }
];
const DEFAULT_PROFILE: Profile = {
  goal: 'wealth', target: 10000000, horizon: 10, sip: 25000, lumpsum: 200000, existing: [BENCHMARK_CODE],
  risk: 'Moderate', maxEr: 2.0, maxDD: 0, amcs: [], policies: ['rbi_rate_hike', 'fed_rate_hike'], done: false
};
const MFAPI = 'https://api.mfapi.in';
const STALE_MS = 6 * 3600 * 1000;
const HISTORY_DAYS = 5 * 365 + 30;
const TABS: Array<{ id: TabId; label: string; icon: typeof House }> = [
  { id: 'home', label: 'Advisor', icon: Sparkles }, { id: 'rank', label: 'Rankings', icon: Trophy }, { id: 'screener', label: 'Screener', icon: Filter },
  { id: 'radar', label: 'Policy Radar', icon: RadarIcon }, { id: 'data', label: 'Holdings', icon: Layers }
];
const KEY = { profile: 'mfpulse.v2.profile', cache: 'mfpulse.v2.navcache', custom: 'mfpulse.v2.custom', uploads: 'mfpulse.v2.uploads', ui: 'mfpulse.v2.ui', sync: 'mfpulse.v2.lastsync', theme: 'mfpulse.v3.theme', latest: 'mfpulse.v2.latestnav', universe: 'mfpulse.v2.universe' };
/** Every scheme's latest NAV, straight from AMFI (one small file covers all AMCs). */
const AMFI_NAV_URL = 'https://portal.amfiindia.com/spages/NAVAll.txt';
/** Weekly fund-ranking files (mf-pulse-data repo, then this repo's data branch), published by the "Fund universe data" workflow; the newest wins. Empty = bundled file only. */
const REMOTE_UNIVERSE: string[] = String(import.meta.env.VITE_UNIVERSE_URL || '').split(/\s+/).filter(Boolean);
/** code → [latest NAV, ISO date] */
type LatestNav = Record<string, [number, string]>;
/** Live NAV histories kept on the phone for funds outside the built-in set (oldest dropped first). */
const MAX_EXTRA_HISTORIES = 60;

/* =============================== utilities =============================== */
const store = {
  get<T>(key: string, fallback: T): T { try { const v = window.localStorage.getItem(key); return v == null ? fallback : (JSON.parse(v) as T); } catch { return fallback; } },
  set(key: string, value: unknown): boolean { try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  del(key: string): void { try { window.localStorage.removeItem(key); } catch { /* storage unavailable */ } }
};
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
const signTone = (x: number, d = 1) => (Number(x.toFixed(d)) === 0 ? 'text-muted' : x > 0 ? 'text-pos' : 'text-neg');
const signed = (x: number, d = 1) => { const r = Number(x.toFixed(d)); return r === 0 ? (0).toFixed(d) : (r > 0 ? '+' : '') + r.toFixed(d); };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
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
function decodeSample(h: string): NavPoint[] {
  const base = dayNum(HIST_BASE);
  return h.split(' ').filter(Boolean).map(tok => { const [o, v] = tok.split(':'); return [base + Number(o), Number(v)] as NavPoint; });
}
function decodeCache(h: string): NavPoint[] {
  return h.split(' ').filter(Boolean).map(tok => { const [d, v] = tok.split(':'); return [Number(d), Number(v)] as NavPoint; }).filter(p => isNum(p[0]) && isNum(p[1]) && p[1] > 0);
}
const encodeCache = (pts: NavPoint[]) => pts.map(([d, v]) => `${d}:${+v.toFixed(4)}`).join(' ');
/* =============================== fund assembly =============================== */
function holdingsFromUpload(u: Upload): { top: HoldingRow[]; sectors: Record<string, number> } {
  const equity = u.rows.filter(r => r.sector !== 'Cash' && r.sector !== 'Debt');
  const sectors: Record<string, number> = {};
  for (const r of equity) { const s = SECTORS.includes(r.sector) ? r.sector : 'Other'; sectors[s] = (sectors[s] || 0) + r.weight; }
  return { top: [...equity].sort((a, b) => b.weight - a.weight).slice(0, 10), sectors };
}
const DEEP_KEYS = new Set<keyof Metrics>(['alpha', 'beta', 'roll3', 'roll3Min', 'rollHit', 'roll3Beat', 'upCap', 'downCap', 'ir', 'te', 'mdd5', 'recov', 'age']);
function assembleFunds(seeds: FundSeed[], cache: NavCache, uploads: Uploads, latest: LatestNav = {}): Fund[] {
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
    const isDebt = seed.category === 'Debt', isLiquid = isDebt && isLiquidLike(seed.sub + ' ' + seed.name);
    const { m, t } = computeLive(h, bench && bench.t.length ? bench : null, isDebt, isLiquid);
    const base = seed.metrics;
    // benchmark-relative and long-window figures come from the 7-year, category-benchmark build when it has them
    const pick = (k: keyof Metrics): number | null => (DEEP_KEYS.has(k) && base && isNum(base[k]) ? (base[k] as number)
      : src === 'live' && isNum(m[k]) ? (m[k] as number) : base && isNum(base[k]) ? (base[k] as number) : (m[k] ?? null));
    const live = Object.fromEntries(METRIC_KEYS.map(k => [k, pick(k)])) as unknown as Metrics;
    const usedLive = (['cagr1', 'cagr3', 'cagr5', 'roll1', 'sharpe', 'sortino', 'sd', 'mdd'] as Array<keyof Metrics>).filter(k => src === 'live' && isNum(m[k])).length;
    const liveTech: Technicals = src === 'live' || !seed.tech ? t : seed.tech;
    const up = uploads[seed.code];
    let holdings = seed.holdings, sectors = seed.sectors, holdingsSource: Fund['holdingsSource'] = seed.holdings.length ? 'factsheet' : 'none';
    if (up && up.rows.length) { const x = holdingsFromUpload(up); holdings = x.top; sectors = x.sectors; holdingsSource = 'upload'; }
    const lastP = h.length ? h[h.length - 1] : null, prevP = h.length > 1 ? h[h.length - 2] : null;
    // AMFI's daily file gives every fund today's NAV, even ones whose full history isn't on the phone
    const amfi = latest[seed.code], amfiDay = amfi ? dayNum(amfi[1]) : -1;
    const refP: NavPoint | null = lastP ?? (seed.snapNav && seed.snapDate ? [dayNum(seed.snapDate), seed.snapNav] : null);
    const useAmfi = !!amfi && (!refP || amfiDay > refP[0]);
    const nav = useAmfi ? amfi[0] : lastP ? lastP[1] : seed.snapNav ?? null;
    return {
      ...seed, holdings, sectors, hist: h, histSource: src, nav, navDate: useAmfi ? amfi[1] : lastP ? isoOf(lastP[0]) : seed.snapDate || null,
      dayChange: useAmfi ? (refP && amfiDay - refP[0] <= 4 ? amfi[0] / refP[1] - 1 : null) : lastP && prevP && lastP[0] - prevP[0] <= 4 ? lastP[1] / prevP[1] - 1 : null,
      live, liveTech, metricsSource: usedLive >= 7 ? 'live' : usedLive > 0 ? 'mixed' : 'snapshot', holdingsSource, uploadMonth: up ? up.month : null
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
async function getText(url: string, timeoutMs = 30000): Promise<string> {
  const res = await Promise.race([
    fetch(url, { headers: { Accept: 'text/plain' } }),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Request timed out')), timeoutMs))
  ]);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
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
function blankSeed(code: string, name: string, amc: string, category: Category, sub: string, eligible: boolean, origin: FundSeed['origin']): FundSeed {
  const short = shortName(name);
  return {
    code, name, short: short.length > 34 ? short.slice(0, 33) + '…' : short, amc, category, sub, riskometer: '—', benchmark: '',
    aum: null, er: null, erReg: null, cash: 0, duration: category === 'Debt' ? debtDuration(sub) ?? 2 : null,
    marketCap: { large: 0, mid: 0, small: 0, cash: 0, debt: category === 'Debt' ? 95 : 0, other: 0 }, sectors: {}, holdings: [],
    metrics: null, tech: null, hist: '', custom: origin === 'added', eligible, origin
  };
}
function seedFromMeta(code: string, meta: MfMeta): FundSeed {
  const name = (meta.scheme_name || `Scheme ${code}`).trim();
  const cls = classifyScheme(meta.scheme_category || '', name);
  return blankSeed(code, name, meta.fund_house ? normalizeAmc(meta.fund_house) : '—', cls.bucket, cls.sub, cls.eligible, 'added');
}
/** Every AMC's Direct Growth schemes from the bundled universe.json (built in CI from AMFI + MFapi.in). */
function seedsFromUniverse(u: UniverseFile, skip: Set<string>): FundSeed[] {
  const out: FundSeed[] = [];
  for (const r of u.rows) {
    const [code, name, ai, si, b, el, nav, date, m, t] = r;
    if (skip.has(code)) continue;
    const fileBucket = BUCKET_FROM_CODE[b] || 'Other', sub = u.subs[si] || '';
    // re-classify with the app's current rules (the file may come from an older build); keep the file's view if the rules can't place it
    const cls = classifyScheme(`${kindFor(fileBucket, sub)} - ${sub}`, name);
    const keepFile = cls.bucket === 'Other' && fileBucket !== 'Other';
    const seed = blankSeed(code, name, u.amcs[ai] || '—', keepFile ? fileBucket : cls.bucket, sub, keepFile ? el === 1 : cls.eligible, 'universe');
    seed.metrics = unpackMetrics(m);
    seed.tech = unpackTech(t);
    const fx = r[10];
    if (fx) {
      seed.er = fx[0]; seed.aum = fx[1];
      if (fx[3]) seed.managers = fx[3];
      const age = fx[2] ? (Date.parse(u.asOf) - Date.parse(fx[2])) / (365.25 * 864e5) : NaN;
      if (seed.metrics && Number.isFinite(age) && age > 0) seed.metrics = { ...seed.metrics, age };
    }
    seed.snapNav = nav;
    seed.snapDate = date;
    seed.asOf = u.asOf;
    out.push(seed);
  }
  return out;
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
/** Worst top-10 overlap with any fund the user already holds. */
function worstOverlap(f: Fund, existing: Fund[]): Scored['overlap'] {
  let worst: Scored['overlap'] = { pct: 0, with: null, common: [] };
  for (const e of existing) { if (e.code === f.code) continue; const o = overlap(f, e); if (o.pct > worst.pct) worst = { pct: o.pct, with: e, common: o.common }; }
  return worst;
}
/**
 * 100-point score. Funds without holdings data (most of the all-AMC list) get the policy and overlap parts of
 * their category peers that do have holdings, so they are compared fairly instead of sitting at a flat midpoint.
 */
const NO_QUALITY: Quality = { score: 0, pillars: [], peers: 0, peerKey: '', style: 'active', flags: [], bench: null };
const toInput = (f: Fund, plan: Plan): ScoreInput => { const pv = planView(f, plan); return { code: f.code, name: f.name, category: f.category, sub: f.sub, er: pv.er, aum: f.aum, m: pv.m }; };
/** Analysis score (0–100, peer-relative) adjusted by policy fit and overlap only where the fund's holdings are known. Momentum only sets the entry signal. */
function scoreFund(f: Fund, q: Quality, keys: string[], existing: Fund[], lumpsum: number): Scored {
  const limited = !f.holdings.length && f.category !== 'Debt';
  const pol = limited ? { impact: 0, contrib: [] as Contribution[] } : policyImpact(f, keys);
  const worst = limited || !existing.length ? { pct: 0, with: null, common: [] } : worstOverlap(f, existing);
  const policyAdj = keys.length ? clamp(pol.impact, -10, 10) * 0.75 : 0;
  const overlapAdj = -10 * clamp(worst.pct / 40, 0, 1);
  const entry: Entry = lumpsum > 0 && f.category !== 'Debt' && isNum(f.liveTech.rsi) && f.liveTech.rsi > 70 ? 'Stagger via STP/SIP' : 'Good to Deploy';
  return { fund: f, q, quality: q.score, policyAdj, overlapAdj, total: clamp(q.score + policyAdj + overlapAdj, 0, 100), impact: pol.impact, contrib: pol.contrib, overlap: worst, entry, limited };
}
function reasonsFor(s: Scored, plan: Plan, keys: string[], existing: Fund[]): string[] {
  const f = s.fund;
  const out = explainQuality(toInput(f, plan), s.q);
  if (keys.length && !s.limited && Math.abs(s.impact) >= 0.5) {
    const top = s.contrib.find(c => Math.sign(c.c) === Math.sign(s.impact));
    const label = top ? `${top.weight.toFixed(0)}% in ${top.sector}` : 'its sector mix';
    out.push(s.impact > 0 ? `Policy tailwind ${signed(s.impact)}/10 under your active scenarios, led by ${label}.` : `Policy headwind ${signed(s.impact)}/10 (${label}), but it still ranks first.`);
  }
  if (existing.length && !s.limited && s.overlap.with && s.overlap.pct >= 1) out.push(`${s.overlap.pct.toFixed(1)}% top-10 overlap with ${s.overlap.with.short}.`);
  if (s.q.flags.includes('unrecovered')) out.push('Still below its 5-year peak NAV.');
  if (s.entry !== 'Good to Deploy') out.push(`RSI ${num(f.liveTech.rsi, 0)} is overbought: put the lumpsum in over 3–6 months (STP) instead of all at once.`);
  return out.slice(0, 4);
}
function allocate(picks: Pick[], total: number, step: number, field: 'sip' | 'lump') {
  let used = 0;
  for (const p of picks) { p[field] = Math.floor((total * p.weight) / step) * step; used += p[field]; }
  if (picks.length) { const big = picks.reduce((a, b) => (b.weight > a.weight ? b : a)); big[field] += total - used; }
}
/** The goal's allocation (years × risk, see blueprint() in engine.ts) with the drawdown guardrail and fund minimums applied. */
function goalSlots(p: Profile): { slots: Slot[]; risk: RiskProfile; notes: string[]; fixed: boolean } {
  let bp = blueprint(p.goal, p.horizon, p.risk);
  const extra: string[] = [];
  if (!bp.fixed && p.maxDD && p.maxDD <= 10 && bp.risk !== 'Conservative') { bp = blueprint(p.goal, p.horizon, 'Conservative'); extra.push(`Your ${p.maxDD}% drawdown limit caps the risk level at Conservative.`); }
  else if (!bp.fixed && p.maxDD && p.maxDD <= 20 && bp.risk === 'Aggressive') { bp = blueprint(p.goal, p.horizon, 'Moderate'); extra.push(`Your ${p.maxDD}% drawdown limit caps the risk level at Moderate.`); }
  const { slots, merged } = mergeSmallSlots(bp.slots, p.sip, p.lumpsum);
  return { slots, risk: bp.risk, notes: [...bp.notes, ...extra, ...merged], fixed: bp.fixed };
}
/** A 3-year record (1 year for liquid-type debt) before a fund can be recommended. */
const hasTrackRecord = (f: Fund) => isNum(f.live.cagr3) || (f.category === 'Debt' && isNum(f.live.cagr1));
function buildBasket(funds: Fund[], profile: Profile, plan: Plan) {
  const { slots, risk, notes, fixed } = goalSlots(profile);
  const owned = new Set(profile.existing);
  const existing = funds.filter(f => owned.has(f.code));
  const keys = profile.policies.filter(k => POLICIES[k]);
  const qmap = qualityScores(funds.filter(f => isNum(f.live.cagr1) || isNum(f.live.cagr3)).map(f => toInput(f, plan)));
  const scored = funds.map(f => scoreFund(f, qmap.get(f.code) ?? NO_QUALITY, keys, existing, profile.lumpsum));
  const byType = new Map<string, Scored[]>();
  for (const s of scored) if (s.q.peers && hasTrackRecord(s.fund) && !/\betf\b/i.test(s.fund.sub)) { const a = byType.get(s.q.peerKey); if (a) a.push(s); else byType.set(s.q.peerKey, [s]); }
  for (const a of byType.values()) a.sort((x, y) => y.quality - x.quality).forEach((s, i) => { s.rank = { pos: i + 1, of: a.length }; });
  const picks: Pick[] = [];
  const used = new Set<string>();
  for (const slot of slots) {
    // ETFs need a demat account and can't take a SIP, so baskets use regular mutual fund schemes only
    const open = scored.filter(s => s.fund.category === slot.category && !owned.has(s.fund.code) && !used.has(s.fund.code) && !/\betf\b/i.test(s.fund.sub));
    const re = slot.pool;
    const bySub = re ? open.filter(s => re.test(s.fund.sub)) : open.filter(s => s.fund.eligible !== false);
    const inSlot = bySub.length || !re ? bySub : open.filter(s => re.test(s.fund.name) && !/etf$|\bsilver\b/i.test(s.fund.name));
    const tracked = inSlot.filter(s => hasTrackRecord(s.fund));
    const candidates = tracked.length ? tracked : inSlot;
    // quality gate: skip funds under ₹100 Cr or under 3 years old when enough alternatives exist
    const gated = candidates.filter(s => !s.q.flags.includes('small') && !s.q.flags.includes('young'));
    const pool0 = gated.length >= 2 ? gated : candidates;
    const prefs = pool0.filter(s => (!profile.amcs.length || profile.amcs.includes(s.fund.amc)) && (!isNum(planView(s.fund, plan).er) || (planView(s.fund, plan).er as number) <= profile.maxEr));
    if (!prefs.length && pool0.length) notes.push(`No ${slot.label} fund met your AMC / expense-ratio filters, so the best overall one was used.`);
    const base = prefs.length ? prefs : pool0;
    const within = profile.maxDD ? base.filter(s => isNum(s.fund.live.mdd) && s.fund.live.mdd >= -profile.maxDD / 100) : base;
    let pool: Scored[];
    if (within.length || !profile.maxDD) pool = [...within].sort((a, b) => b.total - a.total);
    else {
      pool = [...base].sort((a, b) => (b.fund.live.mdd ?? -1) - (a.fund.live.mdd ?? -1));
      if (pool.length) notes.push(`No ${slot.label} fund stayed within your ${profile.maxDD}% drawdown limit over 3 years, so the one with the shallowest drawdown was used.`);
    }
    if (pool.length) {
      used.add(pool[0].fund.code);
      picks.push({ ...pool[0], slot, category: slot.category, weight: slot.weight, sip: 0, lump: 0, reasons: [], runnerUp: pool[1] || null, cagr: 0, compared: candidates.length });
    } else notes.push(`No ${slot.label} fund is available yet.`);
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
  const ranked = scored.filter(s => s.fund.category !== 'Other' && hasTrackRecord(s.fund));
  return {
    risk, fixed, downgraded: !fixed && risk !== profile.risk, picks, scored, blended, planning, keys, existing, notes,
    rankedCount: ranked.length, amcCount: new Set(ranked.map(s => s.fund.amc)).size
  };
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
    <section className={cx('rounded-3xl border border-line bg-card shadow-sm shadow-black/5', className)}>
      {(title || right) && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-2 pt-4">
          {Icon && <Icon size={16} className="text-accent-text" aria-hidden="true" />}
          {title && <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">{title}</h3>}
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
    pos: 'bg-pos/10 text-pos ring-pos/25', neg: 'bg-neg/10 text-neg ring-neg/25', warn: 'bg-warn/10 text-warn ring-warn/25',
    info: 'bg-info/10 text-info ring-info/25', neutral: 'bg-card2 text-ink2 ring-line', dark: 'bg-ink text-bg ring-ink'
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
      className={cx('shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors', active ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-card2 text-ink2 active:bg-line')}>{children}</button>
  );
}
function Segmented<T extends string>({ options, value, onChange }: { options: T[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-xl border border-line bg-card2 p-1" role="group">
      {options.map(o => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}
          className={cx('rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors', value === o ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted')}>{o}</button>
      ))}
    </div>
  );
}
function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'pos' | 'neg' }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-card2 px-3 py-2.5">
      <div className="truncate text-xs text-muted">{label}</div>
      <div className={cx('mt-0.5 truncate text-base font-bold tabular-nums', tone === 'pos' ? 'text-pos' : tone === 'neg' ? 'text-neg' : 'text-ink')}>{value}</div>
      {sub && <div className="truncate text-xs text-muted">{sub}</div>}
    </div>
  );
}
const TONE_COLOR = { pos: '#16AA60', neutral: '#64748B', warn: '#D97706', neg: '#EF4444' } as const;
/** Half-circle gauge, 0–100. */
function ScoreGauge({ value, label, color }: { value: number | null; label: string; color: string }) {
  const c = Math.PI * 40, v = value == null ? 0 : clamp(value, 0, 100) / 100;
  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 100 58" className="h-[72px] w-[124px]" role="img" aria-label={`${label}: ${value ?? 'not applicable'}`}>
        <path d="M10 50 A40 40 0 0 1 90 50" fill="none" stroke="currentColor" className="text-line" strokeWidth="9" strokeLinecap="round" />
        {value != null && v > 0 && <path d="M10 50 A40 40 0 0 1 90 50" fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${c * v} ${c}`} />}
        <text x="50" y="49" textAnchor="middle" className="fill-ink" style={{ font: '800 21px Inter, system-ui, sans-serif' }}>{value == null ? '–' : value}</text>
      </svg>
      <div className="text-xs font-semibold text-muted">{label}</div>
    </div>
  );
}
/** Verdict card: long-term quality and entry-timing gauges, a one-line verdict, and the reasons. */
function VerdictCard({ s, plan, compact }: { s: Scored; plan: Plan; compact?: boolean }) {
  const f = s.fund;
  const v = fundVerdict(toInput(f, plan), s.q, { rsi: f.liveTech.rsi, dma200: f.liveTech.dma200, nav: f.nav }, s.rank);
  const color = TONE_COLOR[v.tone];
  if (compact) return (
    <div className="mt-2 flex items-center gap-2 rounded-xl border-l-4 bg-card2 px-3 py-2" style={{ borderColor: color }}>
      <span className="min-w-0 flex-1 text-xs font-semibold leading-snug text-ink">{v.title}</span>
      <span className="shrink-0 text-[11px] tabular-nums text-muted">Q {v.quality}{v.timing != null ? ` · T ${v.timing}` : ''}</span>
    </div>
  );
  return (
    <section className="rounded-2xl border border-line border-l-4 bg-card p-4" style={{ borderLeftColor: color }} aria-label="Verdict">
      <div className="flex justify-around">
        <ScoreGauge value={v.quality} label="Long-term quality" color={color} />
        <ScoreGauge value={v.timing} label="Entry timing now" color={v.timing == null ? color : v.timing >= 60 ? TONE_COLOR.pos : v.timing >= 40 ? TONE_COLOR.neutral : TONE_COLOR.warn} />
      </div>
      <div className="mt-3 text-xs text-muted">Nivesh Mitra verdict</div>
      <h3 className="mt-0.5 text-xl font-extrabold leading-tight text-ink">{v.title}</h3>
      {v.note && <p className="mt-1 text-xs text-muted">{v.note}</p>}
      <ul className="mt-2 space-y-1.5 text-sm text-ink2">{v.bullets.map(b => <li key={b} className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} />{b}</li>)}</ul>
    </section>
  );
}
const PILLAR_COLOR: Record<PillarKey, string> = { consistency: '#3B82F6', riskAdj: '#10B981', downside: '#14B8A6', returns: '#F97316', tracking: '#3B82F6', cost: '#A78BFA', size: '#64748B' };
const peerText = (q: Quality) => q.peerKey.startsWith('P|') ? 'funds tracking the same index' : q.peerKey === 'ELSS' ? 'ELSS funds' : `${q.peerKey.replace(/^.*\|/, '').replace(/-/g, ' ')} funds`;
/** Analysis score broken into its pillars (each bar = how the fund ranks among its peers on that pillar), plus policy and overlap adjustments. */
function ScoreBar({ s }: { s: Scored }) {
  const pillars = s.q.pillars.filter(p => p.v != null);
  return (
    <div>
      <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full" role="img" aria-label="Score breakdown">
        {pillars.map(p => (
          <div key={p.k} className="relative h-full bg-line" style={{ flexGrow: p.w, flexBasis: 0 }} title={`${PILLAR_LABEL[p.k]}: ${Math.round((p.v as number) * 100)}/100`}>
            <div className="absolute inset-y-0 left-0" style={{ width: `${(p.v as number) * 100}%`, background: PILLAR_COLOR[p.k] }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-ink2">
        {pillars.map(p => (
          <span key={p.k} className="flex min-w-0 items-center gap-1.5"><span className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: PILLAR_COLOR[p.k] }} /><span className="truncate">{PILLAR_LABEL[p.k]}</span><b className="ml-auto tabular-nums text-ink">{Math.round((p.v as number) * 100)}</b></span>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-muted">Ranked against {s.q.peers} {peerText(s.q)}{s.q.bench ? `, benchmark ${BENCH_LABEL[s.q.bench]}` : ''}.{s.policyAdj ? ` Policy ${signed(s.policyAdj)}.` : ''}{s.overlapAdj ? ` Overlap ${signed(s.overlapAdj)}.` : ''}</p>
    </div>
  );
}
function RsiGauge({ value }: { value: number | null }) {
  const ct = useContext(ChartCtx);
  const v = isNum(value) ? clamp(value, 0, 100) : null;
  const arc = (a0: number, a1: number) => {
    const p = (a: number) => [90 + 70 * Math.cos(Math.PI * (1 - a / 100)), 86 - 70 * Math.sin(Math.PI * (1 - a / 100))];
    const [x0, y0] = p(a0), [x1, y1] = p(a1);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)} A70 70 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  };
  const ang = v == null ? 0 : Math.PI * (1 - v / 100);
  return (
    <div className="flex flex-col items-center text-ink">
      <svg viewBox="0 0 180 100" className="w-44 max-w-full" role="img" aria-label={`RSI 14: ${v == null ? 'not available' : v.toFixed(0)}`}>
        <path d={arc(0, 30)} stroke={ct.gauge[0]} strokeWidth="14" fill="none" />
        <path d={arc(30, 70)} stroke={ct.gauge[1]} strokeWidth="14" fill="none" />
        <path d={arc(70, 100)} stroke={ct.gauge[2]} strokeWidth="14" fill="none" />
        {v != null && <line x1="90" y1="86" x2={(90 + 58 * Math.cos(ang)).toFixed(1)} y2={(86 - 58 * Math.sin(ang)).toFixed(1)} stroke="currentColor" strokeWidth="3" strokeLinecap="round" />}
        <circle cx="90" cy="86" r="5" fill="currentColor" />
      </svg>
      <div className="-mt-1 text-2xl font-bold tabular-nums">{v == null ? '—' : v.toFixed(0)}</div>
      <div className={cx('text-xs font-semibold', v != null && v >= 70 ? 'text-neg' : v != null && v <= 30 ? 'text-pos' : 'text-muted')}>RSI (14) · {v == null ? 'n/a' : v >= 70 ? 'Overbought' : v <= 30 ? 'Oversold' : 'Neutral zone'}</div>
    </div>
  );
}
interface TipItem { name?: string; value?: number | string; color?: string; fill?: string; stroke?: string; dataKey?: string; payload?: { fill?: string } }
function ChartTip({ active, payload, label, fmt, labelFmt }: { active?: boolean; payload?: TipItem[]; label?: string | number; fmt?: (v: number) => string; labelFmt?: (l: string) => string }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="rounded-lg border border-line bg-card px-3 py-2 text-xs text-ink shadow-lg">
      {label != null && label !== '' && <div className="mb-1 text-muted">{labelFmt ? labelFmt(String(label)) : String(label)}</div>}
      {payload.filter(p => p.value != null).map((p, i) => (
        <div key={`${p.dataKey ?? ''}${i}`} className="flex items-center gap-2"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: p.color || p.fill || p.stroke || (p.payload && p.payload.fill) }} />{p.name}: <b>{fmt && typeof p.value === 'number' ? fmt(p.value) : String(p.value)}</b></div>
      ))}
    </div>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <div className="py-8 text-center text-sm text-muted">{children}</div>;
/** Large, faint logo behind the screen (the parent must be `relative isolate` or fixed + isolate). */
function Watermark() {
  return (
    <div className="pointer-events-none fixed inset-0 -z-10 flex items-center justify-center" aria-hidden="true">
      <img src={logoMark} alt="" className="w-[86vmin] max-w-[560px] opacity-[0.16] dark:opacity-[0.12]" />
    </div>
  );
}
/** The MF Nivesh Mitra mark on its charcoal tile. */
function LogoTile({ className }: { className?: string }) {
  return <div className={cx('flex shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#3c3f44] to-[#202328] p-1.5 shadow-lg shadow-black/30', className)}><img src={logoMark} alt="" className="h-full w-full object-contain" /></div>;
}
/** Logo tile + "MF Nivesh Mitra" wordmark, as in the app header. */
function Brand({ size = 'md' }: { size?: 'md' | 'sm' }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <LogoTile className={size === 'md' ? 'h-11 w-11' : 'h-9 w-9'} />
      <div className="min-w-0 leading-none">
        <div className="text-[10px] font-bold tracking-[0.2em] text-gold">MF</div>
        <div className={cx('truncate font-extrabold tracking-tight text-ink', size === 'md' ? 'text-xl' : 'text-lg')}>Nivesh Mitra</div>
      </div>
    </div>
  );
}
function SheetHeader({ title, onClose, back, right }: { title: string; onClose: () => void; back?: boolean; right?: ReactNode }) {
  return (
    <div className="pt-safe sticky top-0 z-10 border-b border-line bg-card text-ink">
      <div className="flex h-14 items-center gap-2 px-2">
        <button type="button" onClick={onClose} className="rounded-full p-2 active:bg-card/10" aria-label={back ? 'Back' : 'Close'}>{back ? <ChevronLeft size={22} /> : <X size={22} />}</button>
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
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{g === 'domestic' ? <Landmark size={13} /> : <Globe size={13} />}{g === 'domestic' ? 'Domestic' : 'Foreign / global'}</div>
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
/** One-screen planner: the user picks only purpose, amount, years and risk; everything else is automatic. */
const RISK_COPY: Record<RiskProfile, { label: string; sub: string }> = {
  Conservative: { label: 'Low', sub: 'Safety first' },
  Moderate: { label: 'Medium', sub: 'Some swings OK' },
  Aggressive: { label: 'High', sub: 'Max growth' }
};
const AMOUNT_PRESETS = { sip: [2000, 5000, 10000, 25000], lump: [50000, 100000, 500000, 1000000] };
function Wizard({ profile, onSave, onClose }: { profile: Profile; funds: Fund[]; step: number; setStep: (n: number) => void; onSave: (p: Profile) => void; onClose: () => void }) {
  const [goalId, setGoalId] = useState<GoalId>(profile.goal);
  const [mode, setMode] = useState<'sip' | 'lump'>(profile.sip === 0 && profile.lumpsum > 0 ? 'lump' : 'sip');
  const [amount, setAmount] = useState<number>(profile.sip === 0 && profile.lumpsum > 0 ? profile.lumpsum : profile.sip || 10000);
  const [years, setYears] = useState<number>(profile.horizon);
  const [risk, setRisk] = useState<RiskProfile>(profile.risk);
  const goal = GOALS.find(g => g.id === goalId) || GOALS[0];
  const fixedYears = goalId === 'emergency' || goalId === 'parking';
  const fixedRisk = FIXED_RISK_GOALS.includes(goalId);
  const min = mode === 'sip' ? 500 : 1000;
  const ok = amount >= min;
  const pickGoal = (g: typeof GOALS[number]) => { setGoalId(g.id); setYears(g.horizon); if (g.risk) setRisk(g.risk); };
  const save = () => {
    if (!ok) return;
    onSave({
      ...profile, goal: goalId, horizon: fixedYears ? goal.horizon : years, risk: fixedRisk ? goal.risk ?? risk : risk,
      sip: mode === 'sip' ? amount : 0, lumpsum: mode === 'lump' ? amount : 0,
      target: 0, maxDD: 0, maxEr: 2.5, amcs: [], existing: [], done: true
    });
  };
  const btn = (sel: boolean) => cx('rounded-2xl border text-left transition-colors', sel ? 'border-accent bg-accent/10 ring-1 ring-accent' : 'border-line bg-card2 active:bg-line');
  return (
    <div className="fixed inset-0 z-40 isolate flex flex-col bg-bg">
      <Watermark />
      <div className="pt-safe border-b border-line bg-card">
        <div className="mx-auto flex h-16 max-w-xl items-center gap-3 px-4">
          <div className="min-w-0 flex-1"><Brand size="sm" /></div>
          {profile.done && <button type="button" onClick={onClose} aria-label="Close" className="rounded-xl border border-line bg-card2 p-2 text-ink2"><X size={18} /></button>}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-xl space-y-4 px-4 pb-32 pt-5">
          <div>
            <h1 className="text-[26px] font-extrabold leading-tight tracking-tight text-ink">Plan my investment</h1>
            <p className="mt-1 text-sm text-muted">Answer four questions. Live NAVs, fund ranking, allocation and amounts are worked out for you.</p>
          </div>
          <section className="rounded-3xl border border-line bg-card p-4">
            <h2 className="text-sm font-bold text-ink">1. Purpose</h2>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {GOALS.map(g => (
                <button key={g.id} type="button" onClick={() => pickGoal(g)} aria-pressed={goalId === g.id} className={cx(btn(goalId === g.id), 'flex min-h-[92px] flex-col items-start gap-2 p-3')}>
                  <g.icon size={18} className="text-accent-text" aria-hidden="true" />
                  <span className="text-[13px] font-bold leading-tight text-ink">{g.label}</span>
                </button>
              ))}
            </div>
          </section>
          <section className="rounded-3xl border border-line bg-card p-4">
            <h2 className="text-sm font-bold text-ink">2. Amount</h2>
            <div className="mt-3"><Segmented options={['Monthly SIP', 'One-time']} value={mode === 'sip' ? 'Monthly SIP' : 'One-time'} onChange={v => { const m = v === 'Monthly SIP' ? 'sip' : 'lump'; setMode(m); setAmount(m === 'sip' ? 10000 : 100000); }} /></div>
            <div className="relative mt-3">
              <IndianRupee size={20} className="absolute left-3 top-4 text-faint" aria-hidden="true" />
              <input type="number" inputMode="numeric" min={min} step={mode === 'sip' ? 500 : 1000} value={amount || ''} aria-label="Amount in rupees"
                onChange={e => setAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                className="w-full rounded-2xl border border-line bg-card2 py-3 pl-10 pr-3 text-2xl font-extrabold tabular-nums text-ink focus:outline-none focus:ring-2 focus:ring-accent" />
            </div>
            <div className="mt-1 text-xs text-muted">{ok ? `${inrShort(amount)} ${mode === 'sip' ? 'every month' : 'once'}` : `Minimum ${inr(min)}`}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">{AMOUNT_PRESETS[mode].map(v => <Chip key={v} active={amount === v} onClick={() => setAmount(v)}>{inrShort(v)}</Chip>)}</div>
          </section>
          <section className={cx('rounded-3xl border border-line bg-card p-4', fixedYears && 'opacity-50')}>
            <h2 className="flex justify-between text-sm font-bold text-ink">3. Years <span className="text-lg tabular-nums">{fixedYears ? 'Any time' : `${years} ${years === 1 ? 'yr' : 'yrs'}`}</span></h2>
            <input type="range" min={1} max={30} value={years} disabled={fixedYears} onChange={e => setYears(Number(e.target.value))} className="mt-3 w-full accent-[#16AA60]" aria-label="Years" />
            <div className="flex justify-between text-xs text-faint"><span>1</span><span>30</span></div>
            {fixedYears && <p className="mt-1 text-xs text-muted">{goal.label} money must stay available, so years don't apply.</p>}
          </section>
          <section className={cx('rounded-3xl border border-line bg-card p-4', fixedRisk && 'opacity-50')}>
            <h2 className="text-sm font-bold text-ink">4. Risk appetite</h2>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {RISK_PROFILES.map(r => (
                <button key={r} type="button" disabled={fixedRisk} onClick={() => setRisk(r)} aria-pressed={risk === r} className={cx(btn(risk === r), 'p-3')}>
                  <div className="text-sm font-bold text-ink">{RISK_COPY[r].label}</div><div className="text-[11px] leading-tight text-muted">{RISK_COPY[r].sub}</div>
                </button>
              ))}
            </div>
            {fixedRisk && <p className="mt-2 text-xs text-muted">{goal.label} uses a fixed low-risk mix.</p>}
          </section>
        </div>
      </div>
      <div className="pb-safe border-t border-line bg-bg">
        <div className="mx-auto max-w-xl px-4 py-3">
          <button type="button" disabled={!ok} onClick={save}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent px-6 py-4 text-base font-bold text-accent-ink shadow-lg shadow-blue-500/20 active:bg-accent/90 disabled:opacity-50">
            <Sparkles size={18} aria-hidden="true" />Build my plan
          </button>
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
  const auto = profile.target <= 0;
  const onTrack = proj.value >= profile.target;
  const ct = useContext(ChartCtx);
  const donut = basket.picks.map(p => ({ name: p.slot.label, value: Math.round(p.weight * 1000) / 10, fill: CAT_COLOR[p.category] }));
  const horizons = [5, 10, 15].map(y => ({ name: `${y}Y`, ...futureValue(profile.sip, profile.lumpsum, basket.blended, y) }));
  const chart = horizons.map(h => ({ name: h.name, Invested: Math.round(h.invested), Gains: Math.max(0, Math.round(h.value - h.invested)) }));
  return (
    <div className="space-y-4">
      <Card title="My goal" icon={Target} right={<button type="button" onClick={onEdit} className="flex items-center gap-1 rounded-lg bg-card2 px-2.5 py-1.5 text-xs font-semibold text-ink2 active:bg-line"><SlidersHorizontal size={13} />Edit</button>}>
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent-text"><goal.icon size={22} /></div>
          <div className="min-w-0">
            <div className="text-base font-bold text-ink">{goal.label}: {auto ? `${inrShort(profile.sip || profile.lumpsum)}${profile.sip ? '/month' : ' once'} for` : `${inrShort(profile.target)} in`} {profile.horizon} yrs</div>
            <div className="text-xs text-muted">{inr(profile.sip)}/month + {inrShort(profile.lumpsum)} now · {basket.fixed ? 'goal recipe' : `${basket.risk}${basket.downgraded ? ' (capped)' : ''}`}{profile.maxDD ? ` · max drawdown ${profile.maxDD}%` : ''} · {plan}</div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Stat label="Projected corpus" value={inrShort(proj.value)} sub={`at ${pct(basket.planning)} a year`} tone={onTrack ? 'pos' : 'neg'} />
          {auto ? <Stat label="In today's money" value={inrShort(proj.value / Math.pow(1.06, profile.horizon))} sub={`invested ${inrShort(proj.invested)} · 6% inflation`} />
          : <Stat label={onTrack ? 'Status' : 'SIP needed'} value={onTrack ? 'On track' : inr(Math.ceil(need / 100) * 100)} sub={onTrack ? `${inrShort(proj.value - profile.target)} ahead` : `${inr(Math.ceil((need - profile.sip) / 100) * 100)}/mo more`} tone={onTrack ? 'pos' : 'neg'} />}
        </div>
        <p className="mt-2 text-xs text-muted">Planning return uses long-run category assumptions (large cap 11%, flexi 12%, mid 13%, small 14%, hybrid 9.5%, debt 7%), not recent returns.</p>
      </Card>
      <Card title="Recommended basket" icon={Sparkles} right={<span className="text-xs text-muted">{basket.rankedCount.toLocaleString('en-IN')} funds · {basket.amcCount} AMCs ranked</span>}>
        {basket.picks.length ? (
          <div className="space-y-3">
            {basket.picks.map(p => (
              <article key={p.fund.code} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: CAT_COLOR[p.category] }} />
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">{p.slot.label} · {(p.weight * 100).toFixed(0)}%</span>
                  <EntryBadge entry={p.entry} />
                </div>
                <button type="button" onClick={() => onOpen(p.fund.code)} className="mt-1 flex w-full items-center gap-1 text-left">
                  <span className="min-w-0 flex-1 truncate text-base font-bold text-ink">{p.fund.short}</span><ChevronRight size={18} className="text-faint" />
                </button>
                <div className="text-xs text-muted">{p.fund.amc}{p.fund.sub ? ` · ${p.fund.sub}` : ''}{p.runnerUp ? ` · runner-up ${p.runnerUp.fund.short} (${p.runnerUp.total.toFixed(0)})` : ''}</div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <div><div className="text-xs text-muted">SIP / month</div><div className="text-base font-bold tabular-nums">{inr(p.sip)}</div></div>
                  <div><div className="text-xs text-muted">Lumpsum</div><div className="text-base font-bold tabular-nums">{inr(p.lump)}</div></div>
                  <div className="text-right"><div className="text-xs text-muted">Score</div><div className="text-base font-bold tabular-nums text-accent-text">{p.total.toFixed(0)}<span className="text-xs text-faint">/100</span></div></div>
                </div>
                <VerdictCard s={p} plan={plan} compact />
                <div className="mt-2"><ScoreBar s={p} /></div>
                <ul className="mt-2 space-y-1">{p.reasons.map((r, i) => <li key={i} className="flex gap-2 text-sm text-ink2"><CircleCheck size={15} className="mt-0.5 shrink-0 text-pos" aria-hidden="true" />{r}</li>)}</ul>
                {p.entry !== 'Good to Deploy' && p.lump > 0 && <p className="mt-2 rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">Stagger plan: park {inr(p.lump)} in a liquid fund and move about {inr(Math.round(p.lump / 6 / 100) * 100)} a month over 6 months.</p>}
              </article>
            ))}
            {basket.notes.map((n, i) => <p key={i} className="text-xs text-warn">{n}</p>)}
            <p className="text-xs text-muted">Score = Fundamentals 35 + Policy fit 25 + Technical entry 20 + Low overlap 20, across every AMC&apos;s schemes with a 3-year record. Funds you already hold are excluded.</p>
          </div>
        ) : <Empty>No funds match this profile&apos;s categories.</Empty>}
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Category allocation" icon={Layers}>
          <div className="mx-auto h-44 w-44">
            <ResponsiveContainer width="100%" height={176}>
              <PieChart>
                <Pie data={donut} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} paddingAngle={2} stroke={ct.card}>{donut.map(d => <Cell key={d.name} fill={d.fill} />)}</Pie>
                <Tooltip content={<ChartTip fmt={v => `${v}%`} />} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-2 space-y-1.5 text-sm text-ink">{basket.picks.map(p => <li key={p.slot.key} className="flex items-center gap-2"><span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: CAT_COLOR[p.category] }} /><span className="min-w-0 truncate">{p.slot.label}</span><span className="ml-auto text-xs tabular-nums text-muted">{inr(p.sip)}/mo</span><b className="w-10 text-right tabular-nums">{(p.weight * 100).toFixed(0)}%</b></li>)}</ul>
        </Card>
        <Card title="Projected wealth" icon={TrendingUp} right={<Badge tone="info">Blended CAGR {pct(basket.blended)}</Badge>}>
          <div className="grid grid-cols-3 gap-2">{horizons.map(h => <div key={h.name} className="rounded-xl bg-card2 px-2 py-2"><div className="text-xs font-semibold text-muted">{h.name}</div><div className="text-sm font-bold tabular-nums">{inrShort(h.value)}</div><div className="text-[11px] text-muted">Inv {inrShort(h.invested)}</div></div>)}</div>
          <div className="mt-3 h-36">
            <ResponsiveContainer width="100%" height={144}>
              <BarChart data={chart} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ct.grid} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: ct.tick }} stroke={ct.grid} />
                <YAxis tickFormatter={(v: number) => inrShort(v)} tick={{ fontSize: 10, fill: ct.tick }} stroke={ct.grid} width={58} />
                <Tooltip content={<ChartTip fmt={v => inr(v)} />} cursor={{ fill: ct.grid, opacity: 0.4 }} />
                <Legend wrapperStyle={{ fontSize: 11, color: ct.tick }} />
                <Bar dataKey="Invested" stackId="a" fill="#64748B" />
                <Bar dataKey="Gains" stackId="a" fill={POS} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-xs text-muted">Uses each pick&apos;s 5-yr CAGR (3-yr if shorter). Past returns are not a forecast.</p>
        </Card>
      </div>
    </div>
  );
}

/* =============================== screener =============================== */
const PAGE = 40;
const selectCls = 'min-w-0 rounded-xl border border-line bg-card2 px-2.5 py-2 text-xs font-semibold text-ink2 focus:outline-none focus:ring-2 focus:ring-accent';
/* =============================== rankings by fund type =============================== */
const RANK_TYPES: Array<[string, string, string]> = [
  ['Large Cap', 'Large Cap', 'Equity'], ['Flexi Cap', 'Flexi, Multi, Focused & Value', 'Equity'], ['Mid Cap', 'Mid Cap', 'Equity'], ['Small Cap', 'Small Cap', 'Equity'], ['ELSS', 'ELSS (tax saver)', 'Equity'],
  ['Hybrid|baf', 'Balanced Advantage', 'Hybrid'], ['Hybrid|aggressive-hybrid', 'Aggressive Hybrid', 'Hybrid'], ['Hybrid|multi-asset', 'Multi Asset', 'Hybrid'], ['Hybrid|equity-savings', 'Equity Savings', 'Hybrid'],
  ['Hybrid|conservative-hybrid', 'Conservative Hybrid', 'Hybrid'], ['Hybrid|arbitrage', 'Arbitrage', 'Hybrid'],
  ['Debt|overnight', 'Overnight', 'Debt'], ['Debt|liquid', 'Liquid', 'Debt'], ['Debt|money-market', 'Money Market', 'Debt'], ['Debt|ultra-short', 'Ultra Short', 'Debt'], ['Debt|low-duration', 'Low Duration', 'Debt'],
  ['Debt|short-duration', 'Short Duration', 'Debt'], ['Debt|corporate-bond', 'Corporate Bond', 'Debt'], ['Debt|banking-psu', 'Banking & PSU', 'Debt'], ['Debt|gilt', 'Gilt', 'Debt'], ['Debt|dynamic-bond', 'Dynamic Bond', 'Debt'],
  ['Debt|medium', 'Medium Duration', 'Debt'], ['Debt|credit-risk', 'Credit Risk', 'Debt'],
  ['P|N50', 'Nifty 50 index', 'Index & Gold'], ['P|N100', 'Nifty 100 index', 'Index & Gold'], ['P|M150', 'Midcap 150 index', 'Index & Gold'], ['P|S250', 'Smallcap 250 index', 'Index & Gold'], ['P|N500', 'Nifty 500 index', 'Index & Gold'], ['P|gold', 'Gold', 'Index & Gold']
];
const RANK_FAMILIES = ['Equity', 'Hybrid', 'Debt', 'Index & Gold'];
function MiniPillars({ q }: { q: Quality }) {
  return (
    <div className="flex h-1.5 w-full gap-px overflow-hidden rounded-full" aria-hidden="true">
      {q.pillars.filter(p => p.v != null).map(p => <div key={p.k} className="relative h-full bg-line" style={{ flexGrow: p.w, flexBasis: 0 }}><div className="absolute inset-y-0 left-0" style={{ width: `${(p.v as number) * 100}%`, background: PILLAR_COLOR[p.k] }} /></div>)}
    </div>
  );
}
function RankingsTab({ scoredMap, universe, source, onOpen }: { scoredMap: Record<string, Scored>; universe: UniverseInfo | null; source: 'bundled' | 'weekly'; onOpen: (code: string) => void }) {
  const [fam, setFam] = useState(() => store.get<{ fam?: string }>(KEY.ui, {}).fam || 'Equity');
  const [type, setType] = useState('Large Cap');
  const [all, setAll] = useState(false);
  const groups = useMemo(() => {
    const g = new Map<string, Scored[]>();
    for (const s of Object.values(scoredMap)) {
      if (!s.q.peers || /\betf\b/i.test(s.fund.sub) || !hasTrackRecord(s.fund)) continue;
      const a = g.get(s.q.peerKey); if (a) a.push(s); else g.set(s.q.peerKey, [s]);
    }
    for (const a of g.values()) a.sort((x, y) => y.quality - x.quality);
    return g;
  }, [scoredMap]);
  const types = RANK_TYPES.filter(t => t[2] === fam && (groups.get(t[0])?.length ?? 0) > 0);
  const cur = types.some(t => t[0] === type) ? type : types[0]?.[0] ?? '';
  const rows = groups.get(cur) ?? [];
  const shown = all ? rows : rows.slice(0, 20);
  const pickFam = (f: string) => { setFam(f); setAll(false); store.set(KEY.ui, { ...store.get<Record<string, unknown>>(KEY.ui, {}), fam: f }); };
  return (
    <div className="space-y-4">
      <Card title="Fund rankings by type" icon={Trophy}>
        <p className="text-xs text-muted">Every fund is scored against its own type on consistency, risk-adjusted return, downside protection, returns, cost and size (index funds on tracking and cost). Live NAVs update on every sync; the rankings refresh weekly.</p>
        {universe && <p className="mt-1 text-xs text-ink2">Ranking data: NAVs to <b>{fmtDate(universe.asOf)}</b> · {source === 'weekly' ? 'weekly update' : 'built into this app'} {fmtDate(universe.builtAt)}</p>}
        <div className="mt-3 flex flex-wrap gap-1.5">{RANK_FAMILIES.map(f => <Chip key={f} active={fam === f} onClick={() => pickFam(f)}>{f}</Chip>)}</div>
        <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">{types.map(t => <Chip key={t[0]} active={cur === t[0]} onClick={() => { setType(t[0]); setAll(false); }}>{t[1]} <span className="text-faint">{groups.get(t[0])?.length}</span></Chip>)}</div>
      </Card>
      {rows.length ? (
        <div className="space-y-2">
          {shown.map((s, i) => {
            const f = s.fund, m = f.live, st = s.q.style;
            const facts = st === 'passive' ? [['Tracking err', pct(m.te, 2)], ['3Y', pct(m.cagr3)], ['Exp', isNum(f.er) ? `${num(f.er)}%` : '—']]
              : st === 'debt' ? [['1Y', pct(m.cagr1)], ['3Y', pct(m.cagr3)], ['Vol', pct(m.sd)], ['Exp', isNum(f.er) ? `${num(f.er)}%` : '—']]
                : [['Roll 3Y', pct(m.roll3)], ['5Y', pct(m.cagr5)], ['Down cap', pct(m.downCap, 0)], ['Exp', isNum(f.er) ? `${num(f.er)}%` : '—']];
            return (
              <button key={f.code} type="button" onClick={() => onOpen(f.code)} className="block w-full rounded-2xl border border-line bg-card p-3 text-left active:bg-card2">
                <div className="flex items-start gap-3">
                  <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold', i < 3 ? 'bg-accent text-accent-ink' : 'bg-card2 text-ink2')}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-ink">{f.short}</div>
                    <div className="truncate text-xs text-muted">{f.amc}{isNum(f.aum) ? ` · ₹${Math.round(f.aum).toLocaleString('en-IN')} Cr` : ''}{s.q.flags.includes('young') ? ' · under 3 yrs' : ''}{s.q.flags.includes('small') ? ' · small fund' : ''}</div>
                  </div>
                  <div className="text-right"><div className="text-lg font-bold tabular-nums text-accent-text">{s.quality.toFixed(0)}</div><div className="text-[10px] text-faint">/100</div></div>
                </div>
                <div className="mt-2"><MiniPillars q={s.q} /></div>
                <div className="mt-2 grid grid-cols-4 gap-1 text-[11px]">{facts.map(([l, v]) => <div key={l}><div className="text-faint">{l}</div><div className="font-semibold tabular-nums text-ink">{v}</div></div>)}</div>
              </button>
            );
          })}
          {rows.length > 20 && <button type="button" onClick={() => setAll(!all)} className="w-full rounded-2xl border border-line py-3 text-sm font-semibold text-accent-text">{all ? 'Show top 20' : `Show all ${rows.length}`}</button>}
        </div>
      ) : <Empty>No ranked funds of this type yet.</Empty>}
    </div>
  );
}
function ScreenerTab({ funds, scoredMap, plan, setPlan, compare, setCompare, onOpen, onCompare, onAdd, focusKey, asOf }: {
  funds: Fund[]; scoredMap: Record<string, Scored>; plan: Plan; setPlan: (p: Plan) => void; compare: string[]; setCompare: (c: string[]) => void;
  onOpen: (code: string) => void; onCompare: () => void; onAdd: () => void; focusKey: number; asOf: string | null;
}) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<Category | 'All'>('All');
  const [amc, setAmc] = useState('All');
  const [sub, setSub] = useState('All');
  const [risk, setRisk] = useState('All');
  const [sort, setSort] = useState('score');
  const [limit, setLimit] = useState(PAGE);
  const [warn, setWarn] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusKey) searchRef.current?.focus(); }, [focusKey]);
  useEffect(() => { setLimit(PAGE); }, [q, cat, amc, sub, risk, sort]);
  useEffect(() => { setSub('All'); }, [cat]);
  const amcCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of funds) if (cat === 'All' || f.category === cat) m.set(f.amc, (m.get(f.amc) || 0) + 1);
    return [...m.entries()].sort((x, y) => x[0].localeCompare(y[0]));
  }, [funds, cat]);
  const subs = useMemo(() => [...new Set(funds.filter(f => cat === 'All' || f.category === cat).map(f => f.sub).filter(Boolean))].sort(), [funds, cat]);
  const risks = useMemo(() => [...new Set(funds.map(f => f.riskometer).filter(r => r && r !== '—'))], [funds]);
  const totalAmcs = useMemo(() => new Set(funds.map(f => f.amc)).size, [funds]);
  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const scoreOf = (f: Fund) => scoredMap[f.code]?.total ?? -1;
    const hasData = (f: Fund) => isNum(f.live.cagr1) || isNum(f.live.cagr3);
    const sorters: Record<string, (a: Fund, b: Fund) => number> = {
      score: (a, b) => Number(hasData(b)) - Number(hasData(a)) || scoreOf(b) - scoreOf(a),
      c3: (a, b) => (planView(b, plan).m.cagr3 ?? -9) - (planView(a, plan).m.cagr3 ?? -9),
      c1: (a, b) => (planView(b, plan).m.cagr1 ?? -9) - (planView(a, plan).m.cagr1 ?? -9),
      sharpe: (a, b) => (b.live.sharpe ?? -9) - (a.live.sharpe ?? -9),
      mdd: (a, b) => (b.live.mdd ?? -9) - (a.live.mdd ?? -9),
      er: (a, b) => (planView(a, plan).er ?? 99) - (planView(b, plan).er ?? 99),
      name: (a, b) => a.short.localeCompare(b.short)
    };
    return funds.filter(f => (cat === 'All' || f.category === cat) && (amc === 'All' || f.amc === amc) && (sub === 'All' || f.sub === sub) && (risk === 'All' || f.riskometer === risk)
      && (!words.length || words.every(w => `${f.name} ${f.amc} ${f.sub}`.toLowerCase().includes(w)))).sort(sorters[sort]);
  }, [funds, scoredMap, plan, q, cat, amc, sub, risk, sort]);
  const listAmcs = useMemo(() => new Set(list.map(f => f.amc)).size, [list]);
  const toggleCmp = (code: string) => {
    setWarn('');
    if (compare.includes(code)) setCompare(compare.filter(c => c !== code));
    else if (compare.length >= 3) setWarn('Compare up to 3 funds – remove one first.');
    else setCompare([...compare, code]);
  };
  return (
    <div className="space-y-3">
      <div className="relative">
        <Search size={16} className="absolute left-3 top-3 text-faint" aria-hidden="true" />
        <input ref={searchRef} value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${funds.length.toLocaleString('en-IN')} schemes from ${totalAmcs} AMCs`} aria-label="Search funds"
          className="w-full rounded-2xl border border-line bg-card py-2.5 pl-9 pr-3 text-sm text-ink placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-accent" />
      </div>
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">
        <Chip active={cat === 'All'} onClick={() => setCat('All')}>All</Chip>
        {CATEGORIES.map(c => <Chip key={c} active={cat === c} onClick={() => setCat(cat === c ? 'All' : c)}>{c === 'Other' ? 'Thematic & other' : c}</Chip>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select value={amc} onChange={e => setAmc(e.target.value)} aria-label="AMC" className={selectCls}>
          <option value="All">All AMCs ({amcCounts.length})</option>
          {amcCounts.map(([a, n]) => <option key={a} value={a}>{a} ({n})</option>)}
        </select>
        <select value={sub} onChange={e => setSub(e.target.value)} aria-label="Scheme type" className={selectCls}>
          <option value="All">All types</option>
          {subs.map(x => <option key={x} value={x}>{x}</option>)}
        </select>
        <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort" className={selectCls}>
          <option value="score">Sort: score</option><option value="c3">3Y CAGR</option><option value="c1">1Y CAGR</option><option value="sharpe">Sharpe</option><option value="mdd">Smallest drawdown</option><option value="er">Expense ratio</option><option value="name">Name</option>
        </select>
        <select value={risk} onChange={e => setRisk(e.target.value)} aria-label="Riskometer" className={selectCls}>
          <option value="All">Any riskometer</option>
          {risks.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<Plan> options={['Direct', 'Regular']} value={plan} onChange={setPlan} />
        <button type="button" onClick={onAdd} className="ml-auto flex items-center gap-1 rounded-xl border border-line bg-card2 px-3 py-2 text-xs font-semibold text-ink2 active:bg-line"><Plus size={14} />Other plan / new fund</button>
      </div>
      {plan === 'Regular' && <p className="text-xs text-warn">Regular-plan figures are modelled from Direct data minus the expense gap.</p>}
      {risk !== 'All' && <p className="text-xs text-muted">Riskometer is known for the built-in funds only.</p>}
      <Card title={`${list.length.toLocaleString('en-IN')} schemes · ${listAmcs} AMCs`} icon={Filter} right={<span className={cx('text-xs', warn ? 'font-semibold text-neg' : 'text-muted')}>{warn || `Compare ${compare.length}/3`}</span>}>
        <div className="divide-y divide-line2">
          {list.slice(0, limit).map(f => {
            const pv = planView(f, plan);
            const sc = scoredMap[f.code];
            const hasData = isNum(f.live.cagr1) || isNum(f.live.cagr3);
            return (
              <div key={f.code} className="flex items-center gap-3 py-2.5">
                <label className="-m-2 shrink-0 p-2"><input type="checkbox" checked={compare.includes(f.code)} onChange={() => toggleCmp(f.code)} aria-label={`Compare ${f.short}`} className="h-5 w-5 accent-[#16AA60]" /></label>
                <button type="button" onClick={() => onOpen(f.code)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-center gap-2"><span className="truncate text-sm font-semibold text-ink">{f.short}</span>{f.custom && <Badge tone="info">Added</Badge>}</div>
                  <div className="truncate text-xs text-muted">{f.amc} · {f.sub || f.category}</div>
                  <div className="truncate text-xs text-muted">{hasData ? `1Y ${pct(pv.m.cagr1)} · 3Y ${pct(pv.m.cagr3)} · Sharpe ${num(f.live.sharpe)} · DD ${pct(f.live.mdd, 0)}` : 'Tap to load its NAV history'}</div>
                  {(f.riskometer !== '—' || hasData) && <div className="mt-1 flex flex-wrap gap-1">{f.riskometer !== '—' && <RiskBadge value={f.riskometer} />}{hasData && f.category !== 'Debt' && <TrendBadge trend={f.liveTech.trend} />}{f.eligible === false && <Badge>Screener only</Badge>}</div>}
                </button>
                <div className="w-10 text-right"><div className="text-base font-bold tabular-nums text-accent-text">{sc && hasData ? sc.total.toFixed(0) : '—'}</div><div className="text-[10px] text-faint">score</div></div>
              </div>
            );
          })}
          {!list.length && <Empty>No schemes match these filters.</Empty>}
        </div>
        {list.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE)} className="mt-3 w-full rounded-2xl border border-line bg-card2 py-2.5 text-sm font-semibold text-ink2 active:bg-line">Show {Math.min(PAGE, list.length - limit)} more · {limit.toLocaleString('en-IN')} of {list.length.toLocaleString('en-IN')}</button>}
        <p className="mt-3 text-xs text-muted">Every AMC&apos;s open-ended Direct Growth schemes{asOf ? `, NAVs as of ${fmtDate(asOf)}` : ''}. Metrics update live when you open a fund.</p>
      </Card>
      {compare.length > 0 && (
        <button type="button" onClick={onCompare} className="sticky bottom-24 z-10 flex w-full items-center justify-center gap-2 rounded-2xl bg-accent py-3 text-sm font-bold text-accent-ink shadow-lg shadow-blue-500/20 active:bg-accent/90">
          <GitCompare size={16} />Compare {compare.length} fund{compare.length > 1 ? 's' : ''}
        </button>
      )}
    </div>
  );
}
function CompareSheet({ funds, scoredMap, plan, onClose, onOpen }: { funds: Fund[]; scoredMap: Record<string, Scored>; plan: Plan; onClose: () => void; onOpen: (code: string) => void }) {
  const SERIES = useContext(ChartCtx).series;
  const rows: Array<[string, (f: Fund) => number | string | null, 'hi' | 'lo' | null, ((v: number) => string) | null]> = [
    ['Category', f => f.category, null, null], ['Riskometer', f => f.riskometer, null, null], ['AUM', f => f.aum, null, v => crore(v)],
    ['Expense ratio', f => planView(f, plan).er, 'lo', v => `${num(v)}%`], ['1Y CAGR', f => planView(f, plan).m.cagr1, 'hi', v => pct(v)], ['3Y CAGR', f => planView(f, plan).m.cagr3, 'hi', v => pct(v)],
    ['5Y CAGR', f => planView(f, plan).m.cagr5, 'hi', v => pct(v)], ['Rolling 1Y avg', f => planView(f, plan).m.roll1, 'hi', v => pct(v)], ['Alpha', f => planView(f, plan).m.alpha, 'hi', v => pct(v, 1, true)],
    ['Beta', f => f.live.beta, null, v => num(v)], ['Sharpe', f => f.live.sharpe, 'hi', v => num(v)], ['Sortino', f => f.live.sortino, 'hi', v => num(v)], ['Std deviation', f => f.live.sd, 'lo', v => pct(v)],
    ['Max drawdown', f => f.live.mdd, 'hi', v => pct(v)], ['Trend', f => f.liveTech.trend, null, null], ['RSI (14)', f => f.liveTech.rsi, null, v => num(v, 0)], ['Score /100', f => scoredMap[f.code]?.total ?? null, 'hi', v => num(v, 0)]
  ];
  return (
    <div className="fixed inset-0 z-40 isolate flex flex-col bg-bg">
      <Watermark />
      <SheetHeader title="Compare funds" onClose={onClose} />
      <div className="flex-1 overflow-auto p-3">
        <table className="w-full min-w-[22rem] border-separate border-spacing-0 rounded-xl bg-card text-sm shadow-sm">
          <thead><tr>
            <th className="sticky left-0 top-0 z-10 rounded-tl-xl bg-card2 px-3 py-2 text-left text-xs font-semibold text-muted">Metric</th>
            {funds.map((f, i) => <th key={f.code} className="bg-card2 px-3 py-2 text-right text-xs font-semibold text-ink2"><button type="button" onClick={() => onOpen(f.code)} className="text-right"><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: SERIES[i] }} />{f.short}</button></th>)}
          </tr></thead>
          <tbody>
            {rows.map(([label, get, dir, fmt]) => {
              const vals = funds.map(get), nums = vals.map(v => (isNum(v) ? v : null)), valid = nums.filter(isNum);
              const best = dir && valid.length > 1 ? (dir === 'hi' ? Math.max(...valid) : Math.min(...valid)) : null;
              return (
                <tr key={label}>
                  <td className="sticky left-0 border-t border-line2 bg-card px-3 py-2 text-xs font-medium text-ink2">{label}</td>
                  {vals.map((v, i) => <td key={i} className="border-t border-line2 px-3 py-2 text-right tabular-nums">{nums[i] != null && nums[i] === best ? <span className="rounded bg-pos/10 px-1.5 py-0.5 font-semibold text-pos">{fmt ? fmt(v as number) : v}</span> : fmt && isNum(v) ? fmt(v) : v == null ? '—' : String(v)}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">Best value in each row is highlighted where better is clear.</p>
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
    <div className="fixed inset-0 z-40 flex flex-col bg-card2">
      <SheetHeader title="Add any fund" onClose={onClose} />
      <div className="p-4">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-3 text-faint" aria-hidden="true" />
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. Axis Bluechip Direct Growth" aria-label="Search all AMFI schemes"
            className="w-full rounded-xl border border-line bg-card py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
        </div>
        <p className="mt-2 text-xs text-muted">Searches every AMFI scheme on MFapi.in. Pick the Direct Growth option for a fair comparison. Added funds get live NAVs; upload their monthly portfolio in Holdings for overlap and policy scores.</p>
        {state === 'loading' && <p className="mt-3 text-sm text-muted">Searching…</p>}
        {state === 'error' && <p className="mt-3 text-sm text-neg">{msg}</p>}
        {state === 'adding' && <p className="mt-3 text-sm text-accent-text">{msg}</p>}
      </div>
      <div className="flex-1 overflow-y-auto px-4 pb-6">
        <div className="divide-y divide-line2 overflow-hidden rounded-xl border border-line bg-card">
          {results.map(r => {
            const code = String(r.schemeCode), have = existingCodes.includes(code), direct = /direct/i.test(r.schemeName) && /growth/i.test(r.schemeName);
            return (
              <button key={code} type="button" disabled={have || state === 'adding'} onClick={async () => { setState('adding'); setMsg(`Fetching ${r.schemeName}…`); try { await onAdd(code, r.schemeName); } catch (e) { setState('error'); setMsg(e instanceof Error ? e.message : 'Could not add this fund.'); } }}
                className="flex w-full items-center gap-3 px-3 py-3 text-left disabled:opacity-50">
                <div className="min-w-0 flex-1"><div className="text-sm font-medium text-ink">{r.schemeName}</div><div className="text-xs text-muted">Code {code}{direct ? ' · Direct Growth' : ''}</div></div>
                {have ? <Badge tone="neutral">Added</Badge> : <Plus size={18} className="text-accent-text" />}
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
  const ct = useContext(ChartCtx);
  const SERIES = ct.series;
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
      <Card title="Scenarios" icon={Zap} right={keys.length ? <button type="button" onClick={() => setPolicies([])} className="text-xs font-semibold text-accent-text">Clear</button> : null}>
        <PolicyChips active={profile.policies} onToggle={k => setPolicies(togglePolicy(profile.policies, k))} />
        {keys.length > 0 && <ul className="mt-3 space-y-1 text-xs text-ink2">{keys.map(k => <li key={k}><b className="text-ink">{POLICIES[k].label}:</b> {POLICIES[k].blurb}</li>)}</ul>}
      </Card>
      <Card title="Sector radar (−10 to +10)" icon={RadarIcon}>
        {keys.length ? (
          <div className="h-64">
            <ResponsiveContainer width="100%" height={256}>
              <RadarChart data={net} outerRadius="72%">
                <PolarGrid stroke={ct.grid} />
                <PolarAngleAxis dataKey="sector" tick={{ fontSize: 11, fill: ct.tick }} />
                <PolarRadiusAxis domain={[-10, 10]} angle={90} tick={{ fontSize: 9, fill: ct.tick }} stroke={ct.grid} tickCount={5} />
                <Radar dataKey="score" name="Net sector score" stroke={SERIES[0]} fill={SERIES[0]} fillOpacity={0.25} />
                <Tooltip content={<ChartTip fmt={v => (v > 0 ? '+' : '') + v} />} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        ) : <Empty>Turn on a scenario to see which sectors gain or lose.</Empty>}
        <div className="mt-2 grid grid-cols-2 gap-1.5">{net.map(n => <div key={n.sector} className={cx('flex justify-between rounded-lg px-2 py-1 text-xs font-semibold', n.score > 0 ? 'bg-pos/10 text-pos' : n.score < 0 ? 'bg-neg/10 text-neg' : 'bg-card2 text-muted')}>{n.sector}<span className="tabular-nums">{n.score > 0 ? '▲ +' : n.score < 0 ? '▼ ' : ''}{n.score}</span></div>)}</div>
      </Card>
      <Card title="Policy Impact Score by fund" icon={Gauge}>
        {keys.length ? (
          <div className="divide-y divide-line2">
            {ranking.map(r => (
              <button key={r.f.code} type="button" onClick={() => onOpen(r.f.code)} className="flex w-full items-center gap-3 py-2 text-left">
                <span className="w-32 shrink-0 truncate text-sm font-medium sm:w-48">{r.f.short}</span>
                <div className="relative h-3 flex-1 rounded bg-card2"><div className="absolute bottom-0 top-0 w-px bg-slate-400" style={{ left: '50%' }} /><div className="absolute bottom-0.5 top-0.5 rounded" style={r.impact >= 0 ? { left: '50%', width: `${(r.impact / 10) * 50}%`, background: POS } : { right: '50%', width: `${(-r.impact / 10) * 50}%`, background: NEG }} /></div>
                <span className={cx('w-12 text-right text-sm font-bold tabular-nums', signTone(r.impact))}>{signed(r.impact)}</span>
              </button>
            ))}
          </div>
        ) : <Empty>Pick a scenario to score every fund from −10 to +10.</Empty>}
        <p className="mt-2 text-xs text-muted">Σ scenarios Σ sectors (fund weight × sector score) + market-cap tilt + bond-duration effect, capped at ±10. Funds without holdings data are hidden.</p>
      </Card>
      <Card title="Most exposed stocks" icon={TriangleAlert}>
        {keys.length && topStocks.length ? (
          <ul className="divide-y divide-line2">{topStocks.map(s => (
            <li key={s.stock} className="flex items-center gap-2 py-2 text-sm">
              {s.c >= 0 ? <ArrowUpRight size={16} className="shrink-0 text-pos" /> : <ArrowDownRight size={16} className="shrink-0 text-neg" />}
              <div className="min-w-0"><div className="truncate font-medium">{s.stock}</div><div className="text-xs text-muted">{s.sector} · in {s.funds} fund{s.funds > 1 ? 's' : ''}&apos; top 10</div></div>
              <b className={cx('ml-auto tabular-nums', signTone(s.c, 2))}>{signed(s.c, 2)}</b>
            </li>))}</ul>
        ) : <Empty>Pick a scenario to see the holdings carrying the most risk or upside.</Empty>}
      </Card>
      <Card title="Policy & macro feed" icon={Newspaper}>
        <div className="no-scrollbar -mx-4 mb-2 flex gap-1.5 overflow-x-auto px-4">{sources.map(s => <Chip key={s} active={src === s} onClick={() => setSrc(s)}>{s}</Chip>)}</div>
        <ul className="divide-y divide-line2">
          {HEADLINES.filter(h => src === 'All' || h.source === src).map((h, i) => (
            <li key={i} className="py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs"><Badge tone={h.source === 'RBI' ? 'dark' : h.source === 'US Fed' ? 'info' : 'neutral'}>{h.source}</Badge><span className="text-muted">{fmtDate(h.published)}</span>
                {h.policyKey && POLICIES[h.policyKey] && !profile.policies.includes(h.policyKey) && <button type="button" onClick={() => setPolicies(togglePolicy(profile.policies, h.policyKey as string))} className="ml-auto font-semibold text-accent-text">Apply: {POLICIES[h.policyKey].label}</button>}</div>
              <a href={h.url} target="_blank" rel="noopener noreferrer" className="mt-1 block text-sm text-ink active:text-accent-text">{h.title} <ExternalLink size={11} className="inline" aria-hidden="true" /></a>
            </li>
          ))}
        </ul>
        <div className="mt-2 grid grid-cols-2 gap-2">{MARKET.map(m => <div key={m.label} className="rounded-xl bg-card2 px-3 py-2"><div className="text-xs text-muted">{m.label}</div><div className="text-sm font-bold">{m.value} <span className="text-[11px] font-normal text-muted">{fmtShort(m.asOf)}</span></div><div className="text-[11px] text-muted">{m.note}</div></div>)}</div>
      </Card>
    </div>
  );
}

/* =============================== holdings uploader & data =============================== */
interface UniverseInfo { schemes: number; amcs: number; withMetrics: number; asOf: string; builtAt: string }
function DataTab({ funds, uploads, setUploads, sync, onSync, cacheInfo, onClearCache, customCodes, onRemoveCustom, universe }: {
  funds: Fund[]; uploads: Uploads; setUploads: (u: Uploads) => void; sync: SyncState; onSync: () => void; cacheInfo: { funds: number; newest: string | null };
  onClearCache: () => void; customCodes: string[]; onRemoveCustom: (code: string) => void; universe: UniverseInfo | null;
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
        <p className="text-sm text-ink2">Upload a scheme&apos;s monthly portfolio disclosure (CSV or JSON). It replaces the built-in top-10 for overlap, sector and policy scoring.</p>
        <input ref={fileRef} type="file" accept=".csv,.json,text/csv,application/json" className="hidden" onChange={onFile} />
        <input ref={anyRef} type="file" className="hidden" onChange={onFile} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink active:bg-accent/90"><FileUp size={16} />Choose CSV / JSON</button>
          <button type="button" onClick={() => anyRef.current?.click()} className="rounded-xl border border-line px-3 py-2.5 text-xs font-semibold text-ink2">File greyed out? Browse all files</button>
        </div>
        <details className="mt-3 text-xs text-ink2">
          <summary className="cursor-pointer font-semibold text-ink2">Accepted formats</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>AMC portfolio CSV with columns like <i>Name of the Instrument</i>, <i>ISIN</i>, <i>Industry</i>, <i>% to Net Assets</i>. Title rows above the table are skipped.</li>
            <li>Simple CSV: <code>scheme_code,stock,isin,sector,weight</code> – several schemes in one file are fine.</li>
            <li>JSON: <code>{'{"scheme_code":"122639","month":"2026-10","holdings":[{"stock":"HDFC Bank","sector":"Banking","weight":7.5}]}'}</code>, a list of such rows, or the engine&apos;s <code>holdings.json</code>.</li>
          </ul>
        </details>
        {error && <p className="mt-3 flex gap-2 rounded-xl bg-neg/10 p-3 text-sm text-neg"><TriangleAlert size={16} className="shrink-0" />{error}</p>}
        {done && <p className="mt-3 flex gap-2 rounded-xl bg-pos/10 p-3 text-sm text-pos"><CircleCheck size={16} className="shrink-0" />{done}</p>}
        {parsed && (
          <div className="mt-3 space-y-3 rounded-xl border border-line p-3">
            <div className="text-sm font-semibold">{parsed.fileName}</div>
            {parsed.warnings.map((w, i) => <p key={i} className="text-xs text-warn">{w}</p>)}
            {parsed.groups.map(g => {
              const total = g.rows.reduce((s, r) => s + r.weight, 0);
              const eq = g.rows.filter(r => r.sector !== 'Cash' && r.sector !== 'Debt').sort((a, b) => b.weight - a.weight);
              return (
                <div key={g.key} className="rounded-lg bg-card2 p-3">
                  <div className="text-xs text-muted">{g.schemeName || (g.code ? `Scheme ${g.code}` : 'Holdings in file')} · {g.rows.length} rows · {total.toFixed(1)}% of NAV · {fmtMonth(g.month)}</div>
                  <label className="mt-2 block text-xs font-semibold text-ink2">Apply to
                    <select value={targets[g.key] || ''} onChange={e => setTargets(t => ({ ...t, [g.key]: e.target.value }))} className="mt-1 w-full rounded-lg border border-line bg-card px-2 py-2 text-sm">
                      <option value="">Choose a fund…</option>
                      {funds.map(f => <option key={f.code} value={f.code}>{f.short} · {f.amc}</option>)}
                    </select>
                  </label>
                  <ul className="mt-2 space-y-0.5 text-xs text-ink2">{eq.slice(0, 5).map((r, i) => <li key={`${r.stock}-${i}`} className="flex gap-2"><span className="truncate">{r.stock}</span><span className="text-faint">{r.sector}</span><b className="ml-auto tabular-nums">{r.weight.toFixed(2)}%</b></li>)}</ul>
                </div>
              );
            })}
            <div className="flex gap-2">
              <button type="button" onClick={() => setParsed(null)} className="flex-1 rounded-xl border border-line py-2.5 text-sm font-semibold text-ink2">Cancel</button>
              <button type="button" onClick={apply} className="flex-[2] rounded-xl bg-accent py-2.5 text-sm font-semibold text-accent-ink active:bg-accent/90">Apply holdings</button>
            </div>
          </div>
        )}
        {Object.keys(uploads).length > 0 && (
          <div className="mt-4">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Uploaded portfolios</div>
            <ul className="divide-y divide-line2">{Object.entries(uploads).map(([code, u]) => {
              const f = funds.find(x => x.code === code);
              return (
                <li key={code} className="flex items-center gap-2 py-2 text-sm">
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{f ? f.short : `Scheme ${code}`}</div><div className="truncate text-xs text-muted">{fmtMonth(u.month)} · {u.rows.length} rows · {u.fileName}</div></div>
                  <button type="button" onClick={() => { const next = { ...uploads }; delete next[code]; setUploads(next); }} aria-label="Remove upload" className="rounded-lg p-2 text-muted active:bg-card2"><Trash2 size={16} /></button>
                </li>
              );
            })}</ul>
          </div>
        )}
      </Card>
      <Card title="All-AMC fund universe" icon={Building2}>
        {universe ? <>
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Schemes" value={universe.schemes.toLocaleString('en-IN')} sub="Direct Growth" />
            <Stat label="AMCs" value={String(universe.amcs)} sub="all on AMFI" />
            <Stat label="With metrics" value={universe.withMetrics.toLocaleString('en-IN')} sub="5-yr NAV history" />
            <Stat label="NAVs as of" value={fmtDate(universe.asOf)} sub={`built ${fmtDate(universe.builtAt)}`} />
          </div>
          <p className="mt-2 text-xs text-muted">Built into this app from AMFI&apos;s complete NAV list and MFapi.in histories. Funds you open, hold or get recommended switch to live NAVs. Re-run the GitHub build to refresh the whole list.</p>
        </> : <p className="text-sm text-muted">This build has no all-AMC list, so only the built-in and added funds are ranked. Re-run the GitHub build while online to include every AMC.</p>}
      </Card>
      <Card title="Live NAV sync" icon={Database} right={<button type="button" onClick={onSync} disabled={sync.state === 'syncing'} className="flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-semibold text-accent-ink disabled:opacity-60"><RefreshCw size={13} className={sync.state === 'syncing' ? 'animate-spin' : ''} />Sync now</button>}>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Status" value={sync.state === 'syncing' ? `Syncing ${sync.done}/${sync.total}` : sync.state === 'live' ? 'Live' : sync.state === 'partial' ? 'Partly live' : sync.state === 'offline' ? 'Offline' : 'Not synced yet'} tone={sync.state === 'live' ? 'pos' : sync.state === 'offline' ? 'neg' : undefined} />
          <Stat label="Last sync" value={syncTime(sync.lastSync)} sub={syncDay(sync.lastSync)} />
          <Stat label="Funds with live history" value={`${cacheInfo.funds} / ${funds.length}`} />
          <Stat label="Latest NAV date" value={fmtDate(cacheInfo.newest || SAMPLE_NAV_DATE)} sub={cacheInfo.newest ? 'from MFapi.in' : 'built-in data'} />
        </div>
        {sync.message && <p className="mt-2 text-xs text-ink2">{sync.message}</p>}
        <p className="mt-2 text-xs text-muted">NAVs come from MFapi.in (AMFI). The app syncs on launch when data is over 6 hours old, keeps 5 years of history on the phone, and falls back to the last good data – or the built-in data – when offline.</p>
        <button type="button" onClick={onClearCache} className="mt-3 rounded-xl border border-line px-3 py-2 text-xs font-semibold text-ink2">Clear cached NAVs</button>
      </Card>
      {customCodes.length > 0 && (
        <Card title="Funds you added" icon={Plus}>
          <ul className="divide-y divide-line2">{customCodes.map(code => { const f = funds.find(x => x.code === code); return (
            <li key={code} className="flex items-center gap-2 py-2 text-sm"><span className="min-w-0 flex-1 truncate">{f ? f.name : code}</span><button type="button" onClick={() => onRemoveCustom(code)} aria-label="Remove fund" className="rounded-lg p-2 text-muted active:bg-card2"><Trash2 size={16} /></button></li>); })}</ul>
        </Card>
      )}
    </div>
  );
}

/* =============================== deep-dive drawer =============================== */
const RANGES: Array<{ id: string; days: number }> = [{ id: '3M', days: 91 }, { id: '6M', days: 182 }, { id: '1Y', days: 365 }, { id: '3Y', days: 1096 }, { id: '5Y', days: 1827 }];
function FundDrawer({ fund, scored, plan, existing, keys, loading, onClose }: { fund: Fund; scored: Scored | undefined; plan: Plan; existing: Fund[]; keys: string[]; loading: boolean; onClose: () => void }) {
  const ct = useContext(ChartCtx);
  const SERIES = ct.series;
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
  const pv = planView(fund, plan), m = pv.m, t = fund.liveTech, L = fund.live;
  const benchName = scored?.q.bench ? BENCH_LABEL[scored.q.bench] : 'Nifty 50';
  const navFmt = (v: number) => '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: v < 100 ? 2 : 1 });
  const exposure = stockExposure(fund, keys);
  const vsExisting = existing.filter(e => e.code !== fund.code).map(e => ({ e, o: overlap(fund, e) })).sort((a, b) => b.o.pct - a.o.pct);
  const maxW = Math.max(1, ...fund.holdings.map(h => h.weight));
  const sectorRows = [...SECTORS, 'Other'].map(s => ({ s, w: fund.sectors[s] || 0 })).filter(x => x.w > 0.05).sort((a, b) => b.w - a.w);
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={fund.short}>
      <button type="button" aria-label="Close details" onClick={onClose} className={cx('absolute inset-0 bg-black/60 transition-opacity duration-200', open ? 'opacity-100' : 'opacity-0')} />
      <div className={cx('absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-bg shadow-2xl transition-transform duration-200', open ? 'translate-x-0' : 'translate-x-full')}>
        <SheetHeader title={fund.short} onClose={onClose} back right={scored && (isNum(fund.live.cagr1) || isNum(fund.live.cagr3)) ? <span className="rounded-lg bg-accent px-2 py-1 text-xs font-bold text-accent-ink">{scored.total.toFixed(0)}/100</span> : null} />
        <div className="pb-safe flex-1 overflow-y-auto"><div className="space-y-4 p-4">
          <div>
            <div className="text-xs text-muted">{fund.name}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5"><Badge icon={Building2}>{fund.amc}</Badge><Badge>{fund.sub || fund.category}</Badge>{fund.riskometer !== '—' && <RiskBadge value={fund.riskometer} />}{fund.category !== 'Debt' && (isNum(t.rsi) || isNum(t.dma200)) && <TrendBadge trend={t.trend} />}{scored && <EntryBadge entry={scored.entry} />}{fund.eligible === false && <Badge tone="warn">Not used in baskets</Badge>}</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold tabular-nums">{isNum(fund.nav) ? '₹' + fund.nav.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</span>
              {isNum(fund.dayChange) && <span className={cx('text-sm font-semibold', fund.dayChange >= 0 ? 'text-pos' : 'text-neg')}>{fund.dayChange >= 0 ? '▲' : '▼'} {pct(fund.dayChange, 2, true)}</span>}
              <span className="text-xs text-muted">NAV {fmtDate(fund.navDate)} · {fund.histSource === 'live' ? 'live' : loading ? 'loading live data…' : fund.origin === 'universe' ? 'all-AMC snapshot' : 'built-in'}</span>
            </div>
          </div>
          {scored && scored.q.peers > 0 && <VerdictCard s={scored} plan={plan} />}
          {scored && scored.q.peers > 0 && <Card title="Fund analysis score" icon={Gauge}><ScoreBar s={scored} />
            <ul className="mt-2 space-y-1 text-xs text-ink2">{explainQuality(toInput(fund, plan), scored.q).map(r => <li key={r}>• {r}</li>)}</ul>
            {scored.limited && <p className="mt-2 text-xs text-muted">No holdings data, so policy fit and overlap are not scored. Upload its monthly portfolio to add them.</p>}</Card>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="AUM" value={crore(fund.aum)} /><Stat label="Expense ratio" value={isNum(pv.er) ? `${num(pv.er)}%` : '—'} sub={plan + (pv.modelled ? ' (modelled)' : '')} />
            <Stat label="1Y CAGR" value={pct(m.cagr1)} tone={isNum(m.cagr1) ? (m.cagr1 >= 0 ? 'pos' : 'neg') : undefined} /><Stat label="3Y CAGR" value={pct(m.cagr3)} /><Stat label="5Y CAGR" value={pct(m.cagr5)} />
            <Stat label="Rolling 1Y avg" value={pct(m.roll1)} sub="last 3 yrs" /><Stat label="Alpha" value={pct(m.alpha, 1, true)} sub={`vs ${benchName}`} tone={isNum(m.alpha) ? (m.alpha >= 0 ? 'pos' : 'neg') : undefined} />
            <Stat label="Beta" value={num(fund.live.beta)} /><Stat label="Sharpe" value={num(fund.live.sharpe)} sub="rf 6.8%" /><Stat label="Sortino" value={num(fund.live.sortino)} />
            <Stat label="Std deviation" value={pct(fund.live.sd)} sub="annualised" /><Stat label="Max drawdown" value={pct(fund.live.mdd)} sub="3 years" tone="neg" />
            <Stat label="Rolling 3Y median" value={pct(L.roll3)} sub={`worst ${pct(L.roll3Min)}`} /><Stat label="Beat benchmark" value={pct(L.rollHit, 0)} sub="of 1-yr periods" />
            <Stat label="Beat over 3 yrs" value={pct(L.roll3Beat, 0)} sub="of 3-yr periods" /><Stat label="Up / down capture" value={isNum(L.upCap) && isNum(L.downCap) ? `${Math.round(L.upCap * 100)} / ${Math.round(L.downCap * 100)}` : '—'} sub={`% of ${benchName}`} />
            <Stat label="Information ratio" value={num(L.ir)} /><Stat label="Tracking error" value={pct(L.te)} sub="annualised" />
            <Stat label="5Y max drawdown" value={pct(L.mdd5)} sub={L.recov === 120 ? 'not yet recovered' : isNum(L.recov) && L.recov > 0 ? `recovered in ${Math.round(L.recov)} mo` : undefined} tone="neg" />
            <Stat label="Track record" value={isNum(L.age) ? `${L.age >= 7 && fund.origin !== 'universe' ? '7+' : L.age.toFixed(1)} yrs` : '—'} />
          </div>
          {fund.managers && <p className="text-xs text-muted">Fund managers: {fund.managers}</p>}
          <p className="text-xs text-muted">Metrics: {fund.metricsSource === 'live' ? 'computed on the phone from live MFapi.in NAVs' : fund.metricsSource === 'mixed' ? `live where history allows, snapshot (${fmtDate(fund.asOf || SAMPLE_NAV_DATE)}) otherwise` : `snapshot from ${fmtDate(fund.asOf || SAMPLE_NAV_DATE)}${loading ? ' – loading live NAVs…' : ' – live once its NAV history loads'}`}.</p>
          <Card title="NAV & moving averages" icon={ChartLine} right={<span className="text-xs text-muted">{range} <b className={isNum(view.ret) && view.ret >= 0 ? 'text-pos' : 'text-neg'}>{pct(view.ret, 1, true)}</b></span>}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Segmented options={ranges.map(r => r.id)} value={ranges.some(r => r.id === range) ? range : ranges[ranges.length - 1].id} onChange={setRange} />
              <label className="flex items-center gap-1 text-xs text-ink2"><input type="checkbox" checked={show.d50} onChange={e => setShow(s => ({ ...s, d50: e.target.checked }))} className="accent-[#16AA60]" />50-DMA</label>
              <label className="flex items-center gap-1 text-xs text-ink2"><input type="checkbox" checked={show.d200} onChange={e => setShow(s => ({ ...s, d200: e.target.checked }))} className="accent-[#16AA60]" />200-DMA</label>
            </div>
            {view.rows.length > 1 ? (
              <div className="h-60">
                <ResponsiveContainer width="100%" height={240}>
                  <ComposedChart data={view.rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ct.grid} />
                    <XAxis dataKey="date" tickFormatter={(v: string) => fmtShort(v)} tick={{ fontSize: 10, fill: ct.tick }} stroke={ct.grid} minTickGap={36} />
                    <YAxis domain={['auto', 'auto']} tickFormatter={(v: number) => navFmt(v)} tick={{ fontSize: 10, fill: ct.tick }} stroke={ct.grid} width={58} />
                    <Tooltip content={<ChartTip fmt={navFmt} labelFmt={fmtDate} />} />
                    <Legend wrapperStyle={{ fontSize: 11, color: ct.tick }} />
                    <Line type="monotone" dataKey="nav" name="NAV" stroke={SERIES[0]} strokeWidth={2} dot={false} />
                    {show.d50 && <Line type="monotone" dataKey="dma50" name="50-DMA" stroke={SERIES[1]} strokeWidth={1.5} dot={false} connectNulls />}
                    {show.d200 && <Line type="monotone" dataKey="dma200" name="200-DMA" stroke={SERIES[2]} strokeWidth={1.5} dot={false} connectNulls />}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : loading ? <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><LoaderCircle size={18} className="animate-spin text-accent" aria-hidden="true" />Loading NAV history…</div> : <Empty>No NAV history on the phone yet – connect to the internet and reopen this fund.</Empty>}
            <p className="mt-1 text-xs text-muted">Max drawdown in this view: <b className="text-neg">{pct(view.mdd)}</b>.{fund.histSource === 'live' ? '' : ' Gaps between weekly built-in NAVs are interpolated.'}</p>
          </Card>
          <Card title="Technical signal" icon={Activity}>
            <RsiGauge value={t.rsi} />
            <div className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-muted">Trend</span><TrendBadge trend={t.trend} /></div>
              <div className="flex justify-between"><span className="text-muted">50-DMA / 200-DMA</span><b className="tabular-nums">{isNum(t.dma50) ? navFmt(t.dma50) : '—'} / {isNum(t.dma200) ? navFmt(t.dma200) : '—'}</b></div>
              <div className="flex justify-between"><span className="text-muted">NAV vs 200-DMA</span><b className="tabular-nums">{isNum(t.dma200) && isNum(fund.nav) ? pct(fund.nav / t.dma200 - 1, 1, true) : '—'}</b></div>
              <div className="flex justify-between"><span className="text-muted">Max drawdown (1Y)</span><b className="tabular-nums">{pct(t.mdd1y)}</b></div>
            </div>
            <p className="mt-2 text-xs text-muted">Bullish: NAV and 50-DMA above 200-DMA with RSI ≥ 50. Bearish: NAV and 50-DMA below 200-DMA.</p>
          </Card>
          <Card title="Top holdings" icon={Layers} right={<span className="text-xs text-muted">{fund.holdingsSource === 'upload' ? `Uploaded · ${fmtMonth(fund.uploadMonth || '')}` : fund.holdingsSource === 'factsheet' ? 'Factsheet, Nov 2026' : 'None'}</span>}>
            {fund.holdings.length ? (
              <ul className="space-y-1.5">{fund.holdings.map((h, i) => (
                <li key={`${h.stock}-${i}`} className="text-sm"><div className="flex gap-2"><span className="min-w-0 flex-1 truncate">{h.stock}</span><span className="text-xs text-muted">{h.sector}</span><b className="w-14 text-right tabular-nums">{h.weight.toFixed(2)}%</b></div>
                  <div className="mt-0.5 h-1 rounded-full bg-card2"><div className="h-1 rounded-full bg-accent" style={{ width: `${(100 * h.weight) / maxW}%` }} /></div></li>))}</ul>
            ) : <Empty>No holdings yet. Upload the monthly portfolio in the Holdings tab.</Empty>}
            {sectorRows.length > 0 && <div className="mt-4"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Sector mix</div>
              {sectorRows.map(r => <div key={r.s} className="flex items-center gap-2 text-xs"><span className="w-16">{r.s}</span><div className="h-2 flex-1 rounded bg-card2"><div className="h-2 rounded" style={{ width: `${Math.min(100, r.w)}%`, background: SERIES[0] }} /></div><span className="w-12 text-right tabular-nums">{r.w.toFixed(1)}%</span></div>)}</div>}
            {fund.category !== 'Debt' && <div className="mt-3 text-xs text-muted">Market cap: large {fund.marketCap.large.toFixed(0)}% · mid {fund.marketCap.mid.toFixed(0)}% · small {fund.marketCap.small.toFixed(0)}% · cash &amp; debt {(fund.marketCap.cash + fund.marketCap.debt).toFixed(0)}%</div>}
          </Card>
          <Card title="Overlap with my funds" icon={GitCompare}>
            {vsExisting.length ? vsExisting.map(({ e, o }) => (
              <div key={e.code} className="py-1.5">
                <div className="flex text-sm"><span className="min-w-0 flex-1 truncate">vs {e.short}</span><b className={cx('tabular-nums', o.pct > 25 ? 'text-neg' : o.pct > 10 ? 'text-warn' : 'text-pos')}>{o.pct.toFixed(1)}%</b></div>
                {o.common.length > 0 && <div className="text-xs text-muted">Common: {o.common.map(c => c.stock).join(', ')}</div>}
              </div>
            )) : <Empty>Add your existing funds in the goal wizard.</Empty>}
          </Card>
          <Card title="Policy exposure" icon={Landmark} right={scored && keys.length ? <Badge tone={scored.impact > 0.15 ? 'pos' : scored.impact < -0.15 ? 'neg' : 'neutral'}>{signed(scored.impact)} / 10</Badge> : null}>
            {keys.length ? (exposure.length ? (
              <ul className="space-y-1">{exposure.slice(0, 6).map((h, i) => <li key={`${h.stock}-${i}`} className="flex gap-2 text-sm"><span className="min-w-0 flex-1 truncate">{h.stock}</span><span className="text-xs text-muted">{h.weight.toFixed(1)}%</span><b className={cx('w-12 text-right tabular-nums', signTone(h.c, 2))}>{signed(h.c, 2)}</b></li>)}</ul>
            ) : <Empty>None of its top holdings sit in sectors these scenarios touch.</Empty>) : <Empty>Turn on scenarios in Policy Radar.</Empty>}
          </Card>
        </div></div>
      </div>
    </div>
  );
}

/* =============================== app =============================== */
/** Keeps live histories for protected funds and the most recently synced others, up to MAX_EXTRA_HISTORIES. */
function pruneCache(cache: NavCache, keep: Set<string>): NavCache {
  const extra = Object.entries(cache).filter(([c]) => !keep.has(c));
  if (extra.length <= MAX_EXTRA_HISTORIES) return cache;
  const next = { ...cache };
  for (const [c] of extra.sort((x, y) => x[1].syncedAt.localeCompare(y[1].syncedAt)).slice(0, extra.length - MAX_EXTRA_HISTORIES)) delete next[c];
  return next;
}
const BUILTIN_CODES = new Set(SAMPLE_FUNDS.map(f => f.code));

export default function App() {
  const [profile, setProfileState] = useState<Profile>(() => {
    const saved = store.get<Partial<Profile>>(KEY.profile, {});
    return { ...DEFAULT_PROFILE, ...saved, goal: GOALS.some(g => g.id === saved.goal) ? (saved.goal as GoalId) : DEFAULT_PROFILE.goal };
  });
  // light by default; the user can pick Light, Dark or follow the phone
  const [themePref, setThemePref] = useState<ThemePref>(() => { const v = store.get<string>(KEY.theme, 'light'); return v === 'dark' || v === 'system' ? v : 'light'; });
  const [systemDark, setSystemDark] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  const theme: Theme = themePref === 'system' ? (systemDark ? 'dark' : 'light') : themePref;
  const [themeMenu, setThemeMenu] = useState(false);
  const [customSeeds, setCustomSeeds] = useState<FundSeed[]>(() => store.get<FundSeed[]>(KEY.custom, []));
  const [navCache, setNavCache] = useState<NavCache>(() => store.get<NavCache>(KEY.cache, {}));
  const [latestNav, setLatestNav] = useState<LatestNav>(() => store.get<LatestNav>(KEY.latest, {}));
  const [universeSource, setUniverseSource] = useState<'bundled' | 'weekly'>('bundled');
  const [uploads, setUploadsState] = useState<Uploads>(() => store.get<Uploads>(KEY.uploads, {}));
  const [universe, setUniverse] = useState<UniverseFile | null>(null);
  const [universeState, setUniverseState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const ui = useMemo(() => store.get<{ tab?: TabId; plan?: Plan }>(KEY.ui, {}), []);
  const [tab, setTabState] = useState<TabId>(ui.tab || 'home');
  const [plan, setPlanState] = useState<Plan>(ui.plan || 'Direct');
  const [tabHistory, setTabHistory] = useState<TabId[]>([]);
  const [overlays, setOverlays] = useState<Overlay[]>(() => (store.get<Partial<Profile>>(KEY.profile, {}).done ? [] : [{ type: 'wizard' }]));
  const [wizardStep, setWizardStep] = useState(0);
  const [compare, setCompare] = useState<string[]>([]);
  const [toast, setToast] = useState('');
  const [searchKey, setSearchKey] = useState(0);
  const [loadingCodes, setLoadingCodes] = useState<string[]>([]);
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [sync, setSync] = useState<SyncState>(() => ({ state: 'idle', done: 0, total: 0, lastSync: store.get<string | null>(KEY.sync, null), message: '' }));
  const syncing = useRef(false);
  const cacheRef = useRef(navCache);
  cacheRef.current = navCache;
  const inflight = useRef(new Set<string>());
  const protectRef = useRef(new Set<string>());
  const exitArmed = useRef(0);
  const autoSynced = useRef(false);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    // 'only light' also stops Android's forced dark mode from darkening the light theme
    root.style.colorScheme = theme === 'dark' ? 'dark' : 'only light';
    store.set(KEY.theme, themePref);
    if (isNative()) {
      StatusBar.setBackgroundColor({ color: theme === 'dark' ? DARK : LIGHT }).catch(() => undefined);
      StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light }).catch(() => undefined);
    }
  }, [theme, themePref]);
  useEffect(() => {
    let cancelled = false, best: UniverseFile | null = null;
    const valid = (u: unknown): u is UniverseFile => !!u && Array.isArray((u as UniverseFile).rows) && (u as UniverseFile).rows.length > 0;
    const offer = (u: unknown, from: 'bundled' | 'weekly') => {
      if (cancelled || !valid(u) || (best && String(u.builtAt) <= String(best.builtAt))) return false;
      best = u; setUniverse(u); setUniverseSource(from); setUniverseState('ready'); return true;
    };
    offer(store.get<UniverseFile | null>(KEY.universe, null), 'weekly');
    fetch('./universe.json')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(u => { offer(u, 'bundled'); })
      .catch(() => undefined)
      .finally(() => { if (!cancelled && !best) setUniverseState('missing'); });
    // weekly ranking update: newer than what the APK shipped with → use it and keep it for offline use
    for (const url of REMOTE_UNIVERSE) getJSON(`${url}?t=${Math.floor(Date.now() / 36e5)}`, 45000).then(u => { if (offer(u, 'weekly')) store.set(KEY.universe, u); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const seeds = useMemo(() => {
    const custom = customSeeds.filter(c => !BUILTIN_CODES.has(c.code)).map(c => ({ ...c, origin: 'added' as const }));
    const skip = new Set([...BUILTIN_CODES, ...custom.map(c => c.code)]);
    const uni = universe ? new Map(universe.rows.map(r => [r[0], r])) : null;
    const builtin = SAMPLE_FUNDS.map(f => {
      const r = uni?.get(f.code), um = r ? unpackMetrics(r[8]) : null, fx = r?.[10];
      return { ...f, origin: 'builtin' as const, eligible: true, metrics: um ? { ...um, ...(f.metrics || {}) } : f.metrics, managers: fx ? fx[3] || undefined : undefined };
    });
    return [...builtin, ...custom, ...(universe ? seedsFromUniverse(universe, skip) : [])];
  }, [customSeeds, universe]);
  const funds = useMemo(() => assembleFunds(seeds, navCache, uploads, latestNav), [seeds, navCache, uploads, latestNav]);
  const basket = useMemo(() => buildBasket(funds, profile, plan), [funds, profile, plan]);
  const scoredMap = useMemo(() => Object.fromEntries(basket.scored.map(s => [s.fund.code, s])) as Record<string, Scored>, [basket]);
  const cacheInfo = useMemo(() => {
    const codes = Object.keys(navCache).filter(c => navCache[c].h);
    let newest: string | null = null;
    for (const c of codes) { const h = navCache[c].h; const lastTok = h.slice(h.lastIndexOf(' ') + 1); const d = Number(lastTok.split(':')[0]); if (isNum(d)) { const iso = isoOf(d); if (!newest || iso > newest) newest = iso; } }
    return { funds: codes.length, newest };
  }, [navCache]);
  const universeInfo = useMemo<UniverseInfo | null>(() => universe ? {
    schemes: universe.rows.length, amcs: universe.amcs.length, withMetrics: universe.rows.filter(r => r[8]).length, asOf: universe.asOf, builtAt: universe.builtAt
  } : null, [universe]);
  const pickCodes = basket.picks.flatMap(p => [p.fund.code, p.runnerUp ? p.runnerUp.fund.code : '']).filter(Boolean);
  protectRef.current = new Set([...BUILTIN_CODES, ...customSeeds.map(c => c.code), ...profile.existing, ...pickCodes]);

  const showToast = useCallback((msg: string) => { setToast(msg); window.setTimeout(() => setToast(t => (t === msg ? '' : t)), 2200); }, []);
  const setProfile = (p: Profile) => { setProfileState(p); store.set(KEY.profile, p); };
  const setUploads = (u: Uploads) => { setUploadsState(u); if (!store.set(KEY.uploads, u)) showToast('Phone storage is full – upload kept for this session only.'); };
  const setTab = (t: TabId) => { if (t === tab) return; setTabHistory(h => [...h.slice(-9), tab]); setTabState(t); store.set(KEY.ui, { tab: t, plan }); window.scrollTo({ top: 0 }); };
  const setPlan = (p: Plan) => { setPlanState(p); store.set(KEY.ui, { tab, plan: p }); };
  const pushOverlay = (o: Overlay) => setOverlays(s => [...s, o]);
  const popOverlay = () => setOverlays(s => s.slice(0, -1));
  const openFund = (code: string) => pushOverlay({ type: 'fund', code });
  const openWizard = () => { setWizardStep(0); if (!overlays.some(o => o.type === 'wizard')) pushOverlay({ type: 'wizard' }); };
  const openSearch = () => { setTab('screener'); setSearchKey(k => k + 1); };
  const saveCache = (next: NavCache) => { cacheRef.current = next; setNavCache(next); if (!store.set(KEY.cache, next)) showToast('Phone storage is full – live NAVs kept for this session only.'); };

  /* ---- live NAV history for funds outside the built-in set: opened funds and current picks ---- */
  const ensureLive = useCallback(async (codes: string[]) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const want = [...new Set(codes)].filter(c => c && !cacheRef.current[c] && !inflight.current.has(c));
    if (!want.length) return;
    want.forEach(c => inflight.current.add(c));
    setLoadingCodes([...inflight.current]);
    const today = todayDay(), fresh: NavCache = {};
    await runPool(want, 4, async code => {
      try {
        const { points } = await withRetry(() => fetchNav(code, today - HISTORY_DAYS, today), 2);
        if (points.length > 20) fresh[code] = { h: mergePoints(undefined, points), syncedAt: new Date().toISOString() };
      } catch { /* keeps the snapshot figures */ }
    });
    want.forEach(c => inflight.current.delete(c));
    setLoadingCodes([...inflight.current]);
    if (Object.keys(fresh).length) {
      const next = pruneCache({ ...cacheRef.current, ...fresh }, protectRef.current);
      cacheRef.current = next;
      setNavCache(next);
      store.set(KEY.cache, next);
    }
  }, []);

  /* ---- live NAV sync with per-fund isolation, retries and offline fallback ---- */
  const runSync = useCallback(async (reason: 'auto' | 'manual') => {
    if (syncing.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSync(s => ({ ...s, state: 'offline', message: 'You are offline – showing the last saved NAVs.' }));
      if (reason === 'manual') showToast('Offline – using saved NAVs');
      return;
    }
    syncing.current = true;
    const codes = [...new Set([...BUILTIN_CODES, ...customSeeds.map(c => c.code), ...Object.keys(cacheRef.current)])];
    const nameOf = (c: string) => seeds.find(x => x.code === c)?.short || c;
    setSync(s => ({ ...s, state: 'syncing', done: 0, total: codes.length, message: '' }));
    const today = todayDay(), next: NavCache = { ...cacheRef.current }, failed: string[] = [];
    let ok = 0, latestCount = 0;
    try {
      const wanted = new Set(seeds.map(x => x.code)), map: LatestNav = {};
      for (const e of parseAmfiNavAll(await withRetry(() => getText(AMFI_NAV_URL), 2))) if (e.nav != null && e.date && wanted.has(e.code)) map[e.code] = [e.nav, e.date];
      latestCount = Object.keys(map).length;
      if (latestCount) { setLatestNav(map); store.set(KEY.latest, map); }
    } catch { /* keeps the last saved NAVs */ }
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
    const pruned = pruneCache(next, protectRef.current);
    const saved = store.set(KEY.cache, pruned);
    cacheRef.current = pruned;
    setNavCache(pruned);
    const now = new Date().toISOString();
    if (ok > 0 || latestCount > 0) store.set(KEY.sync, now);
    const names = failed.slice(0, 4).map(nameOf).join(', ') + (failed.length > 4 ? ` and ${failed.length - 4} more` : '');
    setSync(s => ({
      ...s, done: s.total, lastSync: ok > 0 || latestCount > 0 ? now : s.lastSync,
      state: ok === 0 && !latestCount ? 'offline' : failed.length || !latestCount ? 'partial' : 'live',
      message: (latestCount ? `Today's NAV for ${latestCount.toLocaleString('en-IN')} funds from AMFI. ` : 'AMFI daily NAV file unavailable. ') + (ok === 0 ? 'Could not reach MFapi.in for histories – showing the last saved ones.' : failed.length ? `Histories updated for ${ok} funds; kept saved data for ${names}.` : `Histories updated for all ${ok} funds.${saved ? '' : ' Phone storage is full, so history was not saved.'}`)
    }));
    if (reason === 'manual') showToast(ok === 0 && !latestCount ? 'Sync failed – using saved NAVs' : 'NAVs updated');
    syncing.current = false;
  }, [seeds, customSeeds, showToast]);

  useEffect(() => {
    if (universeState === 'loading' || autoSynced.current) return;
    autoSynced.current = true;
    const stale = !sync.lastSync || Date.now() - Date.parse(sync.lastSync) > STALE_MS;
    if (stale) void runSync('auto');
    // runs once, after the fund universe has loaded; later syncs come from app resume, reconnecting or the Sync button
  }, [universeState, runSync, sync.lastSync]);
  useEffect(() => {
    const goOnline = () => { setOnline(true); void runSync('auto'); };
    const goOffline = () => { setOnline(false); setSync(s => ({ ...s, state: s.state === 'syncing' ? s.state : 'offline' })); };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => { window.removeEventListener('online', goOnline); window.removeEventListener('offline', goOffline); };
  }, [runSync]);
  const pickKey = pickCodes.join(',');
  useEffect(() => {
    if (universeState === 'loading' || !pickKey) return;
    const t = window.setTimeout(() => void ensureLive(pickKey.split(',')), 1500);
    return () => window.clearTimeout(t);
  }, [pickKey, universeState, ensureLive]);

  /* ---- native polish: dark status bar, hardware back button, resume sync ---- */
  useEffect(() => {
    if (!isNative()) return;
    (async () => {
      try {
        await StatusBar.setOverlaysWebView({ overlay: false });
        await StatusBar.setBackgroundColor({ color: document.documentElement.classList.contains('dark') ? DARK : LIGHT });
        await StatusBar.setStyle({ style: document.documentElement.classList.contains('dark') ? Style.Dark : Style.Light });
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
    saveCache({ ...cacheRef.current, [code]: { h: mergePoints(undefined, points), syncedAt: new Date().toISOString() } });
    setOverlays(s => [...s.slice(0, -1), { type: 'fund', code }]);
    showToast(`${seed.short} added`);
  };
  const removeCustom = (code: string) => {
    const nextSeeds = customSeeds.filter(s => s.code !== code);
    setCustomSeeds(nextSeeds); store.set(KEY.custom, nextSeeds);
    const nextCache = { ...navCache }; delete nextCache[code]; saveCache(nextCache);
    setCompare(c => c.filter(x => x !== code));
    if (profile.existing.includes(code)) setProfile({ ...profile, existing: profile.existing.filter(c => c !== code) });
  };
  const clearCache = () => { cacheRef.current = {}; setNavCache({}); store.del(KEY.cache); store.del(KEY.sync); setSync(s => ({ ...s, state: 'idle', lastSync: null, message: 'Cache cleared – using built-in NAVs until the next sync.' })); };

  const top = overlays[overlays.length - 1];
  const drawerFund = top && top.type === 'fund' ? funds.find(f => f.code === top.code) : undefined;
  const drawerCode = drawerFund ? drawerFund.code : '';
  useEffect(() => { if (drawerCode) void ensureLive([drawerCode]); }, [drawerCode, ensureLive]);
  const dataDate = cacheInfo.newest || universe?.asOf || SAMPLE_NAV_DATE;
  const offline = !online || sync.state === 'offline';
  const syncDot = sync.state === 'syncing' ? 'animate-pulse bg-sky-400' : sync.state === 'live' ? 'bg-[#2BD47A]' : offline || sync.state === 'partial' ? 'bg-amber-400' : 'bg-slate-500';
  const syncText = sync.state === 'syncing' ? `Syncing ${sync.done}/${sync.total}` : sync.state === 'live' ? `Live · ${fmtShort(dataDate)}` : sync.state === 'partial' ? `Partly live · ${fmtShort(dataDate)}`
    : offline ? `Offline · ${fmtShort(dataDate)}` : cacheInfo.newest ? `Saved · ${fmtShort(dataDate)}` : `Snapshot · ${fmtShort(dataDate)}`;

  return (
    <ChartCtx.Provider value={CHART[theme]}>
      <div className="relative isolate min-h-screen bg-bg text-ink">
        <Watermark />
        <header className="pt-safe sticky top-0 z-30 border-b border-line bg-card/95 text-ink backdrop-blur">
          <div className="mx-auto flex h-16 max-w-3xl items-center gap-3 px-4">
            <LogoTile className="h-10 w-10" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-extrabold leading-tight tracking-tight">MF Nivesh Mitra</div>
              <button type="button" onClick={() => void runSync('manual')} aria-label="Sync NAVs now" className="flex max-w-full items-center gap-1.5 text-[11px] text-muted"><span className={cx('inline-block h-1.5 w-1.5 shrink-0 rounded-full', syncDot)} /><span className="truncate">{syncText}</span></button>
            </div>
            <div className="flex shrink-0 items-center gap-1 rounded-2xl border border-line bg-card2 p-1">
              <button type="button" onClick={openWizard} aria-label="Goal & criteria" className="rounded-xl bg-accent p-2 text-white"><Target size={18} aria-hidden="true" /></button>
              <button type="button" onClick={openSearch} aria-label="Search all funds" className="rounded-xl p-2 text-ink2 active:bg-line"><Search size={18} aria-hidden="true" /></button>
            </div>
            <div className="relative shrink-0">
              <button type="button" onClick={() => setThemeMenu(!themeMenu)} aria-label="Theme" aria-expanded={themeMenu}
                className="rounded-2xl border border-line bg-card2 p-2.5 text-warn active:bg-line">{themePref === 'system' ? <Smartphone size={18} aria-hidden="true" /> : theme === 'dark' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}</button>
              {themeMenu && (
                <div className="absolute right-0 top-12 z-40 w-44 overflow-hidden rounded-2xl border border-line bg-card p-1 shadow-xl" role="menu">
                  {([['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'Same as phone', Smartphone]] as const).map(([v, l, I]) => (
                    <button key={v} type="button" role="menuitemradio" aria-checked={themePref === v} onClick={() => { setThemePref(v); setThemeMenu(false); }}
                      className={cx('flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold', themePref === v ? 'bg-accent/10 text-accent-text' : 'text-ink2 active:bg-card2')}>
                      <I size={16} aria-hidden="true" />{l}{themePref === v && <CircleCheck size={16} className="ml-auto" aria-hidden="true" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-3xl px-4 pb-32 pt-4">
          {tab === 'home' && <HomeTab profile={profile} basket={basket} plan={plan} onEdit={openWizard} onOpen={openFund} />}
          {tab === 'rank' && <RankingsTab scoredMap={scoredMap} universe={universeInfo} source={universeSource} onOpen={openFund} />}
          {tab === 'screener' && <ScreenerTab funds={funds} scoredMap={scoredMap} plan={plan} setPlan={setPlan} compare={compare.filter(c => funds.some(f => f.code === c))} setCompare={setCompare} onOpen={openFund} onCompare={() => pushOverlay({ type: 'compare' })} onAdd={() => pushOverlay({ type: 'addFund' })} focusKey={searchKey} asOf={universe ? universe.asOf : null} />}
          {tab === 'radar' && <RadarTab funds={funds} profile={profile} setPolicies={p => setProfile({ ...profile, policies: p })} onOpen={openFund} />}
          {tab === 'data' && <DataTab funds={funds} uploads={uploads} setUploads={setUploads} sync={sync} onSync={() => void runSync('manual')} cacheInfo={cacheInfo} onClearCache={clearCache} customCodes={customSeeds.map(s => s.code)} onRemoveCustom={removeCustom} universe={universeInfo} />}
          <p className="mt-6 text-center text-[11px] text-faint">For personal research, not investment advice. Mutual fund investments are subject to market risks.</p>
        </main>
        <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card/95 backdrop-blur" aria-label="Main">
          <div className="mx-auto flex max-w-3xl">
            {TABS.map(t => (
              <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}
                className={cx('flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-semibold', tab === t.id ? 'text-ink' : 'text-muted')}>
                <t.icon size={20} aria-hidden="true" className={tab === t.id ? 'text-accent-text' : ''} />{t.label}
              </button>
            ))}
          </div>
        </nav>
        {overlays.map((o, i) => {
          if (o.type === 'wizard') return <Wizard key={`w${i}`} profile={profile} funds={funds} step={wizardStep} setStep={setWizardStep} onClose={() => { popOverlay(); setWizardStep(0); }} onSave={p => { setProfile(p); popOverlay(); setWizardStep(0); setTab('home'); showToast('Blueprint saved – basket updated'); }} />;
          if (o.type === 'compare') return <CompareSheet key={`c${i}`} funds={compare.map(c => funds.find(f => f.code === c)).filter((f): f is Fund => !!f)} scoredMap={scoredMap} plan={plan} onClose={popOverlay} onOpen={openFund} />;
          if (o.type === 'addFund') return <AddFundSheet key={`a${i}`} onClose={popOverlay} onAdd={addCustomFund} existingCodes={funds.map(f => f.code)} />;
          return null;
        })}
        {drawerFund && <FundDrawer key={drawerFund.code} fund={drawerFund} scored={scoredMap[drawerFund.code]} plan={plan} existing={basket.existing} keys={basket.keys} loading={loadingCodes.includes(drawerFund.code)} onClose={popOverlay} />}
        {toast && <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4"><div className="rounded-full border border-line bg-ink px-4 py-2 text-sm text-bg shadow-lg">{toast}</div></div>}
      </div>
    </ChartCtx.Provider>
  );
}
