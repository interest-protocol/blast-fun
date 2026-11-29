import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { addresses } from "@mayanfinance/swap-sdk";
import { normalizeStructTag } from "@mysten/sui/utils";

import { MAYAN_BRIDGE_NETWORKS, type MayanBridgeNetwork } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";

import type { PrivyRuntime, PrivySession, PrivySourceWallets } from "#web/components/auth/privy-session.ts";

import { installTestDom, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

import type { Eip1193, EvmWallet } from "./bridge-sdk.ts";

const dom = installTestDom();
Object.defineProperty(navigator, "locks", { configurable: true, value: {
  request: async (_name: string, _options: LockOptions, work: (lock: object) => unknown) => work({}),
} });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { priceQuery } = await import("../prices/price-client.ts");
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
    getEthereumProvider: async (): Promise<Eip1193> => ({ request: async () => null }),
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
async function mount(load: () => Promise<PrivyRuntime>, reverseEnabled = false, signedIn = !reverseEnabled, getAccessToken?: () => Promise<string>) {
  const container = dom.document.createElement("div");
  // Menus draw into the Blast UI root.
  container.setAttribute("data-blast-ui", "");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const store = new PrivySourceWalletsStore();
  const session: PrivySession = privySessionValue(null, false, load, () => () => undefined);
  const client = createTestQueryClient();
  const screen = <BridgeScreen blastAddress={BLAST} onSignIn={() => undefined} reverseEnabled={reverseEnabled} signedIn={signedIn} />;
  await act(async () => root.render(withQueryClient(client,
    <PrivySessionContext value={session}>
      <PrivySourceWalletsContext value={store}>
        {getAccessToken ? <SocialViewerProvider signedIn={signedIn} getAccessToken={getAccessToken} sessionIdentity="wallet">{screen}</SocialViewerProvider> : screen}
      </PrivySourceWalletsContext>
    </PrivySessionContext>,
  )));
  return {
    store,
    client,
    text: () => container.textContent ?? "",
    amountInput: () => container.querySelector<HTMLInputElement>("input[inputmode=decimal]"),
    primary: () => container.querySelector<HTMLButtonElement>("button[data-ui-variant=primary]"),
    chain: () => container.querySelector<HTMLButtonElement>("[aria-label='From Base. Change chain']")!,
    loading: () => container.querySelector("[aria-label='Loading Bridge to Sui']") !== null,
    failureCode: () => container.querySelector("[role=alert] .err-code")?.textContent?.trim() ?? null,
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
    await waitFor(() => card.primary()?.textContent === "Bridge", "the connected wallet is the source");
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

function mockBridgeOutQuote(t: TestContext, chain: MayanBridgeNetwork = "base") {
  const network = MAYAN_BRIDGE_NETWORKS[chain];
  const sui = normalizeStructTag("0x2::sui::SUI");
  const usdc = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
  const pool = `0x${"1".repeat(64)}`;
  const quotes: { amountIn64: string; destinationAddress?: string }[] = [];
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "http://127.0.0.1");
    if (url.href === `${addresses.PRICE_URL}/quote`) {
      assert.equal(init?.method, "POST");
      const body = init?.body;
      assert.ok(typeof body === "string");
      const quote = JSON.parse(body) as (typeof quotes)[number];
      quotes.push(quote);
      return Response.json({ minimumSdkVersion: [1, 0, 0], quotes: [{
        type: "FAST_MCTP", fromChain: "sui", toChain: chain,
        fromToken: { contract: usdc, chainId: 1999, wChainId: 21, decimals: 6 },
        toToken: { contract: `0x${"0".repeat(40)}`, chainId: network.chainId, wChainId: network.wormhole, decimals: network.decimals },
        effectiveAmountIn64: quote.amountIn64, hasAuction: true, deadline64: String(Math.floor(Date.now() / 1000) + 600),
        gasless: false, gasDrop: 0, bridgeFee: 0, slippageBps: 50, fastMctpInputContract: usdc,
        fastMctpInputCurrencyId: "0x75cfbbf8c962d542e99a1d15731e6069f60a00db895407785b15d14f606f2b4a",
        circleMaxFee64: "0", redeemRelayerFee: 1, refundRelayerFee64: "1000000",
        minAmountOut: 0.97025053, minReceivedBaseUnits: "970250530000000000",
      }] });
    }
    if (url.hostname === "api-sui.cetus.zone") {
      const amount = url.searchParams.get("amount");
      const output = "1628628951";
      return Response.json({ code: 200, msg: "", data: {
        request_id: "route", amount_in: amount, amount_out: output, deviation_ratio: "0",
        paths: [{ id: pool, from: sui, target: usdc, provider: "CETUS", direction: true, fee_rate: "0.0025", amount_in: amount, amount_out: output, published_at: pool }],
      } });
    }
    requests.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (url.searchParams.has("balance_coin")) {
      return Response.json({ address: BLAST, coin_type: sui, atoms: "1000000000", as_of_ms: Date.now() });
    }
    return Response.json({}, { status: 401 });
  });
  return { quotes, requests };
}

test("Sui to Base shows a quote before connecting and above the Sui balance, while send stays blocked", async (t) => {
  const { quotes, requests } = mockBridgeOutQuote(t);
  const card = await mount(() => new Promise(() => undefined), true, true, async () => "test-token");
  try {
    await act(async () => card.store.publish(sourceWallets([], false)));
    const flip = await waitFor(() => card.button("Switch to Sui to Base"), "the dev direction switch");
    await act(async () => flip.click());
    await card.enterAmount("2500");
    const terms = /You send2,500\sSUI→Minimum receive0\.97025053\sETHOn Base/;
    await waitFor(() => terms.test(card.text()), "the Base quote without a wallet");
    const description = card.primary()?.getAttribute("aria-describedby");
    const quote = description ? dom.document.getElementById(description)?.querySelector("[role=status]") : null;
    assert.ok(quote);
    assert.match(quote.textContent ?? "", /Refund if the transfer failsAfter feesOn BaseAt least 1,611\.342662\sUSDC/);
    assert.deepEqual(Array.from(quote.querySelectorAll("img"), (img) => img.getAttribute("src")), [
      "/blast-ui/coins/sui.svg", "/blast-ui/chains/ethereum.svg", "/blast-ui/coins/usdc.svg",
    ]);
    assert.match(card.text(), /Balance 1 SUI/);
    const amount = card.amountInput()!;
    const shortfall = dom.document.getElementById(amount.getAttribute("aria-describedby")!);
    assert.equal(shortfall?.textContent, "Not enough SUI to send.");
    assert.equal(shortfall?.getAttribute("role"), "status");
    assert.equal(card.primary()?.textContent, "Connect Base wallet");
    assert.equal(quotes[0]?.destinationAddress, undefined);

    await card.enterAmount("1");
    assert.doesNotMatch(card.text(), /Not enough SUI/);
    await card.enterAmount("2500");
    assert.match(card.text(), /Not enough SUI to send\./, "the warning is independent of a settled quote");

    await act(async () => card.store.publish(sourceWallets([], true)));
    await waitFor(() => terms.test(card.text()) && card.text().includes("Not enough SUI to send."), "the quote and the send-only balance warning");
    assert.equal(quotes.at(-1)?.destinationAddress, SOURCE);
    assert.equal(card.primary()?.getAttribute("aria-disabled"), "true");
    const quoteCount = quotes.length;
    for (const invalid of ["1e-3", "-0.01"]) {
      await card.enterAmount(invalid);
      assert.equal(card.amountInput()?.value, invalid);
      assert.equal(card.amountInput()?.getAttribute("aria-invalid"), "true");
      assert.equal(card.primary()?.getAttribute("aria-disabled"), "true");
      assert.doesNotMatch(card.text(), terms);
    }
    await act(async () => card.primary()?.click());
    assert.equal(quotes.length, quoteCount);

    const motion = recordAnimations();
    await card.enterAmount("1");
    await waitFor(() => card.primary()?.getAttribute("aria-disabled") !== "true", "the funded amount can proceed");
    const sui = normalizeStructTag("0x2::sui::SUI");
    const eth = "0xd0e89b2af5e4910726fbcd8b8dd37bb79b29e5f83f7491bca830e94f7f226d29::eth::ETH";
    for (const [id, price_usd] of [[sui, "10"], [eth, "1"]]) {
      card.client.setQueryData<SocialPriceHistory>(priceQuery({ kind: "coin", id, window: "24h" }).queryKey, {
        presale_id: null,
        coin_type: id,
        tier: "5m",
        from_ms: 0,
        points: [],
        price_usd,
        price_24h_usd: null,
        change_24h_bps: null,
        day_open_usd: null,
        day_open_ms: null,
        price_as_of_ms: Date.now(),
      });
    }
    await act(async () => card.primary()?.click());
    const lossDialog = () => [...dom.document.querySelectorAll("[role=dialog]")].find((dialog) => dialog.textContent?.includes("You might lose"));
    await waitFor(lossDialog, "the loss confirmation opens before preparation", 3_000);
    await act(async () => card.store.publish(sourceWallets([], false)));
    await act(async () => motion.finishAll());
    assert.equal(lossDialog(), undefined);
    assert.equal(card.amountInput()?.disabled, false);
    assert.equal(card.primary()?.textContent, "Connect Base wallet");
    assert.notEqual(card.primary()?.getAttribute("aria-disabled"), "true");
    assert.equal(requests.some((request) => request.startsWith("POST ") && request.includes("mayan-bridge-out")), false);
  } finally {
    await card.unmount();
  }
});


for (const [chain, outcome] of [
  ["base", "switch"], ["ethereum", "switch"], ["polygon", "switch"],
  ["optimism", "already"], ["base", "stay"], ["base", "disconnect"],
] as const) {
  test(`outbound ${chain} wallet confirmation uses the destination network (${outcome})`, async (t) => {
    const { requests } = mockBridgeOutQuote(t, chain);
    const { chainId, label, native } = MAYAN_BRIDGE_NETWORKS[chain];
    let activeChain: number = MAYAN_BRIDGE_NETWORKS.optimism.chainId;
    const order: string[] = [];
    let finishSwitch = () => {};
    const switchPending = new Promise<void>((resolve) => { finishSwitch = resolve; });
    const wallet = {
      ...evmWallet("MetaMask", SOURCE, 1),
      // The connector's cached chain can lag the provider.
      switchChain: async (next: number) => {
        order.push(`switch:${next}`);
        if (outcome === "disconnect") await switchPending;
        if (outcome !== "stay") activeChain = next;
      },
      getEthereumProvider: async () => ({ request: async ({ method }: { method: string }) => {
        order.push(method === "personal_sign" ? `sign:${activeChain}` : method);
        return method === "eth_chainId" ? `0x${activeChain.toString(16)}` : null;
      } }),
    };
    const card = await mount(() => new Promise(() => undefined), true, true, async () => "test-token");
    try {
      await act(async () => card.store.publish(privyWallets([wallet], () => undefined)));
      const flip = await waitFor(() => card.button("Switch to Sui to Base"), "the dev direction switch");
      await act(async () => flip.click());
      if (chain !== "base") {
        await act(async () => card.button("To Base. Change chain")!.click());
        const option = await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((item) => item.textContent === label), label);
        await act(async () => option.click());
      }
      await card.enterAmount("1");
      await waitFor(() => card.text().includes(`Minimum receive0.97025053 ${native}On ${label}`) &&
        card.primary()?.getAttribute("aria-disabled") !== "true", "the funded quote", 3_000);
      await act(async () => card.primary()?.click());
      if (outcome === "disconnect") {
        await waitFor(() => order.includes(`switch:${chainId}`), "the switch is pending", 2_500);
        await act(async () => card.store.publish(sourceWallets([], false)));
        await act(async () => finishSwitch());
        await waitFor(() => card.primary()?.textContent === "Connect Base wallet" && !card.primary()?.hasAttribute("aria-busy"), "the disconnected wallet is released");
      } else {
        await waitFor(() => /Wallet confirmation cancelled|Switch your wallet to/.test(card.text()), "the wallet prompt finishes", 2_500);
      }
      assert.doesNotMatch(card.text(), /Blast can’t price|Loss unknown/);
      assert.deepEqual(order, {
        already: ["eth_chainId", `sign:${chainId}`],
        switch: ["eth_chainId", `switch:${chainId}`, "eth_chainId", `sign:${chainId}`],
        stay: ["eth_chainId", `switch:${chainId}`, "eth_chainId"],
        disconnect: ["eth_chainId", `switch:${chainId}`],
      }[outcome]);
      assert.equal(requests.some((request) => request.startsWith("POST ") && request.includes("mayan-bridge-out")), false);
    } finally {
      finishSwitch();
      await card.unmount();
    }
  });
}

test("a transaction-only Solana account gets an explanation before the Bridge button", async () => {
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
    assert.match(card.text(), /Use a Solana wallet that can sign messages\./);
    assert.equal(card.primary()?.getAttribute("aria-disabled"), "true");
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
