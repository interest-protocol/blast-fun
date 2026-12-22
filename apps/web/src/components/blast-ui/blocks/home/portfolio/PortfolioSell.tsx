"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useState } from "react";

import { holderSell } from "../card-figures.ts";

import { BlastMenu, BlastMenuItem, BlastMenuTrigger } from "../../../BlastMenu.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import styles from "./PortfolioSell.module.css";

export type PortfolioSellPct = 25 | 50 | 75 | 100;
const SELL_PRESETS: readonly PortfolioSellPct[] = [25, 50, 75, 100];
/** The last share reads Max, as every trade preset row does; its name says what Max sells. */
const shareOf = (pct: PortfolioSellPct, name: string) => pct === 100 ? `max, all your ${name}` : `${pct}% of ${name}`;

export type QuickSellControl = Readonly<{
  /** The active wallet holds the coin; false or absent while it does not (or is unknown). */
  held?: boolean;
  busy?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onSell: (pct: PortfolioSellPct) => void;
  slippagePct?: number;
  out?: PayCoin;
}>;

/** Keep Buy out of Sell's slot during a balance refresh. Only the footprint survives the action. */
export function useCardSell(name: string, control: QuickSellControl | undefined, pinned: boolean) {
  const sell = holderSell(control);
  const [space, setSpace] = useState<boolean | null>(null);
  const reserved = pinned ? space ?? Boolean(sell) : null;
  if (reserved !== space) setSpace(reserved);
  if (reserved === false) return null;
  if (sell) return <PortfolioSell card compact name={name} {...sell} />;
  if (!reserved) return null;
  return <KitButton className={styles.sellTrigger} data-card data-compact inert size="xs" variant="default">
    <span className={styles.sellLabel}>Sell</span>
  </KitButton>;
}

export function PortfolioSell({ name, busy, disabled, disabledReason, onSell, slippagePct, out, compact, card, belowQuote, size = "sm" }: QuickSellControl & Readonly<{
  name: string;
  /** `md` beside another full action, as in a position's sheet. */
  size?: "sm" | "md";
  compact?: boolean;
  /** Lane rows place the quote directly over this button. */
  belowQuote?: boolean;
  /** On a phone grid card or list row, which keeps Sell on touch screens. */
  card?: boolean;
}>) {
  const label = `Sell ${name}`;
  const terms = slippagePct === undefined ? undefined : `${out ? `To ${out} · ` : ""}${slippagePct}% max slippage`;
  return (
    <BlastMenu
      anchored
      className={styles.sellMenu}
      label={label}
      placement={() => ({
        side: belowQuote ? "bottom" : "top", align: "end", avoid: "flip", originX: "100%",
        sideOffset: belowQuote ? (side) => side === "top" ? 40 : 10 : 6,
      })}
      surface="kit"
      trigger={(
        <BlastMenuTrigger
          aria-label={label}
          aria-description={disabledReason}
          title={disabledReason}
          disabled={busy || disabled}
          render={(
            <KitButton className={styles.sellTrigger} data-card={card || undefined} data-compact={compact || undefined} size={compact ? "xs" : size}
              status={busy ? "busy" : undefined} variant={compact ? "default" : "line"}>
              <span className={styles.sellLabel}>Sell</span>
            </KitButton>
          )}
        />
      )}
    >
      {terms ? (
        <div aria-hidden="true" className={styles.sellTerms}>
          {out ? <div><span>Payout</span><strong>{out}</strong></div> : null}
          <div><span>Max slippage</span><strong>{slippagePct}%</strong></div>
        </div>
      ) : null}
      {SELL_PRESETS.map((pct) => (
        <BlastMenuItem aria-label={`Sell ${shareOf(pct, name)}${terms ? `. ${terms}.` : ""}`} className={clsx(kitSlots.menuItem, styles.sellPreset)} key={pct} onClick={() => onSell(pct)}>
          {pct === 100 ? "Max" : `${pct}%`}
        </BlastMenuItem>
      ))}
    </BlastMenu>
  );
}
