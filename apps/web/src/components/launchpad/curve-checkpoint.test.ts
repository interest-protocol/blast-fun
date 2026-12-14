import assert from "node:assert/strict";
import test from "node:test";
import { COIN_FIXTURE, curvePoolBody, wireProvenance } from "../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { BROWSER_V1_ORIGIN, browserMarketDependencies } from "./blast-infra-browser";
import { curveAtCheckpoint } from "./curve-checkpoint";

installTestDom();
const launch = COIN_FIXTURE.launchId;
const url = `${BROWSER_V1_ORIGIN}/v1/pools/blast_curve/${launch}`;
const expected = { network: "mainnet", deployment: String(wireProvenance(0).deployment_fingerprint) } as const;

function poolBody(now: number, lagMs?: number) {
  const body = curvePoolBody("live", now, lagMs);
  return { ...body, pool: body.pool as object, provenance: { ...body.provenance as object, network: expected.network } };
}

function setup(at: number) {
  let now = 1_800_000_000_000;
  const calls: string[] = [];
  let reply = () => Response.json(poolBody(now));
  const dependencies = browserMarketDependencies(expected, (async (input: unknown) => {
    calls.push(String(input));
    return reply();
  }) as typeof fetch, () => now);
  const read = (reader: "figures" | "flow", checkpoint: number | null = at, base = dependencies) =>
    curveAtCheckpoint(base, checkpoint, launch, reader).fetch(url);
  return { calls, dependencies, read, advance: (ms: number) => { now += ms; }, respond: (next: () => Response) => { reply = next; } };
}

test("staggered curve and Activity reads share one fresh snapshot, in either order", async () => {
  for (const first of ["flow", "figures"] as const) {
    const { calls, advance, read } = setup(91);
    const second = first === "flow" ? "figures" : "flow";
    const original = await (await read(first)).json();
    advance(750);
    assert.deepEqual(await (await read(second)).json(), original);
    assert.deepEqual(calls, [`/api/launchpad/market/pools/blast_curve/${launch}?at=91`]);
    await read(second);
    await read(second);
    assert.equal(calls.length, 3, "a handoff cannot satisfy further retries");
  }
});

test("expiry, a new checkpoint, another deployment and manual refresh always fetch", async () => {
  const { calls, advance, read, dependencies } = setup(92);
  await read("flow");
  advance(1_000);
  await read("figures");
  await read("flow", 93);
  await read("figures", 93, { ...dependencies, expected: { ...expected, deployment: "0".repeat(64) } });
  await read("figures", null);
  assert.equal(calls.length, 5);
  assert.ok(!calls[4]!.includes("?at="));
});

test("refusals, wrong identity, malformed and stale snapshots do not displace a retry", async () => {
  const body = poolBody(1_800_000_000_000);
  for (const reply of [
    () => new Response("offline", { status: 503 }),
    () => Response.json({ ...body, pool: {} }),
    () => Response.json({ ...body, pool: { ...body.pool, windows: null } }),
    () => Response.json({ ...body, provenance: { ...body.provenance, deployment_fingerprint: "0".repeat(64) } }),
    () => Response.json(poolBody(1_800_000_000_000, 29_900)),
    () => Response.json(poolBody(1_800_000_000_000, 40_000)),
  ]) {
    const { calls, read, respond, advance } = setup(94);
    respond(reply);
    await read("figures");
    advance(200);
    respond(() => Response.json(body));
    assert.deepEqual(await (await read("flow")).json(), body);
    assert.equal(calls.length, 2);
  }
});

test("an unsuccessful retry cannot leave a previous snapshot for the other reader", async () => {
  const { calls, read, respond } = setup(95);
  await read("flow");
  respond(() => new Response("offline", { status: 503 }));
  await read("flow");
  assert.equal((await read("figures")).status, 503);
  assert.equal(calls.length, 3);
});

test("concurrent consumers exhaust the shared read before either reader retries", async () => {
  for (const retry of ["figures", "flow"] as const) {
    const { calls, read } = setup(retry === "figures" ? 96 : 97);
    const [a, b] = await Promise.all([read("flow"), read("figures")]);
    assert.deepEqual(await a.json(), await b.json());
    assert.equal(calls.length, 1);
    await read(retry);
    assert.equal(calls.length, 2);
  }
});
