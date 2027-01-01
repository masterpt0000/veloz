"""Filter Binance USD-M exchangeInfo down to trading USDT/USDC perpetuals."""

from __future__ import annotations

import unittest

from app.exchange import filter_perpetual_symbols


class FilterPerpetualSymbolsTest(unittest.TestCase):
    def test_keeps_trading_usdt_and_usdc_perpetuals(self) -> None:
        payload = {
            "symbols": [
                {
                    "symbol": "BTCUSDT",
                    "status": "TRADING",
                    "contractType": "PERPETUAL",
                    "quoteAsset": "USDT",
                },
                {
                    "symbol": "ETHUSDC",
                    "status": "TRADING",
                    "contractType": "PERPETUAL",
                    "quoteAsset": "USDC",
                },
                {
                    "symbol": "BTCUSDT_250328",
                    "status": "TRADING",
                    "contractType": "CURRENT_QUARTER",
                    "quoteAsset": "USDT",
                },
                {
                    "symbol": "ADAUSDT",
                    "status": "BREAK",
                    "contractType": "PERPETUAL",
                    "quoteAsset": "USDT",
                },
                {
                    "symbol": "BTCUSD_PERP",
                    "status": "TRADING",
                    "contractType": "PERPETUAL",
                    "quoteAsset": "USD",
                },
            ]
        }
        self.assertEqual(
            filter_perpetual_symbols(payload),
            ["BTCUSDT", "ETHUSDC"],
        )


if __name__ == "__main__":
    unittest.main()
