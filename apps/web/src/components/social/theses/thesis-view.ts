import { ago, multiple, px, short } from "@blast/core/lib/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { ThesisCard, ThesisPosition, ThesisPosted } from "@blast/core/web/contracts/coin-theses.ts";
import type { PostedThesisView, ThesisHold, ThesisResult } from "#web/components/blast-ui/blocks/coin/PostedThesis.tsx";
import { changeText } from "../app-home/app-home-model.ts";
import { presaleHref } from "../feed-ui/shell-bridge-model.ts";

/** A coin's live price and market cap, in dollars. */
export type CoinFigures = Readonly<{ priceUsd: string | null; marketCapUsd: string | null }>;

/** The page of a thesis's coin. */
export function thesisCoinHref({ presale_id, coin_type }: ThesisCard["coin"]): string {
  return presale_id === null ? coinPagePath(coin_type) : presaleHref(presale_id);
}

/** What the coin's price did from `from` to `to`: "3.4×" from twice the price on, else "+18.4%" or "−62.1%". Null when either is unknown. */
export function resultOf(from: string | null, to: string | null): ThesisResult | null {
  const [start, end] = [Number(from), Number(to)];
  if (!(start > 0) || !(end > 0)) return null;
  const times = end / start;
  if (times >= 100) return { text: `${Math.round(times).toLocaleString("en-US")}×`, tone: "up" };
  if (times >= 2) return { text: multiple(times), tone: "up" };
  const bps = Math.round((times - 1) * 10_000);
  return { text: changeText(bps), tone: bps === 0 ? null : bps > 0 ? "up" : "down" };
}

/** "sold 2h later at +80.2%": when the last known sale was, and what the coin had done by then. */
function soldWords({ sold_at_ms: at, sold_price_usd: price }: ThesisPosition, card: ThesisCard): string {
  if (at == null) return "sold";
  const after = ago(card.created_at_ms, at);
  const result = resultOf(card.posted.price_usd, price ?? null);
  return `sold ${after === "now" ? "right after" : `${after} later`}${result ? ` at ${result.text}` : ""}`;
}

/** What the author did with the coin since the post, in a few words; null when they share no position. */
export function holdOf(card: ThesisCard): ThesisHold | null {
  const { position } = card;
  switch (position?.state) {
    case "holds": return { text: "still holds", tone: "up" };
    case "added": return { text: `added ${position.pct}%`, tone: "up" };
    case "sold_part": return { text: `sold ${position.pct}%` };
    case "sold": return { text: soldWords(position, card) };
    case "moved": return { text: "moved the coins" };
    case "left": return { text: "no longer holds" };
    default: return null;
  }
}

/** The coin at the post and now, in the same measure: its market cap, or its price when either cap is unknown. */
function valuesOf({ posted }: ThesisCard, now: CoinFigures): Pick<PostedThesisView, "from" | "to"> {
  const caps = [Number(posted.market_cap_usd), Number(now.marketCapUsd)] as const;
  if (caps.every((cap) => cap > 0)) return { from: short(caps[0]), to: short(caps[1]) };
  const priced = (price: string | null) => (Number(price) > 0 ? px(Number(price)) : null);
  return { from: priced(posted.price_usd), to: priced(now.priceUsd) };
}

/** A thesis as its card draws it. `live` is the coin's live figures; without them, the ones the thesis was read with. */
export function postedThesisView(card: ThesisCard, live: CoinFigures | undefined, nowMs: number): PostedThesisView {
  const now = live?.priceUsd ? live : { priceUsd: card.coin.price_usd, marketCapUsd: card.coin.market_cap_usd };
  return {
    id: card.thesis_id,
    symbol: card.coin.symbol,
    text: card.text,
    ago: ago(card.created_at_ms, nowMs),
    hold: holdOf(card),
    result: resultOf(card.posted.price_usd, now.priceUsd),
    ...valuesOf(card, now),
  };
}

/** The newest-first list with the viewer's own post on top until a page has it: pages are up to 10 s old. */
export function withPosted(theses: readonly ThesisCard[], posted: ThesisPosted["thesis"] | undefined): readonly ThesisCard[] {
  const newest = theses[0];
  if (!posted || theses.some((thesis) => thesis.thesis_id === posted.thesis_id)) return theses;
  return newest && newest.created_at_ms >= posted.created_at_ms ? theses : [posted, ...theses];
}
