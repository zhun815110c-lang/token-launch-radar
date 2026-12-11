# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zhun815110c-lang/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zhun815110c-lang/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over a sealed DefiLlama snapshot: every protocol that records no token — and is not a wrapped, staked or bridged product of one that already trades — ranked by probability-weighted implied launch value, each with a concrete farm plan. The peer multiple is calibrated from the snapshot's own live-token protocols by category, launch odds come from each category's token propensity, and the static dashboard (board, filters, detail views, methodology) renders offline with no network.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Then open `out/dashboard/index.html` in a browser. The program writes `out/board.json` (the ranked board), `out/data.js` (the dashboard's data), copies `dashboard/` and `screenshots/` into `out/`, and writes `out/dossier.json`.

## The model

`implied value = TVL × peer multiple × momentum × maturity × chain breadth × launch odds`

- **Peer multiple**: median market-cap ÷ TVL of live-token protocols in the same category, winsorised and shrunk toward the global median when a category has few live peers.
- **Momentum**: 1 + clamp(7-day TVL change, −40%, +60%) × 0.35.
- **Maturity**: 0.70 + 0.30 × (1 − e^(−age/540d)).
- **Chain breadth**: +1.5% per extra chain, capped at +9%.
- **Launch odds**: the category's token propensity as a base rate, bent by protocol age and size.

Gross value (before launch odds) and a 0–100 readiness score are carried on every row. “Records no token” is the snapshot's record, not proof that none exists; implied values are the model's claim, not financial advice.

---

<sub>Entered on [make.fun](https://make.fun/?ref=stgvx63g&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
