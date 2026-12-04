-- Account-owned browser preferences (0175): the shell's look and layout, and the
-- trade preset amounts. Table grants already cover the existing Settings route.
-- Every column is nullable and starts null: "this account has never chosen".
-- A browser's own default follows its window (a narrow desktop opens with the
-- rail folded), so a reader's stored choice must never lose to an account
-- default. The account holds only what its reader actually chose.
ALTER TABLE social_accounts
  ADD COLUMN shell_theme TEXT,
  ADD COLUMN shell_rail_mini BOOLEAN,
  ADD COLUMN shell_aside_collapsed BOOLEAN,
  ADD COLUMN shell_amounts_hidden BOOLEAN,
  ADD COLUMN shell_hide_small_balances BOOLEAN,
  ADD COLUMN shell_recap_pinned BOOLEAN,
  ADD COLUMN trade_presets_buy TEXT[],
  ADD COLUMN trade_presets_sell TEXT[];

-- The theme is one of three; a stored row of amounts holds exactly four of them
-- (`cardinality`, so an empty array is refused too). Their shapes are validated
-- against the contract's rules before any write reaches here.
ALTER TABLE social_accounts
  ADD CONSTRAINT social_accounts_shell_theme CHECK (shell_theme IN ('system', 'light', 'dark')),
  ADD CONSTRAINT social_accounts_trade_presets_buy CHECK (cardinality(trade_presets_buy) = 4),
  ADD CONSTRAINT social_accounts_trade_presets_sell CHECK (cardinality(trade_presets_sell) = 4);
