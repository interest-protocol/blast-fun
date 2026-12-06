-- Leave earlier detached covers fenced off: an old writer may have removed one.
ALTER TABLE social_launch_drafts
  ADD COLUMN reset_receipt JSONB,
  ADD COLUMN reset_cover_version INTEGER;
