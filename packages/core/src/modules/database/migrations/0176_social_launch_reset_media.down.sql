LOCK TABLE social_launch_drafts IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_launch_drafts WHERE published_launch_id IS NULL AND reset_media IS NOT NULL) THEN
    RAISE EXCEPTION 'Restore or retire detached draft images before removing reset media';
  END IF;
END;
$$;
ALTER TABLE social_launch_drafts DROP COLUMN reset_media;
