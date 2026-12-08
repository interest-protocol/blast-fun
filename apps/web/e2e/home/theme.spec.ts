import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import type { Locator } from "playwright-core";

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
        return {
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
