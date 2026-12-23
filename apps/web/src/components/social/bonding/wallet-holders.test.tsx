import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { useWalletHolding } = await import("./wallet-holders.ts");

const DEV = `0x${"d".repeat(64)}`;
const READ_AT = Date.now();
const page = { holders: [{ address: DEV, balance: 25n, shareBps: 250n }], nextCursor: null, as_of: { checkpoint: 1, timestamp_ms: READ_AT } };
const source = {
  launchId: "launch", expected: null, supply: "1000", decimals: 0,
  dev: { address: DEV, symbol: "AUG", node: { network: "mainnet", baseUrl: "https://node.test" } as const },
};

function DevRow({ isError, pages = [page], visible = true }: Readonly<{ isError: boolean; pages?: (typeof page)[]; visible?: boolean }>) {
  const snapshot = { isError, data: { pages } } as unknown as Parameters<typeof useWalletHolding>[4];
  const dev = useWalletHolding(source, "dev", "0x2::sui::SUI", visible, snapshot, undefined, isError);
  if (dev?.balance === null) return <output>{"waiting" in dev && dev.waiting ? "waiting" : "none"}</output>;
  return <output>{dev?.balance.toString()}</output>;
}

// This fails if one failed read of the holder list turns the dev's known balance into a dash, if the
// node is not asked for the balance at once, if the node's answer leaves on its next failed read, or if the row
// outlives the app's limit for a figure.
test("the dev's balance stays through a failed read until it is too old to show", async (t) => {
  const node = t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (isError: boolean) => act(async () => root.render(<QueryProvider client={client}><DevRow isError={isError} /></QueryProvider>));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  await show(false);
  assert.equal(container.textContent, "25");
  assert.equal(node.mock.callCount(), 0);
  await show(true);
  assert.equal(container.textContent, "25");
  await waitFor(() => node.mock.callCount() > 0, "the direct balance read", 5_000);
  assert.equal(container.textContent, "25");
  const direct = [...queryKeys.public, "launcher-balance", "0x2::sui::SUI", DEV, "mainnet", "https://node.test"];
  await act(async () => { client.setQueryData(direct, { at: READ_AT + 1, balance: 30n }); });
  await act(async () => { await client.refetchQueries({ queryKey: direct }); });
  assert.equal(client.getQueryState(direct)?.status, "error");
  // The failed answer reaches React on a later timer than the refetch, so the row is read once the queries rest.
  await act(async () => settleQueries(client));
  assert.equal(container.textContent, "30");
  t.mock.method(Date, "now", () => READ_AT + 121_000);
  await show(true);
  assert.equal(container.textContent, "none");
});

test("a balance is waited for only until its first read answers", async (t) => {
  let fail!: (reason: Error) => void;
  t.mock.method(globalThis, "fetch", () => new Promise((_, reject) => { fail = reject; }));
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const show = (row: Parameters<typeof DevRow>[0]) => act(async () => root.render(<QueryProvider client={client}><DevRow {...row} /></QueryProvider>));
  await show({ isError: true, pages: [], visible: false });
  assert.equal(container.textContent, "none", "a list that failed before its rows were in view asks nobody");
  await show({ isError: false, pages: [] });
  assert.equal(container.textContent, "waiting");
  await act(async () => { fail(new TypeError("Failed to fetch")); await settleQueries(client); });
  assert.equal(container.textContent, "none");
});

test("a balance that grew too old is not a first wait", async (t) => {
  t.mock.method(globalThis, "fetch", () => new Promise(() => {}));
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const show = () => act(async () => root.render(<QueryProvider client={client}><DevRow isError={false} /></QueryProvider>));
  await show();
  assert.equal(container.textContent, "25");
  t.mock.method(Date, "now", () => READ_AT + 121_000);
  await show();
  assert.equal(container.textContent, "none");
});
