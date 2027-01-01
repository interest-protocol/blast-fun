import { ago, atomsValue, multiple, px, short } from "@blast/core/lib/format.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { ThesisCard, ThesisHolding, ThesisPosition } from "@blast/core/web/contracts/coin-theses.ts";
import type { PostedThesisView, ThesisBag, ThesisHold, ThesisResult } from "#web/components/blast-ui/blocks/coin/PostedThesis.tsx";
import { dollars, profitText } from "#web/components/blast-ui/blocks/coin/people.ts";
import { numberDecimal } from "#web/lib/market-format.ts";
import { changeText } from "../app-home/app-home-model.ts";
import { presaleHref } from "../feed-ui/shell-bridge-model.ts";
import type { ThesisOrder } from "./use-theses.ts";

/** A coin's live price and market cap, in dollars. */
export type CoinFigures = Readonly<{ priceUsd: string | null; marketCapUsd: string | null }>;

/** A thesis with what its author did since (`position`) and has in the coin now: none while that is not known, or not shared with the viewer. */
export type HeldThesis = ThesisCard & Readonly<{ holding?: ThesisHolding }>;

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
  // Kept to a thousandth: a move under a hundredth of a percent is still one, and 1.2 / 1 is +20.0%.
  const bps = Math.round((times - 1) * 1e7) / 1e3;
  return { text: changeText(bps), tone: bps === 0 ? null : bps > 0 ? "up" : "down" };
}

/** "sold at +80.2%, 2h later": what the coin had done by the last known sale, and when that was. */
function soldWords({ sold_at_ms: at, sold_price_usd: price }: ThesisPosition, card: ThesisCard): string {
  if (at == null) return "sold";
  const after = ago(card.created_at_ms, at);
  const result = resultOf(card.posted.price_usd, price ?? null);
  const when = after === "now" ? "right after" : `${after} later`;
  return result ? `sold at ${result.text}, ${when}` : `sold ${when}`;
}

const VEILED: Readonly<Record<NonNullable<ThesisCard["position"]>["state"], ThesisHold>> = {
  holds: { text: "still holds", tone: "up" }, added: { text: "added more", tone: "up" }, sold_part: { text: "sold some", tone: "sold" },
  sold: { text: "sold", tone: "sold" }, moved: { text: "moved the coins" }, left: { text: "no longer holds" },
};

/** What the author did with the coin since the post, in a few words; null when they share no position. `hidden` leaves out how much. */
export function holdOf(card: HeldThesis, hidden = false): ThesisHold | null {
  const { position } = card;
  if (hidden) return position ? VEILED[position.state] : null;
  switch (position?.state) {
    case "holds": return { text: "still holds", tone: "up" };
    case "added": return { text: `added ${position.pct}%`, tone: "up" };
    case "sold_part": return { text: `sold ${position.pct}%${card.holding?.balance_atoms === "0" ? ", holds none" : ""}`, tone: "sold" };
    case "sold": return { text: soldWords(position, card), tone: "sold" };
    case "moved": return { text: "moved the coins" };
    case "left": return { text: "no longer holds" };
    default: return null;
  }
}

/** Whether the author still has any of it, as far as they share: the word decides, so a crumb left after a sale is not held. Somebody who sold a part and sent the rest away has none. */
export const stillIn = ({ position, holding }: HeldThesis): boolean =>
  holding?.balance_atoms !== "0" && (position?.state === "holds" || position?.state === "added" || position?.state === "sold_part");

/**
 * Why a list shows nobody. `checked`: how many theses who still holds was asked of. An author who shares nothing counts
 * there too, so it says what was found and never that nobody holds.
 */
export function emptyWords(order: ThesisOrder, symbol: string, holding: boolean, checked: number) {
  if (holding && checked > 0) return `No shared holdings found among the ${checked} ${checked === 1 ? "thesis" : "theses"} checked`;
  if (order === "following") return `No theses on $${symbol} from people you follow`;
  return "No theses in the last 30 days";
}

/** What the author has in the coin at its live price, and what they made on it; null when private or when the coins went somewhere unknown. */
function bagOf(card: HeldThesis, priceUsd: string | null, hidden: boolean): ThesisBag | null {
  const { holding, position } = card;
  const closed = position?.state === "sold";
  if (!holding || !(closed || stillIn(card))) return null;
  if (hidden) return { value: closed ? null : HIDDEN_AMOUNT, profit: null };
  const held = atomsValue(holding.balance_atoms, card.coin.decimals);
  const profit = profitText({ profitUsd: holding.profit_usd, profitBps: holding.profit_bps });
  const value = closed || held === null || !priceUsd ? null : dollars(numberDecimal(held * Number(priceUsd)));
  if (!closed && value === null) return null;
  return { value, profit: profit && { usd: profit.text, share: profit.share, tone: profit.tone } };
}

/**
 * The market cap at the post, at the supply the cap now counts, as the chart counts each price in its past: coins that
 * left the supply since then are no move of the price. The stored cap stands in while a figure now is unknown.
 */
function postedCap({ price_usd: price, market_cap_usd: stored }: ThesisCard["posted"], now: CoinFigures): number {
  const cap = Number(now.marketCapUsd) * (Number(price) / Number(now.priceUsd));
  return cap > 0 && Number.isFinite(cap) ? cap : Number(stored);
}

/** The coin at the post and now, in one measure: its market cap, or its price where that says more of the two. */
function valuesOf({ posted }: ThesisCard, now: CoinFigures): Pick<PostedThesisView, "from" | "to"> {
  const said = (words: (usd: number) => string, usd: number | string | null) => (Number(usd) > 0 ? words(Number(usd)) : null);
  const caps = { from: said(short, postedCap(posted, now)), to: said(short, now.marketCapUsd) };
  const prices = { from: said(px, posted.price_usd), to: said(px, now.priceUsd) };
  const known = ({ from, to }: typeof caps) => [from, to].filter((figure) => figure !== null).length;
  return known(prices) > known(caps) ? prices : caps;
}

/** A thesis as its card draws it. `live` is the coin's live figures; without them, the ones the thesis was read with. `hidden`: it is the viewer's own, and they hide their amounts. */
export function postedThesisView(card: HeldThesis, live: CoinFigures | undefined, nowMs: number, hidden = false): PostedThesisView {
  const now = live ?? { priceUsd: card.coin.price_usd, marketCapUsd: card.coin.market_cap_usd };
  return {
    id: card.thesis_id,
    symbol: card.coin.symbol,
    text: card.text,
    ago: ago(card.created_at_ms, nowMs),
    hold: holdOf(card, hidden),
    bag: bagOf(card, now.priceUsd, hidden),
    result: resultOf(card.posted.price_usd, now.priceUsd),
    ...valuesOf(card, now),
  };
}

/** What the viewer did to their theses on this visit: the last one posted (`atMs` by this browser's clock), and those deleted. */
export type OwnTheses = Readonly<{ posted?: Readonly<{ card: ThesisCard; atMs: number }>; deleted: ReadonlySet<string> }>;

/** A list can be this old when it is read: the server and the CDN keep a page for 10 s each. */
const LIST_AGE_MS = 30_000;

/** The list as the viewer left it: theirs on top until a page can have it, and never one they deleted. */
export function withOwn(theses: readonly ThesisCard[], { posted, deleted }: OwnTheses, readAtMs: number): readonly ThesisCard[] {
  const kept = deleted.size ? theses.filter(({ thesis_id }) => !deleted.has(thesis_id)) : theses;
  if (!posted || readAtMs - posted.atMs > LIST_AGE_MS) return kept;
  const { card } = posted;
  return deleted.has(card.thesis_id) || kept.some(({ thesis_id }) => thesis_id === card.thesis_id) ? kept : [card, ...kept];
}
