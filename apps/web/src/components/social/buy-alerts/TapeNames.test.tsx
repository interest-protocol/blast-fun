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
async function mount(read: (tradeId: string) => Promise<{ callsign: string; avatarUrl: string | null } | null>) {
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

test("the host reads a wanted fill and keeps what it learns", async () => {
  const { forgetTapeNames, setTapeNamesEnabled, tapeNamesNow, wantTapeName } = await import("./tape-names.ts");
  forgetTapeNames();
  setTapeNamesEnabled(true);
  const asked: string[] = [];
  const host = await mount(async (tradeId) => {
    asked.push(tradeId);
    return { callsign: "whale", avatarUrl: null };
  });
  const fill = "150:2:3:1";
  try {
    // The read goes out after the wait and its spread, so wait for the name rather than for a clock.
    await act(async () => {
      wantTapeName(fill, `0x${"c".repeat(64)}`);
      await waitFor(() => tapeNamesNow().trades.get(fill)?.callsign === "whale", "the fill is named");
    });
    assert.deepEqual(asked, [fill], "one read, for the fill on screen");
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
  const fill = "150:4:0:0";
  try {
    await act(async () => {
      wantTapeName(fill, `0x${"d".repeat(64)}`);
      await waitFor(() => tapeNamesWanted().length === 0, "the fill stops being asked about");
    });
    assert.equal(asked, 1, "a 4xx is this ask being wrong, so repeating it would only repeat the answer");
    assert.equal(tapeNamesNow().trades.get(fill), undefined, "and the tape keeps the short address");
  } finally {
    await host.close();
    forgetTapeNames();
  }
});

test("unmounting mid-read keeps nothing, so a stale answer cannot name a later tab's fill", async () => {
  const { forgetTapeNames, setTapeNamesEnabled, tapeNamesNow, wantTapeName } = await import("./tape-names.ts");
  forgetTapeNames();
  setTapeNamesEnabled(true);
  let settle: ((profile: { callsign: string; avatarUrl: string | null } | null) => void) | undefined;
  const host = await mount(() => new Promise((resolve) => { settle = resolve; }));
  const fill = "150:5:0:0";
  try {
    await act(async () => {
      wantTapeName(fill, `0x${"e".repeat(64)}`);
      await waitFor(() => settle !== undefined, "the read is in flight");
    });
    await host.close();
    await act(async () => void settle!({ callsign: "whale", avatarUrl: null }));
    assert.equal(tapeNamesNow().trades.get(fill), undefined, "the answer of a host that is gone names nobody");
  } finally {
    forgetTapeNames();
  }
});

test("each refusal is read for what it is: a wrong ask, a fill not indexed yet, or a busy server", async () => {
  const { loadTraderName, TraderNameMissing, TraderNameRefused } = await import("./trader-name-read.ts");
  const answer = (status: number) => async () => new Response(status === 200 ? "null" : "", { status });
  const ask = (status: number) => loadTraderName("150:2:3:1", AbortSignal.timeout(1_000), answer(status));
  assert.equal(await ask(200), null, "a trade the reader has, naming nobody");

  await assert.rejects(() => ask(400), TraderNameRefused, "400 is this ask being wrong, and will be next time too");
  // 404 is the one the server draws a line under: the row is not there *yet*, and it was not cached,
  // so it is worth one more ask rather than settling the fill as unnamed.
  await assert.rejects(() => ask(404), TraderNameMissing, "404 is not indexed yet, which is not an answer");
  await assert.rejects(() => ask(404), (error: Error) => !(error instanceof TraderNameRefused), "so it is not a refusal");

  for (const status of [401, 408, 429, 500, 503]) {
    await assert.rejects(() => ask(status),
      (error: Error) => !(error instanceof TraderNameRefused) && !(error instanceof TraderNameMissing), `${status} is worth trying again later`);
  }
  // And a cursor no reader could hold never leaves the tab at all.
  await assert.rejects(() => loadTraderName("nope", AbortSignal.timeout(1_000), answer(200)), TraderNameRefused);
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
      wantTapeName("150:1:0:0", `0x${"f".repeat(64)}`);
      await waitFor(() => at.length >= 1, "the first read goes out");
      wantTapeName("150:1:0:1", `0x${"e".repeat(64)}`);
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
      wantTapeName("150:1:0:2", `0x${"b".repeat(64)}`);
      await waitFor(() => reads >= 1, "the read goes out and hangs");
      // The second read is the point: it can only happen if the deadline settled the first. Unmounting
      // after one would pass just as well with a host stuck on `asking` for the life of the tab, which
      // is the failure this guards. 15 s deadline, then the 2 s hold and its spread.
      await waitFor(() => reads >= 2, "the deadline settles the hung read and the loop carries on", 28_000);
    });
    assert.equal(tapeNamesNow().trades.size, 0, "and nothing is named by a read that never answered");
  } finally {
    await host.close();
    forgetTapeNames();
  }
});

test("a fill already waiting when the host mounts is read without waiting for the sweep", async () => {
  const { forgetTapeNames, setTapeNamesEnabled, wantTapeName } = await import("./tape-names.ts");
  forgetTapeNames();
  setTapeNamesEnabled(true);
  // Queued before the host exists: the switch coming on over a tape that is already going, or a
  // remount. Only a new want notifies the subscription, so this is the case the sweep used to cover.
  wantTapeName("150:7:0:0", `0x${"d".repeat(64)}`);
  const asked: string[] = [];
  const host = await mount(async (tradeId) => {
    asked.push(tradeId);
    return { callsign: "whale", avatarUrl: null };
  });
  try {
    await waitFor(() => asked.length > 0, "the fill queued before the mount is read anyway");
    assert.deepEqual(asked, ["150:7:0:0"], "and it is the one that was waiting");
  } finally {
    await host.close();
    setTapeNamesEnabled(false);
    forgetTapeNames();
  }
});

test("the return lookup asks once per sell, accepts an unnamed result and falls back on an older API", async () => {
  const { loadTraderName } = await import("./trader-name-read.ts");
  const calls: string[] = [];
  const cursor = "150:2:3:0";
  const enriched = { profile: null, sellReturn: { costAtoms: "100", proceedsAtoms: "300" } };
  const signal = AbortSignal.timeout(1000);
  assert.deepEqual(await loadTraderName(cursor, signal, async (url) => {
    calls.push(String(url));
    return Response.json(enriched);
  }, true), enriched);
  assert.deepEqual(calls, [`/api/social/home/trade/${cursor}/trader?return=1`]);
  const profile = { callsign: "maya", avatarUrl: null };
  calls.length = 0;
  assert.deepEqual(await loadTraderName(cursor, signal, async (url) => {
    calls.push(String(url));
    return calls.length === 1 ? new Response("", { status: 400 }) : Response.json(profile);
  }, true), profile);
  assert.deepEqual(calls, [`/api/social/home/trade/${cursor}/trader?return=1`, `/api/social/home/trade/${cursor}/trader`]);
  assert.deepEqual(await loadTraderName(cursor, signal, async () => Response.json({ profile, sellReturn: { costAtoms: "0" } }), true), profile);
});
