-- Account-owned browser preferences (0175): the shell's look and layout, and the
-- trade preset amounts. Table grants already cover the existing Settings route.
-- The defaults repeat `blast-ui/prefs.ts` and the trade presets' own defaults, so
-- an account that never changed one reads exactly what a fresh browser shows.
ALTER TABLE social_accounts
  ADD COLUMN shell_theme TEXT NOT NULL DEFAULT 'system',
  ADD COLUMN shell_rail_mini BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN shell_aside_collapsed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN shell_amounts_hidden BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN shell_hide_small_balances BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN shell_recap_pinned BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN trade_presets_buy TEXT[] NOT NULL DEFAULT ARRAY['50', '100', '500', 'max'],
  ADD COLUMN trade_presets_sell TEXT[] NOT NULL DEFAULT ARRAY['25', '50', '75', 'max'];

-- The theme is one of three; each side keeps exactly four amounts. Their shapes
-- are validated against the contract's rules before any write reaches here.
ALTER TABLE social_accounts
  ADD CONSTRAINT social_accounts_shell_theme CHECK (shell_theme IN ('system', 'light', 'dark')),
  ADD CONSTRAINT social_accounts_trade_presets_buy CHECK (array_length(trade_presets_buy, 1) = 4),
  ADD CONSTRAINT social_accounts_trade_presets_sell CHECK (array_length(trade_presets_sell, 1) = 4);
