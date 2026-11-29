import assert from "node:assert/strict";
import test from "node:test";
import { STREAM_START_GRACE_MS, streamNotice, streamStart, type ChartNoticeStatus } from "./chart-stream-notice.ts";

test("a new stream's start shows nothing until it streams, then real statuses show", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: ChartNoticeStatus[] = [];
  const start = streamStart((status) => shown.push(status));
  start.status("connecting");
  start.status("recovering");
  assert.deepEqual(shown.map(streamNotice), [null, null], "connecting and first fences are the start");
  start.status("streaming");
  start.status("recovering");
  assert.deepEqual(shown.slice(2), ["streaming", "recovering"], "a fence after streaming is a recovery");
  t.mock.timers.tick(STREAM_START_GRACE_MS);
  assert.equal(shown.length, 4, "the grace never fires once streamed");
  start.stop();
});

test("a stream that never streams shows its latest status after the grace", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: ChartNoticeStatus[] = [];
  const start = streamStart((status) => shown.push(status));
  start.status("recovering");
  t.mock.timers.tick(STREAM_START_GRACE_MS - 1);
  assert.deepEqual(shown, ["starting"]);
  t.mock.timers.tick(1);
  assert.equal(streamNotice(shown.at(-1)!), "Updating price history…", "a stale relay still reads as behind");
  start.status("reconnecting");
  assert.equal(streamNotice(shown.at(-1)!), "Trade updates delayed.");
  start.stop();
});

test("a failed socket shows at once, and a stopped start never fires", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: ChartNoticeStatus[] = [];
  const start = streamStart((status) => shown.push(status));
  start.status("unavailable");
  assert.equal(streamNotice(shown[0]!), "Trade updates delayed.");
  start.stop();
  t.mock.timers.tick(STREAM_START_GRACE_MS);
  assert.equal(shown.length, 1);
});

test("a stream that resumes after a hidden tab starts again, silent through its grace", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: ChartNoticeStatus[] = [];
  const start = streamStart((status) => shown.push(status));
  start.status("streaming");
  start.status("paused");
  start.status("connecting");
  start.status("recovering");
  assert.deepEqual(shown.slice(2).map(streamNotice), [null, null], "the return to the tab is a start, not a delay");
  t.mock.timers.tick(STREAM_START_GRACE_MS);
  assert.equal(streamNotice(shown.at(-1)!), "Updating price history…", "a resume that never streams still says so");
  start.stop();
});
