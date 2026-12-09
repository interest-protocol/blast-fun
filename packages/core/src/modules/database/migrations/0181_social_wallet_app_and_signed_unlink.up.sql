SET LOCAL lock_timeout = '3s';

-- The wallet app that signed a wallet's link (its wallet-standard name), so the
-- account's Wallets menu shows it on every device. Unknown for older links until
-- the trader links the same wallet again.
ALTER TABLE social_account_wallets
  ADD COLUMN wallet_app TEXT
    CONSTRAINT social_account_wallets_wallet_app_length CHECK (char_length(wallet_app) BETWEEN 1 AND 40);

-- Unlinking a wallet takes its signature too: a challenge with the new action
-- `unlink_wallet`, bound to the account like `link_wallet`.
ALTER TABLE mission_control_wallet_challenges
  DROP CONSTRAINT mission_control_wallet_challenges_action_check,
  DROP CONSTRAINT mission_control_wallet_challenges_action_context_check;

ALTER TABLE mission_control_wallet_challenges
  ADD CONSTRAINT mission_control_wallet_challenges_action_check
    CHECK (action IN ('onboarding', 'restore_crew_access', 'link_wallet', 'sign_in', 'unlink_wallet')),
  ADD CONSTRAINT mission_control_wallet_challenges_action_context_check
    CHECK (
      (action = 'onboarding' AND context_kind = 'attempt') OR
      (action = 'restore_crew_access' AND context_kind = 'recovery') OR
      (action = 'link_wallet' AND context_kind = 'account') OR
      (action = 'sign_in' AND context_kind = 'attempt') OR
      (action = 'unlink_wallet' AND context_kind = 'account')
    );
