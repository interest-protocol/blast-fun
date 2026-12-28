/**
 * The Portfolio page's overview: what everything is worth, a tile for every coin that is a real part of it, the trades
 * others make in those coins, and one press to a coin's own view and back.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-sdk/deployments";
import type { Page, Route } from "playwright-core";

import { BASE_URL, eventually, FRAMES, openHome, stub, type Frame, type HomeOptions } from "../lib/home.ts";
import { openOrderService, serveDeployedMarkets, type Standing } from "../lib/orders.ts";
import { venuePoolOf } from "../stub/coin-fixtures.ts";
import { full, picture, RECORD } from "./wallet.ts";

const DAY = 86_400_000;
const frames = Object.keys(FRAMES) as Frame[];

/** Forty saved days, up and down, the last one today. */
const history = (days = 40) => ({ range: "all", change_bps: "500", points: Array.from({ length: days }, (_, i) => ({ day: new Date(Date.now() - (days - 1 - i) * DAY).toISOString().slice(0, 10), value_usd: (60_000 + i * 900 + Math.sin(i / 3) * 6_000).toFixed(2) })) });

type Coins = (coins: readonly Record<string, unknown>[]) => readonly Record<string, unknown>[];
type Opening = Readonly<{ standing?: () => Promise<Standing>; coins?: Coins; cash?: boolean; empty?: boolean; days?: number; width?: number; pools?: boolean; options?: HomeOptions }>;

/** `coins` changes what the wallet holds, and `cash` leaves out its SUI and USDC. */
async function open(t: TestContext, frame: Frame, { standing, coins, cash = true, empty = false, days, width, pools, options }: Opening = {}) {
  const home = await openHome(t, { frame, signedIn: true, reducedMotion: true, ...options });
  const { page } = home;
  if (empty) await stub.portfolioEmpty(true);
  await openOrderService(home, await standing?.());
  await serveDeployedMarkets(page);
  await page.route((url) => url.pathname === "/api/social/me/pnl", (route) => route.fulfill({ json: RECORD }));
  await page.route((url) => url.pathname === "/api/social/me/portfolio/history", (route) => route.fulfill({ json: history(days) }));
  if (coins || !cash) await page.route((url) => url.pathname === "/api/social/me/portfolio", (route) => holdings(route, coins ?? ((own) => own), cash));
  // The stub's stream names a made-up deployment, and the page follows the pools of the real one only.
  if (pools) await page.routeWebSocket(/\/v1\/socket/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => socket.send(typeof message === "string" ? message.replaceAll("a".repeat(64), deploymentFingerprint(BLAST_DEPLOYMENTS.mainnet!)) : message));
  });
  // The stub sends a coin's trades under the pool of its own page.
  if (pools) await page.route((url) => url.pathname === "/api/social/home/coins", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, coins: body.coins.map((coin: { launch_id?: string | null }) => Number(coin.launch_id) > 9_000 ? { ...coin, pool_key: `bluefin:${venuePoolOf(Number(coin.launch_id) - 9_000)}`, pool_liquidity: undefined } : coin) } });
  });
  if (width) await page.setViewportSize({ width, height: 693 });
  await page.goto(`${BASE_URL}/portfolio`, { timeout: 60_000 });
  await page.locator("[data-trade-page]").waitFor({ timeout: 60_000 });
  return page;
}

/** The short read has the coins' sum and the full one the coins: both are answered from the full one. */
async function holdings(route: Route, change: Coins, cash: boolean) {
  const url = new URL(route.request().url());
  const response = await route.fetch();
  const body = await response.json();
  url.searchParams.delete("view");
  const coins = change((await (await route.fetch({ url: url.href })).json()).coins);
  const value = coins.reduce((sum, { value_usd }) => sum + Number(value_usd), 0).toFixed(2);
  const none = { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "0", usd: "0.00" } };
  await route.fulfill({ response, json: { ...body, ...(body.coin_summary ? { coin_summary: { ...body.coin_summary, value_usd: value, known_value_usd: value } } : { coins }), ...(!cash && { balances: none }) } });
}

type Frames = Readonly<{ prices?: readonly Readonly<{ coin_type?: string; usd_price?: string }>[]; removed?: readonly string[] }>;

/** A frame of prices as the server sends it for coins whose prices it cannot vouch for. Any other message as it is. */
const withoutPrices = (message: string) => message.replace(/^data: ?(.*usd_price.*)$/gm, (_line, data: string) => `data: ${JSON.stringify(JSON.parse(data, (_key, value: Frames | null) =>
  value && typeof value === "object" && Array.isArray(value.prices) && value.prices.some((price) => price.usd_price) ? { ...value, prices: [], removed: value.prices.map((price) => price.coin_type!) } : value))}`);

/** The first coins at these values, and as many more as there are values. */
const worth = (...usd: readonly number[]): Coins => (own) => usd.map((value, i) => ({
  ...own[i % own.length], ...(i >= own.length && { coin_type: `0x${String(i + 5_000).padStart(64, "0")}::many::MANY${i}`, symbol: `MANY${i}`, name: `Coin ${i}` }),
  // The page prices a coin itself, by the market: the amount makes the value.
  value_usd: value.toFixed(2), balance: String(BigInt(Math.round(Number(own[i % own.length]!.balance) * value / Number(own[i % own.length]!.value_usd)))), basis_usd: (value * 0.8).toFixed(2), basis_usd_exact: (value * 0.8).toFixed(2), pnl_usd: (value * 0.2).toFixed(2), pnl_multiple: "1.2500",
}));

const map = (page: Page) => page.getByRole("region", { name: "Where your money is" });
const tiles = (page: Page) => map(page).locator("[data-map-coin]");
const table = (page: Page) => page.getByRole("region", { name: "Your portfolio" });

/** No tile's words are cut or leave it, tiles never touch, and nothing is wider than the window. */
async function holds(page: Page) {
  assert.deepEqual(await page.evaluate(() => {
    const wide = document.documentElement.scrollWidth > document.documentElement.clientWidth ? ["the page"] : [];
    const all = [...document.querySelectorAll<HTMLElement>("[data-map-coin]")];
    const cut = all.flatMap((tile) => {
      const box = tile.getBoundingClientRect();
      const out = [...tile.querySelectorAll("span, b")].filter((part) => { const { left, right, top, bottom } = part.getBoundingClientRect(); return !part.hasAttribute("aria-hidden") && right > left && (left < box.left - 1 || right > box.right + 1 || top < box.top - 1 || bottom > box.bottom + 1); });
      const money = [...tile.querySelectorAll("b")].filter((part) => part.scrollWidth > part.clientWidth + 1 && /\$/.test(part.textContent!));
      return out.length || money.length ? [`${tile.innerText.replaceAll("\n", " ")} (${Math.round(box.width)} x ${Math.round(box.height)})`] : [];
    });
    return [...wide, ...cut];
  }), []);
}

for (const frame of frames) {
  test(`${frame}: a tile for every coin, one press to its view and back`, async (t) => {
    const page = await open(t, frame, { standing: full });
    await page.getByRole("button", { name: "Show limits" }).filter({ visible: true }).click({ timeout: 30_000 });
    await eventually(async () => await tiles(page).count() >= 4, "the tiles");
    await page.getByRole("radiogroup", { name: "How far back" }).waitFor();
    await page.waitForTimeout(1_200);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot(picture(`b-${frame}`) || {});
    await page.screenshot({ ...(picture(`b-${frame}-full`) || {}), fullPage: true });
    await holds(page);
    const aug = map(page).getByRole("button", { name: /^AUG, / });
    assert.match(await aug.getAttribute("aria-label") ?? "", /% of your money.*in orders/, "its limits and its DCA count");
    const before = page.url();
    await aug.click();
    if (frame === "phone") {
      const sheet = page.getByRole("dialog");
      await sheet.getByRole("button", { name: "Sell", exact: true }).waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("b-phone-coin") || {});
      await sheet.getByRole("list", { name: "Also in this coin" }).getByRole("button").first().click();
      await sheet.getByRole("button", { name: /Cancel limit|Stop DCA/ }).waitFor();
      return;
    }
    const card = page.getByRole("region", { name: "Selected" });
    await card.getByRole("button", { name: "Sell", exact: true }).waitFor();
    assert.match(page.url(), /coin=/);
    await page.waitForTimeout(1_500);
    await page.screenshot(picture("b-desktop-coin") || {});
    await card.getByRole("list", { name: "Also in this coin" }).getByRole("button").first().click();
    await card.getByRole("button", { name: /Cancel limit|Stop DCA/ }).waitFor();
    await page.goBack();
    await tiles(page).first().waitFor();
    assert.equal(page.url(), before, "the browser's Back is one step");
    await aug.click();
    await page.getByRole("button", { name: "Back to your portfolio" }).click();
    await tiles(page).first().waitFor();
    assert.equal(page.url(), before);
    // A form opens beside the map, and the map stays.
    await page.getByRole("region", { name: "Your wallet" }).getByRole("button", { name: "Swap", exact: true }).click();
    await page.locator("[data-side-page]").filter({ visible: true }).waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1_200);
    await page.screenshot(picture("b-desktop-swap") || {});
    await holds(page);
    assert.equal(await tiles(page).first().isVisible(), true);
    assert.equal(page.url(), before, "a form is not a coin's view");
  });

  test(`${frame}: others' trades in your coins are told, and a big one lights its tile`, async (t) => {
    const page = await open(t, frame, { standing: full, options: { reducedMotion: false }, pools: true });
    await eventually(async () => await tiles(page).count() >= 1, "the tiles");
    const line = page.getByRole("region", { name: "Your wallet" }).getByRole("button", { name: /(bought|sold) \$/ });
    await eventually(async () => {
      await stub.emitPoolTrade({ symbol: "AUG", side: "buy", trader: `0x${"7".repeat(64)}`, volume_usd: "1204" });
      return line.isVisible();
    }, "the trade");
    assert.match(await line.innerText(), /bought \$1,204 AUG/);
    await tiles(page).first().locator("[data-side=buy]").waitFor({ state: "attached" });
    await page.screenshot(picture(`b-${frame}-live`) || {});
    await line.click();
    await page.getByRole("button", { name: "Sell", exact: true }).filter({ visible: true }).waitFor();
  });

  for (const [name, opening] of Object.entries({
    "forty coins": { coins: worth(9200, 6100, 4850, 3300, 2700, 2250, 1400, 1150, 980, 610, ...Array.from({ length: 30 }, (_, i) => 320 * 0.83 ** i)) },
    "one coin": { coins: worth(4280), cash: false },
    "nearly all in one": { coins: worth(95_000, 2_100, 900), cash: false },
    "a small coin beside two big ones": { coins: worth(6_200, 3_300, 300), cash: false },
    "only orders": { standing: full, empty: true },
    "an empty wallet": { empty: true },
    "a narrow phone": { standing: full, width: 320 },
    "a wide phone": { standing: full, width: 440 },
    "too few days": { days: 3 },
  } satisfies Record<string, Opening>)) {
    if (/ phone$/.test(name) && frame === "desktop") continue;
    test(`${frame}: ${name}`, async (t) => {
      const page = await open(t, frame, opening);
      if ("standing" in opening) await page.getByRole("button", { name: "Show limits" }).filter({ visible: true }).click({ timeout: 30_000 });
      if (name === "an empty wallet") {
        await page.getByRole("heading", { name: "Your coins show up here" }).waitFor({ timeout: 30_000 });
        assert.equal(await table(page).getByRole("radiogroup").count(), 0);
      } else await tiles(page).first().waitFor({ timeout: 30_000 });
      if (name === "forty coins") {
        assert.equal(await tiles(page).count(), frame === "phone" ? 5 : 9);
        const rest = map(page).getByRole("button", { name: /\d+ more/ });
        await page.waitForTimeout(800);
        await page.screenshot(picture(`b-${frame}-forty`) || {});
        await rest.click();
        await eventually(async () => await table(page).evaluate((at) => at.contains(document.activeElement)), "the table has the keyboard");
      }
      if (name === "nearly all in one") assert.equal(await tiles(page).count(), 1);
      if (name === "only orders") assert.equal(await page.getByRole("radiogroup", { name: "How far back" }).count(), 0, "no line of money that is not there");
      await page.evaluate(() => scrollTo(0, 0));
      await page.waitForTimeout(1_000);
      await page.screenshot({ ...(picture(`b-${frame}-${name.replaceAll(" ", "-")}`) || {}), fullPage: true });
      await holds(page);
    });
  }
}

test("a sale that made money says so, and its card opens on a press, without its dollars", async (t) => {
  const page = await open(t, "desktop", { standing: full });
  await eventually(async () => await tiles(page).count() >= 1, "the tiles");
  await page.getByRole("button", { name: "Share your results" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Show amounts" }).waitFor({ timeout: 20_000 });
  await page.waitForTimeout(6_000);
  await page.screenshot(picture("b-card") || {});
  const told = () => sheet.evaluate((at) => [at.textContent, ...[...at.querySelectorAll("img, [role=img]")].map((image) => image.getAttribute("alt") ?? image.getAttribute("aria-label"))].join(" "));
  assert.doesNotMatch(await told(), /\$\d/);
  await sheet.getByRole("button", { name: "Show amounts" }).click();
  await eventually(async () => /\$\d/.test(await told()), "the amounts");
});

for (const frame of frames) {
  test(`${frame}: with amounts hidden no figure of the wallet is told, by sight or by ear`, async (t) => {
    const page = await open(t, frame, { standing: full });
    await eventually(async () => await tiles(page).count() >= 1, "the tiles");
    await page.evaluate(() => localStorage.setItem("blast.hideBal", "true"));
    await page.reload();
    await eventually(async () => await tiles(page).count() >= 1, "the tiles again");
    await page.waitForTimeout(1_500);
    const told = await page.evaluate(() => ["Your wallet", "Where your money is", "Your portfolio"].map((name) => {
      const at = document.querySelector(`section[aria-label="${name}"]`)!;
      return [(at as HTMLElement).innerText, ...[at, ...at.querySelectorAll("[aria-label], [title]")].map((part) => `${part.getAttribute("aria-label") ?? ""} ${part.getAttribute("title") ?? ""}`)].join(" ");
    }));
    // "DCA waits below $37.2M" is the coin's market cap, not the wallet's money.
    for (const words of told) assert.doesNotMatch(words.replace(/(below|above) \$[\d.]+[KMB]?/g, ""), /\$\d/);
  });
}

test("the keyboard opens a tile's coin, and the ring shows where it is", async (t) => {
  const page = await open(t, "desktop", { standing: full });
  await eventually(async () => await tiles(page).count() >= 2, "the tiles");
  const second = map(page).locator("button[data-map-coin]").nth(1);
  await map(page).locator("button[data-map-coin]").first().focus();
  await page.keyboard.press("Tab");
  assert.equal(await second.evaluate((at) => at === document.activeElement && at.matches(":focus-visible")), true);
  assert.notEqual(await second.evaluate((at) => { const { outlineStyle, boxShadow } = getComputedStyle(at); return outlineStyle === "none" && boxShadow === "none" ? "none" : "ring"; }), "none");
  const coin = await second.getAttribute("data-map-coin");
  await page.keyboard.press("Enter");
  await eventually(async () => decodeURIComponent(page.url()).includes(coin!.split("::")[0]!.slice(0, 12)) || await table(page).locator('[aria-pressed="true"]').count() === 1, "the coin's own view");
});

/** The Portfolio of a computer whose stream can lose its prices: `lose` takes them away, `back` returns them. */
async function openWithStream(t: TestContext) {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  const { page } = home;
  await openOrderService(home);
  await serveDeployedMarkets(page);
  let away = false;
  const told: string[] = [];
  let send: (message: string) => void = () => {};
  await page.routeWebSocket(/\/v1\/socket/, (socket) => {
    send = (message) => socket.send(message);
    socket.connectToServer().onMessage((message) => {
      if (typeof message !== "string") return socket.send(message);
      if (message.includes("usd_price")) told.push(message);
      socket.send(away ? withoutPrices(message) : message);
    });
  });
  await page.goto(`${BASE_URL}/portfolio`, { timeout: 60_000 });
  await eventually(async () => await tiles(page).count() > 1 && told.length > 0, "the tiles and their live prices");
  await page.waitForTimeout(1_000);
  return {
    page,
    lose() { away = true; for (const message of told) send(withoutPrices(message)); },
    back() { away = false; for (const message of told) send(message); },
  };
}

test("a tab that lost its prices keeps the map until the new ones are there", async (t) => {
  const { page, lose, back } = await openWithStream(t);
  const outdated = page.locator("[data-trade-page]").getByText("Not up to date").filter({ visible: true });
  const coins = () => tiles(page).evaluateAll((all) => all.map((tile) => [tile.getAttribute("data-map-coin"), tile.textContent?.includes("$")]));
  const before = await coins();
  lose();
  await page.waitForTimeout(2_000);
  assert.deepEqual(await coins(), before, "the map stands");
  assert.equal(await outdated.count(), 0);
  await eventually(async () => await outdated.count() === 1, "it says that they are old once they stay away");
  assert.deepEqual(await coins(), before);
  back();
  await eventually(async () => await outdated.count() === 0, "the prices are back");
  assert.deepEqual(await coins(), before);
});

test("Sell all ticks no coin by a price that is only kept", async (t) => {
  const { page, lose, back } = await openWithStream(t);
  const list = page.locator("#pf-sheet").getByRole("list", { name: /^Coins / });
  const ticks = () => list.getByRole("checkbox").evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).checked || box.getAttribute("aria-checked") === "true"));
  const open = async () => {
    await page.locator('[data-header-balance="ready"]').click();
    await page.locator("#pf-sheet").getByRole("button", { name: /^Sell all/ }).click();
    await list.first().waitFor();
  };
  await open();
  await eventually(async () => (await ticks()).filter(Boolean).length === 3, "every coin has a price and is ticked");
  lose();
  await eventually(async () => (await ticks()).length === 3 && !(await ticks()).some(Boolean), "no coin stays ticked");
  assert.equal(await list.getByText("Value unknown").count(), 3);
  assert.match(await page.locator("[data-map-coin]").first().innerText(), /\$/, "the page itself keeps the last ones");
  await page.screenshot(picture("sell-all-old-prices") || {});
  back();
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  await page.locator("#pf-sheet").waitFor({ state: "hidden" });
  await open();
  await eventually(async () => (await ticks()).filter(Boolean).length === 3, "with their new prices they are ticked again");
});
