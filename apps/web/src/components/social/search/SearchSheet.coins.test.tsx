import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, recordAnimations, testEvent, type TestElement } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const motion = recordAnimations();
// The test DOM has no text inputs' `oninput`: without it React falls back to old IE's input polyfill (`attachEvent`) when the field takes focus.
// Nor a selection, which React's select events read on a key in a focused field.
Object.assign(document, { oninput: null });
Object.assign(window, { getSelection: () => ({ rangeCount: 0, anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0 }) });

const { act, startTransition, Suspense, use, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { ShellActionsProvider, useShellAction, useShellActions } = await import("#web/components/blast-ui/shell-actions.tsx");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { coinsByIdsQuery } = await import("../coin-home/home-client.ts");
const { SearchSheet } = await import("./SearchSheet");

import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { SocialSearchResponse } from "@blast/core/modules/social/contracts/search.ts";
import type { SocialTradeCoin } from "@blast/core/modules/social/contracts/trades.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

const hex = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const NIMBUS: SocialTradeCoin = { coin_type: `${hex(11)}::nimb::NIMB`, symbol: "NIMB", name: "Nimbus", decimals: 9, icon_url: null, usd_price: "0.0031", presale_id: null };
const ANSWER: SocialSearchResponse = {
  query: "nim",
  presales: [{ presale_id: hex(11), name: "Nimbus", symbol: "NIMB", icon_url: "", phase: "trading" }],
  people: [],
  as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 },
};
function CoinOpener({ opened }: Readonly<{ opened: (string | undefined)[] }>) {
  useShellAction("openCoin", (key) => void opened.push(key));
  const run = useShellActions();
  return <ButtonBase data-open-search onClick={() => run("openSearch")}>Search</ButtonBase>;
}

async function mount(t: TestContext, coin: SocialTradeCoin, changeBps: number | null = null, cap?: string) {
  const opened: (string | undefined)[] = [];
  const pushed: string[] = [];
  const destination = Promise.withResolvers<void>();
  function Router() {
    const [navigating, setNavigating] = useState(false);
    if (navigating) use(destination.promise);
    const router = { push: (href: string) => {
      pushed.push(href);
      startTransition(() => setNavigating(true));
    } } as AppRouterInstance;
    return <AppRouterContext value={router}>
      <SocialViewerProvider callsign="kaimoreno" signedIn>
        <ShellActionsProvider>
          <CoinOpener opened={opened} />
          <SearchSheet />
        </ShellActionsProvider>
      </SocialViewerProvider>
    </AppRouterContext>;
  }
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const queries = createTestQueryClient({queries: {gcTime: 60_000}});
  const quote = { presale_id: coin.presale_id, coin_type: coin.coin_type, price_usd: "0.0031", change_24h_bps: changeBps };
  const key = coinsByIdsQuery([coin.presale_id ?? coin.coin_type], "24h", 1, "market").queryKey;
  if (cap) {
    queries.setQueryData([...key], { as_of: { ...ANSWER.as_of, timestamp_ms: Date.now() }, coins: [{ ...quote, lifecycle: "migrated", price_as_of_ms: 1000, mobile_market: { market_cap_usd: cap, change_1h_bps: null } }] });
  } else {
    queries.setQueryData([...key], { coins: [] });
    queries.setQueryData(queryKeys.prices.history(`coin:${coin.coin_type}`, "24h"), { ...quote, points: [] });
  }
  queries.setQueryData(queryKeys.search(""), { ...ANSWER, query: "" });
  queries.setQueryData([...queryKeys.search(""), "coins"], []);
  queries.setQueryData([...queryKeys.search(coin.coin_type), "coins"], [coin]);
  await act(async () =>
    root.render(
      withQueryClient(
        queries,
        <Suspense><Router /></Suspense>,
      ),
    ),
  );
  await act(async () => container.querySelector<HTMLButtonElement>("[data-open-search]")!.click());
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>("[role=combobox]")!;
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, coin.coin_type);
    input.dispatchEvent(new window.Event("input", {bubbles: true}));
  });
  await act(async () => motion.finishAll());
  t.after(async () => {
    await act(async () => root.unmount());
    queries.clear();
    container.parentNode?.removeChild(container);
  });
  return { opened, pushed, destination, queries };
}

const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');
const coinRow = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent.includes("NIMB · $0.0031")) ?? null;

test("a pasted coin type reuses the market read for cap and move without requesting price history", async (t) => {
  const { queries } = await mount(t, NIMBUS, 500, "16700.00");
  assert.match(coinRow()?.textContent ?? "", /NIMB · \$0\.0031.*MC \$16\.7K.*\+5(?:\.0+)?%/);
  const history = queries.getQueryState(queryKeys.prices.history(`coin:${NIMBUS.coin_type}`, "24h"));
  assert.equal(history?.fetchStatus, "idle");
  assert.equal(history?.dataUpdatedAt, 0);
});

for (const failure of ["failed refetch", "retained price"] as const) {
  test(`search hides a seeded cap and move after a ${failure}, then recovers`, async (t) => {
    const { queries } = await mount(t, NIMBUS, 500, "16700.00");
    const market = coinsByIdsQuery([NIMBUS.coin_type], "24h", 1, "market");
    const refresh = { ...market, retry: false, staleTime: 0 };
    const before = queries.getQueryData(market.queryKey)!;
    const respond = (data: typeof before) => queries.fetchQuery({ ...refresh, queryFn: async () => data });
    const coin = before.coins[0]!;
    assert.match(coinRow()?.textContent ?? "", /MC \$16\.7K/);
    // Even an extra market field left on a cached history must not supply a cap.
    queries.setQueryData(queryKeys.prices.history(`coin:${NIMBUS.coin_type}`, "24h"), { ...coin, points: [], change_24h_bps: -310 });
    await act(async () => {
      if (failure === "failed refetch") {
        await assert.rejects(queries.fetchQuery({
          ...refresh, queryFn: async () => { throw Error("offline"); },
        }));
      } else {
        const missing = {
          ...coin, price_usd: null, price_as_of_ms: null, change_24h_bps: null,
          mobile_market: { market_cap_usd: null, change_1h_bps: null },
        };
        await respond({ ...before, coins: [missing] });
      }
      await settleQueries(queries);
    });
    const cached = queries.getQueryData(market.queryKey)!.coins[0]!;
    assert.equal(cached.mobile_market?.market_cap_usd, "16700.00", "the shared cache still holds the old cap");
    if (failure === "retained price") assert.ok("retainedMarketAsOf" in cached);
    assert.doesNotMatch(coinRow()?.textContent ?? "", /MC |Market cap|\+5/);
    assert.match(coinRow()?.textContent ?? "", /−3\.1%/, "only the independent history move remains");
    // Manual cache writes preserve the last failure count. Exercise a real
    // refetch with new figures so an old cache replay cannot pass.
    const recovered = {
      ...coin, price_as_of_ms: 2000, change_24h_bps: 700,
      mobile_market: { market_cap_usd: "18200.00", change_1h_bps: null },
    };
    await act(async () => {
      await respond({ ...before, coins: [recovered] });
      await settleQueries(queries);
    });
    assert.equal(queries.getQueryState(market.queryKey)?.fetchFailureCount, 0);
    assert.match(coinRow()?.textContent ?? "", /MC \$18\.2K.*\+7(?:\.0+)?%/);
  });
}

test("a coin without a Blast page is displayed without a wallet sheet action", async (t) => {
  const { opened, pushed } = await mount(t, NIMBUS, 500);
  const row = coinRow() as TestElement | null;
  assert.ok(row, "Nimbus is listed under Coins");
  assert.match(row.textContent, /\+5(?:\.0+)?%/, "missing market rows keep the history move");
  assert.doesNotMatch(row.textContent, /Market cap|MC /);
  assert.equal(row.tagName, "DIV");
  assert.equal(row.getAttribute("aria-disabled"), "true");
  await act(async () => row.click());
  const input = document.querySelector<HTMLElement>('input[role="combobox"]') as TestElement;
  await act(async () => void input.dispatchEvent(testEvent("keydown", { key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })));
  await act(async () => motion.finishAll());
  assert.deepEqual(opened, []);
  assert.ok(sheet(), "search stays open");
  assert.deepEqual(pushed, [], "no navigation");
});

test("opening a coin keeps search over Home until the destination is ready", async (t) => {
  const { opened, pushed, destination } = await mount(t, { ...NIMBUS, launch_id: hex(25) });
  const input = document.querySelector<HTMLElement>('input[role="combobox"]') as TestElement;
  input.focus();
  await act(async () => void input.dispatchEvent(testEvent("keydown", { key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })));
  await act(async () => motion.finishAll());
  assert.deepEqual(pushed, [`/coin/${encodeURIComponent(NIMBUS.coin_type)}`]);
  assert.deepEqual(opened, []);
  assert.ok(sheet(), "Home stays covered while the coin route is pending");
  await act(async () => void input.dispatchEvent(testEvent("keydown", { key: "Enter" })));
  assert.equal(pushed.length, 1, "one navigation while the destination is pending");
  await act(async () => destination.resolve());
  await act(async () => motion.finishAll());
  assert.equal(sheet(), null);
});

test("the marked coin option announces its identity and move independently of the publication link", async (t) => {
  const digest = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
  await mount(t, { ...NIMBUS, launch_id: hex(25), post_quantum: digest, verified_team: true }, 500, "16700.00");
  const option = document.querySelector<HTMLElement>('[role="option"][aria-label^="Nimbus"]');
  assert.match(option?.getAttribute("aria-label") ?? "", /Nimbus.*NIMB.*Market cap \$16\.7K.*Team verified by Blast.*Post-quantum publishing.*\+5(?:\.0+)?%/);
  const helmet = document.querySelector<HTMLAnchorElement>("a.coinPostQuantumLink");
  assert.equal(helmet?.href, `https://suiscan.xyz/mainnet/tx/${digest}`);
  assert.equal(helmet?.closest('[role="option"]'), null);
});
