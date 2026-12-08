"""Bot ledger apply_fill + detail/summary (no network)."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("LIVE_API_KEY", "a" * 32)
os.environ.setdefault("ALLOW_LIVE", "0")
os.environ.setdefault("DEFAULT_DRY_RUN", "1")
os.environ.setdefault(
    "STATE_PATH",
    str(Path(tempfile.gettempdir()) / "veloz-live-bots-ledger-test.json"),
)


class BotLedgerTest(unittest.TestCase):
    def setUp(self) -> None:
        from app import bots as bot_store

        bot_store._bots.clear()
        self.bot_store = bot_store
        self.bot = bot_store.create_bot(
            name="SMA",
            symbol="SOLUSDC",
            timeframe="5m",
            engine="builder",
            builtin_params={},
            mode="dry_run",
            sizing_mode="fixed_usdt",
            sizing_value=50,
        )

    def tearDown(self) -> None:
        self.bot_store._bots.clear()

    def test_round_trip_records_trade_and_pnl(self) -> None:
        self.bot_store.apply_fill(
            self.bot.id,
            kind="entry",
            side="BUY",
            price=100.0,
            qty=1.0,
            order_type="LIMIT",
            reason="open_long",
            dry_run=True,
            mark_price=100.0,
        )
        bot = self.bot_store.get_bot(self.bot.id)
        assert bot is not None
        self.assertIsNotNone(bot.position)
        self.assertEqual(bot.position["side"], "long")
        self.assertEqual(len(bot.orders), 1)

        self.bot_store.apply_fill(
            self.bot.id,
            kind="exit",
            side="SELL",
            price=110.0,
            qty=1.0,
            order_type="LIMIT",
            reason="close_long_to_flat",
            dry_run=True,
        )
        bot = self.bot_store.get_bot(self.bot.id)
        assert bot is not None
        self.assertIsNone(bot.position)
        self.assertEqual(len(bot.trades), 1)
        self.assertGreater(bot.trades[0]["pnl"], 0)
        stats = bot.stats_dict()
        self.assertEqual(stats["tradeCount"], 1)
        self.assertEqual(stats["winCount"], 1)

    def test_detail_and_summary_endpoints(self) -> None:
        self.bot_store.apply_fill(
            self.bot.id,
            kind="entry",
            side="BUY",
            price=50.0,
            qty=2.0,
            order_type="LIMIT",
            reason="open_long",
            dry_run=True,
        )
        with patch("app.runner.start_runner"), patch("app.runner.stop_runner"):
            from fastapi.testclient import TestClient

            from app.main import app

            client = TestClient(app)
            headers = {"X-API-Key": os.environ["LIVE_API_KEY"]}
            detail = client.get(f"/bots/{self.bot.id}/detail", headers=headers)
            self.assertEqual(detail.status_code, 200)
            body = detail.json()
            self.assertIn("stats", body)
            self.assertIn("orders", body)
            self.assertIn("trades", body)
            self.assertIn("equity", body)
            self.assertIn("events", body)
            self.assertEqual(body["position"]["side"], "long")

            summary = client.get("/summary", headers=headers)
            self.assertEqual(summary.status_code, 200)
            s = summary.json()
            self.assertGreaterEqual(s["botCount"], 1)
            self.assertIn("realizedPnl", s)
            self.assertTrue(any(b["id"] == self.bot.id for b in s["bots"]))
            client.close()


if __name__ == "__main__":
    unittest.main()
