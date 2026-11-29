import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import { POST } from "./route";

const SECRET = "timing-drain-test-secret";
const URL = "https://logs-test.grafana.net/loki/api/v1/push";
const log = {
  id: "fixture-1",
  source: "lambda",
  projectId: "blast-project",
  path: "/api/launchpad/market/timing",
  environment: "preview",
  timestamp: 1_790_000_000_000,
  proxy: { clientIp: "127.0.0.5", path: "/coin/private" },
  message: JSON.stringify({ metric: "page.timing", page: "coin", continent: "EU", region: "europe", ready_ms: 505, interaction_ms: 32, cookie: "must not leave Vercel" }),
};

function request(body: string, signature = createHmac("sha1", SECRET).update(body).digest("hex")) {
  return new Request("http://localhost/api/launchpad/observability/timing-drain", {
    method: "POST",
    body,
    headers: { "x-vercel-signature": signature },
  });
}

test("only signed, allowlisted timing logs reach Loki, in one batch", async (t) => {
  const environment = {
    TIMING_DRAIN_SECRET: SECRET,
    TIMING_DRAIN_PROJECT_ID: "blast-project",
    TIMING_LOKI_URL: URL,
    TIMING_LOKI_USER: "7",
    TIMING_LOKI_TOKEN: "test-write-token",
  };
  for (const [key, value] of Object.entries(environment)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const push = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, URL);
    assert.equal(options.method, "POST");
    return new Response(null, { status: 204 });
  });
  const live = {
    ...log, id: "fixture-2",
    message: JSON.stringify({ metric: "live.timing", transport: "socket", continent: "NA", region: "raw-scope-not-allowed", chain_n: 4, chain_p50: 2414, chain_p95: 2765 }),
  };
  const body = JSON.stringify([log, live, { ...log, projectId: "someone-else" }, { ...log, path: "/coin/other" }, { ...log, message: "other application log" }]);
  assert.equal((await POST(request(body, "0".repeat(40)))).status, 403);
  assert.equal(push.mock.callCount(), 0);
  assert.equal((await POST(request(body))).status, 200);
  assert.equal(push.mock.callCount(), 1);
  const [, options] = push.mock.calls[0]!.arguments;
  assert.ok(options);
  const { streams } = JSON.parse(String(options.body));
  assert.deepEqual(streams[0].stream, { job: "blast-web-timing", environment: "preview" });
  const values = streams[0].values as [string, string][];
  assert.equal(values.length, 2);
  assert.notEqual(values[0]![0], values[1]![0]);
  const fields = Object.fromEntries(values.map(([, json]) => { const field = JSON.parse(json); return [field.metric, field]; }));
  assert.deepEqual(fields["page.timing"], {
    metric: "page.timing", continent: "EU", region: "europe", page: "coin", ready_ms: 505, worst_age_ms: null, interaction_ms: 32, left_before_ready: false,
  });
  assert.deepEqual(fields["live.timing"], {
    metric: "live.timing", transport: "socket", continent: "NA", offset_rtt_ms: null, chain_n: 4, chain_p50: 2414, chain_p95: 2765,
  });
  push.mock.mockImplementationOnce(async () => new Response(null, { status: 429 }));
  assert.equal((await POST(request(body))).status, 502);
});
