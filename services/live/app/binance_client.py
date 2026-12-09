"""Signed Binance USDT-M futures REST client with clock skew compensation."""

from __future__ import annotations

import hashlib
import hmac
import logging
import time
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any
from urllib.parse import urlencode

import httpx

from .config import settings

log = logging.getLogger("live.binance")


class BinanceFuturesError(RuntimeError):
    def __init__(self, message: str, code: int | None = None) -> None:
        super().__init__(message)
        self.code = code


def _to_decimal(value: Any, default: str = "0") -> Decimal:
    try:
        return Decimal(str(value if value is not None else default))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal(default)


def _decimals_from_step(step: Decimal) -> int:
    exp = step.normalize().as_tuple().exponent
    if isinstance(exp, int):
        return max(0, -exp)
    return 0


def _format_decimal(value: Decimal, decimals: int) -> str:
    if decimals <= 0:
        return str(int(value))
    quant = Decimal(1).scaleb(-decimals)
    quantized = value.quantize(quant)
    return f"{quantized:.{decimals}f}"


class BinanceFuturesClient:
    def __init__(self) -> None:
        self._offset_ms = 0
        self._filters: dict[str, dict[str, Any]] = {}

    @property
    def configured(self) -> bool:
        return bool(settings.binance_api_key and settings.binance_api_secret)

    def _timestamp(self) -> int:
        return int(time.time() * 1000) + self._offset_ms

    def sync_time(self) -> None:
        if not self.configured:
            return
        with httpx.Client(timeout=10.0) as client:
            r = client.get(f"{settings.futures_base}/fapi/v1/time")
            r.raise_for_status()
            server = int(r.json()["serverTime"])
        local = int(time.time() * 1000)
        self._offset_ms = server - local
        log.info("binance time offset_ms=%s", self._offset_ms)

    def _sign(self, params: dict[str, Any]) -> str:
        query = urlencode(params, doseq=True)
        return hmac.new(
            settings.binance_api_secret.encode(),
            query.encode(),
            hashlib.sha256,
        ).hexdigest()

    def _headers(self) -> dict[str, str]:
        return {"X-MBX-APIKEY": settings.binance_api_key}

    def public_get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        with httpx.Client(timeout=15.0) as client:
            r = client.get(
                f"{settings.futures_base}{path}",
                params=params or {},
            )
            if r.status_code >= 400:
                self._raise(r)
            return r.json()

    def signed(
        self,
        method: str,
        path: str,
        params: dict[str, Any] | None = None,
    ) -> Any:
        if not self.configured:
            raise BinanceFuturesError("Binance API keys not configured on live-api")
        body = dict(params or {})
        body["timestamp"] = self._timestamp()
        body["recvWindow"] = settings.recv_window_ms
        body["signature"] = self._sign(body)
        with httpx.Client(timeout=20.0) as client:
            r = client.request(
                method,
                f"{settings.futures_base}{path}",
                params=body if method.upper() == "GET" else None,
                data=body if method.upper() != "GET" else None,
                headers=self._headers(),
            )
            if r.status_code >= 400:
                self._raise(r)
            if r.status_code == 204 or not r.content:
                return {}
            return r.json()

    def _raise(self, r: httpx.Response) -> None:
        code = None
        msg = r.text
        try:
            data = r.json()
            code = data.get("code")
            msg = str(data.get("msg") or data)
        except Exception:
            pass
        raise BinanceFuturesError(msg, code=code if isinstance(code, int) else None)

    def exchange_info_symbol(self, symbol: str) -> dict[str, Any]:
        sym = symbol.upper()
        cached = self._filters.get(sym)
        if cached is not None and str(cached.get("symbol") or "").upper() == sym:
            return cached
        info = self.public_get("/fapi/v1/exchangeInfo", {"symbol": sym})
        symbols = info.get("symbols") or []
        match = next(
            (s for s in symbols if str(s.get("symbol") or "").upper() == sym),
            None,
        )
        if match is None:
            raise BinanceFuturesError(f"symbol not found in exchangeInfo: {sym}")
        self._filters[sym] = match
        return match

    def _lot_filters(self, info: dict[str, Any]) -> tuple[Decimal, Decimal, Decimal]:
        step = Decimal("0.001")
        min_qty = Decimal("0")
        min_notional = Decimal("0")
        for f in info.get("filters") or []:
            ftype = f.get("filterType")
            if ftype == "LOT_SIZE":
                step = _to_decimal(f.get("stepSize"), "0.001")
                min_qty = _to_decimal(f.get("minQty"), "0")
            elif ftype in ("MIN_NOTIONAL", "NOTIONAL"):
                raw = f.get("notional", f.get("minNotional"))
                min_notional = _to_decimal(raw, "0")
        if step <= 0:
            step = Decimal("0.001")
        return step, min_qty, min_notional

    def _price_tick(self, info: dict[str, Any]) -> Decimal:
        tick = Decimal("0.01")
        for f in info.get("filters") or []:
            if f.get("filterType") == "PRICE_FILTER":
                tick = _to_decimal(f.get("tickSize"), "0.01")
                break
        if tick <= 0:
            tick = Decimal("0.01")
        return tick

    def round_price(self, symbol: str, price: float) -> str:
        info = self.exchange_info_symbol(symbol)
        tick = self._price_tick(info)
        px = _to_decimal(price)
        if tick <= 0:
            return f"{px:.8f}".rstrip("0").rstrip(".")
        ticks = (px / tick).to_integral_value(rounding=ROUND_HALF_UP)
        rounded = ticks * tick
        return _format_decimal(rounded, _decimals_from_step(tick))

    def round_qty(
        self,
        symbol: str,
        qty: float,
        *,
        price: float | None = None,
    ) -> str:
        """Floor qty to stepSize; enforce minQty and optional minNotional."""
        info = self.exchange_info_symbol(symbol)
        step, min_qty, min_notional = self._lot_filters(info)
        raw = _to_decimal(qty)
        if step <= 0:
            return f"{raw:.8f}".rstrip("0").rstrip(".")
        steps = (raw / step).to_integral_value(rounding=ROUND_DOWN)
        rounded = steps * step
        if rounded < min_qty:
            # Bump to minQty floored/aligned to step (ceil toward minQty).
            if min_qty > 0:
                min_steps = (min_qty / step).to_integral_value(rounding=ROUND_HALF_UP)
                if min_steps * step < min_qty:
                    min_steps += 1
                rounded = min_steps * step
            else:
                rounded = Decimal("0")
        if price is not None and min_notional > 0 and rounded > 0:
            px = _to_decimal(price)
            if px > 0:
                while rounded * px < min_notional:
                    rounded += step
        return _format_decimal(rounded, _decimals_from_step(step))

    def book_ticker(self, symbol: str) -> tuple[float, float]:
        data = self.public_get("/fapi/v1/ticker/bookTicker", {"symbol": symbol.upper()})
        return float(data["bidPrice"]), float(data["askPrice"])

    def mark_price(self, symbol: str) -> float:
        data = self.public_get("/fapi/v1/ticker/price", {"symbol": symbol.upper()})
        return float(data["price"])

    def balance_usdt(self) -> float:
        rows = self.signed("GET", "/fapi/v2/balance")
        for row in rows:
            if row.get("asset") == "USDT":
                return float(row.get("availableBalance") or row.get("balance") or 0)
        return 0.0

    def position(self, symbol: str) -> dict[str, Any] | None:
        rows = self.signed("GET", "/fapi/v2/positionRisk", {"symbol": symbol.upper()})
        for row in rows:
            amt = float(row.get("positionAmt") or 0)
            if abs(amt) > 0:
                return {
                    "symbol": row.get("symbol"),
                    "qty": abs(amt),
                    "side": "long" if amt > 0 else "short",
                    "entryPrice": float(row.get("entryPrice") or 0),
                    "unrealizedPnl": float(row.get("unRealizedProfit") or 0),
                    "leverage": float(row.get("leverage") or 0),
                }
        return None

    def create_order(self, **params: Any) -> dict[str, Any]:
        return self.signed("POST", "/fapi/v1/order", params)

    def cancel_order(self, symbol: str, order_id: int) -> dict[str, Any]:
        return self.signed(
            "DELETE",
            "/fapi/v1/order",
            {"symbol": symbol.upper(), "orderId": order_id},
        )

    def get_order(self, symbol: str, order_id: int) -> dict[str, Any]:
        return self.signed(
            "GET",
            "/fapi/v1/order",
            {"symbol": symbol.upper(), "orderId": order_id},
        )

    def cancel_all(self, symbol: str) -> Any:
        return self.signed(
            "DELETE",
            "/fapi/v1/allOpenOrders",
            {"symbol": symbol.upper()},
        )

    def min_notional(self, symbol: str) -> float:
        info = self.exchange_info_symbol(symbol)
        _step, _min_qty, min_notional = self._lot_filters(info)
        return float(min_notional)

    def leverage_brackets(self, symbol: str) -> list[dict[str, Any]]:
        """Return leverageBracket rows for a symbol (signed when keys exist)."""
        sym = symbol.upper()
        if self.configured:
            data = self.signed("GET", "/fapi/v1/leverageBracket", {"symbol": sym})
        else:
            # Public fallback — may 401 on some regions; callers should handle.
            data = self.public_get("/fapi/v1/leverageBracket", {"symbol": sym})
        if isinstance(data, list):
            for row in data:
                if str(row.get("symbol") or "").upper() == sym:
                    return list(row.get("brackets") or [])
            if len(data) == 1:
                return list(data[0].get("brackets") or [])
            return []
        if isinstance(data, dict):
            return list(data.get("brackets") or [])
        return []

    def max_leverage(self, symbol: str) -> int:
        brackets = self.leverage_brackets(symbol)
        if not brackets:
            return 125
        return max(int(b.get("initialLeverage") or 1) for b in brackets)

    def set_leverage(self, symbol: str, leverage: int) -> dict[str, Any]:
        return self.signed(
            "POST",
            "/fapi/v1/leverage",
            {"symbol": symbol.upper(), "leverage": int(leverage)},
        )

    def set_margin_type(self, symbol: str, margin_type: str) -> dict[str, Any]:
        """
        Set ISOLATED / CROSSED. Tolerates Binance -4046
        ("No need to change margin type.").
        """
        mt = str(margin_type).upper()
        if mt == "CROSS":
            mt = "CROSSED"
        try:
            return self.signed(
                "POST",
                "/fapi/v1/marginType",
                {"symbol": symbol.upper(), "marginType": mt},
            )
        except BinanceFuturesError as exc:
            msg = str(exc).lower()
            if exc.code == -4046 or "no need to change" in msg:
                log.info(
                    "marginType already %s for %s (tolerated)",
                    mt,
                    symbol.upper(),
                )
                return {"msg": "No need to change margin type.", "code": -4046}
            raise

    def apply_account_prefs(
        self,
        symbol: str,
        *,
        leverage: int,
        margin_type: str,
    ) -> None:
        """Apply leverage + margin type before opening a live position."""
        self.set_leverage(symbol, leverage)
        self.set_margin_type(symbol, margin_type)


client = BinanceFuturesClient()
