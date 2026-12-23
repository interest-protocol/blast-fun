import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";
import { useNow } from "./presales-client.ts";

test("a page shown again minutes later reads the real time as it mounts; a fresh one keeps the server's", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(() => act(async () => root.unmount()));
  const shown: Record<string, number> = {};
  function Clock({ name, from }: Readonly<{ name: string; from: number }>) {
    shown[name] = useNow(from, 30_000);
    return null;
  }
  const opened = Date.now();
  await act(async () => root.render(<><Clock name="fresh" from={opened - 2_000} /><Clock name="replayed" from={opened - 240_000} /></>));
  await waitFor(() => shown.replayed! >= opened, "the replayed page's clock");
  assert.equal(shown.fresh, opened - 2_000);
});
