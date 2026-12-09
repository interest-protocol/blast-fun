-- Home's "made for @handle" read takes the X accounts of the page's launches,
-- then each account's earliest published launches (`creator-facts.ts`,
-- MADE_FOR_SQL). Without this index that second step scans every published
-- draft. With it, each account reads only its own published drafts, usually as
-- an ordered walk that stops at the cap.
--
-- Lock impact: plain CREATE INDEX, since the runner wraps each migration in a
-- transaction. It holds a SHARE lock on social_launch_drafts while it builds,
-- so draft writes wait; the table holds one row per launch draft, so that
-- takes well under a second. Additive: code before and after it runs unchanged.
CREATE INDEX social_launch_drafts_creator_x_subject_idx
  ON social_launch_drafts (creator_x_subject, published_at)
  WHERE published_launch_id IS NOT NULL AND creator_x_subject IS NOT NULL;
