-- Validate what 0248 added, outside the transaction that took the table's
-- `ACCESS EXCLUSIVE` lock (`SHARE UPDATE EXCLUSIVE` here, which readers and
-- writers do not wait on), as 0214 does for 0213.
ALTER TABLE social_wallet_sessions
  VALIDATE CONSTRAINT social_wallet_sessions_signer_address,
  VALIDATE CONSTRAINT social_wallet_sessions_signer;
