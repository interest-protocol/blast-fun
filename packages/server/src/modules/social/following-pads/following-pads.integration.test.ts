import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { cachedMarketUpstream } from "@blast/server/modules/launchpad-market/public-cache.ts";
import { createMarketRoutes } from "@blast/server/modules/launchpad-market/routes.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { createPublicPresaleReader } from "../presales/public-reads.ts";
import { createFollowingPadRoutes } from "./route.ts";

/** One coin's lists for two signed-in people and a guest, through the real route kit, accounts and shared cache. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const INFRA = "https://infra.test";
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 4, statementTimeoutMs: 10_000 };
const LAUNCH = hex("0bad00");
const LINKED = 1_790_000_000_000;
const PEOPLE = ["ann", "bob", "cat", "dan"] as const;
type Person = (typeof PEOPLE)[number];
const idOf = (person: Person) => uuid(0xc00 + PEOPLE.indexOf(person));
const walletOf = (person: Person, n = 0) => hex(`c0c${PEOPLE.indexOf(person)}${n}`);

type Asked = { wallets?: string[]; since?: number[]; wallet?: string; limit?: number; before?: string };

/** blast-infra with a ledger of wallets: it ranks everybody, and lists of a request only what the request may see. */
function infra() {
  const tape = [
    { place: 9, trader: walletOf("cat"), timestamp_ms: LINKED + 5_000 },
    { place: 8, trader: walletOf("ann"), timestamp_ms: LINKED + 4_000 },
    { place: 7, trader: walletOf("cat"), timestamp_ms: LINKED - 1 },
    { place: 6, trader: walletOf("ann", 1), timestamp_ms: LINKED - 5_000 },
    { place: 5, trader: walletOf("cat"), timestamp_ms: LINKED - 9_000 },
  ].map((trade) => ({ ...trade, history_known: true, gain_usd: "3", realized_usd: "5", held: "70", action: "sell_part", sold_bps: "3000", labels: ["whale", "top_trader"], amount_usd: "12", added_later: "8", cursor: `${trade.place}-1-2` }));
  const ranks = [walletOf("dan"), walletOf("cat"), walletOf("ann"), walletOf("bob")].map((address, n) => ({ address, balance: "70", held_bps: "10000", rank: n + 1, history_known: true, realized_usd: "0", unrealized_usd: String(100 - n), profit_usd: String(100 - n), profit_bps: "0" }));
  const bodies: Asked[] = [];
  let rankings = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const asked: Asked = init?.method === "POST" ? JSON.parse(String(init.body)) : Object.fromEntries(url.searchParams);
    if (init?.method === "POST") bodies.push(asked);
    const stamp = { provenance: { checkpoint: 9, timestamp_ms: LINKED }, wallets_checkpoint: 9 };
    if (url.pathname.endsWith("/traders")) {
      rankings += 1;
      const traders = ranks.filter(({ address }) => asked.wallets?.includes(address) ?? true);
      return Response.json({ ...stamp, traders, total: traders.length, next_offset: null, wallet: ranks.find(({ address }) => address === asked.wallet) ?? null });
    }
    const since = new Map(asked.wallets!.map((wallet, n) => [wallet, asked.since![n]!]));
    const found = tape.filter((trade) => trade.timestamp_ms >= (since.get(trade.trader) ?? Infinity) && (!asked.before || trade.cursor < asked.before));
    const trades = found.slice(0, asked.limit ?? 25);
    return Response.json({ ...stamp, trades, next_before: found.length > trades.length ? trades.at(-1)!.cursor : null });
  };
  return { fetch, bodies, tape, rankings: () => rankings };
}

test("two people and a guest each get their own lists of a coin, and no trace of a trade that isn't said to be anybody's", { skip }, async () => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 2 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL, "following-pads-web");
  try {
    for (const person of PEOPLE) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at, privacy, sharing_since) VALUES ($1, $2, $3, now(), now(), 'public', to_timestamp($4 / 1000.0))`,
        [idOf(person), `did:privy:${person}`, person, LINKED],
      );
      for (const n of [0, 1]) await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [walletOf(person, n), idOf(person), LINKED]);
    }
    const follow = (person: Person, target: Person) => admin.query(
      "INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES ($1, 'account', $2, 'user')", [idOf(person), idOf(target)]);
    await follow("ann", "cat");
    await follow("bob", "dan");

    const blast = infra();
    const upstream = cachedMarketUpstream({ origin: INFRA, fetch: blast.fetch }, createPublicPresaleReader());
    const routes = createFollowingPadRoutes({
      kit: createSocialRouteKit({
        tradingVisible: () => true,
        expectedOrigin: ORIGIN,
        verifyAccessToken: async (token) => ({ appId: "test", expiration: 0, issuedAt: 0, issuer: "privy.io", sessionId: "s-1", userId: `did:privy:${token}` }),
        limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "following-pads-fixture-pepper-01234" }),
        accounts: new PostgresSocialAccounts(() => web),
        primary: () => web,
      }),
      primary: () => autocommitReader(web, "social", { label: "test" }),
      upstream: () => upstream,
    });
    const get = async (list: keyof typeof routes, as: Person | null, query = "") => {
      const path = list === "mine" ? `pads/coins/${LAUNCH}/trades` : `following/pads/coins/${LAUNCH}/${list}`;
      const response = await routes[list](new Request(`${ORIGIN}/api/social/me/${path}${query}`, { headers: as ? { authorization: `Bearer ${as}` } : {} }), testClient());
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      return { status: response.status, body: await response.json() };
    };
    const own = `?wallet=${walletOf("bob")}`;
    const rowOf = async (as: Person, whose: Person) => (await get("traders", as, `?wallet=${walletOf(whose)}`)).body.wallet?.rank ?? null;

    // The same address, asked by both at once and by nobody: a wallet's own row is for its owner.
    const [ann, bob, guest] = await Promise.all([get("traders", "ann", own), get("traders", "bob", own), get("traders", null, own)]);
    assert.deepEqual([ann, bob].map(({ body }) => body.traders.map(({ address, rank }: { address: string; rank: number }) => [address, rank])), [[[walletOf("cat"), 2]], [[walletOf("dan"), 1]]]);
    assert.deepEqual([ann.body.wallet, bob.body.wallet.rank, guest.status], [null, 4, 401]);
    assert.deepEqual([await rowOf("ann", "ann"), await rowOf("ann", "cat"), await rowOf("ann", "dan")], [3, 2, null], "one's own, a followed one that shares, a stranger's");
    for (const list of ["trades", "holders", "mine"] as const) assert.equal((await get(list, null)).status, 401, list);

    // Cat's two trades from before the wallet was linked: neither they nor their places are in any page of Ann's.
    const first = await get("trades", "ann", "?limit=1");
    assert.deepEqual([first.body.trades.map(({ place }: { place: number }) => place), first.body.next_before], [[9], null]);
    for (const hidden of blast.tape.filter(({ trader, timestamp_ms: at }) => trader === walletOf("cat") && at < LINKED)) assert.ok(!JSON.stringify(first.body).includes(hidden.cursor));
    assert.deepEqual((await get("trades", "ann", `?before=9-1-2`)).body.trades, []);
    assert.deepEqual((await get("trades", "bob")).body.trades, []);

    // A person's own wallets, both of them, with everything they ever did, a page at a time.
    const pages = [await get("mine", "ann", "?limit=1")];
    pages.push(await get("mine", "ann", `?limit=1&before=${pages[0]!.body.next_before}`));
    assert.deepEqual(pages.map(({ body }) => [body.trades.map(({ place }: { place: number }) => place), body.next_before]), [[[8], "8-1-2"], [[6], null]]);
    assert.deepEqual((await get("mine", "bob")).body.trades, []);

    // Hidden portfolios are out of the lists of what people hold and made, and stay in the trades.
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [idOf("cat")]);
    const before = blast.bodies.length;
    assert.deepEqual((await get("traders", "ann")).body, { wallets_checkpoint: null, traders: [], total: 0, next_offset: null, wallet: null });
    assert.equal(blast.bodies.length, before, "nothing is ranked to list nobody");
    assert.deepEqual([await rowOf("ann", "cat"), blast.bodies.length], [null, before], "nor is the wallet's row told");
    assert.equal(await rowOf("ann", "ann"), 3, "one's own rank needs nobody else in the list");
    // There, nothing says what the wallet holds or made, a field this server doesn't know included.
    assert.deepEqual((await get("trades", "ann")).body.trades, [{
      place: null, trader: walletOf("cat"), timestamp_ms: LINKED + 5_000, cursor: "9-1-2", amount_usd: "12", labels: [],
      history_known: null, gain_usd: null, realized_usd: null, held: null, action: null, sold_bps: null, added_later: null,
    }]);
    // Nor does the list of one label tell that it is theirs.
    const asked = blast.bodies.length;
    for (const label of ["whale", "top_trader", "sniper", "dev"]) assert.deepEqual((await get("trades", "ann", `?label=${label}`)).body.trades, [], label);
    assert.equal(blast.bodies.length, asked);
    // One's own trades keep everything, whatever others may see.
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [idOf("ann")]);
    assert.deepEqual((await get("mine", "ann", "?limit=1")).body.trades[0].held, "70");
    await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [idOf("cat")]);
    assert.deepEqual((await get("trades", "ann", "?label=whale")).body.trades.map(({ held, realized_usd: made }: { held: string; realized_usd: string }) => [held, made]), [["70", "5"]]);

    // A block, by either of the two, ends all of it, though Ann's follow is still there. Blocked people are not told.
    for (const [blocker, blocked] of [["cat", "ann"], ["ann", "cat"]] as const) {
      await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [idOf(blocker), idOf(blocked)]);
      const sent = blast.bodies.length;
      for (const list of ["trades", "holders", "traders"] as const) assert.deepEqual((await get(list, "ann")).body[list], [], `${blocker} blocked ${blocked}: ${list}`);
      assert.deepEqual([await rowOf("ann", "cat"), blast.bodies.length], [null, sent], "nobody is asked about");
      assert.equal((await get("traders", "bob")).body.traders.length, 1, "other people's lists stay");
      await admin.query("DELETE FROM social_account_blocks");
    }
    assert.equal((await get("trades", "ann")).body.trades.length, 1);

    // The public ranking is one read for everybody, and one with a wallet's own row is nobody else's.
    const market = createMarketRoutes({ limiter: null, upstream: () => upstream });
    const ranking = async (query = "") => {
      const response = await market.handle(new Request(`${ORIGIN}/api/launchpad/market/pads/coins/${LAUNCH}/traders${query}`), testClient());
      return { cache: response.headers.get("cache-control")!, body: await response.json() };
    };
    const made = blast.rankings();
    const all = await Promise.all(Array.from({ length: 50 }, () => ranking()));
    assert.equal(blast.rankings(), made + 1);
    assert.ok(all.every(({ cache, body }) => cache.startsWith("public") && body.traders.length === 4 && body.wallet === null));
    const [mine, theirs] = await Promise.all([ranking(`?wallet=${walletOf("ann")}`), ranking(own)]);
    assert.deepEqual([mine, theirs].map(({ cache, body }) => [cache, body.wallet.rank]), [["private, no-store", 3], ["private, no-store", 4]]);
  } finally {
    await Promise.all([web.end(), admin.end()]);
    await database.drop();
  }
});
