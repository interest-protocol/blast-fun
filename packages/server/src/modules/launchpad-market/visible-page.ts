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

/** The first `room` shown coins of a page that starts at `offset`, and where the list goes on behind the last of them. */
async function takeShown({ coins, next_offset: end }: PadCoins, offset: number, room: number, isShown: (coin: PadCoin) => Promise<boolean>) {
  const shown = await Promise.all(coins.map(isShown));
  const places = [...coins.keys()].filter((place) => shown[place]).slice(0, room);
  const behind = places.length < room ? coins.length : places.at(-1)! + 1;
  return { taken: places.map((place) => coins[place]!), next: behind < coins.length ? offset + behind : end };
}

/**
 * A page of pad coins without the launches this site shows nowhere: the ones after them take their places, and `next_offset`
 * goes on behind the last coin looked at, in blast-infra's own count. `answers` tells the list that was asked for from an older
 * reader's: any other body goes back as it came, for the caller to refuse.
 */
export async function visiblePadCoins(
  input: URL,
  visible: (url: URL) => Promise<boolean>,
  answers: (body: unknown) => boolean,
  read: (url: URL) => Promise<MarketTextResponse>,
): Promise<MarketTextResponse> {
  const url = new URL(input);
  const limit = Number(url.searchParams.get("limit") ?? 25);
  let next: number | null = Number(url.searchParams.get("offset") ?? 0);
  let first: PadCoins | undefined;
  const coins: PadCoin[] = [];
  // All reads have the request's own deadline. A page that is still short after them says where the list goes on.
  for (let attempt = 0; attempt < 5 && next !== null && coins.length < limit; attempt++) {
    if (first) {
      url.searchParams.set("offset", String(next));
      url.searchParams.set("limit", "100");
    }
    const reply = await read(url);
    if (reply.status !== 200) return reply;
    const body: unknown = JSON.parse(reply.text);
    if (!answers(body)) return reply;
    const found = body as PadCoins;
    first ??= found;
    const page = await takeShown(found, next, limit - coins.length, ({ launch_id: id }) => visible(new URL(padCoinPath(id), input.origin)));
    coins.push(...page.taken);
    next = page.next;
  }
  return { status: 200, text: JSON.stringify({ ...first, coins, next_offset: next }) };
}
