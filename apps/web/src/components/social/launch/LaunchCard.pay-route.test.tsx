import assert from "node:assert/strict";
import test from "node:test";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { SocialTradeQuoteRequest } from "@blast/core/web/contracts/trades.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureRoutedQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";

const { document } = installTestDom();
const { LaunchFixture } = await import("#web/app/dev/ui/screens/launch-form.dev.tsx");
const { initialLaunchState, launchStore } = await import("./launch-store");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");

test("a Blast wallet short of its first buy reviews the swap's two amounts; any other wallet keeps “Add X”", async (t) => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SUI_COIN_TYPE, USDC_COIN_TYPE } = await import("@blast/core/lib/sui/coin-types.ts");
  const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
  const { SocialViewerProvider } = await import("../SignInGate");
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { retryDelay: 0 } });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const rules = {
    meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
    creation_fee: "0", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
    quotes: [CREATE_SUI_QUOTE_TYPE, USDC_COIN_TYPE], cetus_tiers: {}, bluefin_options: { status: "ready" as const, min_tick: -443_636, max_tick: 443_636 },
  };
  const base = initialLaunchState({ rules, publish: { available: true, reasons: [] } });
  const address = "0x" + "1".repeat(64);
  let sui = 30_000_000_000n;
  let impactBps = 10;
  let wallet: "read" | "failed" | "no coins" = "read";
  const quotes: SocialTradeQuoteRequest[] = [];
  let quoteGate: Promise<void> | undefined;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "https://blast.fun");
    if (url.pathname.endsWith("/trades/quote")) {
      const body = JSON.parse(String(init?.body)) as SocialTradeQuoteRequest;
      quotes.push(body);
      await quoteGate;
      // SUI at $2.50: 400 SUI atoms per USDC atom.
      return Response.json(fixtureRoutedQuote(body, { num: 1n, den: 400n }, { nowMs: Date.now(), impactBps }));
    }
    const coin = url.searchParams.get("balance_coin");
    if (coin === SUI_COIN_TYPE) return Response.json({ address, coin_type: coin, atoms: String(sui), as_of_ms: 1 });
    if (coin === USDC_COIN_TYPE) return Response.json({ address, coin_type: coin, atoms: "0", as_of_ms: 1 });
    if (url.pathname.endsWith("/me/wallet") && coin === null) {
      if (wallet === "failed") return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
      const held = fixtureWallet("sponsored", { usdc: 0n, kstl: 0n, lumn: 0n });
      return Response.json({
        ...held, address,
        coins: wallet === "no coins" ? null : (held.coins ?? []).map((coin) => coin.symbol === "SUI" ? { ...coin, atoms: String(sui), usd_price: "2.5", value_usd: ((Number(sui) / 1e9) * 2.5).toFixed(2) } : coin),
      });
    }
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  });
  const token = async () => "token";
  const draft = { ...base.draft, name: "Pip", symbol: "PIP", quote_type: USDC_COIN_TYPE, first_buy: 50 };
  async function show(change: Partial<typeof base> = {}) {
    const state = {
      ...base, accountId: "creator", draftId: "draft", phase: "ready" as const, networkFees: "wallet" as const, selfAddress: address,
      draft, logoUrl: "https://example.com/logo.png", ...change,
    };
    launchStore.reset(state);
    await rerender();
  }
  async function rerender() {
    await act(async () => {
      const live = launchStore.get();
      root.render(withQueryClient(client,
        <SocialViewerProvider signedIn getAccessToken={token}>
          <LaunchFixture onLaunch={() => undefined} state={live} />
        </SocialViewerProvider>,
      ));
    });
    await act(async () => settleQueries(client));
  }
  /** The review's plan answered (past its debounce and its quote), or the state that never got there. */
  async function planned() {
    try {
      await waitFor(() => { const route = launchStore.get().payRoute; return route && route.status !== "loading"; }, "the launch payment plan", 10_000);
    } catch (error) {
      const { payRoute, walletSigner } = launchStore.get();
      throw new Error(`${(error as Error).message}: ${JSON.stringify({ payRoute: payRoute?.status ?? null, walletSigner, quotes: quotes.length, text: container.textContent })}`);
    }
    await rerender();
  }
  const button = () => container.querySelector<HTMLButtonElement>("[data-launch]")!;
  const fact = (label: string) => [...document.querySelectorAll("dt")].find((name) => name.textContent === label)?.nextElementSibling?.textContent?.replace(/\u00a0/g, " ") ?? null;

  // A wallet session (or an unknown signer) keeps today's way: add the coin.
  for (const walletSigner of ["wallet", null] as const) {
    await show({ walletSigner });
    assert.equal(button().textContent, "Add 50 USDC");
    assert.equal(fact("First buy swap"), null);
  }
  assert.equal(quotes.length, 0, "only a Blast wallet is quoted");

  await show({ walletSigner: "privy" });
  await planned();
  assert.equal(fact("First buy swap"), null, "the page says what the launch needs");
  launchStore.set({ reviewing: true });
  await rerender();
  assert.match(fact("First buy swap") ?? "", /^20\.\d+ SUI → 50 USDC$/, "the review shows the swap");
  assert.doesNotMatch(container.textContent!, /Add 50 USDC/);
  assert.deepEqual([fact("Unused gas"), fact("Swap change")], ["Stays in your wallet", "Stays in your wallet"]);
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0]!.in_coin, SUI_COIN_TYPE);
  assert.equal(quotes[0]!.out_coin, USDC_COIN_TYPE);
  assert.ok(quotes[0]!.amount_out !== undefined && BigInt(quotes[0]!.amount_out) >= 50_000_000n, "asked exact-out for at least the first buy");

  // "Review again" clears the plan while its quote is on its way: the answer still lands.
  const slow = Promise.withResolvers<void>();
  quoteGate = slow.promise;
  client.clear();
  await show({ walletSigner: "privy" });
  await waitFor(() => quotes.length === 2, "the second quote");
  launchStore.set({ payRoute: undefined });
  slow.resolve();
  await planned();
  assert.equal(launchStore.get().payRoute?.status, "ready");
  quoteGate = undefined;

  // Too little SUI beside gas: the refusal names the figures, and adding funds stays the way on.
  sui = 5_000_000_000n;
  client.clear();
  await show({ walletSigner: "privy" });
  await planned();
  assert.equal(button().textContent, "Add 50 USDC");
  // Nothing was pressed, so the card never says "Nothing was sent"; the sentence says it all, so no code follows.
  assert.match(container.textContent!, /No single coin covers \$50\.00\. Most: \$7\.\d\d in SUI\. Add 50 USDC to continue\./);
  assert.doesNotMatch(container.textContent!, /Code:/);
  assert.doesNotMatch(container.textContent!, /Nothing was sent/);

  // Hidden balances: neither what the wallet holds nor what it is short of shows.
  // The shell preferences live on the shell's root.
  document.body.setAttribute("data-blast-ui", "");
  t.after(() => { setShellPref("amountsHidden", false); document.body.removeAttribute("data-blast-ui"); });
  await act(async () => setShellPref("amountsHidden", true));
  assert.equal(button().textContent, "Add funds");
  assert.match(container.textContent!, /No swap covers this launch\.(?! ?Code:)/);
  assert.doesNotMatch(container.textContent!, /7\.\d\d|Add 50 USDC/);
  // A swap that moves the price too far is a risk, not a balance: its figure stays.
  sui = 30_000_000_000n;
  impactBps = 450;
  client.clear();
  await show({ walletSigner: "privy" });
  await planned();
  assert.match(container.textContent!, /Paying with SUI moves its price 4\.5%, over the 3% limit\.(?! ?Code:)/);
  assert.doesNotMatch(container.textContent!, /Add 50 USDC/);
  await act(async () => setShellPref("amountsHidden", false));
  impactBps = 10;

  // Without the wallet's coins there is nothing to swap from: the button says so and reads them again.
  for (const failure of ["failed", "no coins"] as const) {
    wallet = failure;
    client.clear();
    await show({ walletSigner: "privy" });
    await waitFor(() => button().textContent === "Try the swap quote again", `the wallet read: ${failure}`);
    assert.match(container.textContent!, /Code: service_unavailable\./);
    wallet = "read";
    await act(async () => button().click());
    await planned();
    assert.equal(launchStore.get().payRoute?.status, "ready", "the plan comes once the wallet is read");
  }

  // Gas is the one thing no swap pays: the button asks for that alone, as the line above it does, not for the fee too.
  sui = 0n;
  client.clear();
  await show({ walletSigner: "privy", rules: { ...rules, creation_fee: "1000000000" }, draft: { ...draft, first_buy: 0 } });
  await planned();
  assert.match(container.textContent!, /Add 2 SUI to continue\.(?! ?Code:)/);
  assert.equal(button().textContent, "Add 2 SUI");

  // Creator fees to an X account: the server needs that launch's digest and refuses a swap, so the card keeps today's way.
  sui = 30_000_000_000n;
  client.clear();
  const asked = quotes.length;
  await show({ walletSigner: "privy", draft: { ...draft, creator_fee_recipient: "@alice" } });
  assert.equal(button().textContent, "Add 50 USDC");
  assert.equal(quotes.length, asked, "no quote for a launch the server would refuse");

  // While a press is on its way the card holds its quotes.
  await show({ walletSigner: "privy", sheetOpen: true, publishError: null });
  assert.equal(launchStore.get().payRoute, undefined);
  assert.equal(quotes.length, asked);

  // A paused launch whose fresh quote is over 3% dearer than its press goes back to the figures.
  const pressed = {
    fee: "none" as const, firstBuy: "routed" as const, spentSui: 19_000_000_000n,
    routes: [{ leg: "first_buy" as const, field: "first_buy_quote_id" as const, pay: { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9 }, amountIn: 19_000_000_000n,
      lands: { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 }, need: 50_000_000n, minOut: 50_000_000n, quoteId: "q1.pressed_quote_aaaaaa", expiresAtMs: 1 }],
  };
  const pressedFor = { draftId: "draft", selfAddress: address, quoteType: USDC_COIN_TYPE, creationFee: "0", buy: "50000000" };
  const paused = { walletSigner: "privy" as const, publishing: true, publishError: "Launching was cancelled in your wallet." };
  await show({ ...paused, pressedRoute: { plan: pressed, for: pressedFor } });
  await planned();
  assert.equal(launchStore.get().reviewAgain, true);
  await show({ ...paused, pressedRoute: { plan: { ...pressed, routes: [{ ...pressed.routes[0]!, amountIn: 20_000_000_000n }] }, for: pressedFor } });
  await planned();
  assert.notEqual(launchStore.get().reviewAgain, true, "within 3% of the press, it resumes as pressed");
  // A pin pressed for another first buy is not this launch's review: it never flags "you reviewed".
  await show({ ...paused, pressedRoute: { plan: pressed, for: { ...pressedFor, buy: "40000000" } } });
  await planned();
  assert.notEqual(launchStore.get().reviewAgain, true);
});
