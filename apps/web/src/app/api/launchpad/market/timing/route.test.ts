import assert from "node:assert/strict";
import test from "node:test";

import { POST } from "./route";

function send(report: unknown, area = "EU", country = "PT") {
  return POST(new Request("http://localhost/api/launchpad/market/timing", {
    body: JSON.stringify(report),
    method: "POST",
    headers: { "x-vercel-ip-continent": area, "x-vercel-ip-country": country },
  }));
}

test("timing emits page abandonment and preserves the existing live timing wire format", async (t) => {
  const log = t.mock.method(console, "info", (...messages: string[]) => { assert.equal(messages.length, 1); });
  const incomplete = { page: "coin", ready_ms: null, worst_age_ms: 600, interaction_ms: null };
  assert.equal((await send({ ...incomplete, url: "/coin/private" })).status, 400);
  assert.equal((await send({ ...incomplete, worst_age_ms: -1 })).status, 400);
  assert.equal((await send(incomplete)).status, 204);
  assert.equal((await send({ transport: "socket", offset_rtt_ms: 10, hops: { chain: { n: 2, p50: 200, p95: 250 } } })).status, 204);
  const fields = log.mock.calls.map(({ arguments: [message] }) => JSON.parse(message));
  assert.equal(fields.length, 2);
  assert.equal(fields[0].metric, "page.timing");
  assert.equal(fields[0].left_before_ready, true);
  assert.equal(fields[0].worst_age_ms, 600);
  assert.equal(fields[0].continent, "EU");
  assert.equal(fields[0].region, "europe");
  assert.equal(fields[0].interaction_ms, undefined);
  assert.equal(fields[1].metric, "live.timing");
  assert.equal(fields[1].chain_p95, 250);
});

test("routes Asia and the US into bounded cohorts and discards raw country codes", async (t) => {
  const log = t.mock.method(console, "info", (...messages: string[]) => { assert.equal(messages.length, 1); });
  const report = { page: "home", ready_ms: 120, worst_age_ms: null, interaction_ms: null };
  for (const [area, country, expected] of [
    ["AS", "JP", "asia"],
    ["NA", "US", "us"],
    ["AS", "SG", "asia"],
    ["NA", "CA", "other"],
    ["", "", "other"],
  ] as const) {
    assert.equal((await send(report, area, country)).status, 204);
    const { arguments: [message] } = log.mock.calls.at(-1)!;
    const fields = JSON.parse(message);
    assert.equal(fields.region, expected);
    assert.equal(fields.country, undefined);
  }
});
