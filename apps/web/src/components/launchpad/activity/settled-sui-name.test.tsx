import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { useSettledSuiName } = await import("./settled-sui-name.ts");

const WALLET = "0x" + "1".repeat(64);

test("a trade's wallet gets its .sui name once the trade is a minute old, and only when nobody else names it", async t => {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.suiName(WALLET), "luna.sui");
  function Name({ age, wanted }: Readonly<{ age: number; wanted: boolean }>) {
    return <output>{useSettledSuiName(WALLET, opened - age, wanted) ?? "none"}</output>;
  }
  const opened = Date.now(), container = dom.document.body.appendChild(dom.document.createElement("div")), root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => root.render(withQueryClient(client, <><Name age={90_000} wanted /><Name age={90_000} wanted={false} /><Name age={0} wanted /></>)));
  assert.deepEqual([...container.querySelectorAll("output")].map(node => node.textContent), ["luna.sui", "none", "none"]);
});
