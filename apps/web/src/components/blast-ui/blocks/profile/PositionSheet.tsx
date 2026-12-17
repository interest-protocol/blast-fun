"use client";

import { useId, type ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { Sheet, SheetClose, SheetCta } from "../../Sheet.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import { Tile } from "../../kit/Tile.tsx";
import type { DesktopPortfolioCoin } from "../home/desktop/DesktopPortfolio.tsx";
import styles from "./PositionSheet.module.css";

const SIGN = { up: "+", down: "−", flat: "" } as const;

type Realized = Readonly<{ text: string; tone: "up" | "down" | null }>;

/** The facts behind the figure: only those known, each with its label. */
function positionFacts(coin: DesktopPortfolioCoin, realized?: Realized | null) {
  const facts: { key: string; label: string; value: ReactNode }[] = [];
  if (coin.amount) facts.push({ key: "hold", label: "You hold", value: coin.amount });
  if (coin.cost) facts.push({ key: "cost", label: "Cost", value: coin.cost });
  if (realized) facts.push({ key: "realized", label: "Realized", value: <span data-tone={realized.tone ?? undefined}>{realized.text}</span> });
  return facts;
}

/** Your gain in its colour, or why there is none. */
function PositionGain({ coin }: Readonly<{ coin: DesktopPortfolioCoin }>) {
  const { gain } = coin;
  if (gain) return <span className={styles.gain} data-tone={gain.dir === "flat" ? undefined : gain.dir}>
    {SIGN[gain.dir]}{gain.amount} <span className={styles.pct}>{gain.pct}</span>
  </span>;
  return coin.gainMissing?.note ? <span className={styles.missing}>{coin.gainMissing.note}</span> : null;
}

/**
 * One position, opened from its row (Jose, 2026-12-17: the coin card was a dump of text). First
 * what it is worth, second how it went for you, third the facts behind it; the PnL card and the
 * coin's own page are one press away. Trade is the one primary, as on every coin sheet.
 */
export function PositionSheet({ coin, open, onClose, onClosed, realized, share, sell }: Readonly<{
  coin: DesktopPortfolioCoin;
  open: boolean;
  onClose: () => void;
  onClosed?: () => void;
  /** What you took off the table on this coin so far ("+$0.15"), when known. */
  realized?: Realized | null;
  /** The PnL card for this coin's trade, when one can be made. */
  share?: ReactNode;
  /** The quick Sell, as on the row. */
  sell?: ReactNode;
}>) {
  const heading = useId();
  const facts = positionFacts(coin, realized);
  return (
    <Sheet hasCta labelledBy={heading} onClosed={onClosed} onRequestClose={onClose} open={open}>
      <SheetClose onClick={onClose} />
      <div className={styles.head}>
        <Tile decorative size="lg" src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.toneKey ?? coin.key} />
        <div className={styles.name}>
          <h2 className={styles.symbol} id={heading}>${coin.symbol}</h2>
          {coin.name && coin.name !== coin.symbol ? <span className={styles.sub}>{coin.name}</span> : null}
        </div>
      </div>
      <div className={styles.hero}>
        <span className={styles.label}>Value</span>
        <span className={styles.value}>{coin.value || NO_VALUE}</span>
        <PositionGain coin={coin} />
      </div>
      {facts.length ? <dl className={styles.facts}>
        {facts.map(fact => <div key={fact.key}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
      </dl> : null}
      {share ? <div className={styles.share}>{share}</div> : null}
      <SheetCta className={styles.cta}>
        {sell}
        {coin.href ? <KitButtonLink block href={coin.href} variant="primary">Trade</KitButtonLink> : null}
      </SheetCta>
    </Sheet>
  );
}
