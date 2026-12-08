"""Unit tests for qty / price rounding helpers (no network)."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock

from app.binance_client import BinanceFuturesClient


class RoundHelpersTest(unittest.TestCase):
    def test_round_price_tick(self) -> None:
        bc = BinanceFuturesClient()
        bc._filters["BTCUSDT"] = {
            "filters": [
                {"filterType": "PRICE_FILTER", "tickSize": "0.10"},
                {"filterType": "LOT_SIZE", "stepSize": "0.001", "minQty": "0.001"},
            ]
        }
        self.assertEqual(bc.round_price("BTCUSDT", 100.04), "100.0")
        self.assertEqual(bc.round_qty("BTCUSDT", 0.0016), "0.002")


if __name__ == "__main__":
    unittest.main()
