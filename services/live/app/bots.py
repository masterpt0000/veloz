"""In-memory + JSON-persisted multi-strategy bot registry."""

from __future__ import annotations

import json
import logging
import threading
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from .config import settings

log = logging.getLogger("live.bots")

BotMode = Literal["dry_run", "live"]
SizingMode = Literal["pct_equity", "fixed_usdt"]
Desired = Literal["long", "short", "flat"]
Engine = Literal["builder", "rci_dca"]


@dataclass
class BotConfig:
    id: str
    name: str
    symbol: str
    timeframe: str
    engine: Engine
    builtin_params: dict[str, Any]
    mode: BotMode
    sizing_mode: SizingMode
    sizing_value: float
    enabled: bool = True
    desired: Desired = "flat"
    tracked_side: Desired = "flat"
    last_error: str | None = None
    last_eval_at: str | None = None
    last_action: str | None = None
    strategy_name: str = ""
    created_at: str = ""
    events: list[dict[str, Any]] = field(default_factory=list)

    def public_dict(self) -> dict[str, Any]:
        data = asdict(self)
        # Keep params but cap event log.
        data["events"] = data.get("events", [])[-30:]
        return data


_lock = threading.RLock()
_bots: dict[str, BotConfig] = {}


def _state_file() -> Path:
    return Path(settings.state_path)


def load_state() -> None:
    path = _state_file()
    if not path.exists():
        return
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        bots = raw.get("bots") or []
        with _lock:
            _bots.clear()
            for row in bots:
                bot = BotConfig(
                    id=str(row["id"]),
                    name=str(row.get("name") or row["id"]),
                    symbol=str(row["symbol"]).upper(),
                    timeframe=str(row["timeframe"]),
                    engine=row["engine"],
                    builtin_params=dict(row.get("builtin_params") or {}),
                    mode=row.get("mode") or "dry_run",
                    sizing_mode=row.get("sizing_mode") or "fixed_usdt",
                    sizing_value=float(row.get("sizing_value") or 50),
                    enabled=bool(row.get("enabled", True)),
                    desired=row.get("desired") or "flat",
                    tracked_side=row.get("tracked_side") or "flat",
                    last_error=row.get("last_error"),
                    last_eval_at=row.get("last_eval_at"),
                    last_action=row.get("last_action"),
                    strategy_name=str(row.get("strategy_name") or ""),
                    created_at=str(row.get("created_at") or ""),
                    events=list(row.get("events") or [])[-30:],
                )
                _bots[bot.id] = bot
        log.info("loaded %s bots from %s", len(_bots), path)
    except Exception as exc:  # noqa: BLE001
        log.error("failed to load bot state: %s", exc)


def save_state() -> None:
    path = _state_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    with _lock:
        payload = {"bots": [b.public_dict() for b in _bots.values()]}
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def list_bots() -> list[BotConfig]:
    with _lock:
        return list(_bots.values())


def get_bot(bot_id: str) -> BotConfig | None:
    with _lock:
        return _bots.get(bot_id)


def create_bot(
    *,
    name: str,
    symbol: str,
    timeframe: str,
    engine: Engine,
    builtin_params: dict[str, Any],
    mode: BotMode,
    sizing_mode: SizingMode,
    sizing_value: float,
    strategy_name: str = "",
) -> BotConfig:
    if mode == "live" and not settings.allow_live:
        raise ValueError(
            "Live mode disabled on server (set ALLOW_LIVE=1 after keys are ready)."
        )
    with _lock:
        if len(_bots) >= settings.max_bots:
            raise ValueError(f"Max bots reached ({settings.max_bots})")
        bot_id = uuid.uuid4().hex[:12]
        from datetime import datetime, timezone

        resolved_mode: BotMode = "dry_run" if mode != "live" else "live"
        bot = BotConfig(
            id=bot_id,
            name=name.strip() or bot_id,
            symbol=symbol.upper().strip(),
            timeframe=timeframe,
            engine=engine,
            builtin_params=builtin_params,
            mode=resolved_mode,
            sizing_mode=sizing_mode,
            sizing_value=float(sizing_value),
            strategy_name=strategy_name,
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        _bots[bot.id] = bot
    save_state()
    return bot


def update_bot(bot_id: str, **patch: Any) -> BotConfig:
    with _lock:
        bot = _bots.get(bot_id)
        if not bot:
            raise KeyError(bot_id)
        if "enabled" in patch and patch["enabled"] is not None:
            bot.enabled = bool(patch["enabled"])
        if "mode" in patch and patch["mode"] is not None:
            mode = patch["mode"]
            if mode == "live" and not settings.allow_live:
                raise ValueError("Live mode disabled on server (ALLOW_LIVE).")
            bot.mode = mode
        if "sizing_mode" in patch and patch["sizing_mode"] is not None:
            bot.sizing_mode = patch["sizing_mode"]
        if "sizing_value" in patch and patch["sizing_value"] is not None:
            bot.sizing_value = float(patch["sizing_value"])
        if "name" in patch and patch["name"]:
            bot.name = str(patch["name"])
    save_state()
    return bot  # type: ignore[return-value]


def delete_bot(bot_id: str) -> None:
    with _lock:
        if bot_id not in _bots:
            raise KeyError(bot_id)
        del _bots[bot_id]
    save_state()


def append_event(bot_id: str, message: str, **extra: Any) -> None:
    from datetime import datetime, timezone

    with _lock:
        bot = _bots.get(bot_id)
        if not bot:
            return
        event = {
            "at": datetime.now(timezone.utc).isoformat(),
            "message": message,
            **extra,
        }
        bot.events.append(event)
        bot.events = bot.events[-30:]
        bot.last_action = message
    save_state()


def set_eval(
    bot_id: str,
    *,
    desired: Desired,
    tracked_side: Desired,
    error: str | None = None,
) -> None:
    from datetime import datetime, timezone

    with _lock:
        bot = _bots.get(bot_id)
        if not bot:
            return
        bot.desired = desired
        bot.tracked_side = tracked_side
        bot.last_error = error
        bot.last_eval_at = datetime.now(timezone.utc).isoformat()
    save_state()
