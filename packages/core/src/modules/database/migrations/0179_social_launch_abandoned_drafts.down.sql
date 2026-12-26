LOCK TABLE social_launch_drafts IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_launch_drafts WHERE abandoned_at IS NOT NULL AND published_launch_id IS NULL) THEN
    RAISE EXCEPTION 'Cannot remove abandonment markers while abandoned launch drafts exist';
  END IF;
END
$$;
ALTER TABLE social_launch_drafts DROP COLUMN abandoned_at;
