import { sellPresetAmount, typedAmount, type TradeAmount } from "#web/components/social/trade/trade-ticket.ts";
import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, isOff, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { FIXTURE_COINS, DEFAULT_SWAP_MODE } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import { dice, randomEdit, shownAtoms } from "../../../../test/fixtures/social/random-edits.ts";

import { normalizeSuiAddress } from "@mysten/sui/utils";

import { checkingLast, lastMayLand } from "../trade/trade-settlement.ts";
import type { WalletCoinView } from "./coin-model";
import type { TradeAsk } from "./SwapForm";

const dom = installTestDom();
Object.defineProperty(dom.document, "oninput", { value: null, writable: true, configurable: true });
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { dropOpenTrade, keepOpenTrade, leaveOpenTrade, lookForOpenTrades } = await import("#web/components/launchpad/trade/open-trade.ts");
const { SwapForm, SWAP_SUCCESS_MS } = await import("./SwapForm");
const pressTrade = async (button: HTMLButtonElement, client: ReturnType<typeof createTestQueryClient>) => {
  await act(async () => { button.focus(); button.click(); });
  await act(async () => settleQueries(client));
};
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { CoinSheet } = await import("./CoinSheet");
const { WalletFundingSwitch } = await import("./WalletFundingSwitch");
const { SocialViewerProvider } = await import("../SignInGate");
const { TokenPickerBody } = await import("./TokenPicker");
const { HeldBalanceProvider, useHeldCoin } = await import("#web/components/launchpad/trade/held-balance.tsx");
const { invalidateAfter } = await import("#web/lib/query/invalidate.ts");

for (const ending of ["reset", "dismiss", "unmount"] as const) {
  test(`a confirmed swap settles on the button: ${ending}`, async () => {
    const inCoin = { ...FIXTURE_COINS[1]!, atoms: 100000000000n };
    const outCoin = FIXTURE_COINS[0]!;
    const quote = fixtureQuote({ in_coin: inCoin.coinType, out_coin: outCoin.coinType, side: "sell", amount_in: "100000000000" }, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
    const container = dom.document.createElement("div");
    dom.document.body.appendChild(container);
    const root = createRoot(container);
    const client = createTestQueryClient();
    let trades = 0;
    let resets = 0;
    let quotes = 0;
    const asks: TradeAsk[] = [];
    let unmounted = false;
    let balance = inCoin.atoms;
    function Screen({ active }: { active: boolean }) {
      const [field, setField] = useState<TradeAmount>(() => ending === "reset" ? sellPresetAmount("max", inCoin) : typedAmount("100"));
      const [detail, setDetail] = useState(true);
      return <SwapForm active={active}
        inCoin={{ ...inCoin, atoms: balance }} outCoin={outCoin} field={field}
        onField={(next) => { resets += 1; setField(next); }} detail={detail} onDetail={setDetail}
        onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
        trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [],
          requestQuote: async () => ({ status: "ok", body: { ...quote, quote_id: `quote-${++quotes}` }, httpStatus: 200 }),
          trade: async (ask) => {
            trades += 1;
            asks.push(ask);
            if (ending === "reset" && trades === 1) return { status: "fee_required", feeMist: "1000" };
            return { status: "traded" };
          },
        }} />;
    }
    const render = (active = true) => act(async () => root.render(withQueryClient(client, <Screen active={active} />)));
    try {
      await render();
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
      const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
      if (ending === "reset") {
        assert.equal(container.querySelector<HTMLInputElement>("input")!.value, "100", "Max starts with the whole 100-token balance");
        assert.equal(Array.from(container.querySelectorAll("[aria-pressed=true]")).some(preset => preset.textContent === "Max"), true, "Max is selected before sending");
      }
      await pressTrade(button, client);
      if (ending === "reset") {
        // The fee goes in the money sentence; the button keeps its verb (KA-6).
        assert.equal(button.textContent, "Swap");
        assert.match(container.textContent!, /Network fee/);
        await pressTrade(button, client);
        assert.equal(asks[1]!.maxFeeMist, "2000000");
      }
      assert.equal(resets, 0);
      assert.equal(button.textContent, "Successful");
      assert.equal(button.getAttribute("aria-disabled"), "true");
      assert.equal(button.getAttribute("aria-busy"), null);
      assert.equal(container.querySelector<HTMLInputElement>("input")!.value, "100");
      assert.equal(container.querySelector<HTMLInputElement>("input")!.disabled, true);
      assert.equal(container.querySelector<HTMLButtonElement>("[data-flip]")!.disabled, true);
      assert.equal(container.querySelector('[role="status"]')!.textContent, "Successful");
      await act(async () => button.click());
      assert.equal(trades, ending === "reset" ? 2 : 1, "success cannot submit a second swap");
      if (ending === "reset") {
        const output = container.querySelector("[data-out]")!.textContent;
        balance = 0n;
        await render();
        assert.equal(container.querySelector("[data-out]")!.textContent, output, "a Max swap keeps its confirmed quote after balances refresh");
      }
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, SWAP_SUCCESS_MS - 500)); });
      assert.equal(resets, 0, "success stays visible for the full pause");
      if (ending === "dismiss") await render(false);
      else if (ending === "unmount") {
        await act(async () => root.unmount());
        unmounted = true;
      } else await render();
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 700)); });
      assert.equal(resets, ending === "reset" ? 1 : 0, "rerenders preserve the timer; dismissal cancels it");
      if (ending === "reset") {
        const input = container.querySelector<HTMLInputElement>("input")!;
        assert.equal(input.value, "");
        assert.equal(input.placeholder, "0");
        assert.equal(input.disabled, false);
        assert.equal(dom.document.activeElement, input, "reset returns keyboard focus to the amount field");
        assert.equal(input.getAttribute("data-mode"), "typed");
        assert.equal(container.querySelector("[data-out]")!.textContent, "—");
        assert.equal(container.querySelector('[aria-pressed="true"]'), null);
        assert.equal(container.querySelector('[aria-expanded="true"]'), null);
        assert.doesNotMatch(container.textContent!, /Successful|Whole balance/);
        assert.match(container.textContent!, /Balance 0\u00a0SUI/);
        assert.match(container.textContent!, /Balance 860\u00a0USDC/);
        balance = inCoin.atoms;
        await render();
        setInputValue(input, "100");
        await act(async () => input.dispatchEvent(testEvent("input")));
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
        await pressTrade(button, client);
        assert.equal(trades, 3, "the open form can submit another swap");
        assert.notEqual(asks[2]!.quote.quote_id, asks[1]!.quote.quote_id, "a new swap fetches a fresh quote even for the same amount");
        assert.notEqual(asks[2]!.idempotencyKey, asks[1]!.idempotencyKey);
        assert.equal(asks[2]!.maxFeeMist, null, "fee approval does not carry into the next swap");
      }
    } finally {
      if (!unmounted) await act(async () => root.unmount());
      client.clear();
      container.remove();
    }
  });
}

test("the picker finds SUI while typing a short type and after pasting a padded type", async () => {
  const sui = FIXTURE_COINS.find((coin) => coin.symbol === "SUI")!;
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const picked: string[] = [];
  try {
    await act(async () => root.render(<TokenPickerBody current={sui} wallet={FIXTURE_COINS} pins={[]} hidden={false} listCoins={async () => []} onPick={(coin) => picked.push(coin.symbol)} />));
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search coins"]')!;
    for (const query of ["0x", "0x000", "0x2", "0x2::sui::SUI", sui.coinType]) {
      await act(async () => { setInputValue(input, query); input.dispatchEvent(testEvent("input")); });
      const option = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.includes("SUI"));
      assert.ok(option, `${query} shows SUI`);
    }
    await act(async () => input.dispatchEvent(testEvent("keydown", { key: "Enter" })));
    assert.deepEqual(picked, ["SUI"]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("the coin picker selects held DEEP and WAL by keyboard and keeps unknown decimals visible but disabled", async () => {
  const base = FIXTURE_COINS[0]!;
  const deep: WalletCoinView = { ...base, key: "deep", coinType: `0x${"9".repeat(64)}::deep::DEEP`, symbol: "DEEP", name: "DeepBook", presale: null };
  const wal: WalletCoinView = { ...base, key: "wal", coinType: `0x${"8".repeat(64)}::wal::WAL`, symbol: "WAL", name: "Walrus", presale: null };
  const unknown: WalletCoinView = { ...base, key: "unknown", coinType: `0x${"7".repeat(64)}::coin::TOKEN`, symbol: "TOKEN", name: "TOKEN (base units)", metadataAvailable: false, presale: null };
  const picked: string[] = [];
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<TokenPickerBody current={base} wallet={[base, deep, wal, unknown]} pins={[]} hidden={false} listCoins={async () => []} onPick={(coin) => picked.push(coin.symbol)} />));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    const options = [...container.querySelectorAll<HTMLElement>('[role="option"]')];
    const disabled = options.find((option) => option.textContent?.includes("TOKEN"))!;
    assert.equal(disabled.getAttribute("aria-disabled"), "true");
    assert.match(disabled.textContent!, /Metadata unavailable/);
    await act(async () => disabled.click());
    assert.deepEqual(picked, []);
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search coins"]')!;
    for (const symbol of ["DEEP", "WAL"]) {
      await act(async () => { setInputValue(input, symbol); input.dispatchEvent(testEvent("input")); });
      await act(async () => input.dispatchEvent(testEvent("keydown", { key: "ArrowDown" })));
      await act(async () => input.dispatchEvent(testEvent("keydown", { key: "Enter" })));
    }
    assert.deepEqual(picked, ["DEEP", "WAL"]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("sign-in keeps the swap amount and pair, asks for a fresh quote, and never sends automatically", async () => {
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let signIns = 0;
  let trades = 0;
  const reads: boolean[] = [];
  const render = async (signedIn: boolean, sessionPending = false) => {
    await act(async () => root.render(withQueryClient(client,
      <SocialViewerProvider signedIn={signedIn} sessionPending={sessionPending} callsign={signedIn ? "pilot" : null}>
        <CoinSheet
          first={{ kind: "trade", key: "usdc", out: "sui" }} session={1} open
          onClose={() => undefined} onCopy={() => undefined} onRetry={() => undefined} onWithdraw={async () => false}
          wallet={signedIn && !sessionPending ? { status: "ready", address: "0x1", fee: "sponsored", coins: FIXTURE_COINS } : { status: sessionPending ? "loading" : "visitor" }}
          trading={{
            signedIn, sessionPending, balanceKnown: signedIn && !sessionPending,
            onSignIn: () => { signIns += 1; }, listCoins: async () => [],
            requestQuote: async (request) => {
              reads.push(signedIn);
              return { status: "ok", httpStatus: 200, body: fixtureQuote(request, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now()) };
            },
            trade: async () => { trades += 1; return { status: "traded" }; },
          }}
        />
      </SocialViewerProvider>,
    )));
  };
  try {
    await render(false);
    const input = dom.document.querySelector<HTMLInputElement>('[data-coin-focus]')!;
    await act(async () => { setInputValue(input, "100"); input.dispatchEvent(testEvent("input")); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
    assert.ok(reads.includes(false), "visitors can quote");
    const button = dom.document.querySelector<HTMLButtonElement>('[data-trade]')!;
    assert.equal(button.textContent, "Sign in");
    await act(async () => button.click());
    assert.equal(signIns, 1);
    await render(false, true);
    assert.equal(isOff(button), true);
    assert.deepEqual([button.textContent, button.getAttribute("aria-busy")], ["Swap", "true"], "the verb stays while the session is read");
    assert.equal(button.nextElementSibling!.textContent, "Restoring your session", "the wait is read out");
    await render(true);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
    assert.equal(dom.document.querySelector('[data-coin-focus]'), input);
    assert.equal(input.value, "100");
    const screen = dom.document.body.cloneNode(true) as HTMLElement;
    screen.querySelectorAll("style").forEach(style => style.remove());
    assert.match(screen.textContent ?? "", /You payBalance [\d,.]+\u00a0USDCUSDC.*You getBalance [\d,.]+\u00a0SUI[\d,.]+SUI/);
    assert.ok(reads.includes(true), "the signed-in viewer gets a fresh quote");
    assert.equal(trades, 0);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("the pay balance keeps one slot through session restore, signer resolution and exact coin reads", async () => {
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  const client = createTestQueryClient();
  const originalFetch = globalThis.fetch;
  const address = "0x" + "c".repeat(64);
  // One held balance read for each coin asked: the coin paid and the coin received.
  const answers = new Map<string, (atoms: string) => void>();
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "https://blast.test");
    assert.equal(url.pathname, "/api/social/me/wallet");
    const coin = url.searchParams.get("balance_coin")!;
    return new Promise<Response>((resolve) => {
      answers.set(coin, (atoms) => resolve(Response.json({ address, coin_type: coin, atoms, as_of_ms: Date.now() })));
    });
  };
  const render = (signedIn: boolean, sessionPending: boolean, walletAddress: string | null, inCoin = FIXTURE_COINS[1]!) =>
    act(async () => root.render(withQueryClient(client,
      <SocialViewerProvider signedIn={signedIn} callsign={null} getAccessToken={async () => "fixture"}>
        <SwapForm active persistent inCoin={inCoin} outCoin={FIXTURE_COINS[2]!} field={typedAmount("")}
          onField={() => {}} detail={false} onDetail={() => {}} onFlip={() => {}} onPick={() => {}}
          trading={{ signedIn, sessionPending, walletAddress, onSignIn() {}, listCoins: async () => [],
            requestQuote: async () => ({ status: "error" }), trade: async () => ({ status: "traded" }) }}
          walletFee="sponsored" hidden={false} />
      </SocialViewerProvider>,
    )));
  const slot = () => host.querySelector('[id$="-balance"]');
  try {
    await render(false, true, null);
    const first = slot()!;
    const action = host.querySelector<HTMLButtonElement>("[data-trade]")!;
    assert.equal(action.textContent, "Swap");
    assert.equal(isOff(action), true);
    assert.ok(first.querySelector('[aria-label="Checking balance"]'));
    await render(true, true, null);
    assert.equal(slot(), first);
    assert.equal(answers.size, 0, "no private read before the signer resolves");
    await render(true, false, address);
    assert.equal(answers.size, 2);
    assert.equal(host.querySelectorAll('[aria-label="Checking balance"]').length, 2, "each side says it is reading");
    assert.equal(action.textContent, "Swap", "the action stays in place while the private read finishes");
    assert.equal(isOff(action), true);
    assert.equal(slot(), first);
    assert.ok(first.querySelector('[aria-label="Checking balance"]'));
    await act(async () => { for (const answer of answers.values()) answer("42000000000"); await settleQueries(client); });
    assert.equal(slot(), first);
    assert.match(first.textContent ?? "", /42.*SUI/);
    await render(true, false, address, FIXTURE_COINS[0]!);
    assert.ok(first.querySelector('[aria-label="Checking balance"]'));
    assert.doesNotMatch(first.textContent ?? "", /42/);
    await render(false, false, null);
    assert.equal(slot(), first);
    assert.equal(first.textContent, "", "signed out: no balance, and no dash in its place");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test("after the trader's own trade the form reports a balance only once it has read it again, the same number included", async () => {
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  const client = createTestQueryClient();
  const originalFetch = globalThis.fetch;
  const address = "0x" + "c".repeat(64);
  const coin = FIXTURE_COINS[1]!;
  let gate = Promise.resolve();
  globalThis.fetch = async (input) => {
    const asked = new URL(String(input), "https://blast.test").searchParams.get("balance_coin")!;
    await gate;
    return Response.json({ address, coin_type: asked, atoms: "42000000000", as_of_ms: Date.now() });
  };
  function Held() {
    const held = useHeldCoin(coin.coinType);
    return <output>{held && `${held.atoms} ${held.outdated ? "outdated" : "current"}`}</output>;
  }
  const says = () => host.querySelector("output")!.textContent;
  try {
    await act(async () => { root.render(withQueryClient(client,
      <SocialViewerProvider signedIn callsign="me" getAccessToken={async () => "fixture"}><HeldBalanceProvider>
        <SwapForm active persistent inCoin={coin} outCoin={FIXTURE_COINS[2]!} field={typedAmount("")}
          onField={() => {}} detail={false} onDetail={() => {}} onFlip={() => {}} onPick={() => {}}
          trading={{ signedIn: true, sessionPending: false, walletAddress: address, onSignIn() {}, listCoins: async () => [],
            requestQuote: async () => ({ status: "error" }), trade: async () => ({ status: "traded" }) }}
          walletFee="sponsored" hidden={false} />
        <Held />
      </HeldBalanceProvider></SocialViewerProvider>,
    )); });
    await act(async () => settleQueries(client));
    assert.equal(says(), "42000000000 current");
    const { promise, resolve } = Promise.withResolvers<void>();
    gate = promise;
    await act(async () => { void invalidateAfter(client, { kind: "trade" }); await waitFor(() => says() !== "42000000000 current", "the trade makes the balance old", 4_000); });
    assert.equal(says(), "42000000000 outdated");
    resolve();
    await act(async () => settleQueries(client));
    assert.equal(says(), "42000000000 current");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test("a trade that broke before it was sent releases the controls, says so and can be pressed again", async () => {
  const inCoin = FIXTURE_COINS[1]!;
  const outCoin = FIXTURE_COINS[0]!;
  const quote = fixtureQuote({ in_coin: inCoin.coinType, out_coin: outCoin.coinType, side: "sell", amount_in: "100000000000" }, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let calls = 0;
  try {
    await act(async () => root.render(withQueryClient(client,
      <SwapForm
        active
        inCoin={inCoin} outCoin={outCoin} field={typedAmount("100")}
        onField={() => undefined} detail={false} onDetail={() => undefined}
        onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
        trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [], requestQuote: async () => ({ status: "ok", body: quote, httpStatus: 200 }), trade: async () => { calls += 1; throw new Error("Transport interrupted"); } }}
      />,
    )));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
    const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
    assert.equal(isOff(button), false);
    await pressTrade(button, client);
    assert.equal(calls, 1);
    assert.match(container.querySelector('[role="alert"]')!.textContent!, /Nothing was sent/);
    assert.equal(isOff(button), false);
    assert.equal(button.getAttribute("aria-busy"), null);
    assert.equal(container.querySelector<HTMLInputElement>("input")!.disabled, false);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

for (const [code, message] of [["rejected", "You didn’t confirm it. Nothing was sent."], ["not_sent", "Another trade is still open in your wallet. Nothing was sent."]] as const) test(`${code}: the line stays and the same amount can be pressed again`, async () => {
  const inCoin = FIXTURE_COINS[1]!;
  const outCoin = FIXTURE_COINS[0]!;
  const quote = fixtureQuote({ in_coin: inCoin.coinType, out_coin: outCoin.coinType, side: "sell", amount_in: "100000000000" }, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let calls = 0;
  try {
    await act(async () => root.render(withQueryClient(client,
      <SwapForm
        active
        inCoin={inCoin} outCoin={outCoin} field={typedAmount("100")}
        onField={() => undefined} detail={false} onDetail={() => undefined}
        onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
        trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [], requestQuote: async () => ({ status: "ok", body: quote, httpStatus: 200 }), trade: async () => { calls += 1; return { status: "failed", code, message }; } }}
      />,
    )));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
    const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
    await pressTrade(button, client);
    assert.equal(calls, 1);
    assert.ok(container.querySelector(code === "rejected" ? 'section [role="status"]' : '[role="alert"]')?.textContent?.includes(message));
    if (code === "rejected") assert.equal(container.querySelector('[role="alert"]'), null, "a no in the wallet is a calm status, not an alert");
    assert.equal(isOff(button), false, "nothing was sent, so the button stays on");
    await pressTrade(button, client);
    assert.equal(calls, 2, "a second press asks the wallet again");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("the estimate stays on past the server quote's expiry; a press whose sealed quote already lapsed never trades", async () => {
  const inCoin = FIXTURE_COINS[1]!;
  const outCoin = FIXTURE_COINS[0]!;
  const quote = { ...fixtureQuote({ in_coin: inCoin.coinType, out_coin: outCoin.coinType, side: "sell", amount_in: "100000000000" }, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now()), expires_at_ms: Date.now() + 900 };
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let trades = 0;
  let asks = 0;
  try {
    await act(async () => root.render(withQueryClient(client,
      <SwapForm
        active
        inCoin={inCoin} outCoin={outCoin} field={typedAmount("100")}
        onField={() => undefined} detail={false} onDetail={() => undefined}
        onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
        trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [], requestQuote: async () => { asks += 1; return { status: "ok", body: quote, httpStatus: 200 }; }, trade: async () => { trades += 1; return { status: "traded" }; } }}
      />,
    )));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
    const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
    assert.equal(isOff(button), false);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 650)); });
    assert.equal(isOff(button), false, "the estimate carries no expiry");
    await act(async () => button.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    assert.equal(asks, 2, "the press asked for its sealed quote");
    assert.match(container.querySelector('[role="alert"]')!.textContent!, /The price changed before sending. Nothing was sent./);
    assert.equal(trades, 0);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("a press whose seal fails or is refused ends at once: the line says why, nothing is asked again until the next press", async () => {
  const inCoin = FIXTURE_COINS[1]!;
  const outCoin = FIXTURE_COINS[0]!;
  const quote = fixtureQuote({ in_coin: inCoin.coinType, out_coin: outCoin.coinType, side: "sell", amount_in: "100000000000" }, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
  // The server's shape (`unavailableQuote`): no amounts at all.
  const refused = { ...quote, quote_id: null, expires_at_ms: null, amount_in: null, amount_out: null, min_out: null, unavailable_reason: "dry_run_failed" as const };
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  const answers: Awaited<ReturnType<Parameters<typeof SwapForm>[0]["trading"]["requestQuote"]>>[] = [];
  let asks = 0;
  let trades = 0;
  try {
    await act(async () => root.render(withQueryClient(client,
      <SwapForm
        active
        inCoin={inCoin} outCoin={outCoin} field={typedAmount("100")}
        onField={() => undefined} detail={false} onDetail={() => undefined}
        onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
        trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [], requestQuote: async () => { asks += 1; return answers.shift() ?? { status: "ok", body: { ...quote, quote_id: null }, httpStatus: 200 }; }, trade: async () => { trades += 1; return { status: "traded" }; } }}
      />,
    )));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
    const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
    assert.equal(asks, 1, "the estimate");
    answers.push({ status: "error" });
    await act(async () => button.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    assert.equal(asks, 2, "the press sealed once");
    assert.match(container.textContent ?? "", /could not be confirmed/);
    assert.equal(isOff(button), false, "the next press is the retry");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5_600)); });
    assert.equal(asks, 2, "a failed seal is never asked again on its own");
    answers.push({ status: "ok", body: refused, httpStatus: 200 });
    await act(async () => button.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    assert.equal(asks, 3);
    assert.match(container.textContent ?? "", /wouldn’t go through right now/, "the refusal names its reason");
    assert.doesNotMatch(container.textContent ?? "", /could not be confirmed/, "the next press clears the failed line");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1_000)); });
    assert.equal(asks, 3, "a refused seal is never asked again on its own");
    assert.equal(isOff(button), false, "the estimate stands (it is never read again here): the next press asks again");
    answers.push({ status: "ok", body: { ...quote, quote_id: "sealed-retry" }, httpStatus: 200 });
    await act(async () => button.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    assert.equal(asks, 4, "the retry is one sealed ask");
    assert.equal(trades, 1, "an offered quote trades immediately");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

// Fails if a trader opened over the ticket ends a Buy without a word, or lets it go on out of sight.
test("a Buy covered while it waits for its last price is not sent, and says so", async t => {
  const usd = FIXTURE_COINS[0]!, coin = FIXTURE_COINS[1]!;
  const quote = fixtureQuote({ in_coin: usd.coinType, out_coin: coin.coinType, side: "sell", amount_in: "100000000" }, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
  const { container, root, client } = keyboardPage(t);
  let land: () => void = () => undefined, asks = 0, trades = 0;
  const said: string[] = [], say = (message: unknown) => { said.push(String(message)); };
  const requestQuote = async () => {
    asks += 1;
    if (asks > 1) await new Promise<void>(resolve => { land = resolve; });
    return { status: "ok" as const, body: { ...quote, quote_id: asks > 1 ? "sealed" : null }, httpStatus: 200 };
  };
  const render = (active: boolean) => act(async () => root.render(withQueryClient(client, <ToastRoute show={say}>
    <SwapForm active={active} persistent focus={coin.key} inCoin={usd} outCoin={coin} field={typedAmount("100")}
      onField={() => undefined} detail={false} onDetail={() => undefined} onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
      trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [], requestQuote, trade: async () => { trades += 1; return { status: "traded" }; } }} />
  </ToastRoute>)));
  await render(true);
  await waitFor(() => asks === 1 && !isOff(container.querySelector<HTMLButtonElement>("[data-trade]")!), "the estimate");
  await act(async () => container.querySelector<HTMLButtonElement>("[data-trade]")!.click());
  await waitFor(() => asks === 2, "the press asks for its price");
  await render(false);
  await act(async () => { land(); });
  await render(true);
  assert.equal(trades, 0);
  assert.deepEqual(said, ["Buy not sent. Press Buy again to send it."]);
  assert.match(container.textContent!, /Buy not sent\. Press Buy again to send it\./);
});

/** A page a sheet can open over, for a trader on the keyboard. */
function keyboardPage(t: import("node:test").TestContext) {
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  dom.document.documentElement.dataset.blastInput = "keyboard";
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    delete dom.document.documentElement.dataset.blastInput;
  });
  return { container, root, client };
}

test("selecting a different coin restores focus to the same picker trigger on both sides", async (t) => {
  const { root, client } = keyboardPage(t);
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="pilot">
      <CoinSheet first={{ kind: "trade", key: "usdc", out: "sui" }} session={1} open
        wallet={{ status: "ready", address: "0x1", fee: "sponsored", coins: FIXTURE_COINS }}
        trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [], requestQuote: async () => ({ status: "error" }), trade: async () => ({ status: "traded" }) }}
        onClose={() => undefined} onCopy={() => undefined} onRetry={() => undefined} onWithdraw={async () => false} />
    </SocialViewerProvider>,
  )));
  for (const { side, symbol } of [{ side: "in", symbol: "KSTL" }, { side: "out", symbol: "LUMN" }]) {
    const trigger = dom.document.querySelector<HTMLButtonElement>(`[data-coin-pick="${side}"]`)!;
    await act(async () => { trigger.focus(); trigger.click(); });
    const search = dom.document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => { setInputValue(search, symbol); search.dispatchEvent(testEvent("input")); });
    await act(async () => search.dispatchEvent(testEvent("keydown", { key: "ArrowDown" })));
    await act(async () => search.dispatchEvent(testEvent("keydown", { key: "Enter" })));
    const restored = dom.document.querySelector<HTMLButtonElement>(`[data-coin-pick="${side}"]`)!;
    assert.match(restored.getAttribute("aria-label")!, new RegExp(symbol));
    assert.ok(dom.document.activeElement === restored, `Focus should return to the ${side} coin picker trigger`);
  }
});


test("a press on a reason goes where it is solved, comes back to that control, and never trades", async t => {
  const { root, client } = keyboardPage(t);
  const trade = t.mock.fn(async () => ({ status: "traded" as const }));
  const signIn = t.mock.fn();
  const answer = Promise.withResolvers<void>();
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="pilot">
      <CoinSheet first={{ kind: "trade", key: "usdc", out: "sui" }} session={1} open
        wallet={{ status: "ready", address: "0x1", fee: "sponsored", coins: FIXTURE_COINS }}
        trading={{ signedIn: true, onSignIn: signIn, listCoins: async () => [], trade,
          requestQuote: async (request) => {
            await answer.promise;
            const quote = fixtureQuote(request, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
            return { status: "ok", httpStatus: 200, body: { ...quote, quote_id: null, amount_out: null, min_out: null, unavailable_reason: "no_pool" } };
          } }}
        onClose={() => undefined} onCopy={() => undefined} onRetry={() => undefined} onWithdraw={async () => false} />
    </SocialViewerProvider>,
  )));
  const action = () => dom.document.querySelector<HTMLButtonElement>("[data-trade]")!;
  const press = () => act(async () => { action().focus(); action().click(); });
  const input = () => dom.document.querySelector<HTMLInputElement>("[data-coin-focus]")!;

  assert.equal(action().textContent, "Enter an amount");
  await press();
  assert.equal(dom.document.activeElement, input());

  // Pasted, it stays as it is and says why it cannot trade: it never becomes 5.
  await act(async () => { setInputValue(input(), "-5"); input().dispatchEvent(testEvent("input")); });
  assert.deepEqual([input().value, input().getAttribute("aria-invalid"), action().textContent], ["-5", "true", "Enter an amount above zero"]);

  await act(async () => { setInputValue(input(), "5"); input().dispatchEvent(testEvent("input")); });
  await waitFor(() => action().nextElementSibling!.textContent === "Finding the best price", "the wait to be read out");
  assert.equal(input().getAttribute("aria-invalid"), "false");
  assert.equal(action().textContent, "Swap", "the verb stays while the price is read");
  await press();
  assert.equal(dom.document.activeElement, action(), "nothing to solve yet");

  await act(async () => { answer.resolve(); await settleQueries(client); });
  await waitFor(() => action().textContent === "No market yet. Pick another coin", "the reason");
  await press();
  const search = dom.document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  await act(async () => { setInputValue(search, "LUMN"); search.dispatchEvent(testEvent("input")); });
  await act(async () => search.dispatchEvent(testEvent("keydown", { key: "ArrowDown" })));
  await act(async () => search.dispatchEvent(testEvent("keydown", { key: "Enter" })));
  assert.equal(dom.document.activeElement, dom.document.querySelector('[data-coin-pick="out"]'), "the focus returns to the coin that was picked");
  assert.deepEqual([trade.mock.callCount(), signIn.mock.callCount()], [0, 0]);
});

test("a balance that did not load stands on the button, and the press reads only it again", async t => {
  const { container, root, client } = keyboardPage(t);
  const address = "0x" + "c".repeat(64);
  const inCoin = FIXTURE_COINS[1]!;
  let up = false;
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const coin = new URL(String(input), "https://blast.test").searchParams.get("balance_coin")!;
    asked.push(coin);
    if (!up && coin === inCoin.coinType) return Response.json({}, { status: 500 });
    return Response.json({ address, coin_type: coin, atoms: "42000000000", as_of_ms: Date.now() });
  });
  const trade = t.mock.fn(async () => ({ status: "traded" as const }));
  const requestQuote = t.mock.fn(async () => ({ status: "error" as const }));
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign={null} getAccessToken={async () => "fixture"}>
      <SwapForm active persistent inCoin={inCoin} outCoin={FIXTURE_COINS[2]!} field={typedAmount("")}
        onField={() => {}} detail={false} onDetail={() => {}} onFlip={() => {}} onPick={() => {}}
        trading={{ signedIn: true, walletAddress: address, onSignIn() {}, listCoins: async () => [], requestQuote, trade }}
        walletFee="sponsored" hidden={false} />
    </SocialViewerProvider>,
  )));
  const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
  await waitFor(() => button.textContent === "Balance didn’t load. Try again", "the failed read on the button");
  up = true;
  asked.length = 0;
  await act(async () => button.click());
  await waitFor(() => button.textContent === "Enter an amount", "the balance read again");
  assert.deepEqual([...new Set(asked)], [inCoin.coinType], "only the failed balance is asked for");
  assert.deepEqual([trade.mock.callCount(), requestQuote.mock.callCount()], [0, 0]);
});

test("an amount over the balance is said once, on the button: the price server's refusal of it stays away", async t => {
  const { container, root, client } = keyboardPage(t);
  const [inCoin, outCoin] = [FIXTURE_COINS[1]!, FIXTURE_COINS[0]!];
  const requestQuote = t.mock.fn(async () => ({ status: "refused" as const, code: "invalid_request", httpStatus: 400, retryAfterSeconds: null }));
  const show = async (typed: string) => {
    await act(async () => root.render(withQueryClient(client,
      <SwapForm active inCoin={inCoin} outCoin={outCoin} field={typedAmount(typed)}
        onField={() => {}} detail={false} onDetail={() => {}} onFlip={() => {}} onPick={() => {}} walletFee="sponsored" hidden={false}
        trading={{ signedIn: true, onSignIn() {}, listCoins: async () => [], requestQuote, trade: async () => ({ status: "traded" }) }} />,
    )));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
  };
  await show("9999999999");
  assert.equal(container.querySelector("[data-trade]")!.textContent, `Not enough ${inCoin.symbol}`);
  assert.equal(container.querySelector('[role="alert"]')?.textContent ?? "", "");
  await show("999999999999");
  assert.equal(container.querySelector("[data-trade]")!.textContent, "Enter a smaller amount", "more than Sui can count");
  await show("1");
  await waitFor(() => /invalid_request/.test(container.querySelector('[role="alert"]')?.textContent ?? ""), "the same refusal of an amount the wallet has");
});

test("when another of the trader's wallets covers the amount, the button says so and opens the switch", async t => {
  const { container, root, client } = keyboardPage(t);
  const switchAccount = t.mock.fn(async () => true);
  await act(async () => root.render(withQueryClient(client,
    <WalletFundingSwitch reason="Not enough USDC" surface="test" fallback={null} qualifies={({ atoms }) => atoms >= 5n}
      funding={{ funds: { address: "0x" + "b".repeat(64), atoms: 5n }, name: "savings.sui", switchAccount }}
      draft={{ screen: { kind: "trade", key: "usdc", out: "sui" }, coins: [], amount: "5" }} />,
  )));
  const button = container.querySelector("button")!;
  assert.equal(button.textContent, "Not enough USDC. Switch account");
  assert.deepEqual([button.getAttribute("aria-haspopup"), button.getAttribute("aria-expanded")], ["dialog", "false"]);
  await act(async () => button.click());
  assert.equal(button.getAttribute("aria-expanded"), "true");
  assert.match(dom.document.querySelector('[role="dialog"]')!.textContent!, /Switch to savings\.sui\?/);
  assert.equal(switchAccount.mock.callCount(), 0, "opening the switch changes no wallet");
});

test("a resumed inline ticket retains its edited amount across wallet loading without replaying the draft", async t => {
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const render = (open: boolean, owner = "pilot") => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign={owner}>
      <CoinSheet first={{ kind: "trade", key: "usdc", out: "sui" }} session={1} inline open={open} holdingsOwner={owner}
        walletDraft={{ address: "0x1", amount: "12" }}
        wallet={open ? { status: "ready", address: "0x1", fee: "sponsored", coins: FIXTURE_COINS } : { status: "loading" }}
        trading={{ signedIn: true, walletAddress: open ? "0x1" : null, onSignIn: () => undefined, listCoins: async () => [],
          requestQuote: async () => ({ status: "error" }), trade: async () => ({ status: "pending", digest: null }) }}
        onClose={() => undefined} onCopy={() => undefined} onRetry={() => undefined} onWithdraw={async () => false} />
    </SocialViewerProvider>,
  )));
  const input = () => container.querySelector<HTMLInputElement>("[data-coin-focus]")!;
  await render(true);
  const ticket = input();
  assert.equal(ticket.value, "12");
  await act(async () => { setInputValue(ticket, "25"); ticket.dispatchEvent(testEvent("input")); });
  await render(false);
  await render(true);
  assert.ok(input() === ticket, "the same form retains its pending lock");
  assert.equal(input().value, "25");
  await render(true, "second");
  assert.equal(input().value, "", "a different owner cannot consume the old handoff");
  await render(true);
  assert.equal(input().value, "", "a consumed draft cannot replay on switching back");
});

type SentSwap = Readonly<{ button: HTMLButtonElement; container: HTMLElement; client: ReturnType<typeof createTestQueryClient>; trades: () => number; input: () => HTMLInputElement; emptied: () => boolean; settle: (end: "confirmed" | "failed") => void }>;

/** A docked form after one swap: filled (`sent: null`), or sent that long ago with no answer yet. */
async function sentSwap({ sent }: Readonly<{ sent: number | null }>, then: (swap: SentSwap) => Promise<void>): Promise<void> {
  const inCoin = FIXTURE_COINS[1]!;
  const outCoin = FIXTURE_COINS[0]!;
  const walletAddress = normalizeSuiAddress("0x5e11");
  const digest = "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA";
  const quote = fixtureQuote({ in_coin: inCoin.coinType, out_coin: outCoin.coinType, side: "sell", amount_in: "100000000000" }, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let trades = 0;
  let emptied = false;
  let now: "pending" | "confirmed" | "failed" = "pending";
  let here = true;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => Response.json({ address: walletAddress, coin_type: new URL(String(input), "https://blast.test").searchParams.get("balance_coin"), atoms: "900000000000", as_of_ms: Date.now() });
  const dock = { applied: { current: null }, restore: () => undefined };
  try {
    await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="me" getAccessToken={async () => "fixture"}><SwapForm active persistent dock={dock}
      inCoin={inCoin} outCoin={outCoin} field={typedAmount("100")}
      onField={next => { emptied = next.typed === ""; }} detail={false} onDetail={() => undefined}
      onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
      trading={{ signedIn: true, walletAddress, onSignIn: () => undefined, listCoins: async () => [], requestQuote: async () => ({ status: "ok", body: quote, httpStatus: 200 }),
        look: (place) => lookForOpenTrades(place, async () => now, () => here, () => {}),
        trade: async () => {
          trades += 1;
          if (sent === null || trades > 1) return { status: "traded" };
          keepOpenTrade({ coin: inCoin.coinType, address: walletAddress }, { digest, side: "sell", sponsored: true, tapped: true }, Date.now() - sent);
          leaveOpenTrade(digest);
          return { status: "pending", digest };
        } }}
    /></SocialViewerProvider>)));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)); });
    const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
    await pressTrade(button, client);
    await then({ button, container, client, trades: () => trades, input: () => container.querySelector<HTMLInputElement>("input")!, emptied: () => emptied, settle: (end) => { now = end; } });
  } finally {
    here = false;
    globalThis.fetch = originalFetch;
    await act(async () => root.unmount());
    dropOpenTrade({ coin: inCoin.coinType, address: walletAddress }, digest);
    client.clear();
    container.remove();
  }
}

test("a filled swap says so, and a press on it sends nothing", async () => {
  await sentSwap({ sent: null }, async ({ button, trades, input }) => {
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.equal(button.textContent, "Successful");
    await act(async () => button.click());
    assert.equal(input().disabled, true);
    assert.equal(trades(), 1);
  });
});

for (const end of ["confirmed", "failed"] as const) test(`a swap still on its way keeps its amount and holds its button until Sui says how it ended (${end})`, async () => {
  await sentSwap({ sent: 5_000 }, async ({ button, trades, input, emptied, settle }) => {
    assert.equal(emptied(), false);
    assert.equal(isOff(button), true);
    assert.equal(button.textContent, checkingLast("swap"));
    assert.equal(input().disabled, true);
    await act(async () => button.click());
    assert.equal(trades(), 1);
    settle(end);
    await act(async () => { await waitFor(() => !isOff(button), "the button is free again", 6_000); });
    assert.equal(input().disabled, false);
    assert.equal(emptied(), true, "the next swap starts from an empty form");
    assert.doesNotMatch(button.textContent!, /twice/);
    assert.equal(trades(), 1, "the wait ends without a trade");
  });
});

test("a swap nobody can say the end of may still go through: the next one goes out on a second press only", async () => {
  await sentSwap({ sent: 40_000 }, async ({ button, trades, container, client }) => {
    await act(async () => { await waitFor(() => !isOff(button), "the form does not wait for ever", 6_000); });
    assert.ok(container.textContent!.includes(lastMayLand("swap")));
    await act(async () => button.click());
    assert.equal(trades(), 1, "the first press only asks");
    assert.match(button.textContent!, /You may swap twice\. Confirm swap/);
    await pressTrade(button, client);
    assert.equal(trades(), 2);
  });
});


test("a remounted form with a retained quote cache requires a new answer on return before enabling trade", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_791_000_000_000 });
  const client = createTestQueryClient({ queries: { gcTime: 300_000 } });
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  let root = createRoot(container);
  const inCoin = FIXTURE_COINS[0]!;
  const outCoin = FIXTURE_COINS[2]!;
  let reads = 0;
  let holdAnswer = false;
  let answer: (() => void) | null = null;
  function Screen({ active }: Readonly<{ active: boolean }>) {
    const [field, setField] = useState(() => typedAmount("100"));
    return <SwapForm active={active} inCoin={inCoin} outCoin={outCoin} field={field} onField={setField}
      detail={false} onDetail={() => {}} onFlip={() => {}} onPick={() => {}} hidden={false} walletFee="sponsored"
      trading={{ signedIn: true, onSignIn() {}, listCoins: async () => [],
        requestQuote: async request => {
          reads += 1;
          const quote = fixtureQuote(request, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
          if (holdAnswer) await new Promise<void>(resolve => { answer = resolve; });
          return { status: "ok", body: quote, httpStatus: 200 };
        },
        trade: async () => { throw new Error("this test must never execute a trade"); },
      }} />;
  }
  const flush = async () => {
    for (let i = 0; i < 6; i += 1) await act(async () => {
      t.mock.timers.tick(1);
      await new Promise<void>(resolve => setImmediate(resolve));
    });
  };
  const render = async (active: boolean) => {
    await act(async () => root.render(withQueryClient(client,
      <SocialViewerProvider signedIn callsign="pilot"><Screen active={active} /></SocialViewerProvider>)));
    await flush();
  };
  const debounce = async () => {
    await act(async () => t.mock.timers.tick(300));
    await flush();
  };
  const submit = () => container.querySelector<HTMLButtonElement>("[data-trade]")!;
  try {
    await render(true);
    await debounce();
    assert.equal(reads, 1);
    assert.equal(isOff(submit()), false);
    await render(false);
    await render(true);
    await debounce();
    assert.equal(reads, 2, "the first return gets a new dry run");
    assert.equal(isOff(submit()), false);

    await act(async () => root.unmount());
    root = createRoot(container);
    await render(true);
    await debounce();
    assert.equal(reads, 2, "an ordinary same-request remount can reuse its fresh quote");
    assert.equal(isOff(submit()), false);
    await render(false);
    holdAnswer = true;
    await render(true);
    assert.equal(isOff(submit()), true, "return cannot submit the previous mount's quote during debounce");
    await debounce();
    assert.equal(reads, 3, "return starts a distinct quote read despite the retained five-minute cache");
    assert.equal(isOff(submit()), true, "fresh wallet facts cannot enable trade while its new quote is withheld");
    assert.equal(container.querySelector<HTMLInputElement>("input")!.value, "100", "return retains the user's amount");
    assert.ok(answer, "a new quote answer is pending");
    await act(async () => answer!());
    await flush();
    assert.equal(isOff(submit()), false, "eligibility returns only after the new dry run settles");
  } finally {
    const readsBeforeUnmount = reads;
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    await act(async () => t.mock.timers.tick(30_000));
    await flush();
    assert.equal(reads, readsBeforeUnmount, "unmount cannot start another quote read");
  }
});

for (const side of ["buy", "sell"] as const) {
  test(`inline ${side} keeps the action and cost rows mounted while refreshing a quote`, async (t) => {
    // A short window: the pinned action covers the line above it.
    const elements = dom.window.HTMLElement.prototype;
    let formTop = 0;
    t.mock.method(elements, "getBoundingClientRect", function (this: HTMLElement) {
      return new dom.window.DOMRect(0, formTop + (this.matches("dd[data-tone]") ? 420 : 400), 300, 40);
    });
    const cleared: (string | null)[] = [];
    t.mock.method(elements, "scrollIntoView", function (this: HTMLElement) { cleared.push(this.textContent); });
    const coin = FIXTURE_COINS[2]!;
    const usd = FIXTURE_COINS[0]!;
    const inCoin = side === "buy" ? usd : coin;
    const outCoin = side === "buy" ? coin : usd;
    const container = dom.document.createElement("div");
    dom.document.body.appendChild(container);
    const root = createRoot(container);
    const client = createTestQueryClient();
    function Ticket({ amount }: Readonly<{ amount: string }>) {
      const [open, setOpen] = useState(false);
      return <SwapForm active persistent focus={coin.key} inCoin={inCoin} outCoin={outCoin}
        field={typedAmount(amount)} onField={() => undefined} detail={open} onDetail={setOpen}
        onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
        trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [],
          requestQuote: async body => {
            const quote = fixtureQuote(body, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
            return { status: "ok", body: amount === "12" ? { ...quote, price_impact_bps: 1250 } : quote, httpStatus: 200 };
          },
          trade: async () => assert.fail("typing must never place a trade"),
        }} />;
    }
    const render = (amount: string) => act(async () => root.render(withQueryClient(client, <Ticket amount={amount} />)));
    try {
      await render("");
      const action = container.querySelector<HTMLButtonElement>("[data-trade]")!;
      const rows = container.querySelector('[aria-label="Costs and terms"]')!;
      const minimum = rows.querySelector("dd")!;
      const details = container.querySelector<HTMLButtonElement>("button[aria-expanded][aria-controls]")!;
      await act(async () => details.click());
      for (const amount of ["1", "12"]) {
        await render(amount);
        assert.equal(action.getAttribute("aria-busy"), "true");
        assert.equal(isOff(action), true);
        assert.ok(minimum.querySelector("[aria-hidden]"), "a placeholder, never the last number");
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
        assert.equal(container.querySelector("[data-trade]"), action);
        assert.equal(action.hasAttribute("aria-busy"), false);
        assert.ok(minimum.textContent?.includes(outCoin.symbol));
        assert.equal(rows.querySelectorAll("dt").length, amount === "12" ? 4 : 3, "an impact that costs the trader is read before the press");
        if (amount === "1") assert.deepEqual(cleared, [], "nothing to read, so the page stays put");
        if (amount === "12") {
          assert.equal(cleared.length, 1, "the warning scrolls clear of the pinned action once");
          assert.equal(cleared[0], "12.5%");
          assert.match(rows.textContent!, /Price impact12\.5%/);
          assert.equal(details.getAttribute("aria-expanded"), "true");
        }
        assert.match(rows.textContent!, /Blast fee0.5%Network feePaid by Blast/);
        assert.doesNotMatch(container.textContent!, /for at least/);
        assert.match(container.textContent!, amount === "12" ? /Price impact.*Exchange rate.*Max slippage.*Route/ : /Exchange rate.*Price impact.*Max slippage.*Route/);
      }
      formTop = dom.window.innerHeight;
      for (const amount of ["1", "12"]) {
        await render(amount);
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
      }
      assert.match(container.textContent!, /Price impact12\.5%/);
      assert.equal(cleared.length, 1, "a warning never pulls back a trader who scrolled away");
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
    }
  });
}

// Astra, 2026-12-31: the field's text and the amount that was paid were kept apart, and could differ.
for (const seed of [11, 12, 13]) test(`a trade pays what its field shows, through any edits, shares and new balances: seed ${seed}`, async t => {
  const { container, root, client } = keyboardPage(t);
  const roll = dice(seed);
  const [pays, gets] = [{ ...FIXTURE_COINS[1]!, atoms: 412_380_000_000n }, FIXTURE_COINS[0]!];
  const paid: string[] = [];
  function Screen({ atoms }: Readonly<{ atoms: bigint }>) {
    const [field, setField] = useState<TradeAmount>(() => typedAmount("1"));
    return <SwapForm active inCoin={{ ...pays, atoms }} outCoin={gets} field={field} onField={setField} detail={false} onDetail={() => {}}
      onFlip={() => {}} onPick={() => {}} walletFee="sponsored" hidden={false}
      trading={{ signedIn: true, onSignIn() {}, listCoins: async () => [],
        requestQuote: async (ask) => ({ status: "ok", body: fixtureQuote(ask, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now()), httpStatus: 200 }),
        trade: async ({ quote }) => { paid.push(quote.amount_in!); return { status: "failed", code: "rejected", message: "No" }; } }} />;
  }
  let atoms = pays.atoms;
  const draw = () => act(async () => root.render(withQueryClient(client, <Screen atoms={atoms} />)));
  await draw();
  const input = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
  let sent = 0;
  for (let round = 0; round < 40 || sent < 5; round += 1) {
    assert.ok(round < 200, `only ${sent} trades`);
    if (roll(3) === 0) {
      const shares = [...container.querySelectorAll<HTMLButtonElement>("button")].filter((one) => /^(?:\d+%|Max)$/.test(one.textContent!) && !one.disabled);
      await act(async () => shares[roll(shares.length)]!.click());
    } else {
      input.focus();
      for (let edits = roll(4); edits >= 0; edits -= 1) await act(async () => { randomEdit(input, roll); });
    }
    if (roll(3) === 0) { atoms = 1n + BigInt(roll(2 ** 31)) * BigInt(1 + roll(400)); await draw(); }
    const shown = input.value;
    const reads = shownAtoms(shown, pays.decimals);
    if (reads === null || reads === 0n || reads > atoms) {
      assert.ok(isOff(button), `"${shown}" of ${atoms} is no trade: ${button.textContent}`);
      await act(async () => button.click());
      assert.equal(paid.length, sent, `"${shown}" was sent`);
      continue;
    }
    if (sent >= 5) continue;
    await waitFor(() => !isOff(button) || /Try another|least|Not enough/.test(button.textContent!), `a price for "${shown}"`, 5_000);
    if (isOff(button)) continue;
    await pressTrade(button, client);
    await waitFor(() => paid.length > sent, `the trade of "${shown}"`, 5_000);
    sent += 1;
    assert.equal(paid.at(-1), String(reads), `"${shown}" was on screen`);
    assert.equal(input.value, shown);
  }
});
