LOCK TABLE social_launch_drafts IN ACCESS EXCLUSIVE MODE;
LOCK TABLE social_launch_retired_media IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_launch_retired_media) OR EXISTS (
    SELECT 1 FROM social_launch_drafts
    WHERE cover_key LIKE 'launch-draft-covers/%'
      OR (published_launch_id IS NULL AND (
        reset_media->>'cover_key' LIKE 'launch-draft-covers/%'
        OR reset_media->>'logo_url' IS NOT NULL
      ))
  ) THEN
    RAISE EXCEPTION 'Keep migration 0178 while retired media is pending or a draft holds launch-only covers or a detached logo';
  END IF;
END;
$$;

DROP TRIGGER social_record_retired_launch_media ON social_launch_drafts;
DROP FUNCTION social_record_retired_launch_media();
DROP TABLE social_launch_retired_media;
ALTER TABLE social_launch_drafts
  DROP CONSTRAINT social_launch_drafts_cover_key_check,
  ADD CONSTRAINT social_launch_drafts_cover_key_check
    CHECK (cover_key ~ '^draft-covers/[0-9a-f-]{36}/[0-9a-f]{64}\.webp$');
