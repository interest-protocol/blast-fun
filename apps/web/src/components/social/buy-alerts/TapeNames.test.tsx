import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { FAIL_HOLD_CAP_MS, FAIL_HOLD_MS, LOOKUP_GAP_MS, nameReadWait } = await import("./TapeNames.tsx");

test("a good read waits only the gap; each failure in a row waits longer, spread, up to the cap", () => {
  assert.equal(nameReadWait(0, 0.5), LOOKUP_GAP_MS, "the gap carries no spread: one tab asking twice is not a herd");

  assert.equal(nameReadWait(1, 0), FAIL_HOLD_MS);
  assert.equal(nameReadWait(2, 0), FAIL_HOLD_MS * 2);
  assert.equal(nameReadWait(3, 0), FAIL_HOLD_MS * 4);
  assert.equal(nameReadWait(30, 0), FAIL_HOLD_CAP_MS, "a sick endpoint is asked once a minute, not every turn");

  assert.ok(nameReadWait(1, 0.99) > nameReadWait(1, 0), "and every hold is spread, so tabs do not come back in step");
  assert.ok(nameReadWait(1, 1) < FAIL_HOLD_MS * 2, "by less than the next hold");
});

/**
 * The host with no account and the switch on: the followed read never runs, and the name read is the
 * only thing it does. `read` is the seam; everything else is the real module store.
 */
async function mount(read: (trader: Readonly<{ address: string; timestampMs: number }>) => Promise<{ callsign: string; avatarUrl: string | null } | null>) {
  const { TapeNames } = await import("./TapeNames.tsx");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <TapeNames account={null} read={read} />
    </QueryClientProvider>,
  ));
  return { close: async () => { await act(async () => root.unmount()); container.remove(); client.clear(); } };
}

test("the host reads a wanted wallet and keeps what it learns", async () => {
  const { forgetTapeNames, setTapeNamesEnabled, tapeNamesNow, wantTapeName } = await import("./tape-names.ts");
  forgetTapeNames();
  setTapeNamesEnabled(true);
  const asked: string[] = [];
  const host = await mount(async ({ address }) => {
    asked.push(address);
    return { callsign: "whale", avatarUrl: null };
  });
  const stranger = `0x${"c".repeat(64)}`;
  try {
    // The read goes out after the wait and its spread, so wait for the name rather than for a clock.
    await act(async () => {
      wantTapeName(stranger, Date.now());
      await waitFor(() => tapeNamesNow().get(stranger)?.callsign === "whale", "the wallet is named");
    });
    assert.deepEqual(asked, [stranger], "one read, for the wallet on screen");
  } finally {
    await host.close();
    forgetTapeNames();
  }
});

test("a refused read is not asked again, and the tape keeps the short address", async () => {
  const { forgetTapeNames, setTapeNamesEnabled, tapeNamesNow, tapeNamesWanted, wantTapeName } = await import("./tape-names.ts");
  const { TraderNameRefused } = await import("./trader-name-read.ts");
  forgetTapeNames();
  setTapeNamesEnabled(true);
  let asked = 0;
  const host = await mount(async () => {
    asked += 1;
    throw new TraderNameRefused("Trader name refused: 400");
  });
  const stranger = `0x${"d".repeat(64)}`;
  try {
    await act(async () => {
      wantTapeName(stranger, Date.now());
      await waitFor(() => tapeNamesWanted().length === 0, "the wallet stops being asked about");
    });
    assert.equal(asked, 1, "a 4xx is this ask being wrong, so repeating it would only repeat the answer");
    assert.equal(tapeNamesNow().get(stranger), undefined, "and the tape keeps the short address");
  } finally {
    await host.close();
    forgetTapeNames();
  }
});

test("unmounting mid-read keeps nothing, so a stale answer cannot name a later tab's wallet", async () => {
  const { forgetTapeNames, setTapeNamesEnabled, tapeNamesNow, wantTapeName } = await import("./tape-names.ts");
  forgetTapeNames();
  setTapeNamesEnabled(true);
  let settle: ((profile: { callsign: string; avatarUrl: string | null } | null) => void) | undefined;
  const host = await mount(() => new Promise((resolve) => { settle = resolve; }));
  const stranger = `0x${"e".repeat(64)}`;
  try {
    await act(async () => {
      wantTapeName(stranger, Date.now());
      await waitFor(() => settle !== undefined, "the read is in flight");
    });
    await host.close();
    await act(async () => void settle!({ callsign: "whale", avatarUrl: null }));
    assert.equal(tapeNamesNow().get(stranger), undefined, "the answer of a host that is gone names nobody");
  } finally {
    forgetTapeNames();
  }
});
