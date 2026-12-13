import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { act } from "react";
import { createRoot } from "react-dom/client";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { StreamHealth } from "./app-home-live.ts";
import { useStreamWord } from "./use-stream-word.ts";

const { document } = installTestDom();

test("a short outage reconciles once without a flash, while routine joins stay quiet", async (t) => {
  const { show, reads } = mount(t);
  assert.equal(await show("new", false), "");
  assert.equal(await show("new", true), "");
  await show("graduated", false);
  await show("new", false);
  await show("new", true);
  assert.equal(reads(), 0, "returning before the other lane joins is still a swipe");
  await show("graduated", false);
  await show("graduated", true);
  assert.equal(reads(), 0);
  assert.equal(await show("graduated", false), "");
  assert.equal(await show("graduated", true), "");
  await show("graduated", true);
  assert.equal(reads(), 1);
  await show("graduated", false, "down");
  await show("new", false);
  await show("new", true);
  assert.equal(reads(), 2);
});

test("a pool subscription taking over a delayed lane keeps the warning until prices arrive", async (t) => {
  const { show, reads, host } = mount(t);
  await show("new", false, "stale");
  await waitFor(() => host.textContent === "Syncing", "the delayed lane warns");
  assert.equal(await show("blast_curve:1", false), "Syncing");
  assert.equal(reads(), 0);
  assert.equal(await show("blast_curve:1", true), "Live");
  assert.equal(reads(), 1);
  assert.equal(await show("", false), "", "no visible pool needs a warning");
  await show("blast_curve:2", true);
  assert.equal(reads(), 1);
});

function mount(t: TestContext) {
  const host = document.createElement("div");
  const root = createRoot(host);
  let count = 0;
  function Probe({ source, ready, health }: { source: string; ready: boolean; health: StreamHealth }) {
    return useStreamWord(source, health, ready, () => { count++; });
  }
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    host, reads: () => count,
    async show(source: string, ready: boolean, health: StreamHealth = "live") {
      await act(async () => root.render(<Probe source={source} ready={ready} health={health} />));
      return host.textContent;
    },
  };
}
