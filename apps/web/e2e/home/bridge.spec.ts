/**
 * Bridge on V2 Home: the wallet dialog's Bridge tab (`social/app-home/bridge`, mounted by `WalletHost`), with
 * NEXT_PUBLIC_MAYAN_BRIDGE_ENABLED=1 on the e2e server (stub/start.mjs). Mayan's hosts are answered in the page
 * (`page.route`): the quote from a live Base ETH to SUI answer captured 2026-11-28 (the unit tests' fixture),
 * an empty token list and explorer; nothing reaches Mayan and no bridge is sent. The board match is
 * `comp-check/recheck-bridge.sh`; the panel's own rules are `BridgeLive.dom.test.tsx`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";

import type { Page } from "playwright-core";

import { openHome, type Home } from "../lib/home.ts";

const WAITING = "waits for a phone screen to mount <WalletHost />, and the bridge needs a Privy session the e2e app cannot fake honestly; a /dev fixture page waits on the owner's ruling on src/app/dev, and the bridge is checked live on dev.blast.fun with real Privy";
for (const frame of ["phone"]) {
  test(`${frame}: the chain picker searches and opens more chains`, { todo: WAITING });
  test(`${frame}: Connect lists the source wallets and picks one`, { todo: WAITING });
  test(`${frame}: an amount gets Mayan's quote; Max fills the balance`, { todo: WAITING });
  test(`${frame}: Bridge asks the stub wallet to sign the right transfer`, { todo: WAITING });
  test(`${frame}: pending advances with Mayan's status, lands as done and shows in Recent`, { todo: WAITING });
  test(`${frame}: Mayan's refusal reads as one plain line`, { todo: WAITING });
  test(`${frame}: signed out, the quote still shows and Bridge opens sign-in`, { todo: WAITING });
}

const ETH_TO_SUI = (JSON.parse(readFileSync(new URL("../../test/fixtures/social/bridge/all-routes-base-eth-sui.json", import.meta.url), "utf8")) as Record<string, unknown>[])[0]!;
type Answer = Readonly<{ status: number; body: unknown }>;
const quoted = (): Answer => ({ status: 200, body: { quotes: [{ ...ETH_TO_SUI, deadline64: String(Math.floor(Date.now() / 1000) + 3600) }], minimumSdkVersion: [1, 0, 0] } });

/** Mayan's hosts in the page: POST quote answers `quote`, tokens and explorer are empty, anything else 404. */
async function mayan(page: Page, quote: () => Answer = quoted): Promise<{ quotes: Record<string, unknown>[]; paths: string[] }> {
  const asked = { quotes: [] as Record<string, unknown>[], paths: [] as string[] };
  await page.route((url) => url.hostname.endsWith(".mayan.finance"), (route) => {
    const request = route.request();
    const url = new URL(request.url());
    asked.paths.push(`${request.method()} ${url.hostname}${url.pathname}`);
    let answer: Answer = { status: 404, body: {} };
    if (url.hostname === "price-api.mayan.finance" && request.method() === "POST" && url.pathname.endsWith("/quote")) {
      asked.quotes.push(request.postDataJSON());
      answer = quote();
    } else if (url.hostname === "price-api.mayan.finance" && url.pathname.endsWith("/tokens")) answer = { status: 200, body: { base: [], ethereum: [] } };
    else if (url.hostname === "explorer-api.mayan.finance") answer = { status: 200, body: { data: [] } };
    return route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
  });
  return asked;
}

// useBridge() is the flag (on in stub/start.mjs) and a mounted Privy session; the e2e app mounts no Privy, so the tab
// draws its "Bridge is off here" frame.
const BRIDGE_OFF = "useBridge() needs a mounted Privy session, which needs Privy's own servers, so the tab shows its off frame here; a /dev fixture page waits on the owner's ruling on src/app/dev, and the bridge is checked live on dev.blast.fun with real Privy";
const PRIVY = "a source chain wallet (MetaMask, Phantom) connects through Privy's own modal and signs on its chain; the harness has only the stub Sui wallet";

/** Opens the wallet dialog from the dock's Bridge button; returns the dialog. */
async function openBridge(home: Home) {
  const { page } = home;
  await page.getByRole("group", { name: "Move funds" }).getByRole("button", { name: /^Bridge/ }).click({ timeout: 20_000 });
  const dialog = page.locator("#wal-sheet");
  await dialog.waitFor({ timeout: 10_000 });
  const tab = dialog.getByRole("tab", { name: "Bridge" });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  return dialog;
}

const fromCoin = (dialog: ReturnType<Page["locator"]>) => dialog.locator("button[aria-label^='From ']");

async function desk(t: TestContext, quote?: () => Answer) {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const asked = await mayan(home.page, quote);
  await home.row("MOON").waitFor();
  return { home, asked, dialog: await openBridge(home) };
}

test("desktop: the chain picker searches and opens more chains", { todo: BRIDGE_OFF }, async (t) => {
  const { dialog } = await desk(t);
  await fromCoin(dialog).waitFor();
  assert.equal(await fromCoin(dialog).getAttribute("aria-label"), "From USDC on Base. Change", "the board's USDC on Base first");
  await fromCoin(dialog).click();
  const radios = dialog.locator("[role=radiogroup] [role=radio]");
  await radios.first().waitFor();
  assert.equal(await radios.count(), 7, "seven chain tiles");
  await dialog.locator(".ws-more").click();
  assert.ok((await radios.count()) > 7, "+N chains opens them all");

  const coins = dialog.locator("ul[aria-label='Coins on Base'] button");
  await dialog.locator("#ws-br-q").fill("usd");
  await dialog.locator("ul[aria-label='Coins on Base'] button[aria-label='USDC on Base']").waitFor();
  assert.deepEqual(await coins.evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label"))), ["USDC on Base"]);
  await dialog.locator("#ws-br-q").fill("zzz");
  await dialog.getByText("No coin matches on Base. Try the ticker.").waitFor();
});

test("desktop: Connect lists the source wallets and picks one", { todo: PRIVY });

test("desktop: an amount gets Mayan's quote", { todo: BRIDGE_OFF }, async (t) => {
  const { dialog, asked } = await desk(t);
  await fromCoin(dialog).click();
  await dialog.locator("ul[aria-label='Coins on Base'] button[aria-label='ETH on Base']").click();
  assert.equal(await fromCoin(dialog).getAttribute("aria-label"), "From ETH on Base. Change");
  await dialog.locator("#ws-br-amt").fill("0.01");
  await dialog.locator("output").filter({ hasText: /^24\.7\d+$/ }).waitFor({ timeout: 15_000 });
  assert.match(await dialog.locator(".ws-rt").innerText(), /Fast\s*~35s/);
  assert.equal(asked.quotes.length, 1, "one quote for the settled amount");
  assert.equal("swapperAddress" in asked.quotes[0]!, false, "no wallet address goes to the quote");
});

test("desktop: Max fills the source wallet's balance", { todo: PRIVY });
test("desktop: Bridge asks the source wallet to sign the right transfer", { todo: PRIVY });
test("desktop: pending advances with Mayan's status, lands as done and shows in Recent", { todo: PRIVY });

test("desktop: Mayan's refusal reads as one plain line", { todo: BRIDGE_OFF }, async (t) => {
  const { dialog } = await desk(t, () => ({ status: 400, body: { code: "AMOUNT_TOO_SMALL", message: "Amount too small" } }));
  await dialog.locator("#ws-br-amt").fill("0.0001");
  const line = dialog.locator("#ws-br-line[data-err=true]");
  await line.waitFor({ timeout: 15_000 });
  assert.doesNotMatch(await line.innerText(), /Code:/);
  assert.equal(await dialog.locator("output").first().innerText(), "0");
});

test("desktop: signed out, the dock offers no Bridge", async (t) => {
  // The funds buttons sit on the portfolio, which a signed-out dock does not draw (portfolio.spec.ts).
  const home = await openHome(t, { frame: "desktop" });
  await mayan(home.page);
  await home.row("MOON").waitFor();
  await home.page.getByRole("button", { name: "Swap", exact: true }).first().waitFor();
  assert.equal(await home.page.getByRole("group", { name: "Move funds" }).count(), 0);
  assert.deepEqual(home.wallet.requests(), []);
});
