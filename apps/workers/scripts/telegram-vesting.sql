-- Run as app schema owner after 0188. Run the column grants as chain view owner.
-- This function exposes only a callsign already public when the wallet traded.
BEGIN;
ALTER TABLE public.telegram_feeds ADD COLUMN IF NOT EXISTS vesting_checkpoint bigint;
CREATE OR REPLACE FUNCTION public.telegram_buyer(wallet text, event_ms bigint)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT i.callsign FROM public.social_wallet_owners w
  JOIN public.social_accounts a USING(account_id)
  JOIN public.social_account_identities i USING(account_id)
  WHERE w.address=wallet AND a.privacy='public' AND a.sharing_since IS NOT NULL
    AND extract(epoch FROM a.sharing_since)*1000<=event_ms
    AND extract(epoch FROM w.linked_at)*1000<=event_ms
    AND event_ms<=extract(epoch FROM statement_timestamp())*1000
$$;
REVOKE ALL ON FUNCTION public.telegram_buyer(text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.telegram_buyer(text,bigint) TO blast_telegram;
COMMIT;

BEGIN;
GRANT SELECT(presale_id,sale_token,creator) ON chain_read_v1.presales TO blast_telegram;
GRANT SELECT(coin_type,dev) ON chain_read_v1.launch_roles TO blast_telegram;
GRANT SELECT(schedule_id,created_timestamp_ms,created_digest,created_checkpoint,coin_type,total,
  coin_decimals,coin_symbol,coin_icon_url,terms,kind,cancel_cap_id,creator,status,released,refunded)
  ON chain_read_v1.utility_vesting_schedules TO blast_telegram;
COMMIT;
