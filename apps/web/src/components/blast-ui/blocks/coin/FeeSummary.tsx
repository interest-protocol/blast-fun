"use client";

import { useId, useState } from "react";
import type { VaultParty } from "@blast/core/modules/launchpad-contract/rewards.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { formatAmountShort } from "#web/components/launchpad/coin/coin-format.ts";
import type { FeeUnits } from "#web/components/launchpad/fees/FeesView.tsx";
import styles from "#web/components/social/bonding/bonding-coin.module.css";

const ZERO = BigInt(0);
type FeeTotals = Readonly<{ units: FeeUnits; creator: VaultParty; pool?: VaultParty }>;

function FeeToken({ units, creator, pool, token, expanded }: FeeTotals & Readonly<{ token: "quote" | "meme"; expanded: boolean }>) {
  const { amountsHidden } = useShellPrefs();
  const quote = token === "quote";
  const decimals = quote ? units.quoteDecimals : units.memeDecimals;
  const symbol = quote ? units.quoteSymbol : units.symbol;
  const coinType = quote ? units.quoteType : units.coinType;
  const iconUrl = quote ? null : units.iconUrl ?? null;
  const amount = (atoms: bigint) => amountsHidden ? HIDDEN_AMOUNT : decimals === null ? NO_VALUE : formatAmountShort(atoms, decimals);
  // Only like-denominated amounts are added. Each claim still uses its own source.
  const unclaimed = creator[token].outstanding + (pool?.[token].outstanding ?? ZERO);
  function history(share: VaultParty, source: string) {
    const { accrued, claimed, outstanding } = share[token];
    return <p key={source}>
      {pool && <strong>{source} {amount(outstanding)} · </strong>}
      Earned {amount(accrued)} · Claimed {amount(claimed)}
    </p>;
  }
  return <li>
    <div className={styles.feeToken}>
      <span className={styles.feeMark} data-initial={Array.from(symbol)[0]} aria-hidden="true">
        <CoinMark coin={{ key: coinType || symbol, coinType: coinType ?? undefined, symbol, iconUrl }} size={22} />
      </span>
      <span>{symbol}</span>
      <strong data-zero={unclaimed === ZERO && !amountsHidden}>{amount(unclaimed)}</strong>
    </div>
    {expanded && <div className={styles.feeHistory}>
      {history(creator, "Curve")}
      {pool && history(pool, "Pool")}
    </div>}
  </li>;
}

export function FeeSummary(props: FeeTotals) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return <>
    <div className={styles.feeHeading}>
      <p id={id + "-label"}>Unclaimed fees</p>
      <DisclosureButton variant="ghost" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>Details</DisclosureButton>
    </div>
    <div id={id} className={styles.feeSummary}>
      <ul aria-labelledby={id + "-label"}>
        <FeeToken {...props} token="quote" expanded={expanded} />
        <FeeToken {...props} token="meme" expanded={expanded} />
      </ul>
    </div>
  </>;
}
