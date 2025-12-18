-- Custom sources: allow non-RSS crawling via keyword web search
ALTER TABLE sources
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'rss',
  ADD COLUMN IF NOT EXISTS keywords TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_sources_mode ON sources(mode);