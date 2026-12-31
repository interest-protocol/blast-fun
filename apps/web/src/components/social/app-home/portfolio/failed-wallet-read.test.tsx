import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import type { Portfolio } from "./use-portfolio.tsx";

const { document } = installTestDom();
const { act, useLayoutEffect, useReducer } = await import("react");
const { createRoot } = await import("react-dom/client");
const { environmentManager, timeoutManager } = await import("@tanstack/react-query");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ShellPortfolioProvider } = await import("../../shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("../../shell-portfolio-context-model.ts");
const { portfolioQuery } = await import("../../queries.ts");
const { createQuickBuys } = await import("../use-home-controller.ts");
// Without this the query library takes the test for a server and never repeats a read.
environmentManager.setIsServer(() => false);

const COIN = `0x${"a".repeat(64)}::cat::CAT`;
const WALLET = `0x${"b".repeat(64)}`;
/** The wallet as a read at `checkpoint` has it. */
const walletAt = (checkpoint: string) => ({
  coins: [{ coin_type: COIN, symbol: "CAT", name: "Cat", decimals: 9, icon_url: null, balance: "5000000000", presale_id: null, value_usd: null, basis_usd: null, pnl_usd: null, pnl_multiple: null, basis_complete: false }],
  balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "0", usd: "0.00" } }, commitments: null, positions: [], vesting: null, totals: null, trend: null, unavailable: [],
  wallet_sync: { status: "ready", checkpoint, as_of_ms: 1 }, prices_as_of_ms: 1,
}) satisfies SocialPortfolio;

// The signed-in wallet comes from the sign-in provider, which a test does not have. Its summary is at checkpoint 9 until `movedOn`.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "../use-trading-portfolio" || !context.parentURL?.endsWith("/use-portfolio.tsx")) return next(specifier, context);
    const stub = `const held = { accountId: "me", address: ${JSON.stringify(WALLET)}, portfolio: ${JSON.stringify(walletAt("9"))}, shellState: null, summaryUpdatedAt: 0, refresh() {}, retryHoldings() { globalThis.askedAgain?.(); } };
      export const useHomeWalletPortfolio = () => globalThis.movedOn ?? held;
      globalThis.moveOn = (portfolio) => { globalThis.movedOn = portfolio && { ...held, portfolio, summaryUpdatedAt: Date.now() }; };
      export const homeWallet = (address) => ({ address, label: "me" });`;
    return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stub)}` };
  },
});
const { usePortfolio } = await import("./use-portfolio.tsx");
const { positionsWorth } = await import("../phone-home-model.ts");
hooks.deregister();

type Repeat = { next?: ReturnType<typeof setTimeout> };
/** Node's mocked interval goes on after a clear from its own callback, which is where the query library clears one. */
function repeatOnMockedTime(t: TestContext) {
  t.mock.method(timeoutManager, "setInterval", (run: () => void, ms: number) => {
    const repeat: Repeat = {};
    const wait = () => { repeat.next = setTimeout(() => { wait(); run(); }, ms); };
    wait();
    return repeat;
  });
  t.mock.method(timeoutManager, "clearInterval", (repeat?: Repeat) => clearTimeout(repeat?.next));
}

const START = 1_800_000_000_000;
/** Home with rows that trade. `answer` is the server's to each full wallet read; `reads` are the seconds they were asked at. */
async function home(t: TestContext, answer: () => Response, older?: SocialPortfolio, filterPositions = false, livePrice?: string) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: START });
  repeatOnMockedTime(t);
  const reads: number[] = [];
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    if (!String(url).startsWith("/api/social/me/portfolio?")) return Response.json({});
    reads.push((Date.now() - START) / 1_000);
    return answer();
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  if (older) client.setQueryData(portfolioQuery(async () => null, undefined, false, WALLET).queryKey, older);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const quickBuys = createQuickBuys();
  const seen: { portfolio?: Portfolio; draw?: () => void } = {};
  const board = () => livePrice === undefined ? null : {
    board: { new: [{ coin_type: COIN }], graduating: [], graduated: [] }, nowMs: Date.now(), figuresOf: () => ({ priceUsd: livePrice, priceAtMs: Date.now(), priceUndated: false }),
  } as unknown as Parameters<typeof usePortfolio>[0]["board"];
  function Home() {
    const [, draw] = useReducer((drawn: number) => drawn + 1, 0);
    const portfolio = usePortfolio({ quick: { pay: "sui", amount: "1", slippageBps: 100 }, quickBuys, tap: () => {}, board: board(), balances: null, trading: true, rowTrades: true, filterPositions });
    useLayoutEffect(() => { Object.assign(seen, { portfolio, draw }); });
    return null;
  }
  await act(async () => root.render(withQueryClient(client, <ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Home /></ShellPortfolioProvider>)));
  /** A second at a time, so each answer lands before the next timer. */
  const pass = async (seconds: number) => {
    for (let at = 0; at < seconds; at += 1) {
      await act(async () => { t.mock.timers.tick(1_000); for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });
    }
  };
  /** The header hears of something newer in the wallet than any full read so far. */
  const moveOn = async (checkpoint: string) => {
    const { moveOn: tell } = globalThis as unknown as { moveOn: (wallet: SocialPortfolio | null) => void };
    t.after(() => tell(null));
    await act(async () => { tell(walletAt(checkpoint)); seen.draw!(); });
  };
  return { reads, pass, seen, moveOn };
}

const failed = (headers?: HeadersInit) => Response.json({ error: { code: "service_unavailable", message: "Try again." } }, { status: 503, headers });

test("a wallet read that keeps failing is asked again less and less often, never every five seconds", async (t) => {
  const { reads, pass } = await home(t, () => failed(), walletAt("1"));
  await pass(180);
  const gaps = reads.slice(1).map((at, i) => at - reads[i]!);
  assert.ok(gaps.length >= 3, "it still asks");
  assert.ok(gaps[0]! >= 11 && gaps[1]! >= 22 && gaps.slice(2).every((gap) => gap >= 45), `seconds between reads: ${gaps}`);
});

test("a failed wallet read waits as long as the server asked", async (t) => {
  const { reads, pass } = await home(t, () => failed({ "Retry-After": "50" }), walletAt("1"));
  await pass(49);
  assert.equal(reads.length, 1);
  await pass(2);
  assert.equal(reads.length, 2);
});

test("a first wallet read that failed comes back by itself", async (t) => {
  let up = false;
  const { pass, seen } = await home(t, () => up ? Response.json(walletAt("9")) : failed());
  const positions = () => seen.portfolio?.positions;
  await pass(1);
  assert.equal(positions(), "unavailable");
  assert.equal(seen.portfolio?.coins, null, "the summary lists no coins, and that is no empty wallet");
  assert.equal(positionsWorth(seen.portfolio!), undefined, "never $0");
  up = true;
  await pass(20);
  assert.deepEqual(positions(), new Set([COIN]));
});

test("a wallet read that found no coins says so", async (t) => {
  const { pass, seen } = await home(t, () => Response.json({ ...walletAt("9"), coins: [] }));
  await pass(1);
  assert.deepEqual([seen.portfolio?.coins, positionsWorth(seen.portfolio!)], [[], "$0"]);
});

test("a total counted at the read's own prices is starred once they are two minutes old", async (t) => {
  const wallet = walletAt("9");
  const { pass, seen } = await home(t, () => Response.json({
    ...wallet, coins: [{ ...wallet.coins[0], value_usd: "42.00" }], prices_as_of_ms: START - 20_000,
  }));
  await pass(98);
  assert.equal(positionsWorth(seen.portfolio!), "$42");
  await pass(4);
  assert.equal(positionsWorth(seen.portfolio!), "$42*", "no live price took over");
});

test("a row in Positions says no worth and no gain once the price behind them is two minutes old, and stays where it was", async (t) => {
  const wallet = walletAt("9");
  const { pass, seen } = await home(t, () => Response.json({
    ...wallet, coins: [{ ...wallet.coins[0], value_usd: "42.00", basis_usd: "50.00", pnl_usd: "-8.00", basis_complete: true }], prices_as_of_ms: START - 20_000,
  }));
  await pass(98);
  assert.deepEqual(seen.portfolio!.heldOf(COIN), { usd: 42, worth: "$42.00", gain: { dir: "down", text: "\u2212$8.00" } });
  await pass(4);
  assert.deepEqual(seen.portfolio!.heldOf(COIN), { usd: 42, worth: "", gain: null });
});

test("Positions on screen reads the wallet again before those prices are too old", async (t) => {
  const asked: number[] = [];
  Object.assign(globalThis, { askedAgain: () => asked.push((Date.now() - START) / 1_000) });
  t.after(() => { Reflect.deleteProperty(globalThis, "askedAgain"); });
  const wallet = walletAt("9");
  const answer = () => Response.json({ ...wallet, coins: [{ ...wallet.coins[0], value_usd: "0.04" }], prices_as_of_ms: Date.now() });
  const { pass } = await home(t, answer, undefined, true);
  await pass(70);
  assert.deepEqual(asked, [61], "a minute after the first second's read, and once for it");
});

test("an answered wallet read behind the summary is asked again every five seconds until it catches up", async (t) => {
  const answers = ["8", "8", "9"];
  const { reads, pass, seen } = await home(t, () => Response.json(walletAt(answers.shift() ?? "9")), walletAt("1"));
  await pass(1);
  assert.deepEqual([seen.portfolio?.coins?.length, seen.portfolio?.holdingsCurrent], [1, false], "the coins shown are older than the balance");
  await pass(59);
  assert.equal(seen.portfolio?.holdingsCurrent, true);
  assert.deepEqual(reads, [0, 5, 10]);
});

test("a balance the wallet no longer confirms leaves its worth two minutes after the last answer, live price or not", async (t) => {
  let [checkpoint, up] = ["8", true];
  const wallet = walletAt("8");
  const answer = () => up ? Response.json({ ...walletAt(checkpoint), coins: [{ ...wallet.coins[0], value_usd: "42.00", basis_usd: "50.00", pnl_usd: "-8.00", basis_complete: true }], prices_as_of_ms: START }) : failed();
  const { pass, seen } = await home(t, answer, undefined, true, "10");
  await pass(2);
  assert.equal(seen.portfolio!.heldOf(COIN).worth, "$50.00");
  up = false;
  await pass(100);
  assert.equal(seen.portfolio!.heldOf(COIN).worth, "$50.00", "a failure alone takes nothing away");
  assert.ok(seen.portfolio!.holdingsMessage);
  await pass(25);
  assert.deepEqual(seen.portfolio!.heldOf(COIN), { usd: 50, worth: "", gain: null });
  up = true;
  await pass(60);
  assert.ok(!seen.portfolio!.holdingsMessage, "it answers again");
  assert.deepEqual(seen.portfolio!.heldOf(COIN), { usd: 50, worth: "", gain: null }, "and is still behind, as every answer so far");
  checkpoint = "9";
  await pass(10);
  assert.equal(seen.portfolio!.heldOf(COIN).worth, "$50.00", "the first that caught up brings it back");
});

test("answers that are behind the wallet make its old balance no younger: the worth goes two minutes after the wallet moved on", async (t) => {
  let checkpoint = "9";
  const coin = { ...walletAt("9").coins[0], value_usd: "42.00", basis_usd: "50.00", pnl_usd: "-8.00", basis_complete: true };
  const { pass, seen, reads, moveOn } = await home(t, () => Response.json({ ...walletAt(checkpoint), coins: [coin], prices_as_of_ms: START }), undefined, true, "10");
  await pass(300);
  assert.equal(seen.portfolio!.heldOf(COIN).worth, "$50.00", "a quiet wallet keeps it");
  const asked = reads.length;
  await moveOn("10");
  await pass(100);
  assert.ok(reads.length > asked + 5, `it goes on asking: ${reads}`);
  assert.equal(seen.portfolio!.heldOf(COIN).worth, "$50.00", "a trade's own refresh takes nothing away");
  await pass(25);
  assert.deepEqual(seen.portfolio!.heldOf(COIN), { usd: 50, worth: "", gain: null });
  checkpoint = "10";
  await pass(10);
  assert.equal(seen.portfolio!.heldOf(COIN).worth, "$50.00", "and an answer that caught up brings it back");
});

test("a worth a failure took away waits for a read that caught up, and one that is still behind brings nothing back", async (t) => {
  let [checkpoint, up, answered] = ["9", true, 0];
  const coin = { ...walletAt("9").coins[0], value_usd: "42.00", basis_usd: "50.00", pnl_usd: "-8.00", basis_complete: true };
  const answer = () => { if (!up) return failed(); answered += 1; return Response.json({ ...walletAt(checkpoint), coins: [coin], prices_as_of_ms: START }); };
  const { pass, seen, moveOn } = await home(t, answer, undefined, true, "10");
  await pass(300);
  up = false;
  await moveOn("10");
  await pass(15);
  assert.equal(seen.portfolio!.heldOf(COIN).worth, "", "the last answer is five minutes old");
  up = true;
  answered = 0;
  await pass(60);
  assert.ok(answered > 1, `${answered} answers from before the wallet moved on`);
  assert.deepEqual(seen.portfolio!.heldOf(COIN), { usd: 50, worth: "", gain: null });
  checkpoint = "10";
  await pass(10);
  assert.equal(seen.portfolio!.heldOf(COIN).worth, "$50.00");
});
