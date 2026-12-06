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
      if (step === "review" && width === 1440) await page.screenshot({ path: `${output}/launch-review-column.png` });
    });
  }
}

/**
 * The back row is shared with Create, and the phone Review step is budgeted to
 * the pixel under it, so the row keeps its 28px while a 44px touch control
 * overhangs it the way the Home link already does. A viewport alone does not
 * catch this: the 44px comes from `pointer: coarse`, so this case brings its
 * own touch context.
 */
test("390px with touch: New coin keeps its 44px target without growing the shared back row", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: false });
  try {
    const phone = await context.newPage();
    // The phone context loads the page again, with the same navigation budget.
    phone.setDefaultTimeout(20_000);
    await phone.goto(origin.href, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await phone.waitForFunction(() => Boolean(globalThis.launchFixture));
    await phone.evaluate(() => globalThis.launchFixture.store.edit((draft) => ({ ...draft, name: "Fluffy Dog", symbol: "FLUFF" })));
    await phone.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent?.includes("New coin")));
    await phone.evaluate(() => document.fonts.ready);

    const measured = await phone.evaluate(() => {
      const button = [...document.querySelectorAll("button")].find((element) => element.textContent?.includes("New coin"));
      const bar = button.closest("[data-back-bar]");
      const link = bar.querySelector("a");
      const centre = button.getBoundingClientRect();
      return {
        coarse: matchMedia("(pointer: coarse)").matches,
        row: Math.round(bar.getBoundingClientRect().height),
        button: Math.round(centre.height),
        link: Math.round(link.getBoundingClientRect().height),
        gap: Math.round(centre.left - link.getBoundingClientRect().right),
        middle: button.contains(document.elementFromPoint(centre.left + centre.width / 2, centre.top + centre.height / 2)),
        // Measure the actual hit area, from the middle of each CSS pixel,
        // so the sticky header cannot hide part of either button.
        band: [button, link].map((node) => {
          const edge = node.getBoundingClientRect();
          const x = edge.left + edge.width / 2;
          let live = 0;
          for (let y = edge.top + 0.5; y < edge.bottom; y++) if (node.contains(document.elementFromPoint(x, y))) live++;
          return live;
        }),
      };
    });
    assert.equal(measured.coarse, true, "the case only means anything on a coarse pointer");
    assert.equal(measured.row, 28, `the shared back row grew to ${measured.row}px, which moves every phone layout under it`);
    assert.ok(measured.button >= 44, `the touch target is ${measured.button}px`);
    assert.ok(measured.link >= 44, `the Home link's touch target is ${measured.link}px`);
    assert.ok(measured.gap >= 8, `the two controls are ${measured.gap}px apart`);
    assert.equal(measured.middle, true, "a touch at the button's centre reaches the button");
    const [buttonBand, linkBand] = measured.band;
    assert.ok(buttonBand >= 44, `only ${buttonBand}px of New coin answers a touch`);
    assert.ok(linkBand >= 44, `only ${linkBand}px of Home answers a touch`);
    await phone.screenshot({ path: `${output}/launch-new-coin-390.png` });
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
  const start = page.getByRole("button", { name: "New coin" });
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

test("Focusing Undo after clicking New coin also holds the offer", async () => {
  const pointer = await browser.contexts()[0].newPage();
  try {
    await pointer.goto(origin.href, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await pointer.waitForFunction(() => Boolean(globalThis.launchFixture));
    await pointer.evaluate(() => {
      const { fresh, store } = globalThis.launchFixture;
      store.reset(fresh());
      store.edit((draft) => ({ ...draft, name: "Pointer coin" }));
    });
    const start = pointer.getByRole("button", { name: "New coin" });
    await pointer.clock.install();
    await start.click();
    const undo = pointer.getByRole("button", { name: "Undo", exact: true });
    await undo.waitFor();
    assert.equal(await undo.evaluate((button) => button === document.activeElement), false, "clicking New coin doesn't steal focus");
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
