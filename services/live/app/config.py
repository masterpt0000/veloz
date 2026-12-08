from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


_DEFAULT_CORS = ",".join(
    [
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:4173",
        "http://localhost:4173",
        "https://veloz.apps.grok.bot",
    ]
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    live_api_key: str = Field(min_length=16)
    cors_origins: str = _DEFAULT_CORS
    host: str = "0.0.0.0"
    port: int = 8081

    # Binance futures signed REST (never ship to the browser).
    binance_api_key: str = ""
    binance_api_secret: str = ""
    binance_futures_rest: str = "https://fapi.binance.com"
    binance_testnet: bool = False

    # Safety: real orders only when allow_live=true AND bot.mode=live.
    allow_live: bool = False
    default_dry_run: bool = True

    candles_api_url: str = "http://candles-api:8080"
    candles_api_key: str = ""
    signal_bridge_url: str = "http://live-signal:8082"
    live_signal_internal_key: str = ""

    max_bots: int = 20
    poll_seconds: float = 15.0
    signal_bar_limit: int = 800
    entry_limit_attempts: int = 6
    entry_limit_timeout_s: float = 10.0
    close_limit_attempts: int = 6
    close_limit_timeout_s: float = 10.0
    entry_market_fallback: bool = False
    close_market_fallback: bool = True
    recv_window_ms: int = 60_000

    # Assumed maker fee for dry-run / when exchange fee is unknown.
    maker_fee_rate: float = 0.0002
    starting_equity: float = 10_000.0
    max_trades_stored: int = 500
    max_orders_stored: int = 500
    max_equity_points: int = 2000
    max_events_stored: int = 100
    # HTTP query caps (detail / list slices).
    max_trades_query: int = 200
    max_orders_query: int = 200
    max_equity_query: int = 500
    max_events_query: int = 100

    state_path: str = "/data/live_bots.json"

    @field_validator("live_api_key")
    @classmethod
    def _require_api_key(cls, value: str) -> str:
        key = value.strip()
        if len(key) < 16:
            raise ValueError(
                "LIVE_API_KEY is required (min 16 chars); "
                "generate with: openssl rand -hex 32"
            )
        return key

    @field_validator("cors_origins")
    @classmethod
    def _no_wildcard_cors(cls, value: str) -> str:
        raw = value.strip()
        if not raw or raw == "*":
            raise ValueError(
                "CORS_ORIGINS must be an explicit comma-separated allowlist"
            )
        parts = [o.strip() for o in raw.split(",") if o.strip()]
        if any(p == "*" for p in parts):
            raise ValueError("CORS_ORIGINS must not include '*'")
        return ",".join(parts)

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def futures_base(self) -> str:
        if self.binance_testnet:
            return "https://testnet.binancefuture.com"
        return self.binance_futures_rest.rstrip("/")


settings = Settings()
