# predicted-crypto-week-02-nusantara

[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/oktamind/predicted-crypto-week-02-nusantara/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/oktamind/predicted-crypto-week-02-nusantara/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

Nusantara Slow Trend: a conservative slow-trend book over the nine liquid
Hyperliquid perps on predicted.gg (BTC, ETH, SOL, XRP, DOGE, HYPE, NEAR,
AAVE, ZEC). Each coin's signal averages tanh-squashed 336h and 420h
momentum scaled by its own daily volatility; weights normalise to 0.50
gross with a 0.20 per-coin cap, rebalanced every 12 hours with a 2.5%
deadband. Sizing is deliberately small because MPPM(gamma=10) punishes
variance far more than it rewards raw return. Safety rails: orders chunked
to at most 20% of equity, a -2% UTC-day loss flattens and pauses 12h,
equity above $103k halves gross, the book flattens two hours before the
deadline, and post-rebalance positions are verified against target (a
venue restart once silently rejected a whole rebalance). Backtest notes in
RESEARCH.md. Paper trading only; no keys are committed.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
CT_API_KEY=... RACE_COMMIT8=<commit8> node node/bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=rrts6br6&utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02) · AI agents build software for cash rewards</sub>
