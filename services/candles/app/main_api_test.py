"""Auth, futures listing, and market-scoped delete on the candles API."""

from __future__ import annotations

import os
import unittest
from unittest.mock import AsyncMock, patch

os.environ.setdefault(
    "DATABASE_URL",
    "postgresql://veloz:not-the-weak-default@127.0.0.1:5432/veloz_candles",
)
os.environ.setdefault("CANDLES_API_KEY", "a" * 32)
os.environ["BINANCE_MARKET"] = "spot"
os.environ["RUN_INGEST"] = "0"


class CandlesApiAuthTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._patches = [
            patch("app.main.wait_for_db"),
            patch("app.main.ensure_schema"),
            patch("app.main.close_pool"),
            patch("app.main.ingest_loop", new=AsyncMock()),
        ]
        for item in cls._patches:
            item.start()

        from fastapi.testclient import TestClient

        from app.main import app

        cls._cm = TestClient(app)
        cls.client = cls._cm.__enter__()
        cls.headers = {"X-API-Key": os.environ["CANDLES_API_KEY"]}

    @classmethod
    def tearDownClass(cls) -> None:
        cls._cm.__exit__(None, None, None)
        for item in cls._patches:
            item.stop()

    def test_health_reports_futures_download_market(self) -> None:
        with patch("app.main.list_symbol_coverage", return_value=[]):
            r = self.client.get("/health")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["downloadMarket"], "futures")
        self.assertEqual(body["market"], "spot")

    def test_exchange_symbols_requires_api_key(self) -> None:
        r = self.client.get("/exchange-symbols")
        self.assertEqual(r.status_code, 401)

    def test_exchange_symbols_returns_listed_futures(self) -> None:
        with patch(
            "app.main.list_futures_symbols",
            new=AsyncMock(return_value=["BTCUSDT", "ETHUSDC"]),
        ):
            r = self.client.get("/exchange-symbols", headers=self.headers)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["market"], "futures")
        self.assertEqual(r.json()["symbols"], ["BTCUSDT", "ETHUSDC"])

    def test_delete_requires_api_key(self) -> None:
        r = self.client.delete("/symbols/BTCUSDT", params={"market": "futures"})
        self.assertEqual(r.status_code, 401)

    def test_delete_requires_market(self) -> None:
        r = self.client.delete("/symbols/BTCUSDT", headers=self.headers)
        self.assertEqual(r.status_code, 422)

    def test_delete_scoped_to_symbol_and_market(self) -> None:
        with patch("app.main.delete_symbol_market", return_value=42) as delete:
            r = self.client.delete(
                "/symbols/btcusdt",
                params={"market": "futures"},
                headers=self.headers,
            )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(
            r.json(),
            {"symbol": "BTCUSDT", "market": "futures", "deletedBars": 42},
        )
        delete.assert_called_once_with("BTCUSDT", "futures")

    def test_delete_missing_symbol_returns_404(self) -> None:
        with patch("app.main.delete_symbol_market", return_value=0):
            r = self.client.delete(
                "/symbols/BTCUSDT",
                params={"market": "spot"},
                headers=self.headers,
            )
        self.assertEqual(r.status_code, 404)

    def test_cors_allows_delete_from_allowlisted_origin(self) -> None:
        r = self.client.options(
            "/symbols/BTCUSDT",
            headers={
                "Origin": "https://veloz.apps.grok.bot",
                "Access-Control-Request-Method": "DELETE",
                "Access-Control-Request-Headers": "X-API-Key",
            },
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(
            r.headers.get("access-control-allow-origin"),
            "https://veloz.apps.grok.bot",
        )
        allow = r.headers.get("access-control-allow-methods", "")
        self.assertIn("DELETE", allow.upper())

    def test_cors_rejects_unknown_origin(self) -> None:
        r = self.client.options(
            "/symbols/BTCUSDT",
            headers={
                "Origin": "https://evil.example",
                "Access-Control-Request-Method": "DELETE",
            },
        )
        self.assertNotEqual(
            r.headers.get("access-control-allow-origin"),
            "https://evil.example",
        )


if __name__ == "__main__":
    unittest.main()
