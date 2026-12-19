/*
 * A coin's trader stats as the Home blocks draw them: one icon and one word each, in the order a
 * trader reads them. Every item is optional and absent means "nothing to show": an unknown or a
 * stat that does not apply draws no line at all (trader-arcade BULL-1), and neither does a share
 * that floors to zero (`zero`). A card's fixed stat cells are the exception: they draw a measured
 * zero as "0%", because an empty cell in a labelled grid reads as broken rather than as nothing.
 */
import { FROM_SNIPER } from "../coin/wallet-tags.ts";

/** The stats, in display order. */
export const STAT_KEYS = ["tx", "net", "top10", "dev", "snipers", "insiders", "bundled", "liq", "fees", "pros"] as const;
export type StatKey = (typeof STAT_KEYS)[number];

/** The word beside each stat's icon. */
export const STAT_WORD: Readonly<Record<StatKey, string>> = {
  tx: "TX",
  net: "Net",
  top10: "Top 10",
  dev: "Dev",
  snipers: "Snipers",
  insiders: "Insiders",
  bundled: FROM_SNIPER.name,
  liq: "Liq",
  fees: "Fees",
  pros: "Pros",
};

/**
 * Top 10 when it leaves out the wallets blast-infra lists as services (`top10_excludes_services`).
 * A label with room states the rule and its explanation names them; a compact cell (Home's card, the
 * List, the dock's cause) keeps "Top 10" and carries the rule in its spoken words and hover title.
 */
export const TOP10_SERVICES_WORD = "Top 10 excl. service wallets";
export const TOP10_NOTE = "Share of supply held by the ten largest holders";
export const TOP10_SERVICES_NOTE = "Ten largest holders’ share, leaving out Blast, burn, router, exchange, bridge, gas station and payout wallets";

/** A stat's label where the row has room for the rule: Top 10 names what it leaves out. */
export function statLabel(key: StatKey, stat: Pick<CoinStat, "excludesServices"> | undefined): string {
  return key === "top10" && stat?.excludesServices ? TOP10_SERVICES_WORD : STAT_WORD[key];
}

export type CoinStat = Readonly<{
  /** As shown: "4.1K", "+$18K", "22%", "<0.1%". */
  text: string;
  /** The figure a sort compares (count, dollars or basis points). */
  value: number;
  /** What a screen reader hears for the item. */
  say: string;
  /** Net buy's colour; risk shares stay neutral. */
  tone?: "up" | "down";
  /** The dev wallet has sold: the item reads "Dev sold" in red, without a share. */
  sold?: true;
  /** With `sold`: what the dev still holds ("34%"), which the coin page's Checks write beside "sold". */
  held?: string;
  /** A held holder share from before the live feed stopped: the item says "old" beside it. */
  old?: true;
  /**
   * No figure, for a known reason: the coin has no dev wallet, its holders are not tracked, nothing
   * traded. Drawn as nothing (the List and the card keep the cell empty), the reason spoken and in a
   * hover title (design system, "Missing optional metrics"). `text` is empty; a sort skips it.
   */
  none?: true;
  /**
   * What a labelled row writes in place of the dash when `none` has a short, certain answer: a
   * sale's coin has "No dev wallet", which is a fact about the coin, not a figure still missing.
   */
  note?: string;
  /**
   * A measured share that floors to zero. The card's fixed stat cells draw it as "0%", since an
   * empty cell there reads as broken; a list of lines leaves it out, because a zero line adds
   * nothing (trader-arcade BULL-1). A sort still compares it: it ranks under every real share.
   */
  zero?: true;
  /** Top 10 only: the share leaves out service wallets (Blast's own, burn, routers, exchanges), so its label says so (`statLabel`). */
  excludesServices?: true;
}>;

export type CoinStats = Readonly<Partial<Record<StatKey, CoinStat>>>;

/** Who launched the coin, as the creator line draws it. */
export type CoinCreator = Readonly<{
  /** "@handle", else the Blast callsign, else the wallet shortened ("0x3f2a…9c1d"). */
  name: string;
  avatar: string | null;
  /** The full creator wallet, which the copy control writes when there is no name. */
  address?: string;
  /** False when `name` is the shortened wallet: the line then offers a copy control. */
  named?: boolean;
  /** True when the coin was launched for the X account `name` and that account has not claimed it: the line reads "for @handle". */
  madeFor?: boolean;
  /** X followers with their word ("48K followers", "1 follower"); absent when unknown or none. */
  followers?: string;
  /** Earlier Blast launches in words ("4 launches · 1 graduated", "1 launch"); absent when none. */
  launches?: string;
  /** The line as a screen reader hears it. */
  say?: string;
}>;

/**
 * A share of supply from basis points, short. A share under 0.1% reads "<0.1%", never "0%"; under
 * 10% keeps one decimal ("4.5%"); the rest is whole. Floored, so 99.96% never reads as a full 100%.
 *
 * An exact zero is a figure and is drawn. Nothing is drawn only for nothing: unknown, or a negative
 * share, which is not a quantity this can mean. Zero used to return null with them, so a coin with
 * no snipers drew no Snipers row at all -- and a blank reads as "we do not know", which is a
 * different and worse claim than "none". Zero snipers is good news a trader wants to see, and the
 * board bands it clean. This is the same figure on Home's Insiders and From sniper rows, which answer
 * it the same way for the same reason: one figure should not mean two things in two places.
 *
 * A floored zero is a different question and is not this function's. The holders read floors a
 * share, so `0` there means "under 0.01%", and `holders-tape.ts` says so before asking this.
 */
export function shareText(bps: number | null | undefined): string | null {
  if (bps == null || !Number.isFinite(bps) || bps < 0) return null;
  if (bps === 0) return "0%";
  if (bps < 10) return "<0.1%";
  if (bps < 1_000) {
    const tenths = Math.floor(bps / 10);
    return `${tenths % 10 === 0 ? tenths / 10 : (tenths / 10).toFixed(1)}%`;
  }
  return `${Math.floor(bps / 100)}%`;
}

/** The stats that exist, in `keys` order. */
export function shownStats(stats: CoinStats | undefined, keys: readonly StatKey[] = STAT_KEYS): readonly (readonly [StatKey, CoinStat])[] {
  if (!stats) return [];
  return keys.flatMap((key) => {
    const stat = stats[key];
    return stat && !stat.none && !stat.zero ? [[key, stat] as const] : [];
  });
}

/**
 * The desktop card's four, which are also the List view's four stat columns: busy, money flow, who holds
 * it, and the dev. The List carries only these by decision (proposal PR 5, 2026-12-08): all eight
 * stats do not fit beside the table's own columns at 1280 px.
 */
export const CARD_STAT_KEYS = ["tx", "net", "top10", "dev"] as const satisfies readonly StatKey[];
export type CardStatKey = (typeof CARD_STAT_KEYS)[number];
