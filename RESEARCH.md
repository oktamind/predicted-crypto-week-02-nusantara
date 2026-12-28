# Research notes — Nusantara Slow Trend

## Objective
Annualized MPPM(gamma=10) over UTC daily splits. At gamma=10 the variance
penalty is roughly (gamma/2)*sigma^2, so steady small risk-adjusted return
beats lottery sizing, and one liquidation scores the -100 floor. Paid
places need MPPM > 0 (beat cash par).

## Method
Kraken public 4h candles (~120 days) for exactly the nine perps
predicted.gg lists (AAVE, BTC, DOGE, ETH, HYPE, NEAR, SOL, XRP, ZEC).
29 overlapping 7-day race windows stepping 3.5 days; daily splits scored
with the MPPM(gamma=10) formula; 5bp fee per unit turnover; rebalance
every 12h, 2.5% deadband, per-coin cap, volatility from 42 4h log returns.

## What was tested and rejected
- Cross-sectional 72h momentum (+ directional 168h) at 0.8-1.2 gross:
  mean MPPM -0.34 to -0.91, win rate 24-38%. Fast XS momentum bleeds fees
  and variance in this regime.
- Fading 48h XS moves: near zero alone, dragged the trend book down.
- 168h/240h directional trend: negative to flat; too fast.
- Gross 0.8+ on any signal: always worse than 0.45-0.5 gross (variance
  penalty), worst day -4.3% to -6.6%.

## What survived
Slow directional trend, 336h and 420h lookbacks, tanh-squashed and
volatility-scaled:
- 336h, gross 0.45: mean MPPM +0.32, median +0.21, 69% of weeks > 0,
  mean weekly return +1.17%, halves +0.38 / +0.27.
- 336h, gross 0.50: mean MPPM +0.31, median +0.29, 69% > 0, +1.31%.
- 420h, gross 0.50: mean MPPM +0.30, median +0.50, 59% > 0, +1.42%,
  halves +0.15 / +0.45.
Both lookbacks are positive in both sample halves, so the live bot
averages the two signals instead of betting on one lookback, at gross
0.50 and a 0.20 per-coin cap.

## Risk rails in the live bot
- Order chunk at most 20% of equity (race cap is 25%).
- -2% UTC-day loss: flatten, pause 12h.
- Equity > $103k: halve gross (protect a paid-place score).
- Flatten 2h before the deadline; no end-of-window variance.
- After each rebalance, re-read positions; if any coin is >5% of equity
  from target (e.g. venue-restart rejections), retry in 20 minutes
  instead of sleeping through the interval on a stale book.
- Every order tagged mf1.<commit8>.<n>, counter persisted across restarts.
