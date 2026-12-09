"""LIMIT maker entry/exit (TraderBot Actions_trading patterns)."""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Literal

from .binance_client import BinanceFuturesClient, BinanceFuturesError, client
from .config import settings

log = logging.getLogger("live.executor")

Side = Literal["BUY", "SELL"]
Desired = Literal["long", "short", "flat"]


def format_binance_error(exc: BinanceFuturesError) -> str:
    if exc.code is not None:
        return f"binance {exc.code}: {exc}"
    return str(exc)


@dataclass
class FillEvent:
    kind: Literal["entry", "exit"]
    side: Side
    price: float
    qty: float
    order_type: str
    reason: str
    dry_run: bool
    status: Literal["filled", "failed"] = "filled"
    error: str | None = None


@dataclass
class ReconcileResult:
    tracked_side: Desired
    fills: list[FillEvent] = field(default_factory=list)
    mark_price: float = 0.0
    error: str | None = None


def _wait_fill(
    bc: BinanceFuturesClient,
    symbol: str,
    order_id: int,
    timeout_s: float,
) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            order = bc.get_order(symbol, order_id)
            status = str(order.get("status") or "").upper()
            if status == "FILLED":
                return True
            if status in ("CANCELED", "REJECTED", "EXPIRED"):
                return False
        except Exception as exc:  # noqa: BLE001
            log.warning("get_order failed: %s", exc)
        time.sleep(0.5)
    return False


def place_limit_entry(
    symbol: str,
    side: Side,
    quantity: str,
    *,
    dry_run: bool,
    bc: BinanceFuturesClient = client,
) -> tuple[bool, float, str, str | None]:
    """BUY at bid / SELL at ask (maker). Returns (ok, entry_price, order_type, error)."""
    attempts = settings.entry_limit_attempts
    timeout = settings.entry_limit_timeout_s
    market_fallback = settings.entry_market_fallback
    last_error: str | None = None

    for attempt in range(1, attempts + 1):
        bid, ask = bc.book_ticker(symbol)
        price = bc.round_price(symbol, bid if side == "BUY" else ask)
        if dry_run:
            log.info(
                "[dry-run] LIMIT entry %s %s qty=%s @%s (try %s)",
                side,
                symbol,
                quantity,
                price,
                attempt,
            )
            return True, float(price), "LIMIT", None
        try:
            order = bc.create_order(
                symbol=symbol.upper(),
                side=side,
                type="LIMIT",
                quantity=quantity,
                price=price,
                timeInForce="GTC",
            )
        except BinanceFuturesError as exc:
            last_error = format_binance_error(exc)
            log.warning("LIMIT entry error try %s: %s", attempt, last_error)
            time.sleep(2)
            continue
        order_id = int(order.get("orderId"))
        if _wait_fill(bc, symbol, order_id, timeout):
            try:
                filled = bc.get_order(symbol, order_id)
                avg = float(filled.get("avgPrice") or price)
            except Exception:  # noqa: BLE001
                avg = float(price)
            log.info("LIMIT entry filled ~%s (try %s)", avg, attempt)
            return True, avg, "LIMIT", None
        last_error = last_error or "LIMIT entry not filled before timeout"
        try:
            bc.cancel_order(symbol, order_id)
        except Exception:  # noqa: BLE001
            pass
        if attempt < attempts:
            time.sleep(1)

    if market_fallback and not dry_run:
        log.warning("LIMIT entry timeout — MARKET fallback")
        ok, avg, market_err = _market_entry(symbol, side, quantity, bc=bc)
        return ok, avg, "MARKET", None if ok else (market_err or last_error)
    return False, 0.0, "LIMIT", last_error or "LIMIT entry failed"


def place_limit_close(
    symbol: str,
    side: Side,
    quantity: str,
    *,
    dry_run: bool,
    bc: BinanceFuturesClient = client,
) -> tuple[bool, float, str, str, str | None]:
    """Close with LIMIT reduceOnly. Returns (ok, price, qty_used, order_type, error)."""
    attempts = settings.close_limit_attempts
    timeout = settings.close_limit_timeout_s
    market_fallback = settings.close_market_fallback
    qty = quantity
    last_error: str | None = None

    for attempt in range(1, attempts + 1):
        pos = None if dry_run else bc.position(symbol)
        if not dry_run and pos is None:
            return True, 0.0, qty, "LIMIT", None
        if pos is not None:
            qty = bc.round_qty(symbol, float(pos["qty"]))
        bid, ask = bc.book_ticker(symbol)
        price = bc.round_price(symbol, bid if side == "BUY" else ask)
        if dry_run:
            log.info(
                "[dry-run] LIMIT close %s %s qty=%s @%s (try %s)",
                side,
                symbol,
                qty,
                price,
                attempt,
            )
            return True, float(price), qty, "LIMIT", None
        try:
            order = bc.create_order(
                symbol=symbol.upper(),
                side=side,
                type="LIMIT",
                quantity=qty,
                price=price,
                timeInForce="GTC",
                reduceOnly=True,
            )
        except BinanceFuturesError as exc:
            last_error = format_binance_error(exc)
            if exc.code == -2022:
                try:
                    bc.cancel_all(symbol)
                except Exception:  # noqa: BLE001
                    pass
            log.warning("LIMIT close error try %s: %s", attempt, last_error)
            time.sleep(2)
            continue
        order_id = int(order.get("orderId"))
        if _wait_fill(bc, symbol, order_id, timeout):
            log.info("LIMIT close filled @%s (try %s)", price, attempt)
            return True, float(price), qty, "LIMIT", None
        last_error = last_error or "LIMIT close not filled before timeout"
        try:
            bc.cancel_order(symbol, order_id)
        except Exception:  # noqa: BLE001
            pass
        if attempt < attempts:
            time.sleep(1)

    if market_fallback and not dry_run:
        log.warning("LIMIT close timeout — MARKET reduceOnly fallback")
        ok, market_err = _market_close(symbol, side, qty, bc=bc)
        mark = 0.0
        try:
            mark = bc.mark_price(symbol)
        except Exception:  # noqa: BLE001
            pass
        return ok, mark, qty, "MARKET", None if ok else (market_err or last_error)
    return False, 0.0, qty, "LIMIT", last_error or "LIMIT close failed"


def _market_entry(
    symbol: str,
    side: Side,
    quantity: str,
    *,
    bc: BinanceFuturesClient,
) -> tuple[bool, float, str | None]:
    try:
        order = bc.create_order(
            symbol=symbol.upper(),
            side=side,
            type="MARKET",
            quantity=quantity,
        )
        order_id = int(order.get("orderId"))
        if _wait_fill(bc, symbol, order_id, 15):
            filled = bc.get_order(symbol, order_id)
            return True, float(filled.get("avgPrice") or 0), None
        return False, 0.0, "MARKET entry not filled before timeout"
    except BinanceFuturesError as exc:
        err = format_binance_error(exc)
        log.error("MARKET entry failed: %s", err)
        return False, 0.0, err


def _market_close(
    symbol: str,
    side: Side,
    quantity: str,
    *,
    bc: BinanceFuturesClient,
) -> tuple[bool, str | None]:
    try:
        order = bc.create_order(
            symbol=symbol.upper(),
            side=side,
            type="MARKET",
            quantity=quantity,
            reduceOnly=True,
        )
        order_id = int(order.get("orderId"))
        if _wait_fill(bc, symbol, order_id, 15):
            return True, None
        return False, "MARKET close not filled before timeout"
    except BinanceFuturesError as exc:
        err = format_binance_error(exc)
        log.error("MARKET close failed: %s", err)
        return False, err


def qty_for_notional(symbol: str, notional_usdt: float, price: float) -> str:
    if price <= 0 or notional_usdt <= 0:
        raise ValueError("invalid notional/price")
    return client.round_qty(symbol, notional_usdt / price, price=price)


def reconcile_to_desired(
    symbol: str,
    desired: Desired,
    *,
    notional_usdt: float,
    dry_run: bool,
    tracked_side: Desired,
    open_qty: float | None = None,
) -> ReconcileResult:
    """
    Move exchange (or dry-run tracked) position toward desired side.
    Returns tracked side plus fill events for the ledger.
    """
    fills: list[FillEvent] = []
    current: Desired = tracked_side
    mark = 0.0
    try:
        mark = client.mark_price(symbol)
    except Exception:  # noqa: BLE001
        pass

    if not dry_run:
        pos = client.position(symbol)
        current = pos["side"] if pos else "flat"

    if desired == current:
        return ReconcileResult(tracked_side=current, fills=fills, mark_price=mark)

    # Flatten first when flipping.
    if current != "flat" and desired != current:
        close_side: Side = "SELL" if current == "long" else "BUY"
        qty = "0"
        if dry_run:
            ref = mark or client.mark_price(symbol)
            if open_qty and open_qty > 0:
                qty = client.round_qty(symbol, open_qty)
            else:
                qty = qty_for_notional(symbol, notional_usdt, ref)
        else:
            pos = client.position(symbol)
            if pos:
                qty = client.round_qty(symbol, float(pos["qty"]))
        ok, price, qty_used, order_type, close_err = place_limit_close(
            symbol, close_side, qty, dry_run=dry_run
        )
        fills.append(
            FillEvent(
                kind="exit",
                side=close_side,
                price=price,
                qty=float(qty_used),
                order_type=order_type,
                reason=f"close_{current}_to_{desired}",
                dry_run=dry_run,
                status="filled" if ok else "failed",
                error=None if ok else close_err,
            )
        )
        if not ok:
            return ReconcileResult(
                tracked_side=current,
                fills=fills,
                mark_price=mark,
                error=close_err,
            )
        current = "flat"

    if desired == "flat":
        return ReconcileResult(tracked_side="flat", fills=fills, mark_price=mark)

    side: Side = "BUY" if desired == "long" else "SELL"
    price_ref = mark or client.mark_price(symbol)
    qty = qty_for_notional(symbol, notional_usdt, price_ref)
    ok, entry_price, order_type, entry_err = place_limit_entry(
        symbol, side, qty, dry_run=dry_run
    )
    fills.append(
        FillEvent(
            kind="entry",
            side=side,
            price=entry_price,
            qty=float(qty),
            order_type=order_type,
            reason=f"open_{desired}",
            dry_run=dry_run,
            status="filled" if ok else "failed",
            error=None if ok else entry_err,
        )
    )
    tracked = desired if ok else current
    return ReconcileResult(
        tracked_side=tracked,
        fills=fills,
        mark_price=mark or entry_price,
        error=None if ok else entry_err,
    )
