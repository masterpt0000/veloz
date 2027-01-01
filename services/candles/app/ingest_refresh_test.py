"""Poller and daily sync refresh leftover spot series without deleting them."""

from __future__ import annotations

import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

os.environ.setdefault(
    "DATABASE_URL",
    "postgresql://veloz:not-the-weak-default@127.0.0.1:5432/veloz_candles",
)
os.environ.setdefault("CANDLES_API_KEY", "a" * 32)
os.environ["BINANCE_MARKET"] = "spot"
os.environ["RUN_INGEST"] = "0"

from app.ingest import (  # noqa: E402
    DOWNLOAD_MARKET,
    _ingest_targets,
    backfill_symbol,
    backfill_symbol_range,
    daily_sync_symbol,
    stored_refresh_targets,
)


class StoredRefreshTargetsTest(unittest.TestCase):
    def test_leftover_spot_only_is_refreshed(self) -> None:
        stored = [("ADAUSDT", "spot"), ("BTCUSDT", "spot")]
        with patch("app.ingest.list_db_symbol_markets", return_value=stored):
            self.assertEqual(stored_refresh_targets(), stored)
            self.assertEqual(_ingest_targets(), stored)

    def test_mixed_stored_series_are_all_refreshed(self) -> None:
        stored = [("BTCUSDT", "futures"), ("ETHUSDT", "spot")]
        with patch("app.ingest.list_db_symbol_markets", return_value=stored):
            self.assertEqual(_ingest_targets(), stored)

    def test_empty_db_seeds_futures_defaults(self) -> None:
        with patch("app.ingest.list_db_symbol_markets", return_value=[]):
            with patch(
                "app.ingest.settings.binance_symbols", "BTCUSDT,ETHUSDT"
            ):
                self.assertEqual(
                    _ingest_targets(),
                    [("BTCUSDT", DOWNLOAD_MARKET), ("ETHUSDT", DOWNLOAD_MARKET)],
                )

    def test_site_download_market_stays_futures(self) -> None:
        self.assertEqual(DOWNLOAD_MARKET, "futures")


class RefreshDoesNotDeleteTest(unittest.IsolatedAsyncioTestCase):
    async def test_site_futures_download_may_replace_leftover(self) -> None:
        now = datetime.now(timezone.utc)
        start = now - timedelta(minutes=5)
        with patch("app.ingest.delete_other_markets", return_value=0) as delete:
            with patch("app.ingest.fetch_klines", new=AsyncMock(return_value=[])):
                await backfill_symbol_range(
                    client=None,  # type: ignore[arg-type]
                    symbol="BTCUSDT",
                    start=start,
                    end=now,
                    market="futures",
                )
        delete.assert_called_once_with("BTCUSDT", "futures")

    async def test_poller_refresh_does_not_delete_leftover(self) -> None:
        now = datetime.now(timezone.utc)
        last = now - timedelta(minutes=3)
        with patch("app.ingest.latest_ts", return_value=last):
            with patch("app.ingest.delete_other_markets") as delete:
                with patch(
                    "app.ingest.fetch_klines", new=AsyncMock(return_value=[])
                ) as fetch:
                    await backfill_symbol(
                        client=None,  # type: ignore[arg-type]
                        symbol="BTCUSDT",
                        days=1,
                        market="spot",
                    )
        delete.assert_not_called()
        self.assertEqual(fetch.await_args.kwargs["market"], "spot")

    async def test_daily_sync_refresh_does_not_delete_leftover(self) -> None:
        with patch("app.ingest.delete_other_markets") as delete:
            with patch(
                "app.ingest.fetch_klines", new=AsyncMock(return_value=[])
            ) as fetch:
                await daily_sync_symbol(
                    client=None,  # type: ignore[arg-type]
                    symbol="ETHUSDT",
                    market="spot",
                )
        delete.assert_not_called()
        self.assertEqual(fetch.await_args.kwargs["market"], "spot")


class DailySyncStoredSeriesTest(unittest.IsolatedAsyncioTestCase):
    async def test_daily_sync_includes_leftover_spot(self) -> None:
        from app.daily_sync import run_daily_sync

        stored = [("BTCUSDT", "spot"), ("ETHUSDT", "futures")]
        synced: list[tuple[str, str]] = []

        async def fake_sync(_client, symbol: str, *, market: str = "futures") -> int:
            synced.append((symbol, market))
            return 1

        with patch("app.daily_sync.wait_for_db"), patch(
            "app.daily_sync.ensure_schema"
        ), patch(
            "app.daily_sync.stored_refresh_targets", return_value=stored
        ), patch(
            "app.daily_sync.daily_sync_symbol", side_effect=fake_sync
        ), patch(
            "app.daily_sync.insert_sync_run"
        ):
            results = await run_daily_sync(record=True)

        self.assertEqual(synced, stored)
        self.assertEqual(results["_symbol_count"], 2)
        self.assertEqual(results["BTCUSDT"], 1)
        self.assertEqual(results["ETHUSDT"], 1)


if __name__ == "__main__":
    unittest.main()
