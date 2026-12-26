"use client";

import type { VaultParty } from "@blast/core/modules/launchpad-contract/rewards.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { SkeletonRegion, SkeletonText } from "../../Skeleton.tsx";
import { formatAmountShort, type FeeUnits } from "./fee-amount.ts";
import styles from "./bonding-coin.module.css";

const ZERO = BigInt(0);
/** `hidden`: the viewer's own fees while they hide their balances. */
type FeeTotals = Readonly<{ hidden?: boolean; units: FeeUnits; creator: VaultParty; pool?: VaultParty }>;

/** One party's balance in each token it holds, quote first; a zero balance shows as zero quote. */
export function FeeAmounts({ units, meme, quote, hidden }: Readonly<{ hidden?: boolean; units: FeeUnits; meme: bigint; quote: bigint }>) {
  function balance(token: "quote" | "meme", value: bigint) {
    const isQuote = token === "quote";
    const decimals = isQuote ? units.quoteDecimals : units.memeDecimals;
    const symbol = isQuote ? units.quoteSymbol : units.symbol;
    const coinType = isQuote ? units.quoteType : units.coinType;
    const iconUrl = isQuote ? null : units.iconUrl ?? null;
    const amount = hidden ? HIDDEN_AMOUNT : decimals === null ? NO_VALUE : formatAmountShort(value, decimals);
    return <span className={styles.feeToken}>
      <CoinMark coin={{ key: coinType || symbol, coinType: coinType ?? undefined, symbol, iconUrl }} size={18} />
      <strong>{amount}</strong>{" "}<span title={symbol}>{symbol}</span>
    </span>;
  }
  return <>
    {(quote > ZERO || meme === ZERO) && balance("quote", quote)}
    {meme > ZERO && balance("meme", meme)}
  </>;
}

const LABELS = { outstanding: "Available", claimed: "Total claimed" } as const;

/** The summary's two rows while its first read runs, so the cards under it stay where they are. */
export function FeeSummaryPending({ symbol }: Readonly<{ symbol: string }>) {
  return <SkeletonRegion label="Checking fees">
    <dl className={styles.feeSummary} aria-hidden="true">
      {Object.values(LABELS).map(label => <div key={label}>
        <dt>{label}</dt>
        <dd><span className={styles.feeToken}><strong><SkeletonText>0.00 {symbol}</SkeletonText></strong></span></dd>
      </div>)}
    </dl>
  </SkeletonRegion>;
}

export function FeeSummary({ units, creator, pool, hidden }: FeeTotals) {
  // Combine sources in atomic units before rounding. Never add unlike tokens.
  function total(field: keyof typeof LABELS) {
    const meme = creator.meme[field] + (pool?.meme[field] ?? ZERO);
    const quote = creator.quote[field] + (pool?.quote[field] ?? ZERO);
    return <div>
      <dt>{LABELS[field]}</dt>
      <dd><FeeAmounts units={units} meme={meme} quote={quote} hidden={hidden} /></dd>
    </div>;
  }
  return <dl className={styles.feeSummary}>
    {total("outstanding")}
    {total("claimed")}
  </dl>;
}
