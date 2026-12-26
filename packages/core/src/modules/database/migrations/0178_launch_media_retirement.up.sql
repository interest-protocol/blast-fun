CREATE TABLE social_launch_retired_media (
  url TEXT PRIMARY KEY,
  draft_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('logo', 'cover')),
  retry_after TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX social_launch_retired_media_retry_idx ON social_launch_retired_media (retry_after, url);
REVOKE ALL ON TABLE social_launch_retired_media FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE social_launch_retired_media TO blast_web;

-- Capture the exact references the committed row stopped using, including
-- publication recorded by a backend that does not know about reset_media.
CREATE FUNCTION social_record_retired_launch_media() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  kept_logo TEXT;
  kept_cover TEXT;
  kept_reset JSONB;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    kept_logo := NEW.logo_url;
    kept_cover := NEW.cover_url;
    IF NEW.published_launch_id IS NULL THEN
      kept_reset := NEW.reset_media;
    END IF;
  END IF;
  INSERT INTO social_launch_retired_media (url, draft_id, kind)
    SELECT url, OLD.draft_id, kind FROM (VALUES
      ('logo', CASE WHEN OLD.published_launch_id IS NULL THEN OLD.logo_url END),
      ('cover', CASE WHEN OLD.published_launch_id IS NULL THEN OLD.cover_url END),
      ('logo', OLD.reset_media->>'logo_url'),
      ('cover', OLD.reset_media->>'cover_url')
    ) AS previous(kind, url)
    WHERE url IS NOT NULL AND url IS DISTINCT FROM kept_logo AND url IS DISTINCT FROM kept_cover
      AND url IS DISTINCT FROM kept_reset->>'logo_url' AND url IS DISTINCT FROM kept_reset->>'cover_url'
      AND strpos(url, (CASE kind WHEN 'logo' THEN '/create-logos/' ELSE '/launch-draft-covers/' END) || OLD.draft_id || '/') > 0
    ON CONFLICT (url) DO NOTHING;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION social_record_retired_launch_media() FROM PUBLIC;

CREATE TRIGGER social_record_retired_launch_media AFTER UPDATE OF logo_url, cover_url, reset_media, published_launch_id
  OR DELETE ON social_launch_drafts FOR EACH ROW EXECUTE FUNCTION social_record_retired_launch_media();
ALTER TABLE social_launch_drafts
  DROP CONSTRAINT social_launch_drafts_cover_key_check,
  ADD CONSTRAINT social_launch_drafts_cover_key_check
    CHECK (cover_key ~ '^(launch-)?draft-covers/[0-9a-f-]{36}/[0-9a-f]{64}\.webp$') NOT VALID;
