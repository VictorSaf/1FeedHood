-- Extensions
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- Optional: pgvector for embedding-based dedup (enable later if the image has it)
-- CREATE EXTENSION IF NOT EXISTS vector;

-- source catalogs
CREATE TABLE IF NOT EXISTS sources (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  domain TEXT NOT NULL,
  rss_url TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- instruments master
CREATE TABLE IF NOT EXISTS instruments (
  id SERIAL PRIMARY KEY,
  symbol TEXT,
  name TEXT,
  isin TEXT,
  cusip TEXT,
  figi TEXT,
  mic TEXT,           -- Market Identifier Code
  exchange TEXT,
  asset_class TEXT,    -- equity/bond/fx/crypto/commodity/index
  country TEXT,
  UNIQUE(symbol, mic)
);

-- articles
CREATE TABLE IF NOT EXISTS articles (
  id BIGSERIAL PRIMARY KEY,
  source_id INTEGER REFERENCES sources(id) ON DELETE SET NULL,
  url TEXT NOT NULL,
  canonical_url TEXT,
  title TEXT NOT NULL,
  published_at TIMESTAMPTZ,
  author TEXT,
  language TEXT,
  category TEXT,
  body_html TEXT,
  body_text TEXT,
  content_hash TEXT NOT NULL,
  tsv tsvector,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(content_hash)
);

-- search index
CREATE INDEX IF NOT EXISTS idx_articles_tsv ON articles USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_articles_published_at ON articles (published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_source ON articles (source_id);

-- article <-> instrument mapping
CREATE TABLE IF NOT EXISTS article_instruments (
  article_id BIGINT REFERENCES articles(id) ON DELETE CASCADE,
  instrument_id INTEGER REFERENCES instruments(id) ON DELETE CASCADE,
  mic TEXT,
  relevance_score REAL,
  PRIMARY KEY (article_id, instrument_id, mic)
);

-- signals enum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'signal_type') THEN
    CREATE TYPE signal_type AS ENUM ('buy', 'sell', 'neutral');
  END IF;
END $$;

-- analyses per article (model outputs)
CREATE TABLE IF NOT EXISTS analyses (
  id BIGSERIAL PRIMARY KEY,
  article_id BIGINT REFERENCES articles(id) ON DELETE CASCADE,
  model_name TEXT NOT NULL,
  summary_15w TEXT,
  explanation_plain TEXT,
  signal signal_type,
  confidence REAL CHECK (confidence >= 0 AND confidence <= 1),
  raw JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- dedup signatures
CREATE TABLE IF NOT EXISTS dedupe_signatures (
  article_id BIGINT PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
  simhash BIGINT,
  minhash BYTEA
);

-- triggers to keep tsv updated
CREATE OR REPLACE FUNCTION articles_tsv_update() RETURNS trigger AS $$
BEGIN
  NEW.tsv :=
    to_tsvector('simple', coalesce(unaccent(NEW.title), '')) ||
    to_tsvector('simple', coalesce(unaccent(NEW.body_text), ''));
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_articles_tsv_update ON articles;
CREATE TRIGGER trg_articles_tsv_update
BEFORE INSERT OR UPDATE OF title, body_text ON articles
FOR EACH ROW EXECUTE FUNCTION articles_tsv_update();
