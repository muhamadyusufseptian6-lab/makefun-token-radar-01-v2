# Launch Radar v3 — Token Radar

**Launch Radar v3: comps-fitted value tested held-out twice, cohort odds, costed farm verdicts, all 758 protocols accounted for.**

A token launch radar for make.fun `token-radar-01`. It reads the sealed
DefiLlama snapshot (758 protocols, 2026-11-14), fits a value model on the
snapshot's own traded tokens, ranks every rankable pre-token protocol by
expected value, and prices a costed farm verdict for each row.

## The model (fitted fresh on every run, nothing asserted)

- **Value curve:** `log(mcap) = a + b·log(TVL)` by least squares on the
  snapshot's traded tokens (CEX / versioned / wrapped names excluded).
  The run prints `a`, `b` and R² into the board's model block.
- **Category calibration:** per-category factor = median(actual market cap ÷
  curve prediction) over that category's traded peers (≥ 5 peers, clamped
  0.30–3.00×). Categories differ ~28× in traded multiple — one flat
  multiple cannot price them.
- **Growth + age:** fitted slopes from the same regression, each capped at
  ±10% of a value. The ablation shows neither improves held-out error on
  this snapshot, so neither may dominate a value — the test working as
  designed.
- **Validation, twice:** leave-one-out over all traded tokens, and a
  walk-forward split (fit on the older half, test on the newer half),
  both compared against a flat-median-multiple baseline. A placebo term
  (deterministic noise from the slug) is fitted and rejected.
- **Launch odds:** the share of dated protocols in each age bucket
  (0–180d, 180–365d, 1–2y, 2–3y, 3y+) that already record a token, refined
  per (bucket × category) cell where the cell holds ≥ 10 protocols.
  Expected value = fitted value × odds. Odds are a cohort rate, never a
  launch date.
- **Farm verdicts:** one scenario for every row — airdrop pool = 10% of
  fitted value, an active farmer's points worth 25× a passive deposit,
  the passive crowd scaling with TVL, cost = 8 transactions at the main
  chain's gas rate + 2 hours at $10/h. Verdict: **farm** (net ≥ $10/h),
  **thin** (net ≥ $0/h), **skip** (costs beat the expected airdrop).

## Coverage

All 758 protocols are in exactly one group: ranked pre-token rows, live
tokens set aside at market value, or excluded with a stated reason
(exchange / versioned / wrapped / staked / bridge). The dashboard shows
the audit, the KPI/integrity strip, named lanes, rank and value ranges,
what-moves-the-value per row, a validation room, and a farm portfolio
planner.

"Records no token" means the protocol's record carries no token — never
that it has none.

## Run it

Node 22, standard library only, deterministic (two runs write identical bytes):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

`main.ts` writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and
`dossier.json` into the output directory.

## Bounty

- Competition: `token-radar-01` — "Build the best token launch radar"
- Deadline: 14 Dec 2026 17:00 WIB
- Entry: `makefun-token-radar-01-v2`

[![Token Radar](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/muhamadyusufseptian6-lab/makefun-token-radar-01-v2/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/muhamadyusufseptian6-lab/makefun-token-radar-01-v2/reward.svg)](https://make.fun/bounty/token-radar-01)

Built with Luna. If you enter make.fun yourself, my referral code is `515temp1`.
