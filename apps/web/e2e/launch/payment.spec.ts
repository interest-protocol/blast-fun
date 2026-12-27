import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright-core";

import { alive, openHome, VIEWER } from "../lib/home.ts";

/** Launch opens the review at a phone and a desktop width, with everything it costs and Confirm in view. */
async function reviewKeepsConfirmInView(page: Page, theme: string) {
  for (const width of [320, 1414]) {
    await page.setViewportSize({ width, height: 700 });
    await page.locator("[data-launch]").click();
    const review = page.getByRole("dialog", { name: /Northern Lights/ });
    await review.waitFor();
    const confirm = review.locator("[data-confirm-launch]");
    await confirm.getByText("Confirm launch", { exact: true }).waitFor();
    for (const said of ["Creation fee", "Gas reserve", "Required balance", "Curve and pool locked"]) assert.equal(await review.getByText(said, { exact: true }).count(), 1, said);
    const box = (await confirm.boundingBox())!;
    assert.ok(box.y >= 0 && box.y + box.height <= 700, "Confirm stays in view");
    if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/review-${theme}-${width}.png` });
    await page.keyboard.press("Escape");
    await review.waitFor({ state: "hidden" });
    // Launch does not open the review again in the moment after it closed. Take this off once it does.
    await page.waitForTimeout(1_000);
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`Launch payment in ${theme} keeps the draft and a single action through mode changes and the review`, async t => {
    const { page, wallet } = await openHome(t, { signedIn: true, path: "/launch", theme, reducedMotion: true });
    let atoms = "1436236979";
    await page.route(url => url.searchParams.has("balance_coin"), route => route.fulfill({ json: {
      address: VIEWER.address, coin_type: new URL(route.request().url()).searchParams.get("balance_coin"),
      atoms, as_of_ms: Date.now(),
    } }));
    await page.reload({ waitUntil: "domcontentloaded" });
    const form = page.locator("[data-launch-page] [data-transaction-form]");
    const action = page.locator("[data-launch]");
    const toggle = page.getByRole("switch", { name: "Post-quantum publishing" });
    await action.getByText("Add 1.57 SUI", { exact: true }).waitFor();
    const ticker = page.locator('[data-f="symbol"]');
    await ticker.fill("GLOW");
    await ticker.press("Enter");
    // The button says the first thing to do, a row what comes after it.
    await form.getByText("Add name and logo").waitFor();
    for (const on of [false, true]) {
      if (on) await toggle.click();
      await action.getByText(on ? "Add 1.07 SUI" : "Add 1.57 SUI", { exact: true }).waitFor();
      for (const width of [320, 407, 768, 1054, 1414]) {
        await page.setViewportSize({ width, height: 900 });
        await action.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
        const rows = await form.locator("dl:visible").last().locator("dd").evaluateAll(nodes => nodes.map(node => {
          const { right, top } = node.getBoundingClientRect();
          return { right, top, overflow: document.documentElement.scrollWidth > innerWidth };
        }));
        assert.equal(rows.length, 3, "what is needed, what is held, what comes next");
        assert.ok(rows.every((row, i) => !row.overflow && Math.abs(row.right - rows[0]!.right) < 1 && (!i || row.top > rows[i - 1]!.top)));
        if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/payment-${theme}-${width}-${on}.png` });
      }
    }
    await page.locator('[data-f="first_buy"]').fill("1");
    await action.getByText("Add 2.07 SUI", { exact: true }).waitFor();
    await action.click();
    const sheet = page.getByRole("dialog");
    await sheet.waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    await toggle.click();

    // Enough SUI and a whole coin: Launch opens the review, and nothing is signed before its Confirm.
    atoms = "50000000000";
    const named = page.waitForResponse((response) => response.ok() && response.request().method() === "PUT" && !!response.request().postData()?.includes("Northern Lights"));
    await page.locator('[data-f="name"]').fill("Northern Lights");
    await page.locator('[data-launch-page] input[type="file"]').first().setInputFiles("public/blast-ui/coins/v1-wheels.jpg");
    await page.getByRole("button", { name: /^Replace logo/ }).waitFor();
    await named;
    await page.reload({ waitUntil: "domcontentloaded" });
    await action.getByText("Launch $GLOW", { exact: true }).waitFor();
    await alive(action);
    await reviewKeepsConfirmInView(page, theme);
    assert.equal(await ticker.inputValue(), "GLOW");
    assert.equal(await page.locator('[data-f="first_buy"]').inputValue(), "1");
    assert.deepEqual(wallet.requests(), []);
  });
}
