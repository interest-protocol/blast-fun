/**
 * Price alerts on the real coin page, against the stub's list: one is set from the bell and from the + beside the
 * scale, moved by its line, taken away, and said on any page once it was reached.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright-core";

import { COINS, openHome, stub, type Frame } from "../lib/home.ts";

const coin = COINS.MOON!;
const path = `/coin/${encodeURIComponent(coin.coinType)}`;
const shots = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const panel = (page: Page) => page.getByRole("dialog", { name: "Price alert" });

async function openChart(t: TestContext, frame: Frame) {
  const { page } = await openHome(t, { frame, path, signedIn: true, reducedMotion: true });
  await page.locator("[data-kline-plot] canvas").first().waitFor({ state: "attached", timeout: 30_000 });
  return page;
}
const writes = (page: Page) => {
  const sent: { method: string; url: string; body: { level?: string; direction?: string; unit?: string } | null }[] = [];
  page.on("request", (request) => { if (request.method() !== "GET" && /\/me\/price-alerts\//.test(request.url()) && !request.url().endsWith("/seen")) sent.push({ method: request.method(), url: request.url(), body: request.postDataJSON() as never }); });
  return sent;
};

test("desktop: the bell sets an alert, its line moves and goes, and a reached one is said on another page", async (t) => {
  const page = await openChart(t, "desktop"), sent = writes(page);
  await page.getByRole("button", { name: "Price alert", exact: true }).click();
  await panel(page).getByRole("heading", { name: /^Alert me at \$/ }).waitFor();
  assert.equal(await panel(page).getByRole("button", { name: "+5%" }).getAttribute("aria-pressed"), "true");
  await panel(page).getByRole("button", { name: "+10%" }).click();
  await shot(page, "alert-desktop-panel");
  await panel(page).getByRole("button", { name: "Set alert" }).click();
  await panel(page).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Price alert, 1 on this coin" }).waitFor();
  assert.deepEqual([sent.length, sent[0]!.method, sent[0]!.body!.direction, sent[0]!.body!.unit], [1, "PUT", "above", "market_cap_usd"]);
  await page.waitForTimeout(600);
  await shot(page, "alert-desktop-line");

  assert.equal((await stub.reachPriceAlert("MOON")).reached, true);
  await page.goto(new URL("/notifications", page.url()).href, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const said = page.locator("[data-sonner-toast]").filter({ hasText: /MOON reached your \$.* alert/ });
  await said.getByRole("link", { name: "View chart" }).waitFor({ timeout: 30_000 });
  const row = page.locator('section[aria-label="You"]').getByText(/Rose to your \$.* market cap alert/);
  await row.waitFor({ timeout: 30_000 });
  await shot(page, "alert-desktop-reached");
  await page.reload();
  await row.waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1_500);
  assert.equal(await said.count(), 0, "said once");
});

test("desktop: the + beside the scale sets one where the pointer is, a drag moves it and its cross takes it away", async (t) => {
  const page = await openChart(t, "desktop"), sent = writes(page);
  await page.getByRole("button", { name: "Price alert", exact: true }).waitFor();
  const here = page.getByRole("button", { name: "Set a price alert here" });
  await page.waitForTimeout(1_000);
  const plot = (await page.locator("[data-kline-plot]").first().boundingBox())!;
  const x = plot.x + 200, y = plot.y + 180;
  await page.mouse.move(x, y - 10);
  await page.mouse.move(x, y);
  await here.waitFor();
  const button = (await here.boundingBox())!;
  assert.ok(Math.abs(button.y + button.height / 2 - y) <= 1, "at the pointer's height");
  await page.mouse.move(button.x + button.width / 2, y);
  await page.mouse.dblclick(button.x + button.width / 2, y);
  await page.getByRole("button", { name: "Price alert, 1 on this coin" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(sent.length, 1, "a double click sets one");
  const level = Number(sent[0]!.body!.level);
  assert.equal(sent[0]!.body!.direction, "below");
  await shot(page, "alert-desktop-here");
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const by of [10, 30, 60]) await page.mouse.move(x, y + by);
  await page.mouse.up();
  await page.waitForTimeout(500);
  assert.equal(sent.length, 2);
  assert.ok(Number(sent[1]!.body!.level) < level, "lower on the chart is a lower amount");
  await shot(page, "alert-desktop-moved");
  // The cross ends the line's name, beside the + at the price scale.
  const scale = button.x + button.width;
  await page.mouse.click(scale - 48, y + 60);
  await page.getByRole("button", { name: "Price alert", exact: true }).waitFor();
  assert.equal(sent.at(-1)!.method, "DELETE");
  await page.keyboard.press("Escape");
});

test("desktop: from the keyboard an alert is set at a typed amount, moved, and removed, and the bell has the focus after it", async (t) => {
  const page = await openChart(t, "desktop"), sent = writes(page);
  const bell = page.getByRole("button", { name: /^Price alert/ }).first(), level = panel(page).getByRole("textbox", { name: "Market cap in dollars" });
  await bell.focus();
  await page.keyboard.press("Enter");
  const now = Number(await level.inputValue());
  assert.ok(now > 0);
  await level.fill(String(Math.round(now * 2) + 7));
  await shot(page, "alert-desktop-typed");
  await page.keyboard.press("Enter");
  await panel(page).waitFor({ state: "detached" });
  assert.equal(sent[0]!.body!.level, String(Math.round(now * 2) + 7), "every digit of it");
  assert.equal(await bell.evaluate((element) => element === document.activeElement), true);
  await page.keyboard.press("Enter");
  await panel(page).getByRole("button", { name: /^Move the alert at/ }).click();
  await panel(page).getByRole("heading", { name: /^Move the alert to \$/ }).waitFor();
  const press = panel(page).getByRole("button", { name: /^(Move alert|Set alert|Already set)$/ });
  await level.fill("");
  await level.blur();
  assert.deepEqual([await level.getAttribute("aria-invalid"), await press.isDisabled()], ["true", true], "no amount, nothing to send");
  await panel(page).getByRole("button", { name: "+25%" }).click();
  assert.equal(await press.isDisabled(), false, "a percentage puts the line somewhere again");
  await level.fill(String(Math.round(now * 3)));
  await panel(page).getByRole("button", { name: "Move alert" }).click();
  await panel(page).waitFor({ state: "detached" });
  assert.deepEqual([sent[1]!.url === sent[0]!.url, sent[1]!.body!.level], [true, String(Math.round(now * 3))]);
  await bell.click();
  await level.fill(`${Math.round(now * 3)}.00`);
  assert.deepEqual([await press.textContent(), await press.isDisabled()], ["Already set", true]);
  await panel(page).getByRole("button", { name: /^Remove the alert at/ }).click();
  await panel(page).getByRole("list", { name: "Your alerts on this coin" }).waitFor({ state: "detached" });
  assert.equal(await panel(page).evaluate((element) => element === document.activeElement), true);
});

test("two tabs that hear of a crossing at once say it once", async (t) => {
  const page = await openChart(t, "desktop");
  await page.getByRole("button", { name: "Price alert", exact: true }).click();
  await panel(page).getByRole("button", { name: "Set alert" }).click();
  await panel(page).waitFor({ state: "detached" });
  assert.equal((await stub.reachPriceAlert("MOON")).reached, true);
  const other = await page.context().newPage(), url = new URL("/notifications", page.url()).href;
  await Promise.all([page, other].map((tab) => tab.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 })));
  const said = [page, other].map((tab) => tab.locator("[data-sonner-toast]").filter({ hasText: /MOON reached your/ }));
  await Promise.any(said.map((toast) => toast.waitFor({ timeout: 30_000 })));
  await page.waitForTimeout(3_000);
  assert.equal((await Promise.all(said.map((toast) => toast.count()))).reduce((sum, count) => sum + count, 0), 1);
});

test("phone: Chart settings opens the alert over the lower part, and the chart with its line stays above it", async (t) => {
  const page = await openChart(t, "phone"), sent = writes(page);
  await page.getByRole("button", { name: "Chart settings" }).tap();
  await page.getByRole("button", { name: /^Price alert/ }).tap();
  await panel(page).getByRole("heading", { name: /^Alert me at \$/ }).waitFor();
  await page.waitForTimeout(600);
  await shot(page, "alert-phone-panel");
  const sheet = (await panel(page).boundingBox())!, plot = (await page.locator("[data-kline-plot]").first().boundingBox())!;
  assert.ok(plot.y >= 0 && plot.y + 200 < sheet.y, "the chart stands above the sheet");
  for (const button of await panel(page).getByRole("button").all()) assert.ok((await button.boundingBox())!.height >= 44, "a finger's height");
  const title = panel(page).getByRole("heading");
  const before = await title.textContent();
  await panel(page).getByRole("button", { name: "−10%" }).tap();
  await page.waitForTimeout(400);
  assert.notEqual(await title.textContent(), before);
  await shot(page, "alert-phone-below");
  await panel(page).getByRole("button", { name: "Set alert" }).tap();
  await panel(page).waitFor({ state: "detached" });
  assert.equal(sent[0]!.body!.direction, "below");
  await page.waitForTimeout(600);
  await shot(page, "alert-phone-line");
});
