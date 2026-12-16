"use client";

import type { VaultParty } from "@blast/core/modules/launchpad-contract/rewards.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { formatAmountShort, type FeeUnits } from "./fee-amount.ts";
import styles from "./bonding-coin.module.css";

const ZERO = BigInt(0);
type FeeTotals = Readonly<{ units: FeeUnits; creator: VaultParty; pool?: VaultParty }>;

export function FeeSummary({ units, creator, pool }: FeeTotals) {
  const { amountsHidden } = useShellPrefs();
  // Combine sources in atomic units before rounding. Never add unlike tokens.
  function balance(token: "quote" | "meme", value: bigint) {
    const quote = token === "quote";
    const decimals = quote ? units.quoteDecimals : units.memeDecimals;
    const symbol = quote ? units.quoteSymbol : units.symbol;
    const coinType = quote ? units.quoteType : units.coinType;
    const iconUrl = quote ? null : units.iconUrl ?? null;
    const amount = amountsHidden ? HIDDEN_AMOUNT : decimals === null ? NO_VALUE : formatAmountShort(value, decimals);
    return <span className={styles.feeToken}>
      <CoinMark coin={{ key: coinType || symbol, coinType: coinType ?? undefined, symbol, iconUrl }} size={18} />
      <strong>{amount}</strong>{" "}<span title={symbol}>{symbol}</span>
    </span>;
  }
  function total(field: "outstanding" | "claimed", label: string) {
    const meme = creator.meme[field] + (pool?.meme[field] ?? ZERO);
    const quote = creator.quote[field] + (pool?.quote[field] ?? ZERO);
    return <div>
      <dt>{label}</dt>
      <dd>
        {(quote > ZERO || meme === ZERO) && balance("quote", quote)}
        {meme > ZERO && balance("meme", meme)}
      </dd>
    </div>;
  }
  return <dl className={styles.feeSummary}>
    {total("outstanding", "Available")}
    {total("claimed", "Total claimed")}
  </dl>;
}
