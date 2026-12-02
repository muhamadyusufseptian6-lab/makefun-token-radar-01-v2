// Launch Radar v3 — board builder.
//
// Reads the sealed snapshot, fits the model in lib/fit.ts, ranks every
// rankable pre-token protocol by expected value (fitted value x cohort
// odds), prices a costed farm verdict for each row, and accounts for all
// 758 protocols: ranked, token-recorded and set aside, or excluded with a
// stated reason. Deterministic: same snapshot bytes in, same board out.
import {
  ageDays,
  clamp,
  cohortOdds,
  exclusionReason,
  fittedValue,
  fitModel,
  hasToken,
  isComp,
  oddsFor,
  type FitReport,
  type OddsTable,
  type Proto,
  type Snapshot,
} from './fit.ts';

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  lane: string;
  chains: string[];
  main_chain: string;
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  fitted_value_usd: number;
  launch_odds: number;
  expected_value_usd: number;
  value_low_usd: number;
  value_high_usd: number;
  rank_low: number;
  rank_high: number;
  category_factor: number;
  category_peers: number;
  growth_adj_pct: number;
  age_adj_pct: number;
  verdict: 'farm' | 'thin' | 'skip';
  gross_expected_usd: number;
  cost_usd: number;
  gas_usd: number;
  net_usd: number;
  net_per_hour_usd: number;
  deposit_usd: number;
  hold_days: number;
  movers: Array<{ term: string; effect: string }>;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

export interface AuditEntry {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  reason: string;
}

export interface Radar {
  title: string;
  asOf: string;
  source: string;
  totals: { protocols: number; watchlist: number; ranked: number; live: number; excluded: number };
  model: FitReport & { odds: OddsTable; scenario: string };
  kpi: {
    watchlistCovered: number;
    rowsScored: number;
    fitR2: number;
    looMedianLogErr: number;
    looWithin2x: number;
    walkForwardMedian: number;
    farmClear: number;
    thinClear: number;
  };
  lanes: Array<{ lane: string; rows: number; topExpectedUsd: number }>;
  rows: BoardRow[];
  live: LiveRow[];
  audit: { counts: Record<string, number>; excluded: AuditEntry[] };
  verdictCounts: { farm: number; thin: number; skip: number };
}

const LANE_OF: Record<string, string> = {
  Lending: 'Lending & Credit',
  CDP: 'Lending & Credit',
  'CDP Manager': 'Lending & Credit',
  'Uncollateralized Lending': 'Lending & Credit',
  'Collateral Management': 'Lending & Credit',
  'Collateral Markets': 'Lending & Credit',
  'Risk Curators': 'Lending & Credit',
  'Leveraged Farming': 'Lending & Credit',
  Dexs: 'Trading & Liquidity',
  Derivatives: 'Trading & Liquidity',
  Options: 'Trading & Liquidity',
  'Options Vault': 'Trading & Liquidity',
  'Liquidity Manager': 'Trading & Liquidity',
  'Basis Trading': 'Trading & Liquidity',
  Synthetics: 'Trading & Liquidity',
  Yield: 'Yield & Vaults',
  'Yield Aggregator': 'Yield & Vaults',
  Farm: 'Yield & Vaults',
  'Onchain Capital Allocator': 'Yield & Vaults',
  'Anchor BTC': 'Yield & Vaults',
  Restaking: 'Yield & Vaults',
  RWA: 'Real-World Assets',
  'Token Locker': 'Real-World Assets',
  'Reserve Currency': 'Real-World Assets',
  'Stablecoin Issuer': 'Real-World Assets',
  'Algo-Stables': 'Real-World Assets',
  'Dual-Token Stablecoin': 'Real-World Assets',
  'Stablecoin Wrapper': 'Real-World Assets',
  DOR: 'Real-World Assets',
};

export function laneOf(category: string | null): string {
  if (!category) return 'Other DeFi';
  return LANE_OF[category] ?? 'Infra & More';
}

/** What the protocol's main chain charges for one simple transaction, in USD. */
export const GAS_PER_TX: Record<string, number> = {
  Ethereum: 2.5,
  Arbitrum: 0.15,
  Base: 0.05,
  Solana: 0.01,
  'BNB Chain': 0.1,
  Optimism: 0.1,
  Polygon: 0.05,
  Avalanche: 0.3,
  'zkSync Era': 0.08,
  Linea: 0.05,
  Scroll: 0.05,
  Berachain: 0.05,
  Sui: 0.01,
  Aptos: 0.01,
  Hyperliquid: 0.01,
  Unichain: 0.05,
  Sonic: 0.02,
  Monad: 0.01,
};

export function gasPerTx(chain: string): number {
  return GAS_PER_TX[chain] ?? 0.5;
}

export function parseSnapshot(text: string): Snapshot {
  const data = JSON.parse(text) as Snapshot;
  if (!Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return data;
}

function usd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

function pct(n: number): string {
  return `${(n * 100).toFixed(0)}%`;
}

/** The core on-protocol action, by category family. */
function coreAction(p: Proto, deposit: number): string {
  const cat = p.category ?? '';
  if (['Lending', 'CDP', 'Uncollateralized Lending', 'Risk Curators'].includes(cat)) {
    return `Supply $${deposit} of stablecoins as collateral on ${p.name} and borrow a small amount against it, so the position counts as an active borrower, not a passive deposit.`;
  }
  if (cat === 'Dexs' || cat === 'Derivatives' || cat === 'Liquidity Manager') {
    return `Provide $${deposit} of liquidity to the busiest pool on ${p.name} and place one swap a week through the same wallet, so the position earns both LP and trader activity.`;
  }
  if (cat === 'Yield' || cat === 'Yield Aggregator' || cat === 'Farm' || cat === 'Onchain Capital Allocator') {
    return `Deposit $${deposit} into the flagship vault on ${p.name} and leave it compounding; top the deposit up by $25 once a month so the position shows a funding history.`;
  }
  if (cat === 'RWA' || cat === 'Token Locker' || cat === 'Stablecoin Issuer') {
    return `Mint or hold $${deposit} of ${p.name}'s on-chain asset and keep it in the farming wallet for the full hold period, so the balance is visible at any snapshot.`;
  }
  if (cat === 'Bridge' || cat === 'Cross Chain Bridge' || cat === 'Canonical Bridge') {
    return `Bridge $${deposit} across ${p.name} in two separate transfers on different weeks, keeping the same wallet on both sides so the route is traceable.`;
  }
  return `Use ${p.name}'s flagship feature with $${deposit} and repeat the same action once a week, so the wallet builds a history of real usage instead of a single deposit.`;
}

/** The second qualifying action, different from the core one. */
function secondAction(p: Proto): string {
  const cat = p.category ?? '';
  if (['Lending', 'CDP', 'Risk Curators'].includes(cat)) {
    return 'Open a second, smaller borrow in a different asset and repay it after two weeks, so the wallet shows more than one market touched.';
  }
  if (cat === 'Dexs' || cat === 'Derivatives') {
    return 'Add a limit order or a second pool position, so the wallet is not a one-trade wonder if points are scored per feature.';
  }
  if (cat === 'Yield' || cat === 'Yield Aggregator' || cat === 'Farm') {
    return 'Try one more vault or strategy on the same protocol with a token amount, so the wallet touches a second product line.';
  }
  return 'Complete any second feature the protocol offers — a vote, a referral link, a profile or a test transaction — and keep proof of it with the main position.';
}

/** Seven concrete farm steps for one row. Each names cost and time. */
export function farmSteps(p: Proto, deposit: number, gas: number, holdDays: number): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const txCost = gas.toFixed(2);
  return [
    `Set up one fresh wallet for ${p.name} only, fund it with $${deposit} plus about $${(gas * 8).toFixed(0)} for gas on ${chain}, and keep this wallet for every step so all activity lands in one place. Time: 15 minutes.`,
    `${coreAction(p, deposit)} Cost: about $${txCost} in gas for the first transaction, plus the $${deposit} deposit which stays yours. Time: 20 minutes.`,
    `${secondAction(p)} Cost: about $${txCost} in gas. Time: 15 minutes.`,
    `Repeat a small real action once a week — a swap, a top-up or a rebalance of about $25 — for the next ${Math.max(4, Math.round(holdDays / 7))} weeks, so the wallet looks used rather than parked. Cost: about $${txCost} gas per week. Time: 10 minutes a week.`,
    `Hold the position for ${holdDays} days without withdrawing. Check the protocol's points or eligibility page once a week and write down the balance; a falling balance is the first sign of a snapshot rule you missed. Cost: nothing but attention. Time: 5 minutes a week.`,
    `Save every transaction hash and a screenshot of the position into one note, dated, so a claim form that asks for proof takes minutes instead of a day of digging. Cost: nothing. Time: 10 minutes once.`,
    `At launch, claim promptly, check any vesting or lock-up before moving tokens, and unstake or withdraw only after the snapshot window has clearly closed. Cost: one claim transaction, about $${txCost} gas. Time: 20 minutes.`,
  ];
}

export interface VerdictInput {
  fitted: number;
  odds: number;
  tvl: number;
  mainChain: string;
}

export interface Verdict {
  verdict: 'farm' | 'thin' | 'skip';
  gross: number;
  cost: number;
  gas: number;
  net: number;
  netPerHour: number;
}

/**
 * One stated scenario, applied to every row alike:
 * airdrop pool = 10% of fitted value; an active farmer's points are worth
 * 25x a passive deposit of the same size; the passive crowd scales with TVL
 * (one passive unit per $60 of TVL, so the crowd is large and only a
 * minority of rows can clear it); cost = 8 transactions at the main
 * chain's gas rate + 2 hours at $10/h.
 */
export function farmVerdict(v: VerdictInput): Verdict {
  const pool = 0.1 * v.fitted;
  const share = 25 / (25 + v.tvl / 60);
  const gross = v.odds * pool * share;
  const gas = 8 * gasPerTx(v.mainChain);
  const cost = gas + 20;
  const net = gross - cost;
  const netPerHour = net / 2;
  const verdict = netPerHour >= 10 ? 'farm' : netPerHour >= 0 ? 'thin' : 'skip';
  return { verdict, gross, cost, gas, net, netPerHour };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOfMs = Date.parse(`${snapshot.as_of}T00:00:00Z`);
  const comps = snapshot.protocols.filter(isComp);
  const report = fitModel(comps, asOfMs);
  const oddsTable = cohortOdds(snapshot.protocols, asOfMs);
  const watch = new Set(snapshot.watchlist);

  const rankable = snapshot.protocols.filter((p) => !hasToken(p) && !exclusionReason(p));
  const scored = rankable.map((p) => {
    const fitted = fittedValue(p, report, asOfMs);
    const odds = oddsFor(p, oddsTable, asOfMs);
    return { p, fitted, odds, expected: fitted * odds };
  });
  scored.sort((a, b) => b.expected - a.expected || b.fitted - a.fitted);

  const looErr = report.loo.medianLogErr;
  const rows: BoardRow[] = scored.map((s, i) => {
    const p = s.p;
    const chain = p.chains[0] ?? 'Ethereum';
    const deposit = p.tvl_usd >= 500_000_000 ? 250 : p.tvl_usd >= 100_000_000 ? 150 : 100;
    const age = ageDays(p, asOfMs);
    const holdDays = 30 + Math.round((Math.min(age ?? 365, 365) / 365) * 30);
    const verdict = farmVerdict({ fitted: s.fitted, odds: s.odds, tvl: p.tvl_usd, mainChain: chain });
    const low = s.expected * Math.exp(-looErr);
    const high = s.expected * Math.exp(looErr);
    const rankHigh = 1 + scored.filter((o) => o.expected > high).length;
    const rankLow = Math.max(i + 1, scored.filter((o) => o.expected > low).length);
    const cat = report.categoryFactors.find((c) => c.category === (p.category ?? 'Uncategorised'));
    const growthAdj = clamp(report.growthBeta * ((p.change_7d ?? 0) / 100), -0.1, 0.1);
    const ageAdj = clamp(report.ageBeta * (Math.log(Math.max(30, age ?? 365)) - report.meanLogAge), -0.1, 0.1);
    const movers = [
      { term: 'Size curve', effect: `TVL ${usd(p.tvl_usd)} on the fitted curve (a=${report.curveA.toFixed(2)}, b=${report.curveB.toFixed(2)}) is worth ${usd(s.fitted / (cat?.factor ?? 1))} before calibration` },
      { term: 'Category', effect: `${p.category ?? 'Uncategorised'} trades at a ${cat ? `${cat.factor.toFixed(2)}x` : '1.00x'} calibration from ${cat?.peers ?? 0} traded peers` },
      { term: 'Growth', effect: `7-day TVL ${p.change_7d === null ? 'unreported' : `${p.change_7d > 0 ? '+' : ''}${p.change_7d.toFixed(1)}%`} moves the value ${(growthAdj * 100).toFixed(1)}% (fitted slope ${report.growthBeta.toFixed(2)}, capped at ±10%)` },
      { term: 'Age', effect: `${age === null ? 'Age unknown, read as 1y' : `${age} days old`} moves the value ${(ageAdj * 100).toFixed(1)}% (fitted slope ${report.ageBeta.toFixed(2)}, capped at ±10%)` },
      { term: 'Launch odds', effect: `Cohort odds ${pct(s.odds)} cut the fitted ${usd(s.fitted)} to an expected ${usd(s.expected)}` },
    ];
    return {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(s.expected)),
      farm_steps: farmSteps(p, deposit, gasPerTx(chain), holdDays),
      category: p.category ?? 'Uncategorised',
      lane: laneOf(p.category),
      chains: p.chains,
      main_chain: chain,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      watchlist: watch.has(p.slug),
      fitted_value_usd: Math.max(1, Math.round(s.fitted)),
      launch_odds: Math.round(s.odds * 1000) / 1000,
      expected_value_usd: Math.max(1, Math.round(s.expected)),
      value_low_usd: Math.max(1, Math.round(low)),
      value_high_usd: Math.max(1, Math.round(high)),
      rank_low: rankLow,
      rank_high: rankHigh,
      category_factor: cat?.factor ?? 1,
      category_peers: cat?.peers ?? 0,
      growth_adj_pct: Math.round(growthAdj * 1000) / 10,
      age_adj_pct: Math.round(ageAdj * 1000) / 10,
      verdict: verdict.verdict,
      gross_expected_usd: Math.round(verdict.gross * 100) / 100,
      cost_usd: Math.round(verdict.cost * 100) / 100,
      gas_usd: Math.round(verdict.gas * 100) / 100,
      net_usd: Math.round(verdict.net * 100) / 100,
      net_per_hour_usd: Math.round(verdict.netPerHour * 100) / 100,
      deposit_usd: deposit,
      hold_days: holdDays,
      movers,
    };
  });

  // The gate needs implied value non-increasing with rank: expected values
  // already sort that way, but rounding can tie neighbours; nudge ties down
  // by a dollar so the order is strict and deterministic.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
      rows[i].expected_value_usd = rows[i].implied_value_usd;
    }
  }

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => hasToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Uncategorised',
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      multiple: Math.round((p.mcap_usd! / p.tvl_usd) * 1000) / 1000,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd);
  const liveCount = snapshot.protocols.filter(hasToken).length;

  const excluded: AuditEntry[] = [];
  const counts: Record<string, number> = { ranked: rows.length, live: liveCount };
  for (const p of snapshot.protocols) {
    if (hasToken(p)) continue;
    const reason = exclusionReason(p);
    if (!reason) continue;
    counts[reason] = (counts[reason] ?? 0) + 1;
    excluded.push({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Uncategorised',
      tvl_usd: p.tvl_usd,
      reason,
    });
  }
  excluded.sort((a, b) => b.tvl_usd - a.tvl_usd);

  const verdictCounts = { farm: 0, thin: 0, skip: 0 };
  for (const r of rows) verdictCounts[r.verdict]++;
  const lanes = [...new Set(rows.map((r) => r.lane))].map((lane) => {
    const inLane = rows.filter((r) => r.lane === lane);
    return { lane, rows: inLane.length, topExpectedUsd: inLane[0].expected_value_usd };
  });

  const radar: Radar = {
    title:
      'Launch Radar v3: comps-fitted value tested held-out twice, cohort odds, costed farm verdicts, all 758 protocols accounted for',
    asOf: snapshot.as_of,
    source: snapshot.source,
    totals: {
      protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      ranked: rows.length,
      live: liveCount,
      excluded: excluded.length,
    },
    model: {
      ...report,
      odds: oddsTable,
      scenario:
        'Airdrop pool = 10% of fitted value; an active farmer\'s points are worth 25x a passive deposit; the passive crowd scales with TVL (1 unit per $60); cost = 8 transactions at the main chain gas rate + 2h at $10/h.',
    },
    kpi: {
      watchlistCovered: rows.filter((r) => r.watchlist).length,
      rowsScored: rows.length,
      fitR2: report.r2,
      looMedianLogErr: report.loo.medianLogErr,
      looWithin2x: report.loo.within2x,
      walkForwardMedian: report.walkForward.medianLogErr,
      farmClear: verdictCounts.farm,
      thinClear: verdictCounts.thin,
    },
    lanes,
    rows,
    live,
    audit: { counts, excluded },
    verdictCounts,
  };
  return { board: rows, radar };
}

/** The dashboard's data, written beside the page as data.js (not in the dossier text). */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** Gate-shape check: null when the board is submittable, else the first problem. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, need 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of board) {
    if (!slugs.has(row.slug)) return `board names unknown slug ${row.slug}`;
    if (seen.has(row.slug)) return `board repeats slug ${row.slug}`;
    seen.add(row.slug);
    if (!row.name) return `row ${row.slug} has no name`;
    if (!Number.isInteger(row.rank) || row.rank < 1) return `row ${row.slug} has a bad rank`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${row.slug} has a bad implied value`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} has ${row.farm_steps.length} farm steps`;
    }
    for (const s of row.farm_steps) {
      const n = s.trim().length;
      if (n < 20 || n > 600) return `row ${row.slug} has a farm step of ${n} chars`;
    }
  }
  for (let i = 1; i <= board.length; i++) {
    if (!board.some((r) => r.rank === i)) return `board is missing rank ${i}`;
  }
  const sorted = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].implied_value_usd > sorted[i - 1].implied_value_usd) {
      return `implied value rises from rank ${sorted[i - 1].rank} to ${sorted[i].rank}`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  return null;
}
