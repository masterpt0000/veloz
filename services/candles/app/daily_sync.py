"""
Cron-friendly daily sync: fill yesterday's 1m USD-M futures candles for every futures symbol in DB.

Usage (on host or inside candles-api container):

  python -m app.daily_sync

Docker / Ubuntu cron example (after deploy on m4st3r):

  15 1 * * * docker exec veloz-candles-api python -m app.daily_sync \\
      >> /var/log/veloz-daily-sync.log 2>&1
"""

from __future__ import annotations

import asyncio
import logging
import sys

import httpx

from datetime import datetime, timezone

from .db import (
    close_pool,
    ensure_schema,
    insert_sync_run,
    list_db_symbol_markets,
    wait_for_db,
)
from .ingest import DOWNLOAD_MARKET, daily_sync_symbol

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
log = logging.getLogger("candles.daily_sync")


async def run_daily_sync(*, record: bool = True) -> dict[str, int | str]:
    wait_for_db()
    ensure_schema()
    started = datetime.now(timezone.utc)
    pairs = [
        (symbol, market)
        for symbol, market in list_db_symbol_markets()
        if market == DOWNLOAD_MARKET
    ]
    if not pairs:
        log.warning("no futures symbols in DB — nothing to sync")
        summary: dict[str, int | str] = {"symbols": 0, "bars": 0}
        if record:
            insert_sync_run(
                kind="daily",
                ok=True,
                results=summary,
                started_at=started,
            )
        return summary

    results: dict[str, int | str] = {}
    total = 0
    async with httpx.AsyncClient(headers={"User-Agent": "veloz-candles/1.0"}) as client:
        for symbol, market in pairs:
            try:
                n = await daily_sync_symbol(client, symbol, market=market)
                results[symbol] = n
                total += n
                log.info("daily_sync %s market=%s: %s bars", symbol, market, n)
            except Exception as exc:  # noqa: BLE001
                log.exception("daily_sync failed for %s", symbol)
                results[symbol] = f"error: {exc}"

    results["_total_bars"] = total
    results["_symbol_count"] = len(pairs)

    failed = [
        k
        for k, v in results.items()
        if isinstance(v, str) and v.startswith("error:")
    ]
    if record:
        insert_sync_run(
            kind="daily",
            ok=not failed,
            results=results,
            error=("failed: " + ", ".join(failed)) if failed else None,
            started_at=started,
        )
    return results


def main() -> None:
    try:
        summary = asyncio.run(run_daily_sync())
        log.info("daily_sync done: %s", summary)
        # Non-zero exit if any symbol errored
        failed = [
            k
            for k, v in summary.items()
            if isinstance(v, str) and v.startswith("error:")
        ]
        if failed:
            sys.exit(1)
    finally:
        close_pool()


if __name__ == "__main__":
    main()
