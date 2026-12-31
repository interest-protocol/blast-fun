import { exactDecimal, exactText } from "@blast/core/lib/exact-amount.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { holderShare } from "./holders-tape.ts";
import type { Person } from "./PersonCell.tsx";
import type { HolderService } from "./service-wallets.ts";

/** What a wallet's last trade was to it. */
export type PersonAction = "buy" | "sell" | "first_buy" | "buy_more" | "buy_back" | "sell_part" | "sell_all";

/** One wallet in one coin. Whatever is not known is null, and never reads as zero. */
export type PersonRow = Person & Readonly<{
  key: string;
  /** Its place in the whole list; null when it has none there. */
  rank: number | null;
  /** One of the viewer's own wallets. */
  own?: boolean;
  service?: HolderService | null;
  /** `132.7K NOGAS`, whole: what the value stands for. */
  amount?: string | null;
  valueUsd: string | null;
  shareBps: number | null;
  /** Signed dollars, and the same over what it paid, in basis points. */
  profitUsd: string | null;
  profitBps: number | null;
  /** It holds coins and bought none: somebody sent them. */
  received: boolean;
  /** Not every coin that came or went is accounted for, so no figure over its whole history is given. */
  partial: boolean;
  boughtUsd: string | null;
  soldUsd: string | null;
  /** The coin's market cap at its average buy and sell. */
  buyCapUsd: string | null;
  sellCapUsd: string | null;
  heldSinceMs: number | null;
  /** How much of all it ever bought it still has. */
  heldBps: number | null;
  action: PersonAction | null;
  actionMs: number | null;
  /** What it did in the coin's latest swaps alone, where Blast has no older ones. */
  recent?: Readonly<{ volumeUsd: string; trades: number }>;
  /**
   * From when the wallet must have been somebody's for this row to carry their name. Left out: it is theirs now, which is
   * enough for what it holds. `launch`: the row tells what it did in the coin, too. `never`: nobody said whose those trades were.
   * `listed`: the list came with the names it may show, so a row without one is nobody's.
   */
  namedFrom?: "launch" | "never" | "listed";
  /** When the server last said the name that the row came with. */
  namedMs?: number;
  /** With `launch`: when the first thing told beside the name happened, where that may be before the coin's launch. */
  firstMs?: number;
  /** Wallets likely of the same owner, folded behind this one, and what they all hold together. */
  group?: Readonly<{ shareBps: number | null; others: readonly PersonRow[] }>;
}>;

export type PeopleSort = "value" | "share" | "profit" | "buy" | "held" | "lately" | "bought" | "sold";
export type SortOrder = "desc" | "asc";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const SPANS = [[365 * DAY, "y"], [30 * DAY, "mo"], [DAY, "d"], [HOUR, "h"], [MINUTE, "m"]] as const;

/** `8mo`, `1y`, `6d`, `12m`, `<1m`: how long, in one unit and never rounded up. */
export function spanText(ms: number): string {
  const [size, unit] = SPANS.find(([least]) => ms >= least) ?? [0, ""];
  return size ? Math.floor(ms / size) + unit : "<1m";
}

const LATELY: Readonly<Record<PersonAction, string>> = {
  buy: "Bought", sell: "Sold", first_buy: "First buy", buy_more: "Bought more", buy_back: "Bought back", sell_part: "Sold some", sell_all: "Sold all",
};
/** A wallet that did nothing for this long is not selling: that says more than its last trade. */
const QUIET_MS = 30 * DAY;
const WORDS = { y: "year", mo: "month" } as Readonly<Record<string, string>>;

/** The last thing it did, or that it has done nothing for a month. */
export function latelyText({ action, actionMs }: Pick<PersonRow, "action" | "actionMs">, now: number): string | null {
  if (actionMs === null || !now) return null;
  const since = Math.max(0, now - actionMs), span = spanText(since);
  if (since >= QUIET_MS) {
    const count = parseInt(span, 10);
    return `Not traded in ${count === 1 ? "a" : count} ${WORDS[span.replace(/\d+/, "")]}${count === 1 ? "" : "s"}`;
  }
  return `${action ? LATELY[action] : "Traded"} ${since < MINUTE ? "just now" : span + " ago"}`;
}

/** Half, to the nearest percent. */
export const isHalf = (bps: number) => bps >= 4_950 && bps < 5_050;

/** Whether a trader is still in: what is left of all it ever bought. */
export function stillHolds({ heldBps, received, valueUsd, action }: Pick<PersonRow, "heldBps" | "received" | "valueUsd" | "action">): string | null {
  // The older ranking knows what is left in dollars alone. Rounded to the cent, a zero is not said to be nothing.
  if (heldBps === null) return valueUsd === null ? null : "Holds " + dollars(valueUsd);
  // Coins also leave without a sale.
  if (heldBps <= 0) return received ? "Still holds" : action === "sell_all" ? "Sold all" : "Holds none";
  if (heldBps >= 10_000) return "Holds all";
  if (isHalf(heldBps)) return "Holds half";
  return heldBps < 100 ? "Holds under 1%" : `Holds ${Math.floor(heldBps / 100)}%`;
}

export type SignedText = Readonly<{ text: string; share: string | null; tone: "up" | "down" | undefined }>;

/** `+$9.8K` and `+78%`: the dollars lead. Past ten times what it paid, the share reads as the multiple a trader says aloud. */
export function profitText({ profitUsd, profitBps }: Pick<PersonRow, "profitUsd" | "profitBps">): SignedText | null {
  const move = exactDecimal(profitUsd?.replace(/^-/, ""));
  if (!profitUsd || !move) return null;
  if (!move.n) return { text: "$0", share: null, tone: undefined };
  const down = profitUsd.startsWith("-"), sign = down ? "−" : "+";
  return { text: sign + readableUsd(exactText(move)), share: profitBps === null ? null : shareText(Math.abs(profitBps), sign), tone: down ? "down" : "up" };
}

function shareText(bps: number, sign: string): string {
  if (bps < 10) return sign + "<0.1%";
  if (bps < 1_000) return `${sign}${Math.floor(bps / 10) / 10}%`;
  if (bps < 90_000) return `${sign}${Math.floor(bps / 100).toLocaleString("en-US")}%`;
  const times = Math.floor(bps / 10_000) + 1;
  return times < 1_000 ? `${times}×` : `${readableUsd(String(times)).slice(1)}×`;
}

export const supplyText = (row: Pick<PersonRow, "shareBps">) => holderShare({ share_bps: row.shareBps });
export const dollars = (usd: string | null) => usd === null ? null : readableUsd(usd);

/** Which figures this coin's data can answer. A column nobody can fill is not drawn. */
export type PeopleFacts = Readonly<{ profit: boolean; buy: boolean; held: boolean; lately: boolean }>;
export const ALL_FACTS: PeopleFacts = { profit: true, buy: true, held: true, lately: true };

export function factsOf(rows: readonly PersonRow[]): PeopleFacts {
  return {
    profit: rows.some(row => row.profitUsd !== null), buy: rows.some(row => row.buyCapUsd !== null),
    held: rows.some(row => row.heldSinceMs !== null), lately: rows.some(row => row.actionMs !== null),
  };
}

/** A column that was there once stays through a refresh that cannot fill it, so no figure moves sideways. */
export function widened(one: PeopleFacts, other: PeopleFacts): PeopleFacts {
  const both = { profit: one.profit || other.profit, buy: one.buy || other.buy, held: one.held || other.held, lately: one.lately || other.lately };
  return (Object.keys(both) as (keyof PeopleFacts)[]).every(key => both[key] === one[key]) ? one : both;
}

/** The words of each order, for the menu a narrow list has in place of column names. */
export const SORT_WORDS: Readonly<Record<PeopleSort, string>> = {
  value: "Value", share: "Supply", profit: "Profit", buy: "Average buy", held: "Held for", lately: "Last trade", bought: "Bought", sold: "Sold",
};
