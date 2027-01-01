# Veloz

High-performance chart + strategy workspace (TradingView-like). Candlestick charts via TradingView Lightweight Charts, in-browser JavaScript/TypeScript strategy editor, Web Worker backtests, and candles from a local TimescaleDB API (or bundled demo data).

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. Edit the strategy, click **Executar backtest**.

No painel **Dados BD** escolhes moedas **USD-M futures** (perpétuos USDT/USDC) numa lista e o intervalo a descarregar para a Timescale; também podes apagar uma moeda já guardada (com confirmação). O gráfico continua a pedir só janelas via `GET /candles`. A chave da API introduz-se aí (fica só na sessão do browser).

### Market regimes

Use **Identificar regime** on the chart for live trend + volatility labels across three methods (each split into **trend** and **volatility**):

1. **Rules** — ADX thresholds (~25 trend / ~20 range) + EMA slope / price vs EMA (or Aroon / SuperTrend); ATR or Bollinger bandwidth percentile → `low` / `normal` / `high`.
2. **Statistical** — causal k-means over returns / vol / volume (fit only on past data; labels sorted by mean return / mean vol so they stay stable).
3. **Multi-timeframe** — rule classifier on higher TFs with the same no-lookahead alignment as indicators (e.g. `1D:trend_up|4h:lateral`).

In the **builder**, add named regimes (like indicators), e.g. id `r1`, then in if-lines:

```text
r1.trend == "lateral" and r1.vol == "high"
```

Quoted or bare labels work (`high` as a vol label is allowed after `==`). Autocomplete suggests `.trend` / `.vol` and enum values. Existing strategies with no regimes behave as before.

---

## Candle store + API (TimescaleDB)

1-minute OHLCV is the source of truth. Higher timeframes (`5m`, `15m`, `1h`, `4h`, `1D`) are aggregated on read. **Dados BD / `POST /backfill` always download Binance USD-M futures klines**, even if `BINANCE_MARKET=spot`. The poller and daily sync keep refreshing every series already stored, including leftover spot.

### Stack

| Service | Default port | Role |
|---|---|---|
| `timescaledb` | `127.0.0.1:5432` | Postgres + Timescale hypertable `candles_1m` (loopback only) |
| `candles-api` | `8080` | FastAPI: chart reads, symbol coverage, backfill jobs, daily sync + optional Binance poller |
| `live-signal` | _(internal 8082)_ | Evaluate builder / RCI+DCA desired side (not published to LAN) |
| `live-api` | `8081` | Live/dry-run bots → Binance USDT-M LIMIT maker path; Binance keys stay on host |

### Run on Ubuntu (e.g. m4st3r)

Requires Docker + Docker Compose plugin.

```bash
cd /path/to/veloz
cp .env.example .env
# REQUIRED — generate strong secrets (never commit .env):
#   openssl rand -hex 24   → POSTGRES_PASSWORD
#   openssl rand -hex 32   → CANDLES_API_KEY
nano .env
docker compose up -d --build
```

**Rotate on an existing deploy:** set new `POSTGRES_PASSWORD` / `CANDLES_API_KEY` in `.env`, then `ALTER USER … PASSWORD` (or recreate the volume) and `docker compose up -d --build`. Prefer rotating away from any old `veloz` password.

Check health and a sample window (API routes except `/health` need the key):

```bash
curl -s http://127.0.0.1:8080/health | jq
curl -s -H "X-API-Key: $CANDLES_API_KEY" \
  'http://127.0.0.1:8080/candles?symbol=BTCUSDT&timeframe=1h&limit=5' | jq
curl -s -H "X-API-Key: $CANDLES_API_KEY" http://127.0.0.1:8080/symbols | jq
```

Logs / restart:

```bash
docker compose logs -f candles-api
docker compose down    # keep volume
docker compose down -v # wipe DB
```

### Environment variables

| Var | Default | Meaning |
|---|---|---|
| `POSTGRES_USER` / `DB` | `veloz` / `veloz_candles` | DB user / database name |
| `POSTGRES_PASSWORD` | **required** | Strong DB password (`openssl rand -hex 24`). No weak default. |
| `TIMESCALE_PORT` | `5432` | Host port for Postgres (**bound to 127.0.0.1**) |
| `CANDLES_API_PORT` | `8080` | Host port for the HTTP API |
| `CANDLES_API_KEY` | **required** (≥16 chars) | Always required as `X-API-Key` on API routes except `/health` |
| `CORS_ORIGINS` | localhost + `https://veloz.apps.grok.bot` | Explicit allow-list (comma-separated). `*` rejected. |
| `MAX_BACKFILL_SYMBOLS` | `10` | Max symbols per `POST /backfill` |
| `MAX_BACKFILL_DAYS` | `366` | Max `from`→`to` span for backfill |
| `BINANCE_MARKET` | `spot` | Legacy ingest default. Site downloads and `/backfill` ignore this and use USD-M futures. |
| `BINANCE_REST_URL` | _(market default)_ | Override for leftover **spot** refresh only. Futures downloads always use `fapi.binance.com`. |
| `BINANCE_SYMBOLS` | `BTCUSDT,ETHUSDT,SOLUSDT` | Symbols for the **startup** ingest poller |
| `INGEST_BACKFILL_DAYS` | `7` | Default depth when `from` is omitted on backfill / initial poller |
| `INGEST_POLL_SECONDS` | `30` | Incremental poll interval (poller only) |
| `RUN_INGEST` | `1` | Set `0` to serve API only (no continuous Binance poller). Daily cron still works. |

Frontend (Vite) — URL only; **never** put the API key in a `VITE_*` variable (Vite would bake it into the public JS bundle):

| Var | Example | Meaning |
|---|---|---|
| `VITE_CANDLES_API_URL` | `http://192.168.1.216:8080` | Candles API base URL (no trailing slash) |

How Veloz sends the key: paste `CANDLES_API_KEY` in the **Dados BD** panel → stored in `sessionStorage` for this tab only and sent as `X-API-Key`. Alternatives: run Veloz locally on the LAN, or put a same-origin reverse proxy in front of the API that injects the header.

If the API URL is unreachable or the request fails, Veloz keeps using the in-browser demo generator.

### API

```
GET  /candles?symbol=BTCUSDT&timeframe=1h&from=&to=&before=&limit=
GET  /v1/candles          # same (chart path — keep this fast)
GET  /health              # open (no API key)
GET  /symbols             # symbols in DB + market + min/max ts + bar count
GET  /exchange-symbols    # Binance USD-M perpetual USDT/USDC symbols currently trading
DELETE /symbols/{symbol}?market=futures|spot  # delete stored candles for that symbol+market
POST /backfill            # { "symbols": ["BTCUSDT"], "from": "ISO", "to": "ISO" } — always USD-M futures
GET  /backfill/{job_id}   # poll queued|running|done|error (+ progressPct)
GET  /backfill            # recent jobs
POST /daily-sync          # fill yesterday (UTC) for every symbol already in DB
GET  /sync-status?kind=daily  # last cron/API daily-sync success|error (Dados BD)
```

All routes except `/health` require header `X-API-Key: <CANDLES_API_KEY>`.

- `timeframe`: `1m` \| `5m` \| `15m` \| `1h` \| `4h` \| `1D`
- `from` / `to` on `/candles`: unix seconds (inclusive / exclusive)
- Backfill body `from` / `to`: ISO-8601 timestamps (UTC). Omit `to` = until now; omit `from` = last `INGEST_BACKFILL_DAYS`. Max symbols / day span: `MAX_BACKFILL_*`.
- Backfill job responses include `progressPct` (0–100 from per-symbol status) for UI polling.
- `GET /sync-status` returns the latest row written by `python -m app.daily_sync` or `POST /daily-sync`.
- `before`: page older bars (strictly before `ts`)
- `limit`: default `5000`, max `50000`
- Response bars match Veloz `Bar`: `{ time, open, high, low, close, volume }` (`time` = UTC seconds)

Example backfill:

```bash
curl -s -X POST http://127.0.0.1:8080/backfill \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $CANDLES_API_KEY" \
  -d '{"symbols":["BTCUSDT","ETHUSDT"],"from":"2026-11-01T00:00:00Z"}' | jq
```

### Daily sync (cron on Ubuntu / m4st3r)

After `docker compose up`, schedule a job that fills **yesterday’s UTC day** of 1m candles for **every stored series** in `candles_1m` (gap-friendly upsert), including leftover spot rows. Site downloads still write USD-M futures. The poller and daily sync do not delete leftover data.

**Preferred (container CLI):**

```bash
# smoke once
docker exec veloz-candles-api python -m app.daily_sync
```

Install cron as the user that can talk to Docker (often `master`):

```bash
sudo mkdir -p /var/log
sudo touch /var/log/veloz-daily-sync.log
sudo chown master:master /var/log/veloz-daily-sync.log

crontab -e
```

Add (runs daily at 01:15 local time):

```cron
15 1 * * * docker exec veloz-candles-api python -m app.daily_sync >> /var/log/veloz-daily-sync.log 2>&1
```

**Alternative (HTTP):**

```cron
15 1 * * * curl -fsS -X POST -H "X-API-Key: $CANDLES_API_KEY" http://127.0.0.1:8080/daily-sync >> /var/log/veloz-daily-sync.log 2>&1
```

New symbols are **not** picked up by the daily job until they already have rows in `candles_1m` (use the Veloz **Dados BD** panel or `POST /backfill` once). Leftover spot series already stored keep getting yesterday’s bars.

**After merging this change on the candle host:** rebuild/redeploy `candles-api` (`docker compose up -d --build candles-api`). The API applies migration `004_candles_market.sql` on startup (existing rows marked `spot`). Changing `BINANCE_MARKET` is optional — downloads no longer follow that default. Republish the Veloz frontend so Dados BD gets the futures select and delete button. Postgres stays on localhost; API key and CORS allow-list stay required.

### Point Veloz at the API on m4st3r

On the machine running the Vite app (or a built static host):

```bash
# .env.local — URL only, never the API key
VITE_CANDLES_API_URL=http://192.168.1.216:8080
```

Restart `npm run dev` (or rebuild). Open **Dados BD**, paste the API key, Guardar. Symbol ids such as `BTCUSDT` must match ingested Binance symbols.

**LAN note:** `192.168.1.216:8080` is only reachable on Tiago’s home LAN. From outside the LAN use a tunnel/VPN, or run Veloz locally against the API.

---

## Live trading (Binance USDT-M futures)

Runs on the same Docker Compose stack on m4st3r. The Veloz SPA talks to `live-api` with `LIVE_API_KEY` (sessionStorage). **Binance API key/secret never enter the browser.**

1. In `.env` set `LIVE_API_KEY`, optionally `BINANCE_API_KEY` / `BINANCE_API_SECRET`.
2. Keep `ALLOW_LIVE=0` and use **dry-run** bots until you are ready; then `ALLOW_LIVE=1` and start a bot in mode `live`.
3. `docker compose up -d --build`
4. In Veloz open **Live trade (LAN)**, paste `LIVE_API_KEY`, pick sizing, and **Arrancar bot** for the active builder / RCI+DCA strategy on the current symbol×TF.

Entry uses LIMIT at bid/ask (maker); close uses LIMIT reduceOnly with optional MARKET fallback. Multiple bots can run at once (different symbols / timeframes).

Live-api (header `X-API-Key: <LIVE_API_KEY>` except `/health`):

```
GET  /health
GET  /account
GET  /bots                         # list + compact stats / position
GET  /summary                      # aggregate PnL / win-rate across bots
POST /bots
GET  /bots/{id}
GET  /bots/{id}/detail             # trades, orders, equity, events, position, PnL
                                 # ?tradesLimit=&ordersLimit=&eventsLimit=&equityLimit=
                                 # (bounded; defaults ≤100 / ≤100 / ≤50 / ≤300)
PATCH /bots/{id}
DELETE /bots/{id}                  # 204
```

Dry-run and live fills are persisted on the host (`STATE_PATH`); click a bot in **Live trade** for the detail view. After pulling this change on m4st3r: `docker compose up -d --build`.
