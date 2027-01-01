"""Binance USD-M perpetual symbols currently trading (USDT and USDC)."""

from __future__ import annotations

import logging
import time
from typing import Any

import httpx

log = logging.getLogger("candles.exchange")

EXCHANGE_INFO_URLS = (
    "https://fapi.binance.com/fapi/v1/exchangeInfo",
    # Same USD-M exchangeInfo when fapi.binance.com returns HTTP 451.
    "https://www.binance.com/fapi/v1/exchangeInfo",
)
QUOTE_ASSETS = frozenset({"USDT", "USDC"})
CACHE_TTL_S = 30 * 60

_cache_symbols: list[str] | None = None
_cache_at: float = 0.0


def filter_perpetual_symbols(payload: dict[str, Any]) -> list[str]:
    """Keep TRADING perpetual contracts quoted in USDT or USDC."""
    out: list[str] = []
    for raw in payload.get("symbols") or []:
        if not isinstance(raw, dict):
            continue
        if str(raw.get("status") or "") != "TRADING":
            continue
        if str(raw.get("contractType") or "") != "PERPETUAL":
            continue
        quote = str(raw.get("quoteAsset") or "").upper()
        if quote not in QUOTE_ASSETS:
            continue
        symbol = str(raw.get("symbol") or "").strip().upper()
        if symbol:
            out.append(symbol)
    return sorted(set(out))


def cached_futures_symbols() -> list[str] | None:
    if _cache_symbols is None:
        return None
    if (time.monotonic() - _cache_at) > CACHE_TTL_S:
        return None
    return list(_cache_symbols)


def store_futures_symbols(symbols: list[str]) -> list[str]:
    global _cache_symbols, _cache_at
    cleaned = sorted({s.strip().upper() for s in symbols if s and s.strip()})
    _cache_symbols = cleaned
    _cache_at = time.monotonic()
    return list(cleaned)


def clear_futures_symbol_cache() -> None:
    global _cache_symbols, _cache_at
    _cache_symbols = None
    _cache_at = 0.0


async def fetch_futures_symbols(client: httpx.AsyncClient) -> list[str]:
    last_error: Exception | None = None
    payload: dict[str, Any] | None = None
    for url in EXCHANGE_INFO_URLS:
        try:
            response = await client.get(url, timeout=30.0)
            if response.status_code in (451, 403):
                last_error = httpx.HTTPStatusError(
                    f"{url} returned HTTP {response.status_code}",
                    request=response.request,
                    response=response,
                )
                continue
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("unexpected exchangeInfo payload")
            payload = data
            break
        except (httpx.HTTPError, ValueError) as exc:
            last_error = exc
            log.warning("exchangeInfo failed via %s: %s", url, exc)
    if payload is None:
        raise last_error or RuntimeError("could not fetch Binance futures exchangeInfo")
    symbols = filter_perpetual_symbols(payload)
    if not symbols:
        raise ValueError("exchangeInfo returned no perpetual USDT/USDC symbols")
    return store_futures_symbols(symbols)


async def list_futures_symbols(
    client: httpx.AsyncClient | None = None,
) -> list[str]:
    cached = cached_futures_symbols()
    if cached is not None:
        return cached
    owns_client = client is None
    http = client or httpx.AsyncClient(headers={"User-Agent": "veloz-candles/1.0"})
    try:
        return await fetch_futures_symbols(http)
    finally:
        if owns_client:
            await http.aclose()


async def require_futures_symbols(symbols: list[str]) -> None:
    """Reject symbols that are not currently listed USD-M perpetuals."""
    available = set(await list_futures_symbols())
    unknown = [s for s in symbols if s not in available]
    if unknown:
        raise ValueError(
            "symbols not available as Binance USD-M perpetual futures: "
            + ", ".join(unknown)
        )
