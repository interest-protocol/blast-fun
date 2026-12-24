import { randomUUID } from "node:crypto";

import { isValidStructTag, normalizeStructTag } from "@mysten/sui/utils";
import { z } from "zod";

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
  coinThesisCreateRequestSchema,
  type CoinThesesPage,
  type CoinThesis,
  type CoinThesisEligibility,
  type CoinThesisStamp,
} from "@blast/core/modules/social/contracts/coin-theses.ts";
import type { FeedItemAccountActor } from "@blast/core/modules/social/contracts/items.ts";
import type { SocialAccountWallet } from "@blast/core/modules/social/contracts/me.ts";
import { socialCallsignSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { validateWhy } from "@blast/core/modules/social/whys/validate.ts";
import { actorOf, type IdentityRow } from "@blast/server/modules/social/home/aggregate.ts";
import type { HoldersReadContext } from "@blast/server/modules/social/home/holders.ts";
import { parseMarketCoin } from "@blast/server/modules/social/home/market.ts";
import { cachedResponse } from "@blast/server/modules/social/home/route.ts";
import { readAsOf } from "@blast/server/modules/social/items/as-of.ts";
import type { ReadCache } from "@blast/server/modules/social/read-cache.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { socialParameter, socialSingle } from "@blast/server/modules/social/route-kit/validation.ts";
import { liveLineOf, readLivePositions, type LivePosition } from "./live.ts";
import { readSharedWallets } from "./shared-wallets.ts";
import { PRIVATE_STAMP, checkEligibility, readListedCoin, readListedCoinRow, walletsDigest, type ListedCoin } from "./stamp.ts";
import { insertThesis, readThesisRows, type ThesisRow } from "./store.ts";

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
  now?: () => number;
  createId?: () => string;
  /** Rows per wallet the traded probe reads (tests lower it). */
  rowsPerWallet?: number;
}>;

const cursorSchema = z.string().regex(COIN_THESES_CURSOR_PATTERN);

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

/** The thesis as the list and the post answer it. `earlier_count` only in the one-row-per-author list. */
function thesisOf(row: ThesisText, stamp: CoinThesisStamp, live: CoinThesis["live"]): CoinThesis | null {
  const author = actorOf({ account_id: row.account_id, wallet: "" }, new Map([[row.account_id, row]]));
  if (author.type !== "account") return null;
  return {
    thesis_id: row.thesis_id,
    author: author as FeedItemAccountActor,
    text: row.text,
    created_at_ms: Number(row.created_ms),
    ...(row.earlier_count === undefined ? {} : { earlier_count: row.earlier_count }),
    stamp,
    live,
  };
}

const onMain = (): never => {
  throw new SocialRouteError("not_found");
};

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

  async function readPage(coinType: string, author: string | null, before: string | null): Promise<CoinThesesPage> {
    const db = database();
    const cursor = before === null ? null : before.match(COIN_THESES_CURSOR_PATTERN)!;
    // The list needs only the 404: stamps are columns, so no supply or price is read. First, so an unlisted coin
    // costs one statement.
    const coin = await readListedCoinRow(db, coinType);
    const [rows, asOf] = await Promise.all([
      readThesisRows(db, { coin: coinType, author, before: cursor && { ms: cursor[1]!, id: cursor[2]! }, limit: COIN_THESES_PAGE_SIZE + 1 }),
      readAsOf(db),
    ]);
    const page = rows.slice(0, COIN_THESES_PAGE_SIZE);
    const authors = [...new Set(page.map((row) => row.account_id))];
    const walletsOf = authors.length === 0 ? new Map() : await authorWallets.walletsForAccounts(authors);
    const sharedOf = await readSharedWallets(primary(), new Map(authors.map((id) => [id, addressesOf(walletsOf.get(id) ?? [])])));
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
    const account = ctx.account!;
    const thesisId = createId();
    const stored = await ctx.transaction(
      (social) => insertThesis(social, { thesisId, coinType: coin.coin_type, accountId: account.account_id, text: checked.text, stamp, digest, perCoinHour: dependencies.perCoinHour }),
      { label: "social.coin_thesis" },
    );
    if ("refused" in stored) throw new SocialRouteError(stored.refused);
    const identity: IdentityRow = { account_id: account.account_id, callsign: account.callsign, display_name: account.display_name, avatar_url: account.avatar_url, x_handle: account.x_handle, verified: account.verified };
    const row: ThesisText = { ...identity, thesis_id: thesisId, text: checked.text, created_ms: String(stored.created_ms) };
    // Posted from the wallets it names, at the balance it names.
    const now: LivePosition = stamp.position === "shared" && digest !== null ? { balance: stamp.balance_atoms, digest } : null;
    return ctx.json(thesisOf(row, stamp, liveOf(stamp, digest, now)), 201);
  }

  return Object.freeze({
    LIST: kit.route({ name: SOCIAL_COIN_THESES_ROUTE, auth: "none", bucket: "social_read", cache: "public-fresh" }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const coin = parseMarketCoin(params);
      const authorParam = socialSingle(params, "author");
      const author = authorParam === null ? null : socialParameter(socialCallsignSchema, authorParam, "author");
      const beforeParam = socialSingle(params, "before");
      const before = beforeParam === null ? null : socialParameter(cursorSchema, beforeParam, "before");
      return cachedResponse(ctx, dependencies.cache, JSON.stringify([coin, author, before]), () => readPage(coin, author, before), { fresh: true });
    }),
    ELIGIBILITY: kit.route(
      { name: SOCIAL_COIN_THESIS_ELIGIBILITY_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
      async (ctx) => {
        const db = database();
        const coin = await listedCoin(db, parseMarketCoin(new URL(ctx.request.url).searchParams));
        const gate = await eligibility(db, ctx, coin);
        const answer: CoinThesisEligibility = { coin_type: coin.coin_type, eligible: gate.stamp !== null, reason: gate.reason, stamp: gate.stamp };
        return ctx.json(answer);
      },
    ),
    CREATE: kit.route({ name: SOCIAL_COIN_THESIS_CREATE_ROUTE, auth: "account", account: "required", bucket: "social_why" }, create),
    // Built on `main`, whose servers answer every site; here only the paths exist, so the website's relay passes them.
    FOLLOWING: kit.route({ name: SOCIAL_THESES_FOLLOWING_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" }, onMain),
    DELETE: kit.route({ name: SOCIAL_THESIS_DELETE_ROUTE, auth: "account", account: "required", bucket: "social_why" }, onMain),
    REPORT: kit.route({ name: SOCIAL_THESIS_REPORT_ROUTE, auth: "account", account: "required", bucket: "social_report" }, onMain),
  });
}

export type SocialCoinThesesRoutes = ReturnType<typeof createSocialCoinThesesRoutes>;
