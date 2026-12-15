ALTER TABLE telegram_feeds
  DROP CONSTRAINT telegram_feeds_feed_check,
  ADD CONSTRAINT telegram_feeds_feed_check CHECK (feed IN ('dry-run','live','general','community','qsui-live','qsui-dry-run'));
