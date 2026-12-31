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
function yourTotal({ coins, hidden, holdingsMessage, state }: Pick<Portfolio, "coins" | "hidden" | "holdingsMessage" | "state">): Pick<NonNullable<SidePanelsProps["coins"]>, "total" | "note"> {
  const worths = coins?.filter((coin) => !smallHolding(coin)).map(heldUsd) ?? [];
  const known = worths.filter((usd) => usd !== null);
  if (!known.length) return { total: null, note: null };
  const outdated = Boolean(holdingsMessage) || (state.status === "ready" && state.summary.outdated === true);
  return {
    total: hidden ? HIDDEN_AMOUNT : cents(known.reduce((sum, usd) => sum + usd, 0)),
    note: totalNote({ outdated, hasUnpricedAssets: known.length < worths.length }),
  };
}

/** What the viewer holds, as Home's side lists it; undefined for a visitor. */
export function yourCoins(portfolio: Pick<Portfolio, "coins" | "desktop" | "hidden" | "holdingsMessage" | "state" | "toggle">, guest: boolean): SidePanelsProps["coins"] {
  const { coins, desktop, holdingsMessage, state } = portfolio;
  // A failed read says so in the header and in the portfolio. Here Live takes the room.
  if (guest || state.status === "unavailable" || (holdingsMessage && !coins)) return undefined;
  // Cash is not a coin you picked, and it has no buy of its own (`DesktopPortfolioCoin.buy`).
  const rows = coins && desktop?.coins ? desktop.coins.filter(({ buy, dust }) => buy && !dust) : null;
  return {
    rows: rows && rows.slice(0, COINS_SHOWN).map(sideCoin), ...yourTotal(portfolio),
    more: Math.max(0, (rows?.length ?? 0) - COINS_SHOWN), onMore: portfolio.toggle,
  };
}
