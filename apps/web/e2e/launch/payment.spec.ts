import assert from "node:assert/strict";
import test from "node:test";
import { openHome, VIEWER } from "../lib/home.ts";

for (const theme of ["light", "dark"] as const) {
  test(`Launch payment in ${theme} keeps the draft and a single action through mode changes`, async t => {
    const { page, wallet } = await openHome(t, { signedIn: true, path: "/launch", theme, reducedMotion: true });
    await page.route(url => url.searchParams.has("balance_coin"), route => route.fulfill({ json: {
      address: VIEWER.address, coin_type: new URL(route.request().url()).searchParams.get("balance_coin"),
      atoms: "1436236979", as_of_ms: Date.now(),
    } }));
    await page.reload({ waitUntil: "domcontentloaded" });
    const payment = page.getByLabel("Launch payment");
    const action = page.locator("[data-launch]");
    const toggle = page.getByRole("switch", { name: "Post-quantum publishing" });
    await page.getByText("Add 1.57 SUI to continue.").waitFor();
    assert.equal(await action.innerText(), "Add funds");
    const ticker = page.locator('[data-f="symbol"]');
    await ticker.fill("GLOW");
    await ticker.press("Enter");
    await page.getByText("Add name and logo").waitFor();
    for (const on of [false, true]) {
      if (on) await toggle.click();
      await payment.getByText(on ? "Launch fee" : "Creation fee").waitFor();
      await page.getByText(on ? "Add 1.07 SUI to continue." : "Add 1.57 SUI to continue.").waitFor();
      for (const width of [320, 407, 768, 1054, 1414]) {
        await page.setViewportSize({ width, height: 900 });
        await action.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
        const rows = await payment.locator("dd").evaluateAll(nodes => nodes.map(node => {
          const { right, top } = node.getBoundingClientRect();
          return { right, top, overflow: document.documentElement.scrollWidth > innerWidth };
        }));
        assert.equal(rows.length, 4);
        assert.ok(rows.every((row, i) => !row.overflow && row.right === rows[0]!.right && (!i || row.top > rows[i - 1]!.top)));
        if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/payment-${theme}-${width}-${on}.png` });
      }
    }
    await page.locator('[data-f="first_buy"]').fill("1");
    await page.getByText("Add 2.07 SUI to continue.").waitFor();
    await action.click();
    const sheet = page.getByRole("dialog");
    await sheet.waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    assert.equal(await ticker.inputValue(), "GLOW");
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    assert.equal(await page.locator('[data-f="first_buy"]').inputValue(), "1");
    assert.deepEqual(wallet.requests(), []);
  });
}
