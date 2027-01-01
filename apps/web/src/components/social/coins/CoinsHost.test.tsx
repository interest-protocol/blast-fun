import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { CoinTradeRequest, CoinTradeResume, type TradeSideRequest } from "./coin-trade-visibility.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { answers, DIGEST, early, presses, publish, refuse, sent } from "../../../../test/fixtures/social/coins/never-sent-withdraw.ts";
import type { WithdrawResult } from "./withdraw-flow.ts";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { installTestDom, isOff, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
window.reducedMotion = true;
const { act } = await import("react");
const { toast: sonner } = await import("sonner");
const { showToast } = await import("#web/components/blast-ui/show-toast.tsx");
const { createRoot } = await import("react-dom/client");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { ShellActionsProvider, useShellActions } = await import("#web/components/blast-ui/shell-actions.tsx");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { FeedOverlaysProvider } = await import("../feed-ui/shell-bridge.tsx");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { fixtureDetail } = await import("../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts");
const { saveSignInDraft, SIGN_IN_DRAFT_EVENT } = await import("../sign-in-draft.ts");
const { PrivySessionContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { SignInSheet } = await import("#web/components/sign-in/SignIn.tsx");
const { CoinsHost, DEPOSIT_POLL_MS } = await import("./CoinsHost.tsx");
const { CoinsOverlay } = await import("./CoinsOverlay.tsx");
const { BridgeProvider } = await import("../bridge/bridge-context.tsx");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { WalletHost } = await import("../app-home/wallet/WalletHost.tsx");
const { closeWallet, openWallet } = await import("../app-home/wallet/wallet-store.ts");
const { FIXTURE_COINS, FIXTURE_WALLET_ADDRESS, DEFAULT_SWAP_MODE } = await import("../../../../test/fixtures/social/coins/coins-fixture-model.ts");
const { fixtureQuote } = await import("../../../../test/fixtures/social/coins/swap-fixture.ts");
const { SWAP_SUCCESS_MS } = await import("./SwapForm.tsx");
const { encodeTradeAction } = await import("./swap-model.ts");

const PRIVY = privySessionValue(null, true, () => new Promise(() => undefined), () => () => undefined);
const detail = fixtureDetail("kstl");
const sale = detail.presale;

const WAL = { coin_type: "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL", symbol: "WAL", name: "Walrus", decimals: 9, icon_url: null, usd_price: null, presale_id: null };

/** Pays with USDC, as every Buy opened from the shell does. */
const BUY_SUI = encodeTradeAction({ side: "buy", coin: { coin_type: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", decimals: 9, icon_url: null, usd_price: null, presale_id: null } });

const graduated = { side: "buy" as const, coin: { coin_type: `0x${"12".repeat(32)}::graduated::GRAD`, name: "Graduated", symbol: "GRAD", decimals: 9, icon_url: null, usd_price: null, presale_id: null } };

function EntryPoints({ inline = false, resume }: Readonly<{ resume?: () => void; inline?: boolean | "graduated" }>) {
  const run = useShellActions();
  return <><ButtonBase onClick={() => run("openFund")}>Header Fund</ButtonBase><ButtonBase onClick={() => run("openTrade", BUY_SUI)}>Header Swap</ButtonBase><ButtonBase onClick={() => run("openCoin", WAL.coin_type)}>Search WAL</ButtonBase><ButtonBase onClick={() => run("openCoin", sale.presale_id)}>{sale.symbol}</ButtonBase><CoinsOverlay />{inline ? <section data-inline-trade=""><CoinsHost active={!resume} {...(inline === "graduated" ? { inlineTrade: graduated } : { inlineSale: sale })} /></section> : null}</>;
}

type Holder = Readonly<{ address: string; grad: bigint }>;

function walletResponse(walletCardCoins: typeof FIXTURE_COINS | undefined, getInputAtoms: () => bigint | undefined, getHolder: () => Holder | null) {
  const wallet = { address: FIXTURE_WALLET_ADDRESS, signer: "wallet", fee: "wallet", as_of_ms: Date.now(), coins: (walletCardCoins ?? FIXTURE_COINS.slice(0, 2)).map((coin) => ({ coin_type: coin.coinType, name: coin.name, symbol: coin.symbol, decimals: coin.decimals, atoms: coin.atoms.toString(), usd_price: String(coin.price), value_usd: "0.00", icon_url: coin.iconUrl, presale: null })) };
  return (path: string) => {
    const inputAtoms = getInputAtoms();
    const params = new URL(path, "https://blast.test").searchParams;
    const holder = getHolder();
    if (holder !== null && params.has("identity")) return Response.json({ ...wallet, address: holder.address, coins: null });
    if (holder !== null && params.get("balance_coin") === graduated.coin.coin_type) return Response.json({ address: holder.address, coin_type: graduated.coin.coin_type, atoms: holder.grad.toString(), as_of_ms: Date.now() });
    if (params.has("identity")) return Response.json({ ...wallet, coins: null });
    const coinType = params.get("balance_coin");
    if (coinType !== null) {
      const coin = wallet.coins.find((coin) => coin.coin_type === coinType);
      const atoms = coinType === FIXTURE_COINS[0]!.coinType ? inputAtoms?.toString() ?? coin?.atoms : coin?.atoms;
      return Response.json({ address: wallet.address, coin_type: coinType, atoms: atoms ?? "0", as_of_ms: Date.now() });
    }
    if (inputAtoms !== undefined) return Response.json({}, { status: 503 });
    const rows = walletCardCoins === undefined ? [] : wallet.coins;
    return Response.json(path.includes("?") ? { ...wallet, coins: rows, listing: { page: 1, page_size: 20, total: rows.length, value_usd: "0.00", extra_coins: wallet.coins } } : wallet);
  };
}

type Viewer = Readonly<{ signedIn: boolean; sessionPending?: boolean; sessionIdentity?: string; callsign?: string | null }>;

async function mount(t: TestContext, {
  resume, failCoin = false, tradeStatus = "traded", inline = false, walletCardCoins, inputAtoms, getAccessToken = async () => "test-access-token", onToast = () => undefined, viewer = { signedIn: true }, signInSheet = false,
}: Readonly<{
  viewer?: Viewer;
  /** Draws the page's own sign-in sheet, with a Privy session to open it. */
  signInSheet?: boolean;
  onToast?: ShowToast;
  getAccessToken?: () => Promise<string | null>;
  resume?: () => void;
  failCoin?: boolean;
  tradeStatus?: "traded" | "pending";
  inline?: boolean | "graduated";
  walletCardCoins?: typeof FIXTURE_COINS;
  inputAtoms?: bigint;
}> = {}) {
  const motion = recordAnimations();
  const originalFetch = globalThis.fetch;
  let walletReads = 0;
  let quotes = 0;
  let sends = 0;
  const sentTrades: unknown[] = [];
  let holder: Holder | null = null;
  let payout: string | null = null;
  const answerWallet = walletResponse(walletCardCoins, () => inputAtoms, () => holder);
  globalThis.fetch = async (input, init) => {
    const path = String(input);
    if (path.startsWith("/api/social/me/wallet")) {
      walletReads += 1;
      return answerWallet(path);
    }
    if (path === `/api/social/presales/${sale.presale_id}`) return failCoin ? Response.json({}, { status: 503 }) : Response.json(detail);
    if (path.startsWith("/api/social/trades/coins?")) return Response.json({ coins: new URL(path, "https://blast.test").searchParams.get("q") === WAL.coin_type ? [WAL] : [], next_cursor: null });
    if (path === "/api/social/trades/quote") quotes += 1;
    if (path === "/api/social/trades/quote") {
      const quote = fixtureQuote(JSON.parse(String(init?.body)), [...FIXTURE_COINS, { ...FIXTURE_COINS[1]!, key: "graduated", coinType: graduated.coin.coin_type }], DEFAULT_SWAP_MODE, Date.now());
      return Response.json(payout === null ? quote : { ...quote, amount_out: payout, min_out: payout });
    }
    return Response.json({}, { status: 404 });
  };
  const client = createTestQueryClient();
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  let root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    globalThis.fetch = originalFetch;
  });
  const tradeKit = { signedIn: true, signIn: () => undefined, look() {}, wallet: async () => null, quote: async () => ({ status: "error" as const }), send: async (trade: Readonly<{ walletAddress?: string; quote: Readonly<{ amount_in: string | null }> }>) => { sends += 1; sentTrades.push([trade.walletAddress, trade.quote.amount_in]); return { status: tradeStatus, title: "Trade result", digest: null }; }, batch: async () => ({ refused: "fixture" }) };
  const render = (request: TradeSideRequest | null) => act(async () => root.render(withQueryClient(client, <CoinTradeRequest value={request}><ShellActionsProvider><SocialViewerProvider {...viewer} getAccessToken={getAccessToken}><FeedOverlaysProvider value={{ tradeKit }}><CoinTradeResume value={request ? null : resume ?? null}><ToastRoute show={onToast}><EntryPoints inline={inline} resume={request ? undefined : resume} />{signInSheet ? <PrivySessionContext value={PRIVY}><SignInSheet /></PrivySessionContext> : null}</ToastRoute></CoinTradeResume></FeedOverlaysProvider></SocialViewerProvider></ShellActionsProvider></CoinTradeRequest>)));
  await render(null);
  const click = async (label: string, selector = "button") => {
    const button = [...document.querySelectorAll<HTMLButtonElement>(selector)].find((element) => element.textContent.startsWith(label) || element.getAttribute("aria-label")?.startsWith(label));
    assert.ok(button, `${label} is available`);
    await act(async () => button.click());
    await act(async () => settleQueries(client));
  };
  const signAs = async (next: Viewer) => {
    viewer = next;
    await render(null);
    await act(async () => settleQueries(client));
  };
  /** Google's or X's page and back: the document is gone, and the session is unknown again. */
  const leaveAndReturn = async () => {
    await act(async () => document.dispatchEvent(testEvent(SIGN_IN_DRAFT_EVENT)));
    await act(async () => root.unmount());
    client.clear();
    root = createRoot(container);
    await signAs(UNKNOWN);
  };
  return { motion, click, render, signAs, leaveAndReturn, pays: (atoms: string) => { payout = atoms; }, quotes: () => quotes, sends: () => sends, sentTrades, holds: (next: Holder) => { holder = next; }, recover: () => { failCoin = false; }, walletReads: () => walletReads, client, setInputAtoms: (atoms: bigint) => { inputAtoms = atoms; } };
}

test("an unheld coin opens its trade without a balance", async (t) => {
  const { click } = await mount(t);
  await click(sale.symbol);
  assert.equal(document.querySelector("h2")?.textContent, sale.name);
  assert.match(document.body.textContent, new RegExp(`0\u00a0${sale.symbol}`));
  await click("Trade");
  const trade = document.querySelector('[role="dialog"]')!;
  assert.match(trade.textContent ?? "", new RegExp(`You payBalance 0\u00a0${sale.symbol}.*You getBalance [\\d,.]+\u00a0USDC`));
  assert.match(trade.querySelector('[data-coin-pick="in"]')?.textContent ?? "", new RegExp(sale.symbol));
  assert.match(trade.querySelector('[data-coin-pick="out"]')?.textContent ?? "", /USDC/);
});

test("Swap uses the selected coin's exact balance when the wallet list fails", async (t) => {
  const { click, client, setInputAtoms } = await mount(t, { inputAtoms: 95_240_600n });
  await click("Header Swap");
  const dialog = document.querySelector('[role="dialog"]')!;
  const amount = dialog.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await click("Max", '[role="dialog"] button');
  assert.equal(amount.value, "95.2406");
  setInputAtoms(80_000_000n);
  await act(async () => { await client.invalidateQueries({ queryKey: queryKeys.me.wallet() }); });
  await waitFor(() => dialog.textContent?.includes("Balance 80\u00a0USDC"), "balance falls after selecting Max");
  assert.equal(amount.value, "95.2406");
  assert.equal(isOff(dialog.querySelector("[data-trade]")), true);
  await act(async () => { setInputValue(amount, "100"); amount.dispatchEvent(testEvent("input")); });
  assert.equal(dialog.querySelector("[data-trade]")!.textContent, "Not enough USDC");
  assert.equal(isOff(dialog.querySelector("[data-trade]")), true);
});

for (const status of ["traded", "pending"] as const) {
  test(`the home Swap sheet handles ${status} after confirmation`, async (t) => {
    const h = await mount(t, { tradeStatus: status });
    await h.click("Header Swap");
    const input = document.querySelector<HTMLInputElement>('[data-coin-focus]')!;
    await act(async () => { setInputValue(input, "100"); input.dispatchEvent(testEvent("input")); });
    const button = document.querySelector<HTMLButtonElement>("[data-trade]")!;
    await waitFor(() => !isOff(button), "the quote turns the button on");
    await act(async () => button.click());
    await act(async () => settleQueries(h.client));
    if (status === "traded") {
      assert.equal(document.querySelector('[data-trade]')?.textContent, "Successful");
      assert.ok(document.querySelector('[role="dialog"]'), "confirmation keeps the sheet open");
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, SWAP_SUCCESS_MS + 100)); });
    }
    await act(async () => h.motion.finishAll());
    if (status === "traded") {
      assert.ok(document.querySelector('[role="dialog"]'), "confirmed swaps leave the sheet open");
      assert.equal(input.value, "");
      assert.equal(input.disabled, false);
      assert.equal(document.querySelector("[data-out]")!.textContent, "—");
      assert.doesNotMatch(button.textContent!, /Successful/);
      assert.equal(isOff(button), true, "an empty form cannot repeat the previous swap");
      await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
      await act(async () => h.motion.finishAll());
    }
    assert.equal(document.querySelector('[role="dialog"]'), null, "pending or manual dismissal closes the sheet");
  });
}

test("an unheld ecosystem coin from search opens by its coin type, not as a sale", async (t) => {
  const { click } = await mount(t);
  await click("Search WAL");
  assert.equal(document.querySelector("h2")?.textContent, "Walrus");
  assert.equal(document.querySelector('[role="alert"]'), null, "the coin loads instead of the sale read's error");
  assert.match(document.body.textContent, /0\u00a0WAL/);
});

test("An unheld coin read failure can be retried without falling back to USDC and SUI", async (t) => {
  const { click, recover } = await mount(t, { failCoin: true });
  await click(sale.symbol);
  assert.ok(document.querySelector('[role="alert"]'));
  recover();
  await click("Try again");
  assert.equal(document.querySelector("h2")?.textContent, sale.name);
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test("Fund opens the Sui address and polls only while the address is visible", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const h = await mount(t);
  const tick = async () => {
    await act(async () => t.mock.timers.tick(DEPOSIT_POLL_MS));
    await act(async () => settleQueries(h.client));
  };
  await h.click("Header Fund");
  assert.equal(document.querySelector("h2")?.textContent, "Fund");
  assert.equal(document.querySelector('[role="dialog"] b.mono')?.textContent, FIXTURE_WALLET_ADDRESS);
  assert.ok(document.querySelector('[role="dialog"] button[aria-label="Copy address"]'));
  assert.equal(document.querySelector('[aria-label="Search your coins"]'), null);

  const addressReads = h.walletReads();
  await tick();
  assert.equal(h.walletReads(), addressReads + 1);

  await h.click("Withdraw");
  assert.equal(document.querySelector("h2")?.textContent, "Withdraw");
  assert.ok(document.querySelector('[aria-label="Search your coins"]'));
  const pickerReads = h.walletReads();
  await tick();
  assert.equal(h.walletReads(), pickerReads);

  await h.click("Back");
  assert.equal(document.querySelector("h2")?.textContent, "Fund");
  const returnReads = h.walletReads();
  await tick();
  assert.equal(h.walletReads(), returnReads + 1);
});

test("Fund fills Max with the selected coin's exact precision", async (t) => {
  const walletCardCoins = FIXTURE_COINS.slice(0, 2).map((coin) => ({ ...coin, atoms: coin.atoms + 1n }));
  const { click } = await mount(t, { walletCardCoins });
  const dialogButton = '[role="dialog"] button';
  const amount = () => document.querySelector<HTMLInputElement>('[role="dialog"] input[inputmode="decimal"]')!;
  const pick = async (name: string) => {
    await waitFor(() => [...document.querySelectorAll(dialogButton)].some((button) => button.textContent.startsWith(name)), `${name} in the withdrawal picker`, 3_000);
    await click(name, dialogButton);
  };

  await click("Header Fund");
  await click("Withdraw", dialogButton);
  await pick("USDC");
  await click("Max", dialogButton);
  assert.equal(amount().value, "860.000001");
  await click("Back", dialogButton);
  await pick("SUI");
  await click("Max", dialogButton);
  assert.equal(amount().value, "412.360000001", "keep the SUI fee reserve and all nine decimal places");
  const input = amount();
  await act(async () => { setInputValue(input, "1.000000009"); input.dispatchEvent(testEvent("input")); });
  assert.equal(input.value, "1.000000009");
});


test("an inline sale form keeps the global sheet actions and does not steal focus", async (t) => {
  const { click, motion } = await mount(t, { inline: true });
  const panel = document.querySelector("[data-inline-trade]")!;
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
  // The Coin board's ticket: the card around the form shows "Trade {name}", so the form's own title is for assistive technology only, and it pays.
  assert.equal(panel.querySelector("h2")?.closest(".sr-only") !== null, true, "the form's title is not shown twice");
  // Both balances are read for the sheet itself: the wallet holds none of the coin on sale.
  assert.match(panel.textContent!, new RegExp(`You payBalance [\\d,.]+\u00a0USDC.*You getBalance 0\u00a0${sale.symbol}`));
  assert.match(panel.querySelector('[data-coin-pick="in"]')?.textContent ?? "", /USDC/);
  assert.match(panel.querySelector('[data-coin-pick="out"]')?.textContent ?? "", new RegExp(sale.symbol));
  assert.equal(panel.querySelector('[role="dialog"], dialog'), null);
  assert.equal(panel.contains(document.activeElement), false, "page load leaves keyboard focus in place");
  const input = panel.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await act(async () => { setInputValue(input, "12"); input.dispatchEvent(testEvent("input")); });
  await act(async () => {
    const picker = panel.querySelector<HTMLButtonElement>('[data-coin-pick="in"]')!;
    picker.focus();
    picker.click();
  });
  assert.equal(document.activeElement, panel.querySelector('[aria-label="Search coins"]'), "the page picker focuses search");
  await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label="Back"]')!.click());
  assert.equal(document.activeElement, panel.querySelector('[data-coin-pick="in"]'), "Back restores focus in the page form");
  assert.equal(panel.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value, "12", "the page picker preserves the amount");
  await click("Header Fund");
  assert.equal(document.querySelector('[role="dialog"] h2')?.textContent, "Fund");
  assert.equal(panel.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value, "12", "opening another shell flow preserves the page draft");
  await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]')!.click());
  await act(async () => motion.finishAll());
  await click("Header Swap");
  const dialog = document.querySelector('[role="dialog"]')!;
  assert.equal(document.activeElement, dialog.querySelector('[data-coin-focus]'), "sheet focus stays inside its own form");
  const picker = dialog.querySelector<HTMLButtonElement>('[data-coin-pick="in"]')!;
  await act(async () => { picker.focus(); picker.click(); });
  await act(async () => motion.finishAll());
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Back"]')!.click());
  await act(async () => motion.finishAll());
  assert.equal(document.activeElement, dialog.querySelector('[data-coin-pick="in"]'), "picker Back restores focus in the sheet");
});


test("a wallet return opens a docked ticket and later Sell targets the page coin even after a pair change", async t => {
  const focus = graduated.coin.coin_type;
  const saved = saveSignInDraft(window.sessionStorage, `wallet-action:inline:${focus}:privy`, window.location.pathname, {
    screen: JSON.stringify({ kind: "trade", key: "usdc", out: "sui", focus }),
    coins: "[]", address: FIXTURE_WALLET_ADDRESS, amount: "12",
  });
  assert.equal(saved, true);
  let resumes = 0;
  const { render } = await mount(t, { inline: "graduated", resume: () => { resumes++; } });
  assert.equal(resumes, 1);
  await render({ side: "sell" });
  const panel = document.querySelector("[data-inline-trade]")!;
  await waitFor(() => panel.querySelector('[data-coin-pick="in"]')?.textContent?.includes("GRAD"), "Sell page coin");
  assert.match(panel.querySelector('[data-coin-pick="out"]')?.textContent ?? "", /USDC/);
  assert.equal(resumes, 1);
});

test("a mobile Sell request selects the graduated coin once and never overrides manual changes", async (t) => {
  const { render } = await mount(t, { inline: "graduated" });
  const side = (name: string) => [...document.querySelectorAll<HTMLElement>('[aria-label="Trade direction"] [role="tab"]')]
    .find(button => button.textContent === name);
  await waitFor(() => side("Buy"), "initial trading side");
  const sell = { side: "sell" } as const;
  await render(sell);
  assert.equal(side("Sell")?.getAttribute("aria-selected"), "true");
  assert.match(document.querySelector('[data-inline-trade] [data-coin-pick="in"]')?.textContent ?? "", /GRAD/);
  await act(async () => side("Buy")!.click());
  await render(sell);
  assert.equal(side("Buy")?.getAttribute("aria-selected"), "true");
  await render({ side: "sell" });
  assert.equal(side("Sell")?.getAttribute("aria-selected"), "true");
});

test("a new dock press restores the page coin after a manual replacement or a closed picker", async t => {
  const { render } = await mount(t, { inline: "graduated" });
  const panel = document.querySelector("[data-inline-trade]")!;
  const pick = (side: string) => panel.querySelector<HTMLButtonElement>(`[data-coin-pick="${side}"]`)!;
  await waitFor(() => pick("out"), "inline swap");
  const buy = { side: "buy" } as const;
  await render(buy);
  await act(async () => pick("out").click());
  const sui = [...panel.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent.includes("SUI") && !button.textContent.includes("USDC"));
  assert.ok(sui);
  await act(async () => sui.click());
  await render(buy);
  assert.match(pick("out").textContent, /SUI/, "manual choice lasts through the current sheet");
  await render(null);
  await render({ side: "sell" });
  assert.match(pick("in").textContent, /GRAD/);
  assert.match(pick("out").textContent, /USDC/);
  await act(async () => pick("in").click());
  await render(null);
  await render({ side: "buy" });
  assert.match(pick("out").textContent, /GRAD/);
});

test("a graduated page uses the shared swap with both coin pickers, Buy and Sell, and independent shell actions", async (t) => {
  const { click } = await mount(t, { inline: "graduated" });
  const panel = document.querySelector("[data-inline-trade]")!;
  assert.match(panel.querySelector('[data-coin-pick="in"]')?.textContent ?? "", /USDC/);
  assert.match(panel.querySelector('[data-coin-pick="out"]')?.textContent ?? "", /GRAD/);
  assert.equal(panel.querySelector('[role="dialog"]'), null);
  assert.equal(panel.contains(document.activeElement), false);
  await act(async () => panel.querySelector<HTMLButtonElement>('[data-coin-pick="in"]')!.click());
  assert.match(panel.textContent!, /Select payment coin/);
  const sui = [...panel.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent.includes("SUI") && !button.textContent.includes("USDC"));
  assert.ok(sui, "the common picker offers another payment coin");
  await act(async () => sui.click());
  assert.match(panel.querySelector('[data-coin-pick="in"]')?.textContent ?? "", /SUI/);
  assert.match(panel.querySelector('[data-coin-pick="out"]')?.textContent ?? "", /GRAD/);
  const directions = panel.querySelectorAll<HTMLButtonElement>('[aria-label="Trade direction"] [role="tab"]');
  assert.deepEqual(Array.from(directions, button => button.textContent), ["Buy", "Sell"]);
  assert.equal(directions[0]?.getAttribute("aria-selected"), "true");
  await act(async () => directions[1]!.click());
  assert.equal(directions[1]?.getAttribute("aria-selected"), "true");
  assert.match(panel.querySelector('[data-coin-pick="in"]')?.textContent ?? "", /GRAD/);
  assert.match(panel.querySelector('[data-coin-pick="out"]')?.textContent ?? "", /SUI/);
  await click("Header Swap");
  assert.ok(document.querySelector('[role="dialog"]'), "page form leaves the shell swap action intact");
  assert.match(panel.querySelector('[data-coin-pick="in"]')?.textContent ?? "", /GRAD/);
});

test("a graduated page's wallet read that the sign-in clear cancels reads again instead of showing a failure", async (t) => {
  const { clearViewerQueries } = await import("#web/lib/query/invalidate.ts");
  // The first token arrives late, as on a full page load while sign-in settles.
  const token = Promise.withResolvers<string>();
  let asked = 0;
  const harness = await mount(t, { inline: "graduated", getAccessToken: () => (asked++ === 0 ? token.promise : Promise.resolve("test-access-token")) });
  // The wallet read is still waiting for its token: nothing was sent yet, so the clear cancels it.
  assert.equal(harness.walletReads(), 0);
  await act(async () => {
    clearViewerQueries(harness.client);
    token.resolve("test-access-token");
    await settleQueries(harness.client);
  });
  const panel = () => document.querySelector("[data-inline-trade]")?.textContent ?? "";
  await waitFor(() => harness.walletReads() > 0, "the wallet read after the cancel");
  assert.doesNotMatch(panel(), /could not load/);
  assert.equal(document.querySelector('[data-inline-trade] [role="alert"]'), null);
});

const UNKNOWN: Viewer = { signedIn: false, sessionPending: true };
const VISITOR: Viewer = { signedIn: false };
const ANA: Viewer = { signedIn: true, sessionIdentity: "did:ana", callsign: "ana" };
const BEA: Viewer = { signedIn: true, sessionIdentity: "did:bea", callsign: "bea" };
/** The session is there, and the server has not said whose it is. */
const ANA_LOADING: Viewer = { ...ANA, callsign: null, sessionPending: true };
/** The same session once that read failed. */
const ANA_FAILED: Viewer = { ...ANA, callsign: null };
const BEA_FAILED: Viewer = { ...BEA, callsign: null };
/** Two Sui wallets sign in under one session name. */
const WALLET_FAILED: Viewer = { signedIn: true, sessionIdentity: "wallet", callsign: null };

/** A coin page opened as `viewer`, with Sell picked and 5 typed. */
async function typedSell(t: TestContext, viewer: Viewer) {
  const host = await mount(t, { inline: "graduated", viewer, signInSheet: true });
  const find = <Found extends HTMLElement>(selector: string) => document.querySelector<Found>(`[data-inline-trade] ${selector}`)!;
  const input = () => find<HTMLInputElement>("[data-coin-focus]");
  const button = () => find<HTMLButtonElement>("[data-trade]");
  const typed = () => [/GRAD/.test(find('[data-coin-pick="in"]').textContent) ? "sell" : "buy", input().value];
  await host.click("Sell", '[data-inline-trade] [role="tab"]');
  await act(async () => { input().focus(); setInputValue(input(), "5"); input().dispatchEvent(testEvent("input")); });
  assert.deepEqual(typed(), ["sell", "5"]);
  return { ...host, input, button, typed, gets: () => find("[data-out]").textContent };
}
const dialogButton = '[role="dialog"] button';
const savedDrafts = () => Object.keys(window.sessionStorage).filter((key) => key.startsWith("blast:sign-in-draft:"));
const KEPT = ["sell", "5"];
const EMPTY = ["buy", ""];

test("what is typed before the page knows who is signed in stays for the first account, at that account's own price", async (t) => {
  const form = await typedSell(t, UNKNOWN);
  const field = form.input();
  form.pays("7000000");
  await waitFor(() => /\b7\b/.test(form.gets()), "the price asked before the account is known");
  assert.equal(isOff(form.button()), true, "nothing can be pressed before the session is known");
  await act(async () => form.button().click());
  await form.signAs(ANA_LOADING);
  form.pays("9000000");
  await form.signAs(ANA);
  assert.ok(form.input() === field, "the same field, so a phone keeps its keyboard");
  assert.ok(document.activeElement === field);
  assert.deepEqual(form.typed(), KEPT);
  await waitFor(() => /\b9\b/.test(form.gets()), "the account's own price");
  assert.equal(form.sends(), 0, "the early press is not kept");
});

for (const [name, from, steps] of [
  ["until it knows that nobody is", UNKNOWN, [VISITOR]],
  ["through a failed read and its recovery", UNKNOWN, [ANA_LOADING, ANA_FAILED, ANA_LOADING, ANA]],
  ["when the failed read recovers after the typing", ANA_FAILED, [ANA]],
  ["when the same account is checked again", ANA, [UNKNOWN, ANA_LOADING, ANA]],
  ["when that check fails", ANA, [ANA_FAILED, ANA]],
] as const) test(`what is typed stays while the page finds out who is signed in: ${name}`, async (t) => {
  const form = await typedSell(t, from);
  for (const viewer of steps) await form.signAs(viewer);
  assert.deepEqual(form.typed(), KEPT);
  assert.equal(form.sends(), 0);
});

for (const [name, from, steps] of [
  ["another account", ANA, [BEA]],
  ["another account, with a wait between", ANA, [UNKNOWN, BEA]],
  ["another account, after the first could not be read", ANA_FAILED, [BEA]],
  ["another account that cannot be read", ANA, [BEA_FAILED]],
  ["another wallet, with a failed read between", { ...WALLET_FAILED, callsign: "ana" }, [WALLET_FAILED, { ...WALLET_FAILED, callsign: "bea" }]],
  ["the account after the one that kept the early amount", UNKNOWN, [ANA, BEA]],
  ["signing out", ANA, [VISITOR]],
  ["a failed read that ends signed out", ANA_FAILED, [VISITOR]],
  ["a visitor who signs in from elsewhere on the page", VISITOR, [ANA_LOADING, ANA]],
] as const) test(`a change of account starts the form over: ${name}`, async (t) => {
  const form = await typedSell(t, from);
  for (const viewer of steps) await form.signAs(viewer);
  assert.deepEqual(form.typed(), EMPTY);
});

for (const leaves of [false, true]) test(`a visitor who signs in from the form keeps what they typed${leaves ? ", also when it leaves the page" : ""}`, async (t) => {
  const form = await typedSell(t, VISITOR);
  await act(async () => form.button().click());
  if (leaves) await form.leaveAndReturn();
  await form.signAs(ANA_LOADING);
  await form.signAs(ANA);
  assert.deepEqual(form.typed(), KEPT);
  assert.equal(form.sends(), 0, "signing in sends nothing");
  await form.signAs(VISITOR);
  await form.signAs(BEA);
  assert.deepEqual(form.typed(), EMPTY, "that press counts for one sign-in");
});

test("a visitor who leaves the page to sign in from elsewhere on it comes back to an empty form", async (t) => {
  const form = await typedSell(t, VISITOR);
  await form.leaveAndReturn();
  assert.deepEqual(form.typed(), EMPTY);
  await form.signAs(ANA);
  assert.deepEqual(form.typed(), EMPTY);
});

for (const [name, leaves] of [["", false], ["also the copy for the way back", true]] as const) test(`a visitor who closes the form's sign-in gives up what they typed for the next one${name && `, ${name}`}`, async (t) => {
  const form = await typedSell(t, VISITOR);
  await act(async () => form.button().click());
  assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Google/, "the form opens the real sheet");
  if (leaves) {
    // The form is saved on the way to Google, which never opens.
    await act(async () => document.dispatchEvent(testEvent(SIGN_IN_DRAFT_EVENT)));
    assert.notDeepEqual(savedDrafts(), []);
  }
  await form.click("Close", dialogButton);
  await act(async () => form.motion.finishAll());
  assert.deepEqual(savedDrafts(), [], "nothing waits for the next person in this tab");
  assert.deepEqual(form.typed(), KEPT, "the visitor still has it");
  await form.signAs(ANA);
  assert.deepEqual(form.typed(), EMPTY);
});

for (const share of ["25%", "Max"]) test(`${share} of one wallet never becomes another wallet's trade`, async (t) => {
  const ana = { address: `0x${"a1".repeat(32)}`, grad: 80_000_000_000n };
  const bea = { address: `0x${"b2".repeat(32)}`, grad: 20_000_000_000n };
  const of = (atoms: bigint) => share === "Max" ? atoms : atoms / 4n;
  const form = await typedSell(t, UNKNOWN);
  const pick = async () => {
    await waitFor(() => [...document.querySelectorAll<HTMLButtonElement>("[data-inline-trade] button")].some((button) => button.textContent === share && !button.disabled && button.getAttribute("aria-disabled") !== "true"), `${share} to press`);
    await form.click(share, "[data-inline-trade] button");
  };
  form.holds(ana);
  await form.signAs(ANA);
  await pick();
  assert.deepEqual(form.typed(), ["sell", String(of(ana.grad) / 1_000_000_000n)]);
  await waitFor(() => !isOff(form.button()), "a price for the first wallet");

  form.holds(bea);
  await form.signAs(BEA);
  assert.deepEqual(form.typed(), EMPTY);
  assert.equal(isOff(form.button()), true);
  await act(async () => form.button().click());
  assert.deepEqual(form.sentTrades, []);

  await form.click("Sell", '[data-inline-trade] [role="tab"]');
  await pick();
  assert.deepEqual(form.typed(), ["sell", String(of(bea.grad) / 1_000_000_000n)]);
  await waitFor(() => !isOff(form.button()), "a price for the second wallet");
  await act(async () => form.button().click());
  await act(async () => settleQueries(form.client));
  assert.deepEqual(form.sentTrades, [[bea.address, of(bea.grad).toString()]]);
});

/** The wallet sheet's own Withdraw: "1 SUI to a friend" typed. */
async function sheetWithdrawal(t: TestContext, show?: ShowToast) {
  const toasts: string[] = [];
  const { click } = await mount(t, { walletCardCoins: FIXTURE_COINS.slice(0, 2), onToast: show ?? ((title, options) => { toasts.push(`${title}. ${options?.sub ?? ""}`); }) });
  const type = async (selector: string, text: string) => {
    const input = document.querySelector<HTMLInputElement>(`[role="dialog"] ${selector}`)!;
    await act(async () => { setInputValue(input, text); input.dispatchEvent(testEvent("input")); });
  };
  const fill = async () => {
    await click("Header Fund");
    await click("Withdraw", dialogButton);
    await waitFor(() => [...document.querySelectorAll(dialogButton)].some((button) => button.textContent.startsWith("SUI")), "SUI in the withdrawal picker", 3_000);
    await click("SUI", dialogButton);
    await type('input[inputmode="decimal"]', "1");
    await type('input[id$="-to"]', `0x${"b".repeat(64)}`);
  };
  const button = () => [...document.querySelectorAll<HTMLButtonElement>(dialogButton)].findLast((each) => each.textContent.startsWith("Withdraw")) ?? null;
  const press = async () => {
    await waitFor(() => !isOff(button()), "the Withdraw button");
    await act(async () => button()!.click());
  };
  const said = () => toasts.join(" ");
  return { fill, press, said, close: () => click("Close", dialogButton) };
}

test("a withdrawal that was never sent is let go, so the next press is a new one", async (t) => {
  const { fill, press } = await sheetWithdrawal(t);
  await fill();
  const before = presses.length;
  for (const count of [1, 2]) {
    await press();
    await waitFor(() => presses.length === before + count, `press ${count}`);
  }
  const [first, second] = presses.slice(before);
  assert.equal(second!.knownDigest, null);
  assert.notEqual(second!.requestId, first!.requestId);
});

// Astra, 2026-12-31: "Press again to send it" stayed on screen after the repeat had gone through, and one more press pays twice.
test("that a withdrawal was never sent goes as soon as it is sent again", async (t) => {
  t.after(() => { sonner.dismiss(); });
  const { fill, press } = await sheetWithdrawal(t, showToast);
  const said = () => sonner.getToasts().some(({ id }) => id === "withdraw:not-sent");
  await fill();
  await press();
  await waitFor(said, "that it was never sent");
  const before = presses.length;
  const end = hangNextSend(t);
  await press();
  await waitFor(() => presses.length === before + 1, "the repeat");
  assert.equal(said(), false, "gone while the repeat is on its way");
  await end();
  assert.equal(said(), false);
});

test("a withdrawal that broke off with nothing to check is not said to be checked by the next press", async (t) => {
  const { fill, press } = await sheetWithdrawal(t);
  answers.push(() => { throw new Error("connection lost"); });
  early.on = true;
  t.after(() => { early.on = false; });
  await fill();
  await press();
  const said = await waitFor(() => document.querySelector('[role="dialog"] [role="alert"]')?.textContent, "what is known");
  assert.match(said, /We can’t tell if this was sent\. Check your wallet before trying again\./);
});

const STILL_SENDING = /Your earlier withdrawal is still being sent, so nothing new was sent\./;
const SENT: WithdrawResult = { status: "sent", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi", transfer: null };

/** The next send hangs before it has a digest, until the returned function ends it. */
function hangNextSend(t: TestContext) {
  const answer = Promise.withResolvers<WithdrawResult>();
  answers.push(() => answer.promise);
  early.on = true;
  t.after(() => { early.on = false; });
  return () => act(async () => answer.resolve(SENT));
}

// Astra, 2026-12-31: the press that sent nothing left the first one's request behind, and the next withdrawal asked after that one.
for (const [how, ended] of [["is sent", SENT], ["fails on Sui", { status: "failed", message: "It failed on Sui.", digest: DIGEST }]] as const) {
  test(`the wallet sheet never sends a withdrawal beside itself, also closed and opened again, and sends an equal one once the first ${how}`, async (t) => {
    const { close, fill, press, said } = await sheetWithdrawal(t);
    const answer = Promise.withResolvers<WithdrawResult>();
    answers.push(() => answer.promise);
    early.on = true;
    t.after(() => { early.on = false; });
    await fill();
    const before = presses.length;
    await press();
    await waitFor(() => presses.length === before + 1, "the first one");
    await close();
    await fill();
    await press();
    await waitFor(() => presses.length > before + 1 || STILL_SENDING.test(said()), "an answer to the second press");
    assert.equal(presses.length, before + 1, "nothing was sent beside the first");
    await act(async () => {
      publish.last?.();
      answer.resolve(ended);
    });
    answers.push(() => SENT);
    await fill();
    await press();
    await waitFor(() => presses.length === before + 2, "a new one, once the first has ended");
    assert.equal(presses[before + 1]!.knownDigest, null);
    assert.notEqual(presses[before + 1]!.requestId, presses[before]!.requestId, "it is another request");
  });
}

const NEWER = "3dGmKpXv3uRbT7wYc2LhNq5sDfE8jZa4oiP6Bt1Vy3nW";
const PENDING = { status: "pending", digest: DIGEST, transfer: null } as const;
const checkButton = () => [...document.querySelectorAll<HTMLButtonElement>(dialogButton)].find((each) => each.textContent.startsWith("Check withdrawal")) ?? null;

for (const [name, answer] of [["answers that it is not confirmed", () => PENDING], ["fails", () => { throw new Error("network"); }]] as const) {
  test(`Check withdrawal never sends, also when the first press has ended since and the look before it ${name}`, async (t) => {
    const { close, fill, press } = await sheetWithdrawal(t);
    const first = Promise.withResolvers<WithdrawResult>();
    answers.push(() => first.promise);
    await fill();
    const before = presses.length;
    await press();
    await waitFor(() => presses.length === before + 1, "the first one, sent with its digest");
    await close();
    await fill();
    answers.push(answer);
    await press();
    await waitFor(checkButton, "Check withdrawal");
    // The first press hears how it ended, so its receipt is gone.
    await act(async () => first.resolve({ status: "failed", message: "Refused by Sui", digest: DIGEST }));
    answers.push(() => PENDING);
    await waitFor(() => !isOff(checkButton()), "the button to check again");
    await act(async () => checkButton()!.click());
    await waitFor(() => presses.length === before + 3, "the third press");
    const { requestId } = presses[before]!;
    assert.deepEqual(presses.slice(before + 1), Array(2).fill({ requestId, knownDigest: DIGEST }), "every later press only asks after the first");
    answers.push(() => ({ status: "failed", message: "Refused by Sui", digest: DIGEST }));
    await waitFor(() => !isOff(checkButton()), "the button once more");
    await act(async () => checkButton()!.click());
    await waitFor(() => checkButton() === null, "how it ended");
  });
}

test("a late look at a refused withdrawal leaves the one sent after it alone", async (t) => {
  const { close, fill, press, said } = await sheetWithdrawal(t);
  const [first, look] = [Promise.withResolvers<WithdrawResult>(), Promise.withResolvers<WithdrawResult>()];
  answers.push(() => first.promise, () => look.promise);
  const again = async () => { await close(); await fill(); await press(); };
  await fill();
  const before = presses.length;
  await press();
  await waitFor(() => presses.length === before + 1, "the first one, sent with its digest");
  await again();
  await waitFor(() => presses.length === before + 2, "the look after it");
  await act(async () => { refuse.last?.(); first.resolve({ status: "failed", message: "Refused by Blast", digest: null }); });
  answers.push(() => ({ ...PENDING, digest: NEWER }), () => ({ ...PENDING, digest: NEWER }));
  sent.digest = NEWER;
  t.after(() => { sent.digest = DIGEST; });
  await again();
  await waitFor(() => presses.length === before + 3, "a new one");
  assert.equal(presses[before + 2]!.knownDigest, null);
  await act(async () => look.resolve({ status: "failed", message: "Press again to send it.", digest: null, neverSent: true }));
  assert.match(said(), /Your earlier 1\sSUI was not sent\. Your coins did not move\./);
  assert.doesNotMatch(said(), /Press again/, "one more press could send another one");
  await again();
  await waitFor(() => presses.length === before + 4, "the next press");
  assert.deepEqual(presses[before + 3], { requestId: presses[before + 2]!.requestId, knownDigest: NEWER }, "it asks after the newer one");
  answers.push(() => ({ ...SENT, digest: NEWER }));
  await again();
  await waitFor(() => presses.length === before + 5, "the end of it");
});

test("an answer that comes late never takes back that a withdrawal was sent", async (t) => {
  const { close, fill, press, said } = await sheetWithdrawal(t);
  const first = Promise.withResolvers<WithdrawResult>();
  answers.push(() => first.promise, () => SENT);
  await fill();
  const before = presses.length;
  await press();
  await waitFor(() => presses.length === before + 1, "the first one, sent with its digest");
  await close();
  await fill();
  await press();
  await waitFor(() => /Your earlier 1\sSUI was sent/.test(said()), "that it was sent");
  // The trader is about to send an equal one, on purpose.
  await fill();
  await act(async () => first.resolve(PENDING));
  assert.doesNotMatch(said(), /Not confirmed yet/);
  assert.equal(checkButton(), null);
  await press();
  await waitFor(() => presses.length === before + 3, "the new one");
  assert.equal(presses[before + 2]!.knownDigest, null, "nothing is left of the first");
  assert.notEqual(presses[before + 2]!.requestId, presses[before]!.requestId);
});

for (const from of ["the wallet sheet", "the wallet window"] as const) {
  test(`a withdrawal on its way from ${from} is not sent beside itself from the other`, async (t) => {
    const host = document.createElement("div");
    host.setAttribute("data-blast-ui", "");
    const root = createRoot(host);
    // Before the sheet's own clean-up: the window opens in the sheet's page, so it has to leave first.
    t.after(async () => {
      await act(async () => closeWallet("sheet"));
      await act(async () => root.unmount());
      host.remove();
    });
    const sheet = await sheetWithdrawal(t);
    document.body.appendChild(host);
    await act(async () => root.render(withQueryClient(createTestQueryClient(),
      <AppRouterContext value={{ push: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance}><PathnameContext value="/">
        <SocialViewerProvider signedIn getAccessToken={async () => "test-access-token"}>
          <SocialAccountContext value={{ status: "ready", account: null, refresh: () => undefined } as never}>
            <BridgeProvider enabled={false}><WalletHost frame="desktop" /></BridgeProvider>
          </SocialAccountContext>
        </SocialViewerProvider>
      </PathnameContext></AppRouterContext>,
    )));
    const go = () => document.getElementById("ws-wd-go");
    const window = {
      fill: async () => {
        await act(async () => openWallet("withdraw"));
        const row = () => [...document.querySelectorAll<HTMLButtonElement>('ul[aria-label="Your coins"] button')].find((each) => each.getAttribute("aria-label")?.startsWith("SUI"));
        await waitFor(row, "SUI in the wallet window");
        await act(async () => row()!.click());
        for (const [id, text] of [["ws-wd-amt", "1"], ["ws-wd-to", `0x${"b".repeat(64)}`]] as const) {
          const input = document.getElementById(id) as HTMLInputElement;
          await act(async () => { setInputValue(input, text); input.dispatchEvent(testEvent("input")); });
        }
      },
      press: async () => {
        await waitFor(() => go() && !isOff(go()), "the window's button");
        await act(async () => go()!.click());
      },
      close: () => act(async () => closeWallet("sheet")),
      said: () => document.getElementById("ws-wd-line")?.textContent ?? "",
    };
    const [first, second] = from === "the wallet sheet" ? [sheet, window] : [window, sheet];
    const end = hangNextSend(t);
    await first.fill();
    const before = presses.length;
    await first.press();
    await waitFor(() => presses.length === before + 1, "the first one");
    await first.close();
    await second.fill();
    await second.press();
    await waitFor(() => presses.length > before + 1 || STILL_SENDING.test(second.said()), "an answer to the second press");
    assert.equal(presses.length, before + 1, "nothing was sent beside the first");
    await end();
    await second.close();
  });
}
