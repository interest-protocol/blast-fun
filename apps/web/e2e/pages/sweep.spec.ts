/**
 * Every page of the site, on a phone and on a computer: it answers, runs without an error, stays in place while it
 * loads, and cuts or covers nothing at any width (`scripts/layout-faults.ts`). It knows no page's content, so a page
 * is checked from the day it exists: a new `page.tsx` fails here until it has an address below.
 */
import assert from "node:assert/strict";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import test, { after, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import type { Page } from "playwright-core";

import { layoutFaults, motionThatStays } from "../../scripts/layout-faults.ts";
import { openHome } from "../lib/home.ts";
import { PAGES } from "./addresses.ts";

const APP = fileURLToPath(new URL("../../src/app/", import.meta.url));
/** Pages the stub can't open: a stored card, and an account paired with the bot. */
const NOT_OPENED = ["card/[id]", "card/pnl/[id]", "telegram"];
/** Copies of a page that no address of their own opens: the shared feed, and the side column beside another page. */
const PARTS = /^shared-page\/|(^|\/)@/;

test("every page has an address here", () => {
  const pages = globSync("**/page.tsx", { cwd: APP })
    .map((file) => file.replace(/\/?page\.tsx$/, "").replace(/\([^/]+\)\/?/g, "").replace(/\/$/, ""))
    .filter((page) => !PARTS.test(page) && !page.startsWith("dev/"));
  assert.deepEqual([...new Set(pages)].sort(), [...Object.keys(PAGES), ...NOT_OPENED].sort());
});

/**
 * What was wrong when this check began. It only shrinks (`scripts/ledger-growth.test.mjs`): mend the page, then take its
 * line off. PAGE_FAULTS=<file> writes there what the pages show now.
 */
const LEGACY: Readonly<Record<string, readonly string[]>> = JSON.parse(readFileSync(new URL("faults-legacy.json", import.meta.url), "utf8"));
/** Which page asks depends on what loads first, so these stand together. */
const UNANSWERED = "no answer in the stub";
const LOST = "it shows the page for a wrong address";
const NO_ANSWER = "the stub has no answer for ";
const seenNow: Record<string, string[]> = {};
after(() => {
  if (process.env.PAGE_FAULTS) writeFileSync(process.env.PAGE_FAULTS, `${JSON.stringify(seenNow, null, 2)}\n`);
});

const WIDTHS = { phone: [390, 320, 430], desktop: [1440, 1024, 768, 1920] } as const;
const OFFLINE_MS = 3_000;
/** The longest wait between two tries of one read. */
const RETRIES_MS = 6_000;
/** A move no eye follows: a line that settles as its letters load. */
const SMALL_MOVE = 5;

declare global {
  interface Window { moves?: Map<string, number> }
}

/** Keeps what moved by itself on the first screen, and how far, by the browser's own record of layout shifts. */
function noteMoves(smallMove: number) {
  const moves = new Map<string, number>();
  window.moves = moves;
  type Shift = PerformanceEntry & { hadRecentInput: boolean; sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[] };
  new PerformanceObserver((list) => {
    for (const { hadRecentInput, sources } of list.getEntries() as Shift[]) {
      if (hadRecentInput) continue;
      for (const { node, previousRect: from, currentRect: to } of sources) {
        const element = node instanceof Element ? node : node?.parentElement;
        const far = Math.round(Math.max(Math.abs(to.top - from.top), Math.abs(to.left - from.left)));
        if (!element || !from.width || !to.width || far < smallMove) continue;
        const named = element.closest("[class], [id]") ?? element;
        const name = `${named.localName}.${(named.classList[0] ?? named.id).replace(/^.*module__[\w-]{6}__/, "")}`;
        moves.set(name, Math.max(far, moves.get(name) ?? 0));
      }
    }
  }).observe({ type: "layout-shift", buffered: true });
}

/** A list by name, such as by coin or by wallet, has only entries of one kind: a new field is no entry. */
const isRecord = (keys: string[]) => keys.some((key) => !/^[a-z][A-Za-z0-9_]*$/.test(key));

/** The same answer from a newer server, which says one thing more in each of its objects. */
function newerAnswer(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(newerAnswer);
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value).map(([key, inner]) => [key, newerAnswer(inner)]);
  return Object.fromEntries(!entries.length || isRecord(Object.keys(value)) ? entries : [...entries, ["added_later", "x"]]);
}

/**
 * The API as a trader can meet it. Each answer comes later than the one before it, as on a slow phone: what a page does
 * not hold a place for moves when it arrives. And each comes from a newer server than the page, as during a release: it
 * holds fields this page does not know.
 */
let opened = 0;
async function answerLateAndNewer(page: Page) {
  let asked = 0;
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const wait = 300 + 150 * Math.min(asked++, 8);
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (route.request().method() !== "GET" || route.request().headers()["accept"]?.includes("event-stream")) return route.fallback().catch(() => undefined);
    try {
      const response = await route.fetch();
      if (response.status() === 503) return await route.fallback();
      if (!response.headers()["content-type"]?.includes("json")) return await route.fulfill({ response });
      await route.fulfill({ response, json: newerAnswer(await response.json()) });
    } catch (error) {
      console.log("DIAG not-answered", Math.round(performance.now() - opened), route.request().url().slice(21, 160), String(error).slice(0, 200));
      // The page left before the answer came.
    }
  });
}

/** Some time in which nothing in the page's text or size changes, or ten seconds more than that in all. */
const settled = (page: Page, quietMs = 1_500) => page.evaluate((quiet) => new Promise<void>((resolve) => {
  let last = "";
  let since = performance.now();
  const end = since + quiet + 10_000;
  const timer = setInterval(() => {
    const now = `${document.body.innerText.length} ${document.documentElement.scrollHeight}`;
    if (now !== last) [last, since] = [now, performance.now()];
    if (performance.now() - since > quiet || performance.now() > end) { clearInterval(timer); resolve(); }
  }, 100);
}), quietMs);

test("every line of the list is a page of today", () => {
  const keys = ["phone", "desktop"].flatMap((frame) => Object.keys(PAGES).map((folder) => `${frame} /${folder}`));
  assert.deepEqual(Object.keys(LEGACY).filter((key) => key !== UNANSWERED && !keys.includes(key)), []);
});

test("the check knows a page that is not there", async (t) => {
  assert.ok((await look(t, "phone", "no-such-page", "/no-such-page")).some(({ fault }) => fault === LOST));
});

type Fault = { fault: string; seen: string };

/** Opens a page as a trader does and tells what is wrong with it. */
async function look(t: TestContext, frame: "phone" | "desktop", folder: string, path: string): Promise<Fault[]> {
  const { page, net } = await openHome(t, { frame, path: "about:blank", signedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 300)));
  const unanswered = new Set<string>();
  opened = performance.now();
  const at = () => Math.round(performance.now() - opened);
  page.on("requestfailed", (request) => { if (request.url().includes("/api/")) console.log("DIAG failed", at(), request.url().slice(21, 200), request.failure()?.errorText); });
  page.on("response", async (response) => {
    const url = response.url();
    if (!url.includes("/api/")) return;
    const watched = /holders|portfolio/.test(url);
    if (response.status() < 400 && !watched) return;
    console.log("DIAG answer", at(), response.status(), url.slice(21, 200), (await response.text().catch((error) => String(error))).slice(0, watched && response.status() < 400 ? 160 : 400));
  });
  page.on("console", (message) => { if (message.type() === "error") console.log("DIAG console", at(), message.text().slice(0, 300)); });
  page.on("response", (response) => {
    const { origin, pathname } = new URL(response.url());
    if (origin === new URL(page.url()).origin && pathname.startsWith("/api/") && response.status() === 404) {
      unanswered.add(`${response.request().method()} ${pathname.replace(/0x[^/]+|%[^/]+|[0-9a-f-]{36}/gi, "…")}`);
    }
  });
  await page.addInitScript(noteMoves, SMALL_MOVE);
  await answerLateAndNewer(page);
  // `next dev` loads the page anew when its own socket comes back, which no released page does.
  await page.routeWebSocket(/\/_next\//, (socket) => { socket.connectToServer().onClose(() => undefined); });
  const answer = await page.goto(path, { timeout: 60_000 });
  assert.ok(answer && answer.status() < 500, `answered ${answer?.status()}`);
  await settled(page);
  for (const call of net.fullnode) if (call.endsWith(" 12")) unanswered.add(`Sui ${call}`);
  // A read with no answer in the stub is asked again, each time later, before the page says so.
  if (unanswered.size) await settled(page, RETRIES_MS);
  // A page whose files never ran has nothing to move or to fail: it would pass everything below.
  assert.ok(await page.evaluate(() => Object.keys(document.querySelector("main, h1, a") ?? {}).some((key) => key.startsWith("__react"))), "the page never came alive");
  console.log("DIAG judged", at());
  const moves = await page.evaluate(() => [...window.moves ?? []]);
  const failed = await page.getByText(/could ?n.t (be )?(load|read|reach|check)|could not (be )?(load|read|reach|check)|something went wrong|try again/i).filter({ visible: true }).allInnerTexts();
  const faults = moves.map(([name, far]) => ({ fault: `it moves while the page loads: ${name}`, seen: `${far}px` }));
  const isLost = folder !== "off-the-board" && await page.locator("h1", { hasText: "Off the board" }).filter({ visible: true }).count() > 0;
  if (isLost) faults.push({ fault: LOST, seen: path });
  if (!unanswered.size) faults.push(...failed.map((text) => ({ fault: `it says that something failed: ${text.slice(0, 80)}`, seen: "with every answer there" })));
  for (const width of WIDTHS[frame]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    faults.push(...(await layoutFaults(page)).map((fault) => ({ fault, seen: `at ${width}px` })));
  }
  faults.push(...(await motionThatStays(page)).map((fault) => ({ fault, seen: "it has no end" })));
  await page.emulateMedia({ reducedMotion: null });
  // The connection drops and comes back, as in a tunnel: what a trader was reading stays.
  await page.setViewportSize({ width: WIDTHS[frame][0], height: 844 });
  await settled(page);
  const words = () => page.evaluate(() => document.body.innerText.length);
  const before = await words();
  const errorsBefore = errors.length;
  await page.context().setOffline(true);
  await page.waitForTimeout(OFFLINE_MS);
  const during = await words();
  await page.context().setOffline(false);
  await settled(page);
  const after = await words();
  // Under `next dev` a part of the page can still be on its way when the connection drops, which ends the page.
  const isCutShort = errors.slice(errorsBefore).some((error) => error.startsWith("Failed to load chunk"));
  if (isCutShort) errors.length = errorsBefore;
  else if (Math.min(during, after) < before / 2) faults.push({ fault: "it empties when the connection drops", seen: `${before}, ${during}, then ${after} letters` });
  faults.push(...errors.map((error) => ({ fault: error, seen: "an error of the page" })));
  // What the stub can't answer, a page shows as an error: it has to learn each new address (`e2e/stub/`).
  faults.push(...[...unanswered].map((address) => ({ fault: `${NO_ANSWER}${address}`, seen: "404" })));
  return faults;
}

const isKnown = (key: string, { fault }: Fault) => LEGACY[fault.startsWith(NO_ANSWER) ? UNANSWERED : key]?.includes(fault.replace(NO_ANSWER, "")) ?? false;

for (const frame of ["phone", "desktop"] as const) {
  for (const [folder, path] of Object.entries(PAGES)) {
    test(`${frame}: /${folder} loads whole and in place`, async (t) => {
      const key = `${frame} /${folder}`;
      const first = await look(t, frame, folder, path);
      for (const { fault } of first) {
        const place = fault.startsWith(NO_ANSWER) ? UNANSWERED : key;
        seenNow[place] = [...new Set([...seenNow[place] ?? [], fault.replace(NO_ANSWER, "")])].sort();
      }
      const fresh = first.filter((fault) => !isKnown(key, fault));
      if (!fresh.length) return;
      // Which answer comes first differs a little each time: a fault counts when a second look finds it too.
      const again = new Set((await look(t, frame, folder, path)).map(({ fault }) => fault));
      assert.deepEqual(fresh.filter(({ fault }) => again.has(fault)).map(({ fault, seen }) => `${fault} (${seen})`), []);
    });
  }
}
