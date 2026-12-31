import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { environmentManager, focusManager, QueryClient } = await import("@tanstack/react-query");
// The test's setup loads the library before the page, and it polls only in a browser.
environmentManager.setIsServer(() => false);
const { bundleFact } = await import("#web/components/blast-ui/blocks/coin/linked-holders.ts");
const { LINKED_READS } = await import("#web/components/blast-ui/blocks/coin/linked-holders.example-data.ts");
const { withQueryClient } = await import("#web/lib/query/test-client.ts");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LINKS_SERVE_MS, useCoinLinks } = await import("./coin-linked-holders.ts");

const COIN = `0x${"a".repeat(64)}::moon::MOON`;
const MINUTE = 60_000;

const NOW = 1_800_000_000_000;

/** The verdict that is always on screen. `count`: the held answer, counted at that time. */
async function verdict(t: TestContext, countedAt: number, mapShown = false, reply: () => Promise<Response> = () => new Promise(() => {})) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: NOW });
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => { asked.push(String(input)); return reply(); });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const answered = (timestampMs: number) => client.setQueryData(["blast", "public", "coin-links", null, COIN], { ...LINKED_READS.none.links!, timestampMs });
  answered(countedAt);
  const seen: string[] = [];
  const Probe = () => {
    const value = bundleFact(useCoinLinks(COIN, null, true, null, mapShown))?.value ?? "not known";
    seen.push(String(value));
    return <output>{value}</output>;
  };
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  return {
    seen, asked: () => asked.filter((url) => url.endsWith("/links")).length, shown: () => container.textContent,
    answer: (timestampMs: number) => act(async () => { answered(timestampMs); t.mock.timers.tick(0); }),
    wait: async (ms: number) => { for (let i = 0; i < ms; i += 5_000) await act(async () => { t.mock.timers.tick(5_000); for (let turn = 0; turn < 3; turn++) await new Promise(setImmediate); }); },
  };
}

// Reviewed at de9c0d352: a header left open kept saying "None found" from its one read, however old.
test("a verdict that is always on screen asks again before None found is old, and takes it back when nothing answers", async (t) => {
  const { asked, shown, answer, wait } = await verdict(t, NOW);
  assert.equal(shown(), "None found");
  await wait(LINKS_SERVE_MS - MINUTE / 6);
  assert.deepEqual([shown(), asked()], ["None found", 1], "asked once, in time");
  await wait(MINUTE / 6);
  assert.equal(shown(), "not known");
  await answer(Date.now());
  await wait(MINUTE);
  assert.equal(shown(), "None found", "the next answer says it again");
});

test("an old count that only now arrives never says None found, not even for a moment", async (t) => {
  // Reviewed at a815ad703: an eight-minute-old answer counted as fresh when it came.
  const { seen, shown, answer } = await verdict(t, NOW - 8 * MINUTE);
  assert.equal(shown(), "not known");
  await answer(NOW);
  assert.equal(shown(), "None found");
  assert.equal(seen[0], "not known");
  await answer(NOW - 8 * MINUTE);
  assert.equal(shown(), "not known");
});

test("an open map asks every two minutes, and a hidden tab asks for nothing", async (t) => {
  const { asked, wait } = await verdict(t, NOW, true, async () => Response.json({}, { status: 503 }));
  await wait(12 * MINUTE);
  const open = asked();
  assert.ok(open >= 5 && open <= 7, `${open} reads in twelve minutes`);
  focusManager.setFocused(false);
  t.after(() => focusManager.setFocused(undefined));
  await wait(12 * MINUTE);
  assert.equal(asked(), open);
});

test("only a newer answer that is not behind replaces the count on screen", async () => {
  const { newerLinks } = await import("./coin-linked-holders.ts");
  const counted = (checkpoint: number) => ({ ...LINKED_READS.none.links!, checkpoint });
  const answer = (status: "fresh" | "stale", checkpoint: number) => ({ status, data: { kind: "answer", value: counted(checkpoint) } }) as unknown as Parameters<typeof newerLinks>[0];
  const gone = { status: "fresh", data: { kind: "refused", httpStatus: 404, error: { code: "not_found", message: "" } } } as unknown as Parameters<typeof newerLinks>[0];
  const held = counted(100);
  // Reviewed at 662b51ae5: an engine that was behind put a group it had not seen yet back to "None found".
  assert.equal(newerLinks(answer("fresh", 99), held), held);
  assert.equal(newerLinks(answer("stale", 101), held), held);
  assert.equal(newerLinks(gone, held), held, "nor does an engine that has not indexed the coin yet");
  assert.equal(newerLinks(answer("fresh", 101), held)?.checkpoint, 101);
  assert.equal(newerLinks(answer("fresh", 99), null)?.checkpoint, 99);
  assert.throws(() => newerLinks(answer("stale", 101), null), /behind/);
  assert.equal(newerLinks(gone, null), null);
});
