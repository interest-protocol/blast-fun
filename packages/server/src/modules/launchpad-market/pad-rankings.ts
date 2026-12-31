import { createSemaphore, type Semaphore } from "@blast/server/lib/concurrency.ts";
import { answersPadList, answersPadWalletTrades, type PadAmong, type PadWalletTrades } from "@blast/core/modules/launchpad-contract/pads.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { MARKET_BODY_LIMIT_BYTES, type MarketUpstream } from "./routes.ts";

/** How long a reader waits for a place: a ranking that isn't slow is done by then. */
const WAIT_MS = 500;
/** How long a coin's rankings rest after one failed, unless the answer names a longer time. blast-infra may still work on it when this server has stopped waiting. */
export const RANKING_REST_MS = 3_000;
const REST_MOST_MS = 30_000;
/** The most trades of some wallets that blast-infra looks at beside its other reads (`LOOKED_AT` there). */
const LOOKED_AT = 25_000;

const LISTS = /^\/v1\/pads\/(?:coins\/([^/]+)\/)?(trades|holders|traders)$/;
type Asked = Readonly<Record<string, unknown>>;

/**
 * Whether a list goes through all of its coin's wallets or trades: what blast-infra itself counts as one (`src/read/committed/pad_wallets.rs`).
 * Places, times and wallets of trades come from an index there, so a list by those alone looks at no more than its page.
 */
const WHOLE: Readonly<Record<string, (asked: Asked, wallets: number | null) => boolean>> = {
  trades: (asked, wallets) => asked.min_usd !== undefined || asked.label !== undefined
    || (asked.side !== undefined && asked.trader === undefined && wallets === null)
    || (wallets ?? 1) * Number(asked.limit ?? 25) > LOOKED_AT,
  holders(asked, wallets) {
    if (asked.trend !== undefined) return true;
    if (wallets !== null) return false;
    const { sort = "balance", order = "desc", offset = 0 } = asked;
    return (sort !== "balance" && sort !== "value") || order !== "desc" || asked.pnl !== undefined || asked.label !== undefined || Number(offset) > 1_000;
  },
  traders: () => true,
};

/** A list that takes a place: whose places, what rests when it fails, and whether a body is the list that was asked for. */
type Bounded = Readonly<{ places: "rankings" | "wallets"; rests: string; answers: (body: unknown) => boolean }>;

/** What a read takes, or null for one that a coin's page or one wallet's place in an index answers. The lists for some wallets are `POST`s: their body says what another's query does. */
function boundedList(url: URL, body: unknown): Bounded | null {
  const [, path, list] = LISTS.exec(url.pathname) ?? [];
  if (!list) return null;
  const asked: Asked = typeof body === "string" ? (JSON.parse(body) as Asked) : Object.fromEntries(url.searchParams);
  const coins = path ? [path] : Array.isArray(asked.launch_ids) ? (asked.launch_ids as string[]) : [];
  const wallets = Array.isArray(asked.wallets) ? asked.wallets.length : null;
  const whole = coins.length === 1 && WHOLE[list]!(asked, wallets);
  if (!whole && wallets === null) return null;
  const places = whole ? "rankings" : "wallets";
  const values = new Map(Object.entries(asked).filter(([name]) => name !== "launch_ids").map(([name, value]) => [name, String(value)]));
  // Without the times from which a wallet is somebody's, it is the read of the known buys (`social/pads/read.ts`).
  const answers = path || asked.since !== undefined
    ? (page: unknown) => answersPadList(list as PadAmong, values, page)
    : (page: unknown) => answersPadWalletTrades(asked as PadWalletTrades, page);
  return { places, rests: `${places} ${[...coins].sort().join()}`, answers };
}

const busy = () => Response.json({ error: { code: "not_ready", message: "This list is busy. Try again shortly." } }, { status: 503 });

export type RankingSlots = Readonly<Record<Bounded["places"], Semaphore> & { rests: Map<string, number> }>;
/** As many places again for the lists of some wallets: each looks into an index once a wallet, up to 500 times. */
export const rankingSlots = (limit: number): RankingSlots => ({ rankings: createSemaphore(limit), wallets: createSemaphore(limit), rests: new Map() });

/** `response` with its body read to the end, and whether it is the list that was asked for. One that is too large is a failure of its own. */
async function readWhole(response: Response, answers: Bounded["answers"]): Promise<Readonly<{ response: Response; answered: boolean }>> {
  const text = await readBoundedText(response, MARKET_BODY_LIMIT_BYTES);
  if (text === null) return { response: Response.json({ error: { code: "too_large", message: "This list is too large." } }, { status: 502 }), answered: false };
  const headers = new Headers();
  for (const name of ["content-type", "cache-control", "retry-after"]) if (response.headers.has(name)) headers.set(name, response.headers.get(name)!);
  let answered = response.status !== 200;
  if (!answered) {
    try {
      answered = answers(JSON.parse(text));
    } catch {
      // No JSON is no list.
    }
  }
  return { response: new Response(text, { status: response.status, headers }), answered };
}

/**
 * At most so many rankings of coins, and lists of some wallets, at once from this process, so that they never take the places
 * of its other reads, and none of a coin whose last one just failed or answered something else. A place is held until the
 * body is read. blast-infra has a limit of its own for all servers together (`READER_PAD_LISTS`).
 * The public lists are shared before they come here (`public-cache.ts`).
 */
export function boundedRankings(fetch: MarketUpstream["fetch"], { rests, ...slots }: RankingSlots, now = Date.now): MarketUpstream["fetch"] {
  return async (input, init) => {
    const list = boundedList(new URL(input instanceof Request ? input.url : String(input)), init?.body);
    if (list === null) return fetch(input, init);
    for (const [rested, until] of rests) if (until <= now()) rests.delete(rested);
    const resting = () => (rests.get(list.rests) ?? 0) > now();
    if (resting()) return busy();
    let release;
    try {
      release = await slots[list.places].acquire(WAIT_MS);
    } catch {
      return busy();
    }
    // The one before it in the queue may have failed meanwhile.
    if (resting()) return (release(), busy());
    let rest = RANKING_REST_MS;
    try {
      const { response, answered } = await readWhole(await fetch(input, init), list.answers);
      const asked = Number(response.headers.get("retry-after") ?? 0) * 1_000;
      rest = !answered || response.status >= 500 || response.status === 429 ? Math.min(Math.max(rest, asked || 0), REST_MOST_MS) : 0;
      return response;
    } finally {
      if (rest > 0) rests.set(list.rests, now() + rest);
      release();
    }
  };
}
