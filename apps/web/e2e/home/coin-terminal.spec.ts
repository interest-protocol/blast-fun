import assert from "node:assert/strict";
import { test } from "node:test";

import { HOME_HOLDERS_DEFAULT } from "@blast/core/modules/social/contracts/coin-market.ts";
import { COINS, openHome, stub } from "../lib/home.ts";

const path = "/coin/" + encodeURIComponent(COINS.AUG!.coinType);

test("phone thesis sheet validates evidence and keeps the unsent draft when cancelled", async t => {
  const { page } = await openHome(t, { frame: "phone", path, signedIn: true, reducedMotion: true });
  const button = (name: RegExp) => page.getByRole("button", { name });
  await page.getByRole("tab", { name: /^Theses/ }).click();
  await button(/your thesis on/i).click();
  const body = page.locator("textarea:visible").first();
  const text = "Watching liquidity and returning buyers after graduation.";
  await body.fill(text);
  await page.getByText("Bullish", { exact: true }).click();
  await button(/Add evidence link/).click();
  const link = page.getByLabel("Evidence link 1", { exact: true });
  assert.equal(await link.evaluate(input => input === document.activeElement), true);
  await link.fill("invalid");
  assert.equal(await link.getAttribute("aria-invalid"), "true");
  await link.fill("https://example.org/research");
  assert.notEqual(await link.getAttribute("aria-invalid"), "true");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await page.getByText("Source 1 · example.org", { exact: true }).waitFor();
  await button(/^Disclosure/).click();
  const consent = page.getByRole("checkbox", { name: /Share the wallet/ });
  assert.equal(await consent.isChecked(), false);
  await consent.click();
  await page.getByText("Wallet public", { exact: true }).waitFor();
  await consent.click();
  await button(/Remove link 1/).click();
  assert.equal(await link.count(), 0);
  await button(/^Cancel$/).click();
  await button(/Continue draft/).click();
  assert.equal(await body.inputValue(), text);
});

for (const frame of ["phone", "desktop"] as const) {
  test(frame + " coin chart and bounded activity retain their positions", async t => {
    const { page } = await openHome(t, { frame, path });
    const activity = page.getByRole("region", { name: "Trading activity" });
    const trades = activity.getByRole("tab", { name: /^Trades/ });
    const panel = activity.locator('[data-activity-panel="trades"]');
    const rows = panel.locator('[aria-label="Recent trades"] > li');
    await activity.getByRole("tab", { name: /^Holders/, selected: true }).waitFor();
    assert.equal(await rows.count(), 0, "hidden trades wait for the first visit");
    await trades.click();
    await rows.nth(24).waitFor({ state: "attached" });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    const chart = page.locator('[class*="marketChart"]').first();
    assert.equal(await chart.evaluate(e => getComputedStyle(e, "::before").backgroundImage), "none");
    const box = await panel.boundingBox();
    assert.ok(box && box.height <= 480);
    await activity.evaluate(e => e.scrollIntoView({ block: "center" }));
    const loaded = await rows.count();
    await panel.getByRole("button", { name: "Show more", exact: true }).click();
    await rows.nth(loaded).waitFor({ state: "attached" });
    assert.ok(await panel.evaluate(e => e.scrollTop > 0));
    const before = await rows.count();
    await panel.evaluate(e => { e.scrollTop = e.scrollHeight; });
    await rows.nth(before).waitFor({ state: "attached" });
    const scroll = await panel.evaluate(e => e.scrollTop);
    assert.ok(scroll > 0);
    const first = await trades.boundingBox();
    await activity.getByRole("tab", { name: /^Theses/ }).click();
    await activity.getByText("No thesis on this launch yet.", { exact: false }).first().waitFor();
    const after = await trades.boundingBox();
    assert.ok(first && after && Math.abs(first.y - after.y) < 2);
    assert.ok((await activity.getByRole("tabpanel").boundingBox())!.height < box.height);
    await trades.click();
    assert.equal(await panel.evaluate(e => e.scrollTop), scroll);
  });
}

test("holders scroll to the last rank automatically, keep position and copy the full address", async t => {
  const { page, context } = await openHome(t, { frame: "phone", path });
  const holders = page.locator('[data-activity-panel="holders"]');
  await page.getByRole("button", { name: /^Show [0-9]+ holders/ }).click();
  const rows = holders.locator("tr[data-stat]");
  await rows.nth(49).waitFor({ state: "attached" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const copy = rows.first().getByRole("button", { name: /Copy address/ });
  assert.ok((await copy.boundingBox())!.height >= 44);
  await copy.click();
  await rows.first().getByRole("button", { name: "Copied" }).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^0x[0-9a-f]{64}$/);
  const count = (await stub.state()).coins.find(coin => coin.symbol === "AUG")!.holders;
  for (let loaded = 50; loaded < count; loaded += 50) {
    const rank = Math.min(loaded + 50, count);
    assert.equal(await holders.getByRole("button", { name: "Show more", exact: true }).count(), 0);
    await holders.evaluate(e => { e.scrollTop = e.scrollHeight - e.clientHeight - 80; });
    await rows.nth(rank - 1).waitFor({ state: "attached" });
  }
  assert.equal(await holders.getByRole("button", { name: "Show more", exact: true }).count(), 0);
  assert.equal(await rows.count(), count);
  assert.equal(await rows.evaluateAll(items => new Set(items.map(item => item.getAttribute("data-stat"))).size), count);
  assert.equal(await holders.getByText("Showing the top 100 holders", { exact: true }).count(), 0);
  const scroll = await holders.evaluate(e => e.scrollTop);
  await page.getByRole("tab", { name: /^Trades/ }).click();
  await page.getByRole("tab", { name: /^Holders/ }).click();
  assert.equal(await holders.evaluate(e => e.scrollTop), scroll);
});

test("older holder responses expand once on scroll using the existing top 100 read", async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  const limits: number[] = [];
  await page.route(url => url.pathname.endsWith("/holders") && url.searchParams.has("holder_wallet"), async route => {
    const url = new URL(route.request().url());
    limits.push(Number(url.searchParams.get("limit") ?? HOME_HOLDERS_DEFAULT));
    url.searchParams.delete("after_rank");
    await route.fallback({ url: url.href });
  });
  // Holders is the initial tab, so install the legacy response before the first read.
  await page.reload({ waitUntil: "domcontentloaded" });
  const holders = page.locator('[data-activity-panel="holders"]');
  const rows = holders.locator("tr[data-stat]");
  await rows.nth(49).waitFor({ state: "attached" });
  await holders.evaluate(e => { e.scrollTop = e.scrollHeight; });
  await rows.nth(99).waitFor({ state: "attached" });
  assert.equal(await rows.count(), 100);
  assert.deepEqual([...new Set(limits)], [50, 100]);
  assert.equal(await holders.getByText("Showing the top 100 holders", { exact: true }).count(), 1);
  assert.equal(await holders.getByText("Show more", { exact: true }).count(), 0);
});

test("failed holder pagination offers retry at the bottom and keeps the previous ranks", async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  const holders = page.locator('[data-activity-panel="holders"]');
  const rows = holders.locator("tr[data-stat]");
  await page.route(url => url.pathname.endsWith("/holders") && url.searchParams.get("after_rank") === "50",
    route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.getByRole("tab", { name: /^Holders/ }).click();
  await rows.nth(49).waitFor({ state: "attached" });
  await holders.evaluate(e => { e.scrollTop = e.scrollHeight - e.clientHeight - 80; });
  const retry = holders.getByRole("button", { name: "Retry", exact: true });
  await retry.waitFor();
  const panel = await holders.boundingBox();
  const button = await retry.boundingBox();
  assert.ok(panel && button && button.y >= panel.y && button.y + button.height <= panel.y + panel.height + 1);
  assert.equal(await rows.count(), 50);
  assert.equal(await holders.getByText("Show more", { exact: true }).count(), 0);
  await retry.click();
  await rows.nth(99).waitFor({ state: "attached" });
  assert.equal(await retry.count(), 0);
});

test("an open receipt pauses history loading and the timestamp links back to the exact trade", async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  const panel = page.locator('[data-activity-panel="trades"]');
  await page.getByRole("tab", { name: /^Trades/ }).click();
  await panel.waitFor({ state: "visible" });
  const row = panel.locator('[aria-label="Recent trades"] > li').first();
  const receipt = row.locator("button[aria-controls][aria-expanded]").first();
  // The dollar quote can arrive after the initial render. Wait for the second
  // page of the busy fixture so its automatic fill is not counted as a receipt read.
  await panel.locator('[aria-label="Recent trades"] > li').nth(50).waitFor({ state: "attached" });
  const cursors: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/activity") && url.searchParams.has("cursor")) cursors.push(url.search);
  });
  await receipt.press("Enter");
  assert.equal(await receipt.getAttribute("aria-expanded"), "true");
  await panel.evaluate(async e => {
    e.scrollTop = e.scrollHeight;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await panel.evaluate(e => e.scrollTop > 0), true);
  assert.deepEqual(cursors, []);
  await panel.evaluate(e => { e.scrollTop = 0; });
  await receipt.press("Enter");
  const link = row.locator('a[href*="activity="]').first();
  const position = (await link.getAttribute("href"))!.split("activity=")[1]!;
  await link.click();
  await page.locator('[id="activity-' + position + '"][aria-current="true"]').first().waitFor({ state: "attached" });
  assert.equal(await panel.getByText("Flow", { exact: true }).count(), 0);
});

test("signed-out fees show both assets, distributions and actual burns without a reward feed", async t => {
  const { page } = await openHome(t, { frame: "phone", path });
  const details = page.getByRole("region", { name: "Coin details" });
  await details.getByText("Sold on the curve", { exact: true }).waitFor();
  await details.getByRole("heading", { name: "Launch history" }).waitFor();
  assert.equal(await details.getByText("August on the stub").count(), 0);
  await page.getByRole("tab", { name: /^Trades/ }).click();
  await details.getByRole("tab", { name: "Fees", exact: true }).click();
  const totals = details.getByRole("region", { name: "Fee allocation" });
  await totals.getByText("0.5 SUI", { exact: true }).waitFor();
  assert.match(await totals.innerText(), /1,000 AUG/);
  assert.match(await totals.innerText(), /Holders\s*27%\s*0\.135 SUI/);
  assert.match(await totals.innerText(), /Spent on buybacks\s*0\.04 SUI\s*Burned\s*30 AUG/);
  assert.equal(await page.getByText(/Rewards & history|Events, newest first|^Events$/).count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
});
