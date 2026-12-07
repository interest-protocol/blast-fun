"use client";

import { BlastMenu, BlastMenuItem, BlastMenuTrigger } from "../../../BlastMenu.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import styles from "../desktop/DesktopPortfolio.module.css";

export type PortfolioSellPct = 25 | 50 | 75 | 100;
const SELL_PRESETS: readonly PortfolioSellPct[] = [25, 50, 75, 100];

export function PortfolioSell({ name, busy, disabled, onSell, slippagePct, out }: Readonly<{
  name: string;
  busy?: boolean;
  disabled?: boolean;
  onSell: (pct: PortfolioSellPct) => void;
  slippagePct?: number;
  out?: PayCoin;
}>) {
  const label = `Sell ${name}`;
  const terms = slippagePct === undefined ? undefined : `${out ? `To ${out} · ` : ""}${slippagePct}% max slippage`;
  return (
    <BlastMenu
      anchored
      className={styles.sellMenu}
      label={label}
      placement={() => ({ side: "top", align: "end", sideOffset: 6, avoid: "flip", originX: "100%" })}
      trigger={(
        <BlastMenuTrigger
          aria-label={label}
          disabled={busy || disabled}
          render={(
            <KitButton className={styles.sellTrigger} size="sm" status={busy ? "busy" : undefined} variant="line">
              <span className={styles.sellLabel}>Sell</span>
            </KitButton>
          )}
        />
      )}
    >
      {terms ? <div aria-hidden="true" className={styles.sellTerms}>{terms}</div> : null}
      {SELL_PRESETS.map((pct) => (
        <BlastMenuItem aria-label={terms ? `Sell ${pct}% of ${name}. ${terms}.` : `Sell ${pct}% of ${name}`} className={styles.sellPreset} key={pct} onClick={() => onSell(pct)}>
          {pct}%
        </BlastMenuItem>
      ))}
    </BlastMenu>
  );
}
