import assert from "node:assert/strict";
import test from "node:test";
import { ObjectError } from "@mysten/sui/client";

import { encodeCursor } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { holdersCursor } from "#web/modules/launchpad-contract/browser-holders.ts";
import { ALL_HOLDERS_MAX, holderWallets, readCoinHolders, type HolderCount } from "./coin-holders.ts";

const COIN = `0x${"3".repeat(64)}::froggy::FROGGY`;
const LAUNCH = `0x${"c".repeat(64)}`;
const wallet = (n: number) => `0xa${n.toString(16).padStart(63, "0")}`;
const wallets = (count: number, from = 1) => Array.from({ length: count }, (_, at) => wallet(from + at));
const EXCHANGE = wallet(3);
const BURN = `0x${"dead".padStart(64, "0")}`;

type Chain = Readonly<{
  /** Every holder, largest first; a function gives them as they stand at the nth page read. */
  holders: readonly string[] | ((page: number) => readonly string[]);
  /** The pool that holds the coin: a launch's curve unless said. */
  pool?: string;
  counted?: boolean;
  covered?: boolean;
  lagMs?: number;
}>;

/** blast-infra as the browser meets it, over `chain`'s holders. The largest holds 1,000,000, each next one less. */
function market({ holders, pool = `blast_curve:${LAUNCH}`, counted = true, covered = true, lagMs = 400 }: Chain) {
  let pages = 0;
  const at = (page: number) => (typeof holders === "function" ? holders(page) : holders);
  const balances = new Map<string, number>();
  const balance = (address: string) => {
    if (!balances.has(address)) balances.set(address, 1_000_000 - balances.size);
    return balances.get(address)!;
  };
  at(0).forEach(balance);
  const fetcher = async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const now = Date.now();
    const provenance = { network: "mainnet", deployment_fingerprint: "5".repeat(64), checkpoint: 40, timestamp_ms: now - lagMs, observed_ms: now, lag_ms: lagMs };
    const answer = (body: object, status = 200) => Response.json({ provenance, ...body }, { status });
    if (url.pathname.endsWith("/status")) return answer({});
    if (!covered) return answer({ error: { code: "not_found", message: "no launched coin" } }, 404);
    if (url.pathname.endsWith("/links")) {
      const listed = at(0).slice(0, 200);
      return answer({
        coin: COIN, live_supply: "1000000000000", linked_share_bps: "0", linked_clusters: 0, clusters: [], links: [], checkpoint: 40, timestamp_ms: now,
        coverage: { holders: listed.length, changes_per_holder: 0, dust_floor: "0" },
        holders: listed.map((address) => ({
          address, balance: String(balance(address)), share_bps: "0", cluster: null, bundled: false,
          service: address === EXCHANGE ? { kind: "exchange", name: "An exchange" } : null,
        })),
      });
    }
    if (url.pathname.endsWith("/holders")) {
      const standing = at((pages += 1));
      const rows = [...standing].map((address) => ({ address, balance: balance(address) })).sort((a, b) => b.balance - a.balance);
      const held = rows.reduce((sum, row) => sum + row.balance, 0);
      const share = (amount: number) => String(Math.floor((amount * 10_000) / held));
      const cursor = url.searchParams.get("cursor");
      const after = cursor ? Number(JSON.parse(Buffer.from(cursor, "base64url").toString()).t[0]) : Infinity;
      const left = rows.filter((row) => row.balance < after);
      const page = left.slice(0, 100);
      const last = page.at(-1);
      const top10 = rows.slice(0, 10).reduce((sum, row) => sum + row.balance, 0);
      return answer({
        coin: COIN, snapshot: { state: "complete", checkpoint: 40, timestamp_ms: now }, holder_count: String(rows.length), held_supply: String(held),
        top_1: { amount: String(rows[0]!.balance), share_bps: share(rows[0]!.balance) }, top_10: { amount: String(top10), share_bps: share(top10) },
        holders: page.map((row) => ({ address: row.address, balance: String(row.balance), share_bps: share(row.balance) })),
        next_cursor: last && left.length > page.length ? encodeCursor(holdersCursor(LAUNCH), [], [String(last.balance).padStart(20, "0"), last.address]) : null,
      });
    }
    const window = { volume_quote: "0", volume_usd: null, buys: 0, sells: 0, trades: 0 };
    return answer({
      coin: COIN, current_pool: pool, pools: [pool], decimals: "9", quote_decimals: "9", creator: null, creator_source: null, supply: "1000000000000",
      market_cap: null, holders: counted ? at(0).length : null, windows: { "24h": window, all: window },
    });
  };
  return browserMarketDependencies(null, fetcher as typeof fetch);
}

/** Sui, where `objects` are objects and every other address is none. */
const node = (objects: readonly string[] = [], failing = false) => {
  const asked: number[] = [];
  return {
    asked,
    core: {
      async getObjects({ objectIds }: { objectIds: string[] }) {
        asked.push(objectIds.length);
        return {
          objects: objectIds.map((objectId) => {
            if (failing) return new ObjectError("unknown", "node trouble", { reason: "unknown", objectId });
            if (objects.includes(objectId)) return { objectId } as never;
            return new ObjectError("notExists", "no such object", { reason: "notFound", objectId });
          }),
        };
      },
    },
  };
};

async function filled(chain: Chain, count: HolderCount, { sender = null as string | null, sui = node() } = {}) {
  const deps = market(chain);
  return holderWallets((await readCoinHolders(COIN, deps))!, count, sender, deps, sui);
}

test("the largest holders fill the count, in order, past every address that is not a holder's own wallet", async () => {
  const [, second, , , fifth] = wallets(5);
  const paid = await filled({ holders: [BURN, ...wallets(180)] }, "50", { sender: second!, sui: node([fifth!]) });
  const left = [second, EXCHANGE, fifth];
  assert.deepEqual(paid, wallets(60).filter((address) => !left.includes(address)).slice(0, 50));
});

test("a coin with fewer than 200 holders is known whole", async () => {
  const holders = await readCoinHolders(COIN, market({ holders: wallets(120), pool: `cetus:${LAUNCH}` }));
  assert.equal(holders?.total, 119, "the exchange is not one of them");
  assert.equal((await filled({ holders: wallets(120) }, "all")).length, 119);
});

test("All reads every page of a larger launch, each wallet once", async () => {
  const sui = node();
  const paid = await filled({ holders: [...wallets(449), BURN] }, "all", { sui });
  assert.deepEqual(paid, wallets(449).filter((address) => address !== EXCHANGE));
  assert.ok(sui.asked.every((size) => size <= 50));
});

test("pages that shifted under a trade are read again, and never paid as they are", async () => {
  // Wallet 40 sells out between the first two pages: page two starts where page one ended, so 40 is met but no longer holds.
  const before = wallets(300);
  const after = before.filter((address) => address !== wallet(40));
  const once = await filled({ holders: (page) => (page <= 1 ? before : after) }, "all");
  assert.deepEqual(once, after.filter((address) => address !== EXCHANGE));
  await assert.rejects(filled({ holders: (page) => (page % 3 === 1 || page === 0 ? before : after) }, "all"), /kept changing/);
});

test("All is off for a coin whose other holders nobody can name", async () => {
  for (const chain of [{ pool: `cetus:${LAUNCH}` }, { counted: false }]) {
    const holders = await readCoinHolders(COIN, market({ holders: wallets(250), ...chain }));
    assert.equal(holders?.total, null);
    assert.equal(holders?.largest.length, 199);
    await assert.rejects(filled({ holders: wallets(250), ...chain }, "all"), /Only the largest/);
  }
  assert.ok(ALL_HOLDERS_MAX <= 10_000, "an airdrop pays at most 10,000 wallets");
});

test("a coin that grew past the most All pays since it was chosen fills nothing", async () => {
  const grown = wallets(ALL_HOLDERS_MAX + 1);
  await assert.rejects(filled({ holders: (page) => (page === 0 ? grown.slice(0, ALL_HOLDERS_MAX) : grown) }, "all"), /Too many holders/);
});

test("a coin nobody follows has no list, and an old list or a failed check fills nothing", async () => {
  assert.equal(await readCoinHolders(COIN, market({ holders: [], covered: false })), null);
  await assert.rejects(readCoinHolders(COIN, market({ holders: wallets(60), lagMs: 3_600_000 })), /unavailable/);
  await assert.rejects(filled({ holders: wallets(60) }, "50", { sui: node([], true) }));
});
