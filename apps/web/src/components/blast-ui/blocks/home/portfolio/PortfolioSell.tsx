"use client";

import { BlastMenu, BlastMenuItem, BlastMenuTrigger } from "../../../BlastMenu.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import styles from "../desktop/DesktopPortfolio.module.css";

export type PortfolioSellPct = 25 | 50 | 75 | 100;
const SELL_PRESETS: readonly PortfolioSellPct[] = [25, 50, 75, 100];

export function PortfolioSell({ name, busy, disabled, onSell }: Readonly<{
  name: string;
  busy?: boolean;
  disabled?: boolean;
  onSell: (pct: PortfolioSellPct) => void;
}>) {
  const label = `Sell ${name}`;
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
          render={<KitButton className="pf-sb" size="xs" status={busy ? "busy" : undefined} variant="line">Sell</KitButton>}
        />
      )}
    >
      {SELL_PRESETS.map((pct) => (
        <BlastMenuItem aria-label={`Sell ${pct}% of ${name}`} className={styles.sellPreset} key={pct} onClick={() => onSell(pct)}>
          {pct}%
        </BlastMenuItem>
      ))}
    </BlastMenu>
  );
}
