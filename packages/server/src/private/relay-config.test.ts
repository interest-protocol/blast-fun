import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { appHomeReadPaths } from "@blast/core/modules/social/contracts/app-home.ts";
import { verifyPrivateEnvelope } from "@blast/core/modules/backend-api/private-gateway.ts";
import { privateBackendRelay } from "./relay.ts";
import { parseRelayConfig } from "./relay-config.ts";

type Environment = Readonly<Record<string, string | undefined>>;

const SECRET = "g".repeat(32);
const production: Environment = {
  NODE_ENV: "production",
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_TARGET_ENV: "production",
  VERCEL_GIT_COMMIT_REF: "main",
  BLAST_BACKEND_API_ORIGIN: "https://api.blast.test/",
  BLAST_BACKEND_GATEWAY_SECRET: SECRET,
  BLAST_REDIS_NAMESPACE: "mainnet:deploy_1-a",
  NEXT_PUBLIC_SITE_URL: "https://www.blast.test/",
};
const preview: Environment = {
  NODE_ENV: "production",
  VERCEL: "1",
  VERCEL_ENV: "preview",
  VERCEL_TARGET_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "feature-x",
};

// This fails if the parsed namespace or site origin stops matching the bytes the
// backend compares: the namespace is the production golden vector in
// packages/core/src/lib/config/deployment-identity.test.ts.
test("production parses to the namespace and site origin the backend signs against", () => {
  const config = parseRelayConfig(production);

  assert.deepEqual(config, {
    apiOrigin: "https://api.blast.test",
    gatewaySecret: SECRET,
    hints: null,
    quotaNamespace: "b6bde0c65d448fa89f77f3eb6e1b43f7d3d8866f72bde7dd4d18d0b5c0d190b8",
    siteOrigin: "https://www.blast.test",
    ingress: { vercel: true, localRun: false },
  });
});

// This fails if production boots without one of its four relay values, or if
// the refusal carries anything but the variable's name.
test("production refuses each missing relay value by name", () => {
  const missing: ReadonlyArray<readonly [string, string]> = [
    ["BLAST_BACKEND_API_ORIGIN", "BLAST_BACKEND_API_ORIGIN is required."],
    ["BLAST_BACKEND_GATEWAY_SECRET", "BLAST_BACKEND_GATEWAY_SECRET must be set."],
    ["BLAST_REDIS_NAMESPACE", "BLAST_REDIS_NAMESPACE must identify the network, deployment and environment."],
    ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_SITE_URL must be set."],
  ];
  for (const [name, message] of missing) {
    assert.throws(() => parseRelayConfig({ ...production, [name]: undefined }), { message }, name);
  }
});

// This fails if a preview without relay values stops parsing (the relays then
// answer 503) or stops signing the production site origin as its own.
test("outside production every relay value is optional", () => {
  assert.deepEqual(parseRelayConfig(preview), {
    apiOrigin: null,
    gatewaySecret: null,
    hints: null,
    quotaNamespace: null,
    siteOrigin: "https://www.blast.fun",
    ingress: { vercel: true, localRun: false },
  });
});

test("Dev routes only the published Launches board to its reader and signs its single fallback", async () => {
  const dev = {
    ...preview,
    BLAST_BACKEND_API_ORIGIN: "https://api.blast.test",
    BLAST_BACKEND_GATEWAY_SECRET: SECRET,
    BLAST_REDIS_NAMESPACE: "mainnet:deploy_1-a",
    BLAST_DEV_HOME_API_ORIGIN: "https://dev-api.blast.test",
    BLAST_DEV_HOME_API_GATEWAY_SECRET: "d".repeat(32),
    BLAST_DEV_HOME_API_QUOTA_NAMESPACE: "1".repeat(64),
    NEXT_PUBLIC_SITE_URL: "https://dev.blast.fun",
    VERCEL_TARGET_ENV: "dev",
    VERCEL_GIT_COMMIT_REF: "dev",
  };
  assert.equal(parseRelayConfig({ ...dev, VERCEL_TARGET_ENV: "preview" }).devHomeBoard, undefined);
  assert.equal(parseRelayConfig({ ...dev, VERCEL_ENV: "production" }).devHomeBoard, undefined);
  assert.equal(parseRelayConfig({ ...dev, BLAST_DEV_HOME_API_QUOTA_NAMESPACE: undefined }).devHomeBoard, undefined);

  const answer = {
    window: "24h",
    clock_ms: 100,
    as_of: { checkpoint: 1, timestamp_ms: 90, lag_ms: 10 },
    columns: { new: [], graduating: [], graduated: [] },
  };
  const calls: string[] = [];
  let publishedStatus = 200;
  let unfinishedBody = false;
  let delayed: "headers" | "body" | null = null;
  let bodyText = JSON.stringify(answer);
  const createRelay = (environment: Environment) => {
    const config = parseRelayConfig(environment);
    return privateBackendRelay(config, {
      clientAddress: () => "192.0.2.1",
      fetch: async (target, init) => {
        const url = new URL(String(target));
        calls.push(url.href);
        const headers = new Headers(init?.headers);
        if (url.origin === dev.BLAST_DEV_HOME_API_ORIGIN) {
          assert.ok(verifyPrivateEnvelope(new Request(target, init), dev.BLAST_DEV_HOME_API_GATEWAY_SECRET, {
            namespace: dev.BLAST_DEV_HOME_API_QUOTA_NAMESPACE,
            siteOrigin: dev.NEXT_PUBLIC_SITE_URL,
          }));
          assert.equal(headers.has("cookie"), false);
          assert.equal(headers.has("authorization"), false);
          assert.equal(headers.has("x-csrf-token"), false);
          assert.equal(headers.has("x-blast-api-key"), false);
          const signal = init?.signal ?? undefined;
          if (delayed === "headers") await delay(725, undefined, { signal });
          if (unfinishedBody) {
            const stream = new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(new TextEncoder().encode("{")) });
            return new Response(stream, { status: publishedStatus, headers: { "X-Blast-Home-Source": "publisher" } });
          }
          const body = delayed === "body" ? new ReadableStream<Uint8Array>({
            async pull(controller) {
              await delay(725);
              if (signal?.aborted) return;
              controller.enqueue(new TextEncoder().encode(bodyText));
              controller.close();
            },
          }) : bodyText;
          return new Response(body, { status: publishedStatus, headers: { "X-Blast-Home-Source": "publisher" } });
        }
        assert.ok(config.quotaNamespace);
        assert.ok(verifyPrivateEnvelope(new Request(target, init), SECRET, {
          namespace: config.quotaNamespace,
          siteOrigin: dev.NEXT_PUBLIC_SITE_URL,
        }));
        assert.equal(headers.get("cookie"), "fixture=1");
        return new Response(null, { status: 201 });
      },
    });
  };
  const relay = createRelay(dev);
  const { preferred, legacy } = appHomeReadPaths("24h");
  const sharedPreferred = dev.BLAST_BACKEND_API_ORIGIN + preferred;
  const sharedFallback = dev.BLAST_BACKEND_API_ORIGIN + legacy;
  const publisherPreferred = dev.BLAST_DEV_HOME_API_ORIGIN + preferred;
  const request = (path: string) => new Request(dev.NEXT_PUBLIC_SITE_URL + path, {
    headers: { cookie: "fixture=1", authorization: "Bearer fixture", "x-csrf-token": "fixture", "x-blast-api-key": "fixture" },
  });

  const firstPaint = await relay(request(preferred), "ssr-read");
  assert.equal(firstPaint.status, 200);
  assert.deepEqual(await firstPaint.json(), answer);
  assert.deepEqual(calls.splice(0), [publisherPreferred]);
  assert.equal((await relay(request(preferred))).status, 201);
  assert.equal((await relay(request(preferred + "&new_min_holders=1"), "ssr-read")).status, 201);
  assert.equal((await relay(request(preferred + "&window=24h"), "ssr-read")).status, 201);
  assert.deepEqual(calls.splice(0), [sharedPreferred, sharedPreferred + "&new_min_holders=1", sharedPreferred + "&window=24h"]);

  publishedStatus = 429;
  assert.equal((await relay(request(preferred), "ssr-read")).status, 429);
  assert.deepEqual(calls.splice(0), [publisherPreferred]);

  const metrics: string[] = [];
  const info = console.info;
  const metricsMode = process.env.MISSION_CONTROL_METRICS;
  unfinishedBody = true;
  try {
    delete process.env.MISSION_CONTROL_METRICS;
    console.info = (line: string) => { metrics.push(line); };
    const limited = await relay(request(preferred), "ssr-read");
    assert.equal(limited.status, 429);
    assert.equal(await limited.text(), "");
  } finally {
    console.info = info;
    if (metricsMode !== undefined) process.env.MISSION_CONTROL_METRICS = metricsMode;
  }
  assert.deepEqual(calls.splice(0), [publisherPreferred]);
  assert.ok(metrics.some((line) => {
    const event = JSON.parse(line);
    return event.metric === "social.home.publisher_read" && event.outcome === "timeout" && event.status === 429;
  }));
  unfinishedBody = false;

  publishedStatus = 502;
  assert.equal((await relay(request(preferred), "ssr-read")).status, 201);
  assert.deepEqual(calls.splice(0), [publisherPreferred, sharedFallback]);

  const alternate = createRelay({ ...dev, VERCEL_GIT_COMMIT_REF: "feature-x" });
  assert.equal((await alternate(request(preferred), "ssr-read")).status, 201);
  assert.deepEqual(calls.splice(0), [publisherPreferred, sharedPreferred]);

  publishedStatus = 200;
  bodyText = JSON.stringify({ ...answer, window: "1h" });
  assert.equal((await relay(request(preferred), "ssr-read")).status, 201);
  assert.deepEqual(calls.splice(0), [publisherPreferred, sharedFallback]);

  bodyText = "{";
  assert.equal((await relay(request(preferred), "ssr-read")).status, 201);
  assert.deepEqual(calls.splice(0), [publisherPreferred, sharedFallback]);

  unfinishedBody = true;
  assert.equal((await relay(request(preferred), "ssr-read")).status, 201);
  assert.deepEqual(calls.splice(0), [publisherPreferred, sharedFallback]);
  unfinishedBody = false;
  bodyText = JSON.stringify(answer);

  delayed = "headers";
  assert.equal((await relay(request(preferred), "ssr-read")).status, 201);
  assert.deepEqual(calls.splice(0), [publisherPreferred, sharedFallback]);

  delayed = "body";
  const slowBoard = await relay(request(preferred), "ssr-read");
  assert.equal(slowBoard.status, 200);
  assert.deepEqual(await slowBoard.json(), answer);
  assert.deepEqual(calls, [publisherPreferred]);
});

// This fails if a set value that does not parse is ignored in a preview, or if
// its refusal echoes the value.
test("a set but invalid value fails outside production too, naming only the variable", () => {
  const invalid: ReadonlyArray<readonly [Environment, string]> = [
    [{ BLAST_BACKEND_API_ORIGIN: "http://api.private.test" }, "BLAST_BACKEND_API_ORIGIN must be a bare HTTPS origin (HTTP only on loopback)."],
    [{ BLAST_BACKEND_GATEWAY_SECRET: "private-short" }, "BLAST_BACKEND_GATEWAY_SECRET must be at least 32 characters."],
    [{ BLAST_REDIS_NAMESPACE: "private namespace" }, "BLAST_REDIS_NAMESPACE must identify the network, deployment and environment."],
    [{ NEXT_PUBLIC_SITE_URL: "http://private.test" }, "NEXT_PUBLIC_SITE_URL must be a bare HTTPS origin (HTTP only on loopback)."],
  ];
  for (const [override, message] of invalid) {
    assert.throws(() => parseRelayConfig({ ...preview, ...override }), { message }, JSON.stringify(override));
  }
});
