import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { exactAtoms, exactText } from "@blast/core/web/exact-amount.ts";
import { servedUsd, shortDollars } from "@blast/core/lib/format.ts";
import { compactBalance, holderShare } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { StampFigures, StampLive } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";

const DUST = "<0.01%";

/** What a holder has now, in the stamp's columns; a holding under a basis point of supply reads `<0.01%`. */
export function holderFigures(holder: Pick<HomeHolderPosition, "share_bps" | "value_usd" | "balance">): StampFigures {
  const share = holder.share_bps === 0 ? DUST : holderShare(holder);
  return { share, value: holder.value_usd === null ? null : shortDollars(servedUsd(holder.value_usd, holder.balance)), muted: share === DUST };
}

/** An amount of tokens, as the holders list reads a balance: `12.4M`. */
export function stampAmount({ atoms, decimals }: Readonly<{ atoms: string; decimals: number }>): string {
  const amount = exactAtoms(atoms, decimals);
  return amount ? compactBalance(exactText(amount)) : "0";
}

/** A holding as it stands. */
export const HOLDS_NOW: StampLive = { text: "Holds now" };
