"""HTTP API for Veloz live trading (LAN). Keys stay server-side."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Annotated, Any, Literal

import uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import bots as bot_store
from .binance_client import BinanceFuturesError, client
from .config import settings
from .ledger import clamp_limit
from .runner import start_runner, stop_runner

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
log = logging.getLogger("live.api")


class HealthResponse(BaseModel):
    status: str
    dryRunDefault: bool
    allowLive: bool
    binanceConfigured: bool
    botCount: int


class BotCreateRequest(BaseModel):
    name: str = ""
    symbol: str
    timeframe: Literal["1m", "5m", "15m", "1h", "4h", "1D"]
    engine: Literal["builder", "rci_dca"]
    builtinParams: dict[str, Any] = Field(default_factory=dict)
    mode: Literal["dry_run", "live"] = "dry_run"
    sizingMode: Literal["pct_equity", "fixed_usdt"] = "fixed_usdt"
    sizingValue: float = 50
    sizingBasis: Literal["notional", "margin"] = "notional"
    leverage: int = Field(default=bot_store.DEFAULT_LEVERAGE, ge=1, le=125)
    marginType: Literal["ISOLATED", "CROSSED", "isolated", "crossed", "cross"] = (
        "ISOLATED"
    )
    strategyName: str = ""


class BotPatchRequest(BaseModel):
    name: str | None = None
    enabled: bool | None = None
    mode: Literal["dry_run", "live"] | None = None
    sizingMode: Literal["pct_equity", "fixed_usdt"] | None = None
    sizingValue: float | None = None
    sizingBasis: Literal["notional", "margin"] | None = None
    leverage: int | None = Field(default=None, ge=1, le=125)
    marginType: (
        Literal["ISOLATED", "CROSSED", "isolated", "crossed", "cross"] | None
    ) = None


class AccountResponse(BaseModel):
    configured: bool
    availableUsdt: float | None = None
    note: str | None = None


class FuturesMetaResponse(BaseModel):
    symbol: str
    maxLeverage: int
    minNotional: float
    brackets: list[dict[str, Any]] = Field(default_factory=list)
    note: str | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    bot_store.load_state()
    start_runner()
    log.info(
        "live-api ready allow_live=%s dry_default=%s",
        settings.allow_live,
        settings.default_dry_run,
    )
    yield
    await stop_runner()


app = FastAPI(title="Veloz Live API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Accept", "Content-Type", "X-API-Key"],
)


def require_api_key(
    x_api_key: Annotated[str | None, Header()] = None,
) -> None:
    if not x_api_key or x_api_key != settings.live_api_key:
        raise HTTPException(status_code=401, detail="invalid or missing X-API-Key")


@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    """Minimal health — no symbol lists or exception text."""
    return HealthResponse(
        status="ok",
        dryRunDefault=settings.default_dry_run,
        allowLive=settings.allow_live,
        binanceConfigured=client.configured,
        botCount=len(bot_store.list_bots()),
    )


@app.get("/account", response_model=AccountResponse)
def account(_: None = Depends(require_api_key)) -> AccountResponse:
    if not client.configured:
        return AccountResponse(
            configured=False,
            note="Set BINANCE_API_KEY / BINANCE_API_SECRET on the live-api host.",
        )
    try:
        bal = client.balance_usdt()
        return AccountResponse(configured=True, availableUsdt=bal)
    except Exception:  # noqa: BLE001
        # Do not echo exchange exception text to clients.
        raise HTTPException(status_code=502, detail="binance account unavailable") from None


@app.get("/bots")
def list_bots(_: None = Depends(require_api_key)) -> dict[str, Any]:
    return {"bots": [b.public_dict() for b in bot_store.list_bots()]}


@app.get("/summary")
def summary(_: None = Depends(require_api_key)) -> dict[str, Any]:
    """Aggregated PnL / win-rate across all bots (bounded list payload)."""
    return bot_store.aggregate_summary()


@app.get("/futures-meta/{symbol}", response_model=FuturesMetaResponse)
def futures_meta(
    symbol: str,
    _: None = Depends(require_api_key),
) -> FuturesMetaResponse:
    """Symbol leverage brackets + minNotional for UI validation (no orders)."""
    sym = symbol.upper().strip()
    max_lev = bot_store.MAX_LEVERAGE_CAP
    min_notional = 5.0
    brackets: list[dict[str, Any]] = []
    note: str | None = None
    try:
        brackets = client.leverage_brackets(sym)
        if brackets:
            max_lev = max(int(b.get("initialLeverage") or 1) for b in brackets)
        min_notional = client.min_notional(sym)
    except BinanceFuturesError as exc:
        note = f"binance meta unavailable: {exc}"
    except Exception:  # noqa: BLE001
        note = "binance meta unavailable"
    return FuturesMetaResponse(
        symbol=sym,
        maxLeverage=max_lev,
        minNotional=float(min_notional),
        brackets=brackets,
        note=note,
    )


@app.post("/bots", status_code=201)
def create_bot(
    body: BotCreateRequest,
    _: None = Depends(require_api_key),
) -> dict[str, Any]:
    max_lev = bot_store.MAX_LEVERAGE_CAP
    try:
        max_lev = client.max_leverage(body.symbol)
    except Exception:  # noqa: BLE001
        max_lev = bot_store.MAX_LEVERAGE_CAP
    try:
        bot = bot_store.create_bot(
            name=body.name or body.strategyName or body.symbol,
            symbol=body.symbol,
            timeframe=body.timeframe,
            engine=body.engine,
            builtin_params=body.builtinParams,
            mode=body.mode,
            sizing_mode=body.sizingMode,
            sizing_value=body.sizingValue,
            strategy_name=body.strategyName,
            leverage=body.leverage,
            margin_type=bot_store.normalize_margin_type(body.marginType),
            sizing_basis=body.sizingBasis,
            max_leverage=max_lev,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    bot_store.append_event(
        bot.id,
        f"created leverage={bot.leverage}x margin={bot.margin_type} "
        f"sizing={bot.sizing_basis}",
    )
    return bot.public_dict()


@app.get("/bots/{bot_id}")
def get_bot(bot_id: str, _: None = Depends(require_api_key)) -> dict[str, Any]:
    bot = bot_store.get_bot(bot_id)
    if not bot:
        raise HTTPException(status_code=404, detail="bot not found")
    return bot.public_dict()


@app.get("/bots/{bot_id}/detail")
def get_bot_detail(
    bot_id: str,
    _: None = Depends(require_api_key),
    trades_limit: Annotated[int | None, Query(alias="tradesLimit")] = None,
    orders_limit: Annotated[int | None, Query(alias="ordersLimit")] = None,
    events_limit: Annotated[int | None, Query(alias="eventsLimit")] = None,
    equity_limit: Annotated[int | None, Query(alias="equityLimit")] = None,
) -> dict[str, Any]:
    """Per-bot trades, orders, events, equity curve, position, and PnL stats."""
    bot = bot_store.get_bot(bot_id)
    if not bot:
        raise HTTPException(status_code=404, detail="bot not found")
    mark: float | None = None
    try:
        mark = client.mark_price(bot.symbol)
    except Exception:  # noqa: BLE001
        mark = None
    return bot_store.detail_dict(
        bot,
        trades_limit=clamp_limit(
            trades_limit,
            default=min(100, settings.max_trades_query),
            maximum=settings.max_trades_query,
        ),
        orders_limit=clamp_limit(
            orders_limit,
            default=min(100, settings.max_orders_query),
            maximum=settings.max_orders_query,
        ),
        events_limit=clamp_limit(
            events_limit,
            default=min(50, settings.max_events_query),
            maximum=settings.max_events_query,
        ),
        equity_limit=clamp_limit(
            equity_limit,
            default=min(300, settings.max_equity_query),
            maximum=settings.max_equity_query,
        ),
        mark_price=mark,
    )


@app.patch("/bots/{bot_id}")
def patch_bot(
    bot_id: str,
    body: BotPatchRequest,
    _: None = Depends(require_api_key),
) -> dict[str, Any]:
    max_lev = bot_store.MAX_LEVERAGE_CAP
    existing = bot_store.get_bot(bot_id)
    if existing is not None and body.leverage is not None:
        try:
            max_lev = client.max_leverage(existing.symbol)
        except Exception:  # noqa: BLE001
            max_lev = bot_store.MAX_LEVERAGE_CAP
    try:
        bot = bot_store.update_bot(
            bot_id,
            name=body.name,
            enabled=body.enabled,
            mode=body.mode,
            sizing_mode=body.sizingMode,
            sizing_value=body.sizingValue,
            sizing_basis=body.sizingBasis,
            leverage=body.leverage,
            margin_type=(
                bot_store.normalize_margin_type(body.marginType)
                if body.marginType is not None
                else None
            ),
            max_leverage=max_lev,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="bot not found") from None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return bot.public_dict()


@app.delete("/bots/{bot_id}")
def remove_bot(bot_id: str, _: None = Depends(require_api_key)) -> Response:
    try:
        bot_store.delete_bot(bot_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="bot not found") from None
    return Response(status_code=204)


def main() -> None:
    uvicorn.run(
        "app.main:app",
        host=settings.host,
        port=settings.port,
        reload=False,
    )


if __name__ == "__main__":
    main()
