-- Distinguish spot vs USD-M futures candles. Existing rows were ingested as spot.
ALTER TABLE candles_1m
  ADD COLUMN IF NOT EXISTS market text;

UPDATE candles_1m
   SET market = 'spot'
 WHERE market IS NULL OR btrim(market) = '';

ALTER TABLE candles_1m
  ALTER COLUMN market SET DEFAULT 'spot';

ALTER TABLE candles_1m
  ALTER COLUMN market SET NOT NULL;

CREATE INDEX IF NOT EXISTS candles_1m_symbol_market_ts_idx
  ON candles_1m (symbol, market, ts DESC);
