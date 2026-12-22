import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { useDevHolding } = await import("./wallet-holders.ts");

const source = { launchId: "launch", expected: null, supply: "1000", decimals: 0, dev: { address: "dev", symbol: "AUG" } };

function DevRow({ readAt, isError }: Readonly<{ readAt: number; isError: boolean }>) {
  const page = { holders: [{ address: "dev", balance: 25n, shareBps: 250n }], nextCursor: null, as_of: { checkpoint: 1, timestamp_ms: readAt } };
  const snapshot = { isError, data: { pages: [page] } } as unknown as Parameters<typeof useDevHolding>[3];
  return <output>{useDevHolding(source, "coin", true, snapshot)?.balance.toString() ?? "none"}</output>;
}

// This fails if one failed read of the holder list takes the dev's row away (the list under it jumps up),
// or if the row outlives the app's limit for a figure.
test("the dev's balance stays through a failed read until it is too old to show", async () => {
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (readAt: number, isError: boolean) => act(async () => root.render(
    <QueryProvider client={client}><DevRow readAt={readAt} isError={isError} /></QueryProvider>,
  ));
  try {
    const now = Date.now();
    await show(now, false);
    assert.equal(container.textContent, "25");
    await show(now, true);
    assert.equal(container.textContent, "25");
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
  const late = createRoot(container);
  await act(async () => late.render(<QueryProvider client={client}><DevRow readAt={Date.now() - 121_000} isError /></QueryProvider>));
  assert.equal(container.textContent, "none");
  await act(async () => late.unmount());
});
