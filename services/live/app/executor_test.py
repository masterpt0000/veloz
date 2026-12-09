"""Unit tests for qty / price rounding helpers and exchangeInfo symbol match (no network)."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.binance_client import BinanceFuturesClient, BinanceFuturesError
from app.executor import format_binance_error, place_limit_entry


def _symbol_info(
    symbol: str,
    *,
    tick: str,
    step: str,
    min_qty: str = "0",
    min_notional: str = "5",
) -> dict:
    return {
        "symbol": symbol,
        "filters": [
            {"filterType": "PRICE_FILTER", "tickSize": tick},
            {"filterType": "LOT_SIZE", "stepSize": step, "minQty": min_qty},
            {"filterType": "MIN_NOTIONAL", "notional": min_notional},
        ],
    }


EXCHANGE_INFO_MULTI = {
    "symbols": [
        _symbol_info("BTCUSDT", tick="0.10", step="0.001", min_qty="0.001"),
        _symbol_info("WLDUSDC", tick="0.0001", step="0.1", min_qty="0.1"),
        _symbol_info("SOLUSDC", tick="0.01", step="0.01", min_qty="0.01"),
        _symbol_info("ETHUSDT", tick="0.01", step="0.001", min_qty="0.001"),
    ]
}


class RoundHelpersTest(unittest.TestCase):
    def test_round_price_tick_btc(self) -> None:
        bc = BinanceFuturesClient()
        bc._filters["BTCUSDT"] = _symbol_info(
            "BTCUSDT", tick="0.10", step="0.001", min_qty="0.001"
        )
        self.assertEqual(bc.round_price("BTCUSDT", 100.04), "100.0")

    def test_round_qty_floors_to_step(self) -> None:
        bc = BinanceFuturesClient()
        bc._filters["BTCUSDT"] = _symbol_info(
            "BTCUSDT", tick="0.10", step="0.001", min_qty="0.001"
        )
        # Floor (not round-half-up): 0.0016 -> 0.001
        self.assertEqual(bc.round_qty("BTCUSDT", 0.0016), "0.001")

    def test_wldusdc_qty_and_price(self) -> None:
        bc = BinanceFuturesClient()
        bc._filters["WLDUSDC"] = _symbol_info(
            "WLDUSDC", tick="0.0001", step="0.1", min_qty="0.1"
        )
        # Bug case: qty with BTCUSDT step (0.001) would be 238.209 → -1111
        self.assertEqual(bc.round_qty("WLDUSDC", 238.209), "238.2")
        self.assertEqual(bc.round_price("WLDUSDC", 0.20967), "0.2097")

    def test_solusdc_qty_and_price(self) -> None:
        bc = BinanceFuturesClient()
        bc._filters["SOLUSDC"] = _symbol_info(
            "SOLUSDC", tick="0.01", step="0.01", min_qty="0.01"
        )
        self.assertEqual(bc.round_qty("SOLUSDC", 12.349), "12.34")
        self.assertEqual(bc.round_price("SOLUSDC", 148.126), "148.13")

    def test_min_notional_bumps_qty(self) -> None:
        bc = BinanceFuturesClient()
        bc._filters["WLDUSDC"] = _symbol_info(
            "WLDUSDC", tick="0.0001", step="0.1", min_qty="0.1", min_notional="5"
        )
        # 0.1 * 1.0 = 1.0 < 5 → bump to 5.0
        self.assertEqual(bc.round_qty("WLDUSDC", 0.15, price=1.0), "5.0")


class ExchangeInfoSymbolTest(unittest.TestCase):
    def test_picks_exact_symbol_not_first(self) -> None:
        bc = BinanceFuturesClient()
        with patch.object(bc, "public_get", return_value=EXCHANGE_INFO_MULTI) as mock_get:
            info = bc.exchange_info_symbol("WLDUSDC")
        mock_get.assert_called_once_with(
            "/fapi/v1/exchangeInfo", {"symbol": "WLDUSDC"}
        )
        self.assertEqual(info["symbol"], "WLDUSDC")
        step = next(f for f in info["filters"] if f["filterType"] == "LOT_SIZE")
        self.assertEqual(step["stepSize"], "0.1")

    def test_cache_per_symbol_isolated(self) -> None:
        bc = BinanceFuturesClient()
        with patch.object(bc, "public_get", return_value=EXCHANGE_INFO_MULTI):
            wld = bc.exchange_info_symbol("WLDUSDC")
            btc = bc.exchange_info_symbol("BTCUSDT")
            sol = bc.exchange_info_symbol("SOLUSDC")
        self.assertEqual(wld["symbol"], "WLDUSDC")
        self.assertEqual(btc["symbol"], "BTCUSDT")
        self.assertEqual(sol["symbol"], "SOLUSDC")
        # Second call hits cache (no extra public_get)
        with patch.object(bc, "public_get") as mock_get:
            again = bc.exchange_info_symbol("WLDUSDC")
        mock_get.assert_not_called()
        self.assertIs(again, wld)

    def test_missing_symbol_raises(self) -> None:
        bc = BinanceFuturesClient()
        with patch.object(bc, "public_get", return_value=EXCHANGE_INFO_MULTI):
            with self.assertRaises(BinanceFuturesError) as ctx:
                bc.exchange_info_symbol("NOPEUSDT")
        self.assertIn("NOPEUSDT", str(ctx.exception))

    def test_empty_symbols_raises(self) -> None:
        bc = BinanceFuturesClient()
        with patch.object(bc, "public_get", return_value={"symbols": []}):
            with self.assertRaises(BinanceFuturesError):
                bc.exchange_info_symbol("WLDUSDC")

    def test_rejects_stale_wrong_cache_entry(self) -> None:
        """If cache was poisoned with symbols[0], refetch and match exact symbol."""
        bc = BinanceFuturesClient()
        bc._filters["WLDUSDC"] = _symbol_info(
            "BTCUSDT", tick="0.10", step="0.001", min_qty="0.001"
        )
        with patch.object(bc, "public_get", return_value=EXCHANGE_INFO_MULTI):
            info = bc.exchange_info_symbol("WLDUSDC")
        self.assertEqual(info["symbol"], "WLDUSDC")
        self.assertEqual(bc.round_qty("WLDUSDC", 238.209), "238.2")


class OrderErrorPropagationTest(unittest.TestCase):
    def test_format_binance_error_includes_code(self) -> None:
        exc = BinanceFuturesError(
            "Precision is over the maximum defined for this asset.", code=-1111
        )
        self.assertEqual(
            format_binance_error(exc),
            "binance -1111: Precision is over the maximum defined for this asset.",
        )

    def test_place_limit_entry_returns_binance_error(self) -> None:
        bc = MagicMock()
        bc.book_ticker.return_value = (0.2, 0.201)
        bc.round_price.return_value = "0.2000"
        bc.create_order.side_effect = BinanceFuturesError(
            "Precision is over the maximum defined for this asset.",
            code=-1111,
        )
        with (
            patch("app.executor.settings") as settings,
            patch("app.executor.time.sleep"),
        ):
            settings.entry_limit_attempts = 1
            settings.entry_limit_timeout_s = 0.01
            settings.entry_market_fallback = False
            ok, price, order_type, err = place_limit_entry(
                "WLDUSDC", "BUY", "238.209", dry_run=False, bc=bc
            )
        self.assertFalse(ok)
        self.assertEqual(price, 0.0)
        self.assertEqual(order_type, "LIMIT")
        self.assertIsNotNone(err)
        assert err is not None
        self.assertIn("-1111", err)


if __name__ == "__main__":
    unittest.main()
