import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, mock, test } from "node:test";
import { clearCoinCatalog, coreCoin, installCoinCatalog, installedCoinCatalog, listedCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

/** What the API answers, what Next runs after the page is sent, and the region's copy. */
const site = { answer: (): Response => Response.json({ coins: LISTED_COIN_ROWS }), reads: 0, later: [] as (() => Promise<void>)[], region: undefined as unknown, building: false };
Object.assign(globalThis, { listedCoinsSite: site });

const stub = (source: string) => ({ shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(`const site = globalThis.listedCoinsSite; ${source}`)}` });
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return stub("export {}");
    if (specifier === "next/server") return stub("export const after = (work) => { site.later.push(work); };");
    // As the real one: a failed read keeps the copy of before.
    if (specifier === "next/cache") return stub("export const unstable_cache = (read) => async () => { try { site.region = await read(); } catch (error) { if (!site.region) throw error; } return site.region; };");
    if (specifier === "./server-config.ts") return stub("export const webConfig = () => ({ building: site.building });");
    if (specifier === "./backend-api/private-page-read.ts") return stub(`
      export const sharedPageRead = {};
      export const readPrivateBackendPage = async () => { site.reads++; return site.answer(); };
      export const boundedPageText = async (response, _max, message) => { if (!response.ok) throw new Error(message); return response.text(); };`);
    return nextResolve(specifier, context);
  },
});
const { keepListedCoins, startListedCoins } = await import("./listed-coins.server.ts");
const down = () => new Response(null, { status: 503 });
const LEAF = listedType("LEAF");
const SHOWN = LISTED_COIN_ROWS.filter((row) => row.kind !== "test").length;
let clock = Date.now();
const renamed = () => Response.json({ coins: LISTED_COIN_ROWS.map((row) => (row.coin_type === LEAF ? { ...row, name: "New Leaf" } : row)) });

beforeEach(() => {
  clearCoinCatalog();
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: (clock += 3_600_000) });
  Object.assign(site, { answer: () => Response.json({ coins: LISTED_COIN_ROWS }), reads: 0, later: [], region: undefined, building: false });
});

test("a visitor waits for the list only while the instance has none", async () => {
  await keepListedCoins();
  assert.equal(listedCoins().length, SHOWN);
  assert.equal(coreCoin(listedType("BROOK"))?.logoUrl, "/blast-ui/coins/wal.webp", "the site's own picture of a coin");
  assert.equal(site.reads, 1);
  site.answer = renamed;
  mock.timers.tick(60_000);
  await keepListedCoins();
  assert.equal(site.reads, 1, "the page is sent before the next read");
  assert.equal(coreCoin(LEAF)?.name, "Leaf");
  await site.later[0]!();
  assert.equal(coreCoin(LEAF)?.name, "New Leaf");
});

test("the first page of an instance keeps the list of its start for the region, and reads nothing again", async () => {
  await startListedCoins();
  await keepListedCoins();
  await site.later[0]!();
  assert.equal(site.reads, 1);
  assert.equal((site.region as unknown[]).length, LISTED_COIN_ROWS.length);
  mock.timers.tick(60_000);
  await keepListedCoins();
  await site.later[1]!();
  assert.equal(site.reads, 2);
});

test("a read that ends a second late does not cost the next minute's read", async () => {
  await startListedCoins();
  await keepListedCoins();
  await site.later[0]!();
  mock.timers.tick(60_000);
  await keepListedCoins();
  mock.timers.tick(1_000);
  await site.later[1]!();
  mock.timers.tick(59_000);
  await keepListedCoins();
  await site.later[2]!();
  assert.equal(site.reads, 3);
});

test("a busy instance reads the list once a minute", async () => {
  installCoinCatalog(LISTED_COIN_ROWS);
  await Promise.all(Array.from({ length: 50 }, keepListedCoins));
  assert.equal(site.later.length, 1);
  mock.timers.tick(59_000);
  await keepListedCoins();
  assert.equal(site.later.length, 1);
  mock.timers.tick(1_000);
  await keepListedCoins();
  assert.equal(site.later.length, 2);
});

test("while the API is down a running instance keeps its list, and a new one takes the region's copy", async () => {
  await startListedCoins();
  await keepListedCoins();
  await site.later[0]!();
  site.answer = down;
  mock.timers.tick(60_000);
  await keepListedCoins();
  await site.later[1]!();
  assert.equal(listedCoins().length, SHOWN);

  clearCoinCatalog();
  await startListedCoins();
  assert.equal(installedCoinCatalog(), null);
  await keepListedCoins();
  assert.equal(listedCoins().length, SHOWN);
});

test("a page still opens when there is no list anywhere, and the next visitor asks again", async () => {
  site.answer = down;
  await startListedCoins();
  await keepListedCoins();
  assert.equal(installedCoinCatalog(), null);
  site.answer = () => Response.json({ coins: LISTED_COIN_ROWS });
  await keepListedCoins();
  assert.equal(listedCoins().length, SHOWN);
});

const brokenLeaf = () => Response.json({ coins: LISTED_COIN_ROWS.map((row) => (row.coin_type === LEAF ? { ...row, decimals: 99 } : row)) });

test("a list with a wrong coin takes no good list's place, on a running instance or a new one", async () => {
  await startListedCoins();
  await keepListedCoins();
  await site.later[0]!();
  site.answer = brokenLeaf;
  mock.timers.tick(60_000);
  await keepListedCoins();
  await site.later[1]!();
  assert.equal(coreCoin(LEAF)?.name, "Leaf");
  clearCoinCatalog();
  await startListedCoins();
  await keepListedCoins();
  assert.equal(coreCoin(LEAF)?.name, "Leaf");
});

test("a list the API already took a wrong coin out of takes no good list's place either", async () => {
  const partial = () => Response.json({ coins: LISTED_COIN_ROWS.filter((row) => row.coin_type !== LEAF), partial: true });
  await startListedCoins();
  await keepListedCoins();
  await site.later[0]!();
  site.answer = partial;
  mock.timers.tick(60_000);
  await keepListedCoins();
  await site.later[1]!();
  assert.equal(coreCoin(LEAF)?.name, "Leaf");
  assert.equal((site.region as unknown[]).length, LISTED_COIN_ROWS.length);

  site.region = undefined;
  clearCoinCatalog();
  await startListedCoins();
  await keepListedCoins();
  assert.equal(coreCoin(LEAF), undefined);
  assert.equal(listedCoins().length, SHOWN - 1);
  mock.timers.tick(60_000);
  await keepListedCoins();
  await site.later[2]!();
  assert.equal(site.region, undefined, "nor is it kept for the region");
});

test("with no good list anywhere the site opens without the wrong coin, and takes the corrected list", async () => {
  site.answer = brokenLeaf;
  await startListedCoins();
  await keepListedCoins();
  assert.equal(coreCoin(LEAF), undefined);
  assert.equal(coreCoin(listedType("BROOK"))?.logoUrl, "/blast-ui/coins/wal.webp");
  assert.equal(listedCoins().length, SHOWN - 1);
  site.answer = () => Response.json({ coins: LISTED_COIN_ROWS });
  await keepListedCoins();
  await site.later[0]!();
  assert.equal(coreCoin(LEAF)?.name, "Leaf");
});

test("a build reads no list, so an outage never fails a deploy", async () => {
  site.building = true;
  await startListedCoins();
  await keepListedCoins();
  assert.equal(site.reads, 0);
});
