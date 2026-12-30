import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { PublicError } from "#web/lib/errors.ts";
import type { OlderCandles } from "./use-older-seconds.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useOlderSeconds } = await import("./use-older-seconds.ts");

test("older seconds that never come are asked for a few times, then only when the viewer goes further back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const candles = [{ bucketStart: 60_000, open: "1", high: "1", low: "1", close: "1", volumeQuote: 1n, trades: 1 }];
  const venue = { state: "available", provenance: {}, data: { poolKey: "cetus:0x1", interval: "1s", candles, truncated: true } };
  const state = { key: "1s|live", curve: { state: "loading" }, venue, migration: null } as never;
  let asked = 0;
  let retryAfterSeconds: number | undefined = 30;
  const read = async () => { asked += 1; throw new PublicError("busy", { code: "rate_limited", retryAfterSeconds }); };
  let older: OlderCandles | null = null;
  function Chart() {
    ({ older } = useOlderSeconds(state, true, read));
    return null;
  }
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<Chart />));
  const ask = (at: number) => act(async () => older!.ask(130, at));
  const pass = (ms: number) => act(async () => { t.mock.timers.tick(ms); });

  await ask(60_000);
  await pass(29_000);
  await ask(60_000);
  assert.equal(asked, 1, "the server said when to come back");
  await pass(1_000);
  retryAfterSeconds = undefined;
  for (let hour = 0; hour < 60; hour += 1) { await ask(60_000 + hour * 1_000); await pass(60_000); }
  assert.equal(asked, 5, "an open tab stops asking");
  await ask(90_000);
  assert.equal(asked, 6, "the viewer went back");
});
