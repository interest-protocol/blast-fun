import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { environmentManager, QueryClient } = await import("@tanstack/react-query");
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

// Reviewed at de9c0d352: a header left open kept saying "None found" from its one read, however old.
test("a verdict that is always on screen asks again before None found is old, and takes it back when nothing answers", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_800_000_000_000 });
  let asked = 0;
  t.mock.method(globalThis, "fetch", () => { asked++; return new Promise<Response>(() => {}); });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const answered = () => client.setQueryData(["blast", "public", "coin-links", null, COIN], LINKED_READS.none.links);
  answered();
  const Probe = () => <output>{bundleFact(useCoinLinks(COIN, null, true, null, false, false))?.value ?? "not known"}</output>;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  const wait = async (ms: number) => { for (let i = 0; i < ms; i += 10_000) await act(async () => t.mock.timers.tick(10_000)); };
  assert.equal(container.textContent, "None found");
  await wait(LINKS_SERVE_MS - MINUTE / 6);
  assert.deepEqual([container.textContent, asked], ["None found", 1], "asked once, in time");
  await wait(MINUTE / 6);
  assert.equal(container.textContent, "not known");
  await act(async () => { answered(); });
  await wait(MINUTE);
  assert.equal(container.textContent, "None found", "the next answer says it again");
});
