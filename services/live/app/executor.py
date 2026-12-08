"""LIMIT maker entry/exit (TraderBot Actions_trading patterns)."""

from __future__ import annotations

import logging
import time
from typing import Literal

from .binance_client import BinanceFuturesClient, BinanceFuturesError, client
from .config import settings

log = logging.getLogger("live.executor")

Side = Literal["BUY", "SELL"]
Desired = Literal["long", "short", "flat"]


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
) -> tuple[bool, float]:
    """BUY at bid / SELL at ask (maker). Returns (ok, entry_price)."""
    attempts = settings.entry_limit_attempts
    timeout = settings.entry_limit_timeout_s
    market_fallback = settings.entry_market_fallback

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
            return True, float(price)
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
            log.warning("LIMIT entry error try %s: %s", attempt, exc)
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
            return True, avg
        try:
            bc.cancel_order(symbol, order_id)
        except Exception:  # noqa: BLE001
            pass
        if attempt < attempts:
            time.sleep(1)

    if market_fallback and not dry_run:
        log.warning("LIMIT entry timeout — MARKET fallback")
        return _market_entry(symbol, side, quantity, bc=bc)
    return False, 0.0


def place_limit_close(
    symbol: str,
    side: Side,
    quantity: str,
    *,
    dry_run: bool,
    bc: BinanceFuturesClient = client,
) -> bool:
    """Close with LIMIT reduceOnly (BUY closes short, SELL closes long)."""
    attempts = settings.close_limit_attempts
    timeout = settings.close_limit_timeout_s
    market_fallback = settings.close_market_fallback
    qty = quantity

    for attempt in range(1, attempts + 1):
        pos = None if dry_run else bc.position(symbol)
        if not dry_run and pos is None:
            return True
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
            return True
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
            if exc.code == -2022:
                try:
                    bc.cancel_all(symbol)
                except Exception:  # noqa: BLE001
                    pass
            log.warning("LIMIT close error try %s: %s", attempt, exc)
            time.sleep(2)
            continue
        order_id = int(order.get("orderId"))
        if _wait_fill(bc, symbol, order_id, timeout):
            log.info("LIMIT close filled @%s (try %s)", price, attempt)
            return True
        try:
            bc.cancel_order(symbol, order_id)
        except Exception:  # noqa: BLE001
            pass
        if attempt < attempts:
            time.sleep(1)

    if market_fallback and not dry_run:
        log.warning("LIMIT close timeout — MARKET reduceOnly fallback")
        return _market_close(symbol, side, qty, bc=bc)
    return False


def _market_entry(
    symbol: str,
    side: Side,
    quantity: str,
    *,
    bc: BinanceFuturesClient,
) -> tuple[bool, float]:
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
            return True, float(filled.get("avgPrice") or 0)
    except BinanceFuturesError as exc:
        log.error("MARKET entry failed: %s", exc)
    return False, 0.0


def _market_close(
    symbol: str,
    side: Side,
    quantity: str,
    *,
    bc: BinanceFuturesClient,
) -> bool:
    try:
        order = bc.create_order(
            symbol=symbol.upper(),
            side=side,
            type="MARKET",
            quantity=quantity,
            reduceOnly=True,
        )
        order_id = int(order.get("orderId"))
        return _wait_fill(bc, symbol, order_id, 15)
    except BinanceFuturesError as exc:
        log.error("MARKET close failed: %s", exc)
        return False


def qty_for_notional(symbol: str, notional_usdt: float, price: float) -> str:
    if price <= 0 or notional_usdt <= 0:
        raise ValueError("invalid notional/price")
    return client.round_qty(symbol, notional_usdt / price)


def reconcile_to_desired(
    symbol: str,
    desired: Desired,
    *,
    notional_usdt: float,
    dry_run: bool,
    tracked_side: Desired,
) -> Desired:
    """
    Move exchange (or dry-run tracked) position toward desired side.
    Returns the resulting tracked side.
    """
    current: Desired = tracked_side
    if not dry_run:
        pos = client.position(symbol)
        current = pos["side"] if pos else "flat"

    if desired == current:
        return current

    # Flatten first when flipping.
    if current != "flat" and desired != current:
        close_side: Side = "SELL" if current == "long" else "BUY"
        qty = "0"
        if dry_run:
            qty = qty_for_notional(symbol, notional_usdt, client.mark_price(symbol))
        else:
            pos = client.position(symbol)
            if pos:
                qty = client.round_qty(symbol, float(pos["qty"]))
        ok = place_limit_close(symbol, close_side, qty, dry_run=dry_run)
        if not ok:
            return current
        current = "flat"

    if desired == "flat":
        return "flat"

    side: Side = "BUY" if desired == "long" else "SELL"
    price = client.mark_price(symbol)
    qty = qty_for_notional(symbol, notional_usdt, price)
    ok, _ = place_limit_entry(symbol, side, qty, dry_run=dry_run)
    return desired if ok else current
