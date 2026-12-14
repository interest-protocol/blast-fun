"use client";

import { useId, useState } from "react";
import type { VaultParty } from "@blast/core/modules/launchpad-contract/rewards.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { formatAmountShort, type FeeUnits } from "./fee-amount.ts";
import styles from "./bonding-coin.module.css";

const ZERO = BigInt(0);
type FeeTotals = Readonly<{ units: FeeUnits; creator: VaultParty; pool?: VaultParty }>;
type Metric = "accrued" | "claimed" | "outstanding";

function FeeTotal({ units, creator, pool, metric, label }: FeeTotals & Readonly<{ metric: Metric; label: string }>) {
  const { amountsHidden } = useShellPrefs();
  // Combine sources in atomic units before rounding. Never add unlike tokens.
  function balance(token: "quote" | "meme") {
    const quote = token === "quote";
    const decimals = quote ? units.quoteDecimals : units.memeDecimals;
    const symbol = quote ? units.quoteSymbol : units.symbol;
    const coinType = quote ? units.quoteType : units.coinType;
    const iconUrl = quote ? null : units.iconUrl ?? null;
    const value = creator[token][metric] + (pool?.[token][metric] ?? ZERO);
    const amount = amountsHidden ? HIDDEN_AMOUNT : decimals === null ? NO_VALUE : formatAmountShort(value, decimals);
    return <span className={styles.feeToken}>
      <CoinMark coin={{ key: coinType || symbol, coinType: coinType ?? undefined, symbol, iconUrl }} size={18} />
      <strong>{amount}</strong>{" "}<span title={symbol}>{symbol}</span>
    </span>;
  }
  return <div>
    <dt>{label}</dt>
    <dd>{balance("quote")}{(creator.meme.accrued > ZERO || (pool && pool.meme.accrued > ZERO)) && balance("meme")}</dd>
  </div>;
}

export function FeeSummary(props: FeeTotals) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return <>
    <div className={styles.feeHeading}>
      <p id={id + "-label"}>Rewards</p>
      <DisclosureButton variant="ghost" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>Details</DisclosureButton>
    </div>
    <dl id={id} className={styles.feeSummary} aria-labelledby={id + "-label"}>
      <FeeTotal {...props} metric="accrued" label="Total earned" />
      <FeeTotal {...props} metric="claimed" label="Total claimed" />
      {expanded && <FeeTotal {...props} metric="outstanding" label="Available" />}
    </dl>
  </>;
}
