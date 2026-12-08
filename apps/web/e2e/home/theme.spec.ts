import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import type { Locator, Page } from "playwright-core";

import { openHome } from "../lib/home.ts";

const artifacts = process.env.E2E_ARTIFACTS;
const widths = [320, 407, 768, 1054, 1414];
const palette = {
  "--c-bg": "--bg",
  "--c-card": "--card",
  "--c-raised": "--raised",
  "--c-ink": "--ink",
  "--c-ink-2": "--ink-2",
  "--c-muted": "--muted",
  "--c-line": "--hair",
  "--c-pink-text": "--pink-text",
  "--c-up": "--up",
  "--c-down": "--down",
  "--ln-new": "--c-lane-new",
  "--ln-almost": "--c-lane-mid",
  "--ln-grad": "--c-lane-done",
};

async function glassOf(dialog: Locator) {
  return dialog.evaluate((element) => {
    const layer = element.closest(".k-glass-thick") ?? element.querySelector(".k-glass-thick");
    if (!layer) return null;
    const style = getComputedStyle(layer);
    return {
      ink: style.getPropertyValue("--c-ink").trim(),
      sharedInk: style.getPropertyValue("--ink").trim(),
      background: style.backgroundColor,
      backdrop: style.backdropFilter,
    };
  });
}

for (const theme of ["light", "dark"] as const) {
  test("Home lists, Search and Swap use the shared " + theme + " palette", async (t) => {
    const { page, row } = await openHome(t, { theme, signedIn: true, reducedMotion: true });
    if (artifacts) await mkdir(artifacts, { recursive: true });

    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const mobile = width < 761;
      const home = page.locator(mobile ? "[data-phone-home]" : "[data-desktop-home]");
      await home.waitFor();
      await row("MOON").waitFor();
      await home.getByRole("button", { name: mobile ? "Your profile" : "Account", exact: true }).waitFor();
      const resolved = await home.evaluate((element, roles) => {
        const style = getComputedStyle(element);
        // Paint the shared ink and compare it with the kit text the layout actually renders.
        const probe = document.createElement("span");
        probe.style.color = "var(--ink)";
        element.append(probe);
        const sharedInk = getComputedStyle(probe).color;
        probe.remove();
        const kitText = element.querySelector("[data-kit]") ?? element;
        return {
          inkPainted: getComputedStyle(kitText).color === sharedInk,
          scheme: style.colorScheme,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          mismatches: Object.entries(roles).filter(([alias, token]) => {
            const actual = style.getPropertyValue(alias).trim();
            return !actual || actual !== style.getPropertyValue(token).trim();
          }),
        };
      }, palette);
      assert.equal(resolved.scheme, theme);
      assert.deepEqual(resolved.mismatches, [], "the kit and the shell resolve to the same palette");
      assert.ok(resolved.inkPainted, "kit text paints the shared ink");
      assert.ok(resolved.overflow <= 1, "the page stays inside the viewport");

      if (artifacts) await page.screenshot({ path: join(artifacts, width + "-" + theme + ".png") });
      if (width !== 407 && width !== 1414) continue;

      const nav = page.getByRole("navigation", { name: "Main" });
      await nav.getByRole("button", { name: "Search", exact: true }).click();
      const search = page.getByRole("dialog").filter({ has: page.getByRole("combobox", { name: /^Search/ }) });
      await search.waitFor();
      await search.getByRole("option").first().waitFor();
      const surface = await glassOf(search);
      assert.ok(surface, "search uses the shared glass layer");
      assert.ok(surface.ink);
      assert.equal(surface.ink, surface.sharedInk);
      assert.notEqual(surface.background, "rgba(0, 0, 0, 0)");
      assert.match(surface.backdrop, /blur/);
      if (artifacts) await page.screenshot({ path: join(artifacts, width + "-" + theme + "-search.png") });

      await page.keyboard.press("Escape");
      await search.waitFor({ state: "hidden" });

      await nav.getByRole("button", { name: "Swap", exact: true }).click();
      const swap = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Swap", exact: true }) });
      await swap.waitFor();
      assert.deepEqual(await glassOf(swap), surface, "Swap and Search use the same material");
      if (artifacts) await page.screenshot({ path: join(artifacts, width + "-" + theme + "-swap.png") });
      await page.emulateMedia({ contrast: "more" });
      try {
        const solid = await glassOf(swap);
        assert.equal(solid?.backdrop, "none", "higher contrast disables blur");
        assert.match(solid?.background ?? "", /^rgb\(/, "higher contrast uses an opaque fill");
      } finally {
        await page.emulateMedia({ contrast: null });
      }
      await page.keyboard.press("Escape");
      await swap.waitFor({ state: "hidden" });
    }
  });
}

/** The focused row's fill against the glass it sits on, read from the computed style. */
async function rowOnSurface(page: Page) {
  return page.evaluate(() => {
    const row = document.activeElement as HTMLElement | null;
    const surface = row?.closest(".k-glass-thick");
    if (!row || !surface) return null;
    const style = getComputedStyle(surface);
    return {
      row: getComputedStyle(row).backgroundColor,
      surface: style.backgroundColor,
      backdrop: style.backdropFilter,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

for (const theme of ["dark", "light"] as const) {
  test("desktop " + theme + ": a keyboard-focused menu row shows on the glass, and a sheet stays an opaque card", async (t) => {
    const { page, row } = await openHome(t, { theme, frame: "desktop", signedIn: true, reducedMotion: true });
    await row("MOON").waitFor();
    await page.getByRole("button", { name: "Account", exact: true }).click();
    const menu = page.getByRole("menu", { name: "Account" });
    await menu.waitFor();
    await page.keyboard.press("ArrowDown");
    const focused = await rowOnSurface(page);
    assert.ok(focused, "a row inside the glass menu has focus");
    assert.match(focused.backdrop, /blur/);
    assert.notEqual(focused.row, "rgba(0, 0, 0, 0)", "the focused row has a fill");
    assert.notEqual(focused.row, focused.surface, "the focused row differs from the surface");
    assert.ok(focused.overflow <= 1, "an open menu adds no horizontal scroll");

    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
      const solid = await rowOnSurface(page);
      assert.equal(solid?.backdrop, "none", "reduced transparency removes the blur");
      assert.match(solid?.surface ?? "", /^rgb\(/, "reduced transparency uses an opaque fill");
      assert.notEqual(solid?.row, solid?.surface, "the focused row still shows on the opaque fill");
    } finally {
      await cdp.send("Emulation.setEmulatedMedia", { features: [] });
      await cdp.detach();
    }

    await menu.getByRole("menuitem", { name: "Feedback" }).click();
    const sheet = page.getByRole("dialog", { name: "Send feedback" });
    await sheet.waitFor();
    const card = await sheet.evaluate((element) => {
      const style = getComputedStyle(element);
      return { fill: style.backgroundColor, backdrop: style.backdropFilter };
    });
    assert.equal(card.backdrop, "none", "the sheet adds no blur over the blurred scrim");
    assert.match(card.fill, /^rgb\(/, "the sheet is an opaque card");
  });
}
