import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Activity, type ReactElement } from "react";
import { onlineManager } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { useCoinLinks } from "./coin-linked-holders.ts";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { LinkedHolders } from "#web/components/blast-ui/blocks/coin/LinkedHolders.tsx";
import { HoldersMapSwitch } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { linksFixture } from "#web/components/blast-ui/blocks/coin/linked-holders.example-data.ts";
import { holderAddress } from "#web/components/blast-ui/blocks/coin/holder-address.ts";
import { isDayMap, keptDays, pastDays, type MapDays } from "#web/components/blast-ui/blocks/coin/map-days.ts";
import { NO_FILTER } from "#web/components/blast-ui/blocks/coin/map-view.ts";

installTestDom();
const units = { symbol: "FROGGY", decimals: 6 };
const DAY_MS = 86_400_000;
const NOW_MS = Date.UTC(2026, 11, 22, 9);

/** The engine's sample answer as of `at`, with one more holder (`top`) to tell a past day's map apart. */
function answer(at: number, top?: string, past = true) {
  const body = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/links.fixture.json", import.meta.url), "utf8"));
  body.timestamp_ms = at;
  if (past) body.coverage.past_from_ms = NOW_MS - 10 * DAY_MS;
  body.coverage.balance_history = "full";
  if (top) {
    body.holders.push({ ...body.holders.at(-1), address: top, balance: "10000000000000", share_bps: "100", cluster: null });
    body.coverage.holders += 1;
  }
  return body;
}

async function mount(t: TestContext) {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  const slider = () => host.querySelector<HTMLInputElement>('input[type="range"]')!;
  return {
    act, client, host, slider, render: (screen: ReactElement) => act(async () => root.render(withQueryClient(client, screen))),
    /** As the browser reports a move: the thumb's value, whether a finger or a key moved it. */
    move: (day: number) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider(), String(day));
      slider().dispatchEvent(new Event("input", { bubbles: true }));
    }),
    press: (pointerId = 1) => act(async () => { slider().dispatchEvent(testEvent("pointerdown", { pointerId })); }),
    letGo: (pointerId = 1, type = "pointerup") => act(async () => { document.body.dispatchEvent(testEvent(type, { pointerId })); }),
    click: (name: string) => act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === name || button.ariaLabel === name)!.click()),
  };
}

/** Longer than the slider rests before it chooses, to see that it has not. */
// eslint-disable-next-line no-restricted-syntax -- a held slider chooses nothing, and no screen condition says so
const rest = () => new Promise(resolve => setTimeout(resolve, 300));

test("the slider reads the day a drag lets go on once, says which day shows, and goes back to a live map", async t => {
  const { act, client, host, slider, render, move, press, letGo, click } = await mount(t);
  let live = answer(NOW_MS);
  const days: string[] = [];
  const replies = new Map<string, () => object>([
    ["2026-12-15", () => answer(Date.UTC(2026, 11, 16) - 300, `0x${"c".repeat(64)}`)],
    // Engines from before past maps ignore the day: one is on now, one so far behind that it is still on that day.
    ["2026-12-14", () => answer(NOW_MS, undefined, false)],
    ["2026-12-13", () => answer(Date.UTC(2026, 11, 14) - 300, undefined, false)],
    ["2026-12-16", () => answer(Date.UTC(2026, 11, 17) - 300)],
  ]);
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(String(input), "https://blast.test");
    if (!url.pathname.endsWith("/links")) return Response.json({}, { status: 503 });
    const day = url.searchParams.get("day");
    if (day === null) return Response.json(live);
    days.push(day);
    return Response.json(replies.get(day)!());
  });
  function Screen() {
    const read = useCoinLinks(live.coin, null, true, null, true);
    return <HoldersMapSwitch view="map" onView={() => {}} units={units} read={read} activity="Last 24 hours">List</HoldersMapSwitch>;
  }
  await render(<Screen />);
  await waitFor(() => Boolean(slider()), "the slider", 3000);
  const today = Math.floor(NOW_MS / DAY_MS);
  assert.deepEqual([slider().min, slider().max, slider().value, slider().getAttribute("aria-valuetext")], [String(today - 10), String(today), String(today), "Now"]);
  const age = () => host.querySelector(".updated")?.textContent ?? "";
  const count = () => host.querySelectorAll("circle[data-wallet]").length;
  const drawn = count();

  await press();
  for (const back of [2, 5, 7]) await move(today - back);
  assert.equal(slider().getAttribute("aria-valuetext"), "End of Dec 15 UTC", "it names a day at once");
  await act(rest);
  assert.deepEqual(days, [], "a drag still held has chosen nothing");
  const poll = async (next: ReturnType<typeof answer>) => {
    live = next;
    await act(async () => { await client.refetchQueries({ queryKey: ["blast", "public", "coin-links"] }); });
  };
  await poll(answer(NOW_MS, undefined, false));
  assert.equal(slider().value, String(today - 7), "a live answer that names no past leaves the slider and the day under it");
  await letGo();
  await waitFor(() => age() === "As of Dec 15 UTC", "the past map", 3000);
  assert.deepEqual(days, ["2026-12-15"], "the days a drag passed are never read");
  assert.equal(count(), drawn + 1, "that day's own holders");
  assert.ok(host.querySelector("[data-past]"), "what is about now steps aside");
  await click("Copy or export");
  assert.doesNotMatch(document.body.textContent!, /Copy link to this map/, "a link opens the map as it is now");

  assert.ok(host.textContent!.includes("Dec 15 UTC"), "the slider says whose day it is");
  await poll(answer(NOW_MS - 7 * DAY_MS));
  assert.deepEqual([slider().max, slider().getAttribute("aria-valuetext"), age()], [String(today), "End of Dec 15 UTC", "As of Dec 15 UTC"], "nor does a late one make that day now");
  await poll(answer(NOW_MS));

  for (const [back, label] of [[8, "Dec 14"], [9, "Dec 13"]] as const) {
    await move(today - back);
    await waitFor(() => host.textContent!.includes(`${label} couldn’t load`), "a refusal to pass off now as a past day", 3000);
    assert.match(age(), /^Updated /, "the live map shows, and says so");
  }
  await click("Try again");
  assert.equal(document.activeElement, slider(), "the keyboard stays when the button leaves");

  onlineManager.setOnline(false);
  t.after(() => onlineManager.setOnline(true));
  await move(today - 7);
  await waitFor(() => age() === "As of Dec 15 UTC", "a day already read", 3000);
  await move(today - 6);
  await waitFor(() => /Dec 16 couldn’t load/.test(host.textContent!), "offline, it says so", 3000);
  assert.match(age(), /^Updated /, "and never leaves the day before in its place");
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => age() === "As of Dec 16 UTC", "it loads once back online", 3000);

  await click("Now");
  assert.equal(slider().value, String(today));
  assert.equal(count(), drawn);
  assert.equal(host.querySelector("[data-past]"), null);
});

const LAST = Math.floor(NOW_MS / DAY_MS) - 1;
const member = (n: number) => linksFixture([]).holders[n]!.address;
const FUNDER = `0x${"f".repeat(64)}`;

/** One group; `funded` once an outside wallet has paid its first member. */
function grouped(at: number, groups: number[][], funded = false): CoinLinks {
  const links = linksFixture(groups);
  const funder = { address: FUNDER, isHolder: false, service: null, coinType: "0x2::sui::SUI", amount: 5_000_000_000n, digest: "11111111111111111111111111111112", checkpoint: 1, timestampMs: at - DAY_MS };
  return { ...links, timestampMs: at, holders: links.holders.map((holder, index) => index === 1 && funded ? { ...holder, funder } : holder) };
}

test("a day that lands during a newer drag waits, so the slider stays under the finger and the newer day is the one chosen", async t => {
  const { host, render, move, press, letGo } = await mount(t);
  const chosen: (number | null)[] = [];
  const live = grouped(NOW_MS, [[1, 4]]);
  const screen = (links: CoinLinks | null, last = LAST) => {
    const days: MapDays = { first: last - 9, last, day: links && LAST - 3, choose: day => chosen.push(day), links, pending: false, failed: false, retry: () => {} };
    return <LinkedHolders links={links ?? live} units={units} updatedAt={NOW_MS} days={days} initial={{ target: { kind: "group", address: member(1) }, filter: NO_FILTER }} />;
  };
  await render(screen(null));
  assert.ok(host.querySelector(".trailHead"), "the group is open");
  await press();
  await move(LAST - 5);
  await render(screen(grouped((LAST - 2) * DAY_MS - 1, [])));
  assert.ok(host.querySelector(".trailHead"), "the view holds while the drag does");
  await letGo();
  await waitFor(() => chosen.length, "the day let go on");
  assert.deepEqual(chosen, [LAST - 5]);
  assert.equal(host.querySelector(".trailHead"), null, "then the day without that group shows the map");
  assert.match(host.textContent!, /isn’t on this day’s map/);

  await move(LAST + 1);
  await render(screen(null, LAST + 1));
  await waitFor(() => chosen.length === 2, "the next choice");
  assert.deepEqual(chosen, [LAST - 5, null], "now stays now when a new day starts before it is chosen");
});

test("a wallet traced from a group is left on a day whose answer does not name it, and is back with one that does", async t => {
  const { host, render, click } = await mount(t);
  const live = grouped(NOW_MS, [[1, 4]], true);
  const past = grouped(LAST * DAY_MS, [[1, 4]]);
  const screen = (day: number | null) => <LinkedHolders links={day === null ? live : past} units={units} updatedAt={NOW_MS}
    days={{ first: LAST - 9, last: LAST, day, choose: () => {}, links: day === null ? null : past, pending: false, failed: false, retry: () => {} }}
    initial={{ target: { kind: "group", address: member(1) }, filter: NO_FILTER }} />;
  await render(screen(null));
  await click(`Trace wallet ${holderAddress(FUNDER)} (First funder)`);
  const back = () => host.querySelector(".trailHead button")!.textContent;
  assert.match(back()!, /Group 1/);
  await render(screen(LAST - 1));
  assert.match(back()!, /Map/, "the group itself");
  assert.match(host.textContent!, /isn’t on this day’s map/);
  await render(screen(null));
  assert.match(back()!, /Group 1/);
});

test("a coin with no holders says so once, with nothing to share, and its earlier days still open", async t => {
  const { host, render, slider } = await mount(t);
  const sold = { ...grouped(NOW_MS, []), holders: [] };
  const screen = (day: number | null) => <LinkedHolders links={day === null ? sold : past} units={units} updatedAt={NOW_MS}
    days={{ first: LAST - 9, last: LAST, day, choose: () => {}, links: day === null ? null : past, pending: false, failed: false, retry: () => {} }} />;
  const past = grouped(NOW_MS, [[1, 4]]);
  await render(screen(null));
  assert.equal(host.textContent!.split("No holders yet").length, 2);
  assert.equal(host.querySelector("[data-map]"), null);
  assert.equal(host.querySelector('[aria-label="Share this map"]'), null);
  assert.equal(host.querySelector('[aria-label="Find a wallet"]'), null);
  assert.ok(slider());
  await render(screen(LAST - 3));
  assert.ok(host.querySelector("[data-map]"));
  assert.doesNotMatch(host.textContent!, /No holders yet/);
});

test("a closed group takes focus back once, and new figures leave it where the reader went", async t => {
  const { act, host, render, slider } = await mount(t);
  const screen = (at: number) => <LinkedHolders links={grouped(at, [[1, 4], [2, 5]])} units={units} updatedAt={at}
    days={{ first: LAST - 9, last: LAST, day: null, choose: () => {}, links: null, pending: false, failed: false, retry: () => {} }} />;
  await render(screen(NOW_MS));
  const row = () => host.querySelector<HTMLElement>("[data-anchor]")!;
  await act(async () => { row().focus(); row().click(); });
  const back = [...host.querySelectorAll("button")].find(button => button.textContent === "Map" && !button.hasAttribute("data-anchor") && button === document.activeElement)!;
  await act(async () => back.click());
  assert.ok(document.activeElement === row(), "Back lands on the group's row");
  await act(async () => slider()!.focus());
  await render(screen(NOW_MS + 15_000));
  assert.ok(document.activeElement === slider(), "a live update takes no focus");
  await render(<LinkedHolders links={{ ...grouped(NOW_MS, []), holders: [] }} units={units} updatedAt={NOW_MS}
    days={{ first: LAST - 9, last: LAST, day: null, choose: () => {}, links: null, pending: false, failed: false, retry: () => {} }} />);
  assert.equal(row(), null);
  await render(screen(NOW_MS + 30_000));
  assert.ok(row());
  assert.ok(document.activeElement !== row(), "nor does the list that comes back after an empty day");
});

test("one finger holds the slider, and a drag cut short leaves it working", async t => {
  const { act, render, move, press, letGo } = await mount(t);
  const chosen: (number | null)[] = [];
  const live = grouped(NOW_MS, [[1, 4]]);
  const days: MapDays = { first: LAST - 9, last: LAST, day: null, choose: day => chosen.push(day), links: null, pending: false, failed: false, retry: () => {} };
  const screen = (mode: "visible" | "hidden") => <Activity mode={mode}><LinkedHolders links={live} units={units} updatedAt={NOW_MS} days={days} /></Activity>;
  await render(screen("visible"));
  await press(1);
  await move(LAST - 5);
  await press(2);
  await letGo(2);
  await act(rest);
  assert.deepEqual(chosen, [], "another finger lets nothing go");
  await move(LAST - 3);
  await letGo(1);
  await waitFor(() => chosen.length, "the day the first finger let go on");
  assert.deepEqual(chosen, [LAST - 3]);

  await press(3);
  await move(LAST - 2);
  await letGo(3, "pointercancel");
  await waitFor(() => chosen.length === 2, "the day under a drag the browser took over");

  await press(4);
  await move(LAST - 1);
  await render(screen("hidden"));
  await letGo(4);
  await render(screen("visible"));
  await waitFor(() => chosen.length === 3, "the day let go on out of sight");
  await move(LAST - 6);
  await waitFor(() => chosen.length === 4, "the keys");
  assert.deepEqual(chosen, [LAST - 3, LAST - 2, LAST - 1, LAST - 6]);
});

test("a wallet open on a past day reads nothing live, even while a drag holds that day over the live map", async t => {
  const { act, host, render, move, press, letGo } = await mount(t);
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    reads.push(String(input));
    return Response.json({}, { status: 503 });
  });
  const live = grouped(NOW_MS, [[1, 4]]);
  const past = grouped(LAST * DAY_MS - 1, [[1, 4]]);
  const screen = (links: CoinLinks | null) => <LinkedHolders links={links ?? live} units={{ ...units, mainnet: true }} updatedAt={NOW_MS}
    days={{ first: LAST - 9, last: LAST, day: LAST - 1, choose: () => {}, links, pending: false, failed: !links, retry: () => {} }}
    initial={{ target: { kind: "group", address: member(1) }, filter: NO_FILTER }} />;
  const age = () => host.querySelector(".trailHead .updated")!.textContent!;
  await render(screen(past));
  assert.equal(age(), "As of Dec 20 UTC", "the open group says whose day it shows");
  await press();
  await move(LAST - 5);
  await render(screen(null));
  await act(rest);
  assert.equal(age(), "As of Dec 20 UTC");
  assert.deepEqual(reads, [], "the live map waits for the drag, and so do its reads");
  await letGo();
  await waitFor(() => reads.length > 0, "the live reads of the live map", 3000);
  assert.match(age(), /^Updated /);
});

test("only a map with that day's own history passes for it", () => {
  const map = { balanceHistory: "full", pastFromMs: (LAST - 5) * DAY_MS, timestampMs: LAST * DAY_MS - 1 } as const;
  assert.ok(isDayMap(map, LAST - 1));
  for (const wrong of [{ pastFromMs: null }, { pastFromMs: LAST * DAY_MS }, { balanceHistory: "none" }, { balanceHistory: null }, { timestampMs: LAST * DAY_MS }] as const) {
    assert.equal(isDayMap({ ...map, ...wrong }, LAST - 1), false, JSON.stringify(wrong));
  }
});

test("a late or older live answer takes no day back", () => {
  const range = { first: 5, last: 9 };
  for (const next of [null, { first: 5, last: 8 }, { first: 5, last: 9 }]) assert.equal(keptDays(range, next), range);
  assert.deepEqual(keptDays(range, { first: 5, last: 10 }), { first: 5, last: 10 });
  assert.deepEqual(keptDays(range, { first: 6, last: 8 }), { first: 6, last: 9 });
  assert.equal(keptDays(null, null), null);
});

test("a coin with no past maps has no slider", () => {
  assert.equal(pastDays({ pastFromMs: null, timestampMs: NOW_MS }), null);
  assert.equal(pastDays({ pastFromMs: NOW_MS - 3_600_000, timestampMs: NOW_MS }), null, "launched today");
  assert.deepEqual(pastDays({ pastFromMs: NOW_MS - DAY_MS, timestampMs: NOW_MS }), { first: 20808, last: 20808 });
});
