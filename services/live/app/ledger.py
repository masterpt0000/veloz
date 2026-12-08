"""Trade / order ledger helpers and PnL stats (bounded)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Literal

Desired = Literal["long", "short", "flat"]


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id(prefix: str = "") -> str:
    return f"{prefix}{uuid.uuid4().hex[:10]}"


def fee_usdt(notional: float, fee_rate: float) -> float:
    return max(0.0, abs(notional) * fee_rate)


def trade_pnl(
    *,
    side: Desired,
    qty: float,
    entry_price: float,
    exit_price: float,
    entry_fee: float,
    exit_fee: float,
) -> tuple[float, float]:
    """Return (pnl_usdt, pnl_pct)."""
    if side == "long":
        gross = (exit_price - entry_price) * qty
    elif side == "short":
        gross = (entry_price - exit_price) * qty
    else:
        return 0.0, 0.0
    pnl = gross - entry_fee - exit_fee
    notional = entry_price * qty
    pnl_pct = (pnl / notional * 100.0) if notional > 0 else 0.0
    return pnl, pnl_pct


def unrealized_pnl(
    *,
    side: Desired,
    qty: float,
    entry_price: float,
    mark_price: float,
) -> float:
    if side == "long":
        return (mark_price - entry_price) * qty
    if side == "short":
        return (entry_price - mark_price) * qty
    return 0.0


def compute_stats(
    trades: list[dict[str, Any]],
    equity: list[dict[str, Any]],
    *,
    open_pnl: float = 0.0,
    starting_equity: float = 10_000.0,
) -> dict[str, Any]:
    realized = sum(float(t.get("pnl") or 0) for t in trades)
    wins = [t for t in trades if float(t.get("pnl") or 0) > 0]
    losses = [t for t in trades if float(t.get("pnl") or 0) <= 0]
    n = len(trades)
    win_rate = (len(wins) / n * 100.0) if n else 0.0
    avg_win = (
        sum(float(t["pnl"]) for t in wins) / len(wins) if wins else 0.0
    )
    avg_loss = (
        sum(float(t["pnl"]) for t in losses) / len(losses) if losses else 0.0
    )

    peak = starting_equity
    max_dd = 0.0
    for pt in equity:
        eq = float(pt.get("equity") or starting_equity)
        if eq > peak:
            peak = eq
        if peak > 0:
            dd = (peak - eq) / peak * 100.0
            if dd > max_dd:
                max_dd = dd

    last_eq = (
        float(equity[-1]["equity"])
        if equity
        else starting_equity + realized + open_pnl
    )
    return {
        "tradeCount": n,
        "winCount": len(wins),
        "lossCount": len(losses),
        "winRatePct": round(win_rate, 2),
        "realizedPnl": round(realized, 4),
        "openPnl": round(open_pnl, 4),
        "totalPnl": round(realized + open_pnl, 4),
        "avgWin": round(avg_win, 4),
        "avgLoss": round(avg_loss, 4),
        "maxDrawdownPct": round(max_dd, 2),
        "equity": round(last_eq, 4),
        "startingEquity": starting_equity,
    }


def clamp_limit(value: int | None, *, default: int, maximum: int) -> int:
    if value is None:
        return default
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    return max(1, min(maximum, n))
