import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { PoolPrice } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { LAUNCH_AMOUNT_DECIMALS, launchCreatorFeeRecipient, pct, type LaunchDraft, type LaunchFigures } from "@blast/core/modules/social/launch/model.ts";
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
 * A share the curve projects (sold, unsold), in whole percent: `39%`. Shares
 * the creator or the contracts set keep `pct`, which reads them as set.
 */
export function share(bps: number): string {
  return `${Math.round(bps / 100)}%`;
}

/** The pool opens within half a percent of the curve's last price: one figure says both (TS-2). */
export function poolOpensAtGraduation(pool: number, terminal: number): boolean {
  return Math.abs(Math.round((pool / terminal - 1) * 10_000)) < 50;
}

/**
 * How the price moves from the curve's last trade into the pool, and why the market cap can fall more than that:
 * unsold tokens leave the supply at graduation, burned or locked. Null when it cannot be worked out.
 */
export function poolPrice(figures: Pick<LaunchFigures, "poolAtCurveSupply" | "terminal"> | null, unsoldBps: number, burnable: boolean): PoolPrice | null {
  if (!figures) return null;
  const { poolAtCurveSupply: pool, terminal } = figures;
  const gap = share(Math.abs(Math.round((pool / terminal - 1) * 10_000)));
  const same = poolOpensAtGraduation(pool, terminal);
  const lower = !same && pool < terminal;
  const price = same ? "Same" : `${gap} ${lower ? "lower" : "higher"}`;
  if (unsoldBps === 0) return { price, lower };
  const gone = burnable ? "burned" : "locked";
  const why = same
    ? `Unsold tokens are ${gone} at graduation, so the market cap drops while the price stays the same.`
    : `The pool opens ${gap} ${lower ? "below" : "above"} the last curve price, and unsold tokens are ${gone}, which lowers the market cap.`;
  return { price, lower, supply: `${unsoldBps < 50 ? pct(unsoldBps) : share(unsoldBps)} ${gone}`, why };
}
