import assert from "node:assert/strict";
import test from "node:test";

import { continent, POST } from "#web/app/api/launchpad/market/timing/route.ts";
import { ClockOffset, createLiveTiming, frameSegments, LIVE_TIMING_PATH, parseTimingReport, percentile, TIMING_REPORT_MS } from "./live-timing.ts";

// This fails if the reported p50/p95 are not nearest-rank over the minute's samples.
test("percentile is nearest rank", () => {
  const sorted = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(percentile(sorted, 0.5), 10);
  assert.equal(percentile(sorted, 0.95), 19);
  assert.equal(percentile([7], 0.95), 7);
});

// This fails if the offset comes from a slow round trip, which would hide a hop as big as rtt/2.
test("the clock keeps the smallest round trip", () => {
  const clock = new ClockOffset();
  assert.equal(clock.offset, null);
  clock.sample(1_000, 1_600, 1_400); // rtt 400: server is 400 ahead
  clock.sample(2_000, 2_510, 2_020); // rtt 20: server is 500 ahead
  clock.sample(3_000, 3_900, 3_300); // rtt 300: ignored
  assert.equal(clock.rtt, 20);
  assert.equal(clock.offset, 500);
});

// This fails if a hop is measured across two clocks without the offset, or a stale replay counts.
test("frame segments use engine stamps, the relay stamp and the browser offset", () => {
  const hops = { arrived_ms: 10_000, intake_committed_ms: 10_060, written_ms: 10_180, picked_ms: 10_340, relay_ms: 10_350 };
  // Browser clock is 500 behind the server: receipt 9_900 browser = 10_400 server.
  assert.deepEqual(frameSegments({ timestampMs: 9_700, hops }, 9_900, 9_916, 500), {
    intake: 60, market: 120, reader: 160, hints: 10, wire: 50, paint: 16, chain: 716,
  });
  assert.deepEqual(frameSegments({ timestampMs: 9_700, hops }, 9_900, 9_916, null), { intake: 60, market: 120, reader: 160, hints: 10, paint: 16 });
  assert.deepEqual(frameSegments({ timestampMs: 1, hops: null }, 500_000, 500_010, 0), { paint: 10 });
});

// This fails if a sampled tab never pings, reports with the wrong clock, or reports nothing.
test("a sampled tab pings its socket and sends one beacon a minute", () => {
  let now = 100_000;
  const timers: { run: () => void; at: number }[] = [];
  const sent: string[] = [];
  const beacons: [string, string][] = [];
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now,
    schedule: (run, ms) => { timers.push({ run, at: now + ms }); },
    afterPaint: (run) => { now += 16; run(); },
    visible: () => true,
    send: (path, body) => { beacons.push([path, body]); },
  });
  const advance = (ms: number) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + 1_000);
      for (const timer of timers.filter((t) => t.at <= now)) { timers.splice(timers.indexOf(timer), 1); timer.run(); }
    }
  };
  timing.socket({ send: (text) => { sent.push(text); return true; } });
  advance(1_000);
  assert.deepEqual(JSON.parse(sent[0]!), { op: "ping", t: 101_000 });
  now += 40;
  timing.pong(JSON.stringify({ t: 101_000, server_ms: 101_020 })); // offset 0, rtt 40
  // Inside the resume grace a frame is a replay, not a measurement.
  timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: { picked_ms: now - 30, relay_ms: now - 20 } } }));
  advance(4_000);
  timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: { picked_ms: now - 30, relay_ms: now - 20 } } }));
  advance(TIMING_REPORT_MS);
  assert.equal(sent.length, 3, "pings at 1, 6 and 11 s, then once a minute");
  assert.equal(beacons.length, 1);
  assert.equal(beacons[0]![0], LIVE_TIMING_PATH);
  const report = parseTimingReport(JSON.parse(beacons[0]![1]));
  assert.deepEqual(report, {
    transport: "socket",
    offset_rtt_ms: 40,
    hops: { hints: { n: 1, p50: 10, p95: 10 }, wire: { n: 1, p50: 20, p95: 20 }, paint: { n: 1, p50: 16, p95: 16 }, chain: { n: 1, p50: 716, p95: 716 } },
  });
  advance(TIMING_REPORT_MS);
  assert.equal(beacons.length, 1, "an empty minute sends nothing");
});

// This fails if a burst of `stats` frames is timed frame by frame: each timed
// frame costs a second JSON.parse and a requestAnimationFrame on the screen
// this measurement exists to speed up.
test("a burst of frames is timed four times a second, not frame by frame", () => {
  let now = 100_000;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  timing.socket({ send: () => true });
  now += 3_000; // past the resume grace
  // Fifty coins answering one checkpoint inside the same millisecond.
  for (let i = 0; i < 50; i += 1) frame();
  now += 250;
  frame();
  now += 249;
  frame(); // 499 ms after the first: one short of its own slot
  now += 1;
  frame();
  report();
  // `paint` is recorded for every timed frame, with or without a clock offset,
  // so its count is exactly how many frames were timed. The three kept frames
  // sit at 0, 250 and 500 ms, and the one at 499 ms is dropped, which pins the
  // window at 250 ms from both sides: a wider one would keep two of the four,
  // and treating 250 ms as too soon would keep two as well.
  assert.equal(parseTimingReport(JSON.parse(beacons[0]!))?.hops.paint?.n, 3, "one frame per 250 ms, not 53");
});

// This fails if a reconnect's resume replay is timed as live pipeline latency:
// those frames keep their original timestamps and would wreck the p95.
test("the resume replay after a connect is not timed", () => {
  let now = 500_000;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  frame();
  timing.socket({ send: () => true });
  now += 2_999;
  frame(); // still the replay window
  report();
  assert.equal(beacons.length, 0, "the replay produced no samples");
  now += 1;
  frame();
  report();
  assert.equal(parseTimingReport(JSON.parse(beacons[0]!))?.hops.paint?.n, 1);
});

// This fails if only a new socket skips the replay. The relay re-sends a
// pool's cached `stats` frame, with its original `timestamp_ms`, after every
// fence — including a pool added to a socket that has been open for minutes —
// so a tab opening a second coin would report that frame's age as latency.
test("a fence on a live socket skips the frames it replays", () => {
  let now = 500_000;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const live = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  const cached = () => timing.frame(JSON.stringify({ timestamp_ms: now - 45_000, provenance: { hops: {} } }));
  timing.socket({ send: () => true });
  timing.pong(JSON.stringify({ t: now, server_ms: now })); // offset 0, so `chain` is recorded
  now += 60_000; // the socket has been open for a minute: no new socket is coming
  live();
  timing.fence('{"state":"live","pool_key":"p"}'); // a pool added, so the relay replays
  cached();
  now += 2_999;
  cached(); // still inside the fence's grace
  report();
  const after = parseTimingReport(JSON.parse(beacons[0]!))?.hops.chain;
  assert.equal(after?.n, 1, "only the live frame was timed");
  assert.ok(after!.p95 < 2_000, `the 45 s cached frame did not reach the p95 (got ${after!.p95})`);
});

// This fails if the grace is armed only on the first socket: the test above it
// opens one socket, so a reconnect's own replay would go unguarded.
test("a reconnect's replay is skipped too", () => {
  let now = 500_000;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  timing.socket({ send: () => true });
  now += 4_000;
  frame(); // one live sample on the first socket
  timing.socket({ send: () => true }); // the socket dropped and came back
  now += 2_999;
  frame();
  report();
  assert.equal(parseTimingReport(JSON.parse(beacons[0]!))?.hops.paint?.n, 1, "the second socket's replay was not timed");
});

// This fails if a backward clock step strands the grace or the throttle in the
// future. `now` is the wall clock, so NTP or a resume can step it back with no
// reconnect and no fence to re-anchor either one, and the tab would then report
// nothing for the size of the step — an hour here — instead of a few seconds.
test("a backward clock step does not silence the tab", () => {
  let now = 500_000;
  let jump = 0;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now - jump,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  timing.socket({ send: () => true });
  now += 4_000;
  frame(); // one live sample before the step
  jump -= 3_600_000; // an hour back, mid-connection: no new socket, no fence
  now -= 3_600_000;
  frame();
  report();
  assert.equal(parseTimingReport(JSON.parse(beacons[0]!))?.hops.paint?.n, 1, "the step itself is not trusted");
  now += 3_001; // the step's own grace has passed
  frame();
  report();
  assert.equal(parseTimingReport(JSON.parse(beacons[1]!))?.hops.paint?.n, 1, "the tab is timing again, not silent for an hour");
});

// This fails if any `status` re-arms the grace. The relay broadcasts `stale`
// after 30 s without engine progress and `fresh` when it moves again — and it
// sends `fresh` before delivering the backlog recovery produced. Skipping that
// backlog would show a healthy p95 straight through the one incident the board
// exists to show. Only a real fence carries `live`.
test("the relay's stale and fresh notices do not hide a stall", () => {
  let now = 500_000;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const backlog = () => timing.frame(JSON.stringify({ timestamp_ms: now - 60_000, provenance: { hops: {} } }));
  timing.socket({ send: () => true });
  timing.pong(JSON.stringify({ t: now, server_ms: now })); // offset 0, so `chain` is recorded
  now += 30_000;
  timing.fence('{"state":"stale"}');
  timing.fence('{"state":"fresh"}'); // the engine caught up; the backlog follows
  backlog();
  report();
  const hops = parseTimingReport(JSON.parse(beacons[0]!))?.hops;
  assert.equal(hops?.chain?.n, 1, "the stall's backlog was timed, not skipped");
  assert.ok(hops!.chain!.p95 >= 59_000, `the stall shows in the p95 (got ${hops!.chain!.p95})`);
  // A real fence still re-arms: the same 60 s frame is skipped after one.
  now += 1_000;
  timing.fence('{"state":"live","pool_key":"p"}');
  backlog();
  report();
  assert.equal(beacons.length, 1, "a real fence still skips its replay, so there is nothing to send");
});

// This fails if a malformed or stateless status throws out of the listener, and
// it fails if one re-arms the grace: a status the recorder cannot read is not a
// fence, so nothing is about to be replayed and the next frames are live. Only
// `live` says a replay is coming.
test("a status the recorder cannot read is not a fence", () => {
  let now = 500_000;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  timing.socket({ send: () => true });
  now += 4_000;
  frame();
  for (const status of [undefined, "", "{ not json", "{}", '{"state":null}', '{"state":"stale"}']) {
    now += 250;
    timing.fence(status);
    frame();
  }
  report();
  assert.equal(parseTimingReport(JSON.parse(beacons[0]!))?.hops.paint?.n, 7, "none of them skipped the frame behind it");
});

// This fails if a step is measured against the last kept frame instead of the
// last look at the clock. A step inside the grace happens before any frame is
// kept, so the anchor is still negative infinity and the step goes unnoticed —
// leaving the grace deadline stranded for the size of the step, not 3 s.
test("a clock step inside the grace is noticed too", () => {
  let now = 500_000;
  let jump = 0;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now - jump,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  timing.socket({ send: () => true }); // grace runs to 503,000
  jump -= 100_000; // a step back before any frame was kept
  now -= 100_000;
  frame();
  now += 3_001; // the new grace has passed; the stranded one would not have
  frame();
  report();
  assert.equal(parseTimingReport(JSON.parse(beacons[0]!))?.hops.paint?.n, 1, "the tab recovered 3 s after the step, not 100 s");
});

// This fails if a backward step keeps the old clock offset. The offset holds
// whichever pong had the shortest round trip, so a stale one outlives many
// pongs, and `chain` would be wrong by the size of the step.
test("a backward clock step drops the stale offset", () => {
  let now = 500_000;
  let jump = 0;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now - jump,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  timing.socket({ send: () => true });
  timing.pong(JSON.stringify({ t: now, server_ms: now })); // a tight offset, hard to displace
  now += 4_000;
  frame();
  report();
  assert.ok(parseTimingReport(JSON.parse(beacons[0]!))?.hops.chain, "chain is recorded while the offset holds");
  jump -= 100_000;
  now -= 100_000;
  frame();
  now += 3_001;
  frame();
  report();
  const after = parseTimingReport(JSON.parse(beacons[1]!))?.hops;
  assert.ok(after?.paint, "the tab is still timing");
  assert.equal(after?.chain, undefined, "chain waits for a fresh offset rather than reporting the step");
});

// This fails if a forward clock step keeps the stale offset. No comparison of
// two wall-clock readings can see a forward step — it looks exactly like time
// passing — so it is the one a monotonic clock is needed for. The offset would
// then be wrong by the size of the step, in the direction that inflates
// `chain`, and the stickiest sample holds it: one such tab owns the board's
// p95 until its socket is replaced.
test("a forward clock step drops the stale offset", () => {
  let now = 500_000;
  let jump = 0;
  const beacons: string[] = [];
  let report = () => {};
  const timing = createLiveTiming({
    now: () => now,
    monotonic: () => now - jump,
    schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
    afterPaint: (run) => run(),
    visible: () => true,
    send: (_path, body) => { beacons.push(body); },
  });
  const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
  timing.socket({ send: () => true });
  timing.pong(JSON.stringify({ t: now, server_ms: now })); // rtt 0: the stickiest offset there is
  now += 4_000;
  frame();
  report();
  assert.deepEqual(parseTimingReport(JSON.parse(beacons[0]!))?.offset_rtt_ms, 0, "the offset held for these samples");
  jump += 100_000; // the clock jumped forward: a resume, or NTP correcting a slow clock
  now += 100_000;
  frame();
  now += 3_001; // past the grace the step took
  frame();
  // A pong lands after the samples were taken: the beacon must describe the
  // offset those samples used, which is none, not the one it has now.
  timing.pong(JSON.stringify({ t: now - 400, server_ms: now }));
  report();
  const after = parseTimingReport(JSON.parse(beacons[1]!));
  assert.ok(after?.hops.paint, "the tab is still timing");
  assert.equal(after?.hops.chain, undefined, "chain waits for a fresh offset rather than reporting the step");
  assert.equal(after?.offset_rtt_ms, null, "and the beacon says it had no offset for them");
});

// This fails if a connect or a fence between the clock step and the next frame
// hides the step. Each of them moves the wall-clock anchor forward, so the step
// goes unnoticed and the throttle stays stranded in the future — silent for the
// size of the step, not the 3 s of replay the grace is for.
for (const between of ["fence", "socket"] as const) {
  test(`a ${between} between a clock step and the next frame does not hide it`, () => {
    let now = 500_000;
    let jump = 0;
    const beacons: string[] = [];
    let report = () => {};
    const timing = createLiveTiming({
      now: () => now,
      monotonic: () => now - jump,
      schedule: (run, ms) => { if (ms === TIMING_REPORT_MS) report = run; },
      afterPaint: (run) => run(),
      visible: () => true,
      send: (_path, body) => { beacons.push(body); },
    });
    const frame = () => timing.frame(JSON.stringify({ timestamp_ms: now - 700, provenance: { hops: {} } }));
    timing.socket({ send: () => true });
    now += 4_000;
    frame(); // the throttle now points at 504_000
    jump -= 100_000;
    now -= 100_000;
    if (between === "fence") timing.fence('{"state":"live","pool_key":"p"}');
    else timing.socket({ send: () => true });
    now += 3_001; // past the grace this took, and far short of the stranded throttle
    frame();
    report();
    const paint = parseTimingReport(JSON.parse(beacons[0]!))?.hops.paint;
    assert.equal(paint?.n, 2, "both frames were timed, so the step did not strand the throttle");
  });
}

// This fails if the board's continent label is unbounded, which would multiply
// the metric's series and start billing on Grafana's 10,000-series free tier.
test("the continent label stays one of eight bounded values", () => {
  const asked = (headers: Record<string, string>) => continent(new Request("http://localhost/api/launchpad/market/timing", { method: "POST", headers }));
  assert.equal(asked({ "x-vercel-ip-continent": "EU" }), "EU");
  assert.equal(asked({ "x-vercel-ip-continent": "na" }), "NA", "Vercel does not promise the case");
  assert.equal(asked({}), "unknown", "local runs set no geolocation header");
  assert.equal(asked({ "x-vercel-ip-continent": "" }), "unknown");
  assert.equal(asked({ "x-vercel-ip-continent": "Europe" }), "unknown", "a surprise value is bucketed, not passed through");
});

// This fails if the beacon route logs arbitrary keys or accepts oversized bodies.
test("the timing route accepts only a known report", async () => {
  const post = (body: string) => POST(new Request("http://localhost/api/launchpad/market/timing", { method: "POST", body }));
  const good = { transport: "socket", offset_rtt_ms: 40, hops: { wire: { n: 3, p50: 20, p95: 31 } } };
  assert.equal((await post(JSON.stringify(good))).status, 204);
  assert.equal((await post(JSON.stringify({ ...good, hops: { secret: { n: 1, p50: 1, p95: 1 } } }))).status, 400);
  assert.equal((await post(JSON.stringify({ ...good, hops: { wire: { n: 1, p50: 1, p95: 1, x: "y" } } }))).status, 400);
  assert.equal((await post(JSON.stringify({ ...good, transport: "carrier-pigeon" }))).status, 400);
  assert.ok([400, 413].includes((await post("x".repeat(3_000))).status), "oversized");
  assert.equal((await post("{")).status, 400);
});
