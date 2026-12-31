import { atLeastPow10, exactDecimal, fixedExact, shortFloorExact } from "@blast/core/lib/exact-amount.ts";
import { servedText, shortQty, signPct } from "@blast/core/web/format.ts";
import { holderAddress } from "./holder-address.ts";

import { readableUsd } from "#web/lib/market-format.ts";
import { HIGH_HOLDER_BPS } from "./coin-risk-card.ts";
import type { HolderService } from "./service-wallets.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

/** What List and Map say until a coin's holders have all been read once. It names no time: a count can wait its turn. */
export const COUNTING_HOLDERS = "Still counting this coin’s holders";

export function compactBalance(amount: string) {
  const value = exactDecimal(amount.replaceAll(",", ""));
  if (!value) return amount;
  if (atLeastPow10(value, 3)) return shortFloorExact(value);
  if (value.n > BigInt(0) && !atLeastPow10(value, -2)) return fixedExact(value, 2) === "0.00" ? "≈0" : "<0.01";
  return fixedExact(value, 2, "floor").replace(/\.?0{1,2}$/, "");
}

export type MarketCapSupply = Readonly<{ atoms: bigint | string; decimals: number }>;

/** A counted holder where only their holding is shown: beside their words, and on the map. */
export type HolderRow = Readonly<{
  /** The account's callsign, or the wallet address. Stable across reads and pages. */
  key: string;
  rank: number;
  name: string;
  /** Only the wallet the read itself names, and the account's own page. */
  address: string | null;
  path: string | null;
  avatar: string | null;
  share: string | null;
  value: string | null;
  profit: Profit | null;
  /** Set when blast-infra lists the wallet as a service: Blast's own, a burn address, a router. */
  service: HolderService | null;
}>;

export type Profit = Readonly<{ text: string; direction: "up" | "down" | "flat" }>;

/**
 * What the holder is up or down on this coin, signed, as a percentage of what they paid.
 *
 * The board reads a percentage in this column, not dollars (`pct(up)`, Coin.dc.html): the row
 * beside it already says what the stake is worth, and one short token is what fits a 78px column
 * on one line, so no row grows a second line when a big win lands and the tape stays level.
 *
 * A loss renders in full and in red. The arcade voice is how we talk, not a reason to hide
 * someone's loss from them (Jose, 2026-12-11), so nothing here softens, abbreviates or drops a
 * negative that it would have shown as a gain.
 */
export function holderProfit(multiple: string | null, pnlUsd: string | null, basisUsd: string | null): Profit | null {
  const change = holderChange(multiple, pnlUsd, basisUsd);
  if (change === null) return null;
  const percent = change * 100;
  if (percent === 0) return { text: "0%", direction: "flat" };
  if (Math.abs(percent) < 0.05) return percent > 0
    ? { text: "+<0.1%", direction: "up" }
    : { text: "−<0.1%", direction: "down" };
  const direction = percent > 0 ? "up" : "down";
  /*
   * `signPct` is how every signed percentage in the app reads, so this column reads like the rest
   * of them. Past 10x it stops being one: "+823,045,110%" is a figure nobody takes in, and it runs
   * out of a 78px column and into adjacent figures. A win that big reads as the multiple a
   * trader says out loud, compacted the way every other big number here is.
   *
   * Unsigned, because a multiple is a count and not a change: the app writes `4.2x` everywhere
   * else, and `+10x` reads as eleven times to anybody who reads the plus. The direction is still
   * carried -- by the colour and by `direction`, which is what the row is coloured from.
   */
  const text = change + 1 >= 10 ? `${shortQty(change + 1)}\u00d7` : signPct(percent);
  return { text, direction };
}

/**
 * The change on what they paid, as a fraction of it. `pnl_multiple` answers it outright; a read
 * that gives only the two amounts answers it from those, and one that gives neither answers it
 * not at all. Nothing here divides by a basis of zero to make a number.
 */
function holderChange(multiple: string | null, pnlUsd: string | null, basisUsd: string | null): number | null {
  if (multiple !== null) {
    const times = Number(multiple);
    if (Number.isFinite(times) && times >= 0) return times - 1;
  }
  if (pnlUsd === null || basisUsd === null) return null;
  const pnl = Number(pnlUsd);
  const basis = Number(basisUsd);
  if (!Number.isFinite(pnl) || !Number.isFinite(basis) || basis <= 0) return null;
  return pnl / basis;
}

function holderWho({ actor, holder_wallet }: HomeHolderPosition) {
  if (actor.type === "account") return { key: actor.callsign, avatar: actor.avatar_url, name: actor.display_name ?? `@${actor.callsign}`, address: holder_wallet ?? null, path: actor.path };
  // Older reads may abbreviate unrelated vanity wallets as 0x0000…0000.
  return { key: actor.address, avatar: null, name: holderAddress(actor.address, actor.short), address: actor.address, path: null };
}

type Viewer = Readonly<{ status: string; account: Readonly<{ callsign: string; wallets: readonly Readonly<{ address: string }>[] }> | null }>;

/**
 * Who the viewer is in a public list: their callsign and each of their wallets, nobody when signed out, and null
 * while we cannot tell, as their account is still being read or its read failed.
 */
export type OwnKeys = ReadonlySet<string> | null;

export function ownKeys(viewer: Viewer | null): OwnKeys {
  if (viewer?.account) return new Set([viewer.account.callsign, ...viewer.account.wallets.map(({ address }) => address)]);
  return !viewer || viewer.status === "signed_out" ? new Set() : null;
}

/** Whether a callsign or wallet is the viewer's own, or may be while we cannot tell. A list with no viewer owns nothing. */
export function mayBeOwn(own: OwnKeys | undefined, key: string): boolean {
  return own === null || !!own?.has(key);
}

/** A positive holding below one basis point floors to zero in the snapshot. */
export function holderShare({ share_bps: bps }: Pick<HomeHolderPosition, "share_bps">): string | null {
  if (bps === null || !Number.isFinite(bps) || bps < 0) return null;
  if (bps === 0) return "≈0%";
  // A holder just above 10% triggers High. Show the hundredths that cross the line.
  if (bps < 10 || (bps >= HIGH_HOLDER_BPS && bps < 1_010)) return (bps / 100).toFixed(2) + "%";
  // Keep the same floored tenth as Largest holder, even above 10%.
  return (Math.floor(bps / 10) / 10) + "%";
}

export function holderRows(holders: readonly HomeHolderPosition[]): readonly HolderRow[] {
  return holders.map((holder, index) => ({
    ...holderWho(holder),
    rank: index + 1,
    share: holderShare(holder),
    value: holder.value_usd === null ? null : servedText(holder.value_usd, holder.balance, readableUsd(holder.value_usd)),
    profit: holder.basis_complete ? holderProfit(holder.pnl_multiple, holder.pnl_usd, holder.basis_usd) : null,
    service: holder.service ?? null,
  }));
}
