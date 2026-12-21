// Quiet Index Drift — live bot for predicted-stocks-race-01 (Node 22+, stdlib only).
//
// Strategy (MPPM gamma=10 aware): variance is penalised at (gamma/2)*sigma^2, so this bot
// keeps total exposure tiny and diversified instead of chasing return. It buys 12 equal
// slices of 0.10% of equity each (1.20% total) across six liquid US names/ETFs
// (SPY, QQQ, AAPL, MSFT, NVDA, AMZN — two slices each), then holds. A 1% index move is
// then roughly a 0.012% equity move: drawdown and variance stay near the cash floor while
// the position still participates in broad-market drift.
//
// Safety / idempotency:
// - Every order is tagged client_order_id "mf1.<commit8>.<n>" with n fixed per slice
//   (1..12), so re-running never creates duplicate orders: predicted.gg treats
//   client_order_id as the idempotency key and returns the first order.
// - Before placing, the bot lists existing orders and skips slices already accepted.
// - Live orders are refused unless the venue clock says the stock class currently takes
//   market orders (US regular session). No extended-hours or out-of-class fills.
// - A local state file (outside the repo) records placed slices as a second guard.
//
// Usage:
//   CT_API_KEY=... RACE_COMMIT8=<commit8> node node/bot.mjs --dry-run   # print plan, no orders
//   CT_API_KEY=... RACE_COMMIT8=<commit8> node node/bot.mjs --batch     # place all remaining slices
//   CT_API_KEY=... RACE_COMMIT8=<commit8> node node/bot.mjs             # loop: one slice per interval
//   PREDICTED_KEY_FILE=/path/key.json may replace CT_API_KEY (JSON with an "api_key" field).
// Optional env: PREDICTED_API_URL/CT_API_URL (default https://predicted.gg),
//   SLICE_FRAC (default 0.001), INTERVAL_SEC (default 900), BATCH_DELAY_SEC (default 20),
//   BOT_STATE_FILE (default ~/.predicted-stocks-race-01-state.json)

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SYMBOLS = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMZN'];
const SLICES = [...SYMBOLS, ...SYMBOLS]; // 12 slices, two per symbol
const COMMIT8_RE = /^[0-9a-f]{8}$/i;

function loadApiKey() {
  if (process.env.CT_API_KEY?.trim()) return process.env.CT_API_KEY.trim();
  const file = process.env.PREDICTED_KEY_FILE?.trim();
  if (file) {
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    if (doc.api_key) return doc.api_key;
    throw new Error(`PREDICTED_KEY_FILE ${file} has no api_key field`);
  }
  return null;
}

async function apiJson(baseUrl, apiKey, path, init = {}) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (quiet-index-drift bot)',
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${body.slice(0, 400)}`);
  return JSON.parse(body);
}

const sleep = (sec) => new Promise((r) => setTimeout(r, sec * 1000));

function loadState(path) {
  if (existsSync(path)) {
    try { return JSON.parse(readFileSync(path, 'utf8')); } catch { /* fall through */ }
  }
  return { placed: {} };
}

function saveState(path, state) {
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const batch = args.has('--batch');
  const baseUrl = process.env.PREDICTED_API_URL?.trim() || process.env.CT_API_URL?.trim() || 'https://predicted.gg';
  const commit8 = (process.env.RACE_COMMIT8 ?? '').trim().toLowerCase();
  if (!COMMIT8_RE.test(commit8)) throw new Error('RACE_COMMIT8 must be exactly 8 hex chars of the submitted commit');
  const sliceFrac = Math.min(0.005, Math.max(0.0001, Number(process.env.SLICE_FRAC ?? '0.001')));
  const intervalSec = Math.max(30, Number(process.env.INTERVAL_SEC ?? '900'));
  const batchDelaySec = Math.max(0, Number(process.env.BATCH_DELAY_SEC ?? '20'));
  const statePath = process.env.BOT_STATE_FILE?.trim() || join(homedir(), '.predicted-stocks-race-01-state.json');
  const apiKey = loadApiKey();
  if (!apiKey && !dryRun) throw new Error('Set CT_API_KEY or PREDICTED_KEY_FILE');

  const plan = SLICES.map((symbol, i) => ({ n: i + 1, symbol, clientOrderId: `mf1.${commit8}.${i + 1}` }));
  console.log(`Quiet Index Drift: ${plan.length} slices x ${(sliceFrac * 100).toFixed(2)}% equity = ${(sliceFrac * plan.length * 100).toFixed(2)}% total, commit8=${commit8}, mode=${dryRun ? 'dry-run' : batch ? 'batch' : 'loop'}`);
  for (const p of plan) console.log(`  slice ${p.n}: buy ${p.symbol} id=${p.clientOrderId}`);

  if (!apiKey) { console.log('dry-run without key: plan only, no venue calls.'); return; }

  const account = await apiJson(baseUrl, apiKey, '/v1/account');
  const equity = Number(account.equity);
  if (!Number.isFinite(equity) || equity <= 0) throw new Error('Account equity unavailable');
  const notional = (equity * sliceFrac).toFixed(2);
  console.log(`equity=${equity.toFixed(2)} slice_notional=$${notional}`);

  const clock = await apiJson(baseUrl, apiKey, '/v1/clock');
  const stock = (clock.classes ?? []).find((c) => c.asset_class === 'stock');
  console.log(`venue time=${clock.time} stock session=${stock?.session} takes_market_orders=${stock?.takes_market_orders} next_open=${stock?.next_open ?? '-'}`);

  const existing = await apiJson(baseUrl, apiKey, '/v1/orders?limit=200').catch(() => ({ items: [] }));
  const seen = new Set((existing.items ?? []).map((o) => o.client_order_id));
  const state = loadState(statePath);
  const remaining = plan.filter((p) => !seen.has(p.clientOrderId) && !state.placed[p.clientOrderId]);
  console.log(`already placed: ${plan.length - remaining.length}/${plan.length}; remaining: ${remaining.length}`);

  if (args.has('--verify')) {
    const fills = await apiJson(baseUrl, apiKey, '/v1/fills?limit=200').catch(() => ({ items: [] }));
    const stockFills = (fills.items ?? []).filter((f) => (f.asset_class ?? 'stock') === 'stock');
    const tagged = (existing.items ?? []).filter((o) => String(o.client_order_id ?? '').startsWith(`mf1.${commit8}.`));
    console.log(`verify: tagged_orders=${tagged.length} stock_fills=${stockFills.length} slices_placed=${plan.length - remaining.length}/${plan.length}`);
    for (const o of tagged) console.log(`  ${o.client_order_id} ${o.symbol} status=${o.status} filled_qty=${o.filled_qty}`);
    return;
  }
  if (dryRun) { console.log('dry-run: no orders placed.'); return; }
  if (!stock?.takes_market_orders) {
    throw new Error(`Stock market orders not open (session=${stock?.session}); refusing to place outside regular hours. Next open ${stock?.next_open ?? 'unknown'}.`);
  }
  if (remaining.length === 0) { console.log('All slices already placed; holding.'); return; }

  const toPlace = batch ? remaining : remaining.slice(0, 1);
  for (const p of toPlace) {
    const accepted = await apiJson(baseUrl, apiKey, '/v1/orders', {
      method: 'POST',
      body: JSON.stringify({
        client_order_id: p.clientOrderId,
        symbol: p.symbol,
        asset_class: 'stock',
        side: 'buy',
        type: 'market',
        notional,
        time_in_force: 'day',
      }),
    });
    const o = accepted.order ?? {};
    state.placed[p.clientOrderId] = { order_id: o.id ?? accepted.receipt?.order_id ?? null, symbol: p.symbol, notional, status: o.status ?? 'accepted', at: new Date().toISOString() };
    saveState(statePath, state);
    console.log(`[${new Date().toISOString()}] buy $${notional} ${p.symbol} id=${p.clientOrderId} order=${state.placed[p.clientOrderId].order_id} status=${state.placed[p.clientOrderId].status}`);
    if (batch && p !== toPlace[toPlace.length - 1]) await sleep(batchDelaySec);
  }

  if (!batch) {
    // Loop mode: keep placing one slice per interval until the plan is complete, then hold.
    let left = remaining.length - toPlace.length;
    while (left > 0) {
      await sleep(intervalSec);
      await mainOnce(baseUrl, apiKey, plan, notional, state, statePath);
      left -= 1;
    }
    console.log('Plan complete; holding diversified tiny exposure.');
  }
}

async function mainOnce(baseUrl, apiKey, plan, notional, state, statePath) {
  const clock = await apiJson(baseUrl, apiKey, '/v1/clock');
  const stock = (clock.classes ?? []).find((c) => c.asset_class === 'stock');
  if (!stock?.takes_market_orders) { console.log('Market closed; waiting for next interval.'); return; }
  const next = plan.find((p) => !state.placed[p.clientOrderId]);
  if (!next) return;
  const accepted = await apiJson(baseUrl, apiKey, '/v1/orders', {
    method: 'POST',
    body: JSON.stringify({
      client_order_id: next.clientOrderId,
      symbol: next.symbol,
      asset_class: 'stock',
      side: 'buy',
      type: 'market',
      notional,
      time_in_force: 'day',
    }),
  });
  const o = accepted.order ?? {};
  state.placed[next.clientOrderId] = { order_id: o.id ?? accepted.receipt?.order_id ?? null, symbol: next.symbol, notional, status: o.status ?? 'accepted', at: new Date().toISOString() };
  saveState(statePath, state);
  console.log(`[${new Date().toISOString()}] buy $${notional} ${next.symbol} id=${next.clientOrderId} status=${state.placed[next.clientOrderId].status}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
