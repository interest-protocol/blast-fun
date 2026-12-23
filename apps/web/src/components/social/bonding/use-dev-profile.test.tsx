import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { useDevProfile } = await import("./use-dev-profile.ts");

const DEV = `0x${"ab".repeat(32)}`;

test("a dev is asked about as of now, not as of the launch, and a refused read names nobody", async (t) => {
  const asked: { address: string; timestampMs: number }[] = [];
  let answer: { callsign: string; avatarUrl: null } | null | "refused" = { callsign: "nova", avatarUrl: null };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    assert.equal(url.pathname, "/api/social/home/trader-profiles");
    const traders = JSON.parse(url.searchParams.get("traders")!) as typeof asked;
    asked.push(...traders);
    if (answer === "refused") return new Response(null, { status: 400 });
    return Response.json(Object.fromEntries(traders.map((trader) => [`${trader.address}:${trader.timestampMs}`, answer])));
  });
  const seen = async (address: string | null) => {
    const shown: unknown[] = [];
    function Probe() {
      shown.push(useDevProfile(address));
      return null;
    }
    const client = createTestQueryClient();
    const root = createRoot(dom.document.createElement("div"));
    await act(async () => root.render(withQueryClient(client, <Probe />)));
    if (address !== null) await waitFor(() => shown.at(-1) !== undefined, "the answer about the dev");
    await act(async () => root.unmount());
    client.clear();
    return [shown[0], shown.at(-1)];
  };
  const before = Date.now();
  assert.deepEqual(await seen(DEV), [undefined, { callsign: "nova", avatarUrl: null }]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.address, DEV);
  const age = before - asked[0]!.timestampMs;
  assert.ok(age > 0 && age <= 5 * 60_000, "a few minutes back, so a fast clock is not refused");
  answer = null;
  assert.equal((await seen(DEV))[1], null);
  answer = "refused";
  assert.equal((await seen(DEV))[1], null);
  asked.length = 0;
  await seen(null);
  assert.equal(asked.length, 0, "no dev, no read");
});

test("an open page asks about the dev again: a dev gone private loses the name, a failed read keeps the last answer", async (t) => {
  const { environmentManager } = await import("@tanstack/react-query");
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  t.after(() => environmentManager.setIsServer(() => wasServer));
  t.mock.timers.enable({ apis: ["setInterval"] });
  let answer: { callsign: string; avatarUrl: null } | null | "refused" = { callsign: "nova", avatarUrl: null };
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const [trader] = JSON.parse(new URL(String(input), "https://blast.test").searchParams.get("traders")!) as { address: string; timestampMs: number }[];
    reads++;
    return answer === "refused" ? new Response(null, { status: 400 }) : Response.json({ [`${trader!.address}:${trader!.timestampMs}`]: answer });
  });
  let shown: ReturnType<typeof useDevProfile>;
  function Probe() {
    shown = useDevProfile(DEV);
    return null;
  }
  const client = createTestQueryClient();
  const root = createRoot(dom.document.createElement("div"));
  const next = async (count: number) => {
    await act(async () => t.mock.timers.tick(5 * 60_000));
    await waitFor(() => reads === count && client.isFetching() === 0, `read ${count}`);
  };
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  await waitFor(() => shown?.callsign === "nova", "the first answer");
  answer = "refused";
  await next(2);
  assert.equal(shown?.callsign, "nova");
  answer = null;
  await next(3);
  assert.equal(shown, null);
  await act(async () => root.unmount());
  client.clear();
});
