ALTER TABLE sources
  ADD COLUMN IF NOT EXISTS last_tested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_test_extractor TEXT,
  ADD COLUMN IF NOT EXISTS last_test_language TEXT,
  ADD COLUMN IF NOT EXISTS last_test_text_len INTEGER,
  ADD COLUMN IF NOT EXISTS last_test_snippet TEXT;