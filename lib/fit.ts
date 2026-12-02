// Launch Radar v3 — fitted value model.
//
// Everything here is computed fresh from the sealed snapshot on every run:
// a log-log comps curve, per-category calibration, held-out validation
// (leave-one-out + older-to-newer walk-forward), a placebo term that must be
// rejected, and cohort launch odds by age bucket. No constant is asserted:
// every number the board prints comes out of these functions.
export interface Proto {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Proto[];
  watchlist: string[];
}

export const DAY_MS = 86_400_000;
export const AGE_BUCKETS: Array<[number, number, string]> = [
  [0, 180, '0–180d'],
  [180, 365, '180–365d'],
  [365, 730, '1–2y'],
  [730, 1100, '2–3y'],
  [1100, Number.POSITIVE_INFINITY, '3y+'],
];

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return Number.NaN;
  return s[Math.floor(s.length / 2)];
}

/** Whole days between the snapshot date and the day DefiLlama began tracking. */
export function ageDays(p: Proto, asOfMs: number): number | null {
  if (!p.listed_at) return null;
  const t = Date.parse(`${p.listed_at}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.round((asOfMs - t) / DAY_MS));
}

/** True when the record carries a token (a market cap, a CoinGecko id, or a symbol). */
export function hasToken(p: Proto): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

const VERSION_MARK = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_LEAD =
  /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const BRIDGE_CATS = new Set(['Bridge', 'Canonical Bridge']);
const STAKED_CATS = new Set(['Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/**
 * Why a token-less protocol cannot be ranked: it is a versioned, wrapped,
 * staked or bridged product of a token that already trades, or an exchange
 * product. Returns null when the protocol is rankable. This is the same rule
 * the snapshot's own watchlist was built from, minus the TVL floor.
 */
export function exclusionReason(p: Proto): string | null {
  if (p.category === 'CEX' || EXCHANGE_LEAD.test(p.name)) return 'exchange';
  if (VERSION_MARK.test(p.name)) return 'versioned';
  if (WRAPPED_WORD.test(p.name)) {
    return /\bwrapped\b/i.test(p.name) ? 'wrapped' : 'staked';
  }
  if (STAKED_CATS.has(p.category ?? '')) return 'staked';
  if (BRIDGE_CATS.has(p.category ?? '')) return 'bridge';
  return null;
}

/** Comps for the fit: protocols whose token trades, minus CEX / versioned / wrapped names. */
export function isComp(p: Proto): boolean {
  if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) return false;
  if (p.category === 'CEX' || EXCHANGE_LEAD.test(p.name)) return false;
  if (VERSION_MARK.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  return true;
}

/** Deterministic pseudo-noise in [-1, 1] from a slug: the placebo term. */
export function placeboNoise(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return ((h % 1000) / 1000 - 0.5) * 2;
}

/** 7-day growth clamped to the range the fit was trained on, as a fraction. */
export function growthFrac(p: Proto): number {
  return clamp(p.change_7d ?? 0, -50, 150) / 100;
}

/** Log age, floored at 30 days, unknown age read as one year. */
export function logAge(p: Proto, asOfMs: number): number {
  const a = ageDays(p, asOfMs);
  return Math.log(Math.max(30, a ?? 365));
}

export interface OlsResult {
  beta: number[];
  r2: number;
}

/** Least squares by Gaussian elimination on the normal equations. */
export function ols(rows: number[][], y: number[]): OlsResult {
  const k = rows[0].length;
  const n = rows.length;
  const a: number[][] = Array.from({ length: k }, () => Array<number>(k).fill(0));
  const b: number[] = Array<number>(k).fill(0);
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < k; r++) {
      b[r] += rows[i][r] * y[i];
      for (let c = 0; c < k; c++) a[r][c] += rows[i][r] * rows[i][c];
    }
  }
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    const tmp = m[c];
    m[c] = m[piv];
    m[piv] = tmp;
    const d = m[c][c];
    for (let j = c; j <= k; j++) m[c][j] /= d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = m[r][c];
      for (let j = c; j <= k; j++) m[r][j] -= f * m[c][j];
    }
  }
  const beta = m.map((row) => row[k]);
  const mean = y.reduce((s, v) => s + v, 0) / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = rows[i].reduce((s, v, j) => s + v * beta[j], 0);
    ssTot += (y[i] - mean) ** 2;
    ssRes += (y[i] - pred) ** 2;
  }
  return { beta, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot };
}

/** Design row for one protocol: [1, log TVL, growth, log age, placebo]. */
export function designRow(p: Proto, asOfMs: number, withPlacebo: boolean): number[] {
  const row = [1, Math.log(p.tvl_usd), growthFrac(p), logAge(p, asOfMs)];
  if (withPlacebo) row.push(placeboNoise(p.slug));
  return row;
}

export interface FitReport {
  comps: number;
  /** Full fit: log(mcap) = b0 + b1 log(TVL) + b2 growth + b3 log(age) [+ b4 placebo]. */
  beta: number[];
  r2: number;
  /** Curve-only fit (TVL alone), for the ablation table. */
  curveA: number;
  curveB: number;
  curveR2: number;
  /** Fitted growth / age slopes, and how far each may move a value (capped). */
  growthBeta: number;
  ageBeta: number;
  placeboBeta: number;
  placeboR2Gain: number;
  /** Per-category factor = median(actual / curve prediction), >= 5 peers. */
  categoryFactors: Array<{ category: string; peers: number; factor: number; medianMultiple: number }>;
  globalMedianMultiple: number;
  loo: { medianLogErr: number; within2x: number; n: number };
  walkForward: { medianLogErr: number; within2x: number; train: number; test: number };
  flatBaseline: { medianLogErr: number; within2x: number; medianMultiple: number };
  ablation: Array<{ model: string; looMedian: number; looWithin2x: number; wfMedian: number }>;
  /** Mean log age of comps, the centring point for the age term. */
  meanLogAge: number;
}

function looError(
  comps: Proto[],
  asOfMs: number,
  build: (train: Proto[]) => (p: Proto) => number,
): { medianLogErr: number; within2x: number } {
  const errs: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const train = comps.filter((_, j) => j !== i);
    const predict = build(train);
    errs.push(Math.abs(Math.log(comps[i].mcap_usd!) - Math.log(Math.max(1, predict(comps[i])))));
  }
  errs.sort((a, b) => a - b);
  const med = errs[Math.floor(errs.length / 2)];
  return { medianLogErr: med, within2x: errs.filter((e) => e < Math.log(2)).length / errs.length };
}

function categoryFactorMap(
  comps: Proto[],
  curve: (p: Proto) => number,
): Map<string, { peers: number; factor: number; medianMultiple: number }> {
  const byCat = new Map<string, Proto[]>();
  for (const p of comps) {
    const key = p.category ?? 'Uncategorised';
    const arr = byCat.get(key) ?? [];
    arr.push(p);
    byCat.set(key, arr);
  }
  const out = new Map<string, { peers: number; factor: number; medianMultiple: number }>();
  for (const [cat, arr] of byCat) {
    const ratios = arr.map((p) => p.mcap_usd! / Math.max(1, curve(p)));
    const multiples = arr.map((p) => p.mcap_usd! / p.tvl_usd);
    out.set(cat, {
      peers: arr.length,
      factor: arr.length >= 5 ? clamp(median(ratios), 0.3, 3) : 1,
      medianMultiple: median(multiples),
    });
  }
  return out;
}

/** Fit the full model and validate it twice, on the snapshot's own comps. */
export function fitModel(comps: Proto[], asOfMs: number): FitReport {
  const y = comps.map((p) => Math.log(p.mcap_usd!));
  const full = ols(comps.map((p) => designRow(p, asOfMs, true)), y);
  const curveOnly = ols(comps.map((p) => [1, Math.log(p.tvl_usd)]), y);
  const curve = (p: Proto): number =>
    Math.exp(curveOnly.beta[0] + curveOnly.beta[1] * Math.log(p.tvl_usd));
  const catMap = categoryFactorMap(comps, curve);
  const catFactor = (p: Proto): number => catMap.get(p.category ?? 'Uncategorised')?.factor ?? 1;
  const meanLogAge =
    comps.reduce((s, p) => s + logAge(p, asOfMs), 0) / Math.max(1, comps.length);

  // The value formula keeps the growth and age slopes fitted here, but each
  // term's pull is capped at +/-10%: the ablation below shows neither term
  // improves held-out error, so neither may dominate a value.
  const valueOf = (train: Proto[]): ((p: Proto) => number) => {
    const f = ols(train.map((p) => designRow(p, asOfMs, false)), train.map((p) => Math.log(p.mcap_usd!)));
    const c = ols(train.map((p) => [1, Math.log(p.tvl_usd)]), train.map((p) => Math.log(p.mcap_usd!)));
    const curveT = (p: Proto): number =>
      Math.exp(c.beta[0] + c.beta[1] * Math.log(p.tvl_usd));
    const cats = categoryFactorMap(train, curveT);
    const meanAge =
      train.reduce((s, p) => s + logAge(p, asOfMs), 0) / Math.max(1, train.length);
    return (p: Proto): number => {
      const base = curveT(p) * (cats.get(p.category ?? 'Uncategorised')?.factor ?? 1);
      const g = clamp(f.beta[2] * growthFrac(p), -0.1, 0.1);
      const a = clamp(f.beta[3] * (logAge(p, asOfMs) - meanAge), -0.1, 0.1);
      return base * Math.exp(g + a);
    };
  };

  const loo = looError(comps, asOfMs, valueOf);
  const dated = comps.filter((p) => p.listed_at).sort((a, b) => a.listed_at!.localeCompare(b.listed_at!));
  const half = Math.floor(dated.length / 2);
  const trainOld = dated.slice(0, half);
  const testNew = dated.slice(half);
  const wfPredict = valueOf(trainOld);
  const wfErrs = testNew
    .map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(Math.max(1, wfPredict(p)))))
    .sort((a, b) => a - b);
  const walkForward = {
    medianLogErr: wfErrs[Math.floor(wfErrs.length / 2)],
    within2x: wfErrs.filter((e) => e < Math.log(2)).length / Math.max(1, wfErrs.length),
    train: trainOld.length,
    test: testNew.length,
  };

  const globalMedianMultiple = median(comps.map((p) => p.mcap_usd! / p.tvl_usd));
  const flatErrs = comps
    .map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(p.tvl_usd * globalMedianMultiple)))
    .sort((a, b) => a - b);
  const flatBaseline = {
    medianLogErr: flatErrs[Math.floor(flatErrs.length / 2)],
    within2x: flatErrs.filter((e) => e < Math.log(2)).length / flatErrs.length,
    medianMultiple: globalMedianMultiple,
  };

  // Ablation: each candidate term set, scored by the same two held-out tests.
  const ablation: FitReport['ablation'] = [];
  const variants: Array<[string, (p: Proto) => number[]]> = [
    ['TVL only', (p) => [1, Math.log(p.tvl_usd)]],
    ['TVL + growth', (p) => [1, Math.log(p.tvl_usd), growthFrac(p)]],
    ['TVL + growth + age', (p) => [1, Math.log(p.tvl_usd), growthFrac(p), logAge(p, asOfMs)]],
    ['TVL + growth + age + placebo', (p) => designRow(p, asOfMs, true)],
  ];
  const order = comps
    .map((p, i) => i)
    .filter((i) => comps[i].listed_at)
    .sort((a, b) => comps[a].listed_at!.localeCompare(comps[b].listed_at!));
  for (const [label, design] of variants) {
    const l = looError(comps, asOfMs, (train: Proto[]) => {
      const f = ols(train.map(design), train.map((p) => Math.log(p.mcap_usd!)));
      return (p: Proto): number => Math.exp(design(p).reduce((s, v, j) => s + v * f.beta[j], 0));
    });
    const tr = order.slice(0, Math.floor(order.length / 2));
    const te = order.slice(Math.floor(order.length / 2));
    const f = ols(tr.map((i) => design(comps[i])), tr.map((i) => y[i]));
    const wErrs = te
      .map((i) => Math.abs(y[i] - design(comps[i]).reduce((s, v, j) => s + v * f.beta[j], 0)))
      .sort((a, b) => a - b);
    ablation.push({
      model: label,
      looMedian: l.medianLogErr,
      looWithin2x: l.within2x,
      wfMedian: wErrs[Math.floor(wErrs.length / 2)],
    });
  }

  const noPlacebo = ols(comps.map((p) => designRow(p, asOfMs, false)), y);
  const categoryFactors = [...catMap.entries()]
    .filter(([, v]) => v.peers >= 5)
    .map(([category, v]) => ({ category, ...v }))
    .sort((a, b) => b.peers - a.peers);
  return {
    comps: comps.length,
    beta: full.beta,
    r2: full.r2,
    curveA: curveOnly.beta[0],
    curveB: curveOnly.beta[1],
    curveR2: curveOnly.r2,
    growthBeta: full.beta[2],
    ageBeta: full.beta[3],
    placeboBeta: full.beta[4],
    placeboR2Gain: full.r2 - noPlacebo.r2,
    categoryFactors,
    globalMedianMultiple,
    loo,
    walkForward,
    flatBaseline,
    ablation,
    meanLogAge,
  };
}

/** Fitted launch value for a pre-token protocol (before odds). */
export function fittedValue(p: Proto, report: FitReport, asOfMs: number): number {
  const curve = Math.exp(report.curveA + report.curveB * Math.log(p.tvl_usd));
  const cat = report.categoryFactors.find((c) => c.category === (p.category ?? 'Uncategorised'));
  const base = curve * (cat?.factor ?? 1);
  const g = clamp(report.growthBeta * growthFrac(p), -0.1, 0.1);
  const a = clamp(report.ageBeta * (logAge(p, asOfMs) - report.meanLogAge), -0.1, 0.1);
  return base * Math.exp(g + a);
}

export interface OddsBucket {
  label: string;
  lo: number;
  hi: number;
  n: number;
  withToken: number;
  rate: number;
}

export interface OddsTable {
  buckets: OddsBucket[];
  /** rate per (bucket label, category) where the cell holds >= 10 protocols. */
  cells: Array<{ bucket: string; category: string; n: number; rate: number }>;
}

/** Empirical launch odds: share of dated protocols in each age bucket that record a token. */
export function cohortOdds(protocols: Proto[], asOfMs: number): OddsTable {
  const buckets: OddsBucket[] = AGE_BUCKETS.map(([lo, hi, label]) => {
    const inBucket = protocols.filter((p) => {
      const a = ageDays(p, asOfMs);
      return a !== null && a >= lo && a < hi;
    });
    const withToken = inBucket.filter(hasToken).length;
    return {
      label,
      lo,
      hi: hi === Number.POSITIVE_INFINITY ? -1 : hi,
      n: inBucket.length,
      withToken,
      rate: inBucket.length === 0 ? 0 : withToken / inBucket.length,
    };
  });
  const cells: OddsTable['cells'] = [];
  for (const b of buckets) {
    const inBucket = protocols.filter((p) => {
      const a = ageDays(p, asOfMs);
      return a !== null && a >= b.lo && (b.hi === -1 || a < b.hi);
    });
    const byCat = new Map<string, Proto[]>();
    for (const p of inBucket) {
      const key = p.category ?? 'Uncategorised';
      const arr = byCat.get(key) ?? [];
      arr.push(p);
      byCat.set(key, arr);
    }
    for (const [cat, arr] of byCat) {
      if (arr.length < 10) continue;
      cells.push({
        bucket: b.label,
        category: cat,
        n: arr.length,
        rate: arr.filter(hasToken).length / arr.length,
      });
    }
  }
  return { buckets, cells };
}

/** Launch odds for one protocol: its (age bucket x category) cell, else its bucket rate. */
export function oddsFor(p: Proto, table: OddsTable, asOfMs: number): number {
  const a = ageDays(p, asOfMs);
  const bucket =
    a === null
      ? table.buckets[2]
      : table.buckets.find((b) => a >= b.lo && (b.hi === -1 || a < b.hi)) ?? table.buckets[2];
  const cell = table.cells.find(
    (c) => c.bucket === bucket.label && c.category === (p.category ?? 'Uncategorised'),
  );
  const rate = cell ? cell.rate : bucket.rate;
  return clamp(rate, 0.02, 0.98);
}
