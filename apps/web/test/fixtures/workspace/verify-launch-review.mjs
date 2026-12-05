import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

// Every step of /launch keeps the right column level with the step itself.
// Create and Launch keep a visited step mounted and hidden; a hidden element
// reports an empty box at the page's origin, so a shell that measured it put
// the column's card at the top of the page, with the step bar drawn across it.
const origin = new URL(process.env.LAUNCH_REVIEW_FIXTURE_URL ?? "http://127.0.0.1:42863/launch");
assert.equal(origin.hostname, "127.0.0.1", "Use the controlled loopback fixture");
assert.ok(process.env.LAUNCH_REVIEW_CDP_URL, "Set LAUNCH_REVIEW_CDP_URL to the task-owned browser");
assert.ok(process.env.LAUNCH_REVIEW_EVIDENCE_DIR, "Set LAUNCH_REVIEW_EVIDENCE_DIR to a task output folder");
const output = process.env.LAUNCH_REVIEW_EVIDENCE_DIR;
let browser;
let page;

before(async () => {
  await mkdir(output, { recursive: true });
  browser = await chromium.connectOverCDP(process.env.LAUNCH_REVIEW_CDP_URL);
  page = await browser.contexts()[0].newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(origin.href, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(globalThis.launchFixture));
});

after(async () => {
  await page?.close();
  await browser?.close();
});

/** The step's own first card: what the column's first card lines up with. */
const stepSurface = () => page.locator("[data-launch-step]").evaluate((body) => {
  const drawn = [...body.querySelectorAll("[data-surface], .card, .sbox, .seg")].find((element) => { const box = element.getBoundingClientRect(); return box.width > 0 || box.height > 0; });
  return drawn ? Math.round(drawn.getBoundingClientRect().top) : null;
});

const box = (selector) => page.locator(selector).evaluate((element) => {
  const rect = element.getBoundingClientRect();
  return { top: Math.round(rect.top), bottom: Math.round(rect.bottom) };
});

for (const width of [1440, 1280]) {
  for (const step of ["coin", "curve", "details", "review"]) {
    test(`${width}px, ${step}: the launching column clears the step bar`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((name) => globalThis.launchFixture.store.set({ step: name }), step);
      await page.waitForFunction((name) => document.querySelector("[data-launch-page]")?.dataset.step === name, step);
      await page.waitForFunction(() => Boolean(document.querySelector("#aside [data-aside-card]")));
      const steps = await box("[data-create-steps] > *");
      const card = await box("#aside [data-aside-card]");
      const surface = await stepSurface();
      assert.ok(surface !== null, "the step draws a card of its own");
      assert.ok(card.top > steps.bottom, `the card starts at ${card.top}, above the step bar's own ${steps.top}-${steps.bottom}`);
      assert.ok(Math.abs(card.top - surface) <= 1, `the card starts at ${card.top}, the step's first card at ${surface}`);
      if (step === "review" && width === 1440) await page.screenshot({ path: `${output}/launch-review-column.png` });
    });
  }
}
