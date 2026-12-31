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

/**
 * A page of pad coins without the launches this site shows nowhere: the ones after them take their places, and `next_offset` is the
 * place of the next shown coin in blast-infra's own count, or null when only hidden ones are left. `answers` tells the list that was
 * asked for from an older reader's: any other body goes back as it came, for the caller to refuse.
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
  const shown: Readonly<{ coin: PadCoin; place: number }>[] = [];
  // One more than the page tells whether another follows.
  url.searchParams.set("limit", String(Math.min(limit + 1, PAD_COINS_MOST)));
  // All reads have the request's own deadline. After this many the page says where to go on, whoever comes there.
  for (let attempt = 0; attempt < 10 && next !== null && shown.length <= limit; attempt++) {
    const start: number = next;
    url.searchParams.set("offset", String(start));
    if (first) url.searchParams.set("limit", String(PAD_COINS_MOST));
    const reply = await read(url);
    if (reply.status !== 200) return reply;
    const body: unknown = JSON.parse(reply.text);
    if (!answers(body)) return reply;
    const found = body as PadCoins;
    first ??= found;
    const listed = await Promise.all(found.coins.map(({ launch_id: id }) => visible(new URL(padCoinPath(id), input.origin))));
    found.coins.forEach((coin, index) => { if (listed[index]) shown.push({ coin, place: start + index }); });
    next = found.next_offset;
  }
  return { status: 200, text: JSON.stringify({ ...first, coins: shown.slice(0, limit).map(({ coin }) => coin), next_offset: shown[limit]?.place ?? next }) };
}
