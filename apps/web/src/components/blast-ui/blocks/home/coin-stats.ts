import type { StatGlyph } from "./StatIcon.tsx";

/*
 * A coin's trader stats as the Home blocks draw them: one icon and one word each, in the order a
 * trader reads them. Every item is optional and absent means "nothing to show": an unknown or a
 * stat that does not apply draws no line at all (trader-arcade BULL-1), and neither does a share
 * that floors to zero (`zero`). A card's fixed stat cells are the exception: they draw a measured
 * zero as "0%", because an empty cell in a labelled grid reads as broken rather than as nothing.
 */

/** The stats, in the order the phone's Stats list shows them. */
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
  bundled: "Bundled",
  liq: "Liq",
  fees: "Fees",
  pros: "Pros",
};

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
  /** A held holder share from before the live feed stopped: the item says "old" beside it. */
  old?: true;
  /**
   * No figure, for a known reason: the coin has no dev wallet, its holders are not tracked, nothing
   * traded. Drawn as nothing (the List and the card keep the cell empty), the reason spoken and in a
   * hover title (design system, "Missing optional metrics"). `text` is empty; a sort skips it.
   */
  none?: true;
  /**
   * A measured share that floors to zero. The card's fixed stat cells draw it as "0%", since an
   * empty cell there reads as broken; a list of lines leaves it out, because a zero line adds
   * nothing (trader-arcade BULL-1). A sort still compares it: it ranks under every real share.
   */
  zero?: true;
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
 * A share of supply from basis points, short. Nothing for nothing: zero, negative or unknown is
 * null. A share under 0.1% reads "<0.1%", never "0%"; under 10% keeps one decimal ("4.5%"); the
 * rest is whole. Floored, so 99.96% never reads as a full 100%.
 */
export function shareText(bps: number | null | undefined): string | null {
  if (bps == null || !Number.isFinite(bps) || bps <= 0) return null;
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
 * The card's four, which are also the List view's four stat columns: busy, money flow, who holds
 * it, and the dev. The List carries only these by decision (proposal PR 5, 2026-12-08): all eight
 * stats do not fit beside the table's own columns at 1280 px.
 */
export const CARD_STAT_KEYS = ["tx", "net", "top10", "dev"] as const satisfies readonly StatKey[];
export type CardStatKey = (typeof CARD_STAT_KEYS)[number];

/** The phone Stats list: every stat, less Liq when the card's activity line already shows the pool's. */
const PHONE_STAT_KEYS: readonly StatKey[] = STAT_KEYS.filter((key) => key !== "liq");

export type StatLine = Readonly<{ key: string; icon: StatGlyph; word: string; text: string; say: string; tone?: "up" | "down"; sold?: true; old?: true }>;

/** The Stats list's lines, in the order a trader reads them; each one is left out when it has nothing to say. */
export function phoneStatLines(coin: Readonly<{ stats?: CoinStats; creator?: CoinCreator; activity?: Readonly<{ liquidity?: unknown }> }>): readonly StatLine[] {
  // A bonding coin's curve liquidity is only in its stats: keep it unless the activity line shows a pool's.
  const keys = coin.activity?.liquidity ? PHONE_STAT_KEYS : STAT_KEYS;
  const lines: StatLine[] = shownStats(coin.stats, keys).map(([key, stat]) => ({ key, icon: key, word: STAT_WORD[key], ...stat }));
  // The creator's two facts are already words ("48K followers", "4 launches · 1 graduated"), so they need no label.
  const creator = coin.creator;
  if (creator?.followers) lines.push({ key: "followers", icon: "followers", word: "", text: creator.followers, say: `${creator.followers} on X` });
  if (creator?.launches) lines.push({ key: "launches", icon: "launches", word: "", text: creator.launches, say: `Earlier launches: ${creator.launches}` });
  return lines;
}
