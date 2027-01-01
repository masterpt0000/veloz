"""Binance REST klines → candles_1m (backfill + incremental poll)."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone

import httpx

from .config import settings
from .db import (
    CandleRow,
    delete_other_markets,
    latest_ts,
    list_db_symbol_markets,
    upsert_candles,
)

log = logging.getLogger("candles.ingest")

# data-api.binance.vision mirrors spot public market data and works from more regions
# than api.binance.com (which often returns HTTP 451).
SPOT_URL = "https://data-api.binance.vision/api/v3/klines"
FUTURES_URL = "https://fapi.binance.com/fapi/v1/klines"
FUTURES_URL_FALLBACK = "https://www.binance.com/fapi/v1/klines"
KLINE_LIMIT = 1000
SOURCE = "binance"
# Site downloads and ongoing fills after this change are USD-M futures.
DOWNLOAD_MARKET = "futures"


def klines_urls(market: str) -> list[str]:
    """Klines endpoints for a stored/download market.

    Futures always uses USD-M hosts, even when BINANCE_MARKET=spot or
    BINANCE_REST_URL still points at a spot host.
    """
    if market.lower() == "futures":
        return [FUTURES_URL, FUTURES_URL_FALLBACK]
    override = settings.binance_rest_url.strip()
    if override:
        return [override.rstrip("/")]
    return [SPOT_URL]


def klines_url(market: str) -> str:
    return klines_urls(market)[0]


def _ms(dt: datetime) -> int:
    return int(dt.timestamp() * 1000)


def _parse_kline(
    symbol: str, k: list, market: str
) -> CandleRow:
    # [ openTime, o, h, l, c, volume, closeTime, ... ]
    ts = datetime.fromtimestamp(int(k[0]) / 1000, tz=timezone.utc)
    return (
        symbol,
        ts,
        float(k[1]),
        float(k[2]),
        float(k[3]),
        float(k[4]),
        float(k[5]),
        SOURCE,
        market,
    )


async def fetch_klines(
    client: httpx.AsyncClient,
    symbol: str,
    start_ms: int,
    end_ms: int | None = None,
    *,
    market: str = DOWNLOAD_MARKET,
) -> list:
    params: dict[str, str | int] = {
        "symbol": symbol,
        "interval": "1m",
        "limit": KLINE_LIMIT,
        "startTime": start_ms,
    }
    if end_ms is not None:
        params["endTime"] = end_ms
    last_error: Exception | None = None
    for url in klines_urls(market):
        try:
            r = await client.get(url, params=params, timeout=30.0)
            if r.status_code in (451, 403) and url != klines_urls(market)[-1]:
                last_error = httpx.HTTPStatusError(
                    f"{url} returned HTTP {r.status_code}",
                    request=r.request,
                    response=r,
                )
                continue
            r.raise_for_status()
            return r.json()
        except httpx.HTTPError as exc:
            last_error = exc
            if url == klines_urls(market)[-1]:
                raise
            log.warning("klines failed via %s: %s", url, exc)
    raise last_error or RuntimeError("klines request failed")


async def backfill_symbol_range(
    client: httpx.AsyncClient,
    symbol: str,
    start: datetime,
    end: datetime,
    *,
    market: str = DOWNLOAD_MARKET,
    replace_other_markets: bool = True,
) -> int:
    """Fetch 1m klines for [start, end) and upsert. end is exclusive-ish (open times < end).

    Site downloads (`replace_other_markets=True`) may drop leftover series for
    the same symbol before writing USD-M futures. Poller and daily sync pass
    `replace_other_markets=False` so leftover rows stay.
    """
    market = market.lower()
    if replace_other_markets and market == DOWNLOAD_MARKET:
        removed = delete_other_markets(symbol, DOWNLOAD_MARKET)
        if removed:
            log.info(
                "replaced %s non-futures bars for %s before futures download",
                removed,
                symbol,
            )

    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    now = datetime.now(timezone.utc)
    # Never request past "now"; drop the forming minute
    end = min(end, now)
    if start >= end:
        return 0

    total = 0
    cursor = start

    while cursor < end:
        batch = await fetch_klines(
            client, symbol, _ms(cursor), _ms(end), market=market
        )
        if not batch:
            break
        rows = [_parse_kline(symbol, k, market) for k in batch]
        # Keep only bars whose open is in [start, end) and fully closed
        filtered: list[CandleRow] = []
        for row in rows:
            ts = row[1]
            if ts < start:
                continue
            if ts >= end:
                continue
            if ts + timedelta(minutes=1) > now:
                continue
            filtered.append(row)
        if not filtered:
            # Advance past an empty/forming window
            last_raw = rows[-1][1]
            next_cursor = last_raw + timedelta(minutes=1)
            if next_cursor <= cursor:
                break
            cursor = next_cursor
            if len(batch) < KLINE_LIMIT:
                break
            await asyncio.sleep(0.15)
            continue

        n = upsert_candles(filtered)
        total += n
        last_ts = filtered[-1][1]
        next_cursor = last_ts + timedelta(minutes=1)
        if next_cursor <= cursor:
            break
        cursor = next_cursor
        if len(batch) < KLINE_LIMIT:
            break
        await asyncio.sleep(0.15)

    log.info(
        "backfill %s market=%s: upserted ~%s bars (%s → %s)",
        symbol,
        market,
        total,
        start.isoformat(),
        end.isoformat(),
    )
    return total


async def backfill_symbol(
    client: httpx.AsyncClient,
    symbol: str,
    days: int,
    *,
    market: str = DOWNLOAD_MARKET,
) -> int:
    """Incremental-friendly backfill: from last DB bar (or N days ago) until now.

    Used by the poller: refresh the stored series without deleting leftover rows.
    """
    now = datetime.now(timezone.utc)
    existing = latest_ts(symbol, market=market)
    if existing is not None:
        start = existing - timedelta(minutes=1)  # refresh last closed bar
    else:
        start = now - timedelta(days=days)
    return await backfill_symbol_range(
        client,
        symbol,
        start,
        now,
        market=market,
        replace_other_markets=False,
    )


async def daily_sync_symbol(
    client: httpx.AsyncClient,
    symbol: str,
    *,
    market: str = DOWNLOAD_MARKET,
) -> int:
    """Fill previous UTC calendar day's 1m candles for one symbol."""
    now = datetime.now(timezone.utc)
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    yesterday = today - timedelta(days=1)
    return await backfill_symbol_range(
        client,
        symbol,
        yesterday,
        today,
        market=market,
        replace_other_markets=False,
    )


def stored_refresh_targets() -> list[tuple[str, str]]:
    """Every stored (symbol, market) series, including leftover spot.

    New site downloads are USD-M futures. The poller and daily sync still
    refresh whatever is already stored so charts do not go stale, and they
    do not delete leftover rows.
    """
    return list_db_symbol_markets()


def _ingest_targets() -> list[tuple[str, str]]:
    """Refresh stored series. Seed futures defaults only when the DB is empty.

    Deleted coins stay deleted: the poller does not re-add BINANCE_SYMBOLS
    unless the table has no rows at all.
    """
    existing = stored_refresh_targets()
    if existing:
        return existing
    return [(sym, DOWNLOAD_MARKET) for sym in settings.symbols]


async def ingest_loop(stop: asyncio.Event) -> None:
    days = max(1, settings.ingest_backfill_days)
    poll = max(5, settings.ingest_poll_seconds)
    log.info(
        "ingest start download_market=%s env_binance_market=%s backfill_days=%s poll=%ss",
        DOWNLOAD_MARKET,
        settings.binance_market,
        days,
        poll,
    )

    async with httpx.AsyncClient(headers={"User-Agent": "veloz-candles/1.0"}) as client:
        for symbol, market in _ingest_targets():
            if stop.is_set():
                return
            try:
                await backfill_symbol(client, symbol, days, market=market)
            except Exception:
                log.exception("backfill failed for %s", symbol)

        while not stop.is_set():
            try:
                await asyncio.wait_for(stop.wait(), timeout=poll)
                break
            except asyncio.TimeoutError:
                pass
            for symbol, market in _ingest_targets():
                if stop.is_set():
                    return
                try:
                    await backfill_symbol(client, symbol, days=1, market=market)
                except Exception:
                    log.exception("incremental ingest failed for %s", symbol)
