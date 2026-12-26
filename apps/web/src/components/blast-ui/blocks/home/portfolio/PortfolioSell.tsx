"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useState } from "react";

import { holderSell } from "../card-figures.ts";
import { useTouchScreen } from "../use-rank-hold.ts";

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
  /** The moment the wallet stood as it was last read, to the end: a coin not `held` is one it did not hold then. Absent while nobody can say. */
  readAt?: number;
  busy?: boolean;
  /** A sale of it was sent and has not settled: a press checks that one instead of selling. */
  pending?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onSell: (pct: PortfolioSellPct) => void;
  slippagePct?: number;
  out?: PayCoin;
}>;

/**
 * A card's Sell and the slot it stands in. While the pointer holds the card (`pinned`) the slot cannot open or
 * close, so Buy never lands under it. When the position is gone, Sell fades, then the slot closes and Buy
 * slides over; only an inert face is left for that. On touch the slot stays: a thumb on its way to Sell must not
 * land on Buy.
 */
export function useCardSell(name: string, control: QuickSellControl | undefined, pinned: boolean) {
  const sell = holderSell(control);
  const [slot, setSlot] = useState(Boolean(sell));
  const stays = useTouchScreen() || pinned;
  if (sell && !slot && !pinned) setSlot(true);
  if (!slot) return null;
  if (sell) return <PortfolioSell card compact name={name} {...sell} />;
  return <KitButton className={styles.sellTrigger} data-card data-compact data-leaving={stays ? undefined : ""} inert size="xs" variant="default"
    onAnimationEnd={stays ? undefined : () => setSlot(false)}>
    <span className={styles.sellLabel}>Sell</span>
  </KitButton>;
}

/** What the sale is held to: the wallet it leaves, the coin it pays, and how far the price may move. */
function sellTerms({ from, out, slippagePct }: Readonly<{ from?: string; out?: PayCoin; slippagePct?: number }>) {
  const slippage = slippagePct === undefined ? undefined : `${slippagePct}%`;
  return [
    from && { label: "From", value: from, said: `From ${from}` },
    slippage && out && { label: "Payout", value: out, said: `To ${out}` },
    slippage && { label: "Max slippage", value: slippage, said: `${slippage} max slippage` },
  ].filter((term) => typeof term === "object");
}

export function PortfolioSell({ name, busy, disabled, disabledReason, onSell, slippagePct, out, compact, card, belowQuote, from, size = "sm" }: QuickSellControl & Readonly<{
  name: string;
  /** The wallet it sells from and what that holds, where the row adds up several. */
  from?: string;
  /** `md` beside another full action, as in a position's sheet. */
  size?: "sm" | "md";
  compact?: boolean;
  /** Lane rows place the quote directly over this button. */
  belowQuote?: boolean;
  /** On a phone grid card or list row, which keeps Sell on touch screens. */
  card?: boolean;
}>) {
  const label = `Sell ${name}`;
  const terms = sellTerms({ from, out, slippagePct });
  const said = terms.map((term) => term.said).join(" · ");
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
      {terms.length ? (
        <div aria-hidden="true" className={styles.sellTerms}>
          {terms.map((term) => <div key={term.label}><span>{term.label}</span><strong>{term.value}</strong></div>)}
        </div>
      ) : null}
      {SELL_PRESETS.map((pct) => (
        <BlastMenuItem aria-label={`Sell ${shareOf(pct, name)}${said ? `. ${said}.` : ""}`} className={clsx(kitSlots.menuItem, styles.sellPreset)} key={pct} onClick={() => onSell(pct)}>
          {pct === 100 ? "Max" : `${pct}%`}
        </BlastMenuItem>
      ))}
    </BlastMenu>
  );
}
