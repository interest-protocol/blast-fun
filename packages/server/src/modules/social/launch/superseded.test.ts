import assert from "node:assert/strict";
import test from "node:test";

import { SUPERSEDED_BACKOFF, supersededBackoffMs } from "./store.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

test("an open superseded digest is read every minute for an hour, every ten for a day, every six hours for a month, then never", () => {
  assert.deepEqual(SUPERSEDED_BACKOFF, [[HOUR, MINUTE], [DAY, 10 * MINUTE], [30 * DAY, 6 * HOUR]]);
  assert.equal(supersededBackoffMs(0), MINUTE);
  assert.equal(supersededBackoffMs(HOUR - 1), MINUTE);
  assert.equal(supersededBackoffMs(HOUR), 10 * MINUTE);
  assert.equal(supersededBackoffMs(DAY - 1), 10 * MINUTE);
  assert.equal(supersededBackoffMs(DAY), 6 * HOUR);
  assert.equal(supersededBackoffMs(30 * DAY - 1), 6 * HOUR);
  assert.equal(supersededBackoffMs(30 * DAY), null);
});
