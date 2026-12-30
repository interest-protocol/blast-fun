import assert from "node:assert/strict";
import test from "node:test";
import { burstInterval, overviewInterval } from "./chart-overview.ts";

const hour = 3_600_000;
const hours = (count: number) => Array.from({ length: count }, (_, i) => i * hour);

test("a long history opens on its last week of trading, not squeezed in whole, without counting inactive hours or duplicate pools", () => {
  const times = hours(22 * 24).filter((_, i) => i % 3 !== 2);
  assert.equal(overviewInterval(times, "1h", 1100), "1h");
  for (const width of [390, 320]) assert.equal(overviewInterval(times, "1h", width), "4h", String(width));
  assert.equal(overviewInterval(hours(40 * 24), "4h", 390), "4h");
  assert.equal(overviewInterval([...times, 90 * 24 * hour], "1h", 390), "1d", "one trade in the last week shows no move: all of it does");
  const quiet = times.filter((_, i) => i % 10 === 0);
  assert.equal(overviewInterval([...quiet, ...quiet], "1h", 390), "1h");
});

test("a busy week uses four-hour swings at every width", () => {
  const times = hours(24 * 24);
  for (const width of [374, 500, 501, 549, 628, 746, 914]) {
    assert.equal(overviewInterval(times, "1h", width), "4h", String(width));
  }
  assert.equal(overviewInterval(hours(60 * 24), "1h", 746), "4h");
});

test("do not flatten short bursts or alter explicit live mode", () => {
  assert.equal(overviewInterval(hours(48), "1h", 320), "1h");
  assert.equal(overviewInterval(hours(60), "1s", 320), "1s");
  assert.equal(overviewInterval([], "5m", 390), "5m");
});

test("two bursts months apart can recover their original move without fetching every inactive minute", () => {
  assert.equal(burstInterval([0, 90 * 24 * hour], "4h"), "1m");
  assert.equal(burstInterval([0, 0], "1d"), "1m");
  assert.equal(burstInterval([0, 90 * 24 * hour], "1d"), "5m");
  assert.equal(burstInterval(hours(22), "1h"), undefined);
  assert.equal(burstInterval([], "1h"), undefined);
});

test("a phone keeps the five-minute swings of a six-hour session when they fit", () => {
  const session = Array.from({ length: 72 }, (_, index) => index * 300_000);
  assert.equal(overviewInterval(session, "5m", 460), "5m");
  assert.equal(overviewInterval(session, "5m", 374), "15m", "narrower candles than 5 px would be needed");
});

test("a week chosen for its size is all in view, as no size opens on more than 130 candles", () => {
  assert.equal(overviewInterval(hours(8 * 24), "15m", 1100), "4h", "168 hours do not fit");
  assert.equal(overviewInterval(hours(125), "15m", 1100), "15m");
});

test("on a phone a week in two bursts is all in view", () => {
  const bursts = [...hours(28), ...hours(28).map((time) => time + 140 * hour)];
  assert.equal(overviewInterval(bursts, "15m", 320), "4h");
  assert.equal(overviewInterval([...bursts.slice(28), ...bursts.slice(0, 28)], "15m", 320), "4h", "also when the later pool answered first");
});

test("a dense opening burst cannot fall off the plot when the next interval has few bars", () => {
  const minutes = Array.from({ length: 92 }, (_, index) => index * 60_000);
  assert.equal(overviewInterval(minutes, "1m", 542), "5m");
  assert.equal(overviewInterval(minutes, "1m", 450), "1m");
});
