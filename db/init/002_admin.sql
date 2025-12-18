-- Extend sources with admin-configurable fields
ALTER TABLE sources ADD COLUMN IF NOT EXISTS fetch_interval_minutes INTEGER DEFAULT 60;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS extractor TEXT DEFAULT 'trafilatura'; -- 'trafilatura' | 'newspaper3k' | 'playwright'
ALTER TABLE sources ADD COLUMN IF NOT EXISTS js_enabled BOOLEAN DEFAULT FALSE;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS language_pref TEXT;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS category_pref TEXT;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_crawled_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS notes TEXT;

-- Model configurations (for Ollama or others)
CREATE TABLE IF NOT EXISTS model_configs (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'ollama',
  model_id TEXT NOT NULL,              -- e.g., 'mistral', 'llama3'
  temperature REAL DEFAULT 0.2,
  top_p REAL DEFAULT 0.9,
  top_k INTEGER,
  max_tokens INTEGER,
  stop JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prompt templates per task
CREATE TABLE IF NOT EXISTS prompt_templates (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  task_type TEXT NOT NULL CHECK (task_type IN ('summary','explanation','classification')),
  language TEXT DEFAULT 'en',
  template TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Task configurations link task -> model + prompt with optional overrides
CREATE TABLE IF NOT EXISTS task_configs (
  id SERIAL PRIMARY KEY,
  task_type TEXT NOT NULL CHECK (task_type IN ('summary','explanation','classification')),
  model_id INTEGER REFERENCES model_configs(id) ON DELETE SET NULL,
  prompt_id INTEGER REFERENCES prompt_templates(id) ON DELETE SET NULL,
  temperature REAL,
  max_tokens INTEGER,
  enabled BOOLEAN NOT NULL DEFAULT TRUE
);
