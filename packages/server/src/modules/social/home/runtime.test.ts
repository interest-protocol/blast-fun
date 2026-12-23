import assert from "node:assert/strict";
import { processSingleton, takeProcessSingleton } from "@blast/core/lib/process-singleton.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { registerHooks } from "node:module";
import test from "node:test";
import { setTimeout } from "node:timers/promises";

import { createHomeLanesPublisher } from "./lanes-publisher.ts";
import { installRuntimeConfig } from "../../../../test/fixtures/config/runtime-config.ts";

installRuntimeConfig();

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only")
      return { url: "data:text/javascript,export {}", shortCircuit: true };
    return next(specifier, context);
  },
});

test("Home handlers are one instance per process", async (t) => {
  const slot = Symbol.for("blast.social.home-routes");
  const previous = Reflect.get(globalThis, slot);
  t.after(() => {
    if (previous === undefined) Reflect.deleteProperty(globalThis, slot);
    else Reflect.set(globalThis, slot, previous);
  });
  Reflect.deleteProperty(globalThis, slot);
  const { socialHomeRoutes } = await import("@blast/server/modules/social/home/runtime.ts");
  assert.equal(socialHomeRoutes(), socialHomeRoutes());
});

// Exercise the same source injected into Home, including its keyed HTTP reader.
test("Home terms failures return unavailable and observe safe labels for network, status and malformed bodies", async (t) => {
  const { readHomeTerms } = await import("./runtime.ts");
  installRuntimeConfig();
  takeProcessSingleton("social.home-terms");
  t.after(() => {
    takeProcessSingleton("social.home-terms");
    takeProcessSingleton("runtimeConfig");
  });
  const previous = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    if (previous === undefined) delete process.env.MISSION_CONTROL_METRICS;
    else process.env.MISSION_CONTROL_METRICS = previous;
  });
  const records: Record<string, unknown>[] = [];
  t.mock.method(console, "info", (line: string) => {
    records.push(JSON.parse(line));
  });
  let reply: () => Response = () => {
    throw new Error("private network endpoint");
  };
  t.mock.method(globalThis, "fetch", async () => reply());
  assert.equal(await readHomeTerms(`0x${"79".repeat(32)}`), null);
  reply = () => Response.json({ private: "private provider payload" }, { status: 503 });
  assert.equal(await readHomeTerms(`0x${"7a".repeat(32)}`), null);
  reply = () => new Response("private malformed body", { status: 200 });
  assert.equal(await readHomeTerms(`0x${"7b".repeat(32)}`), null);
  assert.deepEqual(
    records
      .filter((record) => record.metric === "social.source")
      .map(({ source, outcome, error }) => ({ source, outcome, error })),
    [
      { source: "home_presale_terms", outcome: "unavailable", error: "TermsUnavailable" },
      { source: "home_presale_terms", outcome: "unavailable", error: "TermsUnavailable" },
      { source: "home_presale_terms", outcome: "unavailable", error: "TermsUnavailable" },
    ],
  );
  assert.equal(JSON.stringify(records).includes("private"), false);
});

test("the lanes publisher's windows build one at a time, the day first, and a failed one lets the next start", async (t) => {
  // More database turns than all four windows ask for, so only their own line holds them back.
  installRuntimeConfig({ BLAST_REDIS_URL: undefined }, { homeBuildReads: 50 });
  const slots = ["social.home-routes", "social.home-read-caches", "database.replica-pool"];
  for (const slot of slots) takeProcessSingleton(slot);
  t.after(() => {
    for (const slot of [...slots, "runtimeConfig"]) takeProcessSingleton(slot);
  });
  // A replica that answers nothing until told to fail.
  let asked = 0;
  let fail = Promise.withResolvers<never>();
  const connect = () => { asked += 1; return fail.promise; };
  processSingleton("database.replica-pool", () => ({ connect, query: connect, options: {}, on() {} }));
  const next = async () => {
    const failing = fail;
    fail = Promise.withResolvers<never>();
    asked = 0;
    failing.reject(new Error("fixture replica failure"));
    await setTimeout(50);
    return asked;
  };
  const { readPublicAppHome } = await import("./runtime.ts");
  const reads: Promise<unknown>[] = [];
  const windows: HomeWindow[] = [];
  const publisher = createHomeLanesPublisher({
    redis: { execute: async () => "0" }, namespace: "test", visible: () => true,
    read: (window) => {
      windows.push(window);
      const read = readPublicAppHome(window);
      reads.push(read);
      return read;
    },
  });
  const pass = publisher.tick().catch(() => "failed");
  await setTimeout(50);
  const one = asked;
  assert.deepEqual(windows, ["24h", "6h", "1h", "5m"]);
  assert.ok(one > 0);
  for (const window of ["6h", "1h", "5m"]) assert.equal(await next(), one, `${window} builds alone`);
  await next();
  assert.equal(await pass, "failed");
  assert.deepEqual((await Promise.allSettled(reads)).map((read) => read.status), Array(4).fill("rejected"));
});

test("a refresh nobody waits for leaves one of the builds' database turns free", async (t) => {
  installRuntimeConfig({ BLAST_REDIS_URL: undefined }, { homeBuildReads: 3 });
  const slots = ["social.home-routes", "social.home-read-caches", "database.replica-pool"];
  for (const slot of slots) takeProcessSingleton(slot);
  t.after(() => {
    for (const slot of [...slots, "runtimeConfig"]) takeProcessSingleton(slot);
  });
  let asked = 0;
  const failing = Promise.withResolvers<never>();
  const connect = () => { asked += 1; return failing.promise; };
  processSingleton("database.replica-pool", () => ({ connect, query: connect, options: {}, on() {} }));
  const { readPublicAppHome } = await import("./runtime.ts");
  const read = readPublicAppHome("24h");
  await setTimeout(50);
  assert.equal(asked, 2);
  failing.reject(new Error("fixture replica failure"));
  await assert.rejects(read);
});

test("a lanes publisher stopped while it claims the lease starts no read", async () => {
  const claim = Promise.withResolvers<string>();
  let reads = 0;
  const publisher = createHomeLanesPublisher({
    redis: { execute: () => claim.promise }, namespace: "test", visible: () => true,
    read: () => { reads += 1; return Promise.reject(new Error("fixture read failure")); },
  });
  const pass = publisher.tick();
  const stopped = publisher.stop();
  claim.resolve("0");
  await assert.rejects(pass, { name: "AbortError" });
  await stopped;
  assert.equal(reads, 0);
});
