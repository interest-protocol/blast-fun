-- One server-owned copy of the draft's detached images for Undo.
ALTER TABLE social_launch_drafts ADD COLUMN reset_media JSONB
  CHECK (reset_media IS NULL OR jsonb_typeof(reset_media) = 'object');
