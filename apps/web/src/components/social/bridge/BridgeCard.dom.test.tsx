import assert from "node:assert/strict";
import test from "node:test";

import { MAYAN_BRIDGE_NETWORK_IDS, MAYAN_BRIDGE_NETWORKS } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";

import type { PrivyRuntime, PrivySession, PrivySourceWallets } from "#web/components/auth/privy-session.ts";

import { mockBridgeOutQuote } from "../../../../test/fixtures/social/bridge/mock-bridge-out.ts";
import { installTestDom, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

import type { Eip1193, EvmWallet } from "./bridge-sdk.ts";

const dom = installTestDom();
Object.defineProperty(navigator, "locks", { configurable: true, value: {
  request: async (_name: string, _options: LockOptions, work: (lock: object) => unknown) => work({}),
} });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Sheet } = await import("#web/components/blast-ui/Sheet.tsx");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { PrivySessionContext, PrivySourceWalletsContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { PrivySourceWalletsStore } = await import("#web/components/presale/providers/privy-start.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { BridgeScreen } = await import("./BridgeScreen.tsx");

const BLAST = `0x${"ab".repeat(32)}`;
const SOURCE = `0x${"11".repeat(20)}`;
const SECOND = `0x${"22".repeat(20)}`;
const THIRD = `0x${"44".repeat(20)}`;
const LOAD_FAILED = /Bridge to Sui couldn’t load\./;

type Connects = Array<Parameters<PrivySourceWallets["connectWallet"]>[0]>;

/** One of Privy's connected EVM wallets, on Base. `left` records the wallets Privy was asked to disconnect. */
function evmWallet(name: string, address: string, connectedAt: number, left: string[] = [], walletClientType = name.toLowerCase()) {
  const switchChain: EvmWallet["switchChain"] = async () => undefined;
  return {
    address,
    chainId: "eip155:8453",
    walletClientType,
    connectedAt,
    meta: { name },
    disconnect: () => void left.push(name),
    switchChain,
    getEthereumProvider: async (): Promise<Eip1193> => ({ request: async ({ method }) => method === "eth_chainId" ? "0x2105" : null }),
  };
}

function privyWallets(evm: ReturnType<typeof evmWallet>[], connectWallet: PrivySourceWallets["connectWallet"]): PrivySourceWallets {
  return {
    evm: evm as unknown as PrivySourceWallets["evm"],
    solana: [],
    connectWallet,
    signSolanaMessage: async () => { throw new Error("not used"); },
    signSolanaTransaction: async () => { throw new Error("not used"); },
  };
}

/** Privy's connected wallets as the runtime publishes them: one EVM wallet on Base, or none. */
function sourceWallets(connects: Connects, evm: boolean): PrivySourceWallets {
  return privyWallets(evm ? [evmWallet("MetaMask", SOURCE, 1)] : [], (options) => void connects.push(options));
}

/**
 * The page as `PrivySessionProvider` builds it: a session context and no
 * Privy provider anywhere above the card, which is the real `BridgeCard`
 * behind `BridgeScreen`'s lazy import.
 */
async function mount(load: () => Promise<PrivyRuntime>, reverseEnabled = false, signedIn = !reverseEnabled, getAccessToken?: () => Promise<string>, inSheet = false) {
  const container = dom.document.createElement("div");
  // Menus draw into the Blast UI root.
  container.setAttribute("data-blast-ui", "");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const store = new PrivySourceWalletsStore();
  const session: PrivySession = privySessionValue(null, false, load, () => () => undefined);
  const client = createTestQueryClient();
  const screen = <BridgeScreen blastAddress={BLAST} onSignIn={() => undefined} reverseEnabled={reverseEnabled} signedIn={signedIn} />;
  const render = (open: boolean) => act(async () => root.render(withQueryClient(client,
    <PrivySessionContext value={session}>
      <PrivySourceWalletsContext value={store}>
        {inSheet
          ? <Sheet labelledBy="bridge-title" onRequestClose={() => undefined} open={open}>{screen}</Sheet>
          : getAccessToken ? <SocialViewerProvider signedIn={signedIn} getAccessToken={getAccessToken} sessionIdentity="wallet">{screen}</SocialViewerProvider> : screen}
      </PrivySourceWalletsContext>
    </PrivySessionContext>,
  )));
  await render(true);
  return {
    store,
    sheet: render,
    text: () => container.textContent ?? "",
    amountInput: () => container.querySelector<HTMLInputElement>("input[inputmode=decimal]"),
    primary: () => container.querySelector<HTMLButtonElement>('button[id$="-go"]'),
    chain: () => container.querySelector<HTMLButtonElement>("[aria-label='From Base. Change chain']")!,
    loading: () => container.querySelector("[aria-label='Loading Bridge to Sui']") !== null,
    failureCode: () => container.querySelector("[role=alert] [data-diagnostic]")?.getAttribute("data-diagnostic")?.trim() ?? null,
    wallet: () => container.querySelector<HTMLButtonElement>("button[aria-label$='Change wallet']"),
    button: (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`),
    enterAmount: async (value: string) => act(async () => {
      const input = container.querySelector("input")!;
      setInputValue(input, value);
      input.dispatchEvent(testEvent("input"));
    }),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("the card renders with no Privy provider above: skeleton until the runtime publishes wallets, then the form", async () => {
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args);
  let loads = 0;
  const card = await mount(() => {
    loads += 1;
    return new Promise(() => undefined);
  });
  try {
    await waitFor(() => card.loading(), "the skeleton while Privy starts");
    assert.ok(loads > 0, "opening Bridge starts Privy");
    assert.ok(card.store.wanted(), "the open card asks the runtime for Privy's wallets");
    assert.doesNotMatch(card.text(), LOAD_FAILED, "no load failure before Privy is ready");

    const connects: Connects = [];
    await act(async () => card.store.publish(sourceWallets(connects, false)));
    const connect = await waitFor(() => card.primary()?.textContent === "Connect Base wallet" && card.primary(), "the form asks for a source wallet");
    assert.ok(card.chain().compareDocumentPosition(connect) & Node.DOCUMENT_POSITION_FOLLOWING, "connect follows the source chain");
    await act(async () => connect.click());
    assert.deepEqual(connects, [{
      description: "Choose a wallet to send from Base.",
      walletChainType: "ethereum-only",
      walletList: ["detected_ethereum_wallets", "metamask", "coinbase_wallet", "rainbow", "wallet_connect_qr"],
    }], "connect opens Privy's EVM picker");

    await act(async () => card.store.publish(sourceWallets(connects, true)));
    await waitFor(() => card.primary()?.textContent === "Enter an amount", "the connected wallet is the source");
    assert.deepEqual(errors, [], "nothing failed while rendering");
    assert.equal(card.button("Switch to Sui to Base"), null, "ordinary Bridge has no reverse direction");
    await card.unmount();
    assert.ok(!card.store.wanted(), "a closed card stops the runtime's wallet hooks");
  } finally {
    console.error = original;
    await card.unmount();
  }
});

test("dev Bridge flips its selected chain and keeps the right wallet type", async () => {
  dom.window.localStorage.clear();
  const card = await mount(() => new Promise(() => undefined), true, true);
  const connects: Connects = [];
  try {
    await act(async () => card.store.publish(sourceWallets(connects, true)));
    const flip = await waitFor(() => card.button("Switch to Sui to Base"), "the dev direction switch");
    flip.focus();
    await act(async () => flip.click());
    assert.equal(dom.document.activeElement, card.button("Switch to Base to Sui"), "keyboard focus follows the flip control");
    assert.match(card.text(), /You send on Sui/);
    assert.ok(card.button("To Base. Change chain"));
    assert.match(card.wallet()?.getAttribute("aria-label") ?? "", /MetaMask/);
    assert.ok(card.button("0x1111…1111. Copy Base wallet address"));
    await act(async () => card.button("To Base. Change chain")!.click());
    const solana = await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((option) => option.textContent === "Solana"), "the Solana chain option");
    await act(async () => solana.click());
    assert.ok(card.button("To Solana. Change chain"));
    assert.equal(card.wallet(), null);
    await act(async () => card.button("Switch to Solana to Sui")!.click());
    assert.ok(card.button("From Solana. Change chain"));
    assert.equal(card.wallet(), null);
    assert.equal(card.primary()?.textContent, "Connect Solana wallet");
    await act(async () => card.primary()?.click());
    assert.deepEqual(connects, [{
      description: "Choose a wallet to send from Solana.",
      walletChainType: "solana-only",
      walletList: ["detected_solana_wallets", "phantom", "solflare", "backpack", "jupiter", "wallet_connect_qr_solana"],
    }]);
  } finally {
    await card.unmount();
  }
});

test("Sui to Base shows a quote before connecting and above the Sui balance, while send stays blocked", async (t) => {
  const { quotes, requests } = mockBridgeOutQuote(t);
  const card = await mount(() => new Promise(() => undefined), true, true, async () => "test-token");
  try {
    await act(async () => card.store.publish(sourceWallets([], false)));
    const flip = await waitFor(() => card.button("Switch to Sui to Base"), "the dev direction switch");
    await act(async () => flip.click());
    await card.enterAmount("2500");
    const terms = /Minimum received0\.97025053\sETH/;
    await waitFor(() => terms.test(card.text()), "the Base quote without a wallet");
    assert.match(card.text(), /0\.975125ETHUSDCEstimated on Base/);
    assert.match(card.text(), /SUI to USDC slippage1%Mayan slippage0\.5%/);
    const description = card.primary()?.getAttribute("aria-describedby");
    const quote = description ? dom.document.getElementById(description)?.querySelector("[role=status]") : null;
    assert.ok(quote);
    assert.match(quote.textContent ?? "", /Refund if transfer failsAfter feesOn BaseAt least 1,611\.342662\sUSDC/);
    assert.deepEqual(Array.from(quote.querySelectorAll("img"), (img) => img.getAttribute("src")), [
      "/blast-ui/chains/ethereum.svg", "/blast-ui/coins/usdc.svg",
    ]);
    assert.match(card.text(), /Balance 1 SUI/);
    const amount = card.amountInput()!;
    const shortfall = dom.document.getElementById(amount.getAttribute("aria-describedby")!);
    assert.equal(shortfall?.textContent, "Not enough SUI.", "the button asks for a wallet first, so the amount says it");
    assert.equal(shortfall?.getAttribute("role"), "status");
    assert.equal(card.primary()?.textContent, "Connect Base wallet");
    assert.equal(quotes[0]?.destinationAddress, undefined);

    await card.enterAmount("1");
    assert.doesNotMatch(card.text(), /Not enough SUI/);
    await card.enterAmount("2500");
    assert.match(card.text(), /Not enough SUI\./, "the warning is independent of a settled quote");

    await act(async () => card.store.publish(sourceWallets([], true)));
    await waitFor(() => terms.test(card.text()) && card.primary()?.textContent === "Not enough SUI", "the quote, and the shortfall on the button");
    assert.equal(quotes.at(-1)?.destinationAddress, SOURCE);
    assert.doesNotMatch(card.text(), /Not enough SUI\./, "said once");
    assert.equal(amount.getAttribute("aria-describedby"), card.primary()?.id);
    const quoteCount = quotes.length;
    for (const invalid of ["1e-3", "-0.01"]) {
      await card.enterAmount(invalid);
      assert.equal(card.amountInput()?.value, invalid);
      assert.equal(card.amountInput()?.getAttribute("aria-invalid"), "true");
      assert.equal(card.primary()?.textContent, "Check the amount");
      assert.doesNotMatch(card.text(), terms);
    }
    await act(async () => card.primary()?.click());
    assert.equal(dom.document.activeElement, amount, "a press leads to the amount");
    assert.equal(quotes.length, quoteCount);

    await act(async () => card.store.publish(sourceWallets([], false)));
    assert.equal(card.primary()?.textContent, "Connect Base wallet");
    assert.equal(card.amountInput()?.disabled, false);
    assert.equal(requests.some((request) => request.startsWith("POST ") && request.includes("mayan-bridge-out")), false);
  } finally {
    await card.unmount();
  }
});


type Card = Awaited<ReturnType<typeof mount>>;

async function selectChain(card: Card, side: "From" | "To", before: string, after: string) {
  await act(async () => card.button(`${side} ${before}. Change chain`)!.click());
  const option = await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((item) => item.textContent === after), after);
  await act(async () => option.click());
}

type NetworkWalletOptions = Readonly<{
  name?: string;
  beforeSwitch?: () => Promise<void>;
  replaceProvider?: boolean;
  sign?: string;
}>;

function networkWallet(initial: number, options: NetworkWalletOptions = {}) {
  const left: string[] = [];
  const steps: string[] = [];
  let active = initial;
  const subscriptions = new Set<(chainId: unknown) => void>();
  function provider(): Eip1193 {
    const listeners = new Set<(chainId: unknown) => void>();
    return {
      on: (_event, listener) => { listeners.add(listener); subscriptions.add(listener); },
      removeListener: (_event, listener) => { listeners.delete(listener); subscriptions.delete(listener); },
      request: async ({ method }) => {
        if (method === "eth_chainId") return `0x${active.toString(16)}`;
        if (method === "personal_sign") {
          steps.push(`sign:${active}`);
          return options.sign ?? null;
        }
        throw new Error(`Unexpected wallet request ${method}`);
      },
    };
  }
  let currentProvider = provider();
  const wallet = {
    ...evmWallet(options.name ?? "MetaMask", SOURCE, 1, left),
    chainId: `eip155:${initial}`, // Privy's cached value deliberately never updates.
    switchChain: async (next: number) => {
      steps.push(`switch:${next}`);
      await options.beforeSwitch?.();
      active = next;
      if (options.replaceProvider) currentProvider = provider();
    },
    getEthereumProvider: async () => currentProvider,
  };
  return {
    wallet, left, steps, subscriptions,
    setNetwork: (next: number) => {
      active = next;
      for (const changed of subscriptions) changed(`0x${next.toString(16)}`);
    },
  };
}

for (const side of ["From", "To"] as const) {
  test(`${side} chain selection switches the connected wallet across every supported EVM network`, async () => {
    dom.window.localStorage.clear();
    const source = networkWallet(MAYAN_BRIDGE_NETWORKS.base.chainId);
    const card = await mount(() => new Promise(() => undefined), true, true);
    try {
      await act(async () => card.store.publish(privyWallets([source.wallet], () => undefined)));
      const flip = await waitFor(() => card.button("Switch to Sui to Base"), "direction switch");
      if (side === "To") await act(async () => flip.click());
      let before = "Base";
      const expected = [];
      const networks = MAYAN_BRIDGE_NETWORK_IDS.filter((id) => id !== "base" && id !== "solana");
      for (const id of [...networks, "base"] as const) {
        const { label, chainId } = MAYAN_BRIDGE_NETWORKS[id];
        await selectChain(card, side, before, label);
        expected.push(`switch:${chainId}`);
        await waitFor(() => card.primary()?.textContent === "Enter an amount" && !card.primary()?.hasAttribute("aria-busy"), `wallet ready on ${label}`);
        assert.deepEqual(source.steps, expected, `only a network switch was requested for ${label}`);
        assert.match(card.wallet()?.getAttribute("aria-label") ?? "", /MetaMask/);
        before = label;
      }
      await selectChain(card, side, "Base", "Solana");
      assert.equal(card.primary()?.textContent, "Connect Solana wallet");
      assert.deepEqual(source.steps, expected);
      assert.deepEqual(source.left, [], "chain changes preserve the connection");
    } finally {
      await card.unmount();
    }
  });
}

for (const chain of ["base", "ethereum", "polygon", "avalanche"] as const) {
  test(`outbound ${chain} signs on the selected network before requesting a bridge`, async (t) => {
    dom.window.localStorage.clear();
    const { chainId, label, native } = MAYAN_BRIDGE_NETWORKS[chain];
    const source = networkWallet(MAYAN_BRIDGE_NETWORKS.optimism.chainId, { sign: `0x${"ff".repeat(65)}` });
    const { requests } = mockBridgeOutQuote(t, chain, () => source.steps.push("prepare"));
    const card = await mount(() => new Promise(() => undefined), true, true, async () => "test-token");
    try {
      await act(async () => card.store.publish(privyWallets([source.wallet], () => undefined)));
      const flip = await waitFor(() => card.button("Switch to Sui to Base"), "direction switch");
      await act(async () => flip.click());
      if (chain === "base") {
        assert.equal(card.primary()?.textContent, "Switch to Base");
        await selectChain(card, "To", "Base", "Base");
      } else {
        await selectChain(card, "To", "Base", label);
      }
      await waitFor(() => card.primary()?.textContent === "Enter an amount", "the connected wallet is on the selected network");
      assert.deepEqual(source.steps, [`switch:${chainId}`]);
      await card.enterAmount("1");
      await waitFor(() => card.text().includes(`Minimum received0.97025053 ${native}`) &&
        card.primary()?.textContent === "Bridge" && card.primary()?.getAttribute("aria-disabled") !== "true", "the funded quote", 3_000);
      await act(async () => card.primary()?.click());
      await waitFor(() => source.steps.includes("prepare"), "the signed bridge request", 3_000);
      assert.deepEqual(source.steps, [`switch:${chainId}`, `sign:${chainId}`, "prepare"]);
      assert.ok(!requests.some((request) => request.endsWith("/prices")));
      assert.doesNotMatch(dom.document.body.textContent ?? "", /You might lose|Loss unknown/);
      assert.deepEqual(source.left, []);
    } finally {
      await card.unmount();
    }
  });
}

test("a rejected switch leaves the wallet connected, and a replacement provider reports changes", async () => {
  dom.window.localStorage.clear();
  let reject = true;
  const source = networkWallet(MAYAN_BRIDGE_NETWORKS.arbitrum.chainId, { replaceProvider: true, beforeSwitch: async () => {
    if (reject) throw Object.assign(new Error("User rejected the request"), { code: 4001 });
  } });
  const card = await mount(() => new Promise(() => undefined), true, true);
  try {
    await act(async () => card.store.publish(privyWallets([source.wallet], () => undefined)));
    await waitFor(() => card.button("From Base. Change chain"), "the chain picker");
    await selectChain(card, "From", "Base", "Ethereum");
    await waitFor(() => /Switch your wallet to Ethereum/.test(card.text()), "the declined switch is explained");
    assert.equal(card.primary()?.textContent, "Switch to Ethereum");
    assert.match(card.wallet()?.getAttribute("aria-label") ?? "", /MetaMask/);
    reject = false;
    await act(async () => card.primary()?.click());
    await waitFor(() => card.primary()?.textContent === "Enter an amount", "the retry switches without reconnecting");
    assert.equal(source.subscriptions.size, 1, "the old provider listener was removed");
    await act(async () => source.setNetwork(MAYAN_BRIDGE_NETWORKS.optimism.chainId));
    assert.equal(card.primary()?.textContent, "Switch to Ethereum", "an external change immediately blocks Bridge");
    await act(async () => source.setNetwork(MAYAN_BRIDGE_NETWORKS.avalanche.chainId));
    await selectChain(card, "From", "Ethereum", "Avalanche");
    await waitFor(() => card.primary()?.textContent === "Enter an amount", "already on the selected chain");
    assert.deepEqual(source.steps, ["switch:1", "switch:1"], "selecting the wallet's current chain does not request a switch");
    assert.deepEqual(source.left, []);
  } finally {
    await card.unmount();
    assert.equal(source.subscriptions.size, 0);
  }
});

test("a pending switch cannot block a replacement connector or open a signature", async () => {
  dom.window.localStorage.clear();
  const previous = Promise.withResolvers<void>();
  const old = networkWallet(MAYAN_BRIDGE_NETWORKS.optimism.chainId, { beforeSwitch: () => previous.promise });
  const replacement = networkWallet(MAYAN_BRIDGE_NETWORKS.polygon.chainId, { name: "Rabby" });
  const card = await mount(() => new Promise(() => undefined), true, true);
  try {
    await act(async () => card.store.publish(privyWallets([old.wallet], () => undefined)));
    await waitFor(() => card.button("From Base. Change chain"), "the chain picker");
    await selectChain(card, "From", "Base", "Ethereum");
    await waitFor(() => old.steps.length === 1 && card.primary()?.hasAttribute("aria-busy"), "the old switch is pending");
    await act(async () => card.store.publish(privyWallets([replacement.wallet], () => undefined)));
    await waitFor(() => card.primary()?.textContent === "Switch to Ethereum" && !card.primary()?.hasAttribute("aria-busy"), "replacement wallet can switch");
    await act(async () => card.primary()?.click());
    await waitFor(() => card.primary()?.textContent === "Enter an amount", "replacement wallet switched");
    await act(async () => previous.resolve());
    assert.match(card.wallet()?.getAttribute("aria-label") ?? "", /Rabby/);
    assert.equal(old.subscriptions.size, 0, "the replaced wallet's provider listener was removed");
    assert.equal(replacement.subscriptions.size, 1);
    assert.deepEqual(old.steps, ["switch:1"]);
    assert.deepEqual(replacement.steps, ["switch:1"]);
  } finally {
    previous.resolve();
    await card.unmount();
    assert.equal(replacement.subscriptions.size, 0);
  }
});

for (const side of ["From", "To"] as const) {
  test(`the same wallet announced again during a ${side} switch keeps that switch`, async () => {
    dom.window.localStorage.clear();
    const answered = Promise.withResolvers<void>();
    const source = networkWallet(MAYAN_BRIDGE_NETWORKS.optimism.chainId, { beforeSwitch: () => answered.promise });
    const card = await mount(() => new Promise(() => undefined), true, true);
    try {
      await act(async () => card.store.publish(privyWallets([source.wallet], () => undefined)));
      const flip = await waitFor(() => card.button("Switch to Sui to Base"), "direction switch");
      if (side === "To") await act(async () => flip.click());
      await selectChain(card, side, "Base", "Ethereum");
      await waitFor(() => source.steps.length === 1 && card.primary()?.hasAttribute("aria-busy"), "the switch is pending");
      const connected = Promise.withResolvers<void>();
      const again = { ...source.wallet, getEthereumProvider: async () => { await connected.promise; return source.wallet.getEthereumProvider(); } };
      await act(async () => card.store.publish(privyWallets([again], () => undefined)));
      assert.equal(card.primary()?.getAttribute("aria-busy"), "true", "the button still waits for the wallet");
      await act(async () => answered.resolve());
      await waitFor(() => card.primary()?.textContent === "Enter an amount", "the switch counts");
      await act(async () => source.setNetwork(MAYAN_BRIDGE_NETWORKS.optimism.chainId));
      await act(async () => connected.resolve());
      await waitFor(() => card.primary()?.textContent === "Switch to Ethereum", "a change made while the wallet came back counts");
      await act(async () => source.setNetwork(MAYAN_BRIDGE_NETWORKS.ethereum.chainId));
      assert.equal(card.primary()?.textContent, "Enter an amount");
      assert.deepEqual(source.steps, ["switch:1"], "the wallet was asked once");
      assert.equal(source.subscriptions.size, 1);
      await act(async () => source.setNetwork(MAYAN_BRIDGE_NETWORKS.optimism.chainId));
      assert.equal(card.primary()?.textContent, "Switch to Ethereum", "a change made in the wallet still counts");
    } finally {
      answered.resolve();
      await card.unmount();
      assert.equal(source.subscriptions.size, 0);
    }
  });
}

test("a network changed back before a switch is confirmed counts", async () => {
  dom.window.localStorage.clear();
  const confirmed = Promise.withResolvers<void>();
  const source = networkWallet(MAYAN_BRIDGE_NETWORKS.optimism.chainId);
  let switched = false;
  const first = {
    ...source.wallet,
    switchChain: async (next: number) => { await source.wallet.switchChain(next); switched = true; },
    getEthereumProvider: async (): Promise<Eip1193> => switched ? { request: async () => { await confirmed.promise; return "0x1"; } } : source.wallet.getEthereumProvider(),
  };
  const card = await mount(() => new Promise(() => undefined), true, true);
  try {
    await act(async () => card.store.publish(privyWallets([first], () => undefined)));
    await waitFor(() => card.button("From Base. Change chain"), "the chain picker");
    await selectChain(card, "From", "Base", "Ethereum");
    await waitFor(() => switched && card.primary()?.hasAttribute("aria-busy"), "the switch waits for its confirmation");
    await act(async () => card.store.publish(privyWallets([{ ...source.wallet }], () => undefined)));
    await waitFor(() => source.subscriptions.size === 1, "the wallet announced again is listened to");
    await act(async () => source.setNetwork(MAYAN_BRIDGE_NETWORKS.optimism.chainId));
    await act(async () => confirmed.resolve());
    await waitFor(() => !card.primary()?.hasAttribute("aria-busy") && card.primary()?.textContent === "Switch to Ethereum", "the network it is on now");
  } finally {
    confirmed.resolve();
    await card.unmount();
  }
});

test("a first provider that comes late never replaces the one a switch confirmed", async () => {
  dom.window.localStorage.clear();
  const late = Promise.withResolvers<Eip1193>();
  const source = networkWallet(MAYAN_BRIDGE_NETWORKS.optimism.chainId);
  let asked = false;
  const wallet = { ...source.wallet, getEthereumProvider: () => {
    if (asked) return source.wallet.getEthereumProvider();
    asked = true;
    return late.promise;
  } };
  const card = await mount(() => new Promise(() => undefined), true, true);
  try {
    await act(async () => card.store.publish(privyWallets([wallet], () => undefined)));
    await waitFor(() => card.button("From Base. Change chain"), "the chain picker");
    await selectChain(card, "From", "Base", "Ethereum");
    await waitFor(() => card.primary()?.textContent === "Enter an amount", "the switch is confirmed");
    await act(async () => late.resolve({ request: async () => "0xa", on: () => undefined, removeListener: () => undefined }));
    assert.equal(card.primary()?.textContent, "Enter an amount");
    assert.equal(source.subscriptions.size, 1, "the confirmed provider is still listened to");
  } finally {
    await card.unmount();
  }
});

test("closing Bridge during the wallet network read prevents a delayed switch prompt", async () => {
  dom.window.localStorage.clear();
  const source = networkWallet(MAYAN_BRIDGE_NETWORKS.base.chainId);
  const held = Promise.withResolvers<Eip1193>();
  let reads = 0;
  const wallet = {
    ...source.wallet,
    getEthereumProvider: () => ++reads === 1 ? source.wallet.getEthereumProvider() : held.promise,
  };
  const motion = recordAnimations();
  const card = await mount(() => new Promise(() => undefined), true, true, undefined, true);
  try {
    await act(async () => card.store.publish(privyWallets([wallet], () => undefined)));
    await waitFor(() => card.primary()?.textContent === "Enter an amount", "the initial network was read");
    await selectChain(card, "From", "Base", "Ethereum");
    await waitFor(() => reads === 2, "the network read is pending");
    await card.sheet(false);
    assert.ok(card.button("From Ethereum. Change chain"), "the closing card is still mounted");
    await act(async () => held.resolve(await source.wallet.getEthereumProvider()));
    assert.deepEqual(source.steps, [], "closing prevents a late wallet prompt");
  } finally {
    held.resolve(await source.wallet.getEthereumProvider());
    motion.finishAll();
    await card.unmount();
  }
});

test("a transaction-only Solana account is told on the button to use another wallet", async () => {
  const card = await mount(() => new Promise(() => undefined), true, true);
  const address = "11111111111111111111111111111111";
  const wallet = {
    address,
    standardWallet: {
      name: "Solana test wallet",
      features: { "solana:signMessage": {} },
      accounts: [{ address, features: ["solana:signTransaction"] }],
    },
    disconnect: async () => undefined,
  } as unknown as PrivySourceWallets["solana"][number];
  try {
    const sources = sourceWallets([], false);
    await act(async () => card.store.publish({ ...sources, solana: [wallet] }));
    const flip = await waitFor(() => card.button("Switch to Sui to Base"), "the dev direction switch");
    await act(async () => flip.click());
    await act(async () => card.button("To Base. Change chain")!.click());
    const solana = await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((option) => option.textContent === "Solana"), "the Solana chain");
    await act(async () => solana.click());
    assert.equal(card.primary()?.textContent, "Use a wallet that signs messages");
  } finally {
    await card.unmount();
  }
});

test("a Privy start that fails shows the load failure with a retry", async () => {
  const original = console.error;
  console.error = () => undefined;
  const card = await mount(async () => { throw new Error("Privy did not start. Try again."); });
  try {
    await waitFor(() => LOAD_FAILED.test(card.text()), "the load failure");
    assert.equal(card.failureCode(), "Code: bridge_load_failed.");
  } finally {
    console.error = original;
    await card.unmount();
  }
});

test("the person picks which wallet pays, and a disconnected one stays out until they connect it again", async () => {
  dom.window.localStorage.clear();
  dom.window.localStorage.setItem("blast:bridge-wallet:evm", "{not json");
  const left: string[] = [];
  const connects: Connects = [];
  let connected: Parameters<PrivySourceWallets["connectWallet"]>[1] = () => undefined;
  // Privy keeps listing a browser wallet after `disconnect()`, as its docs say of MetaMask and Phantom.
  const listed = privyWallets(
    [evmWallet("Rabby", SECOND, 1, left), evmWallet("MetaMask", SOURCE, 2, left), evmWallet("Privy", `0x${"33".repeat(20)}`, 3, left, "privy")],
    (options, onConnected) => {
      connects.push(options);
      connected = onConnected;
    },
  );
  const open = async () => {
    const card = await mount(() => new Promise(() => undefined));
    await act(async () => card.store.publish(listed));
    await waitFor(() => card.primary(), "the form");
    return card;
  };
  const pays = (card: Awaited<ReturnType<typeof open>>) => card.wallet()?.getAttribute("aria-label")?.split(" ")[0] ?? null;
  const choose = async (card: Awaited<ReturnType<typeof open>>, item: string) => {
    await act(async () => card.wallet()!.click());
    const option = await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("[role^='menuitem']")].find((element) => element.textContent?.startsWith(item)), `${item} in the wallet menu`);
    await act(async () => option.click());
  };

  let card = await open();
  try {
    assert.equal(pays(card), "MetaMask", "the newest connected wallet leads, and never the Privy one");

    await choose(card, "Rabby");
    assert.equal(pays(card), "Rabby");
    await card.unmount();
    card = await open();
    assert.equal(pays(card), "Rabby", "the pick survives reopening");
    await act(async () => card.store.publish({ ...listed, evm: privyWallets([evmWallet("Rabby", THIRD, 1, left), evmWallet("MetaMask", SOURCE, 2, left)], listed.connectWallet).evm }));
    assert.equal(pays(card), "Rabby", "another account in the picked wallet keeps that wallet");

    await choose(card, "Disconnect Rabby");
    assert.deepEqual(left, ["Rabby"]);
    assert.equal(pays(card), "MetaMask");
    await choose(card, "Disconnect MetaMask");
    assert.equal(card.wallet(), null);
    assert.equal(card.primary()?.textContent, "Connect Base wallet");
    await card.unmount();
    card = await open();
    assert.equal(card.primary()?.textContent, "Connect Base wallet", "a disconnected wallet stays out after reopening");

    await act(async () => card.primary()!.click());
    assert.deepEqual(connects, [{
      description: "Choose a wallet to send from Base.",
      walletChainType: "ethereum-only",
      walletList: ["detected_ethereum_wallets", "metamask", "coinbase_wallet", "rainbow", "wallet_connect_qr"],
    }]);
    // A different wallet was disconnected while the picker was open.
    await act(async () => {
      dom.window.localStorage.setItem("blast:bridge-wallet:evm", JSON.stringify({ picked: null, removed: ["MetaMask", "Rabby", "Coinbase"] }));
      dom.window.dispatchEvent(new dom.window.StorageEvent("storage", { key: "blast:bridge-wallet:evm" }));
    });
    await act(async () => connected({ meta: { name: "Rabby" }, address: SECOND } as Parameters<typeof connected>[0]));
    assert.equal(pays(card), "Rabby", "connecting it again brings it back");
    assert.deepEqual(JSON.parse(dom.window.localStorage.getItem("blast:bridge-wallet:evm")!).removed, ["MetaMask", "Coinbase"]);

    // Another tab disconnects Rabby: this card stops paying from it without being reopened.
    await act(async () => {
      dom.window.localStorage.setItem("blast:bridge-wallet:evm", JSON.stringify({ picked: null, removed: ["MetaMask", "Rabby"] }));
      dom.window.dispatchEvent(new dom.window.StorageEvent("storage", { key: "blast:bridge-wallet:evm" }));
      // The remote tab made another choice before React committed our first notification.
      dom.window.localStorage.setItem("blast:bridge-wallet:evm", JSON.stringify({ picked: null, removed: [] }));
    });
    assert.deepEqual(JSON.parse(dom.window.localStorage.getItem("blast:bridge-wallet:evm")!).removed, []);
    assert.equal(pays(card), null);
    assert.equal(card.primary()?.textContent, "Connect Base wallet");
  } finally {
    await card.unmount();
  }
});
