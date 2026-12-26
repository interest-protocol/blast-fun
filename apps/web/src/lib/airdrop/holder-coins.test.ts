import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

type Asked = Readonly<{ query?: unknown; ids?: readonly string[]; at?: string | null }>;
const unasked = async (asked: Asked): Promise<unknown> => assert.fail(`not asked for: ${JSON.stringify(asked)}`);
const reads = { page: unasked, trade: unasked, byIds: unasked };
Object.assign(globalThis, { reads });
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Readonly<Record<string, string>> = {
  "#web/components/social/coin-home/home-client.ts": "export const fetchHomePage = (query, at) => globalThis.reads.page({ query, at }); export const fetchHomeCoins = (ids) => globalThis.reads.byIds({ ids });",
  "#web/components/social/coins/swap-client.ts": "export const fetchTradeCoins = (query) => globalThis.reads.trade({ query });",
};
const hooks = registerHooks({ resolve: (specifier, context, next) => (STUBS[specifier] ? { shortCircuit: true, url: stub(STUBS[specifier]) } : next(specifier, context)) });
const { listHolderCoins } = await import("./holder-coins.ts");
hooks.deregister();

const type = (name: string) => `0x${"7".repeat(64)}::${name.toLowerCase()}::${name}`;
const SALE = `0x${"5".repeat(64)}`;
const row = (name: string, holders: number | null, more: object = {}) => ({ presale_id: null, coin_type: type(name), symbol: name, name, icon_url: null, decimals: 9, lifecycle: "migrated", quote: { type: "0x2::sui::SUI" }, holders, ...more });
const signal = new AbortController().signal;
const names = ({ coins }: Awaited<ReturnType<typeof listHolderCoins>>) => coins.map((coin) => [coin.symbol, coin.holders]);

test("the list has only coins somebody is known to hold, and reads on past a page without one", async (t: TestContext) => {
  const pages = [
    { coins: [row("NONE", null), row("EMPTY", 0)], next_cursor: "two" },
    { coins: [row("PIP", 60), row("OPEN", 12, { presale_id: SALE, lifecycle: "open" }), row("CURVE", 3, { lifecycle: "live" })], next_cursor: "three" },
  ];
  const read = t.mock.method(reads, "page", async () => pages.shift());
  const page = await listHolderCoins(null, signal);
  assert.deepEqual(names(page), [["PIP", 60], ["CURVE", 3]], "a sale still open has no holder list");
  assert.equal(page.nextCursor, "three");
  assert.deepEqual(read.mock.calls.map(({ arguments: [asked] }) => (asked as Asked).at), [null, "two"]);
});

test("a search keeps the matches with holders, in its own order", async (t) => {
  t.mock.method(reads, "trade", async () => ({ coins: [{ coin_type: type("PIP"), presale_id: SALE }, { coin_type: type("USDC"), presale_id: null }, { coin_type: type("APE"), presale_id: null }], next_cursor: null }));
  const byIds = t.mock.method(reads, "byIds", async () => ({ coins: [row("PIP", 60, { presale_id: SALE }), row("USDC", null), row("APE", 9)] }));
  assert.deepEqual(names(await listHolderCoins("p", signal)), [["PIP", 60], ["APE", 9]]);
  assert.deepEqual((byIds.mock.calls[0]!.arguments[0] as Asked).ids, [SALE, type("USDC"), type("APE")]);
});

test("a pasted coin type finds that coin or nothing, never another one", async (t) => {
  t.mock.method(reads, "trade", async () => ({ coins: [{ coin_type: type("PIPPIN"), presale_id: null }], next_cursor: null }));
  assert.deepEqual(await listHolderCoins(type("PIP"), signal), { coins: [], nextCursor: null });
});
