import assert from "node:assert/strict";
import test from "node:test";
import type { QueryResultRow } from "pg";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coinThesesPageSchema, coinThesisEligibilitySchema, socialCoinThesesPath, socialCoinThesisEligibilityPath, socialThesisHoldingsPath, type CoinThesesPage } from "@blast/core/modules/social/contracts/coin-theses.ts";
import type { SocialAccount } from "@blast/core/modules/social/contracts/me.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { coinSql } from "@blast/server/modules/social/home/holders.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { LIVE_SQL } from "./live.ts";
import { POSITIONS_SQL } from "./position.ts";
import { createSocialCoinThesesRoutes } from "./route.ts";
import { SHARED_WALLETS_SQL } from "./shared-wallets.ts";
import { STAMP_SQL, TRADED_SQL, walletsDigest } from "./stamp.ts";

const ORIGIN = "https://blast.fun";
const NOW = 1_800_000_000_000;
const COIN = `0x${"c0".repeat(32)}::coin::COIN`;
const A = `0x${"a".repeat(64)}`;
const B = `0x${"b".repeat(64)}`;
const ACCOUNT_ID = "00000000-0000-4000-8000-000000000001";
const AUTHOR_ID = "00000000-0000-4000-8000-0000000000a1";

const account = (callsign: string): SocialAccount => ({
  account_id: ACCOUNT_ID, kind: "new", callsign, display_name: null, avatar_url: null, x_handle: null, verified: false,
  onboarding: { shown: true, completed: true }, privacy: "public", sharing_since_ms: null,
});

type Chain = Readonly<{
  tracked?: boolean;
  sync?: string | null;
  balance?: string;
  traded?: boolean;
  theses?: readonly Record<string, unknown>[];
  /** Whether the wallets are shared now; they are unless told otherwise. */
  shared?: boolean;
  /** A statement that fails. */
  down?: string;
}>;

const thesisRow = (n: number, extra: Record<string, unknown> = {}) => ({
  thesis_id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, account_id: AUTHOR_ID, text: `Thesis ${n}`,
  created_ms: String(NOW - n * 1_000), earlier_count: 0, eligibility: "holds", wallets_digest: walletsDigest([A]),
  as_of_checkpoint: "500", as_of_ms: String(NOW - 5_000), balance_atoms: "1000", decimals: 9, supply_atoms: "100000", price_usd: "0.5",
  basis_complete: false, avg_entry_usd: null, bought_usd: null, sold_usd: null, realized_usd: null,
  callsign: "maya", display_name: "Maya", avatar_url: null, x_handle: null, verified: true, ...extra,
});

function routes(chain: Chain = {}, options: Readonly<{ callsign?: string; blocked?: boolean; signedIn?: boolean }> = {}) {
  const statements: string[] = [];
  const result = <Row extends QueryResultRow>(rows: readonly unknown[]) => ({ rows: rows as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] });
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string) {
      if (sql === coinSql()) {
        statements.push("coin");
        return result<Row>(chain.tracked === false ? [] : [{
          presale_id: null, coin_type: COIN, sale_decimals: 9, pool_id: "0x1", lifecycle: "migrated", price_usd: "0.5", price_as_of_ms: String(NOW - 1_000),
          supply: "100000", launch_id: null, tracked_pool_only: true,
        }]);
      }
      if (sql === STAMP_SQL) {
        statements.push("stamp");
        return result<Row>([{ ready: chain.sync !== null && (chain.sync ?? "ready") === "ready", as_of_checkpoint: "500", as_of_ms: String(NOW - 5_000), balance: chain.balance ?? "0" }]);
      }
      if (sql === TRADED_SQL) {
        statements.push("probe");
        return result<Row>([{ traded: chain.traded ?? false, capped: false }]);
      }
      if (sql.includes("FROM social_coin_theses t")) {
        statements.push(sql.includes("NOT EXISTS") ? "page" : "author_page");
        return result<Row>(chain.theses ?? []);
      }
      if (sql.includes("chain_read_v1.watermark")) {
        statements.push("as_of");
        return result<Row>([{ market_checkpoint: "600", market_timestamp_ms: String(NOW - 2_000), presale_checkpoint: "600", presale_timestamp_ms: String(NOW - 2_000), observed_ms: String(NOW) }]);
      }
      if (sql === SHARED_WALLETS_SQL) {
        statements.push("shared");
        return result<Row>(chain.shared === false ? [] : [ACCOUNT_ID, AUTHOR_ID].map((account_id) => ({ account_id, address: A })));
      }
      if (sql === chain.down) throw new Error("down");
      if (sql === LIVE_SQL) {
        statements.push("live");
        return result<Row>([{ author: AUTHOR_ID, ready: true, balance: "960" }]);
      }
      throw new Error(`unexpected statement ${sql.slice(0, 80)}`);
    },
  };
  const unused = () => { throw new Error("no transaction before the gate passes"); };
  const kit = createSocialRouteKit({
    expectedOrigin: ORIGIN,
    verifyAccessToken: async () => ({ appId: "test", expiration: 2000, issuedAt: 1000, issuer: "privy.io", sessionId: "test", userId: "did:privy:theses" }),
    accounts: { resolve: async () => account(options.callsign ?? "maya"), resolveWallet: async () => null },
    limiter: new MemoryRateLimiter(),
    tradingVisible: () => true,
    primary: unused,
    metricSampleRate: 0,
  });
  const theses = createSocialCoinThesesRoutes({
    kit,
    database: () => db,
    primary: () => db,
    wallets: {
      wallets: async () => { statements.push("wallets"); return [{ address: A, kind: "embedded", linked_at_ms: 0 }]; },
    },
    authorWallets: {
      walletsForAccounts: async (ids) => { statements.push("authors_wallets"); return new Map(ids.map((id) => [id, [{ address: A, kind: "embedded" as const, linked_at_ms: 0 }]])); },
    },
    findBlockedTerm: async (text) => (options.blocked && text.includes("rug") ? "rug" : null),
    perCoinHour: 60,
    cache: createReadCache<CoinThesesPage>(10_000, 16, () => NOW),
    now: () => NOW,
  });
  const auth: Record<string, string> = options.signedIn === false ? {} : { authorization: "Bearer test" };
  return {
    statements,
    list: (query: string, method = "GET") => theses.LIST(new Request(`${ORIGIN}${query}`, { method }), testClient()),
    holdings: (query: string) => theses.HOLDINGS(new Request(`${ORIGIN}${query}`), testClient()),
    eligibility: (query: string, method = "GET") => theses.ELIGIBILITY(new Request(`${ORIGIN}${query}`, { method, headers: auth }), testClient()),
    create: (body: unknown) => theses.CREATE(new Request(`${ORIGIN}/api/social/me/home/theses`, {
      method: "POST", headers: { ...auth, origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body),
    }), testClient()),
  };
}

const errorCode = async (response: Response) => ((await response.json()) as { error: { code: string; reason?: string } }).error;

test("the list is public and fresh: shared 10 s, never stale, reads no caller, answers HEAD", async () => {
  const fixture = routes({ theses: [thesisRow(1)] });
  const response = await fixture.list(socialCoinThesesPath(COIN));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, s-maxage=10");
  const page = coinThesesPageSchema.parse(await response.json());
  assert.deepEqual(page.theses.map((thesis) => [thesis.author.callsign, thesis.earlier_count, thesis.live]), [["maya", 0, { state: "still_holds" }]]);
  assert.deepEqual(fixture.statements.sort(), ["as_of", "authors_wallets", "coin", "live", "page", "shared"], "an origin miss: coin, page, watermark, wallets, shared wallets and one live statement");
  const again = await fixture.list(socialCoinThesesPath(COIN), "HEAD");
  assert.equal(again.status, 200);
  assert.equal(fixture.statements.length, 6, "the process cache answers the repeat");
});

test("a thesis is private while its author shares no wallet, and one stored without a position stays so", async () => {
  const PRIVATE = { stamp: { position: "private" }, live: null };
  const read = async (chain: Chain) => {
    const fixture = routes(chain);
    const page = coinThesesPageSchema.parse(await (await fixture.list(socialCoinThesesPath(COIN))).json());
    return { statements: fixture.statements, shown: page.theses.map(({ stamp, live }) => ({ stamp, live })) };
  };
  const stored = { theses: [thesisRow(1)] };
  const none = await read({ ...stored, shared: false });
  assert.deepEqual(none.shown, [PRIVATE]);
  assert.equal(none.statements.includes("live"), false, "no position is read for a private author");
  assert.equal((await read(stored)).shown[0]!.stamp.position, "shared", "the stored position again once a wallet is shared");
  assert.deepEqual((await read({ theses: [thesisRow(1, { wallets_digest: walletsDigest([A, B]) })] })).shown, [PRIVATE], "stamped from another set");
  const withoutPosition = { theses: [thesisRow(1, { eligibility: null, wallets_digest: null, as_of_checkpoint: null, as_of_ms: null, balance_atoms: null, decimals: null, supply_atoms: null, price_usd: null })] };
  assert.deepEqual((await read(withoutPosition)).shown, [PRIVATE]);
});

test("the list pages by an opaque cursor and reads one author's theses with author=", async () => {
  const rows = Array.from({ length: 21 }, (_, index) => thesisRow(index + 1));
  const fixture = routes({ theses: rows });
  const page = coinThesesPageSchema.parse(await (await fixture.list(socialCoinThesesPath(COIN))).json());
  assert.equal(page.theses.length, 20);
  assert.equal(page.next_cursor, `${rows[19]!.created_ms}_${rows[19]!.thesis_id}`);
  const author = routes({ theses: [thesisRow(1, { earlier_count: undefined })] });
  const own = coinThesesPageSchema.parse(await (await author.list(socialCoinThesesPath(COIN, { author: "maya", before: page.next_cursor! }))).json());
  assert.equal("earlier_count" in own.theses[0]!, false);
  assert.equal(own.next_cursor, null);
  assert.ok(author.statements.includes("author_page"));
});

test("holdings are asked for by one to fifty thesis ids", async () => {
  const ids = Array.from({ length: 51 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
  const fixture = routes();
  for (const asked of [[], ["x"], ids]) {
    const response = await fixture.holdings(socialThesisHoldingsPath(asked));
    assert.deepEqual([response.status, (await errorCode(response)).code], [400, "invalid_parameter"]);
  }
  assert.equal((await fixture.holdings("/api/social/home/theses/holdings")).status, 400);
  assert.equal((await fixture.holdings(`${socialThesisHoldingsPath(ids.slice(0, 1))}&only=profits`)).status, 400);
  assert.deepEqual(fixture.statements, []);
});

test("a reader's holdings fail when the positions can't be read, and are empty only when nobody shares with them", async () => {
  const held = { theses: [{ ...thesisRow(1), coin_type: COIN, presale_id: null }] };
  const asked = socialThesisHoldingsPath([held.theses[0]!.thesis_id]);
  const failed = await routes({ ...held, down: POSITIONS_SQL }).holdings(asked);
  assert.equal(failed.status, 503, "an empty answer would take every position off the page");
  assert.match(failed.headers.get("cache-control")!, /no-store/);
  const unshared = await routes({ ...held, down: POSITIONS_SQL, shared: false }).holdings(asked);
  assert.deepEqual([unshared.status, await unshared.json()], [200, { positions: {}, holdings: {} }]);
});

test("the list refuses bad parameters and a coin that is not a tracked pool's", async () => {
  const fixture = routes({ tracked: false });
  for (const query of ["", "?coin=not-a-coin", `?coin=${encodeURIComponent(COIN)}&before=x`,
    `?coin=${encodeURIComponent(COIN)}&before=9999999999999999_00000000-0000-4000-8000-000000000001`, `?coin=${encodeURIComponent(COIN)}&author=A!`]) {
    const response = await routes().list(`/api/social/home/theses${query}`);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  const missing = await fixture.list(socialCoinThesesPath(COIN));
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  assert.deepEqual(fixture.statements, ["coin"], "an unlisted coin costs one statement");
});

test("eligibility needs an account, is private, and answers every reason with its stamp", async () => {
  assert.equal((await routes({}, { signedIn: false }).eligibility(socialCoinThesisEligibilityPath(COIN))).status, 401);
  const holder = routes({ balance: "1000" });
  const response = await holder.eligibility(socialCoinThesisEligibilityPath(COIN));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const answer = coinThesisEligibilitySchema.parse(await response.json());
  assert.ok(answer.stamp?.position === "shared");
  assert.deepEqual([answer.eligible, answer.reason, answer.stamp.balance_atoms, answer.stamp.price_usd], [true, "holds", "1000", "0.5"]);
  assert.deepEqual(holder.statements, ["coin", "wallets", "stamp", "shared"]);
  const unshared = coinThesisEligibilitySchema.parse(await (await routes({ balance: "1000", shared: false }).eligibility(socialCoinThesisEligibilityPath(COIN))).json());
  assert.deepEqual(unshared, { coin_type: COIN, eligible: true, reason: "holds", stamp: { position: "private" } });
  assert.equal((await holder.eligibility(socialCoinThesisEligibilityPath(COIN), "HEAD")).status, 200);
  const cases = [
    [{ traded: true }, true, "traded"],
    [{}, false, "not_found_trade"],
    [{ sync: "syncing", balance: "1000" }, false, "syncing"],
    [{ sync: null, balance: "1000" }, false, "syncing"],
  ] as const;
  for (const [chain, eligible, reason] of cases) {
    const body = coinThesisEligibilitySchema.parse(await (await routes(chain).eligibility(socialCoinThesisEligibilityPath(COIN))).json());
    assert.deepEqual([body.eligible, body.reason, body.stamp === null], [eligible, reason, !eligible], reason);
  }
  assert.equal((await routes({ tracked: false }).eligibility(socialCoinThesisEligibilityPath(COIN))).status, 404);
});

test("a post refuses, before any transaction: the why rules, blocked terms, an unlisted coin and every ineligible reason", async () => {
  const post = (chain: Chain, body: unknown, options = {}) => routes(chain, options).create(body);
  assert.equal((await routes({}, { signedIn: false }).create({ coin_type: COIN, text: "Up only" })).status, 401);
  for (const body of [{ coin_type: COIN }, { coin_type: COIN, text: "x", extra: 1 }, { coin_type: "nope", text: "Up only" }]) {
    const response = await post({ balance: "1" }, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  for (const [text, code] of [["", "why_empty"], ["two\nlines", "why_invalid"], ["x".repeat(281), "why_too_long"], ["see blast.fun", "why_has_link"]] as const) {
    const response = await post({ balance: "1" }, { coin_type: COIN, text });
    assert.equal(response.status, 422, code);
    assert.equal((await errorCode(response)).code, code);
  }
  const blocked = await post({ balance: "1" }, { coin_type: COIN, text: "a rug" }, { blocked: true });
  assert.deepEqual([blocked.status, (await errorCode(blocked)).code], [422, "blocked_term"]);
  assert.equal((await post({ tracked: false, balance: "1" }, { coin_type: COIN, text: "Up only" })).status, 404);
  const syncing = await post({ sync: "syncing", balance: "1" }, { coin_type: COIN, text: "Up only" });
  assert.deepEqual([syncing.status, (await errorCode(syncing)).code], [503, "position_syncing"]);
  assert.ok(syncing.headers.has("retry-after"));
  const noTrade = await post({}, { coin_type: COIN, text: "Up only" });
  assert.equal(noTrade.status, 403);
  assert.deepEqual(await errorCode(noTrade), { code: "not_eligible", message: "Only holders and past traders of this coin can post a thesis.", reason: "not_found_trade" });
});

test("an account with no callsign can't post: 403 not_eligible, reason no_callsign, no wallet read", async () => {
  const fixture = routes({ balance: "1000" }, { callsign: "" });
  const response = await fixture.create({ coin_type: COIN, text: "Up only" });
  assert.equal(response.status, 403);
  assert.deepEqual(await errorCode(response), { code: "not_eligible", message: "Only holders and past traders of this coin can post a thesis.", reason: "no_callsign" });
  assert.deepEqual(fixture.statements, ["coin"]);
  const eligibility = coinThesisEligibilitySchema.parse(await (await routes({ balance: "1000" }, { callsign: "" }).eligibility(socialCoinThesisEligibilityPath(COIN))).json());
  assert.deepEqual([eligibility.eligible, eligibility.reason], [false, "no_callsign"]);
});
