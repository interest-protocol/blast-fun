SET LOCAL lock_timeout = '3s';

DELETE FROM mission_control_wallet_challenges WHERE action = 'unlink_wallet';

ALTER TABLE mission_control_wallet_challenges
  DROP CONSTRAINT mission_control_wallet_challenges_action_check,
  DROP CONSTRAINT mission_control_wallet_challenges_action_context_check;

ALTER TABLE mission_control_wallet_challenges
  ADD CONSTRAINT mission_control_wallet_challenges_action_check
    CHECK (action IN ('onboarding', 'restore_crew_access', 'link_wallet', 'sign_in')),
  ADD CONSTRAINT mission_control_wallet_challenges_action_context_check
    CHECK (
      (action = 'onboarding' AND context_kind = 'attempt') OR
      (action = 'restore_crew_access' AND context_kind = 'recovery') OR
      (action = 'link_wallet' AND context_kind = 'account') OR
      (action = 'sign_in' AND context_kind = 'attempt')
    );

-- Wallet app names are display only: the wallets stay linked.
ALTER TABLE social_account_wallets DROP COLUMN wallet_app;
