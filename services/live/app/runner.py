"""Poll candles + signal bridge, reconcile positions for each enabled bot."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import httpx

from . import bots as bot_store
from .binance_client import client
from .config import settings
from .executor import reconcile_to_desired

log = logging.getLogger("live.runner")

_stop: asyncio.Event | None = None
_task: asyncio.Task[None] | None = None


async def fetch_bars(symbol: str, timeframe: str, limit: int) -> list[dict[str, Any]]:
    headers = {}
    if settings.candles_api_key:
        headers["X-API-Key"] = settings.candles_api_key
    url = f"{settings.candles_api_url.rstrip('/')}/candles"
    async with httpx.AsyncClient(timeout=30.0) as http:
        r = await http.get(
            url,
            params={"symbol": symbol, "timeframe": timeframe, "limit": limit},
            headers=headers,
        )
        r.raise_for_status()
        data = r.json()
    return list(data.get("bars") or [])


async def evaluate_desired(
    *,
    bars: list[dict[str, Any]],
    engine: str,
    builtin_params: dict[str, Any],
    timeframe: str,
) -> str:
    headers = {}
    if settings.live_signal_internal_key:
        headers["X-Internal-Key"] = settings.live_signal_internal_key
    url = f"{settings.signal_bridge_url.rstrip('/')}/evaluate"
    async with httpx.AsyncClient(timeout=120.0) as http:
        r = await http.post(
            url,
            json={
                "bars": bars,
                "engine": engine,
                "builtinParams": builtin_params,
                "chartTimeframe": timeframe,
            },
            headers=headers,
        )
        if r.status_code >= 400:
            raise RuntimeError(r.text)
        data = r.json()
    desired = str(data.get("desired") or "flat")
    if desired not in ("long", "short", "flat"):
        raise RuntimeError(f"invalid desired side: {desired}")
    return desired


def resolve_sizing_base(bot: bot_store.BotConfig) -> float:
    """Margin or notional input before leverage multiply (when basis=margin)."""
    if bot.sizing_mode == "fixed_usdt":
        return max(1.0, float(bot.sizing_value))
    # pct of available USDT equity (interpreted as margin or notional per basis)
    bal = 10_000.0
    if client.configured and bot.mode == "live":
        try:
            bal = client.balance_usdt()
        except Exception as exc:  # noqa: BLE001
            log.warning("balance fetch failed: %s", exc)
    pct = max(0.1, min(100.0, float(bot.sizing_value)))
    return max(1.0, bal * pct / 100.0)


def resolve_notional(bot: bot_store.BotConfig) -> float:
    base = resolve_sizing_base(bot)
    notional = bot_store.notional_from_sizing(
        sizing_value=base,
        sizing_basis=bot.sizing_basis,
        leverage=bot.leverage,
    )
    return max(5.0, notional)


async def tick_bot(bot: bot_store.BotConfig) -> None:
    if not bot.enabled:
        return
    try:
        bars = await fetch_bars(
            bot.symbol,
            bot.timeframe,
            settings.signal_bar_limit,
        )
        if len(bars) < 50:
            raise RuntimeError(
                f"need ≥50 bars from candles API (got {len(bars)}) for {bot.symbol} {bot.timeframe}"
            )
        desired = await evaluate_desired(
            bars=bars,
            engine=bot.engine,
            builtin_params=bot.builtin_params,
            timeframe=bot.timeframe,
        )
        dry_run = bot.mode != "live" or not settings.allow_live
        notional = resolve_notional(bot)
        # Apply futures leverage / margin type before any live entry (never in dry-run).
        if (
            not dry_run
            and desired != "flat"
            and desired != bot.tracked_side
            and client.configured
        ):
            try:
                await asyncio.to_thread(
                    client.apply_account_prefs,
                    bot.symbol,
                    leverage=bot.leverage,
                    margin_type=bot.margin_type,
                )
            except Exception as exc:  # noqa: BLE001
                raise RuntimeError(
                    f"failed to set leverage/marginType: {exc}"
                ) from exc
        # Run blocking executor in a thread.
        open_qty = None
        if bot.position and bot.position.get("qty") is not None:
            try:
                open_qty = float(bot.position["qty"])
            except (TypeError, ValueError):
                open_qty = None
        result = await asyncio.to_thread(
            reconcile_to_desired,
            bot.symbol,
            desired,  # type: ignore[arg-type]
            notional_usdt=notional,
            dry_run=dry_run,
            tracked_side=bot.tracked_side,  # type: ignore[arg-type]
            open_qty=open_qty,
        )
        tracked = result.tracked_side
        prev = bot.tracked_side
        for fill in result.fills:
            bot_store.apply_fill(
                bot.id,
                kind=fill.kind,
                side=fill.side,
                price=fill.price,
                qty=fill.qty,
                order_type=fill.order_type,
                reason=fill.reason,
                dry_run=fill.dry_run,
                status=fill.status,
                mark_price=result.mark_price or None,
                error=fill.error,
            )
        if result.mark_price > 0:
            bot_store.mark_position(bot.id, result.mark_price)
        order_error = result.error
        if order_error is None:
            for fill in result.fills:
                if fill.status == "failed" and fill.error:
                    order_error = fill.error
                    break
        bot_store.set_eval(
            bot.id,
            desired=desired,  # type: ignore[arg-type]
            tracked_side=tracked,  # type: ignore[arg-type]
            error=order_error,
        )
        if order_error:
            bot_store.append_event(
                bot.id,
                f"order error: {order_error}",
                desired=desired,
                tracked=tracked,
                error=order_error,
            )
        elif tracked != prev or desired != bot.desired or result.fills:
            bot_store.append_event(
                bot.id,
                f"desired={desired} tracked={tracked} dry_run={dry_run} notional≈{notional:.2f}",
                desired=desired,
                tracked=tracked,
                fills=len(result.fills),
            )
    except Exception as exc:  # noqa: BLE001
        log.exception("bot %s tick failed", bot.id)
        bot_store.set_eval(
            bot.id,
            desired=bot.desired,  # type: ignore[arg-type]
            tracked_side=bot.tracked_side,  # type: ignore[arg-type]
            error=str(exc),
        )
        bot_store.append_event(bot.id, f"error: {exc}")


async def loop(stop: asyncio.Event) -> None:
    log.info("live runner started (poll=%ss)", settings.poll_seconds)
    if client.configured:
        try:
            await asyncio.to_thread(client.sync_time)
        except Exception as exc:  # noqa: BLE001
            log.warning("initial time sync failed: %s", exc)
    while not stop.is_set():
        for bot in bot_store.list_bots():
            if stop.is_set():
                break
            await tick_bot(bot)
        try:
            await asyncio.wait_for(stop.wait(), timeout=settings.poll_seconds)
        except asyncio.TimeoutError:
            pass
    log.info("live runner stopped")


def start_runner() -> None:
    global _stop, _task
    if _task and not _task.done():
        return
    _stop = asyncio.Event()
    _task = asyncio.create_task(loop(_stop))


async def stop_runner() -> None:
    global _stop, _task
    if _stop is not None:
        _stop.set()
    if _task is not None:
        try:
            await asyncio.wait_for(_task, timeout=15)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            _task.cancel()
    _task = None
    _stop = None
