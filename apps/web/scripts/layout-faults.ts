// The checks a screen passes whatever it shows. The catalog check runs them on every frame, and
// `e2e/pages/sweep.spec.ts` on every page.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import type { ElementHandle, Page } from "playwright-core";

/** The text of files that run inside a page, there one script: without types, `import` and `export`. */
const inPageOf = (...files: string[]) => files.map((file) => stripTypeScriptTypes(readFileSync(new URL(file, import.meta.url), "utf8"))
  .replace(/^import .*$/gm, "").replace(/^export /gm, "")).join("\n");
const inPage = inPageOf("./layout-faults.browser.ts");
const alignment = inPageOf("./layout-faults.browser.ts", "./alignment-faults.browser.ts");

/** What is cut, covered, broken or past the edge of the page as it stands now (`layout-faults.browser.ts`). */
export const layoutFaults = (page: Page): Promise<string[]> => page.evaluate(`(() => {${inPage}\nreturn layoutFaults();})()`);

/** What stands a little beside its line, or a little nearer to one neighbor than to the next (`alignment-faults.browser.ts`). */
export const alignmentFaults = (page: Page): Promise<string[]> => page.evaluate(`(() => {${alignment}\nreturn alignmentFaults();})()`);

/** Names what goes on moving without end for a reader who asked for less motion. Leaves the page in that setting. */
export async function motionThatStays(page: Page): Promise<string[]> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(100);
  return page.evaluate(`(() => {${inPage}\nreturn motionThatStays();})()`);
}

/** Names the controls a thumb misses. The page has to be a touch screen, where the kit's wider press areas apply. */
export const smallTargets = (page: Page): Promise<string[]> => page.evaluate(`(() => {${inPage}\nreturn smallTargets();})()`);

/** Stops of the Tab key that one screen is walked through. */
const MOST_STOPS = 25;

/** Walks the Tab key through the screen and names each stop that shows the browser's ring in place of ours. */
export async function strangeFocusRings(page: Page): Promise<string[]> {
  const found = new Set<string>();
  for (let stop = 0; stop < MOST_STOPS; stop++) {
    await page.keyboard.press("Tab");
    const here: string[] = await page.evaluate(`(() => {${inPage}\nreturn strangeFocusRing();})()`);
    for (const fault of here) found.add(fault);
  }
  return [...found];
}

const CHOICES = "[role=tab], [role=radio], [role=switch], button[aria-pressed], button[aria-expanded]";
/** One screen repeats a few kinds of control: a list of rows, or the days of a chart. */
const MOST_PRESSES = 8;
const MOST_IN_ONE_GROUP = 2;

/**
 * Presses each choice on the screen once and names those that moved away from the finger: the next tap would land on
 * something else. A choice that leaves the screen when pressed, as one that closes its own window does, is not held to it.
 */
export async function choicesThatMove(page: Page): Promise<string[]> {
  const moved = new Set<string>();
  const address = page.url();
  for (const choice of await someChoices(page)) {
    const before = await settledBox(choice);
    if (!before || !await choice.click({ timeout: 500 }).then(() => true, () => false)) continue;
    if (page.url() !== address) break;
    const after = await settledBox(choice);
    if (after) {
      const [across, down] = [after.x - before.x, after.y - before.y].map(Math.round) as [number, number];
      if (Math.abs(across) > 1 || Math.abs(down) > 1) moved.add(`a pressed choice moves: ${before.name}`);
    }
    await page.keyboard.press("Escape");
  }
  return [...moved];
}

/** The last choices of each group: the first one is often picked already, and pressing it changes nothing. */
async function someChoices(page: Page) {
  const list = await page.evaluateHandle(({ selector, inGroup, inAll }) => {
    const groups = new Map<Element | null, Element[]>();
    for (const node of document.querySelectorAll(selector)) {
      const { top, bottom } = node.getBoundingClientRect();
      // The press itself scrolls a choice that the screen's edge cuts, so only whole ones say whether the page moved.
      if (!node.checkVisibility() || node.closest("[inert], :disabled") || top < 0 || bottom > innerHeight) continue;
      const group = node.closest("[role=tablist], [role=radiogroup], li, header, form") ?? node.parentElement;
      groups.set(group, [...(groups.get(group) ?? []), node]);
    }
    return [...groups.values()].flatMap((group) => group.slice(-inGroup)).slice(0, inAll);
  }, { selector: CHOICES, inGroup: MOST_IN_ONE_GROUP, inAll: MOST_PRESSES });
  return [...(await list.getProperties()).values()].flatMap((entry) => entry.asElement() ?? []) as ElementHandle<Element>[];
}

type Box = { x: number; y: number; name: string };

/**
 * Where a control is once it has held one place for a tenth of a second and no movement of its own, or of what holds it, is
 * under way: a slow machine can draw a button twice, a tenth apart, while it is still pressed in.
 */
function settledBox(control: ElementHandle<Element>): Promise<Box | null> {
  return control.evaluate((node) => new Promise<Box | null>((resolve) => {
    // A row of tabs may scroll the pressed one into view: that is the row moving, not the tab in it.
    let row = node.parentElement;
    while (row && !(row.scrollWidth > row.clientWidth && /auto|scroll/.test(getComputedStyle(row).overflowX))) row = row.parentElement;
    let last = "";
    let since = performance.now();
    const end = since + 1_000;
    const isMoving = () => {
      for (let at: Element | null = node; at; at = at.parentElement) {
        if (at.getAnimations().some((one) => one.playState === "running" && one.effect?.getComputedTiming().endTime !== Infinity)) return true;
      }
      return false;
    };
    const look = () => {
      if (!node.isConnected || !node.checkVisibility()) return resolve(null);
      const { x, y } = node.getBoundingClientRect();
      const now = performance.now();
      if (`${x} ${y}` !== last || isMoving()) [last, since] = [`${x} ${y}`, now];
      if (now - since < 100 && now < end) return requestAnimationFrame(look);
      const words = (node.ariaLabel || node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 48);
      return resolve({ x: x + (row?.scrollLeft ?? 0), y, name: `${node.role ?? node.localName} "${words}"` });
    };
    look();
  }));
}
