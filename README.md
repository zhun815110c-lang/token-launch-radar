# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zhun815110c-lang/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zhun815110c-lang/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over a sealed DefiLlama snapshot: every protocol that records no token — and is not a wrapped, staked or bridged product of one that already trades — ranked by probability-weighted implied launch value, each with a concrete farm plan. The peer multiple is calibrated from the snapshot's own live-token protocols by category, launch odds come from each category's token propensity, and every row carries a sensitivity range, an evidence-confidence score and a costed farm plan. The static dashboard (coverage funnel, board, filters, detail views, live-peer calibration table and methodology) renders offline with no network.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Then open `out/dashboard/index.html` in a browser. The program writes `out/board.json` (the ranked board), `out/data.js` (the dashboard's data), copies `dashboard/` and `screenshots/` into `out/`, and writes `out/dossier.json`.

## The model

`implied value = TVL × peer multiple × momentum × maturity × chain breadth × launch odds`

- **Peer multiple**: median market-cap ÷ TVL of live-token protocols in the same category, winsorised to ×0.02–×1.50 and shrunk toward the global median on the log scale with ten phantom peers. Log-space shrinkage matters: a one-peer category cannot inherit an outlier's valuation, and a 4× peer is treated as exactly as far from centre as a 0.25× peer.
- **Momentum**: 1 + clamp(7-day TVL change, −40%, +60%) × 0.35.
- **Maturity**: 0.70 + 0.30 × (1 − e^(−age/540d)).
- **Chain breadth**: +1.5% per extra chain, capped at +9%.
- **Launch odds**: the category's token propensity as a base rate, bent by protocol age and size.

Gross value (before launch odds) and a 0–100 readiness score are carried on every row.

## Uncertainty is shown, not hidden

Each row also carries:

- **Sensitivity range** — low/high implied value when the category peer multiple moves across its uncertainty band (wider for thin or dispersed peer sets) and launch odds move by ±8 percentage points. Rank uses the base case only.
- **Confidence (0–100)** — evidence quality from live-peer depth, category depth and whether age/momentum were reported. It never changes rank; it tells the reader how much trust the calibration deserves.
- **Signal** — a plain-language label derived from odds, momentum, scale, age, chain breadth and confidence.
- **Plan economics** — suggested capital, estimated gas, planned actions, active minutes, minimum hold and a review/exit trigger, alongside the step-by-step farm plan.

The dashboard separates the two populations explicitly: live-token protocols are the calibration set (the largest usable peers are tabled with their exact market-cap ÷ TVL multiples), wrapped/staked/bridged products are set aside, and only pre-token protocols are ranked. “Records no token” is the snapshot's record, not proof that none exists; implied values are the model's claim, not financial advice.

## Design choices

- **Probability-weighted rank, gross value beside it.** A huge protocol that will probably never launch should not automatically outrank a smaller venue in a category where most peers already have tokens; readers who disagree with the odds can re-sort by gross value.
- **Readiness is not rank.** It answers a different question — where a small account's next week of effort goes — from launch odds, size, momentum and age.
- **Deterministic and offline.** One sealed snapshot in, byte-identical board/data/dossier out; no network, no hand-kept list, no protocol name special-cased anywhere in the model.

---

<sub>Entered on [make.fun](https://make.fun/?ref=stgvx63g&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
