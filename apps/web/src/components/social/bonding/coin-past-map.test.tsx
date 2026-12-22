import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { useCoinLinks } from "./coin-linked-holders.ts";
import { HoldersMapSwitch } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";

installTestDom();
const units = { symbol: "FROGGY", decimals: 6 };
const DAY_MS = 86_400_000;
const NOW_MS = Date.UTC(2026, 11, 22, 9);

/** The engine's sample answer as of `at`, with one more holder (`top`) to tell a past day's map apart. */
function answer(at: number, top?: string) {
  const body = JSON.parse(readFileSync(new URL(import.meta.resolve("@blast/core/modules/launchpad-contract/links.fixture.json")), "utf8"));
  body.timestamp_ms = at;
  body.coverage.past_from_ms = NOW_MS - 10 * DAY_MS;
  if (top) {
    body.holders.push({ ...body.holders.at(-1), address: top, balance: "10000000000000", share_bps: "100", cluster: null });
    body.coverage.holders += 1;
  }
  return body;
}

test("the slider reads the day it rests on once, says which day shows, and goes back to a live map", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const live = answer(NOW_MS);
  const days: string[] = [];
  const replies = new Map<string, () => Response>([
    ["2026-12-15", () => Response.json(answer(Date.UTC(2026, 11, 16) - 300, `0x${"c".repeat(64)}`))],
    // An engine from before past maps: it ignores the day and answers for now.
    ["2026-12-14", () => Response.json(live)],
  ]);
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(String(input), "https://blast.test");
    if (!url.pathname.endsWith("/links")) return Response.json({}, { status: 503 });
    const day = url.searchParams.get("day");
    if (day === null) return Response.json(live);
    days.push(day);
    return replies.get(day)?.() ?? Response.json({}, { status: 503 });
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  function Screen() {
    const read = useCoinLinks(live.coin, null, true, null, true);
    return <HoldersMapSwitch view="map" onView={() => {}} units={units} read={read} activity="Last 24 hours">List</HoldersMapSwitch>;
  }
  await act(async () => root.render(withQueryClient(client, <Screen />)));
  const slider = () => host.querySelector<HTMLInputElement>('input[type="range"]')!;
  await waitFor(() => Boolean(slider()), "the slider", 3000);
  const today = Math.floor(NOW_MS / DAY_MS);
  assert.deepEqual([slider().min, slider().max, slider().value, slider().getAttribute("aria-valuetext")], [String(today - 10), String(today), String(today), "Now"]);
  const drag = (day: number) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider(), String(day));
    slider().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const age = () => host.querySelector(".updated")?.textContent ?? "";
  const count = () => host.querySelectorAll("circle[data-wallet]").length;
  const drawn = count();

  for (const back of [2, 5, 7]) await drag(today - back);
  assert.equal(slider().getAttribute("aria-valuetext"), "Dec 15", "it names a day at once");
  await waitFor(() => age() === "As of Dec 15", "the past map", 3000);
  assert.deepEqual(days, ["2026-12-15"], "the days a drag passed are never read");
  assert.equal(count(), drawn + 1, "that day's own holders");
  assert.ok(host.querySelector("[data-past]"), "what is about now steps aside");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Share or export"]')!.click());
  assert.doesNotMatch(document.body.textContent!, /Copy link to this map/, "a link opens the map as it is now");

  await drag(today - 8);
  await waitFor(() => /Dec 14 couldn’t load/.test(host.textContent!), "a refusal to pass off now as a past day", 3000);
  assert.match(age(), /^Updated /, "the live map shows, and says so");

  const now = [...host.querySelectorAll("button")].find(button => button.textContent === "Now")!;
  await act(async () => now.click());
  assert.equal(slider().value, String(today));
  assert.equal(count(), drawn);
  assert.equal(host.querySelector("[data-past]"), null);
});

test("a coin with no past maps has no slider", async () => {
  const { pastDays } = await import("#web/components/blast-ui/blocks/coin/map-days.ts");
  assert.equal(pastDays({ pastFromMs: null, timestampMs: NOW_MS }), null);
  assert.equal(pastDays({ pastFromMs: NOW_MS - 3_600_000, timestampMs: NOW_MS }), null, "launched today");
  assert.deepEqual(pastDays({ pastFromMs: NOW_MS - DAY_MS, timestampMs: NOW_MS }), { first: 20808, last: 20808 });
});
