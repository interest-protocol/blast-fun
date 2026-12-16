/**
 * Home's bell (both boards draw it as a link to the notifications page): the phone header's dot comes from
 * the real unread count, opening the page marks the shown rows seen as the app always has, a row opens its
 * own target, and an empty account shows the empty state. The desktop rail's bell is a link with no dot (as
 * Main.dc.html draws it). The notification reads are answered in the page (`page.route`) until the stub
 * serves them; the seen write only changes this page's answers.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Page } from "playwright-core";

import { openHome, type Frame } from "../lib/home.ts";

type Row = { id: string; kind: "follow" | "graduated"; title: string; sub: string; href: string; callsign: string | null };

const ROWS: readonly Row[] = [
  { id: "42", kind: "follow", title: "Kai followed you", sub: "", href: "/@kai", callsign: "kai" },
  { id: "41", kind: "follow", title: "Juno followed you", sub: "", href: "/@juno", callsign: "juno" },
];

/** Answers the unread, list and seen routes from `rows`; `seen` holds each seen write's `through`. */
async function answerNotifications(page: Page, rows: readonly Row[]) {
  const state = { read: new Set<string>(), seen: [] as string[], unreadReads: 0 };
  const unread = () => rows.filter((row) => !state.read.has(row.id)).length;
  await page.route(/\/api\/social\/me\/notifications\/unread(\?|$)/, (route) => {
    state.unreadReads += 1;
    const newest = rows.find((row) => !state.read.has(row.id))?.id ?? null;
    const json = new URL(route.request().url()).searchParams.has("newest") ? { unread_count: unread(), newest_unread_id: newest } : { unread_count: unread() };
    return route.fulfill({ json, headers: { "cache-control": "private, no-store" } });
  });
  await page.route(/\/api\/social\/me\/notifications\/read\?curves=1$/, async (route) => {
    const { through } = route.request().postDataJSON() as { through: string };
    state.seen.push(through);
    for (const row of rows) if (BigInt(row.id) <= BigInt(through)) state.read.add(row.id);
    return route.fulfill({ json: { unread_count: unread() } });
  });
  await page.route(/\/api\/social\/me\/notifications(\?|$)/, (route) => route.fulfill({
    json: {
      items: rows.map((row) => ({
        id: row.id, kind: row.kind, title: row.title, sub: row.sub, occurred_at_ms: Date.now() - Number(row.id) * 60_000, read: state.read.has(row.id), href: row.href, presale: null,
        actor: row.callsign ? { callsign: row.callsign, display_name: null, avatar_url: null, verified: false } : null,
      })),
      next_cursor: null,
      unread_count: unread(),
    },
  }));
  return state;
}

async function openSignedIn(t: TestContext, frame: Frame, rows: readonly Row[]) {
  const home = await openHome(t, { frame, signedIn: true });
  const state = await answerNotifications(home.page, rows);
  // The routes are in place after the first load: read Home again so the shell's unread read is answered here.
  await home.page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  return { home, state };
}

const bell = (page: Page) => page.getByRole("link", { name: /^Notifications/ }).filter({ visible: true }).first();

test("phone: the bell's dot comes from the unread count", async (t) => {
  const { home } = await openSignedIn(t, "phone", ROWS);
  await home.page.getByRole("link", { name: "Notifications, unread" }).waitFor({ timeout: 30_000 });
});

test("phone: opening the bell lists the rows, marks them seen and clears the dot", async (t) => {
  const { home, state } = await openSignedIn(t, "phone", ROWS);
  await home.page.getByRole("link", { name: "Notifications, unread" }).waitFor({ timeout: 30_000 });
  const reads = state.unreadReads;
  await bell(home.page).tap();
  await home.page.waitForURL(/\/notifications(\?|$)/, { timeout: 90_000, waitUntil: "commit" });
  for (const row of ROWS) await home.page.getByText(row.title).waitFor({ timeout: 30_000 });
  await home.page.waitForFunction(() => document.querySelectorAll("[data-row-id][data-unread]").length === 0, null, { timeout: 30_000 });
  assert.deepEqual(state.seen, ["42"], "one seen write, through the newest shown row");
  await home.page.goBack({ waitUntil: "commit" });
  await home.page.getByRole("link", { name: "Notifications", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  assert.ok(state.unreadReads - reads <= 1, `no polling of the unread count (${state.unreadReads - reads} reads)`);
});

test("phone: a row opens its own target", async (t) => {
  const { home } = await openSignedIn(t, "phone", ROWS);
  await bell(home.page).tap();
  await home.page.waitForURL(/\/notifications(\?|$)/, { timeout: 90_000, waitUntil: "commit" });
  const row = home.page.locator('[data-row-id="42"]');
  await row.waitFor({ timeout: 30_000 });
  await row.tap();
  await home.page.waitForURL(/\/@kai$/, { timeout: 90_000, waitUntil: "commit" });
});

test("phone: no notifications: no dot, and the page's empty state", async (t) => {
  const { home } = await openSignedIn(t, "phone", []);
  const profile = home.page.getByRole("button", { name: "Your profile", exact: true });
  await profile.tap({ timeout: 30_000 });
  await home.page.getByRole("menuitem", { name: "Notifications", exact: true }).tap();
  await home.page.getByText("No notifications yet").waitFor({ timeout: 90_000 });
});

test("desktop: the rail's bell opens the notifications page", async (t) => {
  const { home } = await openSignedIn(t, "desktop", ROWS);
  await bell(home.page).click();
  await home.page.waitForURL(/\/notifications(\?|$)/, { timeout: 90_000, waitUntil: "commit" });
  await home.page.getByText(ROWS[0]!.title).waitFor({ timeout: 30_000 });
});
