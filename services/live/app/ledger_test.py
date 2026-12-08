"""Unit tests for ledger PnL helpers (no network)."""

from __future__ import annotations

import unittest

from app.ledger import clamp_limit, compute_stats, fee_usdt, trade_pnl, unrealized_pnl


class LedgerHelpersTest(unittest.TestCase):
    def test_long_trade_pnl(self) -> None:
        pnl, pct = trade_pnl(
            side="long",
            qty=2,
            entry_price=100,
            exit_price=110,
            entry_fee=0.04,
            exit_fee=0.044,
        )
        self.assertAlmostEqual(pnl, 20 - 0.084, places=4)
        self.assertGreater(pct, 0)

    def test_short_unrealized(self) -> None:
        u = unrealized_pnl(side="short", qty=1, entry_price=100, mark_price=90)
        self.assertEqual(u, 10)

    def test_fee(self) -> None:
        self.assertAlmostEqual(fee_usdt(1000, 0.0002), 0.2)

    def test_compute_stats_win_rate(self) -> None:
        trades = [
            {"pnl": 10},
            {"pnl": -5},
            {"pnl": 3},
        ]
        equity = [
            {"equity": 10_000},
            {"equity": 10_010},
            {"equity": 10_005},
            {"equity": 10_008},
        ]
        stats = compute_stats(trades, equity, open_pnl=1.5, starting_equity=10_000)
        self.assertEqual(stats["tradeCount"], 3)
        self.assertEqual(stats["winCount"], 2)
        self.assertAlmostEqual(stats["winRatePct"], 66.67, places=1)
        self.assertAlmostEqual(stats["realizedPnl"], 8.0)
        self.assertAlmostEqual(stats["openPnl"], 1.5)
        self.assertAlmostEqual(stats["totalPnl"], 9.5)

    def test_clamp_limit(self) -> None:
        self.assertEqual(clamp_limit(None, default=50, maximum=100), 50)
        self.assertEqual(clamp_limit(999, default=50, maximum=100), 100)
        self.assertEqual(clamp_limit(0, default=50, maximum=100), 1)


if __name__ == "__main__":
    unittest.main()
