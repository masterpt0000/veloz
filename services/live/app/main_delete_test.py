"""Regression: DELETE /bots/{id} must return 204 without crashing app startup."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

# Settings() imports at module load — set env before importing app.main.
os.environ.setdefault("LIVE_API_KEY", "a" * 32)
os.environ.setdefault("ALLOW_LIVE", "0")
os.environ.setdefault("DEFAULT_DRY_RUN", "1")
os.environ.setdefault(
    "STATE_PATH",
    str(Path(tempfile.gettempdir()) / "veloz-live-bots-test.json"),
)


class DeleteBotRouteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        # Avoid starting the background runner during TestClient lifespan.
        with patch("app.runner.start_runner"), patch("app.runner.stop_runner"):
            from fastapi.testclient import TestClient

            from app.main import app

            cls._TestClient = TestClient
            cls._app = app

    def setUp(self) -> None:
        from app import bots as bot_store

        bot_store._bots.clear()
        self.client = self._TestClient(self._app)
        self.headers = {"X-API-Key": os.environ["LIVE_API_KEY"]}

    def tearDown(self) -> None:
        self.client.close()

    def test_delete_missing_bot_returns_404(self) -> None:
        r = self.client.delete("/bots/does-not-exist", headers=self.headers)
        self.assertEqual(r.status_code, 404)

    def test_delete_existing_bot_returns_204(self) -> None:
        from app import bots as bot_store

        bot = bot_store.create_bot(
            name="t",
            symbol="BTCUSDT",
            timeframe="1h",
            engine="builder",
            builtin_params={},
            mode="dry_run",
            sizing_mode="fixed_usdt",
            sizing_value=25,
        )
        r = self.client.delete(f"/bots/{bot.id}", headers=self.headers)
        self.assertEqual(r.status_code, 204)
        self.assertEqual(r.content, b"")
        self.assertIsNone(bot_store.get_bot(bot.id))


if __name__ == "__main__":
    unittest.main()
