/**
 * The V2 wallet's Bridge tab, live: the V1 card's hooks under the board's markup, with Mayan's price API and
 * explorer answered in-process (shapes from the SDK's own quote type and captured live answers). No request
 * leaves the process, and no bridge is sent: the send pipeline itself is V1's and keeps its own tests.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";

import { addresses, type Quote } from "@mayanfinance/swap-sdk";
import { MAYAN_BRIDGE_NETWORKS } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import { bcs } from "@mysten/sui/bcs";
import { toBase58 } from "@mysten/sui/utils";
import { getWallets, ReadonlyWalletAccount } from "@mysten/wallet-standard";
import { FetchRequest, toUtf8Bytes, toUtf8String } from "ethers";
import type { ReactNode } from "react";

import type { PrivyRuntime, PrivySession, PrivySourceWallets } from "#web/components/auth/privy-session.ts";

import { mockBridgeOutQuote } from "../../../../../test/fixtures/social/bridge/mock-bridge-out.ts";
import { installTestDom, isOff, pressAndType, pressDuring, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { BRIDGE_CHAINS } from "../../bridge/bridge-config.ts";
import { MAYAN_EXPLORER, type Eip1193 } from "../../bridge/bridge-sdk.ts";

const dom = installTestDom("https://dev.blast.fun/");
Object.defineProperty(navigator, "locks", { configurable: true, value: {
  request: async (_name: string, _options: LockOptions, work: (lock: object) => unknown) => work({}),
} });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { PrivySessionContext, PrivySourceWalletsContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { PrivySourceWalletsStore } = await import("#web/components/presale/providers/privy-start.ts");
const { KitDialog, KitDialogPopup } = await import("#web/components/blast-ui/kit/KitDialog.tsx");
const { BridgeProvider } = await import("../../bridge/bridge-context.tsx");
const { SocialViewerProvider } = await import("../../SignInGate.tsx");
const { default: BridgeLive } = await import("./BridgeLive.tsx");

// A live Base ETH to SUI answer captured 2026-11-28 with placeholder addresses (V1's tests use the same file).
function captured(pair: "eth-sui" | "usdc-usdc") {
  return (JSON.parse(readFileSync(new URL(`../../../../../test/fixtures/social/bridge/all-routes-base-${pair}.json`, import.meta.url), "utf8")) as Quote[])[0]!;
}
const ETH_TO_SUI = captured("eth-sui");
const BLAST = `0x${"ab".repeat(32)}`;
const SOURCE = `0x${"11".repeat(20)}`;

type Asked = { quotes: Array<Record<string, unknown>>; paths: string[]; rpc: string[] };
type Answer = Readonly<{ status: number; body: unknown }>;

const quoted = (route = ETH_TO_SUI): Answer => ({ status: 200, body: { quotes: [{ ...route, deadline64: String(Math.floor(Date.now() / 1000) + 3600) }], minimumSdkVersion: [1, 0, 0] } });

/**
 * Mayan, on loopback: the SDK's price API (it calls through cross-fetch, so `addresses.PRICE_URL` points at a local
 * server: POST /quote answers with `quote`, GET /tokens with an empty list) and the explorer (global fetch: no rows by default).
 * Chain RPC reads through ethers are refused and recorded, so nothing reaches a real node.
 */
async function mayan(t: TestContext, quote: () => Answer | Promise<Answer> = quoted, explorer: (url: URL) => unknown = () => ({ data: [] })): Promise<Asked> {
  const asked: Asked = { quotes: [], paths: [], rpc: [] };
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", async () => {
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      asked.paths.push(`${request.method} price${path}`);
      const answer: Answer = request.method === "POST" && path === "/quote"
        ? (asked.quotes.push(JSON.parse(body) as Record<string, unknown>), await quote())
        : path === "/tokens" ? { status: 200, body: { base: [], ethereum: [] } } : { status: 404, body: {} };
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const priceUrl = addresses.PRICE_URL;
  addresses.PRICE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  FetchRequest.registerGetUrl(async (request) => {
    asked.rpc.push(new URL(request.url).host);
    throw new Error("no chain RPC in tests");
  });
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "http://127.0.0.1");
    asked.paths.push(`${init?.method ?? "GET"} ${url.origin}${url.pathname}`);
    if (url.href.startsWith(MAYAN_EXPLORER)) return Response.json(await explorer(url));
    return Response.json({}, { status: 404 });
  });
  t.after(() => {
    addresses.PRICE_URL = priceUrl;
    FetchRequest.registerGetUrl(FetchRequest.createGetUrlFunc());
    server.close();
  });
  return asked;
}

function evmWallet(name: string, address: string, signatures?: string[]) {
  return {
    address, chainId: "eip155:8453", walletClientType: name.toLowerCase(), connectedAt: 1, meta: { name },
    disconnect: () => undefined, switchChain: async () => undefined,
    getEthereumProvider: async (): Promise<Eip1193> => ({ request: async ({ method, params }) => {
      if (method === "personal_sign" && signatures) {
        signatures.push(toUtf8String((params as string[])[0]!));
        return `0x${"ff".repeat(65)}`;
      }
      return method === "eth_chainId" ? "0x2105" : null;
    } }),
  };
}

const SOLANA = "7Np41oeYqPefeNQEHSv1UDhYrehxin3NStELsSKCT4K2";

/** A Solana wallet app that holds `SOLANA` and can sign a message. */
function solanaWallet(name: string) {
  const features = { "solana:signMessage": {} };
  return { address: SOLANA, disconnect: () => undefined, standardWallet: { name, icon: "", features, accounts: [{ address: SOLANA, features: Object.keys(features) }] } };
}

type Connects = Array<Parameters<PrivySourceWallets["connectWallet"]>[0]>;

function wallets(connects: Connects, evm: ReturnType<typeof evmWallet>[], solana: ReturnType<typeof solanaWallet>[] = []): PrivySourceWallets {
  return {
    evm: evm as unknown as PrivySourceWallets["evm"], solana: solana as unknown as PrivySourceWallets["solana"],
    connectWallet: (options) => void connects.push(options),
    signSolanaMessage: async () => { throw new Error("not used"); },
    signSolanaTransaction: async () => { throw new Error("not used"); },
  };
}

/** `dialog`: in an open window, as the wallet shows it, which takes back a focus that is lost. */
async function mount({ signedIn, blast = signedIn ? BLAST : null, evm = [], reverse = false, dialog = false }: Readonly<{ signedIn: boolean; blast?: string | null; reverse?: boolean; evm?: ReturnType<typeof evmWallet>[]; dialog?: boolean }>) {
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const store = new PrivySourceWalletsStore();
  const session: PrivySession = privySessionValue(null, false, () => new Promise<PrivyRuntime>(() => undefined), () => () => undefined);
  const connects: Connects = [];
  const client = createTestQueryClient();
  const inPlace = (live: ReactNode) => dialog ? <KitDialog open><KitDialogPopup aria-label="Wallet">{live}</KitDialogPopup></KitDialog> : live;
  const render = (blastAddress: string | null) => act(async () => root.render(withQueryClient(client,
    <PrivySessionContext value={session}>
      <PrivySourceWalletsContext value={store}>
        <SocialViewerProvider signedIn={signedIn} sessionIdentity="wallet" getAccessToken={async () => "test-token"}>
          <BridgeProvider enabled reverseEnabled={reverse}>
            {inPlace(<BridgeLive blastAddress={blastAddress} onSignIn={() => undefined} signedIn={signedIn} />)}
          </BridgeProvider>
        </SocialViewerProvider>
      </PrivySourceWalletsContext>
    </PrivySessionContext>,
  )));
  await render(blast);
  /** What moves the panel when it changes: the two coins, the button's words and the room above the button. */
  const frame = () => [
    ...[...container.querySelectorAll("[data-ws-opens]")].map((button) => button.getAttribute("aria-label")),
    container.querySelector(".ws-go button")?.textContent,
    container.querySelector(".ws-rt")?.closest("[data-open]")?.getAttribute("data-open"),
  ];
  const opening = frame();
  await act(async () => store.publish(wallets(connects, evm)));
  const q = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T & HTMLElement>(selector);
  const click = async (element: HTMLElement | null) => {
    assert.ok(element);
    await act(async () => element.click());
  };
  const type = async (id: string, value: string) => act(async () => {
    const input = container.querySelector<HTMLInputElement>(`#${id}`);
    assert.ok(input, id);
    setInputValue(input, value);
    input.dispatchEvent(testEvent("input"));
  });
  return {
    client,
    connects,
    frame,
    /** The Blast wallet's address is read. */
    account: render,
    /** The frame before the wallets answered. */
    opening,
    store,
    q,
    click,
    type,
    text: () => container.textContent ?? "",
    primary: () => q<HTMLButtonElement>(".ws-go button"),
    coin: (side: "From" | "Send" | "Get") => q<HTMLButtonElement>(`button[aria-label^='${side} ']`),
    rows: (list: string) => [...container.querySelectorAll<HTMLButtonElement>(`ul[aria-label='${list}'] button`)],
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("signed out, an amount gets Mayan's rate in the board's form: amount, route, time and minimum, with no address sent", async (t) => {
  const asked = await mayan(t);
  const panel = await mount({ signedIn: false });
  try {
    await waitFor(() => panel.coin("From")?.getAttribute("aria-label") === "From USDC on Base. Change", "the board's USDC on Base first");
    // The captured answer is Base ETH to SUI, so pick ETH before asking.
    await panel.click(panel.coin("From"));
    await panel.click(await waitFor(() => panel.rows("Coins on Base").find((row) => row.getAttribute("aria-label") === "ETH on Base"), "Base's ETH row"));
    assert.equal(panel.coin("From")?.getAttribute("aria-label"), "From ETH on Base. Change");
    await panel.type("ws-br-amt", "0.01");
    const out = await waitFor(() => /^24\.7\d+$/.test(panel.q("output")?.textContent ?? "") && panel.q("output"), "the quoted SUI");
    assert.equal(out.hasAttribute("data-zero"), false);
    assert.match(panel.q(".ws-rt")?.textContent ?? "", /Mayan · Fast MCTP~35s/);
    assert.equal(panel.q(".ws-rte")?.textContent, "~35s");
    // The worst case sits on the form, above the button, with no press needed to see it.
    const unit = panel.q(".ws-rows dd img");
    assert.equal(unit?.getAttribute("title"), "SUI");
    await act(async () => { unit?.dispatchEvent(new window.Event("error")); });
    assert.equal(panel.q(".ws-rows dd img"), null);
    assert.equal(panel.q(".ws-rows dd .vh"), null);
    assert.match(panel.q(".ws-rows")?.textContent ?? "", /At least[^0-9]*24\.42\d* SUI/);
    const details = panel.q(".ws-dt");
    assert.ok(details);
    assert.equal(details.getAttribute("aria-expanded"), "false");
    assert.equal(details.querySelectorAll("[data-ui-chevron]").length, 1);
    assert.ok(details.querySelector(".num")?.textContent);
    await panel.click(details);
    assert.equal(details.getAttribute("aria-expanded"), "true");
    assert.equal(details.getAttribute("aria-controls"), panel.q(".ws-q")?.id);
    // Details keeps what the form does not already show.
    assert.match(panel.q(".ws-q")?.textContent ?? "", /Slippage/);
    assert.match(panel.q(".ws-q")?.textContent ?? "", /USDC back on Sui/);
    assert.equal(asked.quotes.length, 1, "one quote for the settled amount");
    assert.equal("swapperAddress" in asked.quotes[0]!, false);
    assert.equal("destinationAddress" in asked.quotes[0]!, false);
    assert.ok(asked.paths.every((path) => path.startsWith("POST price/") || path === "GET price/tokens" || path.includes("explorer-api.mayan.finance")), asked.paths.join());
    assert.deepEqual(asked.rpc, [], "signed out with no wallet, no chain is read");
    assert.equal(panel.q(".sw-flip")?.getAttribute("aria-disabled"), "true", "Sui to Base stays off unless this origin turns it on");
  } finally {
    await panel.unmount();
  }
});

test("inbound: direct USDC has no auction refund", async (t) => {
  await mayan(t, () => quoted(captured("usdc-usdc")));
  const panel = await mount({ signedIn: false });
  t.after(panel.unmount);
  await panel.click(await waitFor(() => panel.coin("Get"), "Sui destination"));
  await panel.click(panel.rows("Coins on Sui")[1]!);
  await panel.type("ws-br-amt", "20");
  await panel.click(await waitFor(() => panel.q(".ws-dt"), "direct USDC details"));
  assert.doesNotMatch(panel.q(".ws-q")?.textContent ?? "", /If it fails|refund|back on Sui/i);
});

test("the pickers show all chains, search narrows, and choosing a chain or coin changes the form", async (t) => {
  await mayan(t);
  const panel = await mount({ signedIn: true });
  try {
    await panel.click(await waitFor(() => panel.coin("From"), "the From coin"));
    const radios = () => panel.q("[role=radiogroup]")?.querySelectorAll("[role=radio]").length ?? 0;
    await waitFor(() => radios() === BRIDGE_CHAINS.length, "all supported chain tiles");
    assert.ok(panel.q("[role=radiogroup]")?.textContent?.includes("HyperEVM"));

    await waitFor(() => panel.rows("Coins on Base").length === 2, "Base's ETH and USDC");
    await panel.type("ws-br-q", "usd");
    assert.deepEqual(panel.rows("Coins on Base").map((row) => row.getAttribute("aria-label")), ["USDC on Base"]);
    await panel.type("ws-br-q", "zzz");
    assert.match(panel.text(), /No coin matches on Base\. Try the ticker\./);
    await panel.type("ws-br-q", "");
    await panel.click(panel.rows("Coins on Base").find((row) => row.getAttribute("aria-label") === "USDC on Base")!);
    assert.equal(panel.coin("From")?.getAttribute("aria-label"), "From USDC on Base. Change");

    await panel.click(panel.coin("From"));
    const ethereum = await waitFor(() => [...panel.q("[role=radiogroup]")!.querySelectorAll<HTMLElement>("[role=radio]")].find((radio) => radio.textContent?.endsWith("Ethereum")), "the Ethereum tile");
    await panel.click(ethereum);
    await panel.click(panel.q("button[aria-label=Back]"));
    assert.match(panel.coin("From")?.getAttribute("aria-label") ?? "", / on Ethereum\. Change$/);

    await panel.click(panel.coin("Get"));
    assert.deepEqual(panel.rows("Coins on Sui").map((row) => row.getAttribute("aria-label")), ["SUI on Sui", "USDC on Sui"]);
    await panel.click(panel.rows("Coins on Sui")[1]!);
    assert.equal(panel.coin("Get")?.getAttribute("aria-label"), "Get USDC on Sui. Change");
  } finally {
    await panel.unmount();
  }
});

test("what is typed right after a coin is picked is the amount, on both sides and both ways", async (t) => {
  await mayan(t);
  const panel = await mount({ signedIn: true, reverse: true, dialog: true });
  t.after(panel.unmount);
  const pick = async (side: "From" | "Send" | "Get", list: string, text: string) => {
    await panel.click(await waitFor(() => panel.coin(side), side));
    await pressAndType(await waitFor(() => panel.rows(list)[0], list), text);
    assert.equal(panel.q<HTMLInputElement>("#ws-br-amt")?.value, text);
  };
  await pick("From", "Coins on Base", "1");
  await pick("Get", "Coins on Sui", "2");
  await panel.click(panel.q(".sw-flip"));
  await pick("Send", "Coins on Sui", "3");
  await pick("Get", "Coins on Base", "4");
});

test("Connect opens Privy's EVM picker on the first click and shows the chosen wallet on From", async (t) => {
  await mayan(t);
  const panel = await mount({ signedIn: true });
  try {
    await waitFor(() => panel.primary()?.textContent === "Connect Base wallet", "the connect button");
    await panel.click(panel.primary());
    assert.equal(panel.rows("Wallets").length, 0);
    assert.equal(panel.connects.length, 1);
    const asked = panel.connects[0];
    assert.ok(asked && "walletChainType" in asked);
    assert.equal(asked.walletChainType, "ethereum-only");

    await act(async () => panel.store.publish(wallets(panel.connects, [evmWallet("MetaMask", SOURCE)])));
    await waitFor(() => panel.text().includes("MetaMask · 0x1111…1111"), "the source wallet on From");
    await panel.click(panel.primary());
    assert.equal(panel.rows("Wallets").length, 0, "with a wallet the button no longer opens the list");
  } finally {
    await panel.unmount();
  }
});

test("Connect opens the EVM recipient picker directly and cancellation leaves the destination selected", async (t) => {
  await mayan(t);
  const panel = await mount({ signedIn: true, reverse: true });
  t.after(panel.unmount);
  await panel.click(await waitFor(() => panel.q(".sw-flip"), "outbound"));
  await waitFor(() => panel.primary()?.textContent === "Connect Base wallet", "Base connection");
  await panel.click(panel.primary());
  assert.equal(panel.connects.length, 1);
  const options = panel.connects[0]!;
  assert.ok("walletChainType" in options && options.walletChainType === "ethereum-only");
  assert.match(String(options.description), /receive on Base/);
  assert.equal(panel.rows("Wallets").length, 0);
  assert.equal(panel.primary()?.textContent, "Connect Base wallet");
});

for (const outbound of [false, true]) {
  test(`Connect opens Solana directly for the ${outbound ? "recipient" : "sender"} and keeps the form on cancel`, async (t) => {
    await mayan(t);
    const panel = await mount({ signedIn: true, reverse: true });
    t.after(panel.unmount);
    if (outbound) await panel.click(await waitFor(() => panel.q(".sw-flip"), "outbound"));
    await panel.click(await waitFor(() => panel.coin(outbound ? "Get" : "From"), "external coin"));
    const solana = await waitFor(() => [...panel.q("[role=radiogroup]")!.querySelectorAll<HTMLElement>("[role=radio]")].find((tile) => tile.textContent?.endsWith("Solana")), "Solana tile");
    await panel.click(solana);
    await panel.click(panel.q("button[aria-label=Back]"));
    await waitFor(() => panel.primary()?.textContent === "Connect Solana wallet", "Solana connection");
    await panel.click(panel.primary());
    assert.equal(panel.connects.length, 1);
    const options = panel.connects[0]!;
    assert.ok("walletChainType" in options && options.walletChainType === "solana-only");
    assert.match(String(options.description ?? ""), outbound ? /receive on Solana/ : /send from Solana/);
    assert.equal(panel.rows("Wallets").length, 0);
    assert.equal(panel.primary()?.textContent, "Connect Solana wallet");
  });
}

test("Mayan's refusal reads as one plain line, with its code on a quieter line below", async (t) => {
  const asked = await mayan(t, () => ({ status: 400, body: { code: "AMOUNT_TOO_SMALL", message: "Amount too small" } }));
  const panel = await mount({ signedIn: false });
  try {
    await panel.type("ws-br-amt", "0.0001");
    const line = await waitFor(() => (panel.q("#ws-br-line[data-err=true]")?.textContent ? panel.q("#ws-br-line") : null), "the error line");
    assert.match(line.querySelector("[data-diagnostic]")?.getAttribute("data-diagnostic") ?? "", /Code: \w+\./);
    assert.equal(panel.q("output")?.textContent, "0");
    assert.ok(asked.quotes.length >= 1);
  } finally {
    await panel.unmount();
  }
});

/** The captured answer is Base ETH to SUI. */
async function payWithEth(panel: Awaited<ReturnType<typeof mount>>) {
  await panel.click(await waitFor(() => panel.coin("From"), "the coin to send"));
  await panel.click(await waitFor(() => panel.rows("Coins on Base").find((row) => row.getAttribute("aria-label") === "ETH on Base"), "Base's ETH row"));
}

/** Base answers every wallet with this much ETH. */
function baseBalance(wei: bigint) {
  FetchRequest.registerGetUrl(async (request) => {
    const asked = JSON.parse(toUtf8String(request.body!)) as { id: number; method: string } | { id: number; method: string }[];
    const answer = ({ id, method }: { id: number; method: string }) => ({ jsonrpc: "2.0", id, result: method === "eth_getBalance" ? `0x${wei.toString(16)}` : "0x2105" });
    const body = toUtf8Bytes(JSON.stringify(Array.isArray(asked) ? asked.map(answer) : answer(asked)));
    return { statusCode: 200, statusMessage: "OK", headers: { "content-type": "application/json" }, body };
  });
}

/** The captured answer, worth this much SUI at least, for this much ETH. */
const suiRoute = (minimum: number, wei = "10000000000000000") => ({
  ...ETH_TO_SUI, effectiveAmountIn64: wei, minAmountOut: minimum, minAmountOutBaseUnits: String(minimum * 1e9), minReceived: minimum,
});

test("inbound: a changed amount never keeps the minimum, fee, rate or refund of the one before", async (t) => {
  let asked = 0;
  await mayan(t, () => quoted(++asked === 1 ? ETH_TO_SUI : { ...suiRoute(20, "20000000000000000"), slippageBps: 100 }));
  const panel = await mount({ signedIn: false });
  t.after(panel.unmount);
  await payWithEth(panel);
  const rows = () => panel.q(".ws-rows")!;
  await panel.type("ws-br-amt", "0.01");
  await waitFor(() => /24\.42/.test(rows().textContent ?? ""), "the first quote");
  await panel.click(panel.q(".ws-dt"));
  const before = { rate: panel.q(".ws-dt .num")!.textContent, slippage: panel.q(".ws-q")!.textContent };
  assert.match(before.rate!, /ETH/);
  await panel.type("ws-br-amt", "0.02");
  const shown = (element: Element) => { const copy = element.cloneNode(true) as Element; for (const place of copy.querySelectorAll('[aria-hidden="true"]')) place.remove(); return copy.textContent ?? ""; };
  assert.equal(panel.q("output")?.textContent, "…");
  assert.equal(rows().getAttribute("aria-label"), "Getting the rate");
  assert.equal(shown(rows()), "At leastFee", "neither figure of the first amount");
  assert.doesNotMatch(shown(panel.q(".ws-dt")!), /\d/, "nor its rate");
  assert.equal(shown(panel.q(".ws-q")!), "SlippageIf it fails", "nor its other terms; the open rows keep their places");
  await waitFor(() => /20 SUI/.test(rows().textContent ?? ""), "the quote for the new amount");
  assert.match(shown(panel.q(".ws-q")!), /1%/);
});

test("inbound: a network that did not change keeps no figure of an earlier amount", async (t) => {
  let answers = 0;
  await mayan(t, () => quoted(++answers === 1 ? suiRoute(24) : suiRoute(20, "20000000000000000")));
  baseBalance(10n ** 18n);
  const elsewhere = { ...evmWallet("MetaMask", SOURCE), chainId: "eip155:1", switchChain: async () => { throw new Error("declined"); },
    getEthereumProvider: async (): Promise<Eip1193> => ({ request: async ({ method }) => method === "eth_chainId" ? "0x1" : null }) };
  const panel = await mount({ signedIn: true, evm: [elsewhere] });
  t.after(panel.unmount);
  await payWithEth(panel);
  await panel.type("ws-br-amt", "0.01");
  await waitFor(() => /24 SUI/.test(panel.q(".ws-rows")?.textContent ?? "") && panel.primary()?.textContent === "Switch to Base", "the first amount");
  await panel.click(panel.primary());
  await waitFor(() => panel.q("#ws-br-line")?.getAttribute("data-err") === "true", "the network error");
  await panel.type("ws-br-amt", "0.02");
  assert.doesNotMatch(panel.text(), /24 SUI/);
  assert.equal(panel.q(".ws-rtn")?.textContent, "Mayan", "the route of the earlier amount");
  assert.ok(panel.q(".ws-rte") === null, "its arrival time");
  await waitFor(() => /20 SUI/.test(panel.q(".ws-rows")?.textContent ?? ""), "the figures of the new amount");
});

test("inbound: a moved rate never outlives its amount, and never hides a failure or an unsettled send", async (t) => {
  let answer = quoted(suiRoute(24));
  await mayan(t, () => answer);
  baseBalance(10n ** 18n);
  t.after(() => window.localStorage.clear());
  const panel = await mount({ signedIn: true, evm: [evmWallet("MetaMask", SOURCE)] });
  t.after(panel.unmount);
  await payWithEth(panel);
  const says = (words: string) => waitFor(() => panel.primary()?.textContent === words, words);
  const line = () => panel.q("#ws-br-line")?.textContent ?? "";
  await panel.type("ws-br-amt", "0.01");
  await waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()), "a ready button");
  answer = quoted(suiRoute(23));
  await panel.click(panel.primary());
  await says("Bridge at new rate");
  assert.match(line(), /Rate moved\. .*23 SUI/);

  answer = { status: 500, body: {} };
  await panel.click(panel.primary());
  await says("Try again");
  assert.doesNotMatch(line(), /Rate moved/);
  assert.ok(panel.q("#ws-br-line [data-diagnostic]"), "the failure keeps its code");

  answer = quoted(suiRoute(23));
  await panel.click(panel.primary());
  await waitFor(() => /Rate moved/.test(line()), "the moved rate again");
  await panel.type("ws-br-amt", "0.02");
  assert.doesNotMatch(line(), /Rate moved/, "the minimum of another amount");

  await panel.type("ws-br-amt", "0.01");
  await waitFor(() => /Rate moved/.test(line()), "the first amount, still to review");
  await act(async () => {
    window.localStorage.setItem(`blast:evm-bridge-submission:${SOURCE}`, `base:${Date.now()}`);
    window.dispatchEvent(new window.StorageEvent("storage", { key: `blast:evm-bridge-submission:${SOURCE}` }));
  });
  await says("I checked, start over");
  assert.match(line(), /Base/);
  assert.ok(panel.q("#ws-br-line [data-diagnostic*=bridge_send_unconfirmed]"));
});

test("inbound: an earlier send that is not settled is told before a short balance", async (t) => {
  await mayan(t);
  baseBalance(1n);
  const panel = await mount({ signedIn: true, evm: [evmWallet("MetaMask", SOURCE)] });
  t.after(panel.unmount);
  await payWithEth(panel);
  await panel.type("ws-br-amt", "0.01");
  await waitFor(() => panel.primary()?.textContent === "Not enough ETH", "a short balance");
  await act(async () => {
    window.localStorage.setItem(`blast:evm-bridge-submission:${SOURCE}`, `base:${Date.now()}`);
    window.dispatchEvent(new window.StorageEvent("storage", { key: `blast:evm-bridge-submission:${SOURCE}` }));
  });
  t.after(() => window.localStorage.clear());
  await waitFor(() => panel.primary()?.textContent === "I checked, start over", "the held send");
  assert.match(panel.q("#ws-br-line")?.textContent ?? "", /Base/);
  assert.ok(panel.q(".ws-rows") === null, "no terms for a trade that cannot be made yet");
});

/** Neither coin opens its picker. */
async function assertCoinsHeld(panel: Awaited<ReturnType<typeof mount>>, coins: readonly ("From" | "Send" | "Get")[]) {
  for (const side of coins) {
    assert.equal(panel.coin(side)?.getAttribute("aria-disabled"), "true", `${side} is held`);
    await panel.click(panel.coin(side));
    assert.ok(panel.q("#ws-br-amt"), "still the form");
  }
}

test("inbound: the coins stay as pressed until the press is over", async (t) => {
  let answer: () => Answer | Promise<Answer> = () => quoted(suiRoute(24));
  await mayan(t, () => answer());
  baseBalance(10n ** 18n);
  const panel = await mount({ signedIn: true, evm: [evmWallet("MetaMask", SOURCE)] });
  t.after(panel.unmount);
  await payWithEth(panel);
  await panel.type("ws-br-amt", "0.01");
  await waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()), "a ready button");
  const late = Promise.withResolvers<Answer>();
  answer = () => late.promise;
  await panel.click(panel.primary());
  await waitFor(() => isOff(panel.primary()), "the press preparing");
  await assertCoinsHeld(panel, ["From", "Get"]);
  late.resolve({ status: 500, body: {} });
  await waitFor(() => panel.primary()?.textContent === "Try again", "the press is over");
  await panel.click(panel.coin("Get"));
  await waitFor(() => !panel.q("#ws-br-amt"), "the picker opens again");
});

async function outbound(t: TestContext, options: Parameters<typeof mockBridgeOutQuote>[3], chain: Parameters<typeof mockBridgeOutQuote>[1] = "base") {
  const signatures: string[] = [];
  const asked = mockBridgeOutQuote(t, chain, undefined, options);
  FetchRequest.registerGetUrl(async () => { throw new Error("no chain RPC in tests"); });
  t.after(() => FetchRequest.registerGetUrl(FetchRequest.createGetUrlFunc()));
  const panel = await mount({ signedIn: true, reverse: true, evm: [evmWallet("MetaMask", SOURCE, signatures)] });
  t.after(panel.unmount);
  // These quotes pay out the network's own coin.
  await payWithEth(panel);
  await panel.click(await waitFor(() => panel.q(".sw-flip"), "flip to outbound"));
  return { panel, signatures, ...asked };
}

const rates = (...quotes: object[]) => Response.json({ minimumSdkVersion: [1, 0, 0], quotes });

for (const [reason, badQuote] of [
  ["invalid estimate", (route: object) => rates({ ...route, expectedAmountOut: -1 })],
  ["missing estimate", (route: object) => rates({ ...route, expectedAmountOut: undefined })],
  ["estimate below minimum", (route: object) => rates({ ...route, expectedAmountOut: 0.1 })],
  ["unavailable provider", () => Response.json({}, { status: 503 })],
] as const) {
  test(`outbound: ${reason} offers a fresh quote without a wallet prompt`, async (t) => {
    let retry = false;
    const { panel, signatures, quotes } = await outbound(t, { quote: (route) => retry ? rates(route) : badQuote(route) });
    await panel.type("ws-br-amt", "1");
    await waitFor(() => panel.primary()?.textContent === "Try again", "quote retry");
    assert.match(panel.text(), /Incomplete rate|Couldn’t load the rate/);
    assert.equal(panel.q("output")?.textContent, "—");
    assert.equal(panel.q(".ws-dt"), null);
    retry = true;
    await panel.click(panel.primary());
    await waitFor(() => panel.q(".ws-dt"), "complete replacement quote");
    assert.equal(quotes.length, 2);
    assert.deepEqual(signatures, []);
    assert.equal(panel.primary()?.textContent, "Bridge");
  });
}

test("outbound: a minimum is distinct from a missing route or provider failure", async (t) => {
  const { panel, signatures } = await outbound(t, {
    quote: () => Response.json({ code: "AMOUNT_TOO_SMALL", data: { minAmountIn: 2.5 } }, { status: 400 }),
  });
  await panel.type("ws-br-amt", "1");
  await waitFor(() => panel.text().includes("2.5 USDC. Increase the amount."), "USDC bridge minimum");
  assert.equal(panel.primary()?.textContent, "Change the amount or the coin");
  assert.deepEqual(signatures, []);
});

test("outbound: no route explains how to recover and blocks signing", async (t) => {
  const { panel, signatures } = await outbound(t, { quote: () => rates() });
  await panel.type("ws-br-amt", "1");
  await waitFor(() => panel.text().includes("Try a different amount."), "no route guidance");
  assert.match(panel.q("#ws-br-line [data-diagnostic]")?.getAttribute("data-diagnostic") ?? "", /bridge_no_route/);
  await panel.click(panel.primary());
  await waitFor(() => dom.document.activeElement === panel.q("#ws-br-amt"), "a press leads to the amount");
  assert.deepEqual(signatures, []);
});

for (const expectedAmountOut of [undefined, -1, 0.1]) {
  test(`outbound: the auction refunds on Base and a reprice of ${expectedAmountOut} cannot prompt again`, async (t) => {
    const { panel, signatures } = await outbound(t, {
      prepare: () => Response.json({ status: "rate_changed", display: expectedAmountOut === undefined ? undefined : { expectedAmountOut, slippageBps: 50 }, approval: {
        minimumOut: "950000000000000000", minimumRefundUsdc: "1600000000", maximumRefundFeeUsdc: "1000000",
      } }),
    });
    await panel.type("ws-br-amt", "1");
    await panel.click(await waitFor(() => panel.q(".ws-dt"), "auction details"));
    assert.equal(panel.q(".ws-rtn")?.textContent, "Mayan · Fast MCTP");
    assert.match(panel.q(".ws-q")?.textContent ?? "", /At least 1611\.342662 USDC on Base after fees/);
    await panel.click(panel.primary());
    await waitFor(() => panel.primary()?.textContent === "Try again", "incomplete repricing");
    assert.equal(panel.q(".ws-dt"), null);
    await panel.click(panel.primary());
    await waitFor(() => panel.q(".ws-dt"), "refreshed rate");
    assert.equal(signatures.length, 1);
  });
}

test("outbound: a press does nothing when the amount changed before it lifted", async (t) => {
  const { panel, signatures } = await outbound(t, {});
  const ready = () => waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()) && panel.q(".ws-dt"), "a ready button");
  await panel.type("ws-br-amt", "0.5");
  await ready();
  await pressDuring(panel.primary()!, async () => {
    await panel.type("ws-br-amt", "0.6");
    await ready();
  });
  assert.deepEqual(signatures, []);
  await panel.click(panel.primary());
  await waitFor(() => signatures.length === 1, "the next press asks for what is on screen");
});

test("outbound: another app with the same address is never asked for a press that began on the first", async (t) => {
  const { panel } = await outbound(t, {}, "solana");
  const asked: string[] = [];
  const connect = (name: string) => act(async () => panel.store.publish({
    ...wallets(panel.connects, [], [solanaWallet(name)]),
    signSolanaMessage: async ({ wallet }) => { asked.push(wallet.standardWallet.name); throw new Error("declined"); },
  }));
  const ready = () => waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()) && panel.q(".ws-dt"), "a ready button");
  await connect("Phantom");
  await panel.click(panel.coin("Get"));
  await panel.click(await waitFor(() => [...dom.document.querySelectorAll<HTMLElement>("button")].find((button) => button.textContent === "Solana"), "Solana"));
  await panel.click(await waitFor(() => panel.rows("Coins on Solana")[0], "a coin on Solana"));
  await panel.type("ws-br-amt", "0.5");
  await ready();
  await pressDuring(panel.primary()!, async () => { await connect("Solflare"); await ready(); });
  assert.deepEqual(asked, []);
  await panel.click(panel.primary());
  await waitFor(() => asked.length === 1, "the next press");
  assert.deepEqual(asked, ["Solflare"]);
});

/** The Blast wallet spends its coins somewhere else. */
function leaveOneAtom(panel: Awaited<ReturnType<typeof mount>>) {
  const balance = panel.client.getQueryCache().getAll().find(({ state }) => (state.data as { atoms?: unknown } | undefined)?.atoms !== undefined);
  assert.ok(balance, "the balance on screen");
  panel.client.setQueryData(balance.queryKey, { ...(balance.state.data as object), atoms: 1n });
}

/** `asked` runs on every network read, the last step before the wallet is asked to sign. */
function askedWallet(signatures: string[], asked: () => void | Promise<void>): ReturnType<typeof evmWallet> {
  const wallet = evmWallet("MetaMask", SOURCE, signatures);
  return { ...wallet, getEthereumProvider: async () => {
    const provider = await wallet.getEthereumProvider();
    return { request: async (args) => {
      if (args.method === "eth_chainId") await asked();
      return provider.request(args);
    } };
  } };
}

test("outbound: the same wallet announced again while a press prepares still gets that press", async (t) => {
  const { panel, signatures } = await outbound(t, {});
  await panel.type("ws-br-amt", "0.5");
  await waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()) && panel.q(".ws-dt"), "a ready button");
  await act(async () => {
    panel.primary()!.click();
    panel.store.publish(wallets(panel.connects, [evmWallet("MetaMask", SOURCE, signatures)]));
  });
  await waitFor(() => signatures.length === 1, "the wallet is asked");
});

test("outbound: a balance that falls right before the wallet is asked stops the press, and the button says so", async (t) => {
  const { panel, signatures } = await outbound(t, {});
  let asked = () => {};
  await act(async () => panel.store.publish(wallets(panel.connects, [askedWallet(signatures, () => asked())])));
  await panel.type("ws-br-amt", "0.5");
  await waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()) && panel.q(".ws-dt"), "a ready button");
  asked = () => leaveOneAtom(panel);
  await panel.click(panel.primary());
  await waitFor(() => panel.primary()?.textContent === "Not enough SUI", "the reason");
  assert.deepEqual(signatures, []);
});

test("outbound: the coins stay as pressed until the press is over", async (t) => {
  const { panel } = await outbound(t, {});
  const late = Promise.withResolvers<void>();
  let holding = false;
  await act(async () => panel.store.publish(wallets(panel.connects, [askedWallet([], () => holding ? late.promise : undefined)])));
  await panel.type("ws-br-amt", "0.5");
  await waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()) && panel.q(".ws-dt"), "a ready button");
  holding = true;
  await panel.click(panel.primary());
  await waitFor(() => isOff(panel.primary()), "the press preparing");
  await assertCoinsHeld(panel, ["Send", "Get"]);
  late.reject(new Error("declined"));
  await waitFor(() => panel.coin("Get")?.getAttribute("aria-disabled") !== "true", "the press is over");
});

/** A Sui wallet that holds `BLAST`. `connected` runs when it reconnects, the last step before it is asked to sign. */
function suiWallet(t: TestContext, connected: () => void) {
  const signed: string[] = [];
  const account = new ReadonlyWalletAccount({ address: BLAST, publicKey: new Uint8Array(32), chains: ["sui:mainnet"], features: ["sui:signTransaction", "sui:signPersonalMessage"] });
  t.after(getWallets().register({
    version: "1.0.0", name: "Test Sui wallet", icon: "data:image/svg+xml;base64,PHN2Zy8+", chains: ["sui:mainnet"], accounts: [account],
    features: {
      "standard:connect": { version: "1.0.0", connect: async () => { connected(); return { accounts: [account] }; } },
      "standard:events": { version: "1.0.0", on: () => () => undefined },
      "sui:signPersonalMessage": { version: "1.1.0", signPersonalMessage: async () => { throw new Error("not used"); } },
      "sui:signTransaction": { version: "2.0.0", signTransaction: async ({ account: { address } }: { account: { address: string } }) => { signed.push(address); throw new Error("declined"); } },
    },
  }));
  return signed;
}

/** What our server sends back for Sui to sign: gas paid by someone else, valid for a while. */
const sponsored = (): Response => Response.json({ status: "ready", sponsorship: {
  reservation_id: "reservation", expires_at_ms: Date.now() + 60_000,
  transaction_bytes: bcs.TransactionData.serialize({ V1: {
    kind: { ProgrammableTransaction: { inputs: [], commands: [] } }, sender: BLAST,
    gasData: { payment: [], owner: `0x${"9".repeat(64)}`, price: "1000", budget: "1000" },
    expiration: { ValidDuring: { minEpoch: "1", maxEpoch: "2", minTimestamp: null, maxTimestamp: null, chain: toBase58(new Uint8Array(32)), nonce: 1 } },
  } }).toBase64(),
} });

test("outbound: a balance that falls while the Sui wallet reconnects stops the press before Sui is asked", async (t) => {
  const { panel, signatures } = await outbound(t, { prepare: sponsored });
  let connected = () => {};
  const signed = suiWallet(t, () => connected());
  await panel.type("ws-br-amt", "0.5");
  await waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()) && panel.q(".ws-dt"), "a ready button");
  connected = () => leaveOneAtom(panel);
  await panel.click(panel.primary());
  await waitFor(() => panel.primary()?.textContent === "Not enough SUI", "the reason");
  assert.equal(signatures.length, 1, "the Base wallet had confirmed");
  assert.deepEqual(signed, []);
  assert.doesNotMatch(panel.text(), /cancelled|couldn’t/i, "nothing failed");
});

test("outbound: a reservation that ends while the Sui wallet reconnects is never signed", async (t) => {
  const { panel } = await outbound(t, { prepare: sponsored });
  let connected = () => {};
  const signed = suiWallet(t, () => connected());
  await panel.type("ws-br-amt", "0.5");
  await waitFor(() => panel.primary()?.textContent === "Bridge" && !isOff(panel.primary()) && panel.q(".ws-dt"), "a ready button");
  connected = () => {
    const later = Date.now() + 61_000;
    t.mock.method(Date, "now", () => later);
  };
  await panel.click(panel.primary());
  await waitFor(() => !!panel.q('[data-diagnostic*="bridge_quote_expired"]'), "the quote expired");
  assert.deepEqual(signed, []);
});

test("outbound: a press while the minimum falls asks the wallet for the minimum that was on screen", async (t) => {
  let fallen = false;
  const { panel, signatures } = await outbound(t, { quote: (route) => rates(fallen ? { ...route, minAmountOut: 0.9, minReceivedBaseUnits: "900000000000000000" } : route) });
  await panel.type("ws-br-amt", "0.5");
  await waitFor(() => panel.text().includes("0.97025053 ETH") && !isOff(panel.primary()), "the first minimum");
  await pressDuring(panel.primary()!, async () => {
    fallen = true;
    await act(async () => { await panel.client.invalidateQueries({ queryKey: ["bridge", "out", "quote"] }); });
    await waitFor(() => panel.text().includes("0.9 ETH") && !isOff(panel.primary()), "the lower minimum");
  });
  await waitFor(() => signatures.length === 1, "the wallet is asked");
  assert.match(signatures[0]!, /0\.97025053/);
  assert.doesNotMatch(signatures[0]!, /0\.9 /);
});

test("outbound: direct USDC has no auction refund", async (t) => {
  const { panel } = await outbound(t, { quote: (route) => rates({
    ...route, hasAuction: false, minReceivedBaseUnits: "1600000000", minAmountOut: 1600, expectedAmountOut: 1610,
    toToken: { contract: MAYAN_BRIDGE_NETWORKS.base.usdc, chainId: 8453, wChainId: 30, decimals: 6 },
  }) });
  await panel.click(panel.coin("Get"));
  await panel.click(await waitFor(() => panel.rows("Coins on Base").find((row) => row.getAttribute("aria-label") === "USDC on Base"), "USDC"));
  await panel.type("ws-br-amt", "1");
  await panel.click(await waitFor(() => panel.q(".ws-dt"), "direct details"));
  assert.equal(panel.q(".ws-rte"), null, "omit the clock when the route has no ETA");
  assert.doesNotMatch(panel.q(".ws-q")?.textContent ?? "", /refund|back on Sui/i);
});

test("outbound: a saved receipt blocks sending until a matching check and explicit acknowledgement", async (t) => {
  const key = "blast:mayan-send:" + BLAST;
  const digest = "A".repeat(44);
  const saved = JSON.stringify({ digest, expiresAtMs: Date.now() - 10_000_000, reservationId: "dc4663e2-7630-41fb-8d15-9c2a8b972537" });
  window.localStorage.setItem(key, saved);
  t.after(() => window.localStorage.removeItem(key));
  let checks = 0;
  const { panel, signatures } = await outbound(t, {
    settle: () => Response.json({ digest: ++checks === 1 ? "B".repeat(44) : digest, state: "unconfirmed", canAcknowledge: true }),
  });
  const button = (text: string) => [...dom.document.querySelectorAll("button")].find((item) => item.textContent === text);
  const acknowledge = () => button("I checked. Start a new bridge.");
  await panel.type("ws-br-amt", "1");
  await waitFor(() => checks === 1 && panel.q(".ws-dt"), "pending send with a complete quote");
  assert.equal(panel.q(`a[href*="${digest}"]`)?.textContent, "Mayan · AAAAAA…AAAA");
  assert.equal(panel.primary()?.textContent, "Check your last send");
  assert.equal(acknowledge(), undefined);
  await panel.click(panel.primary());
  await waitFor(acknowledge, "matching receipt");
  assert.equal(window.localStorage.getItem(key), saved);
  await panel.click(acknowledge()!);
  await waitFor(() => panel.primary()?.textContent !== "Check your last send", "the pending record cleared");
  assert.equal(window.localStorage.getItem(key), null);
  assert.deepEqual(signatures, []);
});

test("a completed Mayan status without an amount never reuses a pending history estimate", async (t) => {
  let checks = 0;
  const payout = Promise.withResolvers<string>();
  await mayan(t, quoted, async (url) => url.pathname.includes("/swap/trx/")
    ? { clientStatus: "COMPLETED", toAmount: ++checks === 1 ? null : await payout.promise }
    : { data: [{
      sourceTxHash: "0xabc", initiatedAt: new Date().toISOString(), sourceChain: "30", destChain: "21", destAddress: BLAST,
      fromAmount: "20", fromTokenSymbol: "USDC", toAmount: "34.1234", toTokenSymbol: "SUI", clientStatus: "INPROGRESS",
    }] });
  const panel = await mount({ signedIn: true });
  t.after(panel.unmount);
  const recent = await waitFor(() => panel.rows("Recent bridges").find((row) => row.textContent?.includes("Arrived")), "arrival");
  assert.doesNotMatch(recent.textContent ?? "", /34\.12/);
  await panel.click(recent);
  assert.match(panel.text(), /Amount pending/);
  assert.doesNotMatch(panel.text(), /34\.12/);
  payout.resolve("33.75");
  await waitFor(() => panel.text().includes("33.75"), "the actual payout replaces the placeholder");
  assert.equal(checks, 2);
  // An explorer ticker can belong to a different contract with the same symbol.
  assert.match(panel.q(".ws-st")?.textContent ?? "", /20\sUSDC.*33.75\sSUI/);
  assert.equal(panel.q(".ws-st strong img"), null);
  assert.equal(panel.q(".ws-st img")?.getAttribute("src"), "/blast-ui/chains/base.svg");
  assert.doesNotMatch(panel.q(".ws-st")?.textContent ?? "", /Fee|Took/);
});

test("reopening a pending history row measures the completed transfer using Mayan's two timestamps", async (t) => {
  await mayan(t, quoted, async (url) => url.pathname.includes("/swap/trx/")
    ? { sourceTxHash: "0xABC", clientStatus: "COMPLETED", toAmount: "33.75",
        initiatedAt: "2026-12-21T12:05:33.947Z", completedAt: "2026-12-21T12:05:43.000Z" }
    : { data: [{
      sourceTxHash: "0xabc", initiatedAt: "2026-12-21T12:05:30.000Z", sourceChain: "30", destChain: "21", destAddress: BLAST,
      fromAmount: "20", fromTokenSymbol: "USDC", toTokenSymbol: "SUI", clientStatus: "INPROGRESS",
    }] });
  const panel = await mount({ signedIn: true });
  t.after(panel.unmount);
  const recent = await waitFor(() => panel.rows("Recent bridges").find((row) => row.textContent?.includes("33.75")), "arrival");
  await panel.click(recent);
  assert.match(panel.q(".ws-st")?.textContent ?? "", /Took0:09/);
});

test("an open bridge whose status read fails once is asked again at once, and never says it could not be checked", async (t) => {
  const first = Promise.withResolvers<object>();
  let checks = 0;
  await mayan(t, quoted, (url) => {
    if (!url.pathname.includes("/swap/trx/")) return { data: [{
      sourceTxHash: "0xabc", initiatedAt: new Date().toISOString(), sourceChain: "30", destChain: "21", destAddress: BLAST,
      fromAmount: "20", fromTokenSymbol: "USDC", toTokenSymbol: "SUI", clientStatus: "INPROGRESS",
    }] };
    return ++checks === 1 ? first.promise : { sourceTxHash: "0xabc", clientStatus: "COMPLETED", toAmount: "33.75" };
  });
  const panel = await mount({ signedIn: true });
  t.after(panel.unmount);
  await waitFor(() => checks === 1, "its status is asked for");
  await panel.click(panel.rows("Recent bridges")[0] ?? null);
  await act(async () => first.reject(new Error("the explorer is down")));
  await waitFor(() => /33\.75|Couldn’t check/.test(panel.text()), "an answer");
  assert.match(panel.q(".ws-st")?.textContent ?? "", /33\.75/);
  assert.equal(checks, 2);
});

test("the amount prompt appears once and leaving the field shortens only the display", async (t) => {
  await mayan(t);
  const panel = await mount({ signedIn: true, evm: [evmWallet("Nightly", SOURCE)] });
  t.after(panel.unmount);
  await waitFor(() => panel.primary()?.textContent === "Enter an amount", "amount prompt");
  assert.equal(panel.q(".ws-line"), null, "only the button says it");
  await panel.click(panel.coin("From"));
  await panel.click(await waitFor(() => panel.rows("Coins on Base").find((row) => row.getAttribute("aria-label") === "ETH on Base"), "ETH"));
  const field = await waitFor(() => panel.q<HTMLInputElement>("#ws-br-amt"), "amount");
  const exact = "0.000728956854971612";
  await act(async () => field.focus());
  await panel.type("ws-br-amt", exact);
  assert.equal(field.value, exact);
  await act(async () => field.blur());
  assert.equal(field.value, "0.00072895");
  await act(async () => field.focus());
  assert.equal(field.value, exact);
});

test("Recent keeps a Base arrival and its receipt when the next quote goes out of Sui", async (t) => {
  await mayan(t, quoted, () => ({ data: [{
    sourceTxHash: "0xabc", initiatedAt: "2026-12-21T18:29:06Z", sourceChain: "30", destChain: "21", destAddress: BLAST,
    fromAmount: "0.000728956854971612", fromTokenSymbol: "ETH", toAmount: "1.8663518", toTokenSymbol: "SUI", clientStatus: "COMPLETED",
  }] }));
  const panel = await mount({ signedIn: true, reverse: true });
  t.after(panel.unmount);
  await waitFor(() => panel.rows("Recent bridges")[0], "Base arrival");
  await panel.click(panel.q(".sw-flip"));
  await waitFor(() => panel.q("button[aria-label^='Send ']"), "outbound");
  const row = panel.rows("Recent bridges")[0];
  assert.ok(row);
  assert.match(row.textContent ?? "", /Base → Sui/);
  assert.equal(row.querySelector("img")?.getAttribute("src"), "/blast-ui/chains/base.svg");
  await panel.click(row);
  assert.equal(panel.q(".ws-st")?.textContent?.match(/1\.8663/g)?.length, 1);
  assert.equal(panel.q(".ws-st")?.textContent?.match(/0\.00072895/g)?.length, 1);
  assert.match(panel.q(".ws-ex")?.getAttribute("href") ?? "", /tx\/0xabc$/);
});

test("turning the bridge round keeps both coins, there and back", async (t) => {
  await mayan(t);
  const panel = await mount({ signedIn: true, reverse: true });
  t.after(panel.unmount);
  const coins = () => [panel.coin("From"), panel.coin("Send"), panel.coin("Get")].flatMap((coin) => coin?.getAttribute("aria-label") ?? []);
  await waitFor(() => coins().length === 2, "the form");
  await panel.click(panel.q(".sw-flip"));
  await waitFor(() => coins()[0]?.startsWith("Send"), "outbound");
  assert.deepEqual(coins(), ["Send SUI on Sui. Change", "Get USDC on Base. Change"]);
  await panel.click(panel.coin("Get"));
  await panel.click(await waitFor(() => panel.rows("Coins on Base").find((row) => row.getAttribute("aria-label") === "ETH on Base"), "ETH"));
  await panel.click(await waitFor(() => panel.q(".sw-flip"), "the form again"));
  await waitFor(() => coins()[0]?.startsWith("From"), "inbound");
  assert.deepEqual(coins(), ["From ETH on Base. Change", "Get SUI on Sui. Change"]);
});

test("opening moves nothing: the waiting panel is the live one, and the room for a rate opens once", async (t) => {
  await mayan(t);
  const fresh = await mount({ signedIn: true, reverse: true });
  t.after(fresh.unmount);
  assert.deepEqual(fresh.opening, ["From USDC on Base. Change", "Get SUI on Sui. Change", "Connect Base wallet", "false"]);
  assert.deepEqual(fresh.frame(), fresh.opening);

  const room = () => fresh.frame().at(-1);
  await fresh.type("ws-br-amt", "5");
  assert.equal(room(), "true");
  await fresh.type("ws-br-amt", "");
  assert.equal(room(), "true", "a cleared amount");
  await fresh.click(fresh.q(".sw-flip"));
  await waitFor(() => fresh.q("button[aria-label^='Send ']"), "outbound");
  assert.equal(room(), "true", "a flip after typing");

  // A remembered wallet changes the button's words, never its place.
  const returning = await mount({ signedIn: true, evm: [evmWallet("MetaMask", SOURCE)] });
  t.after(returning.unmount);
  await waitFor(() => returning.primary()?.textContent === "Enter an amount", "the remembered wallet");
  assert.deepEqual(returning.frame().toSpliced(2, 1), fresh.opening.toSpliced(2, 1));
});

test("an amount typed before the account is there stays when it lands, and another account starts over", async (t) => {
  await mayan(t);
  const panel = await mount({ signedIn: true, blast: null, reverse: true });
  t.after(panel.unmount);
  const amount = () => panel.q<HTMLInputElement>("#ws-br-amt");
  await panel.type("ws-br-amt", "5");
  const field = amount();
  await act(async () => field?.focus());
  await panel.account(BLAST);
  assert.equal(amount()?.value, "5");
  assert.equal(dom.document.activeElement, field);
  assert.equal(panel.frame().at(-1), "true");
  await panel.account(`0x${"cd".repeat(32)}`);
  assert.equal(amount()?.value, "");
});

test("a balance that fails while Bridge opens is said under the button, which stays", async (t) => {
  await mayan(t);
  const panel = await mount({ signedIn: true, evm: [evmWallet("MetaMask", SOURCE)] });
  t.after(panel.unmount);
  const line = await waitFor(() => panel.q("#ws-br-line, .ws-line"), "the failed balance");
  assert.match(line.textContent ?? "", /Couldn’t load your balance/);
  assert.equal(panel.frame().at(-1), "false");
  assert.ok(panel.primary()!.compareDocumentPosition(line) & window.Node.DOCUMENT_POSITION_FOLLOWING, "below the button");
  await panel.type("ws-br-amt", "5");
  assert.equal(panel.frame().at(-1), "true");
});

test("a bridge on its way shows and is followed at once; past ones land together, each said only as it is known", async (t) => {
  const arrived = Promise.withResolvers<object>();
  const ours = Promise.withResolvers<object>();
  const digest = "9".repeat(44);
  const inbound = { sourceChain: "30", destChain: "21", destAddress: BLAST, fromAmount: "20", fromTokenSymbol: "USDC", toAmount: "18.66", toTokenSymbol: "SUI" };
  const read: string[] = [];
  await mayan(t, quoted, (url) => {
    const [, hash] = url.pathname.split("/swap/trx/");
    if (hash) read.push(hash);
    if (hash === digest) throw new Error("the explorer is down");
    return hash ? arrived.promise : { data: [
      { ...inbound, sourceTxHash: "0xold", initiatedAt: "2026-12-20T18:29:06Z", clientStatus: "COMPLETED" },
      { ...inbound, sourceTxHash: "0xnew", initiatedAt: new Date().toISOString(), clientStatus: "INPROGRESS" },
    ] };
  });
  const others = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) =>
    /mayan-bridge-out/.test(String(input)) ? Response.json(await ours.promise) : others(input, init));
  const panel = await mount({ signedIn: true, reverse: true });
  t.after(panel.unmount);
  const rows = () => panel.rows("Recent bridges");

  await waitFor(() => rows().length > 0, "the bridge on its way");
  assert.equal(rows().length, 1, "the past one waits for the other direction");
  await waitFor(() => read.includes("0xnew"), "its status is asked for");
  assert.match(rows()[0]?.getAttribute("aria-label") ?? "", /not checked yet/);
  assert.ok(rows()[0]?.querySelector(".ws-rcs [aria-hidden]"), "a skeleton in the figure's place");
  await panel.click(rows()[0] ?? null);
  assert.ok(panel.q(".ws-stt > [aria-hidden]"), "a skeleton in the title's place");
  assert.doesNotMatch(panel.q(".ws-st")?.textContent ?? "", /Confirming/);
  const lines = () => panel.q(".ws-st .ws-rows")?.childElementCount;
  const waiting = lines();
  arrived.resolve({ sourceTxHash: "0xnew", clientStatus: "COMPLETED", toAmount: "18.7", initiatedAt: "2026-12-21T12:05:33Z", completedAt: "2026-12-21T12:05:43Z" });
  await waitFor(() => /Arrived.*Took/.test(panel.q(".ws-st")?.textContent ?? ""), "the arrival");
  assert.equal(lines(), waiting, "its time has a line from the start");
  await panel.click(panel.primary());

  ours.resolve([{ digest, chain: "base", from: "SUI", to: "native", amountIn64: "5000000000", recipient: SOURCE, at: "2026-12-21T18:29:06Z", state: "executed" }]);
  await waitFor(() => rows().length === 3, "all three");
  await waitFor(() => /Couldn’t check/.test(rows()[1]?.textContent ?? ""), "a status that cannot be read");
  assert.match(rows()[2]?.textContent ?? "", /18\.66/);
  await panel.click(rows()[1] ?? null);
  await panel.click(panel.primary());
  assert.ok(dom.document.activeElement === panel.q("#ws-br-amt"), "Bridge more goes on in the amount, before the window takes the focus");
});

test("progress never rewinds within a receipt and resets for another transfer", async (t) => {
  const { BridgeView } = await import("#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx");
  const { BRIDGE_IDLE } = await import("./bridge-starting.ts");
  const container = dom.document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); });
  const render = async (hash: string, progress: number) => {
    await act(async () => root.render(<BridgeView on={BRIDGE_IDLE} view={{
      step: "status", href: "https://explorer.mayan.finance/tx/" + hash,
      state: "move", title: "On the way", sub: "Bridging", progress, announce: "", button: "Bridge more", receipt: null,
      route: { from: "Base", to: "Sui", sent: "20 USDC", got: "Pending", fromLogo: null, toLogo: null },
    }} />));
    return container.querySelector<HTMLElement>(".ws-bar span")?.style.transform;
  };
  assert.equal(await render("a", 0.5), "scaleX(0.5)");
  assert.equal(await render("a", 0.2), "scaleX(0.5)");
  assert.equal(await render("b", 0.2), "scaleX(0.2)");
});
