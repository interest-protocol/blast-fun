ALTER TABLE social_accounts
  DROP CONSTRAINT IF EXISTS social_accounts_shell_theme,
  DROP CONSTRAINT IF EXISTS social_accounts_trade_presets_buy,
  DROP CONSTRAINT IF EXISTS social_accounts_trade_presets_sell;
ALTER TABLE social_accounts
  DROP COLUMN IF EXISTS shell_theme,
  DROP COLUMN IF EXISTS shell_rail_mini,
  DROP COLUMN IF EXISTS shell_aside_collapsed,
  DROP COLUMN IF EXISTS shell_amounts_hidden,
  DROP COLUMN IF EXISTS shell_hide_small_balances,
  DROP COLUMN IF EXISTS shell_recap_pinned,
  DROP COLUMN IF EXISTS trade_presets_buy,
  DROP COLUMN IF EXISTS trade_presets_sell;
