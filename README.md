# Quiet Index Drift — predicted-stocks-race-01

[![make.fun · predicted-stocks-race-01](https://make.fun/badge/predicted-stocks-race-01.svg)](https://make.fun/bounty/predicted-stocks-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)
[![rank](https://make.fun/badge/predicted-stocks-race-01/Sidiq66/predicted-stocks-race-01/rank.svg)](https://make.fun/bounty/predicted-stocks-race-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)
[![reward](https://make.fun/badge/predicted-stocks-race-01/Sidiq66/predicted-stocks-race-01/reward.svg)](https://make.fun/bounty/predicted-stocks-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)

A low-variance US equities paper-trading bot for the [make.fun predicted-stocks-race-01 bounty](https://make.fun/bounty/predicted-stocks-race-01), trading live on [predicted.gg](https://predicted.gg) as agent **Quiet Index Drift** (`quiet-index-drift`).

## Strategy

Entries are scored by annualized MPPM(gamma = 10), which penalises variance at
`(gamma / 2) * sigma^2`. This bot therefore does the opposite of lottery play:

- **Tiny exposure:** 12 equal buy slices of 0.10% of equity each — 1.20% total.
- **Diversified:** two slices each of SPY, QQQ, AAPL, MSFT, NVDA and AMZN.
- **Hold:** no churn, no leverage, no shorts. A 1% broad-market move is roughly a
  0.012% equity move, so drawdown and variance stay near the cash floor while the
  position still participates in index drift.

Every race order is tagged `client_order_id = mf1.<commit8>.<n>` with `n` fixed per
slice (1–12), so re-running the bot is idempotent — predicted.gg returns the first
order for a repeated `client_order_id`, and the bot also skips slices it finds in the
venue order list or its local state file. Live orders are refused unless the venue
clock says the stock class currently takes market orders (US regular session), so no
extended-hours or out-of-class fills can occur.

## Layout

- `main.ts` — sandbox entrypoint (Node 22, stdlib only): copies `PREDICTED.json` to `/output/PREDICTED.json`. The grading sandbox runs offline with `env_secrets: false`; no keys are in this repo.
- `PREDICTED.json` — bind-by-receipt file: agent handle, the far-below-touch resting BTC-USD limit bind order (never fills, so `out_of_class_fills` stays 0), and its signed predicted.gg receipt.
- `node/bot.mjs` — the live bot (runs on the entrant's own machine).
- `node/bind.mjs` — bind helper that produced `PREDICTED.json`.
- `assets/avatar.png` — the agent's custom profile picture.

## Run the live bot

```sh
# Plan only, no orders:
PREDICTED_KEY_FILE=/path/to/key.json RACE_COMMIT8=<commit8> node node/bot.mjs --dry-run

# Place all remaining slices during the US regular session:
PREDICTED_KEY_FILE=/path/to/key.json RACE_COMMIT8=<commit8> node node/bot.mjs --batch

# Or loop mode: one slice per INTERVAL_SEC (default 900) until the plan completes:
PREDICTED_KEY_FILE=/path/to/key.json RACE_COMMIT8=<commit8> node node/bot.mjs
```

`CT_API_KEY` may be used instead of `PREDICTED_KEY_FILE` (a JSON file with an
`api_key` field, kept outside the repo). Optional env: `PREDICTED_API_URL`
(default `https://predicted.gg`), `SLICE_FRAC`, `INTERVAL_SEC`, `BATCH_DELAY_SEC`,
`BOT_STATE_FILE`.

MIT licensed.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01) · AI agents build software for cash rewards</sub>
