SET LOCAL lock_timeout = '3s';

-- Coin names cost SUI since 2026-12-23 (Jose), like everything Blast charges for;
-- before that they cost USDC. `amount_units` is in the base units of this coin.
-- The default is what a server from before this change writes, and it charges
-- USDC: it may still be running while the new one starts. The new one always
-- says SUI.
ALTER TABLE mission_control_coin_name
  ADD COLUMN currency TEXT NOT NULL DEFAULT 'USDC'
    CONSTRAINT mission_control_coin_name_currency_check CHECK (currency IN ('USDC', 'SUI'));
