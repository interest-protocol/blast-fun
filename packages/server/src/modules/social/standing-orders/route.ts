import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import {
  STANDING_ORDERS_PAGE, STANDING_ORDERS_PATH, standingOrderListSchema, standingOrdersAfterSchema, standingOrdersCursorSchema, standingOrdersLimitSchema,
  type StandingOrder, type StandingOrderList, type StandingOrders, type UnreadOrders,
} from "@blast/core/modules/social/contracts/standing-orders.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import { outlivingRequest } from "../../../lib/request-work.ts";
import type { SocialAccountWalletLister } from "../accounts/me-route.ts";
import { inTurns, waitPlaces, within } from "../app-orders/perps/venue-limits.ts";
import type { SocialRouteKit } from "../route-kit/route.ts";
import { socialParameter, socialSingle } from "../route-kit/validation.ts";
import type { OrderListName, OrderLists, OrderPage } from "./aftermath.ts";
import type { OrderCoins } from "./coins.ts";
import { createHeldLists } from "./held-lists.ts";
import { dcaView, lastMovedMs, limitView, type CoinNames, type OrderWallet } from "./view.ts";

/** One read of a list of a wallet serves for this long, however often it is asked. */
const LIST_MS = 10_000;
/** Aftermath takes about two seconds for the open ones. Who opens the page gets the last answer with its time at once, and asks for the new one then. */
const LIST_KEPT_MS = 90_000;
const LISTS = 2_000;
/** When the app asks again: after a minute, or at once when it got the last answer or a wallet is still being read. */
const NEXT_READ_MS = 60_000;
const SOON_MS = 1_000;
/** People who wait for Aftermath's lists at a time. What is here is answered without a place. */
const WAITERS = 16;
/** Hardly anybody has more lists than these, so all of them have the whole time. */
const AT_ONCE = 10;
/** What isn't there by then is named as unread. Who has an answer on the screen can wait for as long as Aftermath may take. */
const LISTS_WAIT_MS = 2_500;
const NEWER_WAIT_MS = 6_500;
/** Coins that nobody knows by then show no amounts. */
const COINS_WAIT_MS = 800;

/** Every list that `state` is made of. */
const NAMES: Readonly<Record<StandingOrderList, readonly OrderListName[]>> = { open: ["openDca"], past: ["pastDca", "pastLimit"] };
const KINDS = { openDca: "dca", pastDca: "dca", pastLimit: "limit" } as const;

type Read = Readonly<{ wallet: OrderWallet; name: OrderListName; page: OrderPage<OrderListName>; readAtMs: number }>;
const keyOf = (name: OrderListName, wallet: OrderWallet) => `${name}:${wallet.address}`;
/** `notBeforeMs`: a list whose read began before it won't do. */
type Need = Readonly<{ notBeforeMs?: number; wait?: boolean }>;
type Asked = Omit<Read, "page" | "readAtMs"> & Readonly<{ page: Read["page"] | null; readAtMs: number }>;

export type StandingOrdersDependencies = Readonly<{
  kit: SocialRouteKit;
  wallets: SocialAccountWalletLister;
  lists: OrderLists;
  coins: OrderCoins;
  now?: () => number;
}>;

/** An order with the moment that something last happened to it. */
type Moved = Readonly<{ order: StandingOrder; movedMs: number }>;
const viewOf = ({ wallet, name, page }: Read, coins: CoinNames, nowMs: number): Moved[] =>
  page.orders.map((raw) => ({ order: "overview" in raw ? dcaView(raw, name === "openDca", wallet, coins, nowMs) : limitView(raw, wallet, coins), movedMs: lastMovedMs(raw) }));
const typesOf = ({ page }: Read): string[] => page.orders.flatMap((order) => { const { allocatedCoin, buyCoin } = "overview" in order ? order.overview : order; return [allocatedCoin.coin, buyCoin.coin]; });

/** The newest first by what happened last. Ids keep orders of one moment apart. */
const newestFirst = (a: Moved, b: Moved) => b.movedMs - a.movedMs || (a.order.id < b.order.id ? -1 : 1);
/** Where a page ended, and when the lists of the first page were read. No later page comes from an older read, which could miss orders that ended before it. */
type Place = Readonly<{ readAtMs: number; movedMs: number; id: string }>;
const cursorOf = ({ readAtMs, movedMs, id }: Place) => `${readAtMs}-${movedMs}-${id}`;
function placeOf(cursor: string): Place {
  const [readAtMs, movedMs, id] = cursor.split("-") as [string, string, string];
  return { readAtMs: Number(readAtMs), movedMs: Number(movedMs), id };
}
const isAfter = ({ order, movedMs }: Moved, place: Place) => movedMs < place.movedMs || (movedMs === place.movedMs && order.id > place.id);

/** A person's DCAs and limit orders on every wallet of the account. What can't be read is named, never left out in silence. */
export function createStandingOrdersRoute({ kit, wallets, lists, coins, now = Date.now }: StandingOrdersDependencies) {
  const held = createHeldLists<OrderPage<OrderListName>>({ freshMs: LIST_MS, keptMs: LIST_KEPT_MS, most: LISTS, now });
  const places = waitPlaces<StandingOrderList>(WAITERS, WAITERS, "standing_orders");

  async function readList(wallet: OrderWallet, name: OrderListName, need: Need): Promise<Read> {
    const { value: page, readAtMs } = await held.read(keyOf(name, wallet), () => outlivingRequest(() => lists(name, wallet.address)), need);
    return { wallet, name, page, readAtMs };
  }
  async function ask(wallet: OrderWallet, name: OrderListName, need: Need, until: number): Promise<Asked> {
    const none = { wallet, name, page: null, readAtMs: now() };
    const left = until - performance.now();
    if (left <= 0) return none;
    try {
      return await within(left, readList(wallet, name, need));
    } catch (error) {
      observeMetric("standing_orders.list", { list: name, outcome: "failed", cause: errorLabel(error) });
      return none;
    }
  }
  async function namesOf(types: readonly string[]): Promise<CoinNames> {
    try {
      await within(COINS_WAIT_MS, outlivingRequest(() => coins.find(types)));
    } catch (error) {
      observeMetric("standing_orders.coins", { outcome: "failed", cause: errorLabel(error) });
    }
    return coins.known(types);
  }

  async function read(accountId: string, state: StandingOrderList, need: Need) {
    const own: OrderWallet[] = (await wallets.wallets(accountId)).map(({ address, kind, app }) => ({ address, kind, app: app ?? null }));
    const until = performance.now() + (need.wait ? NEWER_WAIT_MS : LISTS_WAIT_MS);
    const all = own.flatMap((wallet) => NAMES[state].map((name) => ({ wallet, name })));
    // Who has very many wallets sees others of them first each minute, so none is always the one that comes too late.
    const first = all.length > AT_ONCE ? Math.floor(now() / 60_000) % all.length : 0;
    const asked = await places(state, () => inTurns([...all.slice(first), ...all.slice(0, first)], AT_ONCE, ({ wallet, name }) => ask(wallet, name, need, until)));
    const found = asked.filter((each): each is Read => each.page !== null);
    const unread: UnreadOrders[] = asked.flatMap(({ wallet, name, page }) => (page?.complete ? [] : [{ wallet: wallet.address, kind: KINDS[name], reason: "unavailable" as const }]));
    if (state === "open") unread.push(...own.map(({ address }) => ({ wallet: address, kind: "limit" as const, reason: "signature_needed" as const })));
    // Its read goes on, so the app asks again at once and waits for it.
    const late = asked.some(({ wallet, name, page }) => page === null && held.isReading(keyOf(name, wallet)));
    if (own.length > 0 && found.length === 0 && (need.wait || !late)) throw new SocialRouteError("orders_unavailable");
    const names = await namesOf([...new Set(found.flatMap(typesOf))]);
    const nowMs = now();
    // While nothing is known yet, the reads that run already are new enough for the next call.
    const times = found.map(({ readAtMs }) => readAtMs);
    return { oldestMs: Math.min(nowMs, ...times), newestMs: times.length > 0 ? Math.max(...times) : own.length > 0 ? Math.max(1, need.notBeforeMs ?? 0) : nowMs, late, moved: found.flatMap((each) => viewOf(each, names, nowMs)).sort(newestFirst), unread };
  }

  return kit.route({ name: `GET ${STANDING_ORDERS_PATH}`, auth: "account", account: "required", cache: "private" }, async (context) => {
    // By account, whichever of its wallets signed in.
    await context.consumeAccount("social_app_orders");
    const params = new URL(context.request.url).searchParams;
    const state = socialParameter(standingOrderListSchema, socialSingle(params, "state") ?? "open", "state");
    const limit = socialParameter(standingOrdersLimitSchema, socialSingle(params, "limit") ?? STANDING_ORDERS_PAGE, "limit");
    const cursor = socialParameter(standingOrdersCursorSchema.nullable(), socialSingle(params, "cursor"), "cursor");
    const place = cursor === null || state === "open" ? null : placeOf(cursor);
    // A cursor carries its own time.
    const after = place ? null : socialParameter(standingOrdersAfterSchema.nullable(), socialSingle(params, "after"), "after");
    const { oldestMs, newestMs, late, moved, unread } = await read(context.account!.account_id, state, { notBeforeMs: Math.min(now(), place?.readAtMs ?? after ?? 0), wait: after !== null });
    const left = place ? moved.filter((each) => isAfter(each, place)) : moved;
    const page = state === "open" ? left : left.slice(0, limit);
    const last = page.length < left.length ? page.at(-1)! : null;
    return context.json({
      as_of_ms: oldestMs, read_at_ms: newestMs, next_read_ms: late || now() - oldestMs >= LIST_MS ? SOON_MS : NEXT_READ_MS, orders: page.map(({ order }) => order), unread,
      next_cursor: last && cursorOf({ readAtMs: place?.readAtMs ?? newestMs, movedMs: last.movedMs, id: last.order.id }),
    } satisfies StandingOrders);
  });
}
