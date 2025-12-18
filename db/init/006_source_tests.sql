CREATE TABLE IF NOT EXISTS source_tests (
  id BIGSERIAL PRIMARY KEY,
  source_id INTEGER REFERENCES sources(id) ON DELETE CASCADE,
  url TEXT,
  extractor TEXT,
  ok BOOLEAN,
  language TEXT,
  text_len INTEGER,
  latency_ms INTEGER,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_source_tests_source_created ON source_tests(source_id, created_at DESC);
