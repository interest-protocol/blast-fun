import type { ThesisAction } from "../../coin/ThesisPost.tsx";
import { bondingPaint } from "#web/components/blast-ui/artwork-colors.ts";

import type { TileTone } from "../../../kit/Tile.tsx";
import { coinWords, type PostCoin, type PostView } from "./post.ts";

/** A tile takes only the four tile tints; a buyer tint falls back to the key's own. */
export function tileTint(tone: PostView["author"]["tone"]): TileTone | undefined {
  return tone === "violet" || tone === "cyan" || tone === "warn" || tone === "neutral" ? tone : undefined;
}

/** "Nova Fox · 4m": the handle is a secondary fact, shown once the post is open. */
export function postMeta(post: Pick<PostView, "author" | "ago" | "open">): string {
  return post.open && post.author.handle ? `${post.author.handle} · ${post.ago}` : post.ago;
}

/** The well's spoken name, in the order it is seen: the ticker, the name, the figures, the curve. */
export function wellWords(coin: PostCoin): string {
  const words = coinWords(coin, "phone", true);
  return coin.curve === null ? words : `${words}, presale ${Math.floor(coin.curve)}% filled`;
}

/**
 * The board's curve colour: pink deepening as the curve fills, gold from 90%.
 * Exported for the tests and the examples.
 */
export function curveColor(percent: number): string {
  if (percent >= 90) return "var(--bonding-gold)";
  return bondingPaint(percent, "post");
}

/** What the author did, as the thesis's action line; null when the thesis is words alone. */
export function thesisAction(post: Pick<PostView, "head" | "headKind" | "multiple">): ThesisAction | null {
  if (!post.head) return null;
  const gain = post.multiple === null ? null : Number.parseFloat(post.multiple);
  const badgeTone = gain === null || Number.isNaN(gain) ? undefined : gain >= 1 ? "up" : "down";
  return { text: post.head, tone: post.headKind === "up" || post.headKind === "down" ? post.headKind : "", badge: post.multiple, badgeTone };
}
