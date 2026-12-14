SET LOCAL lock_timeout = '3s';
DROP TRIGGER telegram_revocation ON social_telegram_links;
DROP FUNCTION public.enqueue_telegram_revocation();
DROP TABLE social_telegram_revocations;
