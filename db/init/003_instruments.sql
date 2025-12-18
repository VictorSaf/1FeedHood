-- Optional aliases table if needed later
CREATE TABLE IF NOT EXISTS instrument_aliases (
  id SERIAL PRIMARY KEY,
  instrument_id INTEGER REFERENCES instruments(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  mic TEXT,
  UNIQUE(instrument_id, alias, mic)
);

CREATE INDEX IF NOT EXISTS idx_instruments_symbol_mic ON instruments(symbol, mic);
