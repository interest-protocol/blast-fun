import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import type { Locator, Page } from "playwright-core";

import { openHome } from "../lib/home.ts";

const artifacts = process.env.E2E_ARTIFACTS;
const widths = [320, 407, 768, 1054, 1414];

/** Waits for the glass layer under `target` to finish its transitions, so a media switch reads the settled fill, not a step of the fade. */
async function settled(target: Locator) {
  await target.evaluate(async (element) => {
    const layer = element.closest(".k-glass-thick") ?? element.querySelector(".k-glass-thick") ?? element;
    await new Promise(requestAnimationFrame);
    await Promise.all([layer, element].flatMap((node) => node.getAnimations()).map((animation) => animation.finished.catch(() => undefined)));
  });
}

/** A dialog whose code just arrived replaces its placeholder: styles read from the node that left are empty. */
async function glassOf(dialog: Locator) {
  let glass = await readGlass(dialog);
  for (let tries = 0; glass && !glass.ink && tries < 50; tries++) {
    await dialog.page().waitForTimeout(100);
    glass = await readGlass(dialog);
  }
  return glass;
}

function readGlass(dialog: Locator) {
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

/** Main navigation opens Search and Swap on the same kit surface at both breakpoints. */
async function checkSearchAndSwap(page: Page, mobile: boolean, shot: (name: string) => Promise<void>) {
  const nav = page.getByRole("navigation", { name: mobile ? "Main" : "Primary" });
  await nav.getByRole("button", { name: "Search", exact: true }).click();
  const search = page.getByRole("dialog").filter({ has: page.getByRole("combobox", { name: /^Search/ }) });
  await search.waitFor();
  await search.getByRole("option").first().waitFor();
  const searchGlass = await glassOf(search);
  assert.ok(searchGlass, "search uses the shared glass layer");
  await shot("search");

  await page.keyboard.press("Escape");
  await search.waitFor({ state: "hidden" });

  await nav.getByRole("button", { name: "Swap", exact: true }).click();
  const swap = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Swap", exact: true }) });
  await swap.waitFor();
  const surface = await glassOf(swap);
  assert.ok(surface, "swap uses the shared glass layer");
  assert.ok(surface.ink);
  assert.equal(surface.ink, surface.sharedInk);
  assert.notEqual(surface.background, "rgba(0, 0, 0, 0)");
  assert.match(surface.backdrop, /blur/);
  assert.deepEqual(searchGlass, surface, "Search and Swap use the same material");
  await shot("swap");
  await page.emulateMedia({ contrast: "more" });
  try {
    await settled(swap);
    const solid = await glassOf(swap);
    assert.equal(solid?.backdrop, "none", "higher contrast disables blur");
    assert.match(solid?.background ?? "", /^rgb\(/, "higher contrast uses an opaque fill");
  } finally {
    await page.emulateMedia({ contrast: null });
  }
  await page.keyboard.press("Escape");
  await swap.waitFor({ state: "hidden" });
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
      await page.getByRole("button", { name: mobile ? /^Your profile(, unread notifications)?$/ : /^Account, active wallet:/ }).waitFor();
      const resolved = await home.evaluate((element) => {
        // Paint the shared ink and compare it with the ticker text the list actually renders.
        const probe = document.createElement("span");
        probe.style.color = "var(--ink)";
        element.append(probe);
        const sharedInk = getComputedStyle(probe).color;
        probe.remove();
        const ticker = element.querySelector("[data-list-row] .ticker");
        return {
          inkPainted: ticker && getComputedStyle(ticker).color === sharedInk,
          scheme: getComputedStyle(element).colorScheme,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      assert.equal(resolved.scheme, theme);
      assert.ok(resolved.inkPainted, "ticker text paints the shared ink");
      assert.ok(resolved.overflow <= 1, "the page stays inside the viewport");

      if (artifacts) await page.screenshot({ path: join(artifacts, width + "-" + theme + ".png") });
      if (width !== 407 && width !== 1414) continue;

      await checkSearchAndSwap(page, mobile, async (name) => {
        if (artifacts) await page.screenshot({ path: join(artifacts, width + "-" + theme + "-" + name + ".png") });
      });
    }
  });
}

/**
 * A menu row's paint against the glass it sits on. The browser composites the page background, the glass fill and the
 * row fill in a 1×1 canvas, so `lift` is the largest channel step (0–255) the row adds to what the eye sees.
 */
async function rowOnSurface(item: Locator) {
  return item.evaluate((row) => {
    const surface = row.closest(".k-glass-thick");
    if (!surface) return null;
    const style = getComputedStyle(surface);
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--bg)";
    surface.append(probe);
    const page = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const paint = (...colors: string[]) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d");
      if (!context) return [0, 0, 0];
      for (const color of colors) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      }
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const under = paint(page, style.backgroundColor);
    const over = paint(page, style.backgroundColor, getComputedStyle(row).backgroundColor);
    return {
      lift: Math.max(...over.map((channel, index) => Math.abs(channel - under[index]!))),
      outline: getComputedStyle(row).outlineStyle,
      surface: style.backgroundColor,
      backdrop: style.backdropFilter,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

/**
 * The worst case behind glass is a bright or a black picture (a coin image under the account
 * menu). Over pure white and pure black, this composites the glass fill, the brightest stop of its
 * sheen and the row's own fill, and returns the lowest WCAG contrast of any text in the row.
 * It also returns how far `--glass-solid` sits from the glass over the page at the sheen's last
 * stop, which is where a sticky footer meets the glass.
 */
async function textOnGlass(item: Locator) {
  return item.evaluate((row) => {
    const surface = row.closest(".k-glass-thick");
    if (!surface) return null;
    const style = getComputedStyle(surface);
    const probe = (value: string) => {
      const span = document.createElement("span");
      span.style.backgroundColor = value;
      surface.append(span);
      const color = getComputedStyle(span).backgroundColor;
      span.remove();
      return color;
    };
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const paint = (...colors: string[]) => {
      for (const color of colors) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      }
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const stops = [...style.backgroundImage.matchAll(/rgba?\([^)]*\)/g)].map((match) => match[0]);
    // Only an rgba() stop carries an alpha; an rgb() stop is opaque, and its last channel is blue.
    const alpha = (color: string) => (color.startsWith("rgba(") ? Number(/,\s*([\d.]+)\)$/.exec(color)?.[1] ?? 1) : 1);
    const brightest = stops.reduce((best, stop) => (alpha(stop) > alpha(best) ? stop : best), "rgba(0, 0, 0, 0)");
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((channel) => {
        const c = channel / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    const texts = [...row.querySelectorAll<HTMLElement>("*"), row as HTMLElement].filter((element) =>
      [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()),
    );
    let lowest = Infinity;
    for (const backdrop of ["#ffffff", "#000000"]) {
      const under = [backdrop, style.backgroundColor, brightest, getComputedStyle(row).backgroundColor];
      const ground = paint(...under);
      for (const element of texts) lowest = Math.min(lowest, ratio(paint(...under, getComputedStyle(element).color), ground));
    }
    const glass = paint(probe("var(--bg)"), style.backgroundColor, stops.at(-1) ?? "rgba(0, 0, 0, 0)");
    const solid = paint(probe("var(--glass-solid)"));
    return {
      contrast: Math.round(lowest * 100) / 100,
      texts: texts.length,
      solidGap: Math.max(...solid.map((channel, index) => Math.abs(channel - glass[index]!))),
    };
  });
}

for (const theme of ["dark", "light"] as const) {
  test("desktop " + theme + ": menu rows stay visible and feedback matches Hotkeys", async (t) => {
    const { page, row } = await openHome(t, { theme, frame: "desktop", signedIn: true, reducedMotion: true });
    await row("MOON").waitFor();
    await page.getByRole("button", { name: /^Account, active wallet:/ }).click();
    const menu = page.getByRole("menu", { name: "Account" });
    await menu.waitFor();
    await page.keyboard.press("Home");
    const item = menu.getByRole("menuitem").first().and(page.locator(":focus"));
    const focused = await rowOnSurface(item);
    assert.ok(focused, "a row inside the account menu has focus");
    if (theme === "dark") {
      assert.equal(focused.backdrop, "none", "Blast Original keeps the account menu matte");
      assert.equal(focused.surface, "rgb(15, 15, 15)", "the menu stays opaque over artwork");
    } else {
      assert.match(focused.backdrop, /blur/);
    }
    assert.equal(focused.outline, "solid", "keyboard focus rings the row");
    assert.ok(focused.overflow <= 1, "an open menu adds no horizontal scroll");
    const legible = await textOnGlass(item);
    assert.ok(legible && legible.texts > 0, "the focused row has text");
    assert.ok(legible.contrast >= 4.5, `the focused row's text keeps 4.5:1 over a white or black picture behind the glass (got ${legible.contrast})`);
    assert.ok(legible.solidGap <= 4, `--glass-solid matches the glass over the page within 4/255 (got ${legible.solidGap})`);

    await item.hover();
    await page.waitForFunction((row) => getComputedStyle(row as Element).backgroundColor !== "rgba(0, 0, 0, 0)", await item.elementHandle());
    const hovered = await rowOnSurface(item);
    assert.ok((hovered?.lift ?? 0) >= 8, `the hovered row lifts at least 8/255 off the glass (got ${hovered?.lift})`);

    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
      // The media switch can drop the pointer's hover until it moves again, so hover anew and let the fills settle.
      await item.hover();
      await page.waitForFunction((row) => getComputedStyle(row as Element).backgroundColor !== "rgba(0, 0, 0, 0)", await item.elementHandle());
      await settled(item);
      const solid = await rowOnSurface(item);
      assert.equal(solid?.backdrop, "none", "reduced transparency removes the blur");
      assert.match(solid?.surface ?? "", /^rgb\(/, "reduced transparency uses an opaque fill");
      assert.ok((solid?.lift ?? 0) >= 8, `the hovered row lifts at least 8/255 off the opaque fill (got ${solid?.lift})`);
    } finally {
      await cdp.send("Emulation.setEmulatedMedia", { features: [] });
      await cdp.detach();
    }

    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await page.keyboard.press("?");
    const hotkeys = page.getByRole("dialog", { name: "Hotkeys" });
    await settled(hotkeys);
    const reference = await glassOf(hotkeys);
    assert.ok(reference);
    const width = await hotkeys.evaluate((element) => element.clientWidth);
    await page.keyboard.press("Escape");
    await hotkeys.waitFor({ state: "hidden" });

    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Send feedback" }).click();
    const feedback = page.getByRole("dialog", { name: "Send feedback" });
    await settled(feedback);
    assert.deepEqual(await glassOf(feedback), reference);
    assert.equal(await feedback.evaluate((element) => element.clientWidth), width);
    await page.emulateMedia({ contrast: "more" });
    await settled(feedback);
    const solid = await glassOf(feedback);
    assert.equal(solid?.backdrop, "none");
    assert.match(solid?.background ?? "", /^rgb\(/);
  });
}

const themes = [
  "blast", "sui-coins",
  "sui", "solana", "ethereum", "bitcoin",
  "dracula", "night-owl", "cobalt2", "tokyo-night", "one-dark", "monokai", "solarized-dark", "ember",
];

const homeCanvases: Record<string, string> = {
  blast: "rgb(0, 0, 0)",
  "sui-coins": "rgb(248, 249, 253)",
  ethereum: "rgb(187, 200, 255)",
};

async function checkThemeControls(page: Page, options: Locator, id: string) {
  await settled(options.first());
  const fills = await options.evaluateAll(tiles => tiles.map(tile => getComputedStyle(tile).backgroundColor));
  assert.equal(new Set(fills).size, 1, `All picker tiles share a background on ${id}`);

  const list = page.locator('[role="tablist"][aria-label="Home lists"]:visible');
  const inactive = list.locator('[role="tab"][aria-selected="false"]');
  const plain = await inactive.evaluateAll(items => items.length > 0 && items.every(item => {
    const style = getComputedStyle(item);
    return style.backgroundColor === "rgba(0, 0, 0, 0)" && style.boxShadow === "none";
  }));
  assert.ok(plain, `Inactive Home tabs have no separate button fills or outlines on ${id}`);

  const active = list.locator('[role="tab"][aria-selected="true"]');
  const matches = await active.evaluate(tab => {
    const fill = getComputedStyle(tab).backgroundColor;
    if (matchMedia("(max-width: 760px)").matches) {
      const line = tab.querySelector('span[aria-hidden="true"]');
      return fill === "rgba(0, 0, 0, 0)" && !!line?.getClientRects().length;
    }
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--ink-tint-10)";
    tab.append(probe);
    const neutral = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return fill === neutral;
  });
  assert.ok(matches, `Home selection keeps its desktop segment or mobile underline on ${id}`);
}

for (const frame of ["desktop", "phone"] as const) {
  test(`Home themes keep every target still and persist a light chain on ${frame}`, async (t) => {
    const { page } = await openHome(t, { frame, reducedMotion: true });
    const options = page.locator("[data-swatch]");
    const openPicker = async () => {
      // Hydration sets this attribute; the server's markup already names a palette.
      await page.locator("html[data-blast-motion]").waitFor({ state: "attached" });
      if (frame === "phone") {
        await page.locator("[data-header-profile]:visible").click();
        await page.getByText("Theme", { exact: true }).click();
      } else {
        await page.getByRole("button", { name: "Home settings" }).click();
        await page.getByRole("menuitem", { name: "Theme", exact: true }).click();
      }
      await options.first().waitFor();
    };
    await openPicker();
    assert.deepEqual(await options.evaluateAll(items => items.map(item => item.getAttribute("data-swatch"))), themes);
    const layout = () => options.evaluateAll(items => items.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height];
    }));
    const initial = await layout();
    for (const id of [...themes, "bitcoin"]) {
      await page.locator(`[data-swatch="${id}"]`).click();
      const scheme = ["sui-coins", "bitcoin", "ethereum"].includes(id) ? "light" : "dark";
      const palette = page.locator(`[data-applied-palette="${id}"][data-theme="${scheme}"]`);
      await palette.waitFor();
      assert.equal(await page.locator('[data-swatch][aria-pressed="true"]').getAttribute("data-swatch"), id);
      assert.deepEqual(await layout(), initial, id);
      await checkThemeControls(page, options, id);
      if (homeCanvases[id]) {
        await settled(palette);
        const canvas = await palette.evaluate(root => getComputedStyle(root).backgroundColor);
        assert.equal(canvas, homeCanvases[id], id);
      }
      if (frame === "desktop" && (id === "blast" || id === "sui-coins")) {
        const other = page.locator(id === "blast" ? '[data-swatch="sui-coins"]' : '[data-swatch="blast"]');
        const labelColor = () => other.evaluate(tile => getComputedStyle(tile).color);
        await settled(other);
        const resting = await labelColor();
        await other.hover();
        await settled(other);
        assert.equal(await labelColor(), resting, `Hover keeps the opposite tile readable on ${id}`);
      }
    }
    await page.keyboard.press("Escape");
    await options.first().waitFor({ state: "hidden" });
    // The first paint after a reload is already the saved theme, and hydration leaves it alone.
    await page.addInitScript(() => {
      const seen = new Set<string>();
      Object.assign(window, { seenPalettes: seen });
      new MutationObserver(() => {
        const root = document.querySelector<HTMLElement>("[data-blast-ui]");
        if (root?.querySelector("header")) seen.add(`${root.dataset.theme} ${root.dataset.appliedPalette}`);
      }).observe(document, { attributes: true, childList: true, subtree: true });
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    // The open picker has read the saved palette, so every write that hydration makes has happened.
    await openPicker();
    assert.equal(await page.locator('[data-swatch][aria-pressed="true"]').getAttribute("data-swatch"), "bitcoin");
    assert.deepEqual(await page.evaluate(() => [...(window as unknown as { seenPalettes: Set<string> }).seenPalettes]), ["light bitcoin"]);
  });
}
