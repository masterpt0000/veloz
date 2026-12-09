"""In-memory + JSON-persisted multi-strategy bot registry + trade ledger."""

from __future__ import annotations

import json
import logging
import threading
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from .config import settings
from .ledger import (
    compute_stats,
    fee_usdt,
    new_id,
    trade_pnl,
    unrealized_pnl,
    utc_now,
)

log = logging.getLogger("live.bots")

BotMode = Literal["dry_run", "live"]
SizingMode = Literal["pct_equity", "fixed_usdt"]
SizingBasis = Literal["notional", "margin"]
MarginType = Literal["ISOLATED", "CROSSED"]
Desired = Literal["long", "short", "flat"]
Engine = Literal["builder", "rci_dca"]

DEFAULT_LEVERAGE = 5
MIN_LEVERAGE = 1
MAX_LEVERAGE_CAP = 125


def clamp_leverage(value: Any, *, maximum: int = MAX_LEVERAGE_CAP) -> int:
    try:
        lev = int(value)
    except (TypeError, ValueError):
        lev = DEFAULT_LEVERAGE
    return max(MIN_LEVERAGE, min(int(maximum), lev))


def normalize_margin_type(value: Any) -> MarginType:
    raw = str(value or "ISOLATED").strip().upper()
    if raw in ("CROSS", "CROSSED"):
        return "CROSSED"
    return "ISOLATED"


def normalize_sizing_basis(value: Any) -> SizingBasis:
    raw = str(value or "notional").strip().lower()
    if raw == "margin":
        return "margin"
    return "notional"


def notional_from_sizing(
    *,
    sizing_value: float,
    sizing_basis: SizingBasis,
    leverage: int,
) -> float:
    """Resolve order notional from margin-or-notional sizing + leverage."""
    base = max(0.0, float(sizing_value))
    lev = max(MIN_LEVERAGE, int(leverage))
    if sizing_basis == "margin":
        return base * lev
    return base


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
    orders: list[dict[str, Any]] = field(default_factory=list)
    trades: list[dict[str, Any]] = field(default_factory=list)
    equity: list[dict[str, Any]] = field(default_factory=list)
    position: dict[str, Any] | None = None
    starting_equity: float = 10_000.0
    # Futures account prefs (defaults keep older persisted bots compatible).
    leverage: int = DEFAULT_LEVERAGE
    margin_type: MarginType = "ISOLATED"
    sizing_basis: SizingBasis = "notional"

    def public_dict(self, *, include_ledger: bool = False) -> dict[str, Any]:
        data = asdict(self)
        data["events"] = data.get("events", [])[-settings.max_events_stored :]
        if not include_ledger:
            # List views stay light — stats only, no full history.
            stats = self.stats_dict()
            data.pop("orders", None)
            data.pop("trades", None)
            data.pop("equity", None)
            data["events"] = data["events"][-5:]
            data["stats"] = stats
            data["position"] = self.position
            return data
        data["orders"] = data.get("orders", [])[-settings.max_orders_stored :]
        data["trades"] = data.get("trades", [])[-settings.max_trades_stored :]
        data["equity"] = data.get("equity", [])[-settings.max_equity_points :]
        data["stats"] = self.stats_dict()
        return data

    def stats_dict(self, mark_price: float | None = None) -> dict[str, Any]:
        open_pnl = 0.0
        pos = self.position
        if pos and mark_price is not None:
            open_pnl = unrealized_pnl(
                side=pos.get("side") or "flat",  # type: ignore[arg-type]
                qty=float(pos.get("qty") or 0),
                entry_price=float(pos.get("entry_price") or 0),
                mark_price=mark_price,
            )
        elif pos:
            open_pnl = float(pos.get("unrealized_pnl") or 0)
        return compute_stats(
            self.trades,
            self.equity,
            open_pnl=open_pnl,
            starting_equity=float(self.starting_equity or settings.starting_equity),
        )


_lock = threading.RLock()
_bots: dict[str, BotConfig] = {}


def _state_file() -> Path:
    return Path(settings.state_path)


def _bot_from_row(row: dict[str, Any]) -> BotConfig:
    # Compatible migration: older JSON rows lack leverage / margin / basis.
    return BotConfig(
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
        events=list(row.get("events") or [])[-settings.max_events_stored :],
        orders=list(row.get("orders") or [])[-settings.max_orders_stored :],
        trades=list(row.get("trades") or [])[-settings.max_trades_stored :],
        equity=list(row.get("equity") or [])[-settings.max_equity_points :],
        position=row.get("position"),
        starting_equity=float(
            row.get("starting_equity") or settings.starting_equity
        ),
        leverage=clamp_leverage(row.get("leverage", DEFAULT_LEVERAGE)),
        margin_type=normalize_margin_type(row.get("margin_type")),
        sizing_basis=normalize_sizing_basis(row.get("sizing_basis")),
    )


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
                bot = _bot_from_row(row)
                _bots[bot.id] = bot
        log.info("loaded %s bots from %s", len(_bots), path)
    except Exception as exc:  # noqa: BLE001
        log.error("failed to load bot state: %s", exc)


def save_state() -> None:
    path = _state_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    with _lock:
        payload = {
            "bots": [b.public_dict(include_ledger=True) for b in _bots.values()]
        }
    # Strip derived stats from persistence payload.
    for row in payload["bots"]:
        row.pop("stats", None)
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
    leverage: int = DEFAULT_LEVERAGE,
    margin_type: MarginType = "ISOLATED",
    sizing_basis: SizingBasis = "notional",
    max_leverage: int | None = None,
) -> BotConfig:
    if mode == "live" and not settings.allow_live:
        raise ValueError(
            "Live mode disabled on server (set ALLOW_LIVE=1 after keys are ready)."
        )
    cap = max_leverage if max_leverage is not None else MAX_LEVERAGE_CAP
    lev = clamp_leverage(leverage, maximum=cap)
    if lev != int(leverage):
        raise ValueError(
            f"leverage must be between {MIN_LEVERAGE} and {cap} for this symbol"
        )
    with _lock:
        if len(_bots) >= settings.max_bots:
            raise ValueError(f"Max bots reached ({settings.max_bots})")
        bot_id = uuid.uuid4().hex[:12]
        resolved_mode: BotMode = "dry_run" if mode != "live" else "live"
        start_eq = float(settings.starting_equity)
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
            created_at=utc_now(),
            starting_equity=start_eq,
            equity=[{"at": utc_now(), "equity": start_eq, "reason": "start"}],
            leverage=lev,
            margin_type=normalize_margin_type(margin_type),
            sizing_basis=normalize_sizing_basis(sizing_basis),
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
        if "leverage" in patch and patch["leverage"] is not None:
            cap = int(patch.get("max_leverage") or MAX_LEVERAGE_CAP)
            lev = clamp_leverage(patch["leverage"], maximum=cap)
            if lev != int(patch["leverage"]):
                raise ValueError(
                    f"leverage must be between {MIN_LEVERAGE} and {cap}"
                )
            bot.leverage = lev
        if "margin_type" in patch and patch["margin_type"] is not None:
            bot.margin_type = normalize_margin_type(patch["margin_type"])
        if "sizing_basis" in patch and patch["sizing_basis"] is not None:
            bot.sizing_basis = normalize_sizing_basis(patch["sizing_basis"])
    save_state()
    return bot  # type: ignore[return-value]


def delete_bot(bot_id: str) -> None:
    with _lock:
        if bot_id not in _bots:
            raise KeyError(bot_id)
        del _bots[bot_id]
    save_state()


def append_event(bot_id: str, message: str, **extra: Any) -> None:
    with _lock:
        bot = _bots.get(bot_id)
        if not bot:
            return
        event = {
            "at": utc_now(),
            "message": message,
            **extra,
        }
        bot.events.append(event)
        bot.events = bot.events[-settings.max_events_stored :]
        bot.last_action = message
    save_state()


def set_eval(
    bot_id: str,
    *,
    desired: Desired,
    tracked_side: Desired,
    error: str | None = None,
) -> None:
    with _lock:
        bot = _bots.get(bot_id)
        if not bot:
            return
        bot.desired = desired
        bot.tracked_side = tracked_side
        bot.last_error = error
        bot.last_eval_at = utc_now()
    save_state()


def _append_order(bot: BotConfig, order: dict[str, Any]) -> None:
    bot.orders.append(order)
    bot.orders = bot.orders[-settings.max_orders_stored :]


def _append_equity(bot: BotConfig, equity: float, reason: str) -> None:
    bot.equity.append({"at": utc_now(), "equity": round(equity, 4), "reason": reason})
    bot.equity = bot.equity[-settings.max_equity_points :]


def _realized_sum(bot: BotConfig) -> float:
    return sum(float(t.get("pnl") or 0) for t in bot.trades)


def apply_fill(
    bot_id: str,
    *,
    kind: Literal["entry", "exit"],
    side: Literal["BUY", "SELL"],
    price: float,
    qty: float,
    order_type: str,
    reason: str,
    dry_run: bool,
    status: str = "filled",
    mark_price: float | None = None,
    error: str | None = None,
) -> None:
    """Record an order fill and update open position / closed trades / equity."""
    with _lock:
        bot = _bots.get(bot_id)
        if not bot:
            return
        notional = abs(price * qty)
        fee = fee_usdt(notional, settings.maker_fee_rate)
        order = {
            "id": new_id("o"),
            "at": utc_now(),
            "kind": kind,
            "side": side,
            "order_type": order_type,
            "price": price,
            "qty": qty,
            "fee": round(fee, 6),
            "status": status,
            "reason": reason,
            "dry_run": dry_run,
        }
        if error:
            order["error"] = error
        _append_order(bot, order)

        if status != "filled":
            return

        if kind == "exit" and bot.position:
            pos = bot.position
            pos_side: Desired = pos.get("side") or "flat"  # type: ignore[assignment]
            entry_price = float(pos.get("entry_price") or 0)
            entry_fee = float(pos.get("entry_fee") or 0)
            entry_at = str(pos.get("entry_at") or "")
            entry_reason = str(pos.get("reason") or "")
            pos_qty = float(pos.get("qty") or qty)
            close_qty = min(pos_qty, qty) if qty > 0 else pos_qty
            pnl, pnl_pct = trade_pnl(
                side=pos_side,
                qty=close_qty,
                entry_price=entry_price,
                exit_price=price,
                entry_fee=entry_fee,
                exit_fee=fee,
            )
            trade = {
                "id": new_id("t"),
                "side": pos_side,
                "entry_price": entry_price,
                "exit_price": price,
                "qty": close_qty,
                "entry_at": entry_at,
                "exit_at": utc_now(),
                "entry_fee": round(entry_fee, 6),
                "exit_fee": round(fee, 6),
                "pnl": round(pnl, 4),
                "pnl_pct": round(pnl_pct, 4),
                "entry_reason": entry_reason,
                "exit_reason": reason,
                "dry_run": dry_run,
                "mode": bot.mode,
            }
            bot.trades.append(trade)
            bot.trades = bot.trades[-settings.max_trades_stored :]
            bot.position = None
            eq = bot.starting_equity + _realized_sum(bot)
            _append_equity(bot, eq, "exit")
        elif kind == "entry":
            pos_side = "long" if side == "BUY" else "short"
            bot.position = {
                "side": pos_side,
                "qty": qty,
                "entry_price": price,
                "entry_at": utc_now(),
                "entry_fee": round(fee, 6),
                "notional_usdt": round(notional, 4),
                "reason": reason,
                "dry_run": dry_run,
                "unrealized_pnl": 0.0,
            }
            mark = mark_price if mark_price is not None else price
            open_pnl = unrealized_pnl(
                side=pos_side,  # type: ignore[arg-type]
                qty=qty,
                entry_price=price,
                mark_price=mark,
            )
            bot.position["unrealized_pnl"] = round(open_pnl, 4)
            eq = bot.starting_equity + _realized_sum(bot) + open_pnl
            _append_equity(bot, eq, "entry")
    save_state()


def mark_position(bot_id: str, mark_price: float) -> None:
    """Update open unrealized PnL and append a sparse equity point."""
    with _lock:
        bot = _bots.get(bot_id)
        if not bot or not bot.position:
            return
        pos = bot.position
        open_pnl = unrealized_pnl(
            side=pos.get("side") or "flat",  # type: ignore[arg-type]
            qty=float(pos.get("qty") or 0),
            entry_price=float(pos.get("entry_price") or 0),
            mark_price=mark_price,
        )
        pos["unrealized_pnl"] = round(open_pnl, 4)
        pos["mark_price"] = mark_price
        eq = bot.starting_equity + _realized_sum(bot) + open_pnl
        # Avoid flooding equity: only append if last point differs materially.
        if bot.equity:
            last = float(bot.equity[-1].get("equity") or 0)
            if abs(eq - last) < max(0.01, abs(last) * 0.0001):
                return
        _append_equity(bot, eq, "mark")
    save_state()


def detail_dict(
    bot: BotConfig,
    *,
    trades_limit: int,
    orders_limit: int,
    events_limit: int,
    equity_limit: int,
    mark_price: float | None = None,
) -> dict[str, Any]:
    data = bot.public_dict(include_ledger=True)
    data["trades"] = list(reversed(data.get("trades", [])[-trades_limit:]))
    data["orders"] = list(reversed(data.get("orders", [])[-orders_limit:]))
    data["events"] = list(reversed(data.get("events", [])[-events_limit:]))
    data["equity"] = data.get("equity", [])[-equity_limit:]
    data["stats"] = bot.stats_dict(mark_price=mark_price)
    if bot.position and mark_price is not None:
        pos = dict(bot.position)
        pos["unrealized_pnl"] = round(
            unrealized_pnl(
                side=pos.get("side") or "flat",  # type: ignore[arg-type]
                qty=float(pos.get("qty") or 0),
                entry_price=float(pos.get("entry_price") or 0),
                mark_price=mark_price,
            ),
            4,
        )
        pos["mark_price"] = mark_price
        data["position"] = pos
    return data


def aggregate_summary() -> dict[str, Any]:
    bots = list_bots()
    per_bot: list[dict[str, Any]] = []
    realized = 0.0
    open_pnl = 0.0
    trades = 0
    wins = 0
    enabled = 0
    for bot in bots:
        stats = bot.stats_dict()
        realized += float(stats["realizedPnl"])
        open_pnl += float(stats["openPnl"])
        trades += int(stats["tradeCount"])
        wins += int(stats["winCount"])
        if bot.enabled:
            enabled += 1
        per_bot.append(
            {
                "id": bot.id,
                "name": bot.name,
                "symbol": bot.symbol,
                "timeframe": bot.timeframe,
                "mode": bot.mode,
                "enabled": bot.enabled,
                "desired": bot.desired,
                "tracked_side": bot.tracked_side,
                "stats": stats,
                "position": bot.position,
                "last_error": bot.last_error,
                "last_eval_at": bot.last_eval_at,
            }
        )
    win_rate = (wins / trades * 100.0) if trades else 0.0
    return {
        "botCount": len(bots),
        "enabledCount": enabled,
        "tradeCount": trades,
        "winRatePct": round(win_rate, 2),
        "realizedPnl": round(realized, 4),
        "openPnl": round(open_pnl, 4),
        "totalPnl": round(realized + open_pnl, 4),
        "bots": per_bot,
    }
