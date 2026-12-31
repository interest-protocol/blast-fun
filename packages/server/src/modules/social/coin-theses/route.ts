import { randomUUID } from "node:crypto";

import { isValidStructTag, normalizeStructTag } from "@mysten/sui/utils";
import { z } from "zod";

import { SOCIAL_THESIS_PATH, SOCIAL_THESIS_REPORTS_PATH } from "@blast/core/modules/backend-api/private/social-home-contracts.ts";
import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  COIN_THESES_CURSOR_PATTERN,
  COIN_THESES_PAGE_SIZE,
  SOCIAL_COIN_THESES_ROUTE,
  SOCIAL_COIN_THESIS_CREATE_ROUTE,
  SOCIAL_COIN_THESIS_ELIGIBILITY_ROUTE,
  SOCIAL_THESES_FOLLOWING_ROUTE,
  SOCIAL_THESIS_DELETE_ROUTE,
  SOCIAL_THESIS_REPORT_ROUTE,
  SOCIAL_THESIS_HOLDINGS_ROUTE,
  THESIS_EVERY_MS,
  THESIS_FEEDS,
  THESIS_HOLDINGS_MAX,
  coinThesisCreateRequestSchema,
  type CoinThesesPage,
  type CoinThesis,
  type CoinThesisEligibility,
  type CoinThesisSharedStamp,
  type CoinThesisStamp,
  type ThesisCard,
  type ThesisFeed,
  type ThesisHoldings,
  type ThesisPosted,
  type ThesisTurn,
} from "@blast/core/modules/social/contracts/coin-theses.ts";
import type { FeedItemAccountActor } from "@blast/core/modules/social/contracts/items.ts";
import type { SocialAccountWallet } from "@blast/core/modules/social/contracts/me.ts";
import { socialCallsignSchema, socialUuidSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { socialWhyReportRequestSchema } from "@blast/core/modules/social/contracts/whys.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { validateWhy } from "@blast/core/modules/social/whys/validate.ts";
import { actorOf, type IdentityRow } from "@blast/server/modules/social/home/aggregate.ts";
import type { HoldersReadContext } from "@blast/server/modules/social/home/holders.ts";
import { parseMarketCoin } from "@blast/server/modules/social/home/market.ts";
import { cachedResponse } from "@blast/server/modules/social/home/route.ts";
import { readAsOf } from "@blast/server/modules/social/items/as-of.ts";
import { optionalSource, optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";
import type { ReadCache } from "@blast/server/modules/social/read-cache.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { socialParameter, socialSingle } from "@blast/server/modules/social/route-kit/validation.ts";
import type { PadReader } from "../pads/read.ts";
import { readFollowedAccounts } from "../known-buys/read.ts";
import { readThesisCoins, type ThesisCoin } from "./coins.ts";
import { readThesesById, readThesisFeedRows, readThesisRecord, type ThesisCardRow, type ThesisFeedQuery } from "./feed.ts";
import { PROFITS_BUDGET_MS, thesisHoldingOf, withoutMoved } from "./holding.ts";
import { liveLineOf, readLivePositions, type LivePosition } from "./live.ts";
import { readPositionEvidence, thesisPositionOf, untouched, type PositionAsk, type PositionEvidence } from "./position.ts";
import { readSharedWallets } from "./shared-wallets.ts";
import { PRIVATE_STAMP, checkEligibility, readListedCoin, readListedCoinRow, walletsDigest, type ListedCoin } from "./stamp.ts";
import { deleteThesis, insertThesis, readNextThesisMs, readThesisAuthor, readThesisRows, reportThesis, type ThesisRow } from "./store.ts";

export type SocialCoinThesesDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The read replica (`socialFeedDatabase`): the list and the eligibility read. */
  database: () => ReadableDatabase;
  /** The primary (`socialPortfolioDatabase`): a post repeats the gate and the stamp here, and every route reads the shared wallets here. */
  primary: () => ReadableDatabase;
  /** The caller's linked wallets for the gate, on the primary (`socialAccounts`). */
  wallets: Readonly<{ wallets(accountId: string): Promise<readonly SocialAccountWallet[]> }>;
  /** The listed authors' linked wallets, on the replica. */
  authorWallets: Readonly<{
    walletsForAccounts(accountIds: readonly string[]): Promise<ReadonlyMap<string, readonly SocialAccountWallet[]>>;
  }>;
  findBlockedTerm: (text: string) => Promise<string | null>;
  trackedPoolMarket?: HoldersReadContext["trackedPoolMarket"];
  /** `BLAST_BACKEND_COIN_THESES_PER_COIN_HOUR`: active theses one coin takes per hour. */
  perCoinHour: number;
  /** The list's process cache (10 s, like the edge). */
  cache?: ReadCache<CoinThesesPage>;
  /** The cards' process cache, as long as the list's. */
  feedCache?: ReadCache<ThesisFeed>;
  /** Authors' profit on one Blast coin (`createThesisProfits`). */
  profits?: PadReader["profits"];
  now?: () => number;
  createId?: () => string;
  /** Rows per wallet the traded probe reads (tests lower it). */
  rowsPerWallet?: number;
}>;

const cursorSchema = z.string().regex(COIN_THESES_CURSOR_PATTERN);
const feedSchema = z.enum(THESIS_FEEDS);
const onlySchema = z.literal("positions");
const holdingIdsSchema = z.array(socialUuidSchema).min(1).max(THESIS_HOLDINGS_MAX);

/** The `before` parameter, a previous page's `next_cursor`. */
function beforeOf(params: URLSearchParams): string | null {
  const before = socialSingle(params, "before");
  return before === null ? null : socialParameter(cursorSchema, before, "before");
}

/**
 * The stored position while its author shares exactly the wallets it was stamped from, else the private stamp: no
 * position stored, no wallet shared now, or another set.
 */
function stampOf(row: ThesisRow, shared: readonly string[]): CoinThesisStamp {
  if (row.balance_atoms === null || shared.length === 0 || walletsDigest(shared) !== row.wallets_digest) return PRIVATE_STAMP;
  return {
    position: "shared",
    eligibility: row.eligibility,
    as_of_checkpoint: Number(row.as_of_checkpoint),
    as_of_ms: Number(row.as_of_ms),
    balance_atoms: row.balance_atoms,
    decimals: row.decimals,
    supply_atoms: row.supply_atoms,
    price_usd: row.price_usd,
    basis_complete: row.basis_complete,
    avg_entry_usd: row.avg_entry_usd,
    bought_usd: row.bought_usd,
    sold_usd: row.sold_usd,
    realized_usd: row.realized_usd,
  };
}

/**
 * A stamp's live line; a private one has none. A stored stamp is shown only for the set it names, so it never
 * reads `wallets_changed`.
 */
const liveOf = (stamp: CoinThesisStamp, digest: string | null, now: LivePosition): CoinThesis["live"] =>
  stamp.position === "shared" ? liveLineOf({ balance_atoms: stamp.balance_atoms, wallets_digest: digest }, now) : null;

type ThesisText = IdentityRow & Pick<ThesisRow, "thesis_id" | "text" | "created_ms" | "earlier_count">;

/** The author as every reader sees them, or null for an account without a public identity. */
function authorOf(row: IdentityRow): FeedItemAccountActor | null {
  const author = actorOf({ account_id: row.account_id, wallet: "" }, new Map([[row.account_id, row]]));
  return author.type === "account" ? author as FeedItemAccountActor : null;
}

/** The thesis as the list and the post answer it. `earlier_count` only in the one-row-per-author list. */
function thesisOf(row: ThesisText, stamp: CoinThesisStamp, live: CoinThesis["live"]): CoinThesis | null {
  const author = authorOf(row);
  if (!author) return null;
  return {
    thesis_id: row.thesis_id,
    author,
    text: row.text,
    created_at_ms: Number(row.created_ms),
    ...(row.earlier_count === undefined ? {} : { earlier_count: row.earlier_count }),
    stamp,
    live,
  };
}

/** The thesis as a card. */
function cardOf(
  row: Pick<ThesisCardRow, "thesis_id" | "text" | "created_ms" | "likes" | "posted_usd" | "posted_market_cap_usd"> & IdentityRow,
  coin: ThesisCoin,
  position: ThesisCard["position"],
): ThesisCard | null {
  const author = authorOf(row);
  if (!author) return null;
  return {
    thesis_id: row.thesis_id,
    author,
    text: row.text,
    created_at_ms: Number(row.created_ms),
    coin,
    posted: { price_usd: row.posted_usd, market_cap_usd: row.posted_market_cap_usd },
    likes: row.likes,
    position,
  };
}

/** `{thesis_id}` in the path, or `invalid_parameter`. */
const thesisIdOf = (request: Request, path: typeof SOCIAL_THESIS_PATH | typeof SOCIAL_THESIS_REPORTS_PATH) =>
  socialParameter(socialUuidSchema, routeParams(path, new URL(request.url).pathname)?.thesis_id, "thesis_id");

const cursorOf = (before: string | null) => {
  const parts = before?.match(COIN_THESES_CURSOR_PATTERN);
  return parts ? { ms: parts[1]!, id: parts[2]! } : null;
};

/** A price the posting columns can hold: none for a coin priced at zero. */
const positiveOf = (price: string | null) => (price && Number(price) > 0 ? price : null);

const addressesOf = (wallets: readonly SocialAccountWallet[]) => wallets.map((wallet) => wallet.address);

/**
 * The theses routes (contract in `contracts/coin-theses.ts`).
 *
 * `LIST`: no authentication, bucket `social_read`, `public-fresh`, on the replica. On a miss: the coin, then the page
 * and the watermark, the authors' wallets, which of them are shared (on the primary) and one grouped live
 * statement; an unlisted coin is the coin's read alone. Cached per coin, author and cursor for 10 s
 * in the process and at the edge, never stale.
 *
 * `ELIGIBILITY`: account required, bucket `social_read`, `private`, on the replica: the coin, the wallets, the
 * position and at most one traded probe, then the shared wallets and, when they are only some, their own position
 * and probe (`checkEligibility`).
 *
 * With `feed` the list, and `FOLLOWING` for one caller, answer cards (`readFeed`): the page on the replica, then the
 * coins' figures, the authors' shared wallets (on the primary) and one statement for what those did since each post. Whom
 * the caller follows comes from the primary too, where a block counts at once.
 *
 * `HOLDINGS`: a session if there is one, refused when it does not check out (blocks need the reader), bucket `social_read`, `private`: three statements on the replica (the theses,
 * the authors' wallets, what those hold), one on the primary (which of them are shared with this reader) and, for each
 * coin with a shown position, one read of blast-infra that every reader shares for some seconds, unless only the
 * positions are asked for.
 *
 * `CREATE`: account required, bucket `social_why`, on the primary. The body, the why text rules, the blocked
 * terms, the gate and the stamp, then one transaction: the author's and the coin's locks and the capped insert.
 */
export function createSocialCoinThesesRoutes(dependencies: SocialCoinThesesDependencies) {
  const { kit, database, primary, wallets, authorWallets, findBlockedTerm, trackedPoolMarket } = dependencies;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;
  const listedCoin = (db: ReadableDatabase, coinType: string) => readListedCoin(db, coinType, { nowMs: now(), trackedPoolMarket });
  const eligibility = (db: ReadableDatabase, ctx: SocialRequestContext, coin: ListedCoin) => {
    const account = ctx.account!;
    return checkEligibility(db, {
      callsign: account.callsign || null,
      wallets: async () => addressesOf(await wallets.wallets(account.account_id)),
      sharedOf: async (linked) => (await readSharedWallets(primary(), new Map([[account.account_id, linked]]))).get(account.account_id)!,
      coin,
      hiddenKinds: ctx.hiddenKinds,
      rowsPerWallet: dependencies.rowsPerWallet,
    });
  };

  /** The theses' authors' wallets shared with the reader, linked on the replica, shared by the primary's settings; and when each was linked. */
  async function sharedWalletsOf(rows: readonly ThesisRow[], readerId?: string | null) {
    const authors = [...new Set(rows.map((row) => row.account_id))];
    const linked = authors.length === 0 ? new Map<string, readonly SocialAccountWallet[]>() : await authorWallets.walletsForAccounts(authors);
    const shared = await readSharedWallets(primary(), new Map(authors.map((id) => [id, addressesOf(linked.get(id) ?? [])])), readerId);
    const linkedMs = new Map([...linked.values()].flat().map((wallet) => [wallet.address, wallet.linked_at_ms]));
    return { shared, linkedMs };
  }

  /** The position each thesis shows, the wallets it is of and what they hold: only of those whose author shares it with the reader. */
  async function shownPositions(rows: readonly (ThesisRow & Readonly<{ coin_type: string }>)[], hiddenKinds: readonly string[], holdingsFor?: Readonly<{ readerId: string | null }>) {
    const { shared, linkedMs } = await sharedWalletsOf(rows, holdingsFor?.readerId);
    const asked = rows.flatMap((row): (PositionAsk & Readonly<{ stamp: CoinThesisSharedStamp }>)[] => {
      const wallets = shared.get(row.account_id) ?? [];
      const stamp = stampOf(row, wallets);
      const postedMs = Number(row.created_ms);
      // A wallet unlinked after the post and linked again: what it did in between was never shared.
      if (stamp.position !== "shared" || wallets.some((wallet) => linkedMs.get(wallet)! > postedMs)) return [];
      return [{ thesis_id: row.thesis_id, coin_type: row.coin_type, posted_ms: postedMs, wallets, stamp }];
    });
    // Without it the public list shows its theses with no position, never none at all. A reader's own answer fails instead:
    // an empty one says that nobody shares anything with them.
    const read = () => readPositionEvidence(database(), asked, hiddenKinds);
    const evidence = holdingsFor ? await read() : await optionalSource("thesis_positions", read, new Map<string, PositionEvidence>());
    return new Map(asked.flatMap(({ thesis_id, wallets, stamp }) => {
      const seen = evidence.get(thesis_id);
      const position = seen ? thesisPositionOf(stamp, seen) : null;
      return seen && position ? [[thesis_id, { position, wallets, seen }] as const] : [];
    }));
  }

  async function readFeed(query: ThesisFeedQuery, hiddenKinds: readonly string[]): Promise<ThesisFeed> {
    const db = database();
    const [rows, record] = await Promise.all([
      readThesisFeedRows(db, query),
      query.author && !query.coin && !query.before ? readThesisRecord(db, query.author) : undefined,
    ]);
    const page = query.order === "top" ? rows : rows.slice(0, COIN_THESES_PAGE_SIZE);
    const [coins, positions] = await Promise.all([
      readThesisCoins(db, page.map((row) => row.coin_type), { nowMs: now(), trackedPoolMarket }),
      shownPositions(page, hiddenKinds),
    ]);
    const theses = page.flatMap((row) => {
      const coin = coins.get(row.coin_type);
      return (coin && cardOf(row, coin, positions.get(row.thesis_id)?.position ?? null)) ?? [];
    });
    const last = page.at(-1);
    return {
      theses,
      next_cursor: rows.length > page.length && last ? `${last.created_ms}_${last.thesis_id}` : null,
      ...(record ? { record } : {}),
    };
  }

  /** For one reader and one answer: who shares it, and with whom, is asked every time. `positionsOnly` spares the reads of blast-infra. */
  async function readHoldings(ids: readonly string[], hiddenKinds: readonly string[], readerId: string | null, positionsOnly: boolean): Promise<ThesisHoldings> {
    const rows = await readThesesById(database(), ids);
    const positions = await shownPositions(rows, hiddenKinds, { readerId });
    const words = Object.fromEntries([...positions].map(([id, { position }]) => [id, position]));
    if (positionsOnly) return { positions: words, holdings: {} };
    const shown = rows.flatMap((row) => {
      const position = positions.get(row.thesis_id);
      return position ? [{ ...position, thesis_id: row.thesis_id, coin: { coin_type: row.coin_type, presale_id: row.presale_id } }] : [];
    });
    // One read per coin, and only of the wallets a position is shown of.
    const profits = new Map(await Promise.all((hiddenKinds.includes("trade_sell") ? [] : [...Map.groupBy(shown, ({ coin }) => coin.coin_type)]).map(async ([type, held]) => {
      const read = async () => await dependencies.profits?.(held[0]!.coin, [...new Set(held.flatMap(({ wallets }) => wallets))]) ?? null;
      return [type, await optionalWithinBudget("thesis_profits", read, PROFITS_BUDGET_MS, null) ?? new Map()] as const;
    })));
    const current = await optionalSource("thesis_profits_moved", () => withoutMoved(database(), profits), new Map());
    return { positions: words, holdings: Object.fromEntries(shown.map(({ thesis_id, seen, wallets, coin }) => [thesis_id, thesisHoldingOf(seen.held, wallets, current.get(coin.coin_type))])) };
  }

  async function readPage(coinType: string, author: string | null, before: string | null): Promise<CoinThesesPage> {
    const db = database();
    // The list needs only the 404: stamps are columns, so no supply or price is read. First, so an unlisted coin
    // costs one statement.
    const coin = await readListedCoinRow(db, coinType);
    const [rows, asOf] = await Promise.all([
      readThesisRows(db, { coin: coinType, author, before: cursorOf(before), limit: COIN_THESES_PAGE_SIZE + 1 }),
      readAsOf(db),
    ]);
    const page = rows.slice(0, COIN_THESES_PAGE_SIZE);
    const { shared: sharedOf } = await sharedWalletsOf(page);
    const positions = await readLivePositions(db, sharedOf, coin.coin_type);
    const theses = page.flatMap((row) => {
      const stamp = stampOf(row, sharedOf.get(row.account_id) ?? []);
      const digest = row.balance_atoms === null ? null : row.wallets_digest;
      return thesisOf(row, stamp, liveOf(stamp, digest, positions.get(row.account_id) ?? null)) ?? [];
    });
    const last = page.at(-1);
    return {
      coin_type: coin.coin_type,
      theses,
      next_cursor: rows.length > COIN_THESES_PAGE_SIZE && last ? `${last.created_ms}_${last.thesis_id}` : null,
      as_of: asOf,
    };
  }

  async function create(ctx: SocialRequestContext): Promise<Response> {
    const body = await readSocialJsonWithSchema(ctx.request, coinThesisCreateRequestSchema);
    if (!isValidStructTag(body.coin_type)) throw new SocialRouteError("invalid_request");
    const coinType = normalizeStructTag(body.coin_type);
    const checked = validateWhy(body.text);
    if (!checked.ok) throw new SocialRouteError(checked.code);
    if ((await findBlockedTerm(checked.text)) !== null) throw new SocialRouteError("blocked_term", { extra: { field: "text" } });

    const db = primary();
    const coin = await listedCoin(db, coinType);
    const gate = await eligibility(db, ctx, coin);
    if (gate.reason === "syncing") throw new SocialRouteError("position_syncing");
    if (!gate.stamp) throw new SocialRouteError("not_eligible", { extra: { reason: gate.reason } });
    const { stamp, digest } = gate;
    const accountId = ctx.account!.account_id;
    const thesisId = createId();
    const facts = (await readThesisCoins(db, [coin.coin_type], { nowMs: now(), trackedPoolMarket })).get(coin.coin_type);
    if (!facts) throw new SocialRouteError("not_found");
    const posted = { price_usd: positiveOf(facts.price_usd), market_cap_usd: facts.market_cap_usd };
    const { author, stored } = await ctx.transaction(async (social) => ({
      author: await readThesisAuthor(social, accountId),
      stored: await insertThesis(social, { thesisId, coinType: coin.coin_type, accountId, text: checked.text, stamp, digest, posted, perCoinHour: dependencies.perCoinHour }),
    }), { label: "social.coin_thesis" });
    if ("refused" in stored) {
      throw stored.refused === "thesis_limit"
        ? new SocialRouteError("thesis_limit", { extra: { next_at_ms: stored.next_at_ms } })
        : new SocialRouteError(stored.refused);
    }
    const row: ThesisText = { ...author, thesis_id: thesisId, text: checked.text, created_ms: String(stored.created_ms) };
    if (body.card) {
      const position = stamp.position === "shared" ? thesisPositionOf(stamp, untouched(stamp)) : null;
      const thesis = cardOf({ ...row, likes: 0, posted_usd: posted.price_usd, posted_market_cap_usd: posted.market_cap_usd }, facts, position)!;
      const answer: ThesisPosted = { thesis, next_at_ms: stored.created_ms + THESIS_EVERY_MS };
      return ctx.json(answer, 201);
    }
    // Posted from the wallets it names, at the balance it names.
    const current: LivePosition = stamp.position === "shared" && digest !== null ? { balance: stamp.balance_atoms, digest } : null;
    return ctx.json(thesisOf(row, stamp, liveOf(stamp, digest, current)), 201);
  }

  return Object.freeze({
    LIST: kit.route({ name: SOCIAL_COIN_THESES_ROUTE, auth: "none", bucket: "social_read", cache: "public-fresh" }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const authorParam = socialSingle(params, "author");
      const author = authorParam === null ? null : socialParameter(socialCallsignSchema, authorParam, "author");
      const before = beforeOf(params);
      const feedParam = socialSingle(params, "feed");
      if (feedParam !== null) {
        const order = socialParameter(feedSchema, feedParam, "feed");
        const coin = params.has("coin") ? parseMarketCoin(params) : null;
        // Top is one page.
        if (order === "top" && before !== null) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "before" } });
        return cachedResponse(ctx, dependencies.feedCache, JSON.stringify([order, coin, author, before, ctx.hiddenKinds]),
          () => readFeed({ order, coin, author, before: cursorOf(before) }, ctx.hiddenKinds), { fresh: true });
      }
      const coin = parseMarketCoin(params);
      return cachedResponse(ctx, dependencies.cache, JSON.stringify([coin, author, before]), () => readPage(coin, author, before), { fresh: true });
    }),
    HOLDINGS: kit.route({ name: SOCIAL_THESIS_HOLDINGS_ROUTE, auth: "if_sent", account: "resolve", bucket: "social_read", cache: "private" }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const ids = socialParameter(holdingIdsSchema, (socialSingle(params, "theses") ?? "").split(","), "theses");
      const only = socialSingle(params, "only");
      if (only !== null) socialParameter(onlySchema, only, "only");
      return ctx.json(await readHoldings([...new Set(ids)], ctx.hiddenKinds, ctx.account?.account_id ?? null, only !== null));
    }),
    ELIGIBILITY: kit.route(
      { name: SOCIAL_COIN_THESIS_ELIGIBILITY_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
      async (ctx) => {
        const params = new URL(ctx.request.url).searchParams;
        if (!params.has("coin")) {
          const turn: ThesisTurn = { next_at_ms: await readNextThesisMs(primary(), ctx.account!.account_id) };
          return ctx.json(turn);
        }
        const db = database();
        const coin = await listedCoin(db, parseMarketCoin(params));
        const gate = await eligibility(db, ctx, coin);
        const answer: CoinThesisEligibility = { coin_type: coin.coin_type, eligible: gate.stamp !== null, reason: gate.reason, stamp: gate.stamp };
        return ctx.json(answer);
      },
    ),
    CREATE: kit.route({ name: SOCIAL_COIN_THESIS_CREATE_ROUTE, auth: "account", account: "required", bucket: "social_why" }, create),
    FOLLOWING: kit.route(
      { name: SOCIAL_THESES_FOLLOWING_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
      async (ctx) => {
        const params = new URL(ctx.request.url).searchParams;
        const before = cursorOf(beforeOf(params));
        const coin = params.has("coin") ? parseMarketCoin(params) : null;
        return ctx.json(await readFeed({ order: "new", coin, authors: await readFollowedAccounts(primary(), ctx.account!.account_id), before }, ctx.hiddenKinds));
      },
    ),
    DELETE: kit.route({ name: SOCIAL_THESIS_DELETE_ROUTE, auth: "account", account: "required", bucket: "social_why" }, async (ctx) => {
      const thesisId = thesisIdOf(ctx.request, SOCIAL_THESIS_PATH);
      await ctx.transaction((social) => deleteThesis(social, thesisId, ctx.account!.account_id), { label: "social.thesis-delete" });
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "X-Request-ID": ctx.requestId } });
    }),
    REPORT: kit.route({ name: SOCIAL_THESIS_REPORT_ROUTE, auth: "account", account: "required", bucket: "social_report" }, async (ctx) => {
      const thesisId = thesisIdOf(ctx.request, SOCIAL_THESIS_REPORTS_PATH);
      const { reason } = await readSocialJsonWithSchema(ctx.request, socialWhyReportRequestSchema);
      const stored = await ctx.transaction((social) => reportThesis(social, thesisId, ctx.account!.account_id, reason), { label: "social.thesis-report" });
      return ctx.json({ thesis_id: thesisId, already_reported: !stored }, stored ? 201 : 200);
    }),
  });
}

export type SocialCoinThesesRoutes = ReturnType<typeof createSocialCoinThesesRoutes>;
