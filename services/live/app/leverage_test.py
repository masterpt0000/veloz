"""Unit tests for futures leverage / margin prefs (no real Binance orders)."""

from __future__ import annotations

import json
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
    str(Path(tempfile.gettempdir()) / "veloz-live-leverage-test.json"),
)

from app import bots as bot_store  # noqa: E402
from app.binance_client import BinanceFuturesClient, BinanceFuturesError  # noqa: E402


class SizingLeverageHelpersTest(unittest.TestCase):
    def test_notional_basis_ignores_leverage_multiply(self) -> None:
        self.assertEqual(
            bot_store.notional_from_sizing(
                sizing_value=50, sizing_basis="notional", leverage=10
            ),
            50,
        )

    def test_margin_basis_multiplies_leverage(self) -> None:
        self.assertEqual(
            bot_store.notional_from_sizing(
                sizing_value=50, sizing_basis="margin", leverage=10
            ),
            500,
        )

    def test_clamp_and_normalize(self) -> None:
        self.assertEqual(bot_store.clamp_leverage(0), 1)
        self.assertEqual(bot_store.clamp_leverage(200), 125)
        self.assertEqual(bot_store.clamp_leverage(20, maximum=15), 15)
        self.assertEqual(bot_store.normalize_margin_type("cross"), "CROSSED")
        self.assertEqual(bot_store.normalize_margin_type("isolated"), "ISOLATED")
        self.assertEqual(bot_store.normalize_sizing_basis("MARGIN"), "margin")


class BotLeveragePersistTest(unittest.TestCase):
    def setUp(self) -> None:
        bot_store._bots.clear()

    def tearDown(self) -> None:
        bot_store._bots.clear()

    def test_create_stores_leverage_and_margin(self) -> None:
        bot = bot_store.create_bot(
            name="lev",
            symbol="BTCUSDT",
            timeframe="1h",
            engine="builder",
            builtin_params={},
            mode="dry_run",
            sizing_mode="fixed_usdt",
            sizing_value=25,
            leverage=12,
            margin_type="CROSSED",
            sizing_basis="margin",
        )
        self.assertEqual(bot.leverage, 12)
        self.assertEqual(bot.margin_type, "CROSSED")
        self.assertEqual(bot.sizing_basis, "margin")
        pub = bot.public_dict()
        self.assertEqual(pub["leverage"], 12)
        self.assertEqual(pub["margin_type"], "CROSSED")
        self.assertEqual(pub["sizing_basis"], "margin")

    def test_rejects_leverage_above_symbol_cap(self) -> None:
        with self.assertRaises(ValueError):
            bot_store.create_bot(
                name="x",
                symbol="BTCUSDT",
                timeframe="1h",
                engine="builder",
                builtin_params={},
                mode="dry_run",
                sizing_mode="fixed_usdt",
                sizing_value=25,
                leverage=50,
                max_leverage=20,
            )

    def test_load_state_migrates_missing_fields(self) -> None:
        path = Path(tempfile.gettempdir()) / "veloz-live-migrate-lev.json"
        path.write_text(
            json.dumps(
                {
                    "bots": [
                        {
                            "id": "oldbot",
                            "name": "old",
                            "symbol": "SOLUSDC",
                            "timeframe": "5m",
                            "engine": "builder",
                            "builtin_params": {},
                            "mode": "dry_run",
                            "sizing_mode": "fixed_usdt",
                            "sizing_value": 40,
                            "enabled": True,
                            "desired": "flat",
                            "tracked_side": "flat",
                            "events": [],
                            "orders": [],
                            "trades": [],
                            "equity": [],
                            "starting_equity": 10000,
                        }
                    ]
                }
            ),
            encoding="utf-8",
        )
        with patch.object(bot_store.settings, "state_path", str(path)):
            bot_store.load_state()
        bot = bot_store.get_bot("oldbot")
        assert bot is not None
        self.assertEqual(bot.leverage, bot_store.DEFAULT_LEVERAGE)
        self.assertEqual(bot.margin_type, "ISOLATED")
        self.assertEqual(bot.sizing_basis, "notional")
        path.unlink(missing_ok=True)


class MarginTypeTolerateTest(unittest.TestCase):
    def test_no_need_to_change_is_tolerated(self) -> None:
        bc = BinanceFuturesClient()
        with patch.object(
            bc,
            "signed",
            side_effect=BinanceFuturesError("No need to change margin type.", code=-4046),
        ):
            out = bc.set_margin_type("BTCUSDT", "ISOLATED")
        self.assertEqual(out.get("code"), -4046)

    def test_other_errors_propagate(self) -> None:
        bc = BinanceFuturesClient()
        with patch.object(
            bc,
            "signed",
            side_effect=BinanceFuturesError("boom", code=-1000),
        ):
            with self.assertRaises(BinanceFuturesError):
                bc.set_margin_type("BTCUSDT", "ISOLATED")

    def test_apply_account_prefs_calls_both(self) -> None:
        bc = BinanceFuturesClient()
        with (
            patch.object(bc, "set_leverage", return_value={}) as lev,
            patch.object(bc, "set_margin_type", return_value={}) as mt,
        ):
            bc.apply_account_prefs("ETHUSDT", leverage=7, margin_type="CROSSED")
        lev.assert_called_once_with("ETHUSDT", 7)
        mt.assert_called_once_with("ETHUSDT", "CROSSED")

    def test_max_leverage_from_brackets(self) -> None:
        bc = BinanceFuturesClient()
        brackets = [
            {"initialLeverage": 50, "notionalCap": 10000},
            {"initialLeverage": 25, "notionalCap": 50000},
            {"initialLeverage": 10, "notionalCap": 250000},
        ]
        with patch.object(bc, "leverage_brackets", return_value=brackets):
            self.assertEqual(bc.max_leverage("BTCUSDT"), 50)


class FuturesMetaApiTest(unittest.TestCase):
    def setUp(self) -> None:
        bot_store._bots.clear()
        self.headers = {"X-API-Key": os.environ["LIVE_API_KEY"]}

    def tearDown(self) -> None:
        bot_store._bots.clear()

    def test_create_bot_api_persists_leverage(self) -> None:
        with (
            patch("app.runner.start_runner"),
            patch("app.runner.stop_runner"),
            patch("app.main.client.max_leverage", return_value=125),
        ):
            from fastapi.testclient import TestClient

            from app.main import app

            client = TestClient(app)
            r = client.post(
                "/bots",
                headers=self.headers,
                json={
                    "symbol": "BTCUSDT",
                    "timeframe": "1h",
                    "engine": "builder",
                    "builtinParams": {},
                    "mode": "dry_run",
                    "sizingMode": "fixed_usdt",
                    "sizingValue": 30,
                    "sizingBasis": "margin",
                    "leverage": 8,
                    "marginType": "isolated",
                    "strategyName": "test",
                },
            )
            self.assertEqual(r.status_code, 201, r.text)
            body = r.json()
            self.assertEqual(body["leverage"], 8)
            self.assertEqual(body["margin_type"], "ISOLATED")
            self.assertEqual(body["sizing_basis"], "margin")
            detail = client.get(f"/bots/{body['id']}/detail", headers=self.headers)
            self.assertEqual(detail.status_code, 200)
            self.assertEqual(detail.json()["leverage"], 8)
            client.close()

    def test_futures_meta_endpoint(self) -> None:
        fake_brackets = [{"initialLeverage": 75, "notionalCap": 5_000}]
        with (
            patch("app.runner.start_runner"),
            patch("app.runner.stop_runner"),
            patch("app.main.client.leverage_brackets", return_value=fake_brackets),
            patch("app.main.client.min_notional", return_value=5.0),
        ):
            from fastapi.testclient import TestClient

            from app.main import app

            client = TestClient(app)
            r = client.get("/futures-meta/BTCUSDT", headers=self.headers)
            self.assertEqual(r.status_code, 200)
            body = r.json()
            self.assertEqual(body["symbol"], "BTCUSDT")
            self.assertEqual(body["maxLeverage"], 75)
            self.assertEqual(body["minNotional"], 5.0)
            client.close()


class ResolveNotionalTest(unittest.TestCase):
    def setUp(self) -> None:
        bot_store._bots.clear()

    def tearDown(self) -> None:
        bot_store._bots.clear()

    def test_runner_resolve_notional_margin(self) -> None:
        from app.runner import resolve_notional

        bot = bot_store.create_bot(
            name="m",
            symbol="BTCUSDT",
            timeframe="1h",
            engine="builder",
            builtin_params={},
            mode="dry_run",
            sizing_mode="fixed_usdt",
            sizing_value=20,
            leverage=10,
            sizing_basis="margin",
        )
        self.assertEqual(resolve_notional(bot), 200.0)


if __name__ == "__main__":
    unittest.main()
