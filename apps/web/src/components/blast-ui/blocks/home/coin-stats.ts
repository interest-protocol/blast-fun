import type { StatGlyph } from "./StatIcon.tsx";

/*
 * A coin's trader stats as the Home blocks draw them: one icon and one word each, in the order a
 * trader reads them. Every item is optional and absent means "nothing to show": a zero, an unknown
 * or a stat that does not apply draws no line at all (trader-arcade BULL-1).
 */

/** The stats, in the order the phone's Stats list and the List view's columns show them. */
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
}>;

export type CoinStats = Readonly<Partial<Record<StatKey, CoinStat>>>;

/** Who launched the coin, as the card's creator line draws it. */
export type CoinCreator = Readonly<{
  /** "@handle", else the Blast callsign, else the wallet shortened ("0x3f2a…9c1d"). */
  name: string;
  avatar: string | null;
  /** The full creator wallet, which the copy control writes when there is no name. */
  address?: string;
  /** False when `name` is the shortened wallet: the line then offers a copy control. */
  named?: boolean;
  /** X followers, short ("48K"); absent when unknown. */
  followers?: string;
  followersValue?: number;
  /** Earlier Blast launches: "4", or "4 · 1 grad"; absent when none. */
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

/** The stats that exist, in `STAT_KEYS` order. */
export function shownStats(stats: CoinStats | undefined, keys: readonly StatKey[] = STAT_KEYS): readonly (readonly [StatKey, CoinStat])[] {
  if (!stats) return [];
  return keys.flatMap((key) => {
    const stat = stats[key];
    return stat ? [[key, stat] as const] : [];
  });
}

/** The desktop card's four: busy, who holds it, the dev, and the money flow. */
export const CARD_STAT_KEYS: readonly StatKey[] = ["tx", "top10", "dev", "net"];

export type StatLine = Readonly<{ key: string; icon: StatGlyph; word: string; text: string; say: string; tone?: "up" | "down"; sold?: true }>;

/** The Stats list's lines, in the order a trader reads them; each one is left out when it has nothing to say. */
export function phoneStatLines(coin: Readonly<{ stats?: CoinStats; creator?: CoinCreator }>): readonly StatLine[] {
  const lines: StatLine[] = shownStats(coin.stats).map(([key, stat]) => ({ key, icon: key, word: STAT_WORD[key], ...stat }));
  const creator = coin.creator;
  if (creator?.followers) lines.push({ key: "followers", icon: "followers", word: "Followers", text: creator.followers, say: `${creator.followers} followers on X` });
  if (creator?.launches) lines.push({ key: "launches", icon: "launches", word: "Launches", text: creator.launches, say: `Earlier launches: ${creator.launches.replace("grad", "graduated")}` });
  return lines;
}
