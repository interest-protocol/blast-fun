import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { SocialNotification } from "@blast/core/modules/social/contracts/notifications.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { NotificationsView } = await import("./NotificationsView.tsx");

const COIN = { coin_key: `0x${"a".repeat(64)}`, name: "Alon", symbol: "ALON", icon_url: "https://cdn/alon.png" };

function notification(id: string, sub: string, kind: SocialNotification["kind"] = "graduated"): SocialNotification {
  return {
    id, kind, title: "Alon graduated", sub, occurred_at_ms: 1, read: false,
    href: `/coin/${COIN.coin_key}`, presale: null, coin: COIN, actor: null,
  };
}

/** A row is a container with two targets, so the row's own link is the title's. */
const rowsOf = (page: Element) => [...page.querySelectorAll<HTMLElement>("[data-row-id]")];
const rowLink = (row: Element) => row.querySelector<HTMLAnchorElement>("a:not([data-face])")!;

async function mount(t: TestContext, items: readonly SocialNotification[]) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => {
    root.render(<NotificationsView items={items} mode="list" nowMs={2} />);
  });
  return container;
}

test("a venue line keeps its logo, accessible name and unread state, and the row points at the coin", async (t) => {
  const page = await mount(t, [notification("1", "Now trading on Bluefin"), notification("2", "Now trading on Bluefin")]);
  const rows = rowsOf(page);
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.ok(row.hasAttribute("data-unread"));
    const logo = row.querySelector<HTMLImageElement>('img[alt="Bluefin"]');
    assert.ok(logo);
    assert.equal(logo.getAttribute("src"), "/blast-ui/dex/bluefin.svg");
    assert.equal(logo.parentElement?.title, "Bluefin");
    assert.equal(rowLink(row).getAttribute("href"), `/coin/${COIN.coin_key}`);
    assert.match(row.textContent!, /Unread:/);
    assert.match(row.textContent!, /Now trading on /);
  }
});

test("other venues and other Bluefin references retain their original copy", async (t) => {
  const subtitles = ["Now trading on Cetus", "Now trading", "Learn about Bluefin", "Bluefin"];
  const page = await mount(t, subtitles.map((sub, index) => notification(String(index + 1), sub, index === 3 ? "follow" : "graduated")));
  assert.equal(page.querySelector('img[alt="Bluefin"]'), null);
  for (const sub of subtitles) assert.ok(page.textContent?.includes(sub));
});

test("an unavailable Bluefin logo restores the complete original subtitle", async (t) => {
  const sub = "Now trading on Bluefin";
  const page = await mount(t, [notification("1", sub)]);
  const logo = page.querySelector('img[alt="Bluefin"]');
  assert.ok(logo);
  await act(async () => { logo.dispatchEvent(new window.Event("error")); });
  assert.equal(page.querySelector('img[alt="Bluefin"]'), null);
  assert.ok(page.textContent?.includes(sub));
  assert.equal(rowLink(rowsOf(page)[0]!).getAttribute("href"), `/coin/${COIN.coin_key}`);
});

test("a row with a person gives the face its own link to them, apart from the coin's", async (t) => {
  const actor = { callsign: "mirachen", display_name: "Mira Chen", avatar_url: null, verified: true };
  const page = await mount(t, [{ ...notification("1", "", "follow"), title: "Mira blasted $20 into Alon", actor }]);
  const row = rowsOf(page)[0]!;
  const face = row.querySelector<HTMLAnchorElement>("a[data-face]")!;
  assert.equal(face.getAttribute("href"), "/@mirachen");
  assert.equal(face.getAttribute("aria-label"), "Mira Chen");
  assert.equal(rowLink(row).getAttribute("href"), `/coin/${COIN.coin_key}`);
  // Nothing true to add, so the row stays one line.
  assert.ok(row.hasAttribute("data-compact"));
  assert.equal(row.querySelectorAll("a").length, 2);
});

test("a row without a person shows the coin's mark and only the coin's link", async (t) => {
  const page = await mount(t, [notification("1", "Now trading")]);
  const row = rowsOf(page)[0]!;
  assert.equal(row.querySelector("a[data-face]"), null);
  assert.equal(row.querySelectorAll("a").length, 1);
});

test("rows group under Today and Earlier by the viewer's calendar day, and an empty group is left out", async (t) => {
  const nowMs = new Date(2026, 9, 27, 15).getTime();
  const at = (id: string, occurred_at_ms: number) => ({ ...notification(id, "Now trading"), occurred_at_ms });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<NotificationsView items={[at("1", nowMs - 3_600_000), at("2", nowMs - 2 * 86_400_000)]} mode="list" nowMs={nowMs} />));
  const groups = [...container.querySelectorAll("section")].map((section) => [section.querySelector("h2")!.textContent, section.querySelectorAll("[data-row-id]").length]);
  assert.deepEqual(groups, [["Today", 1], ["Earlier", 1]]);
  await act(async () => root.render(<NotificationsView items={[at("1", nowMs - 3_600_000)]} mode="list" nowMs={nowMs} />));
  assert.deepEqual([...container.querySelectorAll("h2")].map((heading) => heading.textContent), ["Today"]);
});

test("nothing yet and a failed read use the shared empty state; the failure offers a retry", async (t) => {
  let retried = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<NotificationsView items={[]} mode="empty" nowMs={0} />));
  assert.match(container.textContent!, /Nothing yet/);
  // The empty line says what fills the page, and offers no presale anywhere.
  assert.match(container.textContent!, /Follow traders and their buys land here/);
  assert.doesNotMatch(container.textContent!, /presale/i);
  await act(async () => root.render(<NotificationsView items={[]} mode="error" nowMs={0} onRetry={() => { retried++; }} />));
  const alert = container.querySelector('[role="alert"]')!;
  assert.match(alert.textContent!, /couldn’t load/);
  await act(async () => alert.querySelector("button")!.click());
  assert.equal(retried, 1);
});

test("Notifications board: each kind's status badge, the unread wash, and no right column", async (t) => {
  const kinds: readonly [SocialNotification["kind"], string][] = [
    ["follow", "kenji blasted $40 into Ferro"], ["graduated", "Lumen graduated"], ["call_up", "WAL is up 100% since your call"],
  ];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const items = kinds.map(([kind, title], index) => ({ ...notification(String(index + 1), "Sub", kind), title, read: index > 0 }));
  await act(async () => root.render(<NotificationsView items={items} mode="list" nowMs={2} />));
  const rows = rowsOf(container);
  assert.deepEqual(rows.map((row) => row.querySelector("em")!.getAttribute("data-tone")), ["pink", "up", "up"]);
  assert.deepEqual(rows.map((row) => row.hasAttribute("data-unread")), [true, false, false]);
  assert.equal(container.querySelector("button"), null, "opening the page marks it seen; there is no Mark all read");
  // Notifications is notifications: the page keeps no aside.
  assert.equal(container.firstElementChild?.getAttribute("data-shell-aside"), null);
});
