import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { FAIL_HOLD_CAP_MS, FAIL_HOLD_MS, LOOKUP_GAP_MS, nameReadWait } = await import("./tape-name-pacing.ts");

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

test("a 429 is the server being busy, not a wrong ask: it holds off instead of settling the wallet", async () => {
  const { loadTraderName, TraderNameRefused } = await import("./trader-name-read.ts");
  const answer = (status: number) => async () => new Response(status === 200 ? "null" : "", { status });
  assert.equal(await loadTraderName({ address: `0x${"a".repeat(64)}`, timestampMs: 1 }, AbortSignal.timeout(1_000), answer(200)), null);
  for (const status of [400, 404]) {
    await assert.rejects(() => loadTraderName({ address: `0x${"a".repeat(64)}`, timestampMs: 1 }, AbortSignal.timeout(1_000), answer(status)),
      TraderNameRefused, `${status} is this ask being wrong`);
  }
  for (const status of [401, 408, 429, 500, 503]) {
    await assert.rejects(() => loadTraderName({ address: `0x${"a".repeat(64)}`, timestampMs: 1 }, AbortSignal.timeout(1_000), answer(status)),
      (error: Error) => !(error instanceof TraderNameRefused), `${status} is worth trying again later`);
  }
});

test("a failing endpoint is asked less and less, and nothing can start a second chain of reads", async () => {
  const { forgetTapeNames, setTapeNamesEnabled, wantTapeName } = await import("./tape-names.ts");
  const { FAIL_HOLD_MS } = await import("./tape-name-pacing.ts");
  forgetTapeNames();
  setTapeNamesEnabled(true);
  const at: number[] = [];
  const host = await mount(async () => {
    at.push(Date.now());
    throw new Error("Trader name unavailable: 503");
  });
  try {
    // Four reads of a dead endpoint. `schedule` is the only thing that arms one and it leaves a turn
    // already waiting alone, so the holds can only grow — and a second wallet wanted in the middle of
    // a hold, which is what the sweep does on its own turn, cannot buy itself a read of its own.
    await act(async () => {
      wantTapeName(`0x${"f".repeat(64)}`, Date.now());
      await waitFor(() => at.length >= 1, "the first read goes out");
      wantTapeName(`0x${"e".repeat(64)}`, Date.now());
      await waitFor(() => at.length >= 3, "it keeps trying, a read at a time");
    });
    // Three reads, not more: two holds of 2 s and 4 s plus their spread is a few seconds, where a
    // fourth would need ~20 s of real waiting and go flaky on a loaded machine.
    const gaps = at.slice(1, 3).map((time, index) => time - at[index]!);
    assert.equal(gaps.length, 2);
    for (const [index, gap] of gaps.entries()) {
      assert.ok(gap >= FAIL_HOLD_MS * 0.9, `gap ${index} waits out the hold rather than coming straight back (${gaps.join(", ")})`);
      if (index > 0) assert.ok(gap >= gaps[index - 1]! * 0.9, `gap ${index} does not shrink (${gaps.join(", ")})`);
    }
    assert.ok(gaps[1]! > gaps[0]!, `the hold doubles as the failures add up (${gaps.join(", ")})`);
  } finally {
    await host.close();
    forgetTapeNames();
  }
});

test("a read that never settles does not take the one read slot with it", async () => {
  const { forgetTapeNames, setTapeNamesEnabled, tapeNamesNow, wantTapeName } = await import("./tape-names.ts");
  const { LOOKUP_TIMEOUT_MS } = await import("./tape-name-pacing.ts");
  // `gatedFetch` refreshes the gate without a signal, so a stalled refresh never rejects. The read
  // must still settle, or this tab would never name anybody again.
  assert.ok(LOOKUP_TIMEOUT_MS >= 1_000, "the deadline is the only thing that ends such a read");
  forgetTapeNames();
  setTapeNamesEnabled(true);
  let reads = 0;
  const host = await mount(() => {
    reads += 1;
    return new Promise(() => {});
  });
  try {
    await act(async () => {
      wantTapeName(`0x${"b".repeat(64)}`, Date.now());
      await waitFor(() => reads >= 1, "the read goes out and hangs");
      // The second read is the point: it can only happen if the deadline settled the first. Unmounting
      // after one would pass just as well with a host stuck on `asking` for the life of the tab, which
      // is the failure this guards. 15 s deadline, then the 2 s hold and its spread.
      await waitFor(() => reads >= 2, "the deadline settles the hung read and the loop carries on", 28_000);
    });
    assert.equal(tapeNamesNow().size, 0, "and nothing is named by a read that never answered");
  } finally {
    await host.close();
    forgetTapeNames();
  }
});
