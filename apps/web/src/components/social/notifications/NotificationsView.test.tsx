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
/** The venue's mark lives in the subtitle; the row's other image is the coin's. */
const venueMark = (scope: Element) => scope.querySelector<HTMLImageElement>("a:not([data-face]) span img");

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

test("a venue line wears that venue's shared mark, keeps its name, and the row points at the coin", async (t) => {
  // Every venue with a mark, not only the one the first graduations used.
  const page = await mount(t, [notification("1", "Now trading on Bluefin"), notification("2", "Now trading on Cetus")]);
  const rows = rowsOf(page);
  assert.equal(rows.length, 2);
  for (const [index, src] of ["/blast-ui/dex/bluefin.svg", "/blast-ui/dex/cetus.svg"].entries()) {
    const row = rows[index]!;
    assert.ok(row.hasAttribute("data-unread"));
    assert.equal(venueMark(row)?.getAttribute("src"), src);
    assert.equal(rowLink(row).getAttribute("href"), `/coin/${COIN.coin_key}`);
    assert.match(row.textContent!, /Unread:/);
    // The mark is decorative, so the venue's name stays readable as text.
    assert.match(row.textContent!, index === 0 ? /Now trading on Bluefin/ : /Now trading on Cetus/);
  }
});

test("a line that does not end on a venue keeps its original copy, mark-free", async (t) => {
  const subtitles = ["Now trading", "Learn about Bluefin", "Bluefin", "On Cetus it is cheaper"];
  const page = await mount(t, subtitles.map((sub, index) => notification(String(index + 1), sub, index === 3 ? "follow" : "graduated")));
  assert.equal(venueMark(page), null);
  for (const sub of subtitles) assert.ok(page.textContent?.includes(sub));
});

test("an unavailable venue mark leaves the whole subtitle readable", async (t) => {
  const sub = "Now trading on Bluefin";
  const page = await mount(t, [notification("1", sub)]);
  const logo = venueMark(page);
  assert.ok(logo);
  await act(async () => { logo.dispatchEvent(new window.Event("error")); });
  assert.equal(logo.style.visibility, "hidden");
  assert.ok(page.textContent?.includes(sub));
  assert.equal(rowLink(rowsOf(page)[0]!).getAttribute("href"), `/coin/${COIN.coin_key}`);
});

test("Show older keeps its words while a page is on its way, and says it is busy", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const render = (loading: boolean) => act(async () => root.render(
    <NotificationsView hasMore items={[notification("1", "Now trading")]} loadingMore={loading} mode="list" nowMs={2} onMore={async () => {}} />,
  ));
  await render(false);
  const idle = container.querySelector("button")!;
  assert.equal(idle.textContent, "Show older");
  assert.equal(idle.getAttribute("aria-label"), null);
  await render(true);
  const busy = container.querySelector("button")!;
  // A label that grew would move the control under the reader's finger.
  assert.equal(busy.textContent, "Show older");
  assert.equal(busy.getAttribute("aria-label"), "Loading older notifications");
  assert.equal(busy.getAttribute("aria-busy"), "true");
  assert.equal(busy.getAttribute("aria-disabled"), "true");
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

test("New includes backdated alerts, while Show older reveals only read history beyond seven days before paging", async (t) => {
  const nowMs = new Date(2026, 9, 27, 15).getTime();
  const week = 7 * 86_400_000;
  const at = (id: string, age: number, read = true) => ({ ...notification(id, "Now trading"), occurred_at_ms: nowMs - age, read });
  const items = [at("1", 60_000), at("2", week), at("3", week + 1), at("4", week * 3, false)];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let requests = 0;
  await act(async () => root.render(<NotificationsView items={items} mode="list" nowMs={nowMs} hasMore onMore={() => { requests++; }} />));
  const groups = () => [...container.querySelectorAll("section")].map((section) => [section.querySelector("h2")!.textContent, rowsOf(section).map(row => row.dataset.rowId)]);
  assert.deepEqual(groups(), [["New", ["4"]], ["Last 7 days", ["1", "2"]]]);
  const older = container.querySelector("button")!;
  assert.equal(older.textContent, "Show older");
  await act(async () => older.click());
  assert.equal(requests, 0);
  assert.deepEqual(groups()[2], ["Older", ["3"]]);
  await act(async () => older.click());
  assert.equal(requests, 1);
});

test("nothing yet and a failed read use the shared empty state; the failure offers a retry", async (t) => {
  let retried = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<NotificationsView items={[]} mode="empty" nowMs={0} />));
  assert.match(container.textContent!, /No notifications yet/);
  // The empty line says what fills the page, and offers no presale anywhere.
  assert.match(container.textContent!, /Follow traders to hear about their buys and sells/);
  assert.doesNotMatch(container.textContent!, /presale/i);
  await act(async () => root.render(<NotificationsView items={[]} mode="error" nowMs={0} onRetry={() => { retried++; }} />));
  const alert = container.querySelector('[role="alert"]')!;
  assert.match(alert.textContent!, /couldn’t load/);
  await act(async () => alert.querySelector("button")!.click());
  assert.equal(retried, 1);
});

test("coin and sale notices use Home tiles, while a payout keeps only its event mark", async (t) => {
  const sale = { presale_id: COIN.coin_key, name: "Nogas", symbol: "NOGAS", icon_url: "" };
  const items = [
    { ...notification("3", ""), coin: { ...COIN, icon_url: "" } },
    { ...notification("2", "", "claim"), coin: null, presale: sale },
    { ...notification("1", "", "funded"), coin: null, href: "/invites" },
  ];
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<NotificationsView items={items} mode="list" nowMs={2} />));
  const rows = rowsOf(container);
  assert.deepEqual(rows.map(row => row.querySelector(".k-tile")?.textContent), ["A", "N", undefined]);
  assert.ok(rows.every(row => row.querySelector("em svg")));
  assert.ok(rows[2]!.querySelector("[data-badge-only]"));
});

test("Notifications board: each kind's status badge, the unread wash, and no right column", async (t) => {
  const kinds: readonly [SocialNotification["kind"], string][] = [
    ["follow", "kenji blasted $40 into Ferro"], ["graduated", "Lumen graduated"], ["call_up", "WAL is up 100% since your call"], ["follow", "Mira sold $40 of Ferro"],
    ["follow", "The dev sold $900 of Ferro"], ["follow", "The dev claimed 12.5 SUI in creator fees from Ferro"], ["follow", "A wallet locked 1.2M FERRO in vesting"],
    ["follow", "Mira airdropped 1M FERRO to 25 wallets"], ["follow", "The dev launched Ferro"],
  ];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const items = kinds.map(([kind, title], index) => ({ ...notification(String(index + 1), "Sub", kind), title, read: index > 0 }));
  await act(async () => root.render(<NotificationsView items={items} mode="list" nowMs={2} />));
  const rows = rowsOf(container);
  assert.deepEqual(rows.map((row) => row.querySelector("em")!.getAttribute("data-tone")), ["pink", "up", "up", "down", "down", "ink", "info", "ink", "pink"]);
  assert.deepEqual(rows.map((row) => row.hasAttribute("data-unread")), [true, false, false, false, false, false, false, false, false]);
  assert.equal(container.querySelector("button"), null, "opening the page marks it seen; there is no Mark all read");
  // Notifications is notifications: the page keeps no aside.
  assert.equal(container.firstElementChild?.getAttribute("data-shell-aside"), null);
});

test("an available creator cap opens the owner's Claims without a transaction or a contradictory empty state", async (t) => {
  const { CreatorCapsNotice } = await import("#web/components/blast-ui/blocks/profile/CreatorCaps.tsx");
  const element = document.createElement("div");
  const root = createRoot(element);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<NotificationsView items={[]} mode="empty" nowMs={2}
    creatorCaps={<CreatorCapsNotice callsign="nova" coins={[{
      launchId: COIN.coin_key, symbol: COIN.symbol, iconUrl: null, coin: "0x2::alon::ALON",
    }]} />} />));
  assert.match(element.textContent ?? "", /ALON creator caps ready/);
  assert.doesNotMatch(element.textContent ?? "", /No notifications yet/);
  assert.equal(element.querySelector("a")?.getAttribute("href"), "/@nova#claims");
  assert.equal(element.querySelector("[data-claim]"), null);
});

test("the pending inbox has row placeholders and never shows a card or an empty result", async (t) => {
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<NotificationsView items={[]} mode="loading" nowMs={0} />));
  const pending = container.querySelector('[role="status"][aria-label="Loading notifications"]');
  assert.ok(pending);
  assert.equal(pending.classList.contains("card"), false);
  assert.ok(pending.querySelectorAll(':scope > [aria-hidden="true"]').length > 1);
  assert.doesNotMatch(container.textContent!, /No notifications yet|Checking for content/);
});
