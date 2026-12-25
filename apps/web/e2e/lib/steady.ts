import assert from "node:assert/strict";

import type { Locator, Page } from "playwright-core";

/** A value, and the error it must bring: its own field's, another path's, or `null` when the page says it another way. */
type Wrong = string | readonly [value: string, error: string | null];
/** A field by its `data-f`: a value that is right, and the ones that are not. */
export type FieldCase = readonly [path: string, fine: string, wrong: readonly Wrong[]];

type Place = Readonly<{ node: Element; box: readonly number[] }>;

/** Waits for the page to finish what a change started. */
export async function still(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    await frame();
    await Promise.allSettled(document.getAnimations()
      // One that follows the scroll never ends.
      .filter((animation) => animation.timeline === document.timeline && animation.effect?.getComputedTiming().endTime !== Infinity)
      .map((animation) => animation.finished));
    await frame();
  });
}

/** Remembers where everything in `root` stands, then names what no longer stands there, down to `until`. The text of a message itself is free to change. */
async function places(root: Locator, compare: boolean, until = Infinity): Promise<string[]> {
  // The pointer waits in the corner: what grows under it, as the logo's badge does, is no message moving the page.
  await root.page().mouse.move(0, 0);
  await still(root.page());
  return root.evaluate((form, { compare, until }) => {
    window.scrollTo(0, 0);
    const store = window as unknown as { __places?: readonly Place[] };
    const boxOf = (node: Element) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      // Text may take another width; a field's box never may. Inside it the input makes room for the words beside it.
      return node.matches("[data-ui-field], [data-f]:not([data-ui-field] *)") ? [y + scrollY, height, x, width] : [y + scrollY, height];
    };
    if (!compare) {
      store.__places = [form, ...form.querySelectorAll("*")]
        .filter((node) => !node.closest(".cr-err, svg") && node.checkVisibility())
        .map((node) => ({ node, box: boxOf(node) }));
      return [];
    }
    return store.__places!
      .filter(({ node, box }) => node.isConnected && box[0]! + box[1]! <= (until ?? Infinity) && boxOf(node).some((value, index) => Math.abs(value - box[index]!) > 0.5))
      .map(({ node, box }) => `${node.tagName.toLowerCase()}.${node.className} [${node.getAttribute("data-f") ?? node.textContent?.slice(0, 40)}] ${box.map(Math.round)} is now ${boxOf(node).map(Math.round)}`);
    // Infinity does not cross into the page.
  }, { compare, until: Number.isFinite(until) ? until : null });
}

export const field = (root: Locator, path: string) => root.locator(`input[data-f="${path}"], textarea[data-f="${path}"]`);

async function type(root: Locator, path: string, value: string): Promise<void> {
  const input = field(root, path);
  await input.fill(value);
  await input.blur();
}

/** Presses what `press` names and expects the rest of `root` to stay where it is. */
export async function pressStays(root: Locator, name: string, press: Locator): Promise<void> {
  await places(root, false);
  assert.equal(await press.getAttribute("aria-checked"), "false", `${name} is not chosen yet, or pressing it proves nothing`);
  await press.click();
  assert.deepEqual((await places(root, true)).slice(0, 5), [], `${name} moves the page`);
}

/** Presses a choice that swaps the fields under it: it and everything above it stay where they are. */
export async function pressHolds(root: Locator, name: string, press: Locator): Promise<void> {
  await places(root, false);
  const until = await press.evaluate((node) => node.getBoundingClientRect().bottom + scrollY);
  await press.click();
  assert.equal(await press.getAttribute("aria-checked"), "true", `${name} is chosen`);
  assert.deepEqual((await places(root, true, until + 1)).slice(0, 5), [], `${name} moves what is above it`);
}

/** The fields with no room for a figure: one that is 0 px wide holds its value and shows nothing (Create's shares on phones, 2026-12-25). */
function narrowFields(root: Locator): Promise<(string | null)[]> {
  return root.locator("input[data-f]:not([type=file]), textarea[data-f]").evaluateAll((nodes) => nodes
    .filter((node) => node.clientHeight > 0 && node.clientWidth < 24)
    .map((node) => node.getAttribute("data-f")));
}

/**
 * Takes every field of `root` from right to wrong and back. Each wrong value must say what is wrong, and nothing on the
 * page may move for it. A field that `cases` does not name fails, so a new one cannot be forgotten.
 */
export async function walkFields(root: Locator, cases: readonly FieldCase[]): Promise<void> {
  assert.deepEqual(await narrowFields(root), [], "every field has room to read and type in");
  const known = new Set(cases.map(([path]) => path));
  const shown = await root.locator("input[data-f]:not([type=file]):visible, textarea[data-f]:visible").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-f")!));
  assert.deepEqual(shown.filter((path) => !known.has(path)), [], "every field on the page is walked");
  assert.deepEqual([...known].filter((path) => !shown.includes(path)), [], "every walked field is on the page");

  for (const [path, fine] of cases) await type(root, path, fine);
  const said = await root.locator("[data-err]:visible").evaluateAll((nodes) => nodes.map((node) => node.textContent?.trim()).filter(Boolean));
  assert.deepEqual(said, [], "the right values bring no error");
  await places(root, false);
  for (const [path, fine, wrong] of cases) {
    for (const entry of wrong) {
      const [value, error] = typeof entry === "string" ? [entry, path] : entry;
      await type(root, path, value);
      const moved = await places(root, true);
      assert.deepEqual(moved.slice(0, 5), [], `${path} "${value}" moves the page`);
      if (error !== null) assert.notEqual(await root.locator(`[data-err="${error}"]`).innerText(), "", `${path} "${value}" says what is wrong`);
    }
    await type(root, path, fine);
    assert.deepEqual((await places(root, true)).slice(0, 5), [], `${path} back to "${fine}" moves the page`);
  }
}
