import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { beforeEach, type TestContext } from "node:test";

import { addresses, type Quote } from "@mayanfinance/swap-sdk";

import { countdowns } from "../../../../test/fixtures/social/escape-key.ts";
import { installTestDom, pressDuring, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

import { CHAINS } from "./bridge-model.ts";
import type { PressSignal } from "../sponsored-transaction.ts";
import type { BridgeRow, BridgeSdk, EvmWallet, QuoteInput, SourceWallet } from "./bridge-sdk.ts";
import type { BridgeWallets } from "./BridgeForm.tsx";
import { recordingProvider } from "./evm-submission.ts";
import { rememberSolanaSubmission, settleSolanaSubmission, withSolanaSubmissionLock } from "./solana-submission.ts";

const dom = installTestDom();
// jsdom has no Web Locks, and every send takes one. This browser has no other tab holding it.
Object.defineProperty(navigator, "locks", { configurable: true, value: {
  request: async (_name: string, _options: LockOptions, work: (lock: object | null) => unknown) => work({}),
} });
const { act } = await import("react");
const { focusManager } = await import("@tanstack/react-query");
const { createRoot } = await import("react-dom/client");
const { GC_MS } = await import("#web/lib/query/client.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { BridgeSubmissions } = await import("./RecentBridges.tsx");
const { BridgeForm } = await import("./BridgeForm.tsx");
const { Sheet } = await import("#web/components/blast-ui/Sheet.tsx");
const { mayanSdk } = await import("./mayan-sdk.ts");

// Live Mayan quotes captured 2026-11-26 with placeholder addresses (the guard tests use the same file).
const QUOTES = JSON.parse(readFileSync(new URL("../../../../test/fixtures/social/bridge/blink-quotes.json", import.meta.url), "utf8")) as Record<"baseUsdcToSui" | "solToSuiUsdc", Quote>;
const QUOTE = QUOTES.baseUsdcToSui;
// Live Mayan answers captured 2026-11-28 with the same placeholders: the Fast MCTP quote comes first.
const live = (pair: string) => (JSON.parse(readFileSync(new URL(`../../../../test/fixtures/social/bridge/all-routes-${pair}.json`, import.meta.url), "utf8")) as Quote[])[0]!;
const USDC_TO_USDC = live("base-usdc-usdc");
const ETH_TO_SUI = live("base-eth-sui");
const LIVE_NOW = Date.parse("2026-11-28T11:10:00Z");
const BLAST = `0x${"ab".repeat(32)}`;
const SOURCE = `0x${"11".repeat(20)}`;
const BEFORE_EXPIRY = Date.parse("2026-11-26T08:40:00Z");
const EVM_RECORD = `blast:evm-bridge-submission:${SOURCE}`;

type Calls = { quotes: Array<string | undefined>; sends: number; approves: number; arrived: number };

/** The fake Mayan: each quote call takes the next answer (the last one repeats). */
function fakeSdk(calls: Calls, answers: ReadonlyArray<Quote | Error>, overrides: Partial<BridgeSdk> = {}): BridgeSdk {
  const fake: BridgeSdk = {
    tokens: async (chain) => [...CHAINS[chain].tokens],
    async quote(input) {
      calls.quotes.push(input.swapper);
      const answer = answers[Math.min(calls.quotes.length - 1, answers.length - 1)]!;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    balance: async () => 1_000_000_000n,
    allowanceEnough: async () => true,
    approve: async () => { calls.approves += 1; },
    async send(_quote, _request, _wallet, onSigned) {
      calls.sends += 1;
      onSigned("0xhash");
      return "0xhash";
    },
    checkSolanaSubmission: async () => null,
    history: async () => [],
    status: async () => ({ state: "done", toAmount: "29.81" }),
    ...overrides,
  };
  return {
    ...fake,
    approve: (quote, request, wallet, signal, step) => step!(() => fake.approve(quote, request, wallet, signal)),
    send: (quote, request, wallet, onSigned, signal, step) => step!(() => fake.send(quote, request, wallet, onSigned, signal)),
  };
}

function evm(address = SOURCE): EvmWallet {
  return { kind: "evm", address, chainId: 8453, switchChain: async () => undefined, provider: async () => ({ request: async () => null }) };
}

function solana(address = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"): SourceWallet {
  return { kind: "solana", address, signTransaction: async (bytes) => bytes };
}

const coded = (code: unknown) => Object.assign(new Error("refused"), { code });

/** The card's wallets as `BridgeCard` hands them over: `wallet`, held by `app`, is the one that pays for its kind. */
function walletsFor(wallet: SourceWallet | null, app: string): BridgeWallets {
  const source = (kind: SourceWallet["kind"]) => {
    const current = wallet?.kind === kind ? { id: `${app}:${wallet.address}`, address: wallet.address, name: app, icon: null } : null;
    return { current, options: current ? [current] : [] };
  };
  return {
    evm: wallet?.kind === "evm" ? wallet : null,
    solana: wallet?.kind === "solana" ? wallet : null,
    sources: { evm: source("evm"), solana: source("solana") },
    connect: () => undefined,
    choose: () => undefined,
    disconnect: () => undefined,
  };
}

type MountOptions = Readonly<{ signedIn?: boolean; at?: number; clock?: () => number; inSheet?: boolean; shareSends?: boolean }>;

async function mount(sdk: BridgeSdk, calls: Calls, wallet: SourceWallet | null = evm(), queries: Record<string, unknown> = {}, { signedIn = true, at = BEFORE_EXPIRY, clock = () => at, inSheet = false, shareSends = false }: MountOptions = {}) {
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient({ queries });
  // Arrival deduplication is shared across the status read and view for the app's cache lifetime.
  client.setQueryDefaults(["bridge", "arrival"], { gcTime: GC_MS });
  const render = (next: SourceWallet | null, key = "first", sheetOpen = true, app = "Test wallet", to = BLAST) => {
    const form = (
      <BridgeForm
        key={key}
        blastAddress={signedIn ? to : null}
        now={clock}
        onArrived={() => { calls.arrived += 1; }}
        onSignIn={() => undefined}
        sdk={sdk}
        signedIn={signedIn}
        wallets={walletsFor(next, app)}
      />
    );
    return act(async () => root.render(withQueryClient(client, inSheet
      ? <Sheet labelledBy="bridge-title" onRequestClose={() => undefined} open={sheetOpen}>{form}</Sheet>
      : shareSends ? <BridgeSubmissions>{form}</BridgeSubmissions> : form)));
  };
  await render(wallet);
  const button = () => container.querySelector<HTMLButtonElement>('button[id$="-go"]')!;
  const text = () => container.textContent ?? "";
  const summary = () => container.querySelector<HTMLElement>("[aria-label='Quote terms']") ?? undefined;
  /** Muted diagnostics rendered beside the public error messages. */
  const codes = () => [...container.querySelectorAll(".err-code")].map((line) => line.textContent?.trim()).join(" ");
  return {
    container,
    client,
    button,
    text,
    summary,
    quoteText: () => summary()?.textContent?.replaceAll("\u00a0", " ") ?? "",
    codes,
    /** The button waits or says a reason, so a press takes no step. Only a step is pink. */
    blocked: () => button().getAttribute("aria-disabled") === "true" || !button().classList.contains("pri"),
    rerender: render,
    /** The sheet around the card opens or starts closing. It keeps drawing the card until its closing motion ends. */
    sheet: (open: boolean) => render(wallet, "first", open),
    /** A fresh form on the same query cache, like closing and reopening Bridge. */
    remount: () => render(wallet, "again"),
    hide: () => act(async () => root.render(null)),
    /** USDC to send, then SUI to receive: USDC defaults the receiving coin to USDC. */
    async pickUsdc(receive: "SUI" | "USDC" = "SUI") {
      const option = (group: string, symbol: string) => [...container.querySelectorAll<HTMLButtonElement>(`[aria-label='${group}'] button`)].find((button) => button.textContent === symbol)!;
      await act(async () => container.querySelector<HTMLButtonElement>("[aria-label^='Coin to send:']")!.click());
      const source = await waitFor(() => [...dom.document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button.k-btn")].find((button) => button.textContent?.startsWith("USDC")), "the source token options");
      await act(async () => source.click());
      assert.equal(option("Coin to receive", "USDC").getAttribute("aria-checked"), "true", "USDC sends to USDC by default");
      if (receive === "SUI") await act(async () => option("Coin to receive", "SUI").click());
    },
    /** SOL to send, USDC to receive: the pair of the captured Solana quote. */
    async pickSol() {
      await act(async () => container.querySelector<HTMLButtonElement>("[aria-label='From Base. Change chain']")!.click());
      const chain = await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("[role='menuitemradio']")].find((option) => option.textContent === "Solana"), "Solana in the source chain menu");
      await act(async () => chain.click());
      await act(async () => [...container.querySelectorAll<HTMLButtonElement>("[aria-label='Coin to receive'] button")].find((option) => option.textContent === "USDC")!.click());
    },
    async type(amount: string) {
      const input = container.querySelector<HTMLInputElement>("input")!;
      await act(async () => { setInputValue(input, amount); input.dispatchEvent(testEvent("input")); });
      await waitFor(() => calls.quotes.length > 0 && (summary() || /ArrivesAbout /.test(text()) || /Code:/.test(codes())), "the quote settles");
    },
    /** Each press asks Mayan for a fresh quote first; wait until that run is over. */
    async press() {
      const asked = calls.quotes.length;
      await act(async () => button().click());
      await waitFor(() => calls.quotes.length > asked && !button().hasAttribute("aria-busy"), "the press settles");
    },
    async unmount() {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
    },
  };
}

const newCalls = (): Calls => ({ quotes: [], sends: 0, approves: 0, arrived: 0 });

beforeEach(() => {
  dom.window.localStorage.clear();
});

test("switching the source network keeps the one button, and keyboard focus on it", async () => {
  const calls = newCalls();
  const switched = Promise.withResolvers<void>();
  const wrongNetwork = { ...evm(), chainId: 1, switchChain: () => switched.promise };
  const form = await mount(fakeSdk(calls, [QUOTE]), calls, wrongNetwork);
  try {
    const button = form.button();
    assert.equal(button.textContent, "Switch to Base");
    button.focus();
    await act(async () => button.click());
    await waitFor(() => button.getAttribute("aria-busy") === "true", "the switch is pending");
    assert.equal(button.disabled, false, "the busy action remains focusable");
    await form.rerender(evm());
    assert.equal(form.button(), button, "a wallet event may arrive before the switch returns");
    await act(async () => switched.resolve());
    await waitFor(() => button.textContent === "Enter an amount" && !button.hasAttribute("aria-busy"), "the switch has finished");
    assert.equal(form.button(), button, "the next step is the same button");
    assert.equal(dom.document.activeElement, button);
  } finally {
    switched.resolve();
    await form.unmount();
  }
});

test("a wallet that reports another chain mid-send keeps the button on the send", async () => {
  const calls = newCalls();
  const signed = Promise.withResolvers<string>();
  const form = await mount(fakeSdk(calls, [QUOTE], { send: () => { calls.sends += 1; return signed.promise; } }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await act(async () => form.button().click());
    await waitFor(() => calls.sends === 1, "the wallet is asked");
    await form.rerender({ ...evm(), chainId: 1 });
    assert.match(form.button().textContent!, /^Confirm in .+…$/);
    assert.equal(form.button().getAttribute("aria-busy"), "true");
    await act(async () => signed.resolve("0xhash"));
    await waitFor(() => form.button().textContent === "Switch to Base", "the switch is offered once the send ends");
  } finally {
    signed.resolve("0xhash");
    await form.unmount();
  }
});

test("a lost Solana send response stays blocked after reopening until expiry is verified", () => lostSolanaSend(false));
test("returning from outbound keeps the Solana send only until a failed status is verified", () => lostSolanaSend(true));

test("a Solana send that confirms on a check still links its transaction", async () => {
  const calls = newCalls();
  const address = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
  rememberSolanaSubmission(address, "sol-done", { slot: 200, blockhash: "blockhash", lastValidBlockHeight: 340 });
  const sdk = fakeSdk(calls, [QUOTES.solToSuiUsdc], {
    checkSolanaSubmission: (source) => withSolanaSubmissionLock(source, () => settleSolanaSubmission({
      async getSignatureStatuses() {
        return { context: { slot: 360 }, value: [{ slot: 300, confirmations: null, err: null, confirmationStatus: "finalized" }] };
      },
    } as never, source, async () => assert.fail("a confirmed send needs no expiry check"))),
  });
  const form = await mount(sdk, calls, { kind: "solana", address, signTransaction: async (bytes) => bytes });
  try {
    await act(async () => form.container.querySelector<HTMLButtonElement>("[aria-label='From Base. Change chain']")!.click());
    const item = await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("[role='menuitemradio']")].find((option) => option.textContent === "Solana"), "Solana in the source chain menu");
    await act(async () => item.click());
    assert.equal(form.button().textContent, "Check Solana transfer");
    await act(async () => form.button().click());
    await waitFor(() => /Confirmed on Solana/.test(form.text()), "the confirmed status");
    assert.ok(form.container.querySelector("a[href='https://explorer.solana.com/tx/sol-done']"));
    await act(async () => rememberSolanaSubmission(address, "sol-newer", { slot: 400, blockhash: "blockhash", lastValidBlockHeight: 540 }));
    assert.match(form.text(), /Last Solana send is pending/, "a send from another tab takes the line");
    assert.ok(form.container.querySelector("a[href='https://explorer.solana.com/tx/sol-newer']"));
    assert.equal(form.container.querySelector("a[href='https://explorer.solana.com/tx/sol-done']"), null);
    await act(async () => sdk.checkSolanaSubmission(address, new AbortController().signal));
    assert.doesNotMatch(form.text(), /Solana send|Confirmed on Solana/, "and the older confirmation does not come back");
  } finally {
    await form.unmount();
  }
});

async function lostSolanaSend(shareSends: boolean) {
  const calls = newCalls();
  const address = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
  let expiryProven = false;
  let rpcFails = true;
  const sdk = fakeSdk(calls, [QUOTES.solToSuiUsdc], {
    async send(_quote, _request, _wallet, onSigned) {
      calls.sends += 1;
      rememberSolanaSubmission(address, "sol-hash", { slot: 200, blockhash: "blockhash", lastValidBlockHeight: 340 });
      onSigned("sol-hash");
      throw new Error("RPC disconnected after broadcasting");
    },
    checkSolanaSubmission: (source) => withSolanaSubmissionLock(source, () => settleSolanaSubmission({
      async getSignatureStatuses() {
        if (rpcFails) throw new Error("Access denied");
        return { context: { slot: 360 }, value: [null] };
      },
    }, source, async (expiry, signature) => {
      assert.deepEqual(expiry, { slot: 200, blockhash: "blockhash", lastValidBlockHeight: 340 });
      assert.equal(signature, "sol-hash");
      return expiryProven ? "failed" : "pending";
    })),
    status: async () => ({ state: "pending", toAmount: null }),
  });
  const form = await mount(sdk, calls, { kind: "solana", address, signTransaction: async (bytes) => bytes }, {}, { shareSends });
  const pickSolana = async () => {
    await act(async () => form.container.querySelector<HTMLButtonElement>("[aria-label='From Base. Change chain']")!.click());
    const item = await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("[role='menuitemradio']")].find((option) => option.textContent === "Solana"), "Solana in the source chain menu");
    await act(async () => item.click());
  };
  const receiveUsdc = () => act(async () => [...form.container.querySelectorAll<HTMLButtonElement>("[aria-label='Coin to receive'] button")].find((option) => option.textContent === "USDC")!.click());
  const check = async (copy: RegExp) => {
    assert.equal(form.button().textContent, "Check Solana transfer");
    await act(async () => form.button().click());
    await waitFor(() => copy.test(form.text()), "the source status result");
    assert.equal(calls.sends, 1, "a check never signs or sends again");
  };

  try {
    await pickSolana();
    await receiveUsdc();
    await form.type("0.1");
    await form.press();
    assert.equal(calls.sends, 1);
    assert.doesNotMatch(form.text(), /Didn’t start/);
    await form.remount();
    await pickSolana();
    const locks = Object.getOwnPropertyDescriptor(navigator, "locks")!;
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    try {
      await check(/Check pending sends, then use another browser/);
    } finally {
      Object.defineProperty(navigator, "locks", locks);
    }
    await check(/Couldn’t check Solana/);
    rpcFails = false;
    await check(/hasn’t confirmed/);
    const recent = () => form.container.querySelector('[aria-label="Recent bridges"]');
    assert.equal(Boolean(recent()), shareSends, "only direction changes keep local sends in this panel");
    assert.ok(form.container.querySelector("a[href='https://explorer.solana.com/tx/sol-hash']"), "the saved signature remains available after reopening");
    expiryProven = true;
    await check(/Solana send failed/);
    assert.equal(recent(), null, "failed Solana sends disappear from Recent");
    assert.equal(form.button().textContent, "Enter an amount", "a new send requires re-entering the amount");
    await receiveUsdc();
    await form.type("0.1");
    await waitFor(() => !form.blocked(), "the new transfer can be sent");
    await form.press();
    assert.equal(calls.sends, 2, "a deliberate new send is allowed after verified expiry");
  } finally {
    await form.unmount();
    dom.window.localStorage.removeItem(`blast:solana-bridge-submission:${address}`);
    dom.window.sessionStorage.removeItem(`blast:bridge-submissions:${BLAST}`);
  }
}

test("a search picks a catalog token by its contract and quotes its own decimals", async () => {
  const motion = recordAnimations();
  const calls = newCalls();
  const token = { symbol: "CBBTC", name: "Coinbase Wrapped BTC", decimals: 8, mayan: "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf", native: false, reserve: 0n, logo: null };
  const requests: QuoteInput[] = [];
  const form = await mount(fakeSdk(calls, [QUOTE], {
    tokens: async (chain) => {
      assert.equal(chain, "base");
      const [native, stable] = CHAINS[chain].tokens;
      return [native, { ...stable, variant: "native" }, token];
    },
    quote: async (input) => {
      requests.push(input);
      calls.quotes.push(input.swapper);
      throw coded("ROUTE_NOT_FOUND");
    },
  }), calls);
  try {
    const trigger = form.container.querySelector<HTMLButtonElement>("[aria-label^='Coin to send:']")!;
    await act(async () => trigger.click());
    const stable = await waitFor(() => [...dom.document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((button) => button.textContent?.includes("USDCNative on Base")), "the USDC catalog entry");
    await act(async () => stable.click());
    await act(async () => motion.finishAll());
    assert.equal(form.container.querySelector("[aria-label='Coin to receive'] [aria-checked='true']")?.textContent, "USDC");
    await act(async () => trigger.click());
    const search = await waitFor(() => dom.document.querySelector<HTMLInputElement>("[aria-label='Search tokens']"), "the token search");
    assert.equal(search.closest("[role=dialog]")?.getAttribute("aria-modal"), "true");
    await waitFor(() => dom.document.activeElement === search, "the token search takes focus");
    const dialog = search.closest("[role=dialog]")!;
    const native = () => [...dialog.querySelectorAll("button")].some((button) => button.textContent?.includes("ETHNative on Base"));
    assert.ok(native());
    await act(async () => {
      setInputValue(search, token.mayan);
      search.dispatchEvent(testEvent("input"));
    });
    const match = () => [...dom.document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].find((button) => button.textContent?.includes("Coinbase Wrapped BTC"));
    await waitFor(() => !!match(), "the matching catalog token");
    assert.ok(!native());
    await act(async () => match()!.click());
    await act(async () => motion.finishAll());
    assert.equal(trigger.getAttribute("aria-label"), "Coin to send: CBBTC");
    assert.equal(dom.document.activeElement, trigger);
    const amount = form.container.querySelector<HTMLInputElement>("[inputmode='decimal']")!;
    await act(async () => {
      setInputValue(amount, "0.0002");
      amount.dispatchEvent(testEvent("input"));
    });
    await waitFor(() => requests.length > 0, "the catalog token is quoted");
    assert.equal(requests[0]!.token.mayan, token.mayan);
    assert.equal(requests[0]!.amountIn64, "20000");
    await waitFor(() => /Code: bridge_no_route\./.test(form.codes()), "the no-route message");
    assert.match(form.text(), /Choose USDC as the coin to send/);
    assert.equal(form.blocked(), true);
    assert.equal(form.button().hasAttribute("aria-busy"), false, "a refused price is not still on its way");
    assert.equal(calls.sends, 0);
    assert.equal(calls.approves, 0);
  } finally {
    await form.unmount();
  }
});


test("invalid source amounts stay in the input and cannot reuse a usable quote", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    const amount = form.container.querySelector<HTMLInputElement>("input[inputmode=decimal]")!;
    const quotes = calls.quotes.length;
    for (const value of ["1e-3", "-0.01"]) {
      await act(async () => {
        setInputValue(amount, value);
        amount.dispatchEvent(testEvent("input"));
      });
      assert.equal(amount.value, value);
      assert.equal(amount.getAttribute("aria-invalid"), "true");
      assert.match(form.text(), /Enter a positive number/);
      assert.equal(form.summary(), undefined);
      assert.equal(form.blocked(), true);
      await act(async () => form.button().click());
    }
    assert.equal(calls.quotes.length, quotes);
    assert.equal(calls.sends, 0);
  } finally {
    await form.unmount();
  }
});

test("a checked quote bridges on one press, lists the row and reports the arrival once", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    await form.pickUsdc();
    const half = await waitFor(() => [...form.container.querySelectorAll<HTMLButtonElement>("[aria-label='Amount presets'] button")].find((button) => button.textContent === "50%"), "amount presets after the source balance loads");
    await act(async () => half.click());
    assert.equal(form.container.querySelector<HTMLInputElement>("[inputmode=decimal]")?.value, "500");
    await form.type("20");
    await waitFor(() => form.summary(), "the quote summary");
    assert.equal(form.quoteText(), "Minimum received29.396894949 SUIRefund if transfer failsBase wallet");
    assert.match(form.text(), /Estimated on Sui.*29\.8142/);
    const details = form.container.querySelector<HTMLDetailsElement>("details:has(summary)")!;
    assert.ok(details);
    assert.equal(details.open, false);
    await act(async () => details.querySelector("summary")?.click());
    assert.equal(details.open, true);
    assert.match(details.textContent ?? "", /Mayan slippage1\.41%/);
    assert.deepEqual([...form.summary()!.querySelectorAll("img")].map((img) => img.getAttribute("src")), [
      "/blast-ui/coins/sui.svg", "/blast-ui/chains/base.svg",
    ]);
    assert.equal(form.button().textContent, "Bridge");
    assert.equal(calls.quotes.at(-1), SOURCE, "the shown quote is bound to the source wallet");
    await form.press();
    await waitFor(() => calls.arrived === 1, "the arrival");
    assert.equal(calls.sends, 1);
    await waitFor(() => /Received on Sui29\.81\u00a0SUI/.test(form.text()), "the received amount in the completed transfer");
    await form.rerender(evm());
    assert.equal(calls.arrived, 1, "an arrival is told once, even when the rows render again");
  } finally {
    await form.unmount();
  }
});

test("a finished transfer with no received amount drops the pending estimate", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE], { status: async () => ({ state: "done", toAmount: null }) }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    const row = await waitFor(() => form.container.querySelector("[data-state=done] [aria-label='Transfer steps']"), "the completed transfer");
    assert.match(row.textContent ?? "", /Received on Sui/);
    const progress = row.closest("[aria-label='Bridge progress']");
    assert.doesNotMatch(progress?.textContent ?? "", /29\.8142/);
  } finally {
    await form.unmount();
  }
});

test("an old outbound transfer settles when opened without celebrating an earlier arrival", async () => {
  const calls = newCalls();
  const listed: BridgeRow = {
    hash: "outbound-past", chain: "ethereum", fromAmount: "20", fromSymbol: "USDC",
    toAmount: null, toSymbol: "ETH", state: "pending", outbound: true,
    at: new Date(BEFORE_EXPIRY - 60 * 60_000).toISOString(),
  };
  const form = await mount(fakeSdk(calls, [], {
    history: async () => [listed],
    status: async () => ({ state: "done", toAmount: "0.01" }),
  }), calls);
  try {
    await waitFor(() => form.container.querySelector("[data-state=done]"), "the old transfer resolves");
    assert.equal(calls.arrived, 0);
  } finally {
    await form.unmount();
  }
});

test("an in-flight arrival is reported once after closing and reopening Bridge", async () => {
  const calls = newCalls();
  const listed: BridgeRow = { hash: "0xhash", chain: "base", fromAmount: "20", fromSymbol: "USDC", toAmount: "29.81", toSymbol: "SUI", state: "pending", at: new Date(BEFORE_EXPIRY).toISOString() };
  // The app keeps finished queries for minutes; the test client's default drops them at once.
  let watching = false;
  const completion = Promise.withResolvers<{ state: "done"; toAmount: string }>();
  const done = { state: "done", toAmount: "29.81" } as const;
  const form = await mount(fakeSdk(calls, [QUOTE], {
    history: async () => (calls.sends > 0 ? [listed] : []),
    status: () => { watching = true; return completion.promise; },
  }), calls, evm(), { gcTime: 5 * 60_000 });
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    await waitFor(() => watching, "the status read starts");
    await form.hide();
    await act(async () => completion.resolve(done));
    await waitFor(() => calls.arrived === 1, "the arrival");
    await form.remount();
    await waitFor(() => /Arrived · 29\.81\u00a0SUI/.test(form.text()), "the listed row");
    assert.equal(calls.arrived, 1, "the cached arrival is not told twice");
  } finally {
    completion.resolve(done);
    await form.unmount();
  }
});

test("a terminal Fast MCTP history row wins over a cached pending status", async () => {
  const calls = newCalls();
  const transfer: BridgeRow = {
    hash: "0xrefund", chain: "base", fromAmount: "20", fromSymbol: "USDC", toAmount: null,
    toSymbol: "USDC", state: "pending", refundOnSui: true, at: new Date(BEFORE_EXPIRY).toISOString(),
  };
  let refreshed = false;
  let statusReads = 0;
  const sdk = fakeSdk(calls, [USDC_TO_USDC], {
    history: async () => [refreshed ? { ...transfer, state: "refunded" } : transfer],
    status: async () => { statusReads += 1; return { state: "pending", toAmount: null }; },
  });
  const form = await mount(sdk, calls, evm(), { gcTime: 5 * 60_000 });
  try {
    await waitFor(() => statusReads === 1 && form.text().includes("On the way"), "the cached pending transfer");
    refreshed = true;
    await form.remount();
    await waitFor(() => form.text().includes("Refunded as USDC to Blast"), "the terminal refund from history");
    assert.doesNotMatch(form.text(), /On the way/);
  } finally {
    await form.unmount();
  }
});

test("a failed history read offers a retry and a successful empty read clears it", async () => {
  const calls = newCalls();
  let reads = 0;
  const answer = Promise.withResolvers<BridgeRow[]>();
  const sdk = fakeSdk(calls, [], { history: async () => {
    if (++reads <= 2) throw new Error("Mayan unavailable");
    return answer.promise;
  } });
  const form = await mount(sdk, calls, evm(), { retryDelay: 0 });
  try {
    const retry = await waitFor(() => [...form.container.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "Try again, recent bridges"), "the history retry action");
    assert.match(form.text(), /Couldn’t load recent bridges/);
    assert.match(form.codes(), /bridge_history_failed/);
    await act(async () => retry.click());
    await waitFor(() => reads === 3, "the manual history retry starts");
    await act(async () => answer.resolve([]));
    await waitFor(() => form.text().includes("Powered by Mayan"), "the empty history removes the retry action");
  } finally {
    answer.resolve([]);
    await form.unmount();
  }
});

test("reopening before Mayan indexes a submission retries history and resumes watching", async () => {
  const { environmentManager } = await import("@tanstack/react-query");
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const storageKey = `blast:bridge-submissions:${BLAST}`;
  window.sessionStorage.removeItem(storageKey);
  const calls = newCalls();
  const listed: BridgeRow = { hash: "0xhash", chain: "base", fromAmount: "20", fromSymbol: "USDC", toAmount: "29.81", toSymbol: "SUI", state: "pending", at: new Date(BEFORE_EXPIRY).toISOString() };
  let reopened = false;
  let readsAfterReopen = 0;
  const form = await mount(fakeSdk(calls, [QUOTE], {
    history: async () => (reopened && ++readsAfterReopen > 1 ? [listed] : []),
    status: async () => reopened ? { state: "done", toAmount: "29.81" } : { state: "pending", toAmount: null },
  }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    assert.match(window.sessionStorage.getItem(storageKey) ?? "", /^\d+:0xhash$/);
    reopened = true;
    await form.remount();
    await waitFor(() => /Arrived · 29\.81\u00a0SUI/.test(form.text()), "history catches up and status resumes", 12_000);
    assert.equal(readsAfterReopen, 2);
    assert.equal(calls.arrived, 1);
  } finally {
    await form.unmount();
    window.sessionStorage.removeItem(storageKey);
    environmentManager.setIsServer(() => wasServer);
  }
});

test("changing the receive coin never relabels an old quote", async () => {
  const calls = newCalls();
  let finish: (quote: Quote) => void = () => undefined;
  const form = await mount(fakeSdk(calls, [QUOTE], {
    quote: async (input) => {
      calls.quotes.push(input.swapper);
      if (input.to.symbol === "USDC") return new Promise<Quote>((resolve) => { finish = resolve; });
      return QUOTE;
    },
  }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    const receiveUsdc = [...form.container.querySelectorAll<HTMLButtonElement>("[aria-label='Coin to receive'] button")].find((button) => button.textContent === "USDC")!;
    await act(async () => receiveUsdc.click());
    assert.equal(form.summary(), undefined, "the old quote is hidden while the new coin is priced");
    assert.equal(form.blocked(), true);
  } finally {
    await form.unmount();
    finish(QUOTE);
  }
});

test("a failed balance can be retried and blocks signing until it loads", async () => {
  const calls = newCalls();
  let failed = true;
  const form = await mount(fakeSdk(calls, [QUOTE], {
    balance: async () => {
      if (failed) throw new Error("balance unavailable");
      return 1_000_000_000n;
    },
  }), calls, evm(), { retryDelay: 0 });
  try {
    await form.pickUsdc();
    await form.type("20");
    await waitFor(() => /bridge_balance_failed/.test(form.codes()), "the balance error");
    assert.doesNotMatch(form.text(), /Balance [\d—]/, "a failed read shows no balance line, so no dash stands in for one");
    assert.equal(form.button().textContent, "Balance didn’t load. Try again");
    assert.match(dom.document.getElementById(form.button().getAttribute("aria-describedby")!)?.querySelector(".err-code")?.textContent ?? "", /bridge_balance_failed/);
    failed = false;
    await act(async () => form.button().click());
    assert.equal(calls.sends + calls.approves, 0, "the press only reads the balance again");
    await waitFor(() => !form.blocked(), "the balance read enables Bridge");
    assert.doesNotMatch(form.codes(), /bridge_balance_failed/);
  } finally {
    await form.unmount();
  }
});

test("closing Bridge while the fresh quote is on its way opens no wallet", async () => {
  const calls = newCalls();
  let hold = false;
  let release: (quote: Quote) => void = () => undefined;
  const sdk = fakeSdk(calls, [QUOTE]);
  const form = await mount({ ...sdk, quote: (input) => hold ? new Promise<Quote>((resolve) => { calls.quotes.push(input.swapper); release = resolve; }) : sdk.quote(input) }, calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    hold = true;
    const asked = calls.quotes.length;
    await act(async () => form.button().click());
    await waitFor(() => calls.quotes.length > asked, "the fresh quote is asked");
    await form.hide();
    await act(async () => release(QUOTE));
    await waitFor(() => form.client.isMutating() === 0, "the stopped press settles");
    assert.equal(calls.sends, 0);
  } finally {
    release(QUOTE);
    await form.unmount();
  }
});

test("a press made before the sheet started closing opens no wallet, even after a reopen, and the next press sends", async () => {
  const calls = newCalls();
  let hold = false;
  let release: (quote: Quote) => void = () => undefined;
  const sdk = fakeSdk(calls, [QUOTE]);
  const form = await mount({ ...sdk, quote: (input) => hold ? new Promise<Quote>((resolve) => { calls.quotes.push(input.swapper); release = resolve; }) : sdk.quote(input) }, calls, evm(), {}, { inSheet: true });
  try {
    await form.pickUsdc();
    await form.type("20");
    hold = true;
    const asked = calls.quotes.length;
    await act(async () => form.button().click());
    await waitFor(() => calls.quotes.length > asked, "the fresh quote is asked");
    // The closing motion now runs until a test ends it, so the card stays drawn as it does on screen.
    recordAnimations();
    await form.sheet(false);
    assert.ok(form.button(), "the closing sheet still draws the card");
    await form.sheet(true);
    await act(async () => release(QUOTE));
    await waitFor(() => !form.button().hasAttribute("aria-busy"), "the stopped press settles");
    assert.equal(calls.sends, 0);
    hold = false;
    await form.press();
    assert.equal(calls.sends, 1);
  } finally {
    release(QUOTE);
    await form.unmount();
  }
});

test("a closing sheet takes no press, so a held send stays held", async () => {
  window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls, evm(), {}, { inSheet: true });
  try {
    assert.equal(form.button().textContent, "I checked, start over");
    recordAnimations();
    await form.sheet(false);
    await act(async () => form.button().click());
    assert.equal(window.localStorage.getItem(EVM_RECORD), `base:${BEFORE_EXPIRY}`);
  } finally {
    await form.unmount();
  }
});

test("after a failed send, the first press only clears it, so the press that sends shows the quote above it", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE], {
    async send(_quote, _request, _wallet, onSigned) {
      calls.sends += 1;
      if (calls.sends === 1) throw new Error("The node refused it");
      onSigned("0xhash");
      return "0xhash";
    },
  }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    assert.equal(form.button().textContent, "Try again");
    assert.equal(form.container.querySelector("[role=alert]")?.textContent, "Didn’t start. Check your wallet first. Code: bridge_send_failed.", "the failure is announced");
    assert.equal(form.summary(), undefined);
    await act(async () => form.button().click());
    await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "the failure is cleared");
    assert.equal(calls.sends, 1, "clearing a failure sends nothing");
    assert.equal(form.quoteText(), "Minimum received29.396894949 SUIRefund if transfer failsBase wallet");
    await form.press();
    assert.equal(calls.sends, 2);
  } finally {
    await form.unmount();
  }
});

test("a new coin to receive clears a failed send", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE], {
    async send() { throw new Error("The node refused it"); },
  }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    assert.equal(form.button().textContent, "Try again");
    const usdc = [...form.container.querySelectorAll<HTMLElement>('[aria-label="Coin to receive"] button')].find((button) => button.textContent === "USDC")!;
    await act(async () => usdc.click());
    await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "the old error leaves with the old choice");
  } finally {
    await form.unmount();
  }
});

test("an amount over the balance is announced politely, since it comes and goes while typing", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    await form.pickUsdc();
    const input = form.container.querySelector<HTMLInputElement>("[inputmode=decimal]")!;
    await act(async () => { setInputValue(input, "2000"); input.dispatchEvent(testEvent("input")); });
    const line = await waitFor(() => [...form.container.querySelectorAll("[role=status]")].find((element) => element.textContent === "Not enough USDC"), "the shortfall is read out");
    assert.ok(line);
    assert.equal(form.button().textContent, "Not enough USDC");
    assert.equal(input.getAttribute("aria-describedby"), form.button().id, "said once, on the button");
    assert.equal(form.container.querySelector("[role=alert]"), null);
    assert.equal(form.blocked(), true);
  } finally {
    await form.unmount();
  }
});

test("an inbound quote shows the source shortfall while the Blast wallet is disconnected", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls, evm(), {}, { signedIn: false });
  try {
    await form.pickUsdc();
    await form.type("2000");
    assert.match(form.text(), /Not enough USDC\./);
    assert.deepEqual(calls.quotes, [undefined]);
    assert.equal(form.button().textContent, "Sign in");
    assert.equal(calls.sends, 0);
  } finally {
    await form.unmount();
  }
});

test("a held send's warning keeps its line when the balance read fails too", async () => {
  window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE], { balance: async () => { throw new Error("RPC down"); } }), calls);
  try {
    await waitFor(() => form.container.querySelector("[aria-label='Try again, balance']") !== null, "the balance read fails");
    assert.equal(form.container.querySelector("[role=alert]")!.textContent, "Maybe sent. Check Base, cancel what’s pending. Code: bridge_send_unconfirmed.");
    assert.equal(form.codes(), "Code: bridge_send_unconfirmed.");
  } finally {
    await form.unmount();
  }
});

test("a held send asks Mayan for no new price when the tab comes back to a stale one", async (t) => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  const comeBack = (minutes: number) => act(async () => {
    const later = Date.now() + minutes * 60_000;
    t.mock.method(Date, "now", () => later);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  try {
    await form.pickUsdc();
    await form.type("20");
    const first = calls.quotes.length;
    await comeBack(10);
    assert.equal(calls.quotes.length, first + 1, "a stale price is asked again");
    await act(async () => {
      window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
      window.dispatchEvent(testEvent("storage"));
    });
    await waitFor(() => form.button().textContent === "I checked, start over", "another tab's send holds this card");
    await comeBack(10);
    assert.equal(calls.quotes.length, first + 1);
  } finally {
    focusManager.setFocused(undefined);
    await form.unmount();
  }
});

test("nothing is sent when Bridge closes, the wallet changes or the quote runs out during the allowance check", async () => {
  for (const change of ["closed", "wallet changed", "quote ran out"] as const) {
    const calls = newCalls();
    let hold = false;
    let checking = false;
    let time = BEFORE_EXPIRY;
    const allowance = Promise.withResolvers<boolean>();
    const sdk = fakeSdk(calls, [QUOTE]);
    const form = await mount({ ...sdk, allowanceEnough: (...args) => {
      if (!hold) return sdk.allowanceEnough(...args);
      checking = true;
      return allowance.promise;
    } }, calls, evm(), {}, { clock: () => time });
    try {
      await form.pickUsdc();
      await form.type("20");
      hold = true;
      await act(async () => form.button().click());
      await waitFor(() => checking, "the allowance check starts");
      if (change === "closed") await form.hide();
      if (change === "wallet changed") await form.rerender(evm(`0x${"22".repeat(20)}`));
      if (change === "quote ran out") time += 24 * 60 * 60 * 1000;
      await act(async () => allowance.resolve(true));
      // A closed card has no button to read: the press itself says when it is over.
      await waitFor(() => form.client.isMutating() === 0, "the press settles");
      assert.equal(calls.sends, 0, change);
      if (change === "quote ran out") assert.match(form.codes(), /Code: bridge_quote_failed/);
    } finally {
      allowance.resolve(false);
      await form.unmount();
    }
  }
});

test("history can confirm a watched bridge before the status read does", async () => {
  const calls = newCalls();
  const listed: BridgeRow = { hash: "0xhash", chain: "base", fromAmount: "20", fromSymbol: "USDC", toAmount: "29.81", toSymbol: "SUI", state: "done", at: new Date(BEFORE_EXPIRY).toISOString() };
  let arrived = false;
  const status = Promise.withResolvers<{ state: "done"; toAmount: string }>();
  const form = await mount(fakeSdk(calls, [QUOTE], {
    history: async () => arrived ? [listed] : [],
    status: () => status.promise,
  }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    const currentStep = () => form.container.querySelector("[aria-current=step]")?.textContent;
    await waitFor(() => currentStep() === "Landing on-chain", "the pending bridge");
    const progress = form.container.querySelector("[aria-label='Bridge progress']")!;
    const formInput = form.container.querySelector("input")!;
    assert.ok(progress.compareDocumentPosition(formInput) & Node.DOCUMENT_POSITION_FOLLOWING, "the live update appears above the next bridge form");
    await act(async () => form.client.setQueryData(["bridge", "status", "0xhash"], { state: "pending", toAmount: null, seenOnSource: true }));
    await waitFor(() => currentStep() === "Receiving on Sui", "the bridge has landed on its source chain");
    arrived = true;
    await act(async () => { await form.client.invalidateQueries({ queryKey: ["bridge", "history", BLAST] }); });
    await waitFor(() => calls.arrived === 1, "history confirms arrival");
    await act(async () => status.resolve({ state: "done", toAmount: "29.81" }));
    await form.remount();
    assert.equal(calls.arrived, 1, "the status result and reopened history do not announce twice");
  } finally {
    status.resolve({ state: "done", toAmount: "29.81" });
    await form.unmount();
  }
});

test("closing Bridge while the SDK prepares the send aborts it before the wallet", async () => {
  const calls = newCalls();
  let seen: PressSignal | null = null;
  const sending = Promise.withResolvers<string>();
  const form = await mount(fakeSdk(calls, [QUOTE], { send: (_quote, _request, _wallet, _onSigned, signal) => { seen = signal; return sending.promise; } }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await act(async () => form.button().click());
    await waitFor(() => seen !== null, "the SDK has the send");
    assert.equal(seen!.aborted, false);
  } finally {
    await form.unmount();
    if (seen) await act(async () => sending.reject(new Error("The sheet closed")));
  }
  assert.equal(seen!.aborted, true);
});

test("an arrival reads the source balance again", async () => {
  const calls = newCalls();
  let balances = 0;
  let arrive: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  const form = await mount(fakeSdk(calls, [QUOTE], {
    balance: async () => { balances += 1; return 1_000_000_000n; },
    status: async () => { await arrived; return { state: "done", toAmount: "29.81" }; },
  }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    await waitFor(() => balances >= 2, "the read right after sending");
    const afterSend = balances;
    await act(async () => arrive());
    await waitFor(() => calls.arrived === 1, "the arrival");
    await waitFor(() => balances > afterSend, "a balance read after the arrival");
  } finally {
    await form.unmount();
  }
});

test("a send error after the price shows the send copy, not a price error", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE], { send: async () => { throw coded("TIMEOUT"); } }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    await waitFor(() => /Code: bridge_send_failed\./.test(form.codes()), "the send line");
    assert.doesNotMatch(form.codes(), /bridge_quote_failed/);
    assert.match(form.text(), /Code: bridge_send_failed\./, "the code is visible");
  } finally {
    await form.unmount();
  }
});

test("the guard refuses a quote for another recipient before any wallet call", async () => {
  const calls = newCalls();
  const elsewhere = structuredClone(QUOTE) as Quote & { blinkQuote: { crossChain: { orderParams: Record<string, unknown> } } };
  const order = elsewhere.blinkQuote.crossChain.orderParams;
  for (const key of Object.keys(order)) if (typeof order[key] === "string" && (order[key] as string).toLowerCase().includes("abab")) order[key] = `0x${"cd".repeat(32)}`;
  const form = await mount(fakeSdk(calls, [QUOTE, elsewhere]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    assert.equal(calls.sends, 0);
    assert.equal(calls.approves, 0);
    assert.match(form.codes(), /Code: bridge_quote_failed\./);
  } finally {
    await form.unmount();
  }
});

/** Lower both SUI amounts and the embedded minimum by 0.1 SUI, to the atom. */
function lowerBlinkQuote(): Quote {
  const lower = structuredClone(QUOTE) as Quote & { blinkQuote: { crossChain: { orderParams: Record<string, unknown> } } };
  lower.minReceivedBaseUnits = "29296894949";
  lower.minReceived = 29.296894949;
  lower.expectedAmountOutBaseUnits = "29714295081";
  lower.expectedAmountOut = 29.714295081;
  lower.blinkQuote.crossChain.orderParams.minAmountOut = lower.minReceivedBaseUnits;
  return lower;
}

test("a lower fresh quote waits for a new press at the new rate", async () => {
  const calls = newCalls();
  const lower = lowerBlinkQuote();
  const form = await mount(fakeSdk(calls, [QUOTE, lower]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    assert.equal(calls.sends, 0);
    assert.equal(form.button().textContent, "Bridge at new rate");
    assert.match(form.text(), /The quote changed/);
    await form.press();
    assert.equal(calls.sends, 1);
  } finally {
    await form.unmount();
  }
});

test("an accepted new rate drops its note even when the wallet then says no", async () => {
  const calls = newCalls();
  const lower = lowerBlinkQuote();
  const form = await mount(fakeSdk(calls, [QUOTE, lower], { send: async () => { calls.sends += 1; throw coded(4001); } }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    assert.match(form.text(), /The quote changed/);
    await form.press();
    assert.equal(calls.sends, 1);
    assert.doesNotMatch(form.text(), /The quote changed/);
    assert.equal(form.button().textContent, "Bridge");
  } finally {
    await form.unmount();
  }
});

test("replacing an EVM connector during SDK preparation aborts before the wallet prompt", async () => {
  const calls = newCalls();
  const entered = Promise.withResolvers<void>();
  const proceed = Promise.withResolvers<void>();
  const signals: PressSignal[] = [];
  const sdk = fakeSdk(calls, [QUOTE]);
  const form = await mount({
    ...sdk,
    send: async (_quote, _request, _wallet, _afterSign, signal) => {
      signals.push(signal);
      entered.resolve();
      await proceed.promise;
      signal.throwIfAborted();
      assert.fail("the replaced connector must not see a signing prompt");
    },
  }, calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await act(async () => form.button().click());
    await entered.promise;
    await form.rerender(evm(), "first", true, "Another wallet");
    assert.equal(signals[0]?.aborted, true, "the same address on another connector invalidates the old press");
    await act(async () => proceed.resolve());
    await waitFor(() => !form.button().hasAttribute("aria-busy"), "the old press is released");
  } finally {
    proceed.resolve();
    await form.unmount();
  }
});

test("copying the destination keeps Bridge keyboard focus reachable through approval and tracking", async (t) => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const copies: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    async writeText(value: string) { copies.push(value); },
  } });
  t.after(() => {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  const calls = newCalls();
  const freshQuote = Promise.withResolvers<Quote>();
  const walletApproval = Promise.withResolvers<string>();
  const trackedStatus = Promise.withResolvers<{ state: "failed"; toAmount: null }>();
  const sdk = fakeSdk(calls, [QUOTE], {
    send: () => { calls.sends += 1; return walletApproval.promise; },
    status: () => trackedStatus.promise,
  });
  let holdQuote = false;
  const form = await mount({
    ...sdk,
    quote: (input) => holdQuote ? freshQuote.promise : sdk.quote(input),
  }, calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    holdQuote = true;
    await act(async () => form.button().click());
    await waitFor(() => form.button().hasAttribute("aria-busy"), "the fresh quote is pending");
    assert.match(form.button().textContent ?? "", /^Preparing bridge…/);
    assert.equal(calls.sends, 0);
    freshQuote.resolve(QUOTE);
    await waitFor(() => calls.sends === 1, "the wallet is asked");
    assert.equal(form.button().getAttribute("aria-busy"), "true");
    const progress = await waitFor(() => form.container.querySelector("[aria-label='Bridge progress']"), "the wallet prompt renders");
    assert.equal(progress.querySelector("[aria-current=step]")?.textContent, "Confirm in your wallet.");
    assert.match(progress.textContent ?? "", /29\.396894949\u00a0SUI/);
    const copyRecipient = progress.querySelector<HTMLButtonElement>('button[aria-label="0xabab…abab. Copy destination wallet address"]');
    assert.ok(copyRecipient);
    await act(async () => copyRecipient.click());
    assert.deepEqual(copies, [BLAST]);
    assert.equal(copyRecipient.getAttribute("aria-label"), "Copied");
    // Chrome drops focus to the page when a focused button turns natively disabled.
    assert.equal(form.button().hasAttribute("disabled"), false);
    const quotes = calls.quotes.length;
    await act(async () => form.button().click());
    assert.equal(calls.quotes.length, quotes, "a second press while busy does nothing");
    copyRecipient.focus();
    assert.equal(dom.document.activeElement, copyRecipient);
    await act(async () => walletApproval.resolve("0xwallet-approved"));
    await waitFor(() => !copyRecipient.isConnected, "progress moves into tracking");
    assert.ok(dom.document.activeElement === form.button(), "focus returns to Bridge after wallet approval");
    const trackedCopy = await waitFor(() => form.container.querySelector<HTMLButtonElement>('button[aria-label="0xabab…abab. Copy destination wallet address"]'), "the tracked recipient");
    trackedCopy.focus();
    assert.equal(dom.document.activeElement, trackedCopy);
    await act(async () => trackedStatus.resolve({ state: "failed", toAmount: null }));
    await waitFor(() => !trackedCopy.isConnected, "failed progress is replaced");
    assert.ok(dom.document.activeElement === form.button(), "focus returns to Bridge after tracking ends");
  } finally {
    trackedStatus.resolve({ state: "failed", toAmount: null });
    walletApproval.resolve("0xwallet-approved");
    await form.unmount();
  }
});

test("a press does nothing when the amount changed before it lifted", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  const ready = () => waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
  try {
    await form.pickUsdc();
    await form.type("30");
    await ready();
    await pressDuring(form.button(), async () => {
      await form.type("20");
      await ready();
    });
    assert.equal(calls.sends, 0);
    await form.press();
    assert.equal(calls.sends, 1, "the next press sends what is on screen");
  } finally {
    await form.unmount();
  }
});

test("a press while the minimum falls asks again at the new rate, and sends nothing", async () => {
  const calls = newCalls();
  const lower = lowerBlinkQuote();
  const form = await mount(fakeSdk(calls, [QUOTE, lower]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
    const before = form.quoteText();
    await pressDuring(form.button(), async () => {
      await act(async () => { await form.client.invalidateQueries({ queryKey: ["bridge", "quote"] }); });
      await waitFor(() => form.quoteText() !== before && !form.blocked(), "the lower minimum");
    });
    await waitFor(() => form.button().textContent === "Bridge at new rate", "a new press at the new rate");
    assert.equal(calls.sends, 0);
    await form.press();
    assert.equal(calls.sends, 1);
  } finally {
    await form.unmount();
  }
});

test("another app with the same address is never asked for a press that began on the first", async () => {
  const calls = newCalls();
  let quoted: () => Promise<void> = async () => {};
  const sdk = fakeSdk(calls, [QUOTES.solToSuiUsdc]);
  const held = solana();
  const form = await mount({ ...sdk, quote: async (input) => { await quoted(); return sdk.quote(input); } }, calls, held, {});
  const connect = (app: string) => form.rerender(held, "first", true, app);
  const ready = () => waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
  try {
    await connect("Phantom");
    await form.pickSol();
    await form.type("0.1");
    await ready();
    await pressDuring(form.button(), async () => { await connect("Solflare"); await ready(); });
    assert.equal(calls.sends, 0, "the app changed under the press");

    let answer = () => {};
    quoted = () => new Promise<void>((resolve) => { answer = resolve; });
    await act(async () => form.button().click());
    await waitFor(() => form.blocked(), "the press preparing");
    await connect("Phantom");
    quoted = async () => {};
    await act(async () => answer());
    await ready();
    assert.equal(calls.sends, 0, "the app changed while the press prepared");

    await act(async () => form.button().click());
    await waitFor(() => calls.sends === 1, "the next press asks the app on screen");
  } finally {
    await form.unmount();
  }
});

test("a balance that falls while a press prepares opens no wallet, and the button says so", async () => {
  const calls = newCalls();
  let balance = 1_000_000_000n;
  let onQuote: () => Promise<void> = async () => {};
  const sdk = fakeSdk(calls, [QUOTE], { balance: async () => balance });
  const form = await mount({ ...sdk, quote: async (input) => { await onQuote(); return sdk.quote(input); } }, calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
    onQuote = async () => {
      balance = 1n;
      await form.client.invalidateQueries({ queryKey: ["bridge", "balance"] });
    };
    await form.press();
    await waitFor(() => form.button().textContent === "Not enough USDC", "the reason");
    assert.equal(calls.sends, 0);
  } finally {
    await form.unmount();
  }
});

for (const symbol of ["USDC", "SOL"] as const) {
  test(`a ${symbol} balance that falls while the SDK builds the send opens no wallet, and nothing is said to have failed`, async () => {
    const calls = newCalls();
    const answers = [symbol === "SOL" ? QUOTES.solToSuiUsdc : QUOTE];
    const { send } = fakeSdk(calls, answers);
    let built = () => {};
    const form = await mount(fakeSdk(calls, answers, {
      send: async (quote, request, wallet, onSigned, signal) => {
        built();
        signal.throwIfAborted();
        return send(quote, request, wallet, onSigned, signal, (work) => work());
      },
    }), calls, symbol === "SOL" ? solana() : evm());
    try {
      await (symbol === "SOL" ? form.pickSol() : form.pickUsdc());
      await form.type(symbol === "SOL" ? "0.1" : "20");
      await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
      const [balanceKey] = form.client.getQueriesData<bigint>({ queryKey: ["bridge", "balance"] }).find(([, atoms]) => atoms !== undefined)!;
      built = () => { form.client.setQueryData(balanceKey, 1n); };
      await form.press();
      await waitFor(() => form.button().textContent === `Not enough ${symbol}`, "the reason");
      assert.equal(calls.sends, 0);
      assert.ok(form.container.querySelector("[role=alert]") === null, "no failure");
      assert.doesNotMatch(form.text(), /Cancelled/);
    } finally {
      await form.unmount();
    }
  });
}

test("a press for one Blast wallet opens no wallet once the card shows another", async () => {
  const calls = newCalls();
  const { send } = fakeSdk(calls, [QUOTE]);
  let built = async () => {};
  const form = await mount(fakeSdk(calls, [QUOTE], {
    send: async (quote, request, wallet, onSigned, signal) => {
      await built();
      signal.throwIfAborted();
      return send(quote, request, wallet, onSigned, signal, (work) => work());
    },
  }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
    built = () => form.rerender(evm(), "first", true, "Test wallet", `0x${"cd".repeat(32)}`);
    await form.press();
    assert.equal(calls.sends, 0);
  } finally {
    await form.unmount();
  }
});

for (const moment of ["the quote loads", "the SDK builds the approval"]) {
  test(`an approval opens no wallet when another tab starts a send while ${moment}`, async () => {
    const calls = newCalls();
    let during: string | null = null;
    // Another tab's write: this tab has had no event for it yet.
    const at = (now: string) => { if (during === now) window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`); };
    const sdk = fakeSdk(calls, [QUOTE], {
      allowanceEnough: async () => false,
      approve: async (_quote, _request, _wallet, signal) => {
        at("the SDK builds the approval");
        signal.throwIfAborted();
        calls.approves += 1;
      },
    });
    const form = await mount({ ...sdk, quote: async (input) => { at("the quote loads"); return sdk.quote(input); } }, calls);
    try {
      await form.pickUsdc();
      await form.type("20");
      await waitFor(() => form.button().textContent === "Approve USDC" && !form.blocked(), "the approval step");
      during = moment;
      await form.press();
      await waitFor(() => form.button().textContent === "I checked, start over", "the other tab's send");
      assert.equal(calls.approves, 0);
      assert.match(form.codes(), /bridge_send_unconfirmed/);
    } finally {
      await form.unmount();
    }
  });
}

for (const [step, moment] of [["Approve USDC", "the quote loads"], ["Bridge", "the allowance is read, which then fails"]] as const) {
  test(`“${step}” stops on Escape while ${moment}: no countdown, no error, and the next press goes out`, async (t) => {
    const calls = newCalls();
    const counted = countdowns(t);
    let stops = false;
    /** True when the page hears the key: there was nothing to stop. */
    const escape = () => dom.document.body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    const heardAtWallet: boolean[] = [];
    const sdk = fakeSdk(calls, [QUOTE], {
      allowanceEnough: async () => {
        if (step === "Approve USDC") return false;
        if (!stops) return true;
        escape();
        throw new Error("offline");
      },
      approve: async () => { calls.approves += 1; heardAtWallet.push(escape()); },
      send: async (_quote, _request, _wallet, onSigned) => {
        calls.sends += 1;
        heardAtWallet.push(escape());
        onSigned("0xhash");
        return "0xhash";
      },
    });
    const form = await mount({ ...sdk, quote: async (input) => { if (stops && step === "Approve USDC") escape(); return sdk.quote(input); } }, calls);
    try {
      await form.pickUsdc();
      await form.type("20");
      await waitFor(() => form.button().textContent === step && !form.blocked(), "a ready button");
      const words = form.text();
      stops = true;
      await form.press();
      assert.deepEqual([counted, calls.sends + calls.approves, form.text()], [[], 0, words]);
      stops = false;
      await form.press();
      assert.deepEqual([counted.length, calls.sends + calls.approves], [1, 1]);
      assert.deepEqual(heardAtWallet, [true], "once the wallet asks, Escape is the page's");
    } finally {
      await form.unmount();
    }
  });
}

test("the same wallet announced again while a press prepares still gets that press", async () => {
  const calls = newCalls();
  let quoted: () => Promise<void> = async () => {};
  const sdk = fakeSdk(calls, [QUOTE]);
  const form = await mount({ ...sdk, quote: async (input) => { await quoted(); return sdk.quote(input); } }, calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
    let answer = () => {};
    quoted = () => new Promise<void>((resolve) => { answer = resolve; });
    await act(async () => form.button().click());
    await waitFor(() => form.blocked(), "the press preparing");
    await form.rerender(evm());
    await act(async () => answer());
    await waitFor(() => calls.sends === 1, "the wallet is asked");
  } finally {
    await form.unmount();
  }
});

test("a send held after a failure is told instead of that failure", async (t) => {
  t.after(() => window.localStorage.clear());
  const calls = newCalls();
  let fails = false;
  const sdk = fakeSdk(calls, [QUOTE]);
  const form = await mount({ ...sdk, quote: async (input) => { const quote = await sdk.quote(input); if (fails) throw new Error("down"); return quote; } }, calls);
  const alert = () => form.container.querySelector("[role=alert]")?.textContent ?? "";
  const holds = (record: string | null) => act(async () => {
    if (record) window.localStorage.setItem(EVM_RECORD, record);
    else window.localStorage.removeItem(EVM_RECORD);
    window.dispatchEvent(new window.StorageEvent("storage", { key: EVM_RECORD }));
  });
  try {
    await form.pickUsdc();
    await form.type("20");
    await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
    fails = true;
    await form.press();
    await waitFor(() => /bridge_quote_failed/.test(alert()), "the failure");
    await holds(`base:${Date.now()}`);
    await waitFor(() => form.button().textContent === "I checked, start over", "another tab's send");
    assert.match(alert(), /bridge_send_unconfirmed/);
    await holds(null);
    await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "the other tab's send settled");
    assert.equal(alert(), "", "the old failure does not come back");
  } finally {
    await form.unmount();
  }
});

for (const kind of ["EVM", "Solana"] as const) {
  test(`an ${kind} send another tab starts while a press fails is told instead of that failure`, async (t) => {
    t.after(() => window.localStorage.clear());
    const calls = newCalls();
    const wallet = kind === "EVM" ? evm() : solana();
    const sdk = fakeSdk(calls, [kind === "EVM" ? QUOTE : QUOTES.solToSuiUsdc]);
    let fails = false;
    const form = await mount({ ...sdk, quote: async (input) => {
      const quote = await sdk.quote(input);
      if (!fails) return quote;
      if (kind === "EVM") {
        window.localStorage.setItem(EVM_RECORD, `base:${Date.now()}`);
        window.dispatchEvent(new window.StorageEvent("storage", { key: EVM_RECORD }));
      } else {
        rememberSolanaSubmission(wallet.address, "sol-other-tab", { slot: 200, blockhash: "blockhash", lastValidBlockHeight: 340 });
      }
      throw new Error("down");
    } }, calls, wallet);
    try {
      await (kind === "EVM" ? form.pickUsdc() : form.pickSol());
      await form.type(kind === "EVM" ? "20" : "0.1");
      await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
      fails = true;
      await form.press();
      await waitFor(() => form.button().textContent === (kind === "EVM" ? "I checked, start over" : "Check Solana transfer"), "the other tab's send");
      assert.doesNotMatch(form.text(), /bridge_quote_failed/);
      assert.match(form.text(), kind === "EVM" ? /bridge_send_unconfirmed/ : /Last Solana send is pending/);
    } finally {
      await form.unmount();
    }
  });
}

test("a balance that fails to load never hides a pending Solana send", async (t) => {
  t.after(() => window.localStorage.clear());
  const calls = newCalls();
  const wallet = solana();
  rememberSolanaSubmission(wallet.address, "sol-earlier", { slot: 200, blockhash: "blockhash", lastValidBlockHeight: 340 });
  const form = await mount(fakeSdk(calls, [QUOTES.solToSuiUsdc], { balance: async () => { throw new Error("down"); } }), calls, wallet);
  try {
    await form.pickSol();
    await waitFor(() => form.container.querySelector("[aria-label='Try again, balance']"), "the failed read is on screen");
    assert.equal(form.button().textContent, "Check Solana transfer");
    assert.match(form.text(), /Last Solana send is pending/);
    assert.doesNotMatch(form.text(), /bridge_balance_failed/);
  } finally {
    await form.unmount();
  }
});

test("a send that may have gone out is settled first, also when Mayan pauses the card", async (t) => {
  t.after(() => window.localStorage.clear());
  const calls = newCalls();
  const sdk = fakeSdk(calls, [coded(9999)]);
  const answer = Promise.withResolvers<void>();
  const form = await mount({ ...sdk, quote: async (input) => { await answer.promise; return sdk.quote(input); } }, calls);
  const input = form.container.querySelector<HTMLInputElement>("input")!;
  try {
    await act(async () => { setInputValue(input, "0.01"); input.dispatchEvent(testEvent("input")); });
    await waitFor(() => form.client.isFetching({ queryKey: ["bridge", "quote"] }) === 1, "Mayan is asked");
    await act(async () => {
      window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
      window.dispatchEvent(new window.StorageEvent("storage", { key: EVM_RECORD }));
    });
    await waitFor(() => form.button().textContent === "I checked, start over", "another tab's send");
    await act(async () => answer.resolve());
    assert.match(form.codes(), /bridge_send_unconfirmed/);
    assert.equal(form.button().textContent, "I checked, start over");
    await act(async () => form.button().click());
    await waitFor(() => form.button().textContent === "Bridging is paused", "the pause, once the send is settled");
    assert.match(form.codes(), /bridge_paused/);
  } finally {
    await form.unmount();
  }
});

for (const failsFirst of [true, false]) {
  test(`a press that fails ${failsFirst ? "before" : "after"} the account changes says nothing on the new account's card`, async () => {
    const calls = newCalls();
    const sdk = fakeSdk(calls, [QUOTE]);
    let failing: Promise<void> | null = null;
    const form = await mount({ ...sdk, quote: async (input) => {
      if (failing && input.destination === BLAST) await failing;
      return sdk.quote(input);
    } }, calls);
    try {
      await form.pickUsdc();
      await form.type("20");
      await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "a ready button");
      const answer = Promise.withResolvers<void>();
      failing = answer.promise;
      await act(async () => form.button().click());
      await waitFor(() => form.blocked(), "the press preparing");
      const fail = () => act(async () => answer.reject(new Error("down")));
      const change = () => form.rerender(evm(), "first", true, "Test wallet", `0x${"cd".repeat(32)}`);
      if (failsFirst) {
        await fail();
        await waitFor(() => /bridge_quote_failed/.test(form.text()), "the first account's failure");
        await change();
      } else {
        await change();
        await fail();
      }
      await waitFor(() => form.button().textContent === "Bridge" && !form.blocked(), "the new account's own quote");
      assert.doesNotMatch(form.text(), /bridge_quote_failed/);
      assert.equal(calls.sends, 0);
    } finally {
      await form.unmount();
    }
  });
}

test("the allowance is checked again on the fresh quote", async () => {
  const calls = newCalls();
  let checks = 0;
  const form = await mount(fakeSdk(calls, [QUOTE], { allowanceEnough: async () => ++checks === 1 }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    assert.equal(form.button().textContent, "Bridge");
    await form.press();
    assert.equal(calls.sends, 0);
    await waitFor(() => form.button().textContent === "Approve USDC", "the approval step");
  } finally {
    await form.unmount();
  }
});

test("a wallet rejection returns to the button with a quiet note, not an error", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE], { send: async () => { throw coded(4001); } }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    assert.equal(form.button().textContent, "Bridge");
    assert.equal(form.container.querySelector("[role=alert]")?.textContent ?? null, null);
    assert.match(form.container.textContent ?? "", /Cancelled in your wallet\. Nothing was sent\./);
    // New inputs (once the amount settles into a quote) clear the note.
    await form.type("21");
    await waitFor(() => !/Cancelled in your wallet/.test(form.container.textContent ?? ""), "the note to clear on new inputs");
  } finally {
    await form.unmount();
  }
});

/** A wallet that takes the transaction and loses the answer, through the real send record. */
function silentWallet(calls: Calls): BridgeSdk["send"] {
  return async (_quote, request, wallet) => {
    calls.sends += 1;
    const provider = recordingProvider({ request: async () => { throw new Error("The wallet connection dropped"); } }, wallet.address, request.chain);
    await provider.request({ method: "eth_sendTransaction", params: [] });
    throw new Error("unreachable");
  };
}

test("a wallet hash survives failed storage cleanup", async (t) => {
  const hash = `0x${"ab".repeat(32)}`;
  const provider = recordingProvider({ request: async () => hash }, SOURCE, "base");
  t.mock.method(Object.getPrototypeOf(window.localStorage), "removeItem", () => { throw new Error("Storage unavailable"); });
  assert.equal(await provider.request({ method: "eth_sendTransaction", params: [] }), hash);
  assert.match(window.localStorage.getItem(EVM_RECORD) ?? "", /^base:/);
  window.localStorage.clear();
});

test("an EVM send with no clear answer holds the next one, also after reopening, until the person says they checked", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE], { send: silentWallet(calls) }), calls);
  const input = () => form.container.querySelector<HTMLInputElement>("[inputmode=decimal]")!;
  const alert = () => form.container.querySelector("[role=alert]")!;
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    await waitFor(() => form.button().textContent === "I checked, start over", "the send is held");
    assert.equal(alert().textContent, "Maybe sent. Check Base, cancel what’s pending. Code: bridge_send_unconfirmed.");
    assert.equal(alert().querySelector(".err-code")?.textContent?.trim(), "Code: bridge_send_unconfirmed.");
    assert.equal(input().disabled, true);

    await act(async () => form.button().click());
    await waitFor(() => form.button().textContent === "Enter an amount", "the hold is released");
    assert.equal(input().value, "", "another send has to be typed again");
    assert.equal(window.localStorage.getItem(EVM_RECORD), null);
    assert.equal(calls.sends, 1, "saying you checked sends nothing");

    await form.type("20");
    await waitFor(() => !form.blocked(), "a new send is possible");
    await form.press();
    await waitFor(() => form.button().textContent === "I checked, start over", "the second send is held");
    await form.remount();
    assert.equal(form.button().textContent, "I checked, start over", "a reopened card still holds");
    assert.equal(calls.sends, 2);
  } finally {
    await form.unmount();
  }
});

test("a send another tab recorded since the card was drawn stops this press before Mayan or the wallet is asked", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    // Another tab's write: this tab has had no event for it yet.
    window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
    const asked = calls.quotes.length;
    await act(async () => form.button().click());
    await waitFor(() => form.button().textContent === "I checked, start over", "the card shows the hold");
    assert.equal(calls.quotes.length, asked);
    assert.equal(calls.sends, 0);
  } finally {
    await form.unmount();
  }
});

test("acknowledging an older send leaves the newer wallet record held", async () => {
  const calls = newCalls();
  window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    assert.match(form.text(), /Base/);
    const newer = `arbitrum:${BEFORE_EXPIRY + 1}`;
    window.localStorage.setItem(EVM_RECORD, newer);
    await act(async () => form.button().click());
    // Wait on what the card draws, not the mutation count: the count reaches 0 before React commits.
    await waitFor(() => form.client.isMutating() === 0 && /Arbitrum/.test(form.text()), "the card draws the newer send");
    assert.equal(window.localStorage.getItem(EVM_RECORD), newer);
    assert.equal(form.button().textContent, "I checked, start over");
  } finally {
    await form.unmount();
  }
});

test("a press on the older send never clears a newer one that arrived under it", async () => {
  const calls = newCalls();
  window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    const newer = `arbitrum:${BEFORE_EXPIRY + 1}`;
    await pressDuring(form.button(), async () => {
      window.localStorage.setItem(EVM_RECORD, newer);
      await act(async () => window.dispatchEvent(new window.StorageEvent("storage", { key: EVM_RECORD, newValue: newer })));
      await waitFor(() => /Arbitrum/.test(form.text()), "the card draws the newer send");
    });
    await waitFor(() => form.client.isMutating() === 0, "the press settles");
    assert.equal(window.localStorage.getItem(EVM_RECORD), newer);
    assert.equal(form.button().textContent, "I checked, start over");
  } finally {
    await form.unmount();
  }
});

test("a failure stays while the amount typed before it settles", async (t) => {
  t.after(() => window.localStorage.clear());
  t.mock.method(navigator.locks, "request", async (_name: string, _options: LockOptions, work: (lock: null) => unknown) => work(null));
  window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
  const form = await mount(fakeSdk(newCalls(), [QUOTE]), newCalls());
  const input = form.container.querySelector<HTMLInputElement>("input")!;
  try {
    await act(async () => { setInputValue(input, "0.01"); input.dispatchEvent(testEvent("input")); });
    assert.equal(form.button().textContent, "I checked, start over");
    await act(async () => form.button().click());
    await waitFor(() => /bridge_send_unsecured/.test(form.codes()), "the other tab holds this wallet");
    await waitFor(() => form.client.getQueryCache().getAll().some(({ queryKey }) => queryKey.includes("10000000000000000")), "the amount settles");
    assert.match(form.codes(), /bridge_send_unsecured/);
  } finally {
    await form.unmount();
  }
});

test("while another tab holds this wallet, a press sends nothing", async (t) => {
  t.mock.method(navigator.locks, "request", async (_name: string, _options: LockOptions, work: (lock: null) => unknown) => work(null));
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await act(async () => form.button().click());
    await waitFor(() => /bridge_send_unsecured/.test(form.codes()), "the other-tab line");
    assert.match(form.text(), /Close any other Bridge tabs, then reload\./);
    assert.equal(calls.sends, 0);
  } finally {
    await form.unmount();
  }
});

test("the wallet stays locked until the send has its answer", async (t) => {
  let locked = false;
  t.mock.method(navigator.locks, "request", async (_name: string, _options: LockOptions, work: (lock: object) => unknown) => {
    locked = true;
    try {
      return await work({});
    } finally {
      locked = false;
    }
  });
  const calls = newCalls();
  const answer = Promise.withResolvers<string>();
  const form = await mount(fakeSdk(calls, [QUOTE], { send: () => {
    calls.sends += 1;
    return answer.promise;
  } }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await act(async () => form.button().click());
    await waitFor(() => calls.sends === 1, "the wallet is asked");
    assert.equal(locked, true);
    await act(async () => answer.resolve("0xhash"));
    await waitFor(() => form.client.isMutating() === 0, "the send settles");
    assert.equal(locked, false);
  } finally {
    answer.resolve("0xhash");
    await form.unmount();
  }
});

test("\"I checked\" keeps the hold while another tab still waits on that wallet", async (t) => {
  t.mock.method(navigator.locks, "request", async (_name: string, _options: LockOptions, work: (lock: null) => unknown) => work(null));
  window.localStorage.setItem(EVM_RECORD, `base:${BEFORE_EXPIRY}`);
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    assert.equal(form.button().textContent, "I checked, start over");
    await act(async () => form.button().click());
    await waitFor(() => /bridge_send_unsecured/.test(form.codes()), "the other-tab line");
    assert.equal(window.localStorage.getItem(EVM_RECORD), `base:${BEFORE_EXPIRY}`);
    assert.equal(form.button().textContent, "I checked, start over");
  } finally {
    await form.unmount();
  }
});

test("a send with no clear answer is looked for in Mayan's history until it shows", async () => {
  const { environmentManager } = await import("@tanstack/react-query");
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const calls = newCalls();
  const listed: BridgeRow = { hash: "0xlost", chain: "base", fromAmount: "20", fromSymbol: "USDC", toAmount: "29.81", toSymbol: "SUI", state: "pending", at: new Date(BEFORE_EXPIRY).toISOString() };
  const form = await mount(fakeSdk(calls, [QUOTE], {
    send: silentWallet(calls),
    history: async () => (calls.sends > 0 ? [listed] : []),
    status: async () => ({ state: "pending", toAmount: null }),
  }), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await form.press();
    await waitFor(() => /On the way/.test(form.text()), "history finds the send", 12_000);
  } finally {
    await form.unmount();
    environmentManager.setIsServer(() => wasServer);
  }
});

test("only the newest bridge shows until asked, and a hidden one still reports its arrival", async () => {
  const calls = newCalls();
  const row: BridgeRow = { hash: "0xnewer", chain: "base", fromAmount: "20", fromSymbol: "USDC", toAmount: "29.81", toSymbol: "SUI", state: "pending", at: new Date(BEFORE_EXPIRY).toISOString() };
  const older: BridgeRow = { ...row, hash: "0xolder", fromAmount: "5", at: new Date(BEFORE_EXPIRY - 60_000).toISOString() };
  const arrival = Promise.withResolvers<{ state: "done"; toAmount: string }>();
  const form = await mount(fakeSdk(calls, [QUOTE], {
    history: async () => [row, older],
    status: (hash) => (hash === "0xolder" ? arrival.promise : Promise.resolve({ state: "pending", toAmount: null })),
  }), calls, evm(), { gcTime: 5 * 60_000 });
  const shown = () => [...form.container.querySelectorAll("li")].filter((item) => !item.hidden).map((item) => item.querySelector("b")!.textContent!.replaceAll("\u00a0", " "));
  const toggle = (name: string) => [...form.container.querySelectorAll("button")].find((button) => button.textContent === name)!;
  try {
    await waitFor(() => toggle("+1 more"), "two bridges listed");
    assert.deepEqual(shown(), ["20 USDC from Base"]);
    await act(async () => arrival.resolve({ state: "done", toAmount: "7.4" }));
    await waitFor(() => calls.arrived === 1, "the hidden bridge arrives");
    await act(async () => toggle("+1 more").click());
    assert.deepEqual(shown(), ["20 USDC from Base", "5 USDC from Base"]);
    assert.ok(toggle("Less"));
  } finally {
    arrival.resolve({ state: "done", toAmount: "7.4" });
    await form.unmount();
  }
});

test("Mayan's 9999 pauses the card and points to the Sui address", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [coded(9999)]), calls);
  try {
    await form.type("0.01");
    await waitFor(() => /Code: bridge_paused\./.test(form.codes()), "the paused line");
    assert.equal(form.blocked(), true);
    assert.equal(calls.quotes.length, 1, "a paused SDK is not asked again");
    const walletMenu = form.container.querySelector<HTMLButtonElement>("button[aria-label$='Change wallet']")!;
    assert.equal(walletMenu.disabled || walletMenu.getAttribute("aria-disabled") === "true", false, "a paused card still lets the person disconnect");
  } finally {
    await form.unmount();
  }
});

test("a failed price offers Try again, which asks Mayan once more", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [coded("SERVER_DOWN"), QUOTE]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    await waitFor(() => /Code: bridge_quote_failed\./.test(form.codes()), "the failed line");
    assert.equal(form.button().textContent, "Try again");
    assert.match(form.text(), /\u2014SUIUSDC/, "a failed price shows a dash, not a zero");
    await form.press();
    await waitFor(() => form.summary(), "the new price");
    assert.equal(form.button().textContent, "Bridge");
  } finally {
    await form.unmount();
  }
});

test("a different source wallet asks for a quote bound to it", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    const other = `0x${"22".repeat(20)}`;
    await form.rerender(evm(other));
    await waitFor(() => calls.quotes.at(-1) === other, "a quote for the new wallet");
  } finally {
    await form.unmount();
  }
});

// Recorded Mayan quotes for the receipt summary and rate review.

/** Mayan's price API on this machine: the real SDK talks to it, so errors and request bodies are the SDK's own. */
async function fakeMayan(t: TestContext, reply: (asked: number) => Readonly<{ status: number; body: string }>) {
  const bodies: Array<Record<string, unknown>> = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      bodies.push(JSON.parse(body) as Record<string, unknown>);
      const answer = reply(bodies.length);
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(answer.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const real = addresses.PRICE_URL;
  addresses.PRICE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => {
    addresses.PRICE_URL = real;
    server.close();
  });
  return bodies;
}

/** The fake, with a wallet that holds one ETH. */
function funded(calls: Calls, answers: ReadonlyArray<Quote | Error>, overrides: Partial<BridgeSdk> = {}): BridgeSdk {
  return fakeSdk(calls, answers, { balance: async () => 10n ** 18n, ...overrides });
}

/** The card's fake, with its quotes read by the real Mayan adapter. */
function realQuotes(calls: Calls): BridgeSdk {
  const real = mayanSdk();
  return funded(calls, [], { quote: (input) => { calls.quotes.push(input.swapper); return real.quote(input); } });
}

/** `deadline64` moved past the real clock, which the adapter reads. */
const answering = (quote: Quote) => JSON.stringify({ quotes: [{ ...quote, deadline64: String(Math.floor(Date.now() / 1000) + 3600) }], minimumSdkVersion: [1, 0, 0] });

/** A card on the clock of the 2026-11-28 quotes. */
const liveCard = (sdk: BridgeSdk, calls: Calls) => mount(sdk, calls, evm(), {}, { at: LIVE_NOW });

/** The fee sheet only: the token picker is a dialog too. */
const sheet = () => [...dom.document.querySelectorAll<HTMLElement>("[role='dialog']")].find((dialog) => /Final fee may change/.test(dialog.textContent ?? "")) ?? null;
const sheetButton = (name: "Back" | "Send") => [...sheet()!.querySelectorAll("button")].find((button) => button.textContent === name)!;
/** Call before the sheet opens: it leaves only when its closing motion ends. */
function sheetMotion() {
  const motion = recordAnimations();
  return () => waitFor(() => { motion.finishAll(); return sheet() === null; }, "the fee sheet closes");
}

test("direct Fast MCTP explains the estimate and fee change before sending", async () => {
  const calls = newCalls();
  const form = await liveCard(fakeSdk(calls, [USDC_TO_USDC]), calls);
  const closeSheet = sheetMotion();
  try {
    await form.pickUsdc("USDC");
    await form.type("20");
    assert.equal(form.quoteText(), "Estimated after fees19.9803 USDC");
    assert.match(form.text(), /Fee\$0\.02/);
    assert.doesNotMatch(form.text(), /Route|Mayan Blink|Fast MCTP/);
    await form.press();
    await waitFor(() => Boolean(sheet()?.querySelector("h2")?.textContent === "Final fee may change"), "fee confirmation");
    assert.equal(calls.sends, 0);
    await act(async () => { sheetButton("Send").click(); });
    await closeSheet();
    await waitFor(() => calls.sends === 1, "the confirmed send");
  } finally {
    await form.unmount();
  }
});

test("a higher direct estimate cannot replace an auction minimum on the same press", async () => {
  const calls = newCalls();
  const auction = { ...USDC_TO_USDC, hasAuction: true, minReceived: 19, minAmountOut: 19 };
  const form = await liveCard(fakeSdk(calls, [auction, USDC_TO_USDC]), calls);
  try {
    await form.pickUsdc("USDC");
    await form.type("20");
    assert.match(form.quoteText(), /Minimum received19 USDCRefund if transfer failsAfter feesTo your Blast walletUSDC/);
    await form.press();
    await waitFor(() => /Estimated after fees19\.9803 USDC/.test(form.quoteText()), "replacement estimate");
    assert.equal(form.button().textContent, "Bridge at new rate");
    assert.equal(calls.sends, 0);
    assert.doesNotMatch(form.quoteText(), /Refund/);
  } finally {
    await form.unmount();
  }
});

test("an ETH to SUI quote uses the token minimum even with a 50% gap in USD prices", async (t) => {
  let priceReads = 0;
  const real = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "http://127.0.0.1");
    if (!url.pathname.endsWith("/prices")) return real(input, init);
    priceReads += 1;
    const prices = url.searchParams.getAll("coin").map((coin_type) => ({
      presale_id: null, coin_type, tier: "5m", from_ms: 0, points: [],
      price_usd: coin_type.endsWith("::eth::ETH") ? "4800" : "0.98276", price_24h_usd: null,
      change_24h_bps: null, day_open_usd: null, day_open_ms: null, price_as_of_ms: LIVE_NOW - 1_000,
    }));
    return Response.json({ window: "24h", clock_ms: LIVE_NOW, prices, as_of: { checkpoint: 1, timestamp_ms: LIVE_NOW, lag_ms: 0 } });
  });
  const calls = newCalls();
  const form = await liveCard(funded(calls, [ETH_TO_SUI]), calls);
  try {
    await form.type("0.01");
    assert.equal(form.text().split("24.4211").length - 1, 1, "the minimum appears once");
    assert.match(form.quoteText(), /Refund if transfer failsAfter feesTo your Blast walletUSDC/);
    assert.deepEqual([...form.summary()!.querySelectorAll("img")].map((img) => img.getAttribute("src")), [
      "/blast-ui/coins/sui.svg", "/blast-ui/coins/usdc.svg",
    ]);
    await form.press();
    await waitFor(() => calls.sends === 1, "the quoted send");
    assert.equal(priceReads, 0);
    assert.equal(sheet(), null);
    assert.doesNotMatch(dom.document.body.textContent ?? "", /You might lose/);
  } finally {
    await form.unmount();
  }
});

test("a lower fresh minimum still asks for review before sending", async () => {
  const calls = newCalls();
  const lower = { ...ETH_TO_SUI, minReceived: ETH_TO_SUI.minReceived - 0.1 };
  const form = await liveCard(funded(calls, [ETH_TO_SUI, lower, lower]), calls);
  try {
    await form.type("0.01");
    await form.press();
    await waitFor(() => form.button().textContent === "Bridge at new rate", "the new rate");
    assert.equal(calls.sends, 0);
    await form.press();
    await waitFor(() => calls.sends === 1, "the accepted send");
  } finally {
    await form.unmount();
  }
});

test("a wallet rejection after accepting a variable fee returns to the button without an error", async () => {
  const sheetClosed = sheetMotion();
  const calls = newCalls();
  const form = await liveCard(funded(calls, [USDC_TO_USDC], { send: async () => { calls.sends += 1; throw coded(4001); } }), calls);
  try {
    await form.pickUsdc("USDC");
    await form.type("20");
    await form.press();
    await act(async () => sheetButton("Send").click());
    await waitFor(() => calls.sends === 1 && !form.button().hasAttribute("aria-busy"), "the rejected signature");
    await sheetClosed();
    assert.equal(form.button().textContent, "Bridge");
    assert.equal(form.container.querySelector("[role=alert]")?.textContent ?? null, null);
  } finally {
    await form.unmount();
  }
});

test("a Blink quote alone sends, with its own refund wording", async () => {
  const calls = newCalls();
  const form = await mount(fakeSdk(calls, [QUOTE]), calls);
  try {
    await form.pickUsdc();
    await form.type("20");
    assert.match(form.quoteText(), /Refund if transfer failsBase wallet/);
    await form.press();
    // The fixed test clock is older than the stubbed price, so the price counts as fresh.
    assert.equal(calls.sends, 1);
  } finally {
    await form.unmount();
  }
});

test("signed out with no wallet, any pair shows price, minimum, fee and time, and Mayan gets no address", async (t) => {
  const bodies = await fakeMayan(t, () => ({ status: 200, body: answering(ETH_TO_SUI) }));
  const calls = newCalls();
  const form = await mount(realQuotes(calls), calls, null, {}, { signedIn: false, at: LIVE_NOW });
  try {
    await form.type("0.01");
    const shown = form.text().replaceAll(" ", " ");
    assert.match(shown, /24\.7917/);
    assert.match(form.quoteText(), /Minimum received24\.42112855 SUI/);
    assert.match(shown, /Fee\$0\.04/);
    assert.match(shown, /ArrivesAbout 35 s/);
    assert.equal(bodies.length, 1);
    assert.equal("swapperAddress" in bodies[0]!, false);
    assert.equal("destinationAddress" in bodies[0]!, false);
  } finally {
    await form.unmount();
  }
});

for (const [name, body] of [["a JSON", JSON.stringify({ code: "RATE_LIMITED", message: "Too many requests" })], ["a plain-text", "Too Many Requests"]] as const) {
  test(`${name} 429 from Mayan is asked once, never retried`, async (t) => {
    const bodies = await fakeMayan(t, () => ({ status: 429, body }));
    const calls = newCalls();
    const form = await liveCard(realQuotes(calls), calls);
    try {
      await form.type("0.01");
      assert.match(form.codes(), /Code: bridge_quote_failed\./);
      assert.equal(bodies.length, 1);
    } finally {
      await form.unmount();
    }
  });
}

for (const [name, failure] of [["Mayan's own 5xx", JSON.stringify({ code: "INTERNAL", message: "upstream failed" })], ["an unreadable 5xx", "bad gateway"]] as const) {
  test(`${name} is asked again`, async (t) => {
    const bodies = await fakeMayan(t, (asked) => asked === 1 ? { status: 502, body: failure } : { status: 200, body: answering(ETH_TO_SUI) });
    const calls = newCalls();
    const form = await liveCard(realQuotes(calls), calls);
    try {
      await form.type("0.01");
      assert.match(form.quoteText(), /Minimum received/);
      assert.equal(bodies.length, 2);
    } finally {
      await form.unmount();
    }
  });
}

test("a dropped connection, as the browser reports it, is asked again", async () => {
  const calls = newCalls();
  const form = await liveCard(funded(calls, [new TypeError("Network request failed"), ETH_TO_SUI]), calls);
  try {
    await form.type("0.01");
    assert.match(form.quoteText(), /Minimum received/);
    assert.equal(calls.quotes.length, 2);
  } finally {
    await form.unmount();
  }
});
