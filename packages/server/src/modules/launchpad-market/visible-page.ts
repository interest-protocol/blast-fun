import { encodeCursor } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { padCoinPath } from "@blast/core/modules/launchpad-contract/pads.ts";
import { creatorClaimsCursor, partnerLaunchesCursor, walletHolderRewardsCursor, walletLaunchesCursor } from "@blast/core/modules/launchpad-contract/rewards.ts";
import { isTestMarket } from "@blast/core/modules/social/read-model/test-markets.ts";
import type { MarketRouteName, MarketTextResponse } from "./routes.ts";

type Entry = { coin?: string; meme?: string; quote: string; created_cursor?: string; cursor?: string };
type Page = { next_cursor: string | null; launches?: Entry[]; payouts?: Entry[] };

function pageShape(route: MarketRouteName, url: URL) {
  const id = url.pathname.split("/")[3]!;
  if (route === "wallet_launches") return walletLaunchesCursor(id);
  if (route === "partner_launches") return partnerLaunchesCursor(id);
  if (route === "wallet_holder_rewards") return walletHolderRewardsCursor(id);
  if (route === "creator_claims") {
    const address = url.searchParams.get("recipient");
    return creatorClaimsCursor(address ? { kind: "address", address } : { kind: "account", commitment: url.searchParams.get("account")! });
  }
  return null;
}

// A continuation for a creation or payout page must match its last visible row.
// Launch rewards use an opaque continuation independent of the last row.
function continuation(route: MarketRouteName, url: URL, last: Entry, fallback: string) {
  const shape = pageShape(route, url);
  if (!shape) return fallback;
  const position = last.created_cursor ?? last.cursor!;
  return encodeCursor(shape, [], position.split(":").slice(0, 3).map(part => part.padStart(20, "0")));
}

const LISTS = new Set<MarketRouteName>(["wallet_launches", "partner_launches", "wallet_launch_rewards", "wallet_holder_rewards", "creator_claims"]);

export async function visibleMarketPage(route: MarketRouteName, input: URL, read: (url: URL) => Promise<MarketTextResponse>): Promise<MarketTextResponse> {
  if (!LISTS.has(route)) return read(input);
  const url = new URL(input);
  const key = route === "wallet_holder_rewards" ? "payouts" : "launches";
  const limit = Number(url.searchParams.get("limit") ?? 25);
  // All probes use the original request deadline. Skip empty test-only pages
  // without returning a cursor that names a row missing from the response.
  for (let attempt = 0; attempt < 5; attempt++) {
    const reply = await read(url);
    if (reply.status !== 200) return reply;
    const page = JSON.parse(reply.text) as Page;
    const rows = page?.[key];
    if (!Array.isArray(rows)) return reply;
    const visible = rows.filter(row => !isTestMarket(row.coin ?? row.meme!, row.quote));
    if (!visible.length && page.next_cursor && route !== "wallet_launch_rewards") {
      url.searchParams.set("cursor", page.next_cursor);
      url.searchParams.set("limit", "100");
      continue;
    }
    const kept = visible.slice(0, limit);
    const last = kept.at(-1);
    const more = visible.length > limit || page.next_cursor;
    const next = last && more ? continuation(route, url, last, page.next_cursor ?? "") : page.next_cursor;
    return { status: 200, text: JSON.stringify({ ...page, [key]: kept, next_cursor: next }) };
  }
  throw new Error("Market page scan exceeded its limit");
}

type PadCoin = Readonly<{ launch_id: string }>;
type PadCoins = Readonly<{ coins: readonly PadCoin[]; next_offset: number | null }>;
const PAD_COINS_MOST = 100;
/** The most launches of one creator that a page looks through. A page behind them fails rather than leave some out unsaid. */
const PAD_COINS_READS = 50;

/**
 * A page of the pad coins that this site shows: the others are left out before anything is counted, so `offset`, `limit` and `next_offset`
 * go by the shown ones alone. It reads from the list's start for that, in answers that every page of the list shares. `answers` tells the
 * list that was asked for from an older reader's: any other body goes back as it came, for the caller to refuse.
 */
export async function visiblePadCoins(
  input: URL,
  visible: (url: URL) => Promise<boolean>,
  answers: (body: unknown) => boolean,
  read: (url: URL) => Promise<MarketTextResponse>,
): Promise<MarketTextResponse> {
  const url = new URL(input);
  const offset = Number(url.searchParams.get("offset") ?? 0);
  // Whoever names the coins gets all of them on one page, as from blast-infra.
  const end = offset + Number(url.searchParams.get("limit") ?? (url.searchParams.has("coin_types") ? PAD_COINS_MOST : 25));
  // One more than the page tells whether another follows.
  url.searchParams.set("limit", String(Math.min(end + 1, PAD_COINS_MOST)));
  let next: number | null = 0;
  let first: PadCoins | undefined;
  // By launch: one that is new since the read before moves the rest a place on, and its last coin comes again.
  const shown = new Map<string, PadCoin>();
  for (let reads = 0; next !== null && shown.size <= end; reads++) {
    // The request's own deadline goes for all reads together.
    if (reads === PAD_COINS_READS) throw new RangeError("A creator's launches exceed the read limit");
    url.searchParams.set("offset", String(next));
    if (first) url.searchParams.set("limit", String(PAD_COINS_MOST));
    const reply = await read(url);
    if (reply.status !== 200) return reply;
    const body: unknown = JSON.parse(reply.text);
    if (!answers(body)) return reply;
    const found = body as PadCoins;
    first ??= found;
    const listed = await Promise.all(found.coins.map(({ launch_id: id }) => visible(new URL(padCoinPath(id), input.origin))));
    found.coins.forEach((coin, index) => { if (listed[index]) shown.set(coin.launch_id, coin); });
    next = found.next_offset;
  }
  const coins = [...shown.values()];
  return { status: 200, text: JSON.stringify({ ...first, coins: coins.slice(offset, end), next_offset: coins.length > end ? end : null }) };
}
