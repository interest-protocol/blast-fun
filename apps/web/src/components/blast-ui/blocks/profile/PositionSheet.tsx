"use client";

import type { ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { NEVER_BOUGHT } from "../coin/holder-line.ts";
import type { DesktopPortfolioCoin } from "../home/desktop/DesktopPortfolio.tsx";
import { CoinResultSheet, SheetNote, SheetResult, type SheetFact } from "./CoinResultSheet.tsx";
import type { Position } from "./PositionList.tsx";

type SheetCoin = DesktopPortfolioCoin & Pick<Position, "coinType">;

const SIGN = { up: "+", down: "−", flat: "" } as const;

type Realized = Readonly<{ text: string; tone: "up" | "down" | null }>;

/** The facts behind the figure: only those known, each with its label. */
function positionFacts(coin: SheetCoin, realized?: Realized | null) {
  const facts: SheetFact[] = [];
  if (coin.amount) facts.push({ key: "hold", label: "You hold", value: coin.amount });
  if (coin.cost) facts.push({ key: "cost", label: "Cost", value: coin.cost });
  if (realized) facts.push({ key: "realized", label: "Realized", value: <span data-tone={realized.tone ?? undefined}>{realized.text}</span> });
  return facts;
}

/** Your gain in its colour, or why there is none. */
function PositionGain({ coin }: Readonly<{ coin: SheetCoin }>) {
  const { gain } = coin;
  if (gain) return <SheetResult amount={SIGN[gain.dir] + gain.amount} pct={gain.pct} tone={gain.dir === "flat" ? null : gain.dir} />;
  return coin.gainMissing?.note ? <SheetNote>{coin.gainMissing.note}</SheetNote> : null;
}

/**
 * One position, opened from its row (Jose, 2026-12-17: the coin card was a dump of text). First
 * what it is worth, second how it went for you, third the facts behind it; the PnL card and the
 * coin's own page are one press away. Trade is the one primary, as on every coin sheet.
 */
export function PositionSheet({ coin, open, onClose, onClosed, realized, share, sell }: Readonly<{
  coin: SheetCoin;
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
  return <CoinResultSheet
    title={`$${coin.symbol}`}
    mark={<CoinMark showInitial size={55} coin={{ key: coin.toneKey ?? coin.key, coinType: coin.coinType, symbol: coin.symbol, iconUrl: coin.logo ?? null }} />}
    label="Value"
    value={coin.value || NO_VALUE}
    result={<PositionGain coin={coin} />}
    facts={positionFacts(coin, realized)}
    lines={coin.received ? [{ key: "received", label: NEVER_BOUGHT, value: coin.received }] : undefined}
    share={share}
    actions={<>
      {sell}
      {coin.href ? <KitButtonLink block href={coin.href} variant="primary">Trade</KitButtonLink> : null}
    </>}
    open={open}
    onClose={onClose}
    onClosed={onClosed}
  />;
}
