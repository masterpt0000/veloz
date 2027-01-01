"""Site/download path must hit USD-M futures even when BINANCE_MARKET=spot."""

from __future__ import annotations

import os
import unittest

os.environ.setdefault(
    "DATABASE_URL",
    "postgresql://veloz:not-the-weak-default@127.0.0.1:5432/veloz_candles",
)
os.environ.setdefault("CANDLES_API_KEY", "a" * 32)
os.environ["BINANCE_MARKET"] = "spot"
os.environ["BINANCE_REST_URL"] = "https://data-api.binance.vision/api/v3/klines"

from unittest.mock import patch

from app.ingest import FUTURES_URL, SPOT_URL, klines_url  # noqa: E402


class FuturesKlinesUrlTest(unittest.TestCase):
    def test_futures_ignores_spot_env_and_rest_override(self) -> None:
        with patch(
            "app.ingest.settings.binance_rest_url",
            "https://data-api.binance.vision/api/v3/klines",
        ), patch("app.ingest.settings.binance_market", "spot"):
            self.assertEqual(klines_url("futures"), FUTURES_URL)
            self.assertNotEqual(klines_url("futures"), SPOT_URL)

    def test_spot_still_honours_override(self) -> None:
        with patch(
            "app.ingest.settings.binance_rest_url",
            "https://data-api.binance.vision/api/v3/klines",
        ):
            self.assertEqual(
                klines_url("spot"),
                "https://data-api.binance.vision/api/v3/klines",
            )


if __name__ == "__main__":
    unittest.main()
