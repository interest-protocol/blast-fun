import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import type { Portfolio } from "./use-portfolio.tsx";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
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

// The signed-in wallet comes from the sign-in provider, which a test does not have. Its summary is at checkpoint 9.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "../use-trading-portfolio" || !context.parentURL?.endsWith("/use-portfolio.tsx")) return next(specifier, context);
    const stub = `const held = { accountId: "me", address: ${JSON.stringify(WALLET)}, portfolio: ${JSON.stringify(walletAt("9"))}, shellState: null, summaryUpdatedAt: 0, refresh() {}, retryHoldings() {} };
      export const useHomeWalletPortfolio = () => held;
      export const homeWallet = (address) => ({ address, label: "me" });`;
    return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stub)}` };
  },
});
const { usePortfolio } = await import("./use-portfolio.tsx");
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

/** Home with rows that trade. `answer` is the server's to each full wallet read; `reads` are the seconds they were asked at. */
async function home(t: TestContext, answer: () => Response, older?: SocialPortfolio, olderBy = 0) {
  const start = 1_800_000_000_000;
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: start });
  repeatOnMockedTime(t);
  const reads: number[] = [];
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    if (!String(url).startsWith("/api/social/me/portfolio?")) return Response.json({});
    reads.push((Date.now() - start) / 1_000);
    return answer();
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const wallet = portfolioQuery(async () => null, undefined, false, WALLET).queryKey;
  if (older) client.setQueryData(wallet, older, { updatedAt: start - olderBy });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const quickBuys = createQuickBuys();
  const seen: { portfolio?: Portfolio } = {};
  function Home() {
    const portfolio = usePortfolio({ quick: { pay: "sui", amount: "1", slippageBps: 100 }, quickBuys, tap: () => {}, board: null, balances: null, trading: true, rowTrades: true });
    useLayoutEffect(() => { seen.portfolio = portfolio; });
    return null;
  }
  await act(async () => root.render(withQueryClient(client, <ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Home /></ShellPortfolioProvider>)));
  /** A second at a time, so each answer lands before the next timer. */
  const pass = async (seconds: number) => {
    for (let at = 0; at < seconds; at += 1) {
      await act(async () => { t.mock.timers.tick(1_000); for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });
    }
  };
  /** An answer that another part of the page asked for. */
  const answered = (read: SocialPortfolio) => act(async () => { client.setQueryData(wallet, read); });
  return { reads, pass, seen, answered };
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
  up = true;
  await pass(20);
  assert.deepEqual(positions(), new Set([COIN]));
});

test("an answered wallet read behind the summary is asked again every five seconds until it catches up", async (t) => {
  const answers = ["8", "8", "9"];
  const { reads, pass } = await home(t, () => Response.json(walletAt(answers.shift() ?? "9")), walletAt("1"));
  await pass(60);
  assert.deepEqual(reads, [0, 5, 10]);
});

test("coins of an earlier read keep that read's time while a newer answer is not finished", async (t) => {
  const { pass, seen, answered } = await home(t, () => Response.json(walletAt("8")), walletAt("9"), 60_000);
  const shown = () => [seen.portfolio!.coins?.length, seen.portfolio!.coinsUpdatedAt - Date.now()];
  assert.deepEqual(shown(), [1, -60_000]);
  await answered({ ...walletAt("8"), coins: [] });
  assert.deepEqual(shown(), [1, -60_000], "or money that came back since would be missing with nothing said");
  await answered(walletAt("10"));
  await pass(1);
  assert.deepEqual(shown(), [1, -1_000]);
});
