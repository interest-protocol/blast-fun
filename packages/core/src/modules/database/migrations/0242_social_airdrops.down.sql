-- Refused once an airdrop was sent: its rows are the only record that a wallet's batches paid.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_airdrop_sends) THEN
    RAISE EXCEPTION 'an airdrop was sent, so 0242 stays' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
END
$$;
DROP TABLE social_airdrop_sends;
DROP TABLE social_airdrop_runs;
