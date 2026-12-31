import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:net";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

import { startListener } from "./listener.ts";
import { mainnet } from "./source-codec.ts";
import type { MarketBatch } from "./source.ts";

const baseUrl = "https://node.invalid";
const credentials = {
  BLAST_TELEGRAM_MARKET_TOKEN: "local-fixture",
  BLAST_TELEGRAM_MARKET_SIGNING_KEY: "b".repeat(64),
};

function request() {
  const frame = JSON.stringify({
    version: 2,
    kind: "market",
    chain: mainnet.chainIdentifier,
    checkpoint: "45",
    timestampMs: Date.now(),
    complete: true,
    transactions: [],
  });
  const mac = createHmac("sha256", credentials.BLAST_TELEGRAM_MARKET_SIGNING_KEY)
    .update("launch-v1\n" + frame)
    .digest("base64");
  return {
    method: "POST",
    headers: { authorization: "Bearer " + credentials.BLAST_TELEGRAM_MARKET_TOKEN },
    body: JSON.stringify({ frame, mac }),
  };
}

test("market listener disabled unless fully configured", async () => {
  const accept = async () => {};
  const stop = await startListener({}, baseUrl, accept);
  await stop();
  await assert.rejects(startListener(credentials, baseUrl, accept));
  await assert.rejects(startListener({ BLAST_TELEGRAM_MARKET_PORT: "1234" }, baseUrl, accept));
  for (const port of ["", "0", "65536", "1e4", "80junk"]) {
    await assert.rejects(
      startListener({ ...credentials, BLAST_TELEGRAM_MARKET_PORT: port }, baseUrl, accept),
    );
  }
  await assert.rejects(
    startListener(
      {
        ...credentials,
        BLAST_TELEGRAM_MARKET_PORT: "1234",
        BLAST_TELEGRAM_MARKET_SIGNING_KEY: "malformed",
      },
      baseUrl,
      accept,
    ),
  );
});

test("loopback accepts only signed POST frames on the exact path and closes cleanly", async (t) => {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const bound = probe.address();
  assert.ok(bound && typeof bound !== "string");
  const env = { ...credentials, BLAST_TELEGRAM_MARKET_PORT: String(bound.port) };
  const calls: MarketBatch[] = [];
  const accept = async (batch: MarketBatch) => {
    calls.push(batch);
  };
  await assert.rejects(startListener(env, baseUrl, accept), {
    message: "Market listener unavailable",
  });
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const stop = await startListener(env, baseUrl, accept);
  t.after(stop);
  const url = "http://127.0.0.1:" + bound.port + "/internal/telegram/market";
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(url + "?other", request())).status, 404);
  assert.equal(
    (await fetch(url, { ...request(), headers: { authorization: "Bearer bad" } })).status,
    401,
  );
  assert.equal((await fetch(url, { ...request(), body: "{}" })).status, 400);
  const chunked = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(1024 * 1024));
      controller.enqueue(Uint8Array.of(1));
      controller.close();
    },
  });
  const oversized = { ...request(), body: chunked, duplex: "half" };
  assert.equal((await fetch(url, oversized)).status, 413);
  assert.equal(calls.length, 0);
  const response = await fetch(url, request());
  assert.equal(response.status, 202);
  assert.equal(await response.text(), "");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].checkpoint, 45);
  assert.equal((await fetch(url, request())).status, 409);
  await stop();
  await assert.rejects(fetch(url, request()));
});

test(
  "closing the listener drains a write after the sender disconnected",
  { timeout: 5000 },
  async (t) => {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const bound = probe.address();
    assert.ok(bound && typeof bound !== "string");
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const logs: string[] = [];
    // Under Bun every test file shares one process, and work an earlier one left behind can still log.
    t.mock.method(console, "info", (line: string) => {
      if (line.includes('"telegram.market.coverage"')) logs.push(line);
    });
    const stop = await startListener(
      { ...credentials, BLAST_TELEGRAM_MARKET_PORT: String(bound.port) },
      baseUrl,
      async () => {
        started.resolve();
        await release.promise;
      },
    );
    t.after(async () => {
      release.resolve();
      await stop();
    });
    const controller = new AbortController();
    const sent = fetch("http://127.0.0.1:" + bound.port + "/internal/telegram/market", {
      ...request(),
      signal: controller.signal,
    });
    await started.promise;
    controller.abort();
    await assert.rejects(sent, { name: "AbortError" });
    const closing = stop();
    await setImmediate();
    assert.equal(logs.length, 0);
    release.resolve();
    await closing;
    await stop();
    assert.equal(logs.length, 1);
    const report = JSON.parse(logs[0]);
    assert.equal(report.metric, "telegram.market.coverage");
    assert.equal(report.accepted, 1);
    assert.equal(report.lastCheckpoint, 45);
  },
);
