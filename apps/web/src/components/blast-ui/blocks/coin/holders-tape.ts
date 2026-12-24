import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { LabelReasons } from "@blast/core/modules/launchpad-contract/label-reasons.ts";
import type { SmartMoneyScore } from "@blast/core/modules/social/contracts/smart-money.ts";
import type { PublicPost, ThesisStance } from "@blast/core/modules/launchpad-social/post-contract.ts";
import { atLeastPow10, exactDecimal, fixedExact, shortFloorExact } from "@blast/core/lib/exact-amount.ts";
import { servedText, shortQty, signPct } from "@blast/core/web/format.ts";
import { holderAddress } from "./holder-address.ts";
import { marketCapRate } from "@blast/core/modules/social/prices/valuation.ts";

import { readableUsd } from "#web/lib/market-format.ts";
import { HIGH_HOLDER_BPS } from "./coin-risk-card.ts";
import type { HolderService } from "./service-wallets.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import type { SocialMeAccount } from "@blast/core/web/contracts/me.ts";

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

export type HolderRow = Readonly<{
  /** The row's key: the account's callsign, or the wallet address. Stable across reads and pages. */
  key: string;
  rank: number;
  name: string;
  avatar: string | null;
  /** Only the public wallet known to hold this position. Never infer one from a callsign. */
  address: string | null;
  /** `/@callsign`, or null for a wallet with no account. */
  path: string | null;
  verified: boolean;
  share: string | null;
  concentrated: boolean;
  value: string | null;
  /** Verified average fill price × the circulating supply used on the chart. */
  averageEntry: string | null;
  /** Its buys are known and there are none: every token was sent to this wallet, so it has no average. */
  neverBought: boolean;
  profit: Profit | null;
  /** Set when blast-infra lists the wallet as a service (Blast's own, a burn address, a router): the row is tagged. */
  service: HolderService | null;
}>;

export type Profit = Readonly<{ text: string; direction: "up" | "down" | "flat" }>;

export type HolderTag = "smart-money" | "whale" | "sniper";
/** When the wallet last earned a tag (0 for a standing one such as Smart Money) and the engine's reasons then. */
export type HolderTagSeen = Readonly<{ at: number; reasons?: LabelReasons }>;

/** Positive evidence only. A trade label describes that trade, never today's wallet balance. The latest trade explains it. */
export function holderTags(scores: readonly Pick<SmartMoneyScore, "wallet" | "smart">[] = [], trades: readonly Pick<ActivityRow, "actor" | "labels" | "labelReasons" | "timestampMs">[] = []) {
  const tags = new Map<string, Map<HolderTag, HolderTagSeen>>();
  function add(address: string, tag: HolderTag, at = 0, reasons?: LabelReasons) {
    const group = tags.get(address) ?? new Map<HolderTag, HolderTagSeen>();
    const seen = group.get(tag);
    if (!seen || at > seen.at || (at === seen.at && reasons && !seen.reasons)) group.set(tag, reasons ? { at, reasons } : { at });
    tags.set(address, group);
  }
  for (const score of scores) if (score.smart === true && score.wallet) add(score.wallet, "smart-money");
  for (const { actor, labels, labelReasons, timestampMs } of trades) {
    if (actor && labels?.includes("whale")) add(actor, "whale", timestampMs, labelReasons);
    if (actor && labels?.includes("sniper")) add(actor, "sniper", timestampMs, labelReasons);
  }
  return tags;
}

export type HolderThesis = Readonly<{ id: string; stance: ThesisStance; text: string }>;

/** The public feed is newest first. Only the author's own disclosed wallet can identify a row. */
export function holderTheses(posts: readonly PublicPost[]) {
  const matches = new Map<string, HolderThesis>();
  for (const post of posts) {
    const wallet = post.disclosure.walletAddress;
    if (!wallet || matches.has(wallet) || post.kind === "creator_update" || !post.stance || !post.body.trim()) continue;
    matches.set(wallet, { id: post.id, stance: post.stance, text: post.body });
  }
  return matches;
}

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

/** The holder's name on screen, and the full address to copy when the name is a shortened one. */
function holderWho({ actor, holder_wallet }: HomeHolderPosition, names?: ReadonlyMap<string, string>, stale?: boolean) {
  if (actor.type === "account") {
    const address = stale ? null : holder_wallet ?? null;
    return {
      key: actor.callsign,
      avatar: actor.avatar_url,
      name: (address && names?.get(address)) ?? actor.display_name ?? `@${actor.callsign}`,
      address,
      path: actor.path,
      verified: actor.verified,
    };
  }
  // Older reads may abbreviate unrelated vanity wallets as 0x0000…0000.
  const label = holderAddress(actor.address, actor.short);
  return {
    key: actor.address,
    avatar: null,
    name: names?.get(actor.address) ?? label,
    address: actor.address,
    path: null,
    verified: false,
  };
}

/**
 * The viewer's own wallets read as the viewer's name. The holders read names an account only when it shares its
 * portfolio, so an owner who does not would otherwise find their own position under a bare address. Only the
 * signed-in account's own list decides this, in this browser; nothing here names anyone else's wallet. Its
 * addresses are canonical, as the read's are, so they compare raw.
 */
export function withOwnNames(names: ReadonlyMap<string, string>, account: Pick<SocialMeAccount, "callsign" | "display_name" | "wallets"> | null | undefined): ReadonlyMap<string, string> {
  if (!account?.wallets.length) return names;
  const own = account.display_name ?? `@${account.callsign}`;
  const named = new Map(names);
  for (const { address } of account.wallets) named.set(address, own);
  return named;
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

export function isOwnRow(own: OwnKeys | undefined, actor: HomeHolderPosition["actor"]): boolean {
  return mayBeOwn(own, actor.type === "account" ? actor.callsign : actor.address);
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

/** Only a signed return belongs beside the position. Supply stays in the balance inspector. */
export function holderPosition(row: Pick<HolderRow, "value" | "profit">, quantity: string) {
  return {
    primary: row.value ?? quantity,
    secondary: row.profit?.text ?? null,
  };
}

export function holderRows(holders: readonly HomeHolderPosition[], supply: MarketCapSupply | null | undefined, names?: ReadonlyMap<string, string>, stale = false): readonly HolderRow[] {
  function entryCap(price: string | null | undefined) {
    const cap = marketCapRate(price, supply?.atoms, supply?.decimals);
    return cap ? readableUsd(cap) : null;
  }
  return holders.map((holder, index) => ({
    ...holderWho(holder, names, stale),
    rank: index + 1,
    share: holderShare(holder),
    // A service wallet (a burn address, Blast's own) is no concentration risk: it is tagged, not warned about.
    concentrated: !holder.service && (holder.share_bps ?? 0) >= HIGH_HOLDER_BPS,
    value: holder.value_usd === null ? null : servedText(holder.value_usd, holder.balance, readableUsd(holder.value_usd)),
    averageEntry: entryCap(holder.average_buy_usd),
    neverBought: holder.bought_usd != null && holder.first_buy_ms === null,
    profit: holder.basis_complete ? holderProfit(holder.pnl_multiple, holder.pnl_usd, holder.basis_usd) : null,
    service: holder.service ?? null,
  }));
}

export type TapeColumns = Readonly<{ entry: boolean; profit: boolean }>;

/** Keep numeric columns stable across refreshes even if an individual basis disappears. */
export function settledColumns(settled: TapeColumns, answered: TapeColumns): TapeColumns {
  return {
    entry: settled.entry || answered.entry,
    profit: settled.profit || answered.profit,
  };
}

/** Whether two sets name the same columns, so state is only written when the set really widened. */
export function sameColumns(one: TapeColumns, other: TapeColumns): boolean {
  return one.entry === other.entry && one.profit === other.profit;
}

export function tapeColumns(rows: readonly HolderRow[]): TapeColumns {
  /*
   * Each column answers for itself, from the figures the rows actually carry.
   *
   * These two used to stand or fall together, because both were the cost basis answered twice and
   * both were gated on the same `basis_complete`. Bought at now needs a second thing -- the supply,
   * because it is a market cap and not a price per coin -- so they can part: a page with the basis
   * and no supply has a profit for every holder and a cap for none. Coupled, that drew the heading
   * "Bought at" over eight dashes, which is the exact fault this function exists to prevent.
   *
   * Profit is self-contained and so cannot be the one that goes missing; the reverse pairing, a cap
   * with no profit, cannot happen, because both still need the basis before either needs anything
   * else.
   */
  return {
    entry: rows.some((row) => row.averageEntry !== null),
    profit: rows.some((row) => row.profit !== null),
  };
}
