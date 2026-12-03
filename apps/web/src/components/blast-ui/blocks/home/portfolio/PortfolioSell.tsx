"use client";

import { useEffect, useRef } from "react";

import { ChipGroup, type ChipOption } from "../../../kit/Chip.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";

/** How much of a coin to sell, as the board's four presets. */
export type PortfolioSellPct = 25 | 50 | 75 | 100;
export const SELL_PRESETS: readonly PortfolioSellPct[] = [25, 50, 75, 100];

/** A holding's open sell row: the pick, then the money line and the button. Every figure is already formatted. */
export type PortfolioSellView = Readonly<{
  /** The preset picked; null until one is (then only the presets show). */
  pct: PortfolioSellPct | null;
  /** "You sell 50% of your STONE for about $1,339 in SUI. Price can move 1% before it lands." */
  line: string | null;
  /** "Sell $1,339". */
  go: string;
  /** The sale is being signed or sent: the button stays put and reads "Selling". */
  busy: boolean;
}>;

const OPTIONS: readonly ChipOption<`${PortfolioSellPct}`>[] = SELL_PRESETS.map((pct) => ({ value: `${pct}`, label: `${pct}%` }));

/**
 * The board's sell row under a holding (`.pf-sx`): 25 / 50 / 75 / 100 %, then what you get and
 * one press. The first preset takes focus when the row opens, as the board's does.
 */
export function PortfolioSell({ name, sell, onPct, onGo }: Readonly<{
  name: string;
  sell: PortfolioSellView;
  onPct: (pct: PortfolioSellPct) => void;
  onGo: () => void;
}>) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    row.current?.querySelector<HTMLElement>(".k-chip")?.focus();
  }, []);
  return (
    <div className="pf-sx" ref={row}>
      <ChipGroup aria-label={`How much ${name} to sell`} className="pf-ps" num
        onValueChange={(value) => onPct(Number(value) as PortfolioSellPct)} options={OPTIONS} value={sell.pct === null ? "" as `${PortfolioSellPct}` : `${sell.pct}`} />
      {sell.pct !== null && sell.line ? (
        <>
          <p className="pf-line">{sell.line}</p>
          <KitButton className="pf-go" onClick={onGo} size="sm" status={sell.busy ? "busy" : undefined} variant="primary">
            {sell.busy ? "Selling" : sell.go}
          </KitButton>
        </>
      ) : null}
    </div>
  );
}
