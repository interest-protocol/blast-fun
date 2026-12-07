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

// The controlled fixture has no API. Keep shell background requests from
// compiling unrelated Next routes while the desktop and phone load the page.
const isolateFixtureApi = (target) => target.route("**/*", (route) => {
  const kind = route.request().resourceType();
  return kind === "fetch" || kind === "xhr" ? route.abort() : route.continue();
});

before(async () => {
  await mkdir(output, { recursive: true });
  browser = await chromium.connectOverCDP(process.env.LAUNCH_REVIEW_CDP_URL);
  page = await browser.contexts()[0].newPage();
  await isolateFixtureApi(page);
  page.setDefaultTimeout(20_000);
  // The fixture page compiles on its first request, and a cold dev server
  // takes most of a minute to serve every chunk the document blocks on. The
  // default would fail the whole run on that, with a timeout in place of an
  // answer, so the first navigation gets its own budget.
  await page.goto(origin.href, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.waitForFunction(() => Boolean(globalThis.launchFixture));
});

after(async () => {
  await page?.close();
  await browser?.close();
});

/** The step's own first card: what the column's first card lines up with. */
const stepSurface = () => page.locator("[data-launch-step]").evaluate((body) => {
  const drawn = [...body.querySelectorAll("[data-surface], .card, .seg")].find((element) => { const rect = element.getBoundingClientRect(); return rect.width > 0 || rect.height > 0; });
  return drawn ? Math.round(drawn.getBoundingClientRect().top) : null;
});

const box = (selector) => page.locator(selector).evaluate((element) => {
  const rect = element.getBoundingClientRect();
  return { top: Math.round(rect.top), bottom: Math.round(rect.bottom) };
});

/** Walk to the step the way a creator does: Curve leaves its own step mounted and hidden behind the later ones. */
async function walkTo(step) {
  for (const name of ["coin", "curve", "details", "review"]) {
    await page.evaluate((value) => globalThis.launchFixture.store.set({ step: value }), name);
    await page.waitForFunction((value) => document.querySelector("[data-launch-page]")?.dataset.step === value, name);
    await settle();
    if (name === step) return;
  }
}

/** The column is placed from a resize observation, a frame after the step changes. */
const settle = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

for (const width of [1440, 1280]) {
  for (const step of ["coin", "curve", "details", "review"]) {
    test(`${width}px, ${step}: the launching column clears the step bar`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await settle();
      await walkTo(step);
      await page.waitForFunction(() => Boolean(document.querySelector("#aside [data-aside-card]")));
      await settle();
      const steps = await box("[data-create-steps] > *");
      const card = await box("#aside [data-aside-card]");
      const surface = await stepSurface();
      assert.ok(surface !== null, "the step draws a card of its own");
      assert.ok(card.top > steps.bottom, `the card starts at ${card.top}, above the step bar's own ${steps.top}-${steps.bottom}`);
      assert.ok(Math.abs(card.top - surface) <= 1, `the card starts at ${card.top}, the step's first card at ${surface}`);
      const reset = page.getByRole("button", { name: "Reset draft", exact: true });
      await reset.click({ trial: true });
      const clearOfSteps = await reset.evaluate((button) => (
        button.getBoundingClientRect().right <= document.querySelector("[data-create-steps] > *").getBoundingClientRect().left
      ));
      assert.equal(clearOfSteps, true, "the step bar does not cover Reset draft");
      if (step === "review" && width === 1440) await page.screenshot({ path: `${output}/launch-review-column.png` });
    });
  }
}

test("390px with touch: Reset draft sits in the title row with a 44px target", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: false });
  try {
    const phone = await context.newPage();
    await isolateFixtureApi(phone);
    // The phone context loads the page again, with the same navigation budget.
    phone.setDefaultTimeout(20_000);
    await phone.goto(origin.href, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await phone.waitForFunction(() => Boolean(globalThis.launchFixture));
    await phone.evaluate(() => {
      const { fresh, store } = globalThis.launchFixture;
      store.reset(fresh());
      store.edit((draft) => ({ ...draft, name: "Fluffy Dog", symbol: "FLUFF" }));
    });
    const reset = phone.getByRole("button", { name: "Reset draft", exact: true });
    await reset.waitFor();
    await phone.evaluate(() => document.fonts.ready);

    const measured = await reset.evaluate((button) => {
      const header = button.closest("[data-page-head]");
      const heading = header.querySelector("h1").getBoundingClientRect();
      const centre = button.getBoundingClientRect();
      const x = centre.left + centre.width / 2;
      let touchHeight = 0;
      for (let y = centre.top + 0.5; y < centre.bottom; y++) {
        if (button.contains(document.elementFromPoint(x, y))) touchHeight++;
      }
      return {
        coarse: matchMedia("(pointer: coarse)").matches,
        touchHeight,
        besideTitle: centre.left >= heading.right && centre.top <= heading.bottom && centre.bottom >= heading.top,
        backBarHasReset: Boolean(document.querySelector("[data-back-bar] button")),
      };
    });
    assert.equal(measured.coarse, true, "the case only means anything on a coarse pointer");
    assert.equal(measured.backBarHasReset, false);
    assert.equal(measured.besideTitle, true);
    assert.ok(measured.touchHeight >= 44, `only ${measured.touchHeight}px of Reset draft answers a touch`);
    await phone.screenshot({ path: `${output}/launch-reset-draft-390.png` });
  } finally {
    await context.close();
  }
});

test("Keyboard activation puts Undo in reach and holds it while focused", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => Boolean(globalThis.launchFixture));
  await page.evaluate(() => {
    const { fresh, store } = globalThis.launchFixture;
    store.reset(fresh());
    store.edit((draft) => ({ ...draft, name: "Keyboard coin" }));
  });
  const start = page.getByRole("button", { name: "Reset draft" });
  await start.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${output}/launch-reset-draft-1440.png` });
  await start.focus();
  await page.clock.install();
  await page.keyboard.press("Enter");

  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === "Undo");
  await page.clock.fastForward(8_000);
  assert.equal(await undo.isVisible(), true, "Undo stays available while a keyboard user has focus");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => globalThis.launchFixture.store.get().draft.name === "Keyboard coin");
});

test("Focusing Undo after clicking Reset draft also holds the offer", async () => {
  const pointer = await browser.contexts()[0].newPage();
  try {
    await isolateFixtureApi(pointer);
    await pointer.goto(origin.href, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await pointer.waitForFunction(() => Boolean(globalThis.launchFixture));
    await pointer.evaluate(() => {
      const { fresh, store } = globalThis.launchFixture;
      store.reset(fresh());
      store.edit((draft) => ({ ...draft, name: "Pointer coin" }));
    });
    await pointer.evaluate(() => globalThis.launchFixture.store.set({ step: "review" }));
    const start = pointer.getByRole("button", { name: "Reset draft" });
    await pointer.clock.install();
    await start.click();
    const undo = pointer.getByRole("button", { name: "Undo", exact: true });
    await undo.waitFor();
    assert.equal(await undo.evaluate((button) => button === document.activeElement), false, "clicking Reset draft doesn't steal focus");
    // Moving focus to the action is independent of how the offer was opened.
    await undo.focus();
    await pointer.clock.runFor(64);
    assert.equal(await undo.evaluate((button) => button === document.activeElement), true);
    await pointer.clock.fastForward(8_000);
    assert.equal(await undo.isVisible(), true);
    assert.notEqual(await undo.locator("xpath=ancestor::li").getAttribute("data-removed"), "true");
    await pointer.keyboard.press("Enter");
    await pointer.waitForFunction(() => globalThis.launchFixture.store.get().draft.name === "Pointer coin");
  } finally {
    await pointer.close();
  }
});
