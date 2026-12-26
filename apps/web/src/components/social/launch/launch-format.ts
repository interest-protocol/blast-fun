import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { PoolPrice } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { LAUNCH_AMOUNT_DECIMALS, launchCreatorFeeRecipient, type LaunchDraft, type LaunchFigures } from "@blast/core/modules/social/launch/model.ts";
import { fieldNumber, NO_VALUE } from "@blast/core/web/format.ts";

export function creatorRecipientLabel(draft: LaunchDraft): string | null {
  const recipient = launchCreatorFeeRecipient(draft);
  if (recipient.kind === "address") return shortAddress(recipient.address);
  if (recipient.kind === "x") return `@${recipient.handle}`;
  return null;
}

export { compact } from "#web/components/blast-ui/blocks/launch/launch-format.ts";

/**
 * A typed amount in its quote: `4,800`, `0.0187`; `—` while empty. Every
 * place the draft stores (the field keeps no more), so the review never shows
 * a rounder amount than the launch submits.
 */
export function launchAmount(value: number): string {
  return value > 0 ? fieldNumber(value, LAUNCH_AMOUNT_DECIMALS) : NO_VALUE;
}


/**
 * The quote coin's symbol as amounts read (`SUI`, `USDC`). A coin the chain
 * admits before this build ships still has a name: the catalog's row, and
 * failing that the coin type's own struct name, shortened. Never an empty
 * label — a nameless row in a picker is a coin a creator cannot identify.
 */
export function quoteLabel(quoteType: string): string {
  const quote = createQuoteOf(quoteType);
  const known = quote ?? coreCoin(quoteType);
  const symbol = coinDisplay(quoteType, known?.symbol ?? "", known?.name ?? "").symbol;
  return symbol || structName(quoteType);
}

/** `0x…::lofi::LOFI` → `LOFI`, and an unreadable tag → its shortened address. */
function structName(coinType: string): string {
  const name = coinType.split("::").pop()?.trim();
  return name && /^[A-Za-z][\w]*$/.test(name) ? name : shortAddress(coinType);
}

/**
 * How the price moves from the curve's last trade into the pool, in whole percent; "Same" within half a percent. Both
 * market caps count the same coins, so they move as the price does. Null when it cannot be worked out.
 */
export function poolPrice(figures: Pick<LaunchFigures, "pool" | "terminal"> | null): PoolPrice | null {
  if (!figures) return null;
  const bps = Math.round((figures.pool / figures.terminal - 1) * 10_000);
  if (Math.abs(bps) < 50) return { price: "Same" };
  const lower = bps < 0;
  return { price: `${Math.round(Math.abs(bps) / 100)}% ${lower ? "lower" : "higher"}`, lower };
}
