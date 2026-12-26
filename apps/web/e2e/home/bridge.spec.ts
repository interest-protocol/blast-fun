/**
 * Bridge: the wallet dialog's (desktop) and flow sheet's (phone) Bridge tab. On Home the tab needs a mounted Privy
 * session, which needs Privy's own servers, so the harness checks it on the dev catalog's frames (`/dev/ui/frame/<id>`,
 * behind the same loopback guard as Home):
 * - `bridge-live*`: the app's live panel (`BridgeLive`: its own hooks, Mayan's SDK, the quote and guard) with a stub in
 *   place of Privy (`kit/catalog/BridgeLiveFrame.tsx`: a session that never starts, and Connect answering at once
 *   with a MetaMask on Base that records every ask and refuses it);
 * - the board's demo frames (`blocks/home/bridge/BridgeView.example.tsx`) for the screens a stub cannot reach: the
 *   wallet asking, on the way, arrived and Recent.
 * Mayan's hosts are answered in the page (`page.route`): the quote from a live Base ETH to SUI answer captured
 * 2026-11-28 (the unit tests' fixture), the ETH to USDC swap leg, Mayan's Base RPC (balances and gas, never a
 * send), an empty token list and explorer; nothing reaches Mayan and no bridge is sent. The board match is `comp-check/recheck-bridge.sh`; the panel's own rules are `BridgeLive.dom.test.tsx`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";

import { addresses } from "@mayanfinance/swap-sdk";
import type { Locator, Page } from "playwright-core";

import { openHome, type Frame } from "../lib/home.ts";

const ETH_TO_SUI = (JSON.parse(readFileSync(new URL("../../test/fixtures/social/bridge/all-routes-base-eth-sui.json", import.meta.url), "utf8")) as Record<string, unknown>[])[0]!;
type Answer = Readonly<{ status: number; body: unknown }>;
const quoted = (): Answer => ({ status: 200, body: { quotes: [{ ...ETH_TO_SUI, deadline64: String(Math.floor(Date.now() / 1000) + 3600) }], minimumSdkVersion: [1, 0, 0] } });

/** The stub source wallet's holdings on Base (Mayan's Base RPC, answered below): 0.42 ETH and 450 USDC. */
const HELD_WEI = 420_000_000_000_000_000n;
const HELD_USDC = 450_000_000n;
const word = (value: bigint) => `0x${value.toString(16).padStart(64, "0")}`;
const hex = (value: bigint) => `0x${value.toString(16)}`;
const BLOCK = {
  number: "0x1000000", hash: `0x${"0".repeat(63)}1`, parentHash: `0x${"0".repeat(64)}`, timestamp: hex(BigInt(Math.floor(Date.now() / 1000))),
  nonce: "0x0000000000000000", difficulty: "0x0", gasLimit: "0x1c9c380", gasUsed: "0x0", miner: `0x${"0".repeat(40)}`, extraData: "0x",
  baseFeePerGas: "0x3b9aca00", transactions: [],
};

/** A Base node for Mayan's RPC (`front-rpc.mayan.finance/base`): balances, gas and blocks, no transaction. */
function baseRpc(call: Readonly<{ method: string; params?: unknown[] }>): unknown {
  const data = String((call.params?.[0] as { data?: string } | undefined)?.data ?? "");
  switch (call.method) {
    case "eth_chainId": return "0x2105";
    case "eth_blockNumber": return BLOCK.number;
    case "eth_getBalance": return hex(HELD_WEI);
    case "eth_call": return data.startsWith("0x70a08231") ? word(HELD_USDC) : word(0n);
    case "eth_estimateGas": return "0x30d40";
    case "eth_gasPrice":
    case "eth_maxPriorityFeePerGas": return "0x3b9aca00";
    case "eth_getTransactionCount": return "0x0";
    case "eth_getBlockByNumber": return BLOCK;
    default: return undefined;
  }
}

type Asked = { quotes: Record<string, unknown>[]; swaps: Record<string, string>[]; paths: string[]; rpc: string[] };
/** The swap router the stub's get-swap answer names (it only ever appears in calldata nobody sends). */
const ROUTER = `0x${"22".repeat(20)}`;

/**
 * Mayan's hosts in the page: POST quote answers `quote`, tokens and explorer are empty, the Base RPC answers
 * `baseRpc` (anything else there is a JSON-RPC error), anything else 404.
 */
async function mayan(page: Page, quote: () => Answer = quoted): Promise<Asked> {
  const asked: Asked = { quotes: [], swaps: [], paths: [], rpc: [] };
  await page.route((url) => url.hostname.endsWith(".mayan.finance"), (route) => {
    const request = route.request();
    const url = new URL(request.url());
    asked.paths.push(`${request.method()} ${url.hostname}${url.pathname}`);
    let answer: Answer = { status: 404, body: {} };
    if (url.hostname === "price-api.mayan.finance" && request.method() === "POST" && url.pathname.endsWith("/quote")) {
      asked.quotes.push(request.postDataJSON());
      answer = quote();
    } else if (url.hostname === "price-api.mayan.finance" && url.pathname.endsWith("/get-swap/evm")) {
      // The ETH to USDC leg Mayan's SDK asks for before it builds the forwarder call: a router and its calldata.
      asked.swaps.push(Object.fromEntries(url.searchParams));
      answer = { status: 200, body: { swapRouterAddress: ROUTER, swapRouterCalldata: "0xdeadbeef" } };
    } else if (url.hostname === "price-api.mayan.finance" && url.pathname.endsWith("/tokens")) answer = { status: 200, body: { base: [], ethereum: [] } };
    else if (url.hostname === "explorer-api.mayan.finance") answer = { status: 200, body: { data: [] } };
    else if (url.hostname === "front-rpc.mayan.finance" && url.pathname === "/base" && request.method() === "POST") {
      const body = request.postDataJSON() as { id: number; method: string; params?: unknown[] } | { id: number; method: string; params?: unknown[] }[];
      const reply = (call: { id: number; method: string; params?: unknown[] }) => {
        asked.rpc.push(call.method);
        const result = baseRpc(call);
        return result === undefined
          ? { jsonrpc: "2.0", id: call.id, error: { code: -32601, message: `e2e: ${call.method} is not answered` } }
          : { jsonrpc: "2.0", id: call.id, result };
      };
      answer = { status: 200, body: Array.isArray(body) ? body.map(reply) : reply(body) };
    }
    return route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
  });
  return asked;
}

/** The sheet that holds the Bridge tab: the desktop wallet dialog or the phone flow sheet. */
const sheetOf = (page: Page, frame: Frame) => page.locator(frame === "desktop" ? "#wal-sheet" : "#ws-sheet");

/** Opens one catalog frame with Mayan's hosts answered first (the live panel asks for tokens as it mounts). */
async function catalogFrame(t: TestContext, frame: Frame, id: string, quote?: () => Answer) {
  const home = await openHome(t, { frame, path: "about:blank" });
  const asked = await mayan(home.page, quote);
  await home.page.goto(`/dev/ui/frame/${id}`, { waitUntil: "load" });
  const sheet = sheetOf(home.page, frame);
  await sheet.waitFor({ timeout: 20_000 });
  return { home, asked, sheet };
}

const fromCoin = (sheet: Locator) => sheet.locator("button[aria-label^='From ']");
const primary = (sheet: Locator) => sheet.locator(".ws-go button").first();
const wallets = (sheet: Locator) => sheet.locator("ul[aria-label='Wallets'] button");

const LIVE: Readonly<Record<Frame, string>> = { desktop: "bridge-live", phone: "bridge-live-phone" };
const SIGNING: Readonly<Record<Frame, string>> = { desktop: "bridge-signing", phone: "bridge-phone-signing" };
const MOVING: Readonly<Record<Frame, string>> = { desktop: "bridge-moving", phone: "bridge-phone-moving" };
const DONE: Readonly<Record<Frame, string>> = { desktop: "bridge-done", phone: "bridge-phone-done" };

const LIVE_STATUS = "Mayan's live status for a sent bridge needs a real transfer; the stub wallet refuses every ask, so nothing is sent. The on-the-way and arrived screens are checked on the board's frames below, and the live status on dev.blast.fun with real Privy";

/** Connect through the stub picker: a MetaMask on Base shows on From. */
async function connect(sheet: Locator) {
  await primary(sheet).filter({ hasText: "Connect Base wallet" }).waitFor({ timeout: 15_000 });
  await primary(sheet).click();
  await sheet.getByText("MetaMask · 0x1111…1111").waitFor({ timeout: 10_000 });
}

/** Picks ETH on Base and types an amount; resolves once Mayan's quote shows. */
async function quoteEth(sheet: Locator, amount: string) {
  await fromCoin(sheet).click();
  await sheet.locator("ul[aria-label='Coins on Base'] button[aria-label='ETH on Base']").click();
  await sheet.locator("#ws-br-amt").fill(amount);
  await sheet.locator("output").filter({ hasText: /^\d+\.\d+$/ }).waitFor({ timeout: 15_000 });
}

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: the chain picker shows all eleven chains and searches within the selected chain`, async (t) => {
    const { sheet } = await catalogFrame(t, frame, LIVE[frame]);
    await fromCoin(sheet).waitFor();
    assert.equal(await fromCoin(sheet).getAttribute("aria-label"), "From USDC on Base. Change", "the board's USDC on Base first");
    await fromCoin(sheet).click();
    const radios = sheet.locator("[role=radiogroup] [role=radio]");
    await radios.first().waitFor();
    assert.equal(await radios.count(), 11, "all available chain tiles");
    const hyper = sheet.getByRole("radio", { name: /HyperEVM/ });
    await hyper.scrollIntoViewIfNeeded();
    await hyper.waitFor();
    for (const [chain, file] of [["Avalanche", "avalanche"], ["Solana", "solana"], ["Optimism", "optimism"]]) {
      const icon = sheet.getByRole("radio", { name: new RegExp(chain) }).locator("img");
      assert.equal(await icon.getAttribute("src"), `/blast-ui/chains/${file}.svg`);
    }

    const coins = sheet.locator("ul[aria-label='Coins on Base'] button");
    await sheet.locator("#ws-br-q").fill("usd");
    await sheet.locator("ul[aria-label='Coins on Base'] button[aria-label='USDC on Base']").waitFor();
    assert.deepEqual(await coins.evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label"))), ["USDC on Base"]);
    await sheet.locator("#ws-br-q").fill("zzz");
    await sheet.getByText("No coin matches on Base. Try the ticker.").waitFor();
  });

  test(`${frame}: Connect opens the wallet provider directly`, async (t) => {
    const { home, sheet } = await catalogFrame(t, frame, LIVE[frame]);
    await primary(sheet).filter({ hasText: "Connect Base wallet" }).waitFor({ timeout: 15_000 });
    await primary(sheet).click();
    assert.equal(await wallets(sheet).count(), 0, "no intermediate wallet list");
    // The stub picker connects a MetaMask on Base at once; the form shows it on From, with its USDC balance.
    await sheet.getByText("MetaMask · 0x1111…1111").waitFor({ timeout: 10_000 });
    await sheet.getByText("Balance 450").waitFor({ timeout: 10_000 });
    assert.equal((await primary(sheet).innerText()).trim(), "Enter an amount", "with a wallet the button asks for an amount");
    // A press this soon after Connect is the second tap of a double tap, which the button ignores (kit/double-tap.ts).
    await sheet.page().waitForTimeout(600);
    await primary(sheet).click();
    await sheet.locator("#ws-br-amt:focus").waitFor({ timeout: 5_000 });
    assert.equal(await wallets(sheet).count(), 0, "with a wallet the button no longer opens the list");
    assert.deepEqual(home.wallet.requests(), [], "the Sui wallet is never asked");
  });

  test(`${frame}: an amount gets Mayan's quote`, async (t) => {
    const { sheet, asked } = await catalogFrame(t, frame, LIVE[frame]);
    await fromCoin(sheet).click();
    await sheet.locator("ul[aria-label='Coins on Base'] button[aria-label='ETH on Base']").click();
    assert.equal(await fromCoin(sheet).getAttribute("aria-label"), "From ETH on Base. Change");
    await sheet.locator("#ws-br-amt").fill("0.01");
    await sheet.locator("output").filter({ hasText: /^24\.7\d+$/ }).waitFor({ timeout: 15_000 });
    assert.match(await sheet.locator(".ws-rt").innerText(), /^Mayan · Fast MCTP\s*~35s/);
    assert.equal(await sheet.getByRole("button", { name: /SUI SUI|ETH ETH/ }).count(), 0, "announce each rate unit once");
    assert.equal(await sheet.getByRole("button", { name: /SUI.*ETH.*Details|ETH.*SUI.*Details/ }).count(), 1);
    assert.equal(asked.quotes.length, 1, "one quote for the settled amount");
    assert.equal("swapperAddress" in asked.quotes[0]!, false, "no wallet address goes to the quote");
    assert.equal("destinationAddress" in asked.quotes[0]!, false, "no Blast address goes to the quote");
  });

  test(`${frame}: an over-limit Blink preview only displays the replacement quote`, async (t) => {
    const { baseUsdcToSui } = JSON.parse(readFileSync(new URL("../../test/fixtures/social/bridge/blink-quotes.json", import.meta.url), "utf8"));
    let calls = 0;
    const { sheet, asked } = await catalogFrame(t, frame, LIVE[frame], () => ({
      status: 200, body: { quotes: [{ ...baseUsdcToSui, slippageBps: ++calls === 1 ? 599 : 500 }], minimumSdkVersion: [1, 0, 0] },
    }));
    await sheet.locator("#ws-br-amt").fill("20");
    await sheet.locator("output").filter({ hasText: /^\d+\.\d+$/ }).waitFor({ timeout: 15_000 });
    assert.deepEqual(asked.quotes.map((body) => body.slippageBps), ["auto", 500]);
    assert.deepEqual(asked.quotes[1], { ...asked.quotes[0], slippageBps: 500 });
    assert.deepEqual(asked.swaps, []);
  });

  test(`${frame}: Mayan's refusal reads as one plain line`, async (t) => {
    const { sheet } = await catalogFrame(t, frame, LIVE[frame], () => ({ status: 400, body: { code: "AMOUNT_TOO_SMALL", message: "Amount too small" } }));
    await sheet.locator("#ws-br-amt").fill("0.0001");
    const line = sheet.locator("#ws-br-line[data-err=true]");
    await line.waitFor({ timeout: 15_000 });
    // The sentence is plain. The code support asks for is off screen, on the element (docs/errors.md).
    assert.match((await line.locator("[data-diagnostic]").getAttribute("data-diagnostic")) ?? "", /^Code: /);
    const sentence = ((await line.textContent()) ?? "").trim();
    assert.match(sentence, /\w+.*\.$/);
    assert.doesNotMatch(sentence, /Code:|AMOUNT_TOO_SMALL|\n/);
    assert.equal(await sheet.locator("output").first().innerText(), "0");
  });

  test(`${frame}: Max fills the source wallet's balance`, async (t) => {
    const { sheet } = await catalogFrame(t, frame, LIVE[frame]);
    await connect(sheet);
    await sheet.locator(".ws-lk", { hasText: "Max" }).click();
    assert.equal(Number(await sheet.locator("#ws-br-amt").inputValue()), 450, "all 450 USDC");
  });

  test(`${frame}: Bridge asks the source wallet to send to Mayan's forwarder; Reject goes back to the form`, async (t) => {
    const { home, sheet, asked } = await catalogFrame(t, frame, LIVE[frame]);
    await connect(sheet);
    await quoteEth(sheet, "0.01");
    const press = primary(sheet);
    await press.and(home.page.locator(":not([aria-disabled=true])")).waitFor({ timeout: 15_000 });
    await press.click();
    const holder = home.page.locator("[data-asked]");
    await home.page.locator("[data-asked]:not([data-asked='[]'])").waitFor({ timeout: 15_000 });
    const requests = (JSON.parse((await holder.getAttribute("data-asked"))!) as string[]).map((each) => JSON.parse(each) as { method: string; params: { from: string; to: string; value?: string }[] });
    assert.deepEqual(requests.map((each) => each.method), ["eth_sendTransaction"], "one ask, to send");
    const sent = requests[0]!.params[0]!;
    assert.equal(sent.from.toLowerCase(), `0x${"11".repeat(20)}`, "from the connected wallet");
    assert.equal(BigInt(sent.value ?? "0"), 10_000_000_000_000_000n, "0.01 ETH");
    // Every non-Blink bridge from an EVM wallet goes to Mayan's forwarder (`assertSendTarget`); bridge-guard.test.ts pins its address.
    assert.equal(sent.to.toLowerCase(), addresses.MAYAN_FORWARDER_CONTRACT.toLowerCase(), "to Mayan's forwarder");
    assert.equal(asked.swaps.length, 1, "one swap leg asked");
    assert.equal(asked.swaps[0]!.userWallet?.toLowerCase(), `0x${"11".repeat(20)}`);
    assert.equal(asked.swaps[0]!.destinationWallet, `0x${"ab".repeat(32)}`, "to the Blast wallet");
    // A Reject is the person's own choice: the panel goes quietly back to the form, ready to press again.
    await primary(sheet).filter({ hasText: /^Bridge$/ }).waitFor({ timeout: 10_000 });
    assert.equal(await sheet.locator("#ws-br-line[data-err=true]").count(), 0, "no error line");
    assert.ok(!asked.rpc.includes("eth_sendRawTransaction"), "nothing reaches the chain");
    assert.deepEqual(home.wallet.requests(), [], "the Sui wallet is never asked");
  });

  test(`${frame}: pending follows Mayan's live status`, { todo: LIVE_STATUS });

  test(`${frame}: while the wallet asks, Cancel says nothing was sent`, async (t) => {
    const { sheet } = await catalogFrame(t, frame, SIGNING[frame]);
    await primary(sheet).filter({ hasText: "Confirm in MetaMask" }).waitFor();
    const cancel = sheet.locator(".ws-go button", { hasText: "Cancel" });
    await cancel.click();
    await sheet.locator("#ws-br-line").filter({ hasText: "You cancelled in MetaMask. Nothing was sent." }).waitFor();
    assert.equal(await cancel.count(), 0, "Cancel goes with the wallet's ask");
  });

  test(`${frame}: on the way counts down; arrived shows the receipt and Done`, async (t) => {
    const moving = await catalogFrame(t, frame, MOVING[frame]);
    await moving.sheet.locator(".ws-st[data-s=move]").waitFor();
    assert.equal(await moving.sheet.locator(".ws-stt").innerText(), "On the way");
    assert.equal(await moving.sheet.locator(".ws-sts").textContent(), "Bridging · ~0:12 left");
    assert.match((await moving.sheet.locator(".ws-st strong[data-arrived=false]").textContent()) ?? "", /^≈ 31\.231\sSUI$/);
    assert.equal((await primary(moving.sheet).innerText()).trim(), "Bridge more");
    const link = moving.sheet.locator("a.ws-ex");
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.match((await link.getAttribute("rel")) ?? "", /noopener/);

    const done = await catalogFrame(t, frame, DONE[frame]);
    await done.sheet.locator(".ws-st[data-s=done]").waitFor();
    assert.equal(await done.sheet.locator(".ws-stt").innerText(), "Arrived");
    assert.equal(await done.sheet.locator(".ws-sts").textContent(), "In your Blast wallet");
    const got = done.sheet.locator(".ws-st strong[data-arrived=true]");
    assert.match((await got.textContent()) ?? "", /^31\.231\sSUI$/);
    assert.equal(await got.locator('img[title="SUI"]').evaluate((img) => (img as HTMLImageElement).naturalWidth > 0), true);
    // What was sent and what came stand side by side, each under its chain; the fee and the time are rows under them.
    const sides = done.sheet.locator(".ws-st div:has(> strong)");
    assert.equal(await sides.count(), 2);
    assert.match(await sides.first().innerText(), /^Base\s+100\s+USDC/);
    assert.match(await sides.last().innerText(), /^Sui\s+31\.231\s+SUI/);
    assert.deepEqual(await done.sheet.locator(".ws-st .ws-rows dt").allInnerTexts(), ["Estimated fee", "Took"]);
    assert.equal((await primary(done.sheet).innerText()).trim(), "Done");
  });
}

test("desktop: Recent lists the bridge on its way and opens its status", async (t) => {
  const { sheet } = await catalogFrame(t, "desktop", "bridge-recent");
  const rows = sheet.locator("ul[aria-label='Recent bridges'] button");
  await rows.first().waitFor();
  assert.deepEqual(await rows.evaluateAll((all) => all.map((row) => row.getAttribute("aria-label"))), [
    "Base to Sui, 100 USDC, on the way",
    "Solana to Sui, 50 USDC, arrived 74.2 SUI, 2 days ago",
  ]);
  await rows.first().click();
  await sheet.locator(".ws-st[data-s=move]").waitFor();
  assert.equal(await sheet.locator(".ws-stt").innerText(), "On the way");
});

test("desktop: signed out, the quote still shows and Bridge opens sign-in", async (t) => {
  const { home, sheet } = await catalogFrame(t, "desktop", "bridge-live-signed-out");
  await fromCoin(sheet).click();
  await sheet.locator("ul[aria-label='Coins on Base'] button[aria-label='ETH on Base']").click();
  await sheet.locator("#ws-br-amt").fill("0.01");
  await sheet.locator("output").filter({ hasText: /^24\.7\d+$/ }).waitFor({ timeout: 15_000 });
  const asking = home.page.locator("[data-sign-in]");
  assert.equal(await asking.getAttribute("data-sign-in"), "0");
  await primary(sheet).filter({ hasText: "Sign in" }).click();
  await home.page.locator("[data-sign-in='1']").waitFor();
  assert.deepEqual(home.wallet.requests(), []);
});

test("desktop: signed out, the header offers no Bridge", async (t) => {
  // The funds buttons sit in the portfolio drawer, which a signed-out header has no balance to open (portfolio.spec.ts).
  const home = await openHome(t, { frame: "desktop" });
  await mayan(home.page);
  await home.row("MOON").waitFor();
  await home.page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Leaderboard" }).waitFor();
  await home.page.locator("[data-shell-desk-header] [data-header-sign-in]").waitFor();
  assert.equal(await home.page.locator("[data-header-preset]").count(), 0);
  assert.equal(await home.page.locator("[data-header-balance]").count(), 0);
  assert.equal(await home.page.getByRole("button", { name: "Bridge", exact: true }).count(), 0);
  assert.deepEqual(home.wallet.requests(), []);
});
