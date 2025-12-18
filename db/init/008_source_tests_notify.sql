-- Notify on new source_tests rows to drive SSE updates
CREATE OR REPLACE FUNCTION notify_source_tests_new() RETURNS trigger AS $$
DECLARE
  payload TEXT;
BEGIN
  payload := json_build_object('id', NEW.id, 'source_id', NEW.source_id, 'ok', NEW.ok, 'created_at', NEW.created_at)::text;
  PERFORM pg_notify('source_tests_new', payload);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_source_tests_notify ON source_tests;
CREATE TRIGGER trg_source_tests_notify
AFTER INSERT ON source_tests
FOR EACH ROW EXECUTE FUNCTION notify_source_tests_new();
