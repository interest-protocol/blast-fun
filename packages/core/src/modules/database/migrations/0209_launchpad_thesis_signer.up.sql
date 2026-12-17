-- The wallet that signed a thesis record (the proven wallet, or the Privy user's embedded wallet), so a
-- thesis can name its author's public profile. Null on records written before this column.
ALTER TABLE mission_control_launchpad_theses
  ADD COLUMN signer_wallet TEXT CHECK (signer_wallet ~ '^0x[0-9a-f]{64}$');
