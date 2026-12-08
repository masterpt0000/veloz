"""Signed Binance USDT-M futures REST client with clock skew compensation."""

from __future__ import annotations

import hashlib
import hmac
import logging
import time
from typing import Any
from urllib.parse import urlencode

import httpx

from .config import settings

log = logging.getLogger("live.binance")


class BinanceFuturesError(RuntimeError):
    def __init__(self, message: str, code: int | None = None) -> None:
        super().__init__(message)
        self.code = code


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
        if sym in self._filters:
            return self._filters[sym]
        info = self.public_get("/fapi/v1/exchangeInfo", {"symbol": sym})
        symbols = info.get("symbols") or []
        if not symbols:
            raise BinanceFuturesError(f"symbol not found: {sym}")
        self._filters[sym] = symbols[0]
        return symbols[0]

    def round_price(self, symbol: str, price: float) -> str:
        info = self.exchange_info_symbol(symbol)
        tick = 0.01
        for f in info.get("filters") or []:
            if f.get("filterType") == "PRICE_FILTER":
                tick = float(f.get("tickSize") or tick)
                break
        if tick <= 0:
            return f"{price:.8f}".rstrip("0").rstrip(".")
        rounded = round(round(price / tick) * tick, 10)
        decimals = max(0, str(tick).rstrip("0")[::-1].find("."))
        return f"{rounded:.{decimals}f}"

    def round_qty(self, symbol: str, qty: float) -> str:
        info = self.exchange_info_symbol(symbol)
        step = 0.001
        min_qty = 0.0
        for f in info.get("filters") or []:
            if f.get("filterType") == "LOT_SIZE":
                step = float(f.get("stepSize") or step)
                min_qty = float(f.get("minQty") or 0)
                break
        if step <= 0:
            return f"{qty:.8f}".rstrip("0").rstrip(".")
        rounded = max(min_qty, round(round(qty / step) * step, 10))
        decimals = max(0, str(step).rstrip("0")[::-1].find("."))
        return f"{rounded:.{decimals}f}"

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


client = BinanceFuturesClient()
