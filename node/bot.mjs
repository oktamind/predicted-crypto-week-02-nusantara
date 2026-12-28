#!/usr/bin/env node
// Nusantara Slow Trend — live paper-trading bot for predicted-crypto-week-02.
//
// Strategy (backtested on Kraken 4h candles, 29 overlapping weekly windows,
// MPPM gamma=10 proxy, 5bp turnover fee): a slow directional trend book over
// the nine liquid Hyperliquid perps listed on predicted.gg. Each coin's
// signal averages tanh-squashed 336h and 420h momentum, scaled by its own
// daily volatility; weights are normalised to 0.50 gross with a 0.20
// per-coin cap. Gross is deliberately small: at gamma=10 the variance
// penalty dominates, and the 0.45-0.50 gross variants beat 0.8-1.2 gross
// in both halves of the sample. Rebalance every 12h with a 2.5% deadband.
//
// Safety rails: one order opens/adds at most 20% of equity (race cap 25%),
// a -2% UTC-day loss flattens and pauses 12h, equity above $103k halves
// gross, and the book is flattened two hours before the deadline.
// Every race order is tagged mf1.<commit8>.<n> with a persisted counter.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const API = process.env.PREDICTED_API_URL || "https://api.predicted.gg";
const KEY = process.env.CT_API_KEY;
const COMMIT8 = process.env.RACE_COMMIT8;
const STATE_FILE = process.env.STATE_FILE || "bot-state.json";
const FLATTEN_AT = Date.parse(process.env.FLATTEN_AT || "2027-01-04T19:54:00Z");
const REBALANCE_MS = Number(process.env.REBALANCE_MS || 12 * 3600 * 1000);
const TICK_MS = Number(process.env.TICK_MS || 15 * 60 * 1000);
if (!KEY || !COMMIT8) { console.error("CT_API_KEY and RACE_COMMIT8 required"); process.exit(1); }

// coin -> [kraken pair, predicted symbol, qty increment]
const COINS = {
  BTC:  ["XBTUSD",  "BTC-PERP.HYPERLIQUID",  0.00001],
  ETH:  ["ETHUSD",  "ETH-PERP.HYPERLIQUID",  0.0001],
  SOL:  ["SOLUSD",  "SOL-PERP.HYPERLIQUID",  0.01],
  XRP:  ["XRPUSD",  "XRP-PERP.HYPERLIQUID",  1],
  DOGE: ["DOGEUSD", "DOGE-PERP.HYPERLIQUID", 1],
  HYPE: ["HYPEUSD", "HYPE-PERP.HYPERLIQUID", 0.01],
  NEAR: ["NEARUSD", "NEAR-PERP.HYPERLIQUID", 0.1],
  AAVE: ["AAVEUSD", "AAVE-PERP.HYPERLIQUID", 0.01],
  ZEC:  ["ZECUSD",  "ZEC-PERP.HYPERLIQUID",  0.01],
};
const GROSS = 0.50, CAP = 0.20, DEADBAND = 0.025, CHUNK = 0.20;

let state = { counter: 0, lastRebalance: 0, dayKey: "", dayStartEquity: 0, pauseUntil: 0, flattened: false };
if (existsSync(STATE_FILE)) state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, "utf8")) };
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = { raw: text }; }
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${text.slice(0, 200)}`);
  return body;
}

async function krakenCloses(pair) {
  const res = await fetch(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=240`);
  const d = await res.json();
  if (d.error && d.error.length) throw new Error(`kraken ${pair}: ${d.error}`);
  const key = Object.keys(d.result).find((k) => k !== "last");
  return d.result[key].map((c) => Number(c[4]));
}

function targetWeights(closes, gross) {
  const raw = {};
  for (const [coin, p] of Object.entries(closes)) {
    const i = p.length - 1;
    const rets = [];
    for (let j = i - 41; j <= i; j++) rets.push(Math.log(p[j] / p[j - 1]));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
    const vol = Math.max(sd * Math.sqrt(6), 1e-4); // daily vol from 4h bars
    const mom = (bars, days) => Math.tanh((p[i] / p[i - bars] - 1) / (vol * Math.sqrt(days)));
    const signal = 0.5 * mom(84, 14) + 0.5 * mom(105, 17.5); // 336h + 420h
    raw[coin] = (signal / Math.max(vol, 0.01)) * 0.02;
  }
  const tot = Object.values(raw).reduce((a, v) => a + Math.abs(v), 0) || 1;
  const w = {};
  for (const c of Object.keys(raw)) w[c] = Math.max(-CAP, Math.min(CAP, (raw[c] / tot) * gross));
  const tot2 = Object.values(w).reduce((a, v) => a + Math.abs(v), 0);
  if (tot2 > gross) for (const c of Object.keys(w)) w[c] *= gross / tot2;
  return w;
}

async function placeOrder(symbol, side, qty) {
  state.counter += 1; save();
  const body = {
    client_order_id: `mf1.${COMMIT8}.${state.counter}`,
    symbol, asset_class: "crypto", side, type: "market",
    time_in_force: "ioc", qty: String(qty),
  };
  const out = await api("/v1/orders", { method: "POST", body: JSON.stringify(body) });
  const o = out.order || out;
  log(`order ${body.client_order_id} ${side} ${qty} ${symbol} -> ${o.status || "?"} filled=${o.filled_qty ?? "?"}`);
  return o;
}

async function moveTo(target, equity, prices) {
  const pos = await api("/v1/positions");
  const held = {};
  for (const p of pos.positions || pos.items || []) held[p.symbol] = Number(p.market_value ?? 0) / equity;
  for (const [coin, [, symbol, inc]] of Object.entries(COINS)) {
    let delta = (target[coin] ?? 0) - (held[symbol] ?? 0);
    if (Math.abs(delta) < DEADBAND && Math.abs(target[coin] ?? 0) > 0) continue;
    if (Math.abs(delta) < 0.004) continue;
    while (Math.abs(delta) > 0.004) {
      const step = Math.max(-CHUNK, Math.min(CHUNK, delta));
      const qtyRaw = (Math.abs(step) * equity) / prices[coin];
      const qty = Math.floor(qtyRaw / inc) * inc;
      if (qty <= 0) break;
      await placeOrder(symbol, step > 0 ? "buy" : "sell", Number(qty.toFixed(8)));
      delta -= step;
      await sleep(1500);
    }
  }
}

async function tick() {
  const acct = await api("/v1/account");
  const equity = Number(acct.equity);
  const now = Date.now();
  const dayKey = new Date().toISOString().slice(0, 10);
  if (state.dayKey !== dayKey) { state.dayKey = dayKey; state.dayStartEquity = equity; save(); }
  log(`equity ${equity.toFixed(2)} dayStart ${state.dayStartEquity.toFixed(2)}`);

  if (now >= FLATTEN_AT) {
    if (!state.flattened) {
      log("flatten window: closing book");
      const closes = {};
      for (const [coin, [pair]] of Object.entries(COINS)) closes[coin] = await krakenCloses(pair);
      const prices = Object.fromEntries(Object.entries(closes).map(([c, p]) => [c, p[p.length - 1]]));
      await moveTo({}, equity, prices);
      state.flattened = true; save();
    }
    return;
  }
  if (now < state.pauseUntil) { log("paused after day-loss stop"); return; }
  if (state.dayStartEquity > 0 && equity < state.dayStartEquity * 0.98) {
    log("day loss beyond -2%: flatten + pause 12h");
    const closes = {};
    for (const [coin, [pair]] of Object.entries(COINS)) closes[coin] = await krakenCloses(pair);
    const prices = Object.fromEntries(Object.entries(closes).map(([c, p]) => [c, p[p.length - 1]]));
    await moveTo({}, equity, prices);
    state.pauseUntil = now + 12 * 3600 * 1000; save();
    return;
  }
  if (now - state.lastRebalance < REBALANCE_MS) {
    log(`holding, next rebalance in ${Math.round((REBALANCE_MS - (now - state.lastRebalance)) / 60000)}m`);
    return;
  }
  const closes = {};
  for (const [coin, [pair]] of Object.entries(COINS)) {
    closes[coin] = await krakenCloses(pair);
    if (closes[coin].length < 110) throw new Error(`not enough bars for ${coin}`);
    await sleep(1200); // Kraken public rate limit courtesy
  }
  const prices = Object.fromEntries(Object.entries(closes).map(([c, p]) => [c, p[p.length - 1]]));
  const gross = equity > 103000 ? GROSS / 2 : GROSS;
  const target = targetWeights(closes, gross);
  log("targets", Object.fromEntries(Object.entries(target).map(([c, v]) => [c, +v.toFixed(3)])));
  await moveTo(target, equity, prices);
  // Verify fills actually landed: a venue restart once rejected a whole
  // rebalance seconds after acceptance while the bot slept 24h on a stale
  // book. If any coin is still >5% of equity from target, retry in 20m
  // instead of waiting out the full rebalance interval.
  await sleep(20000);
  const after = await api("/v1/positions");
  const held = {};
  for (const p of after.positions || after.items || []) held[p.symbol] = Number(p.market_value ?? 0) / equity;
  const worst = Math.max(...Object.entries(COINS).map(
    ([coin, [, symbol]]) => Math.abs((target[coin] ?? 0) - (held[symbol] ?? 0))));
  log(`post-rebalance worst deviation ${(worst * 100).toFixed(2)}% of equity`);
  state.lastRebalance = worst > 0.05 ? now - REBALANCE_MS + 20 * 60 * 1000 : now;
  save();
}

log(`bot start commit8=${COMMIT8} gross=${GROSS} flatten=${new Date(FLATTEN_AT).toISOString()}`);
for (;;) {
  try { await tick(); } catch (e) { log("tick error:", e.message); }
  await sleep(TICK_MS);
}
