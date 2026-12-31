import { cents, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { DesktopPortfolioCoin } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import type { SideCoin, SidePanelsProps } from "#web/components/blast-ui/blocks/home/desktop/SidePanels.tsx";
import { totalNote } from "#web/components/blast-ui/portfolio.ts";

import { heldUsd, smallHolding } from "../portfolio/portfolio-model.ts";
import type { Portfolio } from "../portfolio/use-portfolio.tsx";

/** The most coins the panel lists, so Live keeps most of the side. The rest are one press away. */
const COINS_SHOWN = 5;

const sideCoin = ({ key, symbol, logo, toneKey, href, value, gain }: DesktopPortfolioCoin): SideCoin => ({
  key, symbol, logo, toneKey, href, value, gain: gain && { amount: gain.amount, dir: gain.dir },
});

/** What the coins add up to, and why that is not the whole of it. Coins that all lack a price have no total: it is unknown, not zero. */
export function coinsTotal({ coins, holdingsCurrent, holdingsMessage, state }: Pick<Portfolio, "coins" | "holdingsCurrent" | "holdingsMessage" | "state">): Readonly<{ usd: number | null; note: string | null }> {
  const worths = coins?.filter((coin) => !smallHolding(coin)).map(heldUsd) ?? [];
  const known = worths.filter((usd) => usd !== null);
  if (worths.length && !known.length) return { usd: null, note: null };
  const outdated = !holdingsCurrent || Boolean(holdingsMessage) || (state.status === "ready" && state.summary.outdated === true);
  return { usd: known.reduce((sum, usd) => sum + usd, 0), note: totalNote({ outdated, hasUnpricedAssets: known.length < worths.length }) };
}

/** What the viewer holds, as Home's side lists it; undefined for a visitor. */
export function yourCoins(portfolio: Pick<Portfolio, "coins" | "desktop" | "hidden" | "holdingsCurrent" | "holdingsMessage" | "state" | "toggle">, guest: boolean): SidePanelsProps["coins"] {
  const { coins, desktop, hidden, holdingsMessage, state } = portfolio;
  // A failed read says so in the header and in the portfolio. Here Live takes the room.
  if (guest || state.status === "unavailable" || (holdingsMessage && !coins)) return undefined;
  // Cash is not a coin you picked, and it has no buy of its own (`DesktopPortfolioCoin.buy`).
  const rows = coins && desktop?.coins ? desktop.coins.filter(({ buy, dust }) => buy && !dust) : null;
  const { usd, note } = coinsTotal(portfolio);
  return {
    rows: rows && rows.slice(0, COINS_SHOWN).map(sideCoin),
    total: usd === null ? null : hidden ? HIDDEN_AMOUNT : cents(usd), note,
    more: Math.max(0, (rows?.length ?? 0) - COINS_SHOWN), onMore: portfolio.toggle,
  };
}
